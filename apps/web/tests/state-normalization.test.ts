import { describe, expect, it } from "vitest";
import type { AsterismState, DiscoveryMetadata, TriageBrief } from "@asterism/core";
import {
  migrateAndNormalizeState,
  validateAndNormalizeImportedState,
} from "../src/store/stateMigrations";

const validBrief: TriageBrief = {
  repo: "a/b",
  oneLiner: "A useful library",
  verdict: "strong_fit",
  highlights: ["Fast", "Small"],
  libraryComparison: "Compared to c/d",
  healthSignal: "Active",
  evidence: [{ source: "readme", label: "README", excerpt: "Usage" }],
  mode: "agent",
  fallbackReason: "llm_output_unparsable",
  generatedAt: "2026-01-01T00:00:00Z",
  model: "test-model",
  stats: { steps: 3, toolCalls: 5, durationMs: 1200, truncatedByBudget: true },
  trace: [
    { step: 1, action: "read", input: { path: "README.md" }, status: "ok", summary: "Read", durationMs: 15 },
  ],
};

const validMeta: DiscoveryMetadata = {
  lastDiscoveryAt: "2026-01-02T00:00:00Z",
  requests: 12,
  cacheHits: 3,
  remaining: 4500,
  degraded: true,
  degradedReason: "rate_limit",
  sourcesUsed: ["two_hop", "repo_overlap"],
  sampledTastemakers: 5,
  sampledRepos: 7,
};

function baseRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 2,
    config: {
      mode: "live",
      me: "tester",
      language: "zh-TW",
      uiLanguage: "zh-TW",
      tastemakers: [],
      excludedPeople: {},
      gems: {
        minStars: 10,
        maxStars: 1000,
        excludeOwnOrgs: true,
        excludePersonal: true,
        personalPatterns: null,
        excludeOwners: [],
      },
      llm: {
        providerPreset: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "openrouter/auto",
        maxTokens: 1024,
        tokenParam: "max_tokens",
        extraJson: "",
      },
      agentBudget: { maxSteps: 6, maxToolCalls: 12, timeoutMs: 60000 },
      lastSyncedAt: null,
    },
    repos: {},
    events: [],
    userOrgs: {},
    summaries: {},
    briefs: {},
    summariesByLang: {},
    briefsByLang: {},
    decisions: {},
    suggestions: [],
    tasteMemory: {
      summary: "",
      preferences: [],
      updatedAt: "2026-01-01T00:00:00Z",
      source: "manual",
    },
    trending: { repoNames: [], updatedAt: null },
    ...overrides,
  };
}

function migrate(raw: Record<string, unknown>): AsterismState {
  return migrateAndNormalizeState(raw as unknown as AsterismState);
}

describe("field-level state normalization", () => {
  it("repairs malformed briefs field by field and keeps valid briefs intact", () => {
    const state = migrate(
      baseRaw({
        briefs: {
          "a/b": validBrief,
          "missing/fields": {},
          "wrong/types": {
            repo: 123,
            oneLiner: 5,
            verdict: "nope",
            highlights: "not-array",
            libraryComparison: 7,
            healthSignal: [],
            evidence: [
              { source: "readme", label: "L", excerpt: "E" },
              { source: "bogus", label: "x", excerpt: "y" },
              { label: 1 },
              null,
            ],
            mode: 42,
            fallbackReason: "weird",
            generatedAt: 99,
            model: {},
            stats: { steps: "x", toolCalls: 2, durationMs: -5, truncatedByBudget: "yes" },
            trace: [
              { step: 1, action: "read", input: { path: "README" }, status: "ok", summary: "done", durationMs: 12 },
              "junk",
              { step: "x", action: 3, input: "bad", status: "weird", summary: null, durationMs: "slow" },
            ],
          },
          "null/brief": null,
          "array/brief": [],
        },
      }),
    );

    expect(state.briefs["a/b"]).toEqual(validBrief);
    expect(state.briefsByLang?.["zh-TW"]?.["a/b"]).toEqual(validBrief);

    const missing = state.briefs["missing/fields"];
    expect(missing).toEqual({
      repo: "missing/fields",
      oneLiner: "",
      verdict: "worth_checking",
      highlights: [],
      libraryComparison: null,
      healthSignal: "",
      evidence: [],
      mode: "heuristic",
      generatedAt: "",
    });

    const wrong = state.briefs["wrong/types"];
    expect(wrong.repo).toBe("wrong/types");
    expect(wrong.oneLiner).toBe("");
    expect(wrong.verdict).toBe("worth_checking");
    expect(wrong.highlights).toEqual([]);
    expect(wrong.libraryComparison).toBeNull();
    expect(wrong.healthSignal).toBe("");
    expect(wrong.evidence).toEqual([{ source: "readme", label: "L", excerpt: "E" }]);
    expect(wrong.mode).toBe("heuristic");
    expect(wrong.generatedAt).toBe("");
    expect(wrong.fallbackReason).toBeUndefined();
    expect(wrong.model).toBeUndefined();
    expect(wrong.stats).toEqual({ steps: 0, toolCalls: 2, durationMs: 0 });
    expect(wrong.trace).toHaveLength(2);
    expect(wrong.trace?.[0]).toEqual({
      step: 1,
      action: "read",
      input: { path: "README" },
      status: "ok",
      summary: "done",
      durationMs: 12,
    });
    expect(wrong.trace?.[1]).toEqual({
      step: 3,
      action: "",
      input: {},
      status: "skipped",
      summary: "",
      durationMs: 0,
    });

    expect(state.briefs["null/brief"]).toBeUndefined();
    expect(state.briefs["array/brief"]).toBeUndefined();
    for (const brief of Object.values(state.briefs)) {
      expect(Array.isArray(brief.highlights)).toBe(true);
      expect(Array.isArray(brief.evidence)).toBe(true);
      expect(["strong_fit", "worth_checking", "caution"]).toContain(brief.verdict);
      expect(["agent", "heuristic"]).toContain(brief.mode);
    }
  });

  it("normalizes briefsByLang entries and drops malformed language maps", () => {
    const state = migrate(
      baseRaw({
        config: {
          ...(baseRaw().config as Record<string, unknown>),
          uiLanguage: "en",
        },
        briefsByLang: {
          en: {
            "valid/repo": validBrief,
            broken: { repo: "broken", highlights: null, evidence: { a: 1 } },
          },
          bad: "not-a-map",
          nil: null,
          arr: [],
        },
      }),
    );

    expect(state.briefsByLang?.en?.["valid/repo"]).toEqual(validBrief);
    expect(state.briefsByLang?.en?.broken).toEqual({
      repo: "broken",
      oneLiner: "",
      verdict: "worth_checking",
      highlights: [],
      libraryComparison: null,
      healthSignal: "",
      evidence: [],
      mode: "heuristic",
      generatedAt: "",
    });
    expect(state.briefsByLang?.bad).toBeUndefined();
    expect(state.briefsByLang?.nil).toBeUndefined();
    expect(state.briefsByLang?.arr).toBeUndefined();
    expect(state.briefs).toEqual(state.briefsByLang?.en);
  });

  it("replaces array/null/non-object containers with safe defaults without throwing", () => {
    const containers: unknown[] = [null, [], "nope", 42, { nope: true }];
    for (const container of containers) {
      const state = migrate(
        baseRaw({
          briefs: container,
          briefsByLang: container,
          discoveryMeta: container,
        }),
      );
      expect(typeof state.briefs).toBe("object");
      expect(Array.isArray(state.briefs)).toBe(false);
      expect(state.briefs).not.toBeNull();
      expect(Array.isArray(state.briefsByLang)).toBe(false);
      if (state.discoveryMeta !== undefined) {
        expect(Array.isArray(state.discoveryMeta.sourcesUsed)).toBe(true);
      }
    }
  });

  it("repairs malformed discoveryMeta and preserves complete discoveryMeta", () => {
    const broken = migrate(
      baseRaw({
        discoveryMeta: {
          lastDiscoveryAt: 123,
          requests: "many",
          cacheHits: -4,
          remaining: "lots",
          degraded: "yes",
          degradedReason: "meltdown",
          sourcesUsed: ["two_hop", "bogus", 3],
          sampledTastemakers: "x",
          sampledRepos: null,
        },
      }),
    );
    expect(broken.discoveryMeta).toEqual({
      lastDiscoveryAt: null,
      requests: 0,
      cacheHits: 0,
      remaining: null,
      degraded: false,
      sourcesUsed: ["two_hop"],
      sampledTastemakers: 0,
      sampledRepos: 0,
    });

    const preserved = migrate(baseRaw({ discoveryMeta: validMeta }));
    expect(preserved.discoveryMeta).toEqual(validMeta);

    const nullReason = migrate(
      baseRaw({ discoveryMeta: { ...validMeta, remaining: null, degradedReason: null } }),
    );
    expect(nullReason.discoveryMeta?.remaining).toBeNull();
    expect(nullReason.discoveryMeta?.degradedReason).toBeNull();

    for (const container of [null, [], "nope", 42]) {
      const state = migrate(baseRaw({ discoveryMeta: container }));
      expect(state.discoveryMeta).toBeUndefined();
    }
  });

  it("raises the old default output limit once and keeps every chosen one", () => {
    const load = (raw: unknown) => migrateAndNormalizeState(raw as AsterismState).config;
    const withLimit = (maxTokens: number) => {
      const raw = baseRaw() as { config: { llm: object } };
      return { ...raw, config: { ...raw.config, llm: { ...raw.config.llm, maxTokens } } };
    };
    const upgraded = load(withLimit(1024));
    expect(upgraded.llm.maxTokens).toBe(4096);
    expect(load(withLimit(2048)).llm.maxTokens).toBe(2048);
    expect(load({ version: 2, config: {} }).llm.maxTokens).toBe(4096);
    // 1024 chosen after the upgrade stays.
    const chosen = { ...upgraded, llm: { ...upgraded.llm, maxTokens: 1024 } };
    expect(load({ ...baseRaw(), config: chosen }).llm.maxTokens).toBe(1024);
  });

  it("normalizes suggestions reasons and invalid uiLanguage without loose casts", () => {
    const state = migrate(
      baseRaw({
        config: {
          ...(baseRaw().config as Record<string, unknown>),
          uiLanguage: "xx-YY",
        },
        suggestions: [
          {
            login: "alice",
            followed: false,
            costar: 0,
            vouched: 1,
            overlap: 2,
            recent: 3,
            score: 4,
            shared: ["a/b"],
            reasons: [
              { kind: "vouched_by", count: 2, logins: ["bob", "carol"], repos: [], summary: "s" },
              { kind: "weird", summary: "bad" },
              "junk",
              { kind: "repo_overlap", count: "many", logins: [1, "x"], summary: 5 },
            ],
          },
        ],
      }),
    );

    expect(state.config.uiLanguage).toBe("zh-TW");
    expect(state.suggestions[0].reasons).toEqual([
      { kind: "vouched_by", count: 2, logins: ["bob", "carol"], repos: [], summary: "s" },
      { kind: "repo_overlap", summary: "", logins: ["x"] },
    ]);
  });
});

describe("strict backup import validation for nested fields", () => {
  it("accepts a valid backup and preserves complete briefs and discoveryMeta", () => {
    const result = validateAndNormalizeImportedState(
      baseRaw({
        briefs: { "a/b": validBrief },
        briefsByLang: { "zh-TW": { "a/b": validBrief } },
        discoveryMeta: validMeta,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.briefs["a/b"]).toEqual(validBrief);
      expect(result.state.briefsByLang?.["zh-TW"]?.["a/b"]).toEqual(validBrief);
      expect(result.state.discoveryMeta).toEqual(validMeta);
    }
  });

  it("accepts missing brief/discoveryMeta fields and fills safe defaults", () => {
    const result = validateAndNormalizeImportedState(
      baseRaw({
        briefs: { "a/b": {} },
        briefsByLang: {},
        discoveryMeta: {},
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.state.briefs["a/b"]).toEqual({
        repo: "a/b",
        oneLiner: "",
        verdict: "worth_checking",
        highlights: [],
        libraryComparison: null,
        healthSignal: "",
        evidence: [],
        mode: "heuristic",
        generatedAt: "",
      });
      expect(result.state.discoveryMeta).toEqual({
        lastDiscoveryAt: null,
        requests: 0,
        cacheHits: 0,
        remaining: null,
        degraded: false,
        sourcesUsed: [],
        sampledTastemakers: 0,
        sampledRepos: 0,
      });
    }
  });

  it("isolates malformed inner briefs, briefsByLang and discoveryMeta fields", () => {
    const badOverrides: Record<string, unknown>[] = [
      { briefs: null },
      { briefs: { "a/b": "not-an-object" } },
      { briefs: { "a/b": { highlights: "not-an-array" } } },
      { briefs: { "a/b": { verdict: "meh" } } },
      { briefs: { "a/b": { evidence: [{ source: "bogus", label: "x", excerpt: "y" }] } } },
      { briefs: { "a/b": { evidence: [{ source: "readme", label: 1, excerpt: "y" }] } } },
      { briefs: { "a/b": { stats: [] } } },
      { briefs: { "a/b": { trace: "nope" } } },
      { briefsByLang: { en: [] } },
      { briefsByLang: { en: null } },
      { briefsByLang: { en: { "a/b": { mode: "magic" } } } },
      { briefsByLang: { en: { "a/b": "not-an-object" } } },
      { discoveryMeta: [] },
      { discoveryMeta: { sourcesUsed: "two_hop" } },
      { discoveryMeta: { sourcesUsed: ["bogus"] } },
      { discoveryMeta: { requests: "many" } },
      { discoveryMeta: { remaining: "lots" } },
      { discoveryMeta: { degraded: "yes" } },
      { discoveryMeta: { degradedReason: "meltdown" } },
    ];
    for (const override of badOverrides) {
      const decisions = { "x/y": { repo: "x/y", decision: "keep", decidedAt: "2026-01-01T00:00:00Z" } };
      const result = validateAndNormalizeImportedState(baseRaw({ decisions, ...override }));
      expect(result.ok && result.state.decisions, JSON.stringify(override)).toEqual(decisions);
      // Whatever survived is well formed: a second pass has nothing left to repair.
      if (result.ok) expect(migrateAndNormalizeState(result.state)).toEqual(result.state);
    }
  });

  it("defaults, keeps and validates the GitHub sync switches", () => {
    const configOf = (config: Record<string, unknown>) =>
      migrateAndNormalizeState({ version: 2, config } as unknown as AsterismState).config;
    expect(configOf({})).toMatchObject({
      syncFollowToGithub: true,
      syncListsToGithub: false,
      autoGistSync: false,
    });
    const chosen = { syncFollowToGithub: false, syncListsToGithub: true, autoGistSync: true };
    const config = {
      ...(baseRaw().config as object), ...chosen, gistSync: { gistId: "abc123def456", writeVerified: true },
    };
    const exported = JSON.parse(JSON.stringify(migrateAndNormalizeState(baseRaw({ config }) as unknown as AsterismState)));
    const imported = validateAndNormalizeImportedState(exported);
    expect(imported.ok).toBe(true);
    if (imported.ok) expect(imported.state.config).toMatchObject(chosen);
    for (const key of Object.keys(chosen)) {
      const bad = { ...exported, config: { ...exported.config, [key]: "yes" } };
      const defaults = { syncFollowToGithub: true, syncListsToGithub: false, autoGistSync: false };
      const damaged = validateAndNormalizeImportedState(bad);
      const expected = { ...chosen, [key]: defaults[key as keyof typeof defaults] };
      expect(damaged.ok && damaged.state.config, key).toMatchObject(expected);
    }
  });

  it("asks for a fresh Auto-sync opt-in when upgrading the old star-sync backup setting", () => {
    const config = { autoGistSync: true, gistSync: { gistId: "abc123def456", lastDirection: "push" } };
    const state = migrateAndNormalizeState(baseRaw({ config }) as unknown as AsterismState);
    expect(state.config).toMatchObject({ ...config, autoGistSync: false });
  });

  it("keeps saved views through an export and import, and cleans malformed ones", () => {
    const at = "2026-12-01T00:00:00.000Z";
    const view = { id: "v1", name: "Rust", query: "lang:rust", pinned: true, createdAt: at, updatedAt: at };
    const load = (raw: Record<string, unknown>) =>
      migrateAndNormalizeState(raw as unknown as AsterismState);
    const stored = load(baseRaw({ savedViews: [view, { ...view, id: "v2" }, { name: "x" }, 7] }));
    expect(stored.savedViews).toEqual([view]);

    const imported = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(stored)));
    expect(imported.ok && imported.state.savedViews).toEqual([view]);
    expect("savedViews" in load(baseRaw())).toBe(false);
    expect(load(baseRaw({ savedViews: "nope" })).savedViews).toBeUndefined();
    const damaged = validateAndNormalizeImportedState(baseRaw({ savedViews: "nope" }));
    expect(damaged.ok && damaged.state.config.me).toBe("tester");
  });

  it("normalizes the desktop global shortcut", () => {
    const withShortcut = (desktopGlobalShortcut: unknown) =>
      baseRaw({ config: { ...(baseRaw().config as object), desktopGlobalShortcut } });
    const read = (value: unknown) =>
      migrateAndNormalizeState(withShortcut(value) as unknown as AsterismState).config
        .desktopGlobalShortcut;
    expect(read(" CommandOrControl+Shift+A ")).toBe("CommandOrControl+Shift+A");
    expect(read("ctrl + alt + Space")).toBe("ctrl + alt + Space");
    expect(read(null)).toBeNull();
    expect(read("")).toBeNull();
    for (const bad of [7, "A", "Ctrl+<b>", "Ctrl++A", `Ctrl+${"A+".repeat(40)}A`]) {
      expect(read(bad), String(bad)).toBeUndefined();
    }
    const imported = validateAndNormalizeImportedState(withShortcut("Alt+Shift+A"));
    expect(imported.ok && imported.state.config.desktopGlobalShortcut).toBe("Alt+Shift+A");
    const damaged = validateAndNormalizeImportedState(withShortcut(7));
    expect(damaged.ok && "desktopGlobalShortcut" in damaged.state.config).toBe(false);
    expect(damaged.ok).toBe(true);
  });
});
