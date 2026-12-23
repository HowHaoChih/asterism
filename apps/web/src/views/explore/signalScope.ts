import { useState } from "react";
import type { ExploreSubTab, UnifiedRow } from "./types";

export const LEAD_COUNT = 3;
const HOT_COUNT = 3;
/** Above this share of new rows, a NEW badge on each of them says nothing. */
const QUIET_NEW_SHARE = 0.4;

/**
 * What the list looked like when the reader entered it. It stays fixed while they decide, so
 * saving a headline never makes another row grow or change colour under the keyboard.
 */
export interface SignalScope {
  /** Repos set as headlines (Consensus and For You only). */
  leads: ReadonlySet<string>;
  /** Too many rows are new: their badge becomes a dot. */
  quietNew: boolean;
  /** Trending: the three fastest repos, and the rate that fills the bar. */
  hot: ReadonlySet<string>;
  maxRate: number;
}

export function captureSignalScope(
  rows: readonly UnifiedRow[],
  subTab: ExploreSubTab,
  newRepoKeys: ReadonlySet<string>,
): SignalScope {
  const hasLeads = subTab === "consensus" || subTab === "for_you";
  const fresh = rows.filter((row) => newRepoKeys.has(row.repoFullName.toLowerCase())).length;
  const byRate = rows
    .filter((row) => (row.starsPerDay ?? 0) > 0)
    .sort((a, b) => b.starsPerDay! - a.starsPerDay!);
  return {
    leads: new Set(hasLeads ? rows.slice(0, LEAD_COUNT).map((row) => row.repoFullName) : []),
    quietNew: fresh > rows.length * QUIET_NEW_SHARE,
    hot: new Set(byRate.slice(0, HOT_COUNT).map((row) => row.repoFullName)),
    maxRate: byRate[0]?.starsPerDay ?? 0,
  };
}

/** Bar length of a rate on a log scale, 0..1. */
export function rateShare(rate: number, maxRate: number): number {
  if (!(rate > 0) || !(maxRate > 0)) return 0;
  return Math.min(1, Math.log1p(rate) / Math.log1p(maxRate));
}

/** Captures the scope once per `key`, as soon as there are rows to look at. */
export function useSignalScope(
  key: string,
  rows: readonly UnifiedRow[],
  subTab: ExploreSubTab,
  newRepoKeys: ReadonlySet<string>,
): SignalScope {
  const capture = () => ({
    key,
    filled: rows.length > 0,
    scope: captureSignalScope(rows, subTab, newRepoKeys),
  });
  const [held, setHeld] = useState(capture);
  if (held.key === key && (held.filled || rows.length === 0)) return held.scope;
  const next = capture();
  setHeld(next);
  return next.scope;
}
