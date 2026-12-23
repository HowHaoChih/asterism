/**
 * Saved Smart Views: named, live library queries.
 *
 * A view stores only a query string in the library search syntax; membership is
 * always recomputed, so views never go out of date. Pure TypeScript: no DOM, no
 * I/O. Functions never mutate their input.
 */
import { GENERIC_TOPICS, redactCredentialShapes } from "./awesomeExport.ts";
import {
  parseLibraryQuery,
  searchLibraryItems,
  type LibrarySearchItem,
} from "./librarySearch.ts";

export interface SavedLibraryView {
  id: string;
  /** Unique ignoring case. */
  name: string;
  /** Library search syntax; see `parseLibraryQuery`. */
  query: string;
  icon?: string;
  /** Only present when true. */
  pinned?: boolean;
  /** ISO dates. */
  createdAt: string;
  updatedAt: string;
}

export interface SuggestedSmartCollection {
  /** Stable for a given subject, e.g. `suggested-lang-rust`; usable as an i18n key. */
  id: string;
  /** English; ready to be used as a view name. */
  name: string;
  query: string;
  /** Exactly what evaluating `query` returns. */
  matchCount: number;
  /** Up to three full names, most starred first. */
  sampleRepos: string[];
  /** English explanation. */
  reason: string;
}

export interface SavedViewInput {
  name: string;
  query: string;
  icon?: string;
  pinned?: boolean;
}

export type SavedViewError = "empty_name" | "empty_query" | "duplicate_name" | "limit_reached";

export interface SuggestSmartViewsOptions {
  /** 0 to 6. Default: 6. */
  maxSuggestions?: number;
  /** Fewest matches worth a view. Default: 3. */
  minCount?: number;
  /** Reference time of `is:stale`, in epoch milliseconds. */
  now?: number;
}

export const MAX_SAVED_VIEWS = 50;

const MAX_NAME_LENGTH = 80;
const MAX_QUERY_LENGTH = 1000;
const MAX_ICON_LENGTH = 32;
/** Read from any one field; far above the limits, it only bounds the cost of redaction. */
const MAX_RAW_LENGTH = 20_000;

/* ------------------------------------------------------------------ *
 * Sanitizing
 * ------------------------------------------------------------------ */

function cut(text: string, maxLength: number): string {
  return text.length <= maxLength ? text : Array.from(text).slice(0, maxLength).join("").trim();
}

function cleanName(value: unknown, maxLength = MAX_NAME_LENGTH): string {
  if (typeof value !== "string") return "";
  const name = redactCredentialShapes(value.slice(0, MAX_RAW_LENGTH))
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  // Zero-width and direction marks alone would show as a blank name.
  return /[^\s\p{Cf}]/u.test(name) ? cut(name, maxLength) : "";
}

/**
 * Cuts between two tokens when it can: half of `stars:>=1000` is a valid filter with another
 * meaning. A single oversized token is cut anywhere.
 */
function cutQuery(query: string): string {
  const hard = cut(query, MAX_QUERY_LENGTH);
  if (hard === query) return query;
  let end = 0;
  let quoted = false;
  for (let i = 0; i <= hard.length; i++) {
    const char = query.charAt(i);
    if (/["\u201c\u201d\uff02]/.test(char)) quoted = !quoted;
    else if (!quoted && /\s/.test(char)) end = i;
  }
  return end > 0 ? hard.slice(0, end).trim() : hard;
}

/** Empty when the query constrains nothing. Inner spacing is significant in quotes. */
function cleanQuery(value: unknown): string {
  if (typeof value !== "string") return "";
  const query = cutQuery(
    redactCredentialShapes(value.slice(0, MAX_RAW_LENGTH)).replace(/\p{Cc}/gu, " ").trim(),
  );
  const { terms, filters } = parseLibraryQuery(query);
  return terms.length + filters.length > 0 ? query : "";
}

function nameKey(name: string): string {
  return name.normalize("NFKC").toLowerCase();
}

/** Order, case, spelling (`language:` or `lang:`) and repetition do not matter. */
function queryKey(query: string): string {
  const { terms, filters } = parseLibraryQuery(query);
  const parts = [
    ...terms.map((term) => JSON.stringify(["term", term.negated, term.value])),
    ...filters.map((filter) =>
      JSON.stringify(
        filter.kind === "stars"
          ? ["stars", filter.negated, filter.min ?? null, filter.max ?? null]
          : [filter.kind, filter.negated, filter.value],
      ),
    ),
  ];
  return [...new Set(parts)].sort().join();
}

/** FNV-1a; only used to derive ids, not for security. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function uniqueId(base: string, taken: ReadonlySet<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** Null for anything that is not a representable date. */
function toIso(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function isValidId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\w-]{1,64}$/.test(value) &&
    redactCredentialShapes(value) === value
  );
}

/**
 * Reads views from storage or a sync payload. Unknown fields are dropped,
 * credential-shaped text is redacted, and of several views with the same id or
 * name the first one wins. The result only depends on the input.
 */
export function normalizeSavedViews(raw: unknown): SavedLibraryView[] {
  if (!Array.isArray(raw)) return [];
  const views: SavedLibraryView[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  // Derived ids avoid the ids of later views too, or those would be dropped as repeated.
  const claimed = new Set<string>();
  for (const entry of raw as unknown[]) {
    const id = (entry as { id?: unknown } | null | undefined)?.id;
    if (isValidId(id)) claimed.add(id);
  }
  for (const entry of raw as unknown[]) {
    if (views.length >= MAX_SAVED_VIEWS) break;
    if (!entry || typeof entry !== "object") continue;
    const source = entry as Record<string, unknown>;
    const name = cleanName(source.name);
    const query = cleanQuery(source.query);
    if (!name || !query || names.has(nameKey(name))) continue;
    if (isValidId(source.id) && ids.has(source.id)) continue;
    const id = isValidId(source.id) ? source.id : uniqueId(`view-${hash(nameKey(name))}`, claimed);
    const icon = cleanName(source.icon, MAX_ICON_LENGTH);
    const createdAt = toIso(source.createdAt) ?? toIso(source.updatedAt) ?? toIso(0)!;
    const updatedAt = toIso(source.updatedAt) ?? createdAt;
    ids.add(id);
    claimed.add(id);
    names.add(nameKey(name));
    views.push({
      id,
      name,
      query,
      ...(icon && { icon }),
      ...(source.pinned === true && { pinned: true }),
      createdAt,
      updatedAt: Date.parse(updatedAt) < Date.parse(createdAt) ? createdAt : updatedAt,
    });
  }
  return views;
}

/* ------------------------------------------------------------------ *
 * Editing
 * ------------------------------------------------------------------ */

function isNameTaken(
  views: readonly SavedLibraryView[],
  name: string,
  exceptId?: string,
): boolean {
  const key = nameKey(name);
  return views.some((view) => view.id !== exceptId && nameKey(view.name) === key);
}

/** On error, `created` is null and `views` holds the existing views. */
export function createSavedView(
  existing: readonly SavedLibraryView[],
  input: SavedViewInput,
  now: number = Date.now(),
): { views: SavedLibraryView[]; created: SavedLibraryView | null; error?: SavedViewError } {
  const fail = (error: SavedViewError) => ({ views: [...existing], created: null, error });
  const name = cleanName(input.name);
  if (!name) return fail("empty_name");
  const query = cleanQuery(input.query);
  if (!query) return fail("empty_query");
  if (isNameTaken(existing, name)) return fail("duplicate_name");
  if (existing.length >= MAX_SAVED_VIEWS) return fail("limit_reached");

  const icon = cleanName(input.icon, MAX_ICON_LENGTH);
  const at = toIso(now) ?? toIso(0)!;
  const created: SavedLibraryView = {
    id: uniqueId(
      `view-${Date.parse(at).toString(36)}-${hash(nameKey(name))}`,
      new Set(existing.map((view) => view.id)),
    ),
    name,
    query,
    ...(icon && { icon }),
    ...(input.pinned === true && { pinned: true }),
    createdAt: at,
    updatedAt: at,
  };
  return { views: [...existing, created], created };
}

/**
 * Changes the given fields; an empty `icon` removes it. A patch that changes
 * nothing keeps `updatedAt`, so it cannot win a sync against a real edit.
 */
export function updateSavedView(
  existing: readonly SavedLibraryView[],
  id: string,
  patch: Partial<SavedViewInput>,
  now: number = Date.now(),
): {
  views: SavedLibraryView[];
  updated: SavedLibraryView | null;
  error?: "not_found" | Exclude<SavedViewError, "limit_reached">;
} {
  const views = [...existing];
  const index = views.findIndex((view) => view.id === id);
  const current = views[index];
  if (!current) return { views, updated: null, error: "not_found" };

  const name = patch.name === undefined ? current.name : cleanName(patch.name);
  if (!name) return { views, updated: null, error: "empty_name" };
  const query = patch.query === undefined ? current.query : cleanQuery(patch.query);
  if (!query) return { views, updated: null, error: "empty_query" };
  if (isNameTaken(existing, name, id)) return { views, updated: null, error: "duplicate_name" };

  const icon =
    patch.icon === undefined ? (current.icon ?? "") : cleanName(patch.icon, MAX_ICON_LENGTH);
  const pinned = patch.pinned === undefined ? current.pinned === true : patch.pinned === true;
  if (
    name === current.name &&
    query === current.query &&
    icon === (current.icon ?? "") &&
    pinned === (current.pinned === true)
  ) {
    return { views, updated: current };
  }
  // A clock running behind must not make the edit look older than what it replaces.
  const at = toIso(now);
  const updated: SavedLibraryView = {
    id: current.id,
    name,
    query,
    ...(icon && { icon }),
    ...(pinned && { pinned }),
    createdAt: current.createdAt,
    updatedAt: at && !(Date.parse(at) < Date.parse(current.updatedAt)) ? at : current.updatedAt,
  };
  views[index] = updated;
  return { views, updated };
}

/** `deleted` is null when the id is unknown; keep it to offer an undo. */
export function deleteSavedView(
  existing: readonly SavedLibraryView[],
  id: string,
): { views: SavedLibraryView[]; deleted: SavedLibraryView | null } {
  return {
    views: existing.filter((view) => view.id !== id),
    deleted: existing.find((view) => view.id === id) ?? null,
  };
}

/* ------------------------------------------------------------------ *
 * Evaluation
 * ------------------------------------------------------------------ */

function runQuery<T extends LibrarySearchItem>(
  items: readonly T[],
  query: string,
  now: number,
): T[] {
  return searchLibraryItems(items, query, { now: new Date(now) }).map((result) => result.item);
}

/** Matching items, ranked like a library search. */
export function evaluateSavedView<T extends LibrarySearchItem>(
  view: SavedLibraryView,
  items: readonly T[],
  now: number = Date.now(),
): T[] {
  return runQuery(items, view.query, now);
}

/** Match count per view id. */
export function countSavedViews(
  views: readonly SavedLibraryView[],
  items: readonly LibrarySearchItem[],
  now: number = Date.now(),
): Record<string, number> {
  return Object.fromEntries(
    views.map((view) => [view.id, evaluateSavedView(view, items, now).length]),
  );
}

/* ------------------------------------------------------------------ *
 * Suggestions
 * ------------------------------------------------------------------ */

type Candidate = Pick<SuggestedSmartCollection, "id" | "name" | "query"> & {
  reason: (count: number) => string;
  /** Rejects a query that turns out too broad for what its name promises. */
  accepts?: (matches: readonly LibrarySearchItem[]) => boolean;
};

const MAX_SUGGESTIONS = 6;
const STAR_STEPS = [50_000, 20_000, 10_000, 5_000, 1_000] as const;
/** Subjects tried per family before giving up on it. */
const SUBJECTS_PER_FAMILY = 8;

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Quotes a value when the query syntax needs it. */
function quoted(value: string): string {
  return /^[\p{L}\p{N}_+#./-]+$/u.test(value) ? value : `"${value}"`;
}

interface Subject {
  key: string;
  label: string;
  count: number;
}

/** Values by number of repositories, then alphabetically; independent of input order. */
function rankSubjects(
  items: readonly LibrarySearchItem[],
  valuesOf: (item: LibrarySearchItem) => readonly (string | undefined)[] | undefined,
  minCount: number,
): Subject[] {
  const subjects = new Map<string, Subject>();
  for (const item of items) {
    const seen = new Set<string>();
    for (const value of valuesOf(item) ?? []) {
      const label = value?.trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const subject = subjects.get(key);
      if (!subject) {
        subjects.set(key, { key, label, count: 1 });
        continue;
      }
      subject.count++;
      if (compare(label, subject.label) < 0) subject.label = label;
    }
  }
  return [...subjects.values()]
    .filter(({ key, label, count }) => {
      // A quote cannot be written in a query, and a token must not be suggested.
      if (/["\u201c\u201d\uff02]/.test(label) || redactCredentialShapes(label) !== label) return false;
      return count >= minCount && !GENERIC_TOPICS.has(key);
    })
    .sort((a, b) => b.count - a.count || compare(a.key, b.key))
    .slice(0, SUBJECTS_PER_FAMILY);
}

function repos(count: number): string {
  return count === 1 ? "1 repository" : `${count} repositories`;
}

function flagshipCandidates(items: readonly LibrarySearchItem[], minCount: number): Candidate[] {
  // The highest step that still selects a useful, but not indiscriminate, share.
  const stepFor = (pool: readonly LibrarySearchItem[]) =>
    STAR_STEPS.find((step) => {
      const count = pool.filter((item) => (item.stars ?? 0) >= step).length;
      return count >= Math.max(minCount, Math.ceil(pool.length * 0.05));
    });
  const candidates: Candidate[] = [];
  const using = stepFor(items.filter((item) => item.status === "using"));
  if (using !== undefined) {
    candidates.push({
      id: "suggested-flagship-using",
      name: "Flagship tools I use",
      query: `status:using stars:>=${using}`,
      reason: (count) => `${repos(count)} you use have at least ${using} stars.`,
    });
  }
  const any = stepFor(items.filter((item) => !item.archived));
  if (any !== undefined) {
    candidates.push({
      id: "suggested-flagship",
      name: "Flagship projects",
      query: `stars:>=${any} -is:archived`,
      reason: (count) => `${repos(count)} have at least ${any} stars and are not archived.`,
    });
  }
  return candidates;
}

function buildFamilies(items: readonly LibrarySearchItem[], minCount: number) {
  const total = items.length;
  const languages = rankSubjects(items, (item) => [item.language], minCount);
  const languageKeys = new Set(languages.map((language) => language.key));
  const tags = rankSubjects(items, (item) => item.tags, minCount);
  const tagKeys = new Set(tags.map((tag) => tag.key));
  const topics = rankSubjects(items, (item) => item.topics, minCount).filter(
    ({ key }) => !languageKeys.has(key) && !tagKeys.has(key),
  );

  const themes: (Candidate & { count: number })[] = [
    ...tags.map(({ key, label, count }) => ({
      id: `suggested-tag-${key}`,
      name: `#${label}`,
      query: /\s/.test(label) ? `#"${label}"` : `#${label}`,
      count,
      reason: (matches: number) => `You tagged ${repos(matches)} with "${label}".`,
    })),
    ...topics.map(({ key, label, count }) => ({
      id: `suggested-topic-${key}`,
      name: `Topic: ${label}`,
      // There is no topic operator: a phrase searches every field, topics included.
      query: `"${label}"`,
      count,
      reason: (matches: number) =>
        `"${label}" is a recurring topic, mentioned by ${repos(matches)}.`,
      // Rules out short topics such as "ai", which also match "email".
      accepts: (matches: readonly LibrarySearchItem[]) => count >= matches.length * 0.6,
    })),
  ].sort((a, b) => b.count - a.count || compare(a.id, b.id));

  return {
    language: languages.map(
      ({ key, label }): Candidate => ({
        id: `suggested-lang-${key}`,
        name: `${label} projects`,
        query: `lang:${quoted(label)}`,
        reason: (count) =>
          `${label} is a main language of your library: ${repos(count)}, ${Math.round((count / total) * 100)}%.`,
      }),
    ),
    theme: themes as Candidate[],
    flagship: flagshipCandidates(items, minCount),
    cleanup: [
      {
        id: "suggested-stale",
        name: "Stale, review or drop",
        query: "is:stale",
        reason: (count) => `${repos(count)} had no push for over a year.`,
      },
      {
        id: "suggested-archived",
        name: "Archived upstream",
        query: "is:archived",
        reason: (count) => `${repos(count)} were archived by their owners.`,
      },
      {
        id: "suggested-unsorted",
        name: "Unsorted inbox",
        query: "status:inbox is:untagged",
        reason: (count) => `${repos(count)} have neither a tag nor a stage yet.`,
      },
    ] as Candidate[],
    notes: [
      {
        id: "suggested-notes",
        name: "Annotated deep picks",
        query: "has:note",
        reason: (count) => `You wrote notes on ${repos(count)}.`,
      },
    ] as Candidate[],
    trial: [
      {
        id: "suggested-want-to-try",
        name: "Next to try",
        query: "status:want-to-try",
        reason: (count) => `${repos(count)} are waiting to be tried.`,
      },
    ] as Candidate[],
  };
}

/** Which family fills each suggestion, so that one large family cannot take them all. */
const SLOTS = [
  "language",
  "theme",
  "flagship",
  "cleanup",
  "notes",
  "theme",
  "language",
  "trial",
  "cleanup",
  "theme",
] as const;

/**
 * Proposes views that would split the library in a useful way. Deterministic for
 * a given library and `now`, whatever the order of the items.
 *
 * Skipped: views the reader already has (same name or equivalent query), views
 * matching everything, and views matching the same repositories as a previous
 * suggestion. A small or uniform library can therefore yield fewer than three.
 */
export function suggestSmartViewsFromLibrary(
  items: readonly LibrarySearchItem[],
  existingViews: readonly SavedLibraryView[] = [],
  opts: SuggestSmartViewsOptions = {},
): SuggestedSmartCollection[] {
  const now = opts.now ?? Date.now();
  const minCount = Math.max(1, Math.floor(opts.minCount ?? 3) || 1);
  const max = Math.min(
    MAX_SUGGESTIONS,
    Math.max(0, Math.floor(opts.maxSuggestions ?? MAX_SUGGESTIONS) || 0),
  );
  if (max === 0 || items.length === 0) return [];

  const takenNames = new Set(existingViews.map((view) => nameKey(view.name)));
  const takenQueries = new Set(existingViews.map((view) => queryKey(view.query)));
  const takenResults = new Set<string>();
  const families = buildFamilies(items, minCount);
  const suggestions: SuggestedSmartCollection[] = [];

  for (const slot of SLOTS) {
    if (suggestions.length >= max) break;
    const queue = families[slot];
    while (queue.length > 0) {
      const candidate = queue.shift()!;
      if (takenNames.has(nameKey(candidate.name)) || takenQueries.has(queryKey(candidate.query))) {
        continue;
      }
      const matches = runQuery(items, candidate.query, now);
      if (matches.length < minCount || matches.length === items.length) continue;
      if (candidate.accepts && !candidate.accepts(matches)) continue;
      const result = matches.map((item) => item.fullName.toLowerCase()).sort().join("\n");
      if (takenResults.has(result)) continue;
      takenResults.add(result);
      suggestions.push({
        id: candidate.id,
        name: candidate.name,
        query: candidate.query,
        matchCount: matches.length,
        sampleRepos: matches
          .sort(
            (a, b) =>
              (b.stars ?? -1) - (a.stars ?? -1) ||
              compare(a.fullName.toLowerCase(), b.fullName.toLowerCase()),
          )
          .slice(0, 3)
          .map((item) => item.fullName),
        reason: candidate.reason(matches.length),
      });
      break;
    }
  }
  return suggestions;
}
