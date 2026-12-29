// @vitest-environment happy-dom
/**
 * The Gist sync studio against the real store hook, a real localStorage and one fake GitHub. Two
 * devices take turns; everything that would reach the network is recorded.
 */
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIST_SYNC_FILENAME,
  buildGistSyncPayload,
  gistConflictId,
  type AsterismState,
  type GistSyncPayload,
  type GistConflictChoice,
  type HttpRequest,
  type HttpResponse,
  type PreferenceKey,
  type PreferenceSnapshot,
  type SmartCollection,
} from "@asterism/core";

const persisted: { current: unknown } = { current: null };
/** What the storage did with the main state. */
let saveState: (state: AsterismState) => Promise<void> = async () => {};
let bridgeHasToken = true;
let requests: HttpRequest[] = [];
let respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: (state: AsterismState) => saveState(state),
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        requests.push(req);
        return respond(req);
      },
    },
    bootstrap: async () => ({
      available: true,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: bridgeHasToken,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");
const { getGistSyncMeta } = await import("../src/store/gistSyncMeta");
const { createGist, previewGist, syncGist, unlinkGist, withoutGist } = await import(
  "../src/store/gistStudio"
);
const { syncGistAutomatically } = await import("../src/store/gistStudio");
const { flushAutosave } = await import("../src/store/backupRestoreFlow");
const { readCurationHabitTargets, writeCurationHabitTargets } = await import("../src/lib/curationHabitStorage");
const { readPreferenceChoices, writeAsSync } = await import("../src/lib/preferenceWrites");
const { readAppearancePreferences } = await import("../src/lib/appearancePreferences");
const { GistAutoSyncRuntime } = await import("../src/store/GistAutoSyncRuntime");
const {
  GIST_AUTO_CHECK, getGistAutoStatus, gistAutoNeedsHistoryReview, gistAutoPending, rememberGistAutoHistoryReview, rememberGistAutoPending,
} = await import("../src/store/gistAutoStatus");
const { readReadingQueue, writeReadingQueue, MAX_READING_QUEUE_ITEMS } = await import(
  "../src/lib/readingQueue"
);
const { readSmartCollections, writeSmartCollections } = await import("../src/lib/smartCollectionStorage");
const { noteGistPending, readGistSyncJournal } = await import("../src/store/gistSyncJournal");
type Preview = Extract<Awaited<ReturnType<typeof previewGist>>, { gistId: string }>;
type Mode = "merge" | "push" | "pull";

const GIST_ID = "abc123def456";
const GIST_URL = `https://api.github.com/gists/${GIST_ID}`;
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const TOKEN = `ghp_${"k".repeat(36)}`;

const reply = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: { "x-ratelimit-remaining": "4000" },
  text: JSON.stringify(body),
});

/** The one gist of the fake GitHub; null until it is created. */
const gist = { content: null as string | null, isPublic: false as unknown };
const remote = () => JSON.parse(gist.content!) as GistSyncPayload;
const gistResponse = () =>
  reply(200, {
    id: GIST_ID,
    owner: { id: 1 },
    public: gist.isPublic,
    html_url: `https://gist.github.com/${GIST_ID}`,
    files: { [GIST_SYNC_FILENAME]: { content: gist.content } },
  });

const ACCOUNT = reply(200, { login: "me", id: 1 });
function fakeGithub(req: HttpRequest): HttpResponse {
  if (req.url === "https://api.github.com/user") return ACCOUNT;
  if (!req.url.startsWith("https://api.github.com/gists")) return reply(200, []);
  if (req.method === "GET") return gist.content === null ? reply(404, {}) : gistResponse();
  const body = JSON.parse(req.body!) as { files: Record<string, { content: string }> };
  gist.content = body.files[GIST_SYNC_FILENAME].content;
  return gistResponse();
}
const gistCalls = () =>
  requests.filter((r) => r.url.startsWith("https://api.github.com/gists")).map((r) => r.method);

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
function live(over: Partial<AsterismState> = {}, gistId?: string): AsterismState {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me", ...(gistId && { gistSync: { gistId } }) },
    repos: { "a/a": repo("a/a"), "b/b": repo("b/b"), "s/s": repo("s/s") },
    ...over,
  };
}
const kept = (name: string, note: string, decidedAt = T1, tags: string[] = []) => ({
  [name]: { repo: name, decision: "keep" as const, decidedAt, note, tags },
});
const goal = (fullName: string, goalNote = "", status: "queued" | "reading" | "done" = "queued") => ({
  fullName,
  status,
  goalNote,
  addedAt: T1,
  updatedAt: T1,
});
const smart = (id: string, name: string): SmartCollection => ({ id, name, rules: { languagesIn: ["Rust"] } });

/** What a device keeps besides the store: its lists and its preferences. */
interface Device {
  state: AsterismState;
  storage: Record<string, string>;
  preferences: PreferenceSnapshot;
}
const newDevice = (
  state: AsterismState,
  { queue = [], collections = [], preferences = {} }: {
    queue?: Parameters<typeof writeReadingQueue>[0];
    collections?: SmartCollection[];
    preferences?: PreferenceSnapshot;
  } = {},
): Device => {
  localStorage.clear();
  writeReadingQueue(queue);
  writeSmartCollections(collections);
  return { state, storage: { ...localStorage }, preferences };
};

const keysOf = (changes: PreferenceSnapshot) => Object.keys(changes) as PreferenceKey[];

/** Opens a device, lets it work, and keeps what it has at the end. */
async function on<T>(device: Device, work: (tools: Tools) => Promise<T>): Promise<T> {
  localStorage.clear();
  for (const [key, value] of Object.entries(device.storage)) localStorage.setItem(key, value);
  persisted.current = device.state;
  const hook = renderHook(() => useAsterism());
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(true);
  });
  const access = {
    read: () => device.preferences,
    apply: (changes: PreferenceSnapshot) => {
      device.preferences = { ...device.preferences, ...changes };
      return { saved: keysOf(changes), failed: [] };
    },
  };
  const during = async <R,>(task: () => Promise<R>): Promise<R> => {
    let result!: R;
    await act(async () => {
      result = await task();
    });
    return result;
  };
  const preview = async (gistId?: string, prefs: Parameters<typeof previewGist>[1] = access) => {
    const result = await during(() => previewGist(gistId, prefs));
    if (!("gistId" in result)) throw new Error(`no preview: ${result.code}`);
    return result;
  };
  const tools: Tools = {
    app: () => hook.result.current,
    preview,
    tryPreview: (gistId) => during(() => previewGist(gistId, access)),
    create: () => during(() => createGist(access)),
    confirm: (shown, mode, acknowledged = false, prefs = access, choices) =>
      during(() => syncGist({ preview: shown, mode, acknowledged, choices }, prefs)),
    sync: async (mode, acknowledged = false) =>
      during(async () => syncGist({ preview: await preview(), mode, acknowledged }, access)),
    unlink: () => during(unlinkGist),
    auto: (options, prefs = access) => during(() => syncGistAutomatically({
      gistId: GIST_ID,
      push: false,
      trigger: "foreground",
      isCurrent: () => true,
      canPush: () => true,
      onCheck: () => {},
      onSync: () => {},
      onApply: () => {},
      ...options,
    }, prefs)),
  };
  try {
    return await work(tools);
  } finally {
    device.state = hook.result.current.state;
    device.storage = { ...localStorage };
    hook.unmount();
  }
}
interface Tools {
  app: () => ReturnType<typeof useAsterism>;
  preview: (gistId?: string, prefs?: Parameters<typeof previewGist>[1]) => Promise<Preview>;
  tryPreview: (gistId?: string) => ReturnType<typeof previewGist>;
  create: () => ReturnType<typeof createGist>;
  confirm: (shown: Preview, mode: Mode, acknowledged?: boolean, prefs?: Parameters<typeof syncGist>[1],
    choices?: Record<string, GistConflictChoice>) => ReturnType<typeof syncGist>;
  sync: (mode: Mode, acknowledged?: boolean) => ReturnType<typeof syncGist>;
  unlink: () => ReturnType<typeof unlinkGist>;
  auto: (
    options?: Partial<Parameters<typeof syncGistAutomatically>[0]>,
    prefs?: Parameters<typeof syncGistAutomatically>[1],
  ) => ReturnType<typeof syncGistAutomatically>;
}

/** Two devices with the same content, both linked to the gist. */
async function pair(state: AsterismState, lists: Parameters<typeof newDevice>[1] = {}) {
  const [a, b] = [newDevice(state, lists), newDevice(state, lists)];
  await on(a, (t) => t.create());
  await on(b, async (t) => {
    expect(await t.confirm(await t.preview(GIST_ID), "pull", true)).toMatchObject({ ok: true });
  });
  requests = [];
  return { a, b };
}

const noteOf = ({ state }: Device, name: string) =>
  state.decisions[name]?.note ?? state.decisionAnnotations?.[name]?.note;

beforeEach(() => {
  gist.content = null;
  gist.isPublic = false;
  bridgeHasToken = true;
  requests = [];
  respond = fakeGithub;
  saveState = async () => {};
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
});

describe("creating and linking", () => {
  it("creates a private gist with every section and links it", async () => {
    const a = newDevice(live({ decisions: kept("a/a", "why", T1, ["cli"]) }), {
      queue: [goal("b/b", "read the docs")],
      collections: [smart("sc1", "Rust tools")],
      preferences: { "appearance.accent": "rose" },
    });
    const done = await on(a, (t) => t.create());
    expect(done).toMatchObject({ ok: true, mode: "create", gistId: GIST_ID, stored: true });
    expect(gistCalls()).toEqual(["POST"]);
    expect(JSON.parse(requests.find((r) => r.method === "POST")!.body!)).toMatchObject({ public: false });
    expect(remote()).toMatchObject({
      schemaVersion: 1,
      decisions: [{ repo: "a/a", note: "why", tags: ["cli"] }],
      readingQueue: [{ repo: "b/b", goalNote: "read the docs" }],
      smartCollections: [{ id: "sc1", name: "Rust tools" }],
      preferences: { "appearance.accent": "rose" },
    });
    expect(a.state.config.gistSync).toMatchObject({ gistId: GIST_ID, lastDirection: "push" });
  });

  it("does not create a second gist beside the linked one", async () => {
    const { a } = await pair(live());
    expect(await on(a, (t) => t.create())).toMatchObject({ ok: false });
    expect(gistCalls()).toEqual([]);
  });

  it("explains a token without the gist scope", async () => {
    respond = (req) => (req.method === "POST" ? reply(404, {}) : ACCOUNT);
    const a = newDevice(live());
    expect(await on(a, (t) => t.create())).toEqual({ ok: false, code: "gist_sync.missing_scope" });
    expect(a.state.config.gistSync).toBeUndefined();
  });

  it("asks for a token before any request", async () => {
    bridgeHasToken = false;
    await on(newDevice(live()), async (t) => {
      const failure = { ok: false, code: "gist_sync.unauthorized" };
      expect(await t.create()).toEqual(failure);
      expect(await t.tryPreview(GIST_ID)).toEqual(failure);
    });
    expect(gistCalls()).toEqual([]);
  });

  it("previews another device's gist without changing or linking anything", async () => {
    await on(newDevice(live({ decisions: kept("a/a", "from A") })), (t) => t.create());
    const before = gist.content;
    const b = newDevice(live({ decisions: kept("b/b", "from B") }), { queue: [goal("s/s")] });
    const [state, storage] = [b.state, b.storage];
    requests = [];
    const preview = await on(b, (t) => t.preview(GIST_ID));
    expect(preview).toMatchObject({ gistId: GIST_ID, linked: false });
    expect(preview.comparison.sections.find((s) => s.section === "notes")).toMatchObject({
      localOnly: 1,
      remoteOnly: 1,
    });
    expect(gistCalls()).toEqual(["GET"]);
    expect(gist.content).toBe(before);
    expect(b.state.decisions).toEqual(state.decisions);
    expect(b.state.config.gistSync).toBeUndefined();
    expect(b.storage).toEqual(storage);
  });

  it.each([true, undefined, "false"])("refuses a gist whose public flag is %s", async (flag) => {
    const { a } = await pair(live({ decisions: kept("a/a", "private") }));
    const shown = await on(a, (t) => t.preview());
    gist.isPublic = flag;
    requests = [];
    await on(a, async (t) => {
      const refusal = { ok: false, code: "gist_sync.public_gist" };
      expect(await t.tryPreview()).toEqual(refusal);
      // Made public between the preview and the confirmation.
      for (const mode of ["merge", "push", "pull"] as const) {
        expect(await t.confirm(shown, mode, true)).toEqual(refusal);
      }
    });
    expect(new Set(gistCalls())).toEqual(new Set(["GET"]));
  });

  it("refuses a malformed id without a request", async () => {
    await on(newDevice(live()), async (t) => {
      expect(await t.tryPreview("../user")).toEqual({ ok: false, code: "gist_sync.invalid_gist_id" });
    });
    expect(gistCalls()).toEqual([]);
  });
});

describe("merge", () => {
  it("brings the work of two devices together", async () => {
    const { a, b } = await pair(live({ decisions: { ...kept("a/a", "old a"), ...kept("b/b", "old b") } }), {
      queue: [goal("a/a", "start"), goal("b/b")],
      collections: [smart("sc1", "One")],
      preferences: { "appearance.accent": "ink", "lists.density": "comfortable" },
    });
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", ["x"]));
      writeReadingQueue([goal("a/a", "start", "done")]); // b/b removed
      writeSmartCollections([smart("sc1", "One"), smart("sc2", "Two")]);
      expect(await t.sync("merge")).toMatchObject({ ok: true });
    });
    a.preferences = { ...a.preferences };
    b.preferences = { ...b.preferences, "appearance.accent": "rose" };
    await on(b, async (t) => {
      act(() => t.app().updateDecisionNote("b/b", "from B", []));
      const shown = await t.preview();
      expect(shown.comparison.totals.conflicts).toBe(0);
      expect(shown.outcomes.merge.atRisk).toEqual([]);
      expect(await t.confirm(shown, "merge")).toMatchObject({ ok: true, stored: true });
    });
    await on(a, async (t) => {
      expect(await t.sync("merge")).toMatchObject({ ok: true });
      expect((await t.preview()).comparison.identical).toBe(true);
    });
    for (const device of [a, b]) {
      expect(noteOf(device, "a/a")).toBe("from A");
      expect(noteOf(device, "b/b")).toBe("from B");
      expect(device.preferences).toEqual({ "appearance.accent": "rose", "lists.density": "comfortable" });
      localStorage.clear();
      for (const [key, value] of Object.entries(device.storage)) localStorage.setItem(key, value);
      expect(readReadingQueue()).toMatchObject([{ fullName: "a/a", status: "done", goalNote: "start" }]);
      expect(readSmartCollections().map((c) => c.name)).toEqual(["One", "Two"]);
    }
  });

  it("joins a note that both devices changed, and marks it as a conflict", async () => {
    const { a, b } = await pair(
      live({ decisions: kept("a/a", "old"), decisionAnnotations: { "s/s": { note: "old s" } } }),
    );
    await on(a, async (t) => {
      act(() => {
        t.app().updateDecisionNote("a/a", "from A", []);
        t.app().updateDecisionNote("s/s", "s from A", []);
      });
      await t.sync("merge");
    });
    await on(b, async (t) => {
      act(() => {
        t.app().updateDecisionNote("a/a", "from B", []);
        t.app().updateDecisionNote("s/s", "s from B", []);
      });
      const shown = await t.preview();
      expect(shown.comparison.differences).toMatchObject([
        { section: "notes", key: "a/a", change: "conflict" },
        { section: "notes", key: "s/s", change: "conflict" },
      ]);
      expect(shown.outcomes.merge.atRisk).toEqual([]);
      await t.confirm(shown, "merge");
    });
    await on(a, (t) => t.sync("merge"));
    for (const device of [a, b]) {
      for (const text of ["from A", "from B"]) expect(noteOf(device, "a/a")).toContain(text);
      for (const text of ["s from A", "s from B"]) expect(noteOf(device, "s/s")).toContain(text);
    }
    expect(noteOf(a, "a/a")).toBe(noteOf(b, "a/a"));
  });

  it("does not join the old text of a note that only one device changed", async () => {
    const { a, b } = await pair(live({ decisions: kept("a/a", "old") }));
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "rewritten", []));
      await t.sync("merge");
    });
    await on(b, (t) => t.sync("merge"));
    expect(noteOf(b, "a/a")).toBe("rewritten");
    expect(remote().decisions[0].note).toBe("rewritten");
  });

  it("keeps the merged data and says so when only the upload fails", async () => {
    const { a, b } = await pair(live());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("s/s", "from A", []));
      await t.sync("merge");
    });
    const before = gist.content;
    respond = (req) => (req.method === "PATCH" ? reply(404, {}) : fakeGithub(req));
    await on(b, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from B", []));
      expect(await t.sync("merge")).toEqual({
        ok: false,
        code: "gist_sync.not_writable",
        local: "all",
      });
    });
    expect(noteOf(b, "s/s")).toBe("from A");
    expect(noteOf(b, "a/a")).toBe("from B");
    expect(gist.content).toBe(before);
    respond = fakeGithub;
    await on(b, (t) => t.sync("merge"));
    expect(JSON.stringify(remote())).toContain("from B");
  });

  it("never evicts from a full reading queue and leaves the rest in the gist", async () => {
    const full = Array.from({ length: MAX_READING_QUEUE_ITEMS }, (_, i) => goal(`own/r${i}`));
    await on(newDevice(live(), { queue: [goal("a/a", "A"), goal("b/b", "B", "done")] }), (t) => t.create());
    const b = newDevice(live(), { queue: full.slice(1) });
    await on(b, async (t) => {
      const shown = await t.preview(GIST_ID);
      expect(shown.outcomes.merge.leftOut).toBe(1);
      await t.confirm(shown, "merge");
      // The open project had priority for the last place.
      expect(readReadingQueue().map((row) => row.fullName)).toEqual([
        ...full.slice(1).map((row) => row.fullName),
        "a/a",
      ]);
      expect(remote().readingQueue).toHaveLength(MAX_READING_QUEUE_ITEMS + 1);
      // Not taken for a removal at the next sync.
      await t.sync("merge");
      expect(remote().readingQueue?.map((row) => row.repo)).toContain("b/b");
    });
  });
});

describe("push and pull", () => {
  async function apart() {
    const { a, b } = await pair(live({ decisions: kept("a/a", "old") }), { queue: [goal("a/a", "old goal")] });
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      writeReadingQueue([goal("a/a", "goal A")]);
      await t.sync("merge");
    });
    b.storage = newDevice(b.state, { queue: [goal("a/a", "goal B")] }).storage;
    await on(b, async (t) => act(() => t.app().updateDecisionNote("a/a", "from B", [])));
    requests = [];
    return { a, b };
  }

  it("overwrites notes this device has never seen only after the reader agreed", async () => {
    const { b } = await apart();
    await on(b, async (t) => {
      const shown = await t.preview();
      expect(shown.outcomes.push.atRisk).toMatchObject([
        { section: "notes", key: "a/a" },
        { section: "readingQueue", key: "a/a" },
      ]);
      expect(await t.confirm(shown, "push")).toMatchObject({ ok: false, code: "outdated" });
      expect(gistCalls()).not.toContain("PATCH");
      expect(remote().decisions[0].note).toBe("from A");

      expect(await t.confirm(shown, "push", true)).toMatchObject({ ok: true, mode: "push" });
      expect(remote().decisions[0].note).toBe("from B");
      expect(remote().readingQueue?.[0].goalNote).toBe("goal B");
      expect(readReadingQueue()[0].goalNote).toBe("goal B");
    });
    expect(noteOf(b, "a/a")).toBe("from B");
  });

  it("replaces unsaved local notes only after the reader agreed, and leaves the gist alone", async () => {
    const { b } = await apart();
    const before = gist.content;
    await on(b, async (t) => {
      const shown = await t.preview();
      expect(shown.outcomes.pull).toMatchObject({ gist: { added: 0, updated: 0, removed: 0 } });
      expect(shown.outcomes.pull.atRisk).toHaveLength(2);
      expect(await t.confirm(shown, "pull")).toMatchObject({ ok: false, code: "outdated" });
      expect(t.app().state.decisions["a/a"].note).toBe("from B");
      expect(readReadingQueue()[0].goalNote).toBe("goal B");

      expect(await t.confirm(shown, "pull", true)).toMatchObject({ ok: true, mode: "pull" });
      expect(readReadingQueue()[0].goalNote).toBe("goal A");
    });
    expect(noteOf(b, "a/a")).toBe("from A");
    expect(gist.content).toBe(before);
    expect(new Set(gistCalls())).toEqual(new Set(["GET"]));
  });

  it("does nothing when the gist or the notes changed after the preview", async () => {
    const { a, b } = await apart();
    const shown = await on(b, (t) => t.preview());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("s/s", "later", []));
      await t.sync("merge");
    });
    const before = gist.content;
    await on(b, async (t) => {
      const outdated = await t.confirm(shown, "push", true);
      if (outdated.ok || outdated.code !== "outdated") throw new Error("expected a new preview");
      expect(outdated.preview.outcomes.push.atRisk.map((note) => note.key)).toContain("s/s");
      expect(gist.content).toBe(before);

      // A note written after the reader agreed is not covered by that agreement.
      const pull = await t.preview();
      act(() => t.app().updateDecisionNote("s/s", "mine, just now", []));
      expect(await t.confirm(pull, "pull", true)).toMatchObject({ ok: false, code: "outdated" });
      expect(t.app().state.decisionAnnotations?.["s/s"].note).toBe("mine, just now");
    });
  });

  it("keeps what other devices removed when it overwrites the gist", async () => {
    const { a, b } = await pair(live({ decisions: { ...kept("a/a", ""), ...kept("b/b", "") } }));
    await on(a, async (t) => {
      act(() => t.app().undoDecision("b/b"));
      await t.sync("merge");
    });
    expect(remote().decisionRemovedAt).toMatchObject([{ repo: "b/b" }]);
    await on(b, async (t) => {
      await t.sync("pull", true);
      await t.sync("push", true);
    });
    expect(remote().decisions.map((row) => row.repo)).toEqual(["a/a"]);
    expect(remote().decisionRemovedAt).toMatchObject([{ repo: "b/b" }]);
  });

  it("applies preferences from the gist", async () => {
    const { a, b } = await pair(live(), { preferences: { "appearance.theme": "light" } });
    a.preferences = { "appearance.theme": "dark" };
    await on(a, (t) => t.sync("push", true));
    expect(await on(b, (t) => t.sync("pull"))).toMatchObject({ ok: true, stored: true });
    expect(b.preferences).toEqual({ "appearance.theme": "dark" });
  });
});

describe("secrets and paths", () => {
  it("never uploads a key, a token or a local path, and keeps the local text", async () => {
    const key = `sk-ant-api03-${"q".repeat(40)}`;
    const path = "C:\\Users\\someone\\notes.txt";
    const a = newDevice(
      live({
        decisions: kept("a/a", `use ${TOKEN}`),
        decisionAnnotations: { "s/s": { note: `see ${path}` } },
      }),
      { queue: [goal("b/b", `key ${key}`)], collections: [smart("sc1", `Token ${TOKEN}`)] },
    );
    await on(a, async (t) => {
      expect(await t.create()).toMatchObject({ ok: true });
      expect(await t.sync("merge")).toMatchObject({ ok: true });
      expect(readReadingQueue()[0].goalNote).toBe(`key ${key}`);
      expect(readSmartCollections()[0].name).toBe(`Token ${TOKEN}`);
    });
    expect(noteOf(a, "a/a")).toBe(`use ${TOKEN}`);
    const sent = requests.map((r) => `${r.url}${r.body ?? ""}`).join("\n");
    for (const secret of [TOKEN, key, "someone"]) expect(sent).not.toContain(secret);
  });

  it("only ever talks to the gist endpoint of api.github.com", async () => {
    const { a } = await pair(live());
    await on(a, (t) => t.sync("merge"));
    const urls = new Set(requests.filter((r) => r.url.includes("gist")).map((r) => r.url));
    expect(urls).toEqual(new Set([GIST_URL]));
  });
});

describe("automatic Gist checks", () => {
  it.each([true, false])("takes the next remote preference after a confirmed upload (ETag: %s)", async (etags) => {
    const { a } = await pair(live(), { preferences: { "goals.newStars": 5 } });
    let revision = 1;
    let notModified = 0;
    respond = (req) => {
      if (req.method === "PATCH") revision += 1;
      const etag = `"revision-${revision}"`;
      if (etags && req.method === "GET" && req.headers?.["if-none-match"] === etag) {
        notModified += 1;
        return { status: 304, headers: {}, text: "" };
      }
      const result = fakeGithub(req);
      return etags ? { ...result, headers: { ...result.headers, etag } } : result;
    };
    a.state = { ...a.state, config: { ...a.state.config, autoGistSync: true } };
    await on(a, async (t) => {
      const noop = () => {};
      const view = render(createElement(GistAutoSyncRuntime, {
        gistId: GIST_ID, state: t.app().state, locale: "en", appearance: readAppearancePreferences(),
        onSetUiLanguage: noop, onAppearanceChange: noop,
        display: { theme: "system", onThemeChange: noop, density: "comfortable", onDensityChange: noop },
      }));
      try {
        await waitFor(() => expect(getGistAutoStatus().phase).toBe("synced"));
        act(() => { writeCurationHabitTargets({ newStars: 9 }); });
        await waitFor(() => {
          expect(remote().preferences?.["goals.newStars"]).toBe(9);
          expect(getGistAutoStatus().phase).toBe("synced");
        }, { timeout: 12_000 });
        expect([readCurationHabitTargets().newStars, readPreferenceChoices("gist")]).toEqual([9, []]);
        gist.content = JSON.stringify({ ...remote(), preferences: { ...remote().preferences, "goals.newStars": 20 } });
        revision += 1;
        act(() => { window.dispatchEvent(new Event(GIST_AUTO_CHECK)); });
        await waitFor(() => {
          expect([readCurationHabitTargets().newStars, remote().preferences?.["goals.newStars"], getGistAutoStatus().phase])
            .toEqual([20, 20, "synced"]);
        });
        expect([gistCalls(), notModified]).toEqual([["GET", "GET", "GET", "PATCH", "GET"], etags ? 2 : 0]);
      } finally {
        view.unmount();
      }
    });
  }, 16_000);

  it.each([200, 403, 502])("keeps choices made during a PATCH that returns %s", async (status) => {
    const { a } = await pair(live(), { preferences: { "goals.newStars": 5, "goals.queueReviews": 5 } });
    a.state = { ...a.state, config: { ...a.state.config, autoGistSync: true } };
    const prefs = {
      read: () => {
        const { newStars, queueReviews } = readCurationHabitTargets();
        return { "goals.newStars": newStars, "goals.queueReviews": queueReviews };
      },
      apply: (changes: PreferenceSnapshot) => ({ saved: keysOf(changes), failed: [] }),
    };
    await on(a, async (t) => {
      writeAsSync(() => writeCurationHabitTargets({ newStars: 5, queueReviews: 5 }));
      writeCurationHabitTargets({ newStars: 9, queueReviews: 9 });
      respond = (req) => {
        if (req.method !== "PATCH") return fakeGithub(req);
        // A second page writes an unrelated preference and selects the same goal again.
        writeCurationHabitTargets({ newStars: 5, queueReviews: 9, notesWritten: 7 });
        writeCurationHabitTargets({ newStars: 9, queueReviews: 9, notesWritten: 7 });
        return status === 200 ? fakeGithub(req) : reply(status, {});
      };
      expect((await t.auto({ push: true }, prefs)).ok).toBe(status === 200);
      expect(readPreferenceChoices("gist")).toEqual(expect.arrayContaining(["goals.newStars", "goals.notesWritten"]));
      expect(readPreferenceChoices("gist").includes("goals.queueReviews")).toBe(status !== 200);
      expect(gistCalls()).toEqual(["GET", "GET", "PATCH"]);
    });
  });
  it.each([[false, false], [false, true], [true, false]] as const)(
    "keeps a choice after reopening (main state saved: %s, queued upload: %s)", async (saved, push) => {
      const goal = () => readCurationHabitTargets().newStars;
      const prefs = {
        read: () => ({ "goals.newStars": goal() }),
        apply: (changes: PreferenceSnapshot) => {
          const kept = writeAsSync(() => writeCurationHabitTargets({ newStars: changes["goals.newStars"] }));
          return { saved: kept ? keysOf(changes) : [], failed: kept ? [] : keysOf(changes) };
        },
      };
      const { a } = await pair(live(), { preferences: { "goals.newStars": 5 } });
      a.state = { ...a.state, config: { ...a.state.config, autoGistSync: true } };
      let disk = a.state;
      saveState = async (state) => { if (saved) disk = structuredClone(state); };
      gist.content = JSON.stringify(buildGistSyncPayload({ preferences: { "goals.newStars": 17 } }, { now: T2 }));
      await on(a, async (t) => {
        expect(goal()).toBe(5);
        expect(await t.auto({}, prefs)).toMatchObject({ ok: true });
        expect(goal()).toBe(17);
        if (saved) expect(await flushAutosave(true)).toBe(true);
      });
      a.state = disk;
      expect(getGistSyncMeta(disk).companions?.preferences?.["goals.newStars"]).toBe(saved ? 17 : 5);
      requests = [];
      await on(a, async (t) => {
        expect(goal()).toBe(17);
        expect(writeCurationHabitTargets({ newStars: 5 })).toBe(true);
        const result = await t.auto({ push }, prefs);
        expect([goal(), remote().preferences?.["goals.newStars"], gistCalls()]).toEqual([5, 17, ["GET"]]);
        expect(result).toMatchObject(saved ? { ok: true } : { ok: false, code: "review" });
        if (saved) return;

        const shown = await t.preview(undefined, prefs);
        const conflict = { section: "preferences", key: "goals.newStars" } as const;
        expect(shown.conflicts).toContainEqual(expect.objectContaining({ ...conflict, local: "5", remote: "17" }));
        expect(await t.confirm(shown, "merge", false, prefs, { [gistConflictId(conflict)]: "local" })).toMatchObject({ ok: true });
        expect([goal(), remote().preferences?.["goals.newStars"], gistCalls()])
          .toEqual([5, 5, ["GET", "GET", "GET", "PATCH"]]);
      });
    });
  it.each(["final GET", "PATCH"] as const)("revokes auto-sync on a late 401 from its %s", async (stage) => {
    const { a } = await pair(live({ decisions: kept("a/a", "base note") }));
    await on(a, async (t) => {
      act(() => t.app().updateConfig((config) => ({ ...config, autoGistSync: true })));
      const first = await t.auto();
      if (!first.ok) throw new Error(first.code);
      act(() => t.app().updateDecisionNote("a/a", "offline edit", []));
      let read = 0;
      let finish!: (value: HttpResponse) => void;
      const pending = new Promise<HttpResponse>((resolve) => { finish = resolve; });
      let arrived!: () => void;
      const started = new Promise<void>((resolve) => { arrived = resolve; });
      respond = (req) => {
        if ((stage === "final GET" && req.method === "GET" && ++read === 2) ||
            (stage === "PATCH" && req.method === "PATCH")) {
          arrived();
          return pending;
        }
        return fakeGithub(req);
      };
      const outcome = t.auto({ cache: first.cache, push: true });
      await started;
      act(() => t.app().updateConfig((config) => ({
        ...config, autoGistSync: false, gistSync: { ...config.gistSync, etag: '"new-local-etag"' },
      })));
      finish(reply(401, {}));
      expect(await outcome).toEqual({ ok: false, code: "gist_sync.unauthorized" });
      expect(t.app().state.config.gistSync).toMatchObject({ writeVerified: false, reviewRequired: true });
      expect(t.app().state.config.autoGistSync).toBe(false);
      expect(t.app().state.decisions["a/a"].note).toBe("offline edit");
      const methods = gistCalls();
      expect(methods.filter((method) => method === "PATCH")).toHaveLength(stage === "PATCH" ? 1 : 0);
      expect(await t.auto({ cache: first.cache, push: true })).toMatchObject({ code: "gist_sync.superseded" });
      expect(gistCalls()).toEqual(methods);
    });
  });

  it("uses a 304 without rewriting state and joins independent note edits on 200", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "base note") }));
    let etag = '"base"';
    respond = (req): HttpResponse => req.headers?.["if-none-match"] === etag
      ? { status: 304, headers: {}, text: "" }
      : { ...fakeGithub(req), headers: { etag } };
    await on(a, async (t) => {
      act(() => t.app().updateConfig((config) => ({ ...config, autoGistSync: true })));
      const first = await t.auto();
      if (!first.ok) throw new Error(first.code);
      const before = t.app().state;
      expect(await t.auto({ cache: first.cache })).toMatchObject({ ok: true, cache: { etag }, pushed: false });
      expect(t.app().state).toBe(before);
      expect(requests.at(-1)?.headers?.["if-none-match"]).toBe(etag);
      expect(await t.auto()).toMatchObject({ ok: true, cache: { etag, payload: remote() }, pushed: false, consumedEdit: false });
      expect(requests.at(-1)?.headers?.["if-none-match"]).toBe('"asterism-fresh"');

      act(() => t.app().updateDecisionNote("a/a", "edit on this device", []));
      const changed = remote();
      changed.decisions[0].note = "edit on another device";
      changed.decisions[0].decidedAt = T2;
      gist.content = JSON.stringify(changed);
      etag = '"edited"';
      const second = await t.auto({ cache: first.cache });
      if (!second.ok) throw new Error(second.code);
      expect(t.app().state.decisions["a/a"].note).toContain("edit on this device");
      expect(t.app().state.decisions["a/a"].note).toContain("edit on another device");
      expect(gistCalls()).toEqual(["GET", "GET", "GET", "GET"]);
      expect(await t.auto({ cache: second.cache, push: true })).toMatchObject({ ok: true, pushed: true });
      expect(remote().decisions[0].note).toContain("edit on this device");
      expect(remote().decisions[0].note).toContain("edit on another device");
      expect(gistCalls()).toEqual(["GET", "GET", "GET", "GET", "GET", "GET", "PATCH"]);
    });
  });

  it("stops a pending push when the Gist becomes public during the final check", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "base note") }));
    await on(a, async (t) => {
      act(() => t.app().updateConfig((config) => ({ ...config, autoGistSync: true })));
      const first = await t.auto();
      if (!first.ok) throw new Error(first.code);
      act(() => t.app().updateDecisionNote("a/a", "only on this device", []));
      let read = 0;
      respond = (req) => {
        if (req.method === "GET" && req.url.includes("/gists/") && ++read === 2) gist.isPublic = true;
        return fakeGithub(req);
      };
      expect(await t.auto({ cache: first.cache, push: true })).toEqual({ ok: false, code: "gist_sync.public_gist" });
      expect(gistCalls()).toEqual(["GET", "GET", "GET"]);
      expect(t.app().state.decisions["a/a"].note).toBe("only on this device");
      expect(remote().decisions[0].note).toBe("base note");
    });
  });

  it("flags a competing revision reported by GitHub after the PATCH", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "base note") }));
    respond = (req) => {
      const result = fakeGithub(req);
      const versions = req.method === "PATCH" ? ["a3", "a2"] : ["a1"];
      return { ...result, text: JSON.stringify({
        ...JSON.parse(result.text), history: versions.map((version) => ({ version })),
      }) };
    };
    await on(a, async (t) => {
      act(() => t.app().updateConfig((config) => ({ ...config, autoGistSync: true })));
      const first = await t.auto();
      if (!first.ok) throw new Error(first.code);
      expect(first.cache.version).toBe("a1");
      act(() => t.app().updateDecisionNote("a/a", "only on this device", []));
      expect(await t.auto({ cache: first.cache, push: true })).toEqual({ ok: false, code: "concurrent_write" });
      expect(t.app().state.decisions["a/a"].note).toBe("only on this device");
      expect(gistAutoNeedsHistoryReview(GIST_ID)).toBe(true);
    });
  });
});

describe("unlink", () => {
  it("forgets the gist, the shared base, the automatic backup and a queued upload", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "note") }), { queue: [goal("a/a", "goal")] });
    a.state = { ...a.state, config: { ...a.state.config, autoGistSync: true } };
    const before = gist.content;
    await on(a, async (t) => {
      rememberGistAutoPending(GIST_ID);
      rememberGistAutoHistoryReview(GIST_ID);
      expect(await t.unlink()).toEqual({ ok: true });
      expect(gistAutoPending(GIST_ID)).toBe(false);
      expect(gistAutoNeedsHistoryReview(GIST_ID)).toBe(false);
      expect(t.app().state.config.gistSync).toBeUndefined();
      expect(t.app().state.config.autoGistSync).toBe(false);
      expect(getGistSyncMeta(t.app().state)).not.toHaveProperty("companions");
      expect(getGistSyncMeta(t.app().state)).not.toHaveProperty("seenRows");
      expect(readReadingQueue()).toHaveLength(1);
    });
    expect(noteOf(a, "a/a")).toBe("note");
    expect(gist.content).toBe(before);
    expect(gistCalls()).toEqual([]);
  });

  it("drops only the queued gist uploads", () => {
    const item = (id: string, kind: "push_gist" | "star") =>
      ({ id, kind, target: "x", status: "pending", attempts: 0 }) as never;
    const state = { ...live({}, GIST_ID), syncQueue: { items: [item("1", "push_gist"), item("2", "star")] } };
    expect(withoutGist(state as unknown as AsterismState).syncQueue?.items.map((row) => row.id)).toEqual(["2"]);
  });

  it("is refused while a sync runs", async () => {
    const { a } = await pair(live());
    let release: (() => void) | undefined;
    respond = (req) => req.url.includes("/gists/")
      ? new Promise((done) => {
        release = () => done(fakeGithub(req));
      }) : fakeGithub(req);
    await on(a, async (t) => {
      const running = previewGist(undefined);
      expect(await unlinkGist()).toMatchObject({ ok: false, code: "gist_sync.busy" });
      await waitFor(() => expect(release).toBeDefined());
      release?.();
      await act(async () => {
        await running;
      });
      expect(t.app().state.config.gistSync?.gistId).toBe(GIST_ID);
    });
  });

  it("treats another gist as unknown, not as a set of removals", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "mine", T2) }), { queue: [goal("a/a", "mine")] });
    await on(a, (t) => t.unlink());
    gist.content = JSON.stringify({ ...remote(), decisions: [], readingQueue: [] });
    await on(a, async (t) => {
      const shown = await t.preview(GIST_ID);
      expect(shown.outcomes.merge.device.removed).toBe(0);
      await t.confirm(shown, "merge");
      expect(readReadingQueue()).toHaveLength(1);
    });
    expect(noteOf(a, "a/a")).toBe("mine");
  });
});

describe("conflicts decided one by one", () => {
  /** Both devices edit the note, tags, list name and a preference after their last sync. */
  async function diverged() {
    const list = (name: string) => [{ id: "c1", name, repoFullNames: ["a/a"], createdAt: T1, updatedAt: T1 }];
    const { a, b } = await pair(live({ decisions: kept("a/a", "base", T1, ["base"]), starCollections: list("Base") }), {
      preferences: { "appearance.accent": "ink" },
    });
    const edit = (
      device: Device, note: string, tag: string, name: string, accent: "rose" | "cobalt", at: string,
    ) => {
      device.state = { ...device.state, decisions: kept("a/a", note, at, [tag]), starCollections: list(name) };
      device.preferences = { "appearance.accent": accent };
    };
    edit(a, "from A", "tag-a", "List A", "rose", T2);
    await on(a, async (t) => {
      expect(await t.sync("push", true)).toMatchObject({ ok: true });
    });
    edit(b, "from B", "tag-b", "List B", "cobalt", "2026-01-03T00:00:00.000Z");
    return { a, b };
  }
  const run = async (device: Device, choice: "both" | "local" | "remote") =>
    on(device, async (t) => {
      const shown = await t.preview();
      expect(shown.conflicts.map((row) => row.section)).toEqual(["notes", "tags", "collections", "preferences"]);
      const choices = Object.fromEntries(shown.conflicts.map((row) => [`${row.section}\n${row.key}`, choice]));
      const access = {
        read: () => device.preferences,
        apply: (changes: PreferenceSnapshot) => {
          device.preferences = { ...device.preferences, ...changes };
          return { saved: keysOf(changes), failed: [] };
        },
      };
      let result;
      await act(async () => {
        result = await syncGist({ preview: shown, mode: "merge", acknowledged: true, choices }, access);
      });
      return result;
    });
  const look = () => ({
    note: remote().decisions[0].note,
    tags: remote().decisions[0].tags,
    list: remote().collections[0].name,
    accent: remote().preferences?.["appearance.accent"],
  });

  it("keeps both by default", async () => {
    const { b } = await diverged();
    expect(await run(b, "both")).toMatchObject({ ok: true });
    expect(look().note).toContain("from A");
    expect(look().note).toContain("from B");
    expect(look().tags).toEqual(["tag-a", "tag-b"]);
  });

  it.each([
    ["local", { note: "from B", tags: ["tag-b"], list: "List B", accent: "cobalt" }],
    ["remote", { note: "from A", tags: ["tag-a"], list: "List A", accent: "rose" }],
  ] as const)("keeps the %s side only, here, in the gist and on the other device", async (choice, expected) => {
    const { a, b } = await diverged();
    expect(await run(b, choice)).toMatchObject({ ok: true });
    expect(look()).toEqual(expected);
    expect(noteOf(b, "a/a")).toBe(expected.note);
    expect(b.state.decisions["a/a"].tags).toEqual(expected.tags);
    expect(b.state.starCollections![0].name).toBe(expected.list);
    expect(b.preferences["appearance.accent"]).toBe(expected.accent);
    await on(a, async (t) => {
      expect(await t.sync("merge", true)).toMatchObject({ ok: true });
    });
    // The tag that was not kept does not come back from the device that still had it.
    expect(look().tags).toEqual(expected.tags);
  });

  it("does nothing when the gist changed after the choice", async () => {
    const { a, b } = await diverged();
    const before = b.state.decisions;
    await on(b, async (t) => {
      const shown = await t.preview();
      gist.content = JSON.stringify({ ...remote(), updatedAt: T2, device: "other" , decisions: [] });
      requests = [];
      const choices = { "notes\na/a": "remote" as const };
      expect(await syncGist({ preview: shown, mode: "merge", acknowledged: true, choices }))
        .toMatchObject({ ok: false, code: "outdated" });
    });
    expect(gistCalls()).toEqual(["GET"]);
    expect(b.state.decisions).toEqual(before);
    expect(noteOf(a, "a/a")).toBe("from A");
  });
});

describe("sync journal", () => {
  it("keeps the queue across a restart, logs manual syncs and forgets all on unlink", async () => {
    const { a } = await pair(live({ decisions: kept("a/a", "x") }));
    await on(a, async (t) => {
      noteGistPending(GIST_ID, [{ section: "notes", key: "a/a" }]);
      rememberGistAutoPending(GIST_ID);
      expect(t.app().state.config.gistSync?.gistId).toBe(GIST_ID);
    });
    await on(a, async (t) => {
      expect(readGistSyncJournal().queue?.keys).toHaveLength(1);
      expect(await t.sync("merge", true)).toMatchObject({ ok: true });
      expect(readGistSyncJournal().queue).toBeNull();
      expect(readGistSyncJournal().history[0]).toMatchObject({ trigger: "manual" });
      await t.unlink();
      expect(readGistSyncJournal()).toEqual({ queue: null, history: [] });
    });
  });

  it("logs a refused automatic check without the token", async () => {
    const { a } = await pair(live());
    a.state = { ...a.state, config: { ...a.state.config, autoGistSync: true, gistSync: {
      ...a.state.config.gistSync!, writeVerified: true,
    } } };
    respond = (req) => (req.url.includes("/gists") ? reply(401, { message: TOKEN }) : fakeGithub(req));
    await on(a, async (t) => {
      expect(await t.auto()).toEqual({ ok: false, code: "gist_sync.unauthorized" });
      expect(readGistSyncJournal().history[0]).toMatchObject({
        trigger: "foreground", outcome: "attention", reason: "gist_sync.unauthorized",
      });
    });
    expect(a.storage["asterism:gist-sync-history"]).not.toContain(TOKEN);
  });
});

/** GitHub gets the upload; `arrives` says whether it changes the gist before the answer is lost. */
const loseAnswer = (answer: number | null, arrives = true) => (req: HttpRequest): HttpResponse => {
  if (req.method !== "PATCH") return fakeGithub(req);
  if (arrives) fakeGithub(req);
  if (answer === null) throw new Error("connection reset");
  return reply(answer, {});
};
const patches = () => gistCalls().filter((method) => method === "PATCH").length;

describe("an upload without a clear answer", () => {
  const verified = (state: AsterismState): AsterismState => ({
    ...state,
    config: { ...state.config, autoGistSync: true, gistSync: { ...state.config.gistSync!, writeVerified: true } },
  });

  it.each([false, true])("does not resend an unanswered automatic PATCH (arrived: %s)", async (arrives) => {
    const { a } = await pair(live({ decisions: kept("a/a", "before") }));
    a.state = verified(a.state);
    let disk = a.state;
    saveState = async (state) => { disk = structuredClone(state); };
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "after", []));
      respond = loseAnswer(null, arrives);
      expect(await t.auto({ push: true })).toEqual({ ok: false, code: "gist_sync.upload_unknown" });
      expect(gistCalls()).toEqual(["GET", "GET", "PATCH"]);
      expect(t.app().state.decisions["a/a"].note).toBe("after");
    });
    a.state = disk;
    expect(a.state.config.gistSync).toMatchObject({ writeVerified: false, reviewRequired: true });
    expect(remote().decisions[0].note).toBe(arrives ? "after" : "before");
    respond = fakeGithub;
    await on(a, async (t) => {
      expect(await t.auto({ push: true })).toMatchObject({ code: "gist_sync.superseded" });
      expect(gistCalls()).toEqual(["GET", "GET", "PATCH"]);
      expect((await t.preview()).comparison.identical).toBe(arrives);
      expect(gistCalls()).toEqual(["GET", "GET", "PATCH", "GET"]);
    });
  });

  it.each([
    ["push", null], ["push", 502], ["push", 408], ["merge", null], ["merge", 504],
  ] as const)("ends the yes for a %s (%s), and nothing is written before a new one", async (mode, answer) => {
    const { a } = await pair(live());
    a.state = verified(a.state);
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      const shown = await t.preview();
      respond = loseAnswer(answer);
      const lost = await t.confirm(shown, mode, true);
      expect(lost).toEqual({ ok: false, code: "gist_sync.upload_unknown" });
      expect(patches()).toBe(1);
      expect(JSON.stringify(remote())).toContain("from A");
      expect(readGistSyncJournal().history[0]).toMatchObject({ outcome: "failed", reason: "gist_sync.upload_unknown" });

      // Neither the old yes nor the automatic sync sends it again.
      respond = fakeGithub;
      requests = [];
      expect(await t.confirm(shown, mode, true)).toMatchObject({ ok: false });
      expect(t.app().state.config.gistSync).toMatchObject({ gistId: GIST_ID, writeVerified: false, reviewRequired: true });
      expect(await t.auto({ push: true })).toMatchObject({ ok: false });
      expect(gistCalls()).toEqual([]);

      const again = await t.preview();
      expect(again.comparison.identical).toBe(true);
      expect(gistCalls()).toEqual(["GET"]);
      expect(await t.confirm(again, "merge")).toMatchObject({ ok: true });
      expect(patches()).toBe(1);
      expect(t.app().state.config.gistSync).toMatchObject({ writeVerified: true });
      expect(t.app().state.config.gistSync?.reviewRequired).toBeUndefined();
    });
  });

  it("does not link a gist that was only overwritten without an answer", async () => {
    const { b } = await pair(live());
    const other = newDevice({ ...b.state, config: { ...b.state.config, gistSync: undefined } });
    await on(other, async (t) => {
      const shown = await t.preview(GIST_ID);
      respond = loseAnswer(null);
      expect(await t.confirm(shown, "push", true)).toEqual({ ok: false, code: "gist_sync.upload_unknown" });
      expect(t.app().state.config.gistSync).toBeUndefined();
    });
  });

  it.each([
    [403, "gist_sync.missing_scope"], [404, "gist_sync.not_writable"], [422, "gist_sync.invalid_payload"],
    [429, "gist_sync.rate_limit"], [401, "gist_sync.unauthorized"],
  ] as const)("is not suspected after a refusal (%s)", async (status, code) => {
    const { a } = await pair(live());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      respond = loseAnswer(status, false);
      expect(await t.sync("push", true)).toEqual({ ok: false, code });
      expect(JSON.stringify(remote())).not.toContain("from A");
    });
  });

  it("is not suspected when the check before the upload fails, and the same yes still counts", async () => {
    const { a } = await pair(live());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      const shown = await t.preview();
      respond = (req) => {
        if (req.url.includes("/gists/")) throw new Error("offline");
        return fakeGithub(req);
      };
      expect(await t.confirm(shown, "push", true)).toEqual({ ok: false, code: "gist_sync.network_error" });
      expect(patches()).toBe(0);
      expect(t.app().state.config.gistSync?.reviewRequired).toBeUndefined();
      respond = fakeGithub;
      expect(await t.confirm(shown, "push", true)).toMatchObject({ ok: true });
      expect(patches()).toBe(1);
    });
  });

  it("is not suspected when the account cannot be checked, but needs a new comparison", async () => {
    const { a } = await pair(live());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      const shown = await t.preview();
      respond = () => { throw new Error("offline"); };
      expect(await t.confirm(shown, "push", true)).toEqual({ ok: false, code: "gist_sync.network_error" });
      respond = fakeGithub;
      expect(await t.confirm(shown, "push", true)).toEqual({ ok: false, code: "gist_sync.superseded" });
      expect(patches()).toBe(0);
      expect(t.app().state.config.gistSync?.reviewRequired).toBeUndefined();
      expect(await t.confirm(await t.preview(), "push", true)).toMatchObject({ ok: true });
      expect(patches()).toBe(1);
    });
  });
});

describe("what a merge kept on each side", () => {
  const READING = "asterism:reading-queue";
  const SMART = "asterism:smart-collections";
  type Part = "main" | "queue" | "smart" | "preferences";
  const PARTS: readonly Part[] = ["main", "queue", "smart", "preferences"];
  const ANSWERS = { taken: null, refused: "gist_sync.not_writable", lost: "gist_sync.upload_unknown" } as const;

  /** A gist with one new row for each place this device stores data in. */
  async function start() {
    await on(newDevice(live({ decisions: kept("a/a", "from A") }), {
      queue: [goal("a/a", "goal A")],
      collections: [smart("sc-a", "Smart A")],
      preferences: { "appearance.accent": "rose" },
    }), (t) => t.create());
    requests = [];
    return newDevice(live({ decisions: kept("b/b", "from B") }), { preferences: {} });
  }

  const CASES = (Object.keys(ANSWERS) as Array<keyof typeof ANSWERS>).flatMap((answer) => [
    [answer, "nothing", []] as const,
    ...PARTS.map((part) => [answer, part, [part]] as const),
    [answer, "every part", PARTS] as const,
  ]);
  it.each(CASES)("upload %s, storage fails for %s", async (answer, _, failing: readonly Part[]) => {
    const device = await start();
    const fails = new Set<Part>(failing);
    let saved: AsterismState = device.state;
    const local = failing.length === 0 ? "all" : failing.length === PARTS.length ? "none" : "some";
    const code = ANSWERS[answer];

    let screen = { ...device.preferences };
    await on(device, async (t) => {
      // Previews first: only the merge meets the broken storage.
      const shown = await t.preview(GIST_ID);
      saveState = async (state) => {
        if (fails.has("main")) throw new Error("disk full");
        saved = state;
      };
      const real = localStorage;
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => real.getItem(key),
        removeItem: (key: string) => real.removeItem(key),
        setItem: (key: string, value: string) => {
          if ((key === READING && fails.has("queue")) || (key === SMART && fails.has("smart"))) {
            throw new DOMException("full", "QuotaExceededError");
          }
          real.setItem(key, value);
        },
      });
      if (answer === "refused") respond = loseAnswer(404, false);
      if (answer === "lost") respond = loseAnswer(null);
      let result!: Awaited<ReturnType<typeof syncGist>>;
      await act(async () => {
        result = await syncGist({ preview: shown, mode: "merge", acknowledged: false }, {
          read: () => screen,
          apply: (changes) => {
            if (fails.has("preferences")) return { saved: [], failed: keysOf(changes) };
            screen = { ...screen, ...changes };
            return { saved: keysOf(changes), failed: [] };
          },
        });
      });
      vi.unstubAllGlobals();
      if (code) expect(result).toEqual({ ok: false, code, local });
      else expect(result).toMatchObject({ ok: true, stored: local === "all", ...(local !== "all" && { local }) });
      // The log claims no change here that a restart would undo.
      if (local !== "all") expect(readGistSyncJournal().history[0]?.device).toBe(0);
    });
    saveState = async () => {};
    respond = fakeGithub;

    // After a restart the device has what was reported, and no more.
    device.state = saved;
    device.preferences = screen;
    await on(device, async (t) => {
      const has: Record<Part, boolean> = {
        main: JSON.stringify(t.app().state.decisions).includes("from A"),
        queue: readReadingQueue().some((row) => row.fullName === "a/a"),
        smart: readSmartCollections().some((row) => row.id === "sc-a"),
        preferences: screen["appearance.accent"] === "rose",
      };
      for (const part of PARTS) expect(has[part], part).toBe(!fails.has(part));
      expect(JSON.stringify(remote()).includes("from B")).toBe(answer !== "refused");
      // Merging again brings the rest, and the gist loses nothing.
      expect(await t.confirm(await t.preview(GIST_ID), "merge")).toMatchObject({ ok: true, stored: true });
      expect(readReadingQueue().map((row) => row.fullName)).toContain("a/a");
      expect(readSmartCollections().map((row) => row.id)).toContain("sc-a");
      expect(JSON.stringify(t.app().state.decisions)).toContain("from A");
      expect(device.preferences["appearance.accent"]).toBe("rose");
      const text = JSON.stringify(remote());
      for (const row of ["from A", "from B", "goal A", "sc-a"]) expect(text).toContain(row);
      expect(remote().preferences?.["appearance.accent"]).toBe("rose");
    });
  });

  it("waits for the storage before it says that the merge was kept", async () => {
    const device = await start();
    await on(device, async (t) => {
      const shown = await t.preview(GIST_ID);
      const waiting: Array<() => void> = [];
      saveState = () => new Promise((resolve) => { waiting.push(resolve); });
      let result: unknown;
      let running!: Promise<unknown>;
      act(() => {
        running = syncGist({ preview: shown, mode: "merge", acknowledged: false }).then((value) => { result = value; });
      });
      await waitFor(() => expect(patches()).toBe(1));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(result).toBeUndefined();
      saveState = async () => {};
      await act(async () => {
        waiting.forEach((finish) => finish());
        await running;
      });
      expect(result).toMatchObject({ ok: true, stored: true });
    });
  });

  it("does not wait forever, and then says that it does not know", async () => {
    const device = await start();
    await on(device, async (t) => {
      const shown = await t.preview(GIST_ID);
      saveState = () => new Promise(() => {});
      respond = loseAnswer(404, false);
      vi.useFakeTimers();
      try {
        let result: unknown;
        await act(async () => {
          void syncGist({ preview: shown, mode: "merge", acknowledged: false }).then((value) => { result = value; });
          await vi.advanceTimersByTimeAsync(30_000);
        });
        expect(result).toEqual({ ok: false, code: "gist_sync.not_writable", local: "unknown" });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("claims nothing about this device when the merge had nothing to bring here", async () => {
    const { a } = await pair(live());
    await on(a, async (t) => {
      act(() => t.app().updateDecisionNote("a/a", "from A", []));
      respond = loseAnswer(404, false);
      expect(await t.sync("merge")).toEqual({ ok: false, code: "gist_sync.not_writable" });
    });
  });
});
