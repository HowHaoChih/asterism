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
import { BrowserSecretPort } from "../src/adapters/browser";
import gistRestore from "../../../shared/gist-restore-cases.json";
import { TauriSecretPort, type TauriInvoke } from "../src/adapters/tauri";

const GIST = "abc123def456";
const API = "https://api.github.com";
const T1 = "2026-01-01T00:00:00.000Z";
const persisted: { current: AsterismState | null } = { current: null };
let requests: HttpRequest[] = [];
let answer: (req: HttpRequest) => HttpResponse | Promise<HttpResponse> | undefined;
let content: string;
/** The saved token. Without one at the start, the local bridge has its own. */
let savedToken = "";
let bridgeToken = true;
const TOKEN_A = "gho_fixture_acct_a000000";
const TOKEN_A2 = "gho_fixture_acct_a111111";
const TOKEN_B = "gho_fixture_acct_b000000";
const tokenOf = (req: HttpRequest) => new Headers(req.headers).get("authorization")?.replace(/^Bearer /, "") ?? "";

const reply = (status: number, body: unknown = {}): HttpResponse => ({ status, headers: {}, text: JSON.stringify(body) });
const gistResponse = () => reply(200, { id: GIST, owner: { id: 11 }, public: false, files: { [GIST_SYNC_FILENAME]: { content } } });
function github(req: HttpRequest): HttpResponse {
  if (req.url === `${API}/user`) return reply(200, tokenOf(req) === TOKEN_B ? { login: "other", id: 22 } : { login: "reader", id: 11 });
  if (req.url.startsWith(`${API}/user/starred/`)) return reply(req.method === "GET" ? 404 : 204);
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
    // The secure store of the desktop app, so that a sign-in outlives a restart.
    secrets: new TauriSecretPort((async (cmd: string, args: Record<string, unknown> = {}) => {
      if (args.key !== "github_token") return "";
      if (cmd === "secret_set") savedToken = String(args.value);
      return savedToken;
    }) as TauriInvoke, new BrowserSecretPort(), () => false),
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        requests.push(req);
        return (await answer(req)) ?? github(req);
      },
    },
    bootstrap: async () => ({
      available: true, detectedEnvVars: [], ollamaModels: [], hasGithubToken: bridgeToken, followConfig: null,
    }),
  }),
}));

/** Holds an import at its last step, where it waits for the language of the backup. */
let localeGate: Promise<unknown> | undefined;
vi.mock("../src/i18n", async (original) => {
  const i18n = await original<typeof import("../src/i18n")>();
  return { ...i18n, ensureLocaleLoaded: async (locale: Parameters<typeof i18n.ensureLocaleLoaded>[0]) => {
    await localeGate;
    return i18n.ensureLocaleLoaded(locale);
  } };
});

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
  return autoGistSync && gistSync?.gistId && hasVerifiedGistWrite(gistSync) && (app.githubToken || app.localBridge.hasGithubToken) ? (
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

const LINK = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"old"', lastDirection: "push" as const, lastSyncedAt: T1 };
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
  savedToken = "";
  bridgeToken = true;
  localeGate = undefined;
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
    if (linked) expectReview();
    else expect(app.state.config.gistSync).toBeUndefined();
    await provoke();
    expect(calls()).toEqual([]);
    if (linked) await act(async () => {
      expect(await app.pushGistSync()).toMatchObject({ ok: false, code: "gist_sync.review_required" });
    });
    expect(calls()).toEqual([]);
    // Not taken for an upload that might have created a Gist: it had one.
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBeNull();

    view.unmount();
    view = await start();
    if (linked) expectReview();
    else expect(app.state.config.gistSync).toBeUndefined();
    await provoke();
    expect(calls()).toEqual([]);

    // Comparing only reads. The confirmed choice is the first and only write.
    let preview!: Awaited<ReturnType<typeof previewGist>>;
    await act(async () => { preview = await previewGist(linked ? undefined : GIST); });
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
      ? reply(200, [{ id: "cde234f01234", owner: { id: 11 }, public: false, files: { [GIST_SYNC_FILENAME]: { content } } }]) : undefined;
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

describe("undoing an import", () => {
  const signIn = (token: string) => act(async () => {
    await app.githubDeviceLogin.connect(token, new AbortController().signal);
  });
  /** Account A with a verified link and explicit non-Gist permissions. */
  const startAsA = async (
    over: { syncKeepToGithub?: boolean; syncFollowToGithub?: boolean; syncListsToGithub?: boolean } = {},
    legacyJobs = false,
  ) => {
    savedToken = TOKEN_A;
    bridgeToken = false;
    const view = await start(device("mine", legacyJobs ? { syncQueue: { ...queue, items: [queue.items[1]] } } : {}));
    // The sign-in of this session names the account.
    await signIn(TOKEN_A);
    await act(async () => app.updateConfig((config) => ({
      ...config,
      syncKeepToGithub: true, syncFollowToGithub: true, syncListsToGithub: true, ...over,
      autoGistSync: true, gistSync: { ...config.gistSync!, writeVerified: true, reviewRequired: false },
    })));
    await pass(20_000);
    expect(calls().length).toBeGreaterThan(0);
    return view;
  };
  const importOther = async (over: object = {}, config: object = {}) => {
    await importText(exported(device("imported", over, { autoGistSync: false, gistSync: undefined, ...config })));
    requests = [];
  };
  const undo = () => act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
  const outside = () => requests.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.url}`);
  /** Nothing goes out by itself: not now, not on an edit or a wake-up, not after a restart. */
  const expectQuiet = async (view: { unmount: () => void }) => {
    expect(app.state.config.autoGistSync).toBe(false);
    expect(hasVerifiedGistWrite(app.state.config.gistSync)).toBe(false);
    await provoke();
    await act(async () => { await app.drainSyncQueueNow(); });
    expect([calls(), outside()]).toEqual([[], []]);
    const link = app.state.config.gistSync;
    view.unmount();
    await start();
    expect(app.canRestorePreImport).toBe(false);
    expect(app.state.config.gistSync).toEqual(link);
    await provoke();
    expect([calls(), outside()]).toEqual([[], []]);
  };

  it.each([
    ["another account signed in", () => signIn(TOKEN_B), "other", false],
    ["another token was entered", () => act(async () => { await app.setGithubToken(TOKEN_B); }), "reader", false],
    ["the account signed out", () => act(async () => { await app.setGithubToken(""); }), "reader", false],
    ["the account signed out and in again", async () => {
      await act(async () => { await app.setGithubToken(""); });
      await signIn(TOKEN_A2);
    }, "reader", true],
    ["another account signed in and out again", async () => {
      await signIn(TOKEN_B);
      await signIn(TOKEN_A);
    }, "reader", true],
  ])("brings back the data but no Gist link or inherited work after %s", async (_name, change, me, ownConsent) => {
    const view = await startAsA({ syncKeepToGithub: false }, true);
    const { note } = app.state.decisions["acme/now"];
    act(() => app.decide("acme/star", "keep"));
    await pass(60_000);
    expect(app.state.syncQueue?.items.map(({ kind }) => kind)).toEqual(["star_repo"]);
    expect(app.pendingSyncCount.total).toBe(0);
    await importOther();
    await change();
    await pass(1_000);
    answer = () => undefined;
    requests = [];
    undo();
    expect(app.state.decisions["acme/now"].note).toBe(note);
    expect(app.state.decisions["acme/star"]).toBeDefined();
    const { config, syncQueue } = app.state;
    expect(config.gistSync).toBeUndefined();
    expect(config.me).toBe(me);
    expect(config.syncListsToGithub).toBe(ownConsent);
    expect(syncQueue?.items ?? []).toEqual([]);
    expect(JSON.stringify(app.state)).not.toMatch(/gho_/);
    expect(app.state).not.toHaveProperty("gistSyncMeta.seenRows");
    await act(async () => { expect((await discoverSyncGists().catch(() => ({ gists: [] }))).gists).toEqual([]); });
    requests = [];
    await expectQuiet(view);
  });

  it.each(["the same account signed in again", "GitHub refused the sign-in"])("keeps the link for a new review after %s", async (change) => {
    const view = await startAsA();
    const { note } = app.state.decisions["acme/now"];
    await importOther();
    if (change === "GitHub refused the sign-in") {
      answer = (req) => req.url.startsWith(`${API}/gists`) ? reply(401) : undefined;
      await act(async () => { await expect(discoverSyncGists()).rejects.toMatchObject({ status: 401 }); });
      answer = () => undefined;
    } else await signIn(TOKEN_A2);
    requests = [];
    undo();
    expect(app.state.decisions["acme/now"].note).toBe(note);
    expect(app.state.config.gistSync).toMatchObject({ gistId: GIST, reviewRequired: true });
    expect(app.state.config.syncListsToGithub).toBe(true);
    await act(async () => {
      expect(await app.pushGistSync()).toMatchObject({ ok: false, code: "gist_sync.review_required" });
    });
    await expectQuiet(view);

    const preview = await previewGist(undefined);
    if (!("gistId" in preview)) throw new Error(preview.code);
    await act(async () => {
      expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(writes()).toEqual(["PATCH"]);
  });

  it("does not use what was confirmed before it", async () => {
    await startAsA();
    await importOther({}, { gistSync: LINK });
    const preview = await previewGist(undefined);
    if (!("gistId" in preview)) throw new Error(preview.code);
    await signIn(TOKEN_A2);
    undo();
    requests = [];
    await act(async () => {
      expect(await syncGist({ preview, mode: "push", acknowledged: true })).toEqual({ ok: false, code: "gist_sync.superseded" });
    });
    expect(calls()).toEqual([]);
  });

  it("compares the new sign-in with the account from before the import, not with the name in the backup", async () => {
    // The local bridge signs in, so no account was named before.
    await start(device("mine"));
    await importOther({}, { me: "other" });
    await signIn(TOKEN_B);
    undo();
    expect(app.state.config).toMatchObject({ me: "other", autoGistSync: false });
    expect(app.state.config.gistSync).toBeUndefined();
    requests = [];
    await provoke();
    expect([calls(), outside()]).toEqual([[], []]);
  });

  it("does not turn on what the first account had off", async () => {
    await startAsA({ syncKeepToGithub: false, syncFollowToGithub: false });
    await importOther({}, { syncKeepToGithub: true, syncFollowToGithub: true });
    await signIn(TOKEN_B);
    undo();
    expect(app.state.config).toMatchObject({ syncKeepToGithub: false, syncFollowToGithub: false, syncListsToGithub: false });
  });

  it("goes on as before when the sign-in did not change, also with waiting work", async () => {
    await startAsA();
    answer = (req) => req.method === "PUT" ? reply(503) : undefined;
    act(() => app.decide("acme/star", "keep"));
    await pass(60_000);
    expect(app.pendingSyncCount.pending).toBe(1);
    const { starSyncStatus: _beforeReceipt, ...before } = app.state as AsterismState & { starSyncStatus?: unknown };
    await importOther();
    expect(app.state.decisions["acme/star"]).toBeUndefined();
    answer = () => undefined;
    requests = [];
    await act(async () => { await app.drainSyncQueueNow(); });
    expect(outside()).not.toContain(`PUT ${API}/user/starred/acme/star`);
    undo();
    expect(app.state).toEqual(before);
    expect(app.state.decisions["acme/star"]?.decision).toBe("keep");
    await pass(0);
    expect(app.pendingSyncCount.pending).toBe(1);
    requests = [];
    await provoke();
    expect(writes()).toEqual(["PATCH"]);
    await act(async () => { await app.drainSyncQueueNow(); });
    expect(outside()).toContain(`PUT ${API}/user/starred/acme/star`);
  });

  it("undoes a Skip pulled from Gist without a GitHub star write", async () => {
    await startAsA();
    act(() => app.updateConfig((config) => ({ ...config, autoGistSync: false })));
    await act(async () => { app.decide("acme/star", "keep"); });
    await pass(0);
    await act(async () => { app.undoDecision("acme/star"); });
    await pass(0);
    expect(app.state.decisions["acme/star"]).toBeUndefined();
    content = JSON.stringify(buildGistSyncPayload(device("remote", {
      decisions: { "acme/star": { repo: "acme/star", decision: "skip", decidedAt: "2026-03-02T00:00:00.000Z" } },
    }), { now: "2026-03-02T00:00:00.000Z" }));
    const preview = await previewGist(undefined);
    if (!("gistId" in preview)) throw new Error(preview.code);
    await act(async () => { expect(await syncGist({ preview, mode: "pull", acknowledged: true })).toMatchObject({ ok: true }); });
    expect(app.state.decisions["acme/star"]?.decision).toBe("skip");
    requests = [];
    await act(async () => { app.undoDecision("acme/star"); });
    await pass(0);
    expect(app.state.decisions["acme/star"]).toBeUndefined();
    expect(requests.filter((req) => req.url === `${API}/user/starred/acme/star`)).toEqual([]);
  });

  it("uses the state at the import, not the one before a sign-in that came while it was read", async () => {
    await startAsA();
    let importing!: Promise<unknown>;
    await act(async () => {
      importing = app.importJsonConfig(exported(device("imported", {}, { uiLanguage: "ko", autoGistSync: false, gistSync: undefined })));
      void app.setGithubToken(TOKEN_B);
      await importing;
    });
    await pass(1_000);
    undo();
    expect(app.state.config.autoGistSync).toBe(false);
    expect(hasVerifiedGistWrite(app.state.config.gistSync)).toBe(false);
  });
});

describe("a backup without an old upload", () => {
  const OTHER = "fed654cba321";
  /** Exported by this device while automatic sync was allowed. */
  const backup = (config: object = {}) => exported(device("imported", {}, config));
  const signedIn = async (config: object = {}) => {
    savedToken = TOKEN_A;
    bridgeToken = false;
    const view = await start(device("before", {}, config));
    expect(app.githubToken).toBe(TOKEN_A);
    return view;
  };
  const refuse = async () => {
    answer = (req) => req.url.startsWith(`${API}/gists`) ? reply(401) : undefined;
    await act(async () => { await expect(discoverSyncGists()).rejects.toMatchObject({ status: 401 }); });
    answer = () => undefined;
  };
  const turnOff = () => act(async () => app.updateConfig((config) => ({ ...config, autoGistSync: false })));
  const link = (gistSync?: typeof LINK) => act(async () => app.updateConfig((config) => ({ ...config, gistSync })));
  const signIn = (token: string) => act(async () => {
    await app.githubDeviceLogin.connect(token, new AbortController().signal);
  });
  const signOut = () => act(async () => { await app.setGithubToken(""); });
  /** Nothing is sent now, on a wake-up, or after a restart. */
  const expectNothingSent = async (view: { unmount: () => void }) => {
    expect(app.state.decisions["acme/now"].note).toBe("imported");
    expect(app.state.config.autoGistSync).toBe(false);
    await provoke();
    expect(calls()).toEqual([]);
    view.unmount();
    await start();
    expect(app.state.config.autoGistSync).toBe(false);
    await provoke();
    expect(calls()).toEqual([]);
  };
  const withdrawals: Array<[string, () => Promise<unknown>]> = [
    ["GitHub refused the sign-in", refuse],
    ["another account signed in", () => signIn(TOKEN_B)],
    ["the account signed out", signOut],
    ["the account signed in again", () => signIn(TOKEN_A2)],
    ["another Gist was linked", () => link({ ...LINK, gistId: OTHER })],
    ["the Gist was unlinked", () => link()],
  ];

  it.each(withdrawals)("needs a new review when %s before the import", async (_name, withdraw) => {
    const view = await signedIn();
    await withdraw();
    await pass(1_000);
    requests = [];
    await importText(backup());
    const kept = app.state.config.gistSync;
    if (kept) expect(kept).toMatchObject({ gistId: GIST, writeVerified: false, reviewRequired: true });
    if (kept) await act(async () => {
      expect(await app.pushGistSync()).toMatchObject({ ok: false });
    });
    await expectNothingSent(view);
  });

  it.each(withdrawals)("needs a new review when %s while it is read", async (_name, withdraw) => {
    const view = await signedIn();
    const locale = deferred();
    localeGate = locale.response;
    let importing!: Promise<unknown>;
    act(() => { importing = app.importJsonConfig(backup()); });
    await withdraw();
    await pass(1_000);
    requests = [];
    expect(app.state.decisions["acme/now"].note).not.toBe("imported");
    await act(async () => { locale.release(reply(200)); await importing; });
    const kept = app.state.config.gistSync;
    if (kept) expect(kept).toMatchObject({ gistId: GIST, writeVerified: false, reviewRequired: true });
    await expectNothingSent(view);
  });

  it.each(["before the import", "while it is read"])("leaves automatic sync off when it was turned off %s", async (when) => {
    const view = await signedIn();
    if (when === "before the import") {
      await turnOff();
      requests = [];
      await importText(backup());
    } else {
      requests = [];
      await act(async () => {
        const importing = app.importJsonConfig(backup());
        app.updateConfig((config) => ({ ...config, autoGistSync: false }));
        await importing;
      });
    }
    // Uploading by hand was not withdrawn.
    expect(app.state.config.gistSync).toEqual(LINK);
    await expectNothingSent(view);
  });

  it("stops the timer of an edit when the sign-in was refused before the import", async () => {
    const view = await signedIn();
    act(() => app.updateDecisionNote("acme/now", "a waiting edit", []));
    await pass(7_000);
    await refuse();
    requests = [];
    await importText(backup());
    await pass(120_000);
    await expectNothingSent(view);
  });

  it.each([
    ["of another account", { me: "reader", gistSync: { ...LINK, ownerId: 22 } }, {}],
    ["that needed a review itself", { gistSync: { ...LINK, reviewRequired: true } }, {}],
    ["on a device that never confirmed an upload", {}, { autoGistSync: false, gistSync: undefined }],
    ["of an earlier version on such a device", { gistSync: { ...LINK, writeVerified: undefined } }, { autoGistSync: false, gistSync: undefined }],
  ])("needs a review for one %s", async (_name, config, here) => {
    const view = await signedIn(here);
    requests = [];
    await importText(backup(config));
    const kept = app.state.config.gistSync;
    if (kept) expect(kept).toMatchObject({ gistId: GIST, writeVerified: false, reviewRequired: true });
    await expectNothingSent(view);
  });

  it("does not allow uploads that were not confirmed here", async () => {
    const view = await signedIn({ autoGistSync: false, gistSync: { gistId: GIST, ownerId: 11, writeVerified: false, lastDirection: "pull" } });
    requests = [];
    await importText(backup());
    expect(hasVerifiedGistWrite(app.state.config.gistSync)).toBe(false);
    await expectNothingSent(view);
  });

  it("needs a review without a sign-in", async () => {
    bridgeToken = false;
    const view = await start(device("before"));
    await importText(backup());
    expect(app.state.config.gistSync).toBeUndefined();
    await expectNothingSent(view);
  });

  it.each([
    ["automatic sync was turned off", turnOff, false],
    ["the Gist was unlinked", () => link(), true],
    ["another Gist was linked", () => link({ ...LINK, gistId: OTHER }), true],
  ])("is undone without what was withdrawn since: %s", async (_name, withdraw, review) => {
    const view = await signedIn();
    await importText(backup());
    expect(app.state.config.autoGistSync).toBe(true);
    await withdraw();
    act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
    requests = [];
    expect(app.state.decisions["acme/now"].note).not.toBe("imported");
    expect(app.state.config.autoGistSync).toBe(false);
    expect(app.state.config.gistSync).toMatchObject({ gistId: GIST, writeVerified: !review });
    expect(app.state.config.gistSync?.reviewRequired ?? false).toBe(review);
    await provoke();
    expect(calls()).toEqual([]);
    view.unmount();
    await start();
    await provoke();
    expect(calls()).toEqual([]);
  });

  it("is undone with automatic sync when only the import had stopped it", async () => {
    await signedIn();
    await importText(backup({ gistSync: { ...LINK, gistId: OTHER } }));
    expect(app.state.config.autoGistSync).toBe(false);
    expect(app.state.config.gistSync).toBeUndefined();
    act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
    expect(app.state.config).toMatchObject({ autoGistSync: true, gistSync: { gistId: GIST, writeVerified: true } });
    requests = [];
    await provoke();
    expect(writes()).toEqual(["PATCH"]);
  });

  it("is undone with automatic sync that was turned off and on again", async () => {
    await signedIn();
    await importText(backup());
    await turnOff();
    await act(async () => app.updateConfig((config) => ({ ...config, autoGistSync: true })));
    act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
    expect(app.state.config).toMatchObject({ autoGistSync: true, gistSync: { gistId: GIST, writeVerified: true } });
  });
});

describe("a start from a restored desktop snapshot", () => {
  const cases = gistRestore.cases.map(({ name, snapshot, restored }) =>
    [name, snapshot as unknown as AsterismState, restored as unknown as AsterismState] as const);
  const withVerifiedOwner = (state: AsterismState): AsterismState => ({
    ...state, config: { ...state.config, gistSync: { ...state.config.gistSync, ownerId: 11 } },
  });
  const expectSilence = async () => {
    await provoke();
    await act(async () => { await app.drainSyncQueueNow(); });
    expect(calls()).toEqual([]);
  };

  it.each(cases.flatMap(([name, , restored]) => [
    [name, "the same account", TOKEN_A, restored] as const,
    [name, "another account", TOKEN_B, restored] as const,
    [name, "a sign-in GitHub refuses", TOKEN_A, restored] as const,
    [name, "no sign-in", "", restored] as const,
  ]))("sends nothing for a Gist by itself (%s, %s)", async (_name, who, token, restored) => {
    savedToken = token;
    bridgeToken = false;
    if (who === "a sign-in GitHub refuses") answer = () => reply(401);
    let view = await start(restored);
    for (const round of [1, 2]) {
      expect(app.state.decisions["acme/now"].note).toMatch(round === 1 ? /^from the snapshot$/ : /^edited/);
      expect(app.state.config.autoGistSync).toBe(false);
      expect(hasVerifiedGistWrite(app.state.config.gistSync)).toBe(false);
      expect(app.state.syncQueue?.items.filter(({ kind }) => kind === "push_gist") ?? []).toEqual([]);
      await expectSilence();
      if (round === 2) break;
      view.unmount();
      view = await start();
    }
  });

  it("goes on only after a new comparison was confirmed", async () => {
    savedToken = TOKEN_A;
    bridgeToken = false;
    await start(withVerifiedOwner(cases[0][2]));
    await act(async () => {
      expect(await app.pushGistSync()).toMatchObject({ ok: false, code: "gist_sync.review_required" });
    });
    expect(calls()).toEqual([]);
    let preview!: Awaited<ReturnType<typeof previewGist>>;
    await act(async () => { preview = await previewGist(undefined); });
    if (!("gistId" in preview)) throw new Error(preview.code);
    const reviewed = preview;
    expect(writes()).toEqual([]);
    await act(async () => {
      expect(await syncGist({ preview: reviewed, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(writes()).toEqual(["PATCH"]);
  });

  it("still guards against a second Gist when the old upload may have created one", async () => {
    const [, snapshot, restored] = cases[3];
    await start(restored);
    const marker = localStorage.getItem(GIST_CREATE_PENDING_KEY);
    expect(marker).toMatch(/^legacy:sq_a/);
    await act(async () => { expect(await createGist()).toEqual({ ok: false, code: "gist_sync.create_unknown" }); });
    expect(writes()).toEqual([]);
    // The same record as without the restore, so that an account that has settled it is not asked again.
    cleanup();
    localStorage.clear();
    await start(snapshot);
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBe(marker);
  });

  it("differs from a normal start with the same state, which goes on by itself", async () => {
    savedToken = TOKEN_A;
    bridgeToken = false;
    await start(withVerifiedOwner(cases[1][1]));
    expect(app.state.config.autoGistSync).toBe(true);
    await provoke();
    expect(writes()).toEqual(["PATCH"]);
  });
});

describe("other backups", () => {
  it("keep automatic sync when they have no old upload and nothing was withdrawn", async () => {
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
