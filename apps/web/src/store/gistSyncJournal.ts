/**
 * Keeps the waiting changes and the sync log of this device in `localStorage`, apart from the main
 * state, so that they survive a restart. The rules for what may be stored live in the core.
 */
import {
  addGistPending,
  appendGistSyncEvent,
  parseGistPendingQueue,
  parseGistSyncHistory,
  type GistPendingQueue,
  type GistSyncEvent,
  type GistSyncSection,
} from "@asterism/core";

export const GIST_SYNC_QUEUE_KEY = "asterism:gist-sync-queue";
export const GIST_SYNC_HISTORY_KEY = "asterism:gist-sync-history";

export interface GistSyncJournal {
  queue: GistPendingQueue | null;
  history: GistSyncEvent[];
}

const listeners = new Set<() => void>();
let cached: { raw: string; journal: GistSyncJournal } | undefined;

function readRaw(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The same object until something was written, as React asks of a snapshot. */
export function readGistSyncJournal(): GistSyncJournal {
  const queue = readRaw(GIST_SYNC_QUEUE_KEY);
  const history = readRaw(GIST_SYNC_HISTORY_KEY);
  const raw = `${queue}\n${history}`;
  if (cached?.raw !== raw) {
    cached = {
      raw,
      journal: { queue: parseGistPendingQueue(parse(queue)), history: parseGistSyncHistory(parse(history)) },
    };
  }
  return cached.journal;
}

export function subscribeGistSyncJournal(listener: () => void): () => void {
  listeners.add(listener);
  const storage = () => listener();
  window.addEventListener("storage", storage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", storage);
  };
}

function save(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A full or blocked storage costs the log, never the data.
  }
  for (const listener of listeners) listener();
}

export function noteGistPending(gistId: string, rows: ReadonlyArray<{ section: GistSyncSection; key: string }>): void {
  save(GIST_SYNC_QUEUE_KEY, addGistPending(readGistSyncJournal().queue, gistId, rows, new Date().toISOString()));
}

export function noteGistRetry(attempts: number, reason: string): void {
  const { queue } = readGistSyncJournal();
  if (queue) save(GIST_SYNC_QUEUE_KEY, parseGistPendingQueue({ ...queue, attempts, reason }));
}

export function clearGistPendingQueue(): void {
  if (readRaw(GIST_SYNC_QUEUE_KEY)) save(GIST_SYNC_QUEUE_KEY, null);
}

export function recordGistSyncEvent(event: Omit<GistSyncEvent, "at">): void {
  const next = appendGistSyncEvent(readGistSyncJournal().history, { ...event, at: new Date().toISOString() });
  save(GIST_SYNC_HISTORY_KEY, next);
}

/** For unlinking: nothing about the gist stays. */
export function clearGistSyncJournal(): void {
  save(GIST_SYNC_QUEUE_KEY, null);
  save(GIST_SYNC_HISTORY_KEY, null);
}
