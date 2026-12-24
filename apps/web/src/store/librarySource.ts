import type { UnifiedStarLibraryState } from "./starCollections";

/**
 * The state behind the starred library, for lazy tools that sit far away from the store.
 * `useAsterism` publishes it after every change. Read it with `useSyncExternalStore`.
 */
let source: UnifiedStarLibraryState | null = null;
const listeners = new Set<() => void>();

export function publishLibrarySource(next: UnifiedStarLibraryState): void {
  if (next === source) return;
  source = next;
  for (const listener of listeners) listener();
}

export function getLibrarySource(): UnifiedStarLibraryState | null {
  return source;
}

export function subscribeLibrarySource(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
