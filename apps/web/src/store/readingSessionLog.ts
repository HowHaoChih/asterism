/**
 * The reading session log of this browser.
 *
 * The focus timer adds a session when a block or a break is over, and the reading queue shows
 * what they add up to. Nothing leaves the browser: the log is no part of backups or sync.
 * Read it with `useSyncExternalStore`.
 */
import {
  addReadingSession,
  normalizeReadingSessionLog,
  type ReadingSession,
  type ReadingSessionInput,
} from "@asterism/core";

/** Where the log lives in `localStorage`. Times, durations and project names, never a note. */
export const READING_SESSION_STORAGE_KEY = "asterism:reading-sessions";

/** Characters the saved log may take. It shares about five million with the rest of the app. */
export const MAX_READING_SESSION_LOG_CHARS = 600_000;

export interface ReadingSessionLogSnapshot {
  /** The newest first. */
  sessions: readonly ReadingSession[];
  /** False when the browser refused the last change. It then lasts until the window closes. */
  saved: boolean;
}

/** What the snapshot was read from. */
let source: string | null = null;
let snapshot: ReadingSessionLogSnapshot = { sessions: [], saved: true };
const listeners = new Set<() => void>();

function readStorage(): string | null {
  try {
    return localStorage.getItem(READING_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(text: string): boolean {
  try {
    localStorage.setItem(READING_SESSION_STORAGE_KEY, text);
    return true;
  } catch {
    return false;
  }
}

/** A broken payload costs its broken records, never the app. */
function parseLog(text: string | null): ReadingSession[] {
  if (text === null) return [];
  try {
    return normalizeReadingSessionLog((JSON.parse(text) as { sessions?: unknown } | null)?.sessions);
  } catch {
    return [];
  }
}

/** The newest sessions that fit, as text. The id follows from the rest and is left out. */
function serializeLog(sessions: readonly ReadingSession[]): string {
  const records: string[] = [];
  let size = 0;
  for (const { id: _, ...record } of sessions) {
    const text = JSON.stringify(record);
    size += text.length + 1;
    if (size > MAX_READING_SESSION_LOG_CHARS) break;
    records.push(text);
  }
  return `{"version":1,"sessions":[${records.join(",")}]}`;
}

/** The log as it is saved now, also after a change in another window. */
export function getReadingSessionLog(): ReadingSessionLogSnapshot {
  const text = readStorage();
  if (text !== source) {
    source = text;
    snapshot = { sessions: parseLog(text), saved: true };
  }
  return snapshot;
}

export function subscribeReadingSessionLog(listener: () => void): () => void {
  // A null key means that everything was cleared.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === READING_SESSION_STORAGE_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Adds a session that is over. One that is too short or damaged changes nothing. */
export function recordReadingSession(session: ReadingSessionInput): void {
  const before = getReadingSessionLog().sessions;
  const sessions = addReadingSession(before, session);
  const known = new Set(before.map(({ id }) => id));
  if (sessions.every(({ id }) => known.has(id))) return;
  const text = serializeLog(sessions);
  const saved = writeStorage(text);
  if (saved) source = text;
  snapshot = { sessions, saved };
  for (const listener of listeners) listener();
}
