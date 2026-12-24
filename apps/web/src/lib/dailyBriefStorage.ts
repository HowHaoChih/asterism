/**
 * Remembers on which local days the daily brief was marked as done. Only days are stored, no
 * project and no action.
 *
 * Reading never throws and trusts nothing: a corrupt or foreign payload costs the reader a check
 * mark, never the app.
 */
export const DAILY_BRIEF_STORAGE_KEY = "asterism:daily-brief";

/** Days kept. Only today matters; the others cover a journey across time zones. */
export const DAILY_BRIEF_KEPT_DAYS = 14;

const DAY = /^\d{4}-\d\d-\d\d$/;

/** A real calendar day; February 30th is refused. */
export function isDailyBriefDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value);
}

/** The calendar day on the reader's clock, as `YYYY-MM-DD`. */
export function localDay(date: Date = new Date()): string {
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** One key per library: the demo and each account keep their own check marks. */
export function dailyBriefStorageKey(scope: string): string {
  const safe = scope.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);
  return `${DAILY_BRIEF_STORAGE_KEY}:${safe || "default"}`;
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored text as it is, so that two readings can be compared. Null when there is none. */
export function readDailyBriefText(
  scope: string,
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): string | null {
  try {
    return storage?.getItem(dailyBriefStorageKey(scope)) ?? null;
  } catch {
    return null;
  }
}

/** The days in a stored text, newest first. */
export function parseDailyBriefDays(text: string | null): string[] {
  try {
    const done = (JSON.parse(text ?? "null") as { done?: unknown } | null)?.done;
    if (!Array.isArray(done)) return [];
    return [...new Set(done.filter(isDailyBriefDay))].sort().reverse().slice(0, DAILY_BRIEF_KEPT_DAYS);
  } catch {
    return [];
  }
}

/** Marks a day or takes the mark back. Returns false when the browser refuses to store it. */
export function writeDailyBriefDay(
  scope: string,
  day: string,
  done: boolean,
  storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage(),
): boolean {
  if (!storage || !isDailyBriefDay(day)) return false;
  // Read again right before writing, so that a mark from another window is kept.
  const others = parseDailyBriefDays(readDailyBriefText(scope, storage)).filter((known) => known !== day);
  const days = done ? [day, ...others.slice(0, DAILY_BRIEF_KEPT_DAYS - 1)] : others;
  try {
    storage.setItem(dailyBriefStorageKey(scope), JSON.stringify({ version: 1, done: days }));
    return true;
  } catch {
    return false;
  }
}
