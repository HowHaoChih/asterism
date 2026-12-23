import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PROXY_RESPONSE_BYTES,
  clearFollowConfigCache,
  collectAllowedLlmOrigins,
  createLocalBridgeMiddleware,
  isAllowedGithubFollowWrite,
  isAllowedGithubGistWrite,
  isAllowedGithubStarWrite,
  isBlockedIpAddress,
  isValidEnvVarName,
  normalizeHostname,
  parseLocalFollowConfig,
  readLocalFollowConfig,
  SECRET_REDACTION_PLACEHOLDER,
  redactSecrets,
  resolveGithubToken,
  resolveInjectedAuthHeaders,
  validateProxyTarget,
  validateProxyTargetWithDns,
  type DnsLookupFn,
  type LocalBridgeOptions,
  type LocalFollowConfigSummary,
  type LocalLlmProfileSummary,
} from "../server/local-bridge";

function makeFollowConfig(
  profiles: Record<string, Partial<LocalLlmProfileSummary>>,
  defaultProfile: string | null = null,
): LocalFollowConfigSummary {
  const llmProfiles: Record<string, LocalLlmProfileSummary> = {};
  for (const [name, p] of Object.entries(profiles)) {
    llmProfiles[name] = {
      name,
      protocol: p.protocol ?? "openai-chat",
      providerPreset: p.providerPreset ?? "custom",
      baseUrl: p.baseUrl ?? "",
      model: p.model ?? "test-model",
      apiKeyEnv: p.apiKeyEnv,
      allowOfficialKeyOnCustomOrigin: p.allowOfficialKeyOnCustomOrigin,
      hasEnvKey: false,
    };
  }
  return {
    me: "tester",
    tastemakers: [],
    excluded: {},
    llmProfiles,
    defaultLlmProfile: defaultProfile ?? Object.keys(llmProfiles)[0] ?? null,
  };
}

function llmHeaders(
  url: string,
  envVar: string | undefined,
  opts: {
    followConfig?: LocalFollowConfigSummary | null;
    env?: Record<string, string | undefined>;
    headerStyle?: "bearer" | "x-api-key" | "x-goog-api-key";
    hasCallerAuth?: boolean;
  } = {},
) {
  return resolveInjectedAuthHeaders({
    target: new URL(url),
    auth: { kind: "llm", envVar, headerStyle: opts.headerStyle },
    hasCallerAuth: opts.hasCallerAuth ?? false,
    followConfig: opts.followConfig ?? null,
    env: opts.env ?? {},
  });
}

const PUBLIC_DNS: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];

interface RawHttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  json: Record<string, unknown>;
}

const activeServers: http.Server[] = [];

afterEach(async () => {
  clearFollowConfigCache();
  vi.restoreAllMocks();
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

async function startBridgeServer(options: LocalBridgeOptions): Promise<{ port: number }> {
  const middleware = createLocalBridgeMiddleware(options);
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 404;
      res.end("Not Found");
    });
  });
  activeServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Expected numeric server port");
  }
  return { port: addr.port };
}

function sendRawHttp(params: {
  port: number;
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<RawHttpResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: params.port,
        method: params.method,
        path: params.path,
        headers: params.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf-8");
          let json: Record<string, unknown> = {};
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            // non-JSON response
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: text,
            json,
          });
        });
      },
    );
    req.on("error", reject);
    if (params.body !== undefined) {
      req.write(params.body);
    }
    req.end();
  });
}

describe("local bridge LLM credential origin whitelist", () => {
  it("injects a key when target origin matches a built-in provider preset", () => {
    const res = llmHeaders("https://api.openai.com/v1/responses", "OPENAI_API_KEY", {
      env: { OPENAI_API_KEY: "sk-openai-test" },
    });
    expect(res).toEqual({ ok: true, headers: { Authorization: "Bearer sk-openai-test" } });
  });

  it("rejects injection to an unconfigured public HTTPS origin", () => {
    const res = llmHeaders("https://evil.example.com/v1/chat/completions", "OPENAI_API_KEY", {
      env: { OPENAI_API_KEY: "sk-openai-test" },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.error).toContain("evil.example.com");
    }
  });

  it("rejects injection when no follow config and target is not a known preset", () => {
    const res = llmHeaders("https://my-custom-llm.example.com/v1/chat/completions", "ASTERISM_LLM_API_KEY", {
      env: { ASTERISM_LLM_API_KEY: "sk-fallback" },
      followConfig: null,
    });
    expect(res.ok).toBe(false);
  });

  it("rejects a different port on an otherwise matching host", () => {
    const res = llmHeaders("https://api.openai.com:8443/v1/responses", "OPENAI_API_KEY", {
      env: { OPENAI_API_KEY: "sk-openai-test" },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("rejects a different scheme on a matching host", () => {
    const res = llmHeaders("http://api.openai.com/v1/responses", "OPENAI_API_KEY", {
      env: { OPENAI_API_KEY: "sk-openai-test" },
    });
    expect(res.ok).toBe(false);
  });

  it("allows custom base_url from a single follow.json LLM config", () => {
    const { summary, referencedEnvVars } = parseLocalFollowConfig(
      {
        me: "tester",
        llm: {
          base_url: "https://llm.internal.example.com:9443/v1",
          model: "custom-model",
          api_key_env: "MY_CUSTOM_LLM_KEY",
        },
      },
      {},
    );
    expect(summary?.llmProfiles.default?.baseUrl).toBe("https://llm.internal.example.com:9443/v1");
    expect(referencedEnvVars).toContain("MY_CUSTOM_LLM_KEY");

    const env = { MY_CUSTOM_LLM_KEY: "sk-custom" };
    const allowed = llmHeaders("https://llm.internal.example.com:9443/v1/chat/completions", "MY_CUSTOM_LLM_KEY", {
      followConfig: summary,
      env,
    });
    expect(allowed).toEqual({ ok: true, headers: { Authorization: "Bearer sk-custom" } });

    const wrongPort = llmHeaders("https://llm.internal.example.com/v1/chat/completions", "MY_CUSTOM_LLM_KEY", {
      followConfig: summary,
      env,
    });
    expect(wrongPort.ok).toBe(false);
  });

  it("supports multiple profiles with independent origins and env var bindings", () => {
    const followConfig = makeFollowConfig({
      alpha: {
        baseUrl: "https://alpha-llm.example.com/v1",
        apiKeyEnv: "ALPHA_LLM_KEY",
      },
      beta: {
        baseUrl: "https://beta-llm.example.com:8443/v1",
        apiKeyEnv: "BETA_LLM_KEY",
        protocol: "anthropic",
        providerPreset: "custom",
      },
    });
    const env = {
      ALPHA_LLM_KEY: "sk-alpha",
      BETA_LLM_KEY: "sk-beta",
      ASTERISM_LLM_API_KEY: "sk-fallback",
    };

    const origins = collectAllowedLlmOrigins(followConfig, env);
    expect(origins.has("https://alpha-llm.example.com")).toBe(true);
    expect(origins.has("https://beta-llm.example.com:8443")).toBe(true);

    const alpha = llmHeaders("https://alpha-llm.example.com/v1/chat/completions", "ALPHA_LLM_KEY", {
      followConfig,
      env,
    });
    expect(alpha).toEqual({ ok: true, headers: { Authorization: "Bearer sk-alpha" } });

    const beta = llmHeaders("https://beta-llm.example.com:8443/v1/messages", "BETA_LLM_KEY", {
      followConfig,
      env,
      headerStyle: "x-api-key",
    });
    expect(beta).toEqual({ ok: true, headers: { "x-api-key": "sk-beta" } });

    // Cross-profile env var must not be sent to another configured origin
    const cross = llmHeaders("https://alpha-llm.example.com/v1/chat/completions", "BETA_LLM_KEY", {
      followConfig,
      env,
    });
    expect(cross.ok).toBe(false);

    // Fallback key is allowed on any configured origin
    const fallback = llmHeaders("https://beta-llm.example.com:8443/v1/messages", "ASTERISM_LLM_API_KEY", {
      followConfig,
      env,
    });
    expect(fallback).toEqual({ ok: true, headers: { Authorization: "Bearer sk-fallback" } });
  });

  it("supports profiles from config/follow.json llm.profiles shape", () => {
    const { summary } = parseLocalFollowConfig(
      {
        me: "tester",
        llm: {
          default: "deepseek",
          profiles: {
            minimax: {
              base_url: "https://api.minimaxi.com/v1",
              model: "MiniMax-M3.1-Flash",
              api_key_env: "MINIMAX_API_KEY",
            },
            deepseek: {
              base_url: "https://api.deepseek.com",
              model: "deepseek-flash",
              api_key_env: "DEEPSEEK_API_KEY",
            },
          },
        },
      },
      {},
    );
    expect(summary?.defaultLlmProfile).toBe("deepseek");
    expect(Object.keys(summary?.llmProfiles ?? {}).sort()).toEqual(["deepseek", "minimax"]);

    const env = { DEEPSEEK_API_KEY: "sk-deepseek" };
    const res = llmHeaders("https://api.deepseek.com/chat/completions", "DEEPSEEK_API_KEY", {
      followConfig: summary,
      env,
    });
    expect(res).toEqual({ ok: true, headers: { Authorization: "Bearer sk-deepseek" } });
  });

  it("rejects env vars that are not permitted even for a configured origin", () => {
    const followConfig = makeFollowConfig({
      custom: { baseUrl: "https://custom-llm.example.com/v1", apiKeyEnv: "MY_CUSTOM_KEY" },
    });
    const res = llmHeaders("https://custom-llm.example.com/v1/chat/completions", "GITHUB_TOKEN", {
      followConfig,
      env: { GITHUB_TOKEN: "ghp_secret" },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("not permitted");
  });

  it("normalizes official origin matching (case, trailing slash, default port)", () => {
    const env = { OPENAI_API_KEY: "sk-openai-test" };
    for (const url of [
      "https://api.openai.com/v1/responses",
      "https://API.OpenAI.com/v1/responses",
      "https://api.openai.com:443/v1/responses",
      "https://api.openai.com/",
    ]) {
      const res = llmHeaders(url, "OPENAI_API_KEY", { env });
      expect(res.ok, url).toBe(true);
    }
  });

  it("blocks official provider keys on look-alike origins (subdomain, suffix, userinfo, port)", () => {
    const env = { OPENAI_API_KEY: "sk-openai-test" };
    for (const url of [
      "https://api.openai.com.evil.example/v1/responses",
      "https://evil.api.openai.com/v1/responses",
      "https://api.openai.com.evil.example/v1",
      "https://api.openai.com:8443/v1/responses",
      "https://api.openai.com.evil.example/v1/responses",
    ]) {
      const res = llmHeaders(url, "OPENAI_API_KEY", { env });
      expect(res.ok, url).toBe(false);
      if (!res.ok) expect(res.status).toBe(403);
    }
  });

  it("blocks official provider keys when the official host is a subdomain of the target", () => {
    // Anthropic key must never reach an Anthropic-branded look-alike host.
    const res = llmHeaders("https://api.anthropic.com.attacker.example/v1/messages", "ANTHROPIC_API_KEY", {
      env: { ANTHROPIC_API_KEY: "sk-ant-test" },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(403);
  });

  it("blocks generic ASTERISM_* keys from being injected into unconfigured provider origins", () => {
    const env = { ASTERISM_GATEWAY_KEY: "sk-gateway-secret", OPENAI_API_KEY: "sk-openai-test" };

    // Not configured in follow.json -> must be rejected even though the name matches ASTERISM_*.
    const toOfficial = llmHeaders("https://api.openai.com/v1/chat/completions", "ASTERISM_GATEWAY_KEY", {
      env,
    });
    expect(toOfficial.ok).toBe(false);
    if (!toOfficial.ok) expect(toOfficial.status).toBe(403);

    // Explicitly configured origin -> still allowed.
    const followConfig = makeFollowConfig({
      gateway: { baseUrl: "https://gateway.example.com/v1", apiKeyEnv: "ASTERISM_GATEWAY_KEY" },
    });
    const toConfigured = llmHeaders("https://gateway.example.com/v1/chat/completions", "ASTERISM_GATEWAY_KEY", {
      followConfig,
      env,
    });
    expect(toConfigured).toEqual({ ok: true, headers: { Authorization: "Bearer sk-gateway-secret" } });
  });

  it("redacts injected secrets echoed back by an upstream provider", async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ error: { message: "Invalid key sk-openai-secret" } }), {
        status: 401,
        headers: { "content-type": "application/json", "x-echo": "sk-openai-secret" },
      }),
    );

    const { port } = await startBridgeServer({
      env: { OPENAI_API_KEY: "sk-openai-secret" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://api.openai.com/v1/chat/completions",
        method: "POST",
        body: "{}",
        auth: { kind: "llm", envVar: "OPENAI_API_KEY" },
      }),
    });

    expect(res.status).toBe(200);
    expect(res.body).not.toContain("sk-openai-secret");
    expect(res.body).toContain(SECRET_REDACTION_PLACEHOLDER);
    const proxiedHeaders = res.json.headers as Record<string, string> | undefined;
    expect(String(proxiedHeaders?.["x-echo"])).not.toContain("sk-openai-secret");
  });

  it("redacts credential values in isolation", () => {
    expect(redactSecrets("token sk-abcdef123456 here", ["sk-abcdef123456"])).toBe(
      `token ${SECRET_REDACTION_PLACEHOLDER} here`,
    );
    expect(redactSecrets("Bearer sk-abcdef123456", ["Bearer sk-abcdef123456"])).toBe(
      SECRET_REDACTION_PLACEHOLDER,
    );
    // Values shorter than the redaction threshold are left untouched.
    expect(redactSecrets("short abc", ["abc"])).toBe("short abc");
  });

  it("blocks official provider keys on custom third-party origins by default", () => {
    const followConfig = makeFollowConfig({
      thirdPartyOpenai: {
        baseUrl: "https://proxy.third-party.example/v1",
        apiKeyEnv: "OPENAI_API_KEY",
        providerPreset: "openai",
      },
      thirdPartyAnthropic: {
        baseUrl: "https://relay.third-party.example/v1",
        apiKeyEnv: "ANTHROPIC_API_KEY",
        providerPreset: "anthropic",
      },
      thirdPartyGemini: {
        baseUrl: "https://gem.third-party.example/v1beta",
        apiKeyEnv: "GEMINI_API_KEY",
        providerPreset: "gemini",
      },
    });
    const env = {
      OPENAI_API_KEY: "sk-openai-real",
      ANTHROPIC_API_KEY: "sk-ant-real",
      GEMINI_API_KEY: "AIza-real",
      ASTERISM_LLM_API_KEY: "sk-generic",
      ASTERISM_GATEWAY_KEY: "sk-gateway",
    };

    const openaiBlocked = llmHeaders("https://proxy.third-party.example/v1/chat/completions", "OPENAI_API_KEY", {
      followConfig,
      env,
    });
    expect(openaiBlocked.ok).toBe(false);
    if (!openaiBlocked.ok) expect(openaiBlocked.status).toBe(403);

    const anthropicBlocked = llmHeaders("https://relay.third-party.example/v1/messages", "ANTHROPIC_API_KEY", {
      followConfig,
      env,
      headerStyle: "x-api-key",
    });
    expect(anthropicBlocked.ok).toBe(false);
    if (!anthropicBlocked.ok) expect(anthropicBlocked.status).toBe(403);

    const geminiBlocked = llmHeaders("https://gem.third-party.example/v1beta/models", "GEMINI_API_KEY", {
      followConfig,
      env,
      headerStyle: "x-goog-api-key",
    });
    expect(geminiBlocked.ok).toBe(false);
    if (!geminiBlocked.ok) expect(geminiBlocked.status).toBe(403);

    // Generic ASTERISM_* keys remain allowed for configured custom origins
    const genericAllowed = llmHeaders(
      "https://proxy.third-party.example/v1/chat/completions",
      "ASTERISM_GATEWAY_KEY",
      { followConfig, env },
    );
    expect(genericAllowed).toEqual({ ok: true, headers: { Authorization: "Bearer sk-gateway" } });
  });

  it("allows official keys on custom origins only when explicitly opted in", () => {
    const { summary } = parseLocalFollowConfig(
      {
        me: "tester",
        llm: {
          base_url: "https://gateway.corp.example/v1",
          model: "gpt-4.1",
          api_key_env: "OPENAI_API_KEY",
          allow_official_key_on_custom_origin: true,
        },
      },
      { OPENAI_API_KEY: "sk-corp" },
    );
    const allowed = llmHeaders("https://gateway.corp.example/v1/chat/completions", "OPENAI_API_KEY", {
      followConfig: summary,
      env: { OPENAI_API_KEY: "sk-corp" },
    });
    expect(allowed).toEqual({ ok: true, headers: { Authorization: "Bearer sk-corp" } });
  });

  it("validates api_key_env format against /^[A-Z][A-Z0-9_]*$/", () => {
    expect(isValidEnvVarName("OPENAI_API_KEY")).toBe(true);
    expect(isValidEnvVarName("ASTERISM_CUSTOM_2")).toBe(true);
    expect(isValidEnvVarName("lowercase_key")).toBe(false);
    expect(isValidEnvVarName("1LEADING_DIGIT")).toBe(false);
    expect(isValidEnvVarName("BAD-DASH")).toBe(false);
    expect(isValidEnvVarName("BAD$CHAR")).toBe(false);

    const { summary, referencedEnvVars } = parseLocalFollowConfig(
      {
        me: "tester",
        llm: {
          base_url: "https://custom.example.com/v1",
          model: "test",
          api_key_env: "bad-key-name",
        },
      },
      {},
    );
    expect(summary?.llmProfiles.default?.apiKeyEnv).toBeUndefined();
    expect(referencedEnvVars).toEqual([]);

    const rejected = llmHeaders("https://custom.example.com/v1/chat/completions", "bad-key-name", {
      followConfig: summary,
      env: { "bad-key-name": "secret" },
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.status).toBe(403);
  });

  it("handles Gemini/Google env alias fallback and x-goog-api-key style", () => {
    const res = llmHeaders(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent",
      "GEMINI_API_KEY",
      {
        env: { GOOGLE_API_KEY: "google-key" },
        headerStyle: "x-goog-api-key",
      },
    );
    expect(res).toEqual({ ok: true, headers: { "x-goog-api-key": "google-key" } });
  });

  it("allows local Ollama endpoint and ASTERISM fallback key", () => {
    const env = { ASTERISM_LLM_API_KEY: "sk-local" };
    const res = llmHeaders("http://127.0.0.1:11434/api/chat", "ASTERISM_LLM_API_KEY", {
      env,
    });
    expect(res).toEqual({ ok: true, headers: { Authorization: "Bearer sk-local" } });

    const otherLocalPort = llmHeaders("http://127.0.0.1:8080/api/chat", "ASTERISM_LLM_API_KEY", {
      env,
    });
    expect(otherLocalPort.ok).toBe(false);
  });

  it("skips injection when the caller already supplied an auth header", () => {
    const res = llmHeaders("https://evil.example.com/v1", "OPENAI_API_KEY", {
      env: { OPENAI_API_KEY: "sk-openai-test" },
      hasCallerAuth: true,
    });
    expect(res).toEqual({ ok: true, headers: {} });
  });

  it("does not inject when the requested secret is absent", () => {
    const res = llmHeaders("https://api.openai.com/v1/responses", "OPENAI_API_KEY", {
      env: {},
    });
    expect(res).toEqual({ ok: true, headers: {} });
  });
});

describe("local bridge GitHub auth restriction", () => {
  it("injects GitHub token only for exact https://api.github.com origin", () => {
    const env = { GITHUB_TOKEN: "ghp_test" };
    const ok = resolveInjectedAuthHeaders({
      target: new URL("https://api.github.com/user/repos"),
      auth: { kind: "github" },
      hasCallerAuth: false,
      followConfig: null,
      env,
    });
    expect(ok).toEqual({ ok: true, headers: { Authorization: "Bearer ghp_test" } });

    const wrongPort = resolveInjectedAuthHeaders({
      target: new URL("https://api.github.com:444/user/repos"),
      auth: { kind: "github" },
      hasCallerAuth: false,
      followConfig: null,
      env,
    });
    expect(wrongPort.ok).toBe(false);

    const wrongHost = resolveInjectedAuthHeaders({
      target: new URL("https://api.github.com.evil.example/user"),
      auth: { kind: "github" },
      hasCallerAuth: false,
      followConfig: null,
      env,
    });
    expect(wrongHost.ok).toBe(false);
  });

  it("prefers GITHUB_TOKEN and treats a blank value as absent", () => {
    expect(resolveGithubToken({ GITHUB_TOKEN: "  ghp_primary  " })).toBe("ghp_primary");
    expect(resolveGithubToken({ GITHUB_TOKEN: "ghp_primary", GH_TOKEN: "gho_secondary" })).toBe(
      "ghp_primary",
    );
    // A blank or whitespace-only GITHUB_TOKEN must not shadow a usable GH_TOKEN.
    expect(resolveGithubToken({ GITHUB_TOKEN: "", GH_TOKEN: "gho_secondary" })).toBe("gho_secondary");
    expect(resolveGithubToken({ GITHUB_TOKEN: "   ", GH_TOKEN: "gho_secondary" })).toBe(
      "gho_secondary",
    );
    expect(resolveGithubToken({ GITHUB_TOKEN: "  " })).toBe("");
    expect(resolveGithubToken({})).toBe("");
  });

  it("injects GH_TOKEN when GITHUB_TOKEN is blank", () => {
    const res = resolveInjectedAuthHeaders({
      target: new URL("https://api.github.com/user"),
      auth: { kind: "github" },
      hasCallerAuth: false,
      followConfig: null,
      env: { GITHUB_TOKEN: "   ", GH_TOKEN: "gho_secondary" },
    });
    expect(res).toEqual({ ok: true, headers: { Authorization: "Bearer gho_secondary" } });
  });

  it("a blank caller authorization header does not poison the injected GitHub token", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ login: "tester" }), { status: 200 }),
    );
    const { port } = await startBridgeServer({
      env: { GITHUB_TOKEN: "ghp_env_token" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://api.github.com/user",
        method: "GET",
        headers: { authorization: "" },
        auth: { kind: "github" },
      }),
    });

    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sentHeaders = (fetchSpy.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
    expect(sentHeaders.Authorization).toBe("Bearer ghp_env_token");
    expect(Object.keys(sentHeaders).filter((k) => k.toLowerCase() === "authorization")).toHaveLength(1);
  });

  it("validateProxyTarget rejects non-api.github.com and non-default port for github auth", () => {
    expect(validateProxyTarget("https://api.github.com/user", "github").ok).toBe(true);
    expect(validateProxyTarget("http://api.github.com/user", "github").ok).toBe(false);
    expect(validateProxyTarget("https://api.github.com:444/user", "github").ok).toBe(false);
    expect(validateProxyTarget("https://github.com/user", "github").ok).toBe(false);
  });
});

describe("local bridge SSRF & DNS protections", () => {
  it("normalizes trailing dots and brackets on hostnames", () => {
    expect(normalizeHostname("LocalHost.")).toBe("localhost");
    expect(normalizeHostname("metadata.google.internal...")).toBe("metadata.google.internal");
    expect(normalizeHostname("[::1]")).toBe("::1");
  });

  it("blocks private, loopback, metadata, CGNAT, ULA, unspecified, and IPv4-mapped IPv6 addresses", () => {
    for (const ip of [
      "0.0.0.0",
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "100.100.100.200",
      "::",
      "::1",
      "fe80::1",
      "febf::1",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:a9fe:a9fe",
      "::ffff:10.0.0.5",
    ]) {
      expect(isBlockedIpAddress(ip), ip).toBe(true);
    }

    for (const publicIp of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isBlockedIpAddress(publicIp), publicIp).toBe(false);
    }
  });

  it("blocks private, loopback, trailing-dot localhost, and metadata targets for LLM auth", () => {
    for (const url of [
      "https://127.0.0.1/v1",
      "https://localhost./v1",
      "https://metadata.google.internal./computeMetadata/v1",
      "https://10.0.0.5/v1",
      "https://192.168.1.10/v1",
      "https://169.254.169.254/latest/meta-data",
      "https://metadata.google.internal/computeMetadata/v1",
      "https://[::1]/v1",
      "https://[::ffff:169.254.169.254]/latest/meta-data",
      "https://[fc00::1]/v1",
      "https://[fe80::1]/v1",
      "https://100.64.0.1/v1",
    ]) {
      expect(validateProxyTarget(url, "llm").ok, url).toBe(false);
    }
  });

  it("blocks hosts whose DNS resolves to 127.0.0.1 or ::ffff:169.254.169.254", async () => {
    const loopbackDns: DnsLookupFn = async () => [{ address: "127.0.0.1", family: 4 }];
    const resLoopback = await validateProxyTargetWithDns("https://127.0.0.1.nip.io/v1", {
      authKind: "llm",
      dnsLookup: loopbackDns,
    });
    expect(resLoopback.ok).toBe(false);
    if (!resLoopback.ok) expect(resLoopback.status).toBe(403);

    const mappedMetaDns: DnsLookupFn = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "::ffff:169.254.169.254", family: 6 },
    ];
    const resMapped = await validateProxyTargetWithDns("https://rebind.example.com/v1", {
      authKind: "llm",
      dnsLookup: mappedMetaDns,
    });
    expect(resMapped.ok).toBe(false);
    if (!resMapped.ok) expect(resMapped.status).toBe(403);
  });

  it("requires https for non-Ollama LLM targets", () => {
    expect(validateProxyTarget("http://example.com/v1", "llm").ok).toBe(false);
    expect(validateProxyTarget("https://example.com/v1", "llm").ok).toBe(true);
    expect(validateProxyTarget("http://127.0.0.1:11434/api/chat", "llm").ok).toBe(true);
  });

  it("rejects credentials embedded in target URLs", () => {
    expect(validateProxyTarget("https://user:pass@api.openai.com/v1", "llm").ok).toBe(false);
  });
});

describe("follow.json mtimeMs cache", () => {
  it("avoids re-reading disk when file mtimeMs and size are unchanged", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asterism-follow-cache-"));
    const tmpFile = path.join(tmpDir, "follow.json");
    try {
      fs.writeFileSync(tmpFile, JSON.stringify({ me: "alice", tastemakers: [] }), "utf-8");
      const readSpy = vi.spyOn(fs, "readFileSync");

      const first = readLocalFollowConfig({}, tmpFile);
      const second = readLocalFollowConfig({}, tmpFile);
      expect(first.summary?.me).toBe("alice");
      expect(second.summary?.me).toBe("alice");
      expect(readSpy).toHaveBeenCalledTimes(1);

      // Modify content and bump mtime
      fs.writeFileSync(tmpFile, JSON.stringify({ me: "bob-updated", tastemakers: [] }), "utf-8");
      const future = new Date(Date.now() + 5_000);
      fs.utimesSync(tmpFile, future, future);

      const third = readLocalFollowConfig({}, tmpFile);
      expect(third.summary?.me).toBe("bob-updated");
      expect(readSpy).toHaveBeenCalledTimes(2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("local bridge HTTP middleware enforcement", () => {
  it("rejects invalid Host, cross-origin Origin, and missing Origin with Sec-Fetch-Site: cross-site", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const { port } = await startBridgeServer({
      env: {},
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const badHost = await sendRawHttp({
      port,
      method: "GET",
      path: "/api/local/bootstrap",
      headers: { Host: "evil.example.com" },
    });
    expect(badHost.status).toBe(403);
    expect(String(badHost.json.error)).toContain("Host");

    const badOrigin = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: "https://evil.example.com",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url: "https://api.openai.com/v1/models" }),
    });
    expect(badOrigin.status).toBe(403);
    expect(String(badOrigin.json.error)).toContain("Origin");

    const crossSiteNoOrigin = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: {
        Host: `127.0.0.1:${port}`,
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ url: "https://api.openai.com/v1/models" }),
    });
    expect(crossSiteNoOrigin.status).toBe(403);
    expect(String(crossSiteNoOrigin.json.error)).toContain("cross-site");
    expect(fetchSpy).not.toHaveBeenCalled();

    const validBootstrap = await sendRawHttp({
      port,
      method: "GET",
      path: "/api/local/bootstrap",
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `http://127.0.0.1:${port}`,
        "Sec-Fetch-Site": "same-origin",
      },
    });
    expect(validBootstrap.status).toBe(200);
    expect(validBootstrap.json.available).toBe(true);
  });

  it("blocks 302 redirect to http://169.254.169.254/latest/meta-data/ and never follows it", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );

    const { port } = await startBridgeServer({
      env: { OPENAI_API_KEY: "sk-secret" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: {
        Host: `127.0.0.1:${port}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        url: "https://api.openai.com/v1/models",
        method: "GET",
        auth: { kind: "llm", envVar: "OPENAI_API_KEY" },
      }),
    });

    expect(res.status).toBe(403);
    expect(String(res.json.error)).toContain("Blocked redirect");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe("manual");
  });

  it("strips auth headers on cross-origin redirect and enforces max 3 redirect hops", async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    const fetchSpy = vi.fn<typeof fetch>(async (_input, init) => {
      seenHeaders.push({ ...((init?.headers as Record<string, string>) ?? {}) });
      if (seenHeaders.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.public.example/result" },
        });
      }
      return new Response("ok-after-redirect", { status: 200 });
    });

    const { port } = await startBridgeServer({
      env: { OPENAI_API_KEY: "sk-secret" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://api.openai.com/v1/models",
        method: "GET",
        auth: { kind: "llm", envVar: "OPENAI_API_KEY" },
      }),
    });

    expect(res.status).toBe(200);
    expect(res.json.text).toBe("ok-after-redirect");
    expect(seenHeaders[0]?.Authorization).toBe("Bearer sk-secret");
    expect(seenHeaders[1]?.Authorization).toBeUndefined();

    // Exceeding 3 hops must fail with 502
    const loopFetch = vi.fn<typeof fetch>(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://api.openai.com/v1/next" },
      });
    });
    const { port: loopPort } = await startBridgeServer({
      env: {},
      fetchImpl: loopFetch,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });
    const tooMany = await sendRawHttp({
      port: loopPort,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${loopPort}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://api.openai.com/v1/start", method: "GET" }),
    });
    expect(tooMany.status).toBe(502);
    expect(String(tooMany.json.error)).toContain("redirect");
    expect(loopFetch).toHaveBeenCalledTimes(4); // initial + 3 hops
  });

  it("blocks external redirect to local Ollama endpoint", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:11434/api/tags" },
      }),
    );

    const { port } = await startBridgeServer({
      env: {},
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://example.com/start", method: "GET" }),
    });

    expect(res.status).toBe(403);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects proxy requests when DNS resolves to 127.0.0.1 or ::ffff:169.254.169.254", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const dnsSpy = vi.fn<DnsLookupFn>(async (hostname) => {
      if (hostname === "loopback.nip.io") {
        return [{ address: "127.0.0.1", family: 4 }];
      }
      return [{ address: "::ffff:169.254.169.254", family: 6 }];
    });

    const { port } = await startBridgeServer({
      env: {},
      fetchImpl: fetchSpy,
      dnsLookup: dnsSpy,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const r1 = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://loopback.nip.io/v1/models", method: "GET" }),
    });
    expect(r1.status).toBe(403);

    const r2 = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://ipv6-meta.example.com/v1/models", method: "GET" }),
    });
    expect(r2.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("aborts and returns 502 when streamed upstream response exceeds 8MB", async () => {
    let aborted = false;
    const chunkSize = 1024 * 1024; // 1 MB
    const totalChunks = 9; // 9 MB > 8 MB limit

    const fetchSpy = vi.fn<typeof fetch>(async (_input, init) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= totalChunks) {
            controller.close();
            return;
          }
          sent++;
          controller.enqueue(new Uint8Array(chunkSize));
        },
      });
      return new Response(stream, { status: 200 });
    });

    const { port } = await startBridgeServer({
      env: {},
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "https://api.openai.com/v1/models", method: "GET" }),
    });

    expect(MAX_PROXY_RESPONSE_BYTES).toBe(8 * 1024 * 1024);
    expect(res.status).toBe(502);
    expect(String(res.json.error)).toContain("size limit");
    expect(aborted).toBe(true);
  });

  it("rejects custom third-party origin attempting to use OPENAI_API_KEY via proxy middleware", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const customConfig = makeFollowConfig({
      custom: {
        baseUrl: "https://third-party.example.com/v1",
        apiKeyEnv: "OPENAI_API_KEY",
      },
    });

    const { port } = await startBridgeServer({
      env: { OPENAI_API_KEY: "sk-official-openai" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: customConfig, referencedEnvVars: ["OPENAI_API_KEY"] }),
    });

    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        url: "https://third-party.example.com/v1/chat/completions",
        method: "POST",
        body: "{}",
        auth: { kind: "llm", envVar: "OPENAI_API_KEY" },
      }),
    });

    expect(res.status).toBe(403);
    expect(String(res.json.error)).toContain("OPENAI_API_KEY");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("local bridge PUT / DELETE allowlist", () => {
  const STAR_URL = "https://api.github.com/user/starred/owner/repo";
  const FOLLOW_URL = "https://api.github.com/user/following/antfu";

  async function proxy(payload: Record<string, unknown>, upstream = new Response(null, { status: 204 })) {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(upstream);
    const { port } = await startBridgeServer({
      env: { GITHUB_TOKEN: "ghp_env_token" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });
    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ auth: { kind: "github" }, ...payload }),
    });
    return { res, fetchSpy };
  }

  it.each([
    ["PUT", STAR_URL],
    ["DELETE", STAR_URL],
    ["PUT", FOLLOW_URL],
    ["DELETE", FOLLOW_URL],
  ])("forwards %s %s with the GitHub token", async (method, target) => {
    const { res, fetchSpy } = await proxy({ url: target, method, body: "ignored" });
    expect(res.status).toBe(200);
    expect(res.json.status).toBe(204);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(target);
    expect(init?.redirect).toBe("manual");
    expect(init?.method).toBe(method);
    expect(init?.body).toBeUndefined();
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer ghp_env_token");
  });

  const REFUSED = [
    "https://api.github.com/repos/owner/repo",
    "https://api.github.com/user/starred",
    "https://api.github.com/user/starred/owner",
    "https://api.github.com/user/starred/owner/",
    "https://api.github.com/user/starred/owner/repo/",
    "https://api.github.com/user/starred/owner/repo/extra",
    "https://api.github.com/user/starred/owner/repo?x=1",
    "https://api.github.com/user/starred/owner/repo#x",
    "https://api.github.com/user/starred/../repos",
    "https://api.github.com/user/starred/owner/..",
    "https://api.github.com/user/starred/./repo",
    "https://api.github.com/user/starred/../../repos/owner/repo",
    "https://api.github.com/user/starred/%2e%2e/repo",
    "https://api.github.com/user/starred/owner/repo\n",
    "https://api.github.com/user/following",
    "https://api.github.com/user/following/",
    "https://api.github.com/user/following/a/b",
    "https://api.github.com/user/following/antfu/",
    "https://api.github.com/user/following/.",
    "https://api.github.com/user/following/..",
    "https://api.github.com/user/following/../starred",
    "https://api.github.com/user/following/%2e%2e",
    "https://api.github.com/user/following/an.tfu",
    "https://api.github.com/user/following/an_tfu",
    "https://api.github.com/user/following/an tfu",
    "https://api.github.com/user/following/antfu ",
    " https://api.github.com/user/following/antfu",
    "https://api.github.com/user/following/antfu\n",
    "https://api.github.com/user/following/-antfu",
    "https://api.github.com/user/following/antfu-",
    `https://api.github.com/user/following/${"a".repeat(40)}`,
    "https://api.github.com/user/following/antfu?x=1",
    "https://api.github.com/user/following/antfu#x",
    "https://api.github.com/users/antfu/following/someone",
    "http://api.github.com/user/following/antfu",
    "https://api.github.com:444/user/following/antfu",
    "https://api.github.com./user/following/antfu",
    "https://api.github.com.evil.example/user/following/antfu",
    "https://x@api.github.com/user/following/antfu",
    "https://example.com/user/following/antfu",
    "http://api.github.com/user/starred/owner/repo",
    "https://api.github.com:444/user/starred/owner/repo",
    "https://api.github.com.evil.example/user/starred/owner/repo",
    "https://x@api.github.com/user/starred/owner/repo",
    "https://example.com/user/starred/owner/repo",
  ];

  it("accepts nothing but an exact star URL", () => {
    expect(isAllowedGithubStarWrite(STAR_URL)).toBe(true);
    expect(isAllowedGithubStarWrite("https://api.github.com/user/starred/a-b/.git_hub.js")).toBe(true);
    expect(isAllowedGithubStarWrite(FOLLOW_URL)).toBe(false);
    expect(REFUSED.filter(isAllowedGithubStarWrite)).toEqual([]);
  });

  it("accepts nothing but an exact follow URL with a valid GitHub username", () => {
    for (const login of ["antfu", "a", "A-1", "a".repeat(39)]) {
      expect(isAllowedGithubFollowWrite(`https://api.github.com/user/following/${login}`)).toBe(true);
    }
    expect(isAllowedGithubFollowWrite(STAR_URL)).toBe(false);
    expect(REFUSED.filter(isAllowedGithubFollowWrite)).toEqual([]);
  });

  it.each(["POST", "PATCH"])("answers 403 to %s on the follow endpoint", async (method) => {
    const { res, fetchSpy } = await proxy({ url: FOLLOW_URL, method, body: "{}" });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(["PUT", "DELETE", "delete"])("answers 403 to %s anywhere else, without any request", async (method) => {
    for (const url of REFUSED) {
      const { res, fetchSpy } = await proxy({ url, method });
      expect(res.status, url).toBe(403);
      expect(fetchSpy, url).not.toHaveBeenCalled();
    }
  });

  it.each([STAR_URL, FOLLOW_URL])("never follows a redirect for a write to %s", async (url) => {
    const { res, fetchSpy } = await proxy(
      { url, method: "DELETE" },
      new Response(null, {
        status: 307,
        headers: { location: "https://api.github.com/repos/owner/repo" },
      }),
    );
    expect(res.status).toBe(403);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("strips method override headers", async () => {
    const { fetchSpy } = await proxy({
      url: "https://api.github.com/graphql",
      method: "POST",
      body: JSON.stringify({ query: "{ viewer { login } }" }),
      headers: { "X-HTTP-Method-Override": "DELETE", Accept: "application/json" },
    });
    expect(Object.keys(fetchSpy.mock.calls[0][1]?.headers ?? {})).toEqual(["Accept", "Authorization"]);
  });

  it("strips method override headers from follow writes", async () => {
    const { fetchSpy } = await proxy({
      url: FOLLOW_URL,
      method: "PUT",
      headers: { "X-Method-Override": "DELETE", Accept: "application/json" },
    });
    expect(Object.keys(fetchSpy.mock.calls[0][1]?.headers ?? {})).toEqual(["Accept", "Authorization"]);
  });
});

describe("local bridge gist write allowlist", () => {
  const CREATE_URL = "https://api.github.com/gists";
  const UPDATE_URL = "https://api.github.com/gists/aa5a315d61ae9438b18d";

  async function proxy(payload: Record<string, unknown>, upstream = new Response("{}", { status: 200 })) {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(upstream);
    const { port } = await startBridgeServer({
      env: { GITHUB_TOKEN: "ghp_env_token" },
      fetchImpl: fetchSpy,
      dnsLookup: PUBLIC_DNS,
      getFollowConfig: () => ({ summary: null, referencedEnvVars: [] }),
    });
    const res = await sendRawHttp({
      port,
      method: "POST",
      path: "/api/local/proxy",
      headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ auth: { kind: "github" }, ...payload }),
    });
    return { res, fetchSpy };
  }

  it.each([
    ["POST", CREATE_URL],
    ["PATCH", UPDATE_URL],
  ])("forwards %s %s with body and token, without override headers", async (method, url) => {
    const { res, fetchSpy } = await proxy({
      url,
      method,
      body: '{"public":false}',
      headers: {
        "X-HTTP-Method-Override": "DELETE",
        "x-http-method": "DELETE",
        "X-Method-Override": "DELETE",
        Accept: "application/json",
      },
    });
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [target, init] = fetchSpy.mock.calls[0];
    expect(target).toBe(url);
    expect(init).toMatchObject({ method, body: '{"public":false}', redirect: "manual" });
    expect(init?.headers).toEqual({ Accept: "application/json", Authorization: "Bearer ghp_env_token" });
  });

  const REFUSED = [
    "https://api.github.com/repos/owner/repo",
    "https://api.github.com/repos/owner/repo/issues",
    "https://api.github.com/user/repos",
    "https://api.github.com/user/starred/owner/repo",
    "https://api.github.com/gists/",
    "https://api.github.com/gists?x=1",
    "https://api.github.com/gists#x",
    "https://api.github.com/gists\n",
    " https://api.github.com/gists",
    "https://api.github.com/gists/abc12",
    `https://api.github.com/gists/${"a".repeat(65)}`,
    "https://api.github.com/gists/..",
    "https://api.github.com/gists/../user/repos",
    "https://api.github.com/gists/%2e%2e/user",
    "https://api.github.com/gists/abc-123",
    "https://api.github.com/gists/abc123/",
    "https://api.github.com/gists/abc123/comments",
    "https://api.github.com/gists/abc123?x=1",
    "https://api.github.com/gists/abc123#x",
    "https://api.github.com/gists/abc123\n",
    "http://api.github.com/gists/abc123",
    "https://api.github.com:444/gists/abc123",
    "https://x@api.github.com/gists/abc123",
    "https://api.github.com./gists/abc123",
    "https://api.github.com.evil.example/gists/abc123",
    "https://example.com/gists/abc123",
  ];

  it.each(["POST", "PATCH", "patch"])("answers 403 to %s anywhere else, without any request", async (method) => {
    for (const url of REFUSED) {
      const { res, fetchSpy } = await proxy({ url, method });
      expect(res.status, url).toBe(403);
      expect(fetchSpy, url).not.toHaveBeenCalled();
    }
  });

  it("accepts each method only on its own endpoint", () => {
    expect(isAllowedGithubGistWrite("POST", CREATE_URL)).toBe(true);
    expect(isAllowedGithubGistWrite("PATCH", UPDATE_URL)).toBe(true);
    expect(isAllowedGithubGistWrite("POST", UPDATE_URL)).toBe(false);
    expect(isAllowedGithubGistWrite("PATCH", CREATE_URL)).toBe(false);
    expect(isAllowedGithubGistWrite("PUT", UPDATE_URL)).toBe(false);
  });

  it.each([
    ["POST", "https://api.github.com/repos/owner/repo"],
    ["POST", "https://API.GITHUB.COM/user/repos"],
    ["PATCH", "https://example.com/gists/abc123"],
  ])("refuses %s %s without an auth hint too", async (method, url) => {
    const { res, fetchSpy } = await proxy({ url, method, auth: undefined });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("never sends the GitHub token to another host", async () => {
    const { fetchSpy } = await proxy({ url: "https://example.com/v1/chat", method: "POST", auth: undefined });
    expect(fetchSpy.mock.calls[0][1]?.headers).toEqual({});
  });

  it.each([
    ["POST", CREATE_URL],
    ["PATCH", UPDATE_URL],
    ["POST", "https://api.github.com/graphql"],
  ])("never follows a redirect for %s %s", async (method, url) => {
    for (const status of [302, 307]) {
      const { res, fetchSpy } = await proxy(
        { url, method, body: JSON.stringify({ query: "{ viewer { login } }" }) },
        new Response(null, { status, headers: { location: "https://api.github.com/gists/abc123" } }),
      );
      expect(res.status).toBe(403);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    }
  });
});
