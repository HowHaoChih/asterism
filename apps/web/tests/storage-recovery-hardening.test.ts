import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_CURATION_RULES,
  MAX_SAVED_VIEWS,
  MAX_SYNC_QUEUE_ITEMS,
  type AppConfig,
  type AsterismState,
  type Decision,
  type Repo,
  type StarCollection,
  type SuggestedPerson,
  type SyncQueueItem,
  type Tastemaker,
  type TriageBrief,
} from "@asterism/core";
import {
  BrowserStoragePort,
  isQuotaExceededError,
  LS_FALLBACK_KEY,
  unwrapStoredState,
} from "../src/adapters/browser";
import type { StarSyncConfig, StarSyncState } from "../src/store/githubStarSync";
import { MAX_STORED_HISTORY_REPOS } from "../src/store/starHistory";
import {
  compactStateForQuota,
  MAX_IMPORT_BYTES,
  migrateAndNormalizeState,
  QUOTA_HISTORY_POINTS,
  QUOTA_MAX_EVENTS,
  validateAndNormalizeImportedState,
} from "../src/store/stateMigrations";
import { classifyImportedJson } from "../src/store/stateTransitions";

const AT = "2026-06-01T08:00:00.000Z";
const LATER = "2026-06-02T08:00:00.000Z";
const ME = "curator";
const day = (offset: number) => new Date(Date.UTC(2026, 0, 1 + offset)).toISOString();
const range = <T>(count: number, make: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i));
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/* The `Required<...>` types make this file stop compiling when the schema gains a field that the
 * fixture, and so the round trip, does not cover. */

const FALLBACK_REASONS = [
  "output_truncated",
  "budget_exhausted",
  "model_unavailable",
  "llm_output_unparsable",
  "network_error",
  "agent_error",
] as const;

/** `fallbackDetail` is deliberately not kept across reloads. */
function makeBrief(repo: string, i: number, lang: string): Required<Omit<TriageBrief, "fallbackDetail">> {
  return {
    repo,
    oneLiner: `[${lang}] ${repo} in one line`,
    verdict: (["strong_fit", "worth_checking", "caution"] as const)[i % 3],
    highlights: [`h-${i}`, "small"],
    libraryComparison: i % 2 ? `like o/r${i - 1}` : null,
    healthSignal: "active",
    evidence: [{ source: "readme", label: "README", excerpt: `usage ${i}` }],
    mode: i % 2 ? "agent" : "heuristic",
    fallbackReason: FALLBACK_REASONS[i % FALLBACK_REASONS.length],
    generatedAt: AT,
    model: "test-model",
    stats: { steps: 2, toolCalls: 3, durationMs: 40, truncatedByBudget: i % 2 === 0 },
    trace: [{ step: 1, action: "read", input: { path: "README.md", deep: { n: [i] } }, status: "ok", summary: "s", durationMs: 4 }],
    repoKind: "software",
    whyTrending: "a release",
    communityBuzz: ["issue 1"],
  };
}

function makeState(count: number): Required<StarSyncState> {
  const names = range(count, (i) => `owner${i % 97}/repo-${i}`);
  const byRepo = <T>(make: (name: string, i: number) => T, list = names): Record<string, T> =>
    Object.fromEntries(list.map((name, i) => [name, make(name, i)]));
  const briefsByLang = { "zh-TW": byRepo((n, i) => makeBrief(n, i, "zh-TW")), en: byRepo((n, i) => makeBrief(n, i, "en")) };
  const summariesByLang = { "zh-TW": byRepo((n) => `摘要 ${n} 🌟`), en: byRepo((n) => `summary ${n}`), ja: byRepo((n) => `要約 ${n}`) };
  const tastemakers: Required<Tastemaker>[] = range(60, (i) => ({
    login: `Maker${i}`,
    note: `note ${i}`,
    weight: 1 + i / 10,
    displayName: `Maker ${i}`,
    avatarUrl: `https://avatars.example/${i}`,
    bio: "bio",
  }));
  const config: Required<AppConfig> & Required<StarSyncConfig> = {
    mode: "live",
    me: ME,
    language: "zh-TW",
    uiLanguage: "zh-TW",
    tastemakers,
    excludedPeople: { someone: "too noisy" },
    excludedTastemakers: ["dismissed-a", "dismissed-b"],
    gems: {
      minStars: 5,
      maxStars: 900,
      excludeOwnOrgs: false,
      excludePersonal: false,
      excludeCuratedLists: false,
      excludeImpractical: false,
      personalPatterns: ["dotfiles"],
      excludeOwners: ["bigcorp"],
    },
    llm: {
      providerPreset: "custom",
      protocol: "openai-chat",
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "local",
      apiKeyEnv: "MY_KEY",
      maxTokens: 2048,
      tokenParam: "max_completion_tokens",
      extraJson: '{"a":1}',
    },
    agentBudget: { maxSteps: 7, maxToolCalls: 4, timeoutMs: 9000, defaultsRevision: 3 },
    lastSyncedAt: AT,
    gistSync: { gistId: "0123456789abcdef0123456789abcdef", lastSyncedAt: AT, lastDirection: "push", writeVerified: true },
    syncKeepToGithub: false,
    syncFollowToGithub: false,
    syncListsToGithub: true,
    autoGistSync: true,
    desktopGlobalShortcut: "Alt+Shift+A",
  };
  const suggestion: Required<SuggestedPerson> = {
    login: "new-person",
    followed: false,
    costar: 1,
    vouched: 2,
    overlap: 3,
    recent: 4,
    recent90dStars: null,
    score: 5.5,
    shared: [names[0]],
    avatarUrl: "https://avatars.example/p",
    name: "New",
    bio: "b",
    vouchedBy: ["Maker1"],
    sources: ["two_hop"],
    reasons: [{ kind: "vouched_by", count: 1, logins: ["Maker1"], repos: [names[0]], summary: "s" }],
    updatedAt: AT,
  };
  return {
    version: 2,
    config,
    repos: byRepo(
      (fullName, i): Required<Repo> => ({
        fullName,
        description: `description ${i}`,
        language: "Rust",
        stars: i,
        topics: ["cli"],
        createdAt: AT,
        pushedAt: LATER,
        archived: i % 11 === 0,
        htmlUrl: `https://github.com/${fullName}`,
        license: "MIT",
        homepage: "https://example.com/tool",
        forks: 12,
        openIssues: 3,
        isFork: true,
        parentFullName: "upstream/tool",
        hasSecurityPolicy: i % 2 === 0,
      }),
    ),
    events: names.map((repo, i) => ({
      login: i % 5 === 0 ? ME : `Maker${i % 60}`,
      repo,
      starredAt: day(i % 150),
      starsWhenSeen: i % 3 ? i : null,
    })),
    userOrgs: { Maker1: ["org-a"], curator: [] },
    summaries: summariesByLang["zh-TW"],
    briefs: briefsByLang["zh-TW"],
    summariesByLang,
    briefsByLang,
    decisions: byRepo(
      (repo, i): Required<Decision> => ({
        repo,
        decision: i % 4 ? "keep" : "skip",
        decidedAt: AT,
        reasonCode: "heavy",
        reason: `my own words ${i}`,
        note: `筆記 ${i}\nsecond line`,
        tags: ["tag", `t${i % 9}`],
        actionId: `act-${i}`,
      }),
    ),
    decisionAnnotations: { "undone/repo": { note: "kept note", tags: ["kept"] } },
    starCollections: range(
      40,
      (i): Required<StarCollection> => ({
        id: `col-${i}`,
        name: `List ${i}`,
        icon: "star",
        color: "#abc",
        createdAt: AT,
        updatedAt: LATER,
        repoFullNames: names.filter((_, n) => n % 40 === i),
      }),
    ),
    exploreCaptures: ["o/queued-1", "o/queued-2"],
    savedViews: range(MAX_SAVED_VIEWS, (i) => ({
      id: `view-${i}`,
      name: `View ${i}`,
      query: `lang:rust tag:t${i}`,
      icon: "eye",
      pinned: true,
      createdAt: AT,
      updatedAt: LATER,
    })),
    curationRules: range(MAX_CURATION_RULES, (i) => ({
      id: `custom-${i}`,
      name: `Rule ${i}`,
      enabled: i % 2 === 0,
      conditions: { languages: ["Rust"], minStars: i },
      actions: { addTags: [`t${i}`], addCollections: [`List ${i}`] },
    })),
    repoUsageStatus: byRepo(() => "using" as const),
    repoUsageStatusUpdatedAt: byRepo(() => AT),
    releaseRadar: {
      items: [
        {
          fullName: names[0],
          tagName: "v2.0.0",
          name: "Two",
          publishedAt: AT,
          url: `https://github.com/${names[0]}/releases/tag/v2.0.0`,
          isPrerelease: false,
          previousTag: "v1.0.0",
          impact: "major",
          isMajorVersion: true,
          hasBreakingChanges: true,
          excerpt: "x",
          isNewSinceLastCheck: true,
        },
      ],
      seen: { [names[0]]: { lastSeenTag: "v2.0.0", previousTag: "v1.0.0", checkedAt: AT, fullName: names[0], releases: [{ tagName: "v2.0.0-rc.1", publishedAt: AT, prerelease: true }, { tagName: "v2.0.0", publishedAt: AT }] } },
      lastCheckedAt: AT,
    },
    starHistory: byRepo(
      (_, i) => range(30, (d) => ({ d: day(d).slice(0, 10), s: i + d })),
      names.slice(0, MAX_STORED_HISTORY_REPOS),
    ),
    suggestions: [suggestion],
    lastDiscoveryAt: AT,
    discoveryMeta: {
      lastDiscoveryAt: AT,
      requests: 3,
      cacheHits: 1,
      remaining: 10,
      degraded: true,
      degradedReason: "rate_limit",
      sourcesUsed: ["two_hop"],
      sampledTastemakers: 2,
      sampledRepos: 4,
    },
    tasteMemory: {
      summary: "likes small tools",
      preferences: [{ id: "p", label: "CLI", kind: "prefer", keywords: ["cli"], enabled: false, origin: "manual" }],
      updatedAt: AT,
      source: "manual",
    },
    trending: { repoNames: [names[0]], updatedAt: AT },
    demoSeed: false,
    newRepoKeys: [names[0]],
    newSignalRepos: [names[1]],
    syncQueue: {
      items: range(
        Math.min(count, MAX_SYNC_QUEUE_ITEMS),
        (i): Required<SyncQueueItem> => ({
          id: `sq-${i}`,
          kind: "star_repo",
          target: names[i],
          enqueuedAt: AT,
          attempts: i % 5,
          nextRetryAt: LATER,
          lastError: "offline",
          status: i % 7 ? "pending" : "dead_letter",
        }),
      ),
      updatedAt: AT,
    },
    syncDiffSummary: { newStars: 1, newSignals: 2, newRepos: 3, newConsensus: 4, newGems: 5 },
    starSyncStatus: { [names[0]]: "synced", [names[1]]: "rate_limit" },
  };
}

/** Everything only the user can produce. */
const USER_SECTIONS = [
  "config",
  "repos",
  "decisions",
  "decisionAnnotations",
  "starCollections",
  "savedViews",
  "curationRules",
  "repoUsageStatus",
  "repoUsageStatusUpdatedAt",
  "syncQueue",
  "tasteMemory",
] as const;

function expectUserDataIntact(actual: AsterismState | null, expected: AsterismState) {
  expect(actual).not.toBeNull();
  for (const key of USER_SECTIONS) expect(actual![key], key).toEqual(expected[key]);
  const own = (state: AsterismState) => state.events.filter((e) => e.login === ME);
  expect(own(actual!)).toEqual(own(expected));
}

function load(raw: unknown): AsterismState {
  const result = validateAndNormalizeImportedState(raw);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

describe("5,000-star backup round trip", () => {
  let original: Required<StarSyncState>;
  let restored: AsterismState;
  let text: string;

  beforeAll(() => {
    original = makeState(5000);
    text = JSON.stringify(original, null, 2); // exactly what the app exports
    const started = performance.now();
    const result = classifyImportedJson(text);
    const ms = performance.now() - started;
    if (result.kind !== "backup") throw new Error(JSON.stringify(result));
    restored = result.state;
    const mb = (new TextEncoder().encode(text).byteLength / 1048576).toFixed(1);
    console.info(`[5k round trip] backup ${mb} MB, import ${ms.toFixed(0)} ms`);
  });

  it("restores every section of the schema", () => {
    expect(Object.keys(restored).sort()).toEqual(Object.keys(original).sort());
  });

  it("restores every field without any difference", () => {
    for (const key of Object.keys(original) as Array<keyof AsterismState>) {
      expect(restored[key], key).toEqual(original[key]);
    }
  });

  it("is stable over a second export and import", () => {
    expect(JSON.stringify(load(copy(restored)))).toBe(JSON.stringify(restored));
  });

  it("is larger than the former 5 MB limit and within the current one", () => {
    expect(text.length).toBeGreaterThan(5 * 1024 * 1024);
    expect(new TextEncoder().encode(text).byteLength).toBeLessThan(MAX_IMPORT_BYTES);
  });

  it("compacts to about half the size without losing user data", () => {
    const started = performance.now();
    const compacted = compactStateForQuota(restored);
    const ms = performance.now() - started;
    const before = JSON.stringify(restored).length;
    const after = JSON.stringify(compacted).length;
    console.info(`[5k compaction] ${before} -> ${after} chars (-${(100 - (after / before) * 100).toFixed(1)}%), ${ms.toFixed(0)} ms`);
    // Repository metadata is never cut, so every new field of a repo shifts the ratio a little.
    expect(after).toBeLessThan(before * 0.52);
    expectUserDataIntact(compacted, restored);
  });
});

describe("prototype pollution", () => {
  const UNSAFE = ["__proto__", "constructor", "prototype"];
  const PAYLOAD = {
    polluted: true,
    repo: undefined as string | undefined,
    decision: "keep",
    decidedAt: AT,
    note: "n",
    lastSeenTag: "v1",
  };
  /** Built from text: only JSON.parse creates `__proto__` as an ordinary own key. */
  const hostileMap = (good: string, bad: unknown) =>
    JSON.parse(`{${UNSAFE.map((k) => `${JSON.stringify(k)}:${JSON.stringify(bad)}`).join(",")},"a/b":${good}}`) as unknown;

  const base = { version: 2, config: { mode: "live", me: ME } };

  afterEach(() => {
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getOwnPropertyNames(Object.prototype)).not.toContain("polluted");
    expect(Object.getPrototypeOf(Object.prototype)).toBeNull();
  });

  function expectClean(map: unknown) {
    expect(Object.getPrototypeOf(map)).toBe(Object.prototype);
    expect(Object.keys(map as object)).toEqual(["a/b"]);
    expect((map as Record<string, unknown>).polluted).toBeUndefined();
  }

  const MAPS: Array<[keyof StarSyncState, string, unknown]> = [
    ["repos", '{"fullName":"a/b"}', PAYLOAD],
    ["decisions", '{"decision":"keep"}', PAYLOAD],
    ["decisionAnnotations", '{"note":"n"}', PAYLOAD],
    ["userOrgs", '["org"]', ["polluted"]],
    ["repoUsageStatus", '"using"', "using"],
    ["repoUsageStatusUpdatedAt", JSON.stringify(AT), AT],
    ["starHistory", '[{"d":"2026-01-01","s":1}]', [{ d: "2026-01-01", s: 1 }]],
    ["starSyncStatus", '"synced"', "synced"],
  ];
  it.each(MAPS)("filters unsafe keys from %s", (section, good, bad) => {
    expectClean((load({ ...base, [section]: hostileMap(good, bad) }) as StarSyncState)[section]);
  });

  it.each([
    ["summaries", "summariesByLang", '"text"', "polluted"],
    ["briefs", "briefsByLang", '{"repo":"a/b"}', PAYLOAD],
  ] as const)("filters unsafe repos and languages from %s and %s", (flat, byLang, good, bad) => {
    const map = hostileMap(good, bad);
    const fromFlat = load({ ...base, [flat]: map });
    expectClean(fromFlat[flat]);
    const langs = JSON.parse(`{"__proto__":{"polluted":true},"constructor":{},"zh-TW":${JSON.stringify(map)}}`) as unknown;
    const state = load({ ...base, [byLang]: langs });
    expect(Object.keys(state[byLang]!)).toEqual(["zh-TW"]);
    expect(Object.getPrototypeOf(state[byLang])).toBe(Object.prototype);
    expectClean(state[byLang]!["zh-TW"]);
  });

  it("filters release history, excluded people and unsafe keys at the top level", () => {
    const raw = JSON.parse(
      `{"__proto__":{"polluted":true,"decisions":{}},"version":2,"config":{"__proto__":{"polluted":true},"me":"x","excludedPeople":{"__proto__":"p","constructor":"c","bob":"noisy"}},"releaseRadar":{"seen":{"__proto__":{"lastSeenTag":"v"},"a/b":"v1"}}}`,
    ) as unknown;
    const state = load(raw);
    expect(Object.keys(state.config.excludedPeople)).toEqual(["bob"]);
    expectClean(state.releaseRadar!.seen);
    expect(Object.getPrototypeOf(state)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(state.config)).toBe(Object.prototype);
  });

  it("rejects unsafe names given inside a record, not only as its key", () => {
    for (const name of [...UNSAFE, " __proto__ "]) {
      const state = load({
        ...base,
        repos: { "x/y": { fullName: name, polluted: true }, "a/b": {} },
        decisions: { "x/y": { repo: name, decision: "keep" }, "a/b": { decision: "keep" } },
        events: [{ login: "z", repo: name }, { login: "z", repo: "a/b" }],
      });
      expectClean(state.repos);
      expectClean(state.decisions);
      expect(state.events.map((e) => e.repo)).toEqual(["a/b"]);
    }
  });

  it("keeps collections and views whose id is unsafe, under a new id", () => {
    const state = load({
      ...base,
      starCollections: [{ id: "__proto__", name: "Mine", repoFullNames: ["a/b"] }],
      savedViews: [{ id: "constructor", name: "View", query: "lang:rust" }],
    });
    expect(state.starCollections).toMatchObject([{ name: "Mine", repoFullNames: ["a/b"] }]);
    expect(state.savedViews).toMatchObject([{ name: "View", query: "lang:rust" }]);
    expect(UNSAFE).not.toContain(state.starCollections![0].id);
    expect(UNSAFE).not.toContain(state.savedViews![0].id);
  });

  it("cleans free-form trace input at any depth and survives extreme nesting", () => {
    const trace = (input: string) =>
      load(
        JSON.parse(
          `{"version":2,"briefs":{"a/b":{"trace":[{"input":${input}}]}}}`,
        ) as unknown,
      ).briefs["a/b"].trace![0].input;
    expect(JSON.stringify(trace('{"ok":[{"__proto__":{"polluted":true},"n":1}],"constructor":1}'))).toBe(
      '{"ok":[{"n":1}]}',
    );
    const deep = trace(`{"d":${"[".repeat(50_000)}${"]".repeat(50_000)}}`);
    expect(() => JSON.stringify(deep)).not.toThrow();
  });
});

describe("damaged data is isolated", () => {
  it("drops broken records and keeps every valid neighbour", () => {
    const good = makeState(20);
    const raw = copy(good) as unknown as Record<string, Record<string, unknown> & unknown[]>;
    for (const key of ["repos", "decisions", "decisionAnnotations", "userOrgs", "starHistory", "repoUsageStatus"]) {
      Object.assign(raw[key], { "bad/null": null, "bad/number": 7, "bad/text": "x" });
    }
    for (const key of ["events", "starCollections", "savedViews", "curationRules", "suggestions"]) raw[key].push(null, 7, "x", [], {});
    (raw.syncQueue.items as unknown[]).push(null, { kind: "rm -rf" }, { kind: "star_repo" });
    (raw.config.tastemakers as unknown[]).push(null, {}, { login: 5 });
    (raw.briefs as Record<string, unknown>)["bad/null"] = null;
    (raw.briefsByLang["zh-TW"] as Record<string, unknown>)["bad/null"] = null;
    (raw.summaries as Record<string, unknown>)["bad/null"] = null;
    expect(load(raw)).toEqual(good);
  });

  it("replaces NaN and Infinity, including overflowing JSON numbers", () => {
    const raw = JSON.parse(
      '{"version":2,"config":{"tastemakers":[{"login":"a","weight":1e999}],"gems":{"minStars":-1e999},"agentBudget":{"maxSteps":1e999}},"repos":{"a/b":{"stars":1e999},"c/d":{"stars":3}},"events":[{"login":"a","repo":"a/b","starsWhenSeen":1e999}],"starHistory":{"a/b":[{"d":"2026-01-01","s":1e999},{"d":"2026-01-02","s":4}]}}',
    ) as { repos: Record<string, { stars: number }> };
    raw.repos["e/f"] = { stars: Number.NaN };
    const state = load(raw);
    expect(state.repos["a/b"].stars).toBe(0);
    expect(state.repos["c/d"].stars).toBe(3);
    expect(state.repos["e/f"].stars).toBe(0);
    expect(state.config.tastemakers).toEqual([{ login: "a", note: "", weight: 1 }]);
    expect(state.config.gems.minStars).toBe(10);
    expect(Number.isFinite(state.config.agentBudget.maxSteps)).toBe(true);
    expect(state.events[0].starsWhenSeen).toBeNull();
    expect(state.starHistory!["a/b"]).toEqual([{ d: "2026-01-02", s: 4 }]);
  });

  it("restores the other sections when any single one has the wrong type", () => {
    const good = makeState(5);
    for (const section of Object.keys(good).filter((key) => key !== "version")) {
      for (const damage of [null, 42, "text", [], { x: 1 }]) {
        const state = load({ ...copy(good), [section]: damage });
        for (const key of ["repos", "decisions", "starCollections", "savedViews", "syncQueue"] as const) {
          if (key !== section) expect(state[key], `${section} -> ${key}`).toEqual(good[key]);
        }
      }
    }
  });

  it("defaults an unsafe LLM address instead of refusing the backup", () => {
    const state = load({ version: 2, config: { me: "x", llm: { baseUrl: "javascript:alert(1)" } } });
    expect(state.config.me).toBe("x");
    expect(state.config.llm.baseUrl).toBe("https://openrouter.ai/api/v1");
  });

  it("still refuses a file that is no backup or has no readable section", () => {
    for (const raw of [null, [], "x", {}, { version: 1 }, { version: 2, repos: [], decisions: "x" }]) {
      expect(validateAndNormalizeImportedState(raw).ok).toBe(false);
    }
  });
});

describe("compactStateForQuota", () => {
  const state = makeState(60);
  state.events = [
    ...range(QUOTA_MAX_EVENTS + 500, (i) => ({ login: "Maker1", repo: `e/r${i}`, starredAt: day(i), starsWhenSeen: 1 })),
    ...range(300, (i) => ({ login: ME.toUpperCase(), repo: `mine/r${i}`, starredAt: day(-900 - i), starsWhenSeen: 1 })),
  ];
  const untouched = JSON.stringify(state);

  it("level 1 cuts only duplicate and other-language caches, and a reload restores the duplicates", () => {
    const next = compactStateForQuota(state, 1);
    const reloaded = migrateAndNormalizeState(copy(next));
    expect(reloaded.briefs).toEqual(state.briefs);
    expect(reloaded.summaries).toEqual(state.summaries);
    expect(next.briefsByLang).toEqual({ "zh-TW": state.briefsByLang["zh-TW"] });
    expect(next.summariesByLang).toEqual({ "zh-TW": state.summariesByLang["zh-TW"] });
    expect(next.starHistory).toBe(state.starHistory);
    expect(next.events).toBe(state.events);
  });

  it("level 2 also keeps only the 10 newest history points", () => {
    const next = compactStateForQuota(state, 2);
    for (const [repo, points] of Object.entries(next.starHistory!)) {
      expect(points).toEqual(state.starHistory[repo].slice(-QUOTA_HISTORY_POINTS));
    }
    expect(Object.keys(next.starHistory!)).toEqual(Object.keys(state.starHistory));
    expect(next.events).toBe(state.events);
  });

  it("level 3 drops the oldest events of others and none of the user's own older stars", () => {
    const next = compactStateForQuota(state);
    const others = next.events.filter((e) => e.login === "Maker1");
    expect(others.map((e) => e.repo)).toEqual(range(QUOTA_MAX_EVENTS, (i) => `e/r${i + 500}`));
    expect(next.events.filter((e) => e.login !== "Maker1")).toHaveLength(300);
  });

  it("shares every user section with the input by reference", () => {
    const next = compactStateForQuota(state) as unknown as Record<string, unknown>;
    const cut = ["briefs", "summaries", "briefsByLang", "summariesByLang", "starHistory", "events"];
    for (const [key, value] of Object.entries(state)) {
      if (!cut.includes(key)) expect(next[key], key).toBe(value);
    }
  });

  it("is pure, and returns the input once nothing is left to cut", () => {
    const once = compactStateForQuota(state);
    expect(JSON.stringify(state)).toBe(untouched);
    expect(compactStateForQuota(once)).toBe(once);
  });

  it("keeps the active language when it is not the default one", () => {
    const next = compactStateForQuota({ ...state, config: { ...state.config, uiLanguage: "en" } });
    expect(Object.keys(next.summariesByLang!)).toEqual(["en"]);
  });
});

/* ---------------------------------- storage port ---------------------------------- */

const quotaError = () => new DOMException("The quota has been exceeded.", "QuotaExceededError");

/**
 * IndexedDB double with a byte budget. Like a real browser it commits atomically, and reports a
 * failed request first through a bubbling error event (while `tx.error` is null), then by abort.
 */
function createFakeIdb() {
  const stores: Record<string, Map<string, unknown>> = { state: new Map(), http_cache: new Map() };
  const control = {
    stores,
    capacity: Infinity,
    openError: null as Error | null,
    quotaOnCommit: false,
    putThrows: false,
    unreadable: new Set<string>(),
    connections: [] as Array<{ onclose?: () => void; closed: boolean }>,
  };
  const used = (next: Record<string, Map<string, unknown>>) =>
    Object.values(next).reduce((sum, map) => sum + [...map.values()].reduce<number>((n, v) => n + JSON.stringify(v).length, 0), 0);

  const transaction = (db: { closed: boolean }) => (name: string) => {
    if (db.closed) throw new DOMException("closed", "InvalidStateError");
    const staged = new Map(stores[name]);
    const queue: Array<() => void> = [];
    const tx: any = { error: null };
    let over = false;
    const finish = (error: Error | null) => {
      over = true;
      tx.error = error;
      if (error) tx.onabort?.({ target: tx });
      else {
        stores[name] = staged;
        tx.oncomplete?.({ target: tx });
      }
    };
    const step = () => {
      if (over) return;
      const job = queue.shift();
      if (job) {
        job();
        queueMicrotask(step);
      } else {
        const full = control.quotaOnCommit && used({ ...stores, [name]: staged }) > control.capacity;
        finish(full ? quotaError() : null);
      }
    };
    queueMicrotask(step);
    const request = (run: (req: any) => void) => {
      const req: any = { error: null };
      queue.push(() => {
        try {
          run(req);
        } catch (err) {
          req.error = err;
          req.onerror?.({ target: req });
          tx.onerror?.({ target: req });
          finish(err as Error);
          return;
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    };
    tx.abort = () => finish(new DOMException("aborted", "AbortError"));
    tx.objectStore = () => ({
      get: (key: string) =>
        request((req) => {
          if (control.unreadable.has(key)) throw new DOMException("Failed to read large IndexedDB value", "DataError");
          const value = staged.get(key);
          req.result = value === undefined ? undefined : structuredClone(value);
        }),
      getAllKeys: () => request((req) => void (req.result = [...staged.keys()])),
      openCursor: () => request((req) => void (req.result = null)),
      delete: (key: string) => request(() => void staged.delete(key)),
      clear: () => request(() => staged.clear()),
      put: (value: unknown, key: string) => {
        if (control.putThrows && name === "state") throw quotaError();
        return request(() => {
          staged.set(key, structuredClone(value));
          if (!control.quotaOnCommit && used({ ...stores, [name]: staged }) > control.capacity) throw quotaError();
        });
      },
    });
    return tx;
  };

  const open = () => {
    const req: any = {};
    queueMicrotask(() => {
      if (control.openError) {
        req.error = control.openError;
        req.onerror?.();
        return;
      }
      const db: any = { closed: false };
      db.transaction = transaction(db);
      control.connections.push(db);
      req.result = db;
      req.onsuccess?.();
    });
    return req;
  };
  return { control, indexedDB: { open } };
}

function createFakeLs() {
  const map = new Map<string, string>();
  const ls = {
    capacity: Infinity,
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > ls.capacity) throw quotaError();
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  };
  return ls;
}

describe("BrowserStoragePort recovery", () => {
  let idb: ReturnType<typeof createFakeIdb>["control"];
  let ls: ReturnType<typeof createFakeLs>;
  const state: AsterismState = makeState(80);
  const size = (value: unknown) => JSON.stringify(value).length;
  const reload = () => new BrowserStoragePort().loadState();
  const edited = (me: string): AsterismState => ({ ...state, config: { ...state.config, me } });

  beforeEach(() => {
    const fake = createFakeIdb();
    idb = fake.control;
    ls = createFakeLs();
    vi.stubGlobal("indexedDB", fake.indexedDB);
    vi.stubGlobal("localStorage", ls);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("recognizes quota errors by name and legacy code only", () => {
    expect(isQuotaExceededError(quotaError())).toBe(true);
    expect(isQuotaExceededError({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError({ code: 1014 })).toBe(true);
    for (const other of [null, undefined, "QuotaExceededError", new Error("x"), new DOMException("x", "AbortError")]) {
      expect(isQuotaExceededError(other)).toBe(false);
    }
  });

  it.each(["request", "commit"])("saves a smaller state when the %s exceeds the quota", async (when) => {
    idb.quotaOnCommit = when === "commit";
    idb.capacity = size(compactStateForQuota(state, 1)) + 1000;
    await new BrowserStoragePort().saveState(state);
    const loaded = await reload();
    expectUserDataIntact(loaded, state);
    expect(Object.keys(loaded!.briefsByLang!)).toEqual(["zh-TW"]);
    expect(loaded!.starHistory).toEqual(state.starHistory); // level 1 was enough
    expect(ls.map.has(LS_FALLBACK_KEY)).toBe(false);
  });

  it("goes on to the next level only when the previous one does not fit", async () => {
    idb.capacity = size(compactStateForQuota(state, 2)) + 1000;
    await new BrowserStoragePort().saveState(state);
    const loaded = await reload();
    expectUserDataIntact(loaded, state);
    expect(Object.values(loaded!.starHistory!).every((p) => p.length === QUOTA_HISTORY_POINTS)).toBe(true);
  });

  it("recovers from a quota error thrown synchronously by put", async () => {
    idb.putThrows = true;
    await new BrowserStoragePort().saveState(state);
    expect(idb.stores.state.size).toBe(0);
    expect(await reload()).toEqual(state); // through localStorage
  });

  it("drops the HTTP cache before it touches the state", async () => {
    const port = new BrowserStoragePort();
    await port.setCache("k", { body: "x".repeat(50_000), savedAt: AT });
    idb.capacity = size(state) + 2000;
    await port.saveState(state);
    expect(idb.stores.http_cache.size).toBe(0);
    expect(await reload()).toEqual(state);
  });

  it("does not change the caller's state, and saves it in full once there is room", async () => {
    const before = JSON.stringify(state);
    const port = new BrowserStoragePort();
    idb.capacity = size(compactStateForQuota(state)) + 1000;
    await port.saveState(state);
    expect(JSON.stringify(state)).toBe(before);
    idb.capacity = Infinity;
    await port.saveState(state);
    expect(await reload()).toEqual(state);
  });

  it("never lets a custom compactor change user data", async () => {
    const port = new BrowserStoragePort({
      compactState: (s) => ({ ...s, decisions: {}, starCollections: [], briefsByLang: {}, summariesByLang: {} }),
    });
    idb.capacity = size({ ...state, briefsByLang: {}, summariesByLang: {} }) + 1000;
    await port.saveState(state);
    expectUserDataIntact(await reload(), state);
  });

  it("survives a compactor that throws, and reports that nothing was saved", async () => {
    idb.capacity = 10;
    ls.capacity = 10;
    const port = new BrowserStoragePort({
      compactState: () => {
        throw new Error("boom");
      },
    });
    await expect(port.saveState(state)).rejects.toThrow(/Failed to persist.*quota/i);
  });

  it("keeps the last committed state when not even the smallest version fits", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(state);
    idb.capacity = 10;
    ls.capacity = 10;
    await expect(port.saveState(edited("lost"))).rejects.toThrow(/persist/);
    expect(await reload()).toEqual(state);
  });

  it("compacts the localStorage fallback when IndexedDB is blocked", async () => {
    idb.openError = new DOMException("blocked", "SecurityError");
    ls.capacity = size(compactStateForQuota(state, 2)) + 1000;
    await new BrowserStoragePort().saveState(state);
    expectUserDataIntact(await reload(), state);
  });

  it("keeps a compacted recovery backup when a conflict meets a full disk", async () => {
    await new BrowserStoragePort().saveState(state);
    const stale = new BrowserStoragePort();
    await stale.loadState();
    const winner = new BrowserStoragePort();
    await winner.loadState();
    await winner.saveState(edited("winner"));
    idb.capacity = size(state) + size(compactStateForQuota(state)) + 3000;
    const mine = { ...state, decisions: { "only/mine": { repo: "only/mine", decision: "keep", decidedAt: AT } } } as AsterismState;
    await expect(stale.saveState(mine)).rejects.toMatchObject({ code: "storage_conflict" });
    const [backup] = await stale.listRecoveryBackups();
    expect((await stale.readRecoveryBackup(backup.id))?.decisions).toEqual(mine.decisions);
  });

  it("returns safe defaults for every read when storage access itself throws", async () => {
    vi.unstubAllGlobals();
    const denied = {
      configurable: true,
      get: () => {
        throw new DOMException("denied", "SecurityError");
      },
    };
    const saved = ["indexedDB", "localStorage"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
    for (const [key] of saved) Object.defineProperty(globalThis, key, denied);
    try {
      const port = new BrowserStoragePort();
      await expect(port.loadState()).resolves.toBeNull();
      await expect(port.loadStateEnvelope()).resolves.toBeNull();
      await expect(port.getCache("k")).resolves.toBeNull();
      await expect(port.setCache("k", { body: 1, savedAt: AT })).resolves.toBeUndefined();
      await expect(port.listRecoveryBackups()).resolves.toEqual([]);
      await expect(port.readRecoveryBackup("recovery/x")).resolves.toBeNull();
      await expect(port.discardRecoveryBackup("recovery/x")).resolves.toBeUndefined();
      await expect(port.saveState(state)).rejects.toThrow(/persist/); // the user must learn of it
    } finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it("ignores truncated or foreign JSON in the localStorage fallback", async () => {
    for (const text of ['{"__asterismEnvelope":1,"revision":4,"state":{"conf', "null", "[]", '"x"', "7"]) {
      ls.map.set(LS_FALLBACK_KEY, text);
      await expect(reload()).resolves.toBeNull();
    }
    await new BrowserStoragePort().saveState(state);
    ls.map.set(LS_FALLBACK_KEY, "{broken");
    expect(await reload()).toEqual(state);
  });

  it("rebuilds the state from its sections when the meta record is lost or damaged", async () => {
    await new BrowserStoragePort().saveState(state);
    const meta = idb.stores.state.get("primary") as object;
    for (const damaged of [undefined, "garbage", { ...meta, revision: Number.NaN }, { ...meta, sections: null }]) {
      if (damaged === undefined) idb.stores.state.delete("primary");
      else idb.stores.state.set("primary", damaged);
      expect(await reload()).toEqual(state);
    }
    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    port.acknowledgeHydratedState(loaded);
    await port.saveState({ ...loaded, config: { ...loaded.config, me: "after" } });
    expect(await reload()).toEqual(edited("after"));
  });

  it("keeps the state of an envelope whose revision is damaged", () => {
    const envelope = { __asterismEnvelope: 1, revision: "x", savedAt: null, state };
    expect(unwrapStoredState(envelope)).toEqual({ state, revision: 0, savedAt: 0, enveloped: false });
    expect(unwrapStoredState({ ...envelope, state: "x" })).toBeNull();
  });

  it("isolates one unreadable section and never overwrites it with a default", async () => {
    await new BrowserStoragePort().saveState(state);
    idb.unreadable.add("section:decisions");
    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    expect(loaded.decisions).toBeUndefined();
    expect(loaded.starCollections).toEqual(state.starCollections);
    const hydrated = migrateAndNormalizeState(loaded);
    port.acknowledgeHydratedState(hydrated);
    await port.saveState({ ...hydrated, savedViews: [] });
    idb.unreadable.clear();
    expect((await reload())?.decisions).toEqual(state.decisions);
  });

  it("does not compact a hydrated default over an unreadable section", async () => {
    await new BrowserStoragePort().saveState(state);
    idb.unreadable.add("section:summariesByLang");
    const port = new BrowserStoragePort();
    const loaded = (await port.loadState())!;
    const hydrated = { ...loaded, summariesByLang: { "zh-TW": {}, en: { "demo/repo": "a default text" } } };
    port.acknowledgeHydratedState(hydrated);
    idb.capacity = size(state) - 1000;
    await port.saveState({ ...hydrated, config: { ...hydrated.config, me: "full" } });
    idb.unreadable.clear();
    const after = await reload();
    expect(after?.config.me).toBe("full");
    expect(after?.summariesByLang).toEqual(state.summariesByLang);
  });

  it("isolates a section that cannot be serialized", async () => {
    await new BrowserStoragePort().saveState(state);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    idb.stores.state.set("section:userOrgs", cyclic);
    const loaded = await reload();
    expect(loaded?.userOrgs).toBeUndefined();
    expect(loaded?.decisions).toEqual(state.decisions);
  });

  it("reconnects after the browser closed the database", async () => {
    const port = new BrowserStoragePort();
    await port.saveState(state);
    idb.connections[0].closed = true;
    idb.connections[0].onclose?.();
    await port.saveState(edited("again"));
    expect(idb.connections.length).toBeGreaterThan(1);
    expect(ls.map.has(LS_FALLBACK_KEY)).toBe(false);
    expect((await reload())?.config.me).toBe("again");
  });
});
