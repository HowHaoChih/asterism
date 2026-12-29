import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AsterismState,
  MemorySecretPort,
  MemoryStoragePort,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type StoragePort,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { Window as HappyWindow } from "happy-dom";
import gistRestore from "../../../../shared/gist-restore-cases.json";

const { invokeMock, listenMock } = vi.hoisted(() => ({ invokeMock: vi.fn(), listenMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));

import {
  compactStorage,
  createDesktopStateBackup,
  type DesktopDiagnosticsReport,
  exportDesktopDiagnosticsReport,
  exportMarkdownVault,
  EXTERNAL_LINK_FAILED,
  fetchTauriBootstrap,
  getDesktopRuntimeInfo,
  getDesktopStorageHealth,
  getExternalLinkFailure,
  type DesktopStorageHealth,
  installTauriExternalLinkHandler,
  isTauriRuntime,
  listDesktopStateBackups,
  readDesktopStateBackup,
  listenDesktopTrayActions,
  notifyDesktopSignals,
  openDesktopDataDir,
  openExportFolder,
  openExternalUrl,
  restoreDesktopStateBackup,
  setDesktopGlobalShortcut,
  setDesktopTraySummary,
  setDesktopUnreadBadge,
  setDesktopWindowTheme,
  type StorageCompactionReport,
  TauriHttpPort,
  TauriSecretPort,
  TauriStoragePort,
  type TauriInvoke,
  type VaultExportResult,
  type VaultFileInput,
} from "./tauri";
import { createRuntimeAdapters } from "./index";
import { BridgeHttpPort } from "./bridge";
import { BrowserStoragePort } from "./browser";
import type { LocalBridgeState } from "./bridge";

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

function bridgeState(overrides: Partial<LocalBridgeState> = {}): LocalBridgeState {
  return {
    checked: true,
    available: true,
    detectedEnvVars: [],
    hasGithubToken: false,
    followConfig: null,
    ollamaModels: [],
    ...overrides,
  };
}

/** Builds an invoke double backed by a command table. */
function fakeInvoke(handlers: Record<string, (args?: Record<string, unknown>) => unknown>) {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const fn = (async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args });
    const h = handlers[cmd];
    if (!h) throw `command ${cmd} not allowed`;
    return h(args);
  }) as TauriInvoke;
  return { fn, calls };
}

class RecordingHttp implements HttpPort {
  calls: HttpRequest[] = [];
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return { status: 200, headers: {}, text: "fallback" };
  }
}

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isTauriRuntime", () => {
  it("detects the Tauri v2 internals global only", () => {
    expect(isTauriRuntime({ __TAURI_INTERNALS__: { invoke() {} } })).toBe(true);
    expect(isTauriRuntime({ __TAURI__: {} })).toBe(false);
    expect(isTauriRuntime({})).toBe(false);
    expect(isTauriRuntime(undefined)).toBe(false);
    expect(isTauriRuntime(null)).toBe(false);
  });

  it("defaults to the global window", () => {
    vi.stubGlobal("window", {});
    expect(isTauriRuntime()).toBe(false);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    expect(isTauriRuntime()).toBe(true);
  });
});

describe("createRuntimeAdapters", () => {
  it("keeps browser + local-bridge adapters outside Tauri", () => {
    vi.stubGlobal("window", { setTimeout: realSetTimeout, clearTimeout: realClearTimeout });
    const rt = createRuntimeAdapters();
    expect(rt.mode).toBe("web");
    expect(rt.http).toBeInstanceOf(BridgeHttpPort);
    expect(rt.storage).toBeInstanceOf(BrowserStoragePort);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("switches to native ports inside Tauri and bootstraps through invoke", async () => {
    const dataset: Record<string, string> = {};
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("document", { documentElement: { dataset } });
    invokeMock.mockResolvedValue({
      available: true,
      runtime: "desktop-native",
      detectedEnvVars: ["OPENAI_API_KEY"],
      hasGithubToken: true,
      followConfig: null,
      ollamaModels: ["qwen3"],
    });
    const rt = createRuntimeAdapters();
    expect(rt.mode).toBe("desktop-native");
    expect(dataset.runtime).toBe("desktop-native");
    expect(rt.http).toBeInstanceOf(TauriHttpPort);
    expect(rt.storage).toBeInstanceOf(TauriStoragePort);
    expect(rt.secrets).toBeInstanceOf(TauriSecretPort);

    const state = await rt.bootstrap();
    expect(invokeMock).toHaveBeenCalledWith("desktop_bootstrap");
    expect(state).toEqual(
      bridgeState({ detectedEnvVars: ["OPENAI_API_KEY"], hasGithubToken: true, ollamaModels: ["qwen3"] }),
    );
  });

  it.each(["android", "ios"])("uses the native %s platform reported by bootstrap", async (platform) => {
    const dataset: Record<string, string> = {};
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    vi.stubGlobal("document", { documentElement: { dataset } });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", maxTouchPoints: 0 });
    invokeMock.mockResolvedValueOnce({ available: true, runtime: "mobile-native", platform });

    const rt = createRuntimeAdapters();
    await rt.bootstrap();

    expect(rt.mode).toBe("mobile-native");
    expect(dataset).toEqual({ runtime: "mobile-native", platform });
    expect(rt.http).toBeInstanceOf(TauriHttpPort);
    expect(rt.storage).toBeInstanceOf(TauriStoragePort);
    // A failed native write must surface rather than leaving a plaintext fallback.
    invokeMock.mockRejectedValueOnce(new Error("Mobile secret store is unavailable."));
    await expect(rt.secrets.setSecret("githubToken", "token")).rejects.toThrow("Mobile secret store is unavailable.");
  });
});

describe("fetchTauriBootstrap", () => {
  it("normalizes payload fields and never exposes extra metadata", async () => {
    invokeMock.mockResolvedValue({
      available: true,
      detectedEnvVars: ["ANTHROPIC_API_KEY", 7],
      hasGithubToken: 1,
      followConfig: { me: "octo", tastemakers: [], excluded: {}, llmProfiles: {}, defaultLlmProfile: null },
      ollamaModels: "nope",
      dataDir: "C:/Users/x/AppData/Roaming/dev.asterism.desktop",
    });
    const state = await fetchTauriBootstrap();
    expect(state).toEqual({
      checked: true,
      available: true,
      detectedEnvVars: ["ANTHROPIC_API_KEY", "7"],
      hasGithubToken: true,
      followConfig: { me: "octo", tastemakers: [], excluded: {}, llmProfiles: {}, defaultLlmProfile: null },
      ollamaModels: [],
    });
  });

  it("degrades to an unavailable state when the command fails or reports unavailable", async () => {
    invokeMock.mockRejectedValueOnce("command desktop_bootstrap not allowed");
    expect((await fetchTauriBootstrap()).available).toBe(false);
    invokeMock.mockResolvedValueOnce({ available: false });
    expect((await fetchTauriBootstrap()).available).toBe(false);
  });

  it("accepts an injected invoke", async () => {
    const { fn, calls } = fakeInvoke({ desktop_bootstrap: () => ({ available: true }) });
    const state = await fetchTauriBootstrap(fn);
    expect(state.available).toBe(true);
    expect(calls[0].cmd).toBe("desktop_bootstrap");
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe("TauriHttpPort", () => {
  const ok = { status: 200, headers: { etag: 'W/"abc"' }, text: "{}" };

  it("forwards requests natively, preserving ETag headers both ways", async () => {
    const { fn, calls } = fakeInvoke({ desktop_http_request: () => ok });
    const http = new TauriHttpPort(fn);
    const res = await http.request({
      url: "https://api.github.com/users/octo/starred",
      headers: { "If-None-Match": 'W/"abc"' },
    });
    expect(res).toEqual(ok);
    expect(calls[0].args?.req).toEqual({
      url: "https://api.github.com/users/octo/starred",
      method: "GET",
      headers: { "If-None-Match": 'W/"abc"' },
      body: undefined,
      timeoutMs: 45_000,
      auth: undefined,
    });
    expect(typeof (calls[0].args?.requestId as string)).toBe("string");
  });

  it("cancels the in-flight native request when the caller aborts", async () => {
    let rejectNative: ((err: unknown) => void) | null = null;
    const nativeRequest = new Promise((_resolve, reject) => {
      rejectNative = reject;
    });
    const { fn, calls } = fakeInvoke({
      desktop_http_request: () => nativeRequest,
      desktop_http_cancel: () => {
        rejectNative?.("Request cancelled.");
        return true;
      },
    });
    const http = new TauriHttpPort(fn);
    const controller = new AbortController();
    const pending = http.request({ url: "https://example.com/", signal: controller.signal });
    // Let the request reach the native invoke before aborting.
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toThrow(/aborted/i);
    const cancel = calls.find((c) => c.cmd === "desktop_http_cancel");
    expect(cancel).toBeDefined();
    expect(cancel?.args?.requestId).toBe(calls[0].args?.requestId as string);
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const { fn, calls } = fakeInvoke({ desktop_http_request: () => ok });
    const http = new TauriHttpPort(fn);
    const controller = new AbortController();
    controller.abort();
    await expect(
      http.request({ url: "https://example.com/", signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);
    expect(calls).toHaveLength(0);
  });

  it("requests native GitHub token injection only when the env token exists and no manual token is set", async () => {
    const { fn, calls } = fakeInvoke({ desktop_http_request: () => ok });
    const http = new TauriHttpPort(fn);
    http.setBridgeState(bridgeState({ hasGithubToken: true }));

    await http.request({ url: "https://api.github.com/user" });
    expect((calls[0].args?.req as { auth?: unknown }).auth).toEqual({ kind: "github" });

    await http.request({ url: "https://api.github.com/user", headers: { Authorization: "Bearer manual" } });
    expect((calls[1].args?.req as { auth?: unknown }).auth).toBeUndefined();

    await http.request({ url: "https://example.com/api.github.com/" });
    expect((calls[2].args?.req as { auth?: unknown }).auth).toBeUndefined();
  });

  it("passes LLM auth hints unless the caller supplied a key", async () => {
    const { fn, calls } = fakeInvoke({ desktop_http_request: () => ok });
    const http = new TauriHttpPort(fn);
    const auth = { kind: "llm" as const, envVar: "ANTHROPIC_API_KEY", headerStyle: "x-api-key" as const };

    await http.request({ url: "https://api.anthropic.com/v1/messages", method: "POST", body: "{}", auth });
    expect((calls[0].args?.req as { auth?: unknown }).auth).toEqual(auth);

    await http.request({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: { "x-api-key": "manual" },
      auth,
    });
    expect((calls[1].args?.req as { auth?: unknown }).auth).toBeUndefined();
  });

  it("detects auth headers case-insensitively and ignores blank values", async () => {
    const { fn, calls } = fakeInvoke({ desktop_http_request: () => ok });
    const http = new TauriHttpPort(fn);
    http.setBridgeState(bridgeState({ hasGithubToken: true }));
    const auth = { kind: "llm" as const, envVar: "ANTHROPIC_API_KEY", headerStyle: "x-api-key" as const };

    await http.request({ url: "https://api.github.com/user", headers: { authorization: "Bearer manual" } });
    expect((calls[0].args?.req as { auth?: unknown }).auth).toBeUndefined();

    await http.request({ url: "https://api.github.com/user", headers: { Authorization: "   " } });
    expect((calls[1].args?.req as { auth?: unknown }).auth).toEqual({ kind: "github" });

    await http.request({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: { "X-API-KEY": "manual" },
      auth,
    });
    expect((calls[2].args?.req as { auth?: unknown }).auth).toBeUndefined();

    await http.request({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: { "x-goog-api-key": "  " },
      auth,
    });
    expect((calls[3].args?.req as { auth?: unknown }).auth).toEqual(auth);
  });

  it("surfaces native policy rejections instead of silently falling back", async () => {
    const fallback = new RecordingHttp();
    const { fn } = fakeInvoke({
      desktop_http_request: () => {
        throw "Target host is a blocked private, loopback, or metadata address.";
      },
    });
    const http = new TauriHttpPort(fn, fallback);
    await expect(http.request({ url: "http://169.254.169.254/latest" })).rejects.toThrow(/blocked private/);
    expect(fallback.calls).toHaveLength(0);
  });

  it("falls back to fetch only when the Tauri IPC module cannot be loaded", async () => {
    const fallback = new RecordingHttp();
    const http = new TauriHttpPort(undefined, fallback);
    // Simulate the default loader failing by making the mocked module's invoke unusable.
    const failing = new TauriHttpPort(undefined, fallback);
    (failing as unknown as { getInvoke: () => Promise<never> }).getInvoke = () =>
      Promise.reject(new Error("no ipc"));
    const res = await failing.request({ url: "https://example.com/" });
    expect(res.text).toBe("fallback");
    expect(fallback.calls).toHaveLength(1);

    invokeMock.mockResolvedValue(ok);
    await expect(http.request({ url: "https://example.com/" })).resolves.toEqual(ok);
  });

  it("normalizes malformed native responses", async () => {
    const { fn } = fakeInvoke({ desktop_http_request: () => ({}) });
    const res = await new TauriHttpPort(fn).request({ url: "https://example.com/" });
    expect(res).toEqual({ status: 502, headers: {}, text: "" });
  });
});

describe("TauriStoragePort", () => {
  it("round-trips state and cache through native commands", async () => {
    const docs = new Map<string, unknown>();
    const { fn, calls } = fakeInvoke({
      storage_load_state: () => docs.get("state") ?? null,
      storage_save_state: (a) => void docs.set("state", a?.value),
      storage_get_cache: (a) => docs.get(`cache:${a?.key}`) ?? null,
      storage_set_cache: (a) => void docs.set(`cache:${a?.key}`, a?.entry),
    });
    const storage = new TauriStoragePort(fn, new MemoryStoragePort());
    const state = createDemoState();
    await storage.saveState(state);
    expect(await storage.loadState()).toEqual(state);

    const entry = { etag: 'W/"x"', body: [1, 2], savedAt: "2026-01-01T00:00:00Z" };
    expect(await storage.getCache("k")).toBeNull();
    await storage.setCache("k", entry);
    expect(await storage.getCache("k")).toEqual(entry);
    expect(calls.map((c) => c.cmd)).toContain("storage_set_cache");
  });

  it("migrates pre-existing webview state into native storage on first launch", async () => {
    const legacy = new MemoryStoragePort();
    const state = createDemoState();
    await legacy.saveState(state);
    const saved: unknown[] = [];
    const { fn } = fakeInvoke({
      storage_load_state: () => null,
      storage_save_state: (a) => void saved.push(a?.value),
    });
    const storage = new TauriStoragePort(fn, legacy);
    expect(await storage.loadState()).toEqual(state);
    expect(saved).toEqual([
      { __asterismEnvelope: 1, revision: 0, savedAt: 0, state },
    ]);
  });

  it("stores the revision envelope and keeps the newer of the native and webview copies", async () => {
    const nativeDocs = new Map<string, unknown>();
    const { fn, calls } = fakeInvoke({
      storage_load_state: () => nativeDocs.get("state") ?? null,
      storage_save_state: (a) => void nativeDocs.set("state", a?.value),
    });

    // A stale native copy must not win over a newer webview copy.
    const state = createDemoState();
    nativeDocs.set("state", {
      __asterismEnvelope: 1,
      revision: 1,
      savedAt: 1,
      state: { ...state, config: { ...state.config, me: "stale" } },
    });
    const webview = {
      loadState: async () => state,
      loadStateEnvelope: async () => ({
        state,
        revision: 9,
        savedAt: 9_000_000_000,
        enveloped: true,
      }),
      saveState: async () => undefined,
      getCache: async () => null,
      setCache: async () => undefined,
    } as unknown as StoragePort;

    const storage = new TauriStoragePort(fn, webview);
    const loaded = await storage.loadState();
    expect(loaded?.config.me).not.toBe("stale");

    await storage.saveState(state);
    const stored = nativeDocs.get("state") as {
      __asterismEnvelope: number;
      revision: number;
      savedAt: number;
      state: unknown;
    };
    expect(stored.__asterismEnvelope).toBe(1);
    expect(stored.revision).toBeGreaterThan(0);
    expect(stored.savedAt).toBeGreaterThan(0);
    expect(stored.state).toEqual(state);
    expect(calls.map((c) => c.cmd)).toContain("storage_save_state");
  });

  it("sends the last known native revision and refuses a stale window without mirroring it", async () => {
    // A tiny stand-in for Rust's checked save: a shared native document guarded by revision.
    let native: { revision: number; state: unknown } | null = null;
    const received: Array<number | undefined> = [];
    const handlers = {
      storage_load_state: () =>
        native ? { __asterismEnvelope: 1, revision: native.revision, savedAt: 1, state: native.state } : null,
      storage_save_state: (a?: Record<string, unknown>) => {
        const expected = a?.expectedRevision as number | undefined;
        received.push(expected);
        const stored = native?.revision ?? 0;
        if (expected !== undefined && stored > expected) {
          throw `storage_conflict: stored revision ${stored} is newer than expected ${expected}`;
        }
        const env = a?.value as { revision: number; state: unknown };
        native = { revision: env.revision, state: env.state };
      },
    };
    const mirrorSaves: AsterismState[] = [];
    const backups: AsterismState[] = [];
    const makeFallback = () =>
      ({
        loadState: async () => null,
        saveState: async (st: AsterismState) => void mirrorSaves.push(st),
        saveRecoveryBackup: async (st: AsterismState) => void backups.push(st),
        getCache: async () => null,
        setCache: async () => undefined,
      }) as unknown as StoragePort;

    const seed = createDemoState();
    await new TauriStoragePort(fakeInvoke(handlers).fn, makeFallback()).saveState(seed);

    const winner = new TauriStoragePort(fakeInvoke(handlers).fn, makeFallback());
    const stale = new TauriStoragePort(fakeInvoke(handlers).fn, makeFallback());
    await winner.loadState();
    await stale.loadState();
    await winner.saveState({ ...seed, config: { ...seed.config, me: "winner" } });
    mirrorSaves.length = 0;

    await expect(
      stale.saveState({ ...seed, config: { ...seed.config, me: "stale" } }),
    ).rejects.toMatchObject({ code: "storage_conflict" });
    expect((native as unknown as { state: AsterismState }).state.config.me).toBe("winner");
    expect(mirrorSaves).toHaveLength(0);
    expect(backups.map((b) => b.config.me)).toEqual(["stale"]);
    expect(received.every((r) => typeof r === "number")).toBe(true);

    // The winner keeps saving without false conflicts.
    await winner.saveState({ ...seed, config: { ...seed.config, me: "winner-2" } });
    expect((native as unknown as { state: AsterismState }).state.config.me).toBe("winner-2");
  });

  it("writes the webview copy back to native with the native revision it saw, never as an unchecked write", async () => {
    const state = createDemoState();
    const received: Array<Record<string, unknown> | undefined> = [];
    const { fn } = fakeInvoke({
      storage_load_state: () => ({
        __asterismEnvelope: 1,
        revision: 5,
        savedAt: 1,
        state: { ...state, config: { ...state.config, me: "native" } },
      }),
      storage_save_state: (a) => void received.push(a),
    });
    const webview = {
      loadState: async () => state,
      loadStateEnvelope: async () => ({ state, revision: 2, savedAt: 9_000_000_000, enveloped: true }),
      saveState: async () => undefined,
      getCache: async () => null,
      setCache: async () => undefined,
    } as unknown as StoragePort;
    await new TauriStoragePort(fn, webview).loadState();
    expect(received).toHaveLength(1);
    expect(received[0]?.expectedRevision).toBe(5);
  });

  describe.each(gistRestore.cases)("the Gist permission of a state: $name", ({ snapshot, restored }) => {
    const stored = snapshot as unknown as AsterismState;
    const webviewOf = (revision: number) => ({
      loadState: async () => structuredClone(stored),
      loadStateEnvelope: async () => ({ state: structuredClone(stored), revision, savedAt: revision, enveloped: true }),
      saveState: async () => undefined,
      getCache: async () => null,
      setCache: async () => undefined,
    }) as unknown as StoragePort;
    const envelope = (state: unknown, revision: number) =>
      ({ __asterismEnvelope: 1, revision, savedAt: revision, state });

    it("does not come back from the webview's copy when the native one is lost", async () => {
      const written: unknown[] = [];
      const { fn } = fakeInvoke({
        storage_load_state: () => null,
        storage_save_state: (a) => void written.push((a?.value as { state: unknown }).state),
      });
      expect(await new TauriStoragePort(fn, webviewOf(3)).loadState()).toEqual(restored);
      // Also not on the disk.
      expect(written).toEqual([restored]);
    });

    it("stays in a normal start, also after a native save that failed", async () => {
      for (const [native, webview] of [[3, 3], [4, 3], [3, 4]]) {
        const { fn } = fakeInvoke({
          storage_load_state: () => envelope(stored, native),
          storage_save_state: () => undefined,
        });
        expect(await new TauriStoragePort(fn, webviewOf(webview)).loadState()).toEqual(stored);
      }
    });
  });

  it("takes over a damaged webview copy without failing on its Gist data", async () => {
    for (const state of [{ version: 2 }, { config: null, syncQueue: [] }, { config: { gistSync: "x" }, syncQueue: { items: [null, 1] } }]) {
      const { fn } = fakeInvoke({ storage_load_state: () => null, storage_save_state: () => undefined });
      const webview = { loadState: async () => state } as unknown as StoragePort;
      expect(await new TauriStoragePort(fn, webview).loadState()).toEqual(state);
    }
  });

  it("falls back to webview storage when native commands fail", async () => {
    const fallback = new MemoryStoragePort();
    const { fn } = fakeInvoke({});
    const storage = new TauriStoragePort(fn, fallback);
    const state = createDemoState();
    await storage.saveState(state);
    expect(await fallback.loadState()).toEqual(state);
    expect(await storage.loadState()).toEqual(state);
    await storage.setCache("k", { body: 1, savedAt: "now" });
    expect(await storage.getCache("k")).toEqual({ body: 1, savedAt: "now" });
  });
});

describe("TauriSecretPort", () => {
  it("stores secrets in the OS keychain and scrubs plaintext fallback copies", async () => {
    const keychain = new Map<string, string>();
    const { fn } = fakeInvoke({
      secret_get: (a) => keychain.get(String(a?.key)) ?? "",
      secret_set: (a) => void keychain.set(String(a?.key), String(a?.value)),
      secret_clear: (a) => void keychain.delete(String(a?.key)),
    });
    const fallback = new MemorySecretPort();
    await fallback.setSecret("github_token", "old-plaintext");
    const secrets = new TauriSecretPort(fn, fallback);

    await secrets.setSecret("github_token", "ghp_new");
    expect(keychain.get("github_token")).toBe("ghp_new");
    expect(await fallback.getSecret("github_token")).toBe("");
    expect(await secrets.getSecret("github_token")).toBe("ghp_new");

    await secrets.clearSecret("github_token");
    expect(await secrets.getSecret("github_token")).toBe("");
  });

  it("falls back to webview storage when the keychain is unavailable", async () => {
    const fallback = new MemorySecretPort();
    const { fn } = fakeInvoke({});
    const secrets = new TauriSecretPort(fn, fallback);
    await secrets.setSecret("llm_api_key", "sk-1");
    expect(await secrets.getSecret("llm_api_key")).toBe("sk-1");
    await secrets.clearSecret("llm_api_key");
    expect(await secrets.getSecret("llm_api_key")).toBe("");
  });

  it("keeps OAuth tokens out of the desktop fallback when the keychain rejects a write", async () => {
    const fallback = new MemorySecretPort();
    const { fn } = fakeInvoke({});
    const secrets = new TauriSecretPort(fn, fallback);
    await expect(secrets.setSecret("github_token", "gho_mock_credential", true)).rejects.toBeDefined();
    expect(await fallback.getSecret("github_token")).toBe("");
  });

  it("uses the mocked @tauri-apps/api/core invoke by default", async () => {
    invokeMock.mockResolvedValue("from-keychain");
    const secrets = new TauriSecretPort(undefined, new MemorySecretPort());
    expect(await secrets.getSecret("github_token")).toBe("from-keychain");
    expect(invokeMock).toHaveBeenCalledWith("secret_get", { key: "github_token" });
  });
});

describe("setDesktopUnreadBadge", () => {
  it("is a no-op outside the Tauri runtime", async () => {
    await expect(setDesktopUnreadBadge(5)).resolves.toBe(false);
    vi.stubGlobal("window", {});
    await expect(setDesktopUnreadBadge(5)).resolves.toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("invokes the native command inside Tauri", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValue(undefined);
    await expect(setDesktopUnreadBadge(5)).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("desktop_set_window_badge", { count: 5 });
  });

  it("sanitizes counts to the u32 the command accepts", async () => {
    const { fn, calls } = fakeInvoke({ desktop_set_window_badge: () => undefined });
    for (const value of [-3, 2.9, Number.NaN, Number.POSITIVE_INFINITY, 1e12]) {
      await setDesktopUnreadBadge(value, fn);
    }
    expect(calls.map((c) => c.args?.count)).toEqual([0, 2, 0, 0, 0xffff_ffff]);
  });

  it("swallows native failures", async () => {
    const { fn } = fakeInvoke({});
    await expect(setDesktopUnreadBadge(1, fn)).resolves.toBe(false);
  });
});

describe("setDesktopWindowTheme", () => {
  it("is a silent no-op outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    await expect(setDesktopWindowTheme("dark")).resolves.toBeUndefined();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it.each(["dark", "light", "system"] as const)("passes %s to the native command", async (theme) => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValue(undefined);
    await setDesktopWindowTheme(theme);
    expect(invokeMock).toHaveBeenCalledWith("desktop_set_window_theme", { theme });
  });

  it("swallows native failures", async () => {
    const { fn } = fakeInvoke({});
    await expect(setDesktopWindowTheme("light", fn)).resolves.toBeUndefined();
  });
});

describe("setDesktopTraySummary", () => {
  it("is a silent no-op outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    await expect(setDesktopTraySummary(5, "Sync failed")).resolves.toBeUndefined();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("sends the selected tray language with or without a status", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValue(undefined);
    await setDesktopTraySummary(12, "Sync failed", "en");
    await setDesktopTraySummary(12, undefined, "ja");
    await setDesktopTraySummary(0);
    expect(invokeMock.mock.calls).toEqual([
      ["desktop_set_tray_summary", { unreadCount: 12, statusText: "Sync failed", locale: "en" }],
      ["desktop_set_tray_summary", { unreadCount: 12, statusText: null, locale: "ja" }],
      ["desktop_set_tray_summary", { unreadCount: 0, statusText: null, locale: null }],
    ]);
  });

  it("sanitizes counts and swallows native failures", async () => {
    const { fn, calls } = fakeInvoke({});
    for (const value of [-3, 2.9, Number.NaN, 1e12]) {
      await expect(setDesktopTraySummary(value, undefined, undefined, fn)).resolves.toBeUndefined();
    }
    expect(calls.map((c) => c.args?.unreadCount)).toEqual([0, 2, 0, 0xffff_ffff]);
  });
});

describe("listenDesktopTrayActions", () => {
  it("is a no-op outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    const stop = await listenDesktopTrayActions(vi.fn());
    expect(stop()).toBeUndefined();
    expect(listenMock).not.toHaveBeenCalled();
  });

  it("forwards valid actions only and returns the native unlisten", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);
    const handler = vi.fn();
    const stop = await listenDesktopTrayActions(handler);
    expect(listenMock).toHaveBeenCalledExactlyOnceWith("asterism:tray-action", expect.any(Function));

    const emit = listenMock.mock.calls[0][1] as (event: { payload: unknown }) => void;
    const valid = [
      { kind: "navigate", view: "explore" },
      { kind: "navigate", view: "library" },
      { kind: "navigate", view: "people" },
      { kind: "sync" },
    ];
    const invalid = [
      null,
      undefined,
      "sync",
      {},
      { kind: "quit" },
      { kind: "navigate" },
      { kind: "navigate", view: "settings" },
      { kind: "navigate", view: ["explore"] },
    ];
    for (const payload of [...invalid, ...valid]) emit({ payload });
    expect(handler.mock.calls).toEqual(valid.map((action) => [action]));

    stop();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("resolves to a no-op when the shell refuses the subscription", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    listenMock.mockRejectedValue("event.listen not allowed");
    const stop = await listenDesktopTrayActions(vi.fn());
    expect(stop()).toBeUndefined();
  });
});

describe("notifyDesktopSignals", () => {
  it("is a no-op outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    await expect(notifyDesktopSignals("Asterism", "2 new signals")).resolves.toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("invokes the native command inside Tauri and swallows failures", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValueOnce(true);
    await expect(notifyDesktopSignals("Asterism", "2 new signals")).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("desktop_notify_signals", {
      title: "Asterism",
      body: "2 new signals",
    });
    invokeMock.mockRejectedValueOnce("show notification failed");
    await expect(notifyDesktopSignals("Asterism", "2 new signals")).resolves.toBe(false);
  });

  it.each([
    ["sent", true],
    ["scheduled", true],
    ["permission-not-determined", false],
    ["permission-denied", false],
    ["permission-unavailable", false],
  ])("handles the native %s status", async (status, sent) => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValueOnce({ status });
    await expect(notifyDesktopSignals("Asterism", "2 new signals")).resolves.toBe(sent);
  });
});

describe("data folder, global shortcut and runtime info", () => {
  const info = {
    appVersion: "0.1.0",
    platform: "windows",
    arch: "x86_64",
    dataDirDisplay: "~/data",
    trayAvailable: true,
    globalShortcut: null,
  };

  it("calls nothing outside the Tauri runtime", async () => {
    vi.stubGlobal("window", {});
    await expect(openDesktopDataDir()).resolves.toBeNull();
    await expect(getDesktopRuntimeInfo()).resolves.toBeNull();
    await expect(setDesktopGlobalShortcut("Alt+Shift+A")).resolves.toMatchObject({
      ok: false,
      code: "shortcut_unavailable",
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("returns what the native commands answer", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockResolvedValueOnce("C:/data").mockResolvedValueOnce(info);
    await expect(openDesktopDataDir()).resolves.toBe("C:/data");
    await expect(getDesktopRuntimeInfo()).resolves.toEqual(info);
    expect(invokeMock.mock.calls).toEqual([["desktop_open_data_dir"], ["desktop_runtime_info"]]);
  });

  it("resolves to null when a native command fails", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    invokeMock.mockRejectedValue("Could not open the data folder: denied");
    await expect(openDesktopDataDir()).resolves.toBeNull();
    await expect(getDesktopRuntimeInfo()).resolves.toBeNull();
  });

  it("sets and clears the shortcut", async () => {
    const { fn, calls } = fakeInvoke({
      desktop_set_global_shortcut: (args) => (args?.shortcut ? "CommandOrControl+Shift+A" : null),
    });
    await expect(setDesktopGlobalShortcut("shift+ctrl+a", fn)).resolves.toEqual({
      ok: true,
      shortcut: "CommandOrControl+Shift+A",
    });
    await expect(setDesktopGlobalShortcut(null, fn)).resolves.toEqual({ ok: true, shortcut: null });
    expect(calls.map((call) => call.args)).toEqual([
      { shortcut: "shift+ctrl+a" },
      { shortcut: null },
    ]);
  });

  it("splits the error code from the message", async () => {
    const failWith = (error: unknown) =>
      setDesktopGlobalShortcut("Alt+A", (async () => {
        throw error;
      }) as TauriInvoke);
    await expect(failWith("shortcut_in_use: Taken: try another.")).resolves.toEqual({
      ok: false,
      code: "shortcut_in_use",
      message: "Taken: try another.",
    });
    await expect(failWith(new Error("ipc: closed"))).resolves.toEqual({
      ok: false,
      code: "shortcut_failed",
      message: "ipc: closed",
    });
  });
});

describe("storage health", () => {
  const report: DesktopStorageHealth = {
    stateExists: true,
    stateBytes: 2048,
    stateRevision: 12,
    hasCorruptState: false,
    backupCount: 2,
    backupTotalBytes: 4096,
    maxBackups: 5,
    cacheEntryCount: 3,
    cacheTotalBytes: 900,
    cacheMaxEntries: 2000,
    cacheMaxBytes: 134_217_728,
    tempFileCount: 0,
  };

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    expect(await getDesktopStorageHealth()).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("returns the native report and passes no arguments", async () => {
    const { fn, calls } = fakeInvoke({ get_storage_health: () => report });
    expect(await getDesktopStorageHealth(fn)).toEqual(report);
    expect(calls).toEqual([{ cmd: "get_storage_health", args: undefined }]);
  });

  it("resolves to null when the command fails or answers nothing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await getDesktopStorageHealth(fakeInvoke({}).fn)).toBeNull();
    expect(await getDesktopStorageHealth(fakeInvoke({ get_storage_health: () => null }).fn)).toBeNull();
    warnSpy.mockRestore();
  });
});

describe("storage compaction", () => {
  const report: StorageCompactionReport = {
    maxAgeDays: 30,
    removedCacheFiles: 4,
    removedTempFiles: 1,
    prunedBackupFiles: 0,
    freedBytes: 4096,
    remainingCacheBytes: 900,
    remainingBackupCount: 5,
  };

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    expect(await compactStorage()).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("returns the native report and leaves the default age to the native side", async () => {
    const { fn, calls } = fakeInvoke({ compact_storage: () => report });
    expect(await compactStorage(undefined, fn)).toEqual(report);
    expect(calls).toEqual([{ cmd: "compact_storage", args: { maxAgeDays: null } }]);
  });

  it.each([
    [7, 7],
    [7.9, 7],
    [0, 1],
    [-5, 1],
    [365, 365],
    [366, 365],
    [Infinity, 365],
    [NaN, null],
  ])("turns an age of %s days into %s", async (given, sent) => {
    const { fn, calls } = fakeInvoke({ compact_storage: () => report });
    await compactStorage(given, fn);
    expect(calls[0].args).toEqual({ maxAgeDays: sent });
  });

  it("resolves to null when the command fails or answers nothing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await compactStorage(30, fakeInvoke({}).fn)).toBeNull();
    expect(await compactStorage(30, fakeInvoke({ compact_storage: () => null }).fn)).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe("notes vault export", () => {
  const files: VaultFileInput[] = [
    { relativePath: "INDEX.md", content: "# Index" },
    { relativePath: "topics/rust.md", content: "# Rust" },
  ];
  const result: VaultExportResult = {
    folderName: "Notes-20261224-103000Z",
    fileCount: 2,
    totalBytes: 13,
  };

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    expect(await exportMarkdownVault(files)).toMatchObject({ ok: false, code: "vault_unavailable" });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("sends the title and only the documented fields of each file", async () => {
    const { fn, calls } = fakeInvoke({ export_markdown_vault: () => result });
    const extended = files.map((file) => ({ ...file, note: "not for the shell" }));
    expect(await exportMarkdownVault(extended, "Notes", fn)).toEqual({ ok: true, ...result });
    expect(calls).toEqual([{ cmd: "export_markdown_vault", args: { vaultName: "Notes", files } }]);
  });

  it("leaves a missing title to the native side", async () => {
    const { fn, calls } = fakeInvoke({ export_markdown_vault: () => result });
    await exportMarkdownVault(files, undefined, fn);
    expect(calls[0].args).toMatchObject({ vaultName: null });
  });

  it("splits the error code from the message", async () => {
    const failWith = (error: unknown) =>
      exportMarkdownVault(files, "Notes", (async () => {
        throw error;
      }) as TauriInvoke);
    expect(await failWith("vault_too_large: the vault exceeds the total size limit")).toEqual({
      ok: false,
      code: "vault_too_large",
      message: "the vault exceeds the total size limit",
    });
    expect(await failWith(new Error("ipc: closed"))).toEqual({
      ok: false,
      code: "vault_failed",
      message: "ipc: closed",
    });
  });

  it.each([null, {}, { ...result, folderName: 7 }, { folderName: "x" }])(
    "reports the unexpected answer %j as a failure",
    async (answer) => {
      const { fn } = fakeInvoke({ export_markdown_vault: () => answer });
      expect(await exportMarkdownVault(files, "Notes", fn)).toMatchObject({
        ok: false,
        code: "vault_failed",
      });
    },
  );
});

describe("opening an exported vault", () => {
  const folderName = "Notes-20261224-103000Z";

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    expect(await openExportFolder(folderName)).toMatchObject({
      ok: false,
      code: "export_folder_unavailable",
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("sends the folder name and nothing else", async () => {
    const { fn, calls } = fakeInvoke({ open_export_folder: () => null });
    expect(await openExportFolder(folderName, fn)).toEqual({ ok: true });
    expect(calls).toEqual([{ cmd: "open_export_folder", args: { folderName } }]);
  });

  it.each([
    [
      "export_folder_missing: the export folder does not exist",
      "export_folder_missing",
      "the export folder does not exist",
    ],
    [new Error("ipc: closed"), "export_folder_failed", "ipc: closed"],
    ["vault_io: something else", "export_folder_failed", "vault_io: something else"],
  ])("splits the error %s into a code and a message", async (error, code, message) => {
    const fail = (async () => {
      throw error;
    }) as TauriInvoke;
    expect(await openExportFolder(folderName, fail)).toEqual({ ok: false, code, message });
  });
});

describe("diagnostics report", () => {
  const report: DesktopDiagnosticsReport = {
    generatedUnixMs: 1_700_000_000_500,
    appVersion: "0.1.0",
    os: "windows",
    arch: "x86_64",
    storageHealth: null,
    recentErrors: [
      {
        timestampUnixMs: 1_700_000_000_000,
        subsystem: "storage",
        code: "state_save_failed",
        message: "storage write failed: disk full",
      },
    ],
  };

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    expect(await exportDesktopDiagnosticsReport()).toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("returns the native report and passes no arguments", async () => {
    const { fn, calls } = fakeInvoke({ export_diagnostics_report: () => report });
    expect(await exportDesktopDiagnosticsReport(fn)).toEqual(report);
    expect(calls).toEqual([{ cmd: "export_diagnostics_report", args: undefined }]);
  });

  it("resolves to null when the command fails or answers nothing", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await exportDesktopDiagnosticsReport(fakeInvoke({}).fn)).toBeNull();
    const silent = fakeInvoke({ export_diagnostics_report: () => null }).fn;
    expect(await exportDesktopDiagnosticsReport(silent)).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

describe("state backups", () => {
  const entry = { id: "state-backup-1700000000000.json", sizeBytes: 42, createdUnixMs: 1_700_000_000_000 };

  it("calls nothing outside the Tauri runtime", async () => {
    invokeMock.mockReset();
    const unavailable = { ok: false, code: "backup_unavailable" };
    expect(await listDesktopStateBackups()).toBeNull();
    expect(await readDesktopStateBackup(entry.id)).toMatchObject(unavailable);
    expect(await createDesktopStateBackup()).toMatchObject(unavailable);
    expect(await restoreDesktopStateBackup(entry.id)).toMatchObject(unavailable);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("lists snapshots and drops malformed entries", async () => {
    const { fn, calls } = fakeInvoke({
      list_state_backups: () => [entry, null, "x", { id: 1 }, { ...entry, sizeBytes: "42" }],
    });
    expect(await listDesktopStateBackups(fn)).toEqual([entry]);
    expect(calls.map((c) => c.cmd)).toEqual(["list_state_backups"]);
    expect(await listDesktopStateBackups(fakeInvoke({ list_state_backups: () => "x" }).fn)).toBeNull();
  });

  it("resolves to null when listing fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await listDesktopStateBackups(fakeInvoke({}).fn)).toBeNull();
    warnSpy.mockRestore();
  });

  it("creates and restores snapshots", async () => {
    const { fn, calls } = fakeInvoke({
      create_state_backup: () => entry,
      restore_state_backup: () => ({ undo: entry, revision: 8 }),
    });
    expect(await createDesktopStateBackup(fn)).toEqual({ ok: true, backup: entry });
    expect(await restoreDesktopStateBackup(entry.id, fn)).toEqual({ ok: true, undo: entry, revision: 8 });
    expect(calls[1]).toEqual({ cmd: "restore_state_backup", args: { id: entry.id } });
    const first = fakeInvoke({ restore_state_backup: () => ({ undo: null, revision: 1 }) }).fn;
    expect(await restoreDesktopStateBackup(entry.id, first)).toEqual({ ok: true, undo: null, revision: 1 });
  });

  it("reads the state inside a snapshot, with or without an envelope", async () => {
    const state = createDemoState();
    const enveloped = { __asterismEnvelope: 1, revision: 3, savedAt: 5, state };
    const { fn, calls } = fakeInvoke({ read_state_backup: () => enveloped });
    expect(await readDesktopStateBackup(entry.id, fn)).toEqual({ ok: true, state });
    expect(calls).toEqual([{ cmd: "read_state_backup", args: { id: entry.id } }]);
    const legacy = fakeInvoke({ read_state_backup: () => state }).fn;
    expect(await readDesktopStateBackup(entry.id, legacy)).toEqual({ ok: true, state });
    const foreign = fakeInvoke({ read_state_backup: () => ({ hello: 1 }) }).fn;
    expect(await readDesktopStateBackup(entry.id, foreign)).toMatchObject({
      ok: false,
      code: "backup_invalid_data",
    });
  });

  it("splits the error code from the message and reports unexpected answers", async () => {
    const failing = (error: string) =>
      fakeInvoke({
        restore_state_backup: () => {
          throw error;
        },
      }).fn;
    expect(await restoreDesktopStateBackup("x", failing("backup_invalid_id: invalid backup id"))).toEqual({
      ok: false,
      code: "backup_invalid_id",
      message: "invalid backup id",
    });
    expect(await restoreDesktopStateBackup("x", failing("boom"))).toEqual({
      ok: false,
      code: "backup_failed",
      message: "boom",
    });
    const odd = fakeInvoke({ create_state_backup: () => null, restore_state_backup: () => ({}) }).fn;
    expect(await createDesktopStateBackup(odd)).toMatchObject({ ok: false, code: "backup_failed" });
    expect(await restoreDesktopStateBackup("x", odd)).toMatchObject({ ok: false, code: "backup_failed" });
  });

  it("waits for a running save and its mirror, and holds back later saves", async () => {
    const order: string[] = [];
    let finishMirror = (): void => undefined;
    let finishRestore = (): void => undefined;
    const { fn } = fakeInvoke({
      storage_save_state: () => void order.push("save"),
      restore_state_backup: () => {
        order.push("restore");
        return new Promise((resolve) => {
          finishRestore = () => resolve({ undo: null, revision: 9 });
        });
      },
    });
    const mirror = new MemoryStoragePort();
    vi.spyOn(mirror, "saveState").mockImplementation(() => {
      order.push("mirror");
      return new Promise((resolve) => {
        finishMirror = resolve;
      });
    });
    const port = new TauriStoragePort(fn, mirror);
    const settle = () => new Promise((resolve) => realSetTimeout(resolve, 0));

    const first = port.saveState(createDemoState());
    await settle();
    const restore = restoreDesktopStateBackup(entry.id, fn);
    const second = port.saveState(createDemoState());
    await settle();
    expect(order).toEqual(["save", "mirror"]);

    finishMirror();
    await first;
    await settle();
    expect(order).toEqual(["save", "mirror", "restore"]);

    finishRestore();
    expect(await restore).toMatchObject({ ok: true, revision: 9 });
    await settle();
    expect(order).toEqual(["save", "mirror", "restore", "save", "mirror"]);
    finishMirror();
    await second;
  });

  it("lets saves continue after a failed restore", async () => {
    const { fn, calls } = fakeInvoke({ storage_save_state: () => undefined });
    expect(await restoreDesktopStateBackup(entry.id, fn)).toMatchObject({ ok: false });
    await new TauriStoragePort(fn, new MemoryStoragePort()).saveState(createDemoState());
    expect(calls.at(-1)?.cmd).toBe("storage_save_state");
  });
});

describe("external links", () => {
  const COMMAND = "desktop_open_external_url";
  let page: HappyWindow;
  let target: Window;
  let nativeOpen: ReturnType<typeof vi.fn>;
  let uninstall: () => void;
  let calls: Array<{ cmd: string; args?: Record<string, unknown> }>;
  let invoke: TauriInvoke;

  beforeEach(() => {
    page = new HappyWindow({ url: "http://tauri.localhost/index.html" });
    target = page as unknown as Window;
    Object.assign(target, { __TAURI_INTERNALS__: {} });
    nativeOpen = vi.fn(() => null);
    target.open = nativeOpen as unknown as Window["open"];
    ({ fn: invoke, calls } = fakeInvoke({ [COMMAND]: () => undefined }));
    uninstall = installTauriExternalLinkHandler(target, invoke);
  });

  afterEach(async () => {
    uninstall();
    await page.happyDOM.close();
  });

  const flush = () => new Promise((resolve) => realSetTimeout(resolve, 0));

  /** Clicks the innermost element of `html` and reports whether the default was prevented. */
  async function click(html: string, init: { button?: number } = {}): Promise<boolean> {
    target.document.body.innerHTML = html;
    let node: Element = target.document.body;
    while (node.firstElementChild) node = node.firstElementChild;
    let prevented = false;
    // happy-dom runs an anchor's default action through `window.open`, which real webviews do
    // not. Record what the adapter decided, then cancel that default.
    const settle = (event: Event) => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    };
    target.addEventListener("click", settle);
    const event = new page.MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    node.dispatchEvent(event as unknown as Event);
    target.removeEventListener("click", settle);
    await flush();
    return prevented;
  }

  it("opens an external link in the system browser, even from a nested element", async () => {
    const prevented = await click(
      '<a href="https://github.com/antfu" target="_blank"><span>@antfu</span></a>',
    );
    expect(prevented).toBe(true);
    expect(calls).toEqual([{ cmd: COMMAND, args: { url: "https://github.com/antfu" } }]);
  });

  it("leaves internal, hash, non-web and non-primary clicks alone", async () => {
    for (const html of [
      '<a href="/settings">settings</a>',
      '<a href="#main">skip</a>',
      '<a href="#main" target="_blank">skip</a>',
      '<a href="mailto:a@example.com">mail</a>',
      '<a href="file:///etc/passwd" target="_blank">file</a>',
      "<a>no href</a>",
    ]) {
      expect(await click(html), html).toBe(false);
    }
    expect(await click('<a href="https://github.com/antfu">x</a>', { button: 1 })).toBe(false);
    expect(calls).toEqual([]);
  });

  it("respects an event that an earlier handler already prevented", async () => {
    target.addEventListener("click", (event) => event.preventDefault(), true);
    await click('<a href="https://github.com/antfu">x</a>');
    expect(calls).toEqual([]);
  });

  it("routes window.open (the `O` shortcut) to the system browser", async () => {
    expect(target.open("https://github.com/org/repo", "_blank", "noopener,noreferrer")).toBeNull();
    await flush();
    expect(calls).toEqual([{ cmd: COMMAND, args: { url: "https://github.com/org/repo" } }]);
    expect(nativeOpen).not.toHaveBeenCalled();
  });

  it("never sends non-web or credentialed URLs to the native command", async () => {
    for (const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,hi",
      "custom-app://open",
      "https://user:pass@github.com",
      "/relative",
    ]) {
      target.open(url);
      await expect(openExternalUrl(url, invoke)).resolves.toBe(false);
    }
    await flush();
    expect(calls).toEqual([]);
  });

  it("binds once and uninstalls cleanly", async () => {
    expect(installTauriExternalLinkHandler(target, invoke)).toBe(uninstall);
    await click('<a href="https://github.com/antfu">x</a>');
    expect(calls).toHaveLength(1);

    uninstall();
    expect(target.open).toBe(nativeOpen);
    await click('<a href="https://github.com/antfu">x</a>');
    expect(calls).toHaveLength(1);
  });

  it("does nothing outside the Tauri runtime", () => {
    const plain = new HappyWindow() as unknown as Window;
    const original = plain.open;
    installTauriExternalLinkHandler(plain, invoke);
    expect(plain.open).toBe(original);
  });

  it("reports native failures without rejecting", async () => {
    const { fn } = fakeInvoke({});
    await expect(openExternalUrl("https://github.com", fn)).resolves.toBe(false);
  });

  it("announces a failed link without its URL and allows one retry", async () => {
    uninstall();
    ({ fn: invoke, calls } = fakeInvoke({
      [COMMAND]: () => { throw new Error("fixture URL and query"); },
    }));
    uninstall = installTauriExternalLinkHandler(target, invoke);
    const notices: Event[] = [];
    target.addEventListener(EXTERNAL_LINK_FAILED, (event) => notices.push(event));

    const url = "https://example.invalid/?fixture=test-only";
    target.open(url, "_blank");
    target.open(url, "_blank");
    await flush();
    expect(calls).toHaveLength(1);
    expect(notices).toHaveLength(1);
    expect(notices[0]).not.toHaveProperty("detail");
    const failure = getExternalLinkFailure(target)!;
    expect(await failure.retry()).toBe(false);
    expect(await failure.retry()).toBe(false);
    expect(calls).toEqual(Array(2).fill({ cmd: COMMAND, args: { url } }));
    expect(getExternalLinkFailure(target)).toBe(failure);
    failure.dismiss();
    expect(getExternalLinkFailure(target)).toBeUndefined();
  });
});
