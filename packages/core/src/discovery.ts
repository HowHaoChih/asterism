import { GitHubApiError, type GitHubClient, type GitHubUserSummary } from "./github.ts";
import { daysAgoIso, isCuratedListRepo } from "./signals.ts";
import type {
  Decision,
  DiscoveryMetadata,
  DiscoveryProgress,
  DiscoveryReason,
  DiscoverySourceKind,
  Repo,
  StarEvent,
  SuggestedPerson,
  Tastemaker,
} from "./types.ts";

export const KNOWN_BOT_LOGINS: ReadonlySet<string> = new Set([
  "dependabot",
  "dependabot-preview",
  "renovate",
  "renovate-bot",
  "github-actions",
  "codecov",
  "codecov-commenter",
  "snyk-bot",
  "greenkeeper",
  "greenkeeperio-bot",
  "allcontributors",
  "pre-commit-ci",
  "mergify",
  "imgbot",
  "depfu",
  "netlify",
  "vercel",
  "coderabbitai",
  "copilot-swe-agent",
  "semantic-release-bot",
  "stale",
  "ghost",
]);

/**
 * Deterministic bot & non-human GitHub account detector.
 * Excludes GitHub Bots/Organizations, `[bot]` suffixes, `-bot`/`_bot` endings, and known automation accounts,
 * without false-positives on ordinary handles such as `talbot` or `robot`.
 */
export function isBotAccount(login: string, accountType?: string): boolean {
  const trimmed = login.trim();
  if (!trimmed) return true;
  if (accountType && accountType.toLowerCase() !== "user") {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (lower.endsWith("[bot]")) return true;
  if (KNOWN_BOT_LOGINS.has(lower)) return true;
  if (/(?:^|[-_])bot$/i.test(lower)) return true;
  return false;
}

/** Accepts legacy trailing hyphens and the underscore of enterprise managed users. */
const LOGIN_RE = /^[a-z0-9][a-z0-9_-]{0,38}$/i;

/** Lowercased, trimmed login; "" for anything that is not a string. */
function loginKeyOf(login: unknown): string {
  return typeof login === "string" ? login.trim().toLowerCase() : "";
}

function hasEventKeys(ev: StarEvent | null | undefined): ev is StarEvent {
  return typeof ev?.login === "string" && typeof ev.repo === "string";
}

function keptDecisions(decisions: Record<string, Decision>): Decision[] {
  return Object.values(decisions).filter(
    (d) => d?.decision === "keep" && typeof d.repo === "string",
  );
}

/** Missing, zero and non-finite weights count as 1; the bound keeps weighted sums finite. */
function tastemakerWeight(tm: Tastemaker): number {
  return Number.isFinite(tm.weight) ? Math.min(tm.weight || 1, 1_000_000) : 1;
}

/** True for a parsable date at or after `sinceIso`. */
function isStarredSince(starredAt: string, sinceIso: string): boolean {
  return starredAt >= sinceIso && Number.isFinite(Date.parse(starredAt));
}

export interface DiscoveryBudget {
  /** Maximum uncached GitHub API requests this run may consume */
  maxRequests: number;
  /** Stop issuing requests once client.remaining drops to or below this reserve */
  minRemainingReserve: number;
  /** Max tastemakers with a usable following list to sample for 2-hop following */
  maxTastemakers: number;
  /** Pages of /following per tastemaker */
  tastemakerFollowingPages: number;
  /** Pages of the user's own /following */
  userFollowingPages: number;
  /** Max repos to sample for co-starrers */
  maxSampledRepos: number;
  /** Stargazers fetched per sampled repo */
  stargazersPerRepo: number;
  /** Max top candidates to enrich with /users/{login} profile metadata */
  maxProfileEnrichments: number;
  /** Maximum ranked suggestions returned */
  maxResults: number;
  /** Top candidates whose recent starring activity is verified via /users/{login}/starred */
  maxActivityChecks: number;
}

export function resolveDiscoveryBudget(opts: {
  hasAuth?: boolean;
  remaining?: number | null;
  overrides?: Partial<DiscoveryBudget>;
} = {}): DiscoveryBudget {
  const hasAuth = Boolean(opts.hasAuth);
  const base: DiscoveryBudget = hasAuth
    ? {
        maxRequests: 42,
        minRemainingReserve: 25,
        maxTastemakers: 22,
        tastemakerFollowingPages: 1,
        userFollowingPages: 10,
        maxSampledRepos: 4,
        stargazersPerRepo: 50,
        maxProfileEnrichments: 2,
        maxResults: 30,
        maxActivityChecks: 11,
      }
    : {
        maxRequests: 8,
        minRemainingReserve: 5,
        maxTastemakers: 4,
        tastemakerFollowingPages: 1,
        userFollowingPages: 3,
        maxSampledRepos: 1,
        stargazersPerRepo: 30,
        maxProfileEnrichments: 0,
        maxResults: 20,
        maxActivityChecks: 4,
      };

  const merged: DiscoveryBudget = {
    ...base,
    ...(opts.overrides ?? {}),
  };

  // Further tighten budget when we already know remaining quota is low
  if (typeof opts.remaining === "number" && Number.isFinite(opts.remaining)) {
    const usable = Math.max(0, opts.remaining - merged.minRemainingReserve);
    if (usable < merged.maxRequests) {
      merged.maxRequests = usable;
      if (usable <= 4) {
        merged.maxProfileEnrichments = 0;
        merged.maxSampledRepos = Math.min(merged.maxSampledRepos, usable >= 3 ? 1 : 0);
        merged.maxTastemakers = Math.min(merged.maxTastemakers, Math.max(1, usable - 1));
      } else if (usable <= 10) {
        merged.maxProfileEnrichments = 0;
        merged.maxSampledRepos = Math.min(merged.maxSampledRepos, 1);
        merged.maxTastemakers = Math.min(merged.maxTastemakers, 5);
      }
    }
  }

  return merged;
}

/**
 * Deterministically picks the highest-signal tastemakers to expand for 2-hop following.
 * Priority: higher weight -> more synced local star events -> alphabetical login.
 */
export function selectSeedTastemakers(
  tastemakers: Tastemaker[],
  events: StarEvent[],
  limit: number,
): Tastemaker[] {
  if (limit <= 0 || tastemakers.length === 0) return [];
  const reposByLogin = new Map<string, Set<string>>();
  for (const ev of events) {
    if (!hasEventKeys(ev)) continue;
    const key = loginKeyOf(ev.login);
    let seenRepos = reposByLogin.get(key);
    if (!seenRepos) reposByLogin.set(key, (seenRepos = new Set()));
    seenRepos.add(ev.repo.toLowerCase());
  }
  const seen = new Set<string>();
  const unique: Tastemaker[] = [];
  for (const tm of tastemakers) {
    const key = loginKeyOf(tm.login);
    if (!LOGIN_RE.test(key) || isBotAccount(key) || seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...tm, login: tm.login.trim() });
  }
  unique.sort((a, b) => {
    const wDiff = tastemakerWeight(b) - tastemakerWeight(a);
    if (wDiff !== 0) return wDiff;
    const cDiff = (reposByLogin.get(loginKeyOf(b.login))?.size ?? 0) -
      (reposByLogin.get(loginKeyOf(a.login))?.size ?? 0);
    if (cDiff !== 0) return cDiff;
    return a.login.toLowerCase().localeCompare(b.login.toLowerCase());
  });
  return unique.slice(0, limit);
}

/**
 * Deterministically selects seed repositories for co-starrer sampling.
 * Prioritizes kept repos, multi-tastemaker consensus repos, and user's own starred repos,
 * favoring moderate-sized repositories where stargazers carry stronger taste signal.
 */
export function selectSeedReposForCostarrers(opts: {
  me: string;
  events: StarEvent[];
  repos: Record<string, Repo>;
  decisions: Record<string, Decision>;
  tastemakerLogins?: ReadonlySet<string>;
  excludeCuratedLists?: boolean;
  limit: number;
}): string[] {
  if (opts.limit <= 0) return [];
  const excludeCurated = opts.excludeCuratedLists ?? true;
  const meLower = opts.me.trim().toLowerCase();

  const candidateScore = new Map<string, number>();
  const tmCountByRepo = new Map<string, Set<string>>();
  const latestStarByRepo = new Map<string, number>();
  const observedStarsByRepo = new Map<string, number>();

  for (const ev of opts.events) {
    if (!hasEventKeys(ev)) continue;
    const r = opts.repos[ev.repo];
    if (r?.archived) continue;
    if (excludeCurated && isCuratedListRepo(ev.repo, r)) continue;
    const login = loginKeyOf(ev.login);
    if (meLower && login === meLower) {
      candidateScore.set(ev.repo, Math.max(candidateScore.get(ev.repo) ?? 0, 2.0));
    } else if (login && (!opts.tastemakerLogins || opts.tastemakerLogins.has(login))) {
      let set = tmCountByRepo.get(ev.repo);
      if (!set) {
        set = new Set<string>();
        tmCountByRepo.set(ev.repo, set);
      }
      set.add(login);
    } else {
      continue;
    }
    const starredAt = Date.parse(ev.starredAt);
    if (Number.isFinite(starredAt)) {
      latestStarByRepo.set(ev.repo, Math.max(latestStarByRepo.get(ev.repo) ?? 0, starredAt));
    }
    if (typeof ev.starsWhenSeen === "number" && Number.isFinite(ev.starsWhenSeen)) {
      observedStarsByRepo.set(ev.repo, Math.max(observedStarsByRepo.get(ev.repo) ?? 0, ev.starsWhenSeen));
    }
  }

  for (const [repoName, voters] of tmCountByRepo.entries()) {
    const curatorScore = voters.size === 1 ? 1 : 2.5 + Math.min(voters.size, 5) * 0.6;
    candidateScore.set(repoName, (candidateScore.get(repoName) ?? 0) + curatorScore);
  }

  const keptList = keptDecisions(opts.decisions).sort(
    (a, b) =>
      (b.decidedAt ?? "").localeCompare(a.decidedAt ?? "") || a.repo.localeCompare(b.repo),
  );

  keptList.forEach((d, idx) => {
    const r = opts.repos[d.repo];
    if (r?.archived) return;
    if (excludeCurated && isCuratedListRepo(d.repo, r)) return;
    const recencyBoost = Math.max(0.5, 4.0 - idx * 0.25);
    candidateScore.set(d.repo, (candidateScore.get(d.repo) ?? 0) + recencyBoost);
  });

  const ranked = Array.from(candidateScore.entries()).flatMap(([repoName, base]) => {
    const stars = opts.repos[repoName]?.stars ?? observedStarsByRepo.get(repoName) ?? 0;
    if (stars >= 20_000) return [];
    const sizeFactor = stars >= 30 && stars <= 3_000 ? 1.25 : stars > 8_000 ? 0.75 : 1;
    return [{ repoName, score: base * sizeFactor, latestStar: latestStarByRepo.get(repoName) ?? 0 }];
  });

  ranked.sort((a, b) => b.score - a.score || b.latestStar - a.latestStar || a.repoName.localeCompare(b.repoName));
  return ranked.slice(0, opts.limit).map((x) => x.repoName);
}

interface CandidateAccumulator {
  login: string;
  avatarUrl?: string;
  name?: string;
  bio?: string;
  followed: boolean;
  vouchedBy: Map<string, number>; // tmLogin -> tmWeight
  costarRepos: Set<string>;
  localSharedRepos: Set<string>;
  authoredRepos: Set<string>;
  recentStars: number;
  confirmedUser: boolean;
  /** Verified stars in the last 90 days; undefined when not checked. */
  recent90dStars?: number;
}

function roundScore(val: number): number {
  return Math.round(val * 100) / 100;
}

function finalizeCandidate(acc: CandidateAccumulator, updatedAt: string): SuggestedPerson {
  const vouchedEntries = Array.from(acc.vouchedBy.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].toLowerCase().localeCompare(b[0].toLowerCase()),
  );
  const vouched = vouchedEntries.length;
  const vouchedBy = vouchedEntries.map(([login]) => login);
  const vouchedWeight = vouchedEntries.reduce((sum, [, w]) => sum + Math.max(0.25, w), 0);

  const costarRepos = Array.from(acc.costarRepos).sort();
  const localSharedRepos = Array.from(acc.localSharedRepos).sort();
  const authoredRepos = Array.from(acc.authoredRepos).sort();

  const allShared = new Set<string>([...costarRepos, ...localSharedRepos, ...authoredRepos]);
  const shared = Array.from(allShared).sort().slice(0, 6);
  const overlap = allShared.size;
  const costar = costarRepos.length;

  const sources: DiscoverySourceKind[] = [];
  if (vouched > 0) sources.push("two_hop");
  if (acc.followed) sources.push("user_following");
  if (costar > 0) sources.push("repo_costarrer");
  if (localSharedRepos.length > 0 || authoredRepos.length > 0) sources.push("repo_overlap");

  const reasons: DiscoveryReason[] = [];
  if (vouched > 0) {
    const preview = vouchedBy.slice(0, 4);
    reasons.push({
      kind: "vouched_by",
      count: vouched,
      logins: preview,
      summary: `Followed by ${vouched} of your tastemakers: ${preview.map((l) => `@${l}`).join(", ")}`,
    });
  }
  if (acc.followed) {
    reasons.push({
      kind: "user_following",
      summary: "You already follow on GitHub",
    });
  }
  if (costar > 0) {
    const preview = costarRepos.slice(0, 3);
    reasons.push({
      kind: "repo_costarrer",
      count: costar,
      repos: preview,
      summary: `Co-starred ${costar} ${costar === 1 ? "repo" : "repos"} with your taste`,
    });
  }
  if (authoredRepos.length > 0) {
    const preview = authoredRepos.slice(0, 3);
    reasons.push({
      kind: "repo_author",
      count: authoredRepos.length,
      repos: preview,
      summary: `Authored ${authoredRepos.length} ${authoredRepos.length === 1 ? "repo" : "repos"} in your interest graph`,
    });
  }
  if (localSharedRepos.length > 0) {
    const preview = localSharedRepos.slice(0, 3);
    reasons.push({
      kind: "repo_overlap",
      count: localSharedRepos.length,
      repos: preview,
      summary: `Shares ${localSharedRepos.length} starred ${localSharedRepos.length === 1 ? "repo" : "repos"} with you`,
    });
  }

  // Deterministic Tier-0 explainable scoring formula
  const vouchedScore =
    vouched > 0 ? vouchedWeight * 3.0 + Math.min(3.6, Math.max(0, vouched - 1) * 1.2) : 0;
  const followedScore = acc.followed ? 2.8 : 0;
  const costarScore = costar === 0 ? 0 : costar === 1 ? 1.8 : Math.min(6.0, costar * 2.2);
  const localOverlapCount = new Set([...localSharedRepos, ...authoredRepos]).size;
  const localOverlapScore = Math.min(4.5, localOverlapCount * 1.6);
  const convergenceBonus = sources.length >= 2 ? (sources.length - 1) * 1.5 : 0;
  const recentBonus = Math.min(1.5, acc.recentStars * 0.1);

  const score = roundScore(
    vouchedScore + followedScore + costarScore + localOverlapScore + convergenceBonus + recentBonus,
  );

  return {
    login: acc.login,
    followed: acc.followed,
    costar,
    vouched,
    overlap,
    recent: acc.recentStars,
    ...(acc.recent90dStars === undefined ? {} : { recent90dStars: acc.recent90dStars }),
    score,
    shared,
    avatarUrl: acc.avatarUrl,
    name: acc.name,
    bio: acc.bio,
    vouchedBy,
    sources,
    reasons,
    updatedAt,
  };
}

/**
 * Verified candidates rank ahead of unverified ones, so that unknown activity
 * never outranks proven activity; the login is only the last tie-break.
 */
function compareSuggestions(a: SuggestedPerson, b: SuggestedPerson): number {
  const aVerified = typeof a.recent90dStars === "number";
  const bVerified = typeof b.recent90dStars === "number";
  if (aVerified !== bVerified) return aVerified ? -1 : 1;
  if (b.score !== a.score) return b.score - a.score;
  if (b.overlap !== a.overlap) return b.overlap - a.overlap;
  if (b.recent !== a.recent) return b.recent - a.recent;
  if (b.vouched !== a.vouched) return b.vouched - a.vouched;
  return a.login.toLowerCase().localeCompare(b.login.toLowerCase());
}

/**
 * Quality gate: a single tastemaker following someone is not a signal on its own.
 * A candidate needs 2+ distinct tastemakers or real repo overlap with the user.
 */
function hasMinimumSignal(acc: CandidateAccumulator): boolean {
  return (
    acc.vouchedBy.size >= 2 ||
    acc.costarRepos.size > 0 ||
    acc.localSharedRepos.size > 0 ||
    acc.authoredRepos.size > 0
  );
}

export interface DiscoverPeopleOptions {
  client: GitHubClient;
  me: string;
  tastemakers: Tastemaker[];
  excludedPeople?: Record<string, string>;
  /** Accounts the user removed from tracking; never suggested again. */
  excludedTastemakers?: string[];
  /** Also suggest accounts the user already follows on GitHub. Defaults to false. */
  includeFollowed?: boolean;
  events?: StarEvent[];
  repos?: Record<string, Repo>;
  decisions?: Record<string, Decision>;
  excludeCuratedLists?: boolean;
  hasAuth?: boolean;
  budget?: Partial<DiscoveryBudget>;
  now?: Date;
  onProgress?: (progress: DiscoveryProgress) => void;
}

export interface DiscoverPeopleResult {
  suggestions: SuggestedPerson[];
  progress: DiscoveryProgress;
  meta: DiscoveryMetadata;
}

export async function discoverPeople(opts: DiscoverPeopleOptions): Promise<DiscoverPeopleResult> {
  const now = opts.now ?? new Date();
  const updatedAt = now.toISOString();
  const events = (opts.events ?? []).filter(hasEventKeys);
  const repos = opts.repos ?? {};
  const decisions = opts.decisions ?? {};
  const excludeCurated = opts.excludeCuratedLists ?? true;
  const hasAuth = opts.hasAuth ?? opts.client.hasToken;

  const budget = resolveDiscoveryBudget({
    hasAuth,
    remaining: opts.client.remaining,
    overrides: opts.budget,
  });

  const meClean = opts.me.trim();
  const meLower = meClean.toLowerCase();

  // Case-insensitive exclusion set: current user, existing tastemakers,
  // removed tastemakers and dismissed people
  const excludedSet = new Set<string>();
  if (meLower) excludedSet.add(meLower);
  const tastemakerKeys = new Set(opts.tastemakers.map((tm) => loginKeyOf(tm.login)));
  for (const key of tastemakerKeys) {
    if (key) excludedSet.add(key);
  }
  for (const login of [
    ...Object.keys(opts.excludedPeople ?? {}),
    ...(opts.excludedTastemakers ?? []),
  ]) {
    const key = loginKeyOf(login);
    if (key) excludedSet.add(key);
  }

  const isEligible = (login: string, accountType?: string): boolean => {
    const key = loginKeyOf(login);
    if (!LOGIN_RE.test(key)) return false;
    if (isBotAccount(key, typeof accountType === "string" ? accountType : undefined)) return false;
    return !excludedSet.has(key);
  };
  const isUserType = (type: unknown): boolean =>
    typeof type === "string" && type.toLowerCase() === "user";

  const candidates = new Map<string, CandidateAccumulator>();
  const getOrCreate = (login: string, summary?: Partial<GitHubUserSummary>): CandidateAccumulator => {
    const key = login.trim().toLowerCase();
    let acc = candidates.get(key);
    if (!acc) {
      acc = {
        login: login.trim(),
        avatarUrl: summary?.avatarUrl,
        followed: false,
        vouchedBy: new Map(),
        costarRepos: new Set(),
        localSharedRepos: new Set(),
        authoredRepos: new Set(),
        recentStars: 0,
        confirmedUser: isUserType(summary?.type),
      };
      candidates.set(key, acc);
    } else {
      if (!acc.avatarUrl && summary?.avatarUrl) acc.avatarUrl = summary.avatarUrl;
      if (isUserType(summary?.type)) acc.confirmedUser = true;
    }
    return acc;
  };

  // Build local interest graph (0 API calls)
  const since90d = daysAgoIso(90, now);
  const userSignalRepos = new Set<string>();
  const tmVotersByRepo = new Map<string, Set<string>>();
  const localRecentByLogin = new Map<string, number>();

  for (const ev of events) {
    const r = repos[ev.repo];
    if (excludeCurated && isCuratedListRepo(ev.repo, r)) continue;
    const evLower = ev.login.toLowerCase();
    if (isStarredSince(ev.starredAt, since90d)) {
      localRecentByLogin.set(evLower, (localRecentByLogin.get(evLower) ?? 0) + 1);
    }
    if (meLower && evLower === meLower) {
      userSignalRepos.add(ev.repo);
    } else if (tastemakerKeys.has(evLower)) {
      let set = tmVotersByRepo.get(ev.repo);
      if (!set) {
        set = new Set();
        tmVotersByRepo.set(ev.repo, set);
      }
      set.add(evLower);
    }
  }
  for (const d of keptDecisions(decisions)) {
    const r = repos[d.repo];
    if (excludeCurated && isCuratedListRepo(d.repo, r)) continue;
    userSignalRepos.add(d.repo);
  }
  const consensusRepos = new Set<string>();
  for (const [repoName, voters] of tmVotersByRepo.entries()) {
    if (voters.size >= 2) consensusRepos.add(repoName);
  }

  // Track owners of repos in the user's interest graph (used to boost confirmed human candidates)
  const authoredByOwner = new Map<string, Set<string>>();
  for (const repoName of new Set([...userSignalRepos, ...consensusRepos])) {
    const slash = repoName.indexOf("/");
    if (slash <= 0) continue;
    const owner = repoName.slice(0, slash).toLowerCase();
    let set = authoredByOwner.get(owner);
    if (!set) {
      set = new Set();
      authoredByOwner.set(owner, set);
    }
    set.add(repoName);
  }

  // Local 0-API star overlap from events (non-tastemaker accounts present in local events)
  let usedLocalOverlap = false;
  for (const ev of events) {
    if (!isEligible(ev.login, "User")) continue;
    const r = repos[ev.repo];
    if (excludeCurated && isCuratedListRepo(ev.repo, r)) continue;
    if (userSignalRepos.has(ev.repo) || consensusRepos.has(ev.repo)) {
      const acc = getOrCreate(ev.login, { type: "User" });
      acc.localSharedRepos.add(ev.repo);
      usedLocalOverlap = true;
    }
  }

  // Select targets for live read-only GitHub API sampling
  const seedTastemakers = selectSeedTastemakers(
    opts.tastemakers.filter((tm) => loginKeyOf(tm.login) !== meLower),
    events,
    // Leave room to replace missing accounts and empty networks without scanning the whole list.
    budget.maxTastemakers > 0 ? budget.maxTastemakers + (hasAuth ? 5 : 1) : 0,
  );
  const tasteRepos = selectSeedReposForCostarrers({
    me: meClean,
    events,
    repos,
    decisions,
    tastemakerLogins: tastemakerKeys,
    excludeCuratedLists: excludeCurated,
    limit: budget.maxSampledRepos * (hasAuth ? 3 : 1),
  });
  const seedRepos = tasteRepos.slice(0, Math.max(0, budget.maxSampledRepos));

  const willFetchUserFollowing = Boolean(meClean && budget.userFollowingPages > 0);
  const plannedSteps =
    (willFetchUserFollowing ? 1 : 0) +
    Math.min(seedTastemakers.length, budget.maxTastemakers) +
    Math.min(seedRepos.length, budget.maxSampledRepos);

  const startRequests = opts.client.requests;
  const startCacheHits = opts.client.cacheHits;
  const sourcesUsed = new Set<DiscoverySourceKind>();
  if (usedLocalOverlap) sourcesUsed.add("repo_overlap");

  let completedSteps = 0;
  let sampledTastemakers = 0;
  const sampledRepoNames = new Set<string>();
  const fallbackTasteRepos = new Map<string, string>();
  let rateLimited = false;
  let budgetCapped = false;
  let partialErrors = false;
  let networkStopped = false;
  let followingIncomplete = false;
  let anyApiSuccess = false;

  const uncachedUsed = () =>
    (opts.client.requests - startRequests) - (opts.client.cacheHits - startCacheHits);
  const totalCallsUsed = () => opts.client.requests - startRequests;

  // Bound conditional requests too. The default client may retry the last request twice.
  const callLimit = Math.max(budget.maxRequests, Math.min(43, budget.maxRequests * 2 + 4));
  const canMakeRequest = (): boolean => {
    if (rateLimited || networkStopped) return false;
    if (
      opts.client.remaining !== null &&
      opts.client.remaining <= budget.minRemainingReserve
    ) {
      rateLimited = true;
      return false;
    }
    if (uncachedUsed() >= budget.maxRequests) {
      budgetCapped = true;
      return false;
    }
    if (totalCallsUsed() >= callLimit) {
      budgetCapped = true;
      return false;
    }
    return true;
  };

  const emit = (partial: Partial<DiscoveryProgress>): DiscoveryProgress => {
    const p: DiscoveryProgress = {
      phase: partial.phase ?? "running",
      stage: partial.stage,
      currentTarget: partial.currentTarget,
      completed: partial.completed ?? Math.min(completedSteps, plannedSteps),
      total: Math.max(1, plannedSteps),
      candidatesFound: candidates.size,
      requests: opts.client.requests - startRequests,
      cacheHits: opts.client.cacheHits - startCacheHits,
      remaining: opts.client.remaining,
      degraded: partial.degraded ?? (
        rateLimited || budgetCapped || partialErrors || (!hasAuth && opts.tastemakers.length > budget.maxTastemakers)
      ),
      message: partial.message ?? "",
      messageCode: partial.messageCode,
      messageParams: partial.messageParams,
    };
    opts.onProgress?.(p);
    return p;
  };

  type ApiErrorOutcome =
    | { action: "stop_fatal"; error: GitHubApiError }
    | { action: "stop_requests" }
    | { action: "skip" };

  const handleApiError = (err: unknown): ApiErrorOutcome => {
    if (err instanceof GitHubApiError) {
      if (err.kind === "rate_limit") {
        rateLimited = true;
        return { action: "stop_requests" };
      }
      if (err.kind === "auth") {
        return { action: "stop_fatal", error: err };
      }
      if (err.kind === "network") {
        if (!anyApiSuccess && candidates.size === 0) {
          return { action: "stop_fatal", error: err };
        }
        partialErrors = true;
        networkStopped = true;
        return { action: "stop_requests" };
      }
      partialErrors = true;
      return { action: "skip" };
    }
    partialErrors = true;
    return { action: "skip" };
  };

  const isMissing = (err: unknown): boolean =>
    err instanceof GitHubApiError && err.kind === "not_found";

  const buildFatalResult = (
    stage: "user_following" | "two_hop" | "repo_overlap" | "profiles",
    currentTarget: string,
    error: GitHubApiError,
  ) => {
    const finalProgress = emit({
      phase: "error",
      stage,
      currentTarget,
      degraded: true,
      message: error.message,
      messageCode: error.code,
      messageParams: error.params,
    });
    return {
      suggestions: [],
      progress: finalProgress,
      meta: {
        lastDiscoveryAt: updatedAt,
        requests: finalProgress.requests,
        cacheHits: finalProgress.cacheHits,
        remaining: finalProgress.remaining,
        degraded: true,
        degradedReason: "partial_errors" as const,
        sourcesUsed: Array.from(sourcesUsed),
        sampledTastemakers,
        sampledRepos: sampledRepoNames.size,
      },
    };
  };

  // Stage 1: User's own GitHub following
  if (willFetchUserFollowing && canMakeRequest()) {
    emit({
      stage: "user_following",
      currentTarget: meClean,
      message: `Checking @${meClean}'s GitHub following…`,
    });
    try {
      const users = await opts.client.fetchFollowingUsers(meClean, budget.userFollowingPages, {
        canFetchPage: canMakeRequest,
        onIncomplete: () => {
          followingIncomplete = true;
          budgetCapped = true;
        },
      });
      anyApiSuccess = true;
      for (const u of users) {
        if (!opts.includeFollowed) {
          // Discover is for new people: drop anyone already followed on GitHub.
          const key = loginKeyOf(u.login);
          excludedSet.add(key);
          candidates.delete(key);
          continue;
        }
        if (!isEligible(u.login, u.type)) continue;
        const acc = getOrCreate(u.login, u);
        acc.followed = true;
        sourcesUsed.add("user_following");
      }
      completedSteps++;
    } catch (err) {
      followingIncomplete = true;
      const outcome = handleApiError(err);
      if (outcome.action === "stop_fatal") {
        return buildFatalResult("user_following", meClean, outcome.error);
      }
      completedSteps++;
    }
  }

  // A failed or truncated exclusion scan can't safely identify new people.
  const canRecommend = !followingIncomplete || opts.includeFollowed;
  if (!canRecommend) candidates.clear();

  // Stage 2: 2-Hop tastemaker following
  for (const tm of seedTastemakers) {
    if (!canRecommend) break;
    if (sampledTastemakers >= budget.maxTastemakers) break;
    if (!canMakeRequest()) break;
    emit({
      stage: "two_hop",
      currentTarget: tm.login,
      message: `Scanning @${tm.login}'s network…`,
    });
    try {
      const users = await opts.client.fetchFollowingUsers(
        tm.login,
        budget.tastemakerFollowingPages,
        { canFetchPage: canMakeRequest },
      );
      anyApiSuccess = true;
      completedSteps++;
      // GitHub can return an empty list for organizations and inactive accounts.
      if (!users.some((u) => LOGIN_RE.test(loginKeyOf(u.login)) &&
        !isBotAccount(loginKeyOf(u.login), typeof u.type === "string" ? u.type : undefined))) continue;
      sampledTastemakers++;
      for (const u of users) {
        if (!isEligible(u.login, u.type)) continue;
        const acc = getOrCreate(u.login, u);
        acc.vouchedBy.set(tm.login, tastemakerWeight(tm));
        sourcesUsed.add("two_hop");
      }
    } catch (err) {
      completedSteps++;
      if (isMissing(err)) continue;
      const outcome = handleApiError(err);
      if (outcome.action === "stop_fatal") {
        return buildFatalResult("two_hop", tm.login, outcome.error);
      }
      if (outcome.action === "stop_requests") break;
    }
  }

  // Stage 3: Repo co-starrers (budget-capped)
  for (const repoName of seedRepos) {
    if (!canRecommend) break;
    if (!canMakeRequest()) break;
    emit({
      stage: "repo_overlap",
      currentTarget: repoName,
      message: `Sampling co-starrers on ${repoName}…`,
    });
    try {
      const stargazers = await opts.client.fetchRepoStargazers(repoName, {
        perPage: budget.stargazersPerRepo,
        maxPages: 1,
      });
      anyApiSuccess = true;
      sampledRepoNames.add(repoName);
      if (stargazers.length === 0) fallbackTasteRepos.set(repoName.toLowerCase(), repoName);
      for (const u of stargazers) {
        if (!isEligible(u.login, u.type)) continue;
        const acc = getOrCreate(u.login, u);
        acc.costarRepos.add(repoName);
        sourcesUsed.add("repo_costarrer");
      }
      completedSteps++;
    } catch (err) {
      completedSteps++;
      // GitHub only exposes the stargazer list to accounts with repository access.
      // Public stars of individual candidates still provide a taste check.
      if (err instanceof GitHubApiError && (err.kind === "not_found" || err.kind === "forbidden")) {
        fallbackTasteRepos.set(repoName.toLowerCase(), repoName);
        continue;
      }
      const outcome = handleApiError(err);
      if (outcome.action === "stop_fatal") {
        return buildFatalResult("repo_overlap", repoName, outcome.error);
      }
      if (outcome.action === "stop_requests") break;
    }
  }
  if (fallbackTasteRepos.size > 0) {
    // These extra comparisons reuse the same candidate star pages.
    for (const repoName of tasteRepos.slice(seedRepos.length)) {
      fallbackTasteRepos.set(repoName.toLowerCase(), repoName);
    }
  }

  // Attach local repo authorship & recent activity to discovered human candidates
  emit({ stage: "scoring", message: "Ranking candidates…" });
  for (const [key, acc] of candidates.entries()) {
    const authored = authoredByOwner.get(key);
    if (authored && acc.confirmedUser) {
      for (const repoName of authored) {
        acc.authoredRepos.add(repoName);
      }
      sourcesUsed.add("repo_overlap");
    }
    acc.recentStars = localRecentByLogin.get(key) ?? 0;
  }

  // Strong signals earn activity checks first. If repo lists are unavailable,
  // a single vouch can also earn a check, but still needs proven taste overlap.
  const preliminary = Array.from(candidates.values())
    .filter((acc) => hasMinimumSignal(acc) || (fallbackTasteRepos.size > 0 && acc.vouchedBy.size > 0))
    .map((acc) => ({ acc, strongSignal: hasMinimumSignal(acc), person: finalizeCandidate(acc, updatedAt) }))
    .sort((a, b) => Number(b.strongSignal) - Number(a.strongSignal) || compareSuggestions(a.person, b.person));

  // Verify real starring activity of the leading candidates. Unchecked ones keep
  // recent90dStars undefined rather than a misleading zero.
  const userSignalLower = new Map<string, string>(
    Array.from(userSignalRepos, (name) => [name.toLowerCase(), name]),
  );
  for (const { acc, strongSignal } of preliminary.slice(0, budget.maxActivityChecks)) {
    if (rateLimited || !canMakeRequest()) break;
    emit({
      stage: "profiles",
      currentTarget: acc.login,
      message: `Checking @${acc.login}'s recent stars…`,
    });
    try {
      const stars = await opts.client.fetchStarred(acc.login, { maxPages: 1 });
      for (const repoName of fallbackTasteRepos.values()) sampledRepoNames.add(repoName);
      let recent = 0;
      for (const { event, repo } of stars) {
        if (isStarredSince(event.starredAt, since90d)) recent++;
        if (repo.archived || (excludeCurated && isCuratedListRepo(event.repo, repo))) continue;
        const key = event.repo.toLowerCase();
        const tasteRepo = fallbackTasteRepos.get(key);
        if (tasteRepo) {
          acc.costarRepos.add(tasteRepo);
          sourcesUsed.add("repo_costarrer");
        }
        const shared = userSignalLower.get(key);
        if (strongSignal && shared && !tasteRepo) {
          acc.localSharedRepos.add(shared);
          sourcesUsed.add("repo_overlap");
        }
      }
      acc.recent90dStars = recent;
      acc.recentStars = recent;
    } catch (err) {
      if (isMissing(err)) {
        candidates.delete(loginKeyOf(acc.login));
        continue;
      }
      const outcome = handleApiError(err);
      if (outcome.action === "stop_fatal") return buildFatalResult("profiles", acc.login, outcome.error);
      if (outcome.action === "stop_requests") break;
    }
  }

  let ranked = preliminary
    .filter(({ acc }) =>
      hasMinimumSignal(acc) && acc.recent90dStars !== 0 && candidates.has(loginKeyOf(acc.login)),
    )
    .map(({ acc }) => finalizeCandidate(acc, updatedAt))
    .sort(compareSuggestions)
    .slice(0, budget.maxResults);

  // Stage 4: Optional bio/name enrichment for top candidates when budget permits
  if (budget.maxProfileEnrichments > 0 && ranked.length > 0 && !rateLimited) {
    const toEnrich = ranked.slice(0, budget.maxProfileEnrichments);
    const enrichedMap = new Map<string, { name?: string; bio?: string; avatarUrl?: string }>();
    const dropLogins = new Set<string>();

    for (const item of toEnrich) {
      // Missing optional profile fields do not make the recommendations incomplete.
      if (uncachedUsed() >= budget.maxRequests || totalCallsUsed() >= callLimit) break;
      if (!canMakeRequest()) break;
      emit({
        stage: "profiles",
        currentTarget: item.login,
        message: `Loading profile for @${item.login}…`,
      });
      try {
        const profile = await opts.client.fetchUserProfile(item.login);
        if (!profile) continue;
        // The profile carries the current login, which may be excluded after a rename.
        if (
          isBotAccount(profile.login, profile.type) ||
          excludedSet.has(loginKeyOf(profile.login))
        ) {
          dropLogins.add(item.login.toLowerCase());
          continue;
        }
        enrichedMap.set(item.login.toLowerCase(), {
          name: profile.name,
          bio: profile.bio,
          avatarUrl: profile.avatarUrl,
        });
      } catch (err) {
        const outcome = handleApiError(err);
        if (outcome.action === "stop_fatal") return buildFatalResult("profiles", item.login, outcome.error);
        if (outcome.action === "stop_requests") break;
      }
    }

    if (dropLogins.size > 0 || enrichedMap.size > 0) {
      ranked = ranked
        .filter((item) => !dropLogins.has(item.login.toLowerCase()))
        .map((item) => {
          const extra = enrichedMap.get(item.login.toLowerCase());
          if (!extra) return item;
          return {
            ...item,
            name: extra.name ?? item.name,
            bio: extra.bio ?? item.bio,
            avatarUrl: extra.avatarUrl ?? item.avatarUrl,
          };
        });
    }
  }

  const requests = opts.client.requests - startRequests;
  const cacheHits = opts.client.cacheHits - startCacheHits;

  const anonymousReduced =
    !hasAuth &&
    plannedSteps > 0 &&
    (opts.tastemakers.length > budget.maxTastemakers ||
      requests > 0 ||
      budgetCapped);

  let degradedReason: DiscoveryMetadata["degradedReason"] = null;
  if (rateLimited) degradedReason = "rate_limit";
  else if (anonymousReduced) degradedReason = "anonymous_budget";
  else if (budgetCapped) degradedReason = "budget_cap";
  else if (partialErrors) degradedReason = "partial_errors";

  const degraded = degradedReason !== null;

  const meta: DiscoveryMetadata = {
    lastDiscoveryAt: updatedAt,
    requests,
    cacheHits,
    remaining: opts.client.remaining,
    degraded,
    degradedReason,
    sourcesUsed: Array.from(sourcesUsed),
    sampledTastemakers,
    sampledRepos: sampledRepoNames.size,
  };

  const finalProgress = emit({
    phase: "done",
    completed: plannedSteps,
    degraded,
    message: `Discovered ${ranked.length} candidates (${requests} requests, ${cacheHits} cache hits).`,
  });

  return {
    suggestions: ranked,
    progress: finalProgress,
    meta,
  };
}
