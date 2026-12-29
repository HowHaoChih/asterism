import { describe, expect, it } from "vitest";
import {
  buildHeuristicTasteMemory,
  type AsterismState,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type TriageBrief,
} from "@asterism/core";
import { createDemoState, getDemoTrendingSeed } from "@asterism/core/demo";
import { getStarterPack } from "../src/store/starterPacks";
import type { LocalBridgeState, LocalLlmProfile } from "../src/adapters/bridge";
import {
  hasMatchingLocalEnvKey,
  pickBestLocalLlmConfig,
  profileToLlmConfig,
} from "../src/store/localLlm";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import {
  addPreference,
  addTastemakerState,
  appendUndoEntry,
  applyConfigUpdate,
  applyDecision,
  applyDecisionNote,
  applyDecisionNoteEdit,
  applyFollowConfig,
  applyLegacyFollowImport,
  applyLocalLlmProfile,
  applyRestoreDecision,
  applyStarterPackState,
  applySyncResult,
  applyFollowingImportState,
  applyUiLanguage,
  applyUndoDecision,
  classifyImportedJson,
  clearDemoDataIfSeeded,
  dismissSuggestionState,
  isDemoSeedState,
  normalizeTastemakerLogin,
  removePreference,
  removeRepoFromUndoStack,
  removeTastemakerState,
  restoreExcludedPersonState,
  takeUndoEntry,
  togglePreference,
  updateTastemakerWeightState,
  type DecisionUndoEntry,
} from "../src/store/stateTransitions";

function demo(): AsterismState {
  return createDemoState();
}

function repo(fullName: string): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 10,
    topics: [],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-01-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function profile(overrides: Partial<LocalLlmProfile> = {}): LocalLlmProfile {
  return {
    name: "openai-main",
    protocol: "openai-responses",
    providerPreset: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-test",
    apiKeyEnv: "OPENAI_API_KEY",
    hasEnvKey: true,
    ...overrides,
  };
}

function bridge(overrides: Partial<LocalBridgeState> = {}): LocalBridgeState {
  return {
    checked: true,
    available: true,
    detectedEnvVars: [],
    hasGithubToken: false,
    followConfig: null,
    ollamaModels: [],
    ...overrides,
  };
}

describe("migrateAndNormalizeState", () => {
  it("keeps a known security policy and leaves anything else unknown", () => {
    const answers = { yes: true, no: false, none: undefined, nil: null, text: "true", one: 1, list: [] };
    const saved = Object.fromEntries(
      Object.entries(answers).map(([name, hasSecurityPolicy]) => [
        `x/${name}`,
        { ...repo(`x/${name}`), hasSecurityPolicy } as Repo,
      ]),
    );
    const { repos } = migrateAndNormalizeState({ ...demo(), repos: saved });
    expect(Object.keys(repos)).toHaveLength(7);
    expect(repos["x/yes"].hasSecurityPolicy).toBe(true);
    expect(repos["x/no"].hasSecurityPolicy).toBe(false);
    for (const name of ["none", "nil", "text", "one", "list"]) {
      expect(repos[`x/${name}`]).not.toHaveProperty("hasSecurityPolicy");
    }
  });

  it("migrates legacy single-language summaries and briefs and normalizes defaults", () => {
    const base = demo();
    const brief: TriageBrief = {
      repo: "a/b",
      oneLiner: "one",
      verdict: "worth_checking",
      highlights: [],
      libraryComparison: null,
      healthSignal: "ok",
      evidence: [],
      mode: "heuristic",
      generatedAt: "2026-01-01T00:00:00Z",
    };
    const raw = {
      ...base,
      config: {
        ...base.config,
        mode: "live",
        language: "en-US",
        uiLanguage: undefined,
        gems: { ...base.config.gems, excludeCuratedLists: undefined, excludeImpractical: undefined },
      },
      summaries: { "a/b": "legacy summary" },
      summariesByLang: undefined,
      briefs: { "a/b": brief },
      briefsByLang: undefined,
      trending: undefined,
    } as unknown as AsterismState;

    const next = migrateAndNormalizeState(raw);
    expect(next.config.language).toBe("zh-TW");
    expect(next.config.uiLanguage).toBe("zh-TW");
    expect(next.config.gems.excludeCuratedLists).toBe(true);
    expect(next.config.gems.excludeImpractical).toBe(true);
    expect(next.summariesByLang?.["zh-TW"]).toEqual({ "a/b": "legacy summary" });
    expect(next.briefsByLang?.["zh-TW"]).toEqual({ "a/b": brief });
    expect(next.summaries).toEqual({ "a/b": "legacy summary" });
    expect(next.briefs).toEqual({ "a/b": brief });
    expect(next.trending).toEqual({ repoNames: [], updatedAt: null });
  });

  it("self-heals demo snapshots missing the trending seed without losing user repos", () => {
    const base = demo();
    const seed = getDemoTrendingSeed();
    const raw = {
      ...base,
      repos: { ...base.repos, "my/custom": repo("my/custom") },
      summaries: { "my/custom": "custom summary" },
      summariesByLang: {},
      briefsByLang: {},
      trending: { repoNames: [], updatedAt: null },
    } as AsterismState;

    const next = migrateAndNormalizeState(raw, { demoTrendingSeed: seed });
    expect(next.trending?.repoNames).toEqual(seed.trending.repoNames);
    expect(next.repos["my/custom"]).toBeDefined();
    expect(Object.keys(next.repos)).toEqual(expect.arrayContaining(Object.keys(seed.repos)));
    expect(next.summariesByLang?.["zh-TW"]?.["my/custom"]).toBe("custom summary");
    expect(next.summariesByLang?.en).toEqual(seed.summariesEn);
  });

  it("rebuilds demo taste memory when curated-list exclusion preference is legacy or mentions awesome", () => {
    const base = demo();
    const raw = {
      ...base,
      config: {
        ...base.config,
        gems: { ...base.config.gems, excludeCuratedLists: undefined },
      },
      tasteMemory: {
        ...base.tasteMemory,
        summary: "I like awesome-lists",
      },
    } as unknown as AsterismState;

    const next = migrateAndNormalizeState(raw);
    const meLower = raw.config.me.toLowerCase();
    const myRepoNames = raw.events
      .filter((ev) => meLower && ev.login.toLowerCase() === meLower)
      .map((ev) => ev.repo);
    const expected = buildHeuristicTasteMemory({
      myRepoNames,
      repos: raw.repos,
      decisions: raw.decisions,
      existing: raw.tasteMemory,
      language: "zh-TW",
      excludeCuratedLists: true,
    });
    expect({ ...next.tasteMemory, updatedAt: "" }).toEqual({ ...expected, updatedAt: "" });
    expect(next.tasteMemory.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("selects the active language maps for summaries and briefs", () => {
    const base = demo();
    const raw: AsterismState = {
      ...base,
      config: { ...base.config, uiLanguage: "en" },
      summariesByLang: { "zh-TW": { a: "zh" }, en: { a: "en" } },
      briefsByLang: { en: {} },
    };
    const next = migrateAndNormalizeState(raw);
    expect(next.summaries).toEqual({ a: "en" });
    expect(next.briefs).toEqual({});
  });
});

describe("decision and sync transitions", () => {
  it("records keep/skip decisions, preserves prior note/tags, and trims reasons", () => {
    const s0 = demo();
    const s1 = applyDecision(s0, "a/b", "keep", "  good  ", "2026-01-01T00:00:00.000Z");
    expect(s1.decisions["a/b"]).toEqual({
      repo: "a/b",
      decision: "keep",
      decidedAt: "2026-01-01T00:00:00.000Z",
      reason: "good",
      note: undefined,
      tags: undefined,
      actionId: expect.any(String),
    });
    expect(s0.decisions["a/b"]).toBeUndefined();

    const s2 = applyDecisionNote(s1, "a/b", "my note", ["tag1"]);
    const s3 = applyDecision(s2, "a/b", "skip", "   ", "2026-02-01T00:00:00.000Z");
    expect(s3.decisions["a/b"]).toMatchObject({
      decision: "skip",
      reason: "good",
      note: "my note",
      tags: ["tag1"],
    });
  });

  it("ignores note updates for unknown repos and undo removes decisions", () => {
    const s0 = demo();
    expect(applyDecisionNote(s0, "unknown/repo", "n", ["t"])).toBe(s0);
    const s1 = applyDecision(s0, "a/b", "skip");
    const s2 = applyUndoDecision(s1, "a/b");
    expect(s2.decisions["a/b"]).toBeUndefined();
    expect(s1.decisions["a/b"]).toBeDefined();
  });

  it("keeps the note of a repo without a decision as an annotation until it is decided", () => {
    const s0 = demo();
    const repo = Object.keys(s0.repos).find((name) => !s0.decisions[name])!;
    const s1 = applyDecisionNote(
      { ...s0, decisionAnnotations: { [repo.toUpperCase()]: { note: "old" } } },
      repo,
      "try it",
      ["infra"],
    );
    expect(s1.decisions).toBe(s0.decisions);
    expect(s1.decisionAnnotations).toEqual({ [repo]: { note: "try it", tags: ["infra"] } });

    const kept = applyDecision(s1, repo, "keep");
    expect(kept.decisions[repo]).toMatchObject({ note: "try it", tags: ["infra"] });
    expect(kept.decisionAnnotations).toBeUndefined();

    expect(applyDecisionNote(s1, repo, " ", []).decisionAnnotations).toBeUndefined();
  });

  it("saves only the changed note fields of an annotation, and refuses one changed meanwhile", () => {
    const base = demo();
    const repo = Object.keys(base.repos).find((name) => !base.decisions[name])!;
    const state = {
      ...base,
      decisionAnnotations: { [repo.toUpperCase()]: { note: "synced", tags: ["a"] } },
    };
    const tags = { from: ["a"], to: ["a", "b"] };
    expect(applyDecisionNoteEdit(state, repo, { tags })!.decisionAnnotations).toEqual({
      [repo]: { note: "synced", tags: ["a", "b"] },
    });
    const note = { from: "old", to: "mine" };
    expect(applyDecisionNoteEdit(state, repo, { note, tags })).toBeNull();
    // Nothing to do: the same text was saved elsewhere, or only spaces differ.
    expect(applyDecisionNoteEdit(state, repo, { note: { from: "old", to: "synced " } })).toBe(state);
    expect(applyDecisionNoteEdit(state, repo, {})).toBe(state);
  });

  it("merges sync results into live mode with new events, repos, orgs and timestamp", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      config: { ...base.config, mode: "demo", lastSyncedAt: null },
      events: [],
      repos: {},
      userOrgs: {},
    };
    const newEvents: StarEvent[] = [
      { login: "alice", repo: "x/y", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: 5 },
    ];
    const s1 = applySyncResult(
      s0,
      { newEvents, updatedRepos: { "x/y": repo("x/y") }, userOrgs: { alice: ["org"] } },
      "2026-03-01T00:00:00.000Z",
    );
    expect(s1.config.mode).toBe("live");
    expect(s1.config.lastSyncedAt).toBe("2026-03-01T00:00:00.000Z");
    expect(s1.events).toEqual(newEvents);
    expect(s1.repos["x/y"]).toBeDefined();
    expect(s1.userOrgs).toEqual({ alice: ["org"] });
    expect(s0.config.mode).toBe("demo");
    expect(s0.events).toEqual([]);
  });
});

describe("language and config transitions", () => {
  it("switches summary maps when config language changes", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      config: { ...base.config, language: "zh-TW", uiLanguage: "zh-TW" },
      summariesByLang: { "zh-TW": { a: "zh" }, en: { a: "en" } },
      briefsByLang: { "zh-TW": { a: {} as TriageBrief }, en: {} },
      summaries: { a: "zh" },
      briefs: { a: {} as TriageBrief },
    };
    // Not a SupportedLocale on purpose: a raw browser tag must be normalized.
    const rawLocale: string = "en-US";
    const s1 = applyConfigUpdate(s0, (cfg) => ({ ...cfg, uiLanguage: rawLocale as SupportedLocale }));
    expect(s1.config.language).toBe("en");
    expect(s1.config.uiLanguage).toBe("en");
    expect(s1.summaries).toEqual({ a: "en" });
    expect(s1.briefs).toEqual({});

    const s2 = applyConfigUpdate(s1, (cfg) => ({ ...cfg, me: "someone" }));
    expect(s2.summaries).toEqual({ a: "en" });
    expect(s2.config.me).toBe("someone");
  });

  it("applyUiLanguage normalizes, sets both languages and swaps the active maps", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      summariesByLang: { en: { a: "en" }, "zh-TW": { a: "zh" } },
      briefsByLang: { en: {} },
      summaries: { a: "zh" },
    };
    const s1 = applyUiLanguage(s0, "en-US");
    expect(s1.config.uiLanguage).toBe("en");
    expect(s1.config.language).toBe("en");
    expect(s1.summaries).toEqual({ a: "en" });
    expect(s1.briefs).toEqual({});
  });
});

describe("local bridge config application", () => {
  it("applies follow config: switches to live, merges gems/tastemakers, and picks default profile", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      config: { ...base.config, mode: "demo", me: "demo-explorer", language: "zh-TW" },
      summariesByLang: { "zh-TW": { a: "zh" }, en: { a: "en" } },
      briefsByLang: { en: {} },
    };
    const fc = {
      me: "tester",
      language: "en",
      tastemakers: [{ login: "alice", note: "n", weight: 2 }],
      excluded: { "spam-user": "noisy" },
      gems: { minStars: 50, maxStars: 500, excludeOwnOrgs: false },
      llmProfiles: {
        other: profile({ name: "other", model: "other-model", hasEnvKey: false }),
        main: profile({ name: "main", model: "main-model", hasEnvKey: true, extra: { a: 1 } }),
      },
      defaultLlmProfile: "main",
    };
    const s1 = applyFollowConfig(s0, fc);
    expect(s1.config.mode).toBe("live");
    expect(s1.config.me).toBe("tester");
    expect(s1.config.language).toBe("zh-TW");
    expect(s1.config.tastemakers).toEqual(fc.tastemakers);
    expect(s1.config.excludedPeople).toEqual({ "spam-user": "noisy" });
    expect(s1.config.gems).toMatchObject({
      minStars: 50,
      maxStars: 500,
      excludeOwnOrgs: false,
      excludePersonal: s0.config.gems.excludePersonal,
      excludeCuratedLists: s0.config.gems.excludeCuratedLists,
    });
    expect(s1.config.llm).toEqual({
      providerPreset: "openai",
      protocol: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
      model: "main-model",
      apiKeyEnv: "OPENAI_API_KEY",
      maxTokens: 4096,
      tokenParam: "max_tokens",
      extraJson: '{"a":1}',
    });
    expect(s1.summaries).toEqual({ a: "zh" });
  });

  it("falls back to first profile when default is absent and keeps current llm when no profiles exist", () => {
    const s0 = demo();
    const fc = {
      me: "",
      tastemakers: [],
      excluded: {},
      llmProfiles: { first: profile({ name: "first", model: "first-model" }) },
      defaultLlmProfile: null,
    };
    const s1 = applyFollowConfig(s0, fc);
    expect(s1.config.llm.model).toBe("first-model");
    expect(s1.config.me).toBe(""); // demo-explorer placeholder cleared
    // Demo -> live clears demo-origin tastemakers unless explicitly kept.
    expect(s1.config.tastemakers).toEqual([]);
    const kept = applyFollowConfig(s0, fc, { keepDemoTastemakers: true });
    expect(kept.config.tastemakers).toEqual(s0.config.tastemakers);

    const s2 = applyFollowConfig(s0, {
      me: "",
      tastemakers: [],
      excluded: {},
      llmProfiles: {},
      defaultLlmProfile: null,
    });
    expect(s2.config.llm).toEqual(s0.config.llm);
  });

  it("applyLocalLlmProfile swaps the LLM config", () => {
    const s0 = demo();
    const s1 = applyLocalLlmProfile(s0, profile({ model: "switched", providerPreset: "custom", protocol: "openai-chat", baseUrl: "https://x.test/v1" }));
    expect(s1.config.llm).toMatchObject({ model: "switched", providerPreset: "custom", baseUrl: "https://x.test/v1" });
  });
});

describe("local LLM selection helpers", () => {
  it("profileToLlmConfig applies defaults and serializes extra", () => {
    const p = profile({ maxTokens: undefined, tokenParam: undefined, extra: { b: 2 }, apiKeyEnv: undefined });
    expect(profileToLlmConfig(p)).toEqual({
      providerPreset: "openai",
      protocol: "openai-responses",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-test",
      apiKeyEnv: undefined,
      maxTokens: 4096,
      tokenParam: "max_tokens",
      extraJson: '{"b":2}',
    });
  });

  it("pickBestLocalLlmConfig returns null when bridge is unavailable or nothing is detected", () => {
    expect(pickBestLocalLlmConfig(bridge({ available: false }))).toBeNull();
    expect(pickBestLocalLlmConfig(bridge())).toBeNull();
  });

  it("pickBestLocalLlmConfig prefers follow config profiles with env keys", () => {
    const state = bridge({
      followConfig: {
        me: "tester",
        tastemakers: [],
        excluded: {},
        llmProfiles: {
          cold: profile({ name: "cold", model: "cold-model", hasEnvKey: false }),
          ready: profile({ name: "ready", model: "ready-model", hasEnvKey: true }),
        },
        defaultLlmProfile: "cold",
      },
      detectedEnvVars: ["OPENAI_API_KEY"],
    });
    expect(pickBestLocalLlmConfig(state)?.model).toBe("ready-model");

    const defaultReady = bridge({
      followConfig: {
        me: "tester",
        tastemakers: [],
        excluded: {},
        llmProfiles: {
          first: profile({ name: "first", model: "first-model", hasEnvKey: true }),
          main: profile({ name: "main", model: "main-model", hasEnvKey: true }),
        },
        defaultLlmProfile: "main",
      },
    });
    expect(pickBestLocalLlmConfig(defaultReady)?.model).toBe("main-model");
  });

  it("pickBestLocalLlmConfig falls back to detected env priority then ollama", () => {
    const fromEnv = pickBestLocalLlmConfig(
      bridge({ detectedEnvVars: ["OPENAI_API_KEY", "GEMINI_API_KEY"] }),
    );
    expect(fromEnv?.providerPreset).toBe("gemini");
    expect(fromEnv?.apiKeyEnv).toBe("GEMINI_API_KEY");

    const fromOllama = pickBestLocalLlmConfig(bridge({ ollamaModels: ["qwen3:8b", "llama3"] }));
    expect(fromOllama).toMatchObject({
      providerPreset: "ollama",
      protocol: "ollama",
      model: "qwen3:8b",
      apiKeyEnv: "",
    });
  });

  it("hasMatchingLocalEnvKey checks explicit keys, aliases, presets, and ollama exclusion", () => {
    const llm = demo().config.llm; // openrouter preset with OPENROUTER_API_KEY
    expect(hasMatchingLocalEnvKey(llm, bridge({ available: false, detectedEnvVars: ["OPENROUTER_API_KEY"] }))).toBe(false);
    expect(hasMatchingLocalEnvKey(llm, bridge({ detectedEnvVars: [] }))).toBe(false);
    expect(hasMatchingLocalEnvKey(llm, bridge({ detectedEnvVars: ["OPENROUTER_API_KEY"] }))).toBe(true);
    expect(hasMatchingLocalEnvKey({ ...llm, apiKeyEnv: "GEMINI_API_KEY" }, bridge({ detectedEnvVars: ["GOOGLE_API_KEY"] }))).toBe(true);
    expect(hasMatchingLocalEnvKey({ ...llm, apiKeyEnv: "MY_CUSTOM_KEY" }, bridge({ detectedEnvVars: ["ASTERISM_LLM_API_KEY"] }))).toBe(true);
    expect(hasMatchingLocalEnvKey({ ...llm, apiKeyEnv: "MY_CUSTOM_KEY" }, bridge({ detectedEnvVars: ["OPENAI_API_KEY"] }))).toBe(false);
    expect(
      hasMatchingLocalEnvKey(
        { ...llm, providerPreset: "ollama", protocol: "ollama", baseUrl: "http://127.0.0.1:11434" },
        bridge({ detectedEnvVars: ["OPENROUTER_API_KEY"] }),
      ),
    ).toBe(false);
  });
});

describe("taste memory and tastemaker transitions", () => {
  it("adds, toggles, and removes preferences", () => {
    const s0 = demo();
    const s1 = addPreference(
      s0,
      { label: "Prefer Rust", kind: "prefer", keywords: ["rust"] },
      "manual-1",
      "2026-01-01T00:00:00.000Z",
    );
    expect(s1.tasteMemory.source).toBe("manual");
    expect(s1.tasteMemory.updatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(s1.tasteMemory.preferences[0]).toEqual({
      id: "manual-1",
      label: "Prefer Rust",
      kind: "prefer",
      keywords: ["rust"],
      origin: "manual",
      enabled: true,
    });

    const s2 = togglePreference(s1, "manual-1");
    expect(s2.tasteMemory.preferences[0].enabled).toBe(false);

    const s3 = removePreference(s2, "manual-1");
    expect(s3.tasteMemory.preferences.some((p) => p.id === "manual-1")).toBe(false);
  });

  it("normalizes GitHub logins from URLs/handles and rejects invalid input", () => {
    expect(normalizeTastemakerLogin("  https://github.com/octocat/repo  ")).toBe("octocat");
    expect(normalizeTastemakerLogin("https://www.github.com/@octo-cat")).toBe("octo-cat");
    expect(normalizeTastemakerLogin("@octo-cat")).toBe("octo-cat");
    expect(addTastemakerState(demo(), "not valid login!").status).toBe("invalid");
    expect(addTastemakerState(demo(), "https://gitlab.com/foo").status).toBe("invalid");
  });

  it("adds tastemakers, removes matching excluded people/suggestions, and dedupes case-insensitively", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      config: {
        ...base.config,
        tastemakers: [{ login: "Existing", note: "", weight: 1 }],
        excludedPeople: { "New-Person": "Dismissed", other: "Dismissed" },
      },
      suggestions: [
        { login: "new-person", followed: false, costar: 0, vouched: 0, overlap: 0, recent: 0, score: 1, shared: [] },
        { login: "keep-me", followed: false, costar: 0, vouched: 0, overlap: 0, recent: 0, score: 1, shared: [] },
      ],
    };

    const result = addTastemakerState(s0, "@new-person", "  friend  ", 2);
    expect(result.status).toBe("added");
    if (result.status !== "added") return;
    expect(result.login).toBe("new-person");
    expect(result.state.config.tastemakers).toEqual([
      { login: "Existing", note: "", weight: 1 },
      { login: "new-person", note: "friend", weight: 2 },
    ]);
    expect(result.state.config.excludedPeople).toEqual({ other: "Dismissed" });
    expect(result.state.suggestions.map((s) => s.login)).toEqual(["keep-me"]);

    const dup = addTastemakerState(result.state, "existing");
    expect(dup.status).toBe("exists");

    const removed = removeTastemakerState(result.state, "new-person");
    expect(removed.config.tastemakers.map((t) => t.login)).toEqual(["Existing"]);

    const weighted = updateTastemakerWeightState(result.state, "Existing", 3.5);
    expect(weighted.config.tastemakers[0].weight).toBe(3.5);
  });

  it("dismisses suggestions and restores excluded people", () => {
    const base = demo();
    const s0: AsterismState = {
      ...base,
      config: { ...base.config, excludedPeople: {} },
      suggestions: [
        { login: "Spammer", followed: false, costar: 0, vouched: 0, overlap: 0, recent: 0, score: 1, shared: [] },
      ],
    };
    const s1 = dismissSuggestionState(s0, "spammer", "noisy");
    expect(s1.config.excludedPeople.spammer).toBe("noisy");
    expect(s1.suggestions).toEqual([]);
    const s2 = restoreExcludedPersonState(s1, "spammer");
    expect(s2.config.excludedPeople).toEqual({});
  });
});

describe("import/export transitions", () => {
  it("classifies v2 backups, legacy follow.json, and invalid payloads", () => {
    const demoState = demo();
    const backup = classifyImportedJson(JSON.stringify({ ...demoState, config: { ...demoState.config, uiLanguage: "en-US" } }));
    expect(backup.kind).toBe("backup");
    if (backup.kind === "backup") {
      expect(backup.state.config.uiLanguage).toBe("en");
    }

    const legacy = classifyImportedJson(JSON.stringify({ me: "tester", tastemakers: [] }));
    expect(legacy.kind).toBe("legacy");

    expect(classifyImportedJson(JSON.stringify({ hello: "world" })).kind).toBe("invalid");
    expect(classifyImportedJson(JSON.stringify(null)).kind).toBe("invalid");
    const malformed = classifyImportedJson("{not json");
    expect(malformed.kind).toBe("invalid");
    if (malformed.kind === "invalid") expect(malformed.error).toMatch(/JSON/i);
  });

  it("imports legacy follow.json config including llm profiles, excluded people and language", () => {
    const base = demo();
    const prev: AsterismState = {
      ...base,
      config: { ...base.config, mode: "demo", language: "zh-TW" },
      summariesByLang: { "zh-TW": { a: "zh" }, en: { a: "en" } },
      briefsByLang: { en: {} },
    };
    const parsed = {
      me: "tester",
      language: "en",
      tastemakers: [
        { login: "alice", note: "great", weight: 2 },
        { login: "bob" },
        { note: "missing login" },
      ],
      excluded: { spammer: "noisy" },
      llm: {
        default: "main",
        profiles: {
          other: { base_url: "https://api.deepseek.com", model: "deepseek-chat" },
          main: {
            base_url: "https://api.openai.com/v1",
            model: "gpt-custom",
            api_key_env: "OPENAI_API_KEY",
            max_tokens: 2048,
            token_param: "max_completion_tokens",
            extra: { temperature: 0 },
          },
        },
      },
    };
    const s1 = applyLegacyFollowImport(prev, parsed as never);
    expect(s1.config.mode).toBe("live");
    expect(s1.config.me).toBe("tester");
    expect(s1.config.language).toBe(prev.config.language);
    expect(s1.config.tastemakers).toEqual([
      { login: "alice", note: "great", weight: 2 },
      { login: "bob", note: "", weight: 1 },
    ]);
    expect(s1.config.excludedPeople).toEqual({ spammer: "noisy" });
    expect(s1.config.llm).toEqual({
      providerPreset: "openai",
      protocol: "openai-chat",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-custom",
      apiKeyEnv: "OPENAI_API_KEY",
      maxTokens: 2048,
      tokenParam: "max_completion_tokens",
      extraJson: '{"temperature":0}',
    });
    expect(s1.summaries).toEqual({ a: "zh" });
    expect(s1.briefs).toEqual({});
  });

  it("keeps existing llm/config fields when legacy follow.json omits them", () => {
    const prev = demo();
    const s1 = applyLegacyFollowImport(prev, { tastemakers: [] });
    expect(s1.config.llm).toEqual(prev.config.llm);
    // The demo account login must not survive a demo-session import.
    expect(s1.config.me).toBe("");
    expect(s1.config.language).toBe(prev.config.language);
    expect(s1.config.excludedPeople).toEqual(prev.config.excludedPeople);
  });
});

describe("demo-to-live cleanup, dedupe & sync diff", () => {
  it("remembers the parent of a fork that the star list came back without", () => {
    const sync = (state: AsterismState, patch: Partial<Repo>) =>
      applySyncResult(state, {
        newEvents: [],
        updatedRepos: { "x/y": { ...repo("x/y"), ...patch } },
        userOrgs: {},
      });
    const known = sync(demo(), { isFork: true, parentFullName: "up/y" });
    expect(sync(known, { isFork: true }).repos["x/y"].parentFullName).toBe("up/y");
    expect(sync(known, { isFork: false }).repos["x/y"].parentFullName).toBeUndefined();
  });

  it("keeps the last known security policy until GitHub answers again", () => {
    const sync = (state: AsterismState, name: string, patch: Partial<Repo> = {}) =>
      applySyncResult(state, {
        newEvents: [],
        updatedRepos: { [name]: { ...repo(name), ...patch } },
        userOrgs: {},
      });
    expect(sync(demo(), "x/y").repos["x/y"]).not.toHaveProperty("hasSecurityPolicy");
    for (const hasSecurityPolicy of [true, false]) {
      const known = sync(demo(), "x/y", { hasSecurityPolicy });
      // The same repository in another casing, from a star list without the field.
      const later = sync(known, "X/Y");
      expect(later.repos["x/y"].hasSecurityPolicy).toBe(hasSecurityPolicy);
      const changed = sync(later, "x/y", { hasSecurityPolicy: !hasSecurityPolicy });
      expect(changed.repos["x/y"].hasSecurityPolicy).toBe(!hasSecurityPolicy);
    }
  });

  it("clears demo-origin data when staying in demo syncs into live mode", () => {
    const base = demo();
    expect(base.events.length).toBeGreaterThan(0);
    expect(Object.keys(base.repos).length).toBeGreaterThan(0);
    expect(Object.keys(base.decisions).length).toBeGreaterThan(0);
    const result = applySyncResult(
      base,
      {
        newEvents: [
          {
            login: "alice",
            repo: "x/y",
            starredAt: "2026-02-01T00:00:00Z",
            starsWhenSeen: 5,
          },
          {
            login: "ALICE",
            repo: "X/Y",
            starredAt: "2026-02-02T00:00:00Z",
            starsWhenSeen: 6,
          },
        ],
        updatedRepos: { "x/y": repo("x/y") },
        userOrgs: { alice: ["org"] },
      },
      "2026-03-01T00:00:00.000Z",
    );

    expect(result.config.mode).toBe("live");
    expect(result.config.tastemakers).toEqual([]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].starredAt).toBe("2026-02-02T00:00:00Z");
    expect(Object.keys(result.repos)).toEqual(["x/y"]);
    expect(result.decisions).toEqual({});
    expect(result.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(result.suggestions).toEqual([]);
    expect(result.newRepoKeys).toEqual(["x/y"]);
    expect(result.newSignalRepos).toEqual(["x/y"]);
    expect(result.syncDiffSummary).toEqual({
      newStars: 1,
      newSignals: 1,
      newRepos: 1,
      newConsensus: 0,
      newGems: 0,
    });
  });

  it("clears demo data once mode was flipped to live before the first real flow", () => {
    const migrated = migrateAndNormalizeState(createDemoState());
    expect(migrated.demoSeed).toBe(true);
    // Simulate Settings/GitHubSection storing a real login while mode turns live.
    const flipped = applyConfigUpdate(migrated, (cfg) => ({
      ...cfg,
      me: "real-user",
      mode: "live",
    }));
    expect(flipped.config.mode).toBe("live");
    expect(flipped.demoSeed).toBe(false);
    expect(flipped.events).toEqual([]);
    expect(flipped.repos).toEqual({});
    expect(flipped.decisions).toEqual({});
    expect(flipped.suggestions).toEqual([]);
    expect(flipped.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(flipped.config.tastemakers).toEqual([]);
    expect(flipped.config.me).toBe("real-user");
  });

  it("still clears demo data when a live-flagged seeded state reaches sync or pack flows", () => {
    const seededLive: AsterismState = {
      ...migrateAndNormalizeState(createDemoState()),
      config: {
        ...createDemoState().config,
        mode: "live",
        me: "real-user",
      },
      demoSeed: true,
      newRepoKeys: ["demo/repo"],
      newSignalRepos: ["demo/repo"],
    };
    const cleaned = clearDemoDataIfSeeded(seededLive);
    expect(cleaned.demoSeed).toBe(false);
    expect(cleaned.events).toEqual([]);
    expect(cleaned.newSignalRepos).toEqual([]);
    expect(isDemoSeedState(seededLive)).toBe(true);

    const synced = applySyncResult(seededLive, {
      newEvents: [
        { login: "real-user", repo: "x/y", starredAt: "2026-02-01T00:00:00Z", starsWhenSeen: 5 },
      ],
      updatedRepos: { "x/y": repo("x/y") },
      userOrgs: {},
    });
    expect(synced.demoSeed).toBe(false);
    expect(synced.events).toHaveLength(1);
    expect(Object.keys(synced.repos)).toEqual(["x/y"]);
    expect(synced.config.tastemakers).toEqual([]);
  });

  it("derives demoSeed for legacy persisted data: demo mode or leftover demo events", () => {
    expect(migrateAndNormalizeState(createDemoState()).demoSeed).toBe(true);
    const legacyBuggy = {
      ...createDemoState(),
      config: { ...createDemoState().config, mode: "live" as const, me: "real-user" },
    };
    const migrated = migrateAndNormalizeState(legacyBuggy);
    // A legacy live state that still carries the demo snapshot is cleaned row by
    // row during migration, so no demo residue is left behind.
    expect(migrated.demoSeed).toBe(false);
    expect(migrated.events).toEqual([]);
    expect(migrated.decisions).toEqual({});
    expect(migrated.config.tastemakers).toEqual([]);

    const live = migrateAndNormalizeState({
      ...createDemoState(),
      config: {
        ...createDemoState().config,
        mode: "live" as const,
        me: "real-user",
        tastemakers: [],
      },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    });
    expect(live.demoSeed).toBe(false);
  });

  it("keeps demo tastemakers and their events only when explicitly requested", () => {
    const base = demo();
    const result = applySyncResult(
      base,
      {
        newEvents: [],
        updatedRepos: {},
        userOrgs: {},
      },
      "2026-03-01T00:00:00.000Z",
      { keepDemoTastemakers: true },
    );
    // Retained tastemakers keep their events (and referenced repos).
    expect(result.events.length).toBeGreaterThan(0);
    expect(Object.keys(result.repos).length).toBeGreaterThan(0);
    expect(result.decisions).toEqual({});
    expect(result.config.tastemakers).toEqual(base.config.tastemakers);
  });

  it("dedupes events case-insensitively against existing events and reports zero new stars", () => {
    const base = demo();
    const live: AsterismState = {
      ...base,
      config: { ...base.config, mode: "live", me: "me", tastemakers: [] },
      events: [
        {
          login: "alice",
          repo: "x/y",
          starredAt: "2026-01-01T00:00:00Z",
          starsWhenSeen: 1,
        },
      ],
      repos: { "x/y": repo("x/y") },
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };
    const next = applySyncResult(
      live,
      {
        newEvents: [
          {
            login: "ALICE",
            repo: "X/Y",
            starredAt: "2026-01-05T00:00:00Z",
            starsWhenSeen: 2,
          },
        ],
        updatedRepos: { "x/y": repo("x/y") },
        userOrgs: {},
      },
      "2026-03-01T00:00:00.000Z",
    );
    expect(next.events).toHaveLength(1);
    expect(next.events[0].starredAt).toBe("2026-01-05T00:00:00Z");
    expect(next.newRepoKeys).toEqual([]);
    expect(next.syncDiffSummary?.newStars).toBe(0);
    expect(next.syncDiffSummary?.newRepos).toBe(0);
  });

  it("merges repos case-insensitively so a differently cased repo does not duplicate", () => {
    const base = demo();
    const live: AsterismState = {
      ...base,
      config: { ...base.config, mode: "live", me: "me", tastemakers: [] },
      events: [
        {
          login: "Alice",
          repo: "Acme/Widget",
          starredAt: "2026-01-01T00:00:00Z",
          starsWhenSeen: 1,
        },
      ],
      repos: { "Acme/Widget": repo("Acme/Widget") },
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };
    const next = applySyncResult(
      live,
      {
        newEvents: [
          {
            login: "alice",
            repo: "acme/widget",
            starredAt: "2026-01-05T00:00:00Z",
            starsWhenSeen: 2,
          },
        ],
        updatedRepos: { "acme/widget": repo("acme/widget") },
        userOrgs: {},
      },
      "2026-03-01T00:00:00.000Z",
    );

    // One repo entry, one event: login and repo casing must not fork the records.
    expect(Object.keys(next.repos)).toEqual(["Acme/Widget"]);
    expect(next.repos["Acme/Widget"].fullName).toBe("Acme/Widget");
    expect(next.events).toHaveLength(1);
    expect(next.events[0].repo).toBe("Acme/Widget");
    expect(next.events[0].starredAt).toBe("2026-01-05T00:00:00Z");
    // The star already existed under a differently cased login, so it is not a new star.
    expect(next.syncDiffSummary?.newStars).toBe(0);
    expect(next.syncDiffSummary?.newRepos).toBe(0);
  });

  it("computes new consensus and gem signal counts introduced by a sync", () => {
    const base = demo();
    const live: AsterismState = {
      ...base,
      config: {
        ...base.config,
        mode: "live",
        me: "me",
        tastemakers: [
          { login: "tm-one", note: "", weight: 1 },
          { login: "tm-two", note: "", weight: 1 },
        ],
        gems: { ...base.config.gems, minStars: 10, maxStars: 1000 },
      },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };
    const next = applySyncResult(
      live,
      {
        newEvents: [
          {
            login: "tm-one",
            repo: "acme/consensus",
            starredAt: "2026-02-20T00:00:00Z",
            starsWhenSeen: 50,
          },
          {
            login: "tm-two",
            repo: "acme/consensus",
            starredAt: "2026-02-21T00:00:00Z",
            starsWhenSeen: 50,
          },
          {
            login: "tm-one",
            repo: "acme/widget",
            starredAt: "2026-02-22T00:00:00Z",
            starsWhenSeen: 50,
          },
        ],
        updatedRepos: {
          "acme/consensus": repo("acme/consensus"),
          "acme/widget": repo("acme/widget"),
        },
        userOrgs: {},
      },
      "2026-03-01T00:00:00.000Z",
    );
    expect(next.syncDiffSummary).toEqual({
      newStars: 3,
      newSignals: 2,
      newRepos: 2,
      newConsensus: 1,
      newGems: 1,
    });
    expect(next.newRepoKeys?.sort()).toEqual(["acme/consensus", "acme/widget"]);
    expect(next.newSignalRepos?.sort()).toEqual(["acme/consensus", "acme/widget"]);
  });

  it("tracks new signal repos from new star events even for repos already in the catalog", () => {
    const base = demo();
    const live: AsterismState = {
      ...base,
      config: { ...base.config, mode: "live", me: "me", tastemakers: [] },
      events: [
        {
          login: "tm-one",
          repo: "acme/existing",
          starredAt: "2026-01-01T00:00:00Z",
          starsWhenSeen: 1,
        },
      ],
      repos: { "acme/existing": repo("acme/existing") },
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };
    const next = applySyncResult(
      live,
      {
        newEvents: [
          {
            login: "tm-two",
            repo: "acme/existing",
            starredAt: "2026-02-01T00:00:00Z",
            starsWhenSeen: 2,
          },
        ],
        updatedRepos: { "acme/existing": repo("acme/existing") },
        userOrgs: {},
      },
      "2026-03-01T00:00:00.000Z",
    );
    // The repo metadata is not new, but the star event is.
    expect(next.newRepoKeys).toEqual([]);
    expect(next.newSignalRepos).toEqual(["acme/existing"]);
    expect(next.syncDiffSummary).toMatchObject({ newRepos: 0, newSignals: 1, newStars: 1 });
  });

  it("clears stale NEW markers after starter pack or following import", () => {
    const live: AsterismState = {
      ...demo(),
      config: {
        ...demo().config,
        mode: "live",
        me: "me",
        tastemakers: [],
        excludedPeople: {},
      },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
      newRepoKeys: ["old/repo"],
      newSignalRepos: ["old/repo"],
      syncDiffSummary: { newStars: 1, newSignals: 1, newRepos: 1, newConsensus: 0, newGems: 0 },
    };
    const packState = applyStarterPackState(live, getStarterPack("ai-infra")!, "en");
    expect(packState.newRepoKeys).toEqual([]);
    expect(packState.newSignalRepos).toEqual([]);
    expect(packState.syncDiffSummary).toBeNull();

    const followed = applyFollowingImportState(live, "me", ["dev-1"]);
    expect(followed.newRepoKeys).toEqual([]);
    expect(followed.newSignalRepos).toEqual([]);
    expect(followed.syncDiffSummary).toBeNull();
  });

  it("applyFollowConfig clears demo-origin data when switching to live", () => {
    const base = demo();
    const next = applyFollowConfig(base, {
      me: "tester",
      tastemakers: [{ login: "alice", note: "n", weight: 1 }],
      excluded: {},
      llmProfiles: {},
      defaultLlmProfile: null,
    });
    expect(next.config.mode).toBe("live");
    expect(next.events).toEqual([]);
    expect(next.repos).toEqual({});
    expect(next.decisions).toEqual({});
    expect(next.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(next.suggestions).toEqual([]);
    expect(next.config.tastemakers.map((tm) => tm.login)).toEqual(["alice"]);
  });
});

describe("undo stack helpers", () => {
  it("restores prior decisions and removes newly created decisions", () => {
    const s0 = demo();
    const s1 = applyDecision(s0, "a/b", "keep", "good", "2026-01-01T00:00:00Z");
    const s2 = applyDecision(s1, "a/b", "skip", "changed", "2026-02-01T00:00:00Z");
    const restored = applyRestoreDecision(s2, "a/b", s1.decisions["a/b"]);
    expect(restored.decisions["a/b"]).toEqual(s1.decisions["a/b"]);
    const removed = applyRestoreDecision(s1, "a/b", null);
    expect(removed.decisions["a/b"]).toBeUndefined();
  });

  it("keeps at most 20 undo entries and drops the oldest first", () => {
    let stack: DecisionUndoEntry[] = [];
    for (let i = 0; i < 25; i++) {
      stack = appendUndoEntry(stack, {
        repo: `repo/${i}`,
        previous: null,
        at: `2026-01-01T00:00:${String(i).padStart(2, "0")}Z`,
      });
    }
    expect(stack).toHaveLength(20);
    expect(stack[0].repo).toBe("repo/5");
    expect(stack[stack.length - 1].repo).toBe("repo/24");
  });

  it("removes all entries for a repo so later Z cannot resurrect a removed decision", () => {
    const s0 = demo();
    const keepDecision = applyDecision(s0, "a/b", "keep", undefined, "2026-01-01T00:00:00Z").decisions[
      "a/b"
    ];
    let stack: DecisionUndoEntry[] = [];
    stack = appendUndoEntry(stack, {
      repo: "a/b",
      previous: null,
      at: "2026-01-01T00:00:00Z",
      applied: keepDecision,
    });
    stack = appendUndoEntry(stack, {
      repo: "a/b",
      previous: keepDecision,
      at: "2026-01-01T00:00:01Z",
      applied: applyDecision(s0, "a/b", "keep", undefined, "2026-01-01T00:00:01Z").decisions["a/b"],
    });
    const cDecision = applyDecision(s0, "c/d", "skip", undefined, "2026-01-01T00:00:02Z")
      .decisions["c/d"];
    stack = appendUndoEntry(stack, {
      repo: "c/d",
      previous: null,
      at: "2026-01-01T00:00:02Z",
      applied: cDecision,
    });

    // Simulates undoDecision("a/b"): the decision is gone and stack entries too.
    const stateWithCD: AsterismState = { ...s0, decisions: { "c/d": cDecision } };
    const afterUndo = applyUndoDecision(stateWithCD, "a/b");
    const syncedStack = removeRepoFromUndoStack(stack, "a/b");
    expect(syncedStack.map((e) => e.repo)).toEqual(["c/d"]);

    const result = takeUndoEntry(syncedStack, afterUndo.decisions);
    expect(result.entry?.repo).toBe("c/d");
    expect(result.stack).toEqual([]);
  });

  it("skips stale undo entries that no longer match the current decision", () => {
    const s0 = demo();
    const firstSkip = applyDecision(s0, "a/b", "skip", undefined, "2026-01-01T00:00:00Z").decisions[
      "a/b"
    ];
    const secondKeep = applyDecision(s0, "a/b", "keep", undefined, "2026-01-01T00:00:01Z")
      .decisions["a/b"];
    const stack: DecisionUndoEntry[] = [
      { repo: "a/b", previous: null, at: "2026-01-01T00:00:00Z", applied: firstSkip },
      { repo: "a/b", previous: firstSkip, at: "2026-01-01T00:00:01Z", applied: secondKeep },
    ];
    // The user removed the decision (e.g. Library 移除) so both entries are stale.
    const result = takeUndoEntry(stack, {});
    expect(result.entry).toBeNull();
    expect(result.stack).toEqual([]);

    // Re-deciding differently makes the old entry stale, but another repo's entry stays usable.
    const other = applyDecision(s0, "c/d", "keep", undefined, "2026-01-01T00:00:02Z").decisions[
      "c/d"
    ];
    const mixed: DecisionUndoEntry[] = [
      { repo: "a/b", previous: null, at: "2026-01-01T00:00:00Z", applied: firstSkip },
      { repo: "c/d", previous: null, at: "2026-01-01T00:00:02Z", applied: other },
    ];
    const current = applyDecision(s0, "a/b", "keep", undefined, "2026-01-02T00:00:00Z").decisions;
    const taken = takeUndoEntry(mixed, { ...current, "c/d": other });
    expect(taken.entry?.repo).toBe("c/d");
    // The stale a/b entry remains below; a later Z skips it instead of restoring.
    expect(taken.stack.map((e) => e.repo)).toEqual(["a/b"]);
    const again = takeUndoEntry(taken.stack, { ...current, "c/d": other });
    expect(again.entry).toBeNull();
    expect(again.stack).toEqual([]);
  });
});
