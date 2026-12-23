import type { MessageKey } from "../../i18n";
import type { ExploreCounts, ExploreSubTab, TrendingScope } from "./types";

export const TAB_LABEL_KEYS: Record<ExploreSubTab, MessageKey> = {
  consensus: "explore.tab.consensus",
  gems: "explore.tab.gems",
  for_you: "explore.tab.forYou",
  trending: "explore.tab.trending",
};

const TAB_ORDER: readonly ExploreSubTab[] = ["consensus", "gems", "for_you", "trending"];

/** A list that still holds unread signals. */
export interface NextSignals {
  subTab: ExploreSubTab;
  labelKey: MessageKey;
  count: number;
}

const countOf = (counts: ExploreCounts, tab: ExploreSubTab) =>
  counts[tab === "for_you" ? "forYou" : tab];

/**
 * The next list with something to read, in tab order and starting over after the last tab.
 * Trending counts its global list, so a finished tailored list first leads there.
 */
export function findNextSignals(
  counts: ExploreCounts,
  subTab: ExploreSubTab,
  trendingScope: TrendingScope,
): NextSignals | null {
  if (subTab === "trending" && trendingScope === "tailored" && counts.trending > 0) {
    return { subTab, labelKey: "explore.trending.global", count: counts.trending };
  }
  const at = TAB_ORDER.indexOf(subTab);
  for (let step = 1; step < TAB_ORDER.length; step += 1) {
    const tab = TAB_ORDER[(at + step) % TAB_ORDER.length];
    const count = countOf(counts, tab);
    if (count) return { subTab: tab, labelKey: TAB_LABEL_KEYS[tab], count };
  }
  return null;
}

/** An unknown count (null) is not an empty one. */
export function isEveryTabDone(counts: ExploreCounts): boolean {
  return TAB_ORDER.every((tab) => countOf(counts, tab) === 0);
}
