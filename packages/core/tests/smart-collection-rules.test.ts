import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  describeSmartCollectionMatch,
  describeSmartCollectionRules,
  evaluateSmartCollection,
  getSmartCollectionCopy,
  MAX_SMART_COLLECTIONS,
  MAX_SMART_COLLECTION_NAME,
  MAX_SMART_COLLECTION_VALUES,
  normalizeSmartCollection,
  normalizeSmartCollections,
  SMART_COLLECTION_CONDITIONS,
  smartCollectionLicenseGroup,
  validateSmartCollectionRules,
  type SmartCollectionRecord,
  type SmartCollectionRules,
} from "../src/smartCollectionRules.ts";

const NOW = Date.parse("2026-12-25T00:00:00Z");
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS).toISOString();

const repo = (fullName: string, facts: Partial<SmartCollectionRecord> = {}): SmartCollectionRecord => ({
  fullName,
  language: "TypeScript",
  stars: 100,
  topics: [],
  pushedAt: daysAgo(10),
  archived: false,
  license: "MIT",
  note: "",
  tags: [],
  lists: [],
  kept: true,
  ...facts,
});
const names = (rules: unknown, records: readonly SmartCollectionRecord[], now: number | Date = NOW) =>
  evaluateSmartCollection(rules, records, { now }).matched.map((record) => record.fullName);
const codes = (rules: unknown) => validateSmartCollectionRules(rules).issues;

/** One rule that sets every condition. */
const FULL: Required<SmartCollectionRules> = {
  topicsAny: ["cli", "tui"],
  topicsAll: ["rust"],
  languagesIn: ["Go", "Rust"],
  languagesExclude: ["Java"],
  licenseGroups: ["permissive", "copyleft"],
  archived: false,
  minStars: 1000,
  maxStars: 50_000,
  pushedWithinDays: 90,
  hasNote: true,
  kept: true,
  tagsAny: ["daily"],
  listsAny: ["Work"],
};

describe("validateSmartCollectionRules", () => {
  it("accepts every condition and is stable when run again", () => {
    const first = validateSmartCollectionRules(FULL);
    expect(first).toEqual({ ok: true, rules: FULL, issues: [] });
    expect(JSON.stringify(validateSmartCollectionRules(first.rules).rules)).toBe(JSON.stringify(FULL));
    expect(Object.keys(FULL)).toEqual([...SMART_COLLECTION_CONDITIONS]);
  });

  it("brings equal rules into the same form without touching the input", () => {
    const input = Object.freeze({
      licenseGroups: Object.freeze(["unknown", "permissive", "unknown"]),
      tagsAny: Object.freeze(["  #Read   Later ", "read later", "a\u200bb"]),
      topicsAny: Object.freeze(["#Rust", "cli", " RUST ", "", "＃ai"]),
      languagesIn: Object.freeze(["Rust", "C#", "rust", "Ｇｏ", "Go"]),
      listsAny: [],
      minStars: undefined,
    });
    expect(validateSmartCollectionRules(input).rules).toEqual({
      topicsAny: ["ai", "cli", "rust"],
      languagesIn: ["C#", "Ｇｏ", "Rust"],
      licenseGroups: ["permissive", "unknown"],
      tagsAny: ["a b", "Read Later"],
    });
  });

  it.each([
    [null, "malformed", undefined],
    ["topicsAny", "malformed", undefined],
    [[{ minStars: 1 }], "malformed", undefined],
    [{}, "no_conditions", undefined],
    [{ topicsAny: ["", "  "], tagsAny: [] }, "no_conditions", undefined],
    [{ minStars: 5, minForks: 3 }, "unknown_condition", undefined],
    [JSON.parse('{"minStars":5,"__proto__":{"archived":true}}'), "unknown_condition", undefined],
    [{ topicsAny: "cli" }, "invalid_value", "topicsAny"],
    [{ tagsAny: ["ok", 7] }, "invalid_value", "tagsAny"],
    [{ licenseGroups: ["permissive", "gpl"] }, "invalid_value", "licenseGroups"],
    [{ licenseGroups: "permissive" }, "invalid_value", "licenseGroups"],
    [{ archived: "yes" }, "invalid_value", "archived"],
    [{ minStars: null }, "invalid_value", "minStars"],
    [{ minStars: Number.NaN }, "invalid_number", "minStars"],
    [{ minStars: -1 }, "invalid_number", "minStars"],
    [{ maxStars: 1.5 }, "invalid_number", "maxStars"],
    [{ maxStars: Number.POSITIVE_INFINITY }, "invalid_number", "maxStars"],
    [{ pushedWithinDays: 0 }, "invalid_number", "pushedWithinDays"],
    [{ listsAny: ["x".repeat(101)] }, "value_too_long", "listsAny"],
    [
      { topicsAny: Array.from({ length: MAX_SMART_COLLECTION_VALUES + 1 }, (_, i) => `t${i}`) },
      "too_many_values",
      "topicsAny",
    ],
    [{ minStars: 10, maxStars: 9 }, "stars_reversed", "maxStars"],
    [{ languagesIn: ["Rust", "Go"], languagesExclude: ["go"] }, "language_conflict", "languagesExclude"],
  ])("refuses %j", (rules, code, condition) => {
    expect(validateSmartCollectionRules(rules)).toEqual({
      ok: false,
      rules: null,
      issues: [condition ? { code, condition } : { code }],
    });
    // A refused rule must never fall back to matching everything.
    expect(evaluateSmartCollection(rules, [repo("a/a")], { now: NOW })).toMatchObject({
      rules: null,
      matchCount: 0,
      totalCount: 1,
      reasons: [],
    });
  });

  it("reports every problem at once", () => {
    expect(codes({ minStars: -1, archived: 1, extra: true })).toEqual([
      { code: "unknown_condition" },
      { code: "invalid_value", condition: "archived" },
      { code: "invalid_number", condition: "minStars" },
    ]);
  });
});

describe("evaluateSmartCollection", () => {
  it("matches any or all topics", () => {
    const records = [
      repo("a/both", { topics: ["CLI", "rust"] }),
      repo("a/one", { topics: ["cli"] }),
      repo("a/none", { topics: ["web"] }),
    ];
    expect(names({ topicsAny: ["cli", "rust"] }, records)).toEqual(["a/both", "a/one"]);
    expect(names({ topicsAll: ["cli", "rust"] }, records)).toEqual(["a/both"]);
  });

  it("includes and excludes languages, and never excludes an unknown one", () => {
    const records = [
      repo("a/go", { language: "Go" }),
      repo("a/java", { language: "Java" }),
      repo("a/none", { language: "" }),
      repo("a/null", { language: null }),
    ];
    expect(names({ languagesIn: ["go", "JAVA"] }, records)).toEqual(["a/go", "a/java"]);
    expect(names({ languagesExclude: ["java"] }, records)).toEqual(["a/go", "a/none", "a/null"]);
  });

  it("groups licenses", () => {
    expect(["MIT", "apache-2.0", "MIT OR GPL-3.0"].map(smartCollectionLicenseGroup)).toEqual(
      Array(3).fill("permissive"),
    );
    expect(["GPL-3.0-or-later", "MPL-2.0", "MIT AND AGPL-3.0"].map(smartCollectionLicenseGroup)).toEqual(
      Array(3).fill("copyleft"),
    );
    expect(
      ["", "NOASSERTION", "BUSL-1.1", undefined, null, 7, "MIT ".repeat(100)].map(smartCollectionLicenseGroup),
    ).toEqual(Array(7).fill("unknown"));
    const records = [repo("a/mit"), repo("a/gpl", { license: "GPL-3.0" }), repo("a/x", { license: undefined })];
    expect(names({ licenseGroups: ["copyleft", "unknown"] }, records)).toEqual(["a/gpl", "a/x"]);
  });

  it("compares stars inclusively and leaves out unknown counts", () => {
    const records = [10, 20, 30, Number.NaN, -5, null, undefined].map((stars, i) => repo(`a/${i}`, { stars }));
    expect(names({ minStars: 10, maxStars: 20 }, records)).toEqual(["a/1", "a/0"]);
    expect(names({ minStars: 0 }, records)).toEqual(["a/2", "a/1", "a/0"]);
    expect(evaluateSmartCollection({ maxStars: 25 }, records).reasons).toEqual([
      { condition: "maxStars", missed: 5, onlyMiss: 5, noData: 4 },
    ]);
  });

  it("compares push dates and leaves out broken ones", () => {
    const records = [
      repo("a/edge", { pushedAt: daysAgo(30) }),
      repo("a/old", { pushedAt: new Date(NOW - 30 * DAY_MS - 1).toISOString() }),
      repo("a/offset", { pushedAt: "2026-12-24T20:00:00-05:00" }),
      repo("a/future", { pushedAt: "2027-01-01T00:00:00Z" }),
      ...["", "not a date", "2026-02-31T00:00:00Z", null, undefined, 5 as unknown as string].map(
        (pushedAt, i) => repo(`a/broken-${i}`, { pushedAt }),
      ),
    ];
    // An engine may refuse February 31st or roll it over to March; both are out of range here.
    expect(names({ pushedWithinDays: 30 }, records)).toEqual(["a/edge", "a/future", "a/offset"]);
    expect(names({ pushedWithinDays: 30 }, records, new Date(NOW))).toHaveLength(3);
    expect(names({ pushedWithinDays: 30 }, records, new Date(Number.NaN))).toEqual([]);
  });

  it("looks at the archive, notes, decisions, tags and lists", () => {
    const records = [
      repo("a/old", { archived: true, note: "  ", tags: ["Daily"] }),
      repo("a/noted", { note: "mine", lists: ["ＷＯＲＫ"] }),
      repo("a/star", { kept: false, archived: undefined, tags: ["daily-news"] }),
    ];
    expect(names({ archived: true }, records)).toEqual(["a/old"]);
    expect(names({ archived: false }, records)).toEqual(["a/noted", "a/star"]);
    expect(names({ hasNote: true }, records)).toEqual(["a/noted"]);
    expect(names({ hasNote: false }, records)).toEqual(["a/old", "a/star"]);
    expect(names({ kept: false }, records)).toEqual(["a/star"]);
    expect(names({ kept: true }, records)).toEqual(["a/noted", "a/old"]);
    expect(names({ tagsAny: ["#daily"] }, records)).toEqual(["a/old"]);
    expect(names({ listsAny: ["work"] }, records)).toEqual(["a/noted"]);
  });

  it("needs every condition and tells what keeps the others out", () => {
    const records = [
      repo("a/match", { language: "Rust", stars: 5000 }),
      repo("a/small", { language: "Rust", stars: 5 }),
      repo("a/other", { language: "Go", stars: 5 }),
      repo("a/blank", { language: "", stars: 5000 }),
    ];
    const result = evaluateSmartCollection({ languagesIn: ["Rust"], minStars: 1000 }, records, { now: NOW });
    expect(result.matched).toEqual([records[0]]);
    expect(result.reasons).toEqual([
      { condition: "languagesIn", missed: 2, onlyMiss: 1, noData: 1 },
      { condition: "minStars", missed: 2, onlyMiss: 1, noData: 0 },
    ]);
  });

  it("orders by stars, then name, whatever the order of the library", () => {
    const records = [
      repo("b/x", { stars: 5 }),
      repo("A/x", { stars: 5 }),
      repo("c/x", { stars: 9 }),
      repo("0/x", { stars: null }),
    ];
    const expected = ["c/x", "A/x", "b/x", "0/x"];
    expect(names({ archived: false }, records)).toEqual(expected);
    expect(names({ archived: false }, [...records].reverse())).toEqual(expected);
  });

  it("counts a repository once and skips records without a name", () => {
    const records = [
      repo("Acme/One"),
      repo("acme/ONE", { stars: 1 }),
      repo(" "),
      null,
      { stars: 3 },
      repo("acme/two", { topics: "cli" as unknown as string[], tags: [null] as unknown as string[] }),
    ] as SmartCollectionRecord[];
    const result = evaluateSmartCollection({ archived: false }, records, { now: NOW });
    expect(result).toMatchObject({ totalCount: 2, matchCount: 2 });
    expect(result.matched).toEqual([records[0], records[5]]);
    expect(names({ topicsAny: ["cli"], tagsAny: ["x"] }, records)).toEqual([]);
  });

  it("previews the start of the matches", () => {
    const records = Array.from({ length: 20 }, (_, i) => repo(`a/${i}`, { stars: i }));
    const run = (previewSize?: number) =>
      evaluateSmartCollection({ minStars: 0 }, records, { now: NOW, previewSize });
    expect(run().preview.map((record) => record.stars)).toEqual([19, 18, 17, 16, 15, 14, 13, 12]);
    expect([run(2), run(0), run(-1), run(Number.NaN)].map(({ preview }) => preview.length)).toEqual([2, 0, 0, 0]);
  });

  it("copes with an empty or missing library", () => {
    const empty = { matched: [], matchCount: 0, preview: [], totalCount: 0, reasons: [] };
    expect(evaluateSmartCollection(FULL, [])).toMatchObject(empty);
    expect(evaluateSmartCollection(FULL, undefined as unknown as SmartCollectionRecord[])).toMatchObject(empty);
  });

  it("evaluates every condition over 5,000 repositories within 250 ms", () => {
    const languages = ["Rust", "Go", "Java", "TypeScript", ""];
    const licenses = ["MIT", "GPL-3.0", undefined, "Apache-2.0 OR MIT"];
    const records = Array.from({ length: 5000 }, (_, i) =>
      repo(`owner-${i % 700}/repo-${i}`, {
        language: languages[i % 5],
        license: licenses[i % 4],
        stars: (i * 7919) % 90_000,
        topics: ["rust", i % 2 ? "cli" : "web", `topic-${i % 300}`],
        pushedAt: daysAgo(i % 200),
        note: i % 3 ? "note" : "",
        tags: ["daily", `tag-${i % 50}`],
        lists: ["Work"],
      }),
    );
    const times = Array.from({ length: 3 }, () => {
      const start = performance.now();
      const result = evaluateSmartCollection(FULL, records, { now: NOW });
      expect(result.totalCount).toBe(5000);
      expect(result.matchCount).toBeGreaterThan(0);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(250);
  });
});

describe("normalizeSmartCollections", () => {
  const valid = { id: "sc-1", name: "Rust", rules: { languagesIn: ["Rust"] } };

  it("keeps what is usable and drops broken entries on their own", () => {
    expect(
      normalizeSmartCollections([
        null,
        "x",
        { ...valid, name: "  Rust \n tools ", extra: 1 },
        { ...valid, name: "same id" },
        { ...valid, id: "bad id" },
        { ...valid, id: "sc-2", name: "\u200b" },
        { ...valid, id: "sc-3", rules: {} },
        { ...valid, id: "sc-4", rules: { languagesIn: ["Rust"], later: 1 } },
        { ...valid, id: "sc-5" },
      ]),
    ).toEqual([{ ...valid, name: "Rust tools" }, { ...valid, id: "sc-5" }]);
    for (const broken of [null, undefined, {}, "[]", 4]) expect(normalizeSmartCollections(broken)).toEqual([]);
  });

  it("limits names and the number of collections", () => {
    const name = "𝒜".repeat(MAX_SMART_COLLECTION_NAME + 5);
    expect(Array.from(normalizeSmartCollection({ ...valid, name })!.name)).toHaveLength(MAX_SMART_COLLECTION_NAME);
    const many = Array.from({ length: MAX_SMART_COLLECTIONS + 5 }, (_, i) => ({ ...valid, id: `sc-${i}` }));
    expect(normalizeSmartCollections(many)).toHaveLength(MAX_SMART_COLLECTIONS);
  });
});

describe("texts", () => {
  it("describes every condition in five locales", () => {
    const english = describeSmartCollectionRules(FULL, "en");
    expect(english).toEqual([
      "Topics (any): cli, tui",
      "Topics (all): rust",
      "Languages: Go, Rust",
      "Exclude languages: Java",
      "License: Permissive, Copyleft",
      "Not archived",
      "Minimum stars: 1,000",
      "Maximum stars: 50,000",
      "Updated within 90 days",
      "With a personal note",
      "Saved",
      "Tags (any): daily",
      "My lists (any): Work",
    ]);
    for (const locale of SUPPORTED_LOCALES) {
      const phrases = describeSmartCollectionRules(FULL, locale);
      expect(phrases).toHaveLength(SMART_COLLECTION_CONDITIONS.length);
      if (locale !== "en") phrases.forEach((phrase, i) => expect(phrase).not.toBe(english[i]));
    }
    expect(describeSmartCollectionRules(FULL, "zh-TW")[0]).toBe("主題（任一）：cli、tui");
    expect(describeSmartCollectionRules({ pushedWithinDays: 1, archived: true, hasNote: false, kept: false })).toEqual([
      "Archived",
      "Updated within 1 day",
      "Without a personal note",
      "Only starred on GitHub",
    ]);
    expect(describeSmartCollectionRules({}, "en")).toEqual([]);
  });

  it("has the same complete set of texts in every locale", () => {
    const shape = (value: object): unknown =>
      Object.entries(value).map(([key, text]) => [key, typeof text === "object" ? shape(text) : typeof text]);
    for (const locale of SUPPORTED_LOCALES) {
      const copy = getSmartCollectionCopy(locale);
      expect(shape(copy)).toEqual(shape(getSmartCollectionCopy("en")));
      expect(JSON.stringify(copy)).not.toMatch(/""|undefined/);
    }
  });

  it("falls back to English", () => {
    for (const locale of [undefined, null, "", "fr-FR", "xx"]) {
      expect(getSmartCollectionCopy(locale)).toBe(getSmartCollectionCopy("en"));
    }
    expect(getSmartCollectionCopy("zh-Hant-TW")).toBe(getSmartCollectionCopy("zh-TW"));
    expect(describeSmartCollectionMatch({ matchCount: 12, totalCount: 5000 })).toBe("12 of 5,000 repositories match");
    expect(describeSmartCollectionMatch({ matchCount: 0, totalCount: 0 }, "ko")).toBe("저장소 0개 중 0개 일치");
  });

  it("is part of the package", () => {
    expect(core.evaluateSmartCollection).toBe(evaluateSmartCollection);
  });
});
