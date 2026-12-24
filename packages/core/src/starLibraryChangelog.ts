/**
 * starLibraryChangelog.ts
 *
 * 星標館藏異動追蹤與授權變更／封存風險時間軸引擎。
 *
 * 一個作者的星標館藏會在不知不覺間改變：授權條款從寬鬆轉為限制性條款、原作者將專案
 * 封存、專案突然爆紅、或被改名搬遷。本模組比對前後兩份星標館藏快照，產生結構化的
 * 異動時間軸，並輸出五語系去敏 Markdown 報告。
 *
 * 不變量：
 *  - 純本機、零外部依賴、確定性：同一份輸入永遠得到同一份位元組輸出。
 *  - 隱私：personalNote 欄位永遠不被讀取，因此不可能進入報表或 Markdown。
 *  - 去敏：Markdown 只輸出標準 GitHub 連結，並遮罩疑似金鑰。
 *  - 有界：星數爆發清單上限 15 筆（可設定），其餘輸出長度與館藏規模成正比。
 *
 * 免責聲明：輸出僅供工程篩選參考，非法律意見。
 */

import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

/** The five locales the engine can render. */
export type StarLibraryChangelogLocale = SupportedLocale;

/**
 * How much attention a license change deserves.
 *
 * - high_risk: a commercially friendly license turned into a restricted one,
 *   or into no license at all.
 * - notable: every other effective license change.
 * - relaxed: a restricted license turned into a permissive one.
 */
export type LicenseShiftSeverity = "high_risk" | "notable" | "relaxed";

/** One starred repository inside a snapshot. */
export interface LibrarySnapshotRepoInput {
  /** "owner/repo"; the identity of the entry inside a snapshot. */
  fullName: string;
  /** Star count; sanitized so NaN, Infinity and negative values never reach the report. */
  stars?: number | null;
  /** True when the owner archived the repository. */
  archived?: boolean;
  /** SPDX license id, when known. */
  licenseSpdx?: string | null;
  /** Primary language, when known. */
  language?: string | null;
  /** User tags of the repository. */
  tags?: readonly string[];
  /**
   * Private note of the reader.
   *
   * Read by nobody: the note never reaches the report and never reaches the
   * Markdown document, so it cannot leak by accident.
   */
  personalNote?: string | null;
}

/** One license change between two snapshots. */
export interface LicenseShiftEvent {
  /** "owner/repo" of the repository whose license changed. */
  fullName: string;
  /** License before the change; an empty string means "no detectable license". */
  previousLicense: string;
  /** License after the change; an empty string means "no detectable license". */
  currentLicense: string;
  /** How much attention the change deserves. */
  severity: LicenseShiftSeverity;
}

/** One repository whose star count exploded between two snapshots. */
export interface StarSurgeEvent {
  /** "owner/repo" of the repository that surged. */
  fullName: string;
  /** Star count before the surge. */
  previousStars: number;
  /** Star count after the surge. */
  currentStars: number;
  /** Absolute star gain. */
  deltaStars: number;
  /** Relative growth in percent, rounded to an integer. */
  growthPercent: number;
}

/** The full changelog between two starred-library snapshots. */
export interface StarLibraryChangelogReport {
  /** The locale the report was written in. */
  locale: StarLibraryChangelogLocale;
  /** ISO timestamp of the comparison. */
  comparedAt: string;
  /** Number of unique repositories in the previous snapshot. */
  previousCount: number;
  /** Number of unique repositories in the current snapshot. */
  currentCount: number;
  /** Repositories that entered the library. */
  addedRepos: string[];
  /** Repositories that left the library. */
  removedRepos: string[];
  /** Repositories the owner archived between the two snapshots. */
  newlyArchived: string[];
  /** Repositories that are no longer archived. */
  unarchived: string[];
  /** License changes, most severe first. */
  licenseShifts: LicenseShiftEvent[];
  /** Star surges, largest gain first, capped by maxSurges. */
  starSurges: StarSurgeEvent[];
  /** Number of repositories that received their first tag. */
  newlyTaggedCount: number;
  /** True when the comparison produced anything worth reading. */
  hasMaterialChanges: boolean;
  /** One localized sentence describing the comparison. */
  summaryText: string;
}

/** Options of the comparison. */
export interface StarLibraryChangelogOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** ISO timestamp of the comparison; defaults to the current time. */
  comparedAt?: string;
  /** Minimum absolute star gain of a surge. Defaults to 500. */
  minSurgeDelta?: number;
  /** Minimum relative growth of a surge, in percent. Defaults to 25. */
  minSurgePercent?: number;
  /** Maximum number of surges in the report. Defaults to 15. */
  maxSurges?: number;
}

/* -------------------------------------------------------------------------- */
/* Defaults                                                                    */
/* -------------------------------------------------------------------------- */

/** Default minimum absolute star gain of a surge. */
export const STAR_LIBRARY_CHANGELOG_MIN_SURGE_DELTA = 500;
/** Default minimum relative growth of a surge, in percent. */
export const STAR_LIBRARY_CHANGELOG_MIN_SURGE_PERCENT = 25;
/** Default maximum number of surges in a report. */
export const STAR_LIBRARY_CHANGELOG_MAX_SURGES = 15;
/** The locales the engine can render. */
export const STAR_LIBRARY_CHANGELOG_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
/** The placeholder that replaces a masked credential. */
export const STAR_LIBRARY_CHANGELOG_REDACTION = "REDACTED";

/* -------------------------------------------------------------------------- */
/* License classification                                                      */
/* -------------------------------------------------------------------------- */

/** Licenses that keep commercial adoption cheap. */
const PERMISSIVE_LICENSES: ReadonlySet<string> = new Set(
  [
    "MIT",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "Unlicense",
    "0BSD",
    "CC0-1.0",
    "Zlib",
    "BSL-1.0",
  ].map((value) => value.toLowerCase()),
);

/** Copyleft, source-available and unknown-by-design licenses. */
const RESTRICTED_LICENSES: ReadonlySet<string> = new Set(
  [
    "AGPL-3.0",
    "GPL-3.0",
    "GPL-2.0",
    "SSPL-1.0",
    "BUSL-1.1",
    "Elastic-2.0",
    "FSL-1.1-Apache-2.0",
    "NOASSERTION",
  ].map((value) => value.toLowerCase()),
);

/** How a license behaves towards commercial adoption. */
type LicenseTier = "permissive" | "restricted" | "missing" | "unknown";

interface ClassifiedLicense {
  tier: LicenseTier;
  /** Lowercase license id; empty when the repository carries no license. */
  key: string;
  /** The license id as it should be shown. */
  display: string;
}

/** Classifies a license id; the comparison is case-insensitive. */
function classifyLicense(raw: unknown): ClassifiedLicense {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { tier: "missing", key: "", display: "" };
  const key = text.toLowerCase();
  if (PERMISSIVE_LICENSES.has(key)) return { tier: "permissive", key, display: text };
  if (RESTRICTED_LICENSES.has(key)) return { tier: "restricted", key, display: text };
  return { tier: "unknown", key, display: text };
}

/**
 * Grades a license change.
 *
 * The table is deliberately narrow, because the point of the alert is the
 * commercially friendly to restricted transition:
 *
 * - from a permissive license to a restricted license or to no license: high risk;
 * - from a restricted license to a permissive license: relaxed;
 * - every other effective change: notable.
 */
function severityFor(previous: LicenseTier, current: LicenseTier): LicenseShiftSeverity {
  if (previous === "permissive" && (current === "restricted" || current === "missing")) {
    return "high_risk";
  }
  if (previous === "restricted" && current === "permissive") return "relaxed";
  return "notable";
}

/** The rank the license shifts are sorted by: high risk first, relaxed last. */
const SEVERITY_RANK: Readonly<Record<LicenseShiftSeverity, number>> = {
  high_risk: 0,
  notable: 1,
  relaxed: 2,
};

/* -------------------------------------------------------------------------- */
/* Snapshot normalization                                                      */
/* -------------------------------------------------------------------------- */

/** A valid "owner/repo" pair. */
const FULL_NAME_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** Keys that must never enter a map, a set or an object literal. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Validates a repository name.
 *
 * @returns the trimmed name, or null when the name is not a usable identity.
 */
function normalizeFullName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!FULL_NAME_RE.test(trimmed)) return null;
  const parts = trimmed.toLowerCase().split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!owner || !name) return null;
  if (owner === "." || owner === ".." || name === "." || name === "..") return null;
  for (const part of parts) {
    if (FORBIDDEN_KEYS.has(part)) return null;
  }
  return trimmed;
}

/** Turns any star count into a non-negative safe integer. */
function sanitizeStars(raw: unknown): number {
  if (typeof raw !== "number") return 0;
  if (!Number.isFinite(raw)) return 0;
  if (raw <= 0) return 0;
  const floored = Math.floor(raw);
  return floored > Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : floored;
}

/** True when the repository carries at least one non-empty tag. */
function hasTags(raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  for (const tag of raw) {
    if (typeof tag === "string" && tag.trim()) return true;
  }
  return false;
}

/** One normalized repository of a snapshot. */
interface NormalizedRepo {
  /** Lowercase identity. */
  key: string;
  /** The name as the reader wrote it. */
  fullName: string;
  stars: number;
  archived: boolean;
  license: ClassifiedLicense;
  tagged: boolean;
}

/**
 * Indexes a snapshot by identity.
 *
 * The first occurrence of a name wins, so a duplicated entry cannot change the
 * outcome of a comparison.
 */
function indexSnapshot(
  repos: readonly LibrarySnapshotRepoInput[] | null | undefined,
): Map<string, NormalizedRepo> {
  const index = new Map<string, NormalizedRepo>();
  if (!Array.isArray(repos)) return index;
  for (const repo of repos) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = normalizeFullName(repo.fullName);
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    if (index.has(key)) continue;
    index.set(key, {
      key,
      fullName,
      stars: sanitizeStars(repo.stars),
      archived: repo.archived === true,
      license: classifyLicense(repo.licenseSpdx),
      tagged: hasTags(repo.tags),
      // The personal note is deliberately not read: a private note stays private.
    });
  }
  return index;
}

/* -------------------------------------------------------------------------- */
/* Options                                                                     */
/* -------------------------------------------------------------------------- */

/** Resolves the moment of the comparison. */
function resolveComparedAt(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
  }
  return new Date().toISOString();
}

/** Resolves a non-negative threshold, falling back to the default. */
function resolveThreshold(raw: unknown, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  if (raw < 0) return fallback;
  return Math.floor(raw);
}

/** Resolves the cap of the surge list. */
function resolveMaxSurges(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return STAR_LIBRARY_CHANGELOG_MAX_SURGES;
  if (raw < 0) return STAR_LIBRARY_CHANGELOG_MAX_SURGES;
  return Math.floor(raw);
}

/* -------------------------------------------------------------------------- */
/* Growth                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Relative growth in percent, rounded to an integer.
 *
 * A repository that had no stars cannot have a meaningful percentage, so it
 * reports a full hundred percent when it gained stars and zero otherwise.
 */
function growthPercent(previousStars: number, currentStars: number): number {
  if (previousStars <= 0) return currentStars > 0 ? 100 : 0;
  const percent = ((currentStars - previousStars) / previousStars) * 100;
  if (!Number.isFinite(percent)) return 0;
  // Adding zero turns -0 into 0.
  return Math.round(percent) + 0;
}

/* -------------------------------------------------------------------------- */
/* Ordering                                                                    */
/* -------------------------------------------------------------------------- */

/** Case-insensitive name ordering with a stable tie break. */
function compareNames(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/* -------------------------------------------------------------------------- */
/* Localized copy                                                              */
/* -------------------------------------------------------------------------- */

interface ChangelogLabels {
  title: string;
  comparedAt: string;
  librarySize: string;
  summary: string;
  licenseChanges: string;
  repository: string;
  previousLicense: string;
  currentLicense: string;
  risk: string;
  highRisk: string;
  notable: string;
  relaxed: string;
  noLicense: string;
  newlyArchived: string;
  unarchived: string;
  starSurges: string;
  change: string;
  growth: string;
  added: string;
  removed: string;
  organization: string;
  newlyTagged: string;
  noChanges: string;
  privacy: string;
}

const ZH_TW_LABELS: ChangelogLabels = {
  title: "星標館藏異動時間軸",
  comparedAt: "比對時間",
  librarySize: "館藏規模",
  summary: "摘要",
  licenseChanges: "授權變更",
  repository: "專案",
  previousLicense: "變更前授權",
  currentLicense: "變更後授權",
  risk: "風險等級",
  highRisk: "高風險",
  notable: "值得注意",
  relaxed: "條件放寬",
  noLicense: "無",
  newlyArchived: "新封存專案",
  unarchived: "解除封存專案",
  starSurges: "星數爆發",
  change: "星數變化",
  growth: "成長幅度",
  added: "新增星標",
  removed: "移除星標",
  organization: "整理進度",
  newlyTagged: "新加上標籤",
  noChanges: "與上一次快照相比，星標館藏沒有實質異動。",
  privacy: "本報告僅含公開專案資訊，不含任何個人筆記或金鑰。",
};

const ZH_CN_LABELS: ChangelogLabels = {
  title: "星标馆藏异动时间轴",
  comparedAt: "比对时间",
  librarySize: "馆藏规模",
  summary: "摘要",
  licenseChanges: "授权变更",
  repository: "项目",
  previousLicense: "变更前授权",
  currentLicense: "变更后授权",
  risk: "风险等级",
  highRisk: "高风险",
  notable: "值得关注",
  relaxed: "条件放宽",
  noLicense: "无",
  newlyArchived: "新封存项目",
  unarchived: "解除封存项目",
  starSurges: "星数爆发",
  change: "星数变化",
  growth: "增长幅度",
  added: "新增星标",
  removed: "移除星标",
  organization: "整理进度",
  newlyTagged: "新加上标签",
  noChanges: "与上一次快照相比，星标馆藏没有实质异动。",
  privacy: "本报告仅含公开项目资讯，不含任何个人笔记或金钥。",
};

const EN_LABELS: ChangelogLabels = {
  title: "Starred Library Changelog",
  comparedAt: "Compared at",
  librarySize: "Library size",
  summary: "Summary",
  licenseChanges: "License changes",
  repository: "Repository",
  previousLicense: "Previous license",
  currentLicense: "Current license",
  risk: "Risk level",
  highRisk: "High risk",
  notable: "Notable",
  relaxed: "Relaxed",
  noLicense: "None",
  newlyArchived: "Newly archived",
  unarchived: "No longer archived",
  starSurges: "Star surges",
  change: "Star change",
  growth: "Growth",
  added: "Added stars",
  removed: "Removed stars",
  organization: "Organisation progress",
  newlyTagged: "Newly tagged",
  noChanges: "The starred library shows no material change since the previous snapshot.",
  privacy: "This report contains public repository facts only; no personal note or key is included.",
};

const JA_LABELS: ChangelogLabels = {
  title: "スター付きライブラリ変更履歴",
  comparedAt: "比較日時",
  librarySize: "ライブラリ規模",
  summary: "概要",
  licenseChanges: "ライセンス変更",
  repository: "リポジトリ",
  previousLicense: "変更前のライセンス",
  currentLicense: "変更後のライセンス",
  risk: "リスク区分",
  highRisk: "高リスク",
  notable: "要注意",
  relaxed: "緩和",
  noLicense: "なし",
  newlyArchived: "新規アーカイブ",
  unarchived: "アーカイブ解除",
  starSurges: "スター急増",
  change: "スター増減",
  growth: "成長率",
  added: "追加したスター",
  removed: "削除したスター",
  organization: "整理の進捗",
  newlyTagged: "新規タグ付け",
  noChanges: "前回のスナップショットと比べて、実質的な変更はありません。",
  privacy: "本レポートは公開情報のみを含み、個人メモやキーは含まれません。",
};

const KO_LABELS: ChangelogLabels = {
  title: "스타 라이브러리 변경 기록",
  comparedAt: "비교 일시",
  librarySize: "라이브러리 규모",
  summary: "요약",
  licenseChanges: "라이선스 변경",
  repository: "저장소",
  previousLicense: "변경 전 라이선스",
  currentLicense: "변경 후 라이선스",
  risk: "위험 등급",
  highRisk: "고위험",
  notable: "주의",
  relaxed: "완화",
  noLicense: "없음",
  newlyArchived: "신규 아카이브",
  unarchived: "아카이브 해제",
  starSurges: "스타 급증",
  change: "스타 변화",
  growth: "성장률",
  added: "추가된 스타",
  removed: "제거된 스타",
  organization: "정리 진행",
  newlyTagged: "신규 태그",
  noChanges: "이전 스냅샷과 비교해 실질적인 변경 사항이 없습니다.",
  privacy: "이 보고서는 공개된 저장소 정보만 포함하며 개인 메모나 키는 포함하지 않습니다.",
};

const LABELS_BY_LOCALE: Readonly<Record<SupportedLocale, ChangelogLabels>> = {
  "zh-TW": ZH_TW_LABELS,
  "zh-CN": ZH_CN_LABELS,
  en: EN_LABELS,
  ja: JA_LABELS,
  ko: KO_LABELS,
};

/* -------------------------------------------------------------------------- */
/* Summary                                                                     */
/* -------------------------------------------------------------------------- */

/** The numbers the summary sentence talks about. */
interface SummaryFacts {
  previous: number;
  current: number;
  added: number;
  removed: number;
  archived: number;
  licenses: number;
  highRisk: number;
  surges: number;
  tagged: number;
}

/** Fills the placeholders of a summary template. */
function fillTemplate(template: string, facts: SummaryFacts): string {
  return template
    .split("{previous}")
    .join(String(facts.previous))
    .split("{current}")
    .join(String(facts.current))
    .split("{added}")
    .join(String(facts.added))
    .split("{removed}")
    .join(String(facts.removed))
    .split("{archived}")
    .join(String(facts.archived))
    .split("{licenses}")
    .join(String(facts.licenses))
    .split("{highRisk}")
    .join(String(facts.highRisk))
    .split("{surges}")
    .join(String(facts.surges))
    .split("{tagged}")
    .join(String(facts.tagged));
}

/** The one sentence summary of a comparison, in every locale. */
function buildSummary(locale: SupportedLocale, facts: SummaryFacts, hasChanges: boolean): string {
  if (!hasChanges) {
    switch (locale) {
      case "zh-TW":
        return "與上一次快照相比，星標館藏沒有實質異動。";
      case "zh-CN":
        return "与上一次快照相比，星标馆藏没有实质异动。";
      case "ja":
        return "前回のスナップショットと比べて、実質的な変更はありません。";
      case "ko":
        return "이전 스냅샷과 비교해 실질적인 변경 사항이 없습니다.";
      default:
        return "The starred library shows no material change since the previous snapshot.";
    }
  }
  switch (locale) {
    case "zh-TW":
      return fillTemplate(
        "館藏由 {previous} 個專案變更為 {current} 個：新增 {added} 個、移除 {removed} 個、新封存 {archived} 個、授權異動 {licenses} 項（其中高風險 {highRisk} 項）、星數爆發 {surges} 個、新加上標籤 {tagged} 個。",
        facts,
      );
    case "zh-CN":
      return fillTemplate(
        "馆藏由 {previous} 个项目变更为 {current} 个：新增 {added} 个、移除 {removed} 个、新封存 {archived} 个、授权异动 {licenses} 项（其中高风险 {highRisk} 项）、星数爆发 {surges} 个、新加上标签 {tagged} 个。",
        facts,
      );
    case "ja":
      return fillTemplate(
        "ライブラリは {previous} 件から {current} 件へ変化しました：追加 {added} 件、削除 {removed} 件、新規アーカイブ {archived} 件、ライセンス変更 {licenses} 件（うち高リスク {highRisk} 件）、スター急増 {surges} 件、新規タグ付け {tagged} 件。",
        facts,
      );
    case "ko":
      return fillTemplate(
        "라이브러리가 {previous}개에서 {current}개로 변경되었습니다: 추가 {added}개, 제거 {removed}개, 신규 아카이브 {archived}개, 라이선스 변경 {licenses}건(고위험 {highRisk}건), 스타 급증 {surges}개, 신규 태그 {tagged}개.",
        facts,
      );
    default:
      return fillTemplate(
        "The library moved from {previous} to {current} repositories: {added} added, {removed} removed, {archived} newly archived, {licenses} license changes ({highRisk} of them high risk), {surges} star surges and {tagged} newly tagged repositories.",
        facts,
      );
  }
}

/* -------------------------------------------------------------------------- */
/* Markdown safety                                                             */
/* -------------------------------------------------------------------------- */

/** Control characters no renderer understands, plus zero-width marks. */
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
const HIDDEN_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Shapes that look like credentials and must never be published. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /(?<![A-Za-z0-9_])ghp_[A-Za-z0-9]{4,}/g,
  /(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{4,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g,
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{10,}/g,
  /(?<![A-Za-z0-9])AKIA[0-9A-Z]{8,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/** Masks anything that looks like a credential. */
function maskSecrets(value: string): string {
  let out = value;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, STAR_LIBRARY_CHANGELOG_REDACTION);
  }
  return out;
}

/** Makes a value safe inside a Markdown document. */
function escapeMarkdown(value: string): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(HIDDEN_CHARS_RE, "");
  text = text.replace(/\r\n|\r|\n/g, " ");
  text = text.replace(/<\s*\/?\s*script\b[^>]*>/gi, "");
  text = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  text = text.replace(/\\/g, "\\\\");
  text = text.replace(/\|/g, "\\|");
  text = text.replace(/[\u0060]/g, "&#96;");
  text = text.replace(/\*/g, "\\*");
  text = text.replace(/\[/g, "\\[").replace(/\]/g, "\\]");
  return text.trim();
}

/** Renders a repository as a standard GitHub link. */
function renderRepoLink(fullName: string): string {
  const safe = maskSecrets(fullName);
  return "[" + escapeMarkdown(safe) + "](https://github.com/" + safe + ")";
}

/** The localized label of a severity. */
function severityLabel(labels: ChangelogLabels, severity: LicenseShiftSeverity): string {
  if (severity === "high_risk") return labels.highRisk;
  if (severity === "relaxed") return labels.relaxed;
  return labels.notable;
}

/* -------------------------------------------------------------------------- */
/* Entry points                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Compares two starred-library snapshots.
 *
 * The computation is pure and local: the only clock read is the optional
 * comparison timestamp, and every number is derived from the given snapshots.
 *
 * A repository counts as a star surge only when it passes both the absolute
 * and the relative threshold, so a huge repository gaining a few stars does
 * not drown the timeline.
 *
 * @param previousRepos the earlier snapshot.
 * @param currentRepos the later snapshot.
 * @param options the locale, the comparison timestamp and the surge thresholds.
 */
export function buildStarLibraryChangelog(
  previousRepos: readonly LibrarySnapshotRepoInput[],
  currentRepos: readonly LibrarySnapshotRepoInput[],
  options?: StarLibraryChangelogOptions,
): StarLibraryChangelogReport {
  const locale = normalizeLocale(options?.locale, "en");
  const comparedAt = resolveComparedAt(options?.comparedAt);
  const minSurgeDelta = resolveThreshold(
    options?.minSurgeDelta,
    STAR_LIBRARY_CHANGELOG_MIN_SURGE_DELTA,
  );
  const minSurgePercent = resolveThreshold(
    options?.minSurgePercent,
    STAR_LIBRARY_CHANGELOG_MIN_SURGE_PERCENT,
  );
  const maxSurges = resolveMaxSurges(options?.maxSurges);

  const previous = indexSnapshot(previousRepos);
  const current = indexSnapshot(currentRepos);

  const addedRepos: string[] = [];
  const removedRepos: string[] = [];
  const newlyArchived: string[] = [];
  const unarchived: string[] = [];
  const licenseShifts: LicenseShiftEvent[] = [];
  const starSurges: StarSurgeEvent[] = [];
  let newlyTaggedCount = 0;

  for (const [key, repo] of current) {
    const before = previous.get(key);
    if (!before) {
      addedRepos.push(repo.fullName);
      continue;
    }
    if (!before.archived && repo.archived) newlyArchived.push(repo.fullName);
    if (before.archived && !repo.archived) unarchived.push(repo.fullName);
    if (before.license.key !== repo.license.key) {
      licenseShifts.push({
        fullName: repo.fullName,
        previousLicense: before.license.display,
        currentLicense: repo.license.display,
        severity: severityFor(before.license.tier, repo.license.tier),
      });
    }
    const deltaStars = repo.stars - before.stars;
    if (deltaStars > 0) {
      const percent = growthPercent(before.stars, repo.stars);
      if (deltaStars >= minSurgeDelta && percent >= minSurgePercent) {
        starSurges.push({
          fullName: repo.fullName,
          previousStars: before.stars,
          currentStars: repo.stars,
          deltaStars,
          growthPercent: percent,
        });
      }
    }
    if (!before.tagged && repo.tagged) newlyTaggedCount += 1;
  }

  for (const [key, repo] of previous) {
    if (!current.has(key)) removedRepos.push(repo.fullName);
  }

  addedRepos.sort(compareNames);
  removedRepos.sort(compareNames);
  newlyArchived.sort(compareNames);
  unarchived.sort(compareNames);
  licenseShifts.sort((a, b) => {
    const rank = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (rank !== 0) return rank;
    return compareNames(a.fullName, b.fullName);
  });
  starSurges.sort((a, b) => {
    if (a.deltaStars !== b.deltaStars) return b.deltaStars - a.deltaStars;
    return compareNames(a.fullName, b.fullName);
  });

  const limitedSurges = starSurges.slice(0, maxSurges);
  const highRiskCount = licenseShifts.filter((shift) => shift.severity === "high_risk").length;
  const hasMaterialChanges =
    addedRepos.length > 0 ||
    removedRepos.length > 0 ||
    newlyArchived.length > 0 ||
    unarchived.length > 0 ||
    licenseShifts.length > 0 ||
    limitedSurges.length > 0 ||
    newlyTaggedCount > 0;

  const facts: SummaryFacts = {
    previous: previous.size,
    current: current.size,
    added: addedRepos.length,
    removed: removedRepos.length,
    archived: newlyArchived.length,
    licenses: licenseShifts.length,
    highRisk: highRiskCount,
    surges: limitedSurges.length,
    tagged: newlyTaggedCount,
  };

  return {
    locale,
    comparedAt,
    previousCount: previous.size,
    currentCount: current.size,
    addedRepos,
    removedRepos,
    newlyArchived,
    unarchived,
    licenseShifts,
    starSurges: limitedSurges,
    newlyTaggedCount,
    hasMaterialChanges,
    summaryText: buildSummary(locale, facts, hasMaterialChanges),
  };
}

/**
 * Renders the changelog as a Markdown document.
 *
 * The document contains public repository facts only: no personal note ever
 * reaches it, and every repository name is a standard GitHub link. The same
 * report always produces the same bytes.
 *
 * @param report the report to render.
 */
export function formatStarLibraryChangelogMarkdown(report: StarLibraryChangelogReport): string {
  const safe = report ?? ({} as StarLibraryChangelogReport);
  const locale = normalizeLocale(safe.locale, "en");
  const labels = LABELS_BY_LOCALE[locale];

  const previousCount = Number.isFinite(safe.previousCount)
    ? Math.max(0, Math.floor(safe.previousCount))
    : 0;
  const currentCount = Number.isFinite(safe.currentCount)
    ? Math.max(0, Math.floor(safe.currentCount))
    : 0;
  const addedRepos = Array.isArray(safe.addedRepos) ? safe.addedRepos : [];
  const removedRepos = Array.isArray(safe.removedRepos) ? safe.removedRepos : [];
  const newlyArchived = Array.isArray(safe.newlyArchived) ? safe.newlyArchived : [];
  const unarchived = Array.isArray(safe.unarchived) ? safe.unarchived : [];
  const licenseShifts = Array.isArray(safe.licenseShifts) ? safe.licenseShifts : [];
  const starSurges = Array.isArray(safe.starSurges) ? safe.starSurges : [];
  const newlyTaggedCount = Number.isFinite(safe.newlyTaggedCount)
    ? Math.max(0, Math.floor(safe.newlyTaggedCount))
    : 0;

  const lines: string[] = [];
  lines.push("# " + escapeMarkdown(labels.title));
  lines.push("");
  lines.push("- **" + escapeMarkdown(labels.comparedAt) + "**: " + escapeMarkdown(safe.comparedAt ?? ""));
  lines.push(
    "- **" +
      escapeMarkdown(labels.librarySize) +
      "**: " +
      String(previousCount) +
      " → " +
      String(currentCount),
  );
  lines.push("- **" + escapeMarkdown(labels.summary) + "**: " + escapeMarkdown(safe.summaryText ?? ""));
  lines.push("");

  if (safe.hasMaterialChanges !== true) {
    lines.push("_" + escapeMarkdown(labels.noChanges) + "_");
    lines.push("");
  }

  if (licenseShifts.length > 0) {
    lines.push("## " + escapeMarkdown(labels.licenseChanges));
    lines.push("");
    lines.push(
      "| " +
        escapeMarkdown(labels.repository) +
        " | " +
        escapeMarkdown(labels.previousLicense) +
        " | " +
        escapeMarkdown(labels.currentLicense) +
        " | " +
        escapeMarkdown(labels.risk) +
        " |",
    );
    lines.push("| --- | --- | --- | --- |");
    for (const shift of licenseShifts) {
      const before = shift.previousLicense ? escapeMarkdown(shift.previousLicense) : labels.noLicense;
      const after = shift.currentLicense ? escapeMarkdown(shift.currentLicense) : labels.noLicense;
      lines.push(
        "| " +
          renderRepoLink(shift.fullName) +
          " | " +
          before +
          " | " +
          after +
          " | " +
          escapeMarkdown(severityLabel(labels, shift.severity)) +
          " |",
      );
    }
    lines.push("");
  }

  if (newlyArchived.length > 0) {
    lines.push("## " + escapeMarkdown(labels.newlyArchived));
    lines.push("");
    for (const fullName of newlyArchived) lines.push("- " + renderRepoLink(fullName));
    lines.push("");
  }

  if (unarchived.length > 0) {
    lines.push("## " + escapeMarkdown(labels.unarchived));
    lines.push("");
    for (const fullName of unarchived) lines.push("- " + renderRepoLink(fullName));
    lines.push("");
  }

  if (starSurges.length > 0) {
    lines.push("## " + escapeMarkdown(labels.starSurges));
    lines.push("");
    lines.push(
      "| " +
        escapeMarkdown(labels.repository) +
        " | " +
        escapeMarkdown(labels.change) +
        " | " +
        escapeMarkdown(labels.growth) +
        " |",
    );
    lines.push("| --- | --- | --- |");
    for (const surge of starSurges) {
      const delta = Number.isFinite(surge.deltaStars) ? Math.trunc(surge.deltaStars) : 0;
      const percent = Number.isFinite(surge.growthPercent) ? Math.trunc(surge.growthPercent) : 0;
      lines.push(
        "| " +
          renderRepoLink(surge.fullName) +
          " | +" +
          String(delta) +
          " | +" +
          String(percent) +
          "% |",
      );
    }
    lines.push("");
  }

  if (addedRepos.length > 0) {
    lines.push("## " + escapeMarkdown(labels.added));
    lines.push("");
    for (const fullName of addedRepos) lines.push("- " + renderRepoLink(fullName));
    lines.push("");
  }

  if (removedRepos.length > 0) {
    lines.push("## " + escapeMarkdown(labels.removed));
    lines.push("");
    for (const fullName of removedRepos) lines.push("- " + renderRepoLink(fullName));
    lines.push("");
  }

  if (newlyTaggedCount > 0) {
    lines.push("## " + escapeMarkdown(labels.organization));
    lines.push("");
    lines.push("- **" + escapeMarkdown(labels.newlyTagged) + "**: " + String(newlyTaggedCount));
    lines.push("");
  }

  lines.push("> " + escapeMarkdown(labels.privacy));
  const document = lines.join("\n").replace(/\n+$/, "") + "\n";
  return maskSecrets(document);
}
