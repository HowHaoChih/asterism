import {
  normalizeDecisionReviewState,
  type DecisionReviewState,
} from "@asterism/core";
import { REPO_FULL_NAME_RE, repoKey } from "../store/starCollections";

/**
 * The review settings of each project, kept in this browser under its `repoKey`.
 *
 * Reading never throws: a broken payload counts as empty and a broken field takes its default.
 * Only an interval and two dates are stored, never notes or remarks.
 */
export const DECISION_REVIEW_STORAGE_KEY = "asterism:decision-reviews";

/** The entries that were changed longest ago leave first. */
export const MAX_DECISION_REVIEWS = 5000;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored entries, oldest change first, not validated yet. */
function readEntries(storage: Pick<Storage, "getItem"> | null): Map<string, unknown> {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(DECISION_REVIEW_STORAGE_KEY) ?? "null");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return new Map();
    return new Map(Object.entries(stored).filter(([key]) => REPO_FULL_NAME_RE.test(key)));
  } catch {
    return new Map();
  }
}

export function readDecisionReview(
  repo: string,
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): DecisionReviewState {
  return normalizeDecisionReviewState(readEntries(storage).get(repoKey(repo)));
}

/** Returns false when the change could not be stored and only lasts as long as the page. */
export function writeDecisionReview(
  repo: string,
  state: DecisionReviewState,
  storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  // Read again right before writing, so changes from another window are kept.
  const entries = readEntries(storage);
  const key = repoKey(repo);
  entries.delete(key);
  const next = normalizeDecisionReviewState(state);
  if (next.interval !== "auto" || next.lastReviewedAt || next.snoozedUntil) entries.set(key, next);
  try {
    storage.setItem(
      DECISION_REVIEW_STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...entries].slice(-MAX_DECISION_REVIEWS))),
    );
    return true;
  } catch {
    return false;
  }
}
