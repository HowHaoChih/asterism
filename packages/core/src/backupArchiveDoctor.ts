/**
 * Backup archive doctor.
 *
 * A local-first reader moves their library between devices, and the JSON
 * backups that travel with them get damaged in transit: half-written objects,
 * repositories duplicated with different letter case, negative star counts,
 * list references that point at collections which no longer exist, and - the
 * dangerous one - an API key somebody pasted into a note.
 *
 * This module is the last checkpoint before such a file is restored. It
 * examines the archive, explains every problem in the reader's own language,
 * and produces a clean copy with the damage repaired, the duplicates merged
 * and the suspected credentials masked.
 *
 * Rules that shape every decision here:
 *
 * - Local only. No network, no storage, no telemetry.
 * - Never throws. A damaged file is a report, not a crash.
 * - Bounded. A file above the size limit is refused before it is parsed.
 * - Private by default. Suspected credentials are masked, and the original
 *   value is never echoed back inside a message.
 * - Prototype-safe. Every container the doctor builds is created without a
 *   prototype, so a hostile backup cannot reach the application's globals.
 */

import { normalizeLocale } from "./i18n.ts";

/** The largest archive the doctor will look at (32 MiB). */
export const MAX_BACKUP_DOCTOR_BYTES = 32 * 1024 * 1024;

/** How many issues a report keeps by default. */
const DEFAULT_MAX_ISSUES = 200;

/** Upper bound on the nodes visited while looking for prototype-polluting keys. */
const MAX_SCAN_NODES = 400_000;

/** Upper bound on the depth reached while looking for prototype-polluting keys. */
const MAX_SCAN_DEPTH = 64;

/** What a masked credential is replaced with. */
const REDACTION_PLACEHOLDER = "[REDACTED]";

/** Keys that must never survive a round trip through the doctor. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** How bad a finding is. */
export type DoctorIssueSeverity = "error" | "warning" | "info";

/** The kind of finding. */
export type DoctorIssueCode =
  | "size_exceeded"
  | "invalid_json"
  | "invalid_root"
  | "prototype_key_stripped"
  | "invalid_repo_entry"
  | "duplicate_repo_merged"
  | "invalid_star_count"
  | "invalid_timestamp"
  | "dangling_list_reference"
  | "suspected_secret_detected";

/** One finding inside a backup archive. */
export interface BackupDoctorIssue {
  /** The kind of finding. */
  code: DoctorIssueCode;
  /** How bad it is. */
  severity: DoctorIssueSeverity;
  /** Where it was found, for example "repos[3].stars". */
  path: string;
  /** A sentence in the reader's language. */
  message: string;
}

/** A repository entry after the doctor has cleaned it up. */
export interface NormalizedBackupRepo {
  /** "owner/repo". */
  fullName: string;
  /** Star count, never negative and never NaN. */
  stars: number;
  /** Primary language, when known. */
  language: string | null;
  /** True when the owner archived the repository. */
  archived: boolean;
  /** Tag names, deduplicated. */
  tags: string[];
  /** Names of the lists the repository belongs to. */
  lists: string[];
  /** The reader's private note, or null. */
  note: string | null;
  /** When the repository was starred, or null. */
  starredAt: string | null;
}

/** A whole backup archive after the doctor has cleaned it up. */
export interface NormalizedBackupArchive {
  /** Version of the backup format. */
  schemaVersion: number;
  /** When the archive was exported, or null. */
  exportedAt: string | null;
  /** The repaired repositories. */
  repos: NormalizedBackupRepo[];
  /** Tastemaker logins the reader follows. */
  tastemakers: string[];
  /** Names of the lists stored in the archive. */
  lists: string[];
}

/** The outcome of a full archive check. */
export interface BackupDoctorReport {
  /** The language every message is written in. */
  locale: DoctorLocale;
  /** True when the file could be parsed as JSON. */
  validJson: boolean;
  /** True when a usable archive could be produced. */
  canRecover: boolean;
  /** Overall health, an integer between 0 and 100. */
  healthScore: number;
  /** The findings, worst first. */
  issues: BackupDoctorIssue[];
  /** How many findings of each severity were kept. */
  countsBySeverity: Record<DoctorIssueSeverity, number>;
  /** What the doctor actually did. */
  stats: {
    /** Entries found in the input. */
    inputRepos: number;
    /** Repositories in the repaired archive. */
    recoveredRepos: number;
    /** Entries that could not be understood and were dropped. */
    droppedRepos: number;
    /** Duplicate entries that were folded into another one. */
    duplicatesMerged: number;
    /** List references that pointed nowhere and were removed. */
    danglingListsFixed: number;
    /** Credential occurrences that were masked. */
    secretsRedacted: number;
    /** Unsafe keys that were removed. */
    prototypeKeysStripped: number;
  };
  /** The clean archive, or null when nothing could be recovered. */
  repaired: NormalizedBackupArchive | null;
  /**
   * Set when the input is a full backup of the app: the same document with every section kept,
   * its repositories repaired, unsafe keys removed and credentials masked wherever they were.
   * `repaired` only carries the repositories, so this is the copy to restore from.
   */
  repairedState: Record<string, unknown> | null;
  /** A short paragraph for the reader. */
  summaryText: string;
}

/** Options of a single check. */
export interface BackupDoctorOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** Mask suspected credentials. Defaults to true. */
  redactSecrets?: boolean;
  /** Largest archive to accept, in bytes. Defaults to MAX_BACKUP_DOCTOR_BYTES. */
  maxBytes?: number;
  /** Largest number of findings to keep. Defaults to 200. */
  maxIssues?: number;
}

/** The languages the doctor can speak. */
export type DoctorLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** The kinds of credential the doctor recognises. */
type SecretKind =
  | "githubClassic"
  | "githubFineGrained"
  | "apiSecret"
  | "googleApi"
  | "awsAccessKey"
  | "bearerToken";

/* -------------------------------------------------------------------------- */
/* Locale resolution                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Maps a BCP 47 tag onto a supported locale, using the same rules as the rest
 * of the application. Unknown tags fall back to English, because an English
 * report is still correct.
 */
export function resolveBackupDoctorLocale(locale?: string | null): DoctorLocale {
  return normalizeLocale(locale, "en");
}

/* -------------------------------------------------------------------------- */
/* Labels                                                                      */
/* -------------------------------------------------------------------------- */

interface DoctorIssueTemplates {
  size_exceeded: string;
  invalid_json: string;
  invalid_root: string;
  prototype_key_stripped: string;
  invalid_repo_entry: string;
  duplicate_repo_merged: string;
  invalid_star_count: string;
  invalid_timestamp: string;
  dangling_list_reference: string;
  suspected_secret_detected: string;
}

interface DoctorSummaryTemplates {
  healthy: string;
  headline: string;
  repaired: string;
  caution: string;
  unrecoverable: string;
  truncated: string;
}

interface DoctorSecretLabels {
  githubClassic: string;
  githubFineGrained: string;
  apiSecret: string;
  googleApi: string;
  awsAccessKey: string;
  bearerToken: string;
}

interface DoctorLabels {
  issues: DoctorIssueTemplates;
  summary: DoctorSummaryTemplates;
  secrets: DoctorSecretLabels;
  /** A credential outside the note of a repository; the path says where. */
  secretInDocument: string;
  maskedAction: string;
  keptAction: string;
  keptInDocument: string;
  types: {
    array: string;
    string: string;
    number: string;
    boolean: string;
    null: string;
    other: string;
  };
}

const EN_LABELS: DoctorLabels = {
  issues: {
    size_exceeded:
      "The archive is {size} bytes, above the {max} byte limit. Processing stopped so memory stays safe.",
    invalid_json: "This file is not valid JSON, so it could not be read.",
    invalid_root:
      "The outermost layer of a backup has to be an object, but this file holds a {actual} instead.",
    prototype_key_stripped:
      "The field \"{key}\" could have polluted prototypes, so it was removed.",
    invalid_repo_entry:
      "The entry \"{name}\" does not look like a repository, so it was dropped.",
    duplicate_repo_merged:
      "The duplicate repository \"{name}\" was merged into a single record.",
    invalid_star_count:
      "The star count of \"{name}\" was not a valid number, so it was set back to 0.",
    invalid_timestamp:
      "The timestamp of \"{name}\" could not be read, so it was cleared.",
    dangling_list_reference:
      "The list \"{list}\" that \"{name}\" points at does not exist, so the reference was removed.",
    suspected_secret_detected:
      "A suspected credential ({kind}) was found in the note of \"{name}\": {action}.",
  },
  summary: {
    healthy: "The archive was checked and is structurally clean. You can restore it as it is.",
    headline:
      "Backup check finished: health score {score} out of 100, with {errors} errors, {warnings} warnings and {infos} notices.",
    repaired:
      "Repaired: kept {repos} repositories, dropped {dropped} invalid records, merged {dupes} duplicates, removed {dangling} list references that led nowhere, masked {secrets} suspected credentials and stripped {proto} unsafe fields.",
    caution: "{count} findings still need your review before you restore this archive.",
    unrecoverable:
      "This archive cannot be repaired. Please restore from another backup or export a fresh copy and try again.",
    truncated:
      "{total} findings were detected in total; only the first {shown} are shown here, so review the original archive for the rest.",
  },
  secrets: {
    githubClassic: "GitHub token",
    githubFineGrained: "GitHub fine-grained token",
    apiSecret: "API secret key",
    googleApi: "Google API key",
    awsAccessKey: "AWS access key",
    bearerToken: "bearer token",
  },
  maskedAction: "the value was replaced with [REDACTED]",
  keptAction: "the note was left as it is, please remove the credential yourself",
  secretInDocument: "A suspected credential ({kind}) was found in this field: {action}.",
  keptInDocument: "the text was left as it is, please remove the credential yourself",
  types: {
    array: "list",
    string: "text",
    number: "number",
    boolean: "true or false value",
    null: "empty value",
    other: "unknown value",
  },
};

const ZH_TW_LABELS: DoctorLabels = {
  issues: {
    size_exceeded:
      "備份檔大小為 {size} 位元組，超過 {max} 位元組的上限。為避免記憶體耗盡已停止處理。",
    invalid_json: "這份檔案不是有效的 JSON，因此無法讀取。",
    invalid_root: "備份檔的最外層必須是物件，但這份檔案最外層是{actual}。",
    prototype_key_stripped: "欄位「{key}」可能造成原型污染，已經移除。",
    invalid_repo_entry: "「{name}」這筆資料不像是一個專案，已從備份檔中剔除。",
    duplicate_repo_merged: "重複的專案「{name}」已合併成一筆紀錄。",
    invalid_star_count: "專案「{name}」的星數不是有效的數字，已修正為 0。",
    invalid_timestamp: "專案「{name}」的時間戳讀不出來，已清為空值。",
    dangling_list_reference:
      "專案「{name}」指向的清單「{list}」並不存在，已移除這個參照。",
    suspected_secret_detected:
      "在專案「{name}」的筆記中偵測到疑似憑證（{kind}）：{action}。",
  },
  summary: {
    healthy: "備份檔體檢完成，結構完整且沒有發現問題，可以直接還原。",
    headline:
      "備份檔體檢完成：健康度 {score} 分（滿分 100 分），共發現 {errors} 個錯誤、{warnings} 個警告與 {infos} 個提醒。",
    repaired:
      "已修復：保留 {repos} 個專案、剔除 {dropped} 筆無效紀錄、合併 {dupes} 個重複專案、清除 {dangling} 處指向不存在清單的參照、遮罩 {secrets} 處疑似憑證、移除 {proto} 個危險欄位。",
    caution: "仍有 {count} 個問題需要你確認之後再還原這份備份檔。",
    unrecoverable:
      "這份備份檔無法修復。請改用其他備份檔，或重新匯出一次後再試。",
    truncated:
      "總共偵測到 {total} 個問題，這裡只顯示前 {shown} 個，其餘請回頭檢查原始備份檔。",
  },
  secrets: {
    githubClassic: "GitHub 存取權杖",
    githubFineGrained: "GitHub 細緻權杖",
    apiSecret: "API 密鑰",
    googleApi: "Google API 金鑰",
    awsAccessKey: "AWS 存取金鑰",
    bearerToken: "Bearer 權杖",
  },
  maskedAction: "值已被遮罩為 [REDACTED]",
  keptAction: "筆記內容維持原樣，請自行移除這組憑證",
  secretInDocument: "這個欄位含有疑似憑證（{kind}）：{action}。",
  keptInDocument: "內容維持原樣，請自行移除這組憑證",
  types: {
    array: "清單",
    string: "文字",
    number: "數字",
    boolean: "布林值",
    null: "空值",
    other: "無法辨識的內容",
  },
};

const ZH_CN_LABELS: DoctorLabels = {
  issues: {
    size_exceeded:
      "备份文件大小为 {size} 字节，超过 {max} 字节的上限。为避免内存耗尽已停止处理。",
    invalid_json: "这份文件不是有效的 JSON，因此无法读取。",
    invalid_root: "备份文件的最外层必须是对象，但这份文件最外层是{actual}。",
    prototype_key_stripped: "字段「{key}」可能造成原型污染，已经移除。",
    invalid_repo_entry: "「{name}」这条数据不像是一个项目，已从备份文件中剔除。",
    duplicate_repo_merged: "重复的项目「{name}」已合并成一条记录。",
    invalid_star_count: "项目「{name}」的星数不是有效的数字，已修正为 0。",
    invalid_timestamp: "项目「{name}」的时间戳读不出来，已清为空值。",
    dangling_list_reference: "项目「{name}」指向的清单「{list}」并不存在，已移除这个引用。",
    suspected_secret_detected:
      "在项目「{name}」的笔记中检测到疑似凭证（{kind}）：{action}。",
  },
  summary: {
    healthy: "备份体检完成，结构完整而且没有发现问题，可以直接还原。",
    headline:
      "备份体检完成：健康度 {score} 分（满分 100 分），共发现 {errors} 个错误、{warnings} 个警告与 {infos} 个提醒。",
    repaired:
      "已修复：保留 {repos} 个项目、剔除 {dropped} 条无效记录、合并 {dupes} 个重复项目、清除 {dangling} 处指向不存在清单的引用、遮罩 {secrets} 处疑似凭证、移除 {proto} 个危险字段。",
    caution: "仍有 {count} 个问题需要你确认之后再还原这份备份。",
    unrecoverable: "这份备份无法修复。请改用其他备份，或重新导出一次后再试。",
    truncated: "总共检测到 {total} 个问题，这里只显示前 {shown} 个，其余请回头检查原始备份。",
  },
  secrets: {
    githubClassic: "GitHub 访问令牌",
    githubFineGrained: "GitHub 细粒度令牌",
    apiSecret: "API 密钥",
    googleApi: "Google API 密钥",
    awsAccessKey: "AWS 访问密钥",
    bearerToken: "Bearer 令牌",
  },
  maskedAction: "值已被遮罩为 [REDACTED]",
  keptAction: "笔记内容维持原样，请自行移除这组凭证",
  secretInDocument: "这个字段含有疑似凭证（{kind}）：{action}。",
  keptInDocument: "内容维持原样，请自行移除这组凭证",
  types: {
    array: "列表",
    string: "文字",
    number: "数字",
    boolean: "布尔值",
    null: "空值",
    other: "无法识别的内容",
  },
};

const JA_LABELS: DoctorLabels = {
  issues: {
    size_exceeded:
      "バックアップのサイズが {size} バイトで、上限 {max} バイトを超えています。メモリ不足を避けるため処理を止めました。",
    invalid_json: "このファイルは有効な JSON ではないため読み取れませんでした。",
    invalid_root:
      "バックアップの最上位はオブジェクトである必要がありますが、このファイルは{actual}でした。",
    prototype_key_stripped: "「{key}」という項目はプロトタイプ汚染の恐れがあるため削除しました。",
    invalid_repo_entry: "「{name}」という項目はリポジトリではないため、バックアップから除外しました。",
    duplicate_repo_merged: "重複するリポジトリ「{name}」を 1 件の記録に統合しました。",
    invalid_star_count:
      "リポジトリ「{name}」のスター数が有効な数値ではないため 0 に戻しました。",
    invalid_timestamp:
      "リポジトリ「{name}」のタイムスタンプを読み取れなかったため空にしました。",
    dangling_list_reference:
      "リポジトリ「{name}」が参照するリスト「{list}」は存在しないため、その参照を削除しました。",
    suspected_secret_detected:
      "リポジトリ「{name}」のメモに疑わしい認証情報（{kind}）が見つかりました。{action}。",
  },
  summary: {
    healthy: "バックアップの点検が完了しました。構造に問題はありません。そのまま復元できます。",
    headline:
      "バックアップの点検が完了しました：ヘルスコア {score} / 100、エラー {errors} 件、警告 {warnings} 件、お知らせ {infos} 件。",
    repaired:
      "修正しました：リポジトリ {repos} 件を保持、不正な記録 {dropped} 件を削除、重複 {dupes} 件を統合、存在しないリストへの参照 {dangling} 件を削除、疑わしい認証情報 {secrets} 件をマスク、安全でない項目 {proto} 個を削除。",
    caution: "復元前に確認が必要な項目が {count} 件あります。",
    unrecoverable:
      "このバックアップは修復できません。別のバックアップから復元するか、新しい書き出しを行ってからやり直してください。",
    truncated:
      "全体では {total} 件の項目が見つかりました。ここでは上位 {shown} 件だけを表示しています。残りは元のバックアップで確認してください。",
  },
  secrets: {
    githubClassic: "GitHub アクセストークン",
    githubFineGrained: "GitHub 細粒度トークン",
    apiSecret: "API シークレットキー",
    googleApi: "Google API キー",
    awsAccessKey: "AWS アクセスキー",
    bearerToken: "ベアラートークン",
  },
  maskedAction: "値を [REDACTED] に置き換えました",
  keptAction: "メモは変更していません。認証情報は手動で削除してください",
  secretInDocument: "この項目に認証情報と思われる値（{kind}）が見つかりました：{action}。",
  keptInDocument: "内容は変更していません。認証情報は手動で削除してください",
  types: {
    array: "リスト",
    string: "文字列",
    number: "数値",
    boolean: "真偽値",
    null: "空の値",
    other: "不明な値",
  },
};

const KO_LABELS: DoctorLabels = {
  issues: {
    size_exceeded:
      "백업 크기가 {size}바이트로 한도 {max}바이트를 초과했습니다. 메모리가 부족해지지 않도록 처리를 중단했습니다.",
    invalid_json: "이 파일은 올바른 JSON이 아니어서 읽을 수 없습니다.",
    invalid_root: "백업의 최상위 구조는 객체여야 하지만 이 파일은 {actual}입니다.",
    prototype_key_stripped: "「{key}」 항목은 프로토타입 오염을 일으킬 수 있어 제거했습니다.",
    invalid_repo_entry: "「{name}」 항목은 저장소로 보이지 않아 백업에서 제외했습니다.",
    duplicate_repo_merged: "중복된 저장소「{name}」을(를) 하나의 기록으로 합쳤습니다.",
    invalid_star_count:
      "저장소「{name}」의 스타 수가 올바른 숫자가 아니어서 0으로 되돌렸습니다.",
    invalid_timestamp:
      "저장소「{name}」의 타임스탬프를 읽지 못해서 비워 두었습니다.",
    dangling_list_reference:
      "저장소「{name}」이(가) 참조하는 목록「{list}」이(가) 없어서 그 참조를 제거했습니다.",
    suspected_secret_detected:
      "저장소「{name}」의 노트에서 의심스러운 자격 증명({kind})을(를) 찾았습니다. {action}.",
  },
  summary: {
    healthy: "백업 점검을 마쳤습니다. 구조에 문제가 없고 바로 복원할 수 있습니다.",
    headline:
      "백업 점검 완료: 건강 점수 {score} / 100, 오류 {errors}건, 경고 {warnings}건, 알림 {infos}건을 확인했습니다.",
    repaired:
      "수정했습니다: 저장소 {repos}개 유지, 잘못된 기록 {dropped}개 제외, 중복 {dupes}개 통합, 존재하지 않는 목록 참조 {dangling}개 제거, 의심스러운 자격 증명 {secrets}곳 마스킹, 위험한 항목 {proto}개 제거.",
    caution: "복원 전에 확인해야 할 항목이 {count}건 남아 있습니다.",
    unrecoverable:
      "이 백업은 복구할 수 없습니다. 다른 백업으로 복원하거나 새로 내보낸 뒤 다시 시도해 주세요.",
    truncated:
      "전체적으로 {total}건의 문제를 찾았고, 여기에는 상위 {shown}건만 보여 줍니다. 나머지는 원본 백업에서 확인해 주세요.",
  },
  secrets: {
    githubClassic: "GitHub 액세스 토큰",
    githubFineGrained: "GitHub 핀그레인 토큰",
    apiSecret: "API 시크릿 키",
    googleApi: "Google API 키",
    awsAccessKey: "AWS 액세스 키",
    bearerToken: "베어러 토큰",
  },
  maskedAction: "값을 [REDACTED] 로 가렸습니다",
  keptAction: "노트는 그대로 두었습니다. 자격 증명은 직접 삭제해 주세요",
  secretInDocument: "이 항목에서 의심스러운 자격 증명({kind})을 찾았습니다: {action}.",
  keptInDocument: "내용은 그대로 두었습니다. 자격 증명은 직접 삭제해 주세요",
  types: {
    array: "목록",
    string: "문자열",
    number: "숫자",
    boolean: "참거짓 값",
    null: "빈 값",
    other: "알 수 없는 값",
  },
};

const LOCALE_LABELS: Record<DoctorLocale, DoctorLabels> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/* -------------------------------------------------------------------------- */
/* Credential patterns                                                         */
/* -------------------------------------------------------------------------- */

const SECRET_PATTERNS: ReadonlyArray<{ kind: SecretKind; pattern: RegExp }> = [
  { kind: "githubClassic", pattern: /\bghp_[A-Za-z0-9]{10,}/g },
  { kind: "githubFineGrained", pattern: /\bgithub_pat_[A-Za-z0-9_]{10,}/g },
  { kind: "apiSecret", pattern: /(?<![\w-])sk-[A-Za-z0-9_-]{10,}/g },
  { kind: "googleApi", pattern: /\bAIza[A-Za-z0-9_-]{10,}/g },
  { kind: "awsAccessKey", pattern: /\bAKIA[A-Z0-9]{8,}/g },
  { kind: "bearerToken", pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{10,}/g },
];

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** True for plain objects (not arrays, not null). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads an own property, ignoring anything inherited from the prototype. */
function ownProp(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** Fills {placeholders} in a template. */
function interpolate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : String(value);
  });
}

/** Formats a number with thousands separators. */
function formatCount(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Counts the bytes a string occupies when it is written as UTF-8. */
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
        continue;
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Names the JSON type of a value in the reader's language. */
function describeJsonType(value: unknown, labels: DoctorLabels): string {
  if (value === null) return labels.types.null;
  if (Array.isArray(value)) return labels.types.array;
  if (typeof value === "string") return labels.types.string;
  if (typeof value === "number") return labels.types.number;
  if (typeof value === "boolean") return labels.types.boolean;
  return labels.types.other;
}

/** Collects the names of a list, ignoring anything that is not a string. */
function toNameList(value: unknown, nameKeys: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    let candidate: string | null = null;
    if (typeof item === "string") {
      candidate = item;
    } else if (isRecord(item)) {
      for (const key of nameKeys) {
        const nested = ownProp(item, key);
        if (typeof nested === "string") {
          candidate = nested;
          break;
        }
      }
    }
    if (candidate === null) continue;
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    names.push(trimmed);
  }
  return names;
}

/** True when the string can be used as an "owner/repo" identity. */
function isValidFullName(value: string): boolean {
  if (value.length === 0 || value.length > 200) return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  const parts = value.split("/");
  if (parts.length !== 2) return false;
  return parts.every((part) => part.length > 0 && !/\s/.test(part));
}

/** Reads an ISO timestamp, or returns null when it cannot be understood. */
function readTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

/* -------------------------------------------------------------------------- */
/* Prototype safety                                                            */
/* -------------------------------------------------------------------------- */

interface PrototypeHit {
  key: string;
  path: string;
}

/**
 * Joins the segments of a path into the readable form "repos[0].note".
 */
function joinPath(segments: string[]): string {
  let path = "";
  for (const segment of segments) {
    if (/^\d+$/.test(segment)) {
      path += `[${segment}]`;
      continue;
    }
    path += path.length > 0 ? `.${segment}` : segment;
  }
  return path;
}

/**
 * Walks the parsed archive and reports every key that could pollute a
 * prototype. The walk is bounded in both depth and node count, so neither a
 * deeply nested file nor a very large one can exhaust memory here.
 */
function scanForbiddenKeys(root: unknown): PrototypeHit[] {
  const hits: PrototypeHit[] = [];
  const segments: string[] = [];
  let visited = 0;

  const walk = (value: unknown, depth: number): void => {
    visited += 1;
    if (visited > MAX_SCAN_NODES) return;

    if (Array.isArray(value)) {
      if (depth >= MAX_SCAN_DEPTH) return;
      for (let index = 0; index < value.length; index += 1) {
        segments.push(String(index));
        walk(value[index], depth + 1);
        segments.pop();
      }
      return;
    }
    if (!isRecord(value)) return;

    for (const key of Object.getOwnPropertyNames(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        segments.push(key);
        hits.push({ key, path: joinPath(segments) });
        segments.pop();
        continue;
      }
      if (depth >= MAX_SCAN_DEPTH) continue;
      segments.push(key);
      walk(ownProp(value, key), depth + 1);
      segments.pop();
    }
  };

  walk(root, 0);
  return hits;
}

/* -------------------------------------------------------------------------- */
/* Credential scanning                                                         */
/* -------------------------------------------------------------------------- */

interface SecretHit {
  kind: SecretKind;
}

/** Finds credentials in a text without changing it. */
function detectSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const { kind, pattern } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match !== null) {
      hits.push({ kind });
      if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
      match = pattern.exec(text);
    }
  }
  return hits;
}

/** "owner/repo", alone or as a GitHub link. */
const REPO_IDENTITY = /^(?:https:\/\/github\.com\/)?[A-Za-z0-9-]{1,39}\/[\w.-]{1,100}$/;

/**
 * Names such as "acme/sk-learn-extras" look like an `sk-` key. In a full backup they identify a
 * repository, so masking one would break the link to its decisions.
 */
function isNameLikeSecret(kind: SecretKind, match: string, text: string): boolean {
  return kind === "apiSecret" && (!/\d/.test(match) || REPO_IDENTITY.test(text));
}

/** Finds credentials in a text and masks every one of them, except the ones `keep` accepts. */
function maskSecrets(
  text: string,
  keep?: (kind: SecretKind, match: string, text: string) => boolean,
): { text: string; hits: SecretHit[] } {
  let working = text;
  const hits: SecretHit[] = [];
  for (const { kind, pattern } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    working = working.replace(pattern, (match) => {
      if (keep?.(kind, match, text)) return match;
      hits.push({ kind });
      return REDACTION_PLACEHOLDER;
    });
  }
  return { text: working, hits };
}

/* -------------------------------------------------------------------------- */
/* Report assembly                                                             */
/* -------------------------------------------------------------------------- */

const SEVERITY_RANK: Record<DoctorIssueSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

function compareIssues(left: BackupDoctorIssue, right: BackupDoctorIssue): number {
  const bySeverity = SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity];
  if (bySeverity !== 0) return bySeverity;
  if (left.path !== right.path) return left.path < right.path ? -1 : 1;
  if (left.code !== right.code) return left.code < right.code ? -1 : 1;
  return 0;
}

interface SummaryInput {
  kind: "healthy" | "partial" | "unrecoverable";
  detail?: string;
}

function composeSummary(
  labels: DoctorLabels,
  summary: SummaryInput,
  counts: Record<DoctorIssueSeverity, number>,
  stats: BackupDoctorReport["stats"],
  healthScore: number,
  totalIssues: number,
  shownIssues: number,
): string {
  const lines: string[] = [];
  if (summary.kind === "unrecoverable") {
    if (summary.detail) lines.push(summary.detail);
    lines.push(labels.summary.unrecoverable);
    return lines.join(" ");
  }
  if (summary.kind === "healthy") {
    lines.push(labels.summary.healthy);
  } else {
    lines.push(
      interpolate(labels.summary.headline, {
        score: healthScore,
        errors: counts.error,
        warnings: counts.warning,
        infos: counts.info,
      }),
    );
    lines.push(
      interpolate(labels.summary.repaired, {
        repos: stats.recoveredRepos,
        dropped: stats.droppedRepos,
        dupes: stats.duplicatesMerged,
        dangling: stats.danglingListsFixed,
        secrets: stats.secretsRedacted,
        proto: stats.prototypeKeysStripped,
      }),
    );
    lines.push(interpolate(labels.summary.caution, { count: shownIssues }));
  }
  if (totalIssues > shownIssues) {
    lines.push(interpolate(labels.summary.truncated, { total: totalIssues, shown: shownIssues }));
  }
  return lines.join("\n");
}

/* -------------------------------------------------------------------------- */
/* The doctor                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Examines a backup archive, explains what is wrong with it and returns a
 * cleaned copy. The function never throws: every failure mode is reported as
 * a finding instead.
 */
export function diagnoseAndRepairBackupArchive(
  rawJson: string,
  options?: BackupDoctorOptions,
): BackupDoctorReport {
  const locale = resolveBackupDoctorLocale(options?.locale);
  const labels = LOCALE_LABELS[locale];
  const maxBytes = normalizeMaxBytes(options?.maxBytes);
  const maxIssues = normalizeMaxIssues(options?.maxIssues);
  const redactSecrets = options?.redactSecrets !== false;

  const issues: BackupDoctorIssue[] = [];
  const stats: BackupDoctorReport["stats"] = {
    inputRepos: 0,
    recoveredRepos: 0,
    droppedRepos: 0,
    duplicatesMerged: 0,
    danglingListsFixed: 0,
    secretsRedacted: 0,
    prototypeKeysStripped: 0,
  };

  const addIssue = (
    code: DoctorIssueCode,
    severity: DoctorIssueSeverity,
    path: string,
    values: Record<string, string | number>,
  ): void => {
    issues.push({
      code,
      severity,
      path,
      message: interpolate(labels.issues[code], values),
    });
  };

  const finish = (
    validJson: boolean,
    canRecover: boolean,
    repaired: NormalizedBackupArchive | null,
    summary: SummaryInput,
    repairedState: Record<string, unknown> | null = null,
  ): BackupDoctorReport => {
    const sorted = [...issues].sort(compareIssues);
    const totalIssues = sorted.length;
    const shownIssues = Math.min(totalIssues, Math.max(0, maxIssues));
    const reported = sorted.slice(0, shownIssues);

    const countsBySeverity: Record<DoctorIssueSeverity, number> = {
      error: 0,
      warning: 0,
      info: 0,
    };
    for (const issue of reported) {
      countsBySeverity[issue.severity] += 1;
    }

    const healthScore = canRecover
      ? Math.max(
          0,
          Math.min(
            100,
            100 -
              Math.min(60, countsBySeverity.error * 8) -
              Math.min(25, countsBySeverity.warning * 4) -
              Math.min(10, countsBySeverity.info),
          ),
        )
      : 0;

    return {
      locale,
      validJson,
      canRecover,
      healthScore,
      issues: reported,
      countsBySeverity,
      stats,
      repaired,
      repairedState,
      summaryText: composeSummary(
        labels,
        summary,
        countsBySeverity,
        stats,
        healthScore,
        totalIssues,
        shownIssues,
      ),
    };
  };

  /* --- the size guard runs before anything touches the file --------------- */
  if (typeof rawJson !== "string") {
    addIssue("invalid_json", "error", "root", {});
    return finish(false, false, null, { kind: "unrecoverable" });
  }

  const byteLength = utf8ByteLength(rawJson);
  if (byteLength > maxBytes) {
    addIssue("size_exceeded", "error", "root", {
      size: formatCount(byteLength),
      max: formatCount(maxBytes),
    });
    return finish(false, false, null, {
      kind: "unrecoverable",
      detail: issues[issues.length - 1].message,
    });
  }

  /* --- parsing ------------------------------------------------------------ */
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    addIssue("invalid_json", "error", "root", {});
    return finish(false, false, null, {
      kind: "unrecoverable",
      detail: issues[issues.length - 1].message,
    });
  }

  if (!isRecord(parsed)) {
    addIssue("invalid_root", "error", "root", { actual: describeJsonType(parsed, labels) });
    return finish(true, false, null, {
      kind: "unrecoverable",
      detail: issues[issues.length - 1].message,
    });
  }

  /* --- prototype pollution ------------------------------------------------ */
  for (const hit of scanForbiddenKeys(parsed)) {
    stats.prototypeKeysStripped += 1;
    addIssue("prototype_key_stripped", "warning", hit.path, { key: hit.key });
  }

  const root = parsed;

  /* --- archive level fields ----------------------------------------------- */
  const rawSchemaVersion = ownProp(root, "schemaVersion") ?? ownProp(root, "version");
  let schemaVersion = 1;
  if (typeof rawSchemaVersion === "number" && Number.isFinite(rawSchemaVersion) && rawSchemaVersion >= 0) {
    schemaVersion = Math.floor(rawSchemaVersion);
  } else if (
    typeof rawSchemaVersion === "string" &&
    /^\d+$/.test(rawSchemaVersion.trim())
  ) {
    schemaVersion = Number(rawSchemaVersion.trim());
  }

  const rawExportedAt =
    ownProp(root, "exportedAt") ?? ownProp(root, "exported_at") ?? ownProp(root, "exportedOn");
  let exportedAt: string | null = null;
  if (rawExportedAt !== undefined && rawExportedAt !== null) {
    exportedAt = readTimestamp(rawExportedAt);
    if (exportedAt === null) {
      addIssue("invalid_timestamp", "warning", "exportedAt", { name: "exportedAt" });
    }
  }

  const lists = toNameList(ownProp(root, "lists"), ["name", "id", "title"]);
  const hasListCollection = Array.isArray(ownProp(root, "lists"));
  const listIndex = new Set<string>();
  for (const name of lists) {
    listIndex.add(name.toLowerCase());
  }

  const tastemakers = toNameList(ownProp(root, "tastemakers"), ["login", "name", "id"]);

  /* --- repositories ------------------------------------------------------- */
  const reposSource = pickReposSource(root);
  if (reposSource.invalid) {
    addIssue("invalid_repo_entry", "error", "repos", { name: "repos" });
  }
  const stateBackup = isStateBackup(root);
  const merged = new Map<string, MergedRepo>();
  const order: string[] = [];

  for (const entry of reposSource.entries) {
    stats.inputRepos += 1;

    if (!isRecord(entry.value)) {
      stats.droppedRepos += 1;
      addIssue("invalid_repo_entry", "error", entry.path, { name: entry.path });
      continue;
    }

    const rawName = ownProp(entry.value, "fullName");
    const fullName = normalizeFullName(
      typeof rawName === "string" && rawName.trim() ? rawName : entry.key,
    );
    if (!fullName) {
      stats.droppedRepos += 1;
      addIssue("invalid_repo_entry", "error", entry.path, { name: entry.path });
      continue;
    }

    const identity = fullName.toLowerCase();
    const existing = merged.get(identity);

    const normalized = normalizeRepo(entry.value, fullName);

    if (!normalized.starCountValid) {
      addIssue("invalid_star_count", "warning", `${entry.path}.stars`, { name: fullName });
    }
    if (!normalized.timestampValid) {
      addIssue("invalid_timestamp", "warning", `${entry.path}.starredAt`, { name: fullName });
    }

    if (!existing) {
      merged.set(identity, { repo: normalized.repo, path: entry.path, sources: [entry] });
      order.push(identity);
      continue;
    }

    stats.duplicatesMerged += 1;
    existing.repo = mergeRepos(existing.repo, normalized.repo);
    existing.sources.push(entry);
    addIssue("duplicate_repo_merged", "info", entry.path, { name: fullName });
  }

  /* --- notes may carry credentials ---------------------------------------- */
  for (const identity of order) {
    const record = merged.get(identity);
    if (!record || !record.repo.note) continue;

    if (redactSecrets) {
      const masked = maskSecrets(record.repo.note);
      if (masked.hits.length > 0) {
        record.repo.note = masked.text;
        // A full backup is searched field by field below, which includes this text.
        if (stateBackup) continue;
        stats.secretsRedacted += masked.hits.length;
        for (const hit of masked.hits) {
          addIssue("suspected_secret_detected", "warning", `${record.path}.note`, {
            name: record.repo.fullName,
            kind: labels.secrets[hit.kind],
            action: labels.maskedAction,
          });
        }
      }
    } else if (!stateBackup) {
      const found = detectSecrets(record.repo.note);
      if (found.length > 0) {
        for (const hit of found) {
          addIssue("suspected_secret_detected", "warning", `${record.path}.note`, {
            name: record.repo.fullName,
            kind: labels.secrets[hit.kind],
            action: labels.keptAction,
          });
        }
      }
    }
  }

  /* --- list references ---------------------------------------------------- */
  if (hasListCollection) {
    for (const identity of order) {
      const record = merged.get(identity);
      if (!record) continue;
      const kept: string[] = [];
      for (const name of record.repo.lists) {
        if (listIndex.has(name.toLowerCase())) {
          kept.push(name);
          continue;
        }
        stats.danglingListsFixed += 1;
        addIssue("dangling_list_reference", "info", `${record.path}.lists`, {
          name: record.repo.fullName,
          list: name,
        });
      }
      record.repo.lists = kept;
    }
  }

  const repos = order
    .map((identity) => merged.get(identity))
    .filter((record): record is MergedRepo => Boolean(record))
    .map((record) => record.repo);

  stats.recoveredRepos = repos.length;

  const repaired: NormalizedBackupArchive = {
    schemaVersion,
    exportedAt,
    repos,
    tastemakers,
    lists,
  };

  let repairedState: Record<string, unknown> | null = null;
  if (stateBackup) {
    repairedState = repairStateBackup(root, [...merged.values()], (text, path) => {
      const masked = maskSecrets(text, isNameLikeSecret);
      for (const hit of masked.hits) {
        if (redactSecrets) stats.secretsRedacted += 1;
        issues.push({
          code: "suspected_secret_detected",
          severity: "warning",
          path,
          message: interpolate(labels.secretInDocument, {
            kind: labels.secrets[hit.kind],
            action: redactSecrets ? labels.maskedAction : labels.keptInDocument,
          }),
        });
      }
      return redactSecrets ? masked.text : text;
    });
  }

  return finish(
    true,
    true,
    repaired,
    { kind: issues.length > 0 ? "partial" : "healthy" },
    repairedState,
  );
}

/* -------------------------------------------------------------------------- */
/* Full backups of the app                                                     */
/* -------------------------------------------------------------------------- */

interface MergedRepo {
  repo: NormalizedBackupRepo;
  path: string;
  /** The raw entries behind the record, the kept one first. */
  sources: RepoSourceEntry[];
}

/** The export of the app: version 2, with its settings, star events or decisions. */
function isStateBackup(root: Record<string, unknown>): boolean {
  return (
    ownProp(root, "version") === 2 &&
    (isRecord(ownProp(root, "config")) ||
      Array.isArray(ownProp(root, "events")) ||
      isRecord(ownProp(root, "decisions")))
  );
}

/**
 * Copies a full backup without losing a section. Only the repositories are repaired; a reference
 * to a merged duplicate then uses the spelling that was kept.
 */
function repairStateBackup(
  root: Record<string, unknown>,
  records: readonly MergedRepo[],
  cleanText: (text: string, path: string) => string,
): Record<string, unknown> {
  const renamed = new Map<string, string>();
  const repos: Record<string, unknown> = {};

  const copy = (value: unknown, segments: string[]): unknown => {
    if (typeof value === "string") {
      return renamed.get(value) ?? cleanText(value, joinPath(segments));
    }
    if (!Array.isArray(value) && !isRecord(value)) return value;
    // The app never nests this deep, and a deeper level could not be read back safely.
    if (segments.length >= MAX_SCAN_DEPTH) return null;
    if (Array.isArray(value)) {
      return value.map((item, index) => copy(item, [...segments, String(index)]));
    }
    const result: Record<string, unknown> = {};
    for (const key of Object.getOwnPropertyNames(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const target = renamed.get(key);
      // Two records for one repository: the one under the kept spelling wins.
      const name = target && !Object.prototype.hasOwnProperty.call(value, target) ? target : key;
      result[name] = copy(value[key], [...segments, key]);
    }
    return result;
  };

  for (const { repo, sources } of records) {
    for (const { key, value } of sources) {
      const name = isRecord(value) ? ownProp(value, "fullName") : undefined;
      for (const spelling of [key, name]) {
        if (typeof spelling === "string" && spelling !== repo.fullName) {
          if (spelling.toLowerCase() === repo.fullName.toLowerCase()) renamed.set(spelling, repo.fullName);
        }
      }
    }
  }

  for (const { repo, sources } of records) {
    const entry: Record<string, unknown> = {};
    // The kept entry last, so its fields win over those of its duplicates.
    for (const { value, key } of [...sources].reverse()) {
      Object.assign(entry, copy(value, [`repos["${key ?? repo.fullName}"]`]));
    }
    repos[repo.fullName] = {
      ...entry,
      fullName: repo.fullName,
      stars: repo.stars,
      archived: repo.archived,
    };
  }

  const document: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(root)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    document[key] = key === "repos" ? repos : copy(root[key], [key]);
  }
  return document;
}

/* -------------------------------------------------------------------------- */
/* Internals                                                                   */
/* -------------------------------------------------------------------------- */

function normalizeMaxBytes(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return MAX_BACKUP_DOCTOR_BYTES;
  }
  return Math.floor(value);
}

function normalizeMaxIssues(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_MAX_ISSUES;
  }
  return Math.floor(value);
}

interface RepoSourceEntry {
  value: unknown;
  key?: string;
  path: string;
}

/** Keys that describe the archive itself rather than a repository. */
const ARCHIVE_LEVEL_KEYS: ReadonlySet<string> = new Set([
  "tastemakers",
  "lists",
  "schemaVersion",
  "version",
  "exportedAt",
  "exported_at",
  "exportedOn",
]);

interface RepoSource {
  entries: RepoSourceEntry[];
  /** True when a repository collection exists but cannot be understood. */
  invalid: boolean;
}

/** Finds the repository collection, accepting both an array and a keyed map. */
function pickReposSource(root: Record<string, unknown>): RepoSource {
  const entries: RepoSourceEntry[] = [];
  const container = ownProp(root, "repos") ?? ownProp(root, "repositories");

  if (container === undefined || container === null) {
    return { entries: collectRootMap(root), invalid: false };
  }

  if (Array.isArray(container)) {
    container.forEach((value, index) => {
      entries.push({ value, path: `repos[${index}]` });
    });
    return { entries, invalid: false };
  }

  if (isRecord(container)) {
    for (const key of Object.getOwnPropertyNames(container)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      entries.push({
        value: ownProp(container, key),
        key,
        path: `repos["${key}"]`,
      });
    }
    return { entries, invalid: false };
  }

  return { entries, invalid: true };
}

/**
 * Some exports drop the "repos" wrapper and use the full names as the keys of
 * the document itself. The document is only read that way when every one of
 * its own keys really looks like a repository.
 */
function collectRootMap(root: Record<string, unknown>): RepoSourceEntry[] {
  const entries: RepoSourceEntry[] = [];
  const keys = Object.getOwnPropertyNames(root).filter(
    (key) => !ARCHIVE_LEVEL_KEYS.has(key) && !FORBIDDEN_KEYS.has(key),
  );
  if (keys.length === 0) return entries;

  for (const key of keys) {
    const value = ownProp(root, key);
    if (!isRecord(value)) return [];
    if (!normalizeFullName(ownProp(value, "fullName"))) return [];
  }

  for (const key of keys) {
    entries.push({
      value: ownProp(root, key),
      key,
      path: `["${key}"]`,
    });
  }
  return entries;
}

function normalizeFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !isValidFullName(trimmed)) return null;
  return trimmed;
}

interface NormalizedRepoResult {
  repo: NormalizedBackupRepo;
  /** False when the star count could not be understood. */
  starCountValid: boolean;
  /** False when a timestamp was present but unreadable. */
  timestampValid: boolean;
}

/** Turns one raw entry into a clean repository. */
function normalizeRepo(
  value: Record<string, unknown>,
  fullName: string,
): NormalizedRepoResult {
  const rawStars =
    ownProp(value, "stars") ??
    ownProp(value, "starCount") ??
    ownProp(value, "stargazers_count");
  let stars = 0;
  let starCountValid = true;
  if (rawStars === undefined || rawStars === null) {
    stars = 0;
  } else if (typeof rawStars === "number") {
    if (Number.isFinite(rawStars) && rawStars >= 0) {
      stars = Math.floor(rawStars);
    } else {
      stars = 0;
      starCountValid = false;
    }
  } else if (typeof rawStars === "string" && rawStars.trim() !== "") {
    const parsed = Number(rawStars);
    if (Number.isFinite(parsed) && parsed >= 0) {
      stars = Math.floor(parsed);
    } else {
      stars = 0;
      starCountValid = false;
    }
  } else {
    stars = 0;
    starCountValid = false;
  }

  const rawLanguage = ownProp(value, "language");
  const language =
    typeof rawLanguage === "string" && rawLanguage.trim() ? rawLanguage.trim() : null;

  const archived =
    ownProp(value, "archived") === true || ownProp(value, "isArchived") === true;

  const rawNote = firstString(value, ["note", "notes", "comment", "description"]);

  const rawStarredAt =
    ownProp(value, "starredAt") ?? ownProp(value, "starred_at") ?? ownProp(value, "starredAtIso");
  let starredAt: string | null = null;
  let timestampValid = true;
  if (rawStarredAt !== undefined && rawStarredAt !== null) {
    starredAt = readTimestamp(rawStarredAt);
    if (starredAt === null) timestampValid = false;
  }

  return {
    repo: {
      fullName,
      stars,
      language,
      archived,
      tags: toNameList(ownProp(value, "tags"), ["name"]),
      lists: toNameList(ownProp(value, "lists"), ["name"]),
      note: rawNote,
      starredAt,
    },
    starCountValid,
    timestampValid,
  };
}

/** Reads the first of several keys that holds a non-empty string. */
function firstString(
  value: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const candidate = ownProp(value, key);
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

/** Folds a duplicate entry into the record that is already kept. */
function mergeRepos(
  kept: NormalizedBackupRepo,
  incoming: NormalizedBackupRepo,
): NormalizedBackupRepo {
  const tags = new Set<string>(kept.tags);
  for (const tag of incoming.tags) {
    tags.add(tag);
  }
  const lists = new Set<string>(kept.lists);
  for (const list of incoming.lists) {
    lists.add(list);
  }
  return {
    fullName: kept.fullName,
    stars: Math.max(kept.stars, incoming.stars),
    language: kept.language ?? incoming.language,
    archived: kept.archived || incoming.archived,
    tags: [...tags],
    lists: [...lists],
    note: kept.note ?? incoming.note,
    starredAt: kept.starredAt ?? incoming.starredAt,
  };
}
