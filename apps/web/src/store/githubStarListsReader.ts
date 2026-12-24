import type { GithubListsFetchResult } from "@asterism/core";

/** Reads the Star Lists of the connected account. A failure travels in the result. */
export type StarListsReader = (signal?: AbortSignal) => Promise<GithubListsFetchResult>;

/**
 * The way to GitHub for the Star Lists import, which sits far away from the store. `useAsterism`
 * publishes it while live mode has a GitHub connection and takes it back otherwise. The token
 * stays inside, and nothing is ever written. Read it with `useSyncExternalStore`.
 */
let reader: StarListsReader | null = null;
const listeners = new Set<() => void>();

export function publishStarListsReader(next: StarListsReader | null): void {
  if (next === reader) return;
  reader = next;
  for (const listener of [...listeners]) listener();
}

export function getStarListsReader(): StarListsReader | null {
  return reader;
}

export function subscribeStarListsReader(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
