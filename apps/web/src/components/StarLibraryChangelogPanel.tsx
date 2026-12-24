import { useMemo, useState } from "react";
import { TabList, tabPanelProps } from "./TabList";
import { downloadTextFile } from "../lib/download";

/**
 * StarLibraryChangelogPanel — what changed in the starred library since the last comparison.
 *
 * The panel is a pure view. It declares the report shapes it understands instead of importing
 * the changelog engine, so it can be rendered from a preview, a test or a library view before
 * the engine is wired in. Every number is sanitized before it reaches the page, every severity
 * is spelled out in words (nothing rests on colour alone), and all report text is rendered as
 * React text nodes: the component never writes markup by hand.
 *
 * The Markdown it hands out is built by a local fallback generator, so the panel has no
 * dependency on the engine and no dependency on the global i18n table. The fallback only ever
 * links to `https://github.com/owner/repo` and masks credential shapes.
 */

/* -------------------------------------------------------------------------- */
/* Report shapes                                                               */
/* -------------------------------------------------------------------------- */

/** How much attention a licence change deserves. */
export type LicenseShiftSeverity = "high_risk" | "notable" | "relaxed";

export interface LicenseShiftEventView {
  fullName: string;
  previousLicense: string;
  currentLicense: string;
  severity: LicenseShiftSeverity;
}

export interface StarSurgeEventView {
  fullName: string;
  previousStars: number;
  currentStars: number;
  deltaStars: number;
  growthPercent: number;
}

export interface StarLibraryChangelogReportView {
  comparedAt: string;
  previousCount: number;
  currentCount: number;
  addedRepos: readonly string[];
  removedRepos: readonly string[];
  newlyArchived: readonly string[];
  unarchived: readonly string[];
  licenseShifts: readonly LicenseShiftEventView[];
  starSurges: readonly StarSurgeEventView[];
  newlyTaggedCount: number;
  hasMaterialChanges: boolean;
  summaryText?: string;
}

export interface StarLibraryChangelogPanelProps {
  report: StarLibraryChangelogReportView;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Replaces the built-in Markdown generator. */
  onFormatMarkdown?: (report: StarLibraryChangelogReportView) => string;
  onSelectRepo?: (fullName: string) => void;
  /** Replaces the clipboard write; the Markdown is handed over as it is. */
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  /** Replaces the browser download; the file name is already sanitized. */
  onDownloadMarkdown?: (markdown: string, filename: string) => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                 */
/* -------------------------------------------------------------------------- */

export const STAR_LIBRARY_CHANGELOG_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type StarLibraryChangelogLocale = (typeof STAR_LIBRARY_CHANGELOG_LOCALES)[number];

export interface StarLibraryChangelogCopy {
  title: string;
  subtitle: string;
  comparedAt: string;
  snapshot: string;
  previousCount: string;
  currentCount: string;
  licenseChanges: string;
  newlyArchived: string;
  starSurges: string;
  newlyTagged: string;
  addedRepos: string;
  removedRepos: string;
  copyMarkdown: string;
  downloadReport: string;
  copied: string;
  copyFailed: string;
  tabsLabel: string;
  tabLicenses: string;
  tabArchived: string;
  tabSurges: string;
  tabMembership: string;
  filterAll: string;
  filterHighRisk: string;
  filterNotable: string;
  filterRelaxed: string;
  severityHighRisk: string;
  severityNotable: string;
  severityRelaxed: string;
  archivedTitle: string;
  unarchivedTitle: string;
  emptyLicenses: string;
  emptyArchived: string;
  emptyUnarchived: string;
  emptySurges: string;
  emptyAdded: string;
  emptyRemoved: string;
  calmTitle: string;
  calmBody: string;
  noMaterial: string;
  openRepo: string;
  deltaLabel: string;
  growthLabel: string;
  starsLabel: string;
}

export const STAR_LIBRARY_CHANGELOG_COPY: Record<
  StarLibraryChangelogLocale,
  StarLibraryChangelogCopy
> = {
  "zh-TW": {
    title: "星標館藏異動",
    subtitle: "與上次比對相比，你的星標館藏有哪些變化。",
    comparedAt: "比對時間",
    snapshot: "館藏規模",
    previousCount: "比對前",
    currentCount: "比對後",
    licenseChanges: "授權異動",
    newlyArchived: "新封存",
    starSurges: "星數爆發",
    newlyTagged: "新標籤",
    addedRepos: "新增星標",
    removedRepos: "移除星標",
    copyMarkdown: "複製 Markdown",
    downloadReport: "下載報表",
    copied: "已複製",
    copyFailed: "複製失敗，請允許使用剪貼簿。",
    tabsLabel: "異動分頁",
    tabLicenses: "授權",
    tabArchived: "封存",
    tabSurges: "星數",
    tabMembership: "名單",
    filterAll: "全部",
    filterHighRisk: "高風險",
    filterNotable: "值得留意",
    filterRelaxed: "放寬",
    severityHighRisk: "高風險",
    severityNotable: "值得留意",
    severityRelaxed: "放寬",
    archivedTitle: "新封存專案",
    unarchivedTitle: "重新啟用",
    emptyLicenses: "自上次比對以來沒有授權條款變動。",
    emptyArchived: "自上次比對以來沒有專案被封存。",
    emptyUnarchived: "自上次比對以來沒有專案解除封存。",
    emptySurges: "自上次比對以來沒有星數異常爆發的專案。",
    emptyAdded: "沒有新增的星標專案。",
    emptyRemoved: "沒有被取消星標的專案。",
    calmTitle: "本次比對未發現重大異動",
    calmBody: "目前的館藏狀態穩定，不需要特別處理。",
    noMaterial: "無實質異動",
    openRepo: "開啟詳情",
    deltaLabel: "新增星數",
    growthLabel: "成長幅度",
    starsLabel: "星數",
  },
  "zh-CN": {
    title: "星标馆藏异动",
    subtitle: "与上次比对相比，你的星标馆藏有哪些变化。",
    comparedAt: "比对时间",
    snapshot: "馆藏规模",
    previousCount: "比对前",
    currentCount: "比对后",
    licenseChanges: "授权异动",
    newlyArchived: "新归档",
    starSurges: "星数爆发",
    newlyTagged: "新标签",
    addedRepos: "新增星标",
    removedRepos: "移除星标",
    copyMarkdown: "复制 Markdown",
    downloadReport: "下载报表",
    copied: "已复制",
    copyFailed: "复制失败，请允许使用剪贴板。",
    tabsLabel: "异动分页",
    tabLicenses: "授权",
    tabArchived: "归档",
    tabSurges: "星数",
    tabMembership: "名单",
    filterAll: "全部",
    filterHighRisk: "高风险",
    filterNotable: "值得关注",
    filterRelaxed: "放宽",
    severityHighRisk: "高风险",
    severityNotable: "值得关注",
    severityRelaxed: "放宽",
    archivedTitle: "新归档项目",
    unarchivedTitle: "重新启用",
    emptyLicenses: "自上次比对以来没有授权条款变动。",
    emptyArchived: "自上次比对以来没有项目被归档。",
    emptyUnarchived: "自上次比对以来没有项目解除归档。",
    emptySurges: "自上次比对以来没有星数异常爆发的项目。",
    emptyAdded: "没有新增的星标项目。",
    emptyRemoved: "没有被取消星标的项目。",
    calmTitle: "本次比对未发现重大异动",
    calmBody: "目前的馆藏状态稳定，不需要特别处理。",
    noMaterial: "无实质异动",
    openRepo: "打开详情",
    deltaLabel: "新增星数",
    growthLabel: "增长幅度",
    starsLabel: "星数",
  },
  en: {
    title: "Star library changelog",
    subtitle: "What changed in your starred library since the last comparison.",
    comparedAt: "Compared at",
    snapshot: "Snapshot size",
    previousCount: "Before",
    currentCount: "After",
    licenseChanges: "License changes",
    newlyArchived: "Newly archived",
    starSurges: "Star surges",
    newlyTagged: "Newly tagged",
    addedRepos: "Added",
    removedRepos: "Removed",
    copyMarkdown: "Copy Markdown",
    downloadReport: "Download report",
    copied: "Copied",
    copyFailed: "Copy failed. Allow clipboard access.",
    tabsLabel: "Changelog sections",
    tabLicenses: "Licenses",
    tabArchived: "Archived",
    tabSurges: "Surges",
    tabMembership: "Membership",
    filterAll: "All",
    filterHighRisk: "High risk",
    filterNotable: "Notable",
    filterRelaxed: "Relaxed",
    severityHighRisk: "High risk",
    severityNotable: "Notable",
    severityRelaxed: "Relaxed",
    archivedTitle: "Newly archived",
    unarchivedTitle: "Unarchived again",
    emptyLicenses: "No licence changed since the last comparison.",
    emptyArchived: "No project was archived since the last comparison.",
    emptyUnarchived: "Nothing was unarchived since the last comparison.",
    emptySurges: "No project gained stars at a remarkable rate.",
    emptyAdded: "No project was added.",
    emptyRemoved: "No project was unstarred.",
    calmTitle: "No material changes in this comparison",
    calmBody: "The library looks steady, so there is nothing to act on.",
    noMaterial: "No material changes",
    openRepo: "Open details",
    deltaLabel: "Stars gained",
    growthLabel: "Growth",
    starsLabel: "Stars",
  },
  ja: {
    title: "スター館の異動",
    subtitle: "前回の比較から、スターの館蔵がどう変わったか。",
    comparedAt: "比較時刻",
    snapshot: "館蔵规模",
    previousCount: "比較前",
    currentCount: "比較後",
    licenseChanges: "ライセンス変更",
    newlyArchived: "新規アーカイブ",
    starSurges: "スター急増",
    newlyTagged: "新規タグ",
    addedRepos: "追加",
    removedRepos: "解除",
    copyMarkdown: "Markdown をコピー",
    downloadReport: "レポートをダウンロード",
    copied: "コピーしました",
    copyFailed: "コピーに失敗しました。クリップボードを許可してください。",
    tabsLabel: "異動タブ",
    tabLicenses: "ライセンス",
    tabArchived: "アーカイブ",
    tabSurges: "スター",
    tabMembership: "メンバー",
    filterAll: "すべて",
    filterHighRisk: "高リスク",
    filterNotable: "要注意",
    filterRelaxed: "緩和",
    severityHighRisk: "高リスク",
    severityNotable: "要注意",
    severityRelaxed: "緩和",
    archivedTitle: "新規アーカイブ",
    unarchivedTitle: "アーカイブ解除",
    emptyLicenses: "前回の比較以来、ライセンスの変更はありません。",
    emptyArchived: "前回の比較以来、アーカイブされたプロジェクトはありません。",
    emptyUnarchived: "前回の比較以来、アーカイブ解除されたものはありません。",
    emptySurges: "前回の比較以来、スターが急増したプロジェクトはありません。",
    emptyAdded: "追加されたプロジェクトはありません。",
    emptyRemoved: "スターが外されたプロジェクトはありません。",
    calmTitle: "今回の比較で大きな異動はありません",
    calmBody: "館蔵は安定しています。対応は不要です。",
    noMaterial: "実質的な異動なし",
    openRepo: "詳細を開く",
    deltaLabel: "増加スター数",
    growthLabel: "伸び率",
    starsLabel: "スター数",
  },
  ko: {
    title: "스타 보관함 변동",
    subtitle: "마지막 비교 이후 스타 보관함이 어떻게 바뀌었는지 확인합니다.",
    comparedAt: "비교 시각",
    snapshot: "보관함 규모",
    previousCount: "비교 전",
    currentCount: "비교 후",
    licenseChanges: "라이선스 변경",
    newlyArchived: "신규 보관",
    starSurges: "스타 급증",
    newlyTagged: "신규 태그",
    addedRepos: "추가",
    removedRepos: "해제",
    copyMarkdown: "Markdown 복사",
    downloadReport: "리포트 다운로드",
    copied: "복사됨",
    copyFailed: "복사하지 못했습니다. 클립보드를 허용해 주세요.",
    tabsLabel: "변동 탭",
    tabLicenses: "라이선스",
    tabArchived: "보관",
    tabSurges: "스타",
    tabMembership: "구성",
    filterAll: "전체",
    filterHighRisk: "높은 위험",
    filterNotable: "주의",
    filterRelaxed: "완화",
    severityHighRisk: "높은 위험",
    severityNotable: "주의",
    severityRelaxed: "완화",
    archivedTitle: "신규 보관 프로젝트",
    unarchivedTitle: "보관 해제",
    emptyLicenses: "마지막 비교 이후 라이선스 변경이 없습니다.",
    emptyArchived: "마지막 비교 이후 보관된 프로젝트가 없습니다.",
    emptyUnarchived: "마지막 비교 이후 보관 해제된 항목이 없습니다.",
    emptySurges: "마지막 비교 이후 스타가 급증한 프로젝트가 없습니다.",
    emptyAdded: "추가된 프로젝트가 없습니다.",
    emptyRemoved: "스타가 해제된 프로젝트가 없습니다.",
    calmTitle: "이번 비교에서 큰 변동은 없습니다",
    calmBody: "보관함이 안정적이어서 따로 처리할 일은 없습니다.",
    noMaterial: "실질적 변동 없음",
    openRepo: "상세 열기",
    deltaLabel: "증가한 스타",
    growthLabel: "성장률",
    starsLabel: "스타",
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function starLibraryChangelogCopy(
  locale?: string,
): StarLibraryChangelogCopy {
  const normalized = typeof locale === "string" ? locale.trim().replace(/_/g, "-") : "";
  if (!normalized) return STAR_LIBRARY_CHANGELOG_COPY.en;
  const exact = STAR_LIBRARY_CHANGELOG_LOCALES.find(
    (candidate) => candidate.toLowerCase() === normalized.toLowerCase(),
  );
  if (exact) return STAR_LIBRARY_CHANGELOG_COPY[exact];
  const lower = normalized.toLowerCase();
  if (
    lower === "zh-hant" ||
    lower.startsWith("zh-tw") ||
    lower.startsWith("zh-hk") ||
    lower.startsWith("zh-mo") ||
    lower.includes("hant")
  ) {
    return STAR_LIBRARY_CHANGELOG_COPY["zh-TW"];
  }
  if (lower.startsWith("zh")) return STAR_LIBRARY_CHANGELOG_COPY["zh-CN"];
  if (lower.startsWith("en")) return STAR_LIBRARY_CHANGELOG_COPY.en;
  if (lower.startsWith("ja")) return STAR_LIBRARY_CHANGELOG_COPY.ja;
  if (lower.startsWith("ko")) return STAR_LIBRARY_CHANGELOG_COPY.ko;
  return STAR_LIBRARY_CHANGELOG_COPY.en;
}

/* -------------------------------------------------------------------------- */
/* Numbers and names                                                           */
/* -------------------------------------------------------------------------- */

/** A dash for a figure that is not a number at all. */
const MISSING = "—";

/** The tab identifiers of the panel. */
export type StarLibraryChangelogTabId =
  | "licenses"
  | "archived"
  | "surges"
  | "membership";

export const STAR_LIBRARY_CHANGELOG_TABS: readonly StarLibraryChangelogTabId[] = [
  "licenses",
  "archived",
  "surges",
  "membership",
];

/** The licence filters of the `licenses` tab. */
export type LicenseShiftFilter = "all" | LicenseShiftSeverity;

export const LICENSE_SHIFT_FILTERS: readonly LicenseShiftFilter[] = [
  "all",
  "high_risk",
  "notable",
  "relaxed",
];

/** GitHub owner rule: alphanumerics and single hyphens. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
/** GitHub repository rule: letters, digits, dot, underscore, hyphen. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * True for a name that can be trusted as an `owner/repo` pair. Anything else
 * (a path with extra slashes, a traversal, a query string, a space) is rejected
 * and never turned into a link.
 */
export function isValidStarRepoFullName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const name = value.trim();
  if (!name || name !== value) return false;
  if (name.includes("..")) return false;
  const parts = name.split("/");
  if (parts.length !== 2) return false;
  return OWNER_PATTERN.test(parts[0]) && REPO_PATTERN.test(parts[1]);
}

/** A count that is never `NaN` and never negative. */
export function formatChangelogCount(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.max(0, Math.trunc(value)));
}

/** A signed count, e.g. `+128`. A figure that is not a number shows a dash. */
export function formatChangelogDelta(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  const rounded = Math.round(value);
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

/** A signed percentage with one decimal, e.g. `+12.5%`. */
export function formatChangelogPercent(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded}%`;
}

/** A plain star count, e.g. `1,240`. */
export function formatChangelogStars(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return Math.max(0, Math.trunc(value)).toLocaleString("en-US");
}

/* -------------------------------------------------------------------------- */
/* Credential masking                                                          */
/* -------------------------------------------------------------------------- */

/** What a masked credential is replaced with. */
export const STAR_LIBRARY_CHANGELOG_REDACTION = "[redacted-secret]";

/**
 * Credential shapes that must never reach a shared report. The patterns describe
 * a shape, never a live token, so no secret is stored in this file.
 */
const SECRET_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9])(?:npm|hf|gsk|pypi|xoxb|xoxp)-[A-Za-z0-9_-]{16,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g,
];

/** `key: value` pairs whose value looks like a credential. */
const SECRET_ASSIGNMENT =
  /((?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd|金鑰|密钥|비밀번호)[\w-]{0,20}["']?\s{0,4}[:=：＝]\s{0,4})(?:"[^"]+"|'[^']+'|[^\s"',;]{4,})/gi;

/**
 * Masks every credential shape in a piece of text. The result is safe to copy
 * into a shared report.
 */
export function redactStarLibraryChangelogSecrets(text: unknown): string {
  if (typeof text !== "string" || !text) return "";
  let out = text;
  for (const shape of SECRET_SHAPES) out = out.replace(shape, STAR_LIBRARY_CHANGELOG_REDACTION);
  out = out.replace(SECRET_ASSIGNMENT, `$1${STAR_LIBRARY_CHANGELOG_REDACTION}`);
  return out;
}

/** Removes control characters that would break the Markdown layout. */
function stripControlCharacters(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

/**
 * A stand-in that survives the Markdown escaping untouched, so that the
 * redaction marker stays readable in the report. The control characters make it
 * impossible for report text to fake the marker.
 */
const PROTECTED_MARKER = "\u0001asterismredacted\u0001";

/** The stand-in for a dropped link, restored next to the redaction marker. */
const PROTECTED_LINK_MARKER = "\u0002asterismremovedlink\u0002";

/** Escapes the Markdown characters that would otherwise change the structure. */
function escapeMarkdownText(text: string): string {
  return text.replace(/([\\`*_\[\]])/g, "\\$1");
}

/**
 * Free text (a summary line, a licence name) is made safe for the report:
 * credentials are masked, links that are not GitHub repositories are dropped and
 * Markdown structure characters are escaped.
 */
export function sanitizeChangelogFreeText(value: unknown): string {
  if (typeof value !== "string") return "";
  const redacted = stripControlCharacters(redactStarLibraryChangelogSecrets(value));
  const withoutLinks = redacted.replace(/https?:\/\/[^\s<>()\]]+/gi, "[link removed]");
  const protectedText = withoutLinks
    .split(STAR_LIBRARY_CHANGELOG_REDACTION)
    .join(PROTECTED_MARKER)
    .split("[link removed]")
    .join(PROTECTED_LINK_MARKER);
  return escapeMarkdownText(protectedText)
    .split(PROTECTED_MARKER)
    .join(STAR_LIBRARY_CHANGELOG_REDACTION)
    .split(PROTECTED_LINK_MARKER)
    .join("[link removed]")
    .replace(/\s+/g, " ")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                    */
/* -------------------------------------------------------------------------- */

/** The link target of a repository. Only GitHub is ever linked. */
export function changelogRepoUrl(fullName: string): string {
  return `https://github.com/${fullName}`;
}

/** One repository line of the Markdown report. */
function changelogRepoLine(fullName: unknown): string | null {
  if (!isValidStarRepoFullName(fullName)) return null;
  return `- [${fullName}](${changelogRepoUrl(fullName)})`;
}

/** The file name proposed to the browser. */
export function changelogReportFilename(comparedAt: unknown): string {
  const stamp =
    typeof comparedAt === "string" && /\d{4}-\d{2}-\d{2}/.test(comparedAt)
      ? comparedAt.slice(0, 10)
      : "report";
  return `star-library-changelog-${stamp}.md`;
}

/**
 * The built-in Markdown report: a plain audit trail of the comparison. It only
 * links to `https://github.com/owner/repo`, masks credential shapes and never
 * carries a repository name that is not a valid `owner/repo` pair.
 */
export function buildStarLibraryChangelogMarkdown(
  report: StarLibraryChangelogReportView,
  locale?: string,
): string {
  const copy = starLibraryChangelogCopy(locale);
  const source = report ?? ({} as StarLibraryChangelogReportView);
  const lines: string[] = [`# ${copy.title}`, ""];

  lines.push(
    `- ${copy.comparedAt}: ${stripControlCharacters(String(source.comparedAt ?? ""))}`,
    `- ${copy.snapshot}: ${formatChangelogCount(source.previousCount)} → ${formatChangelogCount(source.currentCount)}`,
    `- ${copy.licenseChanges}: ${formatChangelogCount(source.licenseShifts?.length ?? 0)}`,
    `- ${copy.newlyArchived}: ${formatChangelogCount(source.newlyArchived?.length ?? 0)}`,
    `- ${copy.starSurges}: ${formatChangelogCount(source.starSurges?.length ?? 0)}`,
    `- ${copy.newlyTagged}: ${formatChangelogCount(source.newlyTaggedCount ?? 0)}`,
  );

  const summary = sanitizeChangelogFreeText(source.summaryText);
  if (summary) {
    lines.push("", summary);
  }

  const shifts = Array.isArray(source.licenseShifts) ? source.licenseShifts : [];
  if (shifts.length > 0) {
    lines.push("", `## ${copy.tabLicenses}`, "");
    for (const shift of shifts) {
      const line = changelogRepoLine(shift?.fullName);
      if (!line) continue;
      const severity =
        shift?.severity === "high_risk"
          ? copy.severityHighRisk
          : shift?.severity === "relaxed"
            ? copy.severityRelaxed
            : copy.severityNotable;
      const from = sanitizeChangelogFreeText(shift?.previousLicense);
      const to = sanitizeChangelogFreeText(shift?.currentLicense);
      lines.push(`${line} · ${from} → ${to} · ${severity}`);
    }
  }

  const archived = Array.isArray(source.newlyArchived) ? source.newlyArchived : [];
  if (archived.length > 0) {
    lines.push("", `## ${copy.archivedTitle}`, "");
    for (const name of archived) {
      const line = changelogRepoLine(name);
      if (line) lines.push(line);
    }
  }

  const revived = Array.isArray(source.unarchived) ? source.unarchived : [];
  if (revived.length > 0) {
    lines.push("", `## ${copy.unarchivedTitle}`, "");
    for (const name of revived) {
      const line = changelogRepoLine(name);
      if (line) lines.push(line);
    }
  }

  const surges = Array.isArray(source.starSurges) ? source.starSurges : [];
  if (surges.length > 0) {
    lines.push("", `## ${copy.starSurges}`, "");
    for (const surge of surges) {
      const line = changelogRepoLine(surge?.fullName);
      if (!line) continue;
      lines.push(
        `${line} · ${copy.deltaLabel} ${formatChangelogDelta(surge?.deltaStars)} · ${copy.growthLabel} ${formatChangelogPercent(surge?.growthPercent)}`,
      );
    }
  }

  const added = Array.isArray(source.addedRepos) ? source.addedRepos : [];
  if (added.length > 0) {
    lines.push("", `## ${copy.addedRepos}`, "");
    for (const name of added) {
      const line = changelogRepoLine(name);
      if (line) lines.push(line);
    }
  }

  const removed = Array.isArray(source.removedRepos) ? source.removedRepos : [];
  if (removed.length > 0) {
    lines.push("", `## ${copy.removedRepos}`, "");
    for (const name of removed) {
      const line = changelogRepoLine(name);
      if (line) lines.push(line);
    }
  }

  return `${lines.join("\n")}\n`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                   */
/* -------------------------------------------------------------------------- */

/** Theme tokens per severity: the ink and the soft background behind it. */
const SEVERITY_TONES: Record<
  LicenseShiftSeverity,
  { ink: string; background: string; symbol: string }
> = {
  high_risk: {
    ink: "var(--status-danger)",
    background: "var(--status-danger-soft)",
    symbol: "▲",
  },
  notable: {
    ink: "var(--status-warn)",
    background: "var(--status-warn-soft)",
    symbol: "◆",
  },
  relaxed: {
    ink: "var(--status-ok)",
    background: "var(--status-ok-soft)",
    symbol: "●",
  },
};

function StarLibraryChangelogPanelInner({
  report,
  locale,
  onFormatMarkdown,
  onSelectRepo,
  onCopyMarkdown,
  onDownloadMarkdown,
}: StarLibraryChangelogPanelProps) {
  const copy = starLibraryChangelogCopy(locale);
  const [tab, setTab] = useState<StarLibraryChangelogTabId>("licenses");
  const [filter, setFilter] = useState<LicenseShiftFilter>("all");
  const [feedback, setFeedback] = useState<"copied" | "copyFailed" | null>(null);

  const source = report ?? ({} as StarLibraryChangelogReportView);
  const shifts: readonly LicenseShiftEventView[] = Array.isArray(source.licenseShifts)
    ? source.licenseShifts
    : [];
  const surges: readonly StarSurgeEventView[] = Array.isArray(source.starSurges)
    ? source.starSurges
    : [];
  const added: readonly string[] = Array.isArray(source.addedRepos) ? source.addedRepos : [];
  const removed: readonly string[] = Array.isArray(source.removedRepos) ? source.removedRepos : [];
  const archived: readonly string[] = Array.isArray(source.newlyArchived) ? source.newlyArchived : [];
  const revived: readonly string[] = Array.isArray(source.unarchived) ? source.unarchived : [];

  const hasMaterialChanges =
    typeof source.hasMaterialChanges === "boolean"
      ? source.hasMaterialChanges
      : shifts.length + surges.length + added.length + removed.length + archived.length +
          revived.length >
        0;

  const markdown = useMemo(
    () =>
      onFormatMarkdown
        ? onFormatMarkdown(source)
        : buildStarLibraryChangelogMarkdown(source, locale),
    [onFormatMarkdown, source, locale],
  );

  const filename = changelogReportFilename(source.comparedAt);

  const handleCopy = async () => {
    if (onCopyMarkdown) {
      try {
        await onCopyMarkdown(markdown);
        setFeedback("copied");
      } catch {
        setFeedback("copyFailed");
      }
      return;
    }
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(markdown);
      setFeedback("copied");
    } catch {
      setFeedback("copyFailed");
    }
  };

  const handleDownload = () => {
    if (onDownloadMarkdown) {
      onDownloadMarkdown(markdown, filename);
      return;
    }
    downloadTextFile({
      filename,
      content: markdown,
      mimeType: "text/markdown;charset=utf-8",
    });
  };

  const visibleShifts =
    filter === "all" ? shifts : shifts.filter((shift) => shift?.severity === filter);

  const repoLabel = (fullName: string) =>
    `${fullName} · ${copy.openRepo}`;

  const renderRepo = (fullName: string, testId: string) => {
    if (!isValidStarRepoFullName(fullName)) {
      return (
        <span
          className="min-w-0 max-w-full truncate font-mono-code text-[12.5px]"
          data-testid={testId}
          data-repo={fullName}
          title={fullName}
        >
          {fullName}
        </span>
      );
    }
    if (!onSelectRepo) {
      return (
        <span
          className="min-w-0 max-w-full truncate font-mono-code text-[12.5px]"
          data-testid={testId}
          data-repo={fullName}
          title={fullName}
        >
          {fullName}
        </span>
      );
    }
    return (
      <button
        type="button"
        aria-label={repoLabel(fullName)}
        title={fullName}
        onClick={() => onSelectRepo(fullName)}
        className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 text-left font-mono-code text-[12.5px] hover:underline"
        data-testid={testId}
        data-repo={fullName}
      >
        {fullName}
      </button>
    );
  };

  const tabBadge = (count: number) =>
    count > 0 ? (
      <span
        aria-hidden="true"
        className="tabular ml-1 rounded-[var(--radius-xs)] px-1 text-[11px]"
        style={{
          background: "var(--surface-active)",
          color: "var(--ink-secondary)",
        }}
      >
        {String(count)}
      </span>
    ) : null;

  const tabItems = [
    { id: "licenses" as const, label: copy.tabLicenses, badge: tabBadge(shifts.length) },
    { id: "archived" as const, label: copy.tabArchived, badge: tabBadge(archived.length) },
    { id: "surges" as const, label: copy.tabSurges, badge: tabBadge(surges.length) },
    {
      id: "membership" as const,
      label: copy.tabMembership,
      badge: tabBadge(added.length + removed.length),
    },
  ];

  return (
    <section
      className="card-surface min-w-0 w-full overflow-hidden p-4"
      aria-label={copy.title}
      data-testid="star-library-changelog-panel"
    >
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="heading-section m-0">{copy.title}</h2>
          <p className="m-0 mt-1 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "6px 11px", fontSize: 12.5 }}
            onClick={() => void handleCopy()}
            aria-label={copy.copyMarkdown}
            data-testid="star-library-changelog-copy"
          >
            {copy.copyMarkdown}
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ padding: "6px 11px", fontSize: 12.5 }}
            onClick={handleDownload}
            aria-label={copy.downloadReport}
            data-testid="star-library-changelog-download"
          >
            {copy.downloadReport}
          </button>
          <span role="status" className="text-[12px]" style={{ color: "var(--ink-secondary)" }}>
            {feedback ? copy[feedback] : ""}
          </span>
        </div>
      </header>

      <dl
        className="mt-3 grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4"
        data-testid="star-library-changelog-kpis"
      >
        <div className="min-w-0 rounded-[var(--radius-sm)] px-2 py-1.5" style={{ background: "var(--surface-subtle)" }}>
          <dt className="m-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.snapshot}
          </dt>
          <dd className="tabular m-0 text-[13px]" data-testid="changelog-kpi-snapshot">
            {formatChangelogCount(source.previousCount)} → {formatChangelogCount(source.currentCount)}
          </dd>
        </div>
        <div className="min-w-0 rounded-[var(--radius-sm)] px-2 py-1.5" style={{ background: "var(--surface-subtle)" }}>
          <dt className="m-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.licenseChanges}
          </dt>
          <dd className="tabular m-0 text-[13px]" data-testid="changelog-kpi-licenses">
            {formatChangelogCount(shifts.length)}
          </dd>
        </div>
        <div className="min-w-0 rounded-[var(--radius-sm)] px-2 py-1.5" style={{ background: "var(--surface-subtle)" }}>
          <dt className="m-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.newlyArchived}
          </dt>
          <dd className="tabular m-0 text-[13px]" data-testid="changelog-kpi-archived">
            {formatChangelogCount(archived.length)}
          </dd>
        </div>
        <div className="min-w-0 rounded-[var(--radius-sm)] px-2 py-1.5" style={{ background: "var(--surface-subtle)" }}>
          <dt className="m-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.starSurges}
          </dt>
          <dd className="tabular m-0 text-[13px]" data-testid="changelog-kpi-surges">
            {formatChangelogCount(surges.length)}
          </dd>
        </div>
      </dl>

      {typeof source.summaryText === "string" && source.summaryText.trim() ? (
        <p
          className="m-0 mt-3 text-[12.5px]"
          style={{ color: "var(--ink-secondary)" }}
          data-testid="star-library-changelog-summary"
        >
          {redactStarLibraryChangelogSecrets(source.summaryText)}
        </p>
      ) : null}

      {!hasMaterialChanges ? (
        <div
          className="mt-4 rounded-[var(--radius-md)] px-4 py-6 text-center"
          style={{ background: "var(--surface-subtle)" }}
          data-testid="star-library-changelog-calm"
        >
          <p className="m-0 text-[13.5px] font-medium" style={{ color: "var(--ink)" }}>
            {copy.calmTitle}
          </p>
          <p className="m-0 mt-1 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.calmBody}
          </p>
          <p
            className="m-0 mt-2 inline-block rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
            style={{ background: "var(--status-ok-soft)", color: "var(--status-ok)" }}
            data-testid="star-library-changelog-no-material"
          >
            {copy.noMaterial}
          </p>
        </div>
      ) : (
        <>
          <div className="mt-4 min-w-0 overflow-x-auto" data-testid="star-library-changelog-tabs">
            <TabList
              ariaLabel={copy.tabsLabel}
              items={tabItems}
              activeId={tab}
              onSelect={setTab}
              panelIdPrefix="star-library-changelog"
              className="flex min-w-0 gap-4"
            />
          </div>

          <div
            {...tabPanelProps("star-library-changelog", tab)}
            tabIndex={0}
            className="mt-3 min-w-0"
            data-testid={`star-library-changelog-section-${tab}`}
          >
            {tab === "licenses" ? (
              <div className="min-w-0">
                <div
                  role="group"
                  aria-label={copy.tabLicenses}
                  className="flex min-w-0 flex-wrap gap-1.5"
                  data-testid="changelog-license-filters"
                >
                  {LICENSE_SHIFT_FILTERS.map((option) => {
                    const label =
                      option === "all"
                        ? copy.filterAll
                        : option === "high_risk"
                          ? copy.filterHighRisk
                          : option === "notable"
                            ? copy.filterNotable
                            : copy.filterRelaxed;
                    const count =
                      option === "all"
                        ? shifts.length
                        : shifts.filter((shift) => shift?.severity === option).length;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={filter === option}
                        onClick={() => setFilter(option)}
                        className="cursor-pointer rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
                        style={{
                          background:
                            filter === option ? "var(--segment-active-bg)" : "var(--surface-active)",
                          color: filter === option ? "var(--ink)" : "var(--ink-secondary)",
                          boxShadow: "inset 0 0 0 1px var(--border)",
                        }}
                        data-testid={`changelog-filter-${option}`}
                      >
                        {label}
                        <span className="tabular ml-1">{count}</span>
                      </button>
                    );
                  })}
                </div>

                {visibleShifts.length === 0 ? (
                  <p
                    className="m-0 mt-3 text-[12.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="changelog-licenses-empty"
                  >
                    {copy.emptyLicenses}
                  </p>
                ) : (
                  <ul
                    className="m-0 mt-3 list-none p-0"
                    aria-label={copy.tabLicenses}
                    data-testid="changelog-license-list"
                  >
                    {visibleShifts.map((shift, index) => {
                      const tone = SEVERITY_TONES[shift?.severity ?? "notable"];
                      const severityLabel =
                        shift?.severity === "high_risk"
                          ? copy.severityHighRisk
                          : shift?.severity === "relaxed"
                            ? copy.severityRelaxed
                            : copy.severityNotable;
                      return (
                        <li
                          key={`${shift?.fullName ?? "shift"}-${index}`}
                          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                          data-testid="changelog-license-row"
                          data-severity={shift?.severity}
                        >
                          {renderRepo(shift?.fullName ?? "", "changelog-license-repo")}
                          <span className="min-w-0 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                            <span data-testid="changelog-license-from">
                              {redactStarLibraryChangelogSecrets(shift?.previousLicense ?? "")}
                            </span>
                            <span aria-hidden="true" className="mx-1">
                              →
                            </span>
                            <span data-testid="changelog-license-to">
                              {redactStarLibraryChangelogSecrets(shift?.currentLicense ?? "")}
                            </span>
                          </span>
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium"
                            style={{ background: tone.background, color: tone.ink }}
                            data-testid="changelog-license-severity"
                          >
                            <span aria-hidden="true">{tone.symbol}</span>
                            {severityLabel}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}

            {tab === "archived" ? (
              <div className="min-w-0">
                <h3 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                  {copy.archivedTitle}
                </h3>
                {archived.length === 0 ? (
                  <p
                    className="m-0 mt-2 text-[12.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="changelog-archived-empty"
                  >
                    {copy.emptyArchived}
                  </p>
                ) : (
                  <ul
                    className="m-0 mt-2 list-none p-0"
                    aria-label={copy.archivedTitle}
                    data-testid="changelog-archived-list"
                  >
                    {archived.map((name, index) => (
                      <li
                        key={`${name}-${index}`}
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                        data-testid="changelog-archived-row"
                      >
                        {renderRepo(name, "changelog-archived-repo")}
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background: "var(--status-warn-soft)",
                            color: "var(--status-warn)",
                          }}
                        >
                          <span aria-hidden="true">◆</span>
                          {copy.newlyArchived}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="m-0 mt-4 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                  {copy.unarchivedTitle}
                </h3>
                {revived.length === 0 ? (
                  <p
                    className="m-0 mt-2 text-[12.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="changelog-unarchived-empty"
                  >
                    {copy.emptyUnarchived}
                  </p>
                ) : (
                  <ul
                    className="m-0 mt-2 list-none p-0"
                    aria-label={copy.unarchivedTitle}
                    data-testid="changelog-unarchived-list"
                  >
                    {revived.map((name, index) => (
                      <li
                        key={`${name}-${index}`}
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                        data-testid="changelog-unarchived-row"
                      >
                        {renderRepo(name, "changelog-unarchived-repo")}
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background: "var(--status-ok-soft)",
                            color: "var(--status-ok)",
                          }}
                        >
                          <span aria-hidden="true">●</span>
                          {copy.unarchivedTitle}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}

            {tab === "surges" ? (
              surges.length === 0 ? (
                <p
                  className="m-0 text-[12.5px]"
                  style={{ color: "var(--ink-muted)" }}
                  data-testid="changelog-surges-empty"
                >
                  {copy.emptySurges}
                </p>
              ) : (
                <ul
                  className="m-0 list-none p-0"
                  aria-label={copy.starSurges}
                  data-testid="changelog-surge-list"
                >
                  {surges.map((surge, index) => (
                    <li
                      key={`${surge?.fullName ?? "surge"}-${index}`}
                      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                      data-testid="changelog-surge-row"
                    >
                      {renderRepo(surge?.fullName ?? "", "changelog-surge-repo")}
                      <span
                        className="tabular shrink-0 text-[12.5px] font-medium"
                        style={{ color: "var(--ink)" }}
                        data-testid="changelog-surge-delta"
                      >
                        {formatChangelogDelta(surge?.deltaStars)}
                      </span>
                      <span
                        className="tabular shrink-0 text-[12.5px]"
                        style={{ color: "var(--signal-accent)" }}
                        data-testid="changelog-surge-growth"
                      >
                        {formatChangelogPercent(surge?.growthPercent)}
                      </span>
                      <span
                        className="tabular shrink-0 text-[11.5px]"
                        style={{ color: "var(--ink-muted)" }}
                        data-testid="changelog-surge-stars"
                      >
                        {formatChangelogStars(surge?.previousStars)} → {formatChangelogStars(surge?.currentStars)}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            ) : null}

            {tab === "membership" ? (
              <div className="min-w-0">
                <h3 className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                  {copy.addedRepos}
                </h3>
                {added.length === 0 ? (
                  <p
                    className="m-0 mt-2 text-[12.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="changelog-added-empty"
                  >
                    {copy.emptyAdded}
                  </p>
                ) : (
                  <ul
                    className="m-0 mt-2 list-none p-0"
                    aria-label={copy.addedRepos}
                    data-testid="changelog-added-list"
                  >
                    {added.map((name, index) => (
                      <li
                        key={`${name}-${index}`}
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                        data-testid="changelog-added-row"
                      >
                        {renderRepo(name, "changelog-added-repo")}
                      </li>
                    ))}
                  </ul>
                )}

                <h3 className="m-0 mt-4 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                  {copy.removedRepos}
                </h3>
                {removed.length === 0 ? (
                  <p
                    className="m-0 mt-2 text-[12.5px]"
                    style={{ color: "var(--ink-muted)" }}
                    data-testid="changelog-removed-empty"
                  >
                    {copy.emptyRemoved}
                  </p>
                ) : (
                  <ul
                    className="m-0 mt-2 list-none p-0"
                    aria-label={copy.removedRepos}
                    data-testid="changelog-removed-list"
                  >
                    {removed.map((name, index) => (
                      <li
                        key={`${name}-${index}`}
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-0 border-b border-solid border-[var(--divider)] py-2 last:border-b-0"
                        data-testid="changelog-removed-row"
                      >
                        {renderRepo(name, "changelog-removed-repo")}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}

/** The panel itself. */
export function StarLibraryChangelogPanel(props: StarLibraryChangelogPanelProps) {
  return <StarLibraryChangelogPanelInner {...props} />;
}
