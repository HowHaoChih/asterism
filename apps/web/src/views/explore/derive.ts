import {
  buildRepoEventIndex,
  computeConsensus,
  computeGems,
  computeTasteDiff,
  computeTrending,
  getCachedUserInterestProfile,
  isCuratedListRepo,
  isImpracticalRepo,
  isPersonalRepo,
  type Affinity,
  type AsterismState,
  type ConsensusItem,
  type GemItem,
  type Repo,
  type RepoEventIndex,
  type StarEvent,
  type TasteItem,
  type TriageBrief,
  type TrendingItem,
  type UserInterestProfile,
} from "@asterism/core";
import type {
  ExploreSettings,
  ExploreSubTab,
  ExploreWorkspace,
  TrendingScope,
  UnifiedRow,
} from "./types";
import { collectSignalTimestamps } from "../../lib/signalTimestamps";
import { countUnifiedStarLibrary } from "../../store/starCollections";

/** Event/config-only analysis of the state (independent of decisions). */
export interface ExploreBaseIndex {
  myRepos: Set<string>;
  weights: Record<string, number>;
  tastemakerEvents: AsterismState["events"];
  latestTimestamp: string;
}

/** Pure per-event/config analysis: never touches decisions, so it survives S/X. */
export function analyzeBaseState(state: AsterismState): ExploreBaseIndex {
  const meLower = state.config.me.toLowerCase();
  const mine = new Set<string>();
  // GitHub logins are case-insensitive: compare lowercase so "Alice" in the
  // event log still matches the "alice" configured as a tastemaker.
  const tmSet = new Set(
    state.config.tastemakers.map((tm) => tm.login.trim().toLowerCase()),
  );
  const tmEvs: AsterismState["events"] = [];
  let latestTs = "";

  for (const ev of state.events) {
    if (ev.starredAt > latestTs) latestTs = ev.starredAt;
    if (meLower && ev.login.toLowerCase() === meLower) {
      mine.add(ev.repo);
    } else if (tmSet.has(ev.login.trim().toLowerCase())) {
      tmEvs.push(ev);
    }
  }

  const w: Record<string, number> = Object.fromEntries(
    state.config.tastemakers.map((tm) => [tm.login, tm.weight]),
  );
  return {
    myRepos: mine,
    weights: w,
    tastemakerEvents: tmEvs,
    latestTimestamp: latestTs,
  };
}

export function deriveDecisionSets(
  myRepos: Set<string>,
  decisions: AsterismState["decisions"],
): { keptRepos: Set<string>; decided: Set<string>; excludeSet: Set<string> } {
  const kept = new Set<string>();
  for (const [repo, d] of Object.entries(decisions)) {
    if (d.decision === "keep") kept.add(repo);
  }
  const decided = new Set(Object.keys(decisions));
  const excludeSet = new Set<string>([...myRepos, ...decided]);
  return { keptRepos: kept, decided, excludeSet };
}

export interface TasteDiffResult {
  items: TasteItem[];
  affinities: Affinity[];
  myRepos: Set<string>;
  mySignalRepos: Set<string>;
}

export interface ExploreSignals {
  analysis: ExploreBaseIndex;
  /** Star ceiling the gems ranking was computed with (shown in the row breakdown). */
  gemMaxStars: number;
  /** Full items only for the active tab; hidden tabs keep lightweight eligible sets. */
  consensusItems: ConsensusItem[] | null;
  consensusEligibleRepos: Set<string> | null;
  gemItems: GemItem[] | null;
  gemEligibleRepos: Set<string> | null;
  /** Null until the relevance check has run; candidates alone would overstate the count. */
  tasteDiff: TasteDiffResult | null;
  trending: { global: TrendingItem[]; tailored: TrendingItem[] } | null;
  /** Cheap candidate names for hidden-tab counts (no scoring / content matching). */
  trendingGlobalCandidates: string[];
}

const MS_PER_DAY = 86_400_000;

function buildWeightLookup(weights: Record<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  for (const [k, v] of Object.entries(weights)) map.set(k.toLowerCase(), v);
  return map;
}

function lookupWeight(
  weights: Record<string, number>,
  lowerLookup: Map<string, number>,
  login: string,
): number {
  if (Object.prototype.hasOwnProperty.call(weights, login)) return weights[login];
  return lowerLookup.get(login.toLowerCase()) ?? 1.0;
}

function stalePenalty(repo: Repo | undefined, now: Date): number {
  if (!repo?.pushedAt) return 1.0;
  const pushedMs = Date.parse(repo.pushedAt);
  if (!Number.isFinite(pushedMs)) return 1.0;
  return (now.getTime() - pushedMs) / MS_PER_DAY > 540 ? 0.55 : 1.0;
}

function lookupUserOrgs(
  userOrgs: Record<string, string[]> | undefined,
  login: string,
): string[] {
  if (!userOrgs) return [];
  if (Object.prototype.hasOwnProperty.call(userOrgs, login)) return userOrgs[login] ?? [];
  const low = login.toLowerCase();
  for (const [k, v] of Object.entries(userOrgs)) {
    if (k.toLowerCase() === low) return v ?? [];
  }
  return [];
}

/**
 * Lightweight consensus count for hidden tabs: mirrors computeConsensus's
 * eligibility and best-window selection (so counts match exactly) without
 * building/sorting UnifiedRows. Kept in sync by parity tests.
 */
export function collectConsensusEligibleRepos(
  events: StarEvent[],
  opts: {
    windowDays: number;
    minTastemakers: number;
    weights: Record<string, number>;
    excludeRepos: Set<string>;
    sinceIso: string | null;
    repos: AsterismState["repos"];
    excludeCuratedLists: boolean;
    now: Date;
    index?: RepoEventIndex;
  },
): Set<string> {
  const windowMs = opts.windowDays * MS_PER_DAY;
  const minTastemakers = opts.minTastemakers;
  const weightLookup = buildWeightLookup(opts.weights);
  const index = opts.index ?? buildRepoEventIndex(events, opts.excludeRepos);

  const eligible = new Set<string>();
  if (index.validEventCount === 0) return eligible;

  const starsPerLogin = new Map<string, Set<string>>();
  for (const [repo, group] of index.groups) {
    for (const { ev } of group.events) {
      if (opts.sinceIso && ev.starredAt < opts.sinceIso) continue;
      const loginKey = ev.login.toLowerCase();
      let set = starsPerLogin.get(loginKey);
      if (!set) {
        set = new Set<string>();
        starsPerLogin.set(loginKey, set);
      }
      set.add(repo);
    }
  }

  const anchorMs = opts.now.getTime();
  const activityCounts = Array.from(starsPerLogin.values())
    .map((s) => s.size)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  let medianStars = 1;
  if (activityCounts.length > 0) {
    const mid = Math.floor(activityCounts.length / 2);
    medianStars =
      activityCounts.length % 2 === 1
        ? activityCounts[mid]
        : (activityCounts[mid - 1] + activityCounts[mid]) / 2;
  }
  const iufByLogin = new Map<string, number>();
  for (const [loginKey, repoSet] of starsPerLogin) {
    const ratio = Math.max(1, repoSet.size) / Math.max(1, medianStars);
    iufByLogin.set(loginKey, Math.min(1.35, Math.max(0.5, 1 / Math.sqrt(ratio))));
  }

  for (const [repo, group] of index.groups) {
    const repoObj = opts.repos[repo];
    if (opts.excludeCuratedLists && isCuratedListRepo(repo, repoObj)) continue;
    if (isImpracticalRepo(repo, repoObj, opts.now)) continue;

    const stale = stalePenalty(repoObj, opts.now);
    const entries = group.events;
    let best: { score: number; lastAt: string } | null = null;
    for (let i = 0; i < entries.length; i++) {
      const start = entries[i].timeMs;
      const seen = new Map<string, (typeof entries)[number]>();
      for (let j = i; j < entries.length; j++) {
        if (entries[j].timeMs - start > windowMs) break;
        const loginKey = entries[j].ev.login.toLowerCase();
        if (!seen.has(loginKey)) seen.set(loginKey, entries[j]);
      }
      if (seen.size < minTastemakers) continue;
      // entries is sorted by time then starredAt, so first occurrences stay sorted.
      const chosen = Array.from(seen.values());
      const firstMs = chosen[0].timeMs;
      const lastEntry = chosen[chosen.length - 1];
      const lastMs = lastEntry.timeMs;
      const baseWeight = chosen.reduce((acc, entry) => {
        const ev = entry.ev;
        const w = lookupWeight(opts.weights, weightLookup, ev.login);
        const iuf = iufByLogin.get(ev.login.toLowerCase()) ?? 1.0;
        return acc + w * iuf;
      }, 0);
      const recencyFactor = Math.pow(0.5, Math.max(0, (anchorMs - lastMs) / MS_PER_DAY) / 21);
      const spanDays = Math.max(0, (lastMs - firstMs) / MS_PER_DAY);
      const burstFactor = 1 + 0.25 * Math.exp(-spanDays / 3);
      const score = baseWeight * recencyFactor * burstFactor * stale;
      const lastAt = lastEntry.ev.starredAt;
      if (!best || score > best.score || (score === best.score && lastAt > best.lastAt)) {
        best = { score, lastAt };
      }
    }
    if (!best) continue;
    if (opts.sinceIso && best.lastAt < opts.sinceIso) continue;
    eligible.add(repo);
  }
  return eligible;
}

/** Lightweight exact gems eligibility count for hidden tabs (no scoring/sorting). */
export function collectGemEligibleRepos(
  events: StarEvent[],
  opts: {
    minStars: number;
    maxStars: number;
    excludeRepos: Set<string>;
    sinceIso: string | null;
    excludePersonal: boolean;
    excludeCuratedLists: boolean;
    excludeImpractical: boolean;
    personalPatterns: string[] | null | undefined;
    excludeOwners: string[];
    userOrgs: Record<string, string[]> | undefined;
    excludeOwnOrgs: boolean;
    repos: AsterismState["repos"];
    now: Date;
    index?: RepoEventIndex;
  },
): Set<string> {
  const skipOwners = new Set(opts.excludeOwners.map((o) => o.toLowerCase()));
  const index = opts.index ?? buildRepoEventIndex(events, opts.excludeRepos);

  const eligible = new Set<string>();
  for (const [repo, group] of index.groups) {
    const repoObj = opts.repos[repo];
    if (opts.excludeCuratedLists && isCuratedListRepo(repo, repoObj)) continue;
    if (opts.excludeImpractical && isImpracticalRepo(repo, repoObj, opts.now)) continue;
    const owner = repo.split("/", 2)[0]?.toLowerCase() ?? "";
    if (skipOwners.has(owner)) continue;
    if (group.distinctLogins !== 1) continue;
    const ev = group.lastByStarredAt.ev;
    if (opts.excludeOwnOrgs && opts.userOrgs) {
      const orgs = lookupUserOrgs(opts.userOrgs, ev.login).map((o) => o.toLowerCase());
      if (orgs.includes(owner)) continue;
    }
    const currentStars = repoObj?.stars ?? ev.starsWhenSeen ?? null;
    if (currentStars === null || currentStars < opts.minStars || currentStars > opts.maxStars) {
      continue;
    }
    if (opts.excludePersonal && isPersonalRepo(repo, opts.personalPatterns, repoObj)) continue;
    if (opts.sinceIso && ev.starredAt < opts.sinceIso) continue;
    eligible.add(repo);
  }
  return eligible;
}

function collectTrendingCandidates(
  state: AsterismState,
  analysis: ExploreBaseIndex,
): string[] {
  const names = state.trending?.repoNames ?? [];
  const myRepos = analysis.myRepos;
  const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
  const excludeImpractical = state.config.gems.excludeImpractical ?? true;
  const excludePersonal = state.config.gems.excludePersonal ?? true;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const repoName of names) {
    if (seen.has(repoName)) continue;
    seen.add(repoName);
    if (myRepos.has(repoName)) continue;
    const repo = state.repos[repoName];
    if (!repo) continue;
    if (excludeCuratedLists && isCuratedListRepo(repoName, repo)) continue;
    if (excludePersonal && isPersonalRepo(repoName, state.config.gems.personalPatterns, repo)) {
      continue;
    }
    if (excludeImpractical && isImpracticalRepo(repoName, repo)) continue;
    out.push(repoName);
  }
  return out;
}

export interface ExploreSignalBaseParams {
  state: AsterismState;
  analysis: ExploreBaseIndex;
  settings: ExploreSettings;
  anchorDate: Date;
  sinceIso: string | null;
  decisions: AsterismState["decisions"];
  /** Prebuilt App-level taste profile shared by For You/People and Trending. */
  profile?: UserInterestProfile;
  /** Version key for the shared profile (forwarded to core's internal cache). */
  profileVersion?: string | number;
  /** Prebuilt App-level repo event index shared by consensus, gems and hidden counts. */
  index?: RepoEventIndex;
}

function keptFromDecisions(decisions: AsterismState["decisions"]): Set<string> {
  const kept = new Set<string>();
  for (const [repo, d] of Object.entries(decisions)) {
    if (d.decision === "keep") kept.add(repo);
  }
  return kept;
}

// Stable identity per immutable state object, used to key the shared profile
// without serialising large catalogs/event lists on every render.
const profileObjectIds = new WeakMap<object, number>();
let nextProfileObjectId = 0;
function profileObjectId(value: object | undefined): number {
  if (!value) return 0;
  let id = profileObjectIds.get(value);
  if (id === undefined) {
    id = ++nextProfileObjectId;
    profileObjectIds.set(value, id);
  }
  return id;
}

export interface TasteProfileParams {
  state: AsterismState;
  analysis: ExploreBaseIndex;
  decisions: AsterismState["decisions"];
}

export interface SharedTasteProfile {
  version: string;
  profile: UserInterestProfile;
}

/** Memo key covering every state input that can change the built profile. */
export function buildTasteProfileVersion(
  state: AsterismState,
  analysis: ExploreBaseIndex,
  decisions: AsterismState["decisions"],
): string {
  const kept = Array.from(keptFromDecisions(decisions)).sort();
  const prefs = (state.tasteMemory?.preferences ?? [])
    .map(
      (p) =>
        `${p.id}\u0001${p.enabled ? 1 : 0}\u0001${p.kind}\u0001${p.label}\u0001${p.keywords.join("\u0002")}`,
    )
    .join("\u0003");
  return [
    `repos:${profileObjectId(state.repos)}`,
    `library:${profileObjectId(analysis.myRepos)}`,
    `memory:${profileObjectId(state.tasteMemory)}:${state.tasteMemory?.updatedAt ?? ""}:${prefs}`,
    `curated:${state.config.gems.excludeCuratedLists ?? true ? 1 : 0}`,
    `kept:${kept.join("\u0002")}`,
  ].join("|");
}

/** Builds the same taste profile core would build internally for TasteDiff/Trending. */
export function buildExploreTasteProfile(
  params: TasteProfileParams,
  version = buildTasteProfileVersion(params.state, params.analysis, params.decisions),
): UserInterestProfile {
  return getCachedUserInterestProfile({
    signalRepos: params.analysis.myRepos,
    keptRepos: keptFromDecisions(params.decisions),
    repos: params.state.repos,
    tasteMemory: params.state.tasteMemory,
    excludeCuratedLists: params.state.config.gems.excludeCuratedLists ?? true,
    version,
  });
}

/**
 * App-level profile cache: reuses the built profile while the version key is
 * unchanged, so switching between Explore (For You), People and Trending only
 * builds the expensive taste profile once.
 */
export function resolveSharedTasteProfile(
  cache: { current: SharedTasteProfile | null },
  params: TasteProfileParams,
): SharedTasteProfile {
  const version = buildTasteProfileVersion(params.state, params.analysis, params.decisions);
  if (cache.current?.version === version) return cache.current;
  const entry = { version, profile: buildExploreTasteProfile(params, version) };
  cache.current = entry;
  return entry;
}

export interface RepoEventIndexParams {
  events: StarEvent[];
  excludeRepos: Set<string>;
}

export interface SharedRepoEventIndex {
  events: StarEvent[];
  excludeRepos: Set<string>;
  index: RepoEventIndex;
}

/**
 * App-level repo event index cache: reuses the grouped/sorted index while the
 * tastemaker event array and excluded repo set are unchanged, so consensus,
 * gems and hidden-tab counts share one grouping/sort pass.
 */
export function resolveSharedRepoEventIndex(
  cache: { current: SharedRepoEventIndex | null },
  params: RepoEventIndexParams,
): RepoEventIndex {
  const current = cache.current;
  if (
    current &&
    current.events === params.events &&
    current.excludeRepos === params.excludeRepos
  ) {
    return current.index;
  }
  const entry: SharedRepoEventIndex = {
    events: params.events,
    excludeRepos: params.excludeRepos,
    index: buildRepoEventIndex(params.events, params.excludeRepos),
  };
  cache.current = entry;
  return entry.index;
}

export function computeConsensusSignal(
  params: ExploreSignalBaseParams,
  active: boolean,
): { consensusItems: ConsensusItem[] | null; consensusEligibleRepos: Set<string> | null } {
  const { state, analysis, settings, anchorDate, sinceIso } = params;
  const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
  const baseOpts = {
    windowDays: settings.windowDays,
    minTastemakers: settings.minTastemakers,
    weights: analysis.weights,
    excludeRepos: analysis.myRepos,
    sinceIso,
    repos: state.repos,
    excludeCuratedLists,
    index: params.index,
  };
  if (active) {
    return {
      consensusItems: computeConsensus(analysis.tastemakerEvents, baseOpts),
      consensusEligibleRepos: null,
    };
  }
  return {
    consensusItems: null,
    consensusEligibleRepos: collectConsensusEligibleRepos(analysis.tastemakerEvents, {
      ...baseOpts,
      now: anchorDate,
    }),
  };
}

export function computeGemSignal(
  params: ExploreSignalBaseParams,
  active: boolean,
): { gemItems: GemItem[] | null; gemEligibleRepos: Set<string> | null; gemMaxStars: number } {
  const { state, analysis, settings, anchorDate, sinceIso } = params;
  const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
  const excludeImpractical = state.config.gems.excludeImpractical ?? true;
  const opts = {
    minStars: state.config.gems.minStars,
    maxStars: settings.maxGemStars,
    excludeRepos: analysis.myRepos,
    sinceIso,
    excludePersonal: state.config.gems.excludePersonal ?? true,
    excludeCuratedLists,
    excludeImpractical,
    personalPatterns: state.config.gems.personalPatterns,
    excludeOwners: state.config.gems.excludeOwners,
    userOrgs: state.userOrgs,
    excludeOwnOrgs: state.config.gems.excludeOwnOrgs ?? true,
    repos: state.repos,
    now: anchorDate,
    index: params.index,
  };
  if (active) {
    return {
      gemItems: computeGems(analysis.tastemakerEvents, opts),
      gemEligibleRepos: null,
      gemMaxStars: settings.maxGemStars,
    };
  }
  return {
    gemItems: null,
    gemEligibleRepos: collectGemEligibleRepos(analysis.tastemakerEvents, opts),
    gemMaxStars: settings.maxGemStars,
  };
}

export function computeTasteSignal(
  params: ExploreSignalBaseParams,
  includeTasteDiff: boolean,
): { tasteDiff: TasteDiffResult | null } {
  const { state, analysis, anchorDate, sinceIso } = params;
  if (includeTasteDiff) {
    const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
    const excludeImpractical = state.config.gems.excludeImpractical ?? true;
    // Resolve the same shared-profile shape App would build for For You/People,
    // so hidden-tab counts reuse one cached profile when the user switches tabs.
    const builtVersion = buildTasteProfileVersion(state, analysis, params.decisions);
    const profileVersion = params.profileVersion ?? builtVersion;
    const profile =
      params.profile ??
      buildExploreTasteProfile(
        { state, analysis, decisions: params.decisions },
        builtVersion,
      );
    const tasteDiff = computeTasteDiff(state.events, state.config.me, state.config.tastemakers, {
      excludeRepos: analysis.myRepos,
      sinceIso,
      excludePersonal: state.config.gems.excludePersonal,
      excludeCuratedLists,
      excludeImpractical,
      personalPatterns: state.config.gems.personalPatterns,
      repos: state.repos,
      tasteMemory: state.tasteMemory,
      keptRepos: keptFromDecisions(params.decisions),
      profile,
      profileVersion,
      signalTimestamps: collectSignalTimestamps(state.events, state.config.me, params.decisions),
      now: anchorDate,
    });
    return { tasteDiff };
  }
  return { tasteDiff: null };
}

export function computeTrendingSignal(
  params: ExploreSignalBaseParams,
  active: boolean,
): {
  trending: { global: TrendingItem[]; tailored: TrendingItem[] } | null;
  trendingGlobalCandidates: string[];
} {
  const { state, analysis, anchorDate } = params;
  if (active) {
    const excludeCuratedLists = state.config.gems.excludeCuratedLists ?? true;
    const excludeImpractical = state.config.gems.excludeImpractical ?? true;
    const trending = computeTrending(state.trending?.repoNames ?? [], state.repos, {
      myRepos: analysis.myRepos,
      excludeRepos: analysis.myRepos,
      excludeCuratedLists,
      excludeImpractical,
      excludePersonal: state.config.gems.excludePersonal,
      personalPatterns: state.config.gems.personalPatterns,
      tasteMemory: state.tasteMemory,
      keptRepos: keptFromDecisions(params.decisions),
      profile: params.profile,
      profileVersion: params.profileVersion,
      signalTimestamps: collectSignalTimestamps(state.events, state.config.me, params.decisions),
      now: anchorDate,
    });
    return { trending, trendingGlobalCandidates: [] };
  }
  return {
    trending: null,
    trendingGlobalCandidates: state.trending
      ? collectTrendingCandidates(state, analysis)
      : [],
  };
}

export interface BuildExploreWorkspaceParams {
  signals: ExploreSignals;
  state: AsterismState;
  decisions: AsterismState["decisions"];
  /** Sub-tab to materialise rows for, or null when Explore is not the active view. */
  activeSubTab: ExploreSubTab | null;
  trendingScope: TrendingScope;
  activeSummaries: Record<string, string>;
  activeBriefs: Record<string, TriageBrief>;
}

const MAX_FOR_YOU_ROWS = 60;

/**
 * Cheap projection of the shared signals onto the active view. Depends on
 * `decisions` only to filter already-computed results, so pressing S / X does
 * not re-run any core pipeline synchronously.
 */
export function buildExploreWorkspace({
  signals,
  state,
  decisions,
  activeSubTab,
  trendingScope,
  activeSummaries,
  activeBriefs,
}: BuildExploreWorkspaceParams): ExploreWorkspace {
  const { keptRepos, decided } = deriveDecisionSets(signals.analysis.myRepos, decisions);
  const isVisible = (repo: string) => Boolean(state.repos[repo]) && !decided.has(repo);

  const visibleConsensus = signals.consensusItems
    ? signals.consensusItems.filter((it) => isVisible(it.repo))
    : null;
  const consensusCount = visibleConsensus
    ? visibleConsensus.length
    : Array.from(signals.consensusEligibleRepos ?? []).filter(isVisible).length;

  const visibleGems = signals.gemItems
    ? signals.gemItems.filter((it) => isVisible(it.repo))
    : null;
  const gemCount = visibleGems
    ? visibleGems.length
    : Array.from(signals.gemEligibleRepos ?? []).filter(isVisible).length;

  const visibleForYou = signals.tasteDiff
    ? signals.tasteDiff.items.filter((it) => isVisible(it.repo))
    : null;

  // Queued by hand: no filter applies, and the search result does not list them a second time.
  const visibleCaptures = (state.exploreCaptures ?? []).filter(
    (repo) => isVisible(repo) && !signals.analysis.myRepos.has(repo),
  );
  const captured = new Set(visibleCaptures);
  const visibleTrendingGlobal = signals.trending
    ? signals.trending.global.filter((it) => isVisible(it.repo) && !captured.has(it.repo))
    : null;
  const visibleTrendingTailored = signals.trending
    ? signals.trending.tailored.filter((it) => isVisible(it.repo))
    : null;

  const counts: ExploreWorkspace["counts"] = {
    consensus: consensusCount,
    gems: gemCount,
    forYou: visibleForYou ? Math.min(visibleForYou.length, MAX_FOR_YOU_ROWS) : null,
    trending:
      visibleCaptures.length +
      (visibleTrendingGlobal
        ? visibleTrendingGlobal.length
        : signals.trendingGlobalCandidates.filter((it) => isVisible(it) && !captured.has(it)).length),
    trendingTailored: visibleTrendingTailored ? visibleTrendingTailored.length : 0,
  };

  const toConsensusRow = (it: ConsensusItem): UnifiedRow | null => {
    const repo = state.repos[it.repo];
    if (!repo) return null;
    return {
      repoFullName: it.repo,
      repo,
      summary: activeSummaries[it.repo] ?? activeBriefs[it.repo]?.oneLiner ?? null,
      hasBrief: Boolean(activeBriefs[it.repo]),
      kind: "consensus",
      starredBy: it.starred,
      detail: { score: it.score, firstAt: it.firstAt, lastAt: it.lastAt },
      emphasis: it.logins.length >= 3 ? "strong" : "normal",
    };
  };

  const toGemRow = (g: GemItem): UnifiedRow | null => {
    const repo = state.repos[g.repo];
    if (!repo) return null;
    return {
      repoFullName: g.repo,
      repo,
      summary: activeSummaries[g.repo] ?? activeBriefs[g.repo]?.oneLiner ?? null,
      hasBrief: Boolean(activeBriefs[g.repo]),
      kind: "gems",
      starredBy: [{ login: g.login, starredAt: g.starredAt }],
      starsWhenSeen: g.starsWhenSeen,
      detail: {
        weight:
          state.config.tastemakers.find(
            (tm) => tm.login.toLowerCase() === g.login.toLowerCase(),
          )?.weight ?? 1,
        // computeGems falls back to 10 stars when no minimum is configured.
        minStars: state.config.gems.minStars ?? 10,
        maxStars: signals.gemMaxStars,
        excluded: (["curated", "personal", "impractical"] as const).filter(
          (kind) =>
            ({
              curated: state.config.gems.excludeCuratedLists,
              personal: state.config.gems.excludePersonal,
              impractical: state.config.gems.excludeImpractical,
            })[kind] ?? true,
        ),
      },
      emphasis: "gem",
    };
  };

  const toTasteRow = (ti: TasteItem): UnifiedRow | null => {
    const repo = state.repos[ti.repo];
    if (!repo) return null;
    const starredBy = ti.logins.slice(0, 3).map((login) => ({
      login,
      starredAt: ti.latestStarredAt,
    }));
    return {
      repoFullName: ti.repo,
      repo,
      summary: activeSummaries[ti.repo] ?? activeBriefs[ti.repo]?.oneLiner ?? null,
      hasBrief: Boolean(activeBriefs[ti.repo]),
      kind: "for_you",
      starredBy,
      matchedTopics: ti.matchedTopics,
      because: ti.because,
      memoryBoost: ti.memoryBoost,
      detail: { matchKind: ti.matchKind },
      emphasis: "normal",
    };
  };

  const toTrendingRow = (trItem: TrendingItem): UnifiedRow | null => {
    const repo = state.repos[trItem.repo];
    if (!repo) return null;
    const isTailored = trItem.scope === "tailored";
    return {
      repoFullName: trItem.repo,
      repo,
      summary: activeSummaries[trItem.repo] ?? activeBriefs[trItem.repo]?.oneLiner ?? null,
      hasBrief: Boolean(activeBriefs[trItem.repo]),
      kind: "trending",
      starredBy: [],
      starsPerDay: trItem.starsPerDay,
      ageDays: trItem.ageDays,
      matchedTopics: isTailored ? trItem.matchedTopics : undefined,
      because: isTailored ? trItem.because : undefined,
      memoryBoost: isTailored ? trItem.memoryBoost : undefined,
      detail: { scope: trItem.scope },
      emphasis: "normal",
    };
  };

  const toCapturedRow = (name: string): UnifiedRow => ({
    repoFullName: name,
    repo: state.repos[name],
    summary: activeSummaries[name] ?? activeBriefs[name]?.oneLiner ?? null,
    hasBrief: Boolean(activeBriefs[name]),
    kind: "trending",
    starredBy: [],
    detail: { captured: true },
    emphasis: "normal",
  });

  let activeRows: UnifiedRow[] = [];
  if (activeSubTab === "consensus") {
    activeRows = (visibleConsensus ?? [])
      .map(toConsensusRow)
      .filter((x): x is UnifiedRow => Boolean(x));
  } else if (activeSubTab === "gems") {
    activeRows = (visibleGems ?? []).map(toGemRow).filter((x): x is UnifiedRow => Boolean(x));
  } else if (activeSubTab === "for_you") {
    activeRows = (visibleForYou ?? [])
      .slice(0, MAX_FOR_YOU_ROWS)
      .map(toTasteRow)
      .filter((x): x is UnifiedRow => Boolean(x));
  } else if (activeSubTab === "trending") {
    const source =
      trendingScope === "global"
        ? (visibleTrendingGlobal ?? [])
        : (visibleTrendingTailored ?? []);
    activeRows = [
      ...(trendingScope === "global" ? visibleCaptures.map(toCapturedRow) : []),
      ...source.map(toTrendingRow).filter((x): x is UnifiedRow => Boolean(x)),
    ];
  }

  return {
    activeRows,
    counts,
    myRepos: signals.analysis.myRepos,
    keptRepos,
    affinities: signals.tasteDiff?.affinities ?? [],
  };
}

/** Sidebar badge numbers, derived from the same shared workspace as Explore. */
export function selectNavCounts(
  workspace: ExploreWorkspace,
  state: AsterismState,
): { explore: number; saved: number; people: number } {
  return {
    explore: workspace.counts.consensus + workspace.counts.gems,
    // The same number as the "All stars" tab of the Library this badge leads to.
    saved: countUnifiedStarLibrary(state),
    people: state.config.tastemakers.length,
  };
}
