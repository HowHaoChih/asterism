import { useMemo } from "react";
import type {
  AppConfig,
  AsterismState,
  Decision,
  DiscoveryMetadata,
  Repo,
  StarEvent,
  SuggestedPerson,
  TasteMemory,
  Tastemaker,
  TriageBrief,
} from "@asterism/core";
import { useStableCallback } from "../hooks/useStableCallback";
import {
  isDemoSessionParts,
  resolveGitHubLoginParts,
  shouldShowColdStartParts,
} from "./coldstart/helpers";

/**
 * Store slices handed to the heavy views.
 *
 * The views used to receive the whole `AsterismState`, whose identity changes on every
 * store write. That made an unrelated update (a toast, a sync progress tick, a trending
 * refresh) re-render the Library and People views as well. Each slice below only contains
 * the fields the view actually reads, and the hooks keep the slice identity stable while
 * those fields are unchanged, so a memoized view can bail out of the re-render.
 */

/** Everything the Library view reads from the store. */
export interface LibraryViewSlice {
  decisions: Record<string, Decision>;
  events: StarEvent[];
  repos: Record<string, Repo>;
  summaries: Record<string, string>;
  briefs: Record<string, TriageBrief>;
  /** The signed-in GitHub login (`state.config.me`). */
  me: string;
  /** Notes and tags of repositories without a decision. */
  decisionAnnotations?: AsterismState["decisionAnnotations"];
  starCollections?: AsterismState["starCollections"];
  repoUsageStatus?: AsterismState["repoUsageStatus"];
  releaseRadar?: AsterismState["releaseRadar"];
  savedViews?: AsterismState["savedViews"];
  curationRules?: AsterismState["curationRules"];
  /** The two-way Star Lists switch; off unless it is true. */
  syncListsToGithub?: boolean;
  /**
   * The current settings, read when an export starts. A getter instead of a value: nothing
   * on screen depends on them, so a settings or sync write must not re-render the library.
   */
  getConfig?: () => AppConfig;
}

/** Everything the People view reads from the store. */
export interface PeopleViewSlice {
  mode: "demo" | "live";
  me: string;
  tastemakers: Tastemaker[];
  excludedPeople: Record<string, string>;
  /** People the reader stopped following; bulk imports leave them out. */
  excludedTastemakers?: string[];
  excludeCuratedLists: boolean;
  events: StarEvent[];
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  suggestions: SuggestedPerson[];
  tasteMemory: TasteMemory;
  discoveryMeta?: DiscoveryMetadata;
  lastDiscoveryAt?: string | null;
  /** True while the cold-start card should be shown. */
  showColdStart: boolean;
  /** GitHub login usable for a following import ("" when not configured). */
  githubLogin: string;
  /** The "tracked people to GitHub Following" switch; on unless it is false. */
  syncFollowToGithub?: boolean;
}

/** The demo-seed flag lives next to the state, not inside `config`. */
type DemoSeedAwareState = AsterismState & { demoSeed?: boolean };

/**
 * Library slice with a stable identity: it only changes when one of the fields the
 * Library view reads changes.
 */
export function useLibraryViewSlice(state: AsterismState): LibraryViewSlice {
  const { decisions, events, repos, summaries, briefs } = state;
  const { decisionAnnotations, starCollections, repoUsageStatus, releaseRadar, savedViews } =
    state;
  const { curationRules } = state;
  const { me, syncListsToGithub } = state.config;
  const getConfig = useStableCallback(() => state.config);
  return useMemo(
    () => ({
      decisions,
      events,
      repos,
      summaries,
      briefs,
      me,
      decisionAnnotations,
      starCollections,
      repoUsageStatus,
      releaseRadar,
      savedViews,
      curationRules,
      syncListsToGithub,
      getConfig,
    }),
    [
      decisions,
      events,
      repos,
      summaries,
      briefs,
      me,
      decisionAnnotations,
      starCollections,
      repoUsageStatus,
      releaseRadar,
      savedViews,
      curationRules,
      syncListsToGithub,
      getConfig,
    ],
  );
}

/**
 * People slice with a stable identity: it only changes when one of the fields the
 * People view reads changes.
 */
export function usePeopleViewSlice(state: AsterismState): PeopleViewSlice {
  const { events, decisions, repos, suggestions, tasteMemory, discoveryMeta, lastDiscoveryAt } =
    state;
  const { mode, me, tastemakers, excludedPeople, gems, syncFollowToGithub } = state.config;
  const { excludedTastemakers } = state.config;
  const excludeCuratedLists = gems.excludeCuratedLists ?? true;
  const demoSeed = (state as DemoSeedAwareState).demoSeed;
  return useMemo(
    () => ({
      mode,
      me,
      tastemakers,
      excludedPeople,
      excludedTastemakers,
      excludeCuratedLists,
      events,
      decisions,
      repos,
      suggestions,
      tasteMemory,
      discoveryMeta,
      lastDiscoveryAt,
      showColdStart: shouldShowColdStartParts(mode, tastemakers.length),
      githubLogin: resolveGitHubLoginParts(
        me,
        isDemoSessionParts(mode, demoSeed),
      ),
      syncFollowToGithub,
    }),
    [
      mode,
      me,
      tastemakers,
      excludedPeople,
      excludedTastemakers,
      excludeCuratedLists,
      syncFollowToGithub,
      events,
      decisions,
      repos,
      suggestions,
      tasteMemory,
      discoveryMeta,
      lastDiscoveryAt,
      demoSeed,
    ],
  );
}
