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

/** Repositories for one collection, found by its name or created. */
export interface CollectionImportEntry {
  name: string;
  repoFullNames: readonly string[];
}

/**
 * Merges the picked bookmarks like any other import: repositories already in the library are not
 * saved twice, and their notes and tags are only ever added to. Unlike a whole file, every entry
 * here was chosen by hand, so one that was skipped earlier comes back.
 *
 * `collections` are only ever added to: one whose name is in use gets the repositories it lacks,
 * the others are created with the id at the same place in `collectionIds`.
 */
export function applyBookmarkImport(
  state: AsterismState,
  entries: readonly BookmarkImportEntry[],
  now: string,
  collections: readonly CollectionImportEntry[] = [],
  collectionIds: readonly string[] = [],
): { state: AsterismState; stats: StarImportStats } {
  const merged = new Map<string, { fullName: string; tags: Set<string>; collections: string[] }>();
  for (const { fullName, tags } of entries) {
    const key = repoKey(fullName);
    const entry = merged.get(key);
    if (entry) tags.forEach((tag) => entry.tags.add(tag));
    else merged.set(key, { fullName, tags: new Set(tags), collections: [] });
  }
  let next = state;
  for (const [name, { decision }] of Object.entries(state.decisions)) {
    if (decision === "skip" && merged.has(repoKey(name))) next = applyUndoDecision(next, name, now);
  }
  // After the skips: putting a repository into a collection says nothing about its decision.
  for (const { name, repoFullNames } of collections) {
    for (const fullName of repoFullNames) {
      const entry = merged.get(repoKey(fullName));
      if (entry) entry.collections.push(name);
      else merged.set(repoKey(fullName), { fullName, tags: new Set(), collections: [name] });
    }
  }
  return applyStarImport(
    next,
    {
      format: "bookmarks_html",
      entries: Array.from(merged.values(), ({ fullName, tags, collections }) => ({
        fullName,
        tags: [...tags],
        collections,
        note: "",
      })),
      collections: collections.map(({ name }) => name),
      warnings: [],
      skippedCount: 0,
    },
    now,
    collectionIds,
  );
}
