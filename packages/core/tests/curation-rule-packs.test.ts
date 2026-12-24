import { describe, expect, it } from "vitest";
import {
  evaluateCurationRulesForRepo,
  matchesCurationRule,
  normalizeCurationRules,
  previewCurationRulesBatch,
  type CurationRule,
  type CurationRuleRepo,
} from "../src/curationRules.ts";
import {
  BUILTIN_CURATION_RULE_PACK_IDS,
  getBuiltinCurationRulePacks,
  lintCurationRules,
  mergeRulePackIntoRules,
  type CurationRulePack,
  type RuleLintIssue,
} from "../src/curationRulePacks.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";

const NOW = new Date("2026-12-24T00:00:00Z");
const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

function repo(over: Partial<CurationRuleRepo> = {}): CurationRuleRepo {
  return {
    fullName: "Acme/Widget",
    description: "",
    language: "",
    stars: 500,
    topics: [],
    pushedAt: daysAgo(5),
    archived: false,
    license: "MIT",
    ...over,
  };
}

function rule(over: Partial<CurationRule> = {}): CurationRule {
  return {
    id: "r1",
    name: "Rule",
    enabled: true,
    conditions: { languages: ["Go"] },
    actions: { addTags: ["go"] },
    ...over,
  };
}

/** One representative repository per pack, plus the pack it belongs to. */
const FIXTURES: { packId: string; repo: CurationRuleRepo }[] = [
  {
    packId: "ai-agents-llm",
    repo: repo({
      fullName: "acme/agent-runner",
      description: "Autonomous LLM agent runner with tool calling",
      language: "Python",
      topics: ["ai-agent", "llm", "agents"],
    }),
  },
  {
    packId: "rust-systems",
    repo: repo({
      fullName: "acme/async-rt",
      description: "Async runtime for networked services",
      language: "Rust",
      topics: ["rust", "async-runtime", "networking"],
    }),
  },
  {
    packId: "frontend-ui",
    repo: repo({
      fullName: "acme/ui-kit",
      description: "A design system component library for product teams",
      language: "TypeScript",
      topics: ["ui-library", "design-system", "storybook"],
    }),
  },
  {
    packId: "devops-infra",
    repo: repo({
      fullName: "acme/tf-modules",
      description: "Infrastructure as code modules for cloud platforms",
      language: "HCL",
      topics: ["terraform", "infrastructure", "devops"],
    }),
  },
  {
    packId: "local-first-databases",
    repo: repo({
      fullName: "acme/crdt-store",
      description: "Local-first sync engine for collaborative editors",
      language: "TypeScript",
      topics: ["local-first", "crdt", "offline-first"],
    }),
  },
  {
    packId: "security-auditing",
    repo: repo({
      fullName: "acme/fuzz-harness",
      description: "Coverage guided fuzzing harness for parsers",
      language: "C",
      topics: ["fuzzing", "security", "vulnerability"],
    }),
  },
  {
    packId: "python-data-ml",
    repo: repo({
      fullName: "acme/tabular-models",
      description: "Train tabular models on large datasets",
      language: "Python",
      topics: ["machine-learning", "pytorch", "data-science"],
    }),
  },
  {
    packId: "go-cloud-native",
    repo: repo({
      fullName: "acme/k8s-controller",
      description: "Kubernetes controller written in Go",
      language: "Go",
      topics: ["kubernetes", "go", "cloud-native"],
    }),
  },
  {
    packId: "cli-terminal",
    repo: repo({
      fullName: "acme/tui-app",
      description: "A terminal UI framework with keyboard driven navigation",
      language: "TypeScript",
      topics: ["tui", "terminal", "cli"],
    }),
  },
  {
    packId: "mobile-cross-platform",
    repo: repo({
      fullName: "acme/compose-app",
      description: "Android app built with Jetpack Compose",
      language: "Kotlin",
      topics: ["android", "mobile", "jetpack-compose"],
    }),
  },
  {
    packId: "learning-awesome-lists",
    repo: repo({
      fullName: "acme/awesome-list",
      description: "A curated list of resources for backend engineers",
      language: "Markdown",
      topics: ["awesome", "awesome-list", "tutorials"],
    }),
  },
  {
    packId: "stale-archived-hygiene",
    repo: repo({
      fullName: "acme/old-lib",
      description: "An old library that nobody maintains anymore",
      language: "Ruby",
      topics: ["legacy"],
      archived: true,
      pushedAt: daysAgo(2000),
    }),
  },
];

const UNRELATED = repo({
  fullName: "acme/marketing-site",
  description: "Marketing landing page for a small business",
  language: "HTML",
  topics: ["website", "landing-page"],
});

function packById(packs: CurationRulePack[], packId: string): CurationRulePack {
  const found = packs.find((pack) => pack.id === packId);
  if (!found) throw new Error(`missing pack ${packId}`);
  return found;
}

function allBuiltinRules(): CurationRule[] {
  return getBuiltinCurationRulePacks("en").flatMap((pack) => pack.rules);
}

function ruleIdsOf(pack: CurationRulePack): string[] {
  return pack.rules.map((entry) => entry.id);
}

describe("built-in curation rule packs", () => {
  it("ships exactly twelve packs", () => {
    expect(getBuiltinCurationRulePacks()).toHaveLength(12);
  });

  it("exposes the twelve pack ids in order", () => {
    expect(BUILTIN_CURATION_RULE_PACK_IDS).toHaveLength(12);
    expect(BUILTIN_CURATION_RULE_PACK_IDS).toEqual(
      getBuiltinCurationRulePacks("en").map((pack) => pack.id),
    );
  });

  it("gives every pack a unique id", () => {
    const ids = getBuiltinCurationRulePacks("en").map((pack) => pack.id);
    expect(new Set(ids).size).toBe(12);
  });

  it("gives every pack a category and a description", () => {
    for (const pack of getBuiltinCurationRulePacks("en")) {
      expect(pack.category.length).toBeGreaterThan(0);
      expect(pack.description.length).toBeGreaterThan(0);
      expect(pack.name.length).toBeGreaterThan(0);
    }
  });

  it("gives every pack at least one curated rule", () => {
    for (const pack of getBuiltinCurationRulePacks("en")) {
      expect(pack.rules.length).toBeGreaterThanOrEqual(1);
      expect(pack.rules.length).toBeLessThanOrEqual(2);
    }
  });

  it("keeps every rule id unique across all packs", () => {
    const ids = allBuiltinRules().map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses rule ids the rule engine accepts", () => {
    for (const entry of allBuiltinRules()) {
      expect(entry.id).toMatch(/^[\w:.-]{1,64}$/);
    }
  });

  it("keeps every built-in rule after normalization", () => {
    const normalized = normalizeCurationRules(allBuiltinRules());
    expect(normalized).toHaveLength(allBuiltinRules().length);
  });

  it("enables every built-in rule", () => {
    for (const entry of allBuiltinRules()) {
      expect(entry.enabled).toBe(true);
    }
  });

  it("returns fresh objects on every call", () => {
    const first = getBuiltinCurationRulePacks("en");
    const second = getBuiltinCurationRulePacks("en");
    expect(first).not.toBe(second);
    expect(first[0]!.rules).not.toBe(second[0]!.rules);
    first[0]!.rules[0]!.conditions.topicsAny = ["mutated"];
    expect(getBuiltinCurationRulePacks("en")[0]!.rules[0]!.conditions.topicsAny).not.toEqual([
      "mutated",
    ]);
  });

  it("names every pack differently in every locale", () => {
    for (const pack of getBuiltinCurationRulePacks("en")) {
      const names = SUPPORTED_LOCALES.map((locale) => packById(getBuiltinCurationRulePacks(locale), pack.id).name);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it("localizes the rule names as well", () => {
    const english = packById(getBuiltinCurationRulePacks("en"), "ai-agents-llm");
    const japanese = packById(getBuiltinCurationRulePacks("ja"), "ai-agents-llm");
    expect(english.rules[0]!.name).not.toBe(japanese.rules[0]!.name);
    expect(japanese.rules[0]!.name.length).toBeGreaterThan(0);
  });

  it("falls back to English for an unknown locale", () => {
    expect(getBuiltinCurationRulePacks("fr-FR")).toEqual(getBuiltinCurationRulePacks("en"));
  });

  it("falls back to English when no locale is given", () => {
    expect(getBuiltinCurationRulePacks()).toEqual(getBuiltinCurationRulePacks("en"));
  });

  it("accepts a regional locale tag", () => {
    expect(getBuiltinCurationRulePacks("zh-Hant")).toEqual(getBuiltinCurationRulePacks("zh-TW"));
    expect(getBuiltinCurationRulePacks("ja-JP")).toEqual(getBuiltinCurationRulePacks("ja"));
  });

  it("keeps the pack ids stable across locales", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(getBuiltinCurationRulePacks(locale).map((pack) => pack.id)).toEqual(
        BUILTIN_CURATION_RULE_PACK_IDS,
      );
    }
  });

  it("covers the twelve documented domains", () => {
    const categories = getBuiltinCurationRulePacks("en").map((pack) => pack.category);
    expect(categories).toEqual([
      "AI Agents & LLM",
      "Rust & Systems",
      "Frontend & UI Craft",
      "DevOps & Infrastructure",
      "Local-First & Databases",
      "Security & Auditing",
      "Python Data & ML",
      "Go Cloud Native",
      "CLI & Terminal Craft",
      "Mobile & Cross-Platform",
      "Learning & Awesome Lists",
      "Stale & Archived Hygiene",
    ]);
  });
});

describe("built-in rule packs against the rule engine", () => {
  it("matches every representative repository with its own pack", () => {
    for (const fixture of FIXTURES) {
      const pack = packById(getBuiltinCurationRulePacks("en"), fixture.packId);
      const matched = evaluateCurationRulesForRepo(fixture.repo, pack.rules, { now: NOW });
      expect(matched.matchedRuleIds.length, fixture.packId).toBeGreaterThan(0);
    }
  });

  it("never matches a repository of another pack", () => {
    for (const fixture of FIXTURES) {
      const pack = packById(getBuiltinCurationRulePacks("en"), fixture.packId);
      const own = new Set(ruleIdsOf(pack));
      const matched = evaluateCurationRulesForRepo(fixture.repo, pack.rules, { now: NOW });
      for (const id of matched.matchedRuleIds) {
        expect(own.has(id), `${fixture.packId} matched ${id}`).toBe(true);
      }
    }
  });

  it("keeps the packs apart when all of them are installed", () => {
    const rules = allBuiltinRules();
    for (const fixture of FIXTURES) {
      const matched = evaluateCurationRulesForRepo(fixture.repo, rules, { now: NOW });
      expect(matched.matchedRuleIds.length, fixture.packId).toBeGreaterThan(0);
      for (const id of matched.matchedRuleIds) {
        expect(id.startsWith(`pack-${fixture.packId}-`), id).toBe(true);
      }
    }
  });

  it("does not touch an unrelated repository", () => {
    const matched = evaluateCurationRulesForRepo(UNRELATED, allBuiltinRules(), { now: NOW });
    expect(matched.matchedRuleIds).toEqual([]);
    expect(matched.addTags).toEqual([]);
    expect(matched.addCollections).toEqual([]);
    expect(matched.priorityDelta).toBe(0);
    expect(matched.flagCleanup).toBe(false);
  });

  it("tags the representative repository of every pack", () => {
    const expected: Record<string, string> = {
      "ai-agents-llm": "ai-agents",
      "rust-systems": "systems",
      "frontend-ui": "frontend",
      "devops-infra": "devops",
      "local-first-databases": "local-first",
      "security-auditing": "security",
      "python-data-ml": "python-ml",
      "go-cloud-native": "go-cloud",
      "cli-terminal": "cli",
      "mobile-cross-platform": "mobile",
      "learning-awesome-lists": "learning",
      "stale-archived-hygiene": "archived",
    };
    for (const fixture of FIXTURES) {
      const pack = packById(getBuiltinCurationRulePacks("en"), fixture.packId);
      const matched = evaluateCurationRulesForRepo(fixture.repo, pack.rules, { now: NOW });
      expect(matched.addTags, fixture.packId).toContain(expected[fixture.packId]);
    }
  });

  it("flags the archived repository for cleanup", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "stale-archived-hygiene");
    const matched = evaluateCurationRulesForRepo(
      FIXTURES[11]!.repo,
      pack.rules,
      { now: NOW },
    );
    expect(matched.flagCleanup).toBe(true);
    expect(matched.priorityDelta).toBeLessThan(0);
  });

  it("marks a dormant repository as cleanup candidate", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "stale-archived-hygiene");
    const dormant = repo({
      fullName: "acme/sleepy",
      description: "No commits for a long time",
      language: "Go",
      topics: [],
      pushedAt: daysAgo(900),
    });
    const matched = evaluateCurationRulesForRepo(dormant, pack.rules, { now: NOW });
    expect(matched.flagCleanup).toBe(true);
    expect(matched.addTags).toContain("dormant");
  });

  it("does not flag a recently maintained repository", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "stale-archived-hygiene");
    const fresh = repo({ fullName: "acme/fresh", pushedAt: daysAgo(3) });
    const matched = evaluateCurationRulesForRepo(fresh, pack.rules, { now: NOW });
    expect(matched.flagCleanup).toBe(false);
    expect(matched.matchedRuleIds).toEqual([]);
  });

  it("matches through the single rule helper as well", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "go-cloud-native");
    const rule = pack.rules[0]!;
    expect(matchesCurationRule(FIXTURES[7]!.repo, rule, { now: NOW })).toBe(true);
    expect(matchesCurationRule(UNRELATED, rule, { now: NOW })).toBe(false);
  });

  it("summarizes the whole library in one preview", () => {
    const preview = previewCurationRulesBatch(
      FIXTURES.map((fixture) => fixture.repo),
      allBuiltinRules(),
      { now: NOW },
    );
    expect(preview.totalRepos).toBe(12);
    expect(preview.matchedRepos).toBe(12);
    expect(preview.affectedRepos).toBe(12);
    expect(preview.cleanupRepos).toBe(1);
    expect(preview.rules).toHaveLength(allBuiltinRules().length);
    const matchedRules = preview.rules.filter((entry) => entry.matchCount > 0);
    expect(matchedRules.length).toBeGreaterThanOrEqual(12);
    for (const packId of BUILTIN_CURATION_RULE_PACK_IDS) {
      expect(
        matchedRules.some((entry) => entry.ruleId.startsWith(`pack-${packId}-`)),
        packId,
      ).toBe(true);
    }
  });

  it("does not match the unrelated repository in the batch preview", () => {
    const preview = previewCurationRulesBatch([UNRELATED], allBuiltinRules(), { now: NOW });
    expect(preview.matchedRepos).toBe(0);
    expect(preview.affectedRepos).toBe(0);
    expect(preview.tags).toEqual([]);
  });

  it("keeps the curated list rule working although the repository is a curated list", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "learning-awesome-lists");
    const matched = evaluateCurationRulesForRepo(FIXTURES[10]!.repo, pack.rules, { now: NOW });
    expect(matched.matchedRuleIds.length).toBeGreaterThan(0);
    expect(matched.addTags).toContain("learning");
  });
});

describe("lintCurationRules on the built-in packs", () => {
  it("reports nothing for the built-in rules", () => {
    expect(lintCurationRules(allBuiltinRules())).toEqual([]);
  });

  it("reports nothing for every single pack", () => {
    for (const pack of getBuiltinCurationRulePacks("en")) {
      expect(lintCurationRules(pack.rules), pack.id).toEqual([]);
    }
  });

  it("reports nothing in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(lintCurationRules(allBuiltinRules(), locale)).toEqual([]);
    }
  });
});

describe("lintCurationRules detections", () => {
  it("reports an error for a rule without conditions", () => {
    const issues = lintCurationRules([rule({ conditions: {} })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe("empty_conditions");
    expect(issues[0]!.severity).toBe("error");
  });

  it("reports an error for a rule that only negates", () => {
    const issues = lintCurationRules([rule({ conditions: { negate: true } })]);
    expect(issues.map((issue) => issue.code)).toContain("empty_conditions");
  });

  it("reports an error for a rule that only excludes curated lists", () => {
    const issues = lintCurationRules([rule({ conditions: { excludeCuratedLists: true } })]);
    expect(issues.map((issue) => issue.code)).toContain("empty_conditions");
  });

  it("reports an error for an empty condition list", () => {
    const issues = lintCurationRules([rule({ conditions: { topicsAny: [] } })]);
    expect(issues.map((issue) => issue.code)).toContain("empty_conditions");
  });

  it("warns about a rule without actions", () => {
    const issues = lintCurationRules([rule({ actions: {} })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe("empty_actions");
    expect(issues[0]!.severity).toBe("warning");
  });

  it("warns about a rule whose only action is a zero priority change", () => {
    const issues = lintCurationRules([rule({ actions: { priorityDelta: 0 } })]);
    expect(issues.map((issue) => issue.code)).toContain("empty_actions");
  });

  it("warns about a rule with empty action lists", () => {
    const issues = lintCurationRules([rule({ actions: { addTags: [], addCollections: [] } })]);
    expect(issues.map((issue) => issue.code)).toContain("empty_actions");
  });

  it("reports an error for a duplicated rule id", () => {
    const issues = lintCurationRules([
      rule({ id: "dup", conditions: { languages: ["Go"] } }),
      rule({ id: "dup", conditions: { languages: ["Rust"] } }),
    ]);
    const duplicates = issues.filter((issue) => issue.code === "duplicate_rule");
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]!.severity).toBe("error");
    expect(duplicates[0]!.ruleId).toBe("dup");
  });

  it("warns about two rules that do exactly the same thing", () => {
    const issues = lintCurationRules([
      rule({ id: "a", conditions: { languages: ["Go"] }, actions: { addTags: ["go"] } }),
      rule({ id: "b", conditions: { languages: ["go"] }, actions: { addTags: ["Go"] } }),
    ]);
    const duplicates = issues.filter((issue) => issue.code === "duplicate_rule");
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]!.severity).toBe("warning");
  });

  it("warns about a single character keyword", () => {
    const issues = lintCurationRules([
      rule({ conditions: { keywordsAny: ["a"] }, actions: { addTags: ["x"] } }),
    ]);
    const broad = issues.filter((issue) => issue.code === "broad_keyword");
    expect(broad).toHaveLength(1);
    expect(broad[0]!.severity).toBe("warning");
    expect(broad[0]!.message).toContain("a");
  });

  it("warns about a generic keyword", () => {
    const issues = lintCurationRules([
      rule({ conditions: { keywordsAny: ["tool"] }, actions: { addTags: ["x"] } }),
    ]);
    expect(issues.filter((issue) => issue.code === "broad_keyword")).toHaveLength(1);
  });

  it("accepts a specific keyword", () => {
    const issues = lintCurationRules([
      rule({ conditions: { keywordsAny: ["kubernetes operator"] }, actions: { addTags: ["x"] } }),
    ]);
    expect(issues.filter((issue) => issue.code === "broad_keyword")).toHaveLength(0);
  });

  it("reports an error when two rules boost and demote the same repositories", () => {
    const issues = lintCurationRules([
      rule({ id: "up", conditions: { languages: ["Go"] }, actions: { priorityDelta: 10 } }),
      rule({ id: "down", conditions: { languages: ["Go"] }, actions: { priorityDelta: -10 } }),
    ]);
    const conflicts = issues.filter((issue) => issue.code === "conflicting_actions");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.severity).toBe("error");
    expect(conflicts[0]!.ruleId).toBe("down");
  });

  it("reports an error when two rules disagree about cleanup", () => {
    const issues = lintCurationRules([
      rule({ id: "keep", conditions: { languages: ["Go"] }, actions: { flagCleanup: true } }),
      rule({ id: "drop", conditions: { languages: ["Go"] }, actions: { flagCleanup: false } }),
    ]);
    expect(issues.filter((issue) => issue.code === "conflicting_actions")).toHaveLength(1);
  });

  it("reports an error when a later rule is shadowed by an earlier stop rule", () => {
    const issues = lintCurationRules([
      rule({
        id: "first",
        stopOnMatch: true,
        conditions: { languages: ["Go"] },
        actions: { addTags: ["go"] },
      }),
      rule({ id: "second", conditions: { languages: ["Go"] }, actions: { addTags: ["golang"] } }),
    ]);
    const conflicts = issues.filter((issue) => issue.code === "conflicting_actions");
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.ruleId).toBe("second");
  });

  it("does not report a conflict between different conditions", () => {
    const issues = lintCurationRules([
      rule({ id: "up", conditions: { languages: ["Go"] }, actions: { priorityDelta: 10 } }),
      rule({ id: "down", conditions: { languages: ["Rust"] }, actions: { priorityDelta: -10 } }),
    ]);
    expect(issues.filter((issue) => issue.code === "conflicting_actions")).toHaveLength(0);
  });

  it("reports a disabled rule as information", () => {
    const issues = lintCurationRules([rule({ enabled: false })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.code).toBe("disabled_rule");
    expect(issues[0]!.severity).toBe("info");
  });

  it("returns nothing for an empty rule list", () => {
    expect(lintCurationRules([])).toEqual([]);
  });

  it("does not modify the rules it inspects", () => {
    const rules = [rule({ id: "a" }), rule({ id: "a" })];
    const snapshot = JSON.stringify(rules);
    lintCurationRules(rules);
    expect(JSON.stringify(rules)).toBe(snapshot);
  });

  it("survives malformed entries", () => {
    const broken = [null, undefined, {}, "nope"] as unknown as CurationRule[];
    const issues = lintCurationRules(broken);
    expect(Array.isArray(issues)).toBe(true);
    expect(issues.every((issue) => typeof issue.ruleId === "string")).toBe(true);
  });

  it("localizes the messages", () => {
    const english = lintCurationRules([rule({ conditions: {} })], "en")[0]!;
    const chinese = lintCurationRules([rule({ conditions: {} })], "zh-TW")[0]!;
    const japanese = lintCurationRules([rule({ conditions: {} })], "ja")[0]!;
    expect(english.message).not.toBe(chinese.message);
    expect(chinese.message).not.toBe(japanese.message);
    expect(chinese.message).toContain("條件");
  });

  it("keeps the issue shape stable", () => {
    const issues: RuleLintIssue[] = lintCurationRules([rule({ conditions: {} })]);
    expect(Object.keys(issues[0]!).sort()).toEqual(["code", "message", "ruleId", "severity"]);
  });
});

describe("mergeRulePackIntoRules", () => {
  it("adds the rules of a pack to an empty list", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "cli-terminal");
    const result = mergeRulePackIntoRules([], "cli-terminal");
    expect(result.addedCount).toBe(pack.rules.length);
    expect(result.skippedDuplicateCount).toBe(0);
    expect(result.nextRules).toHaveLength(pack.rules.length);
  });

  it("is idempotent", () => {
    const first = mergeRulePackIntoRules([], "cli-terminal");
    const second = mergeRulePackIntoRules(first.nextRules, "cli-terminal");
    expect(second.addedCount).toBe(0);
    expect(second.skippedDuplicateCount).toBe(first.addedCount);
    expect(second.nextRules).toHaveLength(first.nextRules.length);
    expect(second.nextRules).toEqual(first.nextRules);
  });

  it("keeps the rules of the user untouched", () => {
    const own = rule({ id: "mine", name: "My rule", conditions: { languages: ["Go"] } });
    const result = mergeRulePackIntoRules([own], "cli-terminal");
    expect(result.nextRules[0]).toBe(own);
    expect(result.nextRules[0]!.name).toBe("My rule");
  });

  it("does not overwrite a rule the user has edited", () => {
    const pack = packById(getBuiltinCurationRulePacks("en"), "cli-terminal");
    const edited = { ...pack.rules[0]!, name: "Renamed by the user" };
    const result = mergeRulePackIntoRules([edited], "cli-terminal");
    expect(result.addedCount).toBe(pack.rules.length - 1);
    expect(result.skippedDuplicateCount).toBe(1);
    expect(result.nextRules[0]!.name).toBe("Renamed by the user");
  });

  it("appends the new rules after the existing ones", () => {
    const own = rule({ id: "mine" });
    const result = mergeRulePackIntoRules([own], "ai-agents-llm");
    expect(result.nextRules[0]!.id).toBe("mine");
    expect(result.nextRules.slice(1).map((entry) => entry.id)).toEqual(
      ruleIdsOf(packById(getBuiltinCurationRulePacks("en"), "ai-agents-llm")),
    );
  });

  it("does not modify the array it was given", () => {
    const own: CurationRule[] = [rule({ id: "mine" })];
    mergeRulePackIntoRules(own, "ai-agents-llm");
    expect(own).toHaveLength(1);
  });

  it("returns the rules unchanged for an unknown pack", () => {
    const own = [rule({ id: "mine" })];
    const result = mergeRulePackIntoRules(own, "does-not-exist");
    expect(result.addedCount).toBe(0);
    expect(result.skippedDuplicateCount).toBe(0);
    expect(result.nextRules).toEqual(own);
  });

  it("localizes the rules it adds", () => {
    const result = mergeRulePackIntoRules([], "ai-agents-llm", "ja");
    const japanese = packById(getBuiltinCurationRulePacks("ja"), "ai-agents-llm");
    expect(result.nextRules[0]!.name).toBe(japanese.rules[0]!.name);
  });

  it("installs every pack without conflicts", () => {
    let rules: CurationRule[] = [];
    for (const packId of BUILTIN_CURATION_RULE_PACK_IDS) {
      const result = mergeRulePackIntoRules(rules, packId);
      expect(result.skippedDuplicateCount).toBe(0);
      rules = result.nextRules;
    }
    expect(rules).toHaveLength(allBuiltinRules().length);
    expect(lintCurationRules(rules)).toEqual([]);
  });

  it("produces rules the engine accepts", () => {
    const rules = mergeRulePackIntoRules([], "python-data-ml").nextRules;
    expect(normalizeCurationRules(rules)).toHaveLength(rules.length);
  });
});
