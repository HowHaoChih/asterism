/** Sorting for the saved library. Pure functions. */
import type { Decision, Repo } from "@asterism/core";

export type LibrarySortKey = "recent" | "stars" | "pushed" | "name";

export const LIBRARY_SORT_KEYS: readonly LibrarySortKey[] = ["recent", "stars", "pushed", "name"];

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
  return [...decisions].sort((a, b) => {
    switch (key) {
      case "recent":
        return recent(a, b);
      case "stars":
        return (repos[b.repo]?.stars ?? -1) - (repos[a.repo]?.stars ?? -1) || recent(a, b);
      case "pushed":
        return timeOf(repos[b.repo]?.pushedAt) - timeOf(repos[a.repo]?.pushedAt) || recent(a, b);
      case "name":
        return a.repo.localeCompare(b.repo, "en", { sensitivity: "base" });
    }
  });
}
