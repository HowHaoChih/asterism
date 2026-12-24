import { memo, useEffect, useId, useMemo, useState } from "react";
import { DrawerSectionHeader } from "./DrawerSectionHeader";

/**
 * SupplyChainPostureCard — the transparent face of the open-source supply chain posture check.
 *
 * The card is a pure view. It declares its own copy of the shapes the engine
 * (`supplyChainPosture.ts`) produces and never imports it; the host passes the report in.
 *
 * Everything the card shows is defensive: a broken number shows a dash, a repository
 * name that is not a plain `owner/repo` is shown as text and never becomes a link,
 * every progress bar is clamped into 0..100, and an unknown locale falls back to English.
 *
 * The team evaluation sheet is local on purpose: the card can render a complete,
 * redacted Markdown ticket without the engine, and every link it writes is a public
 * `https://github.com/owner/repo` page while every credential-shaped string is masked.
 */

/* ============================================================================
 * Types (mirrors of the engine shapes, kept local on purpose)
 * ========================================================================== */

/** The three adoption verdicts the engine can reach. */
export type AdoptionVerdict = "ready" | "review_needed" | "high_caution";

/** The state of one supply chain check. */
export type PostureCheckStatus = "pass" | "warn" | "fail";

/** The five checks the engine evaluates for every repository. */
export type SupplyChainCheckId =
  | "maintenance"
  | "license"
  | "security_policy"
  | "advisories"
  | "origin_and_docs";

export interface PostureCheckItemView {
  id: SupplyChainCheckId;
  status: PostureCheckStatus;
  label: string;
  detail: string;
}

export interface SupplyChainPostureReportView {
  evaluatedAt: string;
  fullName: string;
  verdict: AdoptionVerdict;
  verdictLabel?: string;
  score: number;
  checks: readonly PostureCheckItemView[];
  passCount: number;
  warnCount: number;
  failCount: number;
  summaryText?: string;
}

export interface SupplyChainPostureCardProps {
  report: SupplyChainPostureReportView;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The card starts expanded unless the host says otherwise. */
  defaultExpanded?: boolean;
  onToggleExpanded?: (expanded: boolean) => void;
  onFormatTicketMarkdown?: (report: SupplyChainPostureReportView) => string;
  onCopyTicket?: (markdown: string) => void | Promise<void>;
  onDownloadTicket?: (markdown: string, filename: string) => void;
  /** One section of the drawer: no card of its own, and the folding header all sections share. */
  embedded?: boolean;
}

/* ============================================================================
 * Constants
 * ========================================================================== */

/** The five checks, in the order the engine and the card list them. */
export const SUPPLY_CHAIN_CHECK_IDS = [
  "maintenance",
  "license",
  "security_policy",
  "advisories",
  "origin_and_docs",
] as const;

/** The three verdicts, in the order the risk grows. */
export const ADOPTION_VERDICTS = ["ready", "review_needed", "high_caution"] as const;

/** A dash for a figure that is not a number at all. */
const MISSING = "\u2014";

/** Written in place of anything that looks like a credential. */
export const SUPPLY_CHAIN_POSTURE_REDACTED = "[REDACTED]";

/* ============================================================================
 * Copy
 * ========================================================================== */

export interface SupplyChainPostureTicketCopy {
  title: string;
  evaluatedAt: string;
  verdict: string;
  score: string;
  project: string;
  checksTitle: string;
  checkColumn: string;
  statusColumn: string;
  detailColumn: string;
  summaryTitle: string;
  noSummary: string;
  conclusionTitle: string;
  advice: Record<AdoptionVerdict, string>;
  footer: string;
}

export interface SupplyChainPostureCopy {
  title: string;
  subtitle: string;
  verdicts: Record<AdoptionVerdict, string>;
  statusLabels: Record<PostureCheckStatus, string>;
  checkLabels: Record<SupplyChainCheckId, string>;
  scoreLabel: string;
  passLabel: string;
  warnLabel: string;
  failLabel: string;
  checksTitle: string;
  summaryLabel: string;
  emptyTitle: string;
  emptyBody: string;
  expandLabel: string;
  collapseLabel: string;
  repositoryLabel: string;
  evaluatedAtLabel: string;
  ticketTitle: string;
  ticketHint: string;
  copyTicketLabel: string;
  downloadTicketLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  copyUnavailableLabel: string;
  ticket: SupplyChainPostureTicketCopy;
}

export const SUPPLY_CHAIN_POSTURE_COPY: Record<string, SupplyChainPostureCopy> = {
  "zh-TW": {
    title: "開源供應鏈採用檢查",
    subtitle: "五大安全與治理檢查，一眼決定要不要採用這個專案。",
    verdicts: {
      ready: "可採用",
      review_needed: "需人工複核",
      high_caution: "高風險，建議暫緩",
    },
    statusLabels: { pass: "通過", warn: "警告", fail: "失敗" },
    checkLabels: {
      maintenance: "維護活躍度",
      license: "授權與商業條款",
      security_policy: "安全政策與回應",
      advisories: "已知漏洞與公告",
      origin_and_docs: "來源可信度與文件",
    },
    scoreLabel: "總分",
    passLabel: "通過",
    warnLabel: "警告",
    failLabel: "失敗",
    checksTitle: "五大檢查項目",
    summaryLabel: "摘要",
    emptyTitle: "還沒有檢查結果",
    emptyBody: "這個專案還沒有跑過供應鏈檢查，先跑一次再決定要不要採用。",
    expandLabel: "展開檢查細項",
    collapseLabel: "收合檢查細項",
    repositoryLabel: "專案",
    evaluatedAtLabel: "評估時間",
    ticketTitle: "團隊評估單",
    ticketHint:
      "匯出的評估單只包含公開的 GitHub 專案頁面連結，憑證樣式的字串會被遮罩。",
    copyTicketLabel: "複製評估單（Markdown）",
    downloadTicketLabel: "下載評估單（.md）",
    copiedLabel: "已複製到剪貼簿",
    copyFailedLabel: "複製失敗，請改用下載。",
    copyUnavailableLabel: "這個環境沒有剪貼簿權限，請改用下載。",
    ticket: {
      title: "供應鏈採用評估單",
      evaluatedAt: "評估時間",
      verdict: "採用結論",
      score: "總分",
      project: "專案頁面",
      checksTitle: "檢查項目",
      checkColumn: "檢查項目",
      statusColumn: "狀態",
      detailColumn: "說明",
      summaryTitle: "摘要",
      noSummary: "（引擎未提供摘要）",
      conclusionTitle: "結論",
      advice: {
        ready: "沒有失敗項目，最多只剩一項警告；請先查證該項，再進入採用流程。",
        review_needed: "有項目需要人工複核，請先釐清警告與失敗項目再決定是否採用。",
        high_caution: "有項目失敗，建議先暫緩採用，釐清風險後重新評估。",
      },
      footer:
        "本評估單由 Asterism 供應鏈 posture 引擎產生，只反映評估當下的公開中繼資料，僅供團隊選型參考。",
    },
  },
  "zh-CN": {
    title: "开源供应链采用检查",
    subtitle: "五大安全与治理检查，一眼决定要不要采用这个项目。",
    verdicts: {
      ready: "可采用",
      review_needed: "需人工复核",
      high_caution: "高风险，建议暂缓",
    },
    statusLabels: { pass: "通过", warn: "警告", fail: "失败" },
    checkLabels: {
      maintenance: "维护活跃度",
      license: "授权与商业条款",
      security_policy: "安全策略与响应",
      advisories: "已知漏洞与公告",
      origin_and_docs: "来源可信度与文档",
    },
    scoreLabel: "总分",
    passLabel: "通过",
    warnLabel: "警告",
    failLabel: "失败",
    checksTitle: "五大检查项目",
    summaryLabel: "摘要",
    emptyTitle: "还没有检查结果",
    emptyBody: "这个项目还没有跑过供应链检查，先跑一次再决定要不要采用。",
    expandLabel: "展开检查细项",
    collapseLabel: "收起检查细项",
    repositoryLabel: "项目",
    evaluatedAtLabel: "评估时间",
    ticketTitle: "团队评估单",
    ticketHint: "导出的评估单只包含公开的 GitHub 项目页链接，凭据样式的字符串会被遮罩。",
    copyTicketLabel: "复制评估单（Markdown）",
    downloadTicketLabel: "下载评估单（.md）",
    copiedLabel: "已复制到剪贴板",
    copyFailedLabel: "复制失败，请改用下载。",
    copyUnavailableLabel: "这个环境没有剪贴板权限，请改用下载。",
    ticket: {
      title: "供应链采用评估单",
      evaluatedAt: "评估时间",
      verdict: "采用结论",
      score: "总分",
      project: "项目页面",
      checksTitle: "检查项目",
      checkColumn: "检查项目",
      statusColumn: "状态",
      detailColumn: "说明",
      summaryTitle: "摘要",
      noSummary: "（引擎未提供摘要）",
      conclusionTitle: "结论",
      advice: {
        ready: "没有失败项目，最多只剩一项警告；请先查证该项，再进入采用流程。",
        review_needed: "有项目需要人工复核，请先厘清警告与失败项目再决定是否采用。",
        high_caution: "有项目失败，建议先暂缓采用，厘清风险后重新评估。",
      },
      footer:
        "本评估单由 Asterism 供应链 posture 引擎产生，只反映评估当下的公开元数据，仅供团队选型参考。",
    },
  },
  en: {
    title: "Supply chain adoption check",
    subtitle: "Five security and governance checks, and one decision about adopting this project.",
    verdicts: {
      ready: "Ready to adopt",
      review_needed: "Needs a human review",
      high_caution: "High risk — hold off",
    },
    statusLabels: { pass: "Pass", warn: "Warning", fail: "Fail" },
    checkLabels: {
      maintenance: "Maintenance activity",
      license: "License and commercial terms",
      security_policy: "Security policy and response",
      advisories: "Known advisories",
      origin_and_docs: "Origin trust and documentation",
    },
    scoreLabel: "Score",
    passLabel: "Pass",
    warnLabel: "Warning",
    failLabel: "Fail",
    checksTitle: "The five checks",
    summaryLabel: "Summary",
    emptyTitle: "No check results yet",
    emptyBody: "This project has not been through the supply chain check yet. Run it before you adopt.",
    expandLabel: "Show the checks",
    collapseLabel: "Hide the checks",
    repositoryLabel: "Project",
    evaluatedAtLabel: "Evaluated at",
    ticketTitle: "Team evaluation sheet",
    ticketHint:
      "The exported sheet only carries public GitHub project links, and credential-shaped strings are masked.",
    copyTicketLabel: "Copy evaluation sheet (Markdown)",
    downloadTicketLabel: "Download evaluation sheet (.md)",
    copiedLabel: "Copied to the clipboard",
    copyFailedLabel: "Copy failed, use the download instead.",
    copyUnavailableLabel: "No clipboard access here, use the download instead.",
    ticket: {
      title: "Supply chain adoption evaluation sheet",
      evaluatedAt: "Evaluated at",
      verdict: "Adoption verdict",
      score: "Score",
      project: "Project page",
      checksTitle: "Checks",
      checkColumn: "Check",
      statusColumn: "Status",
      detailColumn: "Detail",
      summaryTitle: "Summary",
      noSummary: "(the engine wrote no summary)",
      conclusionTitle: "Conclusion",
      advice: {
        ready: "No check failed and at most one shows a warning. Look into that one, then move into the adoption flow.",
        review_needed:
          "Some checks need a human review. Clear the warnings and failures before you decide to adopt.",
        high_caution:
          "At least one check fails. Hold off on adopting, resolve the risk, and evaluate again.",
      },
      footer:
        "This sheet is produced by the Asterism supply chain posture engine. It only reflects public metadata at evaluation time and is meant as a reference for team selection.",
    },
  },
  ja: {
    title: "オープンソースサプライチェーン採用チェック",
    subtitle: "5つの安全性・ガバナンスチェックで、採用するかが一目でわかります。",
    verdicts: {
      ready: "採用可",
      review_needed: "人による確認が必要",
      high_caution: "高リスク・見送り推奨",
    },
    statusLabels: { pass: "合格", warn: "要確認", fail: "不合格" },
    checkLabels: {
      maintenance: "メンテナンス状況",
      license: "ライセンスと商用条件",
      security_policy: "セキュリティ方針と対応",
      advisories: "既知の脆弱性と告知",
      origin_and_docs: "出所の信頼性とドキュメント",
    },
    scoreLabel: "スコア",
    passLabel: "合格",
    warnLabel: "要確認",
    failLabel: "不合格",
    checksTitle: "5つのチェック",
    summaryLabel: "要約",
    emptyTitle: "チェック結果はまだありません",
    emptyBody: "このプロジェクトはまだサプライチェーンチェックを受けていません。採用前に実行してください。",
    expandLabel: "チェック詳細を表示",
    collapseLabel: "チェック詳細を閉じる",
    repositoryLabel: "プロジェクト",
    evaluatedAtLabel: "評価日時",
    ticketTitle: "チーム評価シート",
    ticketHint:
      "書き出したシートには公開の GitHub プロジェクトページのリンクだけが含まれ、認証情報らしき文字列はマスクされます。",
    copyTicketLabel: "評価シートをコピー（Markdown）",
    downloadTicketLabel: "評価シートをダウンロード（.md）",
    copiedLabel: "クリップボードにコピーしました",
    copyFailedLabel: "コピーに失敗しました。ダウンロードを使ってください。",
    copyUnavailableLabel: "この環境ではクリップボードを使えません。ダウンロードを使ってください。",
    ticket: {
      title: "サプライチェーン採用評価シート",
      evaluatedAt: "評価日時",
      verdict: "採用判定",
      score: "スコア",
      project: "プロジェクトページ",
      checksTitle: "チェック",
      checkColumn: "チェック",
      statusColumn: "状態",
      detailColumn: "詳細",
      summaryTitle: "要約",
      noSummary: "（エンジンは要約を生成しませんでした）",
      conclusionTitle: "結論",
      advice: {
        ready: "不合格はなく、要確認は多くても1項目です。その項目を確認してから採用プロセスに進んでください。",
        review_needed:
          "人の確認が必要な項目があります。要確認と不合格の項目を解消してから採用を判断してください。",
        high_caution:
          "不合格の項目があります。採用を見送り、リスクを解消して再評価してください。",
      },
      footer:
        "このシートは Asterism サプライチェーン posture エンジンが生成したもので、評価時点の公開メタデータのみを反映します。チーム選定の参考としてお使いください。",
    },
  },
  ko: {
    title: "오픈소스 공급망 도입 점검",
    subtitle: "다섯 가지 보안·거버넌스 점검으로 도입 여부를 한눈에 판단하세요.",
    verdicts: {
      ready: "도입 가능",
      review_needed: "사람의 검토 필요",
      high_caution: "높은 위험 — 보류 권장",
    },
    statusLabels: { pass: "통과", warn: "주의", fail: "실패" },
    checkLabels: {
      maintenance: "유지보수 활동",
      license: "라이선스와 상업 조건",
      security_policy: "보안 정책과 대응",
      advisories: "알려진 취약점과 공지",
      origin_and_docs: "출처 신뢰성과 문서",
    },
    scoreLabel: "점수",
    passLabel: "통과",
    warnLabel: "주의",
    failLabel: "실패",
    checksTitle: "다섯 가지 점검",
    summaryLabel: "요약",
    emptyTitle: "아직 점검 결과가 없습니다",
    emptyBody: "이 프로젝트는 아직 공급망 점검을 받지 않았습니다. 도입 전에 먼저 점검하세요.",
    expandLabel: "점검 세부 보기",
    collapseLabel: "점검 세부 접기",
    repositoryLabel: "프로젝트",
    evaluatedAtLabel: "평가 시각",
    ticketTitle: "팀 평가 시트",
    ticketHint:
      "내보낸 시트에는 공개 GitHub 프로젝트 페이지 링크만 들어가고, 자격 증명처럼 보이는 문자열은 가려집니다.",
    copyTicketLabel: "평가 시트 복사 (Markdown)",
    downloadTicketLabel: "평가 시트 다운로드 (.md)",
    copiedLabel: "클립보드에 복사했습니다",
    copyFailedLabel: "복사에 실패했습니다. 다운로드를 사용하세요.",
    copyUnavailableLabel: "이 환경에서는 클립보드를 사용할 수 없습니다. 다운로드를 사용하세요.",
    ticket: {
      title: "공급망 도입 평가 시트",
      evaluatedAt: "평가 시각",
      verdict: "도입 결론",
      score: "점수",
      project: "프로젝트 페이지",
      checksTitle: "점검",
      checkColumn: "점검",
      statusColumn: "상태",
      detailColumn: "상세",
      summaryTitle: "요약",
      noSummary: "(엔진이 요약을 만들지 않았습니다)",
      conclusionTitle: "결론",
      advice: {
        ready: "실패한 항목이 없고 주의 항목은 많아야 하나입니다. 그 항목을 확인한 뒤 도입 절차로 넘어가세요.",
        review_needed:
          "사람이 확인할 항목이 있습니다. 주의 및 실패 항목을 정리한 뒤 도입 여부를 결정하세요.",
        high_caution:
          "실패한 항목이 있습니다. 도입을 보류하고 위험을 정리한 뒤 다시 평가하세요.",
      },
      footer:
        "이 시트는 Asterism 공급망 posture 엔진이 만든 것으로, 평가 시점의 공개 메타데이터만 반영합니다. 팀 선택 참고용으로 사용하세요.",
    },
  },
};

/**
 * The copy of one locale. An unknown locale falls back to English; a Chinese
 * script variant is kept instead of being dropped to English.
 */
export function supplyChainPostureCopy(locale?: string | null): SupplyChainPostureCopy {
  if (typeof locale !== "string") return SUPPLY_CHAIN_POSTURE_COPY.en;
  const trimmed = locale.trim();
  if (!trimmed) return SUPPLY_CHAIN_POSTURE_COPY.en;
  const direct = SUPPLY_CHAIN_POSTURE_COPY[trimmed];
  if (direct) return direct;
  const lower = trimmed.toLowerCase().replace(/_/g, "-");
  const byLower = Object.keys(SUPPLY_CHAIN_POSTURE_COPY).find(
    (key) => key.toLowerCase() === lower,
  );
  if (byLower) return SUPPLY_CHAIN_POSTURE_COPY[byLower];
  const base = lower.split("-")[0];
  if (base === "zh") {
    if (/hant|tw|hk|mo/.test(lower)) return SUPPLY_CHAIN_POSTURE_COPY["zh-TW"];
    if (/hans|cn|sg/.test(lower)) return SUPPLY_CHAIN_POSTURE_COPY["zh-CN"];
    return SUPPLY_CHAIN_POSTURE_COPY["zh-TW"];
  }
  const byBase = SUPPLY_CHAIN_POSTURE_COPY[base];
  return byBase ?? SUPPLY_CHAIN_POSTURE_COPY.en;
}

/**
 * The locale key the card actually renders in. An unknown locale falls back
 * to English; a Chinese script variant keeps its Chinese copy.
 */
export function resolvePostureLocale(locale?: string | null): string {
  if (typeof locale !== "string" || !locale.trim()) return "en";
  const trimmed = locale.trim();
  if (SUPPLY_CHAIN_POSTURE_COPY[trimmed]) return trimmed;
  const lower = trimmed.toLowerCase().replace(/_/g, "-");
  const byLower = Object.keys(SUPPLY_CHAIN_POSTURE_COPY).find(
    (key) => key.toLowerCase() === lower,
  );
  if (byLower) return byLower;
  const base = lower.split("-")[0];
  if (base === "zh") {
    if (/hant|tw|hk|mo/.test(lower)) return "zh-TW";
    if (/hans|cn|sg/.test(lower)) return "zh-CN";
    return "zh-TW";
  }
  const byBase = Object.keys(SUPPLY_CHAIN_POSTURE_COPY).find((key) => key === base);
  return byBase ?? "en";
}

/* ============================================================================
 * Numbers
 * ========================================================================== */

/** 0..100 as a whole number, clamped. Anything that is not a number shows a dash. */
export function formatPostureScore(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.min(100, Math.max(0, value))));
}

/** The same clamp, but for the number a progress bar reports. */
export function clampPostureScore(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** A count, clamped to whole numbers. Anything that is not a number shows a dash. */
export function formatPostureCount(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.max(0, value)));
}

/** The evaluation time in the reader's own format; text that is no date is shown as it is. */
export function formatEvaluatedAt(value: string, locale: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(time);
}

/** A verdict the card can show; anything unknown becomes a review. */
export function normalizeVerdict(verdict: unknown): AdoptionVerdict {
  return ADOPTION_VERDICTS.includes(verdict as AdoptionVerdict)
    ? (verdict as AdoptionVerdict)
    : "review_needed";
}

/** A status the card can show; anything unknown becomes a warning. */
export function normalizeCheckStatus(status: unknown): PostureCheckStatus {
  if (status === "pass" || status === "warn" || status === "fail") return status;
  return "warn";
}

/**
 * The three counters. A count that is not a number is taken from the check rows
 * instead, so a half-written report still shows the truth it carries.
 */
export function resolveCheckCounts(report: SupplyChainPostureReportView): {
  pass: number;
  warn: number;
  fail: number;
} {
  const rawChecks = report?.checks;
  const checks: readonly PostureCheckItemView[] = Array.isArray(rawChecks)
    ? (rawChecks as readonly PostureCheckItemView[])
    : [];
  const counted = { pass: 0, warn: 0, fail: 0 };
  for (const check of checks) {
    if (!check) continue;
    const status = normalizeCheckStatus(check.status);
    counted[status] += 1;
  }
  const pick = (reported: number, derived: number): number =>
    typeof reported === "number" && Number.isFinite(reported)
      ? Math.max(0, Math.round(reported))
      : derived;
  return {
    pass: pick(report?.passCount, counted.pass),
    warn: pick(report?.warnCount, counted.warn),
    fail: pick(report?.failCount, counted.fail),
  };
}

/* ============================================================================
 * Repository names
 * ========================================================================== */

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Names that must never reach a lookup table, even in a Map. */
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);

/** GitHub's own limits, so that a link can never point at something impossible. */
const MAX_OWNER_LENGTH = 39;
const MAX_REPO_LENGTH = 100;

/** Whether a full name is a plain `owner/repo` that may become a link. */
export function isSafeRepoFullName(fullName: unknown): fullName is string {
  if (typeof fullName !== "string") return false;
  const raw = fullName.trim();
  if (!raw || raw.length > MAX_OWNER_LENGTH + 1 + MAX_REPO_LENGTH) return false;
  if (!FULL_NAME_PATTERN.test(raw)) return false;
  const parts = raw.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!owner || !repo) return false;
  if (owner.length > MAX_OWNER_LENGTH || repo.length > MAX_REPO_LENGTH) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  for (const part of parts) {
    if (RESERVED_NAMES.has(part.toLowerCase())) return false;
  }
  return true;
}

/** A full name with every character that cannot belong to one removed. */
export function sanitizeRepoFullName(fullName: unknown): string {
  if (typeof fullName !== "string") return "";
  return fullName.replace(/[^A-Za-z0-9_./-]/g, "").slice(0, MAX_OWNER_LENGTH + 1 + MAX_REPO_LENGTH);
}

/** The public page of a repository, or an empty string when the name is unusable. */
export function repoProjectUrl(fullName: unknown): string {
  return isSafeRepoFullName(fullName) ? `https://github.com/${fullName.trim()}` : "";
}

/* ============================================================================
 * Markdown safety
 * ========================================================================== */

const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{12,}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{12,}/g,
];

/**
 * A sentinel that survives the escaping: it uses a private-use code point,
 * which the control-character filter leaves alone.
 */
const REDACTION_SENTINEL = "\uE000REDACTED\uE000";

/** Replaces credential-shaped text with the placeholder. */
export function redactPostureSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let out = value.replace(/(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, SUPPLY_CHAIN_POSTURE_REDACTED);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SUPPLY_CHAIN_POSTURE_REDACTED);
  return out;
}

/** Makes a value safe as one piece of Markdown text. */
export function escapePostureText(value: unknown): string {
  if (typeof value !== "string") return "";
  const guarded = redactPostureSecrets(value)
    .split(SUPPLY_CHAIN_POSTURE_REDACTED)
    .join(REDACTION_SENTINEL);
  const out = guarded
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/[\\`*_[\]<>|]/g, (character) => "\\" + character)
    .split(REDACTION_SENTINEL)
    .join(SUPPLY_CHAIN_POSTURE_REDACTED);
  return redactPostureSecrets(out).trim();
}

/** A code span marker, kept out of the template literals on purpose. */
const CODE = String.fromCharCode(96);

/** The file name of an exported evaluation sheet. */
export function postureTicketFilename(fullName?: string | null): string {
  const raw = typeof fullName === "string" ? fullName : "";
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug ? `posture-${slug}.md` : "posture-supply-chain-review.md";
}

/**
 * The built-in evaluation sheet generator: no dependency, no engine, no network.
 *
 * Every link it writes is a public `https://github.com/owner/repo` page, and every
 * credential-shaped string is masked before it can reach the document.
 */
export function buildFallbackTicketMarkdown(
  report: SupplyChainPostureReportView,
  copy: SupplyChainPostureCopy = SUPPLY_CHAIN_POSTURE_COPY.en,
): string {
  const labels = copy.ticket;
  const verdict = normalizeVerdict(report?.verdict);
  const verdictLabel =
    typeof report?.verdictLabel === "string" && report.verdictLabel.trim()
      ? escapePostureText(report.verdictLabel)
      : escapePostureText(copy.verdicts[verdict]);
  const evaluatedAt = typeof report?.evaluatedAt === "string" ? report.evaluatedAt : "";
  const summary = typeof report?.summaryText === "string" ? report.summaryText : "";
  const rawChecks = report?.checks;
  const checks: readonly PostureCheckItemView[] = Array.isArray(rawChecks)
    ? (rawChecks as readonly PostureCheckItemView[])
    : [];
  const safeName = isSafeRepoFullName(report?.fullName);
  const repoName = safeName
    ? report.fullName.trim()
    : sanitizeRepoFullName(report?.fullName) || MISSING;

  const lines: string[] = [];
  const headingName = safeName ? CODE + repoName + CODE : escapePostureText(repoName);
  lines.push("# " + labels.title + ": " + headingName);
  lines.push("");
  if (evaluatedAt) lines.push("- **" + labels.evaluatedAt + "**: " + escapePostureText(evaluatedAt));
  lines.push("- **" + labels.verdict + "**: " + verdictLabel);
  lines.push("- **" + labels.score + "**: " + formatPostureScore(report?.score) + " / 100");
  if (safeName) lines.push("- **" + labels.project + "**: " + repoProjectUrl(repoName));
  lines.push("");
  lines.push("## " + labels.checksTitle);
  lines.push("");
  lines.push(
    "| " +
      [labels.checkColumn, labels.statusColumn, labels.detailColumn].join(" | ") +
      " |",
  );
  lines.push("| " + ["---", "---", "---"].join(" | ") + " |");
  for (const check of checks) {
    if (!check) continue;
    const status = normalizeCheckStatus(check.status);
    const label =
      typeof check.label === "string" && check.label.trim()
        ? escapePostureText(check.label)
        : escapePostureText(copy.checkLabels[check.id] ?? check.id);
    const detail =
      typeof check.detail === "string" && check.detail.trim()
        ? escapePostureText(check.detail)
        : MISSING;
    lines.push("| " + [label, escapePostureText(copy.statusLabels[status]), detail].join(" | ") + " |");
  }
  lines.push("");
  lines.push("## " + labels.summaryTitle);
  lines.push("");
  lines.push(summary.trim() ? escapePostureText(summary) : "_" + labels.noSummary + "_");
  lines.push("");
  lines.push("## " + labels.conclusionTitle);
  lines.push("");
  lines.push(escapePostureText(labels.advice[verdict]));
  lines.push("");
  lines.push("---");
  lines.push(escapePostureText(labels.footer));
  lines.push("");

  return redactPostureSecrets(lines.join("\n"));
}

/* ============================================================================
 * Component
 * ========================================================================== */

type CopyState = "idle" | "copied" | "failed" | "unavailable";

/**
 * Saves the evaluation sheet as a file without a dependency: one blob, one anchor,
 * one click. Returns whether the browser could do it; a host without object URLs
 * simply loses the download and keeps the copy path.
 */
export function triggerPostureDownload(markdown: string, filename: string): boolean {
  try {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

const VERDICT_TONE: Record<AdoptionVerdict, string> = {
  ready: "var(--status-ok)",
  review_needed: "var(--status-warn)",
  high_caution: "var(--status-danger)",
};

/** The badge of a verdict, told apart from the others by more than colour. */
function verdictStyle(verdict: AdoptionVerdict): { background: string; color: string; border: string } {
  if (verdict === "ready") {
    return {
      background: "var(--status-ok-soft)",
      color: "var(--ink)",
      border: "1px solid var(--status-ok)",
    };
  }
  if (verdict === "high_caution") {
    return {
      background: "var(--status-danger-soft)",
      color: "var(--ink)",
      border: "1px solid var(--status-danger)",
    };
  }
  return {
    background: "var(--status-warn-soft)",
    color: "var(--ink)",
    border: "1px solid var(--status-warn)",
  };
}

/** The badge of a check status, told apart from the others by more than colour. */
function statusStyle(status: PostureCheckStatus): { background: string; color: string; border: string } {
  if (status === "pass") {
    return {
      background: "var(--status-ok-soft)",
      color: "var(--ink)",
      border: "1px solid var(--status-ok)",
    };
  }
  if (status === "fail") {
    return {
      background: "var(--status-danger-soft)",
      color: "var(--ink)",
      border: "1px solid var(--status-danger)",
    };
  }
  return {
    background: "var(--status-warn-soft)",
    color: "var(--ink)",
    border: "1px solid var(--status-warn)",
  };
}

function SupplyChainPostureCardInner({
  report,
  locale = "en",
  defaultExpanded = true,
  onToggleExpanded,
  onFormatTicketMarkdown,
  onCopyTicket,
  onDownloadTicket,
  embedded = false,
}: SupplyChainPostureCardProps) {
  const copy = supplyChainPostureCopy(locale);
  const rawId = useId();
  const titleId = `posture-${rawId.replace(/[^A-Za-z0-9_-]/g, "")}`;

  const [expanded, setExpanded] = useState(defaultExpanded !== false);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  // The host owns the default; when it changes, follow it.
  useEffect(() => {
    setExpanded(defaultExpanded !== false);
  }, [defaultExpanded]);

  const verdict = normalizeVerdict(report?.verdict);
  const scoreValue = clampPostureScore(report?.score);
  const scoreText = formatPostureScore(report?.score);
  const counts = useMemo(() => resolveCheckCounts(report), [report]);
  const checks = useMemo(() => {
    const rawChecks = report?.checks;
    const list: readonly PostureCheckItemView[] = Array.isArray(rawChecks)
      ? (rawChecks as readonly PostureCheckItemView[])
      : [];
    return list.filter((check) => Boolean(check));
  }, [report]);

  const repoName = isSafeRepoFullName(report?.fullName)
    ? report.fullName.trim()
    : sanitizeRepoFullName(report?.fullName);
  const verdictText =
    typeof report?.verdictLabel === "string" && report.verdictLabel.trim()
      ? report.verdictLabel.trim()
      : copy.verdicts[verdict];
  const summary = typeof report?.summaryText === "string" ? report.summaryText.trim() : "";
  const evaluatedAt = typeof report?.evaluatedAt === "string" ? report.evaluatedAt : "";

  const toggleText = expanded ? copy.collapseLabel : copy.expandLabel;

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    onToggleExpanded?.(next);
  };

  const buildMarkdown = (): string => {
    if (typeof onFormatTicketMarkdown === "function") {
      const produced = onFormatTicketMarkdown(report);
      if (typeof produced === "string") return produced;
    }
    return buildFallbackTicketMarkdown(report, copy);
  };

  const handleCopy = async () => {
    const markdown = buildMarkdown();
    if (typeof onCopyTicket === "function") {
      try {
        await onCopyTicket(markdown);
        setCopyState("copied");
      } catch {
        setCopyState("failed");
      }
      return;
    }
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      setCopyState("unavailable");
      return;
    }
    try {
      await clipboard.writeText(markdown);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const handleDownload = () => {
    const markdown = buildMarkdown();
    const filename = postureTicketFilename(report?.fullName);
    if (typeof onDownloadTicket === "function") {
      onDownloadTicket(markdown, filename);
      return;
    }
    triggerPostureDownload(markdown, filename);
  };

  const statusText =
    copyState === "copied"
      ? copy.copiedLabel
      : copyState === "failed"
        ? copy.copyFailedLabel
        : copyState === "unavailable"
          ? copy.copyUnavailableLabel
          : "";

  const countRows = [
    ["pass", counts.pass, copy.passLabel],
    ["warn", counts.warn, copy.warnLabel],
    ["fail", counts.fail, copy.failLabel],
  ] as const;
  const panelId = titleId + "-checks";
  const origin = (
    <>
      <span className="min-w-0 font-mono-code text-[12.5px] [overflow-wrap:anywhere]" style={{ color: "var(--ink-secondary)" }} data-testid="posture-repo">
        {repoName || MISSING}
      </span>
      {evaluatedAt ? (
        <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }} data-testid="posture-evaluated-at">
          {copy.evaluatedAtLabel} {formatEvaluatedAt(evaluatedAt, resolvePostureLocale(locale))}
        </span>
      ) : null}
    </>
  );

  return (
    <section
      className="@container min-w-0"
      aria-labelledby={titleId}
      lang={resolvePostureLocale(locale)}
      data-testid="supply-chain-posture-card"
      data-verdict={verdict}
    >
      {/* Overview --------------------------------------------------------- */}
      {embedded ? (
        <DrawerSectionHeader
          title={copy.title}
          titleId={titleId}
          expanded={expanded}
          panelId={panelId}
          toggleLabel={toggleText + " \u2014 " + copy.title}
          toggleTestId="posture-toggle"
          onToggle={handleToggle}
        >
          <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
            <span
              data-testid="posture-verdict"
              className="badge-subtle"
              style={{ background: verdictStyle(verdict).background, color: "var(--ink)" }}
            >
              {verdictText}
            </span>
            <span className="tabular font-medium text-[var(--ink)]" data-testid="posture-score-value">
              {copy.scoreLabel} {scoreText}
            </span>
            <dl className="m-0 flex flex-wrap gap-x-2.5" data-testid="posture-counts">
              {countRows.map(([key, value, label]) => (
                <div key={key} className="flex gap-1 text-[var(--ink-muted)]">
                  <dt>{label}</dt>
                  <dd className="tabular m-0" data-testid={"posture-count-" + key}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div
            role="progressbar"
            aria-label={copy.scoreLabel + ": " + scoreText}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={scoreValue}
            aria-valuetext={scoreText}
            data-testid="posture-score"
            className="mt-2 h-1 overflow-hidden rounded-full"
            style={{ background: "color-mix(in srgb, var(--ink) 12%, transparent)" }}
          >
            <div
              className="h-full rounded-full"
              style={{ width: scoreValue + "%", background: VERDICT_TONE[verdict] }}
            />
          </div>
          {/* The drawer already names the project; sighted readers get the line with the checks. */}
          <p className={expanded ? "m-0 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1" : "sr-only"}>
            {origin}
          </p>
        </DrawerSectionHeader>
      ) : (
        <div className="card-surface min-w-0 px-4 py-4 sm:px-5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 grow basis-[220px]">
              <h3 id={titleId} className="m-0 text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
                {copy.title}
              </h3>
              <p className="mt-0.5 mb-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {copy.subtitle}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span
                data-testid="posture-verdict"
                className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px] font-medium"
                style={verdictStyle(verdict)}
              >
                {verdictText}
              </span>
              <button
                type="button"
                onClick={handleToggle}
                aria-expanded={expanded}
                aria-controls={panelId}
                aria-label={toggleText + " \u2014 " + copy.title}
                data-testid="posture-toggle"
                className="btn-ghost shrink-0"
                style={{ padding: "6px 12px", minHeight: "24px" }}
              >
                {toggleText}
              </button>
            </div>
          </div>

          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {origin}
          </div>

          <div className="mt-3 flex min-w-0 items-center gap-3">
            <div
              role="progressbar"
              aria-label={copy.scoreLabel + ": " + scoreText}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={scoreValue}
              aria-valuetext={scoreText}
              data-testid="posture-score"
              className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
              style={{ background: "var(--surface-subtle)" }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: scoreValue + "%", background: "var(--starlight)" }}
              />
            </div>
            <span
              className="tabular shrink-0 text-[12px]"
              style={{ color: "var(--ink-secondary)" }}
              data-testid="posture-score-value"
            >
              {copy.scoreLabel} {scoreText}
            </span>
          </div>

          <dl className="mt-3 flex min-w-0 flex-wrap gap-x-4 gap-y-2" data-testid="posture-counts">
            {countRows.map(([key, value, label]) => (
              <div key={key} className="min-w-0">
                <dt className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                  {label}
                </dt>
                <dd
                  className="tabular mt-0.5 text-[14px] font-semibold"
                  style={{ color: "var(--ink)" }}
                  data-testid={"posture-count-" + key}
                >
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* The five checks -------------------------------------------------- */}
      {expanded ? (
        <div
          className={embedded ? "drawer-section-body" : "mt-3"}
          id={panelId}
          data-testid="posture-checks-panel"
        >
          <h4 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
            {copy.checksTitle}
          </h4>
          {checks.length === 0 ? (
            <div className="card-surface mt-2 min-w-0 px-4 py-6 text-center" data-testid="posture-empty">
              <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
                {copy.emptyTitle}
              </p>
              <p className="mt-1 mb-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {copy.emptyBody}
              </p>
            </div>
          ) : (
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0" data-testid="posture-checks">
              {checks.map((check, index) => {
                const status = normalizeCheckStatus(check.status);
                const label =
                  typeof check.label === "string" && check.label.trim()
                    ? check.label
                    : copy.checkLabels[check.id] ?? check.id;
                const detail =
                  typeof check.detail === "string" && check.detail.trim() ? check.detail : MISSING;
                return (
                  <li
                    key={check.id + "-" + index}
                    data-testid={"posture-check-" + check.id}
                    data-check-id={check.id}
                    data-check-row="true"
                    data-status={status}
                    className="card-surface min-w-0 px-4 py-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        data-testid={"posture-check-status-" + check.id}
                        className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                        style={statusStyle(status)}
                      >
                        {copy.statusLabels[status]}
                      </span>
                      <span
                        data-testid={"posture-check-label-" + check.id}
                        className="min-w-0 break-words text-[12.5px] font-medium"
                        style={{ color: "var(--ink)" }}
                      >
                        {label}
                      </span>
                    </div>
                    <p
                      data-testid={"posture-check-detail-" + check.id}
                      className="mt-1 mb-0 text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {detail}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}

          {summary ? (
            <p
              className="mt-3 mb-0 text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
              style={{ color: "var(--ink-secondary)" }}
              data-testid="posture-summary"
            >
              <span className="font-medium">{copy.summaryLabel}</span> {summary}
            </p>
          ) : null}

          {/* Team evaluation sheet -------------------------------------------- */}
          <div className="card-surface mt-3 min-w-0 px-4 py-4 sm:px-5" data-testid="posture-ticket-section">
            <h4 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              {copy.ticketTitle}
            </h4>
            <p className="mt-1 mb-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
              {copy.ticketHint}
            </p>
            <div className="mt-3 flex min-w-0 flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleCopy();
                }}
                aria-label={copy.copyTicketLabel + ": " + copy.ticketTitle}
                className="btn-secondary shrink-0"
                style={{ padding: "6px 12px", minHeight: "24px" }}
                data-testid="posture-copy-ticket"
              >
                {copy.copyTicketLabel}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                aria-label={copy.downloadTicketLabel + ": " + copy.ticketTitle}
                className="btn-ghost shrink-0"
                style={{ padding: "6px 12px", minHeight: "24px" }}
                data-testid="posture-download-ticket"
              >
                {copy.downloadTicketLabel}
              </button>
            </div>
            {/* The live region is there from the start: one that arrives with its text is not read out. */}
            <div role="status">
              {statusText ? (
                <p
                  className="mt-2 mb-0 text-[11.5px]"
                  style={{ color: "var(--ink-secondary)" }}
                  data-testid="posture-copy-status"
                >
                  {statusText}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The supply chain posture, made visible: three verdicts, five checks and an
 * evaluation sheet you can drop straight into a team issue.
 */
export const SupplyChainPostureCard = memo(SupplyChainPostureCardInner);
