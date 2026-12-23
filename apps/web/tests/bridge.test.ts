import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpRequest } from "@asterism/core";
import {
  BridgeHttpPort,
  fetchLocalBootstrap,
  type LocalBridgeState,
} from "../src/adapters/bridge";
import { BrowserSecretPort, BrowserStoragePort } from "../src/adapters/browser";
import { createDemoState } from "@asterism/core/demo";

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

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

beforeEach(() => {
  vi.stubGlobal("window", {
    setTimeout: realSetTimeout,
    clearTimeout: realClearTimeout,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchLocalBootstrap", () => {
  it("returns available state with normalized fields", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        available: true,
        detectedEnvVars: ["OPENAI_API_KEY", 123],
        hasGithubToken: true,
        followConfig: { me: "tester", tastemakers: [], excluded: {}, llmProfiles: {}, defaultLlmProfile: null },
        ollamaModels: ["llama3"],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const state = await fetchLocalBootstrap();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/local/bootstrap",
      expect.objectContaining({ method: "GET", cache: "no-store" }),
    );
    expect(state).toEqual({
      checked: true,
      available: true,
      detectedEnvVars: ["OPENAI_API_KEY", "123"],
      hasGithubToken: true,
      followConfig: { me: "tester", tastemakers: [], excluded: {}, llmProfiles: {}, defaultLlmProfile: null },
      ollamaModels: ["llama3"],
    });
  });

  it("returns unavailable state when the endpoint is not ok", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "nope" }, { status: 404 })));
    const state = await fetchLocalBootstrap();
    expect(state).toEqual({
      checked: true,
      available: false,
      detectedEnvVars: [],
      hasGithubToken: false,
      followConfig: null,
      ollamaModels: [],
    });
  });

  it("rejects non-JSON responses (e.g. static SPA fallback HTML)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })),
    );
    const state = await fetchLocalBootstrap();
    expect(state.available).toBe(false);
    expect(state.checked).toBe(true);
  });

  it("returns unavailable state when available is not true", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ available: false })));
    expect((await fetchLocalBootstrap()).available).toBe(false);
  });

  it("returns unavailable state on network failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    const state = await fetchLocalBootstrap();
    expect(state.available).toBe(false);
    expect(state.checked).toBe(true);
  });
});

describe("BridgeHttpPort", () => {
  it("falls back to direct fetch when bridge is unavailable", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("hello", { status: 200, headers: { "X-Test": "yes" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const port = new BridgeHttpPort();
    const res = await port.request({
      url: "https://example.com/data",
      method: "POST",
      headers: { "X-A": "1" },
      body: "payload",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/data",
      expect.objectContaining({
        method: "POST",
        headers: { "X-A": "1" },
        body: "payload",
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers["x-test"]).toBe("yes");
    expect(res.text).toBe("hello");
  });

  it("falls back before any bridge state is set", async () => {
    const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const port = new BridgeHttpPort();
    await port.request({ url: "https://api.github.com/user" });
    expect(fetchMock).toHaveBeenCalledWith("https://api.github.com/user", expect.any(Object));
  });

  it("proxies LLM requests through /api/local/proxy and passes auth hint", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ status: 200, headers: { "x-request-id": "r1" }, text: '{"ok":true}' }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState({ detectedEnvVars: ["OPENAI_API_KEY"] }));
    const req: HttpRequest = {
      url: "https://api.openai.com/v1/responses",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"model":"x"}',
      auth: { kind: "llm", envVar: "OPENAI_API_KEY", headerStyle: "bearer" },
    };
    const res = await port.request(req);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/local/proxy");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      url: req.url,
      method: "POST",
      headers: req.headers,
      body: req.body,
      timeoutMs: 45_000,
      auth: { kind: "llm", envVar: "OPENAI_API_KEY", headerStyle: "bearer" },
    });
    expect(res).toEqual({ status: 200, headers: { "x-request-id": "r1" }, text: '{"ok":true}' });
  });

  it("omits auth hint when caller supplied a manual LLM key header", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ status: 200, text: "{}" }));
    vi.stubGlobal("fetch", fetchMock);
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState());

    await port.request({
      url: "https://api.openai.com/v1/responses",
      headers: { Authorization: "Bearer sk-manual" },
      auth: { kind: "llm", envVar: "OPENAI_API_KEY" },
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).auth).toBeUndefined();
  });

  it("proxies unauthenticated GitHub API calls with server token when available", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ status: 200, headers: {}, text: "[]" }));
    vi.stubGlobal("fetch", fetchMock);
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState({ hasGithubToken: true }));

    await port.request({ url: "https://api.github.com/users/me/starred", headers: { Accept: "application/json" } });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/local/proxy");
    expect(JSON.parse(String(init.body)).auth).toEqual({ kind: "github" });
  });

  it("does not proxy GitHub calls that already carry auth or when no token exists", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState({ hasGithubToken: true }));

    await port.request({
      url: "https://api.github.com/users/me/starred",
      headers: { authorization: "Bearer ghp_manual" },
    });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/users/me/starred");

    port.setBridgeState(bridgeState({ hasGithubToken: false }));
    await port.request({ url: "https://api.github.com/rate_limit" });
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.github.com/rate_limit");
  });

  it("does not proxy non-GitHub, non-LLM URLs even when bridge is available", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState({ hasGithubToken: true }));

    await port.request({ url: "https://raw.githubusercontent.com/a/b/main/README.md" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://raw.githubusercontent.com/a/b/main/README.md");
  });

  it("surfaces proxy JSON error messages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: "Target not allowed" }, { status: 403 })),
    );
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState());
    await expect(
      port.request({ url: "https://api.openai.com/v1/responses", auth: { kind: "llm" } }),
    ).rejects.toThrow("Target not allowed");
  });

  it("uses a generic error message for non-JSON proxy failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad gateway", { status: 500 })));
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState());
    await expect(
      port.request({ url: "https://api.openai.com/v1/responses", auth: { kind: "llm" } }),
    ).rejects.toThrow("Local Bridge HTTP 500");
  });

  it("normalizes malformed successful proxy payloads to safe defaults", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse("not json at all")));
    const port = new BridgeHttpPort();
    port.setBridgeState(bridgeState());
    const res = await port.request({ url: "https://api.openai.com/v1/responses", auth: { kind: "llm" } });
    expect(res).toEqual({ status: 502, headers: {}, text: "" });
  });
});

describe("browser adapters fallback behavior", () => {
  it("BrowserSecretPort stores, trims, and clears secrets via localStorage", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const secrets = new BrowserSecretPort();
    await secrets.setSecret("github_token", "  ghp_abc  ");
    expect(store.get("asterism_secret_github_token")).toBe("ghp_abc");
    expect(await secrets.getSecret("github_token")).toBe("ghp_abc");

    await secrets.setSecret("github_token", "   ");
    expect(store.has("asterism_secret_github_token")).toBe(false);
    await secrets.setSecret("github_token", "ghp_xyz");
    await secrets.clearSecret("github_token");
    expect(await secrets.getSecret("github_token")).toBe("");
  });

  it("BrowserStoragePort falls back to localStorage when IndexedDB is unavailable", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal("indexedDB", undefined);

    const storage = new BrowserStoragePort();
    expect(await storage.loadState()).toBeNull();

    const demo = createDemoState();
    await storage.saveState(demo);
    const loaded = await storage.loadState();
    expect(loaded?.config.mode).toBe(demo.config.mode);
    expect(loaded?.repos).toEqual(demo.repos);

    expect(await storage.getCache("missing")).toBeNull();
    await expect(storage.setCache("k", { body: {}, savedAt: "now" })).resolves.toBeUndefined();
  });
});
