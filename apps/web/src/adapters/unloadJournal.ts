/**
 * A page that is reloading or closing cannot wait for an asynchronous write (IndexedDB or a
 * native command), so whatever is still unsaved is written to `localStorage`, which is
 * synchronous. The next load replays it and removes it. Only the top-level fields that changed
 * since the last committed state are kept, to stay well inside the `localStorage` quota.
 */
import type { AsterismState } from "@asterism/core";

export const UNLOAD_JOURNAL_KEY = "asterism_v2_unload_journal";
export const DESKTOP_UNLOAD_JOURNAL_KEY = "asterism_v2_unload_journal_desktop";

export interface UnloadJournal {
  writerId: string;
  /** Revision the writer had last read or written. */
  baseRevision: number;
  /** Highest revision the writer's own pending saves can reach. */
  revision: number;
  savedAt: number;
  set: Record<string, unknown>;
  removed: string[];
}

type Fields = Record<string, unknown>;

/**
 * `state` is immutable in the store, so an unchanged field keeps its reference.
 *
 * `committed` is null while nothing is known to be stored (first run): then every field is
 * unsaved, even while a save that holds them is still running, because it may never finish.
 */
export function diffState(
  committed: AsterismState | null,
  inFlight: AsterismState | null,
  state: AsterismState,
): Pick<UnloadJournal, "set" | "removed"> {
  const next = state as unknown as Fields;
  const known = [committed, inFlight].filter(Boolean) as unknown as Fields[];
  const set: Fields = {};
  for (const [name, value] of Object.entries(next)) {
    if (!committed || known.some((base) => base[name] !== value)) set[name] = value;
  }
  const removed = new Set<string>();
  for (const base of known) {
    for (const name of Object.keys(base)) if (next[name] === undefined) removed.add(name);
  }
  return { set, removed: [...removed] };
}

export function applyJournal(stored: AsterismState | null, journal: UnloadJournal): AsterismState {
  const out: Fields = { ...(stored as unknown as Fields | null), ...journal.set };
  for (const name of journal.removed) delete out[name];
  return out as unknown as AsterismState;
}

export function writeUnloadJournal(key: string, journal: UnloadJournal): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(journal));
    return true;
  } catch (err) {
    console.warn("[asterism] could not keep the unsaved changes for the next load:", err);
    return false;
  }
}

export function readUnloadJournal(key: string): UnloadJournal | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<UnloadJournal> | null;
    const valid =
      typeof value?.writerId === "string" &&
      typeof value.baseRevision === "number" &&
      typeof value.revision === "number" &&
      typeof value.savedAt === "number" &&
      typeof value.set === "object" &&
      value.set !== null &&
      Array.isArray(value.removed);
    return valid ? (value as UnloadJournal) : null;
  } catch {
    return null;
  }
}

export function removeUnloadJournal(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage is blocked; there is nothing to remove then.
  }
}
