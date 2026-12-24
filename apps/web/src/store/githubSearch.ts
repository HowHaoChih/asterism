import { GitHubClient, type HttpPort } from "@asterism/core";

export interface GithubSearchPage {
  /** As GitHub sent them; whoever reads them has to check them. */
  items: unknown[];
  /** There are more results than these, or GitHub ran out of time. */
  more: boolean;
}

/** Sends one read-only search. Rejects with a core error when it cannot. */
export type GithubSearch = (
  kind: "issues" | "repositories",
  query: string,
  options: { perPage: number; signal?: AbortSignal },
) => Promise<GithubSearchPage>;

/**
 * Searches with the token of the reader, which `GitHubClient` sends to api.github.com only.
 * Results stay in memory. The search has its own small quota (30 requests a minute), so it has
 * its own client: running out of it must not stop a sync. It never retries, because waiting for
 * that quota takes longer than anybody watches a skeleton.
 */
export function createGithubSearch(http: HttpPort, token: string): GithubSearch {
  const client = new GitHubClient({ http, token, maxRetries: 0 });
  return async (kind, query, { perPage, signal }) => {
    const params = new URLSearchParams({ q: query, sort: "updated", order: "desc", per_page: String(perPage) });
    const { data } = await client.getJson<{
      items: unknown[];
      total_count?: number;
      incomplete_results?: boolean;
    }>(`https://api.github.com/search/${kind}?${params}`, undefined, {
      signal,
      validate: (body) => Array.isArray((body as { items?: unknown } | null)?.items),
    });
    return {
      items: data.items,
      more: data.incomplete_results === true || (data.total_count ?? 0) > data.items.length,
    };
  };
}

/**
 * The way to the GitHub search for lazy tools that sit far away from the store. `useAsterism`
 * publishes it while live mode has a GitHub connection and takes it back otherwise. The token
 * stays inside. Read it with `useSyncExternalStore`.
 */
let search: GithubSearch | null = null;
const listeners = new Set<() => void>();

export function publishGithubSearch(next: GithubSearch | null): void {
  if (next === search) return;
  search = next;
  for (const listener of listeners) listener();
}

export function getGithubSearch(): GithubSearch | null {
  return search;
}

export function subscribeGithubSearch(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
