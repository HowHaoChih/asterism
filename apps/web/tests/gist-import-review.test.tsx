// @vitest-environment happy-dom
/**
 * Importing a backup of an earlier version while automatic Gist sync runs. The store, the scheduler
 * and localStorage are the real ones; GitHub is a fake that counts every request.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIST_SYNC_FILENAME, buildGistSyncPayload,
  type AsterismState, type HttpRequest, type HttpResponse,
} from "@asterism/core";

const GIST = "abc123def456";
const API = "https://api.github.com";
const T1 = "2026-01-01T00:00:00.000Z";
const persisted: { current: AsterismState | null } = { current: null };
let requests: HttpRequest[] = [];
let answer: (req: HttpRequest) => HttpResponse | Promise<HttpResponse> | undefined;
let content: string;

const reply = (status: number, body: unknown = {}): HttpResponse => ({ status, headers: {}, text: JSON.stringify(body) });
const gistResponse = () => reply(200, { id: GIST, public: false, files: { [GIST_SYNC_FILENAME]: { content } } });
function github(req: HttpRequest): HttpResponse {
  if (req.url === `${API}/user`) return reply(200, { login: "reader", id: 11 });
  if (!req.url.startsWith(`${API}/gists`)) return reply(200, []);
  if (req.url === `${API}/gists?per_page=100`) return reply(200, []);
  if (req.method !== "GET") content = JSON.parse(req.body!).files[GIST_SYNC_FILENAME].content;
  return gistResponse();
}

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    mode: "web-local",
    storage: {
      loadState: async () => structuredClone(persisted.current),
      saveState: async (state: AsterismState) => { persisted.current = structuredClone(state); },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        requests.push(req);
        return (await answer(req)) ?? github(req);
      },
    },
    bootstrap: async () => ({
      available: true, detectedEnvVars: [], ollamaModels: [], hasGithubToken: true, followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { GistAutoSyncRuntime } = await import("../src/store/GistAutoSyncRuntime");
const { GIST_AUTO_CHECK, GIST_AUTO_QUEUE, gistAutoPending, hasVerifiedGistWrite } = await import("../src/store/gistAutoStatus");
const { createGist, previewGist, syncGist } = await import("../src/store/gistStudio");
const { discoverSyncGists } = await import("../src/store/gistStudioAccess");
const { noteGistPending } = await import("../src/store/gistSyncJournal");
const { GIST_CREATE_PENDING_KEY } = await import("../src/store/gistCreateRecovery");
const { DEFAULT_APPEARANCE_PREFERENCES } = await import("../src/lib/appearancePreferences");

let app: ReturnType<typeof useAsterism>;
/** Mounts the scheduler under the same conditions as App.tsx. */
function Shell() {
  app = useAsterism();
  const { autoGistSync, gistSync } = app.state.config;
  return autoGistSync && gistSync?.gistId && hasVerifiedGistWrite(gistSync) && app.localBridge.hasGithubToken ? (
    <GistAutoSyncRuntime
      gistId={gistSync.gistId}
      state={app.state}
      locale="en"
      appearance={DEFAULT_APPEARANCE_PREFERENCES}
      display={{ theme: "light", density: "comfortable", onThemeChange: () => {}, onDensityChange: () => {} }}
      onAppearanceChange={() => {}}
      onSetUiLanguage={() => true}
    />
  ) : null;
}

const LINK = { gistId: GIST, writeVerified: true, etag: '"old"', lastDirection: "push" as const, lastSyncedAt: T1 };
/** One upload as 0.3.0-beta.2 queued it, next to an operation that has nothing to do with a Gist. */
const queue = {
  updatedAt: T1,
  items: [
    { id: "sq_a", kind: "push_gist" as const, target: "global", enqueuedAt: T1, attempts: 0, status: "pending" as const },
    { id: "sq_b", kind: "star_repo" as const, target: "acme/star", enqueuedAt: T1, attempts: 0, status: "pending" as const },
  ],
};
const device = (note: string, over: object = {}, config: object = {}) => ({
  version: 2,
  demoSeed: false,
  config: {
    mode: "live", me: "reader", uiLanguage: "en", tastemakers: [], autoGistSync: true, gistSync: LINK, ...config,
  },
  repos: {},
  events: [],
  decisions: { "acme/now": { repo: "acme/now", decision: "keep", decidedAt: T1, note, tags: [] } },
  ...over,
}) as unknown as AsterismState;
/** The text the export in Settings writes. */
const exported = (state: AsterismState) => JSON.stringify(state, null, 2);

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const start = async (state?: AsterismState) => {
  if (state) persisted.current = structuredClone(state);
  const view = render(<Shell />);
  await pass(1_000);
  expect(app.hydrated).toBe(true);
  await pass(20_000);
  return view;
};
const importText = async (text: string) => {
  await act(async () => { expect(await app.importJsonConfig(text)).toEqual({ ok: true, kind: "backup" }); });
};
const calls = () => requests.filter((r) => r.url.startsWith(`${API}/gists`)).map((r) => r.method);
const writes = () => calls().filter((method) => method !== "GET");
/** Everything that makes a mounted scheduler send something. */
const provoke = async () => {
  act(() => app.updateDecisionNote("acme/now", `edited ${requests.length}`, []));
  for (const name of [GIST_AUTO_QUEUE, GIST_AUTO_CHECK, "online", "focus"]) act(() => void window.dispatchEvent(new Event(name)));
  await pass(120_000);
};
const deferred = () => {
  let release!: (response: HttpResponse) => void;
  const response = new Promise<HttpResponse>((resolve) => { release = resolve; });
  return { response, release };
};
const expectReview = () => {
  const { config, syncQueue, decisions } = app.state;
  expect(config.autoGistSync).toBe(false);
  // Still linked, so that it can be compared.
  expect(config.gistSync).toMatchObject({ gistId: GIST, lastSyncedAt: T1, writeVerified: false, reviewRequired: true });
  expect(config.gistSync?.etag).toBeUndefined();
  expect(syncQueue?.items.map(({ id }) => id)).toEqual(["sq_b"]);
  expect(decisions["acme/now"]).toBeDefined();
};

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-03-01T00:00:00.000Z") });
  requests = [];
  answer = () => undefined;
  content = JSON.stringify(buildGistSyncPayload(device("on GitHub"), { now: T1 }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("a linked backup with an upload of an earlier version", () => {
  it.each(["automatic sync was running", "nothing was linked"])("sends nothing before a new review when %s", async (before) => {
    const linked = before === "automatic sync was running";
    let view = await start(device("before", {}, linked ? {} : { gistSync: undefined, autoGistSync: false }));
    expect(calls().length > 0).toBe(linked);
    requests = [];
    await importText(exported(device("imported", { syncQueue: queue })));
    expectReview();
    await provoke();
    expect(calls()).toEqual([]);
    await act(async () => {
      expect(await app.pushGistSync()).toMatchObject({ ok: false, code: "gist_sync.review_required" });
    });
    expect(calls()).toEqual([]);
    // Not taken for an upload that might have created a Gist: it had one.
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBeNull();

    view.unmount();
    view = await start();
    expectReview();
    await provoke();
    expect(calls()).toEqual([]);

    // Comparing only reads. The confirmed choice is the first and only write.
    let preview!: Awaited<ReturnType<typeof previewGist>>;
    await act(async () => { preview = await previewGist(undefined); });
    if (!("gistId" in preview)) throw new Error(preview.code);
    const reviewed = preview;
    expect(writes()).toEqual([]);
    await act(async () => {
      expect(await syncGist({ preview: reviewed, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(writes()).toEqual(["PATCH"]);
    expect(app.state.config.gistSync).toMatchObject({ writeVerified: true });
    expect(app.state.config.autoGistSync).toBe(false);
  });

  it("is retired before any part of the app sees the new state", async () => {
    await start(device("before"));
    const seen: Array<[boolean | undefined, boolean, number]> = [];
    const Watch = () => {
      Shell();
      const { config, syncQueue, decisions } = app.state;
      if (decisions["acme/now"]?.note === "imported") {
        seen.push([config.autoGistSync, hasVerifiedGistWrite(config.gistSync), syncQueue?.items.length ?? 0]);
      }
      return null;
    };
    cleanup();
    render(<Watch />);
    await pass(1_000);
    await importText(exported(device("imported", { syncQueue: queue })));
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((entry) => JSON.stringify(entry)))).toEqual(new Set(["[false,false,1]"]));
  });

  it("stops the timer of an edit from before the import", async () => {
    await start(device("before"));
    act(() => app.updateDecisionNote("acme/now", "a waiting edit", []));
    await pass(7_000);
    expect(gistAutoPending(GIST)).toBe(true);
    expect(writes()).toEqual([]);
    requests = [];
    await importText(exported(device("imported", { syncQueue: queue })));
    await pass(120_000);
    expect(calls()).toEqual([]);
  });

  it.each(["the check", "the last check before an upload"])("ignores the late answer to %s", async (stage) => {
    await start(device("before"));
    requests = [];
    const late = deferred();
    const held = stage === "the check" ? 1 : 2;
    let reads = 0;
    answer = (req) => req.url === `${API}/gists/${GIST}` && ++reads === held ? late.response : undefined;
    act(() => app.updateDecisionNote("acme/now", "a waiting edit", []));
    act(() => void window.dispatchEvent(new Event(GIST_AUTO_QUEUE)));
    await pass(9_000);
    expect(reads).toBe(held);
    await importText(exported(device("imported", { syncQueue: queue })));
    await act(async () => { late.release(gistResponse()); });
    await provoke();
    expect(writes()).toEqual([]);
    expectReview();
    expect(app.state.decisions["acme/now"].note).toMatch(/^edited/);
  });

  it("does not record the late answer of an upload that was sent before", async () => {
    await start(device("before"));
    const late = deferred();
    answer = (req) => req.method === "PATCH" ? late.response : undefined;
    act(() => app.updateDecisionNote("acme/now", "a waiting edit", []));
    await pass(9_000);
    expect(writes()).toEqual(["PATCH"]);
    await importText(exported(device("imported", { syncQueue: queue })));
    await act(async () => { late.release(gistResponse()); });
    await provoke();
    expect(writes()).toEqual(["PATCH"]);
    expectReview();
  });

  it("does not accept a preview or a candidate from before the import", async () => {
    await start(device("before"));
    const preview = await previewGist(undefined);
    if (!("gistId" in preview)) throw new Error(preview.code);
    answer = (req) => req.url.startsWith(`${API}/gists?`)
      ? reply(200, [{ id: "cde234f01234", public: false, files: { [GIST_SYNC_FILENAME]: { content } } }]) : undefined;
    const candidates = await discoverSyncGists();
    expect(candidates.gists).toHaveLength(1);
    await importText(exported(device("before", { syncQueue: queue })));
    expect([candidates.isCurrent(), candidates.select("cde234f01234")]).toEqual([false, false]);
    for (const mode of ["merge", "push"] as const) {
      await act(async () => {
        expect(await syncGist({ preview, mode, acknowledged: true })).toEqual({ ok: false, code: "gist_sync.superseded" });
      });
    }
    expect(writes()).toEqual([]);
    expectReview();
  });

  it("gives back the state and the sync of this device when the import is undone", async () => {
    await start(device("before"));
    const { note } = app.state.decisions["acme/now"];
    await importText(exported(device("imported", { syncQueue: queue })));
    act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
    expect(app.state.decisions["acme/now"].note).toBe(note);
    expect(app.state.syncQueue?.items ?? []).toEqual([]);
    expect(app.state.config).toMatchObject({ autoGistSync: true, gistSync: { writeVerified: true } });
  });
});

describe("other backups", () => {
  it("keep automatic sync when they have no old upload", async () => {
    await start(device("before"));
    requests = [];
    await importText(exported(device("imported", { syncQueue: { ...queue, items: [queue.items[1]] } })));
    expect(app.state.config).toMatchObject({ autoGistSync: true, gistSync: LINK });
    await provoke();
    expect(writes()).toEqual(["PATCH"]);
  });

  it("record an old upload without a link, and create nothing by themselves", async () => {
    await start(device("before"));
    requests = [];
    await importText(exported(device("imported", { syncQueue: queue }, { gistSync: undefined })));
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toMatch(/^legacy:sq_a/);
    expect(app.state.syncQueue?.items.map(({ id }) => id)).toEqual(["sq_b"]);
    await act(async () => { expect(await createGist()).toEqual({ ok: false, code: "gist_sync.create_unknown" }); });
    await provoke();
    expect(calls()).toEqual([]);
  });

  it("need a review here as after a restart while changes of this device still wait", async () => {
    await start(device("before", {}, { autoGistSync: false }));
    noteGistPending(GIST, [{ section: "decisions", key: "acme/now" }]);
    await importText(exported(device("imported")));
    expect(app.state.config).toMatchObject({ autoGistSync: false, gistSync: { gistId: GIST, reviewRequired: true } });
    await provoke();
    expect(calls()).toEqual([]);
  });
});
