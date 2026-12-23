/**
 * Star velocity: how fast a repo gains stars, whether that is speeding up or slowing down, and
 * when it would reach its next milestone.
 *
 * Every rate is stars per elapsed calendar day (UTC), so days without a snapshot never inflate
 * growth. The report depends on the snapshots alone, never on the clock.
 */

export interface StarSnapshotPoint {
  /** `YYYY-MM-DD` or an ISO timestamp; a timestamp without an offset is read as UTC. */
  date: string;
  stars: number;
}

export type VelocityPhase = "surging" | "accelerating" | "steady" | "cooling" | "insufficient";

export interface RepoVelocityMilestone {
  targetStars: number;
  remainingStars: number;
  /** Days at the recent pace, at most MAX_MILESTONE_DAYS; null without recent growth. */
  estimatedDays: number | null;
}

export interface RepoVelocityPoint {
  /** UTC `YYYY-MM-DD`. */
  dateKey: string;
  stars: number;
  /** Stars per day since the previous point, averaged over any gap; 0 for the first point. */
  dailyDelta: number;
}

export interface RepoVelocityReport {
  /** Ascending, one point per day, the latest MAX_VELOCITY_POINTS at most. */
  points: RepoVelocityPoint[];
  currentStars: number;
  totalGain: number;
  avgDailyGain: number;
  /** Rate over the later half of the period. */
  recentDailyGain: number;
  /** Rate over the earlier half of the period. */
  priorDailyGain: number;
  /** recent / prior; null when there are no two halves to compare or prior is not positive. */
  accelerationRatio: number | null;
  phase: VelocityPhase;
  /** Null without snapshots and beyond the last milestone. */
  nextMilestone: RepoVelocityMilestone | null;
}

export const MAX_VELOCITY_POINTS = 90;
export const MAX_MILESTONE_DAYS = 3650;
export const STAR_MILESTONES: readonly number[] = [
  100, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000,
];

const DAY_MS = 86_400_000;
/** Rates within this band (absolute, or relative to the repo's size) count as noise. */
const NOISE_STARS_PER_DAY = 0.2;
const NOISE_DAILY_FRACTION = 0.0001;
const SURGING_RATIO = 2;
const SURGING_MIN_STARS_PER_DAY = 1;
const ACCELERATING_RATIO = 1.25;
const COOLING_RATIO = 0.8;
/** Share of a window the history has to cover before its rate is stated. */
const MIN_WINDOW_COVERAGE = 0.9;

const DATE_RE = /^(\d{4}-\d{2}-\d{2})(?:T(.+))?$/;
const OFFSET_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

function toDateKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = DATE_RE.exec(value.trim());
  if (!match) return null;
  const [, day, time] = match;
  // Date.parse rolls 02-30 over into March, so the calendar date has to survive a round trip.
  const dayMs = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(dayMs) || new Date(dayMs).toISOString().slice(0, 10) !== day) return null;
  if (time === undefined) return day;
  const ms = Date.parse(`${day}T${time}${OFFSET_RE.test(time) ? "" : "Z"}`);
  if (Number.isNaN(ms)) return null;
  const key = new Date(ms).toISOString().split("T")[0];
  // An offset can push the date out of the four-digit years, which would no longer sort.
  return key.length === 10 ? key : null;
}

function isStarCount(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function dayNumber(dateKey: string): number {
  return Date.parse(dateKey) / DAY_MS;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  // `+ 0` turns -0 into 0.
  return Math.round(value * factor) / factor + 0;
}

interface DatedStars {
  dateKey: string;
  stars: number;
}

function ratePerDay(from: DatedStars, to: DatedStars): number {
  return (to.stars - from.stars) / (dayNumber(to.dateKey) - dayNumber(from.dateKey));
}

function cleanSnapshots(snapshots: readonly StarSnapshotPoint[]): DatedStars[] {
  if (!Array.isArray(snapshots)) return [];
  const byDay = new Map<string, number>();
  for (const snapshot of snapshots as readonly (StarSnapshotPoint | null | undefined)[]) {
    const dateKey = toDateKey(snapshot?.date);
    const stars = snapshot?.stars;
    if (dateKey === null || !isStarCount(stars)) continue;
    byDay.set(dateKey, Math.max(byDay.get(dateKey) ?? 0, Math.floor(stars)));
  }
  return [...byDay]
    .map(([dateKey, stars]) => ({ dateKey, stars }))
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1))
    .slice(-MAX_VELOCITY_POINTS);
}

/** The inner point closest in time to the middle of the period; null below three points. */
function middlePoint(series: readonly DatedStars[]): DatedStars | null {
  const middle =
    (dayNumber(series[0].dateKey) + dayNumber(series[series.length - 1].dateKey)) / 2;
  let best: DatedStars | null = null;
  let bestDistance = Infinity;
  for (const point of series.slice(1, -1)) {
    const distance = Math.abs(dayNumber(point.dateKey) - middle);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

function classify(recent: number, prior: number, stars: number): VelocityPhase {
  const noise = Math.max(NOISE_STARS_PER_DAY, stars * NOISE_DAILY_FRACTION);
  if (recent < -noise) return "cooling";
  const change = recent - prior;
  if (recent > noise && change > noise) {
    if (recent >= SURGING_MIN_STARS_PER_DAY && recent >= prior * SURGING_RATIO) return "surging";
    if (recent >= prior * ACCELERATING_RATIO) return "accelerating";
  }
  if (prior > noise && change < -noise && recent <= prior * COOLING_RATIO) return "cooling";
  return "steady";
}

function findMilestone(stars: number, pace: number): RepoVelocityMilestone | null {
  const targetStars = STAR_MILESTONES.find((milestone) => milestone > stars);
  if (targetStars === undefined) return null;
  const remainingStars = targetStars - stars;
  return {
    targetStars,
    remainingStars,
    estimatedDays:
      pace > 0 ? Math.min(MAX_MILESTONE_DAYS, Math.ceil(remainingStars / pace)) : null,
  };
}

/** Turns untrusted snapshots into a velocity report. Never throws and never mutates its input. */
export function computeRepoVelocity(
  snapshots: readonly StarSnapshotPoint[],
): RepoVelocityReport {
  const series = cleanSnapshots(snapshots);
  const points = series.map((point, index) => ({
    ...point,
    dailyDelta: index === 0 ? 0 : round(ratePerDay(series[index - 1], point), 1),
  }));

  if (series.length < 2) {
    const currentStars = series[0]?.stars ?? 0;
    return {
      points,
      currentStars,
      totalGain: 0,
      avgDailyGain: 0,
      recentDailyGain: 0,
      priorDailyGain: 0,
      accelerationRatio: null,
      phase: "insufficient",
      nextMilestone: series.length === 0 ? null : findMilestone(currentStars, 0),
    };
  }

  const first = series[0];
  const last = series[series.length - 1];
  const average = ratePerDay(first, last);
  const middle = middlePoint(series);
  // Two points hold a single rate, which then stands for both halves.
  const recent = middle ? ratePerDay(middle, last) : average;
  const prior = middle ? ratePerDay(first, middle) : average;

  return {
    points,
    currentStars: last.stars,
    totalGain: last.stars - first.stars,
    avgDailyGain: round(average, 1),
    recentDailyGain: round(recent, 1),
    priorDailyGain: round(prior, 1),
    accelerationRatio: middle && prior > 0 ? round(recent / prior, 2) : null,
    phase: classify(recent, prior, last.stars),
    nextMilestone: findMilestone(last.stars, recent),
  };
}

/**
 * Average stars per day over the `days` before the last point, or null when the history is too
 * short to speak for that window. A window that starts between two points uses the earlier one.
 */
export function averageDailyGainOver(
  points: readonly Pick<RepoVelocityPoint, "dateKey" | "stars">[],
  days: number,
): number | null {
  if (points.length < 2 || !(days > 0)) return null;
  const last = points[points.length - 1];
  const lastDay = dayNumber(last.dateKey);
  const start =
    points.filter((point) => dayNumber(point.dateKey) <= lastDay - days).at(-1) ?? points[0];
  if (lastDay - dayNumber(start.dateKey) < days * MIN_WINDOW_COVERAGE) return null;
  return round(ratePerDay(start, last), 1);
}
