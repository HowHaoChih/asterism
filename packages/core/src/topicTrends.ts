/**
 * Topic momentum across the curators a user follows.
 *
 * Compares the current window `[ref - W, ref]` with the equally long baseline before it,
 * `[ref - 2W, ref - W)`. Pure and deterministic: with a fixed `referenceDate` the report depends
 * on the set of events only, never on their order, the machine's time zone or its locale.
 */

export type TopicTrendWindowDays = 7 | 30 | 90;
export type TopicMomentumState = "breakout" | "rising" | "steady" | "cooling";

export interface TopicSignalEventInput {
  repoFullName: string;
  curatorLogin?: string | null;
  /** ISO 8601. Without an offset it is read as UTC. */
  timestamp: string;
  /** Counted like a topic, once per event even when a topic says the same. */
  language?: string | null;
  topics?: readonly string[];
}

export interface TopicTrendRow {
  /** Normalized lowercase slug. */
  topic: string;
  currentCount: number;
  previousCount: number;
  /**
   * Whole percent, clamped to [-100, 999]. Without a baseline there is no real percentage:
   * the value is 999 then, and `previousCount === 0` tells the two cases apart.
   */
  deltaPercent: number;
  /** Curators and repos of the current window. */
  uniqueCurators: number;
  uniqueRepos: number;
  state: TopicMomentumState;
  /** Seven equally wide buckets over the current window, oldest first; sums to `currentCount`. */
  sparkline: number[];
  /** At most three repos of the current window, most signals first. */
  topRepos: string[];
}

export interface TopicTrendReport {
  windowDays: TopicTrendWindowDays;
  /** Valid events in the current window, including those without a usable topic. */
  totalEventsInWindow: number;
  /** The breakout rows of `rows`, in the same order. */
  breakoutTopics: TopicTrendRow[];
  /** Breakouts first, then by activity over both windows, so fading topics stay in sight. */
  rows: TopicTrendRow[];
}

export interface ComputeTopicTrendsOptions {
  /** Defaults to 30. */
  windowDays?: TopicTrendWindowDays;
  /** Defaults to the current time, also when it cannot be read as a date. */
  referenceDate?: Date | string;
  /** Most rows to return; defaults to 40. */
  limit?: number;
}

const MS_PER_DAY = 86_400_000;
const DEFAULT_WINDOW_DAYS: TopicTrendWindowDays = 30;
const DEFAULT_LIMIT = 40;
const BUCKETS = 7;
const MAX_TOP_REPOS = 3;
/** The longest topic GitHub accepts. */
const MAX_TOPIC_LENGTH = 50;

const BREAKOUT_MIN_CURATORS = 2;
const BREAKOUT_MIN_DELTA = 75;
/** Changes smaller than this, in either direction, count as steady. */
const STEADY_BAND = 25;
const MIN_DELTA = -100;
const MAX_DELTA = 999;

const ISO_PATTERN =
  /^(\d{4})-(\d\d)-(\d\d)(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))?)?$/i;

/** Epoch milliseconds, or NaN. `Date.parse` alone takes "1" and reads some forms as local time. */
function parseIso(value: unknown): number {
  const match = typeof value === "string" ? ISO_PATTERN.exec(value) : null;
  if (!match) return Number.NaN;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const midnight = Date.UTC(Number(match[1]), month - 1, day);
  // Every month has 28 days. A later one may not exist, and February 30th would become March 2nd.
  if (month < 1 || month > 12 || day < 1) return Number.NaN;
  if (day > 28 && new Date(midnight).getUTCDate() !== day) return Number.NaN;

  const minutes = Number(match[4] ?? 0) * 60 + Number(match[5] ?? 0);
  const offset = match[8] ? Number(match[9]) * 60 + Number(match[10]) : 0;
  const fraction = match[7] ? Math.floor(Number(`0.${match[7]}`) * 1000 + 1e-6) : 0;
  return (
    midnight +
    (minutes - (match[8] === "-" ? -offset : offset)) * 60_000 +
    Number(match[6] ?? 0) * 1000 +
    fraction
  );
}

function resolveReference(value: Date | string | undefined): number {
  const ms = value instanceof Date ? value.getTime() : parseIso(value);
  return Number.isFinite(ms) ? ms : Date.now();
}

/** The slug of a topic or language, or null for noise. */
function normalizeTopic(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase().replace(/\s+/g, "-");
  if (slug.length > MAX_TOPIC_LENGTH || !/[\p{L}\p{N}]/u.test(slug)) return null;
  return slug;
}

/** `compute` with a memory: a few names repeat across thousands of events. */
function memoize<T>(compute: (value: unknown) => T): (value: unknown) => T {
  const known = new Map<unknown, T>();
  return (value) => {
    let result = known.get(value);
    if (result === undefined) {
      result = compute(value);
      known.set(value, result);
    }
    return result;
  };
}

const trimmed = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

interface RepoTally {
  name: string;
  count: number;
}

interface TopicTally {
  previousCount: number;
  currentCount: number;
  curators: Set<string>;
  /** Keyed by the lowercase name: GitHub names are case-insensitive. */
  repos: Map<string, RepoTally>;
  sparkline: number[];
}

function computeDelta(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : MAX_DELTA;
  const percent = Math.round(((current - previous) / previous) * 100);
  return Math.min(MAX_DELTA, Math.max(MIN_DELTA, percent));
}

function classify(
  uniqueCurators: number,
  previousCount: number,
  deltaPercent: number,
): TopicMomentumState {
  if (
    uniqueCurators >= BREAKOUT_MIN_CURATORS &&
    (previousCount === 0 || deltaPercent >= BREAKOUT_MIN_DELTA)
  ) {
    return "breakout";
  }
  if (deltaPercent >= STEADY_BAND) return "rising";
  if (deltaPercent <= -STEADY_BAND) return "cooling";
  return "steady";
}

function toRow(topic: string, tally: TopicTally): TopicTrendRow {
  const { currentCount, previousCount } = tally;
  const deltaPercent = computeDelta(currentCount, previousCount);
  return {
    topic,
    currentCount,
    previousCount,
    deltaPercent,
    uniqueCurators: tally.curators.size,
    uniqueRepos: tally.repos.size,
    state: classify(tally.curators.size, previousCount, deltaPercent),
    sparkline: tally.sparkline,
    topRepos: [...tally.repos.values()]
      .sort((a, b) => b.count - a.count || compareText(a.name, b.name))
      .slice(0, MAX_TOP_REPOS)
      .map((repo) => repo.name),
  };
}

function compareRows(a: TopicTrendRow, b: TopicTrendRow): number {
  return (
    Number(b.state === "breakout") - Number(a.state === "breakout") ||
    b.currentCount + b.previousCount - (a.currentCount + a.previousCount) ||
    b.uniqueCurators - a.uniqueCurators ||
    b.currentCount - a.currentCount ||
    compareText(a.topic, b.topic)
  );
}

export function computeTopicTrends(
  events: readonly TopicSignalEventInput[],
  options: ComputeTopicTrendsOptions = {},
): TopicTrendReport {
  const { windowDays: requested, limit: requestedLimit } = options;
  const windowDays =
    requested === 7 || requested === 30 || requested === 90 ? requested : DEFAULT_WINDOW_DAYS;
  const limit =
    typeof requestedLimit === "number" && requestedLimit >= 0
      ? Math.floor(requestedLimit)
      : DEFAULT_LIMIT;

  const end = resolveReference(options.referenceDate);
  const span = windowDays * MS_PER_DAY;
  const start = end - span;
  const baselineStart = start - span;

  const tallies = new Map<string, TopicTally>();
  const slugOf = memoize(normalizeTopic);
  const curatorKey = memoize((login) => trimmed(login).toLowerCase());
  const repoKeyOf = memoize((name) => trimmed(name).toLowerCase());
  let totalEventsInWindow = 0;

  for (const event of Array.isArray(events) ? (events as readonly TopicSignalEventInput[]) : []) {
    const repo = trimmed(event?.repoFullName);
    if (!repo) continue;
    const at = parseIso(event.timestamp);
    // Also false for NaN.
    if (!(at >= baselineStart && at <= end)) continue;

    const isCurrent = at >= start;
    if (isCurrent) totalEventsInWindow += 1;

    const topics = new Set<string>();
    for (const raw of Array.isArray(event.topics) ? event.topics : []) {
      const topic = slugOf(raw);
      if (topic) topics.add(topic);
    }
    const language = slugOf(event.language);
    if (language) topics.add(language);

    const curator = curatorKey(event.curatorLogin);
    const repoKey = repoKeyOf(repo);
    // The reference moment itself belongs to the last bucket.
    const bucket = Math.min(BUCKETS - 1, Math.floor(((at - start) * BUCKETS) / span));

    for (const topic of topics) {
      let tally = tallies.get(topic);
      if (!tally) {
        tally = {
          previousCount: 0,
          currentCount: 0,
          curators: new Set(),
          repos: new Map(),
          sparkline: new Array<number>(BUCKETS).fill(0),
        };
        tallies.set(topic, tally);
      }
      if (!isCurrent) {
        tally.previousCount += 1;
        continue;
      }
      tally.currentCount += 1;
      tally.sparkline[bucket] += 1;
      if (curator) tally.curators.add(curator);
      const seen = tally.repos.get(repoKey);
      if (seen) {
        seen.count += 1;
        // One spelling, whatever the order of the events.
        if (repo < seen.name) seen.name = repo;
      } else {
        tally.repos.set(repoKey, { name: repo, count: 1 });
      }
    }
  }

  const rows = [...tallies]
    .map(([topic, tally]) => toRow(topic, tally))
    .sort(compareRows)
    .slice(0, limit);

  return {
    windowDays,
    totalEventsInWindow,
    breakoutTopics: rows.filter((row) => row.state === "breakout"),
    rows,
  };
}
