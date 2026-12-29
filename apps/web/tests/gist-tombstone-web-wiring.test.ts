// @vitest-environment happy-dom
/**
 * Removed tags, list members and decisions, and the auto-curation rules, synced between two
 * devices through one fake GitHub. The first part runs the real store hook on both devices; the
 * second drives the same transitions with fixed dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  GIST_SYNC_FILENAME,
  GIST_SYNC_MAX_TOMBSTONES,
  type AsterismState,
  type CurationRule,
  type GistSyncPayload,
  type HttpRequest,
  type HttpResponse,
} from "@asterism/core";

const persisted: { current: unknown } = { current: null };

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: async (req: HttpRequest) => fakeGithub(req) },
    bootstrap: async () => ({
      available: true,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: true,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");
const { applyAutoTags, applyGistPull, buildGistPushPayload, buildLocalGistPayload, updateStarCollections } =
  await import("../src/store/starManager");
const { applyDecision, applyDecisionNote, applyRestoreDecision, applyUndoDecision } = await import(
  "../src/store/stateTransitions"
);
const { applyCurationBatch, undoCurationBatch } = await import("../src/store/curationBatch");
const { bulkAssignCollection } = await import("../src/store/starCollections");
const { getGistSyncMeta, rememberGistContent } = await import("../src/store/gistSyncMeta");

const GIST_ID = "abc123def456";
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const T3 = "2026-01-03T00:00:00.000Z";
const T4 = "2026-01-04T00:00:00.000Z";
const T5 = "2026-01-05T00:00:00.000Z";
const SECRET = `ghp_${"aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5"}`;

/** The one gist of the fake GitHub. */
let gist: string | null = null;
const remote = () => JSON.parse(gist!) as GistSyncPayload;

function fakeGithub(req: HttpRequest): HttpResponse {
  const reply = (status: number, body: unknown) => ({ status, headers: {}, text: JSON.stringify(body) });
  if (req.url.endsWith("/user")) return reply(200, { id: 1, login: "me" });
  if (!req.url.startsWith("https://api.github.com/gists")) return reply(200, []);
  if (req.method !== "GET") {
    const body = JSON.parse(req.body!) as { files: Record<string, { content: string }> };
    gist = body.files[GIST_SYNC_FILENAME].content;
  }
  return reply(200, { id: GIST_ID, owner: { id: 1 }, public: false, files: { [GIST_SYNC_FILENAME]: { content: gist } } });
}

function live(over: Partial<AsterismState> = {}): AsterismState {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  const repo = (fullName: string) => ({
    fullName,
    description: "",
    language: "",
    stars: 1,
    topics: [],
    createdAt: "",
    pushedAt: "",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  });
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me", gistSync: { gistId: GIST_ID, ownerId: 1 } },
    repos: { "a/a": repo("a/a"), "b/b": repo("b/b"), "s/s": repo("s/s") },
    ...over,
  } as AsterismState;
}

const kept = (repo: string, tags: string[] = [], note = "", decidedAt = T1) => ({
  [repo]: { repo, decision: "keep" as const, decidedAt, note, tags },
});
const list = (repoFullNames: string[], over: object = {}) => ({
  id: "c1",
  name: "List",
  createdAt: T1,
  repoFullNames,
  ...over,
});
const rule = (id: string, over: Partial<CurationRule> = {}): CurationRule => ({
  id,
  name: `Rule ${id}`,
  enabled: true,
  conditions: { languages: ["Rust"] },
  actions: { addTags: ["rust"] },
  ...over,
});
const members = (state: AsterismState, id = "c1") =>
  state.starCollections?.find((c) => c.id === id)?.repoFullNames;
const ruleIds = (state: AsterismState) => state.curationRules?.map((r) => r.id);

beforeEach(() => {
  gist = null;
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

// ---------------------------------------------------------------------------
// The real store hook
// ---------------------------------------------------------------------------

async function device(state: AsterismState) {
  persisted.current = state;
  const hook = renderHook(() => useAsterism());
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(true);
  });
  const run = async (action: "pushGistSync" | "pullGistSync") => {
    await act(async () => {
      expect(await hook.result.current[action]()).toMatchObject({ ok: true });
    });
  };
  return {
    do: (change: (app: ReturnType<typeof useAsterism>) => void) => act(() => change(hook.result.current)),
    state: () => hook.result.current.state,
    push: () => run("pushGistSync"),
    pull: () => run("pullGistSync"),
  };
}

/** Two devices that start from the same, already synced library. */
async function pair(state: AsterismState) {
  gist = JSON.stringify(buildLocalGistPayload(state, T1));
  const a = await device(state);
  const b = await device(state);
  await a.push();
  await b.push();
  return { a, b };
}

type Device = Awaited<ReturnType<typeof device>>;

/** Every kind of sync in turn; whatever was removed must stay away through all of it. */
async function settle(a: Device, b: Device) {
  await a.push();
  await b.pull();
  await b.push();
  await a.pull();
  await a.push();
  await b.push();
}

describe("two devices with the real store", () => {
  it("removes a tag on the other device and never brings it back", async () => {
    const { a, b } = await pair(live({ decisions: kept("a/a", ["x", "y"], "note") }));
    a.do((app) => app.updateDecisionNote("a/a", "note", ["y"]));
    await a.push();
    await b.pull();
    expect(b.state().decisions["a/a"].tags).toEqual(["y"]);
    await settle(a, b);
    for (const state of [a.state(), b.state()]) {
      expect(state.decisions["a/a"]).toMatchObject({ tags: ["y"], note: "note", decidedAt: T1 });
    }
    expect(remote().tagRemovedAt).toMatchObject([{ repo: "a/a", tag: "x" }]);
  });

  it("takes a member out of the list on the other device and never brings it back", async () => {
    const { a, b } = await pair(live({ starCollections: [list(["a/a", "b/b"])] }));
    a.do((app) => app.toggleRepoCollection("c1", "b/b"));
    await a.push();
    await b.pull();
    expect(members(b.state())).toEqual(["a/a"]);
    await settle(a, b);
    for (const state of [a.state(), b.state()]) expect(members(state)).toEqual(["a/a"]);
    expect(remote().collectionMemberRemovedAt).toMatchObject([{ collectionId: "c1", repo: "b/b" }]);
  });

  it("clears an undone decision on the other device and never brings it back", async () => {
    const { a, b } = await pair(live({ decisions: { ...kept("a/a", ["x"], "why"), ...kept("b/b") } }));
    a.do((app) => app.undoDecision("a/a"));
    await a.push();
    await b.pull();
    expect(Object.keys(b.state().decisions)).toEqual(["b/b"]);
    await settle(a, b);
    for (const state of [a.state(), b.state()]) {
      expect(Object.keys(state.decisions)).toEqual(["b/b"]);
      expect(state.decisionAnnotations).toEqual({ "a/a": { note: "why", tags: ["x"] } });
    }
    expect(remote().decisionRemovedAt).toMatchObject([{ repo: "a/a" }]);
  });

  it("lets a tag, a member and a decision that came back later win", async () => {
    const { a, b } = await pair(
      live({
        decisions: { ...kept("a/a", ["x", "y"]), ...kept("b/b") },
        starCollections: [list(["a/a", "b/b"])],
      }),
    );
    a.do((app) => app.updateDecisionNote("a/a", "", ["y"]));
    a.do((app) => app.undoDecision("b/b"));
    a.do((app) => app.bulkAssignStarCollection("c1", ["b/b"], "remove"));
    await a.push();
    await b.pull();
    b.do((app) => app.updateDecisionNote("a/a", "", ["y", "x"]));
    b.do((app) => app.decide("b/b", "skip"));
    b.do((app) => app.toggleRepoCollection("c1", "b/b"));
    await b.push();
    await a.pull();
    await settle(a, b);
    for (const state of [a.state(), b.state()]) {
      expect(state.decisions["a/a"].tags?.slice().sort()).toEqual(["x", "y"]);
      expect(state.decisions["b/b"].decision).toBe("skip");
      expect(members(state)?.slice().sort()).toEqual(["a/a", "b/b"]);
    }
    expect(remote()).toMatchObject({ decisionRemovedAt: [], tagRemovedAt: [], collectionMemberRemovedAt: [] });
  });

  it("keeps the new curation rules of both devices", async () => {
    const { a, b } = await pair(live());
    a.do((app) => app.setCurationRules([rule("from-a", { stopOnMatch: true })]));
    b.do((app) => app.setCurationRules([rule("from-b")]));
    await a.push();
    await b.pull();
    expect(b.state().curationRules).toEqual([rule("from-b"), rule("from-a", { stopOnMatch: true })]);
    await b.push();
    await a.pull();
    expect(a.state().curationRules).toEqual([rule("from-a", { stopOnMatch: true }), rule("from-b")]);
  });

  it("passes on the edit of a rule, and keeps a deleted one deleted when it uploads", async () => {
    const { a, b } = await pair(live({ curationRules: [rule("r"), rule("s")] }));
    a.do((app) => app.setCurationRules([rule("r", { enabled: false }), rule("s")]));
    await a.push();
    await b.push();
    expect(b.state().curationRules).toEqual([rule("r", { enabled: false }), rule("s")]);
    b.do((app) => app.setCurationRules([]));
    await b.push();
    expect(ruleIds(b.state())).toEqual([]);
    expect(remote().curationRules).toEqual([]);
  });

  it("undoes the last decision with the shortcut on both devices", async () => {
    const { a, b } = await pair(live());
    a.do((app) => app.decide("a/a", "keep"));
    await a.push();
    await b.pull();
    expect(b.state().decisions["a/a"].decision).toBe("keep");
    a.do((app) => void app.undoLastDecision());
    await settle(a, b);
    for (const state of [a.state(), b.state()]) expect(state.decisions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// The same transitions with fixed dates
// ---------------------------------------------------------------------------

const wire = (payload: GistSyncPayload) => JSON.parse(JSON.stringify(payload)) as GistSyncPayload;
/** A device that has uploaded exactly this state. */
const synced = (state: AsterismState) => rememberGistContent(state, buildLocalGistPayload(state, T1));
const pull = (state: AsterismState, from: AsterismState, now: string) =>
  applyGistPull(state, wire(buildLocalGistPayload(from, now)), now).state;
/** What a device writes to a gist holding the upload of `from`, and its state after it. */
function push(state: AsterismState, from: AsterismState, now: string) {
  const payload = wire(buildLocalGistPayload(from, now));
  const next = applyGistPull(state, payload, now, { keepLocalRemovals: true }).state;
  return { state: next, payload: wire(buildGistPushPayload(next, payload, now)) };
}
const reload = (state: AsterismState) => migrateAndNormalizeState(wire(state as never) as never);
const take = (state: AsterismState, repos: string[], now: string, mode: "add" | "remove" = "remove") =>
  updateStarCollections(state, (all) => bulkAssignCollection(all, "c1", repos, mode), now);

describe("recording removals", () => {
  it("dates an undone decision and drops the record when it is decided again", () => {
    const undone = applyUndoDecision(live({ decisions: kept("A/a") }), "A/a", T2);
    expect(getGistSyncMeta(undone).decisionRemovedAt).toEqual([{ repo: "a/a", removedAt: T2 }]);
    const again = applyDecision(undone, "A/a", "skip", undefined, T3);
    expect(getGistSyncMeta(again).decisionRemovedAt).toEqual([]);
    expect(buildLocalGistPayload(again, T3).decisions[0].decidedAt).toBe(T3);
  });

  it("records nothing for a repository without a decision", () => {
    expect(getGistSyncMeta(applyUndoDecision(live(), "a/a", T2))).toEqual({});
  });

  it("dates a removed tag and drops the record when the tag is added again", () => {
    const state = live({ decisions: kept("a/a", ["Rust", "cli"]) });
    const without = applyDecisionNote(state, "a/a", "", ["cli"], T2);
    expect(getGistSyncMeta(without).tagRemovedAt).toEqual([{ repo: "a/a", tag: "rust", removedAt: T2 }]);
    const again = applyDecisionNote(without, "a/a", "", ["cli", "RUST"], T3);
    expect(getGistSyncMeta(again).tagRemovedAt).toEqual([]);
  });

  it("does not count another spelling of a tag as a removal", () => {
    const state = applyDecisionNote(live({ decisions: kept("a/a", ["Rust"]) }), "a/a", "", ["rust"], T2);
    expect(getGistSyncMeta(state).tagRemovedAt).toBeUndefined();
  });

  it("records a removed tag of a repository without a decision", () => {
    const state = live({ decisionAnnotations: { "s/s": { tags: ["x", "y"] } } });
    const without = applyDecisionNote(state, "s/s", "", ["y"], T2);
    expect(getGistSyncMeta(without).tagRemovedAt).toEqual([{ repo: "s/s", tag: "x", removedAt: T2 }]);
    const again = applyDecisionNote(without, "s/s", "", ["x", "y"], T3);
    expect(getGistSyncMeta(again).tagRemovedAt).toEqual([]);
  });

  it("dates a removed member and drops the record when it is added again", () => {
    const without = take(live({ starCollections: [list(["A/a", "b/b"])] }), ["a/a"], T2);
    expect(getGistSyncMeta(without).collectionMemberRemovedAt).toEqual([
      { collectionId: "c1", repo: "a/a", removedAt: T2 },
    ]);
    const again = take(without, ["a/a"], T3, "add");
    expect(getGistSyncMeta(again).collectionMemberRemovedAt).toEqual([]);
    expect(again.starCollections?.[0].updatedAt).toBe(T3);
  });

  it("records what undoing a curation batch takes back, and nothing for a deleted list", () => {
    const state = live({ decisions: kept("a/a"), starCollections: [list(["b/b"])] });
    const additions = [{ fullName: "a/a", tags: ["x"], lists: ["List", "New"] }];
    const { state: done, run } = applyCurationBatch(state, additions, T2, () => "c2");
    const undone = undoCurationBatch(done, run, T3);
    expect(getGistSyncMeta(undone)).toMatchObject({
      tagRemovedAt: [{ repo: "a/a", tag: "x", removedAt: T3 }],
      collectionMemberRemovedAt: [{ collectionId: "c1", repo: "a/a", removedAt: T3 }],
      removedCollections: [{ id: "c2" }],
    });
  });

  it("records a removal later than a row dated by a clock that runs ahead", () => {
    const state = live({ decisions: kept("a/a", ["x"], "", T4), starCollections: [list(["a/a"], { updatedAt: T4 })] });
    const other = state;
    let mine = applyDecisionNote(state, "a/a", "", [], T2);
    mine = take(mine, ["a/a"], T2);
    const onB = pull(other, mine, T5);
    expect(onB.decisions["a/a"].tags).toEqual([]);
    expect(members(onB)).toEqual([]);
  });

  it("lets an item come back although the removal is dated in the future", () => {
    const start = live({ decisions: { ...kept("a/a", ["x"]), ...kept("b/b") }, starCollections: [list(["a/a"])] });
    let gone = applyDecisionNote(start, "a/a", "", [], T4);
    gone = applyUndoDecision(take(gone, ["a/a"], T4), "b/b", T4);
    let back = applyDecisionNote(pull(start, gone, T4), "a/a", "", ["x"], T2);
    back = applyDecision(take(back, ["a/a"], T2, "add"), "b/b", "keep", undefined, T2);
    const onA = pull(gone, back, T5);
    expect(onA.decisions["a/a"].tags).toEqual(["x"]);
    expect(onA.decisions["b/b"]).toBeDefined();
    expect(members(onA)).toEqual(["a/a"]);
  });

  it("keeps the newest removals up to the limit", () => {
    const names = Array.from({ length: GIST_SYNC_MAX_TOMBSTONES + 5 }, (_, i) => `o/r${i}`);
    const full = take(live({ starCollections: [list([...names, "z/z"])] }), names, T2);
    expect(getGistSyncMeta(full).collectionMemberRemovedAt).toHaveLength(GIST_SYNC_MAX_TOMBSTONES);
    const more = getGistSyncMeta(take(full, ["z/z"], T3)).collectionMemberRemovedAt!;
    expect(more).toHaveLength(GIST_SYNC_MAX_TOMBSTONES);
    expect(more.some((tomb) => tomb.repo === "z/z")).toBe(true);
  });

  it("records nothing in the demo, whose rows say nothing about the real library", () => {
    const demo = live({ demoSeed: true, decisions: kept("a/a", ["x"]), starCollections: [list(["a/a"])] });
    let state = applyDecisionNote(demo, "a/a", "", [], T2);
    state = applyUndoDecision(take(state, ["a/a"], T2), "a/a", T2);
    expect(getGistSyncMeta(state)).not.toHaveProperty("tagRemovedAt");
    expect(getGistSyncMeta(state)).not.toHaveProperty("decisionRemovedAt");
    expect(getGistSyncMeta(state)).not.toHaveProperty("collectionMemberRemovedAt");
  });
});

describe("storage", () => {
  it("survives a reload", () => {
    let state = live({ decisions: { ...kept("a/a", ["x"]), ...kept("b/b") }, starCollections: [list(["a/a"])] });
    state = applyUndoDecision(applyDecisionNote(state, "a/a", "", [], T2), "b/b", T2);
    state = take(state, ["a/a"], T2);
    const { decisionRemovedAt, tagRemovedAt, collectionMemberRemovedAt } = getGistSyncMeta(reload(state));
    expect({ decisionRemovedAt, tagRemovedAt, collectionMemberRemovedAt }).toEqual({
      decisionRemovedAt: [{ repo: "b/b", removedAt: T2 }],
      tagRemovedAt: [{ repo: "a/a", tag: "x", removedAt: T2 }],
      collectionMemberRemovedAt: [{ collectionId: "c1", repo: "a/a", removedAt: T2 }],
    });
  });

  it("drops damaged and prototype-polluting rows and applies the limit", () => {
    const removedAt = T2;
    const many = Array.from({ length: GIST_SYNC_MAX_TOMBSTONES + 10 }, (_, i) => ({ repo: `o/r${i}`, removedAt }));
    const raw = JSON.stringify({
      ...live(),
      gistSyncMeta: {
        decisionRemovedAt: [null, 5, { repo: "__proto__", removedAt }, { repo: "a/a", removedAt: "?" }, ...many],
        tagRemovedAt: [{ repo: "a/a", tag: "__proto__", removedAt }, { repo: "a/a", tag: "ok", removedAt }],
        collectionMemberRemovedAt: [
          { collectionId: "constructor", repo: "a/a", removedAt },
          { collectionId: "c1", repo: "a/a", removedAt, polluted: 1 },
        ],
      },
    });
    const meta = getGistSyncMeta(migrateAndNormalizeState(JSON.parse(raw) as AsterismState));
    expect(meta.decisionRemovedAt).toHaveLength(GIST_SYNC_MAX_TOMBSTONES);
    expect(meta.tagRemovedAt).toEqual([{ repo: "a/a", tag: "ok", removedAt }]);
    expect(meta.collectionMemberRemovedAt).toEqual([{ collectionId: "c1", repo: "a/a", removedAt }]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("ignores fields of the wrong type", () => {
    const state = { ...live(), gistSyncMeta: { decisionRemovedAt: {}, tagRemovedAt: "x", collectionMemberRemovedAt: 1 } };
    expect(getGistSyncMeta(migrateAndNormalizeState(state as unknown as AsterismState))).toEqual({});
  });
});

describe("merging removals", () => {
  const base = synced(
    live({ decisions: { ...kept("a/a", ["x", "y"], "n"), ...kept("b/b") }, starCollections: [list(["a/a", "b/b"])] }),
  );

  it("matches names ignoring case", () => {
    const other = live({ decisions: kept("A/A", ["X"]), starCollections: [list(["A/A"])] });
    let mine = applyDecisionNote(live({ decisions: kept("a/a", ["x"]), starCollections: [list(["a/a"])] }), "a/a", "", [], T2);
    mine = take(mine, ["a/a"], T2);
    const onB = pull(other, mine, T3);
    expect(onB.decisions["A/A"].tags).toEqual([]);
    expect(members(onB)).toEqual([]);
    const undone = pull(onB, applyUndoDecision(mine, "a/a", T3), T4);
    expect(undone.decisions).toEqual({});
  });

  it("lets a decision made after the removal stay", () => {
    const redecided = applyDecision(base, "b/b", "skip", undefined, T3);
    const onB = pull(redecided, applyUndoDecision(base, "b/b", T2), T4);
    expect(onB.decisions["b/b"]).toMatchObject({ decision: "skip", decidedAt: T3 });
    expect(getGistSyncMeta(onB).decisionRemovedAt).toEqual([]);
  });

  it("keeps a note this device had not uploaded yet when the decision is undone elsewhere", () => {
    const edited = applyDecisionNote(base, "a/a", "only here", ["y"], T2);
    const onB = pull(edited, applyUndoDecision(base, "a/a", T3), T4);
    expect(onB.decisions["a/a"]).toBeUndefined();
    expect(onB.decisionAnnotations?.["a/a"].note).toBe("only here");
  });

  it("does not bring a removed tag back from the annotation of the other device", () => {
    const undecided = synced(live({ decisionAnnotations: { "a/a": { note: "n", tags: ["x", "y"] } } }));
    const decided = applyDecisionNote(applyDecision(undecided, "a/a", "keep", undefined, T2), "a/a", "n", ["y"], T3);
    const onB = pull(undecided, decided, T4);
    expect(onB.decisions["a/a"].tags).toEqual(["y"]);
    expect(onB.decisionAnnotations).toEqual({});
  });

  it("removes a tag of a repository without a decision on both devices", () => {
    const start = synced(live({ decisionAnnotations: { "s/s": { tags: ["x"] }, "a/a": { tags: ["k"] } } }));
    const mine = applyDecisionNote(start, "s/s", "", [], T2);
    const onB = pull(start, mine, T3);
    expect(onB.decisionAnnotations).toEqual({ "a/a": { tags: ["k"] } });
    // The gist still holds the tag; pulling it does not undo the removal.
    expect(pull(mine, start, T3).decisionAnnotations).toEqual({ "a/a": { tags: ["k"] } });
  });

  it("keeps a tag this device added to an undecided repository meanwhile", () => {
    const start = synced(live({ decisionAnnotations: { "s/s": { tags: ["x"] } } }));
    const mine = applyDecisionNote(start, "s/s", "", [], T2);
    const edited = applyDecisionNote(start, "s/s", "", ["x", "z"], T3);
    expect(pull(edited, mine, T4).decisionAnnotations?.["s/s"].tags).toEqual(["x", "z"]);
  });

  it("applies a removal to a list both devices created under the same name", () => {
    const other = live({ starCollections: [list(["a/a", "b/b"], { id: "c9" })] });
    const onB = pull(other, take(base, ["b/b"], T2), T3);
    expect(members(onB, "c9")).toEqual(["a/a"]);
    expect(getGistSyncMeta(onB).collectionMemberRemovedAt).toEqual([
      { collectionId: "c9", repo: "b/b", removedAt: T2 },
    ]);
  });

  it("keeps the icon, color and order of a list it takes a member from", () => {
    const styled = live({ starCollections: [list(["b/b", "a/a"], { icon: "*", color: "red" })] });
    const onB = pull(styled, take(base, ["a/a"], T2), T3);
    expect(onB.starCollections).toEqual([list(["b/b"], { icon: "*", color: "red", updatedAt: T2 })]);
  });

  it("passes the date of a returned member on, so that a third device keeps it", () => {
    const gone = take(base, ["b/b"], T2);
    const back = take(gone, ["b/b"], T3, "add");
    const onB = pull(base, back, T4);
    expect(members(pull(gone, onB, T5))?.slice().sort()).toEqual(["a/a", "b/b"]);
  });

  it("counts a tag that rules or auto-tagging add again as returned", () => {
    const gone = applyDecisionNote(base, "a/a", "n", ["y"], T2);
    const tagged = applyAutoTags(gone, { "a/a": ["x"] }, T3).state;
    const additions = [{ fullName: "a/a", tags: ["x"], lists: [] }];
    const curated = applyCurationBatch(gone, additions, T3, () => "new").state;
    for (const back of [tagged, curated]) {
      const { state: next, payload } = push(back, gone, T4);
      expect(payload.tagRemovedAt).toEqual([]);
      expect(applyGistPull(gone, payload, T5).state.decisions["a/a"].tags).toContain("x");
      expect(next.decisions["a/a"].tags).toContain("x");
    }
  });

  it("brings back the decision before the last one on both devices", () => {
    const skipped = applyDecision(base, "b/b", "skip", undefined, T2);
    const onB = pull(base, skipped, T2);
    const restored = applyRestoreDecision(skipped, "b/b", base.decisions["b/b"], T3);
    expect(restored.decisions["b/b"].decidedAt).toBe(T1);
    expect(pull(onB, restored, T4).decisions["b/b"].decision).toBe("keep");
  });

  it("changes nothing when the same gist is pulled again", () => {
    const mine = applyUndoDecision(take(applyDecisionNote(base, "a/a", "n", ["y"], T2), ["a/a"], T2), "b/b", T2);
    const once = pull(base, mine, T3);
    expect(pull(once, mine, T3)).toEqual(once);
  });
});

describe("curation rules", () => {
  it("replaces a rule only when it was not edited here", () => {
    const start = synced(live({ curationRules: [rule("r"), rule("s")] }));
    const edit = (name: string) => ({ ...start, curationRules: [rule("r", { name }), rule("s")] });
    expect(pull(start, edit("A"), T2).curationRules?.map((r) => r.name)).toEqual(["A", "Rule s"]);
    expect(pull(edit("B"), edit("A"), T2).curationRules?.[0].name).toBe("B");
    expect(pull(edit("B"), start, T2).curationRules?.[0].name).toBe("B");
  });

  it("never uploads a rule with a token, and keeps it here", () => {
    const secret = rule("secret", { conditions: { keywordsAny: [SECRET] } });
    const mine = live({ curationRules: [secret, rule("r")] });
    const payload = buildLocalGistPayload(mine, T2);
    expect(JSON.stringify(payload)).not.toContain(SECRET);
    expect(payload.curationRules).toEqual([rule("r")]);
    const other = live({ curationRules: [rule("s")] });
    expect(ruleIds(pull(mine, other, T3))).toEqual(["secret", "r", "s"]);
  });

  it("drops damaged rules of a gist", () => {
    const payload = { ...wire(buildLocalGistPayload(live(), T2)), curationRules: [null, { id: "__proto__" }, rule("r")] };
    const { state } = applyGistPull(live(), payload as unknown as GistSyncPayload, T3);
    expect(state.curationRules).toEqual([rule("r")]);
  });
});

describe("gists written by older versions", () => {
  const old = (state: AsterismState) => {
    const { decisionRemovedAt: _d, tagRemovedAt: _t, collectionMemberRemovedAt: _c, curationRules: _r, ...rest } = wire(
      buildLocalGistPayload(state, T2),
    );
    return rest as GistSyncPayload;
  };

  it("change nothing about local rules, tags, lists and decisions", () => {
    const state = live({
      decisions: kept("a/a", ["x"]),
      starCollections: [list(["a/a"])],
      curationRules: [rule("r")],
    });
    const { state: next } = applyGistPull(state, old(live()), T3);
    expect(next.decisions).toEqual(state.decisions);
    expect(next.starCollections).toEqual(state.starCollections);
    expect(next.curationRules).toEqual(state.curationRules);
  });

  it("add no new fields when this device has none either", () => {
    // One state for both payloads: each `live()` stamps its taste memory with the current time.
    const mine = live();
    const { state } = applyGistPull(mine, old(mine), T3);
    expect(state).not.toHaveProperty("curationRules");
    expect(getGistSyncMeta(state)).not.toHaveProperty("tagRemovedAt");
    expect(old(mine)).toEqual(wire(buildLocalGistPayload(mine, T2)));
  });

  it("cannot undo a removal recorded here", () => {
    const start = live({ decisions: { ...kept("a/a", ["x"]), ...kept("b/b") }, starCollections: [list(["a/a"])] });
    let mine = applyDecisionNote(start, "a/a", "", [], T2);
    mine = applyUndoDecision(take(mine, ["a/a"], T2), "b/b", T2);
    const { state } = applyGistPull(mine, old(start), T3);
    expect(Object.keys(state.decisions)).toEqual(["a/a"]);
    expect(state.decisions["a/a"].tags).toEqual([]);
    expect(members(state)).toEqual([]);
  });
});
