import type { Repo } from "@asterism/core";

export interface PublicStars {
  /** The newest stars first. */
  repos: Repo[];
  /** There may be older stars that were not read. */
  truncated: boolean;
}

/** Reads the public stars of one GitHub account. Rejects with a core error when it cannot. */
export type PublicStarsReader = (login: string, signal?: AbortSignal) => Promise<PublicStars>;

/**
 * The way to GitHub for lazy tools that sit far away from the store. `useAsterism` publishes it
 * while live mode has a GitHub connection and takes it back otherwise. The token stays inside.
 * Read it with `useSyncExternalStore`.
 */
let reader: PublicStarsReader | null = null;
const listeners = new Set<() => void>();

export function publishPublicStarsReader(next: PublicStarsReader | null): void {
  if (next === reader) return;
  reader = next;
  for (const listener of listeners) listener();
}

export function getPublicStarsReader(): PublicStarsReader | null {
  return reader;
}

export function subscribePublicStarsReader(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
