/**
 * Offline replay evaluation of the recommendation ranking. Pure functions: the
 * same fixture always yields the same report.
 */
import { computeTasteDiff } from "../signals.ts";
import type { Repo, StarEvent, TasteMemory, Tastemaker } from "../types.ts";

export interface RankingFixture {
  me: string;
  events: StarEvent[];
  tastemakers: Tastemaker[];
  repos: Record<string, Repo>;
  keptRepos?: Set<string>;
  signalTimestamps?: Record<string, string>;
  tasteMemory?: TasteMemory;
  now: Date;
  /** Graded relevance per candidate (0 = irrelevant; unlisted repos count as 0). */
  relevance: Record<string, number>;
  /** Candidates that must never be recommended. */
  noiseRepos: string[];
  /** Candidates matching the user's current interest. */
  recentInterestRepos: string[];
  /** Candidates matching an interest the user has moved away from. */
  staleInterestRepos: string[];
  /** A user with no star history: only keeps and/or preferences. */
  coldStart: {
    keptRepos?: Set<string>;
    tasteMemory?: TasteMemory;
    expectedRepos: string[];
  };
}

export interface RankingReport {
  ndcgAt10: number;
  /** Shannon entropy (bits) of repo owners in the top 10. */
  ownerEntropy: number;
  /** Share of noise repos that appear anywhere in the ranking. */
  noiseLeakRate: number;
  /**
   * Mean position discount of recent-interest candidates minus that of stale
   * ones, in [-1, 1]; unranked candidates count 0. Positive = recent ranks higher.
   */
  recencyLift: number;
  /** Share of expected cold-start repos found in the top 10. */
  coldStartRecall: number;
}

function discount(index: number): number {
  return 1 / Math.log2(index + 2);
}

export function computeNdcgAtK(
  rankedIds: readonly string[],
  relevanceGrades: Record<string, number>,
  k = 10,
): number {
  const gain = (grade: number) => Math.pow(2, Math.max(0, grade)) - 1;
  const dcg = (grades: number[]) =>
    grades.slice(0, k).reduce((sum, grade, i) => sum + gain(grade) * discount(i), 0);

  const ideal = dcg(Object.values(relevanceGrades).sort((a, b) => b - a));
  if (ideal === 0) return 0;
  // A repeated id earns its gain only once.
  const actual = dcg(Array.from(new Set(rankedIds), (id) => relevanceGrades[id] ?? 0));
  return actual / ideal;
}

export function computeOwnerDiversityEntropy(
  rankedRepos: ReadonlyArray<string | { repo: string }>,
  k = 10,
): number {
  const top = rankedRepos.slice(0, k);
  const counts = new Map<string, number>();
  for (const entry of top) {
    const name = typeof entry === "string" ? entry : entry.repo;
    const owner = (name.split("/", 2)[0] ?? "").toLowerCase();
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / top.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function meanDiscount(ranked: string[], group: string[]): number {
  if (group.length === 0) return 0;
  const total = group.reduce((sum, repo) => {
    const index = ranked.indexOf(repo);
    return index < 0 ? sum : sum + discount(index);
  }, 0);
  return total / group.length;
}

export function evaluateRankingSuite(fixture: RankingFixture): RankingReport {
  const rank = (
    events: StarEvent[],
    keptRepos: Set<string> | undefined,
    tasteMemory: TasteMemory | undefined,
  ): string[] =>
    computeTasteDiff(events, fixture.me, fixture.tastemakers, {
      repos: fixture.repos,
      keptRepos,
      signalTimestamps: fixture.signalTimestamps,
      tasteMemory,
      now: fixture.now,
    }).items.map((item) => item.repo);

  const ranked = rank(fixture.events, fixture.keptRepos, fixture.tasteMemory);
  const rankedSet = new Set(ranked);
  const leaked = fixture.noiseRepos.filter((repo) => rankedSet.has(repo)).length;

  const me = fixture.me.toLowerCase();
  const cold = new Set(
    rank(
      fixture.events.filter((ev) => ev.login.toLowerCase() !== me),
      fixture.coldStart.keptRepos,
      fixture.coldStart.tasteMemory,
    ).slice(0, 10),
  );
  const expected = fixture.coldStart.expectedRepos;

  return {
    ndcgAt10: computeNdcgAtK(ranked, fixture.relevance, 10),
    ownerEntropy: computeOwnerDiversityEntropy(ranked, 10),
    noiseLeakRate: fixture.noiseRepos.length > 0 ? leaked / fixture.noiseRepos.length : 0,
    recencyLift:
      meanDiscount(ranked, fixture.recentInterestRepos) -
      meanDiscount(ranked, fixture.staleInterestRepos),
    coldStartRecall:
      expected.length > 0 ? expected.filter((repo) => cold.has(repo)).length / expected.length : 0,
  };
}
