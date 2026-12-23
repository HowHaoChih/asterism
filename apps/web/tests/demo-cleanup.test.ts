import { describe, expect, it } from "vitest";
import {
  getDemoFingerprint,
  type AsterismState,
  type Decision,
  type Repo,
  type StarEvent,
} from "@asterism/core";
import { createDemoState, getDemoTrendingSeed } from "@asterism/core/demo";
import {
  clearDemoDataForLive,
  filterDemoEventsForSync,
  hasDemoResidue,
  isDemoAccountLogin,
  isDemoSeedState,
  isDemoSession,
  loginKey,
  resolveLiveLogin,
} from "../src/store/demoCleanup";
import { resolveDiscoveryMe } from "../src/store/discovery";
import { resolveSyncMe } from "../src/store/useAsterism";
import { resolveGitHubLogin } from "../src/views/coldstart/helpers";

type SeedAwareState = AsterismState & { demoSeed?: boolean };

function demoState(): SeedAwareState {
  return { ...createDemoState(), demoSeed: true };
}

function liveState(overrides: Partial<SeedAwareState> = {}): SeedAwareState {
  const demo = createDemoState();
  return {
    ...demo,
    demoSeed: false,
    config: {
      ...demo.config,
      mode: "live",
      me: "real-user",
      tastemakers: [],
      excludedPeople: {},
      lastSyncedAt: null,
    },
    repos: {},
    events: [],
    decisions: {},
    suggestions: [],
    trending: { repoNames: [], updatedAt: null },
    ...overrides,
  };
}

function realRepo(fullName: string): Repo {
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

function realEvent(login = "real-user", repo = "real/repo"): StarEvent {
  return {
    login,
    repo,
    starredAt: "2026-02-01T00:00:00Z",
    starsWhenSeen: 5,
  };
}

describe("demoCleanup loginKey", () => {
  it("trims and lowercases logins", () => {
    expect(loginKey("  Demo-Explorer ")).toBe("demo-explorer");
    expect(loginKey("OCTOCAT")).toBe("octocat");
  });
});

describe("demoCleanup account placeholder rules", () => {
  const demoLogin = getDemoFingerprint().me;

  it("recognises the demo account login case-insensitively and ignores empty input", () => {
    expect(isDemoAccountLogin(demoLogin)).toBe(true);
    expect(isDemoAccountLogin(`  ${demoLogin.toUpperCase()} `)).toBe(true);
    expect(isDemoAccountLogin("octocat")).toBe(false);
    expect(isDemoAccountLogin("")).toBe(false);
    expect(isDemoAccountLogin(null)).toBe(false);
    expect(isDemoAccountLogin(undefined)).toBe(false);
  });

  it("uses the explicit demoSeed flag when present and falls back to mode for legacy states", () => {
    const demo = demoState();
    expect(isDemoSeedState(demo)).toBe(true);
    expect(isDemoSeedState({ ...demo, demoSeed: false })).toBe(false);
    expect(isDemoSeedState(liveState({ demoSeed: true }))).toBe(true);

    const { demoSeed: _drop, ...legacyDemo } = demo;
    expect(isDemoSeedState(legacyDemo as AsterismState)).toBe(true);
    const { demoSeed: _dropLive, ...legacyLive } = liveState();
    expect(isDemoSeedState(legacyLive as AsterismState)).toBe(false);
  });

  it("is a demo session only when mode is demo and the demo seed is present", () => {
    const demo = demoState();
    expect(isDemoSession(demo)).toBe(true);
    expect(isDemoSession({ ...demo, demoSeed: false })).toBe(false);
    expect(isDemoSession(liveState({ demoSeed: true }))).toBe(false);
    expect(isDemoSession(liveState({ demoSeed: false }))).toBe(false);
  });

  it("drops the demo placeholder only inside a demo session", () => {
    const demo = demoState();
    expect(resolveLiveLogin(demo, demoLogin)).toBe("");
    expect(resolveLiveLogin(demo, ` ${demoLogin.toUpperCase()} `)).toBe("");
    expect(resolveLiveLogin(demo, "octocat")).toBe("octocat");
    expect(resolveLiveLogin(demo, null)).toBe("");
    expect(resolveLiveLogin(demo, undefined)).toBe("");

    // A live user who owns the demo login keeps it.
    const live = liveState({ config: { ...liveState().config, me: demoLogin } });
    expect(resolveLiveLogin(live, demoLogin)).toBe(demoLogin);
  });

  it("treats mode=live + demoSeed=true and mode=demo + demoSeed=false consistently as not a demo session", () => {
    const demoLogin = getDemoFingerprint().me;
    const liveSeeded: SeedAwareState = {
      ...demoState(),
      demoSeed: true,
      config: { ...demoState().config, mode: "live", me: demoLogin },
    };
    const demoUnseeded: SeedAwareState = {
      ...demoState(),
      demoSeed: false,
      config: { ...demoState().config, mode: "demo", me: demoLogin },
    };

    for (const state of [liveSeeded, demoUnseeded]) {
      expect(isDemoSession(state)).toBe(false);
      expect(resolveLiveLogin(state, demoLogin)).toBe(demoLogin);
      expect(resolveDiscoveryMe(state)).toBe(demoLogin);
      expect(resolveGitHubLogin(state)).toBe(demoLogin);
      expect(resolveSyncMe(state, demoLogin)).toBe(demoLogin);
    }

    // The true demo session strips the placeholder everywhere.
    const demo = demoState();
    expect(resolveDiscoveryMe(demo)).toBe("");
    expect(resolveGitHubLogin(demo)).toBe("");
    expect(resolveSyncMe(demo, demoLogin)).toBe("");
  });

  it("keeps a real demo-explorer account and its rows outside a demo session", () => {
    const demoLogin = getDemoFingerprint().me;
    expect(demoLogin).toBe("demo-explorer");
    expect(isDemoAccountLogin("demo-explorer")).toBe(true);
    expect(isDemoAccountLogin("DEMO-EXPLORER")).toBe(true);

    const ownTastemaker = { login: "octocat", note: "my own pick", weight: 4 };
    const mine = liveState({
      config: {
        ...liveState().config,
        me: demoLogin,
        tastemakers: [ownTastemaker],
      },
      repos: { "real/repo": realRepo("real/repo") },
      events: [realEvent(demoLogin, "real/repo")],
      decisions: {
        "real/repo": {
          repo: "real/repo",
          decision: "keep",
          decidedAt: "2026-02-01T00:00:00Z",
          reason: "mine",
        },
      },
    });

    expect(isDemoSession(mine)).toBe(false);
    expect(resolveLiveLogin(mine, demoLogin)).toBe(demoLogin);
    expect(hasDemoResidue(mine)).toBe(false);

    const cleaned = clearDemoDataForLive(mine);
    expect(cleaned.config.me).toBe(demoLogin);
    expect(cleaned.config.tastemakers).toEqual([ownTastemaker]);
    expect(cleaned.events).toEqual([realEvent(demoLogin, "real/repo")]);
    expect(cleaned.decisions["real/repo"]?.reason).toBe("mine");
    expect(cleaned.repos["real/repo"]).toBeDefined();
  });

  it("uses the resolved login in discovery and cold-start helpers", () => {
    const demo = demoState();
    expect(resolveDiscoveryMe(demo)).toBe("");
    expect(resolveGitHubLogin(demo)).toBe("");

    const live = liveState({ config: { ...liveState().config, me: "  Octocat  " } });
    expect(resolveDiscoveryMe(live)).toBe("Octocat");
    expect(resolveGitHubLogin(live)).toBe("Octocat");
  });
});

describe("demoCleanup residue detection and sync filtering", () => {
  it("flags demo mode and demo rows as residue, but never a live login alone", () => {
    const demoLogin = getDemoFingerprint().me;
    expect(hasDemoResidue(demoState())).toBe(true);
    expect(
      hasDemoResidue(liveState({ config: { ...liveState().config, me: demoLogin } })),
    ).toBe(false);

    const demo = demoState();
    const withSeedDecision = liveState({
      decisions: { "x18n-dev/x18n": demo.decisions["x18n-dev/x18n"] },
    });
    expect(hasDemoResidue(withSeedDecision)).toBe(true);

    const withSeedTastemaker = liveState({
      config: { ...liveState().config, tastemakers: [demo.config.tastemakers[0]] },
    });
    expect(hasDemoResidue(withSeedTastemaker)).toBe(true);

    const withSeedSuggestion = liveState({ suggestions: [demo.suggestions[0]] });
    expect(hasDemoResidue(withSeedSuggestion)).toBe(true);

    expect(hasDemoResidue(liveState())).toBe(false);
  });

  it("does not flag a user-added tastemaker that shares a login with a demo tastemaker", () => {
    const demo = demoState();
    const demoTm = demo.config.tastemakers[0];
    expect(demoTm).toBeTruthy();

    const sameNoteDifferentWeight = { ...demoTm, weight: demoTm.weight + 1 };
    const sameLoginDifferentNote = { ...demoTm, note: `${demoTm.note} (mine)` };
    const differentLoginSameShape = { ...demoTm, login: "real-user" };
    for (const tm of [sameNoteDifferentWeight, sameLoginDifferentNote, differentLoginSameShape]) {
      expect(hasDemoResidue(liveState({ config: { ...liveState().config, tastemakers: [tm] } }))).toBe(false);
    }

    // The exact demo combination is still detected as residue.
    expect(
      hasDemoResidue(liveState({ config: { ...liveState().config, tastemakers: [demoTm] } })),
    ).toBe(true);
  });

  it("does not flag a seed decision once the user annotates any field", () => {
    const demo = demoState();
    const seed = demo.decisions["x18n-dev/x18n"];
    const variants: Decision[] = [
      { ...seed, note: "my note" },
      { ...seed, reason: "my reason" },
      { ...seed, tags: ["my-tag"] },
      { ...seed, tags: [...(seed.tags ?? []), "extra"] },
      { ...seed, decidedAt: "2026-02-01T00:00:00Z" },
      { ...seed, actionId: "user-action" },
      { ...seed, reasonCode: "heavy" },
      { ...seed, decision: "skip" as const },
    ];
    for (const annotated of variants) {
      const state = liveState({ decisions: { "x18n-dev/x18n": annotated } });
      expect(hasDemoResidue(state)).toBe(false);
    }
  });

  it("filters only the known demo snapshot events out of sync cursor input", () => {
    const demo = demoState();
    expect(filterDemoEventsForSync(demo.events)).toEqual([]);
    const real = realEvent();
    expect(filterDemoEventsForSync([...demo.events, real])).toEqual([real]);
    expect(filterDemoEventsForSync([real])).toEqual([real]);
  });
});

describe("demoCleanup clearDemoDataForLive", () => {
  it("removes all demo-only data from a pure demo session and marks it live", () => {
    const demo = demoState();
    const cleaned = clearDemoDataForLive(demo);

    expect(cleaned.config.mode).toBe("live");
    expect((cleaned as SeedAwareState).demoSeed).toBe(false);
    expect(cleaned.config.me).toBe("");
    expect(cleaned.config.tastemakers).toEqual([]);
    expect(cleaned.config.lastSyncedAt).toBeNull();
    expect(cleaned.events).toEqual([]);
    expect(cleaned.decisions).toEqual({});
    expect(cleaned.suggestions).toEqual([]);
    expect(cleaned.repos).toEqual({});
    expect(cleaned.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(cleaned.summaries).toEqual({});
    expect(cleaned.briefs).toEqual({});
    expect((cleaned as SeedAwareState).newRepoKeys).toEqual([]);
    expect((cleaned as SeedAwareState).newSignalRepos).toEqual([]);
    expect((cleaned as SeedAwareState).syncDiffSummary).toBeNull();
  });

  it("keeps a user-added tastemaker sharing a demo login and preserves annotated demo decisions", () => {
    const demo = demoState();
    const demoTm = demo.config.tastemakers[0];
    const ownTastemaker = { ...demoTm, note: "使用者自己加的同名人物", weight: 5 };
    const annotatedDecision = {
      ...demo.decisions["x18n-dev/x18n"],
      note: "我自己的註記",
      tags: ["mine"],
    };
    const custom: SeedAwareState = {
      ...demo,
      config: { ...demo.config, tastemakers: [...demo.config.tastemakers, ownTastemaker] },
      decisions: { "x18n-dev/x18n": annotatedDecision },
    };

    const cleaned = clearDemoDataForLive(custom);
    expect(cleaned.config.tastemakers).toEqual([ownTastemaker]);
    expect(cleaned.decisions["x18n-dev/x18n"]).toEqual(annotatedDecision);
  });

  it("keeps real rows and annotations in a mixed state while dropping seed-only rows", () => {
    const demo = demoState();
    const seededDecision = demo.decisions["x18n-dev/x18n"];
    const annotated = { ...seededDecision, note: "my note" };
    const real = realEvent();
    const mixed: SeedAwareState = {
      ...demo,
      config: {
        ...demo.config,
        me: "real-user",
        tastemakers: [],
      },
      repos: { "real/repo": realRepo("real/repo") },
      events: [real],
      decisions: { "x18n-dev/x18n": annotated, "real/repo": { repo: "real/repo", decision: "keep", decidedAt: "2026-02-01T00:00:00Z" } },
      suggestions: [],
    };

    const cleaned = clearDemoDataForLive(mixed);
    expect(cleaned.config.me).toBe("real-user");
    expect(cleaned.events).toEqual([real]);
    expect(cleaned.repos["real/repo"]).toBeDefined();
    expect(cleaned.decisions["real/repo"]).toBeDefined();
    expect(cleaned.decisions["x18n-dev/x18n"]).toEqual(annotated);
    expect(cleaned.config.lastSyncedAt).toBeNull();
  });

  it("keeps the live login equal to the demo account name outside a demo session", () => {
    const demoLogin = getDemoFingerprint().me;
    for (const state of [
      liveState({ config: { ...liveState().config, me: demoLogin } }),
      { ...demoState(), demoSeed: false, config: { ...demoState().config, mode: "demo" as const, me: demoLogin } },
    ]) {
      const cleaned = clearDemoDataForLive(state);
      expect(cleaned.config.me).toBe(demoLogin);
    }

    const cleanedDemo = clearDemoDataForLive(demoState());
    expect(cleanedDemo.config.me).toBe("");
  });

  it("can keep demo tastemakers when requested but still drops demo account events", () => {
    const demo = demoState();
    const cleaned = clearDemoDataForLive(demo, { keepDemoTastemakers: true });
    expect(cleaned.config.tastemakers).toEqual(demo.config.tastemakers);
    expect(cleaned.events.some((ev) => ev.login === demo.config.me)).toBe(false);
  });

  it("never clears a real trending list that happens to share demo repo names", () => {
    const demo = demoState();
    const demoLogin = getDemoFingerprint().me;
    const realTrending: SeedAwareState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: demoLogin },
      trending: { repoNames: ["duckdb/duckdb", "real/trending"], updatedAt: "2026-02-01T00:00:00Z" },
    };
    const kept = clearDemoDataForLive(realTrending);
    expect(kept.trending).toEqual(realTrending.trending);

    const seed = getDemoTrendingSeed();
    const repoName = seed.trending.repoNames[0];
    const repoNames = seed.trending.repoNames.map((name) => name.toUpperCase());
    const seededTrending: SeedAwareState = {
      ...demo,
      trending: { repoNames, updatedAt: seed.trending.updatedAt },
    };
    // Same set with different casing still counts as the demo trending seed.
    expect(clearDemoDataForLive(seededTrending).trending).toEqual({ repoNames: [], updatedAt: null });
    expect(repoName).toBeTruthy();
  });
});
