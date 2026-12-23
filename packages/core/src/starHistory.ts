import type { Repo } from "./types.ts";

/**
 * Daily star history: at most one real `{date, stars}` observation per repo per UTC day.
 *
 * Nothing here interpolates or back-fills. Days without a sync stay absent, and a curve is only
 * offered once enough real observations exist.
 */

/** One observation: `d` is a UTC `YYYY-MM-DD` date, `s` a non-negative integer star count. */
export interface StarHistoryPoint {
  d: string;
  s: number;
}

/** Lowercase `owner/repo` -> observations in ascending date order. */
export type StarHistoryMap = Record<string, StarHistoryPoint[]>;

export type StarDirection = "surging" | "rising" | "steady" | "cooling" | "insufficient";

export interface StarTrajectory {
  /** False below MIN_SPARKLINE_POINTS; the remaining numbers are then raw facts, not a trend. */
  hasEnoughData: boolean;
  pointCount: number;
  /** Whole days between the first and last observation. */
  spanDays: number;
  deltaTotal: number;
  /** Average stars per day over the whole span. */
  ratePerDay: number;
  /** Stars per day inside the last 7 days; absent when that window has too few observations. */
  recent7dRate?: number;
  /** Recent rate minus the rate before the window (stars/day); absent without both periods. */
  acceleration?: number;
  isAccelerating: boolean;
  direction: StarDirection;
}

export interface SparklineGeometry {
  /** SVG `points` attribute. */
  polyline: string;
  /** SVG `d` attribute of the closed area below the line. */
  areaPath: string;
  lastPoint: { x: number; y: number };
  minStars: number;
  maxStars: number;
  flat: boolean;
}

export const MAX_HISTORY_POINTS_PER_REPO = 30;
export const MAX_TRACKED_HISTORY_REPOS = 1500;
export const MIN_SPARKLINE_POINTS = 3;

const DAY_MS = 86_400_000;
const RECENT_WINDOW_DAYS = 7;
/** Shortest period a rate is derived from when comparing recent and earlier growth. */
const MIN_RATE_SPAN_DAYS = 2;
/** Rates within this band (absolute, or relative to the repo's size) count as noise. */
const STEADY_STARS_PER_DAY = 0.2;
const STEADY_DAILY_FRACTION = 0.0001;
const ACCELERATING_GAIN = 0.25;
const SURGING_FACTOR = 2;
const SURGING_MIN_STARS_PER_DAY = 1;
const COOLING_FACTOR = 0.5;

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const REPO_KEY_RE = /^[^\s/]+\/[^\s/]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toUtcDate(ms: number): string | null {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.toISOString().slice(0, 10);
  return isValidDate(day) ? day : null;
}

/** The number written in `text[from..to)`, or NaN if any character is not a digit. */
function digits(text: string, from: number, to: number): number {
  let value = 0;
  for (let i = from; i < to; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return NaN;
    value = value * 10 + digit;
  }
  return value;
}

/** Runs for every stored point, where Date round trips and slicing are measurably slow. */
function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 10) return false;
  if (value[4] !== "-" || value[7] !== "-") return false;
  const year = digits(value, 0, 4);
  const month = digits(value, 5, 7);
  const day = digits(value, 8, 10);
  // Comparisons with NaN are false, so malformed digits are rejected here too.
  if (!(year >= 0 && month >= 1 && month <= 12 && day >= 1)) return false;
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= (month === 2 && isLeap ? 29 : DAYS_IN_MONTH[month - 1]);
}

function isPoint(value: unknown): value is StarHistoryPoint {
  return isRecord(value) && isStarCount(value.s) && isValidDate(value.d);
}

function isStarCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function toRepoKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  return REPO_KEY_RE.test(key) ? key : null;
}

function dayNumber(date: string): number {
  return Date.parse(date) / DAY_MS;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  // `+ 0` turns -0 into 0.
  return Math.round(value * factor) / factor + 0;
}

/** Drops malformed points, sorts by date and keeps the last entry given for each date. */
function cleanPoints(raw: unknown): StarHistoryPoint[] {
  if (!Array.isArray(raw)) return [];
  const points: StarHistoryPoint[] = [];
  let ascending = true;
  for (const value of raw as unknown[]) {
    if (!isPoint(value)) continue;
    if (points.length > 0 && points[points.length - 1].d >= value.d) ascending = false;
    points.push({ d: value.d, s: value.s });
  }
  if (ascending) return points;
  const byDate = new Map(points.map((point) => [point.d, point]));
  return [...byDate.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
}

/**
 * Enforces the repo cap. Ranking: protected keys, latest observation, longer history, then name.
 * Preferring longer histories keeps the tracked set stable when every repo was synced today.
 */
function capRepos(
  history: StarHistoryMap,
  maxRepos = MAX_TRACKED_HISTORY_REPOS,
  keepKeys?: ReadonlySet<string>,
): StarHistoryMap {
  const keys = Object.keys(history);
  if (keys.length <= maxRepos) return history;
  const protectedKeys = new Set<string>();
  for (const key of keepKeys ?? []) protectedKeys.add(key.trim().toLowerCase());
  const ranked = keys
    .map((key) => ({
      key,
      keep: protectedKeys.has(key) ? 1 : 0,
      last: history[key].at(-1)?.d ?? "",
      count: history[key].length,
    }))
    .sort((a, b) => {
      if (a.keep !== b.keep) return b.keep - a.keep;
      if (a.last !== b.last) return a.last > b.last ? -1 : 1;
      if (a.count !== b.count) return b.count - a.count;
      return a.key < b.key ? -1 : 1;
    });
  const kept = new Set(ranked.slice(0, maxRepos).map((entry) => entry.key));
  const out: StarHistoryMap = {};
  for (const key of keys) if (kept.has(key)) out[key] = history[key];
  return out;
}

/** Turns untrusted persisted or imported data into a valid, bounded history. Never throws. */
export function normalizeStarHistory(
  raw: unknown,
  opts: { maxRepos?: number } = {},
): StarHistoryMap {
  if (!isRecord(raw)) return {};
  const out: StarHistoryMap = {};
  for (const [rawKey, rawPoints] of Object.entries(raw)) {
    const key = toRepoKey(rawKey);
    if (!key) continue;
    let points = cleanPoints(rawPoints);
    // Keys that differ only by case describe the same repo.
    if (out[key]) points = cleanPoints([...out[key], ...points]);
    if (points.length > 0) out[key] = points.slice(-MAX_HISTORY_POINTS_PER_REPO);
  }
  return capRepos(out, opts.maxRepos);
}

/** Sets the value for `today` in an ascending list; returns the same array when unchanged. */
function upsertPoint(points: StarHistoryPoint[], today: string, stars: number): StarHistoryPoint[] {
  // Usually the end of the list; earlier only when the clock was ahead during a past sync.
  let index = points.length;
  while (index > 0 && points[index - 1].d >= today) index--;
  const sameDay = points[index]?.d === today;
  if (sameDay && points[index].s === stars) return points;
  const next = points.slice();
  next.splice(index, sameDay ? 1 : 0, { d: today, s: stars });
  // Drops the oldest points, but never today's: a list full of future dates would lose it forever.
  const start = Math.min(index, Math.max(0, next.length - MAX_HISTORY_POINTS_PER_REPO));
  return next.slice(start, start + MAX_HISTORY_POINTS_PER_REPO);
}

/**
 * Records today's (UTC) star count for each repo. Syncing again on the same day replaces that
 * day's value. `history` must be normalized; it is never mutated, and the same reference is
 * returned when nothing changed so callers can skip a save.
 */
export function recordStarSnapshots(
  history: StarHistoryMap,
  repos: Record<string, Pick<Repo, "fullName" | "stars">>,
  opts: { now?: number; keepKeys?: ReadonlySet<string>; maxRepos?: number } = {},
): StarHistoryMap {
  const today = toUtcDate(opts.now ?? Date.now());
  if (!today) return history;
  const next: StarHistoryMap = { ...history };
  let changed = false;
  for (const repo of Object.values(repos)) {
    const key = toRepoKey(repo?.fullName);
    if (!key || !isStarCount(repo.stars)) continue;
    const before = next[key] ?? [];
    const after = upsertPoint(before, today, repo.stars);
    if (after === before) continue;
    next[key] = after;
    changed = true;
  }
  return capRepos(changed ? next : history, opts.maxRepos, opts.keepKeys);
}

/**
 * Describes growth from real observations only. With `now`, later points are ignored and the
 * 7-day window ends today, so stale data yields no recent rate. Without it, the window ends at
 * the last observation, which keeps the result a function of `points` alone.
 */
export function computeStarTrajectory(
  points: readonly StarHistoryPoint[],
  opts: { now?: number } = {},
): StarTrajectory {
  const today = opts.now === undefined ? null : toUtcDate(opts.now);
  const series = cleanPoints(points)
    .filter((point) => today === null || point.d <= today)
    .map((point) => ({ day: dayNumber(point.d), s: point.s }));

  if (series.length === 0) {
    return {
      hasEnoughData: false,
      pointCount: 0,
      spanDays: 0,
      deltaTotal: 0,
      ratePerDay: 0,
      isAccelerating: false,
      direction: "insufficient",
    };
  }

  const first = series[0];
  const last = series[series.length - 1];
  const spanDays = last.day - first.day;
  const deltaTotal = last.s - first.s;
  const overallRate = spanDays > 0 ? deltaTotal / spanDays : 0;
  const base = {
    pointCount: series.length,
    spanDays,
    deltaTotal,
    ratePerDay: round(overallRate, 2),
  };
  if (series.length < MIN_SPARKLINE_POINTS) {
    return { hasEnoughData: false, ...base, isAccelerating: false, direction: "insufficient" };
  }

  const windowStart = (today === null ? last.day : dayNumber(today)) - RECENT_WINDOW_DAYS;
  // First observation inside the window: the end of the earlier period and start of the recent one.
  const pivot = series.find((point) => point.day >= windowStart);
  let recent: number | undefined;
  let prior: number | undefined;
  if (pivot && last.day - pivot.day >= MIN_RATE_SPAN_DAYS) {
    recent = (last.s - pivot.s) / (last.day - pivot.day);
    if (pivot.day - first.day >= MIN_RATE_SPAN_DAYS) {
      prior = (pivot.s - first.s) / (pivot.day - first.day);
    }
  }

  const noise = Math.max(STEADY_STARS_PER_DAY, last.s * STEADY_DAILY_FRACTION);
  const current = recent ?? overallRate;
  let acceleration: number | undefined;
  let isAccelerating = false;
  let isSurging = false;
  let isSlowing = false;
  if (recent !== undefined && prior !== undefined) {
    acceleration = recent - prior;
    isAccelerating =
      recent > noise && acceleration > Math.max(noise, Math.abs(prior) * ACCELERATING_GAIN);
    isSurging =
      isAccelerating && recent >= SURGING_MIN_STARS_PER_DAY && recent >= prior * SURGING_FACTOR;
    isSlowing = prior > noise && recent <= prior * COOLING_FACTOR;
  }

  let direction: StarDirection;
  if (current < -noise || isSlowing) direction = "cooling";
  else if (isSurging) direction = "surging";
  else if (current > noise) direction = "rising";
  else direction = "steady";

  return {
    hasEnoughData: true,
    ...base,
    ...(recent === undefined ? {} : { recent7dRate: round(recent, 2) }),
    ...(acceleration === undefined ? {} : { acceleration: round(acceleration, 2) }),
    isAccelerating,
    direction,
  };
}

function positiveOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * SVG geometry for a sparkline, or null below MIN_SPARKLINE_POINTS real observations.
 * The x axis is proportional to time, so a sync gap shows as a gap in spacing.
 */
export function buildSparklineGeometry(
  points: readonly StarHistoryPoint[],
  opts: { width?: number; height?: number; padding?: number } = {},
): SparklineGeometry | null {
  const series = cleanPoints(points);
  if (series.length < MIN_SPARKLINE_POINTS) return null;

  const width = positiveOr(opts.width, 96);
  const height = positiveOr(opts.height, 24);
  const wantedPadding = opts.padding === 0 ? 0 : positiveOr(opts.padding, 2);
  const padding = Math.min(wantedPadding, width / 2, height / 2);

  const stars = series.map((point) => point.s);
  const minStars = Math.min(...stars);
  const maxStars = Math.max(...stars);
  const flat = minStars === maxStars;
  const firstDay = dayNumber(series[0].d);
  const spanDays = dayNumber(series[series.length - 1].d) - firstDay;
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;

  const coords = series.map((point) => ({
    x: round(padding + ((dayNumber(point.d) - firstDay) / spanDays) * innerWidth, 1),
    y: round(
      flat
        ? height / 2
        : padding + ((maxStars - point.s) / (maxStars - minStars)) * innerHeight,
      1,
    ),
  }));
  const pairs = coords.map(({ x, y }) => `${x},${y}`);
  const lastPoint = coords[coords.length - 1];
  const bottom = round(height - padding, 1);

  return {
    polyline: pairs.join(" "),
    areaPath: `M${pairs.join(" L")} L${lastPoint.x},${bottom} L${coords[0].x},${bottom} Z`,
    lastPoint,
    minStars,
    maxStars,
    flat,
  };
}
