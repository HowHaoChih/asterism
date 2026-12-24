import type { Repo, Tastemaker } from "./types.ts";

/**
 * GitHub GraphQL batch hydrator: tastemaker avatars/bios and repo freshness.
 *
 * GraphQL requires authentication, so every entry point is a safe no-op without a token.
 * Nothing here throws for upstream failures: partial data is kept and the reason is
 * reported on the result, so a star sync can never be broken by hydration.
 */

/** Maximum number of users / repositories requested by a single GraphQL query. */
export const GRAPHQL_BATCH_SIZE = 40;
/** Default cap on the repositories refreshed by one `hydrateLibraryMetadata` run. */
export const DEFAULT_HYDRATE_MAX_REPOS = 400;

const TOPICS_PER_REPO = 10;
const DAY_MS = 86_400_000;

export interface GraphqlRateLimit {
  remaining: number;
  resetAt: string;
  cost: number;
}

export interface GraphqlError {
  type?: string;
  message?: string;
  path?: Array<string | number>;
}

export interface GraphqlResponse {
  data?: Record<string, unknown> | null;
  errors?: GraphqlError[];
}

/** The part of `GitHubClient` the batch helpers rely on. */
export interface GraphqlClient {
  readonly hasToken: boolean;
  graphql(
    query: string,
    variables?: Record<string, unknown>,
    opts?: { signal?: AbortSignal },
  ): Promise<GraphqlResponse>;
}

export type GraphqlAbortReason =
  | "auth"
  | "rate_limit"
  | "forbidden"
  | "network"
  | "cancelled"
  | "other";

export interface GraphqlBatchOptions {
  /** Items per query; clamped to 1..GRAPHQL_BATCH_SIZE. */
  batchSize?: number;
  /**
   * Set when the token is injected by the HttpPort (local bridge / desktop keychain) and is
   * therefore invisible to the client. Without it such a client is treated as anonymous.
   */
  authenticated?: boolean;
  signal?: AbortSignal;
}

export interface GraphqlBatchReport {
  /** Set when nothing was requested because GitHub GraphQL needs a token. */
  skipped?: "auth_required";
  /** Set when a failure stopped the run early; data fetched before it is kept. */
  aborted?: { reason: GraphqlAbortReason; message: string };
  /** Inputs rejected by validation; they are never sent. */
  invalid: string[];
  /** Accounts / repositories GitHub reported as NOT_FOUND. */
  notFound: string[];
  /** Requested, but GitHub returned no usable data for another reason (e.g. SSO). */
  unavailable: string[];
  /** Valid inputs that were not resolved because the run stopped early. */
  pending: string[];
  /** Number of GraphQL queries attempted. */
  requests: number;
  /** Budget reported by the latest answer (separate from the REST quota). */
  rateLimit: GraphqlRateLimit | null;
}

export interface UserMetadata {
  /** Canonical login casing. */
  login: string;
  displayName?: string;
  avatarUrl?: string;
  bio?: string;
  followers?: number;
  starredCount?: number;
}

export interface UsersMetadataResult extends GraphqlBatchReport {
  /** Keyed by the login exactly as requested. */
  users: Record<string, UserMetadata>;
}

/**
 * Contains only `Repo` fields, so `{ ...repo, ...patch }` is always a valid merge.
 * `license: undefined` is set explicitly to clear a license that no longer applies.
 */
export type RepoFreshnessPatch = Pick<Repo, "stars" | "archived" | "description" | "language"> &
  Partial<
    Pick<
      Repo,
      | "pushedAt"
      | "topics"
      | "homepage"
      | "forks"
      | "openIssues"
      | "isFork"
      | "parentFullName"
      | "hasSecurityPolicy"
    >
  > & { license: string | undefined };

/** An established repository whose stars surged since it was last stored. */
export interface RepoBreakout {
  fullName: string;
  previousStars: number;
  stars: number;
  starsDelta: number;
  /** starsDelta relative to the previous star count. */
  growth: number;
}

export interface BreakoutThresholds {
  /** Minimum repository age in days. */
  minAgeDays: number;
  /** Minimum absolute star gain. */
  minStarsDelta: number;
  /** Minimum gain relative to the previous star count. */
  minGrowth: number;
}

export const DEFAULT_BREAKOUT_THRESHOLDS: BreakoutThresholds = {
  minAgeDays: 180,
  minStarsDelta: 200,
  minGrowth: 0.2,
};

export interface ReposFreshnessOptions extends GraphqlBatchOptions {
  /** Currently stored repos: the baseline for `starsDelta` and `breakouts`. */
  previousRepos?: Record<string, Repo>;
  breakout?: Partial<BreakoutThresholds>;
  /** Clock override for the repository age check. */
  now?: Date;
}

export interface ReposFreshnessResult extends GraphqlBatchReport {
  /** Keyed by the full name exactly as requested. */
  patches: Record<string, RepoFreshnessPatch>;
  /** Stars gained or lost against `previousRepos`, for every repo that has a baseline. */
  starsDelta: Record<string, number>;
  /** Established repos with a significant surge, largest gain first. */
  breakouts: RepoBreakout[];
  /** Requested name -> current name, for renamed or transferred repositories. */
  renamed: Record<string, string>;
}

export interface ReposSecurityPolicyResult extends GraphqlBatchReport {
  /**
   * Whether a security policy exists, keyed by the full name exactly as requested. A repository
   * GitHub gave no clear answer for is missing here: it is unknown, not "no".
   */
  policies: Record<string, boolean>;
}

/** Validates a GitHub login (underscores occur in enterprise-managed accounts). */
export function isValidGithubLogin(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/.test(value);
}

/** Splits a strict `owner/name`; returns null for anything GitHub could not have issued. */
export function parseRepoFullName(value: unknown): { owner: string; name: string } | null {
  if (typeof value !== "string") return null;
  const parts = value.split("/");
  if (parts.length !== 2) return null;
  const [owner, name] = parts;
  if (!isValidGithubLogin(owner)) return null;
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === "." || name === "..") return null;
  return { owner, name };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Returns a real SPDX id; GitHub's NOASSERTION / NONE placeholders carry no license. */
export function normalizeSpdxId(value: unknown): string | undefined {
  const id = asText(value);
  return !id || /^(?:NOASSERTION|NONE)$/i.test(id) ? undefined : id;
}

function parseRateLimit(value: unknown): GraphqlRateLimit | null {
  const raw = asRecord(value);
  const remaining = asCount(raw?.remaining);
  if (!raw || remaining === undefined) return null;
  return { remaining, resetAt: asText(raw.resetAt), cost: asCount(raw.cost) ?? 0 };
}

function classifyFailure(err: unknown, signal?: AbortSignal): GraphqlAbortReason {
  if (signal?.aborted) return "cancelled";
  const kind = asRecord(err)?.kind;
  return kind === "auth" || kind === "rate_limit" || kind === "forbidden" || kind === "network"
    ? kind
    : "other";
}

interface BatchSpec<T> {
  parse(input: string): T | null;
  /** Variable declarations, aliased selection and variable values for one item. */
  field(target: T, index: number): {
    declaration: string;
    selection: string;
    variables: Record<string, string>;
  };
  aliasPrefix: string;
  fragment: string;
  /** Handles one node; returns false when it is malformed. */
  accept(input: string, node: Record<string, unknown>): boolean;
}

async function runBatches<T>(
  client: GraphqlClient,
  inputs: readonly string[],
  opts: GraphqlBatchOptions,
  spec: BatchSpec<T>,
): Promise<GraphqlBatchReport> {
  const report: GraphqlBatchReport = {
    invalid: [],
    notFound: [],
    unavailable: [],
    pending: [],
    requests: 0,
    rateLimit: null,
  };

  // GitHub names are case-insensitive: each is queried once, but every spelling gets its answer.
  const targets = new Map<string, { target: T; spellings: string[] }>();
  for (const input of new Set(inputs)) {
    const target = spec.parse(input);
    if (target === null) {
      report.invalid.push(input);
      continue;
    }
    const key = input.toLowerCase();
    const known = targets.get(key);
    if (known) known.spellings.push(input);
    else targets.set(key, { target, spellings: [input] });
  }

  const queue = [...targets.values()];
  const spellingsOf = (items: typeof queue) => items.flatMap((item) => item.spellings);

  if (!client.hasToken && !opts.authenticated) {
    report.skipped = "auth_required";
    report.pending = spellingsOf(queue);
    return report;
  }

  const requestedSize = Math.floor(opts.batchSize ?? GRAPHQL_BATCH_SIZE);
  const size = Number.isFinite(requestedSize)
    ? Math.min(GRAPHQL_BATCH_SIZE, Math.max(1, requestedSize))
    : GRAPHQL_BATCH_SIZE;

  for (let start = 0; start < queue.length; start += size) {
    const batch = queue.slice(start, start + size);
    const stop = (reason: GraphqlAbortReason, message: string, unresolved: typeof queue) => {
      report.aborted = { reason, message };
      report.pending = spellingsOf([...unresolved, ...queue.slice(start + size)]);
      return report;
    };

    if (opts.signal?.aborted) return stop("cancelled", "Hydration was cancelled.", batch);

    const fields = batch.map((item, i) => spec.field(item.target, i));
    // Only generated identifiers reach the query text; names travel as variables.
    const query = [
      `query(${fields.map((f) => f.declaration).join(", ")}) {`,
      "  rateLimit { cost remaining resetAt }",
      ...fields.map((f) => `  ${f.selection}`),
      "}",
      spec.fragment,
    ].join("\n");
    const variables: Record<string, string> = Object.assign({}, ...fields.map((f) => f.variables));

    let response: GraphqlResponse;
    report.requests++;
    try {
      response = await client.graphql(query, variables, { signal: opts.signal });
    } catch (err) {
      return stop(
        classifyFailure(err, opts.signal),
        err instanceof Error ? err.message : String(err),
        batch,
      );
    }

    const data = asRecord(response?.data);
    const errors = (Array.isArray(response?.errors) ? response.errors : []).filter(
      (e) => asRecord(e) !== null,
    );
    report.rateLimit = parseRateLimit(data?.rateLimit) ?? report.rateLimit;

    const missing = new Set(
      errors.filter((e) => e.type === "NOT_FOUND").map((e) => String(e.path?.[0] ?? "")),
    );
    const throttled = errors.find(
      (e) =>
        /^RATE_LIMIT(?:ED)?$/.test(asText(e.type)) || /\brate limit\b/i.test(asText(e.message)),
    );

    if (!data && !throttled) {
      return stop("other", asText(errors[0]?.message) || "GitHub GraphQL returned no data.", batch);
    }

    const unresolved: typeof queue = [];
    batch.forEach((item, i) => {
      const alias = `${spec.aliasPrefix}${i}`;
      const node = asRecord(data?.[alias]);
      if (node) {
        for (const spelling of item.spellings) {
          if (!spec.accept(spelling, node)) report.unavailable.push(spelling);
        }
      } else if (missing.has(alias)) {
        report.notFound.push(...item.spellings);
      } else if (throttled) {
        unresolved.push(item);
      } else {
        report.unavailable.push(...item.spellings);
      }
    });

    if (throttled) {
      return stop("rate_limit", asText(throttled.message) || "GraphQL rate limit.", unresolved);
    }
    const budget = report.rateLimit;
    if (start + size < queue.length && budget && budget.remaining < Math.max(1, budget.cost)) {
      return stop("rate_limit", "GitHub GraphQL budget is exhausted.", []);
    }
  }
  return report;
}

/** Fetches avatar, display name, bio and counters for many accounts, 40 per query. */
export async function fetchUsersMetadataBatch(
  client: GraphqlClient,
  logins: readonly string[],
  opts: GraphqlBatchOptions = {},
): Promise<UsersMetadataResult> {
  const users: Record<string, UserMetadata> = {};
  const report = await runBatches(client, logins, opts, {
    aliasPrefix: "u",
    parse: (input) => (isValidGithubLogin(input) ? input : null),
    field: (login, i) => ({
      declaration: `$u${i}: String!`,
      selection: `u${i}: user(login: $u${i}) { ...UserFields }`,
      variables: { [`u${i}`]: login },
    }),
    fragment: `fragment UserFields on User {
  login
  name
  avatarUrl
  bio
  followers { totalCount }
  starredRepositories { totalCount }
}`,
    accept: (input, node) => {
      const login = asText(node.login);
      if (!login) return false;
      const avatarUrl = asText(node.avatarUrl);
      users[input] = {
        login,
        displayName: asText(node.name) || undefined,
        avatarUrl: avatarUrl.startsWith("https://") ? avatarUrl : undefined,
        bio: asText(node.bio) || undefined,
        followers: asCount(asRecord(node.followers)?.totalCount),
        starredCount: asCount(asRecord(node.starredRepositories)?.totalCount),
      };
      return true;
    },
  });
  return { users, ...report };
}

/** Classifies a star change; returns null unless an established repo surged. */
export function detectRepoBreakout(
  previous: Pick<Repo, "fullName" | "stars" | "createdAt">,
  stars: number,
  opts: { thresholds?: Partial<BreakoutThresholds>; now?: Date } = {},
): RepoBreakout | null {
  const limits = { ...DEFAULT_BREAKOUT_THRESHOLDS, ...opts.thresholds };
  const ageDays = ((opts.now ?? new Date()).getTime() - Date.parse(previous.createdAt)) / DAY_MS;
  const starsDelta = stars - previous.stars;
  const growth = starsDelta / Math.max(1, previous.stars);
  // An unknown creation date yields NaN, which must not count as an established repo.
  if (!(ageDays >= limits.minAgeDays)) return null;
  if (!(starsDelta >= limits.minStarsDelta && growth >= limits.minGrowth)) return null;
  return { fullName: previous.fullName, previousStars: previous.stars, stars, starsDelta, growth };
}

/** Selects one repository by variables, with the fields of the named fragment. */
const repoField =
  (fragment: string): BatchSpec<{ owner: string; name: string }>["field"] =>
  ({ owner, name }, i) => ({
    declaration: `$o${i}: String!, $n${i}: String!`,
    selection: `r${i}: repository(owner: $o${i}, name: $n${i}) { ...${fragment} }`,
    variables: { [`o${i}`]: owner, [`n${i}`]: name },
  });

/** Fetches current stars, activity, archive state, license and topics, 40 repos per query. */
export async function fetchReposFreshnessBatch(
  client: GraphqlClient,
  fullNames: readonly string[],
  opts: ReposFreshnessOptions = {},
): Promise<ReposFreshnessResult> {
  const patches: Record<string, RepoFreshnessPatch> = {};
  const starsDelta: Record<string, number> = {};
  const breakouts: RepoBreakout[] = [];
  const renamed: Record<string, string> = {};

  const report = await runBatches(client, fullNames, opts, {
    aliasPrefix: "r",
    parse: parseRepoFullName,
    field: repoField("RepoFields"),
    fragment: `fragment RepoFields on Repository {
  nameWithOwner
  stargazerCount
  pushedAt
  isArchived
  description
  licenseInfo { spdxId }
  primaryLanguage { name }
  homepageUrl
  forkCount
  isFork
  parent { nameWithOwner }
  isSecurityPolicyEnabled
  issues(states: OPEN) { totalCount }
  pullRequests(states: OPEN) { totalCount }
  repositoryTopics(first: ${TOPICS_PER_REPO}) { totalCount nodes { topic { name } } }
}`,
    accept: (input, node) => {
      const stars = asCount(node.stargazerCount);
      if (stars === undefined || typeof node.isArchived !== "boolean") return false;
      const previous = opts.previousRepos?.[input];

      const patch: RepoFreshnessPatch = {
        stars,
        archived: node.isArchived,
        description: asText(node.description),
        language: asText(asRecord(node.primaryLanguage)?.name),
        license: normalizeSpdxId(asRecord(node.licenseInfo)?.spdxId),
      };
      const pushedAt = asText(node.pushedAt);
      if (pushedAt) patch.pushedAt = pushedAt;
      if (node.homepageUrl !== undefined) patch.homepage = asText(node.homepageUrl);
      const forks = asCount(node.forkCount);
      if (forks !== undefined) patch.forks = forks;
      const issues = asCount(asRecord(node.issues)?.totalCount);
      const pulls = asCount(asRecord(node.pullRequests)?.totalCount);
      // REST only knows the sum of both.
      if (issues !== undefined && pulls !== undefined) patch.openIssues = issues + pulls;
      if (typeof node.isFork === "boolean") {
        patch.isFork = node.isFork;
        // Also clears the parent of a fork that was detached from it.
        patch.parentFullName = asText(asRecord(node.parent)?.nameWithOwner) || undefined;
      }
      // The field is nullable; without an answer the last known one stays.
      if (typeof node.isSecurityPolicyEnabled === "boolean") {
        patch.hasSecurityPolicy = node.isSecurityPolicyEnabled;
      }

      const topicPage = asRecord(node.repositoryTopics);
      if (Array.isArray(topicPage?.nodes)) {
        const topics = topicPage.nodes
          .map((n) => asText(asRecord(asRecord(n)?.topic)?.name))
          .filter(Boolean);
        // REST stores every topic; a truncated page must not shrink a fuller stored list.
        const truncated = (asCount(topicPage.totalCount) ?? 0) > topics.length;
        if (!truncated || (previous?.topics?.length ?? 0) <= topics.length) patch.topics = topics;
      }
      patches[input] = patch;

      const currentName = asText(node.nameWithOwner);
      if (currentName && currentName.toLowerCase() !== input.toLowerCase()) {
        renamed[input] = currentName;
      }
      if (previous && Number.isFinite(previous.stars)) {
        starsDelta[input] = stars - previous.stars;
        const breakout = detectRepoBreakout({ ...previous, fullName: input }, stars, {
          thresholds: opts.breakout,
          now: opts.now,
        });
        if (breakout) breakouts.push(breakout);
      }
      return true;
    },
  });
  breakouts.sort((a, b) => b.starsDelta - a.starsDelta);
  return { patches, starsDelta, breakouts, renamed, ...report };
}

/**
 * Asks only for the security policy, for repos whose other fields the REST star list delivered:
 * REST does not tell whether there is one.
 *
 * Open security alerts are left out on purpose. GitHub exposes the count of open alerts only to
 * maintainers, and a token without that access gets an empty or refused answer; a stored 0
 * would clear unsafe projects.
 */
export async function fetchReposSecurityPolicyBatch(
  client: GraphqlClient,
  fullNames: readonly string[],
  opts: GraphqlBatchOptions = {},
): Promise<ReposSecurityPolicyResult> {
  const policies: Record<string, boolean> = {};
  const report = await runBatches(client, fullNames, opts, {
    aliasPrefix: "r",
    parse: parseRepoFullName,
    field: repoField("PolicyFields"),
    fragment: "fragment PolicyFields on Repository { isSecurityPolicyEnabled }",
    accept: (input, node) => {
      if (typeof node.isSecurityPolicyEnabled !== "boolean") return false;
      policies[input] = node.isSecurityPolicyEnabled;
      return true;
    },
  });
  return { policies, ...report };
}

/** Merges patches into a repo map without mutating it; unknown repos are ignored. */
export function applyRepoFreshness(
  repos: Record<string, Repo>,
  patches: Record<string, RepoFreshnessPatch>,
): Record<string, Repo> {
  const next = { ...repos };
  for (const [name, patch] of Object.entries(patches)) {
    if (Object.hasOwn(repos, name)) next[name] = { ...repos[name], ...patch };
  }
  return next;
}

/** Merges profile metadata into tastemakers; note, weight and login stay untouched. */
export function applyUsersMetadata(
  tastemakers: readonly Tastemaker[],
  users: Record<string, UserMetadata>,
): Tastemaker[] {
  const byLogin = new Map(Object.entries(users).map(([k, v]) => [k.toLowerCase(), v]));
  return tastemakers.map((tm) => {
    const meta = byLogin.get(tm.login.toLowerCase());
    if (!meta) return tm;
    return {
      ...tm,
      displayName: meta.displayName,
      avatarUrl: meta.avatarUrl ?? tm.avatarUrl,
      bio: meta.bio,
    };
  });
}

export interface HydrateLibraryOptions extends Omit<ReposFreshnessOptions, "previousRepos"> {
  logins: readonly string[];
  /** Stored repos to refresh, in priority order (insertion order of the record). */
  repos: Record<string, Repo>;
  /** Repos that only lack the security policy, in priority order. */
  policyRepos?: readonly string[];
  /** Applies to `repos` and to `policyRepos`; what is beyond it is listed as `pending`. */
  maxRepos?: number;
}

export interface LibraryHydration {
  users: UsersMetadataResult;
  repos: ReposFreshnessResult;
  security: ReposSecurityPolicyResult;
}

/** Refreshes tastemaker profiles, then stored repos, then security policies. Never rejects for upstream failures. */
export async function hydrateLibraryMetadata(
  client: GraphqlClient,
  opts: HydrateLibraryOptions,
): Promise<LibraryHydration> {
  const {
    logins,
    repos,
    policyRepos = [],
    maxRepos = DEFAULT_HYDRATE_MAX_REPOS,
    ...rest
  } = opts;
  const names = Object.keys(repos);
  const cap = Math.max(0, Math.floor(maxRepos) || 0);

  const users = await fetchUsersMetadataBatch(client, logins, rest);
  // Whatever stopped the first run would stop the second one too.
  const selected = users.aborted ? [] : names.slice(0, cap);
  const freshness = await fetchReposFreshnessBatch(client, selected, {
    ...rest,
    previousRepos: repos,
  });
  freshness.pending.push(...names.slice(selected.length));
  if (users.aborted) freshness.aborted = users.aborted;

  const asked = freshness.aborted ? [] : policyRepos.slice(0, cap);
  const security = await fetchReposSecurityPolicyBatch(client, asked, rest);
  security.pending.push(...policyRepos.slice(asked.length));
  if (freshness.aborted) security.aborted = freshness.aborted;
  return { users, repos: freshness, security };
}
