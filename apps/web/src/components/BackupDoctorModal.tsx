import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle,
  DownloadSimple,
  FileCode,
  Info,
  ShareNetwork,
  ShieldCheck,
  Warning,
  WarningOctagon,
  X,
} from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { t } from "../i18n";
import { canShareFileOnMobile, shareOrDownloadTextFile } from "../lib/mobileShare";

/**
 * BackupDoctorModal — a local-only workbench for old or foreign Asterism JSON
 * backups.
 *
 * The user pastes a backup (or picks a .json file), the doctor checks it for
 * broken entries, prototype-chain pollution, duplicate repositories and
 * suspected secrets, and then hands back a clean, redacted archive.
 *
 * Everything happens on this device:
 *  - the file is never uploaded, there is no network call in this file,
 *  - suspected secret values are replaced before the repaired archive leaves
 *    the modal,
 *  - issue messages never echo a secret value.
 *
 * The checking itself belongs to the caller (onDiagnose). When the host has
 * no doctor wired up yet, a built-in fallback keeps the modal useful and,
 * above all, safe: it can only report problems, never throw.
 */

/* -------------------------------------------------------------------------- */
/* Public types                                                               */
/* -------------------------------------------------------------------------- */

export type DoctorIssueSeverity = "error" | "warning" | "info";

export interface BackupDoctorIssueView {
  code: string;
  severity: DoctorIssueSeverity;
  path: string;
  message: string;
}

export interface NormalizedBackupArchiveView {
  schemaVersion: number;
  exportedAt: string | null;
  repos: readonly unknown[];
  tastemakers: readonly string[];
  lists: readonly string[];
}

export interface BackupDoctorReportView {
  validJson: boolean;
  canRecover: boolean;
  healthScore: number;
  issues: readonly BackupDoctorIssueView[];
  countsBySeverity: Record<DoctorIssueSeverity, number>;
  stats: {
    inputRepos: number;
    recoveredRepos: number;
    droppedRepos: number;
    duplicatesMerged: number;
    danglingListsFixed: number;
    secretsRedacted: number;
    prototypeKeysStripped: number;
  };
  repaired: NormalizedBackupArchiveView | null;
  summaryText?: string;
}

export interface BackupDoctorModalProps {
  open: boolean;
  locale?: string;
  onDiagnose?: (rawJson: string, options: { redactSecrets: boolean }) => BackupDoctorReportView;
  onImportRepaired?: (repaired: NormalizedBackupArchiveView) => void | Promise<void>;
  onDownloadRepaired?: (jsonText: string, filename: string) => void | ReturnType<typeof shareOrDownloadTextFile>;
  onClose: () => void;
}

/** Larger input is refused before it is read, so a wrong file cannot freeze the page. */
export const BACKUP_DOCTOR_MAX_BYTES = 32 * 1024 * 1024;

/** The severity pills, in the order they are shown. */
export type DoctorFilter = "all" | DoctorIssueSeverity;

const FILTERS: readonly DoctorFilter[] = ["all", "error", "warning", "info"];

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const BACKUP_DOCTOR_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type BackupDoctorLocale = (typeof BACKUP_DOCTOR_LOCALES)[number];

interface DoctorFallbackCopy {
  invalidJson: string;
  notObject: string;
  missingRepos: string;
  duplicate: string;
  dangling: string;
  prototype: string;
  secret: string;
  secretUnredacted: string;
  summary: string;
}

interface DoctorCopy {
  title: string;
  subtitle: string;
  close: string;
  privacyBadge: string;
  redactToggle: string;
  redactHint: string;
  pasteLabel: string;
  pastePlaceholder: string;
  chooseFile: string;
  fileHint: string;
  fileTooLarge: string;
  fileWrongType: string;
  fileReadFailed: string;
  idleTitle: string;
  idleBody: string;
  healthTitle: string;
  healthGood: string;
  healthFair: string;
  healthPoor: string;
  summaryLabel: string;
  statInput: string;
  statRecovered: string;
  statDropped: string;
  statMerged: string;
  statDangling: string;
  statRedacted: string;
  statPrototype: string;
  issuesTitle: string;
  filterAll: string;
  filterError: string;
  filterWarning: string;
  filterInfo: string;
  severityError: string;
  severityWarning: string;
  severityInfo: string;
  healthyTitle: string;
  healthyBody: string;
  noFindingsInFilter: string;
  downloadButton: string;
  importButton: string;
  importing: string;
  importFailed: string;
  noImportHandler: string;
  invalidJsonTitle: string;
  invalidJsonBody: string;
  invalidJsonHint: string;
  diagnoseFailed: string;
  sourceLabel: string;
  fallback: DoctorFallbackCopy;
}

const COPY: Record<BackupDoctorLocale, DoctorCopy> = {
  "zh-TW": {
    title: "備份檔體檢工作室",
    subtitle: "匯入或還原前，先在本機檢查備份檔的完整性、重複專案與疑似金鑰，再一鍵修復。",
    close: "關閉",
    privacyBadge: "100% 本機體檢，檔案絕不上傳",
    redactToggle: "自動遮罩疑似金鑰（預設開啟）",
    redactHint: "遮罩只會移除疑似金鑰的值，報告永遠不會顯示金鑰原文。",
    pasteLabel: "貼上備份 JSON",
    pastePlaceholder: "在此貼上備份檔的 JSON 內容…",
    chooseFile: "選擇 .json 檔案",
    fileHint: "上限 32 MiB，檔案只在本機讀取。",
    fileTooLarge: "檔案超過 32 MiB 上限，已停止讀取。",
    fileWrongType: "請選擇 .json 備份檔。",
    fileReadFailed: "無法讀取檔案，請再試一次。",
    idleTitle: "等待備份檔",
    idleBody: "貼上 JSON 或選擇備份檔後，會立即在本機完成體檢，檔案不會離開這台裝置。",
    healthTitle: "健康評分",
    healthGood: "狀態良好",
    healthFair: "需要留意",
    healthPoor: "需要修復",
    summaryLabel: "體檢摘要",
    statInput: "讀取專案",
    statRecovered: "可還原專案",
    statDropped: "剔除壞資料",
    statMerged: "合併重複",
    statDangling: "修復懸空引用",
    statRedacted: "遮罩金鑰",
    statPrototype: "剝除原型鍵",
    issuesTitle: "檢查結果",
    filterAll: "全部",
    filterError: "錯誤",
    filterWarning: "警告",
    filterInfo: "提醒",
    severityError: "錯誤",
    severityWarning: "警告",
    severityInfo: "提醒",
    healthyTitle: "備份檔完整健康",
    healthyBody: "沒有發現需要修復的問題，可以直接匯入。",
    noFindingsInFilter: "這個分類沒有待處理項目。",
    downloadButton: "下載修復後備份（.json）",
    importButton: "直接匯入修復版",
    importing: "匯入中…",
    importFailed: "匯入失敗，請再試一次。",
    noImportHandler: "目前未連接匯入處理器，請先下載修復後的備份。",
    invalidJsonTitle: "不是有效的 JSON",
    invalidJsonBody: "內容無法解析，因此無法修復或匯入。",
    invalidJsonHint: "請確認貼上的是完整且未被截斷的備份 JSON。",
    diagnoseFailed: "體檢失敗，已改用內建檢查器。",
    sourceLabel: "來源",
    fallback: {
      invalidJson: "內容不是有效的 JSON，無法解析。",
      notObject: "備份內容不是一個物件，無法修復。",
      missingRepos: "找不到 repos 欄位，將以空清單修復。",
      duplicate: "偵測到重複的專案項目，已合併。",
      dangling: "偵測到指向不存在專案的清單項目，已移除。",
      prototype: "偵測到原型污染鍵，已剝除。",
      secret: "偵測到疑似金鑰欄位，值已遮罩。",
      secretUnredacted: "偵測到疑似金鑰欄位（遮罩已關閉），值仍保留在修復後的備份中。",
      summary: "已修復備份檔：可還原 {recovered} 個專案，剔除 {dropped} 筆壞資料。",
    },
  },
  "zh-CN": {
    title: "备份体检工作室",
    subtitle: "导入或还原前，先在本机检查备份文件的完整性、重复项目和疑似密钥，再一键修复。",
    close: "关闭",
    privacyBadge: "100% 本机体检，文件绝不上传",
    redactToggle: "自动遮罩疑似密钥（默认开启）",
    redactHint: "遮罩只会移除疑似密钥的值，报告永远不会显示密钥原文。",
    pasteLabel: "粘贴备份 JSON",
    pastePlaceholder: "在此粘贴备份文件的 JSON 内容…",
    chooseFile: "选择 .json 文件",
    fileHint: "上限 32 MiB，文件只在本机读取。",
    fileTooLarge: "文件超过 32 MiB 上限，已停止读取。",
    fileWrongType: "请选择 .json 备份文件。",
    fileReadFailed: "无法读取文件，请重试。",
    idleTitle: "等待备份文件",
    idleBody: "粘贴 JSON 或选择备份文件后，会立即在本机完成体检，文件不会离开这台设备。",
    healthTitle: "健康评分",
    healthGood: "状态良好",
    healthFair: "需要留意",
    healthPoor: "需要修复",
    summaryLabel: "体检摘要",
    statInput: "读取项目",
    statRecovered: "可恢复项目",
    statDropped: "剔除坏数据",
    statMerged: "合并重复",
    statDangling: "修复悬空引用",
    statRedacted: "遮罩密钥",
    statPrototype: "剥除原型键",
    issuesTitle: "检查结果",
    filterAll: "全部",
    filterError: "错误",
    filterWarning: "警告",
    filterInfo: "提醒",
    severityError: "错误",
    severityWarning: "警告",
    severityInfo: "提醒",
    healthyTitle: "备份文件完整健康",
    healthyBody: "没有发现需要修复的问题，可以直接导入。",
    noFindingsInFilter: "这个分类没有待处理项目。",
    downloadButton: "下载修复后备份（.json）",
    importButton: "直接导入修复版",
    importing: "导入中…",
    importFailed: "导入失败，请重试。",
    noImportHandler: "当前未连接导入处理器，请先下载修复后的备份。",
    invalidJsonTitle: "不是有效的 JSON",
    invalidJsonBody: "内容无法解析，因此无法修复或导入。",
    invalidJsonHint: "请确认粘贴的是完整且未被截断的备份 JSON。",
    diagnoseFailed: "体检失败，已改用内置检查器。",
    sourceLabel: "来源",
    fallback: {
      invalidJson: "内容不是有效的 JSON，无法解析。",
      notObject: "备份内容不是一个对象，无法修复。",
      missingRepos: "找不到 repos 字段，将以空清单修复。",
      duplicate: "检测到重复的项目条目，已合并。",
      dangling: "检测到指向不存在项目的清单条目，已移除。",
      prototype: "检测到原型污染键，已剥除。",
      secret: "检测到疑似密钥字段，值已遮罩。",
      secretUnredacted: "检测到疑似密钥字段（遮罩已关闭），值仍保留在修复后的备份中。",
      summary: "已修复备份文件：可恢复 {recovered} 个项目，剔除 {dropped} 条坏数据。",
    },
  },
  en: {
    title: "Backup health studio",
    subtitle: "Check a backup on this device before you import or restore it, then repair it in one click.",
    close: "Close",
    privacyBadge: "100% on-device check — the file never leaves this device",
    redactToggle: "Redact suspected secrets automatically (on by default)",
    redactHint: "Redaction only clears suspected secret values; the report never shows a secret in plain text.",
    pasteLabel: "Paste backup JSON",
    pastePlaceholder: "Paste the JSON contents of a backup file here…",
    chooseFile: "Choose a .json file",
    fileHint: "Up to 32 MiB. The file is read on this device only.",
    fileTooLarge: "That file is larger than 32 MiB, so it was not read.",
    fileWrongType: "Please choose a .json backup file.",
    fileReadFailed: "The file could not be read. Try again.",
    idleTitle: "Waiting for a backup",
    idleBody: "Paste JSON or choose a file and the check runs on this device right away.",
    healthTitle: "Health score",
    healthGood: "Healthy",
    healthFair: "Needs a look",
    healthPoor: "Needs repair",
    summaryLabel: "Summary",
    statInput: "Repos read",
    statRecovered: "Repos recovered",
    statDropped: "Bad entries dropped",
    statMerged: "Duplicates merged",
    statDangling: "Dangling links fixed",
    statRedacted: "Secrets redacted",
    statPrototype: "Prototype keys stripped",
    issuesTitle: "Findings",
    filterAll: "All",
    filterError: "Errors",
    filterWarning: "Warnings",
    filterInfo: "Notes",
    severityError: "Error",
    severityWarning: "Warning",
    severityInfo: "Note",
    healthyTitle: "This backup is healthy",
    healthyBody: "Nothing needs repair, so it can be imported as is.",
    noFindingsInFilter: "Nothing is waiting in this category.",
    downloadButton: "Download repaired backup (.json)",
    importButton: "Import the repaired backup",
    importing: "Importing…",
    importFailed: "The import failed. Try again.",
    noImportHandler: "No import handler is connected yet; download the repaired backup instead.",
    invalidJsonTitle: "This is not valid JSON",
    invalidJsonBody: "The content cannot be parsed, so it cannot be repaired or imported.",
    invalidJsonHint: "Check that the whole backup JSON was pasted without being cut off.",
    diagnoseFailed: "The check failed, so the built-in checker was used instead.",
    sourceLabel: "Source",
    fallback: {
      invalidJson: "The content is not valid JSON, so it could not be parsed.",
      notObject: "The backup is not an object, so it cannot be repaired.",
      missingRepos: "No repos field was found; it will be repaired with an empty list.",
      duplicate: "Duplicate repository entries were found and merged.",
      dangling: "List entries pointing at missing repositories were found and removed.",
      prototype: "Prototype pollution keys were found and stripped.",
      secret: "Suspected secret fields were found and their values redacted.",
      secretUnredacted:
        "Suspected secret fields were found (redaction is off), so their values stay in the repaired backup.",
      summary: "Backup repaired: {recovered} repositories recovered, {dropped} broken entries dropped.",
    },
  },
  ja: {
    title: "バックアップ健診スタジオ",
    subtitle: "インポートや復元の前に、この端末でバックアップを検査してワンクリックで修復します。",
    close: "閉じる",
    privacyBadge: "100% 端末内で検査 — ファイルはこの端末から出ません",
    redactToggle: "疑わしい秘密値を自動マスク（初期値はオン）",
    redactHint: "マスクは疑わしい秘密値のみを除去します。レポートに原文は表示されません。",
    pasteLabel: "バックアップ JSON を貼り付け",
    pastePlaceholder: "バックアップ JSON の内容をここに貼り付けてください…",
    chooseFile: ".json ファイルを選択",
    fileHint: "上限 32 MiB。ファイルはこの端末だけで読み込みます。",
    fileTooLarge: "32 MiB を超えたため読み込みを中止しました。",
    fileWrongType: ".json のバックアップファイルを選んでください。",
    fileReadFailed: "ファイルを読み込めませんでした。もう一度お試しください。",
    idleTitle: "バックアップを待機中",
    idleBody: "JSON を貼り付けるかファイルを選ぶと、この端末ですぐに検査します。",
    healthTitle: "ヘルススコア",
    healthGood: "良好",
    healthFair: "要注意",
    healthPoor: "修復が必要",
    summaryLabel: "概要",
    statInput: "読み込んだリポジトリ",
    statRecovered: "復元できたリポジトリ",
    statDropped: "削除した不正データ",
    statMerged: "統合した重複",
    statDangling: "修正したリンク切れ参照",
    statRedacted: "マスクした秘密値",
    statPrototype: "除去したプロトタイプキー",
    issuesTitle: "検査結果",
    filterAll: "すべて",
    filterError: "エラー",
    filterWarning: "警告",
    filterInfo: "お知らせ",
    severityError: "エラー",
    severityWarning: "警告",
    severityInfo: "お知らせ",
    healthyTitle: "バックアップは健全です",
    healthyBody: "修復が必要な問題はありません。そのままインポートできます。",
    noFindingsInFilter: "この分類には未処理の項目がありません。",
    downloadButton: "修復済みバックアップをダウンロード（.json）",
    importButton: "修復済みバックアップをインポート",
    importing: "インポート中…",
    importFailed: "インポートに失敗しました。もう一度お試しください。",
    noImportHandler: "インポート処理が未接続です。修復済みバックアップをダウンロードしてください。",
    invalidJsonTitle: "有効な JSON ではありません",
    invalidJsonBody: "内容を解析できないため修復もインポートもできません。",
    invalidJsonHint: "バックアップ JSON が途中で切れていないか確認してください。",
    diagnoseFailed: "検査に失敗したため内蔵チェッカーを使用しました。",
    sourceLabel: "出典",
    fallback: {
      invalidJson: "内容が有効な JSON ではないため解析できません。",
      notObject: "バックアップがオブジェクトではないため修復できません。",
      missingRepos: "repos フィールドが見つからないため空のリストで修復します。",
      duplicate: "重複したリポジトリが見つかったため統合しました。",
      dangling: "存在しないリポジトリを指すリスト項目が見つかったため削除しました。",
      prototype: "プロトタイプ汚染のキーが見つかったため除去しました。",
      secret: "疑わしい秘密値フィールドが見つかったため値をマスクしました。",
      secretUnredacted:
        "疑わしい秘密値フィールドが見つかりました（マスクオフ）。値は修復済みバックアップに残ります。",
      summary: "バックアップを修復しました：{recovered} 個を復元、{dropped} 件の不正データを削除。",
    },
  },
  ko: {
    title: "백업 건강 검사 스튜디오",
    subtitle: "가져오기나 복원 전에 이 기기에서 백업을 검사한 뒤 한 번에 복구하세요.",
    close: "닫기",
    privacyBadge: "100% 기기 내 검사 — 파일은 이 기기를 벗어나지 않습니다",
    redactToggle: "의심되는 비밀값 자동 마스킹(기본 켜짐)",
    redactHint: "마스킹은 의심되는 비밀값만 지웁니다. 보고서에는 원문이 절대 표시되지 않습니다.",
    pasteLabel: "백업 JSON 붙여넣기",
    pastePlaceholder: "백업 파일의 JSON 내용을 여기에 붙여넣으세요…",
    chooseFile: ".json 파일 선택",
    fileHint: "최대 32 MiB. 파일은 이 기기에서만 읽습니다.",
    fileTooLarge: "32 MiB를 초과하여 읽지 않았습니다.",
    fileWrongType: ".json 백업 파일을 선택하세요.",
    fileReadFailed: "파일을 읽지 못했습니다. 다시 시도하세요.",
    idleTitle: "백업 대기 중",
    idleBody: "JSON을 붙여넣거나 파일을 선택하면 이 기기에서 바로 검사합니다.",
    healthTitle: "건강 점수",
    healthGood: "양호",
    healthFair: "확인 필요",
    healthPoor: "복구 필요",
    summaryLabel: "요약",
    statInput: "읽은 저장소",
    statRecovered: "복구한 저장소",
    statDropped: "제거한 잘못된 항목",
    statMerged: "병합한 중복",
    statDangling: "수정한 끊어진 참조",
    statRedacted: "마스킹한 비밀값",
    statPrototype: "제거한 프로토타입 키",
    issuesTitle: "검사 결과",
    filterAll: "전체",
    filterError: "오류",
    filterWarning: "경고",
    filterInfo: "안내",
    severityError: "오류",
    severityWarning: "경고",
    severityInfo: "안내",
    healthyTitle: "백업 파일이 온전합니다",
    healthyBody: "수리가 필요한 문제가 없습니다. 그대로 가져올 수 있습니다.",
    noFindingsInFilter: "이 분류에는 처리할 항목이 없습니다.",
    downloadButton: "복구된 백업 다운로드(.json)",
    importButton: "복구된 백업 바로 가져오기",
    importing: "가져오는 중…",
    importFailed: "가져오지 못했습니다. 다시 시도하세요.",
    noImportHandler: "가져오기 처리가 연결되지 않았습니다. 복구된 백업을 먼저 다운로드하세요.",
    invalidJsonTitle: "올바른 JSON이 아닙니다",
    invalidJsonBody: "내용을 해석할 수 없어 복구하거나 가져올 수 없습니다.",
    invalidJsonHint: "백업 JSON이 중간에 잘리지 않았는지 확인하세요.",
    diagnoseFailed: "검사에 실패해 내장 검사기를 사용했습니다.",
    sourceLabel: "출처",
    fallback: {
      invalidJson: "내용이 올바른 JSON이 아니어서 해석할 수 없습니다.",
      notObject: "백업이 객체가 아니라 복구할 수 없습니다.",
      missingRepos: "repos 필드가 없어 빈 목록으로 복구합니다.",
      duplicate: "중복 저장소를 찾아 합쳤습니다.",
      dangling: "없는 저장소를 가리키는 목록 항목을 찾아 제거했습니다.",
      prototype: "프로토타입 오염 키를 찾아 제거했습니다.",
      secret: "의심되는 비밀값 필드를 찾아 값을 마스킹했습니다.",
      secretUnredacted:
        "의심되는 비밀값 필드를 찾았습니다(마스킹 꺼짐). 값은 복구된 백업에 그대로 남습니다.",
      summary: "백업을 복구했습니다: 저장소 {recovered}개 복원, 잘못된 항목 {dropped}건 제거.",
    },
  },
};

/**
 * Picks the copy for a locale tag. An unknown language falls back to English;
 * a missing locale means the app default (Traditional Chinese).
 */
function resolveLocale(locale: string | undefined): BackupDoctorLocale {
  if (!locale) return "zh-TW";
  const tag = locale.trim().toLowerCase().replace(/_/g, "-");
  const [language, ...rest] = tag.split("-");
  if (language === "zh") {
    if (rest.includes("hans")) return "zh-CN";
    return rest.some((part) => part === "tw" || part === "hk" || part === "mo" || part === "hant")
      ? "zh-TW"
      : "zh-CN";
  }
  return language === "ja" || language === "ko" ? language : "en";
}

/* -------------------------------------------------------------------------- */
/* Built-in fallback doctor                                                   */
/* -------------------------------------------------------------------------- */

/** Replaced instead of a suspected secret value. */
const REDACTED = "[redacted]";

const MAX_DEPTH = 12;
const MAX_NODES = 200_000;

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Lowercases a key and drops separators so "api_key" and "API-KEY" match. */
function flattenKey(key: string): string {
  let out = "";
  for (const ch of key.toLowerCase()) {
    if (ch === "-" || ch === "_") continue;
    if (ch.trim() === "") continue;
    out += ch;
  }
  return out;
}

function isSecretKey(key: string): boolean {
  const flat = flattenKey(key);
  return (
    flat.includes("token") ||
    flat.includes("secret") ||
    flat.includes("password") ||
    flat.includes("passphrase") ||
    flat.includes("apikey") ||
    flat.includes("credential") ||
    flat.includes("privatekey") ||
    flat.includes("authorization")
  );
}

interface ScanCounters {
  secrets: number;
  prototypes: number;
  nodes: number;
}

/**
 * Copies a parsed JSON tree without prototype pollution keys and, when asked,
 * without suspected secret values.
 */
function sanitizeTree(
  value: unknown,
  redact: boolean,
  counters: ScanCounters,
  depth: number,
): unknown {
  if (depth > MAX_DEPTH) return null;
  if (counters.nodes >= MAX_NODES) return null;
  counters.nodes += 1;
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeTree(entry, redact, counters, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(key)) {
        counters.prototypes += 1;
        continue;
      }
      if (isSecretKey(key)) {
        counters.secrets += 1;
        if (redact) {
          out[key] = REDACTED;
          continue;
        }
      }
      out[key] = sanitizeTree(entry, redact, counters, depth + 1);
    }
    return out;
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countSeverities(issues: readonly BackupDoctorIssueView[]): Record<DoctorIssueSeverity, number> {
  const counts: Record<DoctorIssueSeverity, number> = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) {
    if (!issue) continue;
    if (issue.severity === "error" || issue.severity === "warning" || issue.severity === "info") {
      counts[issue.severity] += 1;
    }
  }
  return counts;
}

/** Fills "{name}" placeholders without a regular expression. */
function fill(template: string, values: Record<string, string | number>): string {
  let out = template;
  for (const key of Object.keys(values)) {
    out = out.split("{" + key + "}").join(String(values[key]));
  }
  return out;
}

function clampScore(score: number | undefined): number {
  if (typeof score !== "number" || !Number.isFinite(score)) return 0;
  const rounded = Math.round(score);
  if (rounded < 0) return 0;
  if (rounded > 100) return 100;
  return rounded;
}

function repoKey(repo: unknown): string | null {
  if (!isPlainObject(repo)) return null;
  const fields = ["id", "fullName", "repoFullName", "nameWithOwner", "url", "htmlUrl"];
  for (const field of fields) {
    const value = repo[field];
    if (typeof value === "string" && value.trim() !== "") return value.trim().toLowerCase();
  }
  return null;
}

/**
 * The fallback doctor. It never throws: every step is guarded, and a broken
 * input turns into a report instead of an exception.
 */
function runFallbackDoctor(
  rawJson: string,
  options: { redactSecrets: boolean },
  copy: DoctorCopy,
): BackupDoctorReportView {
  const issues: BackupDoctorIssueView[] = [];
  const stats: BackupDoctorReportView["stats"] = {
    inputRepos: 0,
    recoveredRepos: 0,
    droppedRepos: 0,
    duplicatesMerged: 0,
    danglingListsFixed: 0,
    secretsRedacted: 0,
    prototypeKeysStripped: 0,
  };

  const broken = (summaryText: string): BackupDoctorReportView => ({
    validJson: false,
    canRecover: false,
    healthScore: 0,
    issues,
    countsBySeverity: countSeverities(issues),
    stats,
    repaired: null,
    summaryText,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    issues.push({
      code: "invalid_json",
      severity: "error",
      path: "$",
      message: copy.fallback.invalidJson,
    });
    return broken(copy.fallback.invalidJson);
  }

  if (!isPlainObject(parsed)) {
    issues.push({
      code: "not_an_object",
      severity: "error",
      path: "$",
      message: copy.fallback.notObject,
    });
    return broken(copy.fallback.notObject);
  }

  const counters: ScanCounters = { secrets: 0, prototypes: 0, nodes: 0 };
  let sanitized: unknown;
  try {
    sanitized = sanitizeTree(parsed, options.redactSecrets, counters, 0);
  } catch {
    sanitized = {};
  }
  const archive = isPlainObject(sanitized) ? sanitized : {};

  stats.prototypeKeysStripped = counters.prototypes;
  if (counters.prototypes > 0) {
    issues.push({
      code: "prototype_pollution",
      severity: "error",
      path: "$",
      message: copy.fallback.prototype,
    });
  }

  if (counters.secrets > 0) {
    if (options.redactSecrets) {
      stats.secretsRedacted = counters.secrets;
      issues.push({
        code: "secret_redacted",
        severity: "warning",
        path: "$",
        message: copy.fallback.secret,
      });
    } else {
      issues.push({
        code: "secret_present",
        severity: "warning",
        path: "$",
        message: copy.fallback.secretUnredacted,
      });
    }
  }

  const rawRepos = Array.isArray(archive.repos) ? (archive.repos as unknown[]) : null;
  if (rawRepos === null) {
    issues.push({
      code: "missing_repos",
      severity: "warning",
      path: "repos",
      message: copy.fallback.missingRepos,
    });
  }
  const sourceRepos = Array.isArray(parsed.repos) ? (parsed.repos as unknown[]) : [];

  const seen = new Set<string>();
  const repos: unknown[] = [];
  for (const repo of rawRepos ?? []) {
    if (!isPlainObject(repo)) {
      stats.droppedRepos += 1;
      continue;
    }
    const key = repoKey(repo);
    if (key !== null) {
      if (seen.has(key)) {
        stats.duplicatesMerged += 1;
        continue;
      }
      seen.add(key);
    }
    repos.push(repo);
  }
  stats.inputRepos = sourceRepos.length;
  stats.recoveredRepos = repos.length;
  if (stats.duplicatesMerged > 0) {
    issues.push({
      code: "duplicate_repos",
      severity: "info",
      path: "repos",
      message: copy.fallback.duplicate,
    });
  }

  const tastemakers = Array.isArray(archive.tastemakers)
    ? (archive.tastemakers as unknown[]).filter((entry): entry is string => typeof entry === "string")
    : [];
  const rawLists = Array.isArray(archive.lists) ? (archive.lists as unknown[]) : [];
  const lists: string[] = [];
  for (const entry of rawLists) {
    if (typeof entry !== "string") continue;
    // A list entry that looks like a repository reference must point somewhere.
    const looksLikeRepoRef = entry.includes("/") || entry.includes(":");
    if (looksLikeRepoRef && !seen.has(entry.trim().toLowerCase())) {
      stats.danglingListsFixed += 1;
      continue;
    }
    lists.push(entry);
  }
  if (stats.danglingListsFixed > 0) {
    issues.push({
      code: "dangling_list",
      severity: "warning",
      path: "lists",
      message: copy.fallback.dangling,
    });
  }

  const schemaVersion =
    typeof archive.schemaVersion === "number" && Number.isFinite(archive.schemaVersion)
      ? archive.schemaVersion
      : 1;
  const exportedAt = typeof archive.exportedAt === "string" ? archive.exportedAt : null;

  const repaired: NormalizedBackupArchiveView = {
    schemaVersion,
    exportedAt,
    repos,
    tastemakers,
    lists,
  };

  const counts = countSeverities(issues);
  const penalty = counts.error * 18 + counts.warning * 7 + Math.min(20, stats.droppedRepos * 3);
  const healthScore = clampScore(100 - penalty);
  const summaryText = fill(copy.fallback.summary, {
    recovered: stats.recoveredRepos,
    dropped: stats.droppedRepos,
  });

  return {
    validJson: true,
    canRecover: true,
    healthScore,
    issues,
    countsBySeverity: counts,
    stats,
    repaired,
    summaryText,
  };
}

/** Guards a report that came from the host before it is shown. */
function isReport(value: unknown): value is BackupDoctorReportView {
  if (!isPlainObject(value)) return false;
  if (typeof value.validJson !== "boolean" || typeof value.canRecover !== "boolean") return false;
  if (typeof value.healthScore !== "number") return false;
  if (!Array.isArray(value.issues)) return false;
  return true;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

const TOUCH_HEIGHT = "min-h-9 [@media(hover:none)]:min-h-11";
const FOCUS_RING =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";
const DISABLED = "disabled:cursor-not-allowed disabled:opacity-50";

const SEVERITY_CHIP: Record<DoctorIssueSeverity, string> = {
  error: "text-[var(--status-danger)] border-[var(--status-danger)]",
  warning: "text-[var(--status-warn)] border-[var(--status-warn)]",
  info: "text-[var(--ink-secondary)] border-[var(--border-strong)]",
};

const SEVERITY_BADGE: Record<DoctorIssueSeverity, string> = {
  error: "bg-[var(--status-danger-soft)] text-[var(--status-danger)]",
  warning: "bg-[var(--status-warn-soft)] text-[var(--status-warn)]",
  info: "bg-[var(--surface-active)] text-[var(--ink-secondary)]",
};

const SEVERITY_ICON: Record<DoctorIssueSeverity, typeof Warning> = {
  error: WarningOctagon,
  warning: Warning,
  info: Info,
};

/** Saves the repaired archive on this device when the host has no handler. */
function downloadLocally(jsonText: string, filename: string): void {
  try {
    const blob = new Blob([jsonText], { type: "application/json" });
    const canObjectUrl = typeof URL.createObjectURL === "function";
    const url = canObjectUrl
      ? URL.createObjectURL(blob)
      : "data:application/json;charset=utf-8," + encodeURIComponent(jsonText);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    if (canObjectUrl && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
  } catch {
    // The browser refused the download; nothing else can be done here.
  }
}

export function BackupDoctorModal(props: BackupDoctorModalProps) {
  // Mounting on open starts every visit without a report.
  return props.open ? <BackupDoctorPanel {...props} /> : null;
}

function BackupDoctorPanel({
  locale,
  onDiagnose,
  onImportRepaired,
  onDownloadRepaired,
  onClose,
}: Omit<BackupDoctorModalProps, "open">) {
  const lang = resolveLocale(locale);
  const copy = COPY[lang];
  const uid = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // The caller may pass an inline callback; that must not start a new check.
  const diagnoseRef = useRef(onDiagnose);
  diagnoseRef.current = onDiagnose;

  const [rawText, setRawText] = useState("");
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [redactSecrets, setRedactSecrets] = useState(true);
  const [filter, setFilter] = useState<DoctorFilter>("all");
  const [report, setReport] = useState<BackupDoctorReportView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shared, setShared] = useState(false);
  const [diagnoseFailed, setDiagnoseFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importFailed, setImportFailed] = useState(false);

  // Every change of the source or of the redaction setting checks again.
  useEffect(() => {
    const text = rawText.trim();
    if (text === "") {
      setReport(null);
      setDiagnoseFailed(false);
      return;
    }
    const diagnose = diagnoseRef.current;
    let next: BackupDoctorReportView;
    if (diagnose) {
      let produced: unknown = null;
      let failed = false;
      try {
        produced = diagnose(text, { redactSecrets });
      } catch {
        failed = true;
      }
      if (!failed && isReport(produced)) {
        next = produced;
      } else {
        // A broken or refused doctor must not take the whole dialog down.
        next = runFallbackDoctor(text, { redactSecrets }, copy);
        failed = true;
      }
      setDiagnoseFailed(failed);
    } else {
      next = runFallbackDoctor(text, { redactSecrets }, copy);
      setDiagnoseFailed(false);
    }
    setReport(next);
    // The copy object is stable per locale, so a re-render does not re-check.
  }, [rawText, redactSecrets, copy]);

  const issues = useMemo(() => (report ? report.issues : []), [report]);
  const counts = useMemo(() => {
    const fromIssues = countSeverities(issues);
    const total = fromIssues.error + fromIssues.warning + fromIssues.info;
    if (total > 0 || !report) return fromIssues;
    const given = report.countsBySeverity;
    if (!given || typeof given !== "object") return fromIssues;
    return {
      error: Number.isFinite(given.error) ? given.error : 0,
      warning: Number.isFinite(given.warning) ? given.warning : 0,
      info: Number.isFinite(given.info) ? given.info : 0,
    };
  }, [issues, report]);

  const visibleIssues = useMemo(
    () => (filter === "all" ? issues : issues.filter((issue) => issue.severity === filter)),
    [issues, filter],
  );

  const score = clampScore(report?.healthScore);
  const repaired = report?.repaired ?? null;
  const canRepair = report?.canRecover === true && repaired !== null;
  const stats = report?.stats ?? null;

  const severityLabel = (severity: DoctorIssueSeverity): string => {
    if (severity === "error") return copy.severityError;
    if (severity === "warning") return copy.severityWarning;
    return copy.severityInfo;
  };

  const filterCount = (target: DoctorFilter): number => {
    if (target === "all") return counts.error + counts.warning + counts.info;
    return counts[target];
  };

  const handleTextChange = (value: string) => {
    setNotice(null);
    setSourceName(null);
    if (value.length > BACKUP_DOCTOR_MAX_BYTES) {
      setNotice(copy.fileTooLarge);
      return;
    }
    setRawText(value);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);
    if (!file.name || !file.name.toLowerCase().endsWith(".json")) {
      setNotice(copy.fileWrongType);
      return;
    }
    if (typeof file.size === "number" && file.size > BACKUP_DOCTOR_MAX_BYTES) {
      setNotice(copy.fileTooLarge);
      setRawText("");
      setSourceName(file.name);
      return;
    }
    let text = "";
    try {
      if (typeof file.text !== "function") throw new Error("no reader");
      text = await file.text();
    } catch {
      setNotice(copy.fileReadFailed);
      return;
    }
    if (text.length > BACKUP_DOCTOR_MAX_BYTES) {
      setNotice(copy.fileTooLarge);
      return;
    }
    setSourceName(file.name);
    setRawText(text);
  };

  const nativeShare = Boolean(onDownloadRepaired) && canShareFileOnMobile();
  const ExportIcon = nativeShare ? ShareNetwork : DownloadSimple;
  const handleDownload = async () => {
    if (!canRepair || !repaired) return;
    const jsonText = JSON.stringify(repaired, null, 2);
    const filename = "asterism-backup-repaired.json";
    if (onDownloadRepaired) {
      try {
        const result = await onDownloadRepaired(jsonText, filename);
        setShared(result === "shared");
      } catch {
        setNotice(t(lang, "mobile.share.backupFailed"));
      }
      return;
    }
    downloadLocally(jsonText, filename);
  };

  const handleImport = async () => {
    if (!canRepair || !repaired) return;
    setImportFailed(false);
    if (!onImportRepaired) {
      setNotice(copy.noImportHandler);
      return;
    }
    setImporting(true);
    try {
      await onImportRepaired(repaired);
    } catch {
      setImportFailed(true);
    } finally {
      setImporting(false);
    }
  };

  const statEntries: readonly { key: string; label: string; value: number }[] = stats
    ? [
        { key: "input", label: copy.statInput, value: stats.inputRepos },
        { key: "recovered", label: copy.statRecovered, value: stats.recoveredRepos },
        { key: "dropped", label: copy.statDropped, value: stats.droppedRepos },
        { key: "merged", label: copy.statMerged, value: stats.duplicatesMerged },
        { key: "dangling", label: copy.statDangling, value: stats.danglingListsFixed },
        { key: "redacted", label: copy.statRedacted, value: stats.secretsRedacted },
        { key: "prototype", label: copy.statPrototype, value: stats.prototypeKeysStripped },
      ]
    : [];

  return createPortal(
    <div
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-3"
      data-testid="backup-doctor-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={uid + "-title"}
        aria-describedby={uid + "-subtitle"}
        lang={lang}
        data-testid="backup-doctor-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-[92vh] w-full min-w-0 max-w-[760px] flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-0 border-b border-solid border-[var(--divider)] py-2.5 pl-4 pr-3">
          <div className="min-w-0">
            <h2 id={uid + "-title"} className="heading-section m-0 min-w-0" style={{ fontSize: 15 }}>
              {copy.title}
            </h2>
            <p id={uid + "-subtitle"} className="m-0 mt-1 min-w-0 text-[12.5px] text-[var(--ink-muted)]">
              {copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            data-testid="backup-doctor-close"
            className={"btn-ghost h-8 w-8 shrink-0 " + TOUCH_HEIGHT + " " + FOCUS_RING}
            style={{ padding: 0 }}
          >
            <X size={15} weight="regular" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden px-4 py-3 text-[13px]">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              data-testid="backup-doctor-privacy"
              className="badge-subtle inline-flex min-w-0 items-center gap-1.5"
            >
              <ShieldCheck size={13} weight="fill" aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 break-words">{copy.privacyBadge}</span>
            </span>
            <label className="flex min-w-0 cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={redactSecrets}
                onChange={(event) => setRedactSecrets(event.target.checked)}
                data-testid="backup-doctor-redact"
                className={"m-0 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] " + FOCUS_RING}
              />
              <span className="min-w-0 break-words">{copy.redactToggle}</span>
            </label>
          </div>
          <p className="m-0 min-w-0 text-[12px] text-[var(--ink-muted)]">{copy.redactHint}</p>

          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor={uid + "-paste"} className="min-w-0 text-[12.5px] text-[var(--ink-secondary)]">
              {copy.pasteLabel}
            </label>
            <textarea
              id={uid + "-paste"}
              value={rawText}
              onChange={(event) => handleTextChange(event.target.value)}
              placeholder={copy.pastePlaceholder}
              spellCheck={false}
              data-testid="backup-doctor-textarea"
              className={
                "min-w-0 max-w-full w-full resize-y border border-solid border-[var(--border)] bg-[var(--surface)] p-2 font-mono-code text-[12px] " +
                FOCUS_RING
              }
              style={{ borderRadius: "var(--radius-md)", minHeight: 96 }}
            />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                data-testid="backup-doctor-file-button"
                className={"btn-secondary " + TOUCH_HEIGHT + " " + FOCUS_RING}
              >
                <FileCode size={15} aria-hidden="true" className="shrink-0" />
                {copy.chooseFile}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                hidden
                data-testid="backup-doctor-file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  // Lets the same file be chosen again after an error.
                  event.target.value = "";
                  void handleFile(file);
                }}
              />
              <span className="min-w-0 flex-1 text-[12px] text-[var(--ink-muted)]">{copy.fileHint}</span>
            </div>
            {sourceName && (
              <p
                data-testid="backup-doctor-source"
                className="m-0 min-w-0 break-all text-[12px] text-[var(--ink-muted)]"
              >
                {copy.sourceLabel + ": " + sourceName}
              </p>
            )}
            {notice && (
              <p
                role="alert"
                data-testid="backup-doctor-notice"
                className="m-0 flex min-w-0 items-start gap-2 text-[var(--status-warn)]"
              >
                <Warning size={15} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{notice}</span>
              </p>
            )}
            {diagnoseFailed && (
              <p
                role="alert"
                data-testid="backup-doctor-diagnose-failed"
                className="m-0 flex min-w-0 items-start gap-2 text-[var(--status-warn)]"
              >
                <Warning size={15} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="min-w-0 break-words">{copy.diagnoseFailed}</span>
              </p>
            )}
          </div>

          {report === null ? (
            <div
              data-testid="backup-doctor-idle"
              className="flex min-w-0 flex-col items-center gap-2 px-2 py-6 text-center"
            >
              <FileCode size={24} aria-hidden="true" className="text-[var(--ink-muted)]" />
              <h3 className="heading-section m-0" style={{ fontSize: 14 }}>
                {copy.idleTitle}
              </h3>
              <p className="m-0 max-w-[460px] text-[var(--ink-muted)]">{copy.idleBody}</p>
            </div>
          ) : (
            <div data-testid="backup-doctor-report" className="flex min-w-0 flex-col gap-4">
              <section className="flex min-w-0 flex-col gap-2" aria-labelledby={uid + "-health"}>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 id={uid + "-health"} className="heading-section m-0" style={{ fontSize: 13 }}>
                    {copy.healthTitle}
                  </h3>
                  <span className="tabular text-[12.5px] text-[var(--ink-secondary)]">
                    {score >= 85 ? copy.healthGood : score >= 50 ? copy.healthFair : copy.healthPoor}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={score}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-labelledby={uid + "-health"}
                  data-testid="backup-doctor-health"
                  className="min-w-0 overflow-hidden border border-solid border-[var(--border)]"
                  style={{ borderRadius: "var(--radius-md)", height: 8 }}
                >
                  <div
                    data-testid="backup-doctor-health-bar"
                    className="h-full bg-[var(--accent)]"
                    style={{ width: score + "%" }}
                  />
                </div>
                <p className="m-0 tabular text-[12.5px] text-[var(--ink-muted)]">
                  <span data-testid="backup-doctor-health-value">{score}</span> / 100
                </p>
                {report.summaryText && (
                  <p
                    role="status"
                    data-testid="backup-doctor-summary"
                    className="m-0 min-w-0 break-words text-[var(--ink-secondary)]"
                  >
                    {report.summaryText}
                  </p>
                )}
              </section>

              {statEntries.length > 0 && (
                <section aria-label={copy.summaryLabel} data-testid="backup-doctor-stats">
                  <dl className="m-0 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
                    {statEntries.map((entry) => (
                      <div
                        key={entry.key}
                        data-testid={"backup-doctor-stat-" + entry.key}
                        className="min-w-0 border border-solid border-[var(--border)] p-2"
                        style={{ borderRadius: "var(--radius-md)" }}
                      >
                        <dt className="m-0 min-w-0 break-words text-[11.5px] text-[var(--ink-muted)]">
                          {entry.label}
                        </dt>
                        <dd className="m-0 tabular mt-0.5 text-[14px]">{entry.value}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}

              <section className="flex min-w-0 flex-col gap-2" aria-labelledby={uid + "-issues"}>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 id={uid + "-issues"} className="heading-section m-0" style={{ fontSize: 13 }}>
                    {copy.issuesTitle}
                  </h3>
                  <div className="flex min-w-0 flex-wrap gap-1.5" data-testid="backup-doctor-filters">
                    {FILTERS.map((target) => {
                      const active = filter === target;
                      const label =
                        target === "all"
                          ? copy.filterAll
                          : target === "error"
                            ? copy.filterError
                            : target === "warning"
                              ? copy.filterWarning
                              : copy.filterInfo;
                      return (
                        <button
                          key={target}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setFilter(target)}
                          data-testid={"backup-doctor-filter-" + target}
                          data-severity={target}
                          className={
                            "flex min-w-0 items-center gap-1.5 border border-solid px-2 py-1 text-[12px] " +
                            TOUCH_HEIGHT +
                            " " +
                            FOCUS_RING +
                            " " +
                            (active
                              ? "border-[var(--accent)] bg-[var(--surface-active)] text-[var(--ink)]"
                              : "border-[var(--border)] text-[var(--ink-secondary)]")
                          }
                        >
                          <span className="min-w-0 break-words">{label}</span>
                          <span className="tabular text-[11.5px] text-[var(--ink-muted)]">
                            {filterCount(target)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {issues.length === 0 ? (
                  <div
                    data-testid="backup-doctor-healthy"
                    className="flex min-w-0 flex-col items-center gap-1.5 px-2 py-5 text-center"
                  >
                    <CheckCircle
                      size={22}
                      weight="fill"
                      aria-hidden="true"
                      className="text-[var(--status-ok)]"
                    />
                    <h4 className="heading-section m-0" style={{ fontSize: 13.5 }}>
                      {copy.healthyTitle}
                    </h4>
                    <p className="m-0 max-w-[420px] text-[var(--ink-muted)]">{copy.healthyBody}</p>
                  </div>
                ) : visibleIssues.length === 0 ? (
                  <p data-testid="backup-doctor-no-findings" className="m-0 text-[var(--ink-muted)]">
                    {copy.noFindingsInFilter}
                  </p>
                ) : (
                  <ul
                    data-testid="backup-doctor-issues"
                    className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0"
                  >
                    {visibleIssues.map((issue, index) => {
                      const Icon = SEVERITY_ICON[issue.severity] ?? Info;
                      return (
                        <li
                          key={issue.code + "-" + issue.path + "-" + index}
                          data-testid={"backup-doctor-issue-" + index}
                          data-severity={issue.severity}
                          className={
                            "flex min-w-0 flex-col gap-1 border border-solid border-l-2 p-2 " +
                            SEVERITY_CHIP[issue.severity]
                          }
                          style={{ borderRadius: "var(--radius-md)" }}
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span
                              data-testid={"backup-doctor-severity-" + index}
                              className={
                                "inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-[11.5px] " +
                                SEVERITY_BADGE[issue.severity]
                              }
                              style={{ borderRadius: "var(--radius-xs)" }}
                            >
                              <Icon size={12} weight="fill" aria-hidden="true" />
                              {severityLabel(issue.severity)}
                            </span>
                            <code
                              data-testid={"backup-doctor-path-" + index}
                              className="font-mono-code min-w-0 break-all text-[11.5px] text-[var(--ink-muted)]"
                            >
                              {issue.path}
                            </code>
                          </div>
                          <p
                            data-testid={"backup-doctor-message-" + index}
                            className="m-0 min-w-0 break-words text-[12.5px] text-[var(--ink-secondary)]"
                          >
                            {issue.message}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {nativeShare && <p role="status" className="sr-only">{shared ? t(lang, "mobile.share.done") : ""}</p>}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={!canRepair || importing}
                  data-testid="backup-doctor-download"
                  className={"btn-secondary " + TOUCH_HEIGHT + " " + FOCUS_RING + " " + DISABLED}
                >
                  <ExportIcon size={15} aria-hidden="true" className="shrink-0" />
                  {nativeShare ? t(lang, "mobile.share.backup") : copy.downloadButton}
                </button>
                <button
                  type="button"
                  onClick={() => void handleImport()}
                  disabled={!canRepair || importing}
                  aria-busy={importing}
                  data-testid="backup-doctor-import"
                  className={"btn-primary " + TOUCH_HEIGHT + " " + FOCUS_RING + " " + DISABLED}
                >
                  {importing ? copy.importing : copy.importButton}
                </button>
              </div>

              {importFailed && (
                <p
                  role="alert"
                  data-testid="backup-doctor-import-error"
                  className="m-0 flex min-w-0 items-start gap-2 text-[var(--status-danger)]"
                >
                  <WarningOctagon size={15} weight="fill" aria-hidden="true" className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">{copy.importFailed}</span>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
