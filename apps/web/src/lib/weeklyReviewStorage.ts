import { parseWeeklyReviewActionId } from "@asterism/core";

/**
 * Remembers the weekly review between visits: which actions the week was planned with, which are
 * checked, and the step the reader left off at. Nothing else is stored.
 *
 * Reading never throws and trusts nothing: every field is read and checked on its own, so a
 * corrupt, foreign or hostile payload costs the reader some check marks, never the app.
 */
export const WEEKLY_REVIEW_STORAGE_KEY = "asterism:weekly-review";

/** Weeks kept, the current one included. Older ones only serve to avoid repeated advice. */
export const WEEKLY_REVIEW_KEPT_WEEKS = 5;
/** More ids than any plan has; a larger list did not come from the planner. */
const MAX_IDS = 60;
const MAX_STEP = 20;

export interface WeeklyReviewRecord {
  /** Action ids the week was planned with, in order. */
  planned: string[];
  /** The focus list of the week, in order. */
  focus: string[];
  /** Checked action ids. */
  done: string[];
  /** The step the reader last looked at. */
  step: number;
}

export type WeeklyReviewWeeks = Map<string, WeeklyReviewRecord>;

type Store = Pick<Storage, "getItem" | "setItem">;

const WEEK_KEY = /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/;

export const emptyWeeklyReviewRecord = (): WeeklyReviewRecord => ({
  planned: [],
  focus: [],
  done: [],
  step: 0,
});

/** One key per library: the demo and each account keep their own check marks. */
export function weeklyReviewStorageKey(scope: string): string {
  const safe = scope.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60);
  return `${WEEKLY_REVIEW_STORAGE_KEY}:${safe || "default"}`;
}

function defaultStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Unique ids the planner could have written. */
function readIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.slice(0, MAX_IDS * 4).filter((id) => parseWeeklyReviewActionId(id) !== null);
  return [...new Set(ids as string[])].slice(0, MAX_IDS);
}

function readRecord(value: unknown): WeeklyReviewRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const { step } = raw;
  return {
    planned: readIds(raw.planned),
    focus: readIds(raw.focus),
    done: readIds(raw.done),
    step: Number.isInteger(step) && (step as number) >= 0 && (step as number) <= MAX_STEP ? (step as number) : 0,
  };
}

/** The saved weeks, newest first. */
export function readWeeklyReviewWeeks(
  scope: string,
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): WeeklyReviewWeeks {
  const weeks: WeeklyReviewWeeks = new Map();
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(weeklyReviewStorageKey(scope)) ?? "null");
    if (!parsed || typeof parsed !== "object") return weeks;
    const saved = (parsed as { weeks?: unknown }).weeks;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return weeks;
    const entries = Object.entries(saved)
      .filter(([week]) => WEEK_KEY.test(week))
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .slice(0, WEEKLY_REVIEW_KEPT_WEEKS);
    for (const [week, value] of entries) {
      const record = readRecord(value);
      if (record) weeks.set(week, record);
    }
  } catch {
    // Blocked storage or broken JSON: start with a clean week.
  }
  return weeks;
}

/** Saves one week next to the others. Returns false when the browser refuses to store it. */
export function writeWeeklyReviewWeek(
  scope: string,
  week: string,
  record: WeeklyReviewRecord,
  storage: Store | null = defaultStorage(),
): boolean {
  const safe = readRecord(record);
  if (!storage || !safe || !WEEK_KEY.test(week)) return false;
  const weeks = [...readWeeklyReviewWeeks(scope, storage).set(week, safe)]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, WEEKLY_REVIEW_KEPT_WEEKS);
  try {
    storage.setItem(
      weeklyReviewStorageKey(scope),
      JSON.stringify({ version: 1, weeks: Object.fromEntries(weeks) }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Everything checked in the weeks before `week`. */
export function recentlyDoneActionIds(weeks: WeeklyReviewWeeks, week: string): string[] {
  return [...new Set([...weeks].flatMap(([key, record]) => (key < week ? record.done : [])))];
}
