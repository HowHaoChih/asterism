import { normalizeContributionSteps, type ContributionBlueprintStep } from "@asterism/core";
import { REPO_FULL_NAME_RE, repoKey } from "../store/starCollections";

/**
 * The finished steps of each contribution checklist, kept in this browser under its `repoKey`.
 *
 * Reading never throws: a broken payload counts as empty, and unknown steps are dropped.
 */
export const CONTRIBUTION_BLUEPRINT_STORAGE_KEY = "asterism:contribution-blueprints";

/** The entries that were changed longest ago leave first. */
export const MAX_CONTRIBUTION_BLUEPRINTS = 5000;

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
    const stored: unknown = JSON.parse(storage?.getItem(CONTRIBUTION_BLUEPRINT_STORAGE_KEY) ?? "null");
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return new Map();
    return new Map(Object.entries(stored).filter(([key]) => REPO_FULL_NAME_RE.test(key)));
  } catch {
    return new Map();
  }
}

export function readContributionSteps(
  repo: string,
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): ContributionBlueprintStep[] {
  return normalizeContributionSteps(readEntries(storage).get(repoKey(repo)));
}

/** How many projects have a checklist with at least one finished step. */
export function countContributionChecklists(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): number {
  return [...readEntries(storage).values()].filter((steps) => normalizeContributionSteps(steps).length > 0)
    .length;
}

/** Returns false when the change could not be stored and only lasts as long as the page. */
export function writeContributionSteps(
  repo: string,
  steps: readonly ContributionBlueprintStep[],
  storage: Pick<Storage, "getItem" | "setItem"> | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  // Read again right before writing, so changes from another window are kept.
  const entries = readEntries(storage);
  const key = repoKey(repo);
  entries.delete(key);
  const next = normalizeContributionSteps(steps);
  if (next.length > 0) entries.set(key, next);
  try {
    storage.setItem(
      CONTRIBUTION_BLUEPRINT_STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...entries].slice(-MAX_CONTRIBUTION_BLUEPRINTS))),
    );
    return true;
  } catch {
    return false;
  }
}
