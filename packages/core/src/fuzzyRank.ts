/**
 * Millisecond-scale fuzzy matching, ranking and highlight ranges for the command palette.
 *
 * Pure TypeScript: no DOM, no I/O, and no regular expression is ever built from user
 * input, so a hostile query can neither cause catastrophic backtracking nor blow the
 * stack.
 *
 * The engine runs on every keystroke over the whole library (5,000+ repositories), so
 * the hot path avoids allocating one string per character: ASCII code points are kept
 * as numbers and only the rarer scripts keep their string form.
 *
 * Matching layers, best first:
 * 1. whole-string equality (case-insensitive)
 * 2. exact prefix
 * 3. exact substring that starts on a word boundary
 * 4. any other exact substring
 * 5. subsequence, where word-boundary hits, consecutive runs and short candidates add points
 *
 * Unicode: every string is analysed into code points, so Traditional Chinese, Simplified
 * Chinese, Japanese and Korean text match by the same exact and subsequence rules as
 * Latin text. Highlight ranges are UTF-16 offsets into the original string and never
 * split a surrogate pair, so `splitHighlightSegments` can rebuild the input exactly.
 */

export type HighlightRange = readonly [start: number, end: number];

export interface FuzzyMatchResult {
  /** Greater than 0 means a hit; the higher the better. */
  score: number;
  /** Character intervals of the original candidate, merged and strictly increasing. */
  ranges: HighlightRange[];
}

export interface FuzzyRankItem<T> {
  item: T;
  score: number;
  /** Highlight intervals of the matched primary text; empty for a secondary hit. */
  ranges: HighlightRange[];
  matchedField: "primary" | "secondary";
}

export interface FuzzyRankOptions<T> {
  getPrimary: (item: T) => string;
  /** Extra keywords; a string or a list of strings. */
  getSecondary?: (item: T) => string | readonly string[] | null | undefined;
  /** How many items to keep. Defaults to 50. */
  limit?: number;
  /** Items scoring below this are dropped. Defaults to 1. */
  minScore?: number;
}

const DEFAULT_LIMIT = 50;
const DEFAULT_MIN_SCORE = 1;

/** A query longer than this is truncated; a palette query never needs more. */
const MAX_QUERY_CHARS = 128;

/** How far ahead a boundary match may be preferred over the first occurrence. */
const LOOKAHEAD = 6;

/** Above this many characters the subsequence search stays plain greedy. */
const PREFER_BOUNDARY_UP_TO = 16;

const TIER_EXACT = 100_000;
const TIER_PREFIX = 80_000;
const TIER_BOUNDARY = 60_000;
const TIER_SUBSTRING = 40_000;
const TIER_SEQUENCE = 10_000;

/** The gap between two layers, so a layer can never be overtaken by bonuses. */
const TIER_GAP = 20_000;

const BOUNDARY_BONUS = 400;
const NON_BOUNDARY_PENALTY = 80;
const STREAK_BONUS = 60;
const GAP_PENALTY = 10;
const MAX_GAP_PENALTY = 400;
const LENGTH_BONUS_CAP = 300;
const MIN_BONUS = -1_000;
const MAX_BONUS = TIER_GAP - 5_000;

/** A secondary keyword hit is worth a fraction of the same hit on the primary field. */
const SECONDARY_WEIGHT = 0.35;

/**
 * A folded code point: a number for ASCII (so comparisons stay allocation free) and a
 * string for everything else. An ASCII code point never equals a non-ASCII one, so the
 * two representations can be compared with a plain equality check.
 */
type Folded = string | number;

interface Analyzed {
  /** Folded code points, one per code point of the source string. */
  folded: Folded[];
  /**
   * UTF-16 offset of every code point, or null for a pure ASCII string, where the
   * offset of a code point is simply its index.
   */
  offsets: number[] | null;
}

/** The UTF-16 offset of a code point inside the analysed string. */
function offsetAt(analyzed: Analyzed, index: number, text: string): number {
  if (!analyzed.offsets) return index;
  const value = analyzed.offsets[index];
  return value === undefined ? text.length : value;
}

/**
 * Folds one code point to its comparable form: full-width ASCII becomes half-width,
 * ASCII letters become lower case, everything else is lower cased when that does not
 * change the length. The result is always exactly one code point, so the folded and
 * the original arrays stay aligned.
 */
function foldChar(ch: string): Folded {
  const code = ch.codePointAt(0)!;
  if (code >= 0xff01 && code <= 0xff5e) {
    const shifted = code - 0xfee0;
    return shifted >= 65 && shifted <= 90 ? shifted + 32 : shifted;
  }
  const lower = ch.toLowerCase();
  if (lower.length !== 1) return ch;
  const lowerCode = lower.charCodeAt(0);
  return lowerCode < 128 ? lowerCode : lower;
}

/**
 * Splits a string into folded code points and keeps the UTF-16 offset of each one.
 *
 * Pure ASCII strings, by far the common case, skip the offset table entirely: there
 * the offset of a code point is its index.
 */
function analyze(text: string): Analyzed {
  const folded: Folded[] = [];
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code < 128) {
      folded.push(code >= 65 && code <= 90 ? code + 32 : code);
      i += 1;
      continue;
    }
    return analyzeSlow(text, folded);
  }
  return { folded, offsets: null };
}

/** The general path, for a string that holds at least one non-ASCII code point. */
function analyzeSlow(text: string, folded: Folded[]): Analyzed {
  const offsets: number[] = [];
  let i = 0;
  for (const value of folded) {
    offsets.push(i);
    i += typeof value === "number" ? 1 : value.length;
  }
  while (i < text.length) {
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    folded.push(foldChar(ch));
    offsets.push(i);
    i += ch.length;
  }
  return { folded, offsets };
}

function isSeparatorAt(text: string, start: number, end: number): boolean {
  const code = text.charCodeAt(start);
  if (
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 45 ||
    code === 46 ||
    code === 47 ||
    code === 95
  ) {
    return true;
  }
  if (code < 128) return false;
  // Ideographic space, non-breaking space and friends.
  return text.slice(start, end).trim() === "";
}

/**
 * A word boundary is the start of the string, the character after a separator
 * (`/`, `-`, `_`, `.`, whitespace) or a camelCase hump.
 */
function isBoundary(text: string, analyzed: Analyzed, index: number): boolean {
  if (index <= 0) return true;
  const previousStart = offsetAt(analyzed, index - 1, text);
  const previousEnd = offsetAt(analyzed, index, text);
  if (isSeparatorAt(text, previousStart, previousEnd)) return true;
  const currentStart = offsetAt(analyzed, index, text);
  const currentCode = text.charCodeAt(currentStart);
  if (currentCode >= 65 && currentCode <= 90) {
    const previousCode = text.charCodeAt(previousStart);
    if (!(previousCode >= 65 && previousCode <= 90)) return true;
  }
  return false;
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** Merges code point indices into UTF-16 intervals of the original string. */
function toRanges(analyzed: Analyzed, text: string, indices: readonly number[]): HighlightRange[] {
  const ranges: HighlightRange[] = [];
  let start = -1;
  let previous = -2;
  for (const index of indices) {
    if (index === previous + 1) {
      previous = index;
      continue;
    }
    if (start >= 0) {
      ranges.push([offsetAt(analyzed, start, text), offsetAt(analyzed, previous + 1, text)]);
    }
    start = index;
    previous = index;
  }
  if (start >= 0) {
    ranges.push([offsetAt(analyzed, start, text), offsetAt(analyzed, previous + 1, text)]);
  }
  return ranges;
}

/** Bonus shared by every layer: boundary hits, consecutive runs, gaps and length. */
function bonusOf(
  indices: readonly number[],
  analyzed: Analyzed,
  text: string,
  candidateLength: number,
): number {
  let bonus = 0;
  let gaps = 0;
  let streak = 0;
  for (let i = 0; i < indices.length; i += 1) {
    const position = indices[i]!;
    bonus += isBoundary(text, analyzed, position) ? BOUNDARY_BONUS : -NON_BOUNDARY_PENALTY;
    if (i > 0) {
      const gap = position - indices[i - 1]! - 1;
      if (gap === 0) {
        streak += 1;
        bonus += STREAK_BONUS;
      } else {
        streak = 0;
        gaps += gap;
      }
    }
  }
  bonus -= Math.min(MAX_GAP_PENALTY, gaps * GAP_PENALTY);
  bonus += clamp(LENGTH_BONUS_CAP - candidateLength, 0, LENGTH_BONUS_CAP);
  return clamp(bonus, MIN_BONUS, MAX_BONUS);
}

/** Every start index where the query appears as an exact substring. */
function substringStarts(query: readonly Folded[], candidate: readonly Folded[]): number[] {
  const starts: number[] = [];
  const m = query.length;
  const n = candidate.length;
  if (m === 0 || m > n) return starts;
  for (let i = 0; i + m <= n; i += 1) {
    let j = 0;
    while (j < m && candidate[i + j] === query[j]) j += 1;
    if (j === m) starts.push(i);
  }
  return starts;
}

/** True when the rest of the query still matches after the given position. */
function canComplete(
  query: readonly Folded[],
  candidate: readonly Folded[],
  from: number,
  queryIndex: number,
): boolean {
  let position = from;
  for (let i = queryIndex; i < query.length; i += 1) {
    const wanted = query[i]!;
    while (position < candidate.length && candidate[position] !== wanted) position += 1;
    if (position >= candidate.length) return false;
    position += 1;
  }
  return true;
}

/**
 * Greedy subsequence match, with a short lookahead that prefers a word-boundary
 * occurrence when the remainder still matches. Returns null when the query is not a
 * subsequence of the candidate.
 */
function subsequenceIndices(
  query: readonly Folded[],
  candidate: readonly Folded[],
  text: string,
  analyzed: Analyzed,
): number[] | null {
  const indices: number[] = [];
  const m = query.length;
  const n = candidate.length;
  let position = 0;
  for (let qi = 0; qi < m; qi += 1) {
    const wanted = query[qi]!;
    let found = -1;
    for (let j = position; j < n; j += 1) {
      if (candidate[j] === wanted) {
        found = j;
        break;
      }
    }
    if (found < 0) return null;
    if (m <= PREFER_BOUNDARY_UP_TO && qi < m - 1) {
      const limit = Math.min(n, found + 1 + LOOKAHEAD);
      for (let j = found + 1; j < limit; j += 1) {
        if (candidate[j] !== wanted) continue;
        if (!isBoundary(text, analyzed, j)) continue;
        if (canComplete(query, candidate, j + 1, qi + 1)) {
          found = j;
          break;
        }
      }
    }
    indices.push(found);
    position = found + 1;
  }
  return indices;
}

/**
 * Scores one candidate against an already analysed query.
 *
 * Returns null when the query does not match at all. The score is deterministic: the
 * same pair always yields the same number.
 */
function matchAnalyzed(query: Folded[], candidate: string): FuzzyMatchResult | null {
  if (candidate === "") return null;
  const candidateAnalyzed = analyze(candidate);
  const candidateChars = candidateAnalyzed.folded;
  const m = query.length;
  if (m === 0 || candidateChars.length < m) return null;

  // 1. whole-string equality
  if (candidateChars.length === m) {
    let equal = true;
    for (let i = 0; i < m; i += 1) {
      if (candidateChars[i] !== query[i]) {
        equal = false;
        break;
      }
    }
    if (equal) {
      const indices = Array.from({ length: m }, (_, i) => i);
      return {
        score: TIER_EXACT + bonusOf(indices, candidateAnalyzed, candidate, candidateChars.length),
        ranges: toRanges(candidateAnalyzed, candidate, indices),
      };
    }
  }

  // 2. exact prefix
  let isPrefix = true;
  for (let i = 0; i < m; i += 1) {
    if (candidateChars[i] !== query[i]) {
      isPrefix = false;
      break;
    }
  }
  if (isPrefix) {
    const indices = Array.from({ length: m }, (_, i) => i);
    return {
      score: TIER_PREFIX + bonusOf(indices, candidateAnalyzed, candidate, candidateChars.length),
      ranges: toRanges(candidateAnalyzed, candidate, indices),
    };
  }

  // 3 and 4. exact substring, preferring one that starts on a word boundary
  const starts = substringStarts(query, candidateChars);
  if (starts.length > 0) {
    let chosen = starts[0]!;
    let boundary = false;
    for (const start of starts) {
      if (isBoundary(candidate, candidateAnalyzed, start)) {
        chosen = start;
        boundary = true;
        break;
      }
    }
    const indices = Array.from({ length: m }, (_, i) => chosen + i);
    const tier = boundary ? TIER_BOUNDARY : TIER_SUBSTRING;
    return {
      score: tier + bonusOf(indices, candidateAnalyzed, candidate, candidateChars.length),
      ranges: toRanges(candidateAnalyzed, candidate, indices),
    };
  }

  // 5. subsequence
  const indices = subsequenceIndices(query, candidateChars, candidate, candidateAnalyzed);
  if (!indices) return null;
  return {
    score: TIER_SEQUENCE + bonusOf(indices, candidateAnalyzed, candidate, candidateChars.length),
    ranges: toRanges(candidateAnalyzed, candidate, indices),
  };
}

/** The folded query of a trimmed query string, truncated to a sane length. */
function analyzeQuery(query: string): Folded[] {
  const analyzed = analyze(query.trim()).folded;
  return analyzed.length > MAX_QUERY_CHARS ? analyzed.slice(0, MAX_QUERY_CHARS) : analyzed;
}

/**
 * Scores one candidate against one query.
 *
 * Returns null when the query does not match at all.
 */
export function fuzzyMatch(query: string, candidate: string): FuzzyMatchResult | null {
  if (typeof query !== "string" || typeof candidate !== "string") return null;
  const trimmed = query.trim();
  if (trimmed === "") return null;
  return matchAnalyzed(analyzeQuery(trimmed), candidate);
}

/**
 * Ranks items by how well they match a query.
 *
 * A hit on the primary field always outweighs the same hit on a secondary keyword.
 * An empty query returns the first `limit` items in their original order with a score
 * of 0, which is what a command palette shows before the user types.
 */
export function fuzzyRank<T>(
  items: readonly T[],
  query: string,
  options: FuzzyRankOptions<T>,
): FuzzyRankItem<T>[] {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const minScore = options.minScore ?? DEFAULT_MIN_SCORE;
  const list = items ?? [];
  const trimmed = typeof query === "string" ? query.trim() : "";
  if (trimmed === "") {
    return list.slice(0, limit).map((item) => ({
      item,
      score: 0,
      ranges: [],
      matchedField: "primary" as const,
    }));
  }

  const foldedQuery = analyzeQuery(trimmed);
  const scored: FuzzyRankItem<T>[] = [];
  for (const item of list) {
    const primaryText = String(options.getPrimary(item) ?? "");
    let best: FuzzyRankItem<T> | null = null;

    const primaryMatch = matchAnalyzed(foldedQuery, primaryText);
    if (primaryMatch) {
      best = {
        item,
        score: primaryMatch.score,
        ranges: primaryMatch.ranges,
        matchedField: "primary",
      };
    }

    const secondary = options.getSecondary?.(item);
    if (secondary != null) {
      const texts = Array.isArray(secondary) ? secondary : [secondary as string];
      for (const text of texts) {
        const match = matchAnalyzed(foldedQuery, String(text ?? ""));
        if (!match) continue;
        const score = match.score * SECONDARY_WEIGHT;
        if (!best || score > best.score) {
          best = {
            item,
            score,
            // The highlight interval belongs to the secondary text, not to the primary
            // one, so the primary field stays safe to render with these ranges.
            ranges: [],
            matchedField: "secondary",
          };
        }
      }
    }

    if (best && best.score >= minScore) scored.push(best);
  }

  // Stable: items with the same score keep their original order.
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

/**
 * Cuts a text into alternating plain and highlighted segments.
 *
 * The segments always rebuild the text exactly, whatever the ranges are: invalid or
 * out-of-bounds ranges are ignored rather than allowed to lose characters.
 */
export function splitHighlightSegments(
  text: string,
  ranges: readonly HighlightRange[],
): Array<{ text: string; highlighted: boolean }> {
  const source = typeof text === "string" ? text : "";
  const segments: Array<{ text: string; highlighted: boolean }> = [];
  const usable = (ranges ?? [])
    .filter((range) => Array.isArray(range) && range.length === 2)
    .map((range) => [range[0], range[1]] as const)
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  let cursor = 0;
  for (const [rawStart, rawEnd] of usable) {
    const start = clamp(rawStart, cursor, source.length);
    const end = clamp(rawEnd, start, source.length);
    if (end <= start) continue;
    if (start > cursor) {
      segments.push({ text: source.slice(cursor, start), highlighted: false });
    }
    segments.push({ text: source.slice(start, end), highlighted: true });
    cursor = end;
  }
  if (cursor < source.length) {
    segments.push({ text: source.slice(cursor), highlighted: false });
  }
  if (segments.length === 0) {
    segments.push({ text: source, highlighted: false });
  }
  return segments;
}
