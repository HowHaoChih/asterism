/** Sorting for the saved library. Pure functions. */
import type { Decision, Repo } from "@asterism/core";

export type LibrarySortKey = "recent" | "stars" | "pushed" | "name";

export const LIBRARY_SORT_KEYS: readonly LibrarySortKey[] = ["recent", "stars", "pushed", "name"];

/** One collator for every comparison: `localeCompare` with options would build one each time. */
const NAMES = new Intl.Collator("en", { sensitivity: "base" });

function timeOf(value: string | undefined): number {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? -1 : time;
}

/**
 * Returns a new sorted list. Repositories without metadata sort last for stars / last push,
 * and ties fall back to the most recently saved.
 */
export function sortLibrary(
  decisions: readonly Decision[],
  repos: Record<string, Repo>,
  key: LibrarySortKey,
): Decision[] {
  const recent = (a: Decision, b: Decision) => b.decidedAt.localeCompare(a.decidedAt);
  if (key === "recent") return [...decisions].sort(recent);
  if (key === "name") return [...decisions].sort((a, b) => NAMES.compare(a.repo, b.repo));
  // Looked up once per repository; a large library compares each of them a dozen times.
  const valueOf = (repo: Repo | undefined) =>
    key === "stars" ? (repo?.stars ?? -1) : timeOf(repo?.pushedAt);
  return decisions
    .map((decision) => ({ decision, value: valueOf(repos[decision.repo]) }))
    .sort((a, b) => b.value - a.value || recent(a.decision, b.decision))
    .map(({ decision }) => decision);
}
