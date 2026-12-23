/**
 * Abbreviation search for the command palette: "zft" finds "Zen Focus Triage". It adds to the
 * literal search and never replaces it, so only close matches count.
 */
import { fuzzyMatch, fuzzyRank, type HighlightRange } from "@asterism/core";

/**
 * A loose run of letters scores about 10,000; every letter that starts a word adds 400, every
 * other one costs 80. Below this, letters are merely scattered over the text.
 */
const MIN_FUZZY_SCORE = 10_400;

/** An abbreviation is one short word; anything longer is meant literally. */
function abbreviation(query: string): string | null {
  const text = query.trim();
  return text.length >= 2 && text.length <= 24 && !/[\s@]/.test(text) ? text : null;
}

/** Items whose name matches the query as an abbreviation, best first. */
export function rankByAbbreviation<T>(
  items: readonly T[],
  query: string,
  getName: (item: T) => string,
  limit: number,
): T[] {
  const text = abbreviation(query);
  if (!text || limit <= 0) return [];
  const matches = fuzzyRank(items, text, {
    getPrimary: getName,
    limit: items.length,
    minScore: MIN_FUZZY_SCORE,
  });
  // "tp" means "Taste Passport" before "Go to People": initials start with the first word.
  const fromStart = ({ item, ranges }: (typeof matches)[number]) => {
    const start = ranges[0]?.[0] ?? 0;
    return start === 0 || getName(item)[start - 1] === "/";
  };
  return [...matches.filter(fromStart), ...matches.filter((match) => !fromStart(match))]
    .slice(0, limit)
    .map((match) => match.item);
}

/** The parts of a shown name the query matched; empty when it matched something else. */
export function highlightRanges(name: string, query: string): HighlightRange[] {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const literal = words.flatMap((word) => {
    const ranges = fuzzyMatch(word, name)?.ranges ?? [];
    // One unbroken run is the word itself, not letters picked out of the name.
    return ranges.length === 1 ? ranges : [];
  });
  if (literal.length > 0) return literal;
  const text = abbreviation(query);
  const match = text ? fuzzyMatch(text, name) : null;
  return match && match.score >= MIN_FUZZY_SCORE ? match.ranges : [];
}
