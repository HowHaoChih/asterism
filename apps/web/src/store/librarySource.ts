import type { AsterismState } from "@asterism/core";
import type { UnifiedStarLibraryState } from "./starCollections";

/** The library together with the last known releases of its projects. */
export type LibrarySource = UnifiedStarLibraryState & Pick<AsterismState, "releaseRadar">;

/**
 * The state behind the starred library, for lazy tools that sit far away from the store.
 * `useAsterism` publishes it after every change. Read it with `useSyncExternalStore`.
 */
let source: LibrarySource | null = null;
const listeners = new Set<() => void>();

export function publishLibrarySource(next: LibrarySource): void {
  if (next === source) return;
  source = next;
  for (const listener of listeners) listener();
}

export function getLibrarySource(): LibrarySource | null {
  return source;
}

export function subscribeLibrarySource(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
