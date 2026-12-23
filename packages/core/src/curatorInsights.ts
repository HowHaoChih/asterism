/**
 * Curator insights: who among the tracked curators spots projects early, whose stars the user
 * actually keeps, and which curators mostly repeat each other.
 *
 * Pure functions over plain data. The reference time is an input, so equal input always gives
 * equal output. Logins and repository names are matched case-insensitively, repeated events for
 * one curator and repository count once, and events from untracked accounts are ignored. All
 * lookups go through `Map`, so names such as `__proto__` are ordinary data.
 */
import type { Decision, Repo, StarEvent, Tastemaker } from "./types.ts";

export interface CuratorInsightsInput {
  /** The tracked curators. Repeated logins count once; the first spelling is displayed. */
  tastemakers: readonly Pick<Tastemaker, "login">[];
  events: readonly StarEvent[];
  decisions?: Readonly<Record<string, Decision>>;
  /** Repository metadata; only the diversity figures need it. */
  repos?: Readonly<Record<string, Repo>>;
  /** The user's own login, which never counts as a curator even when it is tracked. */
  me?: string;
  /** Reference time. An invalid value falls back to the newest usable event. */
  now: Date | number;
}

export type CuratorActivityState = "active" | "cooling" | "dormant";

export interface CuratorScorecard {
  login: string;
  /** Distinct repositories this curator starred. */
  totalStars: number;

  /** Repositories with a known star date from this curator and at least one other. */
  consensusCount: number;
  /** Consensus repositories this curator starred on an earlier UTC day than everyone else. */
  firstMoverCount: number;
  /** Consensus repositories where this curator shares the earliest UTC day with others. */
  tiedFirstCount: number;
  /**
   * Median, over consensus repositories, of how many UTC days this curator was ahead of the
   * median of the other curators. Negative means later; null without consensus repositories.
   */
  medianLeadDays: number | null;
  /**
   * 0-100. 50 is neither early nor late, and few samples stay close to 50.
   * 0 when there is no consensus repository to judge by.
   */
  scoutScore: number;

  /** Starred repositories the user kept. */
  keepCount: number;
  /** Starred repositories the user skipped. */
  dismissCount: number;
  /** Starred repositories without a decision. */
  pendingCount: number;
  /** Keep rate (0-1) smoothed toward 0.5, so 1/1 ranks below 18/20. Null before any decision. */
  keepRate: number | null;
  /** Unsmoothed `keepCount / (keepCount + dismissCount)`. Null before any decision. */
  rawKeepRate: number | null;
  /** Repositories no other tracked curator starred. */
  uniqueGemCount: number;

  activityState: CuratorActivityState;
  /** Whole days since the newest star; null when no star has a usable date. */
  daysSinceLastStar: number | null;
  /** Distinct repositories starred in the last 30 days. */
  recent30dStars: number;
}

export interface CuratorOverlapPair {
  /** `loginA` sorts before `loginB`, whatever the input order. */
  loginA: string;
  loginB: string;
  overlapCount: number;
  /** Shared repositories divided by the union of both curators. */
  jaccard: number;
  /** Share of A's repositories that B also starred. */
  containmentAInB: number;
  /** Share of B's repositories that A also starred. */
  containmentBInA: number;
  /** Following both adds little: they are near-equal, or one is almost inside the other. */
  redundantCandidate: boolean;
}

export interface CuratorOverlapOptions {
  /** Drop pairs sharing fewer repositories. Default 3, at least 1. */
  minSharedRepos?: number;
  /** Drop pairs below this Jaccard index. Default 0, which keeps small-inside-large pairs. */
  minJaccard?: number;
}

export interface CuratorCoverage {
  /** Distinct repositories starred by at least one curator. */
  repoCount: number;
  /** Of those, repositories starred by two or more curators. */
  sharedRepoCount: number;
  /** Of those, repositories starred by exactly one curator. */
  soloRepoCount: number;
  languageCount: number;
  topicCount: number;
}

/**
 * Shannon entropy over the covered repositories, divided by its maximum for the number of
 * categories present: 100 is an even spread, 0 is a single category or no metadata.
 */
export interface CuratorDiversity {
  language: number;
  topic: number;
  /** Mean of the two, or the only one that has metadata. */
  overall: number;
}

export interface CuratorPortfolioSummary {
  curatorCount: number;
  activityCounts: Record<CuratorActivityState, number>;
  /** Up to 5 curators who are earlier than neutral (score above 50), best first. */
  topScouts: CuratorScorecard[];
  /** Up to 5 curators with at least one kept repository, best smoothed keep rate first. */
  topKeepRate: CuratorScorecard[];
  /** Up to 5 curators with at least one exclusive repository, most first. */
  mostUnique: CuratorScorecard[];
  /** Every dormant curator, longest silence first; those without a usable date come last. */
  dormantCurators: CuratorScorecard[];
  /** Every redundant candidate pair, most similar first. */
  redundantPairs: CuratorOverlapPair[];
  coverage: CuratorCoverage;
  diversity: CuratorDiversity;
}

/** A newest star at most this many days old means "active". */
export const CURATOR_ACTIVE_DAYS = 30;
/** A newest star at most this many days old means "cooling"; anything older is "dormant". */
export const CURATOR_COOLING_DAYS = 90;

const MS_PER_DAY = 86_400_000;
/** GitHub opened in 2008; earlier dates are placeholders or corrupt. */
const EARLIEST_STAR_MS = Date.UTC(2008, 0, 1);
/** Dates further ahead of `now` than this are corrupt rather than clock skew. */
const MAX_CLOCK_SKEW_MS = MS_PER_DAY;

/** The keep rate starts from 2 imaginary keeps and 2 imaginary skips. */
const KEEP_PRIOR_MEAN = 0.5;
const KEEP_PRIOR_STRENGTH = 4;

/** The scout score starts from this many imaginary neutral repositories. */
const SCOUT_PRIOR_STRENGTH = 5;
/** Share of the scout score from the order of arrival; the rest is the size of the lead. */
const SCOUT_RANK_WEIGHT = 0.6;
/** A lead of this many days earns half of the possible lead credit. */
const SCOUT_LEAD_HALF_DAYS = 14;
const NEUTRAL_SCOUT_SCORE = 50;

const DEFAULT_MIN_SHARED_REPOS = 3;
const REDUNDANT_MIN_SHARED = 5;
const REDUNDANT_JACCARD = 0.6;
const REDUNDANT_CONTAINMENT = 0.8;

const TOP_LIST_SIZE = 5;

/* -------------------------------------------------------------------------- */
/* Shared index                                                                */
/* -------------------------------------------------------------------------- */

/** One curator's stars on one repository, merged over repeated events. */
interface Star {
  curator: number;
  repo: number;
  /** Earliest and latest usable date in epoch ms; NaN when there is none. */
  firstMs: number;
  lastMs: number;
}

interface CuratorIndex {
  now: number;
  logins: string[];
  curatorByKey: Map<string, number>;
  /** Curator -> repository -> star. */
  starsByCurator: Array<Map<number, Star>>;
  /** Lowercased `owner/name` per repository number. */
  repoKeys: string[];
  starsByRepo: Star[][];
}

function keyOf(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** Code-unit order: independent of the machine's locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareLogins(a: string, b: string): number {
  return compareText(keyOf(a), keyOf(b));
}

function buildIndex(input: CuratorInsightsInput): CuratorIndex {
  const me = keyOf(input.me);
  const logins: string[] = [];
  const curatorByKey = new Map<string, number>();
  const starsByCurator: Array<Map<number, Star>> = [];
  for (const tastemaker of input.tastemakers) {
    const key = keyOf(tastemaker?.login);
    if (!key || key === me || curatorByKey.has(key)) continue;
    curatorByKey.set(key, logins.length);
    logins.push(tastemaker.login.trim());
    starsByCurator.push(new Map());
  }

  const requestedNow = Number(input.now);
  const hasNow = Number.isFinite(requestedNow);
  const latestAllowed = hasNow ? requestedNow + MAX_CLOCK_SKEW_MS : Infinity;
  let newest = 0;

  const repoByKey = new Map<string, number>();
  const repoKeys: string[] = [];
  const starsByRepo: Star[][] = [];
  for (const event of input.events) {
    const curator = curatorByKey.get(keyOf(event?.login));
    if (curator === undefined) continue;
    const repoKey = keyOf(event.repo);
    if (!repoKey) continue;

    let repo = repoByKey.get(repoKey);
    if (repo === undefined) {
      repo = repoKeys.length;
      repoByKey.set(repoKey, repo);
      repoKeys.push(repoKey);
      starsByRepo.push([]);
    }

    let star = starsByCurator[curator]!.get(repo);
    if (!star) {
      star = { curator, repo, firstMs: NaN, lastMs: NaN };
      starsByCurator[curator]!.set(repo, star);
      starsByRepo[repo]!.push(star);
    }

    const ms = typeof event.starredAt === "string" ? Date.parse(event.starredAt) : NaN;
    if (!(ms >= EARLIEST_STAR_MS && ms <= latestAllowed)) continue;
    // Negated so that the first usable date replaces NaN.
    if (!(star.firstMs <= ms)) star.firstMs = ms;
    if (!(star.lastMs >= ms)) star.lastMs = ms;
    if (ms > newest) newest = ms;
  }

  return {
    now: hasNow ? requestedNow : newest,
    logins,
    curatorByKey,
    starsByCurator,
    repoKeys,
    starsByRepo,
  };
}

/* -------------------------------------------------------------------------- */
/* Scorecards                                                                  */
/* -------------------------------------------------------------------------- */

interface ScoutTally {
  leads: number[];
  /** Sum of the per-repository credit, each 0-1 with 0.5 neutral. */
  credit: number;
  first: number;
  tiedFirst: number;
}

function median(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Median of a sorted list of at least two values with the value at `skip` left out. */
function medianWithout(sorted: readonly number[], skip: number): number {
  const at = (i: number) => sorted[i < skip ? i : i + 1]!;
  const count = sorted.length - 1;
  const mid = count >> 1;
  return count % 2 === 1 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

function tallyScouting(index: CuratorIndex): ScoutTally[] {
  const tallies = index.logins.map((): ScoutTally => ({
    leads: [],
    credit: 0,
    first: 0,
    tiedFirst: 0,
  }));

  for (const stars of index.starsByRepo) {
    if (stars.length < 2) continue;
    const dated = stars
      .filter((star) => !Number.isNaN(star.firstMs))
      .map((star) => ({ curator: star.curator, day: Math.floor(star.firstMs / MS_PER_DAY) }))
      .sort((a, b) => a.day - b.day);
    if (dated.length < 2) continue;

    const days = dated.map((entry) => entry.day);
    const others = days.length - 1;
    // Walk over groups of curators who starred on the same day.
    for (let start = 0; start < days.length; ) {
      let end = start + 1;
      while (end < days.length && days[end] === days[start]) end++;
      const tied = end - start - 1;
      const later = days.length - end;
      const rank = (later + tied / 2) / others;

      for (let i = start; i < end; i++) {
        const tally = tallies[dated[i]!.curator]!;
        const lead = medianWithout(days, i) - days[i]!;
        const leadCredit = 0.5 + (0.5 * lead) / (Math.abs(lead) + SCOUT_LEAD_HALF_DAYS);
        tally.leads.push(lead);
        tally.credit += SCOUT_RANK_WEIGHT * rank + (1 - SCOUT_RANK_WEIGHT) * leadCredit;
        if (start === 0) {
          if (tied === 0) tally.first++;
          else tally.tiedFirst++;
        }
      }
      start = end;
    }
  }
  return tallies;
}

function scoutScoreOf(tally: ScoutTally): number {
  const samples = tally.leads.length;
  if (samples === 0) return 0;
  const mean =
    (tally.credit + SCOUT_PRIOR_STRENGTH * (NEUTRAL_SCOUT_SCORE / 100)) /
    (samples + SCOUT_PRIOR_STRENGTH);
  return Math.round(mean * 1000) / 10;
}

function indexDecisions(
  decisions: CuratorInsightsInput["decisions"],
): Map<string, Decision["decision"]> {
  const result = new Map<string, Decision["decision"]>();
  for (const [key, decision] of Object.entries(decisions ?? {})) {
    if (decision) result.set(keyOf(decision.repo) || keyOf(key), decision.decision);
  }
  return result;
}

function activityStateOf(daysSinceLastStar: number | null): CuratorActivityState {
  if (daysSinceLastStar === null || daysSinceLastStar > CURATOR_COOLING_DAYS) return "dormant";
  return daysSinceLastStar > CURATOR_ACTIVE_DAYS ? "cooling" : "active";
}

function buildScorecards(index: CuratorIndex, input: CuratorInsightsInput): CuratorScorecard[] {
  const decisionByRepo = indexDecisions(input.decisions);
  const decisions = index.repoKeys.map((key) => decisionByRepo.get(key));
  const tallies = tallyScouting(index);

  return index.logins.map((login, curator) => {
    const stars = index.starsByCurator[curator]!;
    let keepCount = 0;
    let dismissCount = 0;
    let uniqueGemCount = 0;
    let recent30dStars = 0;
    let daysSinceLastStar: number | null = null;
    for (const star of stars.values()) {
      const decision = decisions[star.repo];
      if (decision === "keep") keepCount++;
      else if (decision === "skip") dismissCount++;
      if (index.starsByRepo[star.repo]!.length === 1) uniqueGemCount++;
      if (!Number.isNaN(star.lastMs)) {
        const age = Math.max(0, Math.floor((index.now - star.lastMs) / MS_PER_DAY));
        if (age <= CURATOR_ACTIVE_DAYS) recent30dStars++;
        if (daysSinceLastStar === null || age < daysSinceLastStar) daysSinceLastStar = age;
      }
    }

    const tally = tallies[curator]!;
    const decided = keepCount + dismissCount;
    return {
      login,
      totalStars: stars.size,
      consensusCount: tally.leads.length,
      firstMoverCount: tally.first,
      tiedFirstCount: tally.tiedFirst,
      medianLeadDays: median(tally.leads.sort((a, b) => a - b)),
      scoutScore: scoutScoreOf(tally),
      keepCount,
      dismissCount,
      pendingCount: stars.size - decided,
      keepRate:
        decided > 0
          ? (keepCount + KEEP_PRIOR_MEAN * KEEP_PRIOR_STRENGTH) / (decided + KEEP_PRIOR_STRENGTH)
          : null,
      rawKeepRate: decided > 0 ? keepCount / decided : null,
      uniqueGemCount,
      activityState: activityStateOf(daysSinceLastStar),
      daysSinceLastStar,
      recent30dStars,
    };
  });
}

function emptyScorecard(login: string): CuratorScorecard {
  return {
    login,
    totalStars: 0,
    consensusCount: 0,
    firstMoverCount: 0,
    tiedFirstCount: 0,
    medianLeadDays: null,
    scoutScore: 0,
    keepCount: 0,
    dismissCount: 0,
    pendingCount: 0,
    keepRate: null,
    rawKeepRate: null,
    uniqueGemCount: 0,
    activityState: "dormant",
    daysSinceLastStar: null,
    recent30dStars: 0,
  };
}

/** One scorecard per tracked curator, in the order they are tracked. */
export function computeAllCuratorScorecards(input: CuratorInsightsInput): CuratorScorecard[] {
  return buildScorecards(buildIndex(input), input);
}

/**
 * The scorecard of one curator; an untracked login gets an empty one. Each call reads every
 * event, so use `computeAllCuratorScorecards` when several curators are needed.
 */
export function computeCuratorScorecard(
  login: string,
  input: CuratorInsightsInput,
): CuratorScorecard {
  const index = buildIndex(input);
  const curator = index.curatorByKey.get(keyOf(login));
  return curator === undefined ? emptyScorecard(login) : buildScorecards(index, input)[curator]!;
}

/* -------------------------------------------------------------------------- */
/* Overlap                                                                     */
/* -------------------------------------------------------------------------- */

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function findOverlapPairs(
  index: CuratorIndex,
  options: CuratorOverlapOptions = {},
): CuratorOverlapPair[] {
  const minShared = Math.max(1, finiteOr(options.minSharedRepos, DEFAULT_MIN_SHARED_REPOS));
  const minJaccard = finiteOr(options.minJaccard, 0);
  const pairs: CuratorOverlapPair[] = [];
  const shared = new Uint32Array(index.logins.length);

  for (let first = 0; first < index.logins.length; first++) {
    shared.fill(0);
    for (const repo of index.starsByCurator[first]!.keys()) {
      for (const star of index.starsByRepo[repo]!) shared[star.curator]!++;
    }
    for (let second = first + 1; second < index.logins.length; second++) {
      const overlapCount = shared[second]!;
      if (overlapCount < minShared) continue;
      const inOrder = compareLogins(index.logins[first]!, index.logins[second]!) < 0;
      const a = inOrder ? first : second;
      const b = inOrder ? second : first;
      const sizeA = index.starsByCurator[a]!.size;
      const sizeB = index.starsByCurator[b]!.size;
      const jaccard = overlapCount / (sizeA + sizeB - overlapCount);
      if (jaccard < minJaccard) continue;
      const containmentAInB = overlapCount / sizeA;
      const containmentBInA = overlapCount / sizeB;
      pairs.push({
        loginA: index.logins[a]!,
        loginB: index.logins[b]!,
        overlapCount,
        jaccard,
        containmentAInB,
        containmentBInA,
        redundantCandidate:
          overlapCount >= REDUNDANT_MIN_SHARED &&
          (jaccard >= REDUNDANT_JACCARD ||
            Math.max(containmentAInB, containmentBInA) >= REDUNDANT_CONTAINMENT),
      });
    }
  }

  return pairs.sort(
    (x, y) =>
      y.jaccard - x.jaccard ||
      y.overlapCount - x.overlapCount ||
      compareLogins(x.loginA, y.loginA) ||
      compareLogins(x.loginB, y.loginB),
  );
}

/** Pairs of curators who starred the same repositories, highest Jaccard index first. */
export function detectCuratorOverlapPairs(
  input: CuratorInsightsInput,
  options?: CuratorOverlapOptions,
): CuratorOverlapPair[] {
  return findOverlapPairs(buildIndex(input), options);
}

/* -------------------------------------------------------------------------- */
/* Portfolio                                                                   */
/* -------------------------------------------------------------------------- */

function normalizedEntropy(counts: ReadonlyMap<string, number>): number {
  if (counts.size < 2) return 0;
  let total = 0;
  for (const count of counts.values()) total += count;
  let entropy = 0;
  for (const count of counts.values()) {
    const share = count / total;
    entropy -= share * Math.log(share);
  }
  return Math.min(100, Math.round((entropy / Math.log(counts.size)) * 1000) / 10);
}

function measureBreadth(
  index: CuratorIndex,
  repos: CuratorInsightsInput["repos"],
): { coverage: CuratorCoverage; diversity: CuratorDiversity } {
  const metadata = new Map<string, Repo>();
  for (const [key, repo] of Object.entries(repos ?? {})) {
    if (repo) metadata.set(keyOf(repo.fullName) || keyOf(key), repo);
  }

  const languages = new Map<string, number>();
  const topics = new Map<string, number>();
  const add = (counts: Map<string, number>, name: string) => {
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  };
  for (const key of index.repoKeys) {
    const repo = metadata.get(key);
    if (!repo) continue;
    add(languages, keyOf(repo.language));
    if (Array.isArray(repo.topics)) {
      for (const topic of new Set(repo.topics.map(keyOf))) add(topics, topic);
    }
  }

  const language = normalizedEntropy(languages);
  const topic = normalizedEntropy(topics);
  const known = [...(languages.size > 0 ? [language] : []), ...(topics.size > 0 ? [topic] : [])];
  const overall =
    known.length > 0 ? Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 10) / 10 : 0;

  const repoCount = index.repoKeys.length;
  const sharedRepoCount = index.starsByRepo.filter((stars) => stars.length > 1).length;
  return {
    coverage: {
      repoCount,
      sharedRepoCount,
      soloRepoCount: repoCount - sharedRepoCount,
      languageCount: languages.size,
      topicCount: topics.size,
    },
    diversity: { language, topic, overall },
  };
}

/** The health of the whole tracked list: who stands out, who is silent, who is redundant. */
export function buildCuratorPortfolioSummary(input: CuratorInsightsInput): CuratorPortfolioSummary {
  const index = buildIndex(input);
  const scorecards = buildScorecards(index, input);

  const activityCounts: Record<CuratorActivityState, number> = { active: 0, cooling: 0, dormant: 0 };
  for (const card of scorecards) activityCounts[card.activityState]++;

  const ranked = (
    include: (card: CuratorScorecard) => boolean,
    compare: (a: CuratorScorecard, b: CuratorScorecard) => number,
  ) =>
    scorecards
      .filter(include)
      .sort((a, b) => compare(a, b) || compareLogins(a.login, b.login));

  return {
    curatorCount: scorecards.length,
    activityCounts,
    topScouts: ranked(
      (card) => card.scoutScore > NEUTRAL_SCOUT_SCORE,
      (a, b) => b.scoutScore - a.scoutScore || b.firstMoverCount - a.firstMoverCount,
    ).slice(0, TOP_LIST_SIZE),
    topKeepRate: ranked(
      (card) => card.keepCount > 0,
      (a, b) => (b.keepRate ?? 0) - (a.keepRate ?? 0) || b.keepCount - a.keepCount,
    ).slice(0, TOP_LIST_SIZE),
    mostUnique: ranked(
      (card) => card.uniqueGemCount > 0,
      (a, b) => b.uniqueGemCount - a.uniqueGemCount,
    ).slice(0, TOP_LIST_SIZE),
    dormantCurators: ranked(
      (card) => card.activityState === "dormant",
      (a, b) => (b.daysSinceLastStar ?? -1) - (a.daysSinceLastStar ?? -1),
    ),
    redundantPairs: findOverlapPairs(index).filter((pair) => pair.redundantCandidate),
    ...measureBreadth(index, input.repos),
  };
}
