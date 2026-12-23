/** Completions of the search field, limited to what the library search understands. */
import {
  parseLibraryQuery,
  suggestQueryCompletions,
  type LibrarySearchItem,
  type SearchAutocompleteVocabulary,
  type SupportedLocale,
} from "@asterism/core";
import type { SearchBarSuggestion } from "../../components/SearchQueryBar";
import { collectTagCounts } from "./model";

/** Few enough to fit without scrolling, also in two-line rows on a phone. */
const MAX_SUGGESTIONS = 6;
/** Asked for before filtering, so that dropped rows do not leave the list short. */
const CANDIDATES = 60;

/** The values in use, most frequent first. */
export function searchVocabulary(items: readonly LibrarySearchItem[]): SearchAutocompleteVocabulary {
  const values = (pick: (item: LibrarySearchItem) => readonly string[] | undefined) =>
    collectTagCounts(items.map(pick)).map(({ tag }) => tag);
  return {
    languages: values((item) => (item.language ? [item.language] : [])),
    tags: values((item) => item.tags),
    topics: values((item) => item.topics),
    curators: values((item) => item.curators),
    licenses: values((item) => (item.license ? [item.license] : [])),
  };
}

/**
 * Values for the operator at the caret, such as `lang:` or `has:n`. Plain words get none: a list
 * over the results, or a Tab key that writes a filter, would only be in the way there.
 */
export function librarySuggestions(
  query: string,
  cursor: number,
  vocabulary: SearchAutocompleteVocabulary,
  locale: SupportedLocale,
): SearchBarSuggestion[] {
  const found = suggestQueryCompletions(query, cursor, vocabulary, locale, CANDIDATES).filter(
    ({ category, insertText }) =>
      category === "value" && parseLibraryQuery(insertText).filters.length === 1,
  );
  if (found.length === 0) return [];
  const { replaceStart, replaceEnd } = found[0];
  if (!query.slice(replaceStart, cursor).includes(":")) return [];
  const typed = query.slice(replaceStart, replaceEnd).trim().toLowerCase();
  const isTyped = ({ insertText }: SearchBarSuggestion) => insertText.trim().toLowerCase() === typed;
  // A finished value comes first, so Enter and Tab never turn `lang:c` into `lang:C++`.
  const exact = found.filter(isTyped);
  const rest = found.filter((suggestion) => !isTyped(suggestion));
  if (rest.length === 0) return [];
  // The completion brings its own space; reuse the one that is there.
  const end = query[replaceEnd] === " " ? replaceEnd + 1 : replaceEnd;
  return [...exact, ...rest]
    .slice(0, MAX_SUGGESTIONS)
    .map((suggestion) => ({ ...suggestion, replaceEnd: end }));
}
