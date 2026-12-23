/** Browser bookmarks the user ticked go into the library, with their folders as tags. */
import type { AsterismState } from "@asterism/core";
import { repoKey } from "./starCollections";
import { applyStarImport, type StarImportStats } from "./starManager";
import { applyUndoDecision } from "./stateTransitions";

export interface BookmarkImportEntry {
  /** `owner/name`, already validated by the parser. */
  fullName: string;
  tags: readonly string[];
}

/**
 * Merges the picked bookmarks like any other import: repositories already in the library are not
 * saved twice, and their notes and tags are only ever added to. Unlike a whole file, every entry
 * here was chosen by hand, so one that was skipped earlier comes back.
 */
export function applyBookmarkImport(
  state: AsterismState,
  entries: readonly BookmarkImportEntry[],
  now: string,
): { state: AsterismState; stats: StarImportStats } {
  const merged = new Map<string, { fullName: string; tags: Set<string> }>();
  for (const { fullName, tags } of entries) {
    const key = repoKey(fullName);
    const entry = merged.get(key);
    if (entry) tags.forEach((tag) => entry.tags.add(tag));
    else merged.set(key, { fullName, tags: new Set(tags) });
  }
  let next = state;
  for (const [name, { decision }] of Object.entries(state.decisions)) {
    if (decision === "skip" && merged.has(repoKey(name))) next = applyUndoDecision(next, name, now);
  }
  return applyStarImport(
    next,
    {
      format: "bookmarks_html",
      entries: Array.from(merged.values(), ({ fullName, tags }) => ({
        fullName,
        tags: [...tags],
        collections: [],
        note: "",
      })),
      collections: [],
      warnings: [],
      skippedCount: 0,
    },
    now,
    [],
  );
}
