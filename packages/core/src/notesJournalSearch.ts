/**
 * Personal notes journal search and action extractor.
 *
 * A reader who annotates hundreds of starred projects writes down architecture
 * sketches, the pitfalls they hit and the tasks they still want to try. This
 * module searches that private corpus at once, hands back a safe highlighted
 * excerpt and collects the unfinished `- [ ]` lines of the whole library.
 *
 * Rules that drive the module:
 * - Pure and deterministic. No clock, no I/O, no DOM, no network.
 * - Zero ReDoS. Queries and notes are scanned with indexOf and linear loops;
 *   no backtracking pattern ever sees user text.
 * - Zero raw HTML. A highlight is a list of `{ text, matched }` segments for a
 *   renderer to style; the module never builds a markup string.
 * - No prototype pollution. Everything user supplied goes into a Map or a Set,
 *   and names such as `__proto__` are rejected before they reach a lookup.
 */

export type NotesJournalLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** One annotated project of the reader's starred set. */
export interface NoteJournalEntryInput {
  /** "owner/repo" of the annotated project. */
  fullName: string;
  /** The reader's own note. */
  note?: string | null;
  /** What the reader wants to get out of the project. */
  readingGoal?: string | null;
  /** Main language of the project. */
  language?: string | null;
  /** Tags the reader added by hand. */
  tags?: readonly string[];
  /** ISO timestamp of the last edit of the note. */
  updatedAt?: string | null;
}

/** One piece of a highlighted excerpt. */
export interface HighlightSegment {
  /** Plain text; never markup. */
  text: string;
  /** True when the text is part of a query match. */
  matched: boolean;
}

/** One Markdown checklist line of a note. */
export interface ExtractedChecklistItem {
  /** The project the item belongs to. */
  repoFullName: string;
  /** The line without its "- [ ] " prefix. */
  text: string;
  /** True for "- [x]" and "- [X]". */
  checked: boolean;
}

/** One note that matches a query. */
export interface NoteSearchHit {
  fullName: string;
  language: string | null;
  tags: string[];
  /** The note timestamp, or null when it was missing or unparsable. */
  updatedAt: string | null;
  /** Deterministic relevance score; always a positive integer. */
  score: number;
  /** Safe excerpt of the note; the texts joined are a plain substring. */
  snippetSegments: HighlightSegment[];
  /** Unfinished checklist lines of the note. */
  openTodoCount: number;
  /** Finished checklist lines of the note. */
  doneTodoCount: number;
}

/** The result of one journal search. */
export interface NotesJournalSearchReport {
  locale: NotesJournalLocale;
  /** The query as it was received, trimmed and capped. */
  query: string;
  /** Notes that made it into the index. */
  totalNotesIndexed: number;
  /** Notes matching the query and the filters, before the limit is applied. */
  totalHits: number;
  /** The best matches, at most the requested limit. */
  hits: NoteSearchHit[];
  /** Unfinished checklist lines of every matching note. */
  totalOpenTodos: number;
  /** A one line, localized summary of the search. */
  summaryText: string;
}

/** How to run one journal search. */
export interface NotesJournalSearchOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko"; anything else falls back to "en". */
  locale?: string;
  /**
   * Free words are combined with AND, a "quoted phrase" must appear word for
   * word. Capped at 256 characters.
   */
  query?: string;
  /** Keeps only notes of this language. */
  language?: string | null;
  /** Keeps only notes carrying this tag. */
  tag?: string | null;
  /** Keeps only notes that still hold an unfinished checklist line. */
  onlyWithOpenTodos?: boolean;
  /** Maximum number of hits; defaults to 50 and is capped at 200. */
  limit?: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** A query longer than this is cut; a longer query is not more precise. */
export const MAX_NOTES_QUERY_LENGTH = 256;

/** A query holds at most this many terms, so one search stays cheap. */
export const MAX_NOTES_QUERY_TERMS = 32;

/** Hits returned when the caller does not choose a limit. */
export const DEFAULT_NOTES_SEARCH_LIMIT = 50;

/** Hard ceiling for the number of hits. */
export const MAX_NOTES_SEARCH_LIMIT = 200;

/** Hard ceiling for the length of one highlighted excerpt. */
export const MAX_SNIPPET_LENGTH = 220;

const SNIPPET_CONTEXT_BEFORE = 64;
const SNIPPET_CONTEXT_AFTER = 96;

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

const SUPPORTED_LOCALES: readonly NotesJournalLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

/** Owner names of a repository: letters, digits and dashes. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;

/** Repository names: letters, digits, dots, dashes and underscores. */
const REPO_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Names that would poison a plain object lookup. A repository may not carry
 * one of them, whatever the case.
 */
const POISONED_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** One checklist line of a note. */
interface ChecklistLine {
  /** Where the text of the item starts in the note. */
  bodyStart: number;
  /** Where the text of the item ends in the note. */
  bodyEnd: number;
  /** True for "- [x]" and "- [X]". */
  checked: boolean;
}

/** True when the line opens or closes a fenced code block. */
function isFenceLine(text: string, start: number, end: number): boolean {
  let cursor = start;
  while (cursor < end && (text.charAt(cursor) === " " || text.charAt(cursor) === "\t")) cursor++;
  const marker = text.charAt(cursor);
  if (marker !== "`" && marker !== "~") return false;
  return (
    text.charAt(cursor + 1) === marker &&
    text.charAt(cursor + 2) === marker &&
    cursor + 2 < end
  );
}

/**
 * Reads the checklist line between two offsets. The line is parsed with plain
 * character checks, so a long note never pays for a regular expression.
 */
function matchChecklistLine(text: string, start: number, end: number): ChecklistLine | null {
  let cursor = start;
  while (cursor < end && (text.charAt(cursor) === " " || text.charAt(cursor) === "\t")) cursor++;
  const marker = text.charAt(cursor);
  if (marker !== "-" && marker !== "*") return null;
  cursor++;
  while (cursor < end && (text.charAt(cursor) === " " || text.charAt(cursor) === "\t")) cursor++;
  if (text.charAt(cursor) !== "[") return null;
  const state = text.charAt(cursor + 1);
  if (state !== " " && state !== "x" && state !== "X") return null;
  if (text.charAt(cursor + 2) !== "]") return null;
  cursor += 3;
  while (cursor < end && (text.charAt(cursor) === " " || text.charAt(cursor) === "\t")) cursor++;
  let bodyEnd = end;
  while (bodyEnd > cursor) {
    const last = text.charAt(bodyEnd - 1);
    if (last !== " " && last !== "\t") break;
    bodyEnd--;
  }
  if (bodyEnd <= cursor) return null;
  return { bodyStart: cursor, bodyEnd, checked: state !== " " };
}

/**
 * Walks the lines of a note and reports every checklist item. Items inside a
 * fenced code block are skipped, so an example in a code sample is never a
 * task.
 */
function scanChecklist(note: string, onItem: (item: ChecklistLine) => void): void {
  const length = note.length;
  let start = 0;
  let insideFence = false;
  while (start <= length) {
    let end = note.indexOf("\n", start);
    if (end < 0) end = length;
    let lineEnd = end;
    if (lineEnd > start && note.charCodeAt(lineEnd - 1) === 13) lineEnd--;
    if (isFenceLine(note, start, lineEnd)) {
      insideFence = !insideFence;
    } else if (!insideFence) {
      const match = matchChecklistLine(note, start, lineEnd);
      if (match) onItem(match);
    }
    if (end === length) break;
    start = end + 1;
  }
}

/** Characters that keep a word from ending: letters, digits and underscore. */
const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

/** Text that needs the full width fold before it can be compared. */
const NEEDS_FOLD = /[\uff01-\uff5e\u0130]/;

/**
 * Case and full width insensitive form of a string. It keeps the UTF-16 length,
 * so an offset found in the folded text is valid in the original.
 */
function fold(text: string): string {
  if (!NEEDS_FOLD.test(text)) return text.toLowerCase();
  return text
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    // Lowercasing U+0130 would add a code unit and shift every later offset.
    .replace(/\u0130/g, "i")
    .toLowerCase();
}

/**
 * True when the character continues a word, so "rust" is not inside "rusty".
 * ASCII is answered with a character code; only the other scripts need the
 * slower property pattern.
 */
function isWordCharacter(character: string): boolean {
  if (!character) return false;
  const code = character.charCodeAt(0);
  if (code >= 97 && code <= 122) return true;
  if (code >= 65 && code <= 90) return true;
  if (code >= 48 && code <= 57) return true;
  if (code === 95) return true;
  if (code < 128) return false;
  return WORD_CHARACTER.test(character);
}

/** Trims and folds a value used as a filter. */
function normalizeFilterValue(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? fold(trimmed) : null;
}

/**
 * Resolves a locale code. "zh_TW" and "zh-Hant" are understood; anything the
 * module does not know falls back to English.
 */
export function resolveNotesJournalLocale(input?: string | null): NotesJournalLocale {
  if (typeof input !== "string") return "en";
  const cleaned = input.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return "en";
  const exact = SUPPORTED_LOCALES.find((locale) => locale.toLowerCase() === cleaned);
  if (exact) return exact;
  if (
    cleaned === "zh-tw" ||
    cleaned === "zh-hk" ||
    cleaned === "zh-mo" ||
    cleaned.startsWith("zh-hant")
  ) {
    return "zh-TW";
  }
  if (
    cleaned === "zh-cn" ||
    cleaned === "zh-sg" ||
    cleaned === "zh" ||
    cleaned.startsWith("zh-hans")
  ) {
    return "zh-CN";
  }
  if (cleaned === "ja" || cleaned.startsWith("ja-")) return "ja";
  if (cleaned === "ko" || cleaned.startsWith("ko-")) return "ko";
  if (cleaned === "en" || cleaned.startsWith("en-")) return "en";
  return "en";
}

/**
 * True for a usable "owner/repo" pair. The name must look like a GitHub
 * repository and must not carry a name that would poison a lookup.
 */
export function isValidNoteFullName(fullName: unknown): fullName is string {
  if (typeof fullName !== "string") return false;
  const name = fullName.trim();
  if (!name || name.length > 200) return false;
  const slash = name.indexOf("/");
  if (slash <= 0 || slash === name.length - 1) return false;
  if (name.indexOf("/", slash + 1) !== -1) return false;
  const owner = name.slice(0, slash);
  const repo = name.slice(slash + 1);
  if (POISONED_NAMES.has(fold(owner)) || POISONED_NAMES.has(fold(repo))) return false;
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo)) return false;
  return true;
}

/** Reads a timestamp; an unparsable or missing value yields null. */
function readTimestamp(value: string | null | undefined): { text: string | null; ms: number } {
  if (typeof value !== "string") return { text: null, ms: Number.NEGATIVE_INFINITY };
  const trimmed = value.trim();
  if (!trimmed) return { text: null, ms: Number.NEGATIVE_INFINITY };
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return { text: null, ms: Number.NEGATIVE_INFINITY };
  return { text: trimmed, ms };
}

/* ------------------------------------------------------------------ *
 * Query parsing
 * ------------------------------------------------------------------ */

/** One term of a query. */
interface QueryTerm {
  /** Folded text of the term. */
  value: string;
  /** True for a quoted phrase, which must appear word for word. */
  phrase: boolean;
}

/**
 * Reads the terms of a query. Free words are separated by spaces, a quoted
 * phrase stays one term. The scan is linear and never throws.
 */
function parseQuery(rawQuery: string): QueryTerm[] {
  const query = typeof rawQuery === "string" ? rawQuery.slice(0, MAX_NOTES_QUERY_LENGTH) : "";
  const terms: QueryTerm[] = [];
  const seen = new Set<string>();
  let index = 0;
  while (index < query.length && terms.length < MAX_NOTES_QUERY_TERMS) {
    const character = query[index]!;
    if (character === '"' || character === "\u201c") {
      let cursor = index + 1;
      let buffer = "";
      while (cursor < query.length && query[cursor] !== '"' && query[cursor] !== "\u201d") {
        buffer += query[cursor];
        cursor++;
      }
      const value = fold(buffer.trim().replace(/\s+/g, " "));
      if (value) addTerm(terms, seen, value, true);
      index = cursor < query.length ? cursor + 1 : cursor;
      continue;
    }
    if (/\s/.test(character)) {
      index++;
      continue;
    }
    let cursor = index;
    let buffer = "";
    while (cursor < query.length && !/\s/.test(query[cursor]!)) {
      const current = query[cursor]!;
      if (current === '"' || current === "\u201c") break;
      buffer += current;
      cursor++;
    }
    const value = fold(buffer.trim());
    if (value) addTerm(terms, seen, value, false);
    index = cursor > index ? cursor : index + 1;
  }
  return terms;
}

/** Adds a term once; the same word twice must not count twice. */
function addTerm(
  terms: QueryTerm[],
  seen: Set<string>,
  value: string,
  phrase: boolean,
): void {
  const key = (phrase ? "p:" : "w:") + value;
  if (seen.has(key)) return;
  seen.add(key);
  terms.push({ value, phrase });
}

/* ------------------------------------------------------------------ *
 * Checklist extraction
 * ------------------------------------------------------------------ */

/**
 * Reads the Markdown checklist lines of a note.
 *
 * Only real list items count: "- [ ] task", "* [ ] task", "- [x] task" and
 * "- [X] task". Empty items are skipped, and items inside a fenced code block
 * are ignored, so an example in a code sample is never a task.
 */
export function extractChecklistFromNote(
  repoFullName: string,
  note: string,
): ExtractedChecklistItem[] {
  const items: ExtractedChecklistItem[] = [];
  const name = typeof repoFullName === "string" ? repoFullName.trim() : "";
  const text = typeof note === "string" ? note : "";
  if (!text) return items;

  scanChecklist(text, (match) => {
    items.push({
      repoFullName: name,
      text: text.slice(match.bodyStart, match.bodyEnd),
      checked: match.checked,
    });
  });
  return items;
}

/**
 * Counts the open and the finished items of a note. The text of an item is
 * never copied, so a large library stays cheap to index.
 */
function countChecklistItems(note: string): { open: number; done: number } {
  let open = 0;
  let done = 0;
  if (!note) return { open, done };
  scanChecklist(note, (match) => {
    if (match.checked) done++;
    else open++;
  });
  return { open, done };
}

/* ------------------------------------------------------------------ *
 * Index
 * ------------------------------------------------------------------ */

/** One note, prepared for searching. */
interface IndexedNote {
  fullName: string;
  language: string | null;
  tags: string[];
  tagKeys: Set<string>;
  updatedAt: string | null;
  updatedAtMs: number;
  note: string;
  readingGoal: string;
  noteFolded: string;
  goalFolded: string;
  openTodos: number;
  doneTodos: number;
}

/**
 * Prepares the notes for searching: empty notes are dropped, broken repository
 * names are rejected and the same repository is kept only once.
 */
function buildIndex(entries: readonly NoteJournalEntryInput[]): IndexedNote[] {
  const index = new Map<string, IndexedNote>();
  if (!Array.isArray(entries)) return [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    if (!isValidNoteFullName(entry.fullName)) continue;
    const note = typeof entry.note === "string" ? entry.note : "";
    const readingGoal = typeof entry.readingGoal === "string" ? entry.readingGoal : "";
    if (!note.trim() && !readingGoal.trim()) continue;

    const fullName = entry.fullName.trim();
    const key = fold(fullName);
    if (index.has(key)) continue;

    const tags: string[] = [];
    const tagKeys = new Set<string>();
    if (Array.isArray(entry.tags)) {
      for (const tag of entry.tags) {
        if (typeof tag !== "string") continue;
        const trimmed = tag.trim();
        if (!trimmed) continue;
        const tagKey = fold(trimmed);
        if (tagKeys.has(tagKey)) continue;
        tagKeys.add(tagKey);
        tags.push(trimmed);
      }
    }

    const checklist = countChecklistItems(note);
    const openTodos = checklist.open;
    const doneTodos = checklist.done;

    const timestamp = readTimestamp(entry.updatedAt);
    const language =
      typeof entry.language === "string" && entry.language.trim() ? entry.language.trim() : null;

    index.set(key, {
      fullName,
      language,
      tags,
      tagKeys,
      updatedAt: timestamp.text,
      updatedAtMs: timestamp.ms,
      note,
      readingGoal,
      noteFolded: fold(note),
      goalFolded: fold(readingGoal),
      openTodos,
      doneTodos,
    });
  }
  return [...index.values()];
}

/* ------------------------------------------------------------------ *
 * Matching and scoring
 * ------------------------------------------------------------------ */

/** Where and how often a term was found. */
interface TermHit {
  count: number;
  first: number;
  /** True when the first hit is a whole word and not a part of a longer one. */
  whole: boolean;
}

/** Counts the hits of a term and remembers the first one. */
function findTerm(haystack: string, needle: string): TermHit | null {
  if (!needle || !haystack) return null;
  let count = 0;
  let first = -1;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    if (first < 0) first = at;
    count++;
    from = at + needle.length;
  }
  if (count === 0) return null;
  const before = first > 0 ? haystack[first - 1]! : "";
  const after = first + needle.length < haystack.length ? haystack[first + needle.length]! : "";
  const whole = !isWordCharacter(before) && !isWordCharacter(after);
  return { count, first, whole };
}

/**
 * Scores a note against the query. Returns null when the note does not match;
 * every term must be found, in the note or in the reading goal.
 */
function scoreNote(
  item: IndexedNote,
  terms: readonly QueryTerm[],
): { score: number; noteHits: Map<string, TermHit>; goalHits: Map<string, TermHit> } | null {
  if (terms.length === 0) {
    return { score: 1, noteHits: new Map(), goalHits: new Map() };
  }

  const noteHits = new Map<string, TermHit>();
  const goalHits = new Map<string, TermHit>();
  let score = 0;

  for (const term of terms) {
    const key = (term.phrase ? "p:" : "w:") + term.value;
    const noteHit = findTerm(item.noteFolded, term.value);
    const goalHit = findTerm(item.goalFolded, term.value);
    if (!noteHit && !goalHit) return null;
    if (noteHit) noteHits.set(key, noteHit);
    if (goalHit) goalHits.set(key, goalHit);

    const base = term.phrase ? 120 : 50;
    if (noteHit) {
      score += base;
      score += Math.min(noteHit.count, 3) * 10;
      if (noteHit.whole) score += 15;
    } else {
      score += base - 10;
      score += Math.min(goalHit!.count, 3) * 6;
      if (goalHit!.whole) score += 8;
    }
  }

  // Every term is covered, so the note answers the whole question.
  score += terms.length * 10 + 25;
  return { score, noteHits, goalHits };
}

/* ------------------------------------------------------------------ *
 * Highlighted excerpt
 * ------------------------------------------------------------------ */

/** True for the trailing half of a surrogate pair. */
function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** A matched range of the excerpt. */
interface MatchRange {
  start: number;
  end: number;
}

/**
 * Cuts an excerpt around the first match and splits it into matched and
 * unmatched pieces. The texts of the pieces joined are a plain substring of
 * the source; no markup is ever produced.
 */
function buildSnippet(
  text: string,
  folded: string,
  terms: readonly QueryTerm[],
): HighlightSegment[] {
  const length = text.length;
  if (length === 0) return [];

  let anchorStart = -1;
  let anchorLength = 0;
  for (const term of terms) {
    const at = folded.indexOf(term.value);
    if (at < 0) continue;
    if (anchorStart < 0 || at < anchorStart) {
      anchorStart = at;
      anchorLength = term.value.length;
    }
  }

  let start: number;
  let end: number;
  if (anchorStart < 0) {
    start = 0;
    end = Math.min(length, MAX_SNIPPET_LENGTH);
  } else {
    start = Math.max(0, anchorStart - SNIPPET_CONTEXT_BEFORE);
    end = Math.min(length, anchorStart + anchorLength + SNIPPET_CONTEXT_AFTER);
    if (end - start > MAX_SNIPPET_LENGTH) end = start + MAX_SNIPPET_LENGTH;
    if (end > length) end = length;
  }
  // Never cut a surrogate pair in half.
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start--;
  if (end < length && isLowSurrogate(text.charCodeAt(end))) end++;
  if (end - start > MAX_SNIPPET_LENGTH) end = start + MAX_SNIPPET_LENGTH;
  if (end <= start) return [];

  const ranges: MatchRange[] = [];
  for (const term of terms) {
    if (!term.value) continue;
    let from = start;
    while (from < end) {
      const at = folded.indexOf(term.value, from);
      if (at < 0 || at >= end) break;
      ranges.push({ start: at, end: Math.min(end, at + term.value.length) });
      from = at + Math.max(1, term.value.length);
    }
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: MatchRange[] = [];
  for (const range of ranges) {
    if (range.end <= range.start) continue;
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      continue;
    }
    merged.push({ start: range.start, end: range.end });
  }

  const segments: HighlightSegment[] = [];
  let cursor = start;
  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), matched: false });
    }
    segments.push({ text: text.slice(range.start, range.end), matched: true });
    cursor = range.end;
  }
  if (cursor < end) segments.push({ text: text.slice(cursor, end), matched: false });
  return segments;
}

/* ------------------------------------------------------------------ *
 * Search
 * ------------------------------------------------------------------ */

/** Reads the limit; anything odd falls back to the default. */
function readLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_NOTES_SEARCH_LIMIT;
  return Math.max(0, Math.min(MAX_NOTES_SEARCH_LIMIT, Math.floor(limit)));
}

/** A hit with the timestamp already read, so the sort stays cheap. */
interface RankedHit {
  hit: NoteSearchHit;
  updatedAtMs: number;
  /** The indexed note, so the excerpt can be cut once the limit is known. */
  item: IndexedNote;
  /** True when the excerpt comes from the note rather than the reading goal. */
  useNote: boolean;
}

/** Best match first, then the newest note, then the name. */
function compareHits(a: RankedHit, b: RankedHit): number {
  if (b.hit.score !== a.hit.score) return b.hit.score - a.hit.score;
  if (a.updatedAtMs !== b.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
  const aName = a.hit.fullName.toLowerCase();
  const bName = b.hit.fullName.toLowerCase();
  if (aName !== bName) return aName < bName ? -1 : 1;
  if (a.hit.fullName !== b.hit.fullName) return a.hit.fullName < b.hit.fullName ? -1 : 1;
  return 0;
}

/** Writes the one line summary of a search. */
function summarize(
  locale: NotesJournalLocale,
  indexed: number,
  totalHits: number,
  shown: number,
  openTodos: number,
  query: string,
): string {
  switch (locale) {
    case "zh-TW":
      return (
        `共索引 ${indexed} 筆個人筆記，找到 ${totalHits} 筆` +
        `${query ? `符合「${query}」的` : "符合篩選條件的"}筆記（顯示 ${shown} 筆），` +
        `其中共有 ${openTodos} 項待辦尚未完成。`
      );
    case "zh-CN":
      return (
        `共索引 ${indexed} 篇个人笔记，找到 ${totalHits} 篇` +
        `${query ? `符合「${query}」的` : "符合筛选条件的"}笔记（显示 ${shown} 篇），` +
        `其中共有 ${openTodos} 项待办尚未完成。`
      );
    case "ja":
      return (
        `個人ノート ${indexed} 件を索引し、${query ? `「${query}」に一致する` : "条件に一致する"} ` +
        `${totalHits} 件が見つかりました（${shown} 件を表示）。` +
        `未完了のタスクは ${openTodos} 件です。`
      );
    case "ko":
      return (
        `개인 노트 ${indexed}건을 색인했으며, ${query ? `"${query}" 검색 결과` : "필터 결과"} ` +
        `${totalHits}건을 찾았습니다(${shown}건 표시). 미완료 할 일은 ${openTodos}건입니다.`
      );
    case "en":
    default:
      return (
        `Indexed ${indexed} personal ${indexed === 1 ? "note" : "notes"} and found ${totalHits} ` +
        `${query ? `matching "${query}"` : "matching the filters"} (showing ${shown}); ` +
        `${openTodos} open ${openTodos === 1 ? "todo" : "todos"} remain.`
      );
  }
}

/**
 * Searches the personal notes of the starred set.
 *
 * Free words are combined with AND, a "quoted phrase" must appear word for
 * word, and the filters narrow the result further. The excerpt of every hit
 * is a list of plain text segments, so a renderer can style the matches
 * without ever touching markup.
 */
export function searchPersonalNotesJournal(
  entries: readonly NoteJournalEntryInput[],
  options?: NotesJournalSearchOptions,
): NotesJournalSearchReport {
  const locale = resolveNotesJournalLocale(options?.locale);
  const rawQuery = typeof options?.query === "string" ? options.query : "";
  const query = rawQuery.slice(0, MAX_NOTES_QUERY_LENGTH).trim();
  const terms = parseQuery(rawQuery);
  const languageFilter = normalizeFilterValue(options?.language);
  const tagFilter = normalizeFilterValue(options?.tag);
  const onlyWithOpenTodos = options?.onlyWithOpenTodos === true;
  const limit = readLimit(options?.limit);

  const index = buildIndex(entries);
  const matches: RankedHit[] = [];
  let totalOpenTodos = 0;

  for (const item of index) {
    if (languageFilter !== null && fold(item.language ?? "") !== languageFilter) continue;
    if (tagFilter !== null && !item.tagKeys.has(tagFilter)) continue;
    if (onlyWithOpenTodos && item.openTodos === 0) continue;

    const scored = scoreNote(item, terms);
    if (!scored) continue;

    totalOpenTodos += item.openTodos;
    // Without a query the note itself is the excerpt; with one, the field that
    // carries the most matches wins.
    const useNote =
      terms.length === 0
        ? item.note.length > 0
        : scored.noteHits.size > 0 && scored.noteHits.size >= scored.goalHits.size;

    matches.push({
      updatedAtMs: item.updatedAtMs,
      item,
      useNote,
      hit: {
        fullName: item.fullName,
        language: item.language,
        tags: [...item.tags],
        updatedAt: item.updatedAt,
        score: Math.max(1, Math.round(scored.score)),
        snippetSegments: [],
        openTodoCount: item.openTodos,
        doneTodoCount: item.doneTodos,
      },
    });
  }

  matches.sort(compareHits);
  // Only the notes that are returned get an excerpt, so a big library does not
  // pay for text nobody reads.
  const hits = matches.slice(0, limit).map((ranked) => {
    const text = ranked.useNote ? ranked.item.note : ranked.item.readingGoal;
    const folded = ranked.useNote ? ranked.item.noteFolded : ranked.item.goalFolded;
    ranked.hit.snippetSegments = buildSnippet(text, folded, terms);
    return ranked.hit;
  });

  return {
    locale,
    query,
    totalNotesIndexed: index.length,
    totalHits: matches.length,
    hits,
    totalOpenTodos,
    summaryText: summarize(
      locale,
      index.length,
      matches.length,
      hits.length,
      totalOpenTodos,
      query,
    ),
  };
}

/**
 * Every unfinished checklist line of the whole library, in the order of the
 * entries. A convenient way to build a single "what is left to try" list.
 */
export function collectOpenTodos(
  entries: readonly NoteJournalEntryInput[],
): ExtractedChecklistItem[] {
  const todos: ExtractedChecklistItem[] = [];
  for (const item of buildIndex(entries)) {
    for (const entry of extractChecklistFromNote(item.fullName, item.note)) {
      if (!entry.checked) todos.push(entry);
    }
  }
  return todos;
}
