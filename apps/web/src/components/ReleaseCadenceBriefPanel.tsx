import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { downloadTextFile } from "../lib/download";

/* ============================================================================
 * ReleaseCadenceBriefPanel: the weekly upgrade and maintenance risk brief.
 *
 * The panel is a pure view. It declares the data shapes it needs on purpose and
 * never imports the cadence engine, so it can be rendered from a preview, a test
 * or a future library view before the engine is wired in.
 *
 * It answers one question per week: which tracked projects need attention now
 * (security hotfixes), which ones jumped a major version, which ones went quiet,
 * and what the whole release rhythm looks like. The answer can leave the panel
 * as a redacted Markdown brief.
 * ========================================================================== */

/** How often a repository ships. */
export type ReleaseCadenceTier = "rapid" | "regular" | "seasonal" | "sporadic" | "stale";

/** What the weekly brief suggests doing with a repository. */
export type UpgradeActionPriority =
  | "urgent_security"
  | "major_upgrade"
  | "routine_update"
  | "stale_audit";

export interface RepoReleaseCadenceProfileView {
  fullName: string;
  language: string | null;
  archived: boolean;
  stableReleaseCount: number;
  prereleaseCount: number;
  latestStableTag: string | null;
  latestReleaseTag: string | null;
  latestPublishedAt: string | null;
  daysSinceLastRelease: number | null;
  medianIntervalDays: number | null;
  nextExpectedReleaseIso: string | null;
  cadenceTier: ReleaseCadenceTier;
  cadenceLabel?: string;
  priority: UpgradeActionPriority | null;
  majorJumpPending: boolean;
  securityFlagged: boolean;
}

export interface WeeklyUpgradeBriefReportView {
  evaluatedAt: string;
  totalRepos: number;
  profiles: readonly RepoReleaseCadenceProfileView[];
  cadenceCounts: Record<ReleaseCadenceTier, number>;
  urgentSecurityRepos: readonly RepoReleaseCadenceProfileView[];
  majorUpgradeRepos: readonly RepoReleaseCadenceProfileView[];
  staleAuditRepos: readonly RepoReleaseCadenceProfileView[];
  summaryText?: string;
}

export interface ReleaseCadenceBriefPanelProps {
  report: WeeklyUpgradeBriefReportView;
  locale?: string;
  /** Lets the host format the brief itself; the built-in generator is the fallback. */
  onFormatMarkdown?: (report: WeeklyUpgradeBriefReportView) => string;
  onSelectRepo?: (fullName: string) => void;
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  onDownloadMarkdown?: (markdown: string, filename: string) => void;
}

/** A dash for a figure that is not a number at all. */
const MISSING = "—";

/** The only link the built-in brief is allowed to carry. */
const GITHUB_BASE = "https://github.com/";

/** A GitHub "owner/repo" pair. Anything else is dropped instead of rendered. */
const REPO_NAME = /^[A-Za-z0-9._-]{1,120}\/[A-Za-z0-9._-]{1,120}$/;

const TABS = ["urgent", "major", "stale", "all"] as const;
type CadenceTab = (typeof TABS)[number];

const TIERS = ["rapid", "regular", "seasonal", "sporadic", "stale"] as const;
type CadenceFilter = "all" | ReleaseCadenceTier;

const FILTERS: readonly CadenceFilter[] = ["all", ...TIERS];

const tabId = (id: string) => `release-cadence-brief-tab-${id}`;
const panelId = (id: string) => `release-cadence-brief-panel-${id}`;

/** Every string of the panel, for the five supported locales. */
export interface ReleaseCadenceBriefCopy {
  title: string;
  subtitle: string;
  kpiAriaLabel: string;
  kpiTotal: string;
  kpiUrgent: string;
  kpiMajor: string;
  kpiStale: string;
  summaryLabel: string;
  copyButton: string;
  downloadButton: string;
  copiedStatus: string;
  copyFailedStatus: string;
  tabsAriaLabel: string;
  tabUrgent: string;
  tabMajor: string;
  tabStale: string;
  tabAll: string;
  cadenceFilterLabel: string;
  cadenceAll: string;
  cadence: Record<ReleaseCadenceTier, string>;
  flags: { major: string; security: string; archived: string };
  medianInterval: string;
  daysSince: string;
  nextExpected: string;
  overdue: string;
  openDetails: string;
  empty: { urgent: string; major: string; stale: string; all: string };
  emptyTotal: string;
  briefTitle: string;
  sectionUrgent: string;
  sectionMajor: string;
  sectionStale: string;
  sectionAll: string;
  none: string;
  days: (n: number) => string;
  generatedSummary: (counts: {
    total: number;
    urgent: number;
    major: number;
    stale: number;
  }) => string;
}

const COPY: Record<string, ReleaseCadenceBriefCopy> = {
  "zh-TW": {
    title: "每週升級與維護風險簡報",
    subtitle:
      "依發布節奏整理追蹤中的專案：先處理資安急件，再看主版號跳升，最後複查長期停更。",
    kpiAriaLabel: "發布概況",
    kpiTotal: "追蹤專案",
    kpiUrgent: "資安急件",
    kpiMajor: "主版跳升",
    kpiStale: "長期停更",
    summaryLabel: "本週摘要",
    copyButton: "複製 Markdown 簡報",
    downloadButton: "下載簡報",
    copiedStatus: "已複製 Markdown 簡報到剪貼簿。",
    copyFailedStatus: "複製失敗，請改用下載簡報。",
    tabsAriaLabel: "升級檢視",
    tabUrgent: "資安急件",
    tabMajor: "主版號跳升",
    tabStale: "停更待稽核",
    tabAll: "全部專案",
    cadenceFilterLabel: "發布節奏篩選",
    cadenceAll: "全部節奏",
    cadence: {
      rapid: "高頻發布",
      regular: "常規發布",
      seasonal: "季節性發布",
      sporadic: "零星發布",
      stale: "停更",
    },
    flags: { major: "主版跳升", security: "資安", archived: "已封存" },
    medianInterval: "中位發布間隔",
    daysSince: "距上次發布",
    nextExpected: "下次預估",
    overdue: "已逾期",
    openDetails: "開啟專案",
    empty: {
      urgent: "本週沒有資安急件，所有追蹤中的專案都已落在安全版本上。",
      major: "沒有需要跨主版號升級的專案，維持目前版本即可。",
      stale: "沒有停更過久的專案，發布節奏保持健康。",
      all: "目前沒有追蹤中的專案可以整理發布節奏。",
    },
    emptyTotal: "尚未追蹤任何專案，加入星標後就會出現每週升級簡報。",
    briefTitle: "每週升級與維護風險簡報",
    sectionUrgent: "資安急件",
    sectionMajor: "主版號跳升",
    sectionStale: "長期停更待稽核",
    sectionAll: "全部專案發布節奏",
    none: "（本週無）",
    days: (n) => `${n} 天`,
    generatedSummary: ({ total, urgent, major, stale }) =>
      `本週共追蹤 ${total} 個專案，其中資安急件 ${urgent} 個、主版號跳升 ${major} 個、長期停更 ${stale} 個。`,
  },
  "zh-CN": {
    title: "每周升级与维护风险简报",
    subtitle:
      "按发布节奏整理追踪中的项目：先处理安全急件，再看主版本号跳升，最后复查长期停更。",
    kpiAriaLabel: "发布概况",
    kpiTotal: "追踪项目",
    kpiUrgent: "安全急件",
    kpiMajor: "主版本跳升",
    kpiStale: "长期停更",
    summaryLabel: "本周摘要",
    copyButton: "复制 Markdown 简报",
    downloadButton: "下载简报",
    copiedStatus: "已复制 Markdown 简报到剪贴板。",
    copyFailedStatus: "复制失败，请改用下载简报。",
    tabsAriaLabel: "升级检视",
    tabUrgent: "安全急件",
    tabMajor: "主版本号跳升",
    tabStale: "停更待审计",
    tabAll: "全部项目",
    cadenceFilterLabel: "发布节奏筛选",
    cadenceAll: "全部节奏",
    cadence: {
      rapid: "高频发布",
      regular: "常规发布",
      seasonal: "季节性发布",
      sporadic: "零星发布",
      stale: "停更",
    },
    flags: { major: "主版本跳升", security: "安全", archived: "已归档" },
    medianInterval: "中位发布间隔",
    daysSince: "距上次发布",
    nextExpected: "下次预估",
    overdue: "已逾期",
    openDetails: "打开项目",
    empty: {
      urgent: "本周没有安全急件，所有追踪中的项目都已落在安全版本上。",
      major: "没有需要跨主版本升级的项目，保持目前版本即可。",
      stale: "没有停更过久的项目，发布节奏保持健康。",
      all: "目前没有追踪中的项目可以整理发布节奏。",
    },
    emptyTotal: "尚未追踪任何项目，加入星标后就会出现每周升级简报。",
    briefTitle: "每周升级与维护风险简报",
    sectionUrgent: "安全急件",
    sectionMajor: "主版本号跳升",
    sectionStale: "长期停更待审计",
    sectionAll: "全部项目发布节奏",
    none: "（本周无）",
    days: (n) => `${n} 天`,
    generatedSummary: ({ total, urgent, major, stale }) =>
      `本周共追踪 ${total} 个项目，其中安全急件 ${urgent} 个、主版本号跳升 ${major} 个、长期停更 ${stale} 个。`,
  },
  en: {
    title: "Weekly upgrade and maintenance risk brief",
    subtitle:
      "Tracked projects sorted by release rhythm: security hotfixes first, then major version jumps, then anything that went quiet.",
    kpiAriaLabel: "Release overview",
    kpiTotal: "Tracked projects",
    kpiUrgent: "Security urgent",
    kpiMajor: "Major jump",
    kpiStale: "Stale audit",
    summaryLabel: "This week",
    copyButton: "Copy Markdown brief",
    downloadButton: "Download brief",
    copiedStatus: "Markdown brief copied to the clipboard.",
    copyFailedStatus: "Copying failed. Download the brief instead.",
    tabsAriaLabel: "Upgrade views",
    tabUrgent: "Security urgent",
    tabMajor: "Major jump",
    tabStale: "Stale audit",
    tabAll: "All projects",
    cadenceFilterLabel: "Release cadence filter",
    cadenceAll: "All cadences",
    cadence: {
      rapid: "Rapid",
      regular: "Regular",
      seasonal: "Seasonal",
      sporadic: "Sporadic",
      stale: "Stale",
    },
    flags: { major: "Major jump", security: "Security", archived: "Archived" },
    medianInterval: "Median interval",
    daysSince: "Days since release",
    nextExpected: "Next expected",
    overdue: "overdue",
    openDetails: "Open project",
    empty: {
      urgent: "No security emergencies this week. Every tracked project sits on a safe release.",
      major: "No project needs a major version upgrade. The current versions are fine.",
      stale: "No project has gone quiet for too long. The release rhythm looks healthy.",
      all: "No tracked project yet, so there is no release rhythm to summarise.",
    },
    emptyTotal: "No project is tracked yet. Star a repository and the weekly brief appears.",
    briefTitle: "Weekly upgrade and maintenance risk brief",
    sectionUrgent: "Security urgent",
    sectionMajor: "Major version jump",
    sectionStale: "Stale audit",
    sectionAll: "Release rhythm of every project",
    none: "none this week",
    days: (n) => `${n} ${n === 1 ? "day" : "days"}`,
    generatedSummary: ({ total, urgent, major, stale }) =>
      `${total} tracked projects this week: ${urgent} security urgent, ${major} major version jumps, ${stale} stale audits.`,
  },
  ja: {
    title: "週次のアップグレード保守リスクブリーフ",
    subtitle:
      "追跡中のプロジェクトをリリースリズム順に整理します。まずセキュリティの緊急対応、次にメジャーバージョンの更新、最後に長期の更新停止を確認します。",
    kpiAriaLabel: "リリース概況",
    kpiTotal: "追跡プロジェクト",
    kpiUrgent: "セキュリティ緊急",
    kpiMajor: "メジャー更新",
    kpiStale: "長期停止",
    summaryLabel: "今週の要約",
    copyButton: "Markdown ブリーフをコピー",
    downloadButton: "ブリーフをダウンロード",
    copiedStatus: "Markdown ブリーフをクリップボードにコピーしました。",
    copyFailedStatus: "コピーに失敗しました。ダウンロードしてください。",
    tabsAriaLabel: "アップグレード表示",
    tabUrgent: "セキュリティ緊急",
    tabMajor: "メジャーバージョン更新",
    tabStale: "更新停止の監査",
    tabAll: "全プロジェクト",
    cadenceFilterLabel: "リリースリズムの絞り込み",
    cadenceAll: "すべてのリズム",
    cadence: {
      rapid: "高頻度",
      regular: "定期的",
      seasonal: "季節的",
      sporadic: "散発的",
      stale: "停止中",
    },
    flags: { major: "メジャー更新", security: "セキュリティ", archived: "アーカイブ済み" },
    medianInterval: "リリース間隔の中央値",
    daysSince: "最終リリースから",
    nextExpected: "次回予定",
    overdue: "予定超過",
    openDetails: "プロジェクトを開く",
    empty: {
      urgent: "今週のセキュリティ緊急案件はありません。追跡中のプロジェクトはすべて安全な版です。",
      major: "メジャーアップグレードが必要なプロジェクトはありません。現在のままで問題ありません。",
      stale: "長期間更新が止まっているプロジェクトはありません。リリースリズムは健全です。",
      all: "追跡中のプロジェクトがまだないため、リリースリズムを整理できません。",
    },
    emptyTotal: "追跡中のプロジェクトはまだありません。スターを付けると週次のブリーフが表示されます。",
    briefTitle: "週次のアップグレード保守リスクブリーフ",
    sectionUrgent: "セキュリティ緊急",
    sectionMajor: "メジャーバージョン更新",
    sectionStale: "長期更新停止の監査",
    sectionAll: "全プロジェクトのリリースリズム",
    none: "（今週は該当なし）",
    days: (n) => `${n} 日`,
    generatedSummary: ({ total, urgent, major, stale }) =>
      `今週は ${total} 件のプロジェクトを追跡中：セキュリティ緊急 ${urgent} 件、メジャー更新 ${major} 件、更新停止 ${stale} 件。`,
  },
  ko: {
    title: "주간 업그레이드 및 유지보수 위험 브리프",
    subtitle:
      "추적 중인 프로젝트를 릴리스 리듬 순으로 정리합니다. 보안 긴급부터 메이저 버전 점프, 장기 업데이트 중단 순으로 봅니다.",
    kpiAriaLabel: "릴리스 개요",
    kpiTotal: "추적 프로젝트",
    kpiUrgent: "보안 긴급",
    kpiMajor: "메이저 점프",
    kpiStale: "장기 중단",
    summaryLabel: "이번 주 요약",
    copyButton: "Markdown 브리프 복사",
    downloadButton: "브리프 다운로드",
    copiedStatus: "Markdown 브리프를 클립보드에 복사했습니다.",
    copyFailedStatus: "복사에 실패했습니다. 브리프를 내려받으세요.",
    tabsAriaLabel: "업그레이드 보기",
    tabUrgent: "보안 긴급",
    tabMajor: "메이저 버전 점프",
    tabStale: "업데이트 중단 감사",
    tabAll: "전체 프로젝트",
    cadenceFilterLabel: "릴리스 리듬 필터",
    cadenceAll: "모든 리듬",
    cadence: {
      rapid: "빈번",
      regular: "정기적",
      seasonal: "계절성",
      sporadic: "산발적",
      stale: "중단",
    },
    flags: { major: "메이저 점프", security: "보안", archived: "보관됨" },
    medianInterval: "릴리스 간격 중앙값",
    daysSince: "최근 릴리스 이후",
    nextExpected: "다음 예상",
    overdue: "예상일 지남",
    openDetails: "프로젝트 열기",
    empty: {
      urgent: "이번 주 보안 긴급 항목이 없습니다. 추적 중인 프로젝트는 모두 안전한 버전입니다.",
      major: "메이저 버전 업그레이드가 필요한 프로젝트가 없습니다. 현재 버전으로 충분합니다.",
      stale: "업데이트를 너무 오래 중단한 프로젝트가 없습니다. 릴리스 리듬은 건전합니다.",
      all: "추적 중인 프로젝트가 없어 정리할 릴리스 리듬이 없습니다.",
    },
    emptyTotal: "아직 추적 중인 프로젝트가 없습니다. 저장소를 추가하면 주간 브리프가 나타납니다.",
    briefTitle: "주간 업그레이드 및 유지보수 위험 브리프",
    sectionUrgent: "보안 긴급",
    sectionMajor: "메이저 버전 점프",
    sectionStale: "장기 업데이트 중단 감사",
    sectionAll: "전체 프로젝트 릴리스 리듬",
    none: "(이번 주 없음)",
    days: (n) => `${n}일`,
    generatedSummary: ({ total, urgent, major, stale }) =>
      `이번 주 추적 프로젝트 ${total}개: 보안 긴급 ${urgent}개, 메이저 점프 ${major}개, 업데이트 중단 ${stale}개.`,
  },
};

/** The copy of a locale, with English as the fallback for anything unknown. */
export function briefPanelCopy(locale?: string): ReleaseCadenceBriefCopy {
  return (locale && COPY[locale]) || COPY.en;
}

/** True when the string is a GitHub "owner/repo" pair that can be linked safely. */
export function isValidRepoFullName(value: unknown): value is string {
  return typeof value === "string" && REPO_NAME.test(value);
}

/** A rounded day count, or the dash for anything that is not a usable number. */
export function formatCadenceDays(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return MISSING;
  return String(Math.round(value));
}

/**
 * Hides anything that looks like a credential.
 *
 * The brief leaves the machine, so a tag or a summary that happens to carry a
 * token is masked before it can be copied or downloaded.
 */
export function maskSensitiveText(value: string): string {
  let out = value;
  out = out.replace(/gh[pousr]_[A-Za-z0-9]{16,}/g, (match) => `${match.slice(0, match.indexOf("_") + 1)}***`);
  out = out.replace(/github_pat_[A-Za-z0-9_]{20,}/g, (match) => `${match.slice(0, match.indexOf("_") + 1)}***`);
  out = out.replace(/sk-[A-Za-z0-9_-]{16,}/g, (match) => `${match.slice(0, 3)}***`);
  out = out.replace(/AKIA[0-9A-Z]{12,}/g, (match) => `${match.slice(0, 4)}***`);
  out = out.replace(/xox[baprs]-[A-Za-z0-9-]{10,}/g, (match) => `${match.slice(0, match.indexOf("-") + 1)}***`);
  out = out.replace(
    /(api[_-]?key|apikey|secret|token|password|passwd|pwd)\s*[:=]\s*["']?[A-Za-z0-9._-]{6,}/gi,
    (_match, key: string) => `${key}=***`,
  );
  return out;
}

/** Drops a raw URL from free text so the brief can only carry its own links. */
function neutralizeUrls(value: string): string {
  return value.replace(/https?:\/\/\S+/gi, "redacted-link");
}

/** Keeps free text from becoming Markdown of its own. */
function escapeMarkdown(value: string): string {
  return value
    .replace(/([\\`*_[\]()<>|~])/g, "\\$1")
    .replace(/^(\s*)([-+>])/gm, "$1\\$2")
    .replace(/^(\s*)(\d+)\./gm, "$1$2\\.");
}

/** The one shape of text the brief is allowed to carry. */
function safeText(value: string): string {
  return escapeMarkdown(neutralizeUrls(maskSensitiveText(value)));
}

/** Keeps only the entries that can be rendered, in a stable order. */
function sanitizeProfiles(
  profiles: readonly RepoReleaseCadenceProfileView[] | undefined,
): RepoReleaseCadenceProfileView[] {
  if (!Array.isArray(profiles)) return [];
  return profiles.filter(
    (profile): profile is RepoReleaseCadenceProfileView =>
      Boolean(profile) && typeof profile === "object" && isValidRepoFullName(profile.fullName),
  );
}

/** A count that can be trusted to be a number. */
function safeCount(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

/** The cadence of a repository, in the language of the panel. */
function cadenceText(
  profile: RepoReleaseCadenceProfileView,
  copy: ReleaseCadenceBriefCopy,
): string {
  const own = typeof profile.cadenceLabel === "string" ? profile.cadenceLabel.trim() : "";
  if (own) return own;
  const tier = profile.cadenceTier;
  const label = TIERS.includes(tier) ? copy.cadence[tier] : undefined;
  return label === undefined ? copy.cadence.regular : label;
}

/** The only link of the brief: the repository on GitHub. */
function repoLink(fullName: string): string {
  const [owner, name] = fullName.split("/");
  return `[${fullName}](${GITHUB_BASE}${owner}/${name})`;
}

/** The day the next release is expected, marked when it already passed. Empty without an estimate. */
function nextExpectedText(
  profile: RepoReleaseCadenceProfileView,
  copy: ReleaseCadenceBriefCopy,
  evaluatedAt: string | undefined,
): string {
  const iso = profile.nextExpectedReleaseIso;
  const day = typeof iso === "string" ? iso.slice(0, 10) : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const overdue = typeof evaluatedAt === "string" && day < evaluatedAt.slice(0, 10);
  return `${copy.nextExpected} ${day}${overdue ? ` (${copy.overdue})` : ""}`;
}

/** One line of the brief for one repository. */
function markdownRow(
  profile: RepoReleaseCadenceProfileView,
  copy: ReleaseCadenceBriefCopy,
  evaluatedAt: string | undefined,
): string {
  const parts: string[] = [repoLink(profile.fullName)];
  const tag = typeof profile.latestStableTag === "string" ? profile.latestStableTag.trim() : "";
  if (tag) parts.push(safeText(tag));
  parts.push(safeText(cadenceText(profile, copy)));
  const median = formatCadenceDays(profile.medianIntervalDays);
  if (median !== MISSING) parts.push(`${safeText(copy.medianInterval)} ${safeText(copy.days(Number(median)))}`);
  const since = formatCadenceDays(profile.daysSinceLastRelease);
  if (since !== MISSING) parts.push(`${safeText(copy.daysSince)} ${safeText(copy.days(Number(since)))}`);
  const next = nextExpectedText(profile, copy, evaluatedAt);
  if (next) parts.push(safeText(next));
  if (profile.majorJumpPending) parts.push(safeText(copy.flags.major));
  if (profile.securityFlagged) parts.push(safeText(copy.flags.security));
  if (profile.archived) parts.push(safeText(copy.flags.archived));
  return `- ${parts.join(" · ")}`;
}

/** The name of the downloaded brief, taken from the day the report was made. */
export function briefFilename(evaluatedAt: string | undefined): string {
  const stamp = typeof evaluatedAt === "string" ? evaluatedAt.slice(0, 10) : "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) return `weekly-upgrade-brief-${stamp}.md`;
  return "weekly-upgrade-brief.md";
}

/**
 * The built-in brief generator.
 *
 * It has no dependency beyond the panel itself: the copy comes from the locale
 * table, the only link is the GitHub page of a repository, and anything that
 * looks like a credential is masked on the way out.
 */
export function buildFallbackMarkdown(
  report: WeeklyUpgradeBriefReportView | undefined,
  locale?: string,
): string {
  const copy = briefPanelCopy(locale);
  const urgent = sanitizeProfiles(report?.urgentSecurityRepos);
  const major = sanitizeProfiles(report?.majorUpgradeRepos);
  const stale = sanitizeProfiles(report?.staleAuditRepos);
  const all = sanitizeProfiles(report?.profiles);
  const total = safeCount(report?.totalRepos, all.length);
  const lines: string[] = [];
  lines.push(`# ${copy.briefTitle}`);
  lines.push("");
  lines.push(`- ${safeText(copy.kpiTotal)}: ${total}`);
  lines.push(`- ${safeText(copy.kpiUrgent)}: ${urgent.length}`);
  lines.push(`- ${safeText(copy.kpiMajor)}: ${major.length}`);
  lines.push(`- ${safeText(copy.kpiStale)}: ${stale.length}`);
  lines.push("");
  const summary = typeof report?.summaryText === "string" ? report.summaryText.trim() : "";
  lines.push(
    summary
      ? safeText(summary)
      : copy.generatedSummary({
          total,
          urgent: urgent.length,
          major: major.length,
          stale: stale.length,
        }),
  );
  lines.push("");
  const section = (heading: string, rows: RepoReleaseCadenceProfileView[]) => {
    lines.push(`## ${safeText(heading)}`);
    lines.push("");
    if (rows.length === 0) {
      lines.push(`- ${safeText(copy.none)}`);
    } else {
      for (const profile of rows) lines.push(markdownRow(profile, copy, report?.evaluatedAt));
    }
    lines.push("");
  };
  section(copy.sectionUrgent, urgent);
  section(copy.sectionMajor, major);
  section(copy.sectionStale, stale);
  section(copy.sectionAll, all);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/** The tab that opens first: the first view that has something to show. */
function pickInitialTab(report: WeeklyUpgradeBriefReportView | undefined): CadenceTab {
  if (sanitizeProfiles(report?.urgentSecurityRepos).length > 0) return "urgent";
  if (sanitizeProfiles(report?.majorUpgradeRepos).length > 0) return "major";
  if (sanitizeProfiles(report?.staleAuditRepos).length > 0) return "stale";
  if (sanitizeProfiles(report?.profiles).length > 0) return "all";
  return "urgent";
}

interface RepoRowProps {
  profile: RepoReleaseCadenceProfileView;
  copy: ReleaseCadenceBriefCopy;
  evaluatedAt: string | undefined;
  onSelectRepo?: (fullName: string) => void;
}

function RepoRow({ profile, copy, evaluatedAt, onSelectRepo }: RepoRowProps) {
  const [owner, name] = profile.fullName.split("/", 2);
  const median = formatCadenceDays(profile.medianIntervalDays);
  const since = formatCadenceDays(profile.daysSinceLastRelease);
  const next = nextExpectedText(profile, copy, evaluatedAt);
  const tag = typeof profile.latestStableTag === "string" ? profile.latestStableTag.trim() : "";
  return (
    <li
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
      data-testid="release-cadence-row"
      data-repo={profile.fullName}
      data-tier={profile.cadenceTier}
    >
      <div className="flex min-w-0 flex-[1_1_240px] flex-wrap items-center gap-x-3 gap-y-1">
        {onSelectRepo ? (
          <button
            type="button"
            onClick={() => onSelectRepo(profile.fullName)}
            aria-label={`${profile.fullName} · ${copy.openDetails}`}
            title={profile.fullName}
            className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono-code text-[13px] hover:underline"
            data-testid="release-cadence-repo"
          >
            <span className="text-[var(--ink-muted)]">{owner}/</span>
            <span className="font-semibold text-[var(--ink)]">{name}</span>
          </button>
        ) : (
          <span
            className="min-w-0 max-w-full truncate font-mono-code text-[13px]"
            data-testid="release-cadence-repo"
          >
            <span className="text-[var(--ink-muted)]">{owner}/</span>
            <span className="font-semibold text-[var(--ink)]">{name}</span>
          </span>
        )}
        {tag ? (
          <span
            className="min-w-0 max-w-full truncate font-mono-code text-[12.5px] text-[var(--ink-secondary)]"
            data-testid="release-cadence-tag"
          >
            {tag}
          </span>
        ) : null}
        <span
          className="shrink-0 rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
          style={{
            background: "var(--starlight-soft)",
            color: "var(--starlight-ink)",
            boxShadow: "inset 0 0 0 1px var(--starlight-line)",
          }}
          data-testid="release-cadence-cadence"
        >
          {cadenceText(profile, copy)}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular text-[var(--ink-muted)]">
        <span data-testid="release-cadence-interval">
          {copy.medianInterval} {median === MISSING ? MISSING : copy.days(Number(median))}
        </span>
        <span data-testid="release-cadence-days">
          {copy.daysSince} {since === MISSING ? MISSING : copy.days(Number(since))}
        </span>
        {next ? <span data-testid="release-cadence-next">{next}</span> : null}
        {profile.majorJumpPending ? (
          <span
            className="shrink-0 rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
            style={{ background: "var(--status-warn-soft)", color: "var(--status-warn)" }}
            data-testid="release-cadence-flag-major"
          >
            {copy.flags.major}
          </span>
        ) : null}
        {profile.securityFlagged ? (
          <span
            className="shrink-0 rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
            style={{ background: "var(--status-danger-soft)", color: "var(--status-danger)" }}
            data-testid="release-cadence-flag-security"
          >
            {copy.flags.security}
          </span>
        ) : null}
        {profile.archived ? (
          <span
            className="shrink-0 rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
            style={{ background: "var(--surface-active)", color: "var(--ink-secondary)" }}
            data-testid="release-cadence-flag-archived"
          >
            {copy.flags.archived}
          </span>
        ) : null}
      </div>
    </li>
  );
}

function ReleaseCadenceBriefPanelInner({
  report,
  locale = "en",
  onFormatMarkdown,
  onSelectRepo,
  onCopyMarkdown,
  onDownloadMarkdown,
}: ReleaseCadenceBriefPanelProps) {
  const copy = briefPanelCopy(locale);
  const [activeTab, setActiveTab] = useState<CadenceTab>(() => pickInitialTab(report));
  const [cadenceFilter, setCadenceFilter] = useState<CadenceFilter>("all");
  const [status, setStatus] = useState("");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const urgent = useMemo(() => sanitizeProfiles(report?.urgentSecurityRepos), [report]);
  const major = useMemo(() => sanitizeProfiles(report?.majorUpgradeRepos), [report]);
  const stale = useMemo(() => sanitizeProfiles(report?.staleAuditRepos), [report]);
  const all = useMemo(() => sanitizeProfiles(report?.profiles), [report]);
  const total = safeCount(report?.totalRepos, all.length);

  const tierCounts = useMemo(() => {
    const counts: Record<ReleaseCadenceTier, number> = {
      rapid: 0,
      regular: 0,
      seasonal: 0,
      sporadic: 0,
      stale: 0,
    };
    for (const profile of all) {
      const tier = profile.cadenceTier;
      if (TIERS.includes(tier)) counts[tier] += 1;
    }
    if (all.length === 0) {
      const declared = report?.cadenceCounts;
      for (const tier of TIERS) {
        counts[tier] = safeCount(declared?.[tier], 0);
      }
    }
    return counts;
  }, [all, report]);

  const summary = useMemo(() => {
    const text = typeof report?.summaryText === "string" ? report.summaryText.trim() : "";
    if (text) return text;
    return copy.generatedSummary({
      total,
      urgent: urgent.length,
      major: major.length,
      stale: stale.length,
    });
  }, [report, copy, total, urgent.length, major.length, stale.length]);

  const markdown = useMemo(() => {
    if (onFormatMarkdown) {
      try {
        const custom = onFormatMarkdown(report);
        if (typeof custom === "string" && custom.trim() !== "") return custom;
      } catch {
        // A failing host formatter falls back to the built-in generator.
      }
    }
    return buildFallbackMarkdown(report, locale);
  }, [onFormatMarkdown, report, locale]);

  const filename = useMemo(() => briefFilename(report?.evaluatedAt), [report]);

  const handleCopy = useCallback(async () => {
    const text = markdown;
    try {
      if (onCopyMarkdown) {
        await onCopyMarkdown(text);
      } else if (
        typeof navigator !== "undefined" &&
        typeof navigator.clipboard?.writeText === "function"
      ) {
        await navigator.clipboard.writeText(text);
      }
      setStatus(copy.copiedStatus);
    } catch {
      setStatus(copy.copyFailedStatus);
    }
  }, [markdown, onCopyMarkdown, copy]);

  const handleDownload = useCallback(() => {
    if (onDownloadMarkdown) {
      onDownloadMarkdown(markdown, filename);
      return;
    }
    downloadTextFile({
      filename,
      content: markdown,
      mimeType: "text/markdown;charset=utf-8",
    });
  }, [markdown, filename, onDownloadMarkdown]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const last = TABS.length - 1;
    let next: number;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
    setActiveTab(TABS[next]);
  };

  const tabLabel = (id: CadenceTab): string => {
    if (id === "urgent") return copy.tabUrgent;
    if (id === "major") return copy.tabMajor;
    if (id === "stale") return copy.tabStale;
    return copy.tabAll;
  };
  const tabCount = (id: CadenceTab): number => {
    if (id === "urgent") return urgent.length;
    if (id === "major") return major.length;
    if (id === "stale") return stale.length;
    return all.length;
  };
  const tabText = (id: CadenceTab): string => `${tabLabel(id)} (${tabCount(id)})`;

  const rows = activeTab === "urgent" ? urgent : activeTab === "major" ? major : activeTab === "stale" ? stale : all;
  const shown =
    activeTab === "all" && cadenceFilter !== "all"
      ? rows.filter((profile) => profile.cadenceTier === cadenceFilter)
      : rows;
  const emptyMessage =
    activeTab === "urgent"
      ? copy.empty.urgent
      : activeTab === "major"
        ? copy.empty.major
        : activeTab === "stale"
          ? copy.empty.stale
          : copy.empty.all;

  return (
    <section
      className="@container min-w-0"
      aria-label={copy.title}
      data-testid="release-cadence-brief-panel"
    >
      <header className="mb-3 min-w-0">
        <h2 className="heading-section m-0">{copy.title}</h2>
        <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
          {copy.subtitle}
        </p>
      </header>

      <ul
        className="m-0 mb-3 flex list-none flex-wrap gap-2 p-0"
        aria-label={copy.kpiAriaLabel}
        data-testid="release-cadence-kpis"
      >
        {(
          [
            { key: "total", label: copy.kpiTotal, value: total },
            { key: "urgent", label: copy.kpiUrgent, value: urgent.length },
            { key: "major", label: copy.kpiMajor, value: major.length },
            { key: "stale", label: copy.kpiStale, value: stale.length },
          ] as const
        ).map((item) => (
          <li
            key={item.key}
            className="card-surface min-w-0 flex-1 basis-[120px] px-3 py-2"
            data-testid={`release-cadence-kpi-${item.key}`}
          >
            <span className="block text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
              {item.label}
            </span>
            <span className="block text-[18px] font-semibold tabular" style={{ color: "var(--ink)" }}>
              {item.value}
            </span>
          </li>
        ))}
      </ul>

      <div className="mb-3 min-w-0">
        <p
          className="m-0 min-w-0 break-words text-[12.5px] leading-[1.55]"
          style={{ color: "var(--ink-secondary)" }}
          data-testid="release-cadence-summary"
        >
          <span className="sr-only">{copy.summaryLabel}: </span>
          {summary}
        </p>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={total === 0}
          onClick={() => void handleCopy()}
          aria-label={copy.copyButton}
          className="btn-secondary"
          style={{ height: 30, padding: "0 10px", fontSize: 12.5 }}
          data-testid="release-cadence-copy"
        >
          {copy.copyButton}
        </button>
        <button
          type="button"
          disabled={total === 0}
          onClick={handleDownload}
          aria-label={copy.downloadButton}
          className="btn-secondary"
          style={{ height: 30, padding: "0 10px", fontSize: 12.5 }}
          data-testid="release-cadence-download"
        >
          {copy.downloadButton}
        </button>
        <p
          role="status"
          className="m-0 min-w-0 break-words text-[12px]"
          style={{ color: "var(--ink-muted)" }}
          data-testid="release-cadence-status"
        >
          {status}
        </p>
      </div>

      <div
        role="tablist"
        aria-label={copy.tabsAriaLabel}
        className="mb-3 flex flex-wrap gap-1"
        data-testid="release-cadence-tabs"
      >
        {TABS.map((id, index) => {
          const active = id === activeTab;
          const text = tabText(id);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabId(id)}
              aria-controls={panelId(id)}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              ref={(node) => {
                tabRefs.current[index] = node;
              }}
              onClick={() => setActiveTab(id)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
              className="btn-press inline-flex h-7 cursor-pointer items-center rounded-[var(--radius-sm)] border-0 px-2.5 text-[12.5px]"
              style={{
                background: active ? "var(--surface-active)" : "transparent",
                color: active ? "var(--ink)" : "var(--ink-muted)",
              }}
              data-testid={`release-cadence-tab-${id}`}
            >
              <span className="no-shift-label" data-label={text}>
                {text}
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={panelId(activeTab)}
        aria-labelledby={tabId(activeTab)}
        tabIndex={0}
        className="min-w-0"
        data-testid="release-cadence-tabpanel"
      >
        {activeTab === "all" ? (
          <div
            role="group"
            aria-label={copy.cadenceFilterLabel}
            className="mb-2 flex flex-wrap gap-1"
            data-testid="release-cadence-cadence-filter"
          >
            {FILTERS.map((filter) => {
              const label = filter === "all" ? copy.cadenceAll : copy.cadence[filter];
              const count = filter === "all" ? all.length : tierCounts[filter];
              const text = `${label} (${count})`;
              const active = cadenceFilter === filter;
              return (
                <button
                  key={filter}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCadenceFilter(filter)}
                  aria-label={text}
                  className="btn-press inline-flex h-7 cursor-pointer items-center rounded-[var(--radius-sm)] border-0 px-2.5 text-[12px]"
                  style={{
                    background: active ? "var(--surface-active)" : "transparent",
                    color: active ? "var(--ink)" : "var(--ink-muted)",
                  }}
                  data-testid={`release-cadence-capsule-${filter}`}
                  data-tier={filter}
                >
                  <span className="no-shift-label" data-label={text}>
                    {text}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        {total === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="release-cadence-empty-total"
          >
            {copy.emptyTotal}
          </p>
        ) : shown.length === 0 ? (
          <p
            className="card-surface m-0 px-6 py-8 text-center text-[13px]"
            style={{ color: "var(--ink-muted)" }}
            data-testid="release-cadence-empty"
          >
            {emptyMessage}
          </p>
        ) : (
          <ul className="m-0 list-none p-0" data-testid="release-cadence-list">
            {shown.map((profile) => (
              <RepoRow
                key={profile.fullName}
                profile={profile}
                copy={copy}
                evaluatedAt={report?.evaluatedAt}
                onSelectRepo={onSelectRepo}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/**
 * The weekly upgrade brief of the tracked projects.
 *
 * The panel is a pure view: it holds no engine state and asks the host for
 * every action it needs.
 */
export const ReleaseCadenceBriefPanel = memo(ReleaseCadenceBriefPanelInner);
