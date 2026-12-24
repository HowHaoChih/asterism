/**
 * Tests for the personal notes journal search and action extractor.
 *
 * The module guards three things the reader must be able to trust: the search
 * never throws, the excerpt is plain text (no markup ever reaches the caller)
 * and the whole library stays searchable at the size of a heavy account.
 */
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NOTES_SEARCH_LIMIT,
  MAX_NOTES_SEARCH_LIMIT,
  MAX_NOTES_QUERY_LENGTH,
  MAX_SNIPPET_LENGTH,
  collectOpenTodos,
  extractChecklistFromNote,
  isValidNoteFullName,
  resolveNotesJournalLocale,
  searchPersonalNotesJournal,
  type NoteJournalEntryInput,
  type NoteSearchHit,
} from "../src/notesJournalSearch.ts";

vi.setConfig({ testTimeout: 60_000 });

/** A note with one open and one finished task. */
const RICH_NOTE = [
  "Local-first sync keeps the journal on the device.",
  "- [ ] write the offline merge test",
  "- [x] measure the cold start time",
].join("\n");

/** Builds one note entry. */
function entry(
  fullName: string,
  overrides: Partial<NoteJournalEntryInput> = {},
): NoteJournalEntryInput {
  return {
    fullName,
    note: RICH_NOTE,
    readingGoal: "Understand the offline write path.",
    language: "Rust",
    tags: ["keep"],
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

/** The text of an excerpt, with the pieces joined back together. */
function snippetText(hit: NoteSearchHit): string {
  return hit.snippetSegments.map((segment) => segment.text).join("");
}

/** The length of an excerpt. */
function snippetLength(hit: NoteSearchHit): number {
  return hit.snippetSegments.reduce((total, segment) => total + segment.text.length, 0);
}

/** Every matched piece of an excerpt. */
function matchedText(hit: NoteSearchHit): string {
  return hit.snippetSegments
    .filter((segment) => segment.matched)
    .map((segment) => segment.text)
    .join("");
}

/* ------------------------------------------------------------------ *
 * Checklist extraction
 * ------------------------------------------------------------------ */

describe("extractChecklistFromNote", () => {
  it("returns nothing for an empty note", () => {
    expect(extractChecklistFromNote("acme/repo", "")).toEqual([]);
  });

  it("returns nothing for a missing note", () => {
    expect(extractChecklistFromNote("acme/repo", undefined as unknown as string)).toEqual([]);
  });

  it("reads an open dash item", () => {
    expect(extractChecklistFromNote("acme/repo", "- [ ] write the test")).toEqual([
      { repoFullName: "acme/repo", text: "write the test", checked: false },
    ]);
  });

  it("reads an open star item", () => {
    expect(extractChecklistFromNote("acme/repo", "* [ ] write the test")).toEqual([
      { repoFullName: "acme/repo", text: "write the test", checked: false },
    ]);
  });

  it("reads a finished item in lower case", () => {
    expect(extractChecklistFromNote("acme/repo", "- [x] done already")).toEqual([
      { repoFullName: "acme/repo", text: "done already", checked: true },
    ]);
  });

  it("reads a finished item in upper case", () => {
    expect(extractChecklistFromNote("acme/repo", "- [X] done already")).toEqual([
      { repoFullName: "acme/repo", text: "done already", checked: true },
    ]);
  });

  it("skips an empty item", () => {
    expect(extractChecklistFromNote("acme/repo", "- [ ]   ")).toEqual([]);
  });

  it("skips items inside a fenced code block", () => {
    const note = ["```md", "- [ ] example item", "```", "- [ ] real item"].join("\n");
    expect(extractChecklistFromNote("acme/repo", note).map((item) => item.text)).toEqual([
      "real item",
    ]);
  });

  it("skips everything after an unclosed fence", () => {
    const note = ["```md", "- [ ] example item"].join("\n");
    expect(extractChecklistFromNote("acme/repo", note)).toEqual([]);
  });

  it("reads items again after a fence closes", () => {
    const note = ["```", "text", "```", "- [ ] after the fence"].join("\n");
    expect(extractChecklistFromNote("acme/repo", note).map((item) => item.text)).toEqual([
      "after the fence",
    ]);
  });

  it("keeps the order of the items", () => {
    const note = "- [ ] first\n- [x] second\n- [ ] third";
    expect(extractChecklistFromNote("acme/repo", note).map((item) => item.text)).toEqual([
      "first",
      "second",
      "third",
    ]);
  });

  it("marks the finished items as checked", () => {
    const note = "- [ ] first\n- [x] second\n- [ ] third";
    expect(extractChecklistFromNote("acme/repo", note).map((item) => item.checked)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("ignores a line that is not a checklist item", () => {
    expect(extractChecklistFromNote("acme/repo", "just a paragraph")).toEqual([]);
  });

  it("ignores a numbered list", () => {
    expect(extractChecklistFromNote("acme/repo", "1. [ ] not a task")).toEqual([]);
  });

  it("reads an indented item", () => {
    expect(extractChecklistFromNote("acme/repo", "  - [ ] nested task")).toEqual([
      { repoFullName: "acme/repo", text: "nested task", checked: false },
    ]);
  });

  it("trims the text of an item", () => {
    expect(extractChecklistFromNote("acme/repo", "- [ ]    spaced out   ")[0]?.text).toBe(
      "spaced out",
    );
  });

  it("trims the repository name", () => {
    expect(extractChecklistFromNote("  acme/repo  ", "- [ ] task")[0]?.repoFullName).toBe(
      "acme/repo",
    );
  });

  it("reads a note with windows line endings", () => {
    expect(extractChecklistFromNote("acme/repo", "- [ ] one\r\n- [x] two")).toHaveLength(2);
  });

  it("keeps a task that holds markup as plain text", () => {
    expect(extractChecklistFromNote("acme/repo", "- [ ] read <https://example.com>")[0]?.text).toBe(
      "read <https://example.com>",
    );
  });
});

/* ------------------------------------------------------------------ *
 * Index hygiene
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal indexing", () => {
  it("handles an empty entry list", () => {
    const report = searchPersonalNotesJournal([]);
    expect(report.totalNotesIndexed).toBe(0);
    expect(report.totalHits).toBe(0);
    expect(report.hits).toEqual([]);
    expect(report.totalOpenTodos).toBe(0);
  });

  it("handles a missing entry list", () => {
    const report = searchPersonalNotesJournal(undefined as unknown as NoteJournalEntryInput[]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("skips a note without any text", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/empty", { note: "   ", readingGoal: "" }),
      entry("acme/kept"),
    ]);
    expect(report.totalNotesIndexed).toBe(1);
    expect(report.hits[0]?.fullName).toBe("acme/kept");
  });

  it("keeps a note that only holds a reading goal", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/goal-only", { note: "", readingGoal: "Learn the scheduler." }),
    ]);
    expect(report.totalNotesIndexed).toBe(1);
  });

  it("rejects a repository name without a slash", () => {
    const report = searchPersonalNotesJournal([entry("nonsense")]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("rejects a repository name with two slashes", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo/extra")]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("rejects a repository name without an owner", () => {
    const report = searchPersonalNotesJournal([entry("/repo")]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("rejects a repository name without a repository", () => {
    const report = searchPersonalNotesJournal([entry("acme/")]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("rejects a poisoned repository name", () => {
    const report = searchPersonalNotesJournal([
      entry("__proto__/evil", { note: "text" }),
      entry("acme/constructor", { note: "text" }),
      entry("acme/prototype", { note: "text" }),
      entry("constructor/acme", { note: "text" }),
    ]);
    expect(report.totalNotesIndexed).toBe(0);
  });

  it("does not touch the object prototype", () => {
    const before = Object.keys(Object.prototype).length;
    searchPersonalNotesJournal([
      entry("__proto__/evil", { note: "text", tags: ["__proto__"] }),
      entry("acme/ok", { note: "text", tags: ["constructor"] }),
    ], { tag: "__proto__" });
    expect(Object.keys(Object.prototype).length).toBe(before);
    expect((Object.prototype as unknown as Record<string, unknown>).evil).toBeUndefined();
  });

  it("keeps one entry per repository, whatever the case", () => {
    const report = searchPersonalNotesJournal([
      entry("Acme/Repo", { note: "first note" }),
      entry("acme/repo", { note: "second note" }),
    ]);
    expect(report.totalNotesIndexed).toBe(1);
    expect(report.hits[0]?.snippetSegments.map((segment) => segment.text).join("")).toContain(
      "first note",
    );
  });

  it("removes duplicate tags whatever the case", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/repo", { tags: ["Keep", "keep", "KEEP", "other"] }),
    ]);
    expect(report.hits[0]?.tags).toEqual(["Keep", "other"]);
  });

  it("drops empty tags", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo", { tags: ["", "  ", "real"] })]);
    expect(report.hits[0]?.tags).toEqual(["real"]);
  });

  it("reads a valid repository name", () => {
    expect(isValidNoteFullName("acme/repo")).toBe(true);
    expect(isValidNoteFullName("acme/repo.js")).toBe(true);
    expect(isValidNoteFullName("acme/repo-js")).toBe(true);
    expect(isValidNoteFullName("acme/repo_js")).toBe(true);
    expect(isValidNoteFullName("Acme/Repo")).toBe(true);
  });

  it("rejects an invalid repository name", () => {
    expect(isValidNoteFullName("acme repo")).toBe(false);
    expect(isValidNoteFullName("acme/repo/extra")).toBe(false);
    expect(isValidNoteFullName("")).toBe(false);
    expect(isValidNoteFullName(null)).toBe(false);
    expect(isValidNoteFullName("acme/__proto__")).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Query matching
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal matching", () => {
  it("finds a single word", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal" });
    expect(report.totalHits).toBe(1);
    expect(report.hits[0]?.fullName).toBe("acme/repo");
  });

  it("ignores the case of a word", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "JOURNAL" });
    expect(report.totalHits).toBe(1);
  });

  it("combines free words with AND", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal device" });
    expect(report.totalHits).toBe(1);
  });

  it("drops a note that misses one of the words", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal rocket" });
    expect(report.totalHits).toBe(0);
  });

  it("matches a quoted phrase word for word", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "a local first tool" })],
      { query: '"local first"' },
    );
    expect(report.totalHits).toBe(1);
  });

  it("drops a phrase whose words are not adjacent", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "a local, first tool" })],
      { query: '"local first"' },
    );
    expect(report.totalHits).toBe(0);
  });

  it("combines a quoted phrase with a free word", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "a local first tool" })],
      { query: '"local first" tool' },
    );
    expect(report.totalHits).toBe(1);
  });

  it("drops a note that misses the free word of a phrase query", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "a local first tool" })],
      { query: '"local first" rocket' },
    );
    expect(report.totalHits).toBe(0);
  });

  it("finds a Chinese keyword", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "這是一份純本機的筆記" })],
      { query: "本機" },
    );
    expect(report.totalHits).toBe(1);
  });

  it("finds a Japanese keyword", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "これはローカル優先のノートです" })],
      { query: "ローカル" },
    );
    expect(report.totalHits).toBe(1);
  });

  it("finds a Korean keyword", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "로컬 우선 노트입니다" })],
      { query: "로컬" },
    );
    expect(report.totalHits).toBe(1);
  });

  it("searches the reading goal as well", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "nothing here", readingGoal: "learn the scheduler" })],
      { query: "scheduler" },
    );
    expect(report.totalHits).toBe(1);
  });

  it("returns every note for an empty query", () => {
    const report = searchPersonalNotesJournal([entry("acme/a"), entry("acme/b")]);
    expect(report.totalHits).toBe(2);
    expect(report.hits.every((hit) => hit.score > 0)).toBe(true);
  });

  it("returns every note for a query of spaces", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { query: "   " });
    expect(report.totalHits).toBe(1);
  });

  it("does not throw on a very long query", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { query: "word ".repeat(400) });
    expect(report.query.length).toBeLessThanOrEqual(MAX_NOTES_QUERY_LENGTH);
    expect(report.totalHits).toBe(0);
  });

  it("does not throw on an unclosed quote", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/a", { note: "local first tool" })],
      { query: '"local first' },
    );
    expect(report.totalHits).toBe(1);
  });

  it("does not throw on a query of only quotes", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { query: '"""' });
    expect(report.totalHits).toBe(1);
  });

  it("does not count the same word twice", () => {
    const once = searchPersonalNotesJournal([entry("acme/a")], { query: "journal" });
    const twice = searchPersonalNotesJournal([entry("acme/a")], { query: "journal journal" });
    expect(twice.hits[0]?.score).toBe(once.hits[0]?.score);
  });
});

/* ------------------------------------------------------------------ *
 * Excerpts
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal excerpts", () => {
  it("marks the matched text", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal" });
    expect(matchedText(report.hits[0]!)).toContain("journal");
  });

  it("keeps the excerpt a plain substring of the note", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal" });
    const joined = snippetText(report.hits[0]!);
    expect(RICH_NOTE.includes(joined)).toBe(true);
  });

  it("keeps the excerpt within the length ceiling", () => {
    const long = "word ".repeat(400) + "needle " + "word ".repeat(400);
    const report = searchPersonalNotesJournal([entry("acme/repo", { note: long })], {
      query: "needle",
    });
    expect(snippetLength(report.hits[0]!)).toBeLessThanOrEqual(MAX_SNIPPET_LENGTH);
  });

  it("keeps the excerpt of a short note whole", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "short note" })],
      { query: "note" },
    );
    expect(snippetText(report.hits[0]!)).toBe("short note");
  });

  it("cuts the excerpt around the first match", () => {
    const note = `${"filler ".repeat(80)}needle${" filler".repeat(80)}`;
    const report = searchPersonalNotesJournal([entry("acme/repo", { note })], {
      query: "needle",
    });
    const joined = snippetText(report.hits[0]!);
    expect(joined).toContain("needle");
    expect(joined.length).toBeLessThan(note.length);
  });

  it("never produces markup", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal" });
    const json = JSON.stringify(report);
    expect(json).not.toMatch(/<\/?(mark|em|strong|span|b|i)\b/i);
  });

  it("keeps markup of the source note as plain text", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "a <b>bold</b> claim" })],
      { query: "bold" },
    );
    expect(snippetText(report.hits[0]!)).toContain("<b>bold</b>");
    expect(matchedText(report.hits[0]!)).toBe("bold");
    expect(report.hits[0]?.snippetSegments.every((segment) => typeof segment.matched === "boolean"))
      .toBe(true);
  });

  it("marks every hit of the excerpt", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/repo", { note: "journal one and journal two" })],
      { query: "journal" },
    );
    const matched = report.hits[0]!.snippetSegments.filter((segment) => segment.matched);
    expect(matched.length).toBe(2);
    expect(matched.every((segment) => segment.text === "journal")).toBe(true);
  });

  it("joins the excerpt pieces back into the source text", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")], { query: "journal" });
    const hit = report.hits[0]!;
    const joined = snippetText(hit);
    for (const segment of hit.snippetSegments) {
      expect(joined).toContain(segment.text);
    }
  });

  it("gives an excerpt to a note that matched only the filters", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")]);
    expect(report.hits[0]?.snippetSegments.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ *
 * Filters
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal filters", () => {
  it("keeps only the notes of one language", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/rust", { language: "Rust" }), entry("acme/go", { language: "Go" })],
      { language: "Rust" },
    );
    expect(report.hits.map((hit) => hit.fullName)).toEqual(["acme/rust"]);
  });

  it("ignores the case of a language", () => {
    const report = searchPersonalNotesJournal([entry("acme/rust", { language: "Rust" })], {
      language: "rust",
    });
    expect(report.totalHits).toBe(1);
  });

  it("drops a note without a language when a language is asked for", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo", { language: null })], {
      language: "Rust",
    });
    expect(report.totalHits).toBe(0);
  });

  it("keeps only the notes of one tag", () => {
    const report = searchPersonalNotesJournal(
      [entry("acme/a", { tags: ["keep"] }), entry("acme/b", { tags: ["try"] })],
      { tag: "keep" },
    );
    expect(report.hits.map((hit) => hit.fullName)).toEqual(["acme/a"]);
  });

  it("ignores the case of a tag", () => {
    const report = searchPersonalNotesJournal([entry("acme/a", { tags: ["Keep"] })], {
      tag: "keep",
    });
    expect(report.totalHits).toBe(1);
  });

  it("keeps only the notes that still hold an open task", () => {
    const report = searchPersonalNotesJournal(
      [
        entry("acme/open", { note: "- [ ] still to do" }),
        entry("acme/done", { note: "- [x] already done" }),
      ],
      { onlyWithOpenTodos: true },
    );
    expect(report.hits.map((hit) => hit.fullName)).toEqual(["acme/open"]);
  });

  it("counts the open and the finished tasks of a note", () => {
    const report = searchPersonalNotesJournal([entry("acme/repo")]);
    expect(report.hits[0]?.openTodoCount).toBe(1);
    expect(report.hits[0]?.doneTodoCount).toBe(1);
  });

  it("adds up the open tasks of every matching note", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/a", { note: "- [ ] one" }),
      entry("acme/b", { note: "- [ ] two\n- [ ] three" }),
    ]);
    expect(report.totalOpenTodos).toBe(3);
  });
});

/* ------------------------------------------------------------------ *
 * Ranking
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal ranking", () => {
  it("gives every hit a positive integer score", () => {
    const report = searchPersonalNotesJournal([entry("acme/a"), entry("acme/b")]);
    expect(report.hits.every((hit) => Number.isInteger(hit.score) && hit.score > 0)).toBe(true);
  });

  it("scores the same note the same way every time", () => {
    const first = searchPersonalNotesJournal([entry("acme/a")], { query: "journal" });
    const second = searchPersonalNotesJournal([entry("acme/a")], { query: "journal" });
    expect(first.hits[0]?.score).toBe(second.hits[0]?.score);
  });

  it("puts the better match first", () => {
    const report = searchPersonalNotesJournal(
      [
        entry("acme/weak", { note: "a passing mention of the journal" }),
        entry("acme/strong", { note: "journal journal journal" }),
      ],
      { query: "journal" },
    );
    expect(report.hits[0]?.fullName).toBe("acme/strong");
  });

  it("prefers the newest note when the score is the same", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/old", { updatedAt: "2026-01-01T00:00:00.000Z" }),
      entry("acme/new", { updatedAt: "2026-07-01T00:00:00.000Z" }),
    ]);
    expect(report.hits[0]?.fullName).toBe("acme/new");
  });

  it("prefers the first name when score and date are the same", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/beta"),
      entry("acme/alpha"),
    ]);
    expect(report.hits.map((hit) => hit.fullName)).toEqual(["acme/alpha", "acme/beta"]);
  });

  it("keeps a note without a date behind the dated ones", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/undated", { updatedAt: null }),
      entry("acme/dated", { updatedAt: "2026-01-01T00:00:00.000Z" }),
    ]);
    expect(report.hits[0]?.fullName).toBe("acme/dated");
  });

  it("does not throw on an unparsable date", () => {
    const report = searchPersonalNotesJournal([
      entry("acme/a", { updatedAt: "not a date at all" }),
    ]);
    expect(report.hits[0]?.updatedAt).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal limits", () => {
  /** Builds many notes. */
  function many(count: number): NoteJournalEntryInput[] {
    const notes: NoteJournalEntryInput[] = [];
    for (let i = 0; i < count; i++) notes.push(entry(`acme/repo-${i}`));
    return notes;
  }

  it("returns the default number of hits", () => {
    const report = searchPersonalNotesJournal(many(80));
    expect(report.hits.length).toBe(DEFAULT_NOTES_SEARCH_LIMIT);
  });

  it("counts every hit before the limit is applied", () => {
    const report = searchPersonalNotesJournal(many(80));
    expect(report.totalHits).toBe(80);
    expect(report.hits.length).toBe(DEFAULT_NOTES_SEARCH_LIMIT);
  });

  it("caps the number of hits", () => {
    const report = searchPersonalNotesJournal(many(MAX_NOTES_SEARCH_LIMIT + 50), {
      limit: MAX_NOTES_SEARCH_LIMIT + 50,
    });
    expect(report.hits.length).toBe(MAX_NOTES_SEARCH_LIMIT);
  });

  it("returns no hit for a limit of zero", () => {
    const report = searchPersonalNotesJournal(many(10), { limit: 0 });
    expect(report.hits).toEqual([]);
    expect(report.totalHits).toBe(10);
  });

  it("returns no hit for a negative limit", () => {
    const report = searchPersonalNotesJournal(many(10), { limit: -3 });
    expect(report.hits).toEqual([]);
  });

  it("keeps a small limit", () => {
    const report = searchPersonalNotesJournal(many(10), { limit: 2 });
    expect(report.hits.length).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal locales", () => {
  it("writes a traditional Chinese summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "zh-TW" });
    expect(report.locale).toBe("zh-TW");
    expect(report.summaryText).toContain("筆記");
  });

  it("writes a simplified Chinese summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "zh-CN" });
    expect(report.locale).toBe("zh-CN");
    expect(report.summaryText).toContain("笔记");
  });

  it("writes an English summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "en" });
    expect(report.locale).toBe("en");
    expect(report.summaryText).toContain("personal note");
  });

  it("writes a Japanese summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "ja" });
    expect(report.locale).toBe("ja");
    expect(report.summaryText).toContain("ノート");
  });

  it("writes a Korean summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "ko" });
    expect(report.locale).toBe("ko");
    expect(report.summaryText).toContain("노트");
  });

  it("falls back to English for an unknown locale", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "xx-YY" });
    expect(report.locale).toBe("en");
  });

  it("falls back to English for a missing locale", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")]);
    expect(report.locale).toBe("en");
  });

  it("reads a locale with an underscore", () => {
    expect(resolveNotesJournalLocale("zh_TW")).toBe("zh-TW");
    expect(resolveNotesJournalLocale("zh-Hant")).toBe("zh-TW");
    expect(resolveNotesJournalLocale("zh-Hans")).toBe("zh-CN");
    expect(resolveNotesJournalLocale("nonsense")).toBe("en");
  });

  it("keeps internal names out of the summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], { locale: "en" });
    expect(report.summaryText).not.toMatch(/asterism|p25|notesJournalSearch|internal/i);
  });

  it("names the query in the summary", () => {
    const report = searchPersonalNotesJournal([entry("acme/a")], {
      locale: "en",
      query: "journal",
    });
    expect(report.summaryText).toContain("journal");
  });
});

/* ------------------------------------------------------------------ *
 * The action list
 * ------------------------------------------------------------------ */

describe("collectOpenTodos", () => {
  it("collects the unfinished items of the whole library", () => {
    const todos = collectOpenTodos([
      entry("acme/a", { note: "- [ ] first\n- [x] second" }),
      entry("acme/b", { note: "- [ ] third" }),
    ]);
    expect(todos.map((item) => item.text)).toEqual(["first", "third"]);
    expect(todos.map((item) => item.repoFullName)).toEqual(["acme/a", "acme/b"]);
    expect(todos.every((item) => item.checked === false)).toBe(true);
  });

  it("collects nothing from a library without notes", () => {
    expect(collectOpenTodos([])).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Scale
 * ------------------------------------------------------------------ */

describe("searchPersonalNotesJournal at scale", () => {
  /** Builds a library of the size of a heavy account. */
  function buildFixture(count: number): NoteJournalEntryInput[] {
    const notes: NoteJournalEntryInput[] = [];
    for (let i = 0; i < count; i++) {
      notes.push({
        fullName: `acme/project-${i}`,
        note:
          `Architecture note ${i}: local-first storage with an append only log.\n` +
          `- [ ] benchmark ${i}\n- [x] review ${i}`,
        readingGoal: `Understand how module ${i} handles offline writes.`,
        language: i % 3 === 0 ? "Rust" : i % 3 === 1 ? "TypeScript" : "Python",
        tags: [i % 2 === 0 ? "keep" : "try", "journal"],
        updatedAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      });
    }
    return notes;
  }

  it("searches 5,000 notes and reads their tasks in time", () => {
    const entries = buildFixture(5_000);
    const started = performance.now();
    const report = searchPersonalNotesJournal(entries, { query: "offline writes" });
    const elapsed = performance.now() - started;
    console.info(
      `notes journal search over 5,000 notes: ${elapsed.toFixed(1)} ms, ` +
        `${report.totalHits} hits, ${report.totalOpenTodos} open todos`,
    );
    expect(report.totalNotesIndexed).toBe(5_000);
    expect(report.totalHits).toBe(5_000);
    expect(report.totalOpenTodos).toBe(5_000);
    expect(elapsed).toBeLessThan(250);
  });


  it("keeps the excerpt of 5,000 notes within the length ceiling", () => {
    const entries = buildFixture(5_000);
    const report = searchPersonalNotesJournal(entries, { query: "offline writes", limit: 200 });
    expect(report.hits).toHaveLength(200);
    for (const hit of report.hits) {
      expect(snippetLength(hit)).toBeLessThanOrEqual(MAX_SNIPPET_LENGTH);
    }
  });
});
