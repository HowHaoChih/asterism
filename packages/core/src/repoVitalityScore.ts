/**
 * Repository vitality & sustainability scorer.
 *
 * A star count measures historical fame, not whether a project is still
 * healthy to depend on today. This module computes a deterministic 0-100
 * vitality score for a repository from the signals that actually predict
 * survivability - push activity, archive state, release cadence, issue/star
 * pressure, commercial licence clarity and documentation completeness - and
 * explains every verdict with localized green flags and red flags.
 *
 * Rules that shape every decision here:
 *
 * - Pure and deterministic. The only clock read is the optional reference
 *   date; the same input always produces the same bytes.
 * - Local only. No network, no storage, no telemetry.
 * - Bounded. Scores are clamped to [0, 100]; grades come from a fixed table;
 *   flag lists never exceed three entries.
 * - Hostile-input safe. NaN, Infinity, negative numbers, invalid or future
 *   dates and prototype-pollution names degrade gracefully instead of
 *   throwing or producing NaN.
 */

import { normalizeLocale } from "./i18n.ts";
import { parseUtcInstant } from "./isoTime.ts";

/** Letter grade of a vitality score. */
export type VitalityGrade = "A+" | "A" | "B" | "C" | "D" | "F";

/** Locales the engine can narrate in. */
export type VitalityLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** Everything the engine needs to know about one repository. */
export interface RepoVitalityInput {
  /** "owner/repo"; the identity of the repository. */
  fullName: string;
  /** Star count; sanitized, never NaN and never negative. */
  stars?: number | null;
  /** Fork count; anything but a non-negative number counts as unknown. */
  forks?: number | null;
  /** Number of open issues; anything but a non-negative number counts as unknown. */
  openIssues?: number | null;
  /** The owner archived the repository. */
  archived?: boolean;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /** ISO timestamp of the repository creation. */
  createdAt?: string | null;
  /** SPDX license id, when known. */
  licenseSpdx?: string | null;
  /** Short repository description. */
  description?: string | null;
  /** Project homepage; null or empty means there is none, undefined that nobody knows. */
  homepage?: string | null;
  /** Repository topics. */
  topics?: readonly string[];
  /** Number of releases published in the last 90 days. */
  recentReleaseCount90d?: number | null;
}

/** The verdict for one repository. */
export interface RepoVitalityResult {
  /** "owner/repo" of the scored repository. */
  fullName: string;
  /** Overall vitality score, an integer between 0 and 100. */
  score: number;
  /** Letter grade derived from the score. */
  grade: VitalityGrade;
  /** Days since the last push; null when the date is unknown. */
  daysSinceLastPush: number | null;
  /** The three dimensions the score is built from. */
  subscores: {
    /** Maintenance activity: recent pushes and release cadence. */
    freshness: number;
    /** Governance: licence, description, topics, homepage and project age. */
    governance: number;
    /** Community balance: fork participation and issue pressure. */
    communityBalance: number;
  };
  /** At most three localized reasons the project looks healthy. */
  greenFlags: string[];
  /** At most three localized reasons the project looks risky. */
  redFlags: string[];
  /** Whether the repository is archived. */
  archived: boolean;
}

/** The health check of a whole library of repositories. */
export interface LibraryVitalityBatchReport {
  /** Locale the report is narrated in. */
  locale: VitalityLocale;
  /** ISO timestamp the report was computed against. */
  evaluatedAt: string;
  /** Number of unique valid repositories scored. */
  totalRepos: number;
  /** Average vitality score, an integer between 0 and 100. */
  averageScore: number;
  /** How many repositories landed in each grade. */
  gradeDistribution: Record<VitalityGrade, number>;
  /** At most ten best repositories, highest score first. */
  topHealthy: RepoVitalityResult[];
  /** At most twenty repositories needing attention, lowest score first. */
  atRisk: RepoVitalityResult[];
  /** One localized paragraph describing the library. */
  summaryText: string;
}

/** Options of the computation. */
export interface RepoVitalityOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** The moment the score is computed against; defaults to the current time. */
  now?: Date | string;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** Maximum number of green flags reported per repository. */
export const VITALITY_MAX_GREEN_FLAGS = 3;

/** Maximum number of red flags reported per repository. */
export const VITALITY_MAX_RED_FLAGS = 3;

/** Maximum number of repositories listed as healthiest. */
export const VITALITY_MAX_TOP_HEALTHY = 10;

/** Maximum number of repositories listed as at risk. */
export const VITALITY_MAX_AT_RISK = 20;

/** Hard score ceiling for an archived repository. */
export const VITALITY_ARCHIVED_SCORE_CAP = 35;

/** Activity score used when the last push date is unknown. */
export const VITALITY_UNKNOWN_ACTIVITY_SCORE = 25;

/** Fork or issue score used when that count is unknown: neither a merit nor a fault. */
export const VITALITY_UNKNOWN_COMMUNITY_SCORE = 50;

/** Days after which a repository counts as stale. */
export const VITALITY_STALE_DAYS = 365;

/** Days after which a repository counts as mature. */
export const VITALITY_MATURE_DAYS = 365;

/** Score below which a repository is listed as at risk. */
export const VITALITY_AT_RISK_SCORE = 50;

/** Score at or above which a repository counts as healthy. */
export const VITALITY_HEALTHY_SCORE = 80;

/** Freshness bands: the newer the last push, the higher the activity score. */
export const VITALITY_FRESHNESS_BANDS: ReadonlyArray<{ maxDays: number; score: number }> = [
  { maxDays: 7, score: 100 },
  { maxDays: 30, score: 92 },
  { maxDays: 90, score: 78 },
  { maxDays: 180, score: 58 },
  { maxDays: 365, score: 32 },
  { maxDays: 730, score: 12 },
  { maxDays: Number.POSITIVE_INFINITY, score: 0 },
];

/** Weights of the three sub-scores in the overall score. */
export const VITALITY_WEIGHTS = {
  freshness: 0.45,
  governance: 0.3,
  communityBalance: 0.25,
} as const;

/** Grade thresholds, highest grade first. */
export const VITALITY_GRADE_THRESHOLDS: ReadonlyArray<{ min: number; grade: VitalityGrade }> = [
  { min: 90, grade: "A+" },
  { min: 80, grade: "A" },
  { min: 68, grade: "B" },
  { min: 52, grade: "C" },
  { min: 35, grade: "D" },
  { min: 0, grade: "F" },
];

/** Identifiers of the green flags the engine can report. */
export type GreenFlagKey =
  | "active-recently"
  | "recent-release"
  | "license-clear"
  | "docs-complete"
  | "topics-tagged"
  | "community-engaged"
  | "issues-under-control";

/** Identifiers of the red flags the engine can report. */
export type RedFlagKey =
  | "archived"
  | "stale"
  | "issue-backlog"
  | "missing-license"
  | "weak-presence"
  | "no-topics"
  | "no-forks"
  | "no-releases";

/* -------------------------------------------------------------------------- */
/* Localized messages                                                          */
/* -------------------------------------------------------------------------- */

const GREEN_MESSAGES: Record<VitalityLocale, Record<GreenFlagKey, string>> = {
  "zh-TW": {
    "active-recently": "近 30 天內仍有推送，維護持續進行中",
    "recent-release": "近 90 天有釋出節奏，版本管理有紀律",
    "license-clear": "授權標示清楚，可直接查閱條款",
    "docs-complete": "描述與官網齊全，新手上手成本低",
    "topics-tagged": "主題標籤完整，搜尋與分類清楚",
    "community-engaged": "Fork 參與比例健康，社群真的形成",
    "issues-under-control": "Issue 壓力比低，維護者還應得過來",
  },
  "zh-CN": {
    "active-recently": "近 30 天内仍有推送，维护持续进行中",
    "recent-release": "近 90 天有发布节奏，版本管理有纪律",
    "license-clear": "授权标识清楚，可直接查阅条款",
    "docs-complete": "描述与官网齐全，新手上手成本低",
    "topics-tagged": "主题标签完整，搜索与分类清楚",
    "community-engaged": "Fork 参与比例健康，社区真的形成",
    "issues-under-control": "Issue 压力比低，维护者还应付得来",
  },
  en: {
    "active-recently": "Pushed within the last 30 days, maintenance is ongoing",
    "recent-release": "Released within the last 90 days, disciplined versioning",
    "license-clear": "License is clearly declared, so its terms can be checked",
    "docs-complete": "Description and homepage are in place, easy to onboard",
    "topics-tagged": "Topics are well tagged, easy to find and classify",
    "community-engaged": "Fork participation is healthy, a real community formed",
    "issues-under-control": "Issue pressure is low, maintainers keep up",
  },
  ja: {
    "active-recently": "直近30日以内にプッシュがあり、保守が継続中",
    "recent-release": "直近90日以内にリリースがあり、リリース運用が徹底",
    "license-clear": "ライセンスが明記されており、条件を確認できる",
    "docs-complete": "説明と公式サイトが揃っており、導入が容易",
    "topics-tagged": "トピックタグが豊富で、発見と分類が容易",
    "community-engaged": "フォーク参加が健全で、コミュニティが形成されている",
    "issues-under-control": "Issue 圧力が低く、保守者が対応できていると見られる",
  },
  ko: {
    "active-recently": "최근 30일 이내 푸시가 있어 관리가 이어지고 있음",
    "recent-release": "최근 90일 이내 릴리스가 있어 버전 관리가 규칙적",
    "license-clear": "라이선스가 명확히 표기되어 조건을 확인할 수 있음",
    "docs-complete": "설명과 홈페이지가 갖춰져 온보딩이 쉬움",
    "topics-tagged": "토픽 태그가 충실해 찾기와 분류가 쉬움",
    "community-engaged": "포크 참여가 건전해 커뮤니티가 형성되고 있음",
    "issues-under-control": "이슈 압력이 낮아 메인테이너가 대응하고 있음",
  },
};

const RED_MESSAGES: Record<VitalityLocale, Record<RedFlagKey, string>> = {
  "zh-TW": {
    archived: "專案已封存，長期維護已停止",
    stale: "超過一年沒有任何推送，專案可能已停擺",
    "issue-backlog": "Open issue 壓力偏高，待辦明顯積壓",
    "missing-license": "缺少明確授權聲明，商用風險高",
    "weak-presence": "缺少描述或官網，難以快速判斷能不能用",
    "no-topics": "沒有任何主題標籤，可發現性偏低",
    "no-forks": "Fork 與 Star 比例極低，外部參與不足",
    "no-releases": "近 90 天沒有任何釋出，發布節奏中斷",
  },
  "zh-CN": {
    archived: "项目已封存，长期维护已停止",
    stale: "超过一年没有任何推送，项目可能已停摆",
    "issue-backlog": "Open issue 压力偏高，待办明显积压",
    "missing-license": "缺少明确授权声明，商用风险高",
    "weak-presence": "缺少描述或官网，难以快速判断能不能用",
    "no-topics": "没有任何主题标签，可发现性偏低",
    "no-forks": "Fork 与 Star 比例极低，外部参与不足",
    "no-releases": "近 90 天没有任何发布，发布节奏中断",
  },
  en: {
    archived: "Repository is archived, long-term maintenance has stopped",
    stale: "No push for more than a year, the project may be dormant",
    "issue-backlog": "Open issue backlog is heavy relative to the project size",
    "missing-license": "No clear license declared, high commercial risk",
    "weak-presence": "Missing description or homepage, hard to judge at a glance",
    "no-topics": "No topics at all, hard to discover",
    "no-forks": "Fork-to-star ratio is near zero, almost no outside participation",
    "no-releases": "No release in the last 90 days, the release rhythm broke",
  },
  ja: {
    archived: "リポジトリはアーカイブ済みで、長期保守は停止",
    stale: "1年以上プッシュがなく、プロジェクトが休止している可能性",
    "issue-backlog": "オープンIssueの滞留が多く、バックログが積み上がっている",
    "missing-license": "ライセンスの明示がなく、商用利用のリスクが高い",
    "weak-presence": "説明または公式サイトがなく、すぐには判断しにくい",
    "no-topics": "トピックタグが皆無で、発見性が低い",
    "no-forks": "フォークとスターの比率がほぼゼロで、外部参加が乏しい",
    "no-releases": "直近90日以内にリリースがなく、リリース運用が途切れた",
  },
  ko: {
    archived: "리포지토리가 아카이브되어 장기 관리가 중단됨",
    stale: "1년 이상 푸시가 없어 프로젝트가 정체되었을 수 있음",
    "issue-backlog": "오픈 이슈 적체가 프로젝트 규모에 비해 과도함",
    "missing-license": "명확한 라이선스 표기가 없어 상업적 이용 위험이 높음",
    "weak-presence": "설명이나 홈페이지가 빠져 있어 빠르게 판단하기 어려움",
    "no-topics": "토픽 태그가 전혀 없어 발견성이 낮음",
    "no-forks": "포크-스타 비율이 거의 0으로 외부 참여가 부족",
    "no-releases": "최근 90일 이내 릴리스가 없어 릴리스 리듬이 끊김",
  },
};

const SUMMARY_TEMPLATES: Record<VitalityLocale, string> = {
  "zh-TW":
    "本次體檢評估 {total} 個專案，平均生命力評分 {avg} 分；等級分布為 A+ {aplus}、A {a}、B {b}、C {c}、D {d}、F {f}。其中 {healthy} 個專案狀態健康（80 分以上），{risk} 個專案需要優先關注（50 分以下或已封存），已封存的專案共 {archived} 個。",
  "zh-CN":
    "本次体检评估 {total} 个项目，平均生命力评分 {avg} 分；等级分布为 A+ {aplus}、A {a}、B {b}、C {c}、D {d}、F {f}。其中 {healthy} 个项目状态健康（80 分以上），{risk} 个项目需要优先关注（50 分以下或已封存），已封存的项目共 {archived} 个。",
  en:
    "Scored {total} repositories with an average vitality of {avg}/100. Grades: A+ {aplus}, A {a}, B {b}, C {c}, D {d}, F {f}. {healthy} repositories look healthy (80 and above), {risk} need attention first (below 50 or archived), including {archived} archived repositories.",
  ja:
    "{total} 件のリポジトリを評価し、平均生命力スコアは {avg}/100 でした。グレード内訳は A+ {aplus}、A {a}、B {b}、C {c}、D {d}、F {f}。80点以上の健全なプロジェクトは {healthy} 件、50点未満またはアーカイブ済みで優先対応が必要なものは {risk} 件（アーカイブ済み {archived} 件）です。",
  ko:
    "{total}개 리포지토리를 평가했으며 평균 생명력 점수는 {avg}/100 입니다. 등급 분포는 A+ {aplus}, A {a}, B {b}, C {c}, D {d}, F {f} 입니다. 80점 이상으로 건강한 프로젝트는 {healthy}개, 50점 미만이거나 아카이브되어 우선 확인이 필요한 것은 {risk}개(아카이브 {archived}개)입니다.",
};

/* -------------------------------------------------------------------------- */
/* Sanitizers                                                                  */
/* -------------------------------------------------------------------------- */

const MS_PER_DAY = 86_400_000;

/** Clamps any number into the closed integer range [0, 100]. */
export function clampVitalityScore(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return Math.round(value);
}

/** Turns any count into a non-negative integer, or null when unusable. */
function sanitizeCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** Parses an ISO timestamp (or Date) into milliseconds, or null. */
function parseTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = parseUtcInstant(trimmed) ?? Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Resolves the reference date; falls back to the wall clock when unusable. */
function resolveNow(now: Date | string | undefined): number {
  const parsed = parseTimestamp(now);
  return parsed === null ? Date.now() : parsed;
}

/** Whole days between two instants; future instants clamp to zero. */
function daysBetween(nowMs: number, atMs: number): number {
  const diff = nowMs - atMs;
  if (!Number.isFinite(diff) || diff <= 0) return 0;
  return Math.floor(diff / MS_PER_DAY);
}

/** Trimmed text of any value, or an empty string. */
function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Counts the usable topic labels of a repository. */
function topicCount(topics: unknown): number {
  if (!Array.isArray(topics)) return 0;
  let count = 0;
  for (const topic of topics) {
    if (typeof topic === "string" && topic.trim() !== "") count += 1;
  }
  return count;
}

/** True when the license declaration is specific enough to rely on. */
function isClearLicense(spdx: unknown): boolean {
  const text = textOf(spdx).toLowerCase();
  if (!text) return false;
  return text !== "noassertion" && text !== "null" && text !== "none" && text !== "unknown";
}

/** True when the string looks like "owner/repo". */
function isValidFullName(name: string): boolean {
  if (!name || name.length > 200) return false;
  if (name.includes("..")) return false;
  const parts = name.split("/");
  if (parts.length !== 2) return false;
  return parts[0].trim() !== "" && parts[1].trim() !== "";
}

/** Maps a score to its letter grade using the fixed threshold table. */
export function vitalityGradeForScore(score: number): VitalityGrade {
  const safe = typeof score === "number" && Number.isFinite(score) ? score : 0;
  for (const entry of VITALITY_GRADE_THRESHOLDS) {
    if (safe >= entry.min) return entry.grade;
  }
  return "F";
}

/* -------------------------------------------------------------------------- */
/* Sub-scores                                                                  */
/* -------------------------------------------------------------------------- */

/** Activity score derived from the age of the last push. */
function activityScore(daysSincePush: number | null): number {
  if (daysSincePush === null) return VITALITY_UNKNOWN_ACTIVITY_SCORE;
  for (const band of VITALITY_FRESHNESS_BANDS) {
    if (daysSincePush <= band.maxDays) return band.score;
  }
  return 0;
}

/** Score of the release rhythm over the last 90 days. */
function releaseCadenceScore(count: number | null): number {
  if (count === null) return 0;
  if (count >= 11) return 100;
  if (count >= 6) return 88;
  if (count >= 3) return 70;
  if (count >= 1) return 40;
  return 0;
}

/** Freshness: how alive the project is right now. */
function computeFreshness(daysSincePush: number | null, releases: number | null, archived: boolean): number {
  if (archived) return 0;
  const activity = activityScore(daysSincePush);
  const cadence = releaseCadenceScore(releases);
  return clampVitalityScore(activity * 0.85 + cadence * 0.15);
}

/** Governance: how clearly the project documents and protects itself. */
function computeGovernance(
  license: boolean,
  hasDescription: boolean,
  hasHomepage: boolean,
  topics: number,
  mature: boolean,
): number {
  let score = 0;
  if (license) score += 30;
  if (hasDescription) score += 20;
  if (topics >= 3) score += 20;
  else if (topics >= 1) score += 10;
  if (hasHomepage) score += 15;
  if (mature) score += 15;
  return clampVitalityScore(score);
}

/** Fork participation: how much the project is picked up by others. */
function forkParticipationScore(stars: number, forks: number | null): number {
  if (forks === null) return VITALITY_UNKNOWN_COMMUNITY_SCORE;
  if (stars <= 0) {
    if (forks >= 50) return 100;
    if (forks >= 20) return 80;
    if (forks >= 5) return 60;
    if (forks >= 1) return 35;
    return 0;
  }
  const ratio = forks / stars;
  if (ratio >= 0.5) return 100;
  if (ratio >= 0.25) return 85;
  if (ratio >= 0.12) return 70;
  if (ratio >= 0.05) return 50;
  if (ratio >= 0.01) return 30;
  if (forks > 0) return 15;
  return 0;
}

/** Issue pressure: how heavy the open backlog is for this project size. */
function issuePressureScore(stars: number, openIssues: number | null): number {
  if (openIssues === null) return VITALITY_UNKNOWN_COMMUNITY_SCORE;
  if (stars <= 0) {
    if (openIssues === 0) return 100;
    if (openIssues <= 5) return 75;
    if (openIssues <= 20) return 55;
    if (openIssues <= 50) return 30;
    return 0;
  }
  const ratio = openIssues / stars;
  if (ratio === 0) return 100;
  if (ratio <= 0.02) return 85;
  if (ratio <= 0.05) return 70;
  if (ratio <= 0.1) return 55;
  if (ratio <= 0.2) return 35;
  if (ratio <= 0.5) return 12;
  return 0;
}

/** Community balance: participation without an overwhelming backlog. */
function computeCommunityBalance(
  stars: number,
  forks: number | null,
  openIssues: number | null,
): number {
  const forkPoints = forkParticipationScore(stars, forks);
  const issuePoints = issuePressureScore(stars, openIssues);
  return clampVitalityScore(forkPoints * 0.4 + issuePoints * 0.6);
}

/* -------------------------------------------------------------------------- */
/* Flag selection                                                               */
/* -------------------------------------------------------------------------- */

interface VitalitySignals {
  archived: boolean;
  daysSinceLastPush: number | null;
  licenseClear: boolean;
  hasDescription: boolean;
  hasHomepage: boolean;
  homepageKnown: boolean;
  topics: number;
  forksKnown: boolean;
  forkScore: number;
  issueScore: number;
  releases: number | null;
  mature: boolean;
}

function pickGreenFlags(signals: VitalitySignals): GreenFlagKey[] {
  const keys: GreenFlagKey[] = [];
  if (!signals.archived && signals.daysSinceLastPush !== null && signals.daysSinceLastPush <= 30) {
    keys.push("active-recently");
  }
  if (signals.releases !== null && signals.releases >= 1) keys.push("recent-release");
  if (signals.licenseClear) keys.push("license-clear");
  if (signals.hasDescription && signals.hasHomepage) keys.push("docs-complete");
  if (signals.topics >= 3) keys.push("topics-tagged");
  if (signals.forksKnown && signals.forkScore >= 50) keys.push("community-engaged");
  if (signals.issueScore >= 70) keys.push("issues-under-control");
  return keys.slice(0, VITALITY_MAX_GREEN_FLAGS);
}

function pickRedFlags(signals: VitalitySignals): RedFlagKey[] {
  const keys: RedFlagKey[] = [];
  if (signals.archived) keys.push("archived");
  if (signals.daysSinceLastPush !== null && signals.daysSinceLastPush >= VITALITY_STALE_DAYS) {
    keys.push("stale");
  }
  if (signals.issueScore <= 35) keys.push("issue-backlog");
  if (!signals.licenseClear) keys.push("missing-license");
  if (!signals.hasDescription || (signals.homepageKnown && !signals.hasHomepage)) keys.push("weak-presence");
  if (signals.topics === 0) keys.push("no-topics");
  if (signals.forkScore === 0) keys.push("no-forks");
  if (signals.releases === 0) keys.push("no-releases");
  return keys.slice(0, VITALITY_MAX_RED_FLAGS);
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Scores one repository and explains the verdict.
 *
 * @param repo - the repository signals to score.
 * @param options - locale and reference date.
 */
export function scoreRepoVitality(
  repo: RepoVitalityInput,
  options?: RepoVitalityOptions,
): RepoVitalityResult {
  const locale = normalizeLocale(options?.locale, "en");
  const nowMs = resolveNow(options?.now);
  const safe = (repo ?? {}) as Partial<RepoVitalityInput>;

  const fullName = textOf(safe.fullName);
  const archived = safe.archived === true;

  const stars = sanitizeCount(safe.stars) ?? 0;
  const forks = sanitizeCount(safe.forks);
  const openIssues = sanitizeCount(safe.openIssues);
  const releases = sanitizeCount(safe.recentReleaseCount90d);

  const pushedAtMs = parseTimestamp(safe.pushedAt);
  const daysSinceLastPush = pushedAtMs === null ? null : daysBetween(nowMs, pushedAtMs);
  const createdAtMs = parseTimestamp(safe.createdAt);
  const mature = createdAtMs !== null && daysBetween(nowMs, createdAtMs) >= VITALITY_MATURE_DAYS;

  const licenseClear = isClearLicense(safe.licenseSpdx);
  const hasDescription = textOf(safe.description) !== "";
  const hasHomepage = textOf(safe.homepage) !== "";
  const topics = topicCount(safe.topics);

  const freshness = computeFreshness(daysSinceLastPush, releases, archived);
  const governance = computeGovernance(licenseClear, hasDescription, hasHomepage, topics, mature);
  const forkScore = forkParticipationScore(stars, forks);
  const issueScore = issuePressureScore(stars, openIssues);
  const communityBalance = computeCommunityBalance(stars, forks, openIssues);

  let score = clampVitalityScore(
    freshness * VITALITY_WEIGHTS.freshness +
      governance * VITALITY_WEIGHTS.governance +
      communityBalance * VITALITY_WEIGHTS.communityBalance,
  );
  if (archived) score = Math.min(score, VITALITY_ARCHIVED_SCORE_CAP);

  const signals: VitalitySignals = {
    archived,
    daysSinceLastPush,
    licenseClear,
    hasDescription,
    hasHomepage,
    homepageKnown: safe.homepage !== undefined,
    topics,
    forksKnown: forks !== null,
    forkScore,
    issueScore,
    releases,
    mature,
  };

  const greenFlags = pickGreenFlags(signals).map((key) => GREEN_MESSAGES[locale][key]);
  const redFlags = pickRedFlags(signals).map((key) => RED_MESSAGES[locale][key]);

  return {
    fullName,
    score,
    grade: vitalityGradeForScore(score),
    daysSinceLastPush,
    subscores: { freshness, governance, communityBalance },
    greenFlags,
    redFlags,
    archived,
  };
}

/**
 * Runs the health check over a whole library of repositories.
 *
 * Duplicate "owner/repo" entries are counted once, case-insensitively, and
 * malformed identifiers are skipped instead of poisoning the statistics.
 *
 * @param repos - the repositories to audit.
 * @param options - locale and reference date.
 */
export function evaluateLibraryVitality(
  repos: readonly RepoVitalityInput[],
  options?: RepoVitalityOptions,
): LibraryVitalityBatchReport {
  const locale = normalizeLocale(options?.locale, "en");
  const nowMs = resolveNow(options?.now);
  const evaluatedAt = new Date(nowMs).toISOString();

  const unique = new Map<string, RepoVitalityInput>();
  if (Array.isArray(repos)) {
    for (const repo of repos) {
      if (!repo || typeof repo !== "object") continue;
      const name = textOf(repo.fullName);
      if (!isValidFullName(name)) continue;
      const key = name.toLowerCase();
      if (!unique.has(key)) unique.set(key, repo);
    }
  }

  const results = Array.from(unique.values()).map((repo) =>
    scoreRepoVitality(repo, { locale, now: new Date(nowMs) }),
  );

  const gradeDistribution: Record<VitalityGrade, number> = { "A+": 0, A: 0, B: 0, C: 0, D: 0, F: 0 };
  let total = 0;
  let healthy = 0;
  let archivedCount = 0;
  for (const result of results) {
    gradeDistribution[result.grade] += 1;
    total += result.score;
    if (result.score >= VITALITY_HEALTHY_SCORE) healthy += 1;
    if (result.archived) archivedCount += 1;
  }

  const totalRepos = results.length;
  const averageScore = totalRepos === 0 ? 0 : clampVitalityScore(total / totalRepos);

  const byScoreDesc = (a: RepoVitalityResult, b: RepoVitalityResult): number => {
    if (b.score !== a.score) return b.score - a.score;
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  };
  const byScoreAsc = (a: RepoVitalityResult, b: RepoVitalityResult): number => {
    if (a.score !== b.score) return a.score - b.score;
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  };

  const topHealthy = results.slice().sort(byScoreDesc).slice(0, VITALITY_MAX_TOP_HEALTHY);
  const atRisk = results
    .filter((result) => result.score < VITALITY_AT_RISK_SCORE || result.archived)
    .sort(byScoreAsc)
    .slice(0, VITALITY_MAX_AT_RISK);

  const summaryText = SUMMARY_TEMPLATES[locale]
    .replace("{total}", String(totalRepos))
    .replace("{avg}", String(averageScore))
    .replace("{aplus}", String(gradeDistribution["A+"]))
    .replace("{a}", String(gradeDistribution.A))
    .replace("{b}", String(gradeDistribution.B))
    .replace("{c}", String(gradeDistribution.C))
    .replace("{d}", String(gradeDistribution.D))
    .replace("{f}", String(gradeDistribution.F))
    .replace("{healthy}", String(healthy))
    .replace("{risk}", String(atRisk.length))
    .replace("{archived}", String(archivedCount));

  return {
    locale,
    evaluatedAt,
    totalRepos,
    averageScore,
    gradeDistribution,
    topHealthy,
    atRisk,
    summaryText,
  };
}
