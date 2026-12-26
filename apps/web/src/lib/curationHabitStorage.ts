import { notifyGistContentChange } from "../store/gistAutoStatus";
import {
  normalizeCurationHabitTargets,
  type CurationHabitGoalTargets,
} from "@asterism/core";

/** Where the studio keeps the reader's chosen weekly targets. */
export const CURATION_HABIT_GOALS_STORAGE_KEY = "asterism:curation-habit-goals";

const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"] as const;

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
  try {
    store.setItem(CURATION_HABIT_GOALS_STORAGE_KEY, payload);
    notifyGistContentChange();
    return true;
  } catch {
    return false;
  }
}
