import { normalizeSpacedReviewState, type SpacedReviewState } from "@asterism/core";

/** Where the review dates live in `localStorage`. Names, dates and grades only, never a note. */
export const SPACED_REVIEW_STORAGE_KEY = "asterism:spaced-review";

/**
 * Projects that left the reading queue keep their dates, so that they continue where they were
 * when they come back. The ones that were touched last stay.
 */
export const MAX_SPACED_REVIEW_RECORDS = 500;

const FORBIDDEN_KEYS = ["__proto__", "constructor", "prototype"];

const recordKey = (fullName: string) => fullName.toLowerCase();

/** The local storage, or null when the browser refuses to expose it. */
function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The saved reviews. A broken payload costs its broken records, never the app. */
export function readSpacedReviews(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): SpacedReviewState[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage?.getItem(SPACED_REVIEW_STORAGE_KEY) ?? "null");
  } catch {
    return [];
  }
  const list = (parsed as { reviews?: unknown } | null)?.reviews;
  const records = new Map<string, SpacedReviewState>();
  for (const raw of Array.isArray(list) ? (list as unknown[]) : []) {
    if (raw && FORBIDDEN_KEYS.some((key) => Object.prototype.hasOwnProperty.call(raw, key))) continue;
    const record = normalizeSpacedReviewState(raw);
    if (record && !records.has(recordKey(record.fullName))) records.set(recordKey(record.fullName), record);
    if (records.size === MAX_SPACED_REVIEW_RECORDS) break;
  }
  return [...records.values()];
}

/** Saves the reviews. Returns false when the browser refuses, for example with a full quota. */
export function writeSpacedReviews(
  reviews: readonly SpacedReviewState[],
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      SPACED_REVIEW_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        reviews: reviews.slice(0, MAX_SPACED_REVIEW_RECORDS).flatMap((r) => normalizeSpacedReviewState(r) ?? []),
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function findSpacedReview(
  reviews: readonly SpacedReviewState[],
  fullName: string,
): SpacedReviewState | null {
  return reviews.find((review) => recordKey(review.fullName) === recordKey(fullName)) ?? null;
}

/** Puts the record of one project on top, or removes it with null. */
export function replaceSpacedReview(
  reviews: readonly SpacedReviewState[],
  fullName: string,
  record: SpacedReviewState | null,
): SpacedReviewState[] {
  const rest = reviews.filter((review) => recordKey(review.fullName) !== recordKey(fullName));
  return record ? [record, ...rest] : rest;
}
