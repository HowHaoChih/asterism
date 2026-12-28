// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIST_SYNC_FILENAME,
  buildGistSyncPayload,
  discoverPrivateSyncGists,
  githubDeviceScopes,
  pollGitHubDeviceToken,
  requestGitHubDeviceCode,
  type AsterismState,
  type HttpRequest,
  type HttpResponse,
} from "@asterism/core";
import { BrowserSecretPort, SECRET_PREFIX } from "../src/adapters/browser";
import { TauriHttpPort, TauriSecretPort, type TauriInvoke } from "../src/adapters/tauri";
import { createGithubCredentialStore } from "../src/store/githubCredentialStore";
import { GIST_CREATE_PENDING_KEY } from "../src/store/gistCreateRecovery";
import { createGist, previewGist, syncGist } from "../src/store/gistStudio";
import { discoverSyncGists } from "../src/store/gistStudioAccess";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";

const API = "https://api.github.com";
const GISTS = API + "/gists";
const LIST = GISTS + "?per_page=100";
const GIST = "abc123def456";
const OTHER_GIST = "cde234f01234";
const OAUTH_A = "gho_fixture_acct_a000000";
const OAUTH_B = "gho_fixture_acct_b000000";
const PAT = "ghp_fixture_local000000";
const ENV = "ghp_fixture_injected000";
const haveBoth = new Set([OAUTH_A, OAUTH_B, PAT, ENV]);

let storedState: AsterismState;
let nativeToken: string;
let hasEnv: boolean;
let deniedRead: boolean;
let override: (req: HttpRequest, token: string) => HttpResponse | Promise<HttpResponse> | undefined;
let holdNativeWrite: ((value: string) => Promise<void>) | undefined;
const requests: Array<{ req: HttpRequest; token: string }> = [];
const reply = (status: number, body: unknown = {}, headers: HttpResponse["headers"] = {}): HttpResponse =>
  ({ status, headers, text: JSON.stringify(body) });
const row = (id = GIST) => ({
  id, public: false, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(buildGistSyncPayload({}, { now: "2026-01-02T00:00:00.000Z" })) } },
});
const continuation = { Link: '<https://external.invalid/please-continue>; rel="next"' };

async function fakeIpc(cmd: string, args: Record<string, unknown> = {}) {
  if (cmd === "secret_get") {
    if (args.key !== "github_token") return "";
    if (deniedRead) throw new Error("Mock keystore unavailable.");
    return nativeToken;
  }
  if (cmd === "secret_set") {
    if (args.key === "github_token") {
      await holdNativeWrite?.(String(args.value));
      nativeToken = String(args.value);
    }
    return;
  }
  if (cmd !== "desktop_http_request") return null;
  const req = args.req as HttpRequest;
  const explicit = new Headers(req.headers).get("authorization");
  const token = explicit?.replace(/^Bearer /, "") ?? (req.auth?.kind === "github" && hasEnv ? ENV : "");
  requests.push({ req, token });
  const custom = override(req, token);
  if (custom) return custom;
  if (req.url === "https://github.com/login/device/code") {
    return reply(200, {
      device_code: "fixture_device_code", user_code: "ABCD-1234",
      verification_uri: "https://github.com/login/device", expires_in: 60, interval: 1,
    });
  }
  if (req.url === "https://github.com/login/oauth/access_token") {
    return reply(200, { access_token: OAUTH_A, token_type: "bearer", scope: "gist,read:user" });
  }
  if (req.url === API + "/user") {
    return haveBoth.has(token) ? reply(200, { login: token === OAUTH_B ? "account-b" : "account-a" }) : reply(401);
  }
  if (req.url.startsWith(GISTS)) {
    if (!haveBoth.has(token)) return reply(401);
    if (req.url === LIST) return reply(200, []);
    if (req.method === "POST") return reply(201, row());
    return reply(200, row(req.url.split("/").at(-1)));
  }
  return reply(200, []);
}

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    mode: "mobile-native",
    secrets: new TauriSecretPort(fakeIpc as TauriInvoke, new BrowserSecretPort(), () => false),
    http: new TauriHttpPort(fakeIpc as TauriInvoke),
    storage: {
      loadState: async () => storedState,
      saveState: async (state: AsterismState) => { storedState = state; },
      getCache: async () => null,
      setCache: async () => undefined,
    },
    bootstrap: async () => ({
      checked: true, available: true, hasGithubToken: hasEnv, detectedEnvVars: [], ollamaModels: [], followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const open = async () => {
  const app = renderHook(useAsterism);
  await waitFor(() => expect(app.result.current.hydrated).toBe(true));
  return app;
};
type App = Awaited<ReturnType<typeof open>>;
const gistCalls = () => requests.filter(({ req }) => req.url.startsWith(GISTS));
const posts = () => gistCalls().filter(({ req }) => req.method === "POST");
const deferredResponse = () => {
  let release!: (response: HttpResponse) => void;
  const response = new Promise<HttpResponse>((resolve) => { release = resolve; });
  return { response, release };
};
const signIn = async (app: App, token: string) =>
  act(async () => { await app.result.current.githubDeviceLogin.connect(token, new AbortController().signal); });

beforeEach(() => {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  storedState = { ...base, config: { ...base.config, mode: "live", me: "account-a" } };
  nativeToken = PAT;
  hasEnv = true;
  deniedRead = false;
  holdNativeWrite = undefined;
  override = () => undefined;
  requests.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("GitHub device login and Gist transport", () => {
  it("keeps OAuth endpoints unauthenticated and uses the saved OAuth token for list, create and preview after restart", async () => {
    const app = await open();
    expect(app.result.current.githubToken).toBe(PAT);
    const device = app.result.current.githubDeviceLogin;
    const clientId = "fixture-client";
    const fetchImpl = device.nativeFetch;
    const code = await requestGitHubDeviceCode({ clientId, fetchImpl });
    vi.useFakeTimers();
    const pending = pollGitHubDeviceToken({ clientId, fetchImpl, ...code });
    await vi.advanceTimersByTimeAsync(code.intervalSeconds * 1000);
    const token = await pending;
    vi.useRealTimers();
    expect(token.scope.split(",")).toContain("gist");
    expect(new URLSearchParams(requests[0].req.body).get("scope")?.split(" ")).toEqual(githubDeviceScopes());
    for (const { req, token: sent } of requests.filter(({ req }) => req.url.startsWith("https://github.com/login/"))) {
      expect(sent).toBe("");
      expect(req.auth).toBeUndefined();
      expect(new Headers(req.headers).has("authorization")).toBe(false);
    }

    await signIn(app, token.accessToken);
    expect(nativeToken).toBe(OAUTH_A);
    expect(app.result.current.state.config.me).toBe("account-a");
    await expect(device.discoverSyncGists?.(token.accessToken)).resolves.toEqual([]);
    expect(gistCalls()[0]).toMatchObject({ req: { method: "GET", url: LIST }, token: OAUTH_A });
    app.unmount();

    const reopened = await open();
    expect(reopened.result.current.githubToken).toBe(OAUTH_A);
    await act(async () => { expect(await createGist()).toMatchObject({ ok: true, gistId: GIST }); });
    expect(await previewGist(GIST)).toHaveProperty("gistId", GIST);
    for (const { req, token: sent } of gistCalls()) {
      expect(req.auth).toBeUndefined();
      expect(sent).toBe(OAUTH_A);
      expect(req.body ?? "").not.toContain(OAUTH_A);
    }
    await expect(new BrowserSecretPort().getSecret("github_token")).resolves.toBe("");
  });

  it("allows native injection for both lookup and create, and fences unavailable credentials", async () => {
    nativeToken = "";
    const app = await open();
    expect((await discoverSyncGists()).gists).toEqual([]);
    await act(async () => { expect(await createGist()).toMatchObject({ ok: true, gistId: GIST }); });
    expect(gistCalls().map(({ req, token }) => [req.method, req.auth?.kind, token])).toEqual([
      ["GET", "github", ENV], ["POST", "github", ENV],
    ]);
    app.unmount();

    for (const failedRead of [false, true]) {
      hasEnv = failedRead;
      deniedRead = failedRead;
      const reopened = await open();
      expect(reopened.result.current.githubToken).toBe("");
      await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.unauthorized" });
      await expect(createGist()).resolves.toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
      expect(gistCalls()).toHaveLength(2);
      reopened.unmount();
    }
  });

  it("does not replace a rejected explicit token with env auth or retry a create after re-login", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req, token) => req.url.startsWith(GISTS) && token === OAUTH_A ? reply(401) : undefined;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.unauthorized", status: 401 });
    await act(async () => { expect(await createGist()).toEqual({ ok: false, code: "gist_sync.unauthorized" }); });
    expect(gistCalls().map(({ req, token }) => [req.method, token])).toEqual([["GET", OAUTH_A], ["POST", OAUTH_A]]);
    expect(app.result.current.state.config.gistSync?.gistId).toBeUndefined();

    await signIn(app, OAUTH_B);
    expect(gistCalls()).toHaveLength(2);
    await expect(discoverSyncGists()).resolves.toHaveProperty("gists", []);
    await act(async () => { expect(await createGist()).toMatchObject({ ok: true, gistId: GIST }); });
    expect(await previewGist(GIST)).toHaveProperty("gistId", GIST);
    expect(gistCalls().slice(2).map(({ token }) => token)).toEqual([OAUTH_B, OAUTH_B, OAUTH_B]);
  });

  it.each([
    [403, {}, "gist_sync.missing_scope"],
    [403, { "X-RateLimit-Remaining": "0" }, "gist_sync.rate_limit"],
    [429, {}, "gist_sync.rate_limit"],
    [null, {}, "gist_sync.network_error"],
  ] as const)("propagates status %s to lookup and create without falling back", async (status, headers, error) => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => {
      if (!req.url.startsWith(GISTS)) return undefined;
      if (status === null) throw new Error("Offline: transport echoed " + OAUTH_A);
      return reply(status, {}, headers);
    };
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: error });
    const writeCode = status === null ? "gist_sync.create_unknown" : error;
    await act(async () => { expect(await createGist()).toEqual({ ok: false, code: writeCode }); });
    expect(gistCalls().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_A]);
    expect(JSON.stringify(app.result.current.state)).not.toContain(OAUTH_A);
  });

  it("finds a second-page match with the same identity and discards partial scans", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => {
      if (req.url === LIST) return reply(200, [{ ...row(), public: true }], continuation);
      if (req.url === LIST + "&page=2") return reply(200, [row(OTHER_GIST)]);
    };
    const result = await discoverSyncGists();
    expect(result.gists.map(({ id }) => id)).toEqual([OTHER_GIST]);
    expect(gistCalls().map(({ req, token }) => [req.url, token])).toEqual([
      [LIST, OAUTH_A], [LIST + "&page=2", OAUTH_A],
    ]);

    override = (req) => {
      if (req.url === LIST) return reply(200, [row()], continuation);
      if (req.url === LIST + "&page=2") return reply(429);
    };
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });

    override = (req) => req.url.startsWith(LIST) ? reply(200, [], continuation) : undefined;
    requests.length = 0;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.invalid_payload", message: expect.stringContaining("page limit") });
    expect(gistCalls()).toHaveLength(10);
    expect(app.result.current.state.config.gistSync?.gistId).toBeUndefined();
  });

  it("distinguishes an empty result from a confirmed missing OAuth scope", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => req.url === LIST ? reply(200, [], { "X-OAuth-Scopes": "read:user" }) : undefined;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.missing_scope" });
    await expect(discoverPrivateSyncGists({ token: "" })).rejects.toMatchObject({ code: "gist_sync.unauthorized" });
  });

  it("does not apply expired responses, previews, choices or captured actions after switching accounts", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    const oldPush = app.result.current.pushGistSync;
    override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : undefined;
    const oldChoices = await discoverSyncGists();
    const oldPreview = await previewGist(GIST);
    if (!("gistId" in oldPreview)) throw new Error("Fixture preview did not load.");
    let release!: (response: HttpResponse) => void;
    override = (req) => req.method === "POST" ? new Promise<HttpResponse>((resolve) => { release = resolve; }) : undefined;

    let stale!: ReturnType<typeof createGist>;
    act(() => { stale = createGist(); });
    await waitFor(() => expect(release).toBeDefined());
    await signIn(app, OAUTH_B);
    await act(async () => {
      release(reply(201, row()));
      expect(await stale).toEqual({ ok: false, code: "gist_sync.superseded" });
      expect(await oldPush()).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    });
    expect(oldChoices.select(OTHER_GIST)).toBe(false);
    expect(await syncGist({ preview: oldPreview, mode: "pull", acknowledged: true })).toEqual({
      ok: false, code: "gist_sync.superseded",
    });
    expect(gistCalls().filter(({ req }) => req.method === "POST")).toHaveLength(1);
    expect(app.result.current.state.config.gistSync?.gistId).toBeUndefined();
  });

  it("serializes native writes so a superseded verification or Keystore write cannot win", async () => {
    const app = await open();
    let releaseVerification!: (response: HttpResponse) => void;
    override = (req, token) => req.url === API + "/user" && token === OAUTH_A
      ? new Promise<HttpResponse>((resolve) => { releaseVerification = resolve; })
      : undefined;
    const canceledVerification = app.result.current.githubDeviceLogin
      .connect(OAUTH_A, new AbortController().signal).catch((err: Error) => err.message);
    await waitFor(() => expect(releaseVerification).toBeDefined());
    await signIn(app, OAUTH_B);
    releaseVerification(reply(200, { login: "account-a" }));
    expect(await canceledVerification).toMatch(/superseded/);
    expect(nativeToken).toBe(OAUTH_B);

    override = () => undefined;
    let releaseWrite!: () => void;
    holdNativeWrite = async (value) => {
      if (value === OAUTH_A) await new Promise<void>((resolve) => { releaseWrite = resolve; });
    };
    const canceledWrite = app.result.current.githubDeviceLogin
      .connect(OAUTH_A, new AbortController().signal).catch((err: Error) => err.message);
    await waitFor(() => expect(releaseWrite).toBeDefined());
    await act(async () => {
      const disconnect = app.result.current.githubDeviceLogin.disconnect();
      releaseWrite();
      await disconnect;
    });
    expect(await canceledWrite).toMatch(/superseded/);
    expect(nativeToken).toBe("");
    expect(app.result.current.githubToken).toBe("");
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.unauthorized" });
    expect(gistCalls()).toEqual([]);
  });

  it("unlinks the previous account and discovers with the new account while React is batching", async () => {
    nativeToken = OAUTH_A;
    storedState.config.gistSync = { gistId: GIST, writeVerified: true };
    storedState.config.autoGistSync = true;
    const app = await open();
    await signIn(app, OAUTH_A);
    expect(app.result.current.state.config.gistSync).toMatchObject({
      gistId: GIST, writeVerified: false, reviewRequired: true,
    });
    await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
    expect(gistCalls()).toHaveLength(0);
    act(() => app.result.current.updateConfig((config) => ({ ...config, me: "account-b" })));
    const device = app.result.current.githubDeviceLogin;
    override = (req, token) => req.url === LIST && token === OAUTH_B ? reply(200, [row(OTHER_GIST)]) : undefined;
    await act(async () => {
      await device.connect(OAUTH_B, new AbortController().signal);
      expect(await device.discoverSyncGists?.(OAUTH_B)).toMatchObject([{ id: OTHER_GIST }]);
    });
    expect(app.result.current.state.config).toMatchObject({
      me: "account-b", gistSync: { gistId: OTHER_GIST }, autoGistSync: false,
    });
    expect(gistCalls().map(({ req, token }) => [req.method, token])).toEqual([["GET", OAUTH_B]]);
  });

  it("keeps the previous credential if Android cannot read back the replacement", async () => {
    const app = await open();
    holdNativeWrite = async (value) => { deniedRead = value === OAUTH_A; };
    await expect(app.result.current.githubDeviceLogin.connect(OAUTH_A, new AbortController().signal))
      .rejects.toThrow("Credential storage failed.");
    expect(nativeToken).toBe(PAT);
    expect(app.result.current.githubToken).toBe(PAT);
    expect(gistCalls()).toEqual([]);
  });

  it.each(["GET", "PATCH"])("discards a late %s after a same-account relink", async (method) => {
    storedState.config.gistSync = { gistId: GIST, writeVerified: true, etag: '"old"' };
    storedState.config.autoGistSync = true;
    const app = await open();
    let release!: () => void;
    override = (req) => req.url === GISTS + "/" + GIST && req.method === method
      ? new Promise<HttpResponse>((resolve) => { release = () => resolve(reply(200, row())); })
      : undefined;
    let old!: ReturnType<App["result"]["current"]["pushGistSync"]>;
    act(() => { old = app.result.current.pushGistSync(); });
    await waitFor(() => expect(release).toBeDefined());
    act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: { ...cfg.gistSync, gistId: OTHER_GIST } })));
    await act(async () => {
      release();
      expect(await old).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    });
    expect(app.result.current.state.config.gistSync).toEqual({
      gistId: OTHER_GIST, writeVerified: false, reviewRequired: true, etag: undefined,
    });
    expect(app.result.current.state.config.autoGistSync).toBe(false);
    expect(gistCalls().filter(({ req }) => req.method === "PATCH")).toHaveLength(method === "PATCH" ? 1 : 0);
    await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
  });

  it("retires restored legacy Gist jobs and preserves unrelated queued operations", async () => {
    storedState.config.gistSync = { gistId: GIST, writeVerified: true };
    storedState.config.autoGistSync = true;
    const enqueuedAt = new Date().toISOString();
    storedState.syncQueue = { updatedAt: enqueuedAt, items: [
      { id: "old-gist", kind: "push_gist", target: "global", attempts: 0, enqueuedAt, status: "pending" },
      { id: "other-op", kind: "star_repo", target: "owner/repo", attempts: 0, enqueuedAt, status: "pending" },
    ] };
    const app = await open();
    expect(app.result.current.state.syncQueue?.items.map((item) => item.id)).toEqual(["other-op"]);
    expect(app.result.current.state.config.gistSync?.reviewRequired).toBe(true);
    expect(app.result.current.state.config.autoGistSync).toBe(false);
    await act(async () => { await app.result.current.drainSyncQueueNow(); });
    expect(gistCalls()).toEqual([]);
    expect(requests).toContainEqual(expect.objectContaining({
      req: expect.objectContaining({ method: "PUT", url: API + "/user/starred/owner/repo" }),
    }));
  });

  it("retires write authorization and cached candidates when the current token is revoked", async () => {
    storedState.config.gistSync = { gistId: GIST, writeVerified: true, etag: '"verified"' };
    storedState.config.autoGistSync = true;
    const app = await open();
    override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : reply(401);
    const candidates = await discoverSyncGists();
    await act(async () => {
      expect(await previewGist(GIST)).toEqual({ ok: false, code: "gist_sync.unauthorized" });
    });
    expect(candidates.select(OTHER_GIST)).toBe(false);
    expect(app.result.current.state.config.gistSync).toMatchObject({
      gistId: GIST, writeVerified: false, reviewRequired: true, etag: undefined,
    });
    expect(app.result.current.state.config.autoGistSync).toBe(false);
    await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET", "GET"]);
  });

  it("searches after a lost POST response and links the existing result without another upload", async () => {
    const app = await open();
    override = (req) => {
      if (req.method === "POST" && req.url === GISTS) throw new Error("connection lost after server commit");
    };
    await act(async () => {
      expect(await createGist()).toEqual({ ok: false, code: "gist_sync.create_unknown" });
    });
    app.unmount();
    const reopened = await open();
    await expect(createGist()).resolves.toEqual({ ok: false, code: "gist_sync.create_unknown" });
    override = (req) => req.url === LIST ? reply(200, [row()]) : undefined;
    const scan = await discoverSyncGists();
    expect(scan.gists.map(({ id }) => id)).toEqual([GIST]);
    act(() => expect(scan.select(GIST)).toBe(true));
    await expect(reopened.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
    const preview = await previewGist(GIST);
    if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
    expect(gistCalls().filter(({ req }) => req.method === "POST" || req.method === "PATCH"))
      .toHaveLength(1);
    await act(async () => {
      expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["POST", "GET", "GET", "GET", "PATCH"]);
  });

  it("requires both a successful empty search and a separate explicit action before retrying creation", async () => {
    await open();
    override = (req) => req.method === "POST" ? reply(500) : req.url === LIST ? reply(429) : undefined;
    await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.create_unknown" }); });
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    override = () => undefined;
    expect((await discoverSyncGists()).gists).toEqual([]);
    expect(gistCalls().filter(({ req }) => req.method === "POST")).toHaveLength(1);
    await act(async () => { expect(await createGist()).toMatchObject({ ok: true, gistId: GIST }); });
    expect(gistCalls().filter(({ req }) => req.method === "POST")).toHaveLength(2);
  });

  it("does not let an earlier empty list authorize a retry after the POST response was lost", async () => {
    await open();
    const oldList = deferredResponse();
    const lostPost = deferredResponse();
    override = (req) => req.url === LIST ? oldList.response : req.method === "POST" ? lostPost.response : undefined;
    const oldSearch = discoverSyncGists();
    await waitFor(() => expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET"]));
    let first!: ReturnType<typeof createGist>;
    act(() => { first = createGist(); });
    await waitFor(() => expect(posts()).toHaveLength(1));
    const pending = localStorage.getItem(GIST_CREATE_PENDING_KEY);
    expect(pending).toMatch(/^pending:[a-f0-9-]+$/);
    await act(async () => {
      lostPost.release(reply(500));
      expect(await first).toMatchObject({ code: "gist_sync.create_unknown" });
    });
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBe(pending?.replace("pending:", "unknown:"));
    oldList.release(reply(200, []));
    expect((await oldSearch).gists).toEqual([]);
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(1);

    const newPost = deferredResponse();
    override = (req) => req.method === "POST" ? newPost.response : undefined;
    await discoverSyncGists();
    expect(posts()).toHaveLength(1);
    let second!: ReturnType<typeof createGist>;
    act(() => { second = createGist(); });
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).not.toBe(pending);
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.busy" });
    await act(async () => {
      newPost.release(reply(201, row()));
      expect(await second).toMatchObject({ ok: true });
    });
    expect(posts()).toHaveLength(2);
  });

  it("rejects a late empty list from a previous attempt and a partial paginated search", async () => {
    await open();
    const oldList = deferredResponse();
    override = (req) => req.method === "POST" ? reply(500) : req.url === LIST ? oldList.response : undefined;
    await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.create_unknown" }); });
    const previous = localStorage.getItem(GIST_CREATE_PENDING_KEY);
    const delayed = discoverSyncGists();
    await waitFor(() => expect(gistCalls().map(({ req }) => req.method)).toEqual(["POST", "GET"]));
    override = (req) => req.method === "POST" ? reply(500) : undefined;
    expect((await discoverSyncGists()).gists).toEqual([]);
    await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.create_unknown" }); });
    expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).not.toBe(previous);
    oldList.release(reply(200, []));
    await delayed;
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });

    override = (req) => req.url === LIST ? reply(200, [], continuation)
      : req.url === LIST + "&page=2" ? reply(403, {}, { "x-ratelimit-remaining": "0" }) : undefined;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(2);
  });

  it.each(["switch", "restart", "legacy"] as const)("an empty search cannot reauthorize an unbound attempt after %s", async (transition) => {
    let app = await open();
    if (transition === "legacy") {
      localStorage.setItem(GIST_CREATE_PENDING_KEY, "pending");
    } else {
      await signIn(app, OAUTH_A);
      override = (req) => req.method === "POST" ? reply(500) : undefined;
      await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.create_unknown" }); });
      expect((await discoverSyncGists()).gists).toEqual([]);
      if (transition === "switch") await signIn(app, OAUTH_B);
      else {
        app.unmount();
        app = await open();
      }
      override = () => undefined;
    }
    expect((await discoverSyncGists()).gists).toEqual([]);
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(transition === "legacy" ? 0 : 1);
  });

  it("revokes current list authorization in both entries and stops an accepted preview from writing", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => req.url === LIST ? reply(200, [row(GIST), row(OTHER_GIST)]) : undefined;
    const device = app.result.current.githubDeviceLogin;
    expect(await device.discoverSyncGists?.(OAUTH_A)).toHaveLength(2);
    const manual = await discoverSyncGists();
    const preview = await previewGist(GIST);
    if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
    override = (req) => req.url === LIST ? reply(401) : undefined;
    await act(async () => {
      await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.unauthorized", status: 401 });
    });
    expect(device.canSelectSyncGist?.()).toBe(false);
    expect(device.selectSyncGist?.(GIST)).toBe(false);
    expect(manual.isCurrent()).toBe(false);
    expect(manual.select(GIST)).toBe(false);
    expect(app.result.current.state.config.gistSync).toBeUndefined();
    await expect(syncGist({ preview, mode: "push", acknowledged: true })).resolves.toMatchObject({ code: "gist_sync.superseded" });
    expect(gistCalls().every(({ req }) => req.method === "GET")).toBe(true);
  });

  it("keeps a verified link on a rate limit and drops permission on a real list 401", async () => {
    storedState.config.gistSync = { gistId: GIST, writeVerified: true, etag: '"verified"' };
    storedState.config.autoGistSync = true;
    const app = await open();
    const gate = deferredResponse();
    override = (req) => req.url === LIST ? reply(403, {}, { "x-ratelimit-remaining": "0" }) : gate.response;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
    expect(app.result.current.state.config.gistSync?.writeVerified).toBe(true);
    expect(app.result.current.state.config.autoGistSync).toBe(true);

    let old!: ReturnType<App["result"]["current"]["pushGistSync"]>;
    act(() => { old = app.result.current.pushGistSync(); });
    await waitFor(() => expect(gistCalls()).toHaveLength(2));
    const refusedLookup = deferredResponse();
    override = (req) => req.url === LIST ? refusedLookup.response : undefined;
    const listing = discoverSyncGists().catch((error) => error);
    await waitFor(() => expect(gistCalls()).toHaveLength(3));
    act(() => app.result.current.updateConfig((cfg) => ({
      ...cfg, gistSync: { ...cfg.gistSync, etag: '"new-validator"' },
    })));
    await act(async () => {
      refusedLookup.release(reply(401));
      expect(await listing).toMatchObject({ status: 401 });
      gate.release(reply(200, row()));
      expect(await old).toMatchObject({ code: "gist_sync.superseded" });
    });
    expect(app.result.current.state.config.gistSync).toMatchObject({
      gistId: GIST, writeVerified: false, etag: undefined, reviewRequired: true,
    });
    expect(app.result.current.state.config.autoGistSync).toBe(false);
    expect(gistCalls().every(({ req }) => req.method === "GET")).toBe(true);
  });

  it.each(["account", "link"])("a late list 401 cannot revoke the new %s", async (changed) => {
    const app = await open();
    await signIn(app, OAUTH_A);
    const gate = deferredResponse();
    override = (req) => req.url === LIST ? gate.response : undefined;
    const stale = discoverSyncGists().catch((err) => err);
    await waitFor(() => expect(gistCalls()).toHaveLength(1));
    override = () => undefined;
    if (changed === "account") {
      await signIn(app, OAUTH_B);
      await act(async () => { expect(await createGist()).toMatchObject({ ok: true }); });
    } else {
      act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: { gistId: OTHER_GIST } })));
      const preview = await previewGist(OTHER_GIST);
      if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
      await act(async () => {
        expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
      });
    }
    act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, autoGistSync: true })));
    const before = app.result.current.state.config.gistSync;
    const count = gistCalls().length;
    await act(async () => {
      gate.release(reply(401));
      expect(await stale).toMatchObject({ code: "gist_sync.superseded" });
    });
    expect(app.result.current.state.config.gistSync).toBe(before);
    expect(app.result.current.state.config.gistSync?.writeVerified).toBe(true);
    expect(app.result.current.state.config.autoGistSync).toBe(true);
    expect(gistCalls()).toHaveLength(count);
  });

  it("discards a lone device-login match when another link is selected during lookup", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    const gate = deferredResponse();
    override = (req) => req.url === LIST ? gate.response : undefined;
    const device = app.result.current.githubDeviceLogin;
    const lookup = device.discoverSyncGists?.(OAUTH_A).catch((error) => error);
    await waitFor(() => expect(gistCalls()).toHaveLength(1));
    act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: { gistId: OTHER_GIST } })));
    gate.release(reply(200, [row(GIST)]));
    expect(await lookup).toMatchObject({ code: "gist_sync.superseded" });
    expect(app.result.current.state.config.gistSync?.gistId).toBe(OTHER_GIST);
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET"]);
  });

  it("keeps browser OAuth in memory and blocks injected auth on reload", async () => {
    const browser = new BrowserSecretPort();
    await browser.setSecret("github_token", PAT);
    const credentials = createGithubCredentialStore(browser);
    const commit = vi.fn();
    await credentials.save(OAUTH_A, "device", () => {}, commit);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(SECRET_PREFIX + "github_token")).toBeNull();
    expect(Object.values(localStorage).join(" ")).not.toContain(OAUTH_A);
    expect(await createGithubCredentialStore(browser).load()).toBeNull();
  });
});
