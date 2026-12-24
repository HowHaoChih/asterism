/**
 * supplyChainPosture.ts
 *
 * P25-FEAT-SUPPLY-CHAIN-POSTURE-OMP — 開源專案供應鏈與企業採用風險檢查清單引擎。
 *
 * 特性：
 *  - 純本機、零外部依賴、確定性（同一組輸入永遠得到同一份輸出）。
 *  - 五項固定檢查：維護活躍度、授權相容性、資安回報管道、公開資安警示、來源與文件。
 *  - 三級採用建議：可直接採用 / 需人工審查 / 高度警戒。
 *  - 去敏：personalNote 絕不進入任何輸出；評估單只輸出 github.com 連結並遮罩金鑰。
 *  - 五語系：zh-TW / zh-CN / en / ja / ko，未知語系退回 en。
 *
 * 免責聲明：輸出僅供工程選型參考，非法律意見。
 */

import { assessLicense, type LicenseTier } from "./licenseAdvisor.ts";

export type AdoptionVerdict = "ready" | "review_needed" | "high_caution";

export type PostureCheckStatus = "pass" | "warn" | "fail";

export type SupplyChainPostureLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export type SupplyChainCheckId =
  | "maintenance"
  | "license"
  | "security_policy"
  | "advisories"
  | "origin_and_docs";

export interface SupplyChainRepoInput {
  /** "owner/repo" */
  fullName: string;
  stars?: number | null;
  forks?: number | null;
  archived?: boolean;
  /** Absent when it is not known; that is a warning, not an original project. */
  isFork?: boolean;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /** SPDX license identifier; `null` when the project declares none, absent when it is not known. */
  licenseSpdx?: string | null;
  /** Absent or `null` when it is not known; that is a warning, `false` is a failed check. */
  hasSecurityPolicy?: boolean | null;
  /**
   * Absent or `null` when nobody looked them up; that is a warning, never "none".
   * The GitHub sync does not fill it: open alert counts are visible to maintainers only.
   */
  openSecurityAdvisories?: number | null;
  hasHomepage?: boolean;
  hasDescription?: boolean;
  /** The reader's private note. Read by nobody, written nowhere. */
  personalNote?: string | null;
}

export interface PostureCheckItem {
  id: SupplyChainCheckId;
  status: PostureCheckStatus;
  /** Localized check title. */
  label: string;
  /** Localized, one-sentence explanation. */
  detail: string;
}

export interface SupplyChainPostureReport {
  locale: SupplyChainPostureLocale;
  evaluatedAt: string;
  fullName: string;
  verdict: AdoptionVerdict;
  /** Localized verdict label. */
  verdictLabel: string;
  /** 0..100, always an integer. */
  score: number;
  /** Always the same five checks, in the same order. */
  checks: PostureCheckItem[];
  passCount: number;
  warnCount: number;
  failCount: number;
  summaryText: string;
}

export interface SupplyChainBatchSummary {
  locale: SupplyChainPostureLocale;
  /** How many repositories were actually evaluated (valid, de-duplicated). */
  totalRepos: number;
  countsByVerdict: Record<AdoptionVerdict, number>;
  /** Sorted: high caution first, then review needed, then ready; score ascending. */
  reports: SupplyChainPostureReport[];
  summaryText: string;
}

export interface SupplyChainPostureOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko"; anything else falls back to "en". */
  locale?: string;
  /** Evaluation instant; injectable so that the result stays deterministic. */
  now?: Date | string;
  /** Days without a push before the project counts as stale. Defaults to 365. */
  staleThresholdDays?: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** The locales the engine can render. */
export const SUPPLY_CHAIN_POSTURE_LOCALES: readonly SupplyChainPostureLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

/** Days without a push before a project is called stale. */
export const DEFAULT_STALE_THRESHOLD_DAYS = 365;

const MS_PER_DAY = 86_400_000;

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Names that must never reach a lookup table, even inside a Map. */
const RESERVED_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** The five checks, always in this order. */
const CHECK_IDS: readonly SupplyChainCheckId[] = [
  "maintenance",
  "license",
  "security_policy",
  "advisories",
  "origin_and_docs",
];

/**
 * How much each check is worth. The weights add up to 100, so a perfect run
 * scores exactly 100 and a warning costs half of the check it belongs to.
 */
const CHECK_WEIGHTS: Readonly<Record<SupplyChainCheckId, number>> = {
  maintenance: 20,
  license: 24,
  security_policy: 16,
  advisories: 24,
  origin_and_docs: 16,
};

/** Written in place of anything that looks like a credential. */
export const SUPPLY_CHAIN_REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{12,}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{12,}/g,
  /(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** A code span marker, kept out of the template literals on purpose. */
const CODE = String.fromCharCode(96);

/* ------------------------------------------------------------------ *
 * Localized copy
 * ------------------------------------------------------------------ */

type MaintenanceReason = "archived" | "stale" | "unknown_push" | "active";
type LicenseReason = "permissive" | "weak_copyleft" | "strict_copyleft" | "missing" | "unknown";
type SecurityPolicyReason = "present" | "absent" | "unknown";
type AdvisoriesReason = "open" | "clear" | "unknown";
type OriginReason = "fork" | "documented" | "undocumented" | "unknown";

type ReasonByCheck = {
  maintenance: MaintenanceReason;
  license: LicenseReason;
  security_policy: SecurityPolicyReason;
  advisories: AdvisoriesReason;
  origin_and_docs: OriginReason;
};

type CheckDetails = {
  [K in SupplyChainCheckId]: Record<ReasonByCheck[K], string>;
};

interface TicketLabels {
  title: string;
  repo: string;
  verdict: string;
  score: string;
  evaluatedAt: string;
  counts: string;
  projectPage: string;
  summary: string;
  checklist: string;
  columnCheck: string;
  columnStatus: string;
  columnDetail: string;
  risks: string;
  disclaimer: string;
  nextSteps: string;
  unknownRepo: string;
}

interface PostureCopy {
  verdictLabels: Record<AdoptionVerdict, string>;
  statusLabels: Record<PostureCheckStatus, string>;
  statusMarks: Record<PostureCheckStatus, string>;
  checkLabels: Record<SupplyChainCheckId, string>;
  checkDetails: CheckDetails;
  /** Shown when a value is missing. */
  unknownValue: string;
  summary: string;
  batchSummary: string;
  ticket: TicketLabels;
}

const COPY: Readonly<Record<SupplyChainPostureLocale, PostureCopy>> = {
  "zh-TW": {
    verdictLabels: {
      ready: "可直接採用",
      review_needed: "需人工審查",
      high_caution: "高度警戒",
    },
    statusLabels: { pass: "通過", warn: "警告", fail: "失敗" },
    statusMarks: { pass: "✅", warn: "⚠️", fail: "❌" },
    checkLabels: {
      maintenance: "維護活躍度",
      license: "授權相容性",
      security_policy: "資安回報管道",
      advisories: "公開資安警示",
      origin_and_docs: "來源與文件",
    },
    checkDetails: {
      maintenance: {
        archived: "此儲存庫已被封存，不再接受維護或修補。",
        stale: "最後一次推送距今 {days} 天，超過 {threshold} 天的活躍度門檻。",
        unknown_push: "無法取得最後推送時間，維護活躍度無從確認。",
        active: "最後一次推送距今 {days} 天，仍在 {threshold} 天的活躍度門檻內。",
      },
      license: {
        permissive: "授權 {license} 屬寬鬆商業授權，可直接併入商業專案。",
        weak_copyleft: "授權 {license} 屬弱 Copyleft，商業使用時需留意檔案層級的授權傳播義務。",
        strict_copyleft: "授權 {license} 屬強 Copyleft 或 Source-Available，商業併入前必須先做法務確認。",
        unknown: "尚未取得授權資訊，商用前請先確認專案的授權條款。",
        missing: "找不到可驗證的授權（{license}），商用前必須先釐清授權條款。",
      },
      security_policy: {
        present: "儲存庫提供安全政策文件，資安問題有正式回報管道。",
        absent: "儲存庫沒有安全政策文件，資安問題缺少正式回報管道。",
        unknown: "無法確認是否提供安全政策文件，建議另行查證。",
      },
      advisories: {
        open: "目前有 {count} 個尚未處理的公開資安警示，應先修補再採用。",
        clear: "目前沒有尚未處理的公開資安警示。",
        unknown: "尚未查詢公開資安警示，無法確認是否有未處理項目，請另行查證。",
      },
      origin_and_docs: {
        unknown: "尚未確認是否為其他專案的分支，請先查證來源。",
        fork: "此儲存庫是其他專案的分支，請確認上游來源與維護責任歸屬。",
        documented: "屬原始專案且具備描述或官網文件，來源與文件資訊齊全。",
        undocumented: "缺少專案描述或官網文件，導入前建議補齊基本文件。",
      },
    },
    unknownValue: "未提供",
    summary:
      "{repo} 的供應鏈與治理體檢分數為 {score}/100，通過 {pass} 項、警告 {warn} 項、失敗 {fail} 項；採用建議為「{verdict}」。",
    batchSummary:
      "本次共評估 {total} 個開源專案：可直接採用 {ready} 個、需人工審查 {review} 個、高度警戒 {caution} 個。",
    ticket: {
      title: "開源專案供應鏈與採用風險評估",
      repo: "專案",
      verdict: "採用建議",
      score: "綜合評分",
      evaluatedAt: "評估時間",
      counts: "檢查結果",
      projectPage: "專案頁面",
      summary: "評估摘要",
      checklist: "檢查清單",
      columnCheck: "檢查項目",
      columnStatus: "狀態",
      columnDetail: "說明",
      risks: "風險提醒",
      disclaimer:
        "本評估僅供工程選型參考，非法律意見；正式採用前請由法務與資安團隊覆核所有警告與失敗項目。",
      nextSteps:
        "採用時請把本評估單貼進選型 Issue，並指派負責人追蹤警告項目與後續修補時程。",
      unknownRepo: "未提供有效的 owner/repo",
    },
  },
  "zh-CN": {
    verdictLabels: {
      ready: "可直接采用",
      review_needed: "需人工审查",
      high_caution: "高度警戒",
    },
    statusLabels: { pass: "通过", warn: "警告", fail: "失败" },
    statusMarks: { pass: "✅", warn: "⚠️", fail: "❌" },
    checkLabels: {
      maintenance: "维护活跃度",
      license: "授权兼容性",
      security_policy: "安全报告渠道",
      advisories: "公开安全警告",
      origin_and_docs: "来源与文档",
    },
    checkDetails: {
      maintenance: {
        archived: "此仓库已被归档，不再接受维护或修补。",
        stale: "最后一次推送距今 {days} 天，超过 {threshold} 天的活跃度门槛。",
        unknown_push: "无法取得最后一次推送时间，维护活跃度无从确认。",
        active: "最后一次推送距今 {days} 天，仍在 {threshold} 天的活跃度门槛内。",
      },
      license: {
        permissive: "授权 {license} 属于宽松商业授权，可直接并入商业项目。",
        weak_copyleft: "授权 {license} 属于弱 Copyleft，商业使用时需留意文件层面的授权传播义务。",
        strict_copyleft: "授权 {license} 属于强 Copyleft 或 Source-Available，商业并入前必须先做法务确认。",
        unknown: "尚未取得授权信息，商用前请先确认项目的授权条款。",
        missing: "找不到可验证的授权（{license}），商用前必须先厘清授权条款。",
      },
      security_policy: {
        present: "仓库提供安全政策文件，安全问题有正式报告渠道。",
        absent: "仓库没有安全政策文件，安全问题缺少正式报告渠道。",
        unknown: "无法确认是否提供安全政策文件，建议另行查证。",
      },
      advisories: {
        open: "目前有 {count} 个尚未处理的公开安全警告，应先修补再采用。",
        clear: "目前没有尚未处理的公开安全警告。",
        unknown: "尚未查询公开安全警告，无法确认是否有未处理项目，请另行查证。",
      },
      origin_and_docs: {
        unknown: "尚未确认是否为其他项目的分支，请先查证来源。",
        fork: "此仓库是其他项目的分支，请确认上游来源与维护责任归属。",
        documented: "属于原始项目且具备描述或官网文档，来源与文档信息齐全。",
        undocumented: "缺少项目描述或官网文档，导入前建议补齐基本文档。",
      },
    },
    unknownValue: "未提供",
    summary:
      "{repo} 的供应链与治理体检分数为 {score}/100，通过 {pass} 项、警告 {warn} 项、失败 {fail} 项；采用建议为「{verdict}」。",
    batchSummary:
      "本次共评估 {total} 个开源项目：可直接采用 {ready} 个、需人工审查 {review} 个、高度警戒 {caution} 个。",
    ticket: {
      title: "开源项目供应链与采用风险评估",
      repo: "项目",
      verdict: "采用建议",
      score: "综合评分",
      evaluatedAt: "评估时间",
      counts: "检查结果",
      projectPage: "项目页面",
      summary: "评估摘要",
      checklist: "检查清单",
      columnCheck: "检查项目",
      columnStatus: "状态",
      columnDetail: "说明",
      risks: "风险提醒",
      disclaimer:
        "本评估仅供工程选型参考，非法律意见；正式采用前请由法务与安全团队复核所有警告与失败项目。",
      nextSteps:
        "采用时请把本评估单贴进选型 Issue，并指派负责人追踪警告项目与后续修补时程。",
      unknownRepo: "未提供有效的 owner/repo",
    },
  },
  en: {
    verdictLabels: {
      ready: "Ready to adopt",
      review_needed: "Needs review",
      high_caution: "High caution",
    },
    statusLabels: { pass: "Pass", warn: "Warning", fail: "Failed" },
    statusMarks: { pass: "✅", warn: "⚠️", fail: "❌" },
    checkLabels: {
      maintenance: "Maintenance activity",
      license: "License compatibility",
      security_policy: "Security reporting channel",
      advisories: "Public security advisories",
      origin_and_docs: "Origin and documentation",
    },
    checkDetails: {
      maintenance: {
        archived: "The repository is archived, so it no longer receives maintenance or fixes.",
        stale: "The last push was {days} days ago, past the {threshold}-day activity threshold.",
        unknown_push: "The last push time is unavailable, so activity cannot be confirmed.",
        active: "The last push was {days} days ago, still inside the {threshold}-day activity threshold.",
      },
      license: {
        permissive: "The {license} terms are permissive and can be taken into a commercial product.",
        weak_copyleft:
          "The {license} terms are weak copyleft, so file-level share-alike obligations need review.",
        strict_copyleft:
          "The {license} terms are strong copyleft or source-available, so legal review is required first.",
        unknown: "The license is not known yet, so check the terms before commercial use.",
        missing:
          "No verifiable terms were found ({license}), so the terms must be clarified before commercial use.",
      },
      security_policy: {
        present: "A security policy is published, so vulnerabilities have an official channel.",
        absent: "No security policy is published, so vulnerabilities have no official channel.",
        unknown: "Whether a security policy exists could not be confirmed and should be checked.",
      },
      advisories: {
        open: "{count} open security advisories are still unfixed and should be patched first.",
        clear: "There are no unfixed open security advisories.",
        unknown: "Public security advisories were not looked up, so check them separately.",
      },
      origin_and_docs: {
        unknown: "Whether the repository is a fork is not known yet, so check its origin.",
        fork: "The repository is a fork, so upstream origin and maintenance ownership need checking.",
        documented:
          "The repository is an original project with a description or homepage, so origin details are complete.",
        undocumented:
          "The project description and homepage are missing, so basic documentation should be filled in.",
      },
    },
    unknownValue: "not supplied",
    summary:
      "{repo} scores {score}/100 on the supply chain and governance review: {pass} passed, {warn} warnings, {fail} failures. Adoption recommendation: {verdict}.",
    batchSummary:
      "Evaluated {total} open-source projects: {ready} ready to adopt, {review} needing review, {caution} in high caution.",
    ticket: {
      title: "Open-source supply chain and adoption risk assessment",
      repo: "Repository",
      verdict: "Adoption recommendation",
      score: "Overall score",
      evaluatedAt: "Evaluated at",
      counts: "Check results",
      projectPage: "Project page",
      summary: "Assessment summary",
      checklist: "Checklist",
      columnCheck: "Check",
      columnStatus: "Status",
      columnDetail: "Detail",
      risks: "Risk notice",
      disclaimer:
        "This assessment is for engineering selection only and is not legal advice; legal and security should review every warning and failure before adoption.",
      nextSteps:
        "Paste this assessment into the selection issue and assign an owner to track the warnings and the patching schedule.",
      unknownRepo: "no valid owner/repo supplied",
    },
  },
  ja: {
    verdictLabels: {
      ready: "採用可",
      review_needed: "レビューが必要",
      high_caution: "高警戒",
    },
    statusLabels: { pass: "合格", warn: "要確認", fail: "不合格" },
    statusMarks: { pass: "✅", warn: "⚠️", fail: "❌" },
    checkLabels: {
      maintenance: "メンテナンス活性",
      license: "ライセンス適合性",
      security_policy: "脆弱性情報の報告窓口",
      advisories: "公開セキュリティアドバイザリ",
      origin_and_docs: "由来とドキュメント",
    },
    checkDetails: {
      maintenance: {
        archived: "このリポジトリはアーカイブ済みで、保守や修正は行われません。",
        stale: "最終プッシュは {days} 日前で、{threshold} 日の活性基準を超えています。",
        unknown_push: "最終プッシュ時刻が取得できず、活性を確認できません。",
        active: "最終プッシュは {days} 日前で、{threshold} 日の活性基準内です。",
      },
      license: {
        permissive: "{license} は寛容なライセンスで、商用製品にそのまま取り込めます。",
        weak_copyleft:
          "{license} は弱コピーレフトです。ファイル単位のライセンス継承義務を商用利用時に確認してください。",
        strict_copyleft:
          "{license} は強コピーレフトまたは Source-Available のため、商用取り込み前に法務確認が必要です。",
        unknown: "ライセンス情報が未取得です。商用利用の前に条件を確認してください。",
        missing:
          "確認できるライセンス（{license}）が見つからないため、商用利用前に条件を明確化してください。",
      },
      security_policy: {
        present: "セキュリティポリシーが公開されており、脆弱性の報告窓口が明確です。",
        absent: "セキュリティポリシーが公開されておらず、脆弱性の報告窓口がありません。",
        unknown: "セキュリティポリシーの有無を確認できなかったため、別手段で調査してください。",
      },
      advisories: {
        open: "未対応の公開セキュリティアドバイザリが {count} 件あるため、修正後に採用してください。",
        clear: "未対応の公開セキュリティアドバイザリはありません。",
        unknown: "公開セキュリティアドバイザリは未照会です。未対応の有無を別途確認してください。",
      },
      origin_and_docs: {
        unknown: "フォークかどうかが未確認です。由来を確認してください。",
        fork: "他のプロジェクトのフォークです。上流の由来と保守責任を確認してください。",
        documented: "独自プロジェクトで説明または公式サイトがあり、由来情報が揃っています。",
        undocumented:
          "プロジェクト説明と公式サイトがないため、導入前に基本的なドキュメントを整えてください。",
      },
    },
    unknownValue: "未指定",
    summary:
      "{repo} のサプライチェーン・ガバナンス評価は {score}/100（合格 {pass}、要確認 {warn}、不合格 {fail}）です。採用判定は「{verdict}」です。",
    batchSummary:
      "今回 {total} 件のオープンソースプロジェクトを評価しました：採用可 {ready} 件、レビュー要 {review} 件、高警戒 {caution} 件。",
    ticket: {
      title: "オープンソースのサプライチェーン・採用リスク評価",
      repo: "リポジトリ",
      verdict: "採用判定",
      score: "総合スコア",
      evaluatedAt: "評価日時",
      counts: "チェック結果",
      projectPage: "プロジェクトページ",
      summary: "評価サマリー",
      checklist: "チェックリスト",
      columnCheck: "チェック項目",
      columnStatus: "状態",
      columnDetail: "詳細",
      risks: "リスク喚起",
      disclaimer:
        "本評価は技術選定の参考情報であり、法的助言ではありません。採用前に法務およびセキュリティ部門が警告項目を確認してください。",
      nextSteps:
        "本評価を選定 Issue に貼り付け、警告項目と修正スケジュールの担当者を決めてください。",
      unknownRepo: "有効な owner/repo が未指定",
    },
  },
  ko: {
    verdictLabels: {
      ready: "도입 가능",
      review_needed: "검토 필요",
      high_caution: "높은 주의",
    },
    statusLabels: { pass: "통과", warn: "주의", fail: "실패" },
    statusMarks: { pass: "✅", warn: "⚠️", fail: "❌" },
    checkLabels: {
      maintenance: "유지보수 활동",
      license: "라이선스 적합성",
      security_policy: "보안 신고 채널",
      advisories: "공개 보안 권고",
      origin_and_docs: "출처와 문서",
    },
    checkDetails: {
      maintenance: {
        archived: "이 저장소는 보관 처리되어 유지보수나 수정이 더 이상 이루어지지 않습니다.",
        stale: "마지막 푸시가 {days}일 전으로, {threshold}일 활동 기준을 넘었습니다.",
        unknown_push: "마지막 푸시 시각을 확인할 수 없어 활동 여부를 알 수 없습니다.",
        active: "마지막 푸시가 {days}일 전으로, {threshold}일 활동 기준 안입니다.",
      },
      license: {
        permissive: "{license}은(는) 허용적 라이선스라 상용 제품에 바로 포함할 수 있습니다.",
        weak_copyleft:
          "{license}은(는) 약한 카피레프트 라이선스라 파일 단위 라이선스 전파 의무를 상용 사용 시 확인해야 합니다.",
        strict_copyleft:
          "{license}은(는) 강한 카피레프트 또는 Source-Available 라이선스라 상용 포함 전에 법무 확인이 필요합니다.",
        unknown: "라이선스 정보를 아직 가져오지 못했으니 상용 사용 전에 조건을 확인해야 합니다.",
        missing:
          "확인 가능한 라이선스({license})를 찾지 못했으니 상용 사용 전에 조건을 명확히 해야 합니다.",
      },
      security_policy: {
        present: "보안 정책 문서가 있어 취약점 신고 창구가 공식적으로 마련되어 있습니다.",
        absent: "보안 정책 문서가 없어 취약점 신고 창구가 없습니다.",
        unknown: "보안 정책 문서 유무를 확인하지 못했으니 별도로 확인해야 합니다.",
      },
      advisories: {
        open: "아직 수정되지 않은 공개 보안 권고가 {count}건 있어 먼저 패치해야 합니다.",
        clear: "미수정 공개 보안 권고는 없습니다.",
        unknown: "공개 보안 권고를 조회하지 않아 미수정 항목 유무를 알 수 없으니 별도로 확인해야 합니다.",
      },
      origin_and_docs: {
        unknown: "다른 프로젝트의 포크인지 아직 확인되지 않았으니 출처를 확인해야 합니다.",
        fork: "다른 프로젝트의 포크이므로 상위 출처와 유지보수 책임자를 확인해야 합니다.",
        documented: "원본 프로젝트이며 설명이나 공식 홈페이지가 있어 출처 정보가 온전합니다.",
        undocumented:
          "프로젝트 설명과 공식 홈페이지가 없으니 도입 전에 기본 문서를 보완하세요.",
      },
    },
    unknownValue: "미제공",
    summary:
      "{repo}의 공급망 및 거버넌스 점검 점수는 {score}/100(통과 {pass}, 주의 {warn}, 실패 {fail})입니다. 도입 판단은 '{verdict}'입니다.",
    batchSummary:
      "이번에 오픈소스 프로젝트 {total}건을 평가했습니다: 바로 도입 가능 {ready}건, 검토 필요 {review}건, 높은 주의 {caution}건.",
    ticket: {
      title: "오픈소스 공급망 및 도입 리스크 평가",
      repo: "저장소",
      verdict: "도입 판단",
      score: "종합 점수",
      evaluatedAt: "평가 시각",
      counts: "검사 결과",
      projectPage: "프로젝트 페이지",
      summary: "평가 요약",
      checklist: "점검 목록",
      columnCheck: "점검 항목",
      columnStatus: "상태",
      columnDetail: "설명",
      risks: "리스크 고지",
      disclaimer:
        "본 평가는 기술 선정 참고용이며 법적 조언이 아닙니다. 도입 전에 법무와 보안 담당 부서가 경고 항목과 실패 항목을 검토해야 합니다.",
      nextSteps:
        "본 평가표를 선정 이슈에 붙이고, 경고 항목과 패치 일정의 담당자를 지정하세요.",
      unknownRepo: "유효한 owner/repo 미제공",
    },
  },
};

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

/** Resolves any locale string to one of the five supported locales. */
export function resolveSupplyChainLocale(locale?: string): SupplyChainPostureLocale {
  if (typeof locale !== "string") return "en";
  const key = locale.trim().toLowerCase().replace(/_/g, "-");
  if (key === "zh-tw" || key === "zh-hant" || key === "zh-hant-tw") return "zh-TW";
  if (key === "zh-cn" || key === "zh-hans" || key === "zh-hans-cn" || key === "zh-sg") {
    return "zh-CN";
  }
  if (key === "en" || key === "en-us" || key === "en-gb") return "en";
  if (key === "ja" || key === "ja-jp") return "ja";
  if (key === "ko" || key === "ko-kr") return "ko";
  return "en";
}

function isVerdict(value: unknown): value is AdoptionVerdict {
  return value === "ready" || value === "review_needed" || value === "high_caution";
}

function isCheckId(value: unknown): value is SupplyChainCheckId {
  return CHECK_IDS.indexOf(value as SupplyChainCheckId) !== -1;
}

/** Clamps any number into 0..100, as an integer, never NaN. */
export function clampPostureScore(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 0) return 0;
  if (rounded > 100) return 100;
  return rounded;
}

function resolveNow(now?: Date | string): number {
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof now === "string") {
    const parsed = Date.parse(now);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function resolveStaleThreshold(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_STALE_THRESHOLD_DAYS;
  }
  return Math.floor(value);
}

/** Replaces credential-shaped text with the placeholder. */
/**
 * Cheap pre-check: without one of these markers there is nothing to mask, so
 * the seven patterns never run. That keeps a 5,000-project batch in the
 * millisecond range.
 */
const SECRET_MARKERS: readonly string[] = [
  "ghp_",
  "gho_",
  "ghu_",
  "ghs_",
  "ghr_",
  "github_pat_",
  "AIza",
  "AKIA",
  "sk-",
  "Bearer",
];

export function redactSupplyChainSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let suspicious = false;
  for (const marker of SECRET_MARKERS) {
    if (value.indexOf(marker) !== -1) {
      suspicious = true;
      break;
    }
  }
  if (!suspicious) return value;
  let out = value;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SUPPLY_CHAIN_REDACTED);
  return out;
}

/** A sentinel that survives the Markdown escaping. */
const REDACTION_SENTINEL = String.fromCharCode(0xe000) + "REDACTED" + String.fromCharCode(0xe000);

/** Makes a value safe as one piece of Markdown text. */
export function escapePostureMarkdown(value: unknown): string {
  if (typeof value !== "string") return "";
  const guarded = redactSupplyChainSecrets(value).split(SUPPLY_CHAIN_REDACTED).join(REDACTION_SENTINEL);
  let out = guarded.replace(CONTROL_CHARS_RE, "");
  out = out.replace(/\r\n|\r|\n/g, " ");
  out = out.replace(/[\\*_[\]<>!#|]/g, (character) => "\\" + character);
  out = out.split(REDACTION_SENTINEL).join(SUPPLY_CHAIN_REDACTED);
  return redactSupplyChainSecrets(out).trim();
}

/** One piece of a compiled template: either literal text or a placeholder. */
type TemplateSegment = { literal: string } | { key: string };

/**
 * Compiled templates are cached, so a batch pays the parsing cost once per
 * template instead of once per rendered string.
 */
const TEMPLATE_CACHE: Map<string, TemplateSegment[]> = new Map();

function compileTemplate(template: string): TemplateSegment[] {
  const cached = TEMPLATE_CACHE.get(template);
  if (cached) return cached;
  const segments: TemplateSegment[] = [];
  let cursor = 0;
  let index = template.indexOf("{");
  while (index !== -1) {
    const close = template.indexOf("}", index);
    if (close === -1) break;
    const key = template.slice(index + 1, close);
    if (key.length > 0) {
      if (index > cursor) segments.push({ literal: template.slice(cursor, index) });
      segments.push({ key });
      cursor = close + 1;
    }
    index = template.indexOf("{", index + 1);
  }
  if (cursor < template.length) segments.push({ literal: template.slice(cursor) });
  TEMPLATE_CACHE.set(template, segments);
  return segments;
}

/** Fills {token} placeholders in a template. */
function fillTokens(
  template: string,
  values: Readonly<Record<string, string | number>>,
): string {
  if (typeof template !== "string" || !template) return "";
  const segments = compileTemplate(template);
  const parts: string[] = [];
  for (const segment of segments) {
    if ("literal" in segment) parts.push(segment.literal);
    else {
      parts.push(segment.key in values ? String(values[segment.key]) : "{" + segment.key + "}");
    }
  }
  return parts.length === 1 ? parts[0] : parts.join("");
}

/** A repository name that is safe to put into a link. */
function safeRepoSlug(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!FULL_NAME_RE.test(raw)) return null;
  const parts = raw.split("/");
  if (parts.length !== 2) return null;
  for (const part of parts) {
    if (RESERVED_NAMES.has(part.toLowerCase())) return null;
  }
  return raw;
}

/* ------------------------------------------------------------------ *
 * Check evaluation
 * ------------------------------------------------------------------ */

interface MaintenanceOutcome {
  reason: MaintenanceReason;
  days: number | null;
}

function evaluateMaintenance(
  repo: SupplyChainRepoInput,
  nowMs: number,
  thresholdDays: number,
): MaintenanceOutcome {
  if (repo.archived === true) return { reason: "archived", days: null };
  const pushed = typeof repo.pushedAt === "string" ? Date.parse(repo.pushedAt) : Number.NaN;
  if (!Number.isFinite(pushed)) return { reason: "unknown_push", days: null };
  const age = nowMs - pushed;
  // A timestamp in the future cannot be "stale"; clamp it to zero days.
  const days = age <= 0 ? 0 : Math.floor(age / MS_PER_DAY);
  if (days > thresholdDays) return { reason: "stale", days };
  return { reason: "active", days };
}

/** How the tiers of the license advisor, which the license badge shows too, count here. */
const REASON_BY_TIER: Readonly<Record<LicenseTier, LicenseReason>> = {
  permissive: "permissive",
  weak_copyleft: "weak_copyleft",
  strong_copyleft: "strict_copyleft",
  source_available: "strict_copyleft",
  unknown: "missing",
};

interface LicenseOutcome {
  reason: LicenseReason;
  spdx: string | null;
}

function evaluateLicense(spdx?: string | null): LicenseOutcome {
  if (spdx === undefined) return { reason: "unknown", spdx: null };
  const raw = typeof spdx === "string" ? spdx.trim() : "";
  if (!raw) return { reason: "missing", spdx: null };
  const { tier } = assessLicense(raw);
  if (tier !== "unknown") return { reason: REASON_BY_TIER[tier], spdx: raw };
  // Members of a known family that the advisor does not list, such as MIT-0 or BSD-4-Clause.
  const key = raw.toLowerCase().replace(/\s+/g, "-");
  if (/^(mit|bsd)-/.test(key)) return { reason: "permissive", spdx: raw };
  if (/^(mpl|lgpl|epl)-/.test(key)) return { reason: "weak_copyleft", spdx: raw };
  if (/^a?gpl-/.test(key)) return { reason: "strict_copyleft", spdx: raw };
  return { reason: "missing", spdx: raw };
}

function evaluateSecurityPolicy(value?: boolean | null): SecurityPolicyReason {
  if (value === true) return "present";
  if (value === false) return "absent";
  return "unknown";
}

function evaluateAdvisories(value?: number | null): { reason: AdvisoriesReason; count: number } {
  if (typeof value !== "number" || !Number.isFinite(value)) return { reason: "unknown", count: 0 };
  const count = Math.max(0, Math.floor(value));
  return count > 0 ? { reason: "open", count } : { reason: "clear", count };
}

function evaluateOrigin(repo: SupplyChainRepoInput): OriginReason {
  if (repo.isFork === true) return "fork";
  if (repo.isFork !== false) return "unknown";
  if (repo.hasDescription === true || repo.hasHomepage === true) return "documented";
  return "undocumented";
}

interface PostureDetailContext {
  days: number | null;
  threshold: number;
  licenseLabel: string;
  count: number;
}

function buildItem<K extends SupplyChainCheckId>(
  id: K,
  reason: ReasonByCheck[K],
  status: PostureCheckStatus,
  copy: PostureCopy,
  context: PostureDetailContext,
): PostureCheckItem {
  const template = copy.checkDetails[id][reason];
  return {
    id,
    status,
    label: copy.checkLabels[id],
    detail: fillTokens(template, {
      days: context.days ?? 0,
      threshold: context.threshold,
      license: context.licenseLabel,
      count: context.count,
    }),
  };
}

/* ------------------------------------------------------------------ *
 * Evaluation
 * ------------------------------------------------------------------ */

/** Everything that stays the same across a whole batch. */
interface EvaluationContext {
  locale: SupplyChainPostureLocale;
  copy: PostureCopy;
  nowMs: number;
  evaluatedAt: string;
  threshold: number;
}

function prepareContext(options?: SupplyChainPostureOptions): EvaluationContext {
  const opts = options ?? {};
  const locale = resolveSupplyChainLocale(opts.locale);
  const nowMs = resolveNow(opts.now);
  return {
    locale,
    copy: COPY[locale],
    nowMs,
    evaluatedAt: new Date(nowMs).toISOString(),
    threshold: resolveStaleThreshold(opts.staleThresholdDays),
  };
}

function evaluateWithContext(
  repo: SupplyChainRepoInput,
  ctx: EvaluationContext,
): SupplyChainPostureReport {
  const copy = ctx.copy;
  const threshold = ctx.threshold;
  const source: SupplyChainRepoInput =
    repo && typeof repo === "object" ? repo : ({} as SupplyChainRepoInput);
  const rawName = redactSupplyChainSecrets(
    typeof source.fullName === "string" ? source.fullName.trim() : "",
  );

  const maintenance = evaluateMaintenance(source, ctx.nowMs, threshold);
  const license = evaluateLicense(source.licenseSpdx);
  const securityPolicy = evaluateSecurityPolicy(source.hasSecurityPolicy);
  const advisories = evaluateAdvisories(source.openSecurityAdvisories);
  const origin = evaluateOrigin(source);

  const context: PostureDetailContext = {
    days: maintenance.days,
    threshold,
    licenseLabel: redactSupplyChainSecrets(license.spdx ?? copy.unknownValue),
    count: advisories.count,
  };

  const checks: PostureCheckItem[] = [
    buildItem(
      "maintenance",
      maintenance.reason,
      maintenance.reason === "archived" ? "fail" : maintenance.reason === "active" ? "pass" : "warn",
      copy,
      context,
    ),
    buildItem(
      "license",
      license.reason,
      license.reason === "permissive"
        ? "pass"
        : license.reason === "weak_copyleft" || license.reason === "unknown"
          ? "warn"
          : "fail",
      copy,
      context,
    ),
    buildItem(
      "security_policy",
      securityPolicy,
      securityPolicy === "present" ? "pass" : securityPolicy === "absent" ? "fail" : "warn",
      copy,
      context,
    ),
    buildItem(
      "advisories",
      advisories.reason,
      advisories.reason === "open" ? "fail" : advisories.reason === "clear" ? "pass" : "warn",
      copy,
      context,
    ),
    buildItem(
      "origin_and_docs",
      origin,
      origin === "documented" ? "pass" : "warn",
      copy,
      context,
    ),
  ];

  let rawScore = 0;
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let blocked = false;
  for (const check of checks) {
    const weight = CHECK_WEIGHTS[check.id];
    if (check.status === "pass") {
      passCount += 1;
      rawScore += weight;
    } else if (check.status === "warn") {
      warnCount += 1;
      rawScore += weight / 2;
    } else {
      failCount += 1;
      // A missing security policy is a gap to review, not a known danger like the other failures.
      if (check.id !== "security_policy") blocked = true;
    }
  }
  const score = clampPostureScore(rawScore);

  let verdict: AdoptionVerdict;
  if (blocked || score < 55) verdict = "high_caution";
  else if (failCount > 0 || warnCount >= 2 || score < 80) verdict = "review_needed";
  else verdict = "ready";

  const displayName = rawName.length > 0 ? rawName : copy.ticket.unknownRepo;
  const summaryText = fillTokens(copy.summary, {
    repo: displayName,
    verdict: copy.verdictLabels[verdict],
    score,
    pass: passCount,
    warn: warnCount,
    fail: failCount,
  });

  return {
    locale: ctx.locale,
    evaluatedAt: ctx.evaluatedAt,
    fullName: rawName,
    verdict,
    verdictLabel: copy.verdictLabels[verdict],
    score,
    checks,
    passCount,
    warnCount,
    failCount,
    summaryText,
  };
}

/**
 * Evaluates one repository against the five fixed supply chain checks and
 * returns an adoption recommendation.
 *
 * The result is fully determined by the repository and the options: the same
 * input always produces the same report.
 */
export function evaluateSupplyChainPosture(
  repo: SupplyChainRepoInput,
  options?: SupplyChainPostureOptions,
): SupplyChainPostureReport {
  return evaluateWithContext(repo, prepareContext(options));
}

/**
 * Evaluates a list of repositories.
 *
 * A repository that repeats in another casing is counted once, and a name
 * that is not "owner/repo" is ignored. The reports are sorted by verdict
 * (high caution, then review needed, then ready) and, inside a verdict, by
 * ascending score.
 */
export function evaluateSupplyChainBatch(
  repos: readonly SupplyChainRepoInput[],
  options?: SupplyChainPostureOptions,
): SupplyChainBatchSummary {
  const ctx = prepareContext(options);
  const locale = ctx.locale;
  const copy = ctx.copy;

  const seen = new Set<string>();
  const reports: SupplyChainPostureReport[] = [];
  if (Array.isArray(repos)) {
    for (const repo of repos) {
      if (!repo || typeof repo !== "object") continue;
      const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
      if (!FULL_NAME_RE.test(fullName)) continue;
      const parts = fullName.split("/");
      if (parts.length !== 2) continue;
      let reserved = false;
      for (const part of parts) {
        if (RESERVED_NAMES.has(part.toLowerCase())) reserved = true;
      }
      if (reserved) continue;
      const key = fullName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      reports.push(evaluateWithContext(repo, ctx));
    }
  }

  const verdictOrder: Readonly<Record<AdoptionVerdict, number>> = {
    high_caution: 0,
    review_needed: 1,
    ready: 2,
  };
  reports.sort((left, right) => {
    const byVerdict = verdictOrder[left.verdict] - verdictOrder[right.verdict];
    if (byVerdict !== 0) return byVerdict;
    if (left.score !== right.score) return left.score - right.score;
    const leftName = left.fullName.toLowerCase();
    const rightName = right.fullName.toLowerCase();
    if (leftName !== rightName) return leftName < rightName ? -1 : 1;
    return left.fullName < right.fullName ? -1 : left.fullName > right.fullName ? 1 : 0;
  });

  const countsByVerdict: Record<AdoptionVerdict, number> = {
    ready: 0,
    review_needed: 0,
    high_caution: 0,
  };
  for (const report of reports) countsByVerdict[report.verdict] += 1;

  const summaryText = fillTokens(copy.batchSummary, {
    total: reports.length,
    ready: countsByVerdict.ready,
    review: countsByVerdict.review_needed,
    caution: countsByVerdict.high_caution,
  });

  return {
    locale,
    totalRepos: reports.length,
    countsByVerdict,
    reports,
    summaryText,
  };
}

/* ------------------------------------------------------------------ *
 * Ticket rendering
 * ------------------------------------------------------------------ */

/**
 * Renders one report as a Markdown evaluation sheet that can be pasted into a
 * selection issue or a pull request.
 *
 * The reader's private note is never part of the report, so it can never
 * reach this document. Every link is a public github.com page and every
 * credential-shaped string is masked.
 */
export function formatSupplyChainTicketMarkdown(report: SupplyChainPostureReport): string {
  const locale = resolveSupplyChainLocale(report?.locale);
  const copy = COPY[locale];
  const labels = copy.ticket;

  const slug = safeRepoSlug(report?.fullName);
  const verdict = isVerdict(report?.verdict) ? report.verdict : "high_caution";
  const verdictLabel = copy.verdictLabels[verdict];
  const score = clampPostureScore(report?.score);
  const checks = Array.isArray(report?.checks) ? report.checks : [];

  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  for (const check of checks) {
    if (check.status === "pass") passCount += 1;
    else if (check.status === "warn") warnCount += 1;
    else failCount += 1;
  }

  const evaluatedAt = typeof report?.evaluatedAt === "string" ? report.evaluatedAt : "";
  const summary = typeof report?.summaryText === "string" ? report.summaryText : "";
  const nameCell = slug ? CODE + slug + CODE : escapePostureMarkdown(labels.unknownRepo);

  const lines: string[] = [];
  lines.push("# " + labels.title + " — " + nameCell);
  lines.push("");
  lines.push("- **" + labels.repo + "**: " + nameCell);
  lines.push("- **" + labels.verdict + "**: " + verdictLabel);
  lines.push("- **" + labels.score + "**: " + score + " / 100");
  if (evaluatedAt) lines.push("- **" + labels.evaluatedAt + "**: " + escapePostureMarkdown(evaluatedAt));
  lines.push(
    "- **" +
      labels.counts +
      "**: " +
      copy.statusLabels.pass +
      " " +
      passCount +
      " · " +
      copy.statusLabels.warn +
      " " +
      warnCount +
      " · " +
      copy.statusLabels.fail +
      " " +
      failCount,
  );
  if (slug) lines.push("- **" + labels.projectPage + "**: https://github.com/" + slug);
  lines.push("");
  lines.push("## " + labels.summary);
  lines.push("");
  lines.push(escapePostureMarkdown(summary || labels.unknownRepo));
  lines.push("");
  lines.push("## " + labels.checklist);
  lines.push("");
  lines.push("| " + [labels.columnCheck, labels.columnStatus, labels.columnDetail].join(" | ") + " |");
  lines.push("| " + ["---", "---", "---"].join(" | ") + " |");
  for (const check of checks) {
    const id = isCheckId(check?.id) ? check.id : "maintenance";
    const status: PostureCheckStatus =
      check?.status === "pass" || check?.status === "warn" || check?.status === "fail"
        ? check.status
        : "warn";
    const label = typeof check?.label === "string" && check.label ? check.label : copy.checkLabels[id];
    const detail = typeof check?.detail === "string" ? check.detail : "";
    lines.push(
      "| " +
        [
          escapePostureMarkdown(label),
          copy.statusMarks[status] + " " + copy.statusLabels[status],
          escapePostureMarkdown(detail),
        ].join(" | ") +
        " |",
    );
  }
  lines.push("");
  lines.push("## " + labels.risks);
  lines.push("");
  lines.push("- " + escapePostureMarkdown(labels.disclaimer));
  lines.push("- " + escapePostureMarkdown(labels.nextSteps));
  lines.push("");

  return redactSupplyChainSecrets(lines.join("\n"));
}
