import { notifyGistContentChange } from "../store/gistAutoStatus";
import { notePreferenceWrite } from "./preferenceWrites";
import {
  normalizeCurationHabitTargets,
  type CurationHabitGoalTargets,
} from "@asterism/core";

/** Where the studio keeps the reader's chosen weekly targets. */
export const CURATION_HABIT_GOALS_STORAGE_KEY = "asterism:curation-habit-goals";

const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"] as const;

/** Called with the normalized targets whenever this tab or another tab saves new ones. */
export type CurationHabitTargetsListener = (targets: CurationHabitGoalTargets) => void;

/** Every mounted subscriber in this tab: `storage` events only reach other tabs. */
const listeners = new Set<CurationHabitTargetsListener>();
let listeningForStorage = false;

function notifyCurationHabitTargets(targets: CurationHabitGoalTargets): void {
  for (const listener of Array.from(listeners)) listener(targets);
}

function onStorageEvent(event: StorageEvent): void {
  // A null key means that the whole storage was cleared.
  if (event.key !== null && event.key !== CURATION_HABIT_GOALS_STORAGE_KEY) return;
  // Read and normalize again from storage instead of trusting the event payload. Listeners only
  // update their view, never write, so an event from another tab cannot start a write loop.
  notifyCurationHabitTargets(readCurationHabitTargets());
}

/**
 * Subscribes to weekly target changes from this tab and from other tabs.
 *
 * Same-tab writes notify right after a successful save; other tabs arrive through `window.storage`
 * for this key (or a full storage clear with a null key) and are re-read through
 * `readCurationHabitTargets`. The returned function removes the listener.
 */
export function subscribeCurationHabitTargets(listener: CurationHabitTargetsListener): () => void {
  listeners.add(listener);
  if (
    !listeningForStorage &&
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
  ) {
    window.addEventListener("storage", onStorageEvent);
    listeningForStorage = true;
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    listeners.delete(listener);
    if (
      listeners.size === 0 &&
      listeningForStorage &&
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function"
    ) {
      window.removeEventListener("storage", onStorageEvent);
      listeningForStorage = false;
    }
  };
}

function defaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function hasForbiddenKey(record: Record<string, unknown>): boolean {
  return FORBIDDEN_KEYS.some((key) => Object.prototype.hasOwnProperty.call(record, key));
}

/**
 * Reads the saved weekly targets. A missing, corrupt or hostile payload yields the default
 * targets instead of an exception; only the three numeric target fields are ever read.
 */
export function readCurationHabitTargets(
  storage?: Pick<Storage, "getItem"> | null,
): CurationHabitGoalTargets {
  if (storage === null) return normalizeCurationHabitTargets(undefined);
  const store = storage ?? defaultStorage();
  if (!store) return normalizeCurationHabitTargets(undefined);
  let raw: string | null = null;
  try {
    raw = store.getItem(CURATION_HABIT_GOALS_STORAGE_KEY);
  } catch {
    return normalizeCurationHabitTargets(undefined);
  }
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return normalizeCurationHabitTargets(undefined);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return normalizeCurationHabitTargets(undefined);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return normalizeCurationHabitTargets(undefined);
  }
  const record = parsed as Record<string, unknown>;
  if (hasForbiddenKey(record)) return normalizeCurationHabitTargets(undefined);
  // Read the three fields one by one; the stored payload is never spread or echoed back.
  return normalizeCurationHabitTargets({
    newStars: record.newStars as number,
    notesWritten: record.notesWritten as number,
    queueReviews: record.queueReviews as number,
  });
}

const readForSync = (storage?: Pick<Storage, "getItem">) => {
  const { newStars, notesWritten, queueReviews } = readCurationHabitTargets(storage);
  return { "goals.newStars": newStars, "goals.notesWritten": notesWritten, "goals.queueReviews": queueReviews };
};

/**
 * Saves the weekly targets as a tiny payload that holds nothing else: no names, notes, tokens
 * or secrets. Storage errors (quota, blocked storage) are swallowed and reported as false.
 */
export function writeCurationHabitTargets(
  targets: Partial<CurationHabitGoalTargets> | null | undefined,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  if (storage === null) return false;
  const store = storage ?? defaultStorage();
  if (!store) return false;
  const safe = normalizeCurationHabitTargets(targets);
  const payload = JSON.stringify({
    version: 1,
    newStars: safe.newStars,
    notesWritten: safe.notesWritten,
    queueReviews: safe.queueReviews,
  });
  const previous = storage === undefined ? readForSync() : undefined;
  try {
    store.setItem(CURATION_HABIT_GOALS_STORAGE_KEY, payload);
    if (previous) notePreferenceWrite(true, readForSync(), readForSync, previous);
    notifyGistContentChange();
    notifyCurationHabitTargets(safe);
    return true;
  } catch {
    return false;
  }
}
