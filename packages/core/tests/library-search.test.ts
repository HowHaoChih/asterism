import { describe, expect, it } from "vitest";
import {
  parseLibraryQuery,
  searchLibraryItems,
  type LibrarySearchItem,
  type LibrarySearchOptions,
} from "../src/librarySearch.ts";

const NOW = new Date("2026-06-01T00:00:00Z");

const ITEMS: LibrarySearchItem[] = [
  {
    fullName: "acme/syncdb",
    description: "A replicated database",
    language: "TypeScript",
    stars: 2000,
    topics: ["crdt", "offline"],
    pushedAt: "2026-05-01T00:00:00Z",
    note: "Great local first engine,\nuse it for the notes app",
    tags: ["database", "Local First"],
    lists: ["My Stack"],
    curators: ["Alice", "bob"],
    summary: "以本地優先為核心的同步資料庫",
    brief: {
      oneLiner: "Sync engine for offline apps",
      whyTrending: "Hit the front page after a CRDT rewrite",
      highlights: ["Zero-config replication", "支援增量同步"],
    },
    status: "using",
    kept: true,
  },
  {
    fullName: "beta/oldtool",
    description: "Legacy command line helper",
    language: "Python",
    stars: 100,
    pushedAt: "2020-01-01T00:00:00Z",
    curators: ["carol"],
    status: "reference",
    starred: true,
  },
  {
    fullName: "gamma/frozen",
    description: "Archived renderer",
    language: "Rust",
    stars: 499,
    pushedAt: "2020-01-01T00:00:00Z",
    archived: true,
    tags: ["graphics"],
    note: "   ",
  },
];

function names(query: string, items = ITEMS, opts: LibrarySearchOptions = { now: NOW }): string[] {
  return searchLibraryItems(items, query, opts).map((r) => r.item.fullName.split("/")[1]!);
}

describe("parseLibraryQuery", () => {
  it("parses words, phrases and every operator", () => {
    expect(
      parseLibraryQuery(
        'vector "local first" lang:Go language:c++ tag:db #cli list:"My Stack" curator:@Alice @bob ' +
          "stars:>1000 stars:<500 stars:100..2000 is:stale has:brief status:want-to-try",
      ),
    ).toEqual({
      terms: [
        { value: "vector", negated: false },
        { value: "local first", negated: false },
      ],
      filters: [
        { kind: "lang", value: "go", negated: false },
        { kind: "lang", value: "c++", negated: false },
        { kind: "tag", value: "db", negated: false },
        { kind: "tag", value: "cli", negated: false },
        { kind: "list", value: "my stack", negated: false },
        { kind: "curator", value: "alice", negated: false },
        { kind: "curator", value: "bob", negated: false },
        { kind: "stars", min: 1001, negated: false },
        { kind: "stars", max: 499, negated: false },
        { kind: "stars", min: 100, max: 2000, negated: false },
        { kind: "is", value: "stale", negated: false },
        { kind: "has", value: "brief", negated: false },
        { kind: "status", value: "want-to-try", negated: false },
      ],
    });
  });

  it("parses negation of filters, words and phrases", () => {
    expect(parseLibraryQuery('-is:archived -lang:python -#cli -@bob -word -"two words"')).toEqual({
      terms: [
        { value: "word", negated: true },
        { value: "two words", negated: true },
      ],
      filters: [
        { kind: "is", value: "archived", negated: true },
        { kind: "lang", value: "python", negated: true },
        { kind: "tag", value: "cli", negated: true },
        { kind: "curator", value: "bob", negated: true },
      ],
    });
  });

  it("treats a quoted operator as text", () => {
    expect(parseLibraryQuery('"lang:go"')).toEqual({
      terms: [{ value: "lang:go", negated: false }],
      filters: [],
    });
  });

  it("accepts full-width punctuation from CJK input methods", () => {
    expect(parseLibraryQuery("tag：筆記　“本地 優先”")).toEqual({
      terms: [{ value: "本地 優先", negated: false }],
      filters: [{ kind: "tag", value: "筆記", negated: false }],
    });
  });

  it.each([
    "lang:",
    "foo:bar",
    "is:banana",
    "has:readme",
    "status:done",
    "stars:abc",
    "stars:>",
    "stars:2000..100",
    "stars:1..2..3",
    "@types/node",
    "#",
    "@",
    "-",
    ":",
    "http://example.com",
  ])("degrades %s to plain text", (token) => {
    expect(parseLibraryQuery(token)).toEqual({
      terms: [{ value: token === "-" ? "-" : token, negated: false }],
      filters: [],
    });
  });

  it("never throws on broken input", () => {
    for (const query of ['"', '""', '-"', 'list:"', '"unterminated lang:go', "((([*+?", "\\", ""]) {
      expect(() => searchLibraryItems(ITEMS, query)).not.toThrow();
    }
    expect(parseLibraryQuery('"unterminated phrase').terms).toEqual([
      { value: "unterminated phrase", negated: false },
    ]);
  });
});

describe("filters", () => {
  it.each([
    ["lang:typescript", ["syncdb"]],
    ["language:PYTHON", ["oldtool"]],
    ["lang:python lang:rust", ["oldtool", "frozen"]],
    ["-lang:python", ["syncdb", "frozen"]],
    ["tag:database", ["syncdb"]],
    ['#"local first"', ["syncdb"]],
    ["-tag:graphics", ["syncdb", "oldtool"]],
    ['list:"my stack"', ["syncdb"]],
    ['-list:"My Stack"', ["oldtool", "frozen"]],
    ["curator:alice", ["syncdb"]],
    ["@alice @bob", ["syncdb"]],
    ["@alice @carol", []],
    ["-@carol", ["syncdb", "frozen"]],
    ["stars:>499", ["syncdb"]],
    ["stars:>=499", ["syncdb", "frozen"]],
    ["stars:<499", ["oldtool"]],
    ["stars:<=499", ["oldtool", "frozen"]],
    ["stars:100", ["oldtool"]],
    ["stars:100..2000", ["syncdb", "oldtool", "frozen"]],
    ["-stars:100..499", ["syncdb"]],
    ["is:archived", ["frozen"]],
    ["-is:archived", ["syncdb", "oldtool"]],
    ["is:stale", ["oldtool"]],
    ["is:untagged", ["oldtool"]],
    ["is:kept", ["syncdb"]],
    ["is:starred", ["oldtool"]],
    ["has:note", ["syncdb"]],
    ["has:brief", ["syncdb"]],
    ["-has:note", ["oldtool", "frozen"]],
    ["status:using", ["syncdb"]],
    ["status:reference", ["oldtool"]],
    ["status:inbox", ["frozen"]],
    ["status:want-to-try", []],
    ["status:using status:reference", ["syncdb", "oldtool"]],
    ["-status:using", ["oldtool", "frozen"]],
    ["lang:rust is:archived stars:<500", ["frozen"]],
    ["", ["syncdb", "oldtool", "frozen"]],
  ])("%s", (query, expected) => {
    expect(names(query)).toEqual(expected);
  });

  it("honours a custom stale window", () => {
    expect(names("is:stale", ITEMS, { now: NOW, staleDays: 10 })).toEqual(["syncdb", "oldtool"]);
  });
});

describe("full-text search", () => {
  it("requires every word, in any field", () => {
    expect(names("legacy carol")).toEqual(["oldtool"]);
    expect(names("legacy crdt")).toEqual([]);
  });

  it("matches phrases across line breaks but not across list entries", () => {
    expect(names('"engine, use it"')).toEqual(["syncdb"]);
    expect(names('"crdt offline"')).toEqual([]);
  });

  it("excludes negated words and phrases", () => {
    expect(names("-legacy")).toEqual(["syncdb", "frozen"]);
    expect(names('a -"local first"')).not.toContain("syncdb");
  });

  it("ranks fields in the documented order", () => {
    const base = (fullName: string, extra: Partial<LibrarySearchItem>): LibrarySearchItem => ({
      fullName,
      ...extra,
    });
    const items = [
      base("x/curator", { curators: ["zeta"] }),
      base("x/description", { description: "zeta" }),
      base("x/brief", {
        brief: { oneLiner: "", highlights: ["zeta"] },
      }),
      base("x/summary", { summary: "zeta", description: "zeta", curators: ["zeta"] }),
      base("x/topics", { topics: ["zeta"], summary: "zeta", description: "zeta" }),
      base("x/note", { note: "zeta" }),
      base("x/zeta-kit", {}),
    ];
    expect(names("zeta", items)).toEqual([
      "zeta-kit",
      "note",
      "topics",
      "summary",
      "brief",
      "description",
      "curator",
    ]);
  });

  it("puts an exact repo name first", () => {
    const items = [{ fullName: "a/vite-plugin" }, { fullName: "b/vite" }];
    expect(names("vite", items)).toEqual(["vite", "vite-plugin"]);
  });

  it("reports matched fields and a snippet explaining the hit", () => {
    const [hit] = searchLibraryItems(ITEMS, "crdt");
    expect(hit!.matchedFields).toEqual(["topics", "brief"]);
    expect(hit!.snippet?.field).toBe("brief");
    expect(hit!.snippet?.text).toContain("CRDT rewrite");

    const [noted] = searchLibraryItems(ITEMS, '"local first"');
    expect(noted!.matchedFields).toEqual(["note", "tags"]);
    expect(noted!.snippet).toEqual({
      field: "note",
      text: "Great local first engine, use it for the notes app",
    });
  });

  it("finds Deep Triage and AI summary text", () => {
    expect(names('"front page"')).toEqual(["syncdb"]);
    expect(names("zero-config")).toEqual(["syncdb"]);
    expect(names('"offline apps"')).toEqual(["syncdb"]);
  });

  it("searches CJK text without word boundaries", () => {
    const [hit] = searchLibraryItems(ITEMS, "本地優先");
    expect(hit!.matchedFields).toEqual(["summary"]);
    expect(hit!.snippet).toEqual({ field: "summary", text: "以本地優先為核心的同步資料庫" });
    expect(names("增量同步")).toEqual(["syncdb"]);
    expect(names("-資料庫")).toEqual(["oldtool", "frozen"]);
  });

  it("trims long text around the hit and keeps surrogate pairs whole", () => {
    const note = `${"😀".repeat(40)}x　ＮＥＥＤＬＥ ${"   spaced   ".repeat(20)}${"😀".repeat(60)}`;
    const [hit] = searchLibraryItems([{ fullName: "a/b", note }], "needle");
    const text = hit!.snippet!.text;
    expect(text).toContain("ＮＥＥＤＬＥ");
    expect(text.startsWith("…")).toBe(true);
    expect(text.endsWith("…")).toBe(true);
    expect(text.length).toBeLessThan(110);
    expect(text).not.toMatch(/\p{Surrogate}/u);
  });

  it("omits the snippet when only the name matched", () => {
    expect(searchLibraryItems(ITEMS, "oldtool")[0]!.snippet).toBeUndefined();
  });

  it("sees an edit passed as a new item object", () => {
    const item = { fullName: "a/b", note: "before" };
    expect(searchLibraryItems([item], "before")).toHaveLength(1);
    expect(searchLibraryItems([{ ...item, note: "after" }], "after")).toHaveLength(1);
  });

  it("returns the caller's own item type without mutating the input", () => {
    const items = [{ ...ITEMS[0]!, id: 7 }];
    const snapshot = structuredClone(items);
    expect(searchLibraryItems(items, "sync")[0]!.item.id).toBe(7);
    expect(items).toEqual(snapshot);
  });
});

describe("performance", () => {
  it("answers a query over 1,000 indexed items in under 150ms", () => {
    const filler = "A fairly long sentence about developer tooling and 開發者工具 workflows. ";
    const items: LibrarySearchItem[] = Array.from({ length: 1000 }, (_, i) => ({
      fullName: `owner${i}/project-${i}`,
      description: filler.repeat(2),
      language: i % 2 ? "Go" : "Rust",
      stars: i * 10,
      topics: ["cli", "tooling", "automation"],
      pushedAt: "2026-01-01T00:00:00Z",
      note: `${filler.repeat(3)} needle`,
      tags: ["work"],
      lists: ["stack"],
      curators: ["alice", "bob"],
      summary: filler,
      brief: { oneLiner: filler, whyTrending: filler, highlights: [filler, filler, filler] },
    }));
    const query = 'needle "developer tooling" 開發者 -missing lang:go -is:archived stars:>10';

    // The first query also indexes the text; later keystrokes reuse the index.
    const coldStart = performance.now();
    searchLibraryItems(items, query);
    const cold = performance.now() - coldStart;
    const timings = Array.from({ length: 9 }, () => {
      const start = performance.now();
      const results = searchLibraryItems(items, query);
      const elapsed = performance.now() - start;
      expect(results).toHaveLength(499);
      return elapsed;
    }).sort((a, b) => a - b);

    console.info(`library search over 1,000 items: first ${cold.toFixed(1)}ms, median ${timings[4]!.toFixed(1)}ms`);
    // The fastest run, so that a busy machine does not fail the build.
    expect(timings[0]).toBeLessThan(150);
    // Loose bound: indexing about 2MB of text happens once, and CI machines vary.
    expect(cold).toBeLessThan(2000);
  });
});

describe("filters shared with the query completion and the health report", () => {
  const day = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
  const items: LibrarySearchItem[] = [
    { fullName: "a/full", topics: ["LLM"], license: "MIT", tags: ["x"], lists: ["Box"], pushedAt: day(180) },
    { fullName: "a/late", topics: ["cli"], license: "Apache-2.0", tags: [" "], lists: [], pushedAt: day(182) },
    { fullName: "a/bare", pushedAt: "" },
    { fullName: "a/gone", archived: true, pushedAt: day(1) },
  ];
  it.each([
    ["topic:llm", ["full"]],
    ["-topic:llm", ["late", "bare", "gone"]],
    ["topic:cli,llm", ["full", "late"]],
    ["-topic:cli,llm", ["bare", "gone"]],
    ["license:mit", ["full"]],
    ["license:mit license:apache-2.0", ["full", "late"]],
    ["has:license", ["full", "late"]],
    ["has:tags", ["full"]],
    ["has:list", ["full"]],
    ["is:active", ["full"]],
    ["-is:active -is:stale -is:archived", ["late", "bare"]],
    ["is:active,archived", ["full", "gone"]],
    ["-is:active,archived", ["late", "bare"]],
    ["is:active,nonsense", []],
  ])("%s", (query, expected) => {
    expect(names(query, items)).toEqual(expected);
  });
});
