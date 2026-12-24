/**
 * Structured query parser and weighted full-text search for the saved library.
 *
 * Pure TypeScript: no DOM, no I/O, no localized text.
 *
 * Query semantics:
 * - Free words and "quoted phrases" must all match (AND), in any field.
 * - Filters must all match (AND), except that several `lang:`, `license:` or
 *   `status:` filters are alternatives (OR): a repo has only one of each.
 * - Commas in `topic:` and `is:` list alternatives: `topic:ai,llm` matches either one.
 * - A leading `-` excludes, for filters, words and phrases alike.
 * - Anything unrecognized is searched as plain text; parsing never throws.
 *
 * With `semantic` on, repos describing the same concept in other words follow the
 * literal matches. Filters, exclusions and "quoted phrases" stay strict for them too.
 */
import {
  buildSemanticCorpus,
  computeSemanticFeatures,
  createSemanticScorer,
  findSemanticNeighbours,
  type SemanticCorpus,
  type SemanticFeatures,
} from "./embeddings.ts";
import { LIBRARY_HEALTH_ACTIVE_DAYS } from "./libraryHealthReport.ts";
import type { TriageBrief } from "./types.ts";

const LIBRARY_STATUSES = ["using", "want-to-try", "reference", "inbox"] as const;
const IS_VALUES = ["archived", "active", "stale", "untagged", "kept", "starred"] as const;
const HAS_VALUES = ["note", "tags", "brief", "list", "license"] as const;

type LibraryState = (typeof IS_VALUES)[number];
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

/** One searchable repository; callers join repo metadata with their own data. */
export interface LibrarySearchItem {
  fullName: string;
  description?: string;
  language?: string;
  stars?: number;
  topics?: readonly string[];
  pushedAt?: string;
  archived?: boolean;
  /** SPDX license id; absent when unknown. */
  license?: string;
  /** The reader's own note. */
  note?: string;
  /** The reader's own tags. */
  tags?: readonly string[];
  /** Names of the collections containing this repo. */
  lists?: readonly string[];
  /** Logins of the curators who starred this repo. */
  curators?: readonly string[];
  /** AI one-sentence summary. */
  summary?: string;
  /** Deep Triage brief. */
  brief?: Pick<TriageBrief, "oneLiner" | "whyTrending" | "highlights">;
  /** A missing status counts as `inbox`. */
  status?: LibraryStatus;
  kept?: boolean;
  starred?: boolean;
}

export type LibraryFilter = { negated: boolean } & (
  | { kind: "lang" | "tag" | "topic" | "list" | "curator" | "license"; value: string }
  /** Inclusive bounds. */
  | { kind: "stars"; min?: number; max?: number }
  /** One of `IS_VALUES`, or several joined by commas. */
  | { kind: "is"; value: string }
  | { kind: "has"; value: (typeof HAS_VALUES)[number] }
  | { kind: "status"; value: LibraryStatus }
);

export interface LibraryTerm {
  /** Lowercased, with full-width ASCII folded to half-width. */
  value: string;
  negated: boolean;
}

export interface ParsedLibraryQuery {
  terms: LibraryTerm[];
  filters: LibraryFilter[];
}

/** Searched fields, most relevant first. */
const FIELD_WEIGHTS = {
  name: 100,
  note: 60,
  tags: 60,
  topics: 40,
  summary: 30,
  brief: 20,
  description: 10,
  curator: 5,
} as const;

export type LibrarySearchField = keyof typeof FIELD_WEIGHTS;

const FIELDS = Object.keys(FIELD_WEIGHTS) as LibrarySearchField[];

/** Fields that can explain a hit with a passage of text, preferred first. */
const SNIPPET_FIELDS = ["note", "summary", "brief", "description"] as const;

export interface LibrarySnippet {
  field: (typeof SNIPPET_FIELDS)[number];
  text: string;
}

export interface LibrarySearchResult<T extends LibrarySearchItem = LibrarySearchItem> {
  item: T;
  /** 0 when the query has no positive free text. Semantic matches score below 1. */
  score: number;
  matchedFields: LibrarySearchField[];
  snippet?: LibrarySnippet;
  /** Set by a semantic search only. */
  matchKind?: "exact" | "semantic";
  /** Closeness to the query, 0 to 1; set on semantic matches. */
  semanticScore?: number;
}

export interface LibrarySemanticOptions {
  /** Semantic matches below this score are dropped. */
  minScore?: number;
  /** Most semantic matches to add. */
  limit?: number;
}

export interface LibrarySearchOptions {
  now?: Date;
  /** Days without a push before `is:stale` applies. */
  staleDays?: number;
  /**
   * Adds conceptually related items after the literal matches, for queries of several
   * words or without any literal match. Off by default.
   */
  semantic?: boolean | LibrarySemanticOptions;
}

/**
 * Case- and width-insensitive form of a string. It keeps the UTF-16 length, so
 * an offset found in the folded text is valid in the original.
 */
function fold(text: string): string {
  return text
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\u0130/g, "i") // lowercasing U+0130 would add a code unit
    .toLowerCase();
}

// A token is an optional `-`, then a quoted phrase, or `key:"quoted value"` / `#"…"`,
// or a run of non-space characters. An unclosed quote runs to the end.
const TOKEN =
  /([-\uff0d])?(?:["\u201c\uff02]([^"\u201d\uff02]*)(?:["\u201d\uff02]|$)|([^\s:\uff1a"\u201c\uff02]+[:\uff1a]|[#\uff03@\uff20])["\u201c\uff02]([^"\u201d\uff02]*)(?:["\u201d\uff02]|$)|(\S+))/g;

const LOGIN = /^[a-z0-9][a-z0-9-]*(\[bot\])?$/;

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

function parseStars(value: string): { min?: number; max?: number } | null {
  const range = /^(\d+)\.\.(\d+)$/.exec(value);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    return min <= max ? { min, max } : null;
  }
  const match = /^(>=|<=|>|<)?(\d+)$/.exec(value);
  if (!match) return null;
  const n = Number(match[2]);
  switch (match[1]) {
    case ">":
      return { min: n + 1 };
    case ">=":
      return { min: n };
    case "<":
      return { max: n - 1 };
    case "<=":
      return { max: n };
    default:
      return { min: n, max: n };
  }
}

/** Returns null when the key/value pair is not a valid operator. */
function parseFilter(key: string, value: string, negated: boolean): LibraryFilter | null {
  if (!value) return null;
  switch (key) {
    case "lang":
    case "language":
      return { kind: "lang", value, negated };
    case "tag":
    case "#": {
      const tag = value.replace(/^#/, "");
      return tag ? { kind: "tag", value: tag, negated } : null;
    }
    case "topic":
    case "list":
    case "license":
      return { kind: key, value, negated };
    case "curator":
    case "@": {
      const login = value.replace(/^@/, "");
      return LOGIN.test(login) ? { kind: "curator", value: login, negated } : null;
    }
    case "stars": {
      const bounds = parseStars(value);
      return bounds ? { kind: "stars", ...bounds, negated } : null;
    }
    case "is":
      return value.split(",").every((state) => isOneOf(IS_VALUES, state))
        ? { kind: "is", value, negated }
        : null;
    case "has":
      return isOneOf(HAS_VALUES, value) ? { kind: "has", value, negated } : null;
    case "status":
      return isOneOf(LIBRARY_STATUSES, value) ? { kind: "status", value, negated } : null;
    default:
      return null;
  }
}

export function parseLibraryQuery(rawQuery: string): ParsedLibraryQuery {
  const { terms, filters } = parseQuery(rawQuery);
  return { terms, filters };
}

/** Also tells which terms were quoted, and so must be found word for word. */
function parseQuery(rawQuery: string): ParsedLibraryQuery & { quoted: Set<LibraryTerm> } {
  const query = { terms: [] as LibraryTerm[], filters: [] as LibraryFilter[], quoted: new Set<LibraryTerm>() };
  for (const [, minus, phrase, prefix, quoted, word] of String(rawQuery ?? "").matchAll(TOKEN)) {
    const negated = minus !== undefined;
    if (phrase !== undefined) {
      const value = fold(phrase).trim().replace(/\s+/g, " ");
      if (value) {
        const term = { value, negated };
        query.terms.push(term);
        query.quoted.add(term);
      }
      continue;
    }
    const token = fold(prefix !== undefined ? prefix + quoted : word!);
    let filter: LibraryFilter | null = null;
    if (token.startsWith("#") || token.startsWith("@")) {
      filter = parseFilter(token[0]!, token.slice(1).trim(), negated);
    } else {
      const colon = token.indexOf(":");
      if (colon > 0) {
        filter = parseFilter(token.slice(0, colon), token.slice(colon + 1).trim(), negated);
      }
    }
    if (filter) query.filters.push(filter);
    else query.terms.push({ value: token, negated });
  }
  return query;
}

const MS_PER_DAY = 86_400_000;

function includesFolded(values: readonly string[] | undefined, wanted: string): boolean {
  return values?.some((value) => fold(value) === wanted) ?? false;
}

function hasTags(item: LibrarySearchItem): boolean {
  return item.tags?.some((tag) => tag.trim()) ?? false;
}

function isInState(
  item: LibrarySearchItem,
  state: LibraryState,
  staleBefore: number,
  activeSince: number,
): boolean {
  switch (state) {
    case "archived":
      return item.archived === true;
    case "active":
      // Same rule as the library health report.
      return !item.archived && Date.parse(item.pushedAt ?? "") > activeSince;
    case "stale":
      // Same rule as computeLibraryHealth: archived repos are not also stale.
      return !item.archived && Date.parse(item.pushedAt ?? "") <= staleBefore;
    case "untagged":
      return !hasTags(item);
    case "kept":
      return item.kept === true;
    case "starred":
      return item.starred === true;
  }
}

function matchesFilter(
  item: LibrarySearchItem,
  filter: LibraryFilter,
  staleBefore: number,
  activeSince: number,
): boolean {
  switch (filter.kind) {
    case "lang":
      return fold(item.language ?? "") === filter.value;
    case "tag":
      return includesFolded(item.tags, filter.value);
    case "topic":
      return filter.value.split(",").some((topic) => includesFolded(item.topics, topic));
    case "license":
      return fold(item.license ?? "") === filter.value;
    case "list":
      return includesFolded(item.lists, filter.value);
    case "curator":
      return includesFolded(item.curators, filter.value);
    case "stars":
      return (
        item.stars != null &&
        item.stars >= (filter.min ?? -Infinity) &&
        item.stars <= (filter.max ?? Infinity)
      );
    case "status":
      return (item.status ?? "inbox") === filter.value;
    case "has":
      switch (filter.value) {
        case "note":
          return Boolean(item.note?.trim());
        case "tags":
          return hasTags(item);
        case "brief":
          return item.brief != null;
        case "list":
          return Boolean(item.lists?.length);
        case "license":
          return Boolean(item.license);
      }
    case "is":
      return filter.value
        .split(",")
        .some((state) => isInState(item, state as LibraryState, staleBefore, activeSince));
  }
}

function fieldText(item: LibrarySearchItem, field: LibrarySearchField): string {
  // Entries are joined with NUL so that a phrase cannot span two of them.
  switch (field) {
    case "name":
      return item.fullName;
    case "note":
      return item.note ?? "";
    case "tags":
      return item.tags?.join("\0") ?? "";
    case "topics":
      return item.topics?.join("\0") ?? "";
    case "summary":
      return item.summary ?? "";
    case "brief": {
      const brief = item.brief;
      if (!brief) return "";
      return [brief.oneLiner, brief.whyTrending, ...(brief.highlights ?? [])]
        .filter(Boolean)
        .join("\0");
    }
    case "description":
      return item.description ?? "";
    case "curator":
      return item.curators?.join("\0") ?? "";
  }
}

/** Collapses whitespace, so phrases match across line breaks and runs of spaces. */
function searchable(text: string): string {
  // Skips lone spaces: rewriting every one of them dominates the query time.
  return text.replace(/\s{2,}|[^\S ]/g, " ");
}

const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 60;

function cutSnippet(text: string, start: number, length: number): string {
  let from = Math.max(0, start - SNIPPET_BEFORE);
  let to = Math.min(text.length, start + length + SNIPPET_AFTER);
  // Never split a surrogate pair.
  if (from > 0 && /[\udc00-\udfff]/.test(text.charAt(from))) from--;
  if (/[\udc00-\udfff]/.test(text.charAt(to))) to++;
  const body = text.slice(from, to).replace(/\0/g, " · ").trim();
  return `${from > 0 ? "…" : ""}${body}${to < text.length ? "…" : ""}`;
}

interface IndexedItem {
  /** Field texts with collapsed whitespace, in FIELDS order. */
  original: string[];
  /** The same texts folded for matching; offsets are valid in `original`. */
  folded: string[];
}

const indexCache = new WeakMap<LibrarySearchItem, IndexedItem>();

/**
 * Preparing the text dominates the cost of a query, so it is done once per item
 * object rather than on every keystroke.
 */
function indexItem(item: LibrarySearchItem): IndexedItem {
  let indexed = indexCache.get(item);
  if (!indexed) {
    const original = FIELDS.map((field) => searchable(fieldText(item, field)));
    indexed = { original, folded: original.map(fold) };
    indexCache.set(item, indexed);
  }
  return indexed;
}

/** The passage mentioning the most query words; ties go to the preferred field. */
function findSnippet(
  item: LibrarySearchItem,
  words: readonly string[],
): LibrarySnippet | undefined {
  const { original, folded: texts } = indexItem(item);
  let best: { field: LibrarySnippet["field"]; at: number; length: number } | undefined;
  let bestCount = 0;
  for (const field of SNIPPET_FIELDS) {
    const folded = texts[FIELDS.indexOf(field)]!;
    let count = 0;
    let at = -1;
    let length = 0;
    for (const word of words) {
      const index = folded.indexOf(word);
      if (index < 0) continue;
      count++;
      if (at < 0 || index < at) {
        at = index;
        length = word.length;
      }
    }
    if (count > bestCount) {
      best = { field, at, length };
      bestCount = count;
    }
  }
  if (!best) return undefined;
  const text = original[FIELDS.indexOf(best.field)]!;
  return { field: best.field, text: cutSnippet(text, best.at, best.length) };
}

/**
 * Scores one item against the free-text terms; null when it does not qualify.
 *
 * Each term is worth its best field, plus a small share of the other fields it
 * appears in that is too small to lift it over a higher field.
 */
function scoreItem(
  item: LibrarySearchItem,
  terms: readonly LibraryTerm[],
): { score: number; matchedFields: LibrarySearchField[] } | null {
  const texts = indexItem(item).folded;
  const matched = new Set<LibrarySearchField>();
  const shortName = texts[0]!.slice(texts[0]!.indexOf("/") + 1);
  let score = 0;
  for (const { value, negated } of terms) {
    let best = 0;
    let total = 0;
    for (let i = 0; i < FIELDS.length; i++) {
      if (!texts[i]!.includes(value)) continue;
      if (negated) return null;
      const field = FIELDS[i]!;
      const weight = FIELD_WEIGHTS[field];
      matched.add(field);
      total += weight;
      if (weight > best) best = weight;
    }
    if (negated) continue;
    if (best === 0) return null;
    score += best + (total - best) * 0.05;
    if (shortName === value) score += 50;
    else if (shortName.startsWith(value)) score += 20;
  }
  return { score, matchedFields: FIELDS.filter((field) => matched.has(field)) };
}

const DEFAULT_MIN_SEMANTIC_SCORE = 0.45;
const DEFAULT_SEMANTIC_LIMIT = 50;

const featureCache = new WeakMap<LibrarySearchItem, SemanticFeatures>();

function semanticFeatures(item: LibrarySearchItem): SemanticFeatures {
  let features = featureCache.get(item);
  if (!features) {
    const brief = item.brief;
    features = computeSemanticFeatures({
      fullName: item.fullName,
      language: item.language,
      topics: [...(item.topics ?? []), ...(item.tags ?? [])],
      description: [item.description, item.summary, item.note, brief?.oneLiner, ...(brief?.highlights ?? [])]
        .filter(Boolean)
        .join(". "),
    });
    featureCache.set(item, features);
  }
  return features;
}

const corpusCache = new WeakMap<object, { items: readonly LibrarySearchItem[]; corpus: SemanticCorpus }>();

/** Word statistics of a library, rebuilt when `key` no longer holds the same items. */
function semanticCorpus(key: object, items: readonly LibrarySearchItem[]): SemanticCorpus {
  const cached = corpusCache.get(key);
  if (cached?.items.length === items.length && cached.items.every((item, i) => item === items[i])) {
    return cached.corpus;
  }
  const corpus = buildSemanticCorpus(items.map(semanticFeatures));
  // A copy: the caller may still change its own array.
  corpusCache.set(key, { items: [...items], corpus });
  return corpus;
}

/**
 * Filters and ranks items, most relevant first. Equally relevant items (and all
 * items of a filter-only query) keep their input order.
 *
 * Text is indexed per item object, so treat items as immutable: pass a new
 * object when a note, tag or summary changes.
 */
export function searchLibraryItems<T extends LibrarySearchItem>(
  items: readonly T[],
  rawQuery: string,
  opts: LibrarySearchOptions = {},
): LibrarySearchResult<T>[] {
  const { terms, filters, quoted } = parseQuery(rawQuery);
  const semantic = opts.semantic === true ? {} : opts.semantic || null;
  const exact = semantic ? ({ matchKind: "exact" } as const) : undefined;
  // What has to hold literally even for a semantic match.
  const strictTerms = terms.filter((term) => term.negated || quoted.has(term));
  const looseWords = terms
    .filter((term) => !term.negated && !quoted.has(term))
    .map((term) => term.value);
  /** Positions of items that pass the filters but not the free text. */
  const missed: number[] = [];
  // The report counts whole days, so day 180 lasts until day 181 begins.
  const activeSince =
    (opts.now ?? new Date()).getTime() - (LIBRARY_HEALTH_ACTIVE_DAYS + 1) * MS_PER_DAY;
  const staleBefore =
    (opts.now ?? new Date()).getTime() - (opts.staleDays ?? 365) * MS_PER_DAY;
  const words = terms.filter((term) => !term.negated).map((term) => term.value);

  const alternatives = new Map<string, LibraryFilter[]>();
  const required: LibraryFilter[] = [];
  for (const filter of filters) {
    if (!filter.negated && (filter.kind === "lang" || filter.kind === "license" || filter.kind === "status")) {
      const group = alternatives.get(filter.kind);
      if (group) group.push(filter);
      else alternatives.set(filter.kind, [filter]);
    } else {
      required.push(filter);
    }
  }
  const groups = [...alternatives.values()];

  const results: LibrarySearchResult<T>[] = [];
  for (const [position, item] of items.entries()) {
    const passes =
      required.every((f) => matchesFilter(item, f, staleBefore, activeSince) !== f.negated) &&
      groups.every((group) => group.some((f) => matchesFilter(item, f, staleBefore, activeSince)));
    if (!passes) continue;
    if (terms.length === 0) {
      results.push({ item, score: 0, matchedFields: [], ...exact });
      continue;
    }
    const scored = scoreItem(item, terms);
    if (!scored) {
      if (semantic) missed.push(position);
      continue;
    }
    const snippet = words.length ? findSnippet(item, words) : undefined;
    results.push({ item, ...scored, ...(snippet && { snippet }), ...exact });
  }
  results.sort((a, b) => b.score - a.score);

  // Chinese and Japanese phrases have no spaces: four characters are usually two words.
  const isPhrase = looseWords.length > 1 || /[\u3040-\u30ff\u3400-\u9fff]{4}/.test(looseWords[0] ?? "");
  const wantsConcepts = isPhrase || (looseWords.length === 1 && results.length === 0);
  if (!semantic || !wantsConcepts || missed.length === 0) return results;
  const score = createSemanticScorer(looseWords.join(" "), semanticCorpus(items, items));
  if (!score) return results;

  const minScore = semantic.minScore ?? DEFAULT_MIN_SEMANTIC_SCORE;
  const related: Array<{ item: T; semanticScore: number }> = [];
  for (const position of missed) {
    const semanticScore = score(position);
    if (semanticScore === 0 || semanticScore < minScore) continue;
    const item = items[position]!;
    if (scoreItem(item, strictTerms)) related.push({ item, semanticScore });
  }
  related.sort((a, b) => b.semanticScore - a.semanticScore);
  for (const { item, semanticScore } of related.slice(0, semantic.limit ?? DEFAULT_SEMANTIC_LIMIT)) {
    const texts = indexItem(item).folded;
    const snippet = findSnippet(item, words);
    results.push({
      item,
      score: semanticScore,
      matchedFields: FIELDS.filter((_, i) => words.some((word) => texts[i]!.includes(word))),
      ...(snippet && { snippet }),
      matchKind: "semantic",
      semanticScore,
    });
  }
  return results;
}

export interface SimilarStarredRepo<T extends LibrarySearchItem = LibrarySearchItem> {
  item: T;
  /** 0 to 1. */
  similarity: number;
  /** Strongest shared words and concepts, best first; never empty. */
  sharedConcepts: string[];
}

export interface SimilarStarredReposOptions {
  /** Defaults to 5. */
  topK?: number;
  /** Anything below is noise. Defaults to 0.15. */
  minSimilarity?: number;
}

/**
 * Library repos most like `targetFullName`, best first, without the target itself. An
 * unknown target yields an empty list. Linear in the library size; the word statistics
 * are kept per `repos` object, so treat it and its items as immutable.
 *
 * Not named `findSimilarLibraryRepos`: signals.ts exports that for ranking candidates
 * against an interest profile, and the package index re-exports both modules.
 */
export function findSimilarStarredRepos<T extends LibrarySearchItem>(
  targetFullName: string,
  repos: readonly T[] | Readonly<Record<string, T>>,
  opts: SimilarStarredReposOptions = {},
): SimilarStarredRepo<T>[] {
  const items: readonly T[] = Array.isArray(repos) ? repos : Object.values(repos);
  const wanted = targetFullName.toLowerCase();
  const target = items.findIndex((item) => item.fullName.toLowerCase() === wanted);
  if (target < 0) return [];
  return findSemanticNeighbours(target, semanticCorpus(repos, items), {
    topK: Math.floor(opts.topK ?? 5),
    minSimilarity: opts.minSimilarity ?? 0.15,
    exclude: (index) => items[index]!.fullName.toLowerCase() === wanted,
  }).map(({ index, similarity, sharedConcepts }) => ({
    item: items[index]!,
    similarity,
    sharedConcepts,
  }));
}
