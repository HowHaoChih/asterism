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
import { GIST_CREATE_PENDING_KEY, getGistCreateAttempt, getGistCreateStatus } from "../src/store/gistCreateRecovery";
import { createGist, previewGist, syncGist, syncGistAutomatically } from "../src/store/gistStudio";
import { discoverSyncGists, getGistAuthorizationRevision, getGistStudioAccess } from "../src/store/gistStudioAccess";
import { gistAutoPending, rememberGistAutoPending } from "../src/store/gistAutoStatus";
import { noteGistPending, readGistSyncJournal } from "../src/store/gistSyncJournal";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";

const API = "https://api.github.com";
const GISTS = API + "/gists";
const LIST = GISTS + "?per_page=100";
const GIST = "abc123def456";
const OTHER_GIST = "cde234f01234";
const OAUTH_A = "gho_fixture_acct_a000000";
const OAUTH_B = "gho_fixture_acct_b000000";
/** Another sign-in of the first account. */
const OAUTH_A2 = "gho_fixture_acct_a111111";
const PAT = "ghp_fixture_local000000";
const ENV = "ghp_fixture_injected000";
const haveBoth = new Set([OAUTH_A, OAUTH_A2, OAUTH_B, PAT, ENV]);

let storedState: AsterismState;
let nativeToken: string;
let hasEnv: boolean;
let deniedRead: boolean;
let override: (req: HttpRequest, token: string) => HttpResponse | Promise<HttpResponse> | undefined;
let holdNativeWrite: ((value: string) => Promise<void>) | undefined;
const requests: Array<{ req: HttpRequest; token: string }> = [];
const reply = (status: number, body: unknown = {}, headers: HttpResponse["headers"] = {}): HttpResponse =>
  ({ status, headers, text: JSON.stringify(body) });
const row = (id = GIST, ownerId = 11) => ({
  id, owner: { id: ownerId }, public: false, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(buildGistSyncPayload({}, { now: "2026-01-02T00:00:00.000Z" })) } },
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
    return haveBoth.has(token) ? reply(200, token === OAUTH_B ? { login: "account-b", id: 22 } : { login: "account-a", id: 11 }) : reply(401);
  }
  if (req.url.startsWith(GISTS)) {
    if (!haveBoth.has(token)) return reply(401);
    if (req.url === LIST) return reply(200, []);
    const ownerId = token === OAUTH_B ? 22 : 11;
    if (req.method === "POST") return reply(201, row(GIST, ownerId));
    return reply(200, row(req.url.split("/").at(-1), ownerId));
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
/** What this device keeps about an unclear creation of account 11 (a) or 22 (b). */
const attempt = (account: 11 | 22) => localStorage.getItem(`${GIST_CREATE_PENDING_KEY}:${account}`);
/** The reader's yes to repeat exactly this attempt. */
const yes = (account: 11 | 22 = 11) => attempt(account)?.split(":")[1];
const creation = () => getGistCreateStatus(getGistStudioAccess()?.credentialSignal);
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
    const deviceCode = requests.find(({ req }) => req.url === "https://github.com/login/device/code");
    expect(new URLSearchParams(deviceCode?.req.body).get("scope")?.split(" ")).toEqual(githubDeviceScopes());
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
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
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
    override = (req, token) => req.url === LIST && token === OAUTH_B ? reply(200, [row(OTHER_GIST, 22)]) : undefined;
    await act(async () => {
      await device.connect(OAUTH_B, new AbortController().signal);
      expect(await device.discoverSyncGists?.(OAUTH_B)).toMatchObject([{ id: OTHER_GIST }]);
    });
    expect(app.result.current.state.config).toMatchObject({
      me: "account-b", gistSync: { gistId: OTHER_GIST }, autoGistSync: false,
    });
    expect(gistCalls().map(({ req, token }) => [req.method, token])).toEqual([["GET", OAUTH_B]]);
  });

  it("fences both write authorities before persisting a manual credential for a different numeric owner", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
    const app = await open();
    const target = API + "/user/starred/owner/repo";
    const writeRevision = "asterism:github-write-credential-revision";
    const gistRevision = "asterism:gist-credential-changed";
    override = (req, token) => {
      if (req.url === API + "/user" && token === OAUTH_B) {
        expect(localStorage.getItem(writeRevision)).toMatch(/^pending:/);
        return reply(200, { login: "account-a", id: 22 });
      }
      if (req.url === target) return reply(req.method === "PUT" ? 503 : 404);
    };
    act(() => app.result.current.setSyncKeepToGithub(true));
    await waitFor(() => expect(app.result.current.syncKeepToGithub).toBe(true));
    await act(async () => { app.result.current.decide("owner/repo", "keep"); });
    await waitFor(() => expect(app.result.current.pendingSyncCount.pending).toBe(1));
    const original = JSON.parse(localStorage.getItem("asterism:github-write-account:11")!).jobs[0].id;
    holdNativeWrite = async (token) => {
      if (token !== OAUTH_B) return;
      expect(localStorage.getItem(writeRevision)).toMatch(/^pending:/);
      expect(localStorage.getItem(gistRevision)).toMatch(/^pending:/);
    };
    await act(async () => { await app.result.current.setGithubToken(OAUTH_B); });
    expect(app.result.current.githubToken).toBe(OAUTH_B);
    expect(app.result.current.state.config.gistSync?.gistId).toBeUndefined();
    expect(app.result.current.state.config.me).toBe("account-a");
    expect(app.result.current.syncKeepToGithub).toBe(false);
    expect(localStorage.getItem(writeRevision)).not.toMatch(/^pending:/);
    expect(localStorage.getItem(gistRevision)).not.toMatch(/^pending:/);
    act(() => app.result.current.setSyncKeepToGithub(true));
    await waitFor(() => expect(app.result.current.syncKeepToGithub).toBe(true));
    await act(async () => { await app.result.current.drainSyncQueueNow(); });
    expect(requests.filter(({ req }) => req.url === target).map(({ req, token }) => [req.method, token]))
      .toEqual([["GET", PAT], ["PUT", PAT]]);
    expect(JSON.parse(localStorage.getItem("asterism:github-write-account:11")!).jobs).toMatchObject([{ id: original }]);
    expect(gistCalls()).toEqual([]);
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
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"old"' };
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
      expect(await old).toMatchObject({ ok: false, code: method === "GET" ? "gist_sync.superseded" : "gist_sync.write_unconfirmed" });
    });
    expect(app.result.current.state.config.gistSync).toEqual({
      gistId: OTHER_GIST, writeVerified: false, reviewRequired: true, etag: undefined,
    });
    expect(app.result.current.state.config.autoGistSync).toBe(false);
    expect(gistCalls().filter(({ req }) => req.method === "PATCH")).toHaveLength(method === "PATCH" ? 1 : 0);
    await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
  });

  it("retires restored legacy Gist jobs and preserves unrelated queue history without replay", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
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
    expect(requests.filter(({ req }) => req.method === "PUT")).toEqual([]);
  });

  it("retires write authorization and cached candidates when the current token is revoked", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"verified"' };
    storedState.config.autoGistSync = true;
    const app = await open();
    override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : req.url.startsWith(GISTS) ? reply(401) : undefined;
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
    const app = await open();
    override = (req) => req.method === "POST" ? reply(500) : req.url === LIST ? reply(429) : undefined;
    await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.create_unknown" }); });
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    override = () => undefined;
    expect((await discoverSyncGists()).gists).toEqual([]);
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(1);
    await act(async () => { expect(await createGist(undefined, yes())).toMatchObject({ ok: true, gistId: GIST }); });
    expect(posts()).toHaveLength(2);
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
    const pending = attempt(11);
    expect(pending).toMatch(/^pending:[a-f0-9-]+:\d+$/);
    await act(async () => {
      lostPost.release(reply(500));
      expect(await first).toMatchObject({ code: "gist_sync.create_unknown" });
    });
    expect(attempt(11)).toBe(pending?.replace("pending:", "unknown:"));
    oldList.release(reply(200, []));
    expect((await oldSearch).gists).toEqual([]);
    await expect(createGist()).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(1);

    const newPost = deferredResponse();
    override = (req) => req.method === "POST" ? newPost.response : undefined;
    await discoverSyncGists();
    expect(posts()).toHaveLength(1);
    let second!: ReturnType<typeof createGist>;
    act(() => { second = createGist(undefined, yes()); });
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(attempt(11)).not.toBe(pending);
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
    const previous = attempt(11);
    const delayed = discoverSyncGists();
    await waitFor(() => expect(gistCalls().map(({ req }) => req.method)).toEqual(["POST", "GET"]));
    override = (req) => req.method === "POST" ? reply(500) : undefined;
    expect((await discoverSyncGists()).gists).toEqual([]);
    await act(async () => { expect(await createGist(undefined, yes())).toMatchObject({ code: "gist_sync.create_unknown" }); });
    expect(attempt(11)).not.toBe(previous);
    oldList.release(reply(200, []));
    await delayed;
    await expect(createGist(undefined, yes())).resolves.toMatchObject({ code: "gist_sync.create_unknown" });

    override = (req) => req.url === LIST ? reply(200, [], continuation)
      : req.url === LIST + "&page=2" ? reply(403, {}, { "x-ratelimit-remaining": "0" }) : undefined;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
    await expect(createGist(undefined, yes())).resolves.toMatchObject({ code: "gist_sync.create_unknown" });
    expect(posts()).toHaveLength(2);
  });

  describe("a creation without a clear answer", () => {
    const unknown = { ok: false, code: "gist_sync.create_unknown" };
    const lose = async (app: App) => {
      await signIn(app, OAUTH_A);
      override = (req) => req.method === "POST" ? reply(500) : undefined;
      await act(async () => { expect(await createGist()).toEqual(unknown); });
      override = () => undefined;
    };
    /** Even a yes from the reader does not create anything. */
    const expectBlocked = async (count = 1) => {
      for (const account of [11, 22] as const) {
        await act(async () => { expect(await createGist(undefined, yes(account))).toEqual(unknown); });
      }
      expect(posts()).toHaveLength(count);
    };

    it.each(["a restart", "the same sign-in", "another sign-in"] as const)(
      "can be repeated once by the same account after %s, a new empty search and a yes", async (transition) => {
        let app = await open();
        await lose(app);
        // Permission from before does not carry over.
        await discoverSyncGists();
        if (transition === "a restart") {
          app.unmount();
          app = await open();
        } else await signIn(app, transition === "the same sign-in" ? OAUTH_A : OAUTH_A2);
        await expectBlocked();

        expect((await discoverSyncGists()).gists).toEqual([]);
        expect(await createGist()).toEqual(unknown);
        expect(await app.result.current.pushGistSync()).toMatchObject(unknown);
        expect(posts()).toHaveLength(1);
        await act(async () => {
          const twice = await Promise.all([createGist(undefined, yes()), createGist(undefined, yes())]);
          expect(twice).toMatchObject([{ ok: true, gistId: GIST }, { ok: false, code: "gist_sync.busy" }]);
        });
        expect(posts()).toHaveLength(2);
        expect(posts()[1].token).toBe(transition === "another sign-in" ? OAUTH_A2 : OAUTH_A);
        expect(attempt(11)).toBeNull();
      },
    );

    it("needs another search and another yes when the second try gets no answer either", async () => {
      await lose(await open());
      await discoverSyncGists();
      override = (req) => req.method === "POST" ? reply(500) : undefined;
      await expectBlocked(2);
      await expectBlocked(2);
      await discoverSyncGists();
      override = () => undefined;
      await act(async () => { expect(await createGist(undefined, yes())).toMatchObject({ ok: true }); });
      expect(posts()).toHaveLength(3);
    });

    /** Creates as account b without a clear answer, after its own search. */
    const loseSecond = async (app: App) => {
      await signIn(app, OAUTH_B);
      await discoverSyncGists();
      override = (req) => req.method === "POST" ? reply(500) : undefined;
      await act(async () => { expect(await createGist()).toEqual(unknown); });
      override = () => undefined;
    };
    const create = async (accepted?: string) => {
      await act(async () => { expect(await createGist(undefined, accepted)).toMatchObject({ ok: true }); });
    };

    it("stays with its account: a second one creates after its own search, and the first still has to recover", async () => {
      const app = await open();
      await lose(app);
      const first = attempt(11);
      // The search of the first account and its permission to repeat say nothing about the second one.
      await discoverSyncGists();
      expect(creation()).toBe("retry");
      await signIn(app, OAUTH_B);
      expect(creation()).toBe("search");
      await expectBlocked();
      expect((await discoverSyncGists()).gists).toEqual([]);
      expect(creation()).toBe("clear");
      await create();
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B]);
      expect([attempt(11), attempt(22)]).toEqual([first, null]);

      await signIn(app, OAUTH_A2);
      expect(app.result.current.state.config.gistSync).toBeUndefined();
      expect(creation()).toBe("search");
      await expectBlocked(2);
      await discoverSyncGists();
      expect(creation()).toBe("retry");
      expect(await createGist()).toEqual(unknown);
      expect(posts()).toHaveLength(2);
      await create(yes());
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B, OAUTH_A2]);
      expect(attempt(11)).toBeNull();
    });

    it("is kept for each of two accounts, also across a reload", async () => {
      let app = await open();
      await lose(app);
      const first = attempt(11);
      await loseSecond(app);
      const second = attempt(22);
      expect(second).toMatch(/^unknown:/);
      expect(attempt(11)).toBe(first);
      expect(posts()).toHaveLength(2);
      app.unmount();
      app = await open();
      await expectBlocked(2);
      await discoverSyncGists();
      expect(creation()).toBe("retry");
      await create(yes(22));
      expect(posts()[2].token).toBe(OAUTH_B);
      expect([attempt(11), attempt(22)]).toEqual([first, null]);

      await signIn(app, OAUTH_A);
      await expectBlocked(3);
      await discoverSyncGists();
      await create(yes(11));
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B, OAUTH_B, OAUTH_A]);
      expect([attempt(11), attempt(22)]).toEqual([null, null]);
    });

    it("is not touched when another account creates, is refused or gets its answer late", async () => {
      const app = await open();
      await signIn(app, OAUTH_A);
      const late = deferredResponse();
      override = (req) => req.method === "POST" ? late.response : undefined;
      let first!: ReturnType<typeof createGist>;
      act(() => { first = createGist(); });
      await waitFor(() => expect(posts()).toHaveLength(1));
      const pending = attempt(11);
      await signIn(app, OAUTH_B);
      // The first request is still out: the second account may look, but only one write runs at a time.
      expect((await discoverSyncGists()).gists).toEqual([]);
      expect(creation()).toBe("clear");
      expect(await createGist()).toMatchObject({ code: "gist_sync.busy" });
      expect(posts()).toHaveLength(1);
      await act(async () => {
        late.release(reply(201, row()));
        expect(await first).toEqual({ ok: false, code: "gist_sync.superseded" });
      });
      expect([attempt(11), attempt(22)]).toEqual([pending, null]);
      expect(app.result.current.state.config.gistSync).toBeUndefined();

      override = (req) => req.method === "POST" ? reply(422) : undefined;
      await act(async () => { expect(await createGist()).toMatchObject({ code: "gist_sync.invalid_payload" }); });
      expect([attempt(11), attempt(22)]).toEqual([pending, null]);
      await loseSecond(app);
      expect(attempt(11)).toBe(pending);
      expect(attempt(22)).toMatch(/^unknown:/);
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B, OAUTH_B]);
    });

    it("allows one request when two actions and another window compete", async () => {
      const app = await open();
      await lose(app);
      await signIn(app, OAUTH_B);
      await discoverSyncGists();
      const account = deferredResponse();
      override = (req) => req.url === API + "/user" ? account.response : undefined;
      let both!: Promise<unknown[]>;
      act(() => { both = Promise.all([createGist(), app.result.current.pushGistSync()]); });
      await waitFor(() => expect(requests.at(-1)?.req.url).toBe(API + "/user"));
      // Another window of the second account sends its creation first.
      const other = `pending:${crypto.randomUUID()}:${Date.now()}`;
      localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:22`, other);
      await act(async () => {
        account.release(reply(200, { login: "account-b", id: 22 }));
        expect(await both).toMatchObject([unknown, { ok: false, code: "gist_sync.busy" }]);
      });
      expect(posts()).toHaveLength(1);
      expect(attempt(22)).toBe(other);
      localStorage.removeItem(`${GIST_CREATE_PENDING_KEY}:22`);
      override = () => undefined;
      await discoverSyncGists();
      await act(async () => {
        expect(await Promise.all([createGist(), createGist()])).toMatchObject([{ ok: true }, { ok: false, code: "gist_sync.busy" }]);
      });
      expect(posts()).toHaveLength(2);
      expect(attempt(11)).not.toBeNull();
    });

    it("does not let an account without a number past the attempt of another", async () => {
      const app = await open();
      await lose(app);
      await signIn(app, OAUTH_B);
      override = (req) => req.url === API + "/user" ? reply(403) : undefined;
      await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.missing_scope" });
      expect(creation()).toBe("unnamed");
      await expectBlocked();
      // Nor does the account change between its search and the creation.
      override = () => undefined;
      await discoverSyncGists();
      override = (req) => req.url === API + "/user" ? reply(200, { login: "account-a", id: 11 }) : undefined;
      await expectBlocked();
      expect(attempt(22)).toBeNull();
    });

    it.each([
      ["an account without an id", (req: HttpRequest) => req.url.endsWith("/user") ? reply(200, { login: "account-a" }) : undefined],
      ["a refused list", (req: HttpRequest) => req.url === LIST ? reply(401) : undefined],
      ["a missing scope", (req: HttpRequest) => req.url === LIST ? reply(200, [], { "X-OAuth-Scopes": "repo" }) : undefined],
      ["a rate limit", (req: HttpRequest) => req.url === LIST ? reply(429) : undefined],
      ["an unread page", (req: HttpRequest) => req.url === LIST ? reply(200, [], continuation) : req.url.includes("page=2") ? reply(502) : undefined],
      ["a lost connection", (req: HttpRequest) => { if (req.url === LIST) throw new Error("offline"); return undefined; }],
      ["a match", (req: HttpRequest) => req.url === LIST ? reply(200, [row()]) : undefined],
    ])("is not lifted by a search with %s", async (_name, answer) => {
      const app = await open();
      await lose(app);
      app.unmount();
      await open();
      override = answer;
      await act(async () => { await discoverSyncGists().catch(() => {}); });
      override = () => undefined;
      await expectBlocked();
    });

    it.each([
      [401, {}, "gist_sync.unauthorized"],
      [429, {}, "gist_sync.rate_limit"],
      [403, { "x-ratelimit-remaining": "0" }, "gist_sync.rate_limit"],
      [502, {}, "gist_sync.network_error"],
      [null, {}, "gist_sync.network_error"],
    ] as const)("does not turn a failed account check (%s %j) into an empty account", async (status, headers, code) => {
      const app = await open();
      await lose(app);
      const kept = attempt(11);
      app.unmount();
      await open();
      override = (req) => {
        if (req.url !== API + "/user") return undefined;
        if (status === null) throw new Error("offline");
        return reply(status, {}, headers);
      };
      await act(async () => { await expect(discoverSyncGists()).rejects.toMatchObject({ code }); });
      expect(creation()).toBe("search");
      override = () => undefined;
      await expectBlocked();
      expect(attempt(11)).toBe(kept);
      await discoverSyncGists();
      await create(yes());
      expect(posts()).toHaveLength(2);
    });

    it.each([[403, {}], [200, { login: "account-a" }]])("asks for another sign-in when GitHub names no account (%i %j)", async (status, body) => {
      await lose(await open());
      override = (req) => req.url === API + "/user" ? reply(status, body) : undefined;
      await expect(discoverSyncGists()).rejects.toMatchObject({ code: status === 403 ? "gist_sync.missing_scope" : "gist_sync.invalid_payload" });
      expect(creation()).toBe("unnamed");
      await expectBlocked();
    });

    it("does not search for Gists while account verification is limited", async () => {
      await lose(await open());
      override = (req) => req.url === API + "/user" ? reply(429) : req.url === LIST ? reply(200, [row()]) : undefined;
      await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.rate_limit" });
      expect(gistCalls().filter(({ req }) => req.url === LIST)).toEqual([]);
      override = () => undefined;
      await expectBlocked();
    });

    it("ends writes, candidates and automatic sync when only the account check is refused", async () => {
      storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"verified"' };
      storedState.config.autoGistSync = true;
      const kept = "unknown:0a:1";
      const app = await open();
      override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : undefined;
      const candidates = await discoverSyncGists();
      localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:11`, kept);
      override = (req) => req.url === API + "/user" ? reply(401) : undefined;
      await act(async () => {
        await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.unauthorized", status: 401 });
      });
      expect([candidates.isCurrent(), candidates.select(OTHER_GIST)]).toEqual([false, false]);
      expect(app.result.current.state.config.gistSync).toMatchObject({ gistId: GIST, writeVerified: false, reviewRequired: true });
      expect(app.result.current.state.config.autoGistSync).toBe(false);
      expect(await app.result.current.pushGistSync()).toMatchObject({ code: "gist_sync.review_required" });
      expect(gistCalls().filter(({ req }) => req.method !== "GET")).toEqual([]);
      expect(attempt(11)).toBe(kept);
    });

    it("does not let a late refusal of the account check reach the next sign-in", async () => {
      const app = await open();
      await lose(app);
      const kept = attempt(11);
      const late = deferredResponse();
      override = (req, token) => req.url === API + "/user" && token === OAUTH_A ? late.response : undefined;
      const old = discoverSyncGists().catch((error: unknown) => error);
      await waitFor(() => expect(requests.at(-1)?.req.url).toBe(API + "/user"));
      await signIn(app, OAUTH_B);
      const found = await discoverSyncGists();
      const revision = getGistAuthorizationRevision();
      await act(async () => {
        late.release(reply(401));
        expect(await old).toMatchObject({ code: "gist_sync.superseded" });
      });
      expect(getGistAuthorizationRevision()).toBe(revision);
      expect([found.isCurrent(), creation()]).toEqual([true, "clear"]);
      await create();
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B]);
      expect(attempt(11)).toBe(kept);
    });

    it("needs a new yes when another window replaced the attempt", async () => {
      await lose(await open());
      await discoverSyncGists();
      const old = getGistCreateAttempt(getGistStudioAccess()?.credentialSignal);
      expect(old).toBe(yes());
      const newer = `unknown:${crypto.randomUUID()}:${Date.now()}`;
      localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:11`, newer);
      for (const search of [false, true]) {
        if (search) await discoverSyncGists();
        await act(async () => { expect(await createGist(undefined, old ?? undefined)).toEqual(unknown); });
      }
      expect(posts()).toHaveLength(1);
      expect(attempt(11)).toBe(newer);
      await create(yes());
      expect(posts()).toHaveLength(2);
    });

    it.each(["another attempt", "a newer search"])("stops right before the request because of %s", async (change) => {
      await lose(await open());
      await discoverSyncGists();
      const account = deferredResponse();
      override = (req) => req.url === API + "/user" ? account.response : undefined;
      let result!: ReturnType<typeof createGist>;
      act(() => { result = createGist(undefined, yes()); });
      await waitFor(() => expect(requests.at(-1)?.req.url).toBe(API + "/user"));
      let kept = attempt(11);
      let search: Promise<unknown> | undefined;
      if (change === "another attempt") {
        kept = `unknown:${crypto.randomUUID()}:${Date.now()}`;
        localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:11`, kept);
      } else search = discoverSyncGists().catch(() => {});
      await act(async () => {
        account.release(reply(200, { login: "account-a", id: 11 }));
        expect(await result).toEqual(unknown);
        await search;
      });
      expect(posts()).toHaveLength(1);
      expect(attempt(11)).toBe(kept);
    });

    it("lets a late answer settle only its own attempt", async () => {
      const app = await open();
      await signIn(app, OAUTH_A);
      const late = deferredResponse();
      override = (req) => req.method === "POST" ? late.response : undefined;
      let result!: ReturnType<typeof createGist>;
      act(() => { result = createGist(); });
      await waitFor(() => expect(posts()).toHaveLength(1));
      const newer = `pending:${crypto.randomUUID()}:${Date.now()}`;
      localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:11`, newer);
      await act(async () => {
        late.release(reply(201, row()));
        expect(await result).toEqual(unknown);
      });
      expect(attempt(11)).toBe(newer);
    });

    it("is checked against the account again right before the second creation", async () => {
      await lose(await open());
      await discoverSyncGists();
      override = (req) => req.url === API + "/user" ? reply(200, { login: "account-a", id: 33 }) : undefined;
      await expectBlocked();
    });

    it("is not lifted by a search from before a new sign-in", async () => {
      const app = await open();
      await lose(app);
      const list = deferredResponse();
      override = (req) => req.url === LIST ? list.response : undefined;
      const late = discoverSyncGists().catch((error: unknown) => error);
      await waitFor(() => expect(gistCalls().at(-1)?.req.url).toBe(LIST));
      override = () => undefined;
      await signIn(app, OAUTH_A2);
      list.release(reply(200, []));
      expect(await late).toMatchObject({ code: "gist_sync.superseded" });
      await expectBlocked();
    });

    it("may still arrive for a minute when the app was closed meanwhile", async () => {
      const app = await open();
      await signIn(app, OAUTH_A);
      const lost = deferredResponse();
      override = (req) => req.method === "POST" ? lost.response : undefined;
      act(() => { void createGist(); });
      await waitFor(() => expect(posts()).toHaveLength(1));
      await signIn(app, OAUTH_A2);
      await act(async () => { lost.release(reply(500)); });
      override = () => undefined;
      await discoverSyncGists();
      await expectBlocked();
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now + 61_000);
      await discoverSyncGists();
      await act(async () => { expect(await createGist(undefined, yes())).toMatchObject({ ok: true }); });
      clock.mockRestore();
      expect(posts()).toHaveLength(2);
    });

    it.each(["pending", "legacyish", "unknown:earlier", "unknown:0a::1"])("without an account (%s) stays blocked", async (marker) => {
      await open();
      localStorage.setItem(GIST_CREATE_PENDING_KEY, marker);
      expect((await discoverSyncGists()).gists).toEqual([]);
      expect(creation()).toBe("locked");
      await expectBlocked(0);
      expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBe(marker);
    });

    it.each([["22", "pending"], ["account-b", "unknown:0a:1"]])("stays blocked for everyone when the entry %s cannot be read", async (account, marker) => {
      await open();
      localStorage.setItem(`${GIST_CREATE_PENDING_KEY}:${account}`, marker);
      await discoverSyncGists();
      expect(creation()).toBe("locked");
      await expectBlocked(0);
    });

    it("keeps the id of the account and no credential", async () => {
      await lose(await open());
      expect(attempt(11)).toMatch(/^unknown:[a-f0-9-]+:\d+$/);
      expect(localStorage.getItem(GIST_CREATE_PENDING_KEY)).toBeNull();
      expect(JSON.stringify({ ...localStorage })).not.toContain(OAUTH_A);
      expect(attempt(11)).not.toContain("account-a");
    });
  });

  it("does not create anything while the account cannot be checked", async () => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => req.url === API + "/user" ? reply(429) : undefined;
    await act(async () => { expect(await createGist()).toEqual({ ok: false, code: "gist_sync.rate_limit" }); });
    expect(posts()).toHaveLength(0);
    expect(attempt(11)).toBeNull();
  });

  it.each([
    [403, {}], [404, {}], [200, {}], [200, { login: "account-a" }], [200, { login: "account-a", id: "11" }],
    [200, { login: "account-a", id: 0 }], [200, { login: "account-a", id: 1.5 }], [200, []],
  ])("creates nothing in either entry when GitHub names no account (%i %j)", async (status, body) => {
    const app = await open();
    await signIn(app, OAUTH_A);
    await discoverSyncGists();
    override = (req) => req.url === API + "/user" ? reply(status, body) : undefined;
    const refused = { ok: false, code: "gist_sync.account_unknown" };
    await act(async () => { expect(await createGist()).toEqual(refused); });
    await act(async () => { expect(await app.result.current.pushGistSync()).toMatchObject(refused); });
    expect(posts()).toEqual([]);
    expect(app.result.current.state.syncQueue?.items ?? []).toEqual([]);
    expect(Object.keys(localStorage).filter((key) => key.startsWith(GIST_CREATE_PENDING_KEY))).toEqual([]);
    // Nothing is left behind that would stop the next sign-in.
    override = () => undefined;
    await signIn(app, OAUTH_A2);
    await act(async () => { expect(await createGist()).toMatchObject({ ok: true }); });
    expect(posts()).toHaveLength(1);
  });

  describe("an upload an earlier version left in the queue", () => {
    const unknown = { ok: false, code: "gist_sync.create_unknown" };
    const CREATE_KEYS = "asterism:gist-create-";
    /** What 0.3.0-beta.2 queued when the first POST of an unlinked quick upload got 429 or no answer. */
    const QUEUED = {
      id: "sq_mk2v8c1s_1_x7k2pd", kind: "push_gist", target: "global",
      enqueuedAt: "2026-12-20T08:00:00.000Z", attempts: 0, status: "pending",
    };
    /** The state as beta.2 stored it. `migrateAndNormalizeState` and the hydration do the rest. */
    const upgrade = async (item: object | null = {}, gistSync?: object) => {
      storedState = JSON.parse(JSON.stringify({
        version: 2, demoSeed: false,
        config: { mode: "live", me: "account-a", uiLanguage: "en", tastemakers: [], autoGistSync: false, ...(gistSync && { gistSync }) },
        repos: {}, events: [],
        decisions: { "acme/now": { repo: "acme/now", decision: "keep", decidedAt: "2026-12-19T00:00:00.000Z", note: "Local", tags: [] } },
        ...(item && { syncQueue: { items: [{ ...QUEUED, ...item }], updatedAt: QUEUED.enqueuedAt } }),
      }));
      return open();
    };
    const record = () => localStorage.getItem(GIST_CREATE_PENDING_KEY);
    const consent = () => getGistCreateAttempt(getGistStudioAccess()?.credentialSignal) ?? undefined;
    const search = async () => {
      expect((await discoverSyncGists()).gists).toEqual([]);
      expect(creation()).toBe("legacy");
      return consent()!;
    };
    const blockedWith = async (accepted: string | undefined, count = 0) => {
      await act(async () => { expect(await createGist(undefined, accepted)).toEqual(unknown); });
      expect(posts()).toHaveLength(count);
    };
    const create = async (accepted?: string) => {
      await act(async () => { expect(await createGist(undefined, accepted)).toMatchObject({ ok: true, gistId: GIST }); });
    };

    it.each([
      ["not sent yet, by its count", {}],
      ["tried again", { attempts: 2, nextRetryAt: "2026-12-20T09:00:00.000Z", lastError: "rate_limit" }],
      ["given up", { attempts: 5, status: "dead_letter", lastError: "network_error" }],
    ])("creates once after a search and a yes, and keeps the record (%s)", async (_name, item) => {
      const app = await upgrade(item);
      const kept = record();
      expect(kept).toMatch(/^legacy:sq_/);
      expect(app.result.current.state.syncQueue?.items ?? []).toEqual([]);
      await act(async () => { await app.result.current.drainSyncQueueNow(); });
      expect(gistCalls()).toEqual([]);

      expect(creation()).toBe("search");
      await blockedWith(undefined);
      const accepted = await search();
      // A search alone is not a yes, neither here nor for the quick upload.
      await act(async () => { expect(await app.result.current.pushGistSync()).toMatchObject(unknown); });
      await blockedWith(undefined);
      await act(async () => {
        expect(await Promise.all([createGist(undefined, accepted), createGist(undefined, accepted)]))
          .toMatchObject([{ ok: true }, { ok: false, code: "gist_sync.busy" }]);
      });
      expect(posts()).toHaveLength(1);
      // What is on this device now, not what the queue once stood for.
      expect(posts()[0].req.body).toContain("acme/now");
      expect([record(), attempt(11)]).toEqual([kept, null]);
      expect(app.result.current.state.config.gistSync?.gistId).toBe(GIST);
    });

    it("leaves every other account to its own search and yes", async () => {
      const app = await upgrade();
      const kept = record();
      await signIn(app, OAUTH_A);
      const first = await search();
      await create(first);
      await signIn(app, OAUTH_B);
      expect(creation()).toBe("search");
      await blockedWith(first, 1);
      const second = await search();
      await blockedWith(first, 1);
      await blockedWith(undefined, 1);
      await search().then(create);
      expect(second).not.toBe(first);
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B]);
      expect(record()).toBe(kept);
    });

    it.each(["a reload", "the same sign-in", "another account", "another search"])("does not take a yes from before %s", async (change) => {
      let app = await upgrade();
      await signIn(app, OAUTH_A);
      const old = await search();
      if (change === "a reload") {
        app.unmount();
        app = await open();
      } else if (change !== "another search") await signIn(app, change === "another account" ? OAUTH_B : OAUTH_A);
      if (change !== "another search") await blockedWith(old);
      const next = await search();
      expect(next).not.toBe(old);
      await blockedWith(old);
      await create(await search());
      expect(posts()).toHaveLength(1);
    });

    it("keeps the yes through the check right before the creation only", async () => {
      await upgrade();
      const accepted = await search();
      await discoverSyncGists(undefined, { accepted });
      expect(consent()).toBe(accepted);
      await create(accepted);
      expect(posts()).toHaveLength(1);
      expect(consent()).toBeUndefined();
    });

    it.each(["before", "after"])("needs a new yes when the record was replaced %s the last check", async (when) => {
      let app = await upgrade();
      const accepted = await search();
      const old = record()!;
      const newer = old + ":sq_other.1.0";
      if (when === "before") {
        localStorage.setItem(GIST_CREATE_PENDING_KEY, newer);
        await discoverSyncGists(undefined, { accepted });
        expect(consent()).not.toBe(accepted);
        await blockedWith(accepted);
      } else {
        const account = deferredResponse();
        override = (req) => req.url === API + "/user" ? account.response : undefined;
        let result!: ReturnType<typeof createGist>;
        act(() => { result = createGist(undefined, accepted); });
        await waitFor(() => expect(requests.at(-1)?.req.url).toBe(API + "/user"));
        localStorage.setItem(GIST_CREATE_PENDING_KEY, newer);
        await act(async () => {
          account.release(reply(200, { login: "account-a", id: 11 }));
          expect(await result).toEqual(unknown);
        });
        expect(posts()).toEqual([]);
      }
      expect(record()).toBe(newer);
      // beta.2 queues the next lost upload under the id of the first.
      app.unmount();
      app = await upgrade({ enqueuedAt: "2026-12-21T08:00:00.000Z" });
      expect(record()).not.toBe(newer);
      expect(record()).toContain(newer);
      const latest = record();
      app.unmount();
      await upgrade({ enqueuedAt: "2026-12-21T08:00:00.000Z" });
      expect(record()).toBe(latest);
    });

    it("lets only one of two windows create after the same search", async () => {
      await upgrade();
      const accepted = await search();
      const account = deferredResponse();
      override = (req) => req.url === API + "/user" ? account.response : undefined;
      let result!: ReturnType<typeof createGist>;
      act(() => { result = createGist(undefined, accepted); });
      await waitFor(() => expect(requests.at(-1)?.req.url).toBe(API + "/user"));
      // The other window has its answer already, so only this is left of its creation.
      localStorage.setItem("asterism:gist-create-recovered:11", crypto.randomUUID());
      await act(async () => {
        account.release(reply(200, { login: "account-a", id: 11 }));
        expect(await result).toEqual(unknown);
      });
      expect(posts()).toEqual([]);
    });

    it("needs another search and yes after a refusal or a lost answer", async () => {
      await upgrade();
      const kept = record();
      override = (req) => req.method === "POST" ? reply(429) : undefined;
      const first = await search();
      await act(async () => { expect(await createGist(undefined, first)).toMatchObject({ code: "gist_sync.rate_limit" }); });
      await blockedWith(first, 1);
      expect(attempt(11)).toBeNull();
      override = (req) => req.method === "POST" ? reply(500) : undefined;
      const second = await search();
      await blockedWith(second, 2);
      expect(attempt(11)).toMatch(/^unknown:/);
      override = () => undefined;
      await blockedWith(second, 2);
      await blockedWith(yes(), 2);
      await create(await search());
      expect(posts()).toHaveLength(3);
      expect([record(), attempt(11)]).toEqual([kept, null]);
    });

    it("drops the answer that comes after another account signed in, and protects both", async () => {
      const app = await upgrade();
      const kept = record();
      await signIn(app, OAUTH_A);
      const accepted = await search();
      const late = deferredResponse();
      override = (req) => req.method === "POST" ? late.response : undefined;
      let result!: ReturnType<typeof createGist>;
      act(() => { result = createGist(undefined, accepted); });
      await waitFor(() => expect(posts()).toHaveLength(1));
      await signIn(app, OAUTH_B);
      await act(async () => {
        late.release(reply(201, row()));
        expect(await result).toMatchObject({ ok: false, code: "gist_sync.superseded" });
      });
      override = () => undefined;
      expect(app.result.current.state.config.gistSync).toBeUndefined();
      expect(attempt(11)).toMatch(/^pending:/);
      await blockedWith(accepted, 1);
      await create(await search());
      expect(posts().map(({ token }) => token)).toEqual([OAUTH_A, OAUTH_B]);
      expect(record()).toBe(kept);
    });

    it.each([
      ["a match", (req: HttpRequest) => req.url === LIST ? reply(200, [row()]) : undefined, "search"],
      ["a failed second page", (req: HttpRequest) => req.url === LIST ? reply(200, [], continuation) : req.url.includes("page=2") ? reply(502) : undefined, "search"],
      ["a refused account check", (req: HttpRequest) => req.url === API + "/user" ? reply(401) : undefined, "search"],
      ["a limited account check", (req: HttpRequest) => req.url === API + "/user" ? reply(429) : undefined, "search"],
      ["an account without a number", (req: HttpRequest) => req.url === API + "/user" ? reply(403) : undefined, "unnamed"],
    ])("offers nothing after a search with %s", async (_name, answer, status) => {
      await upgrade();
      const kept = record();
      override = answer;
      await act(async () => { await discoverSyncGists().catch(() => {}); });
      expect([creation(), consent()]).toEqual([status, undefined]);
      override = () => undefined;
      await blockedWith(undefined);
      expect(record()).toBe(kept);
    });

    it.each([
      ["no queue", null, undefined],
      ["another operation", { kind: "star_repo", target: "acme/now" }, undefined],
      ["a linked gist", {}, { gistId: GIST }],
    ])("is not assumed for %s", async (_name, item, gistSync) => {
      const app = await upgrade(item, gistSync);
      expect(Object.keys(localStorage).filter((key) => key.startsWith(CREATE_KEYS))).toEqual([]);
      expect(creation()).toBe("clear");
      if (gistSync) return;
      await signIn(app, OAUTH_A);
      await discoverSyncGists();
      await create();
      expect(posts()).toHaveLength(1);
      expect(Object.keys(localStorage).filter((key) => key.startsWith(CREATE_KEYS))).toEqual([]);
    });

    it("counts from the import of a backup that has one", async () => {
      const app = await upgrade();
      const backup = JSON.stringify({ ...storedState, syncQueue: { items: [QUEUED], updatedAt: QUEUED.enqueuedAt } });
      app.unmount();
      localStorage.clear();
      const fresh = await upgrade(null);
      await act(async () => { expect(await fresh.result.current.importJsonConfig(backup)).toMatchObject({ ok: true, kind: "backup" }); });
      expect(record()).toMatch(/^legacy:sq_/);
      await blockedWith(undefined);
    });

    it("recovers the record of a build that did not name the upload yet", async () => {
      await upgrade(null);
      localStorage.setItem(GIST_CREATE_PENDING_KEY, "legacy");
      await blockedWith(undefined);
      await create(await search());
      expect(record()).toBe("legacy");
    });

    it("stores no credential, login or content", async () => {
      await upgrade();
      await create(await search());
      const stored = Object.entries({ ...localStorage }).filter(([key]) => key.startsWith(CREATE_KEYS));
      expect(stored.map(([key]) => key).sort()).toEqual([GIST_CREATE_PENDING_KEY, "asterism:gist-create-recovered:11"]);
      expect(stored[0][1] + stored[1][1]).toMatch(/^[\w:.-]+$/);
      expect(JSON.stringify(stored)).not.toMatch(/account-a|acme|gh[op]_/);
    });
  });

  it.each([["a classic token", PAT], ["the injected token", ""]])("says when %s lacks the gist scope", async (_name, token) => {
    nativeToken = token;
    await open();
    override = (req) => req.url === LIST ? reply(200, [], { "X-OAuth-Scopes": "repo, read:user" }) : undefined;
    await expect(discoverSyncGists()).rejects.toMatchObject({ code: "gist_sync.missing_scope" });
    override = () => undefined;
    expect((await discoverSyncGists()).gists).toEqual([]);
  });

  describe("an overwrite whose sign-in ends", () => {
    const start = async () => {
      const app = await open();
      await signIn(app, OAUTH_A);
      override = (req) => req.url === LIST ? reply(200, [row()]) : undefined;
      const found = await discoverSyncGists();
      const preview = await previewGist(GIST);
      if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
      return { app, found, preview };
    };
    const patches = () => gistCalls().filter(({ req }) => req.method === "PATCH");

    it("before the upload writes nothing", async () => {
      const { found, preview } = await start();
      let reads = 0;
      const once = { ...found, isCurrent: () => (reads += 1) === 1 };
      await act(async () => {
        expect(await syncGist({ preview, mode: "push", acknowledged: true, found: once })).toEqual({ ok: false, code: "gist_sync.superseded" });
      });
      expect(patches()).toHaveLength(0);
    });

    it.each([200, null])("during the upload says that it may have arrived (%s), and leaves the next account alone", async (status) => {
      const { app, found, preview } = await start();
      const sent = deferredResponse();
      override = (req) => req.method === "PATCH" ? sent.response.then((answer) => {
        if (status === null) throw new Error("offline");
        return answer;
      }) : undefined;
      let result!: ReturnType<typeof syncGist>;
      act(() => { result = syncGist({ preview, mode: "push", acknowledged: true, found }); });
      await waitFor(() => expect(patches()).toHaveLength(1));
      await signIn(app, OAUTH_B);
      await act(async () => {
        sent.release(reply(200, row()));
        expect(await result).toEqual({ ok: false, code: "gist_sync.write_unconfirmed" });
      });
      expect(patches()).toHaveLength(1);
      expect(app.result.current.state.config.gistSync).toBeUndefined();
      expect(readGistSyncJournal().history).toEqual([]);
      expect(gistCalls().filter(({ token }) => token === OAUTH_B)).toEqual([]);
    });

    it("is reported by the quick upload as well", async () => {
      storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
      const app = await open();
      const sent = deferredResponse();
      override = (req) => req.method === "PATCH" ? sent.response : undefined;
      let result!: ReturnType<typeof app.result.current.pushGistSync>;
      act(() => { result = app.result.current.pushGistSync(); });
      await waitFor(() => expect(patches()).toHaveLength(1));
      await signIn(app, OAUTH_B);
      await act(async () => {
        sent.release(reply(200, row()));
        expect(await result).toMatchObject({ ok: false, code: "gist_sync.write_unconfirmed" });
      });
      expect(patches()).toHaveLength(1);
      expect(app.result.current.state.config.gistSync).toBeUndefined();
    });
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

  it.each(["merge", "push", "pull"] as const)("links a found Gist only with a confirmed %s, through the search it came from", async (mode) => {
    const app = await open();
    await signIn(app, OAUTH_A);
    override = (req) => req.url === LIST ? reply(200, [row(GIST), row(OTHER_GIST)]) : undefined;
    const link = () => app.result.current.state.config.gistSync;
    const writes = () => gistCalls().filter(({ req }) => req.method !== "GET");
    const stale = await discoverSyncGists();
    const preview = await previewGist(GIST);
    if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
    const refused = vi.fn(() => false);
    expect(link()).toBeUndefined();
    await act(async () => {
      expect(await syncGist({ preview, mode, acknowledged: true, found: { ...stale, isCurrent: () => false } }))
        .toMatchObject({ ok: false, code: "gist_sync.superseded" });
      expect(await syncGist({ preview, mode, acknowledged: true, found: { ...stale, select: refused } }))
        .toMatchObject({ ok: false, code: mode === "push" ? "gist_sync.write_unconfirmed" : "gist_sync.superseded" });
    });
    expect(refused).toHaveBeenCalledExactlyOnceWith(GIST);
    expect(link()).toBeUndefined();
    // Only an overwrite reaches GitHub before the link; it is not reported as done either.
    expect(writes()).toHaveLength(mode === "push" ? 1 : 0);

    const found = await discoverSyncGists();
    const next = await previewGist(GIST);
    if (!("gistId" in next)) throw new Error("Fixture preview failed.");
    await act(async () => {
      expect(await syncGist({ preview: next, mode, acknowledged: true, found })).toMatchObject({ ok: true });
    });
    expect(link()).toMatchObject({ gistId: GIST });
    expect(link()?.reviewRequired).toBeUndefined();
    expect(app.result.current.state.config.autoGistSync ?? false).toBe(false);
  });

  it("keeps a verified link on a rate limit and drops permission on a real list 401", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"verified"' };
    storedState.config.autoGistSync = true;
    const app = await open();
    const gate = deferredResponse();
    override = (req) => req.url === LIST ? reply(403, {}, { "x-ratelimit-remaining": "0" }) : req.url.startsWith(GISTS) ? gate.response : undefined;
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

  it.each(["legacy pull", "legacy push", "studio PATCH"] as const)(
    "revokes the same link after its settings change during %s",
    async (operation) => {
      storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"before"' };
      const app = await open();
      override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : undefined;
      const candidates = await discoverSyncGists();
      const preview = operation === "studio PATCH" ? await previewGist(GIST) : undefined;
      const refused = deferredResponse();
      const heldMethod = operation === "studio PATCH" ? "PATCH" : "GET";
      const beforeRequest = gistCalls().length;
      override = (req) => req.url === GISTS + "/" + GIST && req.method === heldMethod ? refused.response : undefined;
      let pending!: Promise<unknown>;
      act(() => {
        if (operation === "studio PATCH") {
          if (!preview || !("gistId" in preview)) throw new Error("Fixture preview failed.");
          pending = syncGist({ preview, mode: "push", acknowledged: true });
        } else if (operation === "legacy pull") {
          pending = app.result.current.pullGistSync();
        } else {
          pending = app.result.current.pushGistSync();
        }
      });
      await waitFor(() => {
        expect(gistCalls().length).toBeGreaterThan(beforeRequest);
        expect(gistCalls().at(-1)?.req.method).toBe(heldMethod);
      });
      const requestsInFlight = gistCalls().length;
      act(() => app.result.current.updateConfig((cfg) => ({
        ...cfg, autoGistSync: true, gistSync: { ...cfg.gistSync, etag: '"edited"' },
      })));
      await act(async () => {
        refused.release(reply(401));
        expect(await pending).toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
      });
      expect(app.result.current.state.config.gistSync).toMatchObject({
        gistId: GIST, writeVerified: false, reviewRequired: true, etag: undefined,
      });
      expect(app.result.current.state.config.autoGistSync).toBe(false);
      expect(candidates.select(OTHER_GIST)).toBe(false);
      await expect(app.result.current.pushGistSync()).resolves.toMatchObject({ code: "gist_sync.review_required" });
      expect(gistCalls()).toHaveLength(requestsInFlight);
      expect(posts()).toHaveLength(0);
      expect(gistCalls().filter(({ req }) => req.method === "PATCH")).toHaveLength(operation === "studio PATCH" ? 1 : 0);
    },
  );

  it("keeps successful responses fenced by the original settings snapshot", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"initial"' };
    const app = await open();
    const gate = deferredResponse();
    override = (req) => req.url === GISTS + "/" + GIST ? gate.response : undefined;
    let pending!: ReturnType<App["result"]["current"]["pushGistSync"]>;
    act(() => { pending = app.result.current.pushGistSync(); });
    await waitFor(() => expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET"]));
    act(() => app.result.current.updateConfig((cfg) => ({
      ...cfg, gistSync: { ...cfg.gistSync, etag: '"edited"' },
    })));
    await act(async () => {
      gate.release(reply(200, row()));
      expect(await pending).toMatchObject({ code: "gist_sync.superseded" });
    });
    expect(app.result.current.state.config.gistSync).toMatchObject({ writeVerified: true, etag: '"edited"' });
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET"]);
  });

  it.each([
    ["legacy push", "account"],
    ["studio PATCH", "target"],
    ["studio PATCH", "same ID rebound"],
    ["legacy pull", "reauthorization"],
  ] as const)("ignores an old 401 during %s after %s", async (operation, change) => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true, etag: '"original"' };
    nativeToken = OAUTH_A;
    const app = await open();
    const preview = operation === "studio PATCH" ? await previewGist(GIST) : undefined;
    const refused = deferredResponse();
    const heldMethod = operation === "studio PATCH" ? "PATCH" : "GET";
    const requestCount = gistCalls().length;
    override = (req) => req.url === GISTS + "/" + GIST && req.method === heldMethod ? refused.response : undefined;
    let pending!: Promise<unknown>;
    act(() => {
      if (operation === "studio PATCH") {
        if (!preview || !("gistId" in preview)) throw new Error("Fixture preview failed.");
        pending = syncGist({ preview, mode: "push", acknowledged: true });
      } else if (operation === "legacy pull") {
        pending = app.result.current.pullGistSync();
      } else {
        pending = app.result.current.pushGistSync();
      }
    });
    await waitFor(() => {
      expect(gistCalls().length).toBeGreaterThan(requestCount);
      expect(gistCalls().at(-1)?.req.method).toBe(heldMethod);
    });
    if (change === "account") await signIn(app, OAUTH_B);
    if (change === "reauthorization") await signIn(app, OAUTH_A);
    if (change === "target") {
      act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: { gistId: OTHER_GIST } })));
    }
    if (change === "same ID rebound") {
      act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: undefined })));
      act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, gistSync: { gistId: GIST } })));
    }
    override = (req) => req.url === LIST ? reply(200, [row(OTHER_GIST)]) : undefined;
    const candidates = await discoverSyncGists();
    const before = app.result.current.state.config.gistSync;
    const authorization = getGistAuthorizationRevision();
    const pendingCount = gistCalls().length;
    await act(async () => {
      refused.release(reply(401));
      expect(await pending).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    });
    expect(getGistAuthorizationRevision()).toBe(authorization);
    expect(app.result.current.state.config.gistSync).toBe(before);
    expect(candidates.isCurrent()).toBe(true);
    expect(gistCalls()).toHaveLength(pendingCount);
    expect(posts()).toHaveLength(0);
  });

  it.each(["rate limit", "offline"] as const)("preserves write permission after %s during a PATCH", async (kind) => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
    storedState.config.autoGistSync = true;
    const app = await open();
    override = (req) => {
      if (req.method !== "PATCH") return undefined;
      if (kind === "offline") throw new Error("fixture transport offline");
      return reply(403, {}, { "x-ratelimit-remaining": "0" });
    };
    const authorization = getGistAuthorizationRevision();
    await act(async () => {
      expect(await app.result.current.pushGistSync()).toMatchObject({
        ok: false, code: kind === "offline" ? "gist_sync.network_error" : "gist_sync.rate_limit",
      });
    });
    expect(getGistAuthorizationRevision()).toBe(authorization);
    expect(app.result.current.state.config.gistSync).toMatchObject({ gistId: GIST, writeVerified: true });
    expect(app.result.current.state.config.autoGistSync).toBe(true);
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET", "PATCH"]);
  });

  it("revokes after an automatic GET even if its scheduler stopped, then requires a new explicit confirmation", async () => {
    storedState.config.gistSync = { gistId: GIST, ownerId: 11, writeVerified: true };
    storedState.config.autoGistSync = true;
    const app = await open();
    rememberGistAutoPending(GIST);
    noteGistPending(GIST, [{ section: "notes", key: "owner/repo" }]);
    const refused = deferredResponse();
    override = (req) => req.url.startsWith(GISTS) ? refused.response : undefined;
    let active = true;
    const request = {
      gistId: GIST, trigger: "offline" as const, push: true, isCurrent: () => active, canPush: () => active,
      onCheck: () => {}, onSync: () => {}, onApply: () => {},
    };
    const preferences = { read: () => ({}), apply: () => ({ saved: [], failed: [] }) };
    let pending!: ReturnType<typeof syncGistAutomatically>;
    act(() => { pending = syncGistAutomatically(request, preferences); });
    await waitFor(() => expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET"]));
    active = false;
    act(() => app.result.current.updateConfig((cfg) => ({ ...cfg, autoGistSync: false })));
    await act(async () => {
      refused.release(reply(401));
      expect(await pending).toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
    });
    expect(app.result.current.state.config.gistSync?.reviewRequired).toBe(true);
    expect(gistAutoPending(GIST)).toBe(false);
    expect(readGistSyncJournal().queue).toBeNull();

    override = () => undefined;
    active = true;
    await expect(syncGistAutomatically(request, preferences)).resolves.toMatchObject({ code: "gist_sync.superseded" });
    const preview = await previewGist(GIST);
    if (!("gistId" in preview)) throw new Error("Fixture preview failed.");
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET", "GET"]);
    await act(async () => {
      expect(await syncGist({ preview, mode: "push", acknowledged: true })).toMatchObject({ ok: true });
    });
    expect(gistCalls().map(({ req }) => req.method)).toEqual(["GET", "GET", "GET", "PATCH"]);
    expect(app.result.current.state.config.gistSync?.writeVerified).toBe(true);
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
