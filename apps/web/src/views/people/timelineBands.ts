/** Display rules of the taste timeline: bands per month, the one amber band, and quiet runs. */
import type { TasteMonth, TasteSegment } from "./constellationLayout";

/** Steps of the single-ink scale. Series beyond them join the rest. */
export const BAND_STEPS = 4;

export type Dimension = "topics" | "languages";

/** Keeps the leading series and folds every smaller one into the unnamed rest. */
export function toBands(segments: readonly TasteSegment[]): TasteSegment[] {
  const named = segments.filter((s) => s.label !== null && s.seriesIndex < BAND_STEPS);
  const rest = segments.filter((s) => !named.includes(s));
  if (rest.length === 0) return named;
  return [
    ...named,
    {
      label: null,
      seriesIndex: -1,
      count: rest.reduce((sum, s) => sum + s.count, 0),
      share: rest.reduce((sum, s) => sum + s.share, 0),
    },
  ];
}

export interface TasteRise {
  month: string;
  label: string;
  /** Repositories more than in the month before. */
  gain: number;
}

/**
 * The band that grew the most against the calendar month before, in the latest month where a
 * named band grew at all. There is at most one, so amber keeps its meaning. A tie goes to the
 * larger series.
 */
export function findRise(months: readonly TasteMonth[], dimension: Dimension): TasteRise | null {
  // The first month of the window has nothing to be compared with.
  for (let i = months.length - 1; i > 0; i--) {
    const before = new Map(months[i - 1][dimension].map((s) => [s.label, s.count]));
    let rise: TasteRise | null = null;
    for (const { label, count } of toBands(months[i][dimension])) {
      if (label === null) continue;
      const gain = count - (before.get(label) ?? 0);
      if (gain > (rise?.gain ?? 0)) rise = { month: months[i].month, label, gain };
    }
    if (rise) return rise;
  }
  return null;
}

export type TimelineRow =
  | { kind: "active"; month: TasteMonth }
  | { kind: "quiet"; months: TasteMonth[] };

/** One row per active month and a single one for each run of months without additions. */
export function toRows(months: readonly TasteMonth[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const month of months) {
    const last = rows[rows.length - 1];
    if (month.total > 0) rows.push({ kind: "active", month });
    else if (last?.kind === "quiet") last.months.push(month);
    else rows.push({ kind: "quiet", months: [month] });
  }
  return rows;
}
