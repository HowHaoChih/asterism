import { describe, expect, it } from "vitest";
import {
  syncAllStars,
  type AsterismState,
  type Decision,
  type Repo,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { getStarterPack } from "../src/store/starterPacks";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import {
  applyDecision,
  applyDecisionNote,
  applyFollowConfig,
  applyFollowingImportState,
  applyLegacyFollowImport,
  applyRestoreDecision,
  applyStarterPackState,
  dedupeStarEvents,
  clearDemoDataForLive,
  clearDemoDataIfSeeded,
  decisionsShareDecisionIdentity,
  filterDemoEventsForSync,
  takeUndoEntry,
  type DecisionUndoEntry,
} from "../src/store/stateTransitions";
import { resolveSyncMe } from "../src/store/useAsterism";
import { resolveGitHubLogin } from "../src/views/coldstart/helpers";

function repo(fullName: string): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 12,
    topics: [],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-01-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function decision(overrides: Partial<Decision> = {}): Decision {
  return {
    repo: "real/repo",
    decision: "keep",
    decidedAt: "2026-02-01T00:00:00Z",
    reason: "真的想看",
    ...overrides,
  };
}

describe("regression: undo entries survive annotation edits", () => {
  it("keeps the undo entry valid after the user adds a note and tags", () => {
    const base = createDemoState();
    const decided = applyDecision(base, "real/repo", "keep", "真的想看", "2026-02-01T00:00:00Z");
    const applied = decided.decisions["real/repo"];
    const stack: DecisionUndoEntry[] = [
      { repo: "real/repo", previous: null, at: "2026-02-01T00:01:00Z", applied },
    ];

    // Annotating the decision must not invalidate the undo entry.
    const annotated = applyDecisionNote(decided, "real/repo", "晚點再讀", ["tooling"]);
    const taken = takeUndoEntry(stack, annotated.decisions);
    expect(taken.entry).not.toBeNull();
    expect(taken.entry?.repo).toBe("real/repo");

    // The restored decision keeps the newer annotation instead of discarding it.
    const restored = applyRestoreDecision(annotated, "real/repo", null);
    expect(restored.decisions["real/repo"]).toBeUndefined();

    const previousDecision = decision({ note: "舊註解", tags: ["old"] });
    const withPrevious = applyRestoreDecision(annotated, "real/repo", previousDecision);
    expect(withPrevious.decisions["real/repo"].note).toBe("晚點再讀");
    expect(withPrevious.decisions["real/repo"].tags).toEqual(["tooling"]);
  });

  it("still treats a decision that changed kind as stale", () => {
    const base = createDemoState();
    const decided = applyDecision(base, "real/repo", "keep", "真的想看", "2026-02-01T00:00:00Z");
    const applied = decided.decisions["real/repo"];
    const stack: DecisionUndoEntry[] = [
      { repo: "real/repo", previous: null, at: "2026-02-01T00:01:00Z", applied },
    ];
    const changed = applyDecision(decided, "real/repo", "skip", "改變主意", "2026-02-02T00:00:00Z");
    expect(takeUndoEntry(stack, changed.decisions).entry).toBeNull();
  });
});

describe("regression: demo cleanup never wipes real user data", () => {
  it("keeps real events, repos and decisions while removing demo residue", () => {
    const demo = createDemoState();
    const legacyLive: AsterismState = {
      ...demo,
      demoSeed: undefined,
      config: { ...demo.config, mode: "live", me: "real-user" },
      events: [
        ...demo.events,
        { login: "real-user", repo: "real/repo", starredAt: "2026-02-01T00:00:00Z", starsWhenSeen: 3 },
      ],
      repos: { ...demo.repos, "real/repo": repo("real/repo") },
      decisions: {
        ...demo.decisions,
        "real/repo": decision(),
      },
    };

    const migrated = migrateAndNormalizeState(legacyLive);

    // Real rows survive.
    expect(migrated.events.some((ev) => ev.repo === "real/repo")).toBe(true);
    expect(migrated.repos["real/repo"]).toBeDefined();
    expect(migrated.decisions["real/repo"]).toBeDefined();

    // Legacy mixed state is uncertain, so demo tastemakers/events/repos are
    // kept conservatively (residue can be removed later; real data cannot be
    // recovered). Only the exact untouched seed decision is dropped.
    expect(migrated.events).toHaveLength(demo.events.length + 1);
    expect(migrated.config.tastemakers).toEqual(demo.config.tastemakers);
    expect(migrated.suggestions).toEqual([]);
    expect(migrated.decisions["x18n-dev/x18n"]).toBeUndefined();
    expect(migrated.repos["x18n-dev/x18n"]).toBeDefined();
    expect(migrated.demoSeed).toBe(false);
  });

  it("leaves a pure live state without demo residue untouched", () => {
    const pureLive: AsterismState = {
      ...createDemoState(),
      demoSeed: undefined,
      config: { ...createDemoState().config, mode: "live", me: "real-user", tastemakers: [] },
      events: [
        { login: "real-user", repo: "real/repo", starredAt: "2026-02-01T00:00:00Z", starsWhenSeen: 3 },
      ],
      repos: { "real/repo": repo("real/repo") },
      decisions: { "real/repo": decision() },
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };

    const migrated = migrateAndNormalizeState(pureLive);
    expect(migrated.events).toHaveLength(1);
    expect(migrated.repos["real/repo"]).toBeDefined();
    expect(migrated.decisions["real/repo"]).toBeDefined();
    expect(migrated.demoSeed).toBe(false);
  });

  it("fully clears a pure demo state", () => {
    const cleaned = clearDemoDataForLive(createDemoState());
    expect(cleaned.events).toEqual([]);
    expect(cleaned.repos).toEqual({});
    expect(cleaned.decisions).toEqual({});
    expect(cleaned.config.tastemakers).toEqual([]);
    expect(cleaned.suggestions).toEqual([]);
    expect(cleaned.config.mode).toBe("live");
    expect(cleaned.demoSeed).toBe(false);
  });

  it("keeps decisions the user made while in demo state when switching to live", () => {
    const demo = createDemoState();
    // The user decides on a repo that the demo snapshot also shipped.
    const withUserDecision = applyDecision(
      demo,
      "x18n-dev/x18n",
      "skip",
      "我先跳過",
      "2026-02-03T00:00:00Z",
    );
    const withNote = applyDecisionNote(withUserDecision, "x18n-dev/x18n", "之後再看", ["i18n"]);

    const cleaned = clearDemoDataIfSeeded(withNote);
    expect(cleaned.decisions["x18n-dev/x18n"]).toBeDefined();
    expect(cleaned.decisions["x18n-dev/x18n"].decision).toBe("skip");
    expect(cleaned.decisions["x18n-dev/x18n"].note).toBe("之後再看");
    expect(cleaned.decisions["x18n-dev/x18n"].tags).toEqual(["i18n"]);
    // The repo metadata is kept because a kept decision still points at it.
    expect(cleaned.repos["x18n-dev/x18n"]).toBeDefined();
    // Demo-owned rows are still removed.
    expect(cleaned.events).toEqual([]);
    expect(cleaned.config.tastemakers).toEqual([]);
  });
});

describe("demo cleanup never deletes possible real data", () => {
  it("keeps a real user's antfu tastemaker and star events even with the demo note/weight", () => {
    const demo = createDemoState();
    const antfuEvent = demo.events.find((ev) => ev.login === "antfu")!;
    const live: AsterismState = {
      ...demo,
      demoSeed: false,
      config: {
        ...demo.config,
        mode: "live",
        me: "real-user",
        tastemakers: [{ login: "antfu", note: "devtools 品味標竿", weight: 1 }],
      },
      events: [antfuEvent],
      repos: { [antfuEvent.repo]: repo(antfuEvent.repo) },
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };

    const cleaned = clearDemoDataForLive(live);
    expect(cleaned.config.tastemakers).toEqual(live.config.tastemakers);
    expect(cleaned.events).toEqual([antfuEvent]);
    expect(cleaned.repos[antfuEvent.repo]).toBeDefined();

    // Same for a legacy state with no explicit demoSeed flag.
    const { demoSeed: _drop, ...legacy } = live;
    const migrated = migrateAndNormalizeState(legacy as AsterismState);
    expect(migrated.config.tastemakers).toEqual(live.config.tastemakers);
    expect(migrated.events).toEqual([antfuEvent]);
    expect(migrated.repos[antfuEvent.repo]).toBeDefined();
  });

  it("never treats a real login named demo-explorer as a demo marker", () => {
    const demo = createDemoState();
    const realEvent = {
      login: "demo-explorer",
      repo: "real/repo",
      starredAt: "2026-02-01T00:00:00Z",
      starsWhenSeen: 3,
    };
    const live: AsterismState = {
      ...demo,
      demoSeed: false,
      config: {
        ...demo.config,
        mode: "live",
        me: "demo-explorer",
        tastemakers: [{ login: "demo-explorer", note: "", weight: 1 }],
      },
      events: [realEvent],
      repos: { "real/repo": repo("real/repo") },
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };

    const migrated = migrateAndNormalizeState(live);
    expect(migrated.events).toEqual([realEvent]);
    expect(migrated.config.me).toBe("demo-explorer");
    expect(migrated.config.tastemakers).toEqual([{ login: "demo-explorer", note: "", weight: 1 }]);
    expect(migrated.repos["real/repo"]).toBeDefined();

    const { demoSeed: _drop, ...legacy } = live;
    const migratedLegacy = migrateAndNormalizeState(legacy as AsterismState);
    expect(migratedLegacy.events).toEqual([realEvent]);

    // Even a legacy live state carrying the full demo snapshot is kept while
    // its live login is the demo account name (could be the real user).
    const legacyDemoLogin = migrateAndNormalizeState({
      ...demo,
      config: { ...demo.config, mode: "live", me: "demo-explorer" },
    });
    expect(legacyDemoLogin.events).toHaveLength(demo.events.length);
    expect(legacyDemoLogin.config.tastemakers).toEqual(demo.config.tastemakers);
  });

  it("keeps an annotated seeded decision because any note/tag/reason change is user data", () => {
    const demo = createDemoState();
    const annotated = applyDecisionNote(demo, "x18n-dev/x18n", "我的註解", ["devtools", "i18n"]);
    const cleaned = clearDemoDataIfSeeded(annotated);
    expect(cleaned.decisions["x18n-dev/x18n"]).toBeDefined();
    expect(cleaned.decisions["x18n-dev/x18n"].note).toBe("我的註解");

    const seed = demo.decisions["x18n-dev/x18n"];
    const tagsChanged: AsterismState = {
      ...demo,
      decisions: { "x18n-dev/x18n": { ...seed, tags: ["devtools"] } },
    };
    expect(clearDemoDataForLive(tagsChanged).decisions["x18n-dev/x18n"]).toBeDefined();

    const reasonChanged: AsterismState = {
      ...demo,
      decisions: { "x18n-dev/x18n": { ...seed, reason: "我自己改的理由" } },
    };
    expect(clearDemoDataForLive(reasonChanged).decisions["x18n-dev/x18n"]).toBeDefined();
  });

  it("leaves a real trending list untouched even when it contains demo repo names", () => {
    const demo = createDemoState();
    const repoNames = ["duckdb/duckdb", "livekit/livekit", "real/trending"];
    const live: AsterismState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "real-user", tastemakers: [] },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames, updatedAt: "2026-12-20T00:00:00Z" },
    };
    const cleaned = clearDemoDataForLive(live);
    expect(cleaned.trending?.repoNames).toEqual(repoNames);
    expect(cleaned.trending?.updatedAt).toBe("2026-12-20T00:00:00Z");

    // Only the exact whole demo trending seed is cleared.
    const pureCleaned = clearDemoDataForLive(createDemoState());
    expect(pureCleaned.trending).toEqual({ repoNames: [], updatedAt: null });
  });

  it("filters kept demo events out of the first real sync cursor input", () => {
    const demo = createDemoState();
    expect(filterDemoEventsForSync(demo.events)).toEqual([]);
    const realEvent = {
      login: "real-user",
      repo: "real/repo",
      starredAt: "2026-02-01T00:00:00Z",
      starsWhenSeen: 1,
    };
    const filtered = filterDemoEventsForSync([...demo.events, realEvent]);
    expect(filtered).toEqual([realEvent]);
  });

  it("distinguishes two identical decisions made in the same millisecond", () => {
    const base = createDemoState();
    const t = "2026-02-01T00:00:00.123Z";
    const d1 = applyDecision(base, "real/repo", "keep", "同一個理由", t);
    const first = d1.decisions["real/repo"];
    const e1: DecisionUndoEntry = { repo: "real/repo", previous: null, at: t, applied: first };
    const d2 = applyDecision(d1, "real/repo", "keep", "同一個理由", t);
    const second = d2.decisions["real/repo"];
    expect(second.actionId).not.toBe(first.actionId);
    expect(decisionsShareDecisionIdentity(first, second)).toBe(false);
    const e2: DecisionUndoEntry = {
      repo: "real/repo",
      previous: first,
      at: t,
      applied: second,
    };

    const r1 = takeUndoEntry([e1, e2], d2.decisions);
    expect(r1.entry).toEqual(e2);
    const restored1 = applyRestoreDecision(d2, "real/repo", r1.entry!.previous);
    expect(restored1.decisions["real/repo"]).toEqual(first);

    // Editing note/tags after deciding must not invalidate the undo entry.
    const annotated = applyDecisionNote(restored1, "real/repo", "事後註解", ["tag"]);
    const r2 = takeUndoEntry(r1.stack, annotated.decisions);
    expect(r2.entry).toEqual(e1);
    const restored2 = applyRestoreDecision(annotated, "real/repo", r2.entry!.previous);
    expect(restored2.decisions["real/repo"]).toBeUndefined();
  });
});

describe("demo cleanup handles legacy live residue, demo-phase tastemakers and dedupe priority", () => {
  const realEvent = {
    login: "real-user",
    repo: "real/early",
    starredAt: "2020-01-01T00:00:00Z",
    starsWhenSeen: 1,
  };

  it("never derives the since cursor from demo residue in a legacy live state", async () => {
    const demo = createDemoState();
    const legacyLive: AsterismState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "real-user", lastSyncedAt: "2026-03-01T00:00:00Z" },
      events: [...demo.events, realEvent],
    };
    const sinceByLogin: Record<string, string | null> = {};
    const client = {
      requests: 0,
      cacheHits: 0,
      remaining: null,
      fetchStarred: async (login: string, o: { since?: string | null }) => {
        sinceByLogin[login] = o.since ?? null;
        return [];
      },
      fetchOrgs: async () => [],
    };
    const demoLogin = demo.events[0].login;
    await syncAllStars({
      client: client as never,
      me: "real-user",
      tastemakers: [{ login: demoLogin, note: "", weight: 1 }],
      existingEvents: filterDemoEventsForSync(legacyLive.events),
      maxPagesPerUser: 1,
    });
    expect(sinceByLogin["real-user"]).toBe(realEvent.starredAt);
    // The demo login only has demo events, so there must be no cursor at all.
    expect(sinceByLogin[demoLogin]).toBeNull();
  });

  it("keeps tastemakers added during the demo phase through all three live paths", () => {
    const demo = createDemoState();
    const own = { login: "my-friend", note: "mine", weight: 3 };
    const inDemo: AsterismState = {
      ...demo,
      config: { ...demo.config, tastemakers: [...demo.config.tastemakers, own] },
    };

    const viaConfig = applyFollowConfig(inDemo, {
      me: "me",
      tastemakers: [{ login: "cfg-person", note: "c", weight: 1 }],
      excluded: {},
      llmProfiles: {},
      defaultLlmProfile: null,
    } as never);
    expect(viaConfig.config.tastemakers.map((t) => t.login).sort()).toEqual(["cfg-person", "my-friend"]);

    const pack = getStarterPack("systems-local-first")!;
    const viaPack = applyStarterPackState(inDemo, pack, "en");
    const packLogins = viaPack.config.tastemakers.map((t) => t.login);
    expect(packLogins).toContain("my-friend");
    expect(viaPack.config.tastemakers.find((t) => t.login === "my-friend")).toEqual(own);
    expect(packLogins).toEqual(expect.arrayContaining(pack.authors));
    expect(packLogins).not.toContain("antfu");

    const viaImport = applyFollowingImportState(inDemo, "me", ["imported-one"]);
    expect(viaImport.config.tastemakers.map((t) => t.login).sort()).toEqual(["imported-one", "my-friend"]);
  });

  it("never treats a live login named demo-explorer as a demo marker", () => {
    const demo = createDemoState();
    // A real user whose GitHub login happens to be the demo account name.
    const live: AsterismState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "demo-explorer" },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };

    // 1. applyFollowConfig must not wipe the live login.
    const viaConfig = applyFollowConfig(live, {
      me: "",
      tastemakers: [],
      excluded: {},
      llmProfiles: {},
      defaultLlmProfile: null,
    } as never);
    expect(viaConfig.config.me).toBe("demo-explorer");

    // 2. syncStars must be able to sync that user's own stars.
    expect(resolveSyncMe(live, "demo-explorer")).toBe("demo-explorer");
    // The demo session still drops the placeholder.
    expect(resolveSyncMe(demo, "demo-explorer")).toBe("");

    // 3. The cold-start login helper keeps the real login as well.
    expect(resolveGitHubLogin(live)).toBe("demo-explorer");

    // 4. The demo session still clears the placeholder everywhere.
    expect(resolveGitHubLogin(demo)).toBe("");
    const viaStarterPack = applyStarterPackState(demo, getStarterPack("ai-infra")!, "en");
    expect(viaStarterPack.config.me).toBe("");
  });

  it("drops the demo login when importing a legacy follow.json without me", () => {
    const demo = createDemoState();
    const imported = applyLegacyFollowImport(demo, {
      tastemakers: [{ login: "alice", note: "", weight: 1 }],
      excluded: {},
    });
    // The demo account login must not survive the import.
    expect(imported.config.me).toBe("");
    expect(imported.config.mode).toBe("live");
    expect(imported.config.tastemakers.map((t) => t.login)).toEqual(["alice"]);

    // A live user's own login is never cleared.
    const live: AsterismState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "demo-explorer" },
    };
    const liveImported = applyLegacyFollowImport(live, {
      tastemakers: [{ login: "alice", note: "", weight: 1 }],
      excluded: {},
    });
    expect(liveImported.config.me).toBe("demo-explorer");
  });

  it("lets a real event win over a demo leftover with a later starredAt", () => {
    const demo = createDemoState();
    const demoEv = demo.events[0];
    const realOlder = { ...demoEv, starredAt: "2000-01-01T00:00:00Z" };
    const out = dedupeStarEvents([demoEv, realOlder]);
    expect(out).toHaveLength(1);
    expect(out[0].starredAt).toBe("2000-01-01T00:00:00Z");
    expect(dedupeStarEvents([realOlder, demoEv])[0].starredAt).toBe("2000-01-01T00:00:00Z");
    // Two non-demo rows still pick the later one.
    const a = { ...realEvent };
    const b = { ...realEvent, starredAt: "2021-01-01T00:00:00Z" };
    expect(dedupeStarEvents([a, b])[0].starredAt).toBe(b.starredAt);
  });
});
