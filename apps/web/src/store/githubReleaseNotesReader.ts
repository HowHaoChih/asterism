import { GitHubClient, type GitHubClientOptions } from "@asterism/core";

/** Reads the latest releases of `owner/name`, as GitHub sends them. Rejects with `GitHubApiError`. */
export type ReleaseNotesReader = (repoFullName: string, signal?: AbortSignal) => Promise<unknown[]>;

/** GitHub sends every file of a release along, so more of them could pass the 8 MiB limit of the bridge. */
export const RELEASE_NOTES_PAGE_SIZE = 20;

/** `.` and `..` would change the path of the request. */
const REPO_NAME = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/;

/** Only the fields that are shown reach the cache. */
function projectReleases(data: unknown): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((release: Record<string, unknown> | null) => ({
    tag_name: release?.tag_name,
    name: release?.name,
    body: release?.body,
    published_at: release?.published_at,
    prerelease: release?.prerelease,
    draft: release?.draft,
    html_url: release?.html_url,
    author: { login: (release?.author as { login?: unknown } | null)?.login },
  }));
}

export function createReleaseNotesReader(options: GitHubClientOptions): ReleaseNotesReader {
  return async (repoFullName, signal) => {
    if (!REPO_NAME.test(repoFullName)) throw new Error("Invalid repository name");
    const { data } = await new GitHubClient(options).getJson<unknown[]>(
      `https://api.github.com/repos/${repoFullName}/releases?per_page=${RELEASE_NOTES_PAGE_SIZE}`,
      undefined,
      { signal, validate: Array.isArray, cacheProjection: projectReleases },
    );
    return data ?? [];
  };
}

/**
 * The way to GitHub for the release notes in the drawer, which sits far away from the store.
 * `useAsterism` publishes it while live mode has a GitHub connection and takes it back otherwise.
 * The token stays inside, and nothing is ever written. Read it with `useSyncExternalStore`.
 */
let reader: ReleaseNotesReader | null = null;
const listeners = new Set<() => void>();

export function publishReleaseNotesReader(next: ReleaseNotesReader | null): void {
  if (next === reader) return;
  reader = next;
  for (const listener of [...listeners]) listener();
}

export function getReleaseNotesReader(): ReleaseNotesReader | null {
  return reader;
}

export function subscribeReleaseNotesReader(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
