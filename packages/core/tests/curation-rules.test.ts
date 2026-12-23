import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_CURATION_RULE_TEMPLATES,
  CURATION_PREVIEW_SAMPLE_SIZE,
  MAX_CURATION_ACTION_VALUES,
  MAX_CURATION_CONDITION_VALUES,
  MAX_CURATION_RULES,
  evaluateCurationRulesForRepo,
  matchesCurationRule,
  normalizeCurationRules,
  previewCurationRulesBatch,
  type CurationRule,
  type CurationRuleAction,
  type CurationRuleCondition,
  type CurationRuleContext,
  type CurationRuleRepo,
} from "../src/curationRules.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";

const NOW = new Date("2026-12-23T00:00:00Z");
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function repo(over: Partial<CurationRuleRepo> = {}): CurationRuleRepo {
  return {
    fullName: "Acme/Widget",
    description: "A fast terminal toolkit",
    language: "Rust",
    stars: 1_000,
    topics: ["cli", "TUI"],
    pushedAt: daysAgo(10),
    archived: false,
    license: "MIT",
    ...over,
  };
}

function rule(
  conditions: CurationRuleCondition,
  actions: CurationRuleAction = {},
  over: Partial<CurationRule> = {},
): CurationRule {
  return { id: "r", name: "Rule", enabled: true, conditions, actions, ...over };
}

const CONTEXT: CurationRuleContext = { now: NOW, curatorCounts: { "Acme/Widget": 3 } };

function matches(
  conditions: CurationRuleCondition,
  over: Partial<CurationRuleRepo> = {},
  context: CurationRuleContext = CONTEXT,
): boolean {
  return matchesCurationRule(repo(over), rule(conditions), context);
}

/** The conditions as they come out of normalizing, or null when the rule was dropped. */
function normalizedConditions(conditions: unknown): CurationRuleCondition | null {
  const [first] = normalizeCurationRules([{ ...rule({}), conditions }]);
  return first?.conditions ?? null;
}

function normalizedActions(actions: unknown): CurationRuleAction | null {
  const [first] = normalizeCurationRules([{ ...rule({}), actions }]);
  return first?.actions ?? null;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("single conditions", () => {
  const cases: Array<[string, CurationRuleCondition, Partial<CurationRuleRepo>, boolean]> = [
    ["languages: one of several, ignoring case", { languages: ["go", "RUST"] }, {}, true],
    ["languages: other language", { languages: ["Go"] }, {}, false],
    ["languages: whole value, not a substring", { languages: ["Java"] }, { language: "JavaScript" }, false],
    ["minStars: inclusive", { minStars: 1_000 }, {}, true],
    ["minStars: below", { minStars: 1_001 }, {}, false],
    ["maxStars: inclusive", { maxStars: 1_000 }, {}, true],
    ["maxStars: above", { maxStars: 999 }, {}, false],
    ["maxStars: zero", { maxStars: 0 }, { stars: 0 }, true],
    ["topicsAny: one present, ignoring case", { topicsAny: ["gui", "tui"] }, {}, true],
    ["topicsAny: none present", { topicsAny: ["gui"] }, {}, false],
    ["topicsAny: whole topic, not a substring", { topicsAny: ["cl"] }, {}, false],
    ["topicsAll: all present", { topicsAll: ["CLI", "tui"] }, {}, true],
    ["topicsAll: one missing", { topicsAll: ["cli", "gui"] }, {}, false],
    ["keywordsAny: in the description", { keywordsAny: ["TERMINAL"] }, {}, true],
    ["keywordsAny: in the full name", { keywordsAny: ["acme/w"] }, {}, true],
    ["keywordsAny: in a topic", { keywordsAny: ["tui"] }, {}, true],
    ["keywordsAny: in the language", { keywordsAny: ["rust"] }, {}, true],
    ["keywordsAny: a single character", { keywordsAny: ["k"] }, {}, true],
    ["keywordsAny: every pair present, but not the word", { keywordsAny: ["abcab"] }, { description: "bca xabc" }, false],
    ["keywordsAny: absent", { keywordsAny: ["database"] }, {}, false],
    ["keywordsAny: not across two fields", { keywordsAny: ["toolkit rust"] }, {}, false],
    ["keywordsAny: CJK text", { keywordsAny: ["終端機"] }, { description: "快速的終端機工具" }, true],
    ["licenses: ignoring case", { licenses: ["mit"] }, {}, true],
    ["licenses: other license", { licenses: ["Apache-2.0"] }, {}, false],
    ["licenses: repository without one", { licenses: ["MIT"] }, { license: undefined }, false],
    ["minCurators: inclusive", { minCurators: 3 }, {}, true],
    ["minCurators: too few", { minCurators: 4 }, {}, false],
    ["maxDaysSincePush: inclusive", { maxDaysSincePush: 10 }, {}, true],
    ["maxDaysSincePush: older", { maxDaysSincePush: 9 }, {}, false],
    ["minDaysSincePush: inclusive", { minDaysSincePush: 10 }, {}, true],
    ["minDaysSincePush: newer", { minDaysSincePush: 11 }, {}, false],
    ["push date in the future counts as today", { maxDaysSincePush: 0 }, { pushedAt: daysAgo(-2) }, true],
    ["archived: true on an archived one", { archived: true }, { archived: true }, true],
    ["archived: true on an active one", { archived: true }, {}, false],
    ["archived: false on an active one", { archived: false }, {}, true],
    ["excludeCuratedLists: ordinary project", { excludeCuratedLists: true }, {}, true],
    ["excludeCuratedLists: awesome list by name", { excludeCuratedLists: true }, { fullName: "x/awesome-rust" }, false],
    ["excludeCuratedLists: awesome list by topic", { excludeCuratedLists: true }, { topics: ["Awesome-List"] }, false],
  ];
  it.each(cases)("%s", (_name, conditions, over, expected) => {
    expect(matches(conditions, over)).toBe(expected);
  });

  it("matches nothing without a condition", () => {
    expect(matches({})).toBe(false);
    expect(matches({ negate: true })).toBe(false);
    expect(matches({ excludeCuratedLists: false })).toBe(false);
    expect(matches({ languages: [" "] })).toBe(false);
  });
});

describe("combined conditions and negate", () => {
  const all: CurationRuleCondition = {
    languages: ["Rust"],
    minStars: 500,
    maxStars: 2_000,
    topicsAny: ["cli"],
    topicsAll: ["cli", "tui"],
    keywordsAny: ["toolkit"],
    licenses: ["MIT"],
    minCurators: 2,
    maxDaysSincePush: 30,
    minDaysSincePush: 5,
    archived: false,
    excludeCuratedLists: true,
  };

  it("requires every condition", () => {
    expect(matches(all)).toBe(true);
    const breaking: Array<Partial<CurationRuleRepo>> = [
      { language: "Go" },
      { stars: 499 },
      { stars: 2_001 },
      { topics: ["cli"] },
      { description: "" },
      { license: "GPL-3.0" },
      { fullName: "acme/other" },
      { pushedAt: daysAgo(31) },
      { pushedAt: daysAgo(4) },
      { archived: true },
    ];
    for (const over of breaking) expect(matches(all, over), JSON.stringify(over)).toBe(false);
  });

  it("negates the conjunction, not each condition", () => {
    const conditions = { languages: ["Rust"], minStars: 500, negate: true };
    expect(matches(conditions)).toBe(false);
    expect(matches(conditions, { stars: 10 })).toBe(true);
    expect(matches(conditions, { language: "Go" })).toBe(true);
    expect(matches(conditions, { language: "Go", stars: 10 })).toBe(true);
  });

  it("treats negate: false as absent", () => {
    expect(matches({ languages: ["Rust"], negate: false })).toBe(true);
  });

  it("keeps excluding curated lists when negated", () => {
    const conditions = { languages: ["Go"], excludeCuratedLists: true, negate: true };
    expect(matches(conditions)).toBe(true);
    expect(matches(conditions, { fullName: "x/awesome-rust" })).toBe(false);
  });
});

describe("unknown facts", () => {
  const cases: Array<[string, CurationRuleCondition, Partial<CurationRuleRepo>]> = [
    ["null stars", { minStars: 10 }, { stars: null }],
    ["NaN stars", { maxStars: 10 }, { stars: NaN }],
    ["empty push date", { maxDaysSincePush: 10 }, { pushedAt: "" }],
    ["unparsable push date", { minDaysSincePush: 10 }, { pushedAt: "soon" }],
  ];
  it.each(cases)("%s matches neither the rule nor its negation", (_name, conditions, over) => {
    expect(matches(conditions, over)).toBe(false);
    expect(matches({ ...conditions, negate: true }, over)).toBe(false);
  });

  it("cannot decide minCurators without curator counts", () => {
    expect(matches({ minCurators: 1 }, {}, { now: NOW })).toBe(false);
    expect(matches({ minCurators: 1, negate: true }, {}, { now: NOW })).toBe(false);
  });

  it("still decides a rule another condition already fails", () => {
    const conditions = { archived: false, maxDaysSincePush: 365, negate: true };
    expect(matches(conditions, { pushedAt: "", archived: true })).toBe(true);
  });

  it("survives a repository with missing fields", () => {
    const broken = { fullName: "a/b" } as CurationRuleRepo;
    expect(matchesCurationRule(broken, rule({ keywordsAny: ["a/b"] }), CONTEXT)).toBe(true);
    expect(matchesCurationRule(broken, rule({ topicsAny: ["cli"] }), CONTEXT)).toBe(false);
    expect(matchesCurationRule(null as never, rule({ minStars: 0 }), CONTEXT)).toBe(false);
  });
});

describe("context", () => {
  it("accepts a map, a lowercase key and an epoch time", () => {
    const context = { now: NOW.getTime(), curatorCounts: new Map([["acme/widget", 5]]) };
    expect(matches({ minCurators: 5, maxDaysSincePush: 10 }, {}, context)).toBe(true);
  });

  it("counts an unlisted repository as zero", () => {
    expect(matches({ minCurators: 1, negate: true }, { fullName: "a/b" })).toBe(true);
  });

  it("does not read curator counts from the prototype", () => {
    expect(matches({ minCurators: 1 }, { fullName: "constructor" })).toBe(false);
    expect(matches({ minCurators: 1 }, { fullName: "toString" })).toBe(false);
  });

  it("uses the current time by default", () => {
    vi.useFakeTimers({ now: NOW });
    expect(matches({ maxDaysSincePush: 10 }, {}, {})).toBe(true);
    vi.setSystemTime(NOW.getTime() + DAY_MS);
    expect(matches({ maxDaysSincePush: 10 }, {}, {})).toBe(false);
  });
});

describe("user text is never a pattern", () => {
  it("compares regular expression syntax literally", () => {
    expect(matches({ keywordsAny: [".*"] })).toBe(false);
    expect(matches({ keywordsAny: ["(a+)+$"] })).toBe(false);
    expect(matches({ keywordsAny: ["c++ [fast]"] }, { description: "C++ [fast] (a+" })).toBe(true);
    expect(matches({ languages: ["C++"] }, { language: "c++" })).toBe(true);
  });

  it("stays fast on input that makes backtracking patterns explode", () => {
    const description = `${"a".repeat(50_000)}!`;
    const started = performance.now();
    expect(matches({ keywordsAny: ["(a+)+$", "(a|aa)+$"] }, { description })).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("evaluateCurationRulesForRepo", () => {
  const hit = { languages: ["Rust"] };
  const miss = { languages: ["Go"] };
  const evaluate = (rules: CurationRule[], over: Partial<CurationRuleRepo> = {}) =>
    evaluateCurationRulesForRepo(repo(over), rules, CONTEXT);

  it("merges the actions of all matching rules, sorted and unique ignoring case", () => {
    expect(
      evaluate([
        rule(hit, { addTags: ["zeta", "CLI"], addCollections: ["Tools"], priorityDelta: 5 }, { id: "a" }),
        rule(miss, { addTags: ["never"], flagCleanup: true }, { id: "b" }),
        rule(hit, { addTags: ["cli", "alpha"], addCollections: ["tools", "Apps"], priorityDelta: 7 }, { id: "c" }),
      ]),
    ).toEqual({
      matchedRuleIds: ["a", "c"],
      addTags: ["alpha", "CLI", "zeta"],
      addCollections: ["Apps", "Tools"],
      priorityDelta: 12,
      flagCleanup: false,
    });
  });

  it("returns an empty result when nothing matches", () => {
    const empty = {
      matchedRuleIds: [],
      addTags: [],
      addCollections: [],
      priorityDelta: 0,
      flagCleanup: false,
    };
    expect(evaluate([rule(miss, { flagCleanup: true })])).toEqual(empty);
    expect(evaluate([])).toEqual(empty);
    expect(evaluateCurationRulesForRepo(repo(), "junk" as never)).toEqual(empty);
  });

  it("stops after a matching stopOnMatch rule", () => {
    const result = evaluate([
      rule(hit, { addTags: ["one"] }, { id: "a" }),
      rule(hit, {}, { id: "b", stopOnMatch: true }),
      rule(hit, { flagCleanup: true }, { id: "c" }),
    ]);
    expect(result.matchedRuleIds).toEqual(["a", "b"]);
    expect(result.flagCleanup).toBe(false);
  });

  it("does not stop at a stopOnMatch rule that misses or is disabled", () => {
    const result = evaluate([
      rule(miss, {}, { id: "a", stopOnMatch: true }),
      rule(hit, {}, { id: "b", stopOnMatch: true, enabled: false }),
      rule(hit, { flagCleanup: true }, { id: "c" }),
    ]);
    expect(result.matchedRuleIds).toEqual(["c"]);
    expect(result.flagCleanup).toBe(true);
  });

  it("skips disabled rules", () => {
    const disabled = rule(hit, { addTags: ["x"] }, { enabled: false });
    expect(evaluate([disabled]).matchedRuleIds).toEqual([]);
    expect(matchesCurationRule(repo(), disabled, CONTEXT)).toBe(false);
  });

  it("limits the priority of one rule and of the sum", () => {
    const deltas = (...values: number[]) =>
      evaluate(values.map((priorityDelta, i) => rule(hit, { priorityDelta }, { id: `r${i}` })))
        .priorityDelta;
    expect(deltas(500)).toBe(30);
    expect(deltas(-500)).toBe(-30);
    expect(deltas(20, 20)).toBe(30);
    expect(deltas(-20, -20)).toBe(-30);
    expect(deltas(500, -10)).toBe(20);
    // Only the final sum is limited, so the order of the rules does not matter.
    expect(deltas(25, 25, -25)).toBe(25);
    expect(deltas(-25, 25, 25)).toBe(25);
  });

  it("is deterministic and leaves its input alone", () => {
    const rules = deepFreeze([rule(hit, { addTags: ["b", "a"], priorityDelta: 99 })]);
    const target = deepFreeze(repo());
    const first = evaluateCurationRulesForRepo(target, rules, CONTEXT);
    expect(evaluateCurationRulesForRepo(target, rules, CONTEXT)).toEqual(first);
    expect(rules[0]!.actions.addTags).toEqual(["b", "a"]);
  });
});

describe("normalizeCurationRules", () => {
  it("returns an empty list for anything but an array", () => {
    for (const input of [null, undefined, 1, "rules", {}, { length: 3 }]) {
      expect(normalizeCurationRules(input)).toEqual([]);
    }
  });

  it("keeps a valid rule and is stable across a JSON round trip", () => {
    const full = rule(
      { languages: ["Rust"], minStars: 5, archived: false, negate: true },
      { addTags: ["a"], addCollections: ["B"], priorityDelta: -3, flagCleanup: true },
      { stopOnMatch: true },
    );
    const once = normalizeCurationRules([full]);
    expect(once).toEqual([full]);
    expect(normalizeCurationRules(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });

  it("drops bad rules one by one", () => {
    const throwing = Object.defineProperty({ ...rule({}) }, "conditions", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    const result = normalizeCurationRules([
      null,
      42,
      [],
      {},
      { ...rule({}), id: "" },
      { ...rule({}), id: 7 },
      { ...rule({}), id: "x".repeat(65) },
      { ...rule({}), id: "no-conditions", conditions: undefined },
      { ...rule({}), id: "bad-actions", actions: "delete everything" },
      throwing,
      rule({ minStars: 1 }, {}, { id: "good" }),
    ]);
    expect(result.map((r) => r.id)).toEqual(["good"]);
  });

  it("keeps the first of several rules with one id", () => {
    const result = normalizeCurationRules([
      rule({}, {}, { name: "First" }),
      rule({}, {}, { name: "Second" }),
    ]);
    expect(result.map((r) => r.name)).toEqual(["First"]);
  });

  it("enables only on an explicit true and falls back to the id as name", () => {
    const [first] = normalizeCurationRules([{ id: "x", enabled: 1, name: " ", conditions: {} }]);
    expect(first).toEqual({ id: "x", name: "x", enabled: false, conditions: {}, actions: {} });
  });

  it("tidies and shortens the name without splitting a character", () => {
    const [first] = normalizeCurationRules([rule({}, {}, { name: ` a \n b ${"🦀".repeat(200)}` })]);
    expect(first!.name.startsWith("a b 🦀")).toBe(true);
    expect(Array.from(first!.name)).toHaveLength(80);
    expect(first!.name.endsWith("🦀")).toBe(true);
  });

  const malformed: Array<[string, unknown]> = [
    ["NaN", { minStars: NaN }],
    ["Infinity", { maxStars: Infinity }],
    ["-Infinity", { minDaysSincePush: -Infinity }],
    ["a negative number", { minCurators: -1 }],
    ["a numeric string", { minStars: "100" }],
    ["null, as NaN is written in JSON", { minStars: null }],
    ["a string instead of a list", { languages: "Rust" }],
    ["a non-string list entry", { topicsAll: ["cli", 5] }],
    ["an oversized value", { keywordsAny: ["x".repeat(101)] }],
    ["an oversized list", { topicsAny: Array(MAX_CURATION_CONDITION_VALUES + 1).fill("a") }],
    ["a non-boolean flag", { archived: "false" }],
    ["an unknown condition", { languages: ["Rust"], minForks: 3 }],
    ["an empty star range", { minStars: 10, maxStars: 5 }],
    ["an empty push range", { minDaysSincePush: 10, maxDaysSincePush: 5 }],
    ["a list instead of an object", []],
  ];
  it.each(malformed)("drops the rule instead of widening it: %s", (_name, conditions) => {
    expect(normalizedConditions(conditions)).toBeNull();
    // Rules that skipped normalizing are held to the same standard.
    const raw = rule(conditions as CurationRuleCondition, { flagCleanup: true });
    expect(matchesCurationRule(repo(), raw, CONTEXT)).toBe(false);
    expect(evaluateCurationRulesForRepo(repo(), [raw], CONTEXT).flagCleanup).toBe(false);
  });

  it("trims, merges and skips blank condition values", () => {
    expect(normalizedConditions({ languages: [" Rust ", "rust", "", "Go"], licenses: [" "] })).toEqual({
      languages: ["Rust", "Go"],
    });
  });

  it("drops unusable actions but keeps the rule", () => {
    expect(
      normalizedActions({
        addTags: ["ok", 5, null, "", "OK", "x".repeat(101)],
        addCollections: "nope",
        priorityDelta: NaN,
        flagCleanup: "yes",
        deleteRepo: true,
      }),
    ).toEqual({ addTags: ["ok"] });
    expect(normalizedActions({ priorityDelta: Infinity })).toEqual({});
    expect(normalizedActions({ priorityDelta: -0 })).toEqual({});
    expect(normalizedActions({ priorityDelta: -31 })).toEqual({ priorityDelta: -30 });
  });

  it("caps the number of rules and action values", () => {
    const rules = Array.from({ length: 5_000 }, (_, i) => rule({}, {}, { id: `r${i}` }));
    expect(normalizeCurationRules(rules)).toHaveLength(MAX_CURATION_RULES);
    const addTags = Array.from({ length: 100_000 }, (_, i) => `t${i}`);
    expect(normalizedActions({ addTags })!.addTags).toHaveLength(MAX_CURATION_ACTION_VALUES);
  });

  it("does not mutate its input or share arrays with it", () => {
    const input = deepFreeze([rule({ languages: ["Rust"] }, { addTags: ["a"] })]);
    const [first] = normalizeCurationRules(input);
    first!.conditions.languages!.push("Go");
    first!.actions.addTags!.push("b");
    expect(input[0]!.conditions.languages).toEqual(["Rust"]);
    expect(input[0]!.actions.addTags).toEqual(["a"]);
  });
});

describe("prototype pollution", () => {
  it("ignores dangerous keys on the rule and its actions", () => {
    const input: unknown = JSON.parse(`[{
      "id": "safe", "name": "n", "enabled": true,
      "__proto__": { "polluted": true, "stopOnMatch": true },
      "constructor": { "prototype": { "polluted": true } },
      "conditions": { "minStars": 1 },
      "actions": { "__proto__": { "flagCleanup": true }, "addTags": ["ok"] }
    }]`);
    const [first] = normalizeCurationRules(input);
    expect(first).toEqual(rule({ minStars: 1 }, { addTags: ["ok"] }, { id: "safe", name: "n" }));
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(first!.actions)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each(["__proto__", "constructor", "prototype"])("drops conditions with the key %s", (key) => {
    const conditions: unknown = JSON.parse(`{ "minStars": 1, "${key}": { "archived": true } }`);
    expect(normalizedConditions(conditions)).toBeNull();
  });

  it.each(["__proto__", "constructor", "prototype"])("rejects %s as an id or label", (key) => {
    expect(normalizeCurationRules([rule({}, {}, { id: key })])).toEqual([]);
    expect(normalizedActions({ addTags: [key, "ok"], addCollections: [key] })).toEqual({
      addTags: ["ok"],
    });
  });

  it("reads own properties only", () => {
    const inherited = Object.create({ flagCleanup: true, priorityDelta: 30 }) as object;
    expect(normalizedActions(inherited)).toEqual({});
    expect(normalizedConditions(Object.create({ minStars: 0 }))).toEqual({});
    expect(normalizeCurationRules([Object.create(rule({ minStars: 0 }))])).toEqual([]);
  });
});

describe("previewCurationRulesBatch", () => {
  const library = [
    repo({ fullName: "a/one" }),
    repo({ fullName: "a/two", language: "Go" }),
    repo({ fullName: "a/three", archived: true }),
    repo({ fullName: "a/four", language: "Python" }),
  ];

  it("summarizes matches, labels, cleanup and priority", () => {
    const rules = [
      rule({ archived: true }, { flagCleanup: true, priorityDelta: -5 }, { id: "old", stopOnMatch: true }),
      rule({ languages: ["Rust", "Go"] }, { addTags: ["compiled"], addCollections: ["Native"] }, { id: "native" }),
      rule({ languages: ["Rust"] }, { addTags: ["Compiled", "oxide"], priorityDelta: 5 }, { id: "rust" }),
      rule({ languages: ["Python"] }, {}, { id: "noop" }),
      rule({ minStars: 0 }, { addTags: ["off"] }, { id: "off", enabled: false }),
    ];
    const preview = previewCurationRulesBatch(library, rules, CONTEXT);
    const row = (ruleId: string, sampleRepos: string[], enabled = true) => ({
      ruleId,
      ruleName: "Rule",
      enabled,
      matchCount: sampleRepos.length,
      sampleRepos,
    });
    expect(preview).toEqual({
      totalRepos: 4,
      matchedRepos: 4,
      affectedRepos: 3,
      cleanupRepos: 1,
      boostedRepos: 1,
      demotedRepos: 1,
      rules: [
        row("old", ["a/three"]),
        row("native", ["a/one", "a/two"]),
        row("rust", ["a/one"]),
        row("noop", ["a/four"]),
        row("off", [], false),
      ],
      tags: [
        { name: "compiled", count: 2 },
        { name: "oxide", count: 1 },
      ],
      collections: [{ name: "Native", count: 2 }],
    });
  });

  it("limits the samples but not the count", () => {
    const repos = Array.from({ length: 12 }, (_, i) => repo({ fullName: `a/r${i}` }));
    const [first] = previewCurationRulesBatch(repos, [rule({ minStars: 0 })], CONTEXT).rules;
    expect(first!.matchCount).toBe(12);
    expect(first!.sampleRepos).toEqual(["a/r0", "a/r1", "a/r2", "a/r3", "a/r4"]);
    expect(first!.sampleRepos).toHaveLength(CURATION_PREVIEW_SAMPLE_SIZE);
  });

  it("orders equally frequent labels by name", () => {
    const rules = [rule({ minStars: 0 }, { addTags: ["b", "C", "a"] })];
    expect(previewCurationRulesBatch(library, rules).tags.map((t) => t.name)).toEqual(["a", "b", "C"]);
  });

  it("skips damaged repositories and invalid rules", () => {
    const repos = [null, 5, {}, { fullName: " " }, repo()] as CurationRuleRepo[];
    const rules = [rule({ minStars: NaN }, {}, { id: "bad" }), rule({ minStars: 0 }, {}, { id: "ok" })];
    const preview = previewCurationRulesBatch(repos, rules, CONTEXT);
    expect(preview.totalRepos).toBe(1);
    expect(preview.rules.map((r) => [r.ruleId, r.matchCount])).toEqual([["ok", 1]]);
  });

  it("handles an empty library and no rules", () => {
    expect(previewCurationRulesBatch([], [], CONTEXT)).toMatchObject({ totalRepos: 0, rules: [], tags: [] });
    expect(previewCurationRulesBatch(null as never, null as never)).toMatchObject({ totalRepos: 0 });
  });

  it("does not mutate the library or the rules", () => {
    const repos = deepFreeze(library.map((r) => ({ ...r, topics: [...r.topics] })));
    const rules = deepFreeze([rule({ topicsAny: ["cli"] }, { addTags: ["z", "a"] })]);
    expect(() => previewCurationRulesBatch(repos, rules, CONTEXT)).not.toThrow();
  });
});

describe("built-in templates", () => {
  const matched = (over: Partial<CurationRuleRepo>, curators = 0) =>
    evaluateCurationRulesForRepo(repo({ language: "TypeScript", ...over }), BUILTIN_CURATION_RULE_TEMPLATES, {
      now: NOW,
      curatorCounts: { "Acme/Widget": curators },
    }).matchedRuleIds;

  it("has five valid rules with unique ids and a name per locale", () => {
    expect(BUILTIN_CURATION_RULE_TEMPLATES).toHaveLength(5);
    const rules = BUILTIN_CURATION_RULE_TEMPLATES.map(({ names, ...rest }) => {
      expect(Object.keys(names).sort()).toEqual([...SUPPORTED_LOCALES].sort());
      expect(names.en).toBe(rest.name);
      return rest;
    });
    expect(normalizeCurationRules(BUILTIN_CURATION_RULE_TEMPLATES)).toEqual(rules);
  });

  it("matches nothing on an ordinary repository", () => {
    expect(matched({})).toEqual([]);
  });

  it("finds rising projects with consensus", () => {
    expect(matched({}, 3)).toEqual(["builtin-rising-consensus"]);
    expect(matched({}, 2)).toEqual([]);
    expect(matched({ stars: 50_000 }, 3)).toEqual([]);
    expect(matched({ topics: ["awesome-list"] }, 3)).toEqual(["builtin-learning-resources"]);
  });

  it("flags archived and inactive repositories, but not those with an unknown push date", () => {
    expect(matched({ archived: true })).toEqual(["builtin-stale-cleanup"]);
    expect(matched({ pushedAt: daysAgo(366) })).toEqual(["builtin-stale-cleanup"]);
    expect(matched({ pushedAt: daysAgo(365) })).toEqual([]);
    expect(matched({ pushedAt: "" })).toEqual([]);
    expect(matched({ pushedAt: "", archived: true })).toEqual(["builtin-stale-cleanup"]);
  });

  it("files agent frameworks", () => {
    expect(matched({ topics: ["AI-Agents"] })).toEqual(["builtin-ai-agents"]);
    expect(matched({ topics: ["ai-agents", "awesome"] })).toEqual(["builtin-learning-resources"]);
  });

  it("files the Rust and systems ecosystem", () => {
    expect(matched({ language: "Rust" })).toEqual(["builtin-rust-systems"]);
    expect(matched({ language: "C++" })).toEqual(["builtin-rust-systems"]);
    expect(matched({ language: "C#" })).toEqual([]);
  });

  it("files learning resources", () => {
    expect(matched({ topics: ["tutorial"] })).toEqual(["builtin-learning-resources"]);
  });
});

describe("5,000 repositories x 20 rules", () => {
  const WORDS = ["fast", "terminal", "agent", "viewer", "compiler", "database", "parser", "server"];
  const TOPICS = ["cli", "mcp", "ai-agents", "llm", "rust", "wasm", "editor", "tutorial", "react", "pdf"];
  const LANGUAGES = ["TypeScript", "Rust", "Python", "Go", "Zig", "C++", ""];
  const pick = (list: readonly string[], seed: number) => list[seed % list.length]!;

  const buildRepos = (count: number) =>
    Array.from({ length: count }, (_, i): CurationRuleRepo => ({
      fullName: `Owner${i % 1_500}/${pick(WORDS, i)}-${pick(WORDS, i * 3 + 1)}-${i}`,
      description: `A ${pick(WORDS, i * 5)} ${pick(WORDS, i * 7 + 2)} for ${pick(WORDS, i + 3)} workflows, built for daily use by small teams`,
      language: pick(LANGUAGES, i),
      stars: (i * 7_919) % 60_000,
      topics: Array.from({ length: 6 }, (_, k) => pick(TOPICS, i * (k + 1) + k)),
      pushedAt: daysAgo((i * 31) % 900),
      archived: i % 29 === 0,
      license: i % 4 === 0 ? undefined : "MIT",
    }));

  const rules = [
    ...BUILTIN_CURATION_RULE_TEMPLATES,
    ...Array.from({ length: 15 }, (_, i) =>
      rule(
        {
          ...(i % 3 === 0 && { languages: [pick(LANGUAGES, i), "Go"] }),
          ...(i % 3 === 1 && { topicsAll: [pick(TOPICS, i)], minStars: i * 100 }),
          keywordsAny: [`missing-${i}`, "kubernetes", pick(WORDS, i), "observability", "renderer"],
          ...(i % 5 === 0 && { negate: true }),
        },
        { addTags: [`tag-${i}`, "shared"], addCollections: [`list-${i % 4}`], priorityDelta: i - 7 },
        { id: `bench-${i}` },
      ),
    ),
  ];

  it("previews in linear time and agrees with the single-repository path", () => {
    const repos = buildRepos(5_000);
    const curatorCounts = new Map(repos.map((r, i) => [r.fullName, i % 6]));
    const context = { now: NOW, curatorCounts };
    expect(rules).toHaveLength(20);

    const timings: number[] = [];
    let preview = previewCurationRulesBatch([], rules, context);
    for (let run = 0; run < 7; run++) {
      const started = performance.now();
      preview = previewCurationRulesBatch(repos, rules, context);
      timings.push(performance.now() - started);
    }
    const cold = timings[0]!;
    const median = [...timings].sort((a, b) => a - b)[3]!;
    console.info(
      `[curation-rules] 5,000 repos x 20 rules: cold ${cold.toFixed(1)} ms, median ${median.toFixed(1)} ms`,
    );
    expect(Math.max(...timings)).toBeLessThan(2_000);

    expect(preview.totalRepos).toBe(5_000);
    expect(preview.rules).toHaveLength(20);
    const sample = repos.slice(0, 300);
    const single = sample.map((r) => evaluateCurationRulesForRepo(r, rules, context));
    const batch = previewCurationRulesBatch(sample, rules, context);
    for (const { ruleId, matchCount } of batch.rules) {
      expect(single.filter((r) => r.matchedRuleIds.includes(ruleId))).toHaveLength(matchCount);
    }
    for (const { name, count } of batch.tags) {
      expect(single.filter((r) => r.addTags.includes(name))).toHaveLength(count);
    }
    expect(single.filter((r) => r.flagCleanup)).toHaveLength(batch.cleanupRepos);
    expect(single.filter((r) => r.priorityDelta > 0)).toHaveLength(batch.boostedRepos);
  });
});
