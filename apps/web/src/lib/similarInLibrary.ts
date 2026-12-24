import { findSimilarStarredRepos, type Repo } from "@asterism/core";
import { repoKey } from "../store/starCollections";

const MAX_SIMILAR = 4;
/** A match below this is weak: too far off to be an alternative. */
export const MIN_SIMILARITY = 0.2;
/** Anything below is noise and never returned. */
const NOISE_FLOOR = 0.12;
/** Matches read before narrowing to the library; usually enough to fill the list. */
const FIRST_SEARCH = 32;

/**
 * Best matches first, at most `MAX_SIMILAR`. Unstarred repos count for the ranking but are not
 * returned, so the search widens until enough library repos turn up: explaining every match of
 * a large collection at once would take far longer than ranking it.
 */
export function findSimilarInLibrary(
  target: string,
  repos: Record<string, Repo>,
  library: ReadonlySet<string> | undefined,
) {
  if (library?.size === 0) return [];
  for (let topK = library ? FIRST_SEARCH : MAX_SIMILAR; ; topK *= 8) {
    const ranked = findSimilarStarredRepos(target, repos, { topK, minSimilarity: NOISE_FLOOR });
    const found = library
      ? ranked.filter(({ item }) => library.has(repoKey(item.fullName)))
      : ranked;
    if (found.length >= MAX_SIMILAR || ranked.length < topK) return found.slice(0, MAX_SIMILAR);
  }
}
