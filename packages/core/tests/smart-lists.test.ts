import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  BUILTIN_SMART_LISTS,
  countSmartLists,
  evaluateSmartList,
  isRepoUsageStatus,
  smartListName,
  type SmartListDefinition,
  type SmartListItem,
  type SmartListRule,
} from "../src/smartLists.ts";

const NOW = new Date("2026-06-01T00:00:00Z");

function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * 86_400_000).toISOString();
}

function item(fullName: string, overrides: Partial<SmartListItem> = {}): SmartListItem {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 100,
    topics: [],
    pushedAt: daysAgo(100),
    archived: false,
    note: "",
    tags: ["tagged"],
    usageStatus: "inbox",
    fromGithubStar: true,
    fromAsterismKeep: false,
    ...overrides,
  };
}

function builtin(id: string): SmartListDefinition {
  const list = BUILTIN_SMART_LISTS.find((entry) => entry.id === id);
  if (!list) throw new Error(`missing built-in list ${id}`);
  return list;
}

function names(list: SmartListDefinition, items: SmartListItem[]): string[] {
  return evaluateSmartList(list, items, NOW).map((entry) => entry.fullName);
}

function matching(rule: SmartListRule, items: SmartListItem[]): string[] {
  return names({ id: "custom", name: "Custom", rule }, items);
}

describe("built-in smart lists", () => {
  it("ships the six lists with a name in every locale", () => {
    expect(BUILTIN_SMART_LISTS.map((list) => list.id)).toEqual([
      "untagged",
      "recently-active",
      "using-stack",
      "want-to-try",
      "annotated",
      "needs-cleanup",
    ]);
    for (const list of BUILTIN_SMART_LISTS) {
      for (const locale of SUPPORTED_LOCALES) {
        expect(smartListName(list, locale).trim()).not.toBe("");
      }
    }
  });

  it("untagged: kept or starred items without a real tag", () => {
    expect(
      names(builtin("untagged"), [
        item("a/starred", { tags: [] }),
        item("a/kept", { tags: [" "], fromGithubStar: false, fromAsterismKeep: true }),
        item("a/tagged"),
        item("a/neither", { tags: [], fromGithubStar: false }),
      ]),
    ).toEqual(["a/starred", "a/kept"]);
  });

  it("recently-active: pushed within 30 days, boundary included", () => {
    expect(
      names(builtin("recently-active"), [
        item("a/today", { pushedAt: daysAgo(0) }),
        item("a/edge", { pushedAt: daysAgo(30) }),
        item("a/old", { pushedAt: daysAgo(30.01) }),
        item("a/unknown", { pushedAt: "" }),
      ]),
    ).toEqual(["a/today", "a/edge"]);
  });

  it("using-stack and want-to-try: follow the usage status", () => {
    const items = [
      item("a/using", { usageStatus: "using" }),
      item("a/try", { usageStatus: "want-to-try" }),
      item("a/ref", { usageStatus: "reference" }),
      item("a/inbox"),
    ];
    expect(names(builtin("using-stack"), items)).toEqual(["a/using"]);
    expect(names(builtin("want-to-try"), items)).toEqual(["a/try"]);
  });

  it("annotated: only non-blank notes", () => {
    expect(
      names(builtin("annotated"), [item("a/note", { note: "good" }), item("a/blank", { note: " \n" })]),
    ).toEqual(["a/note"]);
  });

  it("needs-cleanup: archived or stale for more than 365 days", () => {
    expect(
      names(builtin("needs-cleanup"), [
        item("a/archived", { archived: true, pushedAt: daysAgo(1) }),
        item("a/stale", { pushedAt: daysAgo(366) }),
        item("a/edge", { pushedAt: daysAgo(365) }),
        item("a/unknown", { pushedAt: "not a date" }),
      ]),
    ).toEqual(["a/archived", "a/stale"]);
  });
});

describe("custom rules", () => {
  it("matches languages and tags case-insensitively, OR within a list", () => {
    const items = [
      item("a/rust", { language: "Rust", tags: ["CLI"] }),
      item("a/go", { language: "Go", tags: ["db"] }),
      item("a/ts", { tags: ["cli", "legacy"] }),
    ];
    expect(matching({ languages: ["rust", " GO "] }, items)).toEqual(["a/rust", "a/go"]);
    expect(matching({ tagsAny: ["cli", "db"] }, items)).toEqual(["a/rust", "a/go", "a/ts"]);
    expect(matching({ tagsAny: ["cli"], tagsNone: ["Legacy"] }, items)).toEqual(["a/rust"]);
  });

  it("treats star bounds as inclusive and never matches unknown stars", () => {
    const items = [
      item("a/9", { stars: 9 }),
      item("a/10", { stars: 10 }),
      item("a/20", { stars: 20 }),
      item("a/21", { stars: 21 }),
      item("a/unknown", { stars: null }),
    ];
    expect(matching({ minStars: 10, maxStars: 20 }, items)).toEqual(["a/10", "a/20"]);
    expect(matching({ minStars: 0 }, items)).not.toContain("a/unknown");
    expect(matching({ maxStars: 20 }, items)).not.toContain("a/unknown");
  });

  it("supports the negative form of boolean conditions", () => {
    const items = [
      item("a/plain", { tags: [] }),
      item("a/full", { archived: true, note: "n" }),
    ];
    expect(matching({ isArchived: false }, items)).toEqual(["a/plain"]);
    expect(matching({ hasNote: false }, items)).toEqual(["a/plain"]);
    expect(matching({ isUntagged: false }, items)).toEqual(["a/full"]);
  });

  it("filters by source, counting items from both sources in each", () => {
    const items = [
      item("a/star"),
      item("a/keep", { fromGithubStar: false, fromAsterismKeep: true }),
      item("a/both", { fromAsterismKeep: true }),
      item("a/none", { fromGithubStar: false }),
    ];
    expect(matching({ source: "github-starred" }, items)).toEqual(["a/star", "a/both"]);
    expect(matching({ source: "asterism-kept" }, items)).toEqual(["a/keep", "a/both"]);
    expect(matching({ source: "any" }, items)).toEqual(["a/star", "a/keep", "a/both"]);
  });

  it("searches name, description, language, topics, note and tags", () => {
    const blank = { language: "", tags: [] };
    const items = [
      item("a/Needle", blank),
      item("a/desc", { ...blank, description: "a NEEDLE here" }),
      item("a/lang", { ...blank, language: "Needle" }),
      item("a/topic", { ...blank, topics: ["needle-topic"] }),
      item("a/note", { ...blank, note: "my needle" }),
      item("a/tag", { ...blank, tags: ["needle"] }),
      item("a/miss", blank),
    ];
    expect(matching({ textIncludes: " needle " }, items)).toEqual(
      items.slice(0, 6).map((entry) => entry.fullName),
    );
  });

  it("combines every condition with AND", () => {
    const rule: SmartListRule = {
      languages: ["Rust"],
      tagsAny: ["cli"],
      minStars: 50,
      pushedWithinDays: 60,
      isArchived: false,
      hasNote: true,
      usageStatus: ["using", "reference"],
      source: "github-starred",
      textIncludes: "grep",
    };
    const match = item("a/ripgrep", {
      language: "Rust",
      tags: ["cli"],
      pushedAt: daysAgo(5),
      note: "daily",
      usageStatus: "using",
    });
    const nearMisses: Partial<SmartListItem>[] = [
      { language: "Go" },
      { tags: ["db"] },
      { stars: 49 },
      { pushedAt: daysAgo(61) },
      { archived: true },
      { note: "" },
      { usageStatus: "inbox" },
      { fromGithubStar: false },
      { fullName: "a/other" },
    ];
    expect(matching(rule, [match, ...nearMisses.map((miss) => ({ ...match, ...miss }))])).toEqual([
      "a/ripgrep",
    ]);
  });

  it("requires the base rule together with one of the alternatives", () => {
    const list: SmartListDefinition = {
      id: "x",
      name: "x",
      rule: { languages: ["Go"] },
      anyOf: [{ isArchived: true }, { hasNote: true }],
    };
    expect(
      names(list, [
        item("a/go-archived", { language: "Go", archived: true }),
        item("a/go-note", { language: "Go", note: "n" }),
        item("a/go", { language: "Go" }),
        item("a/ts-archived", { archived: true }),
      ]),
    ).toEqual(["a/go-archived", "a/go-note"]);
  });

  it("ignores empty and non-finite conditions", () => {
    const rule: SmartListRule = {
      languages: [],
      tagsAny: [" "],
      tagsNone: [],
      usageStatus: [],
      minStars: Number.NaN,
      staleOverDays: Number.POSITIVE_INFINITY,
      textIncludes: "  ",
    };
    expect(matching(rule, [item("a/one", { stars: null })])).toEqual(["a/one"]);
  });
});

describe("countSmartLists", () => {
  it("agrees with evaluateSmartList for every list, also after a JSON round trip", () => {
    const items = [
      item("a/one", { tags: [], usageStatus: "using", pushedAt: daysAgo(3) }),
      item("a/two", { note: "n", usageStatus: "want-to-try", archived: true }),
      item("a/three", { tags: [], pushedAt: daysAgo(900) }),
    ];
    const lists = JSON.parse(JSON.stringify(BUILTIN_SMART_LISTS)) as SmartListDefinition[];
    const counts = countSmartLists(lists, items, NOW);
    expect(counts).toEqual({
      untagged: 2,
      "recently-active": 1,
      "using-stack": 1,
      "want-to-try": 1,
      annotated: 1,
      "needs-cleanup": 2,
    });
    for (const list of BUILTIN_SMART_LISTS) {
      expect(counts[list.id]).toBe(evaluateSmartList(list, items, NOW).length);
    }
  });

  it("reads the items only once however many lists are counted", () => {
    let passes = 0;
    const items = [item("a/one"), item("a/two")];
    const iterate = items[Symbol.iterator].bind(items);
    items[Symbol.iterator] = () => {
      passes++;
      return iterate();
    };
    countSmartLists(BUILTIN_SMART_LISTS, items, NOW);
    expect(passes).toBe(1);
  });

  it("reports zero for an empty library", () => {
    expect(Object.values(countSmartLists(BUILTIN_SMART_LISTS, [], NOW))).toEqual([0, 0, 0, 0, 0, 0]);
  });
});

it("isRepoUsageStatus rejects unknown values", () => {
  expect(isRepoUsageStatus("reference")).toBe(true);
  expect(isRepoUsageStatus("Using")).toBe(false);
  expect(isRepoUsageStatus(undefined)).toBe(false);
});
