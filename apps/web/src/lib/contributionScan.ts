import {
  buildContributionIssueQuery,
  buildContributionRepoQuery,
  selectContributionRepos,
  type ContributionRepo,
} from "@asterism/core";
import type { GithubSearch } from "../store/githubSearch";

export interface ContributionScope {
  /** Only the reader's starred projects; otherwise popular public ones. */
  starredOnly: boolean;
  /** Empty for every language. */
  language: string;
  /** Empty for every topic. */
  topic: string;
}

export interface ContributionScan {
  /** As GitHub sent them. */
  issues: unknown[];
  /** What the search told about the projects the reader did not star. */
  repos: ContributionRepo[];
  /** Projects that were searched, and how many matched the scope. */
  searched: number;
  available: number;
  /** A search found more issues than it returned. */
  more: boolean;
  /** Some projects could not be searched. */
  incomplete: boolean;
}

/** The query stays short enough for an address, and GitHub accepts this many names. */
const REPOS_PER_SEARCH = 40;
/** GitHub allows 30 searches a minute. */
const MAX_STARRED_SEARCHES = 3;
const MAX_FOUND_REPOS = 80;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function readRepo(raw: unknown): ContributionRepo[] {
  if (!isRecord(raw) || typeof raw.full_name !== "string") return [];
  return [
    {
      fullName: raw.full_name,
      language: typeof raw.language === "string" ? raw.language : null,
      pushedAt: typeof raw.pushed_at === "string" ? raw.pushed_at : null,
    },
  ];
}

/** Rejects only when nothing at all could be read, or after an abort. */
export async function scanContributions(
  search: GithubSearch,
  starred: readonly ContributionRepo[],
  scope: ContributionScope,
  signal: AbortSignal,
): Promise<ContributionScan> {
  let found: ContributionRepo[] = [];
  let candidates: ContributionRepo[];
  if (scope.starredOnly) {
    candidates = selectContributionRepos(starred, scope);
  } else {
    const page = await search("repositories", buildContributionRepoQuery(scope), {
      perPage: MAX_FOUND_REPOS,
      signal,
    });
    found = page.items.flatMap(readRepo);
    candidates = selectContributionRepos(found);
  }

  const chosen = candidates.slice(0, REPOS_PER_SEARCH * MAX_STARRED_SEARCHES);
  const queries: string[] = [];
  for (let i = 0; i < chosen.length; i += REPOS_PER_SEARCH) {
    const query = buildContributionIssueQuery(chosen.slice(i, i + REPOS_PER_SEARCH).map((repo) => repo.fullName));
    if (query) queries.push(query);
  }
  const results = await Promise.allSettled(
    queries.map((query) => search("issues", query, { perPage: 100, signal })),
  );
  signal.throwIfAborted();
  const pages = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
  // GitHub answers 422 when it knows none of the projects, for example after they were renamed.
  const failure = errors.find((error) => (error as { status?: unknown } | null)?.status !== 422);
  if (pages.length === 0 && failure !== undefined) throw failure;
  return {
    issues: pages.flatMap((page) => page.items),
    repos: found,
    searched: chosen.length,
    available: candidates.length,
    more: pages.some((page) => page.more),
    incomplete: errors.length > 0,
  };
}
