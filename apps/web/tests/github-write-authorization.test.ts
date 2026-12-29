// @vitest-environment happy-dom
// All transport, persistence and secrets are synthetic.
import { act, cleanup, fireEvent, render, renderHook, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsterismState, HttpRequest, HttpResponse } from "@asterism/core";
import { normalizeLocale, SUPPORTED_LOCALES } from "@asterism/core";
import { BrowserSecretPort } from "../src/adapters/browser";
import { restoreDesktopStateBackup, TauriHttpPort, TauriSecretPort, type TauriInvoke } from "../src/adapters/tauri";
import { getColdStartBridge } from "../src/store/coldStartBridge";
import { getPendingSafetyConfirm, resolveSafetyConfirm } from "../src/store/safetyDialog";
import { enqueueOutboxOp } from "../src/store/offlineSyncQueue";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";
import { ensureLocaleLoaded, t } from "../src/i18n";

const A = "test-credential-A";
const A2 = "test-credential-A-rotated";
const B = "test-credential-B";
const REPO = "fixture-owner/queue-fixture";
const LOGIN = "fixture-curator";
const LIST = "Fixture collection";
const JOURNAL = "asterism:github-write-account:1";
const REVISION = "asterism:github-write-credential-revision";
const PAT_KEY = "asterism_secret_github_token";
const STAR = `/user/starred/${REPO}`;
const FOLLOW = `/user/following/${LOGIN}`;
let disk: AsterismState;
let pauseStaleSaves: boolean;
let recovery: AsterismState | undefined;
let downloaded: string;
let secret: string;
let saveSecret: ((value: string) => Promise<void>) | undefined;
let browserSecrets: boolean;
let injected: string;
let failWrites: boolean;
let failListQuery: boolean;
let identityStatus: number;
let sharedLogin: boolean;
let bootstrapWait: Promise<void> | undefined;
const starred = new Set<string>();
const following = new Set<string>();
let intercept: (record: RecordCall) => Promise<HttpResponse> | undefined;
let stage: string;
type RecordCall = { stage: string; owner: string; method: string; path: string; operation?: string };
const calls: RecordCall[] = [];
const reply = (status: number, data: unknown = null): HttpResponse => ({ status, headers: {}, text: JSON.stringify(data) });
const page = { nodes: [], totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null } };
const ownerOf = (token: string) => token === A || token === A2 ? "a" : token === B ? "b" : "none";

async function fakeRequest(req: HttpRequest): Promise<HttpResponse> {
  const url = new URL(req.url);
  if (url.origin !== "https://api.github.com") throw new Error("Unexpected mock destination");
  const explicit = new Headers(req.headers).get("authorization")?.replace(/^Bearer /, "");
  const owner = ownerOf(explicit ?? (req.auth?.kind === "github" ? injected : ""));
  const body = req.body ? JSON.parse(req.body) as { query?: string } : undefined;
  const query = body?.query ?? "";
  const operation = query.includes("createUserList") ? "createUserList"
    : query.includes("updateUserListsForItem") ? "updateUserListsForItem"
    : query.includes("viewer { lists") ? "readLists" : query ? "otherQuery" : undefined;
  const record = { stage, owner, method: req.method ?? "GET", path: url.pathname, operation };
  calls.push(record);
  const held = intercept(record);
  if (held) return held;
  if (record.path === "/user") {
    return owner === "none" || identityStatus !== 200 ? reply(identityStatus === 200 ? 401 : identityStatus)
      : reply(200, { login: sharedLogin ? "fixture-a" : `fixture-${owner}`, id: owner === "a" ? 1 : 2 });
  }
  if (record.path.startsWith("/user/starred/") || record.path.startsWith("/user/following/")) {
    const state = record.path.startsWith("/user/starred/") ? starred : following;
    const key = `${owner}:${record.path}`;
    if (record.method === "GET") return reply(state.has(key) ? 204 : 404);
    if (failWrites) return reply(503);
    if (record.method === "PUT") state.add(key);
    if (record.method === "DELETE") state.delete(key);
    return reply(204);
  }
  if (record.path === "/users/fixture-source/following") return reply(200, [{ login: LOGIN }]);
  if (operation && owner === "none") return reply(401);
  if (operation === "readLists") {
    return failListQuery
      ? reply(200, { errors: [{ type: "RATE_LIMITED", message: "Mock rate limit" }] })
      : reply(200, { data: { viewer: { lists: page } } });
  }
  if (operation === "createUserList") {
    return failWrites
      ? reply(200, { errors: [{ type: "RATE_LIMITED", message: "Mock rate limit" }] })
      : reply(200, { data: { createUserList: { list: { id: "fixture-list-id" } } } });
  }
  if (query.includes("r0: repository(")) return reply(200, { data: { r0: { id: "fixture-repo-id" } } });
  if (operation === "updateUserListsForItem") {
    expect(body).toMatchObject({ variables: { input: { itemId: "fixture-repo-id", listIds: ["fixture-list-id"] } } });
    return reply(200, { data: { updateUserListsForItem: { lists: [{ id: "fixture-list-id" }] } } });
  }
  return reply(200, []);
}

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => {
    const browser = new BrowserSecretPort();
    const native = new TauriSecretPort((async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "secret_get") return args?.key === "github_token" ? secret : "";
      if (cmd === "secret_set" && args?.key === "github_token") {
        const value = String(args.value);
        await saveSecret?.(value);
        secret = value;
      }
    }) as TauriInvoke, browser, () => false);
    const port = () => browserSecrets ? browser : native;
    return {
      mode: "desktop-native",
      secrets: new Proxy(native, {
        getPrototypeOf: () => Object.getPrototypeOf(port()),
        get(_target, key) { return Reflect.get(port(), key).bind(port()); },
      }),
      http: new TauriHttpPort((async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "desktop_http_cancel") return true;
        if (cmd !== "desktop_http_request") throw new Error("Unexpected mock HTTP command");
        return fakeRequest(args?.req as HttpRequest);
      }) as TauriInvoke, { request: async () => { throw new Error("No fallback transport"); } }),
      storage: {
        loadState: async () => { pauseStaleSaves = false; return structuredClone(disk); },
        saveState: async (state: AsterismState) => { if (!pauseStaleSaves) disk = structuredClone(state); },
        getCache: async () => null,
        setCache: async () => undefined,
        readRecoveryBackup: async () => recovery,
      },
      bootstrap: async () => {
        await bootstrapWait;
        return {
        checked: true, available: Boolean(injected), hasGithubToken: Boolean(injected),
        detectedEnvVars: [], ollamaModels: [], followConfig: null,
        };
      },
    };
  },
}));
vi.mock("../src/lib/download", () => ({
  downloadTextFile: ({ content }: { content: string }) => { downloaded = content; },
}));
vi.mock("../src/store/starterPacks", async (importOriginal) => {
  const catalog = await importOriginal<typeof import("../src/store/starterPacks")>();
  return {
    ...catalog,
    getStarterPack: (id: string) => {
      const pack = catalog.getStarterPack(id);
      return pack && {
        ...pack, authors: [LOGIN], tastemakers: [LOGIN], members: [{ login: LOGIN, weight: 1, note: "" }],
      };
    },
  };
});

const { useAsterism } = await import("../src/store/useAsterism");
const open = async () => {
  const app = renderHook(useAsterism);
  await waitFor(() => expect(app.result.current.hydrated).toBe(true));
  await act(async () => {});
  return app;
};
type App = Awaited<ReturnType<typeof open>>;
const signIn = async (app: App, token: string) => {
  await act(async () => { await app.result.current.githubDeviceLogin.connect(token, new AbortController().signal); });
};
const writeCalls = () => calls.filter(({ method, operation }) => method === "PUT" || method === "DELETE" ||
  operation === "createUserList" || operation === "updateUserListsForItem");
const signature = () => writeCalls().map(({ owner, method, path, operation }) =>
  [owner, method, operation ? `${path} ${operation}` : path]);
const expectedWrites = (owner: string) => [
  [owner, "PUT", `/user/starred/${REPO}`],
  [owner, "PUT", `/user/following/${LOGIN}`],
  [owner, "POST", "/graphql createUserList"],
];
const pending = (app: App) => app.result.current.pendingSyncCount.pending;
const enable = (app: App) => act(() => {
  app.result.current.updateConfig((config) => ({
    ...config, syncKeepToGithub: true, syncFollowToGithub: true, syncListsToGithub: true,
  }));
});
const drain = async (app: App) => {
  failWrites = false;
  stage = "retry";
  await act(async () => { await app.result.current.drainSyncQueueNow(); });
};
async function queueFromNormalActions(app: App) {
  stage = "first-attempt";
  failWrites = true;
  await act(async () => { app.result.current.decide(REPO, "keep"); });
  await waitFor(() => expect(pending(app)).toBe(1));
  await act(async () => { expect(app.result.current.addTastemaker(LOGIN)).toBe(true); });
  await waitFor(() => expect(pending(app)).toBe(2));
  await act(async () => { expect(app.result.current.createStarCollection(LIST)).toBeTruthy(); });
  await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
  await waitFor(() => expect(pending(app)).toBe(3));
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Direct network forbidden in audit"); }));
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  disk = { ...base, config: {
    ...base.config, mode: "live", me: "fixture-a", tastemakers: [],
    syncFollowToGithub: true, syncListsToGithub: true,
  } };
  pauseStaleSaves = false;
  secret = A;
  saveSecret = undefined;
  browserSecrets = false;
  injected = "";
  recovery = undefined;
  downloaded = "";
  failWrites = false;
  failListQuery = false;
  identityStatus = 200;
  sharedLogin = false;
  bootstrapWait = undefined;
  starred.clear();
  following.clear();
  intercept = () => undefined;
  calls.length = 0;
  stage = "setup";
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function holdRequest(match: (call: RecordCall) => boolean) {
  let finish!: (response: HttpResponse) => void;
  const wait = new Promise<HttpResponse>((resolve) => { finish = resolve; });
  intercept = (call) => match(call) ? wait : undefined;
  return finish;
}

function blockStorageWrite(keyToBlock: string, blockRemoval = false, blockRead = false) {
  const storage = localStorage;
  let blocked = true;
  vi.stubGlobal("localStorage", {
    get length() { return storage.length; },
    getItem(key: string) {
      if (blocked && blockRead && key === keyToBlock) throw new Error("mock storage read failure");
      return storage.getItem(key);
    },
    removeItem(key: string) {
      if (blocked && blockRemoval && key === keyToBlock) throw new Error("mock storage failure");
      storage.removeItem(key);
    },
    clear: storage.clear.bind(storage),
    key: storage.key.bind(storage),
    setItem(key: string, value: string) {
      if (blocked && key === keyToBlock) throw new Error("mock storage failure");
      storage.setItem(key, value);
    },
  });
  return () => { blocked = false; };
}

describe("GitHub write authorization", () => {
  it.each(["disconnect", "502", "permission change"] as const)("can abandon an uncertain Lists attempt after %s without replaying it", async (failure) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    let oldId = "";
    act(() => { oldId = app.result.current.createStarCollection(LIST)!; });
    if (failure === "permission change") {
      let interrupt!: () => void;
      intercept = ({ operation }) => operation === "createUserList" ? new Promise<HttpResponse>((_resolve, reject) => {
        interrupt = () => reject(new Error("synthetic interruption"));
      }) : undefined;
      let running: Promise<unknown> | undefined;
      act(() => { running = app.result.current.syncGithubStarLists(); });
      try {
        await waitFor(() => expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]));
        act(() => app.result.current.updateConfig((config) => ({ ...config, syncFollowToGithub: false })));
      } finally {
        await act(async () => { interrupt(); await running; });
      }
    } else {
      intercept = ({ operation }) => operation !== "createUserList" ? undefined
        : failure === "502" ? Promise.resolve(reply(502)) : Promise.reject(new Error("synthetic interruption"));
      await act(async () => { await app.result.current.syncGithubStarLists(); });
      expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    }
    const previous = JSON.parse(localStorage.getItem(JOURNAL)!);
    expect(previous.submitted).toHaveLength(1);
    const next = "Next local collection";
    act(() => { app.result.current.deleteStarCollection(oldId); app.result.current.createStarCollection(next); });
    disk = structuredClone(app.result.current.state);
    app.unmount();
    app = await open();
    await signIn(app, B);
    expect(app.result.current.abandonUncertainLists).toBeUndefined();
    await signIn(app, A2);
    act(() => app.result.current.updateConfig((config) => ({ ...config, syncListsToGithub: false })));
    intercept = () => undefined;
    calls.length = 0;
    await act(async () => { await app.result.current.reviewUncertainLists?.(); });
    expect(calls.map(({ owner, operation }) => [owner, operation])).toEqual([["a", "readLists"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).submitted).toEqual(previous.submitted);
    let discard: Promise<boolean> | undefined;
    act(() => { discard = app.result.current.abandonUncertainLists?.(); });
    expect(getPendingSafetyConfirm()?.spec.body).toMatch(/可能|may/);
    await act(async () => { resolveSafetyConfirm(false); expect(await discard).toBe(false); });
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).submitted).toEqual(previous.submitted);
    act(() => { discard = app.result.current.abandonUncertainLists?.(); });
    await act(async () => { resolveSafetyConfirm(true); expect(await discard).toBe(true); });
    expect(signature()).toEqual([]);
    expect(app.result.current.state.starCollections?.map(({ name }) => name)).toEqual([next]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    enable(app);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(true); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
  });

  it("does not leave an unconfirmed work item when permissions change before the first Lists mutation", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST); });
    const release = holdRequest(({ operation }) => operation === "readLists");
    let sync: Promise<unknown> | undefined;
    act(() => { sync = app.result.current.syncGithubStarLists(); });
    try {
      await waitFor(() => expect(calls.some(({ operation }) => operation === "readLists")).toBe(true));
      act(() => app.result.current.updateConfig((config) => ({ ...config, syncFollowToGithub: false })));
    } finally {
      await act(async () => { release(reply(200, { data: { viewer: { lists: page } } })); await sync; });
    }
    expect(signature()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).submitted).toEqual([]);
    expect(app.result.current.abandonUncertainLists).toBeUndefined();
    intercept = () => undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(true); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
  });

  it("does not abandon a newer Lists attempt when an older confirmation is still open", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    act(() => { old.result.current.createStarCollection(LIST); });
    intercept = ({ operation }) => operation === "createUserList" ? Promise.resolve(reply(502)) : undefined;
    await act(async () => { await old.result.current.syncGithubStarLists(); });
    disk = structuredClone(old.result.current.state);
    const fresh = await open();
    let stale: Promise<boolean> | undefined;
    act(() => { stale = old.result.current.abandonUncertainLists?.(); });
    const remote = { id: "old-list", name: LIST, isPrivate: true, items: page };
    intercept = ({ operation }) => operation === "readLists"
      ? Promise.resolve(reply(200, { data: { viewer: { lists: { ...page, nodes: [remote], totalCount: 1 } } } }))
      : operation === "createUserList" ? Promise.resolve(reply(502)) : undefined;
    await act(async () => { await fresh.result.current.reviewUncertainLists?.(); });
    act(() => { fresh.result.current.createStarCollection("Second collection"); });
    await act(async () => { await fresh.result.current.syncGithubStarLists(); });
    const latest = localStorage.getItem(JOURNAL);
    expect(JSON.parse(latest!).submitted).toHaveLength(1);
    calls.length = 0;
    await act(async () => { resolveSafetyConfirm(true); expect(await stale).toBe(false); });
    expect(localStorage.getItem(JOURNAL)).toBe(latest);
    expect(calls).toEqual([]);
  });
  it.each(["row", "queue", "reload", "detail"] as const)("preserves an explicit unstar after undoing Skip (%s)", async (route) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    failWrites = true;
    await act(async () => { await app.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const [before] = JSON.parse(localStorage.getItem(JOURNAL)!).jobs;
    if (route === "reload") {
      disk = structuredClone(app.result.current.state);
      app.unmount();
      app = await open();
    }
    act(() => { app.result.current.decide(REPO, "skip"); });
    calls.length = 0;
    await act(async () => { if (route === "detail") app.result.current.undoDecision(REPO); else app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    failWrites = false;
    if (route === "row") await act(async () => { await app.result.current.retryStarSync(REPO); });
    else await drain(app);
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method])).toEqual([["a", "GET"], ["a", "DELETE"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).not.toContainEqual(expect.objectContaining({ id: before.id }));
  });

  it.each(["row", "queue", "already absent", "other page", "undo then queue"] as const)(
    "retires the confirmed Keep ownership when the unstar settles (%s)", async (route) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
      let writer = app;
      if (route === "other page") {
        disk = structuredClone(app.result.current.state);
        writer = await open();
      }
      failWrites = true;
      await act(async () => {
        if (route === "undo then queue") writer.result.current.undoLastDecision();
        else await writer.result.current.unstarFromGithub(REPO);
      });
      await waitFor(() => expect(pending(writer)).toBe(1));
      if (route === "already absent") starred.delete(`a:${STAR}`);
      failWrites = false;
      calls.length = 0;
      if (route === "row") await act(async () => { await writer.result.current.retryStarSync(REPO); });
      else await drain(writer);
      expect(signature()).toEqual(route === "already absent" ? [] : [["a", "DELETE", STAR]]);
      starred.add(`a:${STAR}`);
      calls.length = 0;
      await act(async () => {
        if (route === "undo then queue") app.result.current.decide(REPO, "skip");
        app.result.current.undoLastDecision();
      });
      expect(signature()).toEqual([]);
      expect(starred.has(`a:${STAR}`)).toBe(true);
    },
  );

  it.each(["already starred", "queued"] as const)("rejects an older page's undo after a newer Keep (%s)", async (variant) => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    const newer = await open();
    if (variant === "queued") starred.add(`a:${STAR}`);
    await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(old.result.current.starSyncStatus[REPO]).toBe("synced"));
    const oldDecision = old.result.current.state.decisions[REPO];
    if (variant === "queued") {
      starred.delete(`a:${STAR}`);
      failWrites = true;
    }
    await act(async () => { newer.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(newer.result.current.starSyncStatus[REPO]).toBe(variant === "queued" ? "network_error" : "synced"));
    if (variant === "queued") await waitFor(() => expect(pending(newer)).toBe(1));
    const jobsBefore = JSON.parse(localStorage.getItem(JOURNAL) ?? "{}").jobs;
    calls.length = 0;
    await act(async () => {
      if (variant === "queued") old.result.current.undoDecision(REPO);
      else old.result.current.undoLastDecision();
    });
    expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    expect(old.result.current.state.decisions[REPO]?.actionId).toBe(oldDecision.actionId);
    expect(JSON.parse(localStorage.getItem(JOURNAL) ?? "{}").jobs).toEqual(jobsBefore);
    if (variant === "queued") {
      await drain(newer);
      expect(signature()).toEqual([["a", "PUT", STAR]]);
    } else expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("checks the shared action again after waiting for the decision lock", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    const newer = await open();
    await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(old.result.current.starSyncStatus[REPO]).toBe("synced"));
    const oldDecision = old.result.current.state.decisions[REPO];
    let release!: () => void;
    let acquired!: () => void;
    const locked = new Promise<void>((resolve) => { acquired = resolve; });
    const hold = navigator.locks.request(`asterism:github-write-intent:star:${REPO}`, () =>
      new Promise<void>((resolve) => { release = resolve; acquired(); }));
    await locked;
    calls.length = 0;
    try {
      await act(async () => { newer.result.current.decide(REPO, "keep"); });
      await act(async () => { old.result.current.undoLastDecision(); });
      expect(old.result.current.state.decisions[REPO]?.actionId).toBe(oldDecision.actionId);
      expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    } finally {
      await act(async () => { release(); await hold; });
    }
    await waitFor(() => expect(newer.result.current.starSyncStatus[REPO]).toBe("synced"));
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method])).toEqual([["a", "GET"]]);
    expect(old.result.current.state.decisions[REPO]?.actionId).toBe(oldDecision.actionId);
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("retains an uncertain Lists submission when the outbox fills, including after restart", async () => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.createStarCollection(LIST); });
    intercept = ({ operation }) => operation === "createUserList" ? Promise.resolve(reply(502)) : undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    const journal = JSON.parse(localStorage.getItem(JOURNAL)!);
    const [submitted] = journal.submitted;
    expect(submitted).toBeTruthy();
    let queue = { items: journal.jobs, updatedAt: "" };
    for (let i = 0; i < 499; i++) queue = enqueueOutboxOp(queue, { kind: "star_repo", target: `fixture-owner/repo-${i}` });
    localStorage.setItem(JOURNAL, JSON.stringify({ ...journal, jobs: queue.items }));
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs.some(({ target }: { target: string }) => target === REPO)).toBe(true));
    app.unmount();
    app = await open();
    const after = JSON.parse(localStorage.getItem(JOURNAL)!);
    expect(after.jobs).toHaveLength(500);
    expect(after.submitted).toEqual([submitted]);
    expect(after.jobs.some(({ id }: { id: string }) => id === submitted)).toBe(true);
    calls.length = 0;
    failWrites = false;
    intercept = () => undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(signature()).toEqual([]);
    let abandoned: Promise<boolean> | undefined;
    act(() => { abandoned = app.result.current.abandonUncertainLists!(); });
    await waitFor(() => expect(getPendingSafetyConfirm()).toBeTruthy());
    await act(async () => { resolveSafetyConfirm(true); expect(await abandoned).toBe(true); });
    expect(calls).toEqual([]);
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(true); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
  });

  it("stops a new Lists write when every pending slot protects a submission", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.createStarCollection(LIST); });
    let queue: Parameters<typeof enqueueOutboxOp>[0] = { items: [], updatedAt: "" };
    for (let i = 0; i < 500; i++) queue = enqueueOutboxOp(queue, { kind: "star_repo", target: `fixture-owner/repo-${i}` });
    const journal = { jobs: queue.items, submitted: queue.items.map(({ id }) => id) };
    localStorage.setItem(JOURNAL, JSON.stringify(journal));
    calls.length = 0;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(calls.filter(({ path }) => path === "/graphql")).toEqual([]);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["GET"]);
    expect(signature()).toEqual([]);
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toEqual(journal);
  });

  it.each(["retry", "foreground"] as const)("replaces a Lists plan known to be unsent after reauthorization (%s)", async (route) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.createStarCollection(LIST); });
    failListQuery = true;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    const before = JSON.parse(localStorage.getItem(JOURNAL)!);
    expect(before.jobs).toHaveLength(1);
    expect(before.submitted).toEqual([]);
    expect(signature()).toEqual([]);
    const unblock = blockStorageWrite(`asterism:github-write-intent:star:${REPO}`);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    unblock();
    await signIn(app, A2);
    enable(app);
    failListQuery = false;
    calls.length = 0;
    let replacement: string | undefined;
    intercept = ({ operation }) => {
      if (operation === "createUserList") replacement = JSON.parse(localStorage.getItem(JOURNAL)!).submitted[0];
      return undefined;
    };
    await act(async () => {
      if (route === "retry") await app.result.current.retryDeadLetterSyncOps();
      else await app.result.current.syncGithubStarLists();
    });
    expect(calls.filter(({ operation }) => operation === "readLists")).toHaveLength(1);
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    expect(replacement).toBeTruthy();
    expect(replacement).not.toBe(before.jobs[0].id);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it.each(["in flight", "failed undo", "two Keeps", "after Skip"] as const)("can undo a later Keep in the same page (%s)", async (variant) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const keep = () => act(async () => { app.result.current.decide(REPO, "keep"); });
    const undo = () => act(async () => { app.result.current.undoLastDecision(); });
    if (variant === "in flight") {
      const release = holdRequest(({ path, method }) => path === STAR && method === "PUT");
      await keep();
      await waitFor(() => expect(signature()).toEqual([["a", "PUT", STAR]]));
      await undo();
      await keep();
      await act(async () => { starred.add(`a:${STAR}`); release(reply(204)); });
      intercept = () => undefined;
    } else {
      await keep();
      await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
      if (variant === "failed undo") {
        failWrites = true;
        await undo();
        await waitFor(() => expect(pending(app)).toBe(1));
        expect(signature()).toEqual([["a", "PUT", STAR], ["a", "DELETE", STAR]]);
        failWrites = false;
      }
      if (variant === "after Skip") await act(async () => { app.result.current.decide(REPO, "skip"); });
      await keep();
    }
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    expect(signature()).toEqual(variant === "failed undo"
      ? [["a", "PUT", STAR], ["a", "DELETE", STAR]]
      : [["a", "PUT", STAR]]);
    calls.length = 0;
    if (variant === "two Keeps") await act(async () => { app.result.current.undoDecision(REPO); });
    else await undo();
    expect(signature()).toEqual([["a", "DELETE", STAR]]);
    expect(starred.has(`a:${STAR}`)).toBe(false);
    expect(app.result.current.state.decisions[REPO]?.decision).toBe(variant === "after Skip" ? "skip" : undefined);
  });

  it("can undo both Keeps in order without sending a write when the first Keep is restored", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const first = app.result.current.state.decisions[REPO];
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    calls.length = 0;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["GET"]);
    calls.length = 0;
    await act(async () => { app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(first.actionId);
    expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    await act(async () => { app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(signature()).toEqual([["a", "DELETE", STAR]]);
    expect(starred.has(`a:${STAR}`)).toBe(false);
  });

  it.each(["skip", "keep"] as const)("commits two undos in order while the latest %s is locked", async (decision) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const earlier = "fixture-owner/earlier";
    const earlierPath = `/user/starred/${earlier}`;
    await act(async () => { app.result.current.decide(earlier, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[earlier]).toBe("synced"));
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    await act(async () => { app.result.current.decide(REPO, decision); });
    let unlock!: () => void;
    await new Promise<void>((held) => {
      void navigator.locks.request(`asterism:github-write-intent:star:${REPO}`, () =>
        new Promise<void>((resolve) => { unlock = resolve; held(); }));
    });
    calls.length = 0;
    try {
      await act(async () => { app.result.current.undoLastDecision(); app.result.current.undoLastDecision(); });
    } finally {
      await act(async () => { unlock(); });
    }
    expect(signature()).toEqual([["a", "DELETE", STAR]]);
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(app.result.current.state.decisions[earlier]?.decision).toBe("keep");
    expect(starred.has(`a:${STAR}`)).toBe(false);
    expect(starred.has(`a:${earlierPath}`)).toBe(true);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  it("rechecks a new Keep after the older page's already dispatched undo", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    const fresh = await open();
    await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(old.result.current.starSyncStatus[REPO]).toBe("synced"));
    const release = holdRequest(({ path, method }) => path === STAR && method === "DELETE");
    calls.length = 0;
    await act(async () => { old.result.current.undoLastDecision(); });
    await waitFor(() => expect(signature()).toEqual([["a", "DELETE", STAR]]));
    let whileHeld: string[];
    try {
      await act(async () => { fresh.result.current.decide(REPO, "keep"); });
      expect(fresh.result.current.state.decisions[REPO]?.decision).toBe("keep");
      whileHeld = calls.filter(({ path }) => path === STAR).map(({ method }) => method);
    } finally {
      await act(async () => { starred.delete(`a:${STAR}`); release(reply(204)); });
    }
    await waitFor(() => expect(fresh.result.current.starSyncStatus[REPO]).toBe("synced"));
    await drain(old);
    await drain(fresh);
    expect(whileHeld!).toEqual(["DELETE"]);
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]))
      .toEqual([["a", "DELETE"], ["a", "GET"], ["a", "PUT"]]);
    expect(old.result.current.state.decisions[REPO]).toBeUndefined();
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(fresh.result.current.pendingSyncCount.total).toBe(0);
  });

  it("keeps a failed undo on the stack so it can be retried", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    const original = app.result.current.state.decisions[REPO]?.actionId;
    const unblock = blockStorageWrite(`asterism:github-write-intent:star:${REPO}`);
    calls.length = 0;
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBeUndefined(); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    expect(signature()).toEqual([]);
    unblock();
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(signature()).toEqual([]);
  });

  it.each(["new decision", "account switch"] as const)("does not commit an earlier undo after a %s while waiting", async (event) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    let unlock!: () => void;
    await new Promise<void>((held) => {
      void navigator.locks.request(`asterism:github-write-intent:star:${REPO}`, () =>
        new Promise<void>((resolve) => { unlock = resolve; held(); }));
    });
    let undo: ReturnType<App["result"]["current"]["undoLastDecision"]> | undefined;
    try {
      act(() => { undo = app.result.current.undoLastDecision(); });
      if (event === "new decision") await act(async () => { app.result.current.decide(REPO, "skip"); });
      else await signIn(app, B);
      calls.length = 0;
    } finally {
      await act(async () => { unlock(); expect(await undo).toBeUndefined(); });
    }
    expect(signature()).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(app.result.current.state.decisions[REPO]?.decision).toBe(event === "new decision" ? "skip" : "keep");
  });

  it.each(["star", "follow"] as const)("settles the latest %s intent when membership already matches after an opposite response is lost", async (kind) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const path = kind === "star" ? STAR : FOLLOW;
    const entry = kind === "star" ? `star:${REPO}` : `follow:${LOGIN}`;
    if (kind === "star") {
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    }
    intercept = (call) => call.path === path && call.method === (kind === "star" ? "DELETE" : "PUT")
      ? Promise.reject(new Error("synthetic disconnection before remote application")) : undefined;
    await act(async () => {
      if (kind === "star") await app.result.current.undoLastDecision();
      else app.result.current.addTastemaker(LOGIN);
    });
    await waitFor(() => expect(pending(app)).toBe(1));
    const before = JSON.parse(localStorage.getItem(JOURNAL)!).restAttempts[entry];
    expect(before.method).toBe(kind === "star" ? "DELETE" : "PUT");
    intercept = () => undefined;
    calls.length = 0;
    await act(async () => {
      if (kind === "star") app.result.current.decide(REPO, "keep");
      else app.result.current.removeTastemaker(LOGIN);
    });
    const related = () => calls.filter((call) => call.path === path).map(({ owner, method }) => [owner, method]);
    expect(related()).toEqual([["a", "GET"]]);
    expect(kind === "star" ? app.result.current.starSyncStatus[REPO] : app.result.current.followSyncStatus[LOGIN]?.status).toBe("synced");
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({ jobs: [], restAttempts: { [entry]: before } });
    await drain(app);
    expect(related()).toEqual([["a", "GET"]]);
  });

  it("reports verified membership without replaying an earlier DELETE that may still apply", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    const fresh = await open();
    await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(old.result.current.starSyncStatus[REPO]).toBe("synced"));
    let reject!: (error: Error) => void;
    const inFlight = new Promise<HttpResponse>((_resolve, fail) => { reject = fail; });
    intercept = ({ path, method }) => path === STAR && method === "DELETE" ? inFlight : undefined;
    calls.length = 0;
    await act(async () => { old.result.current.undoLastDecision(); });
    await waitFor(() => expect(signature()).toEqual([["a", "DELETE", STAR]]));
    await act(async () => { fresh.result.current.decide(REPO, "keep"); });
    const unrelated = "fixture-owner/unrelated";
    await act(async () => { fresh.result.current.decide(unrelated, "keep"); });
    await waitFor(() => expect(fresh.result.current.starSyncStatus[unrelated]).toBe("synced"));
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["DELETE"]);
    await act(async () => { reject(new Error("synthetic lost response")); });
    await waitFor(() => expect(fresh.result.current.starSyncStatus[REPO]).toBe("synced"));
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["DELETE", "GET"]);
    const rest = JSON.parse(localStorage.getItem(JOURNAL)!);
    expect(rest.jobs).toEqual([]);
    expect(rest.restAttempts[`star:${REPO}`]).toMatchObject({ method: "DELETE" });
    starred.delete(`a:${STAR}`);
    intercept = () => undefined;
    await drain(fresh);
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["DELETE", "GET"]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).restAttempts).toEqual(rest.restAttempts);
    await act(async () => { fresh.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(fresh.result.current.starSyncStatus[REPO]).toBe("synced"));
    expect(calls.filter(({ path }) => path === STAR).map(({ method }) => method)).toEqual(["DELETE", "GET", "GET", "PUT"]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it.each(["success", "rate limit", "revoked"] as const)("bounds Keep batch transport and preserves local decisions (%s)", async (route) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const repos = Array.from({ length: route === "success" ? 40 : 8 }, (_, i) => `fixture-owner/batch-${i}`);
    const prefix = "/user/starred/fixture-owner/batch-";
    const batchCalls = () => calls.filter(({ path }) => path.startsWith(prefix));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let flying = 0;
    let peak = 0;
    intercept = ({ method, path, owner }) => {
      if (method !== "PUT" || !path.startsWith(prefix)) return;
      flying++;
      peak = Math.max(peak, flying);
      return held.then(() => {
        flying--;
        if (route === "rate limit" && path === `/user/starred/${repos[0]}`) return reply(429);
        starred.add(`${owner}:${path}`);
        return reply(204);
      });
    };
    calls.length = 0;
    let batch: Promise<void> | undefined;
    await act(async () => {
      batch = app.result.current.decideBatch(repos, "keep");
    });
    try {
      await waitFor(() => expect(flying).toBeGreaterThan(0));
      expect(repos.every((repo) => app.result.current.state.decisions[repo]?.decision === "keep")).toBe(true);
      if (route === "success") {
        await act(async () => { app.result.current.decide(REPO, "keep"); });
        await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
      }
      if (route === "revoked") {
        act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
      }
    } finally {
      await act(async () => { release(); await batch; });
    }
    expect(peak).toBe(1);
    if (route === "success") {
      expect(batchCalls().map(({ method }) => method)).toEqual(repos.flatMap(() => ["GET", "PUT"]));
      expect(app.result.current.pendingSyncCount.total).toBe(0);
    } else {
      expect(batchCalls().map(({ method }) => method)).toEqual(["GET", "PUT"]);
      expect(pending(app)).toBe(route === "rate limit" ? repos.length : 0);
      if (route === "rate limit") {
        intercept = () => undefined;
        calls.length = 0;
        await drain(app);
        expect(batchCalls().map(({ method }) => method)).toEqual(repos.flatMap(() => ["GET", "PUT"]));
        expect(app.result.current.pendingSyncCount.total).toBe(0);
      }
    }
  });

  it.each(["direct", "batch"] as const)("sequences same-account follow and unfollow across pages (%s)", async (route) => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    const direct = route === "direct" ? await open() : undefined;
    await act(async () => { old.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(following.has(`a:${FOLLOW}`)).toBe(true));
    disk = structuredClone(old.result.current.state);
    const fresh = direct ?? await open();
    const release = holdRequest(({ path, method }) => path === FOLLOW && method === "DELETE");
    calls.length = 0;
    await act(async () => { old.result.current.removeTastemaker(LOGIN); });
    await waitFor(() => expect(signature()).toEqual([["a", "DELETE", FOLLOW]]));
    let batch: ReturnType<App["result"]["current"]["syncAllFollowingToGithub"]> | undefined;
    try {
      await act(async () => {
        if (route === "direct") fresh.result.current.addTastemaker(LOGIN);
        else batch = fresh.result.current.syncAllFollowingToGithub();
      });
      expect(fresh.result.current.state.config.tastemakers.some(({ login }) => login === LOGIN)).toBe(true);
      expect(calls.filter(({ path }) => path === FOLLOW).map(({ method }) => method)).toEqual(["DELETE"]);
    } finally {
      await act(async () => { following.delete(`a:${FOLLOW}`); release(reply(204)); await batch; });
    }
    if (batch) expect(await batch).toMatchObject({ ok: true, synced: [LOGIN], alreadyFollowing: [] });
    await waitFor(() => expect(following.has(`a:${FOLLOW}`)).toBe(true));
    expect(calls.filter(({ path }) => path === FOLLOW).map(({ method }) => method)).toEqual(["DELETE", "GET", "PUT"]);
  });

  it.each(["backup", "newer tab"] as const)("undoes an imported Skip locally without reviving writes (%s)", async (source) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const newer = source === "newer tab" ? await open() : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    if (newer) {
      await act(async () => { newer.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(newer.result.current.starSyncStatus[REPO]).toBe("synced"));
    }
    const key = `asterism:github-write-intent:star:${REPO}`;
    const lastShared = localStorage.getItem(key);
    const backup = structuredClone(app.result.current.state);
    backup.decisions[REPO] = { ...backup.decisions[REPO], actionId: "fixture-imported-skip" };
    calls.length = 0;
    await act(async () => { expect((await app.result.current.importJsonConfig(JSON.stringify(backup))).ok).toBe(true); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe("fixture-imported-skip");
    await act(async () => { app.result.current.undoDecision(REPO); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    if (newer) {
      expect(localStorage.getItem(key)).toBe(lastShared);
      expect(newer.result.current.state.decisions[REPO]?.decision).toBe("keep");
    }
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it.each(["row", "restart", "external removal", "new account", "uncertain"] as const)(
    "restores eligible Keep work when undoing a newer failed Keep (%s)", async (route) => {
      let app = await open();
      await signIn(app, A);
      enable(app);
      failWrites = route !== "external removal";
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      const first = app.result.current.state.decisions[REPO]!.actionId;
      if (route === "external removal") {
        await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
        starred.delete(`a:${STAR}`);
      } else await waitFor(() => expect(pending(app)).toBe(1));
      failWrites = true;
      if (route === "uncertain") intercept = ({ path, method }) =>
        path === STAR && method === "PUT" ? Promise.reject(new Error("synthetic lost response")) : undefined;
      const olderId = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0]?.id;
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0]?.id).not.toBe(olderId));
      await waitFor(() => expect(app.result.current.pendingSyncCount).toMatchObject(
        route === "uncertain" ? { pending: 0, deadLetter: 1 } : { pending: 1, deadLetter: 0 },
      ));
      const currentId = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
      if (route === "new account") { await signIn(app, B); enable(app); }
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(app.result.current.state.decisions[REPO]?.actionId).toBe(first);
      if (route === "restart") { app.unmount(); app = await open(); }
      if (route === "new account") await signIn(app, A2);
      calls.length = 0;
      failWrites = false;
      intercept = () => undefined;
      if (route === "row") {
        expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id).toBe(currentId);
        await act(async () => { await app.result.current.retryStarSync(REPO); });
      } else await drain(app);
      const expected = route === "new account" || route === "uncertain" ? [] : [["a", "PUT", STAR]];
      expect(signature()).toEqual(expected);
      expect(starred.has(`a:${STAR}`)).toBe(expected.length > 0);
      if (route === "uncertain") {
        expect(JSON.parse(localStorage.getItem(JOURNAL)!).restAttempts[`star:${REPO}`]).toMatchObject({ method: "PUT" });
      }
      if (expected.length) expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    },
  );

  it.each([
    ["GET", "row"], ["GET", "batch"], ["GET", "restart"],
    ["PUT", "row"], ["PUT", "batch"], ["PUT", "restart"],
    ["PUT", "confirmed"], ["PUT", "unknown"], ["PUT", "rotate"], ["PUT", "switch"],
  ] as const)("settles a replacement Keep that was undone while %s was in flight (%s)", async (method, route) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const firstAction = app.result.current.state.decisions[REPO]!.actionId;
    const firstJob = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    const release = holdRequest((call) => call.path === STAR && call.method === method);
    calls.length = 0;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(calls.some((call) => call.path === STAR && call.method === method)).toBe(true));
    try {
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(app.result.current.state.decisions[REPO]?.actionId).toBe(firstAction);
      if (route === "confirmed") starred.add(`a:${STAR}`);
    } finally {
      await act(async () => { release(reply(route === "confirmed" ? 204 : route === "unknown" ? 502 : 503)); });
    }
    intercept = () => undefined;
    failWrites = false;
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    expect(methods()).toEqual(method === "GET" ? [["a", "GET"]] : [["a", "GET"], ["a", "PUT"]]);
    if (route === "confirmed") {
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
      expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
      await drain(app);
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
      expect(starred.has(`a:${STAR}`)).toBe(true);
      return;
    }
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: firstJob }]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("network_error");
    calls.length = 0;
    if (route === "rotate" || route === "switch") {
      if (route === "rotate") await signIn(app, A2);
      else act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
      enable(app);
      await drain(app);
      expect(methods()).toEqual([]);
      expect(app.result.current.pendingSyncCount.deadLetter).toBe(1);
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    } else if (route === "unknown") {
      await act(async () => { await app.result.current.retryStarSync(REPO); });
      expect(methods()).toEqual([["a", "GET"]]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: firstJob }]);
      expect(starred.has(`a:${STAR}`)).toBe(false);
      starred.add(`a:${STAR}`);
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(methods()).toEqual([["a", "GET"], ["a", "GET"]]);
    } else if (route === "row") {
      await act(async () => { await app.result.current.retryStarSync(REPO); });
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    } else {
      if (route === "restart") { app.unmount(); app = await open(); }
      await drain(app);
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    }
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it.each([
    ["GET", "skip", 404], ["GET", "keep", 404], ["PUT", "skip", 503],
    ["PUT", "keep", 204], ["PUT", "keep", 502],
  ] as const)("restores the first Keep while its %s is held across %s and undo (%s)", async (method, replacement, status) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const finish = holdRequest((call) => call.path === STAR && call.method === method);
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const firstAction = app.result.current.state.decisions[REPO]!.actionId;
    await waitFor(() => expect(methods()).toContainEqual(["a", method]));
    try {
      await act(async () => { app.result.current.decide(REPO, replacement); });
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(app.result.current.state.decisions[REPO]?.actionId).toBe(firstAction);
    } finally {
      intercept = () => undefined;
      if (status === 204) starred.add(`a:${STAR}`);
      await act(async () => { finish(reply(status)); });
    }
    const firstRequests = [["a", "GET"], ["a", "PUT"]];
    if (status === 503 || status === 502) {
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ kind: "star_repo", target: REPO }]);
      if (status === 502) {
        await drain(app);
        expect(methods()).toEqual(firstRequests);
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(methods()).toEqual([...firstRequests, ["a", "GET"]]);
        expect(starred.has(`a:${STAR}`)).toBe(false);
        starred.add(`a:${STAR}`);
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(methods()).toEqual([...firstRequests, ["a", "GET"], ["a", "GET"]]);
      } else {
        await drain(app);
        expect(methods()).toEqual([...firstRequests, ["a", "GET"], ["a", "PUT"]]);
      }
    } else {
      await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
      expect(methods()).toEqual(firstRequests);
    }
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it.each([
    ["before Skip", "GET", 404], ["while skipped", "GET", 404], ["after undo", "GET", 404],
    ["before Skip", "PUT", 503], ["while skipped", "PUT", 503], ["after undo", "PUT", 503],
    ["before Skip", "PUT", 204], ["while skipped", "PUT", 204], ["after undo", "PUT", 204],
    ["before Skip", "PUT", 502], ["while skipped", "PUT", 502], ["after undo", "PUT", 502],
  ] as const)("%s: restores the original Keep after %s returns %s", async (when, method, status) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const release = holdRequest((call) => call.path === STAR && call.method === method);
    const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    const finish = async () => {
      intercept = () => undefined;
      if (status === 204) starred.add(`a:${STAR}`);
      await act(async () => { release(reply(status)); });
    };
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const original = app.result.current.state.decisions[REPO]!.actionId;
    await waitFor(() => expect(requests()).toContainEqual(["a", method]));
    if (when === "before Skip") await finish();
    const beforeSkip = requests();
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    if (when === "while skipped") await finish();
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("skip");
    expect(requests()).toEqual(beforeSkip);
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    if (when === "after undo") await finish();
    const first = [["a", "GET"], ["a", "PUT"]];
    await drain(app);
    if (status === 502) {
      expect(requests()).toEqual(first);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ target: REPO, kind: "star_repo" }]);
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(requests()).toEqual([...first, ["a", "GET"]]);
      expect(starred.has(`a:${STAR}`)).toBe(false);
      starred.add(`a:${STAR}`);
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(requests()).toEqual([...first, ["a", "GET"], ["a", "GET"]]);
    } else if (status === 503) {
      expect(requests()).toEqual([...first, ["a", "GET"], ["a", "PUT"]]);
    } else if (when === "while skipped" && method === "GET") {
      expect(requests()).toEqual([["a", "GET"], ...first]);
    } else {
      expect(requests()).toEqual(first);
    }
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)?.jobs ?? []).toEqual([]);
  });

  it.each([
    [502, "GET", false], [504, "PUT", true], [0, "PUT", false], [503, "PUT", true],
  ] as const)("retains an uncertain Keep after undoing a failed replacement (%s, %s, reload %s)", async (first, second, restart) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    intercept = ({ path, method }) => path === STAR && method === "PUT"
      ? first === 0 ? Promise.reject(new Error("synthetic lost response")) : Promise.resolve(reply(first))
      : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.total).toBe(1));
    const original = app.result.current.state.decisions[REPO]!.actionId;
    const firstJob = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    intercept = ({ path, method }) => path === STAR && method === second
      ? Promise.resolve(reply(first === 503 ? 502 : 503)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const replacement = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    expect(replacement).not.toBe(firstJob);
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    intercept = () => undefined;
    if (restart) { app.unmount(); app = await open(); }
    calls.length = 0;
    await drain(app);
    expect(requests()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: replacement }]);
    expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
    if (restart) await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    else await act(async () => { await app.result.current.retryStarSync(REPO); });
    expect(requests()).toEqual([["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: replacement }]);
    expect(starred.has(`a:${STAR}`)).toBe(false);
    starred.add(`a:${STAR}`);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(requests()).toEqual([["a", "GET"], ["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
  });

  const starRequests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
  const starJournal = () => JSON.parse(localStorage.getItem(JOURNAL)!);

  async function renderRecoverySettings(app: App, retryId = "github-sync-queue-retry-failed") {
    disk = structuredClone(app.result.current.state);
    app.unmount();
    const { App: Root } = await import("../src/App");
    const { preloadLazyViews } = await import("../src/lib/lazyView");
    await preloadLazyViews();
    const view = render(createElement(Root));
    const settings = await view.findByTestId("nav-settings");
    await act(async () => { fireEvent.click(settings); });
    const button = await view.findByTestId(retryId);
    const status = view.getByTestId("toast-region");
    return { view, button, status, region: within(status) };
  }

  it.each([false, true])("keeps the original save after the Settings recovery toast (already starred: %s)", async (alreadyStarred) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    await restoreKeepAfterUnknownRemoval(app, app, 503);
    act(() => app.result.current.updateDecisionNote(REPO, "Synthetic note", ["fixture"]));
    await signIn(app, A2);
    enable(app);
    if (alreadyStarred) starred.add(`a:${STAR}`);
    const locale = normalizeLocale(app.result.current.state.config.uiLanguage, "zh-TW");
    await ensureLocaleLoaded(locale);
    const original = app.result.current.state.decisions[REPO];
    const { view, button, status, region } = await renderRecoverySettings(app);
    const journal = starJournal();
    calls.length = 0;
    await act(async () => { button.focus(); fireEvent.click(button); });
    const keepAgain = await region.findByRole("button", { name: t(locale, "settings.github.keepAgainAction") });
    expect(starRequests()).toEqual([]);
    expect(starJournal()).toEqual(journal);
    await act(async () => { keepAgain.focus(); fireEvent.click(keepAgain); fireEvent.click(keepAgain); });
    await waitFor(() => expect(view.queryByTestId("github-sync-queue-status")).toBeNull());
    await region.findByText(t(locale, "explore.starSync.synced"));
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(region.queryByRole("button", { name: t(locale, "app.undo") })).toBeNull();
    const close = region.getByRole("button", { name: t(locale, "app.dismissNotification") });
    await act(async () => { close.focus(); fireEvent.click(close); });
    expect(document.activeElement).toBe(view.getByTestId("github-stars-sync-now"));
    expect(starRequests()).toEqual(alreadyStarred ? [["a", "GET"]] : [["a", "GET"], ["a", "PUT"]]);
    await waitFor(() => expect(disk.decisions[REPO]?.actionId).not.toBe(original?.actionId));
    expect(disk.decisions[REPO]).toMatchObject({ decision: "keep", note: "Synthetic note", tags: ["fixture"] });
    expect(starred.has(`a:${STAR}`)).toBe(true);
    if (!alreadyStarred) {
      await act(async () => { fireEvent.click(view.getByTestId("nav-explore")); });
      await act(async () => { fireEvent.keyDown(window, { key: "z" }); });
      await waitFor(() => expect(disk.decisions[REPO]).toEqual(original));
      expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
      expect(starred.has(`a:${STAR}`)).toBe(true);
    }
  });

  it.each(SUPPORTED_LOCALES)("announces an unconfirmed Settings recovery without Undo in %s", async (locale) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    await signIn(app, A2);
    enable(app);
    act(() => app.result.current.updateConfig((config) => ({ ...config, uiLanguage: locale })));
    await ensureLocaleLoaded(locale);
    const { button, status, region } = await renderRecoverySettings(app, "github-sync-queue-retry");
    const journal = starJournal();
    calls.length = 0;
    await act(async () => { fireEvent.click(button); });
    expect(status.textContent).toContain(REPO);
    expect(starJournal()).toEqual(journal);
    expect(calls).toEqual([]);
    await act(async () => { fireEvent.click(region.getByRole("button", { name: t(locale, "settings.github.keepAgainAction") })); });
    await region.findByText(t(locale, "settings.github.keepAgainUnconfirmed"));
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(region.queryByRole("button", { name: t(locale, "app.undo") })).toBeNull();
    expect(region.queryByText(t(locale, "explore.starSync.synced"))).toBeNull();
    expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
    expect(starJournal().jobs).toMatchObject([{ kind: "star_repo", target: REPO }]);
    expect(disk.decisions[REPO]?.decision).toBe("keep");
  });

  async function failSettingsRecovery(status: 503 | 429, locale: (typeof SUPPORTED_LOCALES)[number] = "en", other?: string) {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    await signIn(app, A2);
    enable(app);
    act(() => app.result.current.updateConfig((config) => ({ ...config, uiLanguage: locale })));
    await ensureLocaleLoaded(locale);
    if (other) {
      // A second repository waits in the queue under the current credential.
      intercept = ({ path }) => path === `/user/starred/${other}` ? Promise.resolve(reply(503)) : undefined;
      await act(async () => { app.result.current.decide(other, "keep"); });
      await waitFor(() => expect(starJournal().jobs).toHaveLength(2));
    }
    const rendered = await renderRecoverySettings(app, "github-sync-queue-retry");
    failWrites = false;
    const { view, button, region } = rendered;
    await act(async () => { fireEvent.click(button); });
    intercept = ({ path, method }) => path === STAR && method === "GET" ? Promise.resolve(reply(status)) : undefined;
    calls.length = 0;
    await act(async () => { fireEvent.click(region.getByRole("button", { name: t(locale, "settings.github.keepAgainAction") })); });
    const error = t(locale, status === 429 ? "settings.github.queueRateLimited" : "settings.github.keepAgainUnconfirmed");
    await region.findByText(error);
    expect(starRequests()).toEqual([["a", "GET"]]);
    intercept = () => undefined;
    calls.length = 0;
    const retry = () => act(async () => { fireEvent.click(view.getByTestId("github-sync-queue-retry")); });
    const synced = t(locale, "explore.starSync.synced");
    return { ...rendered, error, synced, retry };
  }

  it.each(SUPPORTED_LOCALES.flatMap((locale) => [[locale, 503], [locale, 429]] as const))(
    "replaces the stale recovery error after an immediate retry succeeds (%s, %s)", async (locale, code) => {
      const { view, status, region, error, synced, retry } = await failSettingsRecovery(code, locale);
      const close = region.getByRole("button", { name: t(locale, "app.dismissNotification") });
      act(() => close.focus());
      await retry();
      await waitFor(() => expect(view.queryByTestId("github-sync-queue-status")).toBeNull());
      await region.findByText(synced);
      expect(region.queryByText(error)).toBeNull();
      expect(document.activeElement).toBe(close);
      expect(status.getAttribute("role")).toBe("status");
      expect(status.getAttribute("aria-live")).toBe("polite");
      expect(region.queryByRole("button", { name: t(locale, "app.undo") })).toBeNull();
      expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
      await act(async () => { fireEvent.click(close); });
      expect(document.activeElement).toBe(view.getByTestId("github-stars-sync-now"));
    });

  it.each(["503", "429", "lost PUT", "queue cleared elsewhere"] as const)(
    "keeps the recovery error when the retry does not succeed (%s)", async (outcome) => {
      const { region, error, synced, retry } = await failSettingsRecovery(503);
      if (outcome === "queue cleared elsewhere") {
        localStorage.setItem(JOURNAL, JSON.stringify({ ...starJournal(), jobs: [] }));
      } else {
        intercept = ({ path, method }) => path !== STAR ? undefined
          : outcome === "lost PUT"
            ? method === "PUT" ? Promise.reject(new Error("Synthetic lost PUT response")) : undefined
            : Promise.resolve(reply(Number(outcome)));
      }
      await retry();
      expect(region.getByText(error)).toBeTruthy();
      expect(region.queryByText(synced)).toBeNull();
      expect(starRequests()).toEqual(outcome === "queue cleared elsewhere" ? []
        : outcome === "lost PUT" ? [["a", "GET"], ["a", "PUT"]] : [["a", "GET"]]);
    });

  it.each(["other", "target"] as const)("follows only its own repository when the %s star succeeds", async (succeeds) => {
    const other = "fixture-owner/other-fixture";
    const { region, error, synced, retry } = await failSettingsRecovery(503, "en", other);
    const failing = succeeds === "other" ? STAR : `/user/starred/${other}`;
    intercept = ({ path }) => path === failing ? Promise.resolve(reply(503)) : undefined;
    // The other repository's backoff has elapsed by the time of this retry.
    const journal = starJournal();
    localStorage.setItem(JOURNAL, JSON.stringify({ ...journal,
      jobs: journal.jobs.map(({ nextRetryAt: _wait, ...job }: { nextRetryAt?: string }) => job) }));
    await retry();
    await waitFor(() => expect(starJournal().jobs).toHaveLength(1));
    expect(starJournal().jobs[0].target).toBe(succeeds === "other" ? REPO : other);
    await region.findByText(succeeds === "other" ? error : synced);
    expect(region.queryByText(succeeds === "other" ? synced : error)).toBeNull();
    const requests = (path: string) => calls.filter((call) => call.path === path).map(({ method }) => method);
    expect(requests(failing)).toEqual(["GET"]);
    expect(requests(succeeds === "other" ? `/user/starred/${other}` : STAR)).toEqual(["GET", "PUT"]);
  });

  it.each(["dismissed notice", "newer notice"] as const)(
    "does not let a late successful retry replace a %s", async (event) => {
      const { view, status, region, error, synced, retry } = await failSettingsRecovery(503);
      const finish = holdRequest(({ path, method }) => path === STAR && method === "GET");
      let shown = "";
      try {
        await retry();
        await waitFor(() => expect(starRequests()).toEqual([["a", "GET"]]));
        if (event === "dismissed notice") {
          await act(async () => { fireEvent.click(region.getByRole("button", { name: t("en", "app.dismissNotification") })); });
        } else {
          await act(async () => { fireEvent.click(view.getByTestId("github-stars-sync-now")); });
          await waitFor(() => expect(status.textContent).not.toContain(error));
          await waitFor(() => expect(view.getByTestId("github-stars-sync-now").hasAttribute("disabled")).toBe(false));
          shown = status.textContent ?? "";
          expect(shown).not.toBe("");
        }
      } finally {
        intercept = () => undefined;
        await act(async () => { finish(reply(204)); });
      }
      await waitFor(() => expect(view.queryByTestId("github-sync-queue-status")).toBeNull());
      expect(status.textContent).toBe(shown);
      expect(status.textContent).not.toContain(synced);
      expect(starRequests()).toEqual([["a", "GET"]]);
    });

  /** Parks the retry between its confirmed PUT and the journal lock that records the star claim. */
  function gateStarClaim() {
    const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached = false;
    let finished = false;
    vi.spyOn(navigator.locks, "request").mockImplementation(((...args: unknown[]) => {
      if (reached || !new Error().stack?.includes("rememberStarClaim")) return request(...args);
      reached = true;
      return gate.then(() => request(...args)).finally(() => { finished = true; });
    }) as typeof navigator.locks.request);
    return { release: () => release(), reached: () => reached, finished: () => finished };
  }

  it.each(["unchanged", "account B", "same login different ID", "A to B to A", "rotated credential",
    "dismissed notice", "newer notice"] as const)(
    "rechecks the session after waiting to record a confirmed star (%s)", async (event) => {
      const { view, status, region, error, synced, retry } = await failSettingsRecovery(503);
      const claim = gateStarClaim();
      const switchTo = async (token: string) => {
        const fold = view.getByTestId("settings-github-form-toggle");
        if (fold.getAttribute("aria-expanded") === "false") await act(async () => { fireEvent.click(fold); });
        const pat = document.querySelector<HTMLInputElement>("#settings-github-pat input, input#settings-github-pat")!;
        const revision = localStorage.getItem(REVISION);
        const seen = calls.length;
        await act(async () => { fireEvent.change(pat, { target: { value: token } }); fireEvent.blur(pat); });
        await waitFor(() => expect(calls.slice(seen)).toContainEqual(
          expect.objectContaining({ owner: token === B ? "b" : "a", path: "/user" })));
        await waitFor(() => expect(localStorage.getItem(REVISION)).not.toBe(revision));
        await act(async () => {});
      };
      let shown = "";
      try {
        await retry();
        await waitFor(() => expect(claim.reached()).toBe(true));
        expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
        expect(region.getByText(error)).toBeTruthy();
        if (event === "same login different ID") sharedLogin = true;
        if (event === "account B" || event === "same login different ID") await switchTo(B);
        if (event === "A to B to A") { await switchTo(B); await switchTo(A2); }
        if (event === "rotated credential") await switchTo(A);
        if (event === "dismissed notice") {
          await act(async () => { fireEvent.click(region.getByRole("button", { name: t("en", "app.dismissNotification") })); });
        }
        if (event === "newer notice") {
          await act(async () => { fireEvent.click(view.getByTestId("github-stars-sync-now")); });
          await waitFor(() => expect(status.textContent).not.toContain(error));
          await waitFor(() => expect(view.getByTestId("github-stars-sync-now").hasAttribute("disabled")).toBe(false));
        }
        shown = status.textContent ?? "";
      } finally {
        await act(async () => { claim.release(); });
      }
      await waitFor(() => expect(claim.finished()).toBe(true));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      if (event === "unchanged") {
        await region.findByText(synced);
        expect(region.queryByText(error)).toBeNull();
      } else {
        expect(status.textContent).toBe(shown);
        expect(status.textContent).not.toContain(synced);
      }
      expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
      expect(calls.filter(({ owner, method }) => owner === "b" && method !== "GET" && method !== "POST")).toEqual([]);
    });

  it("returns focus on dismiss and ignores recovery after Settings switches to another account", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await restoreKeepAfterUnknownRemoval(app, app, 503);
    await signIn(app, A2);
    enable(app);
    const locale = normalizeLocale(app.result.current.state.config.uiLanguage, "zh-TW");
    const { view, button, region } = await renderRecoverySettings(app);
    const journal = starJournal();
    const prompt = async () => {
      await act(async () => { button.focus(); fireEvent.click(button); });
      return region.findByRole("button", { name: t(locale, "settings.github.keepAgainAction") });
    };
    await prompt();
    const close = region.getByRole("button", { name: t(locale, "app.dismissNotification") });
    await act(async () => { close.focus(); fireEvent.click(close); });
    expect(document.activeElement).toBe(button);
    await prompt();
    const sync = view.getByTestId("github-stars-sync-now");
    await act(async () => { sync.focus(); fireEvent.click(region.getByRole("button", { name: t(locale, "app.dismissNotification") })); });
    expect(document.activeElement).toBe(sync);
    const staleAction = await prompt();
    const fold = view.getByTestId("settings-github-form-toggle");
    if (fold.getAttribute("aria-expanded") === "false") await act(async () => { fireEvent.click(fold); });
    const pat = document.querySelector<HTMLInputElement>("#settings-github-pat input, input#settings-github-pat")!;
    await act(async () => { fireEvent.change(pat, { target: { value: B } }); fireEvent.blur(pat); });
    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ owner: "b", path: "/user" })));
    await waitFor(() => expect(view.queryByTestId("github-sync-queue-status")).toBeNull());
    calls.length = 0;
    await act(async () => { fireEvent.click(staleAction); });
    expect(calls).toEqual([]);
    expect(starJournal()).toEqual(journal);
    expect(disk.decisions[REPO]?.decision).toBe("keep");
  });

  it("does not reopen a dismissed Settings recovery toast when its GET finishes", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await restoreKeepAfterUnknownRemoval(app, app, 503);
    await signIn(app, A2);
    enable(app);
    const locale = normalizeLocale(app.result.current.state.config.uiLanguage, "zh-TW");
    const { view, button, status, region } = await renderRecoverySettings(app);
    calls.length = 0;
    await act(async () => { fireEvent.click(button); });
    const finish = holdRequest(({ path, method }) => path === STAR && method === "GET");
    try {
      await act(async () => { fireEvent.click(region.getByRole("button", { name: t(locale, "settings.github.keepAgainAction") })); });
      await region.findByText(t(locale, "explore.starSync.pending"));
      expect(region.queryByRole("button", { name: t(locale, "app.undo") })).toBeNull();
      await waitFor(() => expect(starRequests()).toEqual([["a", "GET"]]));
      const dismiss = region.getByRole("button", { name: t(locale, "app.dismissNotification") });
      await act(async () => { dismiss.focus(); fireEvent.click(dismiss); });
      expect(document.activeElement).toBe(view.getByTestId("github-sync-queue-retry"));
    } finally {
      intercept = () => undefined;
      await act(async () => { finish(reply(204)); });
    }
    await waitFor(() => expect(view.queryByTestId("github-sync-queue-status")).toBeNull());
    expect(document.activeElement).toBe(view.getByTestId("github-stars-sync-now"));
    expect(status.textContent).toBe("");
    expect(starRequests()).toEqual([["a", "GET"]]);
    expect(disk.decisions[REPO]?.decision).toBe("keep");
  });

  it.each(["429", "unknown PUT"] as const)("leaves Settings retry read-only for %s", async (scenario) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    if (scenario === "429") {
      await restoreKeepAfterUnknownRemoval(app, app, 503);
      failWrites = true;
      await act(async () => { expect(app.result.current.addTastemaker(LOGIN)).toBe(true); });
      await waitFor(() => expect(starJournal().jobs).toHaveLength(2));
      failWrites = false;
      intercept = ({ path }) => path === STAR ? Promise.resolve(reply(429)) : undefined;
    } else {
      intercept = ({ path, method }) => path === STAR && method === "PUT"
        ? Promise.reject(new Error("Synthetic lost PUT response")) : undefined;
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
      intercept = () => undefined;
    }
    const locale = normalizeLocale(app.result.current.state.config.uiLanguage, "zh-TW");
    const { button, region } = await renderRecoverySettings(app);
    const journal = starJournal();
    calls.length = 0;
    await act(async () => { button.focus(); fireEvent.click(button); });
    await region.findByText(t(locale, scenario === "429" ? "settings.github.queueRateLimited" : "settings.github.starReview"));
    expect(document.activeElement).toBe(button);
    expect(starRequests()).toEqual([["a", "GET"]]);
    expect(calls).toHaveLength(1);
    expect(starJournal()).toEqual(journal);
    expect(region.queryByRole("button", { name: t(locale, "settings.github.keepAgainAction") })).toBeNull();
    expect(disk.decisions[REPO]?.decision).toBe("keep");
  });

  it.each(["unknown DELETE", "restored 503 Keep"] as const)("explains a zero-request manual retry after reauthorization (%s)", async (scenario) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const keep = async () => { await act(async () => { app.result.current.decide(REPO, "keep"); }); };
    if (scenario === "unknown DELETE") {
      starred.add(`a:${STAR}`);
      intercept = ({ path, method }) => {
        if (path !== STAR) return;
        if (method === "DELETE") {
          starred.delete(`a:${STAR}`);
          return Promise.resolve(reply(502));
        }
        if (method === "GET") return Promise.resolve(reply(503));
      };
      await act(async () => { await app.result.current.unstarFromGithub(REPO); });
      await keep();
      await keep();
      expect(starRequests()).toEqual([["a", "DELETE"], ["a", "GET"], ["a", "GET"]]);
    } else {
      failWrites = true;
      await keep();
      await act(async () => { app.result.current.decide(REPO, "skip"); });
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
      expect(starJournal().restAttempts).toEqual({});
    }
    intercept = () => undefined;
    failWrites = false;
    await signIn(app, A2);
    enable(app);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    const decision = app.result.current.state.decisions[REPO];
    const journal = starJournal();
    expect(journal.jobs).toHaveLength(1);
    calls.length = 0;
    expect(app.result.current.toast?.keepAgain).toBeUndefined();
    await act(async () => {
      if (app.result.current.pendingSyncCount.deadLetter) await app.result.current.retryDeadLetterSyncOps();
      else await app.result.current.drainSyncQueueNow();
    });
    expect(calls).toEqual([]);
    expect(starJournal()).toEqual(journal);
    expect(app.result.current.state.decisions[REPO]).toEqual(decision);
    expect(app.result.current.toast?.text).toContain(REPO);
    expect(app.result.current.toast?.text).toMatch(/重新收錄|Save .* again/);
    expect(app.result.current.toast?.keepAgain).toBeTypeOf("function");
    await act(async () => { app.result.current.toast?.keepAgain?.(); });
    expect(starRequests()).toEqual([["a", "GET"], ["a", "PUT"]]);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  async function restoreKeepAfterUnknownRemoval(
    app: App, from: App, probeStatus: number, removalStatus = 502,
  ) {
    intercept = ({ path, method }) => {
      if (path !== STAR || method !== "DELETE") return;
      starred.delete(`a:${STAR}`);
      return removalStatus === 0 ? Promise.reject(new Error("synthetic lost DELETE response")) : Promise.resolve(reply(removalStatus));
    };
    await act(async () => { await from.result.current.unstarFromGithub(REPO); });
    const receipt = starJournal().restAttempts[`star:${REPO}`];
    expect(receipt).toMatchObject({ method: "DELETE" });
    expect(starred.has(`a:${STAR}`)).toBe(false);
    if (from !== app) from.unmount();
    intercept = ({ path, method }) => {
      if (path !== STAR || method !== "GET") return;
      if (probeStatus === 0) return Promise.reject(new Error("synthetic lost GET response"));
      const response = reply(probeStatus);
      if (probeStatus === 429) response.headers = { "retry-after": "60" };
      return Promise.resolve(response);
    };
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const actionId = app.result.current.state.decisions[REPO]?.actionId;
    expect(actionId).toBeTruthy();
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("skip");
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]).toMatchObject({ actionId, decision: "keep" });
    const [{ id }] = starJournal().jobs;
    expect(starJournal()).toMatchObject({
      jobs: [{ id, kind: "star_repo", target: REPO }],
      restAttempts: { [`star:${REPO}`]: receipt }, submitted: [],
    });
    expect(starRequests()).toEqual([["a", "DELETE"], ["a", "GET"]]);
    intercept = () => undefined;
    calls.length = 0;
    return { actionId, id, receipt };
  }

  it.each(["account", "same login with another ID", "permission", "revoked", "decision", "job"] as const)(
    "ignores an earlier Keep again action after a changed %s", async (change) => {
      const app = await open();
      if (change === "same login with another ID") sharedLogin = true;
      await signIn(app, A);
      enable(app);
      starred.add(`a:${STAR}`);
      await restoreKeepAfterUnknownRemoval(app, app, 503);
      await signIn(app, A2);
      enable(app);
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      const keepAgain = app.result.current.toast?.keepAgain;
      expect(keepAgain).toBeTypeOf("function");
      expect(starRequests()).toEqual([]);

      if (change === "account" || change === "same login with another ID") {
        await signIn(app, B);
        enable(app);
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(app.result.current.toast?.keepAgain).toBe(keepAgain);
      } else if (change === "permission") {
        act(() => app.result.current.setSyncKeepToGithub(false));
      } else if (change === "revoked") {
        intercept = ({ path }) => path === FOLLOW ? Promise.resolve(reply(401)) : undefined;
        await act(async () => { expect(app.result.current.addTastemaker(LOGIN)).toBe(true); });
        await waitFor(() => expect(app.result.current.syncKeepToGithub).toBe(false));
      } else if (change === "decision") {
        await act(async () => { app.result.current.decide(REPO, "skip"); });
      } else {
        const journal = starJournal();
        const [{ id }] = journal.jobs;
        const newer = "fixture-newer-keep";
        journal.jobs[0].id = newer;
        journal.intents[newer] = journal.intents[id];
        journal.context[newer] = journal.context[id];
        delete journal.intents[id];
        delete journal.context[id];
        localStorage.setItem(JOURNAL, JSON.stringify(journal));
      }
      const decision = app.result.current.state.decisions[REPO];
      const journal = starJournal();
      calls.length = 0;
      await act(async () => { keepAgain?.(); });
      expect(calls).toEqual([]);
      expect(starJournal()).toEqual(journal);
      expect(app.result.current.state.decisions[REPO]).toEqual(decision);
    },
  );

  it.each([503, 0, 429].flatMap((status) => [false, true].flatMap((restart) =>
    [false, true].map((otherPage) => [status, restart, otherPage] as const),
  )))("resumes a Keep after verifying an older uncertain removal (GET %s, reload %s, other page %s)",
    async (status, restart, otherPage) => {
      let app = await open();
      await signIn(app, A);
      enable(app);
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
      const from = otherPage ? await open() : app;
      calls.length = 0;
      const { actionId, id } = await restoreKeepAfterUnknownRemoval(app, from, status);
      if (restart) { app.unmount(); app = await open(); }
      expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
      await drain(app);
      expect(starRequests()).toEqual([]);
      const retry = async () => {
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      };
      await retry();
      expect(starRequests()).toEqual([["a", "GET"]]);
      expect(starJournal()).toMatchObject({ jobs: [{ id }], restAttempts: {}, submitted: [] });
      expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 1, deadLetter: 0 });
      expect(starred.has(`a:${STAR}`)).toBe(false);
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
      // The Settings queue now exposes Retry now instead of Retry failed items.
      await drain(app);
      expect(starRequests()).toEqual([["a", "GET"], ["a", "GET"], ["a", "PUT"]]);
      await retry();
      await retry();
      expect(starRequests()).toEqual([["a", "GET"], ["a", "GET"], ["a", "PUT"]]);
      expect(starJournal()).toMatchObject({ jobs: [], restAttempts: {}, submitted: [] });
      expect(app.result.current.state.decisions[REPO]).toMatchObject({ actionId, decision: "keep" });
      expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
      expect(starred.has(`a:${STAR}`)).toBe(true);
    },
  );

  it("stops the manual batch at a rate-limited Keep review and preserves both jobs", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    await restoreKeepAfterUnknownRemoval(app, app, 503);
    failWrites = true;
    await act(async () => { expect(app.result.current.addTastemaker(LOGIN)).toBe(true); });
    await waitFor(() => expect(starJournal().jobs).toHaveLength(2));
    failWrites = false;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    const journal = starJournal();
    const decision = app.result.current.state.decisions[REPO];
    calls.length = 0;
    intercept = ({ path, method }) => path === STAR && method === "GET" ? Promise.resolve(reply(429)) : undefined;
    await act(async () => { expect(await app.result.current.retryDeadLetterSyncOps()).toMatchObject({ stoppedByRateLimit: true }); });
    expect(calls.map(({ owner, method, path }) => [owner, method, path])).toEqual([["a", "GET", STAR]]);
    expect(starJournal()).toEqual(journal);
    expect(app.result.current.state.decisions[REPO]).toEqual(decision);
  });

  it.each(["rotate before review", "rotate after review", "other account", "permission off", "revoked"] as const)(
    "does not renew the restored Keep's write grant on removal review (%s)", async (change) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      starred.add(`a:${STAR}`);
      const { id, receipt } = await restoreKeepAfterUnknownRemoval(app, app, 503, 0);
      const retry = async () => {
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      };
      if (change === "rotate after review") await retry();
      if (change === "rotate before review" || change === "rotate after review") {
        await signIn(app, A2);
        enable(app);
      } else if (change === "other account") {
        await signIn(app, B);
        enable(app);
      } else if (change === "permission off") {
        act(() => app.result.current.setSyncKeepToGithub(false));
      } else {
        intercept = ({ path, method }) => path === STAR && method === "GET" ? Promise.resolve(reply(401)) : undefined;
        await retry();
      }
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
      await retry();
      await retry();
      const checked = change === "rotate after review" || change === "revoked";
      expect(starRequests()).toEqual(checked ? [["a", "GET"]] : []);
      expect(starJournal()).toMatchObject({
        jobs: [{ id }],
        restAttempts: change === "rotate after review" ? {} : { [`star:${REPO}`]: receipt },
        submitted: [],
      });
      expect(starred.has(`a:${STAR}`)).toBe(false);
    },
  );

  it.each(["permission", "decision", "submitted", "account"] as const)(
    "keeps the removal record when a late 404 observes a changed %s", async (change) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      starred.add(`a:${STAR}`);
      const { id, receipt } = await restoreKeepAfterUnknownRemoval(app, app, 503, 504);
      const finish = holdRequest(({ path, method }) => path === STAR && method === "GET");
      let review: Promise<unknown> | undefined;
      act(() => { review = app.result.current.retryDeadLetterSyncOps(); });
      try {
        await waitFor(() => expect(starRequests()).toEqual([["a", "GET"]]));
        if (change === "permission") {
          act(() => app.result.current.setSyncKeepToGithub(false));
        } else if (change === "decision") {
          await act(async () => { app.result.current.decide(REPO, "skip"); });
        } else if (change === "account") {
          await signIn(app, B);
          enable(app);
        } else {
          // An unconfirmed Keep must remain read-only even if a DELETE receipt exists.
          const journal = starJournal();
          journal.submitted = [id];
          localStorage.setItem(JOURNAL, JSON.stringify(journal));
        }
      } finally {
        intercept = () => undefined;
        await act(async () => { finish(reply(404)); await review; });
      }
      if (change === "submitted") {
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(starRequests()).toEqual([["a", "GET"], ["a", "GET"]]);
        expect(starJournal().submitted).toEqual([id]);
      } else {
        expect(starRequests()).toEqual([["a", "GET"]]);
      }
      expect(starJournal().restAttempts).toEqual({ [`star:${REPO}`]: receipt });
      expect(starred.has(`a:${STAR}`)).toBe(false);
    },
  );

  it("settles a restored Keep that is already starred without clearing an unresolved removal", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    const { receipt } = await restoreKeepAfterUnknownRemoval(app, app, 503);
    starred.add(`a:${STAR}`);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(starRequests()).toEqual([["a", "GET"]]);
    expect(starJournal()).toMatchObject({
      jobs: [], restAttempts: { [`star:${REPO}`]: receipt }, starClaims: {},
    });
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
  });

  it("does not send a submitted Keep when its REST receipt is absent", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    const { id } = await restoreKeepAfterUnknownRemoval(app, app, 503);
    const journal = starJournal();
    journal.submitted = [id];
    journal.restAttempts = {};
    localStorage.setItem(JOURNAL, JSON.stringify(journal));
    await drain(app);
    expect(starRequests()).toEqual([]);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(starRequests()).toEqual([["a", "GET"], ["a", "GET"]]);
    expect(starJournal()).toMatchObject({ jobs: [{ id }], submitted: [id], restAttempts: {} });
    expect(starred.has(`a:${STAR}`)).toBe(false);
  });

  async function queueRestoredUnknownKeep(app: App, status = 502) {
    await signIn(app, A);
    enable(app);
    const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    intercept = ({ path, method }) => {
      if (path !== STAR || method !== "PUT") return;
      return status === 0 ? Promise.reject(new Error("synthetic lost response")) : Promise.resolve(reply(status));
    };
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.deadLetter).toBe(1));
    const original = app.result.current.state.decisions[REPO]!.actionId;
    const originalJournal = JSON.parse(localStorage.getItem(JOURNAL)!);
    const originalJob = originalJournal.jobs[0].id;
    const receipt = originalJournal.restAttempts[`star:${REPO}`];
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(503)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const replacementAction = app.result.current.state.decisions[REPO]!.actionId;
    const replacement = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    expect(replacement).not.toBe(originalJob);
    expect(replacementAction).not.toBe(original);
    expect(requests()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "PUT"]]);
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({
      jobs: [{ id: replacement }], restAttempts: { [`star:${REPO}`]: receipt },
    });
    intercept = () => undefined;
    calls.length = 0;
    return { original, replacement, receipt, requests };
  }

  it.each([
    [502, "renew token", false], [504, "toggle", true], [0, "renew token", true],
    [502, "toggle", false], [502, "unchanged", false],
  ] as const)("explicitly verifies restored uncertain Keep %s after %s (reload %s)", async (status, change, restart) => {
    let app = await open();
    const { original, replacement, receipt, requests } = await queueRestoredUnknownKeep(app, status);
    if (change === "renew token") {
      await signIn(app, A2);
    } else if (change === "toggle") {
      act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(requests()).toEqual([]);
    }
    if (change !== "unchanged") enable(app);
    if (restart) { app.unmount(); app = await open(); }
    await drain(app);
    expect(requests()).toEqual([]);

    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(requests()).toEqual([["a", "GET"]]);
    expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({
      jobs: [{ id: replacement }], restAttempts: { [`star:${REPO}`]: receipt },
    });
    starred.add(`a:${STAR}`);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(requests()).toEqual([["a", "GET"], ["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({ jobs: [], restAttempts: {}, starClaims: {} });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    if (!restart) {
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(requests()).toEqual([["a", "GET"], ["a", "GET"]]);
      expect(starred.has(`a:${STAR}`)).toBe(true);
    }
  });

  it.each(["disable", "same login different ID", "changed decision", "mismatched job"] as const)(
    "does not verify a restored unknown Keep without a current authorization and job (%s)", async (scenario) => {
      const app = await open();
      sharedLogin = scenario === "same login different ID";
      const { replacement, receipt, requests } = await queueRestoredUnknownKeep(app);
      if (scenario === "same login different ID") {
        const previous = app.result.current.state.config.me;
        await signIn(app, B);
        enable(app);
        expect(app.result.current.state.config.me).toBe(previous);
      } else if (scenario === "disable") {
        act(() => app.result.current.setSyncKeepToGithub(false));
      } else if (scenario === "changed decision") {
        await act(async () => { app.result.current.decide(REPO, "skip"); });
      } else {
        const journal = JSON.parse(localStorage.getItem(JOURNAL)!);
        journal.intents[replacement] = 'star_repo:{"stamp":"unrelated-fixture"}';
        localStorage.setItem(JOURNAL, JSON.stringify(journal));
      }
      await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
      expect(requests()).toEqual([]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).restAttempts[`star:${REPO}`]).toEqual(receipt);
    },
  );

  it.each(["permission", "decision", "job"] as const)(
    "does not settle a restored Keep from a late GET when its %s changed", async (scenario) => {
      const app = await open();
      const { replacement, receipt, requests } = await queueRestoredUnknownKeep(app);
      await signIn(app, A2);
      enable(app);
      const finish = holdRequest(({ path, method }) => path === STAR && method === "GET");
      let review: Promise<unknown> | undefined;
      act(() => { review = app.result.current.retryDeadLetterSyncOps(); });
      try {
        await waitFor(() => expect(requests()).toEqual([["a", "GET"]]));
        if (scenario === "permission") {
          act(() => app.result.current.setSyncKeepToGithub(false));
          enable(app);
        } else if (scenario === "decision") {
          await act(async () => { app.result.current.decide(REPO, "skip"); });
        } else {
          const journal = JSON.parse(localStorage.getItem(JOURNAL)!);
          journal.jobs[0].id = "fixture-newer-job";
          journal.intents["fixture-newer-job"] = journal.intents[replacement];
          journal.context["fixture-newer-job"] = journal.context[replacement];
          delete journal.intents[replacement];
          delete journal.context[replacement];
          localStorage.setItem(JOURNAL, JSON.stringify(journal));
        }
      } finally {
        intercept = () => undefined;
        starred.add(`a:${STAR}`);
        await act(async () => { finish(reply(204)); await review; });
      }
      expect(requests()).toEqual([["a", "GET"]]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({
        jobs: [{ id: scenario === "job" ? "fixture-newer-job" : replacement }],
        restAttempts: { [`star:${REPO}`]: receipt }, starClaims: {},
      });
      if (scenario === "permission") {
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(requests()).toEqual([["a", "GET"], ["a", "GET"]]);
        expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
      }
    },
  );

  it("stops explicit restored Keep reviews when GitHub revokes the credential", async () => {
    const app = await open();
    const { replacement, receipt, requests } = await queueRestoredUnknownKeep(app);
    await signIn(app, A2);
    enable(app);
    intercept = ({ path, method }) => path === STAR && method === "GET" ? Promise.resolve(reply(401)) : undefined;
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(requests()).toEqual([["a", "GET"]]);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({
      jobs: [{ id: replacement }], restAttempts: { [`star:${REPO}`]: receipt },
    });
  });

  it.each([["GET", 404], ["PUT", 503], ["PUT", 204], ["PUT", 502]] as const)(
    "restores an original held %s (%s) through a replacement and an intermediate Skip", async (method, status) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      const finish = holdRequest((call) => call.path === STAR && call.method === method);
      const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      const original = app.result.current.state.decisions[REPO]!.actionId;
      await waitFor(() => expect(requests()).toContainEqual(["a", method]));
      try {
        await act(async () => { app.result.current.decide(REPO, "skip"); });
        const skip = app.result.current.state.decisions[REPO]?.actionId;
        await act(async () => { app.result.current.decide(REPO, "keep"); });
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
        expect(app.result.current.state.decisions[REPO]?.actionId).toBe(skip);
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
        expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
      } finally {
        intercept = () => undefined;
        if (status === 204) starred.add(`a:${STAR}`);
        await act(async () => { finish(reply(status)); });
      }
      const once = [["a", "GET"], ["a", "PUT"]];
      await drain(app);
      if (status === 503) {
        expect(requests()).toEqual([...once, ...once]);
      } else if (status === 502) {
        expect(requests()).toEqual(once);
        expect(app.result.current.pendingSyncCount.deadLetter).toBe(1);
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(requests()).toEqual([...once, ["a", "GET"]]);
        expect(starred.has(`a:${STAR}`)).toBe(false);
        starred.add(`a:${STAR}`);
        await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
        expect(requests()).toEqual([...once, ["a", "GET"], ["a", "GET"]]);
      } else {
        expect(requests()).toEqual(once);
      }
      expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
      expect(app.result.current.pendingSyncCount.total).toBe(0);
      expect(starred.has(`a:${STAR}`)).toBe(true);
    },
  );

  it("checks membership again if undoing the replacement confirmed removal of the earlier Keep's star", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const original = app.result.current.state.decisions[REPO]?.actionId;
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    await waitFor(() => expect(signature()).toEqual([["a", "PUT", STAR], ["a", "DELETE", STAR]]));
    expect(starred.has(`a:${STAR}`)).toBe(false);
    calls.length = 0;
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method])).toEqual([["a", "GET"], ["a", "PUT"]]);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  it("parks the replacement's unknown Keep job while the intermediate Skip is current", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(502)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.deadLetter).toBe(1));
    const original = app.result.current.state.decisions[REPO]?.actionId;
    const firstJob = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    const skip = app.result.current.state.decisions[REPO]?.actionId;
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(503)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0]?.id).not.toBe(firstJob));
    const replacement = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    expect(requests()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "PUT"]]);
    intercept = () => undefined;
    calls.length = 0;
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(skip);
    await drain(app);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
    expect(requests()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: replacement }]);
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
    await drain(app);
    expect(requests()).toEqual([]);
    expect(app.result.current.pendingSyncCount.deadLetter).toBe(1);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(requests()).toEqual([["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: replacement }]);
    expect(starred.has(`a:${STAR}`)).toBe(false);
  });

  it.each(["switch account", "disable writes"] as const)(
    "does not restore a previous grant's held Keep through an intermediate Skip after %s", async (change) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      const release = holdRequest(({ path, method }) => path === STAR && method === "GET");
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      const original = app.result.current.state.decisions[REPO]?.actionId;
      const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
      await waitFor(() => expect(requests()).toEqual([["a", "GET"]]));
      try {
        await act(async () => { app.result.current.decide(REPO, "skip"); });
        await act(async () => { app.result.current.decide(REPO, "keep"); });
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
        if (change === "switch account") { await signIn(app, B); enable(app); }
        else act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
        expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
      } finally {
        intercept = () => undefined;
        await act(async () => { release(reply(404)); });
      }
      await drain(app);
      expect(requests()).toEqual([["a", "GET"]]);
      expect(app.result.current.pendingSyncCount.total).toBe(0);
      expect(starred.has(`a:${STAR}`)).toBe(false);
      expect(starred.has(`b:${STAR}`)).toBe(false);
    },
  );

  it.each([502, 504, 0])("does not automatically replay a first Keep's uncertain %s after restarting", async (status) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(status)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.total).toBe(1));
    const original = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    app.unmount();
    intercept = () => undefined;
    app = await open();
    calls.length = 0;
    await drain(app);
    expect(methods()).toEqual([]);
    expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: original }]);
    expect(starred.has(`a:${STAR}`)).toBe(false);
    starred.add(`a:${STAR}`);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
  });

  it.each(["stay skipped", "another page", "switch account", "disable writes"] as const)(
    "keeps a probe completed during Skip from granting a write in a %s case", async (scenario) => {
      let app = await open();
      await signIn(app, A);
      enable(app);
      const finish = holdRequest(({ method, path }) => method === "GET" && path === STAR);
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(calls.some(({ method, path }) => method === "GET" && path === STAR)).toBe(true));
      await act(async () => { app.result.current.decide(REPO, "skip"); });
      await act(async () => { finish(reply(404)); });
      intercept = () => undefined;
      expect(signature()).toEqual([]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!)?.jobs ?? []).toEqual([]);
      if (scenario === "stay skipped") {
        app.unmount();
        app = await open();
        expect(app.result.current.state.decisions[REPO]?.decision).toBe("skip");
      } else if (scenario === "another page") {
        disk = structuredClone(app.result.current.state);
        const other = await open();
        await act(async () => { other.result.current.decide(REPO, "keep"); });
        await waitFor(() => expect(other.result.current.starSyncStatus[REPO]).toBe("synced"));
        expect(signature()).toEqual([["a", "PUT", STAR]]);
        calls.length = 0;
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBeUndefined(); });
      } else {
        if (scenario === "switch account") { await signIn(app, B); enable(app); }
        else act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
        expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
      }
      await drain(app);
      expect(signature()).toEqual([]);
    },
  );

  it("uses one confirmed PUT across repeated Skip restores and can undo the original Keep", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const finish = holdRequest(({ method, path }) => method === "PUT" && path === STAR);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    const original = app.result.current.state.decisions[REPO]!.actionId;
    await waitFor(() => expect(signature()).toEqual([["a", "PUT", STAR]]));
    await act(async () => { app.result.current.decide(REPO, "skip"); });
    starred.add(`a:${STAR}`);
    intercept = () => undefined;
    await act(async () => { finish(reply(204)); });
    for (let i = 0; i < 2; i++) {
      if (i) await act(async () => { app.result.current.decide(REPO, "skip"); });
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
      expect(app.result.current.state.decisions[REPO]?.actionId).toBe(original);
      expect(signature()).toEqual([["a", "PUT", STAR]]);
    }
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    await waitFor(() => expect(signature()).toEqual([["a", "PUT", STAR], ["a", "DELETE", STAR]]));
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(starred.has(`a:${STAR}`)).toBe(false);
  });

  it("automatically delivers a known-unsent first Keep after going offline before PUT", async () => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    intercept = ({ path, method }) => {
      if (path !== STAR || method !== "GET") return;
      online.mockReturnValue(false);
      return Promise.resolve(reply(404));
    };
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    expect(signature()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).restAttempts).toEqual({});
    intercept = () => undefined;
    app.unmount();
    online.mockReturnValue(true);
    app = await open();
    await drain(app);
    expect(signature()).toEqual([["a", "PUT", STAR]]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  it.each(["restored first", "failed replacement"] as const)("requires a manual retry for a %s Keep after same-account credential rotation", async (scenario) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const fail = () => holdRequest(({ path, method }) => path === STAR && method === "PUT");
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    if (scenario === "failed replacement") {
      failWrites = true;
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(pending(app)).toBe(1));
    }
    calls.length = 0;
    const finish = fail();
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]));
    try {
      if (scenario === "restored first") {
        await act(async () => { app.result.current.decide(REPO, "skip"); });
        await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      }
    } finally {
      await act(async () => { finish(reply(503)); });
      intercept = () => undefined;
      failWrites = false;
    }
    await waitFor(() => expect(pending(app)).toBe(1));
    const action = app.result.current.state.decisions[REPO]!.actionId;
    const id = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    await signIn(app, A2);
    enable(app);
    await drain(app);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    expect(app.result.current.pendingSyncCount.deadLetter).toBe(1);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id }]);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "PUT"]]);
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(action);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("keeps the original job when a replacement parks an in-flight queue probe", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const firstAction = app.result.current.state.decisions[REPO]!.actionId;
    const firstJob = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    const requests = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    calls.length = 0;
    const holdProbe = () => holdRequest(({ path, method }) => path === STAR && method === "GET");
    const finishQueueProbe = holdProbe();
    await act(async () => { void app.result.current.drainSyncQueueNow(); });
    await waitFor(() => expect(requests()).toEqual([["a", "GET"]]));
    const finishReplacement = holdProbe();
    try {
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(JSON.parse(localStorage.getItem(`asterism:github-write-intent:star:${REPO}`)!).intent)
        .toContain('"retained":'));
      await act(async () => { finishQueueProbe(reply(503)); });
      await waitFor(() => expect(requests()).toEqual([["a", "GET"], ["a", "GET"]]));
      await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
      expect(app.result.current.state.decisions[REPO]?.actionId).toBe(firstAction);
    } finally {
      await act(async () => {
        finishQueueProbe(reply(503));
        finishReplacement(reply(503));
      });
    }
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: firstJob }]);
    intercept = () => undefined;
    failWrites = false;
    await drain(app);
    expect(requests()).toEqual([["a", "GET"], ["a", "GET"], ["a", "GET"], ["a", "PUT"]]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("suspends a retained Keep after a 403 until the same account explicitly enables and retries it", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const original = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    calls.length = 0;
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(403)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("missing_scope"));
    expect(app.result.current.toast?.text).toMatch(/重新開啟|turn this sync option on again/i);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
    expect(JSON.parse(localStorage.getItem(JOURNAL)!)).toMatchObject({
      jobs: [{ id: original }], restAttempts: {},
    });
    const replacement = app.result.current.state.decisions[REPO]?.actionId;
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);

    intercept = () => undefined;
    await drain(app);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    await signIn(app, B);
    enable(app);
    await drain(app);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);

    await signIn(app, A2);
    enable(app);
    await drain(app);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "PUT"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(app.result.current.state.decisions[REPO]?.actionId).toBe(replacement);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it.each([204, 503] as const)("waits for another page's replacement PUT and rechecks the job ID after %s", async (status) => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    failWrites = true;
    await act(async () => { first.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(first)).toBe(1));
    const original = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    const finish = holdRequest(({ path, method }) => path === STAR && method === "PUT");
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    calls.length = 0;
    await act(async () => { first.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]));
    disk = structuredClone(first.result.current.state);
    const other = await open();
    let retry: ReturnType<App["result"]["current"]["retryDeadLetterSyncOps"]> | undefined;
    try {
      await act(async () => { retry = other.result.current.retryDeadLetterSyncOps(); });
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id).toBe(original);
    } finally {
      failWrites = false;
      intercept = () => undefined;
      if (status === 204) starred.add(`a:${STAR}`);
      await act(async () => { finish(reply(status)); await retry; });
    }
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    if (status === 503) {
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id).not.toBe(original);
      await drain(other);
      expect(methods()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "PUT"]]);
    }
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("keeps a failed replacement's uncertain delivery read-only even after it replaces the original job", async () => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const original = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    const methods = () => calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]);
    calls.length = 0;
    intercept = ({ path, method }) => path === STAR && method === "PUT" ? Promise.resolve(reply(502)) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.deadLetter).toBe(1));
    const replacement = JSON.parse(localStorage.getItem(JOURNAL)!).jobs[0].id;
    expect(replacement).not.toBe(original);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    intercept = () => undefined;
    app.unmount();
    app = await open();
    await drain(app);
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"]]);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: replacement }]);
    starred.add(`a:${STAR}`);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(methods()).toEqual([["a", "GET"], ["a", "PUT"], ["a", "GET"], ["a", "GET"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    expect(app.result.current.starSyncStatus[REPO]).toBe("synced");
  });

  it("does not reuse a Keep claim after observing its star gone and a failed re-Keep", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.starSyncStatus[REPO]).toBe("synced"));
    starred.delete(`a:${STAR}`);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    starred.add(`a:${STAR}`);
    failWrites = false;
    calls.length = 0;
    await act(async () => { app.result.current.undoLastDecision(); app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(signature()).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  it("keeps the new Keep claim when an earlier cross-page unstar settles late", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(old.result.current.starSyncStatus[REPO]).toBe("synced"));
    const originalClaim = JSON.parse(localStorage.getItem(JOURNAL)!).starClaims[REPO];
    expect(originalClaim).toBeTruthy();
    disk = structuredClone(old.result.current.state);
    const fresh = await open();
    failWrites = true;
    await act(async () => { await old.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(pending(old)).toBe(1));
    failWrites = false;
    const release = holdRequest(({ path, method }) => path === STAR && method === "DELETE");
    calls.length = 0;
    let older: Promise<unknown> | undefined;
    let newClaim: string | undefined;
    act(() => { older = old.result.current.drainSyncQueueNow(); });
    try {
      await waitFor(() => expect(signature()).toEqual([["a", "DELETE", STAR]]));
      await act(async () => { fresh.result.current.decide(REPO, "keep"); });
      expect(signature()).toEqual([["a", "DELETE", STAR]]);
      expect(fresh.result.current.starSyncStatus[REPO]).toBe("pending");
    } finally {
      await act(async () => { starred.delete(`a:${STAR}`); release(reply(204)); await older; });
    }
    await waitFor(() => expect(signature()).toEqual([["a", "DELETE", STAR], ["a", "PUT", STAR]]));
    await waitFor(() => expect(fresh.result.current.starSyncStatus[REPO]).toBe("synced"));
    newClaim = JSON.parse(localStorage.getItem(JOURNAL)!).starClaims[REPO];
    expect(newClaim).toBeTruthy();
    expect(newClaim).not.toBe(originalClaim);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).starClaims[REPO]).toBe(newClaim);
    intercept = () => undefined;
    await act(async () => { fresh.result.current.undoDecision(REPO); });
    expect(fresh.result.current.state.decisions[REPO]).toBeUndefined();
    expect(signature()).toEqual([["a", "DELETE", STAR], ["a", "PUT", STAR], ["a", "DELETE", STAR]]);
  });

  it.each(["truncated", "null", "invalid id"] as const)("never replays a Lists create after a 200 with a %s receipt", async (variant) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST); });
    intercept = ({ operation }) => operation === "createUserList" ? Promise.resolve(variant === "truncated"
      ? { ...reply(200), text: '{"data":' }
      : reply(200, { data: { createUserList: variant === "null" ? null : { list: { id: " " } } } })) : undefined;
    await act(async () => { await app.result.current.syncGithubStarLists(); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    intercept = () => undefined;
    calls.length = 0;
    await act(async () => { await app.result.current.syncGithubStarLists(); });
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(signature()).toEqual([]);
    expect(calls.map(({ operation }) => operation)).toEqual(["readLists"]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).submitted).toHaveLength(1);
  });
  it("does not overwrite another tab's consent change while updating a different switch", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    disk = structuredClone(first.result.current.state);
    const second = await open();
    const store = localStorage;
    let interleaved = false;
    vi.stubGlobal("localStorage", {
      get length() { return store.length; },
      getItem: store.getItem.bind(store), removeItem: store.removeItem.bind(store),
      key: store.key.bind(store), clear: store.clear.bind(store),
      setItem(key: string, value: string) {
        if (!interleaved && key.startsWith("asterism:github-write-permissions:1")) {
          interleaved = true;
          second.result.current.updateConfig((config) => ({ ...config, syncFollowToGithub: false }));
        }
        store.setItem(key, value);
      },
    });
    act(() => { first.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })); });
    expect(interleaved).toBe(true);
    const reopened = await open();
    await waitFor(() => expect(reopened.result.current.state.config.syncListsToGithub).toBe(true));
    expect(reopened.result.current.syncKeepToGithub).toBe(false);
    expect(reopened.result.current.state.config.syncFollowToGithub).toBe(false);
  });

  it("keeps Lists intent metadata free of collection content and checks an uncertain create without recreating it", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST); });
    intercept = ({ operation }) => operation === "createUserList" ? Promise.reject(new Error("mock transport rejected")) : undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    const intent = localStorage.getItem("asterism:github-write-intent:lists:global");
    expect(intent).toMatch(/"digest":"[a-f0-9]{64}"/);
    expect(intent).not.toContain(LIST);
    const previous = localStorage.getItem(JOURNAL);
    expect(JSON.parse(previous!).submitted).toHaveLength(1);
    calls.length = 0;
    intercept = () => undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(calls).toEqual([]);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(calls.map(({ owner, method, operation }) => [owner, method, operation])).toEqual([["a", "POST", "readLists"]]);
    expect(localStorage.getItem(JOURNAL)).toBe(previous);
    calls.length = 0;
    const remote = { id: "confirmed-list", name: LIST, isPrivate: true, items: page };
    intercept = ({ operation }) => operation === "readLists"
      ? Promise.resolve(reply(200, { data: { viewer: { lists: { ...page, nodes: [remote], totalCount: 1 } } } })) : undefined;
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(calls.map(({ owner, method, operation }) => [owner, method, operation])).toEqual([["a", "POST", "readLists"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });
  it.each(["explicit undecided", "explicit kept", "undo Keep", "undo Keep after reload"] as const)(
    "sends the original unstar once when Skip follows a transient failure (%s)", async (route) => {
      let app = await open();
      await signIn(app, A);
      enable(app);
      if (route === "explicit undecided") starred.add(`a:${STAR}`);
      else {
        await act(async () => { app.result.current.decide(REPO, "keep"); });
        await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
      }
      failWrites = true;
      await act(async () => {
        if (route.startsWith("explicit")) await app.result.current.unstarFromGithub(REPO);
        else app.result.current.undoDecision(REPO);
      });
      await waitFor(() => expect(pending(app)).toBe(1));
      const { jobs: [original] } = JSON.parse(localStorage.getItem(JOURNAL)!);
      if (route.endsWith("reload")) {
        disk = structuredClone(app.result.current.state);
        app.unmount();
        app = await open();
      }
      act(() => { app.result.current.decide(REPO, "skip"); });
      expect(app.result.current.state.decisions[REPO]?.decision).toBe("skip");
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: original.id }]);
      calls.length = 0;
      await drain(app);
      expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method])).toEqual([["a", "GET"], ["a", "DELETE"]]);
      expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
    },
  );
  it("does not turn a stale Library unstar retry into a new decision", async () => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    starred.add(`a:${STAR}`);
    disk = structuredClone(old.result.current.state);
    const fresh = await open();
    failWrites = true;
    await act(async () => { await old.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(pending(old)).toBe(1));
    failWrites = false;
    await act(async () => { fresh.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]));
    calls.length = 0;
    await act(async () => { old.result.current.retryStarSync(REPO); });
    expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it.each(["follow", "star"] as const)("protects the newer opposite %s job from a stale single retry", async (kind) => {
    const old = await open();
    await signIn(old, A);
    enable(old);
    failWrites = true;
    if (kind === "follow") await act(async () => { old.result.current.addTastemaker(LOGIN); });
    else await act(async () => { old.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(old)).toBe(1));
    disk = structuredClone(old.result.current.state);
    const fresh = await open();
    if (kind === "follow") {
      following.add(`a:${FOLLOW}`);
      await act(async () => { fresh.result.current.removeTastemaker(LOGIN); });
      await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ kind: "unfollow_user" }]));
    } else {
      starred.add(`a:${STAR}`);
      await act(async () => { await fresh.result.current.unstarFromGithub(REPO); });
      await waitFor(() => expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ kind: "unstar_repo" }]));
    }
    const work = localStorage.getItem(JOURNAL);
    calls.length = 0;
    failWrites = false;
    await act(async () => {
      if (kind === "follow") await old.result.current.retryFollowSync(LOGIN);
      else old.result.current.retryStarSync(REPO);
    });
    expect(calls.filter(({ path }) => path === (kind === "follow" ? FOLLOW : STAR))).toEqual([]);
    expect(localStorage.getItem(JOURNAL)).toBe(work);
    if (kind === "follow") expect(old.result.current.followSyncStatus[LOGIN]).toBeUndefined();
    else expect(old.result.current.starSyncStatus[REPO]).toBeUndefined();
    await drain(fresh);
    expect(signature()).toEqual([["a", "DELETE", kind === "follow" ? FOLLOW : STAR]]);
  });

  it("shares a Lists claim between a queue retry and a foreground sync waiting on another page", async () => {
    const owner = await open();
    await signIn(owner, A);
    enable(owner);
    act(() => { owner.result.current.createStarCollection(LIST); });
    failListQuery = true;
    await act(async () => { expect((await owner.result.current.syncGithubStarLists()).ok).toBe(false); });
    await waitFor(() => expect(pending(owner)).toBe(1));
    disk = structuredClone(owner.result.current.state);
    const second = await open();
    failListQuery = false;
    calls.length = 0;
    const release = holdRequest(({ operation }) => operation === "createUserList");
    let first: Promise<unknown> | undefined;
    let competing: Promise<unknown> | undefined;
    act(() => { first = owner.result.current.retryDeadLetterSyncOps(); });
    try {
      await waitFor(() => expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]));
      const before = localStorage.getItem(JOURNAL);
      expect(JSON.parse(before!).submitted).toHaveLength(1);
      act(() => { competing = second.result.current.syncGithubStarLists(); });
      await act(async () => {});
      expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
      expect(localStorage.getItem(JOURNAL)).toBe(before);
    } finally {
      await act(async () => { release(reply(200, { data: { createUserList: { list: { id: "fixture-list-id" } } } })); await Promise.all([first, competing]); });
    }
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it.each([false, true])("undoes only a confirmed addition after a refused or uncertain PUT (retried: %s)", async (retry) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    intercept = ({ method, path }) => method === "PUT" && path === STAR
      ? retry ? Promise.resolve(reply(503)) : Promise.reject(new Error("mock transport rejected")) : undefined;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount).toMatchObject(
      retry ? { pending: 1, deadLetter: 0 } : { pending: 0, deadLetter: 1 },
    ));
    intercept = () => undefined;
    if (retry) await drain(app);
    else starred.add(`a:${STAR}`);
    calls.length = 0;
    await act(async () => { app.result.current.undoLastDecision(); });
    expect(signature()).toEqual(retry ? [["a", "DELETE", STAR]] : []);
    expect(starred.has(`a:${STAR}`)).toBe(!retry);
  });

  it("lets Z remove this session's confirmed retry of an offline Keep", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    expect(calls.filter(({ path }) => path === STAR)).toEqual([]);
    online.mockReturnValue(true);
    await act(async () => { await app.result.current.retryStarSync(REPO); });
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method])).toEqual([["a", "GET"], ["a", "PUT"]]);
    await act(async () => { app.result.current.undoLastDecision(); });
    expect(signature()).toEqual([["a", "PUT", STAR], ["a", "DELETE", STAR]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });
  it("pauses on an unreadable intent without deleting or automatically reviving the work", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const journal = localStorage.getItem(JOURNAL);
    const unblock = blockStorageWrite(`asterism:github-write-intent:follow:${LOGIN}`, false, true);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    expect(localStorage.getItem(JOURNAL)).toBe(journal);
    expect(app.result.current.toast?.text).toMatch(/暫停|paused/);
    unblock();
    await signIn(app, A2);
    enable(app);
    await drain(app);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(signature()).toEqual([]);
    expect(localStorage.getItem(JOURNAL)).toBe(journal);
    await act(async () => { await app.result.current.syncAllFollowingToGithub(); });
    expect(signature()).toEqual([["a", "PUT", FOLLOW]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it("explains missing shared browser locks while preserving local changes", async () => {
    const app = await open();
    await signIn(app, A);
    const original = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    try {
      enable(app);
      expect(app.result.current.toast?.text).toContain("Web Locks");
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      expect(app.result.current.syncKeepToGithub).toBe(false);
      expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
      expect(signature()).toEqual([]);
    } finally {
      if (original) Object.defineProperty(navigator, "locks", original);
    }
  });

  it.each(["snapshot", "storage fault", "import undo"] as const)("does not replay an unstar after recovering Keep via %s", async (route) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    const withoutKeep = JSON.stringify(app.result.current.state);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
    const kept = structuredClone(app.result.current.state);
    if (route === "import undo") {
      await act(async () => { expect((await app.result.current.importJsonConfig(withoutKeep)).ok).toBe(true); });
    }
    failWrites = true;
    if (route === "import undo") {
      await act(async () => { await app.result.current.unstarFromGithub(REPO); });
    } else {
      await act(async () => { app.result.current.undoDecision(REPO); });
    }
    await waitFor(() => expect(pending(app)).toBe(1));
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ kind: "unstar_repo" }]);
    if (route === "snapshot") {
      const invoke = async () => {
        pauseStaleSaves = true;
        disk = kept;
        sessionStorage.setItem("asterism:backup-restored", "1");
        return { revision: 2 };
      };
      expect(await restoreDesktopStateBackup("state-backup-1767225600000.json", invoke as TauriInvoke)).toMatchObject({ ok: true });
      app.unmount();
      app = await open();
    } else if (route === "storage fault") {
      const unblock = blockStorageWrite(`asterism:github-write-intent:star:${REPO}`);
      act(() => { app.result.current.decide(REPO, "keep"); });
      unblock();
      await signIn(app, A2);
      enable(app);
    } else {
      act(() => { expect(app.result.current.restorePreImportSnapshot()).toBe(true); });
    }
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
    if (route === "snapshot" || route === "import undo") expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it("can retry an explicit unstar while the same Keep decision still applies", async () => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(starred.has(`a:${STAR}`)).toBe(true));
    failWrites = true;
    await act(async () => { await app.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(pending(app)).toBe(1));
    disk = structuredClone(app.result.current.state);
    const decision = disk.decisions[REPO];
    app.unmount();
    app = await open();
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([["a", "DELETE", STAR]]);
    expect(app.result.current.state.decisions[REPO]).toEqual(decision);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it.each(["follow", "lists"] as const)("lets the current tab finish %s work after a stale tab's regular sync", async (kind) => {
    disk.config.tastemakers = [{ login: LOGIN, weight: 1, note: "" }];
    following.add(`a:${FOLLOW}`);
    const app = await open();
    await signIn(app, A);
    enable(app);
    disk = structuredClone(app.result.current.state);
    const stale = await open();
    await waitFor(() => expect(stale.result.current.syncKeepToGithub).toBe(true));
    failWrites = true;
    if (kind === "follow") {
      await act(async () => { app.result.current.removeTastemaker(LOGIN); });
    } else {
      act(() => { app.result.current.createStarCollection(LIST); });
      await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    }
    await waitFor(() => expect(pending(app)).toBe(1));
    const queued = localStorage.getItem(JOURNAL);
    failWrites = false;
    calls.length = 0;
    await act(async () => { await stale.result.current.syncStars(); });
    await act(async () => {});
    expect(signature()).toEqual([]);
    expect(localStorage.getItem(JOURNAL)).toBe(queued);
    await drain(app);
    expect(signature()).toEqual(kind === "follow" ? [["a", "DELETE", FOLLOW]] : [["a", "POST", "/graphql createUserList"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it("does not recreate a collection another tab deleted while an older page awaited Lists", async () => {
    const owner = await open();
    await signIn(owner, A);
    enable(owner);
    let id: string | null = null;
    act(() => { id = owner.result.current.createStarCollection(LIST); });
    disk = structuredClone(owner.result.current.state);
    const old = await open();
    const release = holdRequest(({ operation }) => operation === "readLists");
    let sync: ReturnType<App["result"]["current"]["syncGithubStarLists"]> | undefined;
    act(() => { sync = old.result.current.syncGithubStarLists(); });
    await waitFor(() => expect(calls.some(({ operation }) => operation === "readLists")).toBe(true));
    act(() => { owner.result.current.deleteStarCollection(id!); });
    await act(async () => { release(reply(200, { data: { viewer: { lists: page } } })); await sync; });
    expect(signature()).toEqual([]);
    expect(owner.result.current.state.starCollections).toEqual([]);
  });

  it("keeps an interrupted DELETE isolated after a failed manual probe", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    starred.add(`a:${STAR}`);
    failWrites = true;
    await act(async () => { await app.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(pending(app)).toBe(1));
    failWrites = false;
    calls.length = 0;
    const release = holdRequest(({ path, method }) => path === STAR && method === "DELETE");
    let draining: ReturnType<App["result"]["current"]["drainSyncQueueNow"]> | undefined;
    act(() => { draining = app.result.current.drainSyncQueueNow(); });
    await waitFor(() => expect(signature()).toEqual([["a", "DELETE", STAR]]));
    await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
    await act(async () => { release(reply(204)); await draining; });
    await signIn(app, A2);
    calls.length = 0;
    intercept = ({ path, method }) => path === STAR && method === "GET" ? Promise.resolve(reply(503)) : undefined;
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(signature()).toEqual([]);
    intercept = () => undefined;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    await act(async () => { await app.result.current.syncStars(); });
    expect(signature()).toEqual([]);
    const journal = JSON.parse(localStorage.getItem(JOURNAL)!);
    expect(journal.submitted).toEqual([journal.jobs[0].id]);
  });

  it("does not undo a star later created elsewhere if the Keep PUT never reached transport", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    const release = holdRequest(({ method, path }) => method === "GET" && path === STAR);
    act(() => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(calls.some(({ path }) => path === STAR)).toBe(true));
    online.mockReturnValue(false);
    await act(async () => { release(reply(404)); });
    await waitFor(() => expect(pending(app)).toBe(1));
    expect(signature()).toEqual([]);
    starred.add(`a:${STAR}`);
    online.mockReturnValue(true);
    await act(async () => { app.result.current.undoDecision(REPO); });
    expect(signature()).toEqual([]);
    expect(starred.has(`a:${STAR}`)).toBe(true);
  });

  it("does not enqueue a successful reversal of a failed follow", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    await act(async () => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    failWrites = false;
    calls.length = 0;
    await act(async () => { app.result.current.removeTastemaker(LOGIN); });
    expect(signature()).toEqual([["a", "DELETE", FOLLOW]]);
    following.add(`a:${FOLLOW}`);
    await drain(app);
    expect(signature()).toEqual([["a", "DELETE", FOLLOW]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });

  it("restores only the original unsent Keep work on Skip and undo", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const { jobs: [original] } = JSON.parse(localStorage.getItem(JOURNAL)!);
    act(() => { app.result.current.decide(REPO, "skip"); });
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("skip");
    await act(async () => { app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toMatchObject([{ id: original.id }]);
    online.mockReturnValue(true);
    await drain(app);
    expect(signature()).toEqual([["a", "PUT", STAR]]);
  });

  it("waits for an import undo to republish its original Keep before a manual queue drain", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const withoutKeep = JSON.stringify(app.result.current.state);
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const [original] = JSON.parse(localStorage.getItem(JOURNAL)!).jobs;
    await act(async () => { expect((await app.result.current.importJsonConfig(withoutKeep)).ok).toBe(true); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    expect(pending(app)).toBe(0);
    failWrites = false;
    calls.length = 0;
    await act(async () => {
      expect(app.result.current.restorePreImportSnapshot()).toBe(true);
      const result = await app.result.current.drainSyncQueueNow();
      expect(result?.succeeded).toMatchObject([{ id: original.id }]);
    });
    expect(calls.filter(({ path }) => path === STAR).map(({ owner, method }) => [owner, method]))
      .toEqual([["a", "GET"], ["a", "PUT"]]);
    expect(JSON.parse(localStorage.getItem(JOURNAL)!).jobs).toEqual([]);
  });
  it.each([B, ""])("rejects a manual browser PAT change the store did not persist (%s)", async (value) => {
    browserSecrets = true;
    localStorage.setItem(PAT_KEY, A);
    let app = await open();
    enable(app);
    const prior = localStorage.getItem(REVISION);
    const unblock = blockStorageWrite(PAT_KEY, true);
    await act(async () => { await app.result.current.setGithubToken(value); });
    const recoveredRevision = localStorage.getItem(REVISION);
    expect(recoveredRevision).toBeTruthy();
    expect(recoveredRevision).not.toBe(prior);
    expect(recoveredRevision).not.toMatch(/^pending:/);
    expect(app.result.current.githubToken).toBe(A);
    expect(app.result.current.toast).toBeTruthy();
    expect(localStorage.getItem(PAT_KEY)).toBe(A);
    unblock();
    app.unmount();
    app = await open();
    expect(app.result.current.githubToken).toBe(A);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    expect(signature()).toEqual([]);
  });

  it("ends a failed credential change while another page has a write awaiting a reply", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    disk = structuredClone(first.result.current.state);
    const second = await open();
    const star = `/user/starred/${REPO}`;
    const finishProbe = holdRequest(({ method, path }) => method === "GET" && path === star);
    act(() => { second.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(calls.some(({ path }) => path === star)).toBe(true));
    let finishSave!: () => void;
    saveSecret = (value) => value === B ? new Promise<void>((_resolve, reject) => {
      finishSave = () => reject(new Error("mock locked keychain"));
    }) : Promise.resolve();
    let change: Promise<void> | undefined;
    act(() => { change = first.result.current.setGithubToken(B); });
    try {
      await waitFor(() => expect(finishSave).toBeDefined());
      expect(localStorage.getItem(REVISION)).toMatch(/^pending:/);
    } finally {
      await act(async () => { finishSave(); await change; finishProbe(reply(404)); });
    }
    expect(localStorage.getItem(REVISION)).not.toMatch(/^pending:/);
    expect(signature()).toEqual([]);
    expect(secret).toBe(A);
    const reopened = await open();
    expect(reopened.result.current.githubToken).toBe(A);
    expect(reopened.result.current.syncKeepToGithub).toBe(false);
  });

  it.each([A, ""])("recovers an interrupted durable credential without restoring a write grant (%s)", async (stored) => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    app.unmount();
    secret = stored;
    localStorage.setItem(REVISION, "pending:interrupted");
    calls.length = 0;
    app = await open();
    expect(localStorage.getItem(REVISION)).not.toMatch(/^pending:/);
    expect(app.result.current.githubToken).toBe(stored);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(calls.filter(({ path }) => path === "/user").map(({ owner }) => owner)).toEqual(stored ? ["a"] : []);
    expect(signature()).toEqual([]);
  });

  it("waits for an active credential owner before reading its durable token in another page", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    let finish!: () => void;
    saveSecret = (value) => value === B ? new Promise<void>((resolve) => { finish = resolve; }) : Promise.resolve();
    let change: Promise<void> | undefined;
    act(() => { change = first.result.current.setGithubToken(B); });
    await waitFor(() => expect(finish).toBeDefined());
    expect(localStorage.getItem(REVISION)).toMatch(/^pending:/);
    const other = renderHook(useAsterism);
    try {
      await act(async () => {});
      expect(other.result.current.hydrated).toBe(false);
    } finally {
      await act(async () => { finish(); await change; });
    }
    await waitFor(() => expect(other.result.current.githubToken).toBe(B));
    expect(other.result.current.syncKeepToGithub).toBe(false);
    expect(signature()).toEqual([]);
  });

  it("keeps writes closed when the revision store fails after the secret was saved", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    let unblock = () => {};
    saveSecret = async (value) => { if (value === B) unblock = blockStorageWrite(REVISION); };
    await act(async () => { await first.result.current.setGithubToken(B); });
    expect(secret).toBe(B);
    expect(first.result.current.githubToken).toBe(A);
    expect(first.result.current.syncKeepToGithub).toBe(false);
    expect(localStorage.getItem(REVISION)).toMatch(/^pending:/);
    const blocked = await open();
    expect(blocked.result.current.githubToken).toBe("");
    expect(blocked.result.current.toast?.text).toMatch(/暫停|paused/);
    expect(signature()).toEqual([]);
    unblock();
    const recovered = await open();
    expect(recovered.result.current.githubToken).toBe(B);
    expect(recovered.result.current.syncKeepToGithub).toBe(false);
    expect(localStorage.getItem(REVISION)).not.toMatch(/^pending:/);
  });

  it.each(["switches", "account", "another backup"] as const)("does not reactivate a suspended Keep after %s change", async (change) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const kept = JSON.stringify(app.result.current.state);
    act(() => { app.result.current.decide(REPO, "skip"); });
    if (change === "switches") {
      act(() => app.result.current.updateConfig((config) => ({ ...config, syncKeepToGithub: false })));
      enable(app);
    } else if (change === "account") {
      await signIn(app, B);
      await signIn(app, A2);
    }
    calls.length = 0;
    if (change === "another backup") {
      await act(async () => { expect((await app.result.current.importJsonConfig(kept)).ok).toBe(true); });
    } else await act(async () => { app.result.current.undoLastDecision(); });
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
    await drain(app);
    expect(signature()).toEqual([]);
  });
  it.each(["offline restart", "account switch", "backup", "Following import"] as const)(
    "keeps an earlier account's follow after a local reversal through %s", async (route) => {
      disk.config.tastemakers = [{ login: LOGIN, weight: 1, note: "" }];
      const path = `/user/following/${LOGIN}`;
      following.add(`a:${path}`);
      let app = await open();
      await signIn(app, A);
      enable(app);
      const backup = JSON.stringify(app.result.current.state);
      const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(route !== "offline restart");
      failWrites = true;
      await act(async () => { app.result.current.removeTastemaker(LOGIN); });
      await waitFor(() => expect(pending(app)).toBe(1));
      if (route === "offline restart") {
        disk = structuredClone(app.result.current.state);
        app.unmount();
        app = await open();
      }
      if (route === "account switch") await signIn(app, B);
      if (route === "backup") {
        await act(async () => { expect((await app.result.current.importJsonConfig(backup)).ok).toBe(true); });
      } else if (route === "Following import") {
        const bridge = getColdStartBridge()!;
        await bridge.previewFollowing("fixture-source");
        await act(async () => { expect((await bridge.commitFollowing()).added).toBe(1); });
      } else {
        act(() => { expect(app.result.current.addTastemaker(LOGIN)).toBe(true); });
      }
      if (route === "account switch") await signIn(app, A2);
      online.mockReturnValue(true);
      calls.length = 0;
      failWrites = false;
      if (route === "offline restart") {
        await act(async () => { window.dispatchEvent(new Event("online")); });
        await act(async () => { await app.result.current.syncStars(); });
      } else await drain(app);
      expect(signature()).toEqual([]);
      expect(following.has(`a:${path}`)).toBe(true);
      expect(pending(app)).toBe(0);
    },
  );

  it("cancels a queued Keep when undone during logout", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
    await act(async () => { app.result.current.undoDecision(REPO); });
    expect(app.result.current.state.decisions[REPO]).toBeUndefined();
    await signIn(app, A2);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    expect(pending(app)).toBe(0);
  });

  it("supersedes a queued unfollow when an explicitly synchronized starter pack adds the curator back", async () => {
    disk.config.tastemakers = [{ login: LOGIN, weight: 1, note: "" }];
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    const path = `/user/following/${LOGIN}`;
    following.add(`a:${path}`);
    act(() => { app.result.current.removeTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    failWrites = false;
    calls.length = 0;
    act(() => { expect(app.result.current.applyStarterPack("ai-infra", { syncToGithub: true })).toBe(true); });
    await waitFor(() => expect(pending(app)).toBe(0));
    await drain(app);
    expect(signature()).toEqual([["a", "PUT", path]]);
    expect(following.has(`a:${path}`)).toBe(true);
  });

  it("cancels a queued follow and explicit unstar after the opposite local actions during logout", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const path = `/user/starred/${REPO}`;
    starred.add(`a:${path}`);
    failWrites = true;
    await act(async () => {
      expect(app.result.current.addTastemaker(LOGIN)).toBe(true);
      await app.result.current.unstarFromGithub(REPO);
    });
    await waitFor(() => expect(pending(app)).toBe(2));
    await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
    act(() => {
      app.result.current.removeTastemaker(LOGIN);
      app.result.current.decide(REPO, "keep");
    });
    await signIn(app, A2);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    expect(starred.has(`a:${path}`)).toBe(true);
    expect(pending(app)).toBe(0);
  });

  it("does not cancel another account's matching work or an unrelated target", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => {
      app.result.current.addTastemaker(LOGIN);
      app.result.current.decide(REPO, "keep");
    });
    await waitFor(() => expect(pending(app)).toBe(2));
    await signIn(app, B);
    enable(app);
    await act(async () => { await app.result.current.syncAllFollowingToGithub(); });
    await waitFor(() => expect(pending(app)).toBe(1));
    await signIn(app, A2);
    expect(pending(app)).toBe(2);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual(expect.arrayContaining(expectedWrites("a").slice(0, 2)));
    expect(signature()).toHaveLength(2);
    await signIn(app, B);
    expect(pending(app)).toBe(1);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual(expectedWrites("b").slice(1, 2));
  });

  it.each([false, true])("does not adopt an earlier credential when bootstrap finishes after another tab changes it (replacement: %s)", async (replacement) => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    await queueFromNormalActions(first);
    let release!: () => void;
    bootstrapWait = new Promise<void>((resolve) => { release = resolve; });
    const stale = renderHook(useAsterism);
    await act(async () => {});
    if (replacement) await signIn(first, B);
    else await act(async () => { await first.result.current.githubDeviceLogin.disconnect(); });
    calls.length = 0;
    await act(async () => { release(); });
    await waitFor(() => expect(stale.result.current.hydrated).toBe(true));
    await drain(stale);
    expect(signature()).toEqual([]);
    expect(stale.result.current.githubToken).toBe("");
    expect(stale.result.current.syncKeepToGithub).toBe(false);
  });

  it("does not replace the credential if it cannot fence other tabs", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    blockStorageWrite("asterism:github-write-credential-revision");
    await act(async () => { await app.result.current.setGithubToken(B); });
    expect(secret).toBe(A);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(app.result.current.toast?.text).toMatch(/暫停|paused/);
  });

  it("claims one waiting write across two tabs and rechecks after the membership probe", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    failWrites = true;
    act(() => { first.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(first)).toBe(1));
    disk = structuredClone(first.result.current.state);
    const other = await open();
    await waitFor(() => expect(pending(other)).toBe(1));
    failWrites = false;
    calls.length = 0;
    const path = `/user/starred/${REPO}`;
    const release = holdRequest((call) => call.method === "GET" && call.path === path);
    let pass: ReturnType<App["result"]["current"]["drainSyncQueueNow"]> | undefined;
    let competing: typeof pass;
    act(() => { pass = first.result.current.drainSyncQueueNow(); });
    try {
      await waitFor(() => expect(calls.filter((call) => call.path === path)).toHaveLength(1));
      act(() => { competing = other.result.current.drainSyncQueueNow(); });
      await waitFor(() => expect(other.result.current.drainingSyncQueue).toBe(false));
      expect(calls.filter((call) => call.path === path)).toHaveLength(1);
      act(() => { other.result.current.undoDecision(REPO); });
    } finally {
      await act(async () => { release(reply(404)); await Promise.all([pass, competing]); });
    }
    expect(signature()).toEqual([]);
    expect(pending(first)).toBe(0);
  });

  it("pauses on a failed journal claim and does not blindly send when storage returns", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const unblock = blockStorageWrite("asterism:github-write-account:1");
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([]);
    expect(app.result.current.toast?.text).toMatch(/暫停|paused/);
    unblock();
    await drain(app);
    expect(signature()).toEqual([]);
  });

  it("pauses when discarding fails and does not revive the contradicted job after reload", async () => {
    let app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const unblock = blockStorageWrite("asterism:github-write-account:1");
    failWrites = false;
    calls.length = 0;
    await act(async () => { app.result.current.removeTastemaker(LOGIN); });
    expect(app.result.current.toast?.text).toMatch(/暫停|paused/);
    expect(signature()).toEqual([]);
    unblock();
    disk = structuredClone(app.result.current.state);
    app.unmount();
    app = await open();
    await signIn(app, A);
    enable(app);
    await drain(app);
    expect(signature()).toEqual([]);
    expect(pending(app)).toBe(0);
  });

  it("reports an unreadable journal and keeps it untouched", async () => {
    const journal = "asterism:github-write-account:1";
    localStorage.setItem(journal, "{bad JSON");
    const app = await open();
    await signIn(app, A);
    enable(app);
    expect(app.result.current.toast?.text).toMatch(/暫停|paused/);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await drain(app);
    expect(signature()).toEqual([]);
    expect(localStorage.getItem(journal)).toBe("{bad JSON");
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
  });

  it("leaves interrupted submissions available for a reconciled manual retry", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const path = `/user/starred/${REPO}`;
    const release = holdRequest((call) => call.method === "PUT" && call.path === path);
    calls.length = 0;
    failWrites = false;
    let pass: ReturnType<App["result"]["current"]["drainSyncQueueNow"]> | undefined;
    act(() => { pass = app.result.current.drainSyncQueueNow(); });
    await waitFor(() => expect(signature()).toEqual(expectedWrites("a").slice(0, 1)));
    starred.add(`a:${path}`);
    await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
    await act(async () => { release(reply(204)); await pass; });
    await signIn(app, A2);
    expect(app.result.current.pendingSyncCount).toMatchObject({ pending: 0, deadLetter: 1 });
    await drain(app);
    expect(signature()).toEqual(expectedWrites("a").slice(0, 1));
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(signature()).toEqual(expectedWrites("a").slice(0, 1));
    expect(app.result.current.pendingSyncCount.total).toBe(0);
  });

  it.each(["device", "disconnect", "manual"] as const)(
    "keeps A's work for A across a %s replacement even when the login name is reused",
    async (route) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      await queueFromNormalActions(app);
      expect(signature()).toEqual(expectedWrites("a"));
      calls.length = 0;
      sharedLogin = true;
      if (route === "disconnect") {
        await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
        await drain(app);
        expect(writeCalls()).toEqual([]);
      }
      if (route === "manual") {
        await act(async () => { await app.result.current.setGithubToken(B); });
      } else await signIn(app, B);
      enable(app);
      expect(pending(app)).toBe(0);
      await drain(app);
      expect(writeCalls()).toEqual([]);
      await signIn(app, A2);
      expect(pending(app)).toBe(3);
      await drain(app);
      expect(signature()).toEqual(expectedWrites("a"));
      expect(pending(app)).toBe(0);
    },
  );

  it("checks a delivered star's lost response only on explicit retry and gains no ownership", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const path = `/user/starred/${REPO}`;
    intercept = (call) => {
      if (call.method !== "PUT" || call.path !== path) return;
      starred.add(`a:${path}`);
      return Promise.reject(new Error("Mock connection dropped after delivery"));
    };
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.deadLetter).toBe(1));
    intercept = () => undefined;
    await drain(app);
    expect(calls.filter((call) => call.path === path && call.method === "GET")).toHaveLength(1);
    await act(async () => { await app.result.current.retryDeadLetterSyncOps(); });
    expect(signature()).toEqual(expectedWrites("a").slice(0, 1));
    expect(calls.filter((call) => call.path === path && call.method === "GET")).toHaveLength(2);
    expect(app.result.current.pendingSyncCount.total).toBe(0);
    await act(async () => { expect(await app.result.current.undoLastDecision()).toBe(REPO); });
    expect(signature()).toEqual(expectedWrites("a").slice(0, 1));
    expect(starred.has(`a:${path}`)).toBe(true);
  });

  it("checks membership before a per-person retry after a lost response", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const path = `/user/following/${LOGIN}`;
    intercept = (call) => {
      if (call.method !== "PUT" || call.path !== path) return;
      following.add(`a:${path}`);
      return Promise.reject(new Error("Mock connection dropped after delivery"));
    };
    await act(async () => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    intercept = () => undefined;
    await act(async () => { expect((await app.result.current.retryFollowSync(LOGIN)).ok).toBe(true); });
    expect(signature()).toEqual(expectedWrites("a").slice(1, 2));
    expect(calls.filter((call) => call.path === path && call.method === "GET")).toHaveLength(1);
    expect(pending(app)).toBe(0);
  });

  it("queues same-account offline changes, survives restart and stays idle on wake", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await queueFromNormalActions(app);
    expect(writeCalls()).toEqual([]);
    disk = structuredClone(app.result.current.state);
    app.unmount();
    calls.length = 0;
    const reopened = await open();
    expect(pending(reopened)).toBe(0);
    expect(reopened.result.current.syncKeepToGithub).toBe(false);
    online.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(pending(reopened)).toBe(3));
    expect(writeCalls()).toEqual([]);
    failWrites = false;
    await act(async () => { await reopened.result.current.syncStars(); });
    await waitFor(() => expect(signature()).toEqual(expectedWrites("a")));
    await waitFor(() => expect(pending(reopened)).toBe(0));
  });

  function legacyBackup(state: AsterismState): AsterismState {
    const enqueuedAt = new Date().toISOString();
    return {
      ...state,
      config: { ...state.config, syncKeepToGithub: true, syncFollowToGithub: true, syncListsToGithub: true } as AsterismState["config"],
      syncQueue: { updatedAt: enqueuedAt, items: [
        { id: "legacy-star", kind: "star_repo", target: REPO, enqueuedAt, attempts: 0, status: "pending" },
        { id: "legacy-follow", kind: "follow_user", target: LOGIN, enqueuedAt, attempts: 3, status: "dead_letter" },
        { id: "legacy-lists", kind: "sync_lists", target: "global", enqueuedAt, attempts: 0, status: "pending" },
      ] },
    };
  }

  it.each(["ordinary JSON", "recovery export", "desktop snapshot"] as const)(
    "does not grant write permissions or revive outbox entries from %s",
    async (source) => {
      const app = await open();
      await signIn(app, A);
      enable(app);
      await queueFromNormalActions(app);
      const backup = legacyBackup(structuredClone(app.result.current.state));
      expect(backup.decisions[REPO]?.decision).toBe("keep");
      await signIn(app, B);
      calls.length = 0;
      let current = app;
      if (source === "desktop snapshot") {
        const invoke = async (cmd: string) => {
          expect(cmd).toBe("restore_state_backup");
          pauseStaleSaves = true;
          disk = structuredClone(backup);
          return { revision: 2 };
        };
        expect(await restoreDesktopStateBackup("state-backup-1767225600000.json", invoke as TauriInvoke)).toMatchObject({ ok: true });
        current.unmount();
        current = await open();
        expect(current.result.current.githubToken).toBe(B);
      } else {
        let raw = JSON.stringify(backup);
        if (source === "recovery export") {
          recovery = backup;
          await act(async () => { await current.result.current.exportRecoveryBackup("fixture-recovery"); });
          raw = downloaded;
        }
        await act(async () => { expect(await current.result.current.importJsonConfig(raw)).toMatchObject({ ok: true }); });
      }
      expect(current.result.current.state.decisions[REPO]?.decision).toBe("keep");
      expect(current.result.current.syncKeepToGithub).toBe(false);
      expect(current.result.current.state.config).toMatchObject({ syncFollowToGithub: false, syncListsToGithub: false });
      enable(current);
      expect(pending(current)).toBe(0);
      await drain(current);
      await act(async () => { await current.result.current.retryDeadLetterSyncOps(); });
      expect(writeCalls()).toEqual([]);
    },
  );

  it.each([false, true])("does not restore disabled consent or executable legacy jobs on undo (account switched: %s)", async (changed) => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const backup = legacyBackup(structuredClone(app.result.current.state));
    await act(async () => { expect(await app.result.current.importJsonConfig(JSON.stringify(backup))).toMatchObject({ ok: true }); });
    await act(async () => { expect(await app.result.current.importJsonConfig(JSON.stringify(disk))).toMatchObject({ ok: true }); });
    if (changed) await signIn(app, B);
    act(() => app.result.current.updateConfig((config) => ({
      ...config, syncKeepToGithub: false, syncFollowToGithub: false, syncListsToGithub: false,
    })));
    act(() => { expect(app.result.current.restorePreImportSnapshot()).toBe(true); });
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(app.result.current.state.config).toMatchObject({ syncFollowToGithub: false, syncListsToGithub: false });
    await drain(app);
    expect(writeCalls()).toEqual([]);
  });

  it("invalidates a foreground queue at dispatch and ignores its late receipts", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const heldRepo = "fixture-owner/held";
    const heldLogin = "fixture-held";
    const release = holdRequest((call) => call.owner === "a" &&
      call.method === "PUT" && (call.path.endsWith(heldRepo) || call.path.endsWith(heldLogin)));
    await act(async () => {
      app.result.current.decide(heldRepo, "keep");
      app.result.current.addTastemaker(heldLogin);
    });
    await waitFor(() => expect(writeCalls()).toHaveLength(2));
    const unlocks: Array<() => void> = [];
    await Promise.all([`star:${REPO}`, `follow:${LOGIN}`].map((key) =>
      new Promise<void>((held) => {
        void navigator.locks.request(`${JOURNAL}:${key}`, () =>
          new Promise<void>((unlock) => { unlocks.push(unlock); held(); }));
      })));
    try {
      await act(async () => {
        app.result.current.decide(REPO, "keep");
        app.result.current.addTastemaker(LOGIN);
      });
      await signIn(app, B);
      enable(app);
      // B's target lock is independent of both waiting A jobs.
      await act(async () => { app.result.current.decide(REPO, "keep"); });
      await waitFor(() => expect(writeCalls()).toHaveLength(3));
    } finally {
      await act(async () => { unlocks.forEach((unlock) => unlock()); release(reply(204)); });
    }
    expect(signature().slice(2)).toEqual(expectedWrites("b").slice(0, 1));
    expect(app.result.current.starSyncStatus).toEqual({ [REPO]: "synced" });
    expect(app.result.current.followSyncStatus).toEqual({});
  });

  it("stops an old drain, does not replay its submitted item, and preserves a newer same-target entry", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await queueFromNormalActions(app);
    calls.length = 0;
    const release = holdRequest((call) => call.stage === "held-drain" &&
      call.method === "PUT" && call.path === `/user/starred/${REPO}`);
    failWrites = false;
    stage = "held-drain";
    let run: ReturnType<App["result"]["current"]["drainSyncQueueNow"]> | undefined;
    act(() => { run = app.result.current.drainSyncQueueNow(); });
    await waitFor(() => expect(signature()).toEqual(expectedWrites("a").slice(0, 1)));
    await signIn(app, B);
    enable(app);
    await drain(app);
    await signIn(app, A2);
    expect(pending(app)).toBe(2);
    stage = "new-intent";
    failWrites = true;
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    expect(writeCalls().map(({ stage }) => stage)).toEqual(["held-drain"]);
    await act(async () => { release(reply(204)); await run; });
    await waitFor(() => expect(pending(app)).toBe(3));
    expect(writeCalls().map(({ stage }) => stage)).toEqual(["held-drain", "new-intent"]);
    expect(pending(app)).toBe(3);
    await drain(app);
    expect(signature().slice(2)).toEqual([
      ...expectedWrites("a").slice(1), ...expectedWrites("a").slice(0, 1),
    ]);
  });

  it("skips an already submitted job after restart and can still drain unsent same-account jobs", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await queueFromNormalActions(app);
    calls.length = 0;
    const release = holdRequest((call) => call.stage === "before-reload" &&
      call.method === "PUT" && call.path === `/user/starred/${REPO}`);
    failWrites = false;
    stage = "before-reload";
    let run: ReturnType<App["result"]["current"]["drainSyncQueueNow"]> | undefined;
    act(() => { run = app.result.current.drainSyncQueueNow(); });
    await waitFor(() => expect(signature()).toEqual(expectedWrites("a").slice(0, 1)));
    disk = structuredClone(app.result.current.state);
    app.unmount();
    const reopened = await open();
    await waitFor(() => expect(pending(reopened)).toBe(2));
    expect(writeCalls()).toHaveLength(1);
    await drain(reopened);
    await act(async () => { release(reply(204)); await run; });
    expect(signature()).toEqual(expectedWrites("a"));
    expect(pending(reopened)).toBe(0);
  });

  it("stops unauthorized batches on credential revocation during a pre-write read", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    await queueFromNormalActions(app);
    disk = structuredClone(app.result.current.state);
    const second = await open();
    await waitFor(() => expect(second.result.current.syncKeepToGithub).toBe(true));
    calls.length = 0;
    intercept = (call) => call.method === "GET" && call.path === `/user/starred/${REPO}`
      ? Promise.resolve(reply(401)) : undefined;
    await drain(app);
    expect(writeCalls()).toEqual([]);
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(app.result.current.state.config).toMatchObject({ syncFollowToGithub: false, syncListsToGithub: false });
    intercept = () => undefined;
    calls.length = 0;
    await drain(second);
    expect(signature()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("keeps pending unstar and unfollow with the account that asked for them", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const star = `/user/starred/${REPO}`;
    const follow = `/user/following/${LOGIN}`;
    for (const owner of ["a", "b"]) {
      starred.add(`${owner}:${star}`);
      following.add(`${owner}:${follow}`);
    }
    await act(async () => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(writeCalls()).toHaveLength(1));
    failWrites = true;
    await act(async () => {
      await app.result.current.unstarFromGithub(REPO);
      app.result.current.removeTastemaker(LOGIN);
    });
    await waitFor(() => expect(pending(app)).toBe(2));
    calls.length = 0;
    await signIn(app, B);
    enable(app);
    await drain(app);
    expect(writeCalls()).toEqual([]);
    await signIn(app, A2);
    await drain(app);
    expect(signature()).toEqual([["a", "DELETE", star], ["a", "DELETE", follow]]);
    expect(starred.has(`b:${star}`)).toBe(true);
    expect(following.has(`b:${follow}`)).toBe(true);
  });

  it("reports a late unstar as aborted so callers cannot apply it to the next account", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const release = holdRequest((call) => call.method === "DELETE" && call.path === `/user/starred/${REPO}`);
    let removing: ReturnType<App["result"]["current"]["unstarFromGithub"]> | undefined;
    act(() => { removing = app.result.current.unstarFromGithub(REPO); });
    await waitFor(() => expect(writeCalls()).toHaveLength(1));
    await signIn(app, B);
    await act(async () => {
      release(reply(204));
      expect(await removing).toMatchObject({ code: "aborted" });
    });
    expect(app.result.current.starSyncStatus).toEqual({});
    expect(pending(app)).toBe(0);
  });

  it("drops a stale verified Lists plan after the local collection is deleted", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    let id: string | null = null;
    act(() => { id = app.result.current.createStarCollection(LIST); });
    failListQuery = true;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(pending(app)).toBe(1);
    act(() => app.result.current.deleteStarCollection(id!));
    expect(app.result.current.state.starCollections ?? []).toEqual([]);
    failListQuery = false;
    await drain(app);
    expect(pending(app)).toBe(0);
    expect(writeCalls()).toEqual([]);
  });

  it("does not create a deleted collection after the foreground Lists read resolves", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    let id: string | null = null;
    act(() => { id = app.result.current.createStarCollection(LIST); });
    const release = holdRequest((call) => call.operation === "readLists");
    let sync: ReturnType<App["result"]["current"]["syncGithubStarLists"]> | undefined;
    act(() => { sync = app.result.current.syncGithubStarLists(); });
    await waitFor(() => expect(calls.some(({ operation }) => operation === "readLists")).toBe(true));
    act(() => app.result.current.deleteStarCollection(id!));
    await act(async () => { release(reply(200, { data: { viewer: { lists: page } } })); await sync; });
    expect(signature()).toEqual([]);
    expect(pending(app)).toBe(0);
  });

  it("rechecks a foreground Lists mutation after waiting on a journal edit", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    failWrites = true;
    act(() => { app.result.current.addTastemaker(LOGIN); });
    await waitFor(() => expect(pending(app)).toBe(1));
    failWrites = false;
    calls.length = 0;
    let collection: string | null = null;
    act(() => { collection = app.result.current.createStarCollection(LIST); });
    expect(app.result.current.state.starCollections?.map(({ name }) => name)).toEqual([LIST]);
    const releaseRead = holdRequest(({ operation }) => operation === "readLists");
    let sync: ReturnType<App["result"]["current"]["syncGithubStarLists"]> | undefined;
    act(() => { sync = app.result.current.syncGithubStarLists(); });
    await waitFor(() => expect(calls.some(({ operation }) => operation === "readLists")).toBe(true));
    let releaseJournal = () => {};
    await new Promise<void>((locked) => {
      void navigator.locks.request("asterism:github-write-account:1", () => new Promise<void>((release) => {
        releaseJournal = release;
        locked();
      }));
    });
    try {
      act(() => { app.result.current.removeTastemaker(LOGIN); });
      await act(async () => { releaseRead(reply(200, { data: { viewer: { lists: page } } })); });
      expect(writeCalls()).toEqual([]);
      act(() => { app.result.current.deleteStarCollection(collection!); });
    } finally {
      await act(async () => { releaseJournal(); await sync; });
    }
    expect(writeCalls().filter(({ operation }) => operation)).toEqual([]);
    expect(app.result.current.state.starCollections ?? []).toEqual([]);
  });

  it("queues the effective merged Lists plan after a temporary mutation failure", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const remote = { id: "remote-list", name: "Remote fixture", isPrivate: true, items: page };
    intercept = ({ operation }) => operation === "readLists"
      ? Promise.resolve(reply(200, { data: { viewer: { lists: { ...page, nodes: [remote], totalCount: 1 } } } }))
      : undefined;
    act(() => { app.result.current.createStarCollection(LIST); });
    failWrites = true;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    await waitFor(() => expect(pending(app)).toBe(1));
    expect(app.result.current.state.starCollections?.map(({ name }) => name)).toEqual([LIST, remote.name]);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    expect(pending(app)).toBe(0);
  });

  it("keeps a merged queued Lists plan through another temporary failure", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST); });
    failListQuery = true;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    await waitFor(() => expect(pending(app)).toBe(1));
    const remote = { id: "remote-list", name: "Remote fixture", isPrivate: true, items: page };
    intercept = ({ operation }) => operation === "readLists"
      ? Promise.resolve(reply(200, { data: { viewer: { lists: { ...page, nodes: [remote], totalCount: 1 } } } }))
      : undefined;
    failWrites = true;
    await act(async () => { expect((await app.result.current.drainSyncQueueNow())?.stoppedByRateLimit).toBe(true); });
    expect(pending(app)).toBe(1);
    expect(app.result.current.state.starCollections?.map(({ name }) => name)).toEqual([LIST, remote.name]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    calls.length = 0;
    await drain(app);
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"]]);
    expect(pending(app)).toBe(0);
  });

  it("explains a rejected Lists permission rather than showing a successful or queued sync", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST); });
    intercept = ({ operation }) => operation === "readLists"
      ? Promise.resolve(reply(200, { errors: [{ type: "INSUFFICIENT_SCOPES", message: "Fixture scope refusal" }] }))
      : undefined;
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(false); });
    expect(app.result.current.state.config.syncListsToGithub).toBe(false);
    expect(app.result.current.toast?.text).toContain("user");
    expect(app.result.current.toast?.text).toContain("重新開啟");
    expect(pending(app)).toBe(0);
    expect(signature()).toEqual([]);
  });

  it("invalidates a second session's work when the shared credential changes", async () => {
    const first = await open();
    await signIn(first, A);
    enable(first);
    const other = await open();
    await waitFor(() => expect(other.result.current.syncKeepToGithub).toBe(true));
    const release = holdRequest((call) => call.method === "GET" && call.path === `/user/starred/${REPO}`);
    act(() => { first.result.current.decide(REPO, "keep"); });
    await waitFor(() => expect(calls.some((call) => call.path === `/user/starred/${REPO}`)).toBe(true));
    await signIn(other, B);
    await act(async () => { release(reply(404)); });
    expect(writeCalls()).toEqual([]);
  });

  it("stops on a disabled switch during Lists preflight and reauthenticates its mutations on explicit retry", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    act(() => { app.result.current.createStarCollection(LIST, { repoFullNames: [REPO] }); });
    const release = holdRequest((call) => call.operation === "readLists");
    let sync: ReturnType<App["result"]["current"]["syncGithubStarLists"]> | undefined;
    act(() => { sync = app.result.current.syncGithubStarLists(); });
    await waitFor(() => expect(calls.some((call) => call.operation === "readLists")).toBe(true));
    act(() => app.result.current.updateConfig((config) => ({ ...config, syncListsToGithub: false })));
    await act(async () => { release(reply(200, { data: { viewer: { lists: page } } })); await sync; });
    expect(writeCalls()).toEqual([]);
    await drain(app);
    expect(writeCalls()).toEqual([]);
    intercept = () => undefined;
    enable(app);
    await act(async () => { expect((await app.result.current.syncGithubStarLists()).ok).toBe(true); });
    expect(signature()).toEqual([["a", "POST", "/graphql createUserList"], ["a", "POST", "/graphql updateUserListsForItem"]]);
  });

  it("requires explicit consent and does not fall back to the injected account for writes", async () => {
    injected = B;
    const app = await open();
    await signIn(app, A);
    enable(app);
    await queueFromNormalActions(app);
    calls.length = 0;
    await act(async () => { await app.result.current.githubDeviceLogin.disconnect(); });
    enable(app);
    await drain(app);
    await act(async () => { app.result.current.decide("fixture-owner/local", "keep"); });
    expect(writeCalls()).toEqual([]);
    expect(app.result.current.state.decisions["fixture-owner/local"]?.decision).toBe("keep");
    expect(app.result.current.syncKeepToGithub).toBe(false);
  });

  it("stops local-only when a manual credential cannot prove an account id", async () => {
    const app = await open();
    identityStatus = 403;
    await act(async () => { await app.result.current.setGithubToken(B); });
    enable(app);
    await act(async () => { app.result.current.decide(REPO, "keep"); });
    expect(app.result.current.state.decisions[REPO]?.decision).toBe("keep");
    expect(writeCalls()).toEqual([]);
  });

  it("keeps Following imports and Lists pull-only, including a failed Lists read", async () => {
    const app = await open();
    await signIn(app, A);
    enable(app);
    const bridge = getColdStartBridge()!;
    await act(async () => { expect(await bridge.previewFollowing("fixture-source")).toMatchObject({ logins: [LOGIN] }); });
    await act(async () => { expect(await bridge.commitFollowing()).toMatchObject({ ok: true, added: 1 }); });
    expect(app.result.current.state.config.tastemakers.some(({ login }) => login === LOGIN)).toBe(true);
    act(() => { app.result.current.createStarCollection(LIST); });
    await act(async () => { expect((await app.result.current.syncGithubStarLists({ mode: "pull_only" })).ok).toBe(true); });
    failListQuery = true;
    await act(async () => { expect((await app.result.current.syncGithubStarLists({ mode: "pull_only" })).ok).toBe(false); });
    expect(calls.filter(({ operation }) => operation === "readLists")).toHaveLength(2);
    expect(pending(app)).toBe(0);
    await drain(app);
    expect(writeCalls()).toEqual([]);
  });
});
