/**
 * Where the sync budget panel gets its figures.
 *
 * The HTTP port and the token live in the `useAsterism` hook. The hook registers a reader here,
 * so the panel in Settings can ask GitHub without ever holding the token itself.
 */
import type { SyncBudgetSnapshot } from "@asterism/core";

export interface SyncBudgetSource {
  /** True when requests carry a token, be it entered here or held by the local bridge. */
  authenticated: boolean;
  /** The body of `GET /rate_limit`. GitHub does not count this request. */
  readRateLimit(signal: AbortSignal): Promise<unknown>;
}

interface SyncBudgetSourceState {
  source: SyncBudgetSource | null;
  /** Last figures read through `source`, kept in memory while Settings is closed. */
  snapshot: SyncBudgetSnapshot | null;
}

let state: SyncBudgetSourceState = { source: null, snapshot: null };
const listeners = new Set<() => void>();

function update(next: SyncBudgetSourceState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

/** Registers the reader. Figures of the previous one are dropped: they may be another account's. */
export function setSyncBudgetSource(source: SyncBudgetSource | null): void {
  update({ source, snapshot: null });
}

/** Keeps the figures, unless the reader they came from has been replaced meanwhile. */
export function rememberSyncBudget(source: SyncBudgetSource, snapshot: SyncBudgetSnapshot): void {
  if (state.source === source) update({ source, snapshot });
}

export const getSyncBudgetState = (): SyncBudgetSourceState => state;

export function subscribeSyncBudget(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
