/** Pure Star Manager transitions and the normalization of their persisted fields. */
import { describe, expect, it } from "vitest";
import type { AsterismState, GistSyncPayload, ReleaseRadarItem, ReleaseRadarResult, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { planResetToDemo } from "../src/store/dataSafety";
import {
  applyAutoTags,
  applyGistPull,
  applyReleaseScan,
  applyRepoUsageStatus,
  buildLocalGistPayload,
  collectTagVocabulary,
  planReleaseScan,
  recordGistSync,
  selectAutoTagRepos,
  selectNotableReleases,
  updateStarCollections,
} from "../src/store/starManager";
import { bulkAssignCollection, createCollection } from "../src/store/starCollections";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import { classifyImportedJson } from "../src/store/stateTransitions";

const T1 = "2026-12-01T00:00:00.000Z";
const T2 = "2026-12-10T00:00:00.000Z";
const T3 = "2026-12-20T00:00:00.000Z";

function repo(fullName: string, over: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 1,
    topics: [],
    createdAt: "",
    pushedAt: "",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...over,
  };
}

function live(over: Partial<AsterismState> = {}, starred: string[] = []): AsterismState {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me" },
    tasteMemory: { ...base.tasteMemory, updatedAt: T1 },
    repos: Object.fromEntries(starred.map((name) => [name, repo(name)])),
    events: starred.map((name) => ({ login: "me", repo: name, starredAt: T1, starsWhenSeen: 1 })),
    ...over,
  };
}

describe("collections and usage status", () => {
  it("stamps only the touched collection and keeps the state on a no-op", () => {
    const state = live({
      starCollections: [
        { id: "a", name: "A", createdAt: T1, repoFullNames: [] },
        { id: "b", name: "B", createdAt: T1, repoFullNames: [] },
      ],
    });
    const next = updateStarCollections(state, (l) => bulkAssignCollection(l, "a", ["x/y"]), T2);
    expect(next.starCollections?.[0]).toMatchObject({ repoFullNames: ["x/y"], updatedAt: T2 });
    expect(next.starCollections?.[1].updatedAt).toBeUndefined();
    expect(updateStarCollections(state, (l) => createCollection(l, { name: "a" }), T2)).toBe(state);
  });

  it("records when a status changed, also when it is cleared", () => {
    const set = applyRepoUsageStatus(live(), "X/Y", "using", T1);
    expect(set.repoUsageStatus).toEqual({ "x/y": "using" });
    const cleared = applyRepoUsageStatus(set, "x/y", null, T2);
    expect(cleared.repoUsageStatus).toEqual({});
    expect(cleared.repoUsageStatusUpdatedAt).toEqual({ "x/y": T2 });
  });

  it("asks before a demo reset would delete collections", () => {
    const demo = createDemoState();
    expect(planResetToDemo(demo).needsConfirmation).toBe(false);
    const starCollections = [{ id: "a", name: "A", createdAt: T1, repoFullNames: [] }];
    expect(planResetToDemo({ ...demo, starCollections }).needsConfirmation).toBe(true);
  });
});

describe("auto-tagging", () => {
  const state = live(
    {
      decisions: {
        "a/tagged": { repo: "a/tagged", decision: "keep", decidedAt: T1, tags: ["Mine"], note: "n" },
      },
    },
    ["a/tagged", "b/untagged"],
  );

  it("defaults to untagged library repos and honours an explicit selection", () => {
    expect(selectAutoTagRepos(state).map((r) => r.fullName)).toEqual(["b/untagged"]);
    expect(selectAutoTagRepos(state, ["A/Tagged"]).map((r) => r.fullName)).toEqual(["a/tagged"]);
    expect(selectAutoTagRepos(state, ["no/metadata"])).toEqual([]);
  });

  it("adds to decisions or annotations without removing or duplicating tags", () => {
    const res = applyAutoTags(state, { "A/tagged": ["mine", "cli"], "b/untagged": ["llm", "rag"] });
    expect(res).toMatchObject({ taggedRepos: 2, addedTags: 3 });
    expect(res.state.decisions["a/tagged"]).toMatchObject({ tags: ["Mine", "cli"], note: "n" });
    expect(res.state.decisionAnnotations).toEqual({ "b/untagged": { tags: ["llm", "rag"] } });
    expect(collectTagVocabulary(res.state)).toEqual(["Mine", "cli", "llm", "rag"]);
    expect(applyAutoTags(res.state, { "b/untagged": ["LLM"] }).state).toBe(res.state);
  });
});

describe("release radar", () => {
  const item = (fullName: string, over: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem => ({
    fullName,
    tagName: "v2.0.0",
    name: "v2.0.0",
    publishedAt: T2,
    url: `https://github.com/${fullName}/releases/tag/v2.0.0`,
    isPrerelease: false,
    previousTag: "v1.0.0",
    impact: "major",
    isMajorVersion: true,
    hasBreakingChanges: false,
    excerpt: "",
    isNewSinceLastCheck: true,
    ...over,
  });
  const result = (over: Partial<ReleaseRadarResult>): ReleaseRadarResult => ({
    items: [],
    mode: "rest",
    stopped: null,
    noRelease: [],
    errors: [],
    skipped: [],
    seen: {},
    requests: 0,
    cacheHits: 0,
    ...over,
  });

  it("checks never-seen repos first, then the oldest, within the limit", () => {
    const state = live(
      {
        releaseRadar: {
          items: [],
          seen: {
            "a/new": { lastSeenTag: "v1", previousTag: null, checkedAt: T3 },
            "b/old": { lastSeenTag: "v3", previousTag: "v2", checkedAt: T1, releases: [{ tagName: "v3", publishedAt: T1 }] },
          },
        },
      },
      ["a/new", "B/old", "c/never"],
    );
    expect(planReleaseScan(state, 2)).toEqual([
      { fullName: "c/never", lastSeenTag: undefined, previousTag: undefined },
      { fullName: "B/old", lastSeenTag: "v3", previousTag: "v2", releases: [{ tagName: "v3", publishedAt: T1 }] },
    ]);
  });

  it("replaces answered repos and keeps the ones the scan did not reach", () => {
    const state = live(
      {
        releaseRadar: {
          items: [
            item("a/a", { tagName: "v1.0.0" }),
            item("b/skipped"),
            item("gone/repo"),
            item("c/expired", { publishedAt: "2026-01-01T00:00:00Z" }),
          ],
          seen: { "gone/repo": { lastSeenTag: "v2.0.0", previousTag: null } },
          lastCheckedAt: T1,
        },
      },
      ["A/a", "b/skipped", "c/expired", "d/none", "e/broken"],
    );
    const next = applyReleaseScan(
      state,
      result({
        items: [item("A/a")],
        seen: { "A/a": { lastSeenTag: "v2.0.0", previousTag: "v1.0.0" } },
        noRelease: ["d/none"],
        errors: [{ fullName: "e/broken", reason: "network" }],
        skipped: ["b/skipped"],
      }),
      T3,
    ).releaseRadar!;
    expect(next.items.map((i) => `${i.fullName}@${i.tagName}`)).toEqual(["A/a@v2.0.0", "b/skipped@v2.0.0"]);
    expect(next.lastCheckedAt).toBe(T3);
    expect(next.seen).toEqual({
      "a/a": { lastSeenTag: "v2.0.0", previousTag: "v1.0.0", checkedAt: T3, fullName: "A/a" },
      "d/none": { lastSeenTag: null, previousTag: null, checkedAt: T3, fullName: "d/none" },
      "e/broken": { lastSeenTag: null, previousTag: null, checkedAt: T3, fullName: "e/broken" },
    });
  });

  it("stores the release history and keeps it when a later scan fails", () => {
    const releases = [{ tagName: "v2.0.0", publishedAt: T2 }, { tagName: "v1.0.0", publishedAt: T1 }];
    const scanned = applyReleaseScan(
      live({}, ["A/a"]),
      result({ items: [item("A/a")], seen: { "A/a": { lastSeenTag: "v2.0.0", previousTag: null, releases } } }),
      T2,
    );
    expect(scanned.releaseRadar!.seen["a/a"].releases).toEqual(releases);
    const failed = applyReleaseScan(scanned, result({ errors: [{ fullName: "A/a", reason: "network" }] }), T3);
    expect(failed.releaseRadar!.seen["a/a"]).toMatchObject({ checkedAt: T3, releases });
    // And across a restart.
    const saved = JSON.parse(JSON.stringify(failed)) as AsterismState;
    expect(migrateAndNormalizeState(saved).releaseRadar!.seen["a/a"].releases).toEqual(releases);
  });

  it("reads the history of saved data defensively", () => {
    const load = (releases: unknown) =>
      migrateAndNormalizeState({
        version: 2,
        releaseRadar: { items: [], seen: { "a/a": { lastSeenTag: "v1", previousTag: null, releases } } },
      } as unknown as AsterismState).releaseRadar!.seen["a/a"];
    // Data from before the history has no such field, and gets none.
    for (const none of [undefined, null, "v1", 5, {}, [], [null, "v1", { tagName: "v1" }, { publishedAt: T1 }]]) {
      expect(load(none)).toEqual({ lastSeenTag: "v1", previousTag: null });
    }
    expect(
      load([
        { tagName: "v2-rc", publishedAt: T2, prerelease: true, url: "javascript:alert(1)" },
        { tagName: "v1", publishedAt: T1, prerelease: "yes" },
        { tagName: "v1", publishedAt: T2 },
        { tagName: "v0", publishedAt: "yesterday" },
      ]).releases,
    ).toEqual([
      { tagName: "v2-rc", publishedAt: T2, prerelease: true },
      { tagName: "v1", publishedAt: T1 },
    ]);
    const many = Array.from({ length: 5000 }, (_, i) => ({ tagName: `v${i}`, publishedAt: T1 }));
    expect(load(many).releases).toHaveLength(6);
  });

  it("changes nothing when the scan was stopped before any answer", () => {
    const state = live({}, ["a/a"]);
    expect(applyReleaseScan(state, result({ stopped: "auth", skipped: ["a/a"] }), T3)).toBe(state);
  });

  it("only calls new major or breaking releases notable", () => {
    const minor = { impact: "minor", isMajorVersion: false } as const;
    const names = selectNotableReleases([
      item("a/major"),
      item("b/seen", { isNewSinceLastCheck: false }),
      item("c/minor", minor),
      item("d/breaking", { ...minor, hasBreakingChanges: true }),
    ]).map((i) => i.fullName);
    expect(names).toEqual(["a/major", "d/breaking"]);
  });
});

describe("gist sync merge", () => {
  const remoteOf = (state: AsterismState, now = T3): GistSyncPayload =>
    JSON.parse(JSON.stringify(buildLocalGistPayload(state, now))) as GistSyncPayload;

  it("is a no-op for user content when the remote copy is our own upload", () => {
    const secret = `ghp_${"a".repeat(30)}`;
    const state = live(
      {
        decisions: {
          "a/a": {
            repo: "a/a",
            decision: "skip",
            decidedAt: T1,
            reason: "free text",
            note: ` has ${secret} `,
            tags: ["z", "a"],
            actionId: "act",
          },
        },
        decisionAnnotations: { "b/b": { note: "raw ", tags: ["t"] } },
        starCollections: [
          { id: "c1", name: "C", icon: "star", color: "red", createdAt: T1, repoFullNames: ["z/z", "a/a"] },
        ],
        repoUsageStatus: { "a/a": "using" },
      },
      ["a/a"],
    );
    const payload = remoteOf(state);
    expect(JSON.stringify(payload)).not.toContain(secret);
    const { state: next } = applyGistPull(state, payload, T3);
    expect(next.decisions).toEqual(state.decisions);
    expect(next.decisionAnnotations).toEqual(state.decisionAnnotations);
    expect(next.starCollections).toEqual(state.starCollections);
    expect(next.repoUsageStatus).toEqual(state.repoUsageStatus);
    expect(next.tasteMemory).toEqual(state.tasteMemory);
  });

  it("merges both devices, ignoring the case of names", () => {
    const local = live({
      decisions: {
        "Own/Repo": { repo: "Own/Repo", decision: "keep", decidedAt: T1, note: "mine", tags: ["x"] },
      },
      decisionAnnotations: { "c/c": { note: "local note" }, "d/d": { tags: ["kept-tag"] } },
      starCollections: [{ id: "l1", name: "AI", createdAt: T1, icon: "i", repoFullNames: ["a/a"] }],
      repoUsageStatus: { "a/a": "using", "b/b": "using" },
      repoUsageStatusUpdatedAt: { "a/a": T3, "b/b": T1 },
    });
    const remote = remoteOf(
      live({
        decisions: {
          "own/repo": { repo: "own/repo", decision: "skip", decidedAt: T2, reasonCode: "heavy", tags: ["y"] },
          "d/d": { repo: "d/d", decision: "keep", decidedAt: T2, note: "n" },
        },
        decisionAnnotations: { "c/c": { note: "remote note", tags: ["r"] } },
        starCollections: [
          { id: "r1", name: "ai", createdAt: T2, repoFullNames: ["b/b"] },
          { id: "r2", name: "Rust", createdAt: T2, repoFullNames: ["c/c"] },
        ],
        repoUsageStatus: { "a/a": "reference", "b/b": "reference" },
        repoUsageStatusUpdatedAt: { "a/a": T2, "b/b": T2 },
      }),
    );
    const { state: next, diff } = applyGistPull(local, remote, T3);
    expect(Object.keys(next.decisions).sort()).toEqual(["Own/Repo", "d/d"]);
    expect(next.decisions["Own/Repo"]).toEqual({
      repo: "Own/Repo",
      decision: "skip",
      decidedAt: T2,
      reasonCode: "heavy",
      note: "mine",
      tags: ["x", "y"],
    });
    expect(next.decisions["d/d"]).toMatchObject({ note: "n", tags: ["kept-tag"] });
    expect(next.decisionAnnotations).toEqual({ "c/c": { note: "local note", tags: ["r"] } });
    expect(next.starCollections?.map((c) => [c.id, c.icon, c.repoFullNames])).toEqual([
      ["l1", "i", ["a/a", "b/b"]],
      ["r2", undefined, ["c/c"]],
    ]);
    expect(next.repoUsageStatus).toEqual({ "a/a": "using", "b/b": "reference" });
    expect(diff).toMatchObject({ addedDecisions: 1, updatedDecisions: 1, addedCollections: 1 });
  });

  it("does not bring back a removed tastemaker, and keeps one the other device removed", () => {
    const base = live();
    const tm = (login: string) => ({ login, note: "", weight: 1 });
    const local = {
      ...base,
      config: { ...base.config, tastemakers: [tm("kept")], excludedTastemakers: ["removed"] },
    };
    const remote = remoteOf({
      ...base,
      config: { ...base.config, tastemakers: [tm("Removed"), tm("fresh")], excludedTastemakers: ["kept"] },
    });
    const { config } = applyGistPull(local, remote, T3).state;
    expect(config.tastemakers.map((t) => t.login)).toEqual(["kept", "fresh"]);
    expect(config.excludedTastemakers).toEqual(["removed"]);
  });

  it("lets only a newer taste memory flip preferences", () => {
    const withPref = (enabled: boolean, updatedAt: string) => {
      const base = live();
      const pref = { id: "p", label: "Rust", kind: "prefer", keywords: ["rust"], enabled, origin: "manual" } as const;
      return { ...base, tasteMemory: { ...base.tasteMemory, updatedAt, preferences: [{ ...pref, keywords: ["rust"] }] } };
    };
    const enabledAfter = (localAt: string, remoteAt: string) =>
      applyGistPull(withPref(true, localAt), remoteOf(withPref(false, remoteAt)), T3).state.tasteMemory
        .preferences[0].enabled;
    expect(enabledAfter(T2, T1)).toBe(true);
    expect(enabledAfter(T1, T2)).toBe(false);
  });

  it("survives malformed remote rows", () => {
    const remote = {
      ...remoteOf(live()),
      decisions: [null, { repo: "no-slash", status: "keep" }, { repo: "a/a", status: "keep", decidedAt: T1 }],
      decisionAnnotations: [{ note: 1 }, "x"],
      collections: [{ id: "x" }, 5, { id: "y", name: "Y", repos: ["bad", "a/a"] }],
      usageStatus: [{ repo: "a/a", status: "bogus" }, {}],
      tastemakers: [{ login: "bad login!" }, 3],
      excludedTastemakers: "nope",
      tasteMemory: { preferences: "nope" },
      smartLists: null,
    } as unknown as GistSyncPayload;
    const { state } = applyGistPull(live(), remote, T3);
    expect(Object.keys(state.decisions)).toEqual(["a/a"]);
    expect(state.starCollections).toMatchObject([{ id: "y", repoFullNames: ["a/a"] }]);
    expect(state.repoUsageStatus).toEqual({});
    expect(state.config.tastemakers).toEqual([]);
  });

  it("drops demo rows from uploads and before a pull", () => {
    const demo = migrateAndNormalizeState(createDemoState());
    const payload = buildLocalGistPayload(demo, T3);
    expect(payload.tastemakers).toEqual([]);
    expect(payload.decisions).toEqual([]);
    const { config } = applyGistPull(demo, remoteOf(live()), T3).state;
    expect(config).toMatchObject({ mode: "live", tastemakers: [] });
  });
});

describe("persisted Star Manager fields", () => {
  const full = (): AsterismState => {
    const state = recordGistSync(live({}, ["a/a"]), "abc123def456", "push", T2);
    return {
      ...state,
      starCollections: [
        { id: "c", name: "C", icon: "i", color: "#fff", createdAt: T1, updatedAt: T2, repoFullNames: ["a/a"] },
      ],
      repoUsageStatus: { "a/a": "using" },
      repoUsageStatusUpdatedAt: { "a/a": T2 },
      releaseRadar: {
        items: [
          {
            fullName: "a/a",
            tagName: "v1.0.0",
            name: "One",
            publishedAt: T2,
            url: "https://github.com/a/a/releases/tag/v1.0.0",
            isPrerelease: false,
            previousTag: null,
            impact: "initial",
            isMajorVersion: true,
            hasBreakingChanges: false,
            excerpt: "x",
            isNewSinceLastCheck: true,
          },
        ],
        seen: { "a/a": { lastSeenTag: "v1.0.0", previousTag: null, checkedAt: T2 } },
        lastCheckedAt: T2,
      },
    };
  };

  it("survives a JSON backup round trip, without any token", () => {
    const state = full();
    Object.assign(state.config.gistSync!, { token: "ghp_should_not_survive" });
    const res = classifyImportedJson(JSON.stringify(state, null, 2));
    if (res.kind !== "backup") throw new Error(JSON.stringify(res));
    const expected = full();
    for (const key of ["starCollections", "repoUsageStatus", "repoUsageStatusUpdatedAt", "releaseRadar"] as const) {
      expect(res.state[key], key).toEqual(expected[key]);
    }
    expect(res.state.config.gistSync).toEqual({
      gistId: "abc123def456",
      lastSyncedAt: T2,
      lastDirection: "push",
      writeVerified: true,
    });
  });

  it("leaves the fields absent for states that predate them", () => {
    const state = live();
    expect(state).not.toHaveProperty("starCollections");
    expect(state).not.toHaveProperty("repoUsageStatus");
    expect(state).not.toHaveProperty("releaseRadar");
    expect(state.config).not.toHaveProperty("gistSync");
  });

  it("repairs damaged rows", () => {
    const state = migrateAndNormalizeState({
      ...live(),
      config: { ...live().config, gistSync: { gistId: "../user", lastDirection: "sideways" } },
      starCollections: [
        null,
        { id: "", name: "x" },
        { id: "a", name: "  A  ", createdAt: T1, repoFullNames: ["a/a", "A/A", "bad", 3] },
        { id: "a", name: "duplicate id" },
      ],
      repoUsageStatus: { "A/B": "using", "c/d": "bogus", nope: "using" },
      repoUsageStatusUpdatedAt: { "a/b": "not a date" },
      releaseRadar: {
        items: [{ fullName: "a/a" }, { fullName: "a/a", tagName: "v1", publishedAt: T1, url: "javascript:x", impact: "?" }],
        seen: { "A/A": "v1", "b/b": 5 },
        lastCheckedAt: 7,
      },
    } as unknown as AsterismState);
    expect(state.config.gistSync).toBeUndefined();
    expect(state.starCollections).toEqual([{ id: "a", name: "A", createdAt: T1, repoFullNames: ["a/a"] }]);
    expect(state.repoUsageStatus).toEqual({ "a/b": "using" });
    expect(state.repoUsageStatusUpdatedAt).toEqual({});
    expect(state.releaseRadar?.items).toMatchObject([
      { url: "https://github.com/a/a/releases", impact: "initial" },
    ]);
    expect(state.releaseRadar?.seen).toEqual({ "a/a": { lastSeenTag: "v1", previousTag: null } });
    expect(state.releaseRadar).not.toHaveProperty("lastCheckedAt");
  });

  it("restores the rest of a backup whose field has the wrong type", () => {
    const res = classifyImportedJson(JSON.stringify({ ...live(), starCollections: {} }));
    expect(res).toMatchObject({ kind: "backup", state: { config: { me: live().config.me } } });
    expect(res.kind === "backup" && res.state.starCollections).toBeUndefined();
  });
});
