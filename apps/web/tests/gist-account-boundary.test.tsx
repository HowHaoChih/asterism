// @vitest-environment happy-dom
/**
 * The real Gist store, scheduler and dialog with synthetic accounts and offline storage/transport.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  GIST_SYNC_FILENAME, buildGistSyncPayload,
  type AsterismState, type HttpRequest, type HttpResponse,
} from "@asterism/core";
import { createTranslator } from "../src/i18n";
import { BrowserSecretPort } from "../src/adapters/browser";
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
let pauseStateWrites = false;
let beforeSecretWrite: (() => Promise<unknown>) | undefined;
const TOKEN_A = "gho_fixture_acct_a000000";
const TOKEN_A2 = "gho_fixture_acct_a111111";
const TOKEN_B = "gho_fixture_acct_b000000";
const tokenOf = (req: HttpRequest) => new Headers(req.headers).get("authorization")?.replace(/^Bearer /, "") ?? "";

const reply = (status: number, body: unknown = {}): HttpResponse => ({ status, headers: {}, text: JSON.stringify(body) });
const gistResponse = () => reply(200, { id: GIST, owner: { id: 11 }, public: false, files: { [GIST_SYNC_FILENAME]: { content } } });
function github(req: HttpRequest): HttpResponse {
  if (req.url === `${API}/user`) return reply(200, tokenOf(req) === TOKEN_B ? { login: "other", id: 22 } : { login: "reader", id: 11 });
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
      saveState: async (state: AsterismState) => { if (!pauseStateWrites) persisted.current = structuredClone(state); },
      getCache: async () => null,
      setCache: async () => {},
    },
    // The secure store of the desktop app, so that a sign-in outlives a restart.
    secrets: new TauriSecretPort((async (cmd: string, args: Record<string, unknown> = {}) => {
      if (args.key !== "github_token") return "";
      if (cmd === "secret_set") {
        await beforeSecretWrite?.();
        savedToken = String(args.value);
      }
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
const { GIST_AUTO_CHECK, GIST_AUTO_QUEUE, GIST_CREDENTIAL_CHANGED_KEY, hasVerifiedGistWrite } = await import("../src/store/gistAutoStatus");
const { previewGist, syncGist } = await import("../src/store/gistStudio");
const { discoverSyncGists } = await import("../src/store/gistStudioAccess");
const { noteGistPending } = await import("../src/store/gistSyncJournal");
const { DEFAULT_APPEARANCE_PREFERENCES } = await import("../src/lib/appearancePreferences");

const { GistSyncHost } = await import("../src/views/settings/GistSyncHost");
const display = { theme: "light", density: "comfortable", onThemeChange: () => {}, onDensityChange: () => {} } as const;
let app: ReturnType<typeof useAsterism>;
/** Mounts the scheduler under the same conditions as App.tsx. */
function Shell({ showDialog = false }: { showDialog?: boolean }) {
  app = useAsterism();
  const { autoGistSync, gistSync } = app.state.config;
  const runtime = autoGistSync && gistSync?.gistId && hasVerifiedGistWrite(gistSync) && (app.githubToken || app.localBridge.hasGithubToken) ? (
    <GistAutoSyncRuntime
      gistId={gistSync.gistId}
      state={app.state}
      locale="en"
      appearance={DEFAULT_APPEARANCE_PREFERENCES}
      display={display}
      onAppearanceChange={() => {}}
      onSetUiLanguage={() => true}
    />
  ) : null;
  return <>{runtime}{showDialog && (
    <GistSyncHost
      locale="en"
      state={app.state}
      appearance={DEFAULT_APPEARANCE_PREFERENCES}
      display={display}
      onAppearanceChange={() => {}}
      onSetUiLanguage={() => true}
      shared={{ safety: "safety", visibility: "visibility", open: "open", lastSync: "", error: (code) => code }}
      autoSync={{ tr: createTranslator("en"), config: app.state.config, locale: "en", hasAuth: true, onUpdateConfig: app.updateConfig, onOpenGithubSettings: () => {} }}
      onOpenGithubSettings={() => {}}
      onSignIn={() => {}}
      onClose={() => {}}
    />
  )}</>;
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

const { readGistSyncJournal } = await import("../src/store/gistSyncJournal");
const signIn = (token: string) => act(async () => {
  await app.githubDeviceLogin.connect(token, new AbortController().signal);
});
const gistCalls = () => requests.filter((req) => req.url.startsWith(`${API}/gists`)).map((req) =>
  [req.method, tokenOf(req) === TOKEN_B ? "B" : "A"]);
const reviewPayload = async () => {
  const review = await previewGist(undefined);
  if (!("gistId" in review)) throw new Error(review.code);
  return review;
};
const prepare = async () => {
  savedToken = TOKEN_A;
  bridgeToken = false;
  const view = await start(device("A local note", {}, { autoGistSync: false }));
  await signIn(TOKEN_A);
  content = JSON.stringify(buildGistSyncPayload(device("A remote note"), { now: T1 }));
  const preview = await reviewPayload();
  await act(async () => {
    expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
  });
  content = JSON.stringify(buildGistSyncPayload(device("A remote note"), { now: T1 }));
  act(() => app.updateConfig((config) => ({ ...config, autoGistSync: true })));
  await pass(20_000);
  expect(app.state.config.autoGistSync).toBe(true);
  return view;
};
const resultFor = (req: HttpRequest, rejectWrite = false) => {
  if (req.url === `${API}/user`) return reply(200, { login: "reader", id: tokenOf(req) === TOKEN_B ? 22 : 11 });
  if (req.url !== `${API}/gists/${GIST}`) return;
  if (req.method === "PATCH" && rejectWrite) return reply(403, { message: "Forbidden" });
  if (req.method === "PATCH") content = JSON.parse(req.body!).files[GIST_SYNC_FILENAME].content;
  return reply(200, { id: GIST, owner: { id: 11, login: "reader" }, public: false, files: {
    [GIST_SYNC_FILENAME]: { content }
  } });
};

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  savedToken = "";
  persisted.current = null;
  pauseStateWrites = false;
  beforeSecretWrite = undefined;
  bridgeToken = false;
  content = JSON.stringify(buildGistSyncPayload(device("A remote note"), { now: T1 }));
  answer = (req) => resultFor(req);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});


it("stops implicit and pending work on a same-name account change, including an already rendered preview", async () => {
  const view = await prepare();
  const stale = await reviewPayload();
  const stalePush = app.pushGistSync;
  noteGistPending(GIST, [{ section: "notes", key: "acme/now" }]);
  expect(readGistSyncJournal().queue?.gistId).toBe(GIST);
  act(() => app.updateDecisionNote("acme/now", "A changed local note", []));
  content = JSON.stringify(buildGistSyncPayload(device("A remote unmerged canary"), { now: T1 }));
  view.rerender(<Shell showDialog />);
  await pass(1_000);
  expect(screen.getByTestId("gist-sync-preview").textContent).toContain("A remote unmerged canary");

  requests = [];
  await signIn(TOKEN_B);
  expect(screen.queryByTestId("gist-sync-preview")).toBeNull();
  expect(document.body.textContent).not.toContain("A remote unmerged canary");
  expect(app.state.config.gistSync).toBeUndefined();
  expect(app.state.config.autoGistSync).toBe(false);
  expect(readGistSyncJournal().queue).toBeNull();
  expect(app.state.decisions["acme/now"]?.note).toBe("A changed local note");
  expect(await stalePush()).toMatchObject({ code: "gist_sync.superseded" });
  expect(await syncGist({ preview: stale, mode: "push", acknowledged: true })).toMatchObject({ code: "gist_sync.superseded" });
  expect(await app.pullGistSync()).toMatchObject({ code: "gist_sync.not_configured" });
  await provoke();
  expect(gistCalls()).toEqual([]);
});

it("never exposes an explicitly requested Gist owned by a different numeric account", async () => {
  await prepare();
  await signIn(TOKEN_B);
  requests = [];
  const before = app.state;
  expect(await previewGist(GIST)).toEqual({ ok: false, code: "gist_sync.wrong_owner" });
  expect(await app.pullGistSync(GIST)).toMatchObject({ ok: false, code: "gist_sync.wrong_owner" });
  expect(gistCalls()).toEqual([["GET", "B"], ["GET", "B"]]);
  expect(app.state.decisions).toEqual(before.decisions);
  expect(app.state.config.gistSync).toBeUndefined();

  const discover = async () => (await discoverSyncGists()).gists;
  answer = (req) => req.url === `${API}/gists?per_page=100`
    ? reply(200, [{ id: GIST, owner: { id: 11 }, public: false, files: { [GIST_SYNC_FILENAME]: {} } }])
    : resultFor(req);
  expect(await discover()).toEqual([]);
});

it("checks the persisted credential before reusing a verified link after an interrupted state save", async () => {
  const view = await prepare();
  pauseStateWrites = true;
  await signIn(TOKEN_B);
  expect(savedToken).toBe(TOKEN_B);
  expect(persisted.current?.config.gistSync).toMatchObject({ gistId: GIST, writeVerified: true });
  expect(persisted.current?.config.autoGistSync).toBe(true);
  view.unmount();
  pauseStateWrites = false;
  requests = [];
  await start();
  await provoke();
  expect(gistCalls()).toEqual([]);
  expect(app.state.config.gistSync).toBeUndefined();
  expect(app.state.config.autoGistSync).toBe(false);
  expect(requests.filter((req) => req.url === `${API}/user`)).toHaveLength(1);
});

it("keeps the link for a same-ID credential, then starts normally with persisted consent", async () => {
  const view = await prepare();
  await signIn(TOKEN_A2);
  expect(app.state.config.gistSync).toMatchObject({ ownerId: 11, reviewRequired: true });
  const preview = await reviewPayload();
  await act(async () => expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true }));
  act(() => app.updateConfig((config) => ({ ...config, autoGistSync: true })));
  await pass(20_000);
  view.unmount();
  requests = [];
  await start();
  expect(app.state.config.gistSync?.ownerId).toBe(11);
  expect(app.state.config.autoGistSync).toBe(true);
  expect(gistCalls()).toEqual([["GET", "A"]]);
});

it.each([
  [TOKEN_A2, 200], [TOKEN_A2, 403], [TOKEN_B, 200], [TOKEN_B, 403],
] as const)("retires persisted consent when another window rotates the credential during boot (%s, %s)", async (nextToken, oldStatus) => {
  savedToken = TOKEN_A;
  persisted.current = device("local note", { syncQueue: { ...queue, items: queue.items.slice(1) } });
  pauseStateWrites = true;
  const pending = deferred();
  answer = (req) => req.url === `${API}/user` && tokenOf(req) === TOKEN_A ? pending.response : resultFor(req);
  const view = render(<Shell />);
  await pass(1_000);
  expect(requests.map(({ method, url }) => [method, url])).toEqual([["GET", `${API}/user`]]);

  savedToken = nextToken;
  act(() => {
    localStorage.setItem(GIST_CREDENTIAL_CHANGED_KEY, "next-credential");
    window.dispatchEvent(new StorageEvent("storage", { key: GIST_CREDENTIAL_CHANGED_KEY, newValue: "next-credential" }));
  });
  await pass(1_000);
  expect.soft(app.hydrated).toBe(true);
  await act(async () => pending.release(reply(oldStatus, { login: "reader", id: 11 })));
  await provoke();
  expect.soft(app.state.config.autoGistSync).toBe(false);
  expect.soft(app.state.config.gistSync).toMatchObject({ gistId: GIST, reviewRequired: true });
  expect.soft(gistCalls()).toEqual([]);
  expect(persisted.current?.config.gistSync?.writeVerified).toBe(true);
  view.unmount();

  requests = [];
  pauseStateWrites = false;
  await start();
  expect(app.state.decisions["acme/now"]?.note).toBe("local note");
  await provoke();
  expect(requests.map(({ method, url }) => [method, url])).toEqual([["GET", `${API}/user`]]);
  expect(app.state.config.autoGistSync).toBe(false);
  expect(app.state.syncQueue?.items.map((item) => item.kind)).toEqual(["star_repo"]);
  if (nextToken === TOKEN_B) {
    expect(app.state.config.gistSync).toBeUndefined();
    return;
  }

  expect(app.state.config.gistSync).toMatchObject({ gistId: GIST, reviewRequired: true });
  const preview = await reviewPayload();
  expect(gistCalls()).toEqual([["GET", "A"]]);
  await act(async () => expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true }));
  expect(gistCalls()).toEqual([["GET", "A"], ["GET", "A"], ["PATCH", "A"]]);
});

it("publishes the rotation before a secret save and ignores a delayed notification after new consent", async () => {
  const view = await prepare();
  const previous = localStorage.getItem(GIST_CREDENTIAL_CHANGED_KEY);
  expect(persisted.current?.config.gistSync?.credentialRevision).toBe(previous);
  const pendingSave = deferred();
  let entered = false;
  beforeSecretWrite = () => { entered = true; return pendingSave.response; };
  requests = [];
  let signInPromise!: Promise<string>;
  await act(async () => { signInPromise = app.githubDeviceLogin.connect(TOKEN_A2, new AbortController().signal); });
  expect(entered).toBe(true);
  const pendingRevision = localStorage.getItem(GIST_CREDENTIAL_CHANGED_KEY);
  expect(pendingRevision).toMatch(/^pending:/);
  expect(savedToken).toBe(TOKEN_A);
  expect(await app.pushGistSync()).toMatchObject({ ok: false });
  expect(requests.map(({ method, url }) => [method, url])).toEqual([["GET", `${API}/user`]]);
  await act(async () => {
    pendingSave.release(reply(200));
    expect(await signInPromise).toBe("reader");
  });
  expect(savedToken).toBe(TOKEN_A2);
  const current = localStorage.getItem(GIST_CREDENTIAL_CHANGED_KEY);
  expect(current).toBe(pendingRevision?.replace(/^pending:/, ""));
  expect(app.state.config.gistSync).toMatchObject({ reviewRequired: true, writeVerified: false });

  const preview = await reviewPayload();
  await act(async () => expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true }));
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: GIST_CREDENTIAL_CHANGED_KEY, newValue: pendingRevision })));
  expect(app.state.config.gistSync).toMatchObject({ credentialRevision: current, writeVerified: true });
  expect(gistCalls()).toEqual([["GET", "A"], ["GET", "A"], ["PATCH", "A"]]);
  await pass(1_000);
  view.unmount();
  requests = [];
  await start();
  expect(app.state.config.gistSync).toMatchObject({ credentialRevision: current, writeVerified: true });
  expect(requests.map(({ method, url }) => [method, url])).toEqual([["GET", `${API}/user`]]);
});

it("does not restore Gist authorization from an imported backup after changing accounts", async () => {
  await prepare();
  const backup = exported(device("A backup note", { syncQueue: queue }));
  await importText(exported(device("interrupted", {}, { gistSync: undefined, autoGistSync: false })));
  await signIn(TOKEN_B);
  act(() => { expect(app.restorePreImportSnapshot()).toBe(true); });
  await importText(backup);
  requests = [];
  await provoke();
  expect(app.state.config.gistSync).toBeUndefined();
  expect(app.state.syncQueue?.items.some((item) => item.kind === "push_gist") ?? false).toBe(false);
  expect(gistCalls()).toEqual([]);
});

it("discards a late preview and revokes a still-open window after a shared credential change", async () => {
  const view = await prepare();
  const pending = deferred();
  answer = (req) => req.url === `${API}/gists/${GIST}` ? pending.response : resultFor(req);
  requests = [];
  view.rerender(<Shell showDialog />);
  await pass(1_000);
  expect(gistCalls()).toEqual([["GET", "A"]]);
  act(() => {
    localStorage.setItem(GIST_CREDENTIAL_CHANGED_KEY, "changed");
    window.dispatchEvent(new StorageEvent("storage", { key: GIST_CREDENTIAL_CHANGED_KEY, newValue: "changed" }));
  });
  await act(async () => pending.release(gistResponse()));
  expect(screen.queryByTestId("gist-sync-preview")).toBeNull();
  expect(app.state.config.gistSync).toBeUndefined();
  expect(gistCalls()).toEqual([["GET", "A"]]);
});

it("rejects a changed owner during confirmation without storing remote data or uploading", async () => {
  await prepare();
  const preview = await reviewPayload();
  const original = app.state.decisions["acme/now"];
  answer = (req) => req.url === `${API}/gists/${GIST}`
    ? reply(200, { id: GIST, owner: { id: 22 }, public: false, files: {
      [GIST_SYNC_FILENAME]: { content: JSON.stringify(buildGistSyncPayload(device("Foreign content"), { now: T1 })) },
    } })
    : resultFor(req);
  requests = [];
  await act(async () => {
    expect(await syncGist({ preview, mode: "merge", acknowledged: true }))
      .toMatchObject({ ok: false, code: "gist_sync.wrong_owner" });
  });
  expect(gistCalls()).toEqual([["GET", "A"]]);
  expect(app.state.decisions["acme/now"]).toEqual(original);
  expect(app.state.config.gistSync).toBeUndefined();
});

it("revokes the mounted preview when credential verification reports expiry", async () => {
  const view = await prepare();
  view.rerender(<Shell showDialog />);
  await pass(1_000);
  expect(screen.queryByTestId("gist-sync-preview")).not.toBeNull();
  answer = (req) => req.url === `${API}/user` ? reply(401) : resultFor(req);
  requests = [];
  await act(async () => {
    expect(await app.pullGistSync()).toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
  });
  expect(screen.queryByTestId("gist-sync-preview")).toBeNull();
  expect(app.state.config.gistSync?.reviewRequired).toBe(true);
  expect(gistCalls()).toEqual([]);
});

const USER = `${API}/user`;
const LIST = `${API}/gists?per_page=100`;
const ownedList = reply(200, [{ id: GIST, owner: { id: 11 }, public: false, files: { [GIST_SYNC_FILENAME]: {} } }]);
const searchRequests = () => requests.map(({ method, url }) => [method, url]);

it.each(["user refusal", "list refusal", "same-name account change"] as const)(
  "retires the mounted preview, earlier search and approval after %s",
  async (reason) => {
    const view = await prepare();
    answer = (req) => req.url === LIST ? ownedList : resultFor(req);
    const candidates = await discoverSyncGists();
    expect(candidates.isCurrent()).toBe(true);
    const approved = await reviewPayload();
    view.rerender(<Shell showDialog />);
    await pass(1_000);
    expect(screen.queryByTestId("gist-sync-confirm")).not.toBeNull();

    const late = deferred();
    answer = (req) => req.url === LIST ? late.response : resultFor(req);
    const delayed = discoverSyncGists().catch((error: unknown) => error);
    await pass(0);
    requests = [];
    answer = (req) => {
      if (reason === "user refusal" && req.url === USER) return reply(403);
      if (reason === "list refusal" && req.url === LIST) return reply(403);
      if (reason === "same-name account change" && req.url === USER) return reply(200, { login: "reader", id: 22 });
      return req.url === LIST ? reply(200, []) : resultFor(req);
    };
    await act(async () => { await discoverSyncGists().catch(() => undefined); });
    const refusalRequests = searchRequests();
    const oldCandidateStillCurrent = candidates.isCurrent();
    const oldConfirmStillVisible = screen.queryByTestId("gist-sync-confirm") !== null;
    const oldPreviewStillVisible = screen.queryByTestId("gist-sync-preview") !== null;
    late.release(ownedList);
    const lateResult = await delayed;

    answer = (req) => resultFor(req);
    requests = [];
    let staleResult: unknown;
    await act(async () => { staleResult = await syncGist({ preview: approved, mode: "push", acknowledged: true }); });
    expect(searchRequests()).toEqual([]);
    expect(staleResult).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    expect([oldCandidateStillCurrent, oldPreviewStillVisible, oldConfirmStillVisible]).toEqual([false, false, false]);
    expect(lateResult).toMatchObject({ code: "gist_sync.superseded" });
    expect(refusalRequests).toEqual([["GET", USER], ...(reason === "list refusal" ? [["GET", LIST]] : [])]);
    expect(app.state.config.autoGistSync).toBe(false);

    const reviewed = await reviewPayloadFor(GIST);
    await act(async () => {
      expect(await syncGist({ preview: reviewed, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(searchRequests()).toEqual([
      ["GET", USER], ["GET", `${API}/gists/${GIST}`],
      ["GET", USER], ["GET", `${API}/gists/${GIST}`], ["PATCH", `${API}/gists/${GIST}`],
    ]);
  },
);

async function reviewPayloadFor(gistId: string) {
  const preview = await previewGist(gistId);
  if (!("gistId" in preview)) throw new Error(preview.code);
  return preview;
}

it("preserves the recoverable link across an unavailable account check on startup", async () => {
  savedToken = TOKEN_A;
  requests = [];
  let accountChecks = 0;
  answer = (req) => req.url === USER && ++accountChecks === 1 ? reply(503) : resultFor(req);
  const view = await start(device("Keep this local note"));
  await provoke();
  expect(searchRequests()).toEqual([["GET", USER]]);
  expect(app.state.config.gistSync).toMatchObject({ gistId: GIST, ownerId: 11, reviewRequired: true, writeVerified: false });
  expect(app.state.config.autoGistSync).toBe(false);
  expect(persisted.current?.config.gistSync?.gistId).toBe(GIST);
  requests = [];
  act(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await pass(1_000);
  expect(searchRequests()).toEqual([["GET", USER]]);
  expect(app.state.config.gistSync).toMatchObject({ reviewRequired: true, writeVerified: false });
  view.unmount();
  requests = [];
  await start();
  expect(searchRequests()).toEqual([["GET", USER]]);
  expect(app.state.config.gistSync?.gistId).toBe(GIST);
  expect(app.state.config.autoGistSync).toBe(false);
});

it("fences an unlinked candidate and an in-flight preview after the observed account changes", async () => {
  savedToken = TOKEN_A;
  await start(device("Local note", {}, { gistSync: undefined, autoGistSync: false }));
  answer = (req) => req.url === LIST ? ownedList : resultFor(req);
  const candidates = await discoverSyncGists();
  const preview = await reviewPayloadFor(GIST);
  const late = deferred();
  answer = (req) => req.url === `${API}/gists/${GIST}` ? late.response : resultFor(req);
  requests = [];
  const pending = previewGist(GIST);
  await pass(0);
  expect(searchRequests()).toEqual([["GET", USER], ["GET", `${API}/gists/${GIST}`]]);

  answer = (req) => req.url === USER ? reply(200, { login: "reader", id: 22 }) : resultFor(req);
  await act(async () => {
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.wrong_owner" });
  });
  late.release(gistResponse());
  expect(await pending).toMatchObject({ ok: false, code: "gist_sync.superseded" });
  expect(candidates.select(GIST)).toBe(false);
  answer = (req) => resultFor(req);
  expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ code: "gist_sync.superseded" });
  expect(searchRequests()).toEqual([["GET", USER], ["GET", `${API}/gists/${GIST}`], ["GET", USER]]);
});

it.each([
  [403, { status: 403, text: "{}", headers: { "x-ratelimit-remaining": "0" } }, "gist_sync.rate_limit"],
  [503, reply(503), "gist_sync.network_error"],
] as const)("keeps link authorization but discards old candidates after a temporary HTTP %i", async (_status, response, code) => {
  await prepare();
  answer = (req) => req.url === LIST ? ownedList : resultFor(req);
  const candidates = await discoverSyncGists();
  const preview = await reviewPayload();
  const link = app.state.config.gistSync;
  requests = [];
  answer = (req) => req.url === LIST ? response : resultFor(req);
  await act(async () => { await expect(discoverSyncGists()).rejects.toMatchObject({ code }); });
  expect(candidates.isCurrent()).toBe(false);
  expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ code: "gist_sync.superseded" });
  expect(app.state.config.gistSync).toBe(link);
  expect(app.state.config.autoGistSync).toBe(true);
  expect(searchRequests()).toEqual([["GET", USER], ["GET", LIST]]);
});
