/** Saved views as the rail shows them: which one is open, and localized suggestions. */
import {
  MAX_SAVED_VIEWS,
  parseLibraryQuery,
  suggestSmartViewsFromLibrary,
  type SavedLibraryView,
  type SuggestedSmartCollection,
} from "@asterism/core";
import type { LibraryEntry, Translate } from "./model";

/** Keeps memoized work stable when the state has no views. */
export const NO_VIEWS: readonly SavedLibraryView[] = [];

/** Lists the rail always has; suggesting them again would only add noise. */
const RAIL_QUERIES: readonly SavedLibraryView[] = [
  "is:stale",
  "is:archived",
  "has:note",
  "is:untagged",
  "status:inbox",
  "status:want-to-try",
].map((query) => ({ id: query, name: "", query, createdAt: "", updatedAt: "" }));

/** The view whose query is exactly the one typed. */
export function findViewByQuery(
  views: readonly SavedLibraryView[],
  query: string,
): SavedLibraryView | undefined {
  const text = query.trim();
  return views.find((view) => view.query === text);
}

/** True when the query constrains something and no view holds it yet. */
export function canSaveQuery(views: readonly SavedLibraryView[], query: string): boolean {
  const { terms, filters } = parseLibraryQuery(query);
  return terms.length + filters.length > 0 && !findViewByQuery(views, query);
}

/** Core names suggestions in English; the id says which sentence it is. */
function suggestionName(tr: Translate, { id, name }: SuggestedSmartCollection): string {
  if (id === "suggested-flagship") return tr("library.savedViews.suggest.flagship");
  if (id === "suggested-flagship-using") return tr("library.savedViews.suggest.flagshipUsing");
  if (id === "suggested-unsorted") return tr("library.savedViews.suggest.unsorted");
  if (id.startsWith("suggested-lang-")) {
    return tr("library.savedViews.suggest.language", { name: name.replace(/ projects$/, "") });
  }
  if (id.startsWith("suggested-topic-")) {
    return tr("library.savedViews.suggest.topic", { name: name.replace(/^Topic: /, "") });
  }
  return name;
}

/** Views worth adding, named in the reader's language. Empty when no more can be saved. */
export function suggestViews(
  tr: Translate,
  entries: readonly LibraryEntry[],
  views: readonly SavedLibraryView[],
): SuggestedSmartCollection[] {
  if (views.length >= MAX_SAVED_VIEWS) return [];
  const taken = new Set(views.map((view) => view.name.toLowerCase()));
  return suggestSmartViewsFromLibrary(entries, [...views, ...RAIL_QUERIES])
    .map((suggestion) => ({ ...suggestion, name: suggestionName(tr, suggestion) }))
    .filter((suggestion) => !taken.has(suggestion.name.toLowerCase()));
}
