/**
 * Cross-community convergence: the hidden gems that independent curators from
 * different technical communities starred at the same time.
 *
 * A repository that everybody in one bubble likes is a trend. A repository that a
 * Rust systems engineer, a front-end designer and an AI researcher each starred
 * on their own is usually the black horse before it breaks out.
 *
 * Pure, local and deterministic: no network, no clock of its own unless the
 * caller passes one. Curator communities are derived automatically from the
 * language (or topic) each curator stars most often, so the whole feature runs
 * with zero configuration. Scores stay within 0..100 and are always integers.
 * User text only ever becomes a Map or Set key, never an object key.
 */

export type ConvergenceSignalTier = "cross_community_breakout" | "early_consensus" | "rising_pick";

export type CoStarredDiscoveryLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/**
 * One star event.
 *
 * Logins and repository names are matched case-insensitively and the first legal
 * spelling is the one shown. The same curator starring the same repository again
 * counts once. Unusable names, star counts and dates are dropped instead of
 * throwing.
 */
export interface CoStarEventInput {
  curatorLogin: string;
  /**
   * Optional community label. When it is missing, the curator's community is
   * derived from the language (then the topic) they star most often.
   */
  curatorPrimaryCluster?: string | null;
  /** owner/repo */
  repoFullName: string;
  repoStars?: number | null;
  language?: string | null;
  topics?: readonly string[];
  archived?: boolean;
  /** ISO timestamp of the star. */
  starredAt?: string | null;
  alreadyInUserLibrary?: boolean;
}

export interface ConvergenceGemResult {
  fullName: string;
  stars: number;
  language: string | null;
  topics: string[];
  /** Unique curators, deterministic order. */
  curators: string[];
  /** The independent communities behind those curators. Two or more means cross-community convergence. */
  distinctClusters: string[];
  /** 0..100 */
  convictionScore: number;
  tier: ConvergenceSignalTier;
  /** Localized tier name. */
  tierLabel: string;
  /** Localized explanation of who starred and how many communities they came from. */
  reasonText: string;
  latestStarredAt: string | null;
}

export interface CoStarredDiscoveryReport {
  locale: CoStarredDiscoveryLocale;
  evaluatedAt: string;
  totalEventsScanned: number;
  uniqueReposEvaluated: number;
  /** By convictionScore descending, then curators.length descending, then fullName ascending. */
  gems: ConvergenceGemResult[];
  /** How many recommended gems span two or more communities. */
  crossCommunityCount: number;
  /** One line, in the report locale. */
  summaryText: string;
}

export interface CoStarredDiscoveryOptions {
  /** zh-TW / zh-CN / en / ja / ko; anything else falls back to en. */
  locale?: string;
  /** The reference time; an unusable value falls back to the current time. */
  now?: Date | string;
  /** How many different curators are needed. Defaults to 2. */
  minCurators?: number;
  /**
   * Repositories above this star count are dropped, so the report stays on early
   * and mid-stage black horses. Defaults to 15000; Infinity removes the limit.
   */
  maxRepoStars?: number;
  /** Skip repositories already in the user's library. Defaults to true. */
  excludeAlreadyInLibrary?: boolean;
  /** Skip archived repositories. Defaults to true. */
  excludeArchived?: boolean;
  /** How many gems to report. Defaults to 30, capped at 100. */
  limit?: number;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

const MS_PER_DAY = 86_400_000;

/** GitHub opened in 2008; an earlier star date is corrupt, not merely old. */
const EARLIEST_STAR_MS = Date.UTC(2008, 0, 1);

/** Dates this far ahead of "now" are corrupt rather than clock skew. */
const MAX_CLOCK_SKEW_MS = MS_PER_DAY;

const DEFAULT_MIN_CURATORS = 2;
const DEFAULT_MAX_REPO_STARS = 15000;
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/** Star count where the early-rarity bonus has faded away. */
const EARLY_RARITY_STARS = 3000;

/** A star within this many days counts as recent activity. */
const RECENT_WINDOW_DAYS = 30;

/** Recency bonus fades to zero this many days after the recent window. */
const RECENCY_HORIZON_DAYS = 180;

/** Points for two independent curators; more curators add on top. */
const CURATOR_BASE_POINTS = 18;
const CURATOR_STEP_POINTS = 2.75;
const CURATOR_MAX_CURATORS = 10;
const CURATOR_MAX_POINTS = 40;

/** Points for spanning several communities instead of one bubble. */
const CROSS_BASE_POINTS = 30;
const CROSS_STEP_POINTS = 4;
const CROSS_MAX_POINTS = 40;

/** Points for a project that nobody has made famous yet. */
const EARLY_MAX_POINTS = 16;

/** Points for having been starred recently. */
const RECENCY_MAX_POINTS = 10;

/** Neutral early-rarity points when the star count is unknown. */
const EARLY_UNKNOWN_POINTS = 6;

const SUPPORTED_LOCALES: readonly CoStarredDiscoveryLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

/** The community of a curator whose stars carry no usable language or topic. */
const GENERAL_CLUSTER = "general";

/* -------------------------------------------------------------------------- */
/* Localization                                                                */
/* -------------------------------------------------------------------------- */

const TIER_LABELS: Record<CoStarredDiscoveryLocale, Record<ConvergenceSignalTier, string>> = {
  "zh-TW": {
    cross_community_breakout: "跨社群突圍黑馬",
    early_consensus: "早期共識",
    rising_pick: "潛力上升推薦",
  },
  "zh-CN": {
    cross_community_breakout: "跨社区突围黑马",
    early_consensus: "早期共识",
    rising_pick: "潜力上升推荐",
  },
  en: {
    cross_community_breakout: "Cross-Community Breakout",
    early_consensus: "Early Consensus",
    rising_pick: "Rising Pick",
  },
  ja: {
    cross_community_breakout: "クロスコミュニティブレイクアウト",
    early_consensus: "初期コンセンサス",
    rising_pick: "上昇見込み推薦",
  },
  ko: {
    cross_community_breakout: "크로스 커뮤니티 브레이크아웃",
    early_consensus: "초기 합의",
    rising_pick: "상승 전망 추천",
  },
};

interface ReasonFacts {
  curatorCount: number;
  clusterCount: number;
  score: number;
  tier: ConvergenceSignalTier;
}

function reasonTextOf(locale: CoStarredDiscoveryLocale, facts: ReasonFacts): string {
  const n = facts.curatorCount;
  const c = facts.clusterCount;
  const s = facts.score;
  if (locale === "zh-TW") {
    if (facts.tier === "cross_community_breakout") {
      return n + " 位來自 " + c + " 個不同社群的策展人各自獨立星標，跨社群共振強烈，突圍信心 " + s + " 分。";
    }
    if (facts.tier === "early_consensus") {
      return n + " 位策展人" + (c > 1 ? "分屬 " + c + " 個社群，各自" : "在同一社群") + "獨立星標，專案仍處早期階段，突圍信心 " + s + " 分。";
    }
    return n + " 位策展人累積星標形成共識，突圍信心 " + s + " 分。";
  }
  if (locale === "zh-CN") {
    if (facts.tier === "cross_community_breakout") {
      return n + " 位来自 " + c + " 个不同社区的策展人独立星标，跨社区共振强烈，突围信心 " + s + " 分。";
    }
    if (facts.tier === "early_consensus") {
      return n + " 位策展人" + (c > 1 ? "分属 " + c + " 个社区，各自" : "在同一社区") + "独立星标，项目仍处早期阶段，突围信心 " + s + " 分。";
    }
    return n + " 位策展人累积星标形成共识，突围信心 " + s + " 分。";
  }
  if (locale === "en") {
    if (facts.tier === "cross_community_breakout") {
      return (
        n +
        " curators from " +
        c +
        " different communities starred it independently — strong cross-community convergence, breakout conviction " +
        s +
        "."
      );
    }
    if (facts.tier === "early_consensus") {
      return (
        n +
        " curators " +
        (c > 1 ? "from " + c + " communities" : "in one community") +
        " starred it independently while it is still early-stage, breakout conviction " +
        s +
        "."
      );
    }
    return n + " curators converged on this project, breakout conviction " + s + ".";
  }
  if (locale === "ja") {
    if (facts.tier === "cross_community_breakout") {
      return (
        c +
        " つの異なるコミュニティのキュレーター " +
        n +
        " 人が独立してスターしました。クロスコミュニティの共鳴が強く、ブレイクアウト確信度は " +
        s +
        " 点です。"
      );
    }
    if (facts.tier === "early_consensus") {
      return (
        (c > 1 ? c + " つのコミュニティのキュレーター " : "同一コミュニティのキュレーター ") +
        n +
        " 人が独立してスターした初期段階のプロジェクトです。ブレイクアウト確信度は " +
        s +
        " 点です。"
      );
    }
    return (
      n + " 人のキュレーターの評価が一致したプロジェクトです。ブレイクアウト確信度は " + s + " 点です。"
    );
  }
  if (facts.tier === "cross_community_breakout") {
    return (
      c +
      "개의 서로 다른 커뮤니티 소속 큐레이터 " +
      n +
      "명이 독립적으로 스타를 눌렀습니다. 크로스 커뮤니티 공명이 강하며 브레이크아웃 확신 점수는 " +
      s +
      "점입니다."
    );
  }
  if (facts.tier === "early_consensus") {
    return (
      (c > 1 ? c + "개 커뮤니티의 큐레이터 " : "같은 커뮤니티의 큐레이터 ") +
      n +
      "명이 초기 단계에 독립적으로 스타를 눌렀습니다. 브레이크아웃 확신 점수는 " +
      s +
      "점입니다."
    );
  }
  return n + "명의 큐레이터가 합의에 도달한 프로젝트입니다. 브레이크아웃 확신 점수는 " + s + "점입니다.";
}

interface SummaryFacts {
  totalEventsScanned: number;
  uniqueReposEvaluated: number;
  gemCount: number;
  crossCommunityCount: number;
  breakoutCount: number;
  topScore: number;
}

function summaryTextOf(locale: CoStarredDiscoveryLocale, facts: SummaryFacts): string {
  const e = facts.totalEventsScanned;
  const r = facts.uniqueReposEvaluated;
  const g = facts.gemCount;
  const x = facts.crossCommunityCount;
  const b = facts.breakoutCount;
  const t = facts.topScore;
  if (locale === "zh-TW") {
    if (g === 0) {
      return "掃描 " + e + " 筆星標事件、" + r + " 個專案，尚未找到符合門檻的跨社群共振訊號。";
    }
    return (
      "掃描 " +
      e +
      " 筆星標事件、" +
      r +
      " 個專案，挖掘出 " +
      g +
      " 個共識推薦，其中 " +
      x +
      " 個來自跨社群共振、" +
      b +
      " 個達到突圍門檻；最高突圍信心分數 " +
      t +
      " 分。"
    );
  }
  if (locale === "zh-CN") {
    if (g === 0) {
      return "扫描 " + e + " 条星标事件、" + r + " 个项目，尚未找到符合门槛的跨社区共振信号。";
    }
    return (
      "扫描 " +
      e +
      " 条星标事件、" +
      r +
      " 个项目，挖掘出 " +
      g +
      " 个共识推荐，其中 " +
      x +
      " 个来自跨社区共振、" +
      b +
      " 个达到突围门槛；最高突围信心分数 " +
      t +
      " 分。"
    );
  }
  if (locale === "en") {
    if (g === 0) {
      return "Scanned " + e + " star events across " + r + " projects; no cross-community convergence met the bar yet.";
    }
    return (
      "Scanned " +
      e +
      " star events across " +
      r +
      " projects and found " +
      g +
      " consensus picks, " +
      x +
      " of them cross-community, with " +
      b +
      " clearing the breakout bar; top breakout conviction " +
      t +
      "."
    );
  }
  if (locale === "ja") {
    if (g === 0) {
      return e + " 件のスターイベントと " + r + " 件のプロジェクトを走査しましたが、基準を満たすクロスコミュニティの共鳴はまだありません。";
    }
    return (
      e +
      " 件のスターイベントと " +
      r +
      " 件のプロジェクトを走査し、評価が一致したプロジェクトを " +
      g +
      " 件、うちクロスコミュニティの共鳴を " +
      x +
      " 件、ブレイクアウト基準到達を " +
      b +
      " 件検出。最大ブレイクアウト確信度は " +
      t +
      " 点です。"
    );
  }
  if (g === 0) {
    return e + "건의 스타 이벤트와 " + r + "개 프로젝트를 점검했으나 기준에 맞는 크로스 커뮤니티 공명은 아직 없습니다.";
  }
  return (
    e +
    "건의 스타 이벤트와 " +
    r +
    "개 프로젝트를 점검해 합의 프로젝트 " +
    g +
    "개를 찾았으며, 그중 " +
    x +
    "개가 크로스 커뮤니티, " +
    b +
    "개가 브레이크아웃 기준을 넘었습니다. 최고 브레이크아웃 확신 점수는 " +
    t +
    "점입니다."
  );
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Code-unit order, so the tie-break never depends on the machine locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(clamp(value, 0, 100));
}

/** True when the text holds a space, a control character or a DEL. */
function hasUnsafeCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}

/** True when the text holds a control character or a DEL. Spaces are allowed. */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

/** The login key: trimmed, lowercased, and never empty. */
function normalizeLogin(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  // A login never holds whitespace; anything else is not a login at all.
  if (hasUnsafeCharacter(trimmed)) return "";
  return trimmed.toLowerCase();
}

/**
 * The repository key and its display spelling.
 *
 * A usable name is exactly owner/repo, with both parts non-empty, free of
 * whitespace, and neither part being a relative path segment.
 */
function parseRepoFullName(value: unknown): { key: string; display: string } | null {
  if (typeof value !== "string") return null;
  const display = value.trim();
  if (!display) return null;
  const parts = display.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0]!;
  const name = parts[1]!;
  if (!owner || !name) return null;
  if (owner === "." || owner === ".." || name === "." || name === "..") return null;
  if (hasUnsafeCharacter(display)) return null;
  return { key: display.toLowerCase(), display };
}

/** A usable star count: a finite, non-negative number. */
function readStars(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/**
 * The moment a star happened.
 *
 * Anything that is not a parseable date, is older than GitHub, or sits more than
 * a day ahead of "now" is corrupt and falls back to no date at all.
 */
function parseStarMs(value: unknown, nowMs: number): number | null {
  let ms: number | null = null;
  if (value instanceof Date) {
    const time = value.getTime();
    ms = Number.isFinite(time) ? time : null;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const time = Date.parse(trimmed);
      ms = Number.isFinite(time) ? time : null;
    }
  }
  if (ms === null) return null;
  if (ms < EARLIEST_STAR_MS) return null;
  if (ms > nowMs + MAX_CLOCK_SKEW_MS) return null;
  return ms;
}

/** The reference time of the report. */
function resolveNowMs(value: unknown): number {
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isFinite(time)) return time;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const time = Date.parse(trimmed);
      if (Number.isFinite(time)) return time;
    }
  }
  return Date.now();
}

/** The report locale; an unknown language falls back to English. */
function resolveLocale(value: unknown): CoStarredDiscoveryLocale {
  if (typeof value !== "string") return "en";
  const cleaned = value.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return "en";
  for (const locale of SUPPORTED_LOCALES) {
    if (locale.toLowerCase() === cleaned) return locale;
  }
  return "en";
}

/** A whole number option that falls back to the default. */
function optionCount(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clamp(Math.floor(value), min, max);
}

/**
 * The star ceiling. Infinity removes the limit; anything else unusable falls
 * back to the default.
 */
function optionMaxStars(value: unknown, fallback: number): number {
  if (value === Infinity) return Infinity;
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return value;
}

/** A community label: trimmed, single-spaced, lowercased for the key. */
function normalizeCluster(value: unknown): { key: string; display: string } | null {
  if (typeof value !== "string") return null;
  const display = value.trim().replace(/\s+/g, " ");
  if (!display) return null;
  if (hasControlCharacter(display)) return null;
  return { key: display.toLowerCase(), display };
}

/* -------------------------------------------------------------------------- */
/* Index                                                                       */
/* -------------------------------------------------------------------------- */

interface CountedLabel {
  count: number;
  /** The newest star moment seen with this label; -Infinity when unknown. */
  lastMs: number;
}

interface CuratorRecord {
  key: string;
  display: string;
  /** A community label the caller stated outright. */
  explicitCluster: { key: string; display: string } | null;
  /** How often each language shows up in this curator's stars, and when it was last seen. */
  languageCounts: Map<string, CountedLabel>;
  /** How often each topic shows up in this curator's stars, and when it was last seen. */
  topicCounts: Map<string, CountedLabel>;
  /** The resolved community. */
  cluster: { key: string; display: string };
}

interface RepoRecord {
  key: string;
  display: string;
  /** The highest star count seen; null when unknown. */
  stars: number | null;
  languageDisplay: string | null;
  /** Topic key to its first legal spelling. */
  topics: Map<string, string>;
  /** Unique curator keys that starred this repository. */
  curatorKeys: Set<string>;
  /** The newest usable star moment; null when there is none. */
  latestMs: number | null;
  archived: boolean;
  inLibrary: boolean;
}

interface CuratorIndex {
  curators: Map<string, CuratorRecord>;
  repos: Map<string, RepoRecord>;
}

function buildIndex(
  events: readonly CoStarEventInput[],
  nowMs: number,
): CuratorIndex {
  const curators = new Map<string, CuratorRecord>();
  const repos = new Map<string, RepoRecord>();

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== "object") continue;

    const curatorKey = normalizeLogin(event.curatorLogin);
    if (!curatorKey) continue;
    const repoName = parseRepoFullName(event.repoFullName);
    if (!repoName) continue;

    let curator = curators.get(curatorKey);
    if (!curator) {
      const created: CuratorRecord = {
        key: curatorKey,
        display: (event.curatorLogin as string).trim(),
        explicitCluster: null,
        languageCounts: new Map<string, CountedLabel>(),
        topicCounts: new Map<string, CountedLabel>(),
        cluster: { key: GENERAL_CLUSTER, display: GENERAL_CLUSTER },
      };
      curators.set(curatorKey, created);
      curator = created;
    }

    if (!curator.explicitCluster) {
      const explicit = normalizeCluster(event.curatorPrimaryCluster);
      if (explicit) curator.explicitCluster = explicit;
    }

    const ms = parseStarMs(event.starredAt, nowMs);
    const seenMs = ms === null ? Number.NEGATIVE_INFINITY : ms;

    const language = normalizeCluster(event.language);
    if (language) countLabel(curator.languageCounts, language.key, seenMs);

    if (Array.isArray(event.topics)) {
      for (const topic of event.topics) {
        const normalized = normalizeCluster(topic);
        if (!normalized) continue;
        countLabel(curator.topicCounts, normalized.key, seenMs);
      }
    }

    let repo = repos.get(repoName.key);
    if (!repo) {
      repo = {
        key: repoName.key,
        display: repoName.display,
        stars: null,
        languageDisplay: null,
        topics: new Map<string, string>(),
        curatorKeys: new Set<string>(),
        latestMs: null,
        archived: false,
        inLibrary: false,
      };
      repos.set(repoName.key, repo);
    }

    const stars = readStars(event.repoStars);
    if (stars !== null && (repo.stars === null || stars > repo.stars)) repo.stars = stars;

    if (!repo.languageDisplay) {
      const repoLanguage = normalizeCluster(event.language);
      if (repoLanguage) repo.languageDisplay = repoLanguage.display;
    }

    if (Array.isArray(event.topics)) {
      for (const topic of event.topics) {
        const normalized = normalizeCluster(topic);
        if (!normalized) continue;
        if (!repo.topics.has(normalized.key)) repo.topics.set(normalized.key, normalized.display);
      }
    }

    repo.curatorKeys.add(curatorKey);

    if (event.archived === true) repo.archived = true;
    if (event.alreadyInUserLibrary === true) repo.inLibrary = true;

    if (ms !== null && (repo.latestMs === null || ms > repo.latestMs)) repo.latestMs = ms;
  }

  for (const curator of curators.values()) {
    curator.cluster = resolveCluster(curator);
  }

  return { curators, repos };
}

/** The community of a curator: stated label first, then language, then topic, then general. */
function resolveCluster(curator: CuratorRecord): { key: string; display: string } {
  if (curator.explicitCluster) return curator.explicitCluster;
  const language = mostCommon(curator.languageCounts);
  if (language) return { key: language, display: language };
  const topic = mostCommon(curator.topicCounts);
  if (topic) return { key: topic, display: topic };
  return { key: GENERAL_CLUSTER, display: GENERAL_CLUSTER };
}

/** Counts one label for a curator and remembers when it was last seen. */
function countLabel(counts: Map<string, CountedLabel>, key: string, seenMs: number): void {
  const entry = counts.get(key);
  if (!entry) {
    counts.set(key, { count: 1, lastMs: seenMs });
    return;
  }
  entry.count += 1;
  if (seenMs > entry.lastMs) entry.lastMs = seenMs;
}

/**
 * The most frequent label.
 *
 * Ties break on the label seen most recently, then on the alphabetically first
 * key, so the result never depends on the machine locale.
 */
function mostCommon(counts: Map<string, CountedLabel>): string | null {
  let best: string | null = null;
  let bestEntry: CountedLabel | null = null;
  for (const [key, entry] of counts) {
    if (
      bestEntry === null ||
      entry.count > bestEntry.count ||
      (entry.count === bestEntry.count && entry.lastMs > bestEntry.lastMs) ||
      (entry.count === bestEntry.count && entry.lastMs === bestEntry.lastMs && compareText(key, best as string) < 0)
    ) {
      best = key;
      bestEntry = entry;
    }
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/* Scoring                                                                     */
/* -------------------------------------------------------------------------- */

interface ScoreFacts {
  curatorCount: number;
  clusterCount: number;
  stars: number | null;
  latestMs: number | null;
  nowMs: number;
}

/** More independent curators means more signal. */
function curatorPoints(curatorCount: number): number {
  if (curatorCount <= 0) return 0;
  if (curatorCount <= 2) return (CURATOR_BASE_POINTS * curatorCount) / 2;
  const beyond = Math.min(curatorCount, CURATOR_MAX_CURATORS) - 2;
  return Math.min(CURATOR_BASE_POINTS + beyond * CURATOR_STEP_POINTS, CURATOR_MAX_POINTS);
}

/** Spanning several communities is the whole point of the report. */
function crossCommunityPoints(clusterCount: number): number {
  if (clusterCount < 2) return 0;
  const extra = clusterCount - 2;
  return Math.min(CROSS_BASE_POINTS + extra * CROSS_STEP_POINTS, CROSS_MAX_POINTS);
}

/** A project nobody made famous yet. */
function earlyRarityPoints(stars: number | null): number {
  if (stars === null) return EARLY_UNKNOWN_POINTS;
  const ratio = clamp(stars / EARLY_RARITY_STARS, 0, 1);
  return EARLY_MAX_POINTS * (1 - ratio);
}

/** Recent attention means the story is still running. */
function recencyPoints(latestMs: number | null, nowMs: number): number {
  if (latestMs === null) return 0;
  const ageDays = (nowMs - latestMs) / MS_PER_DAY;
  if (!Number.isFinite(ageDays) || ageDays < 0) return RECENCY_MAX_POINTS;
  if (ageDays <= RECENT_WINDOW_DAYS) return RECENCY_MAX_POINTS;
  const fade = clamp(1 - (ageDays - RECENT_WINDOW_DAYS) / (RECENCY_HORIZON_DAYS - RECENT_WINDOW_DAYS), 0, 1);
  return RECENCY_MAX_POINTS * fade;
}

/** The breakout conviction score: 0..100, always an integer. */
function convictionScoreOf(facts: ScoreFacts): number {
  const raw =
    curatorPoints(facts.curatorCount) +
    crossCommunityPoints(facts.clusterCount) +
    earlyRarityPoints(facts.stars) +
    recencyPoints(facts.latestMs, facts.nowMs);
  return clampScore(raw);
}

/** The tier of a gem, from its community spread, score and star count. */
function tierOf(curatorCount: number, clusterCount: number, stars: number | null, score: number): ConvergenceSignalTier {
  if (clusterCount >= 2 && score >= 70) return "cross_community_breakout";
  if (curatorCount >= 2 && stars !== null && stars <= EARLY_RARITY_STARS) return "early_consensus";
  return "rising_pick";
}

/* -------------------------------------------------------------------------- */
/* Entry point                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Finds the repositories that independent curators from different communities
 * converged on, and scores how strongly that convergence predicts a breakout.
 *
 * The report is deterministic: the same events and the same options always give
 * the same gems, in the same order.
 */
export function discoverCrossCommunityGems(
  events: readonly CoStarEventInput[],
  options?: CoStarredDiscoveryOptions,
): CoStarredDiscoveryReport {
  const settings = options && typeof options === "object" ? options : {};
  const locale = resolveLocale(settings.locale);
  const nowMs = resolveNowMs(settings.now);
  const minCurators = optionCount(settings.minCurators, DEFAULT_MIN_CURATORS, 1, Number.MAX_SAFE_INTEGER);
  const maxRepoStars = optionMaxStars(settings.maxRepoStars, DEFAULT_MAX_REPO_STARS);
  const excludeAlreadyInLibrary = settings.excludeAlreadyInLibrary !== false;
  const excludeArchived = settings.excludeArchived !== false;
  const limit = optionCount(settings.limit, DEFAULT_LIMIT, 0, MAX_LIMIT);

  const rawEvents = Array.isArray(events) ? events : [];
  const totalEventsScanned = rawEvents.length;
  const { curators, repos } = buildIndex(rawEvents, nowMs);
  const uniqueReposEvaluated = repos.size;

  const gems: ConvergenceGemResult[] = [];

  for (const repo of repos.values()) {
    if (excludeArchived && repo.archived) continue;
    if (excludeAlreadyInLibrary && repo.inLibrary) continue;
    if (repo.stars !== null && repo.stars > maxRepoStars) continue;

    const curatorKeys = Array.from(repo.curatorKeys).sort(compareText);
    if (curatorKeys.length < minCurators) continue;

    const curatorNames: string[] = [];
    const clusterDisplays = new Map<string, string>();
    for (const key of curatorKeys) {
      const curator = curators.get(key);
      if (!curator) continue;
      curatorNames.push(curator.display);
      if (!clusterDisplays.has(curator.cluster.key)) {
        clusterDisplays.set(curator.cluster.key, curator.cluster.display);
      }
    }
    if (curatorNames.length < minCurators) continue;

    const clusterKeys = Array.from(clusterDisplays.keys()).sort(compareText);
    const distinctClusters = clusterKeys.map((key) => clusterDisplays.get(key) as string);

    const score = convictionScoreOf({
      curatorCount: curatorNames.length,
      clusterCount: distinctClusters.length,
      stars: repo.stars,
      latestMs: repo.latestMs,
      nowMs,
    });
    const tier = tierOf(curatorNames.length, distinctClusters.length, repo.stars, score);

    const topics = Array.from(repo.topics.keys())
      .sort(compareText)
      .map((key) => repo.topics.get(key) as string);

    gems.push({
      fullName: repo.display,
      stars: repo.stars ?? 0,
      language: repo.languageDisplay,
      topics,
      curators: curatorNames,
      distinctClusters,
      convictionScore: score,
      tier,
      tierLabel: TIER_LABELS[locale][tier],
      reasonText: reasonTextOf(locale, {
        curatorCount: curatorNames.length,
        clusterCount: distinctClusters.length,
        score,
        tier,
      }),
      latestStarredAt: repo.latestMs === null ? null : new Date(repo.latestMs).toISOString(),
    });
  }

  gems.sort((a, b) => {
    if (a.convictionScore !== b.convictionScore) return b.convictionScore - a.convictionScore;
    if (a.curators.length !== b.curators.length) return b.curators.length - a.curators.length;
    const byName = compareText(a.fullName.toLowerCase(), b.fullName.toLowerCase());
    if (byName !== 0) return byName;
    return compareText(a.fullName, b.fullName);
  });

  const limited = gems.slice(0, limit);
  const crossCommunityCount = limited.filter((gem) => gem.distinctClusters.length >= 2).length;
  const breakoutCount = limited.filter((gem) => gem.tier === "cross_community_breakout").length;
  const topScore = limited.length > 0 ? limited[0]!.convictionScore : 0;

  return {
    locale,
    evaluatedAt: new Date(nowMs).toISOString(),
    totalEventsScanned,
    uniqueReposEvaluated,
    gems: limited,
    crossCommunityCount,
    summaryText: summaryTextOf(locale, {
      totalEventsScanned,
      uniqueReposEvaluated,
      gemCount: limited.length,
      crossCommunityCount,
      breakoutCount,
      topScore,
    }),
  };
}
