import type { AsterismState } from "@asterism/core";
import {
  analyzeBaseState,
  computeConsensusSignal,
  computeGemSignal,
  computeTasteSignal,
  computeTrendingSignal,
  deriveDecisionSets,
  type ExploreBaseIndex,
  type ExploreSignalBaseParams,
  type ExploreSignals,
} from "../../src/views/explore/derive";
import type { ExploreSubTab } from "../../src/views/explore/types";

/** Joins the event/config analysis with the decision sets, which the app memoizes separately. */
export function analyzeState(
  state: AsterismState,
): ExploreBaseIndex & { keptRepos: Set<string>; excludeSet: Set<string> } {
  const base = analyzeBaseState(state);
  const { keptRepos, excludeSet } = deriveDecisionSets(base.myRepos, state.decisions);
  return { ...base, keptRepos, excludeSet };
}

export interface ExploreSignalsParams extends ExploreSignalBaseParams {
  /** Sub-tab to materialise; null when Explore is not visible (People only needs affinities). */
  activeSubTab: ExploreSubTab | null;
  includeTasteDiff: boolean;
}

/**
 * Runs the four product signals in one call; `App` memoizes them separately. The active tab
 * gets full items, hidden tabs get lightweight counts, and For You runs whenever Explore is
 * visible.
 */
export function computeExploreSignals({
  activeSubTab,
  includeTasteDiff,
  ...base
}: ExploreSignalsParams): ExploreSignals {
  return {
    analysis: base.analysis,
    ...computeConsensusSignal(base, activeSubTab === "consensus"),
    ...computeGemSignal(base, activeSubTab === "gems"),
    ...computeTasteSignal(base, includeTasteDiff || activeSubTab !== null),
    ...computeTrendingSignal(base, activeSubTab === "trending"),
  };
}
