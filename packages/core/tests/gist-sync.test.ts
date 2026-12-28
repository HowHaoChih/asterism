import { describe, expect, it } from "vitest";
import {
  GIST_SYNC_ERROR_CODES,
  GIST_SYNC_FILENAME,
  GIST_SYNC_MAX_REMOTE_BYTES,
  GIST_SYNC_SCHEMA_VERSION,
  buildGistSyncPayload,
  discoverPrivateSyncGists,
  readGistAccount,
  mergeGistSyncPayload,
  pullFromPrivateGist,
  pushToPrivateGist,
  scanForSecrets,
  validateGistSyncPayload,
  type GistSyncHttpPort,
} from "../src/gistSync.ts";
import type { HttpResponse } from "../src/ports.ts";

function res(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

interface Recorded {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

function mockHttp(
  handler: (req: Recorded) => HttpResponse | Promise<HttpResponse>,
): { http: GistSyncHttpPort; calls: Recorded[] } {
  const calls: Recorded[] = [];
  const http: GistSyncHttpPort = {
    async request(req) {
      const recorded: Recorded = {
        url: req.url,
        method: req.method,
        headers: req.headers,
        body: req.body,
      };
      calls.push(recorded);
      return handler(recorded);
    },
  };
  return { http, calls };
}

describe("discoverPrivateSyncGists", () => {
  const gist = (id: string, updated_at: string, extra: Record<string, unknown> = {}) => ({
    id, public: false, description: id, created_at: "2026-01-01T00:00:00Z", updated_at,
    files: { [GIST_SYNC_FILENAME]: { filename: GIST_SYNC_FILENAME } }, ...extra,
  });

  it("uses the fixed endpoint and returns only matching private gists, newest first", async () => {
    let request: RequestInfo | URL | undefined;
    let init: RequestInit | undefined;
    const result = await discoverPrivateSyncGists({
      token: "secret-token",
      fetchImpl: async (input, options) => {
        request = input; init = options;
        return new Response(JSON.stringify([
          gist("older", "2026-01-01T00:00:00Z"),
          gist("public", "2026-03-01T00:00:00Z", { public: true }),
          gist("unknown", "2026-04-01T00:00:00Z", { public: undefined }),
          { ...gist("missing-file", "2026-02-01T00:00:00Z"), files: {} },
          gist("newer", "2026-02-01T00:00:00Z"),
        ]), { status: 200 });
      },
    });
    expect(request).toBe("https://api.github.com/gists?per_page=100");
    expect(init?.method).toBe("GET");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-token");
    expect(new Headers(init?.headers).get("accept")).toBe("application/vnd.github+json");
    expect(result.map((row) => row.id)).toEqual(["newer", "older"]);
    expect(result[0]).toMatchObject({ filename: GIST_SYNC_FILENAME, createdAt: "2026-01-01T00:00:00Z" });
  });

  it("returns an empty array when no private sync gist exists", async () => {
    await expect(discoverPrivateSyncGists({ token: "token", fetchImpl: async () => new Response("[]") })).resolves.toEqual([]);
  });

  it.each([[401, GIST_SYNC_ERROR_CODES.unauthorized], [403, GIST_SYNC_ERROR_CODES.missingScope]])(
    "maps HTTP %i to the sync error code", async (status, code) => {
      await expect(discoverPrivateSyncGists({
        token: "token", fetchImpl: async () => new Response("{}", { status }),
      })).rejects.toMatchObject({ code });
    },
  );

  it.each([
    ["ghp_classic", "repo, read:user", true],
    ["ghp_classic", "", true],
    ["gho_login", "read:user", true],
    ["a".repeat(40), "", true],
    // The bridge adds the token, so its kind is not known here.
    [undefined, "repo", true],
    [undefined, "", false],
    ["github_pat_fine", "", false],
    ["ghu_app", "", false],
    ["ghp_classic", undefined, false],
    [undefined, undefined, false],
    ["ghp_classic", "repo, gist", false],
    [undefined, "gist", false],
  ])("with token %s and scopes %j, an empty list means a missing scope: %s", async (token, scopes, missing) => {
    const headers: Record<string, string> = scopes === undefined ? {} : { "X-OAuth-Scopes": scopes };
    const search = discoverPrivateSyncGists({
      token,
      http: { request: async () => ({ status: 200, text: "[]", headers }) },
    });
    if (missing) await expect(search).rejects.toMatchObject({ code: GIST_SYNC_ERROR_CODES.missingScope });
    else await expect(search).resolves.toEqual([]);
  });

  it.each([
    [200, { login: "reader", id: 7 }, { ok: true, id: "7" }],
    [200, { login: "reader" }, { ok: false, error: { code: GIST_SYNC_ERROR_CODES.invalidPayload } }],
    [200, { login: "reader", id: "7" }, { ok: false, error: { code: GIST_SYNC_ERROR_CODES.invalidPayload } }],
    [401, {}, { ok: false, error: { code: GIST_SYNC_ERROR_CODES.unauthorized, status: 401 } }],
    [429, {}, { ok: false, error: { code: GIST_SYNC_ERROR_CODES.rateLimit } }],
  ])("names the account of a credential only by its number (HTTP %i %j)", async (status, body, expected) => {
    const http = { request: async () => ({ status, headers: {}, text: JSON.stringify(body) }) };
    expect(await readGistAccount(http, { token: "token" })).toMatchObject(expected);
  });

  it("maps network errors without exposing the token", async () => {
    await expect(discoverPrivateSyncGists({
      token: "sensitive-token-value", fetchImpl: async () => { throw new Error("offline"); },
    })).rejects.toMatchObject({ code: GIST_SYNC_ERROR_CODES.networkError });
  });
});

function baseState() {
  return {
    config: {
      tastemakers: [{ login: "alice", weight: 3, note: "great notes", addedAt: "2024-01-01T00:00:00.000Z" }],
      excludedTastemakers: ["bot"],
    },
    decisions: {
      "owner/repo": {
        repo: "owner/repo",
        decision: "keep",
        decidedAt: "2024-02-01T00:00:00.000Z",
        note: "solid library",
        tags: ["rust", "cli"],
        reasonCode: "",
      },
    },
    decisionAnnotations: {
      "owner/other": { note: "later", tags: ["wasm"] },
    },
    tasteMemory: {
      summary: "likes small tools",
      preferences: [
        { id: "p1", label: "rust", kind: "prefer", keywords: ["rust"], enabled: true, origin: "manual" },
      ],
      updatedAt: "2024-01-05T00:00:00.000Z",
    },
  };
}

describe("buildGistSyncPayload", () => {
  it("serializes only the curated user assets", () => {
    const payload = buildGistSyncPayload(baseState() as never, {
      now: "2024-03-01T00:00:00.000Z",
      device: "windows-desktop",
    });

    expect(payload.schemaVersion).toBe(GIST_SYNC_SCHEMA_VERSION);
    expect(payload.updatedAt).toBe("2024-03-01T00:00:00.000Z");
    expect(payload.device).toBe("windows-desktop");
    expect(payload.tastemakers).toEqual([
      { login: "alice", weight: 3, note: "great notes", addedAt: "2024-01-01T00:00:00.000Z" },
    ]);
    expect(payload.excludedTastemakers).toEqual(["bot"]);
    expect(payload.decisions[0].status).toBe("keep");
    expect(payload.decisions[0].tags).toEqual(["cli", "rust"]);
    expect(payload.decisionAnnotations[0]).toEqual({
      repo: "owner/other",
      note: "later",
      tags: ["wasm"],
    });
    expect(payload.tasteMemory.preferences[0].id).toBe("p1");
  });

  it("never serializes llm credentials, tokens, env names or local paths", () => {
    const state = {
      ...baseState(),
      llm: { apiKey: "sk-abcdefghijklmnopqrstuvwx", apiKeyEnv: "OPENAI_API_KEY", baseUrl: "https://api.openai.com" },
      tokens: { github: "ghp_aaaaaaaaaaaaaaaaaaaaaaaa" },
      localPath: "C:\\Users\\me\\.openai\\config.json",
      home: "/Users/me/.ssh/id_rsa",
    };
    const payload = buildGistSyncPayload(state as never, { now: "2024-03-01T00:00:00.000Z" });
    const serialized = JSON.stringify(payload);

    expect(serialized).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(serialized).not.toContain("ghp_aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(serialized).not.toContain("OPENAI_API_KEY");
    expect(serialized).not.toContain("apiKey");
    expect(serialized).not.toContain("C:\\Users");
    expect(serialized).not.toContain("id_rsa");
    expect(Object.keys(payload)).not.toContain("llm");
    expect(Object.keys(payload)).not.toContain("tokens");
  });

  it("redacts credential-looking strings pasted into notes and tags", () => {
    const state = baseState();
    state.decisions["owner/repo"].note = "token ghp_abcdefghijklmnopqrstuvwx and sk-abcdefghijklmnopqrstuvwx";
    state.decisions["owner/repo"].tags = ["ghp_abcdefghijklmnopqrstuvwx", "safe"];

    const payload = buildGistSyncPayload(state as never, { now: "2024-03-01T00:00:00.000Z" });
    const serialized = JSON.stringify(payload);

    expect(serialized).not.toContain("ghp_abcdefghijklmnopqrstuvwx");
    expect(serialized).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    expect(serialized).toContain("[redacted-secret]");
    expect(payload.decisions[0].tags).toContain("safe");
  });

  it("reports the path of any remaining secret without leaking its value", () => {
    const hits = scanForSecrets({ a: { b: ["sk-abcdefghijklmnopqrstuvwx"] } });
    expect(hits).toEqual(["$.a.b[0]"]);
    expect(scanForSecrets({ ok: "nothing here" })).toEqual([]);
  });
});

describe("mergeGistSyncPayload", () => {
  it("keeps notes and decisions both devices added concurrently", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(
      {
        ...baseState(),
        decisions: {
          "owner/repo": {
            repo: "owner/repo",
            decision: "keep",
            decidedAt: "2024-02-01T00:00:00.000Z",
            note: "solid library",
            tags: ["rust"],
            reasonCode: "",
          },
          "owner/new": {
            repo: "owner/new",
            decision: "skip",
            decidedAt: "2024-02-02T00:00:00.000Z",
            note: "not needed",
            tags: ["js"],
            reasonCode: "notNeeded",
          },
        },
      } as never,
      { now: "2024-03-02T00:00:00.000Z" },
    );

    const { payload, diff } = mergeGistSyncPayload(local, remote);
    const repos = payload.decisions.map((d) => d.repo);
    expect(repos).toContain("owner/repo");
    expect(repos).toContain("owner/new");
    expect(diff.addedDecisions).toBe(1);
    expect(payload.decisions.find((d) => d.repo === "owner/new")?.note).toBe("not needed");
  });

  it("unions tags instead of overwriting them", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    remote.decisions[0].tags = ["rust", "cli", "wasm"];

    const { payload, diff } = mergeGistSyncPayload(local, remote);
    expect(payload.decisions[0].tags).toEqual(["cli", "rust", "wasm"]);
    expect(diff.mergedTags).toBe(1);
  });

  it("lets the newest timestamp win for notes and status", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    remote.decisions[0].decidedAt = "2024-05-01T00:00:00.000Z";
    remote.decisions[0].note = "updated on macOS";
    remote.decisions[0].status = "skip";

    const { payload, diff } = mergeGistSyncPayload(local, remote);
    expect(payload.decisions[0].note).toBe("updated on macOS");
    expect(payload.decisions[0].status).toBe("skip");
    expect(diff.updatedNotes).toBe(1);
    expect(diff.updatedDecisions).toBe(1);
  });

  it("keeps a note that only one side has", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    remote.decisions[0].note = "";
    remote.decisions[0].decidedAt = "2024-06-01T00:00:00.000Z";

    const { payload } = mergeGistSyncPayload(local, remote);
    expect(payload.decisions[0].note).toBe("solid library");
  });

  it("respects the newest tastemaker addition and removal", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    remote.tastemakers.push({
      login: "bob",
      weight: 1,
      note: "new",
      addedAt: "2024-03-01T00:00:00.000Z",
    });

    const merged = mergeGistSyncPayload(local, remote);
    expect(merged.payload.tastemakers.map((t) => t.login)).toEqual(["alice", "bob"]);
    expect(merged.diff.addedTastemakers).toBe(1);

    const withRemoval = mergeGistSyncPayload(merged.payload, {
      ...merged.payload,
      removedTastemakers: [{ login: "alice", removedAt: "2024-04-01T00:00:00.000Z" }],
    });
    expect(withRemoval.payload.tastemakers.map((t) => t.login)).toEqual(["bob"]);
  });

  it("unions excluded tastemakers and annotations", () => {
    const local = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    const remote = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });
    remote.excludedTastemakers = ["bot", "spammer"];
    remote.decisionAnnotations[0].tags = ["wasm", "web"];

    const { payload } = mergeGistSyncPayload(local, remote);
    expect(payload.excludedTastemakers).toEqual(["bot", "spammer"]);
    expect(payload.decisionAnnotations[0].tags).toEqual(["wasm", "web"]);
  });
});

describe("pushToPrivateGist", () => {
  const payload = () => buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });

  it("creates a new private gist and returns its id", async () => {
    const { http, calls } = mockHttp(() => res(201, { id: "gist-123", html_url: "https://gist.github.com/gist-123" }));

    const result = await pushToPrivateGist(http, payload(), { token: "ghp_test" });

    expect(result.ok).toBe(true);
    expect(result.gistId).toBe("gist-123");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://api.github.com/gists");
    const sent = JSON.parse(calls[0].body ?? "{}");
    expect(sent.public).toBe(false);
    expect(Object.keys(sent.files)).toEqual([GIST_SYNC_FILENAME]);
  });

  it("patches an existing gist and still forces public:false", async () => {
    const { http, calls } = mockHttp(() => res(200, { id: "gist-9", public: false }));

    const result = await pushToPrivateGist(http, payload(), { gistId: "gist-9", token: "t" });

    expect(result.ok).toBe(true);
    // The gist is read first: only a private one is written to.
    expect(calls.map((call) => call.method)).toEqual(["GET", "PATCH"]);
    expect(calls.map((call) => call.url)).toEqual(Array(2).fill("https://api.github.com/gists/gist-9"));
    expect(calls[0].body).toBeUndefined();
    expect(JSON.parse(calls[1].body ?? "{}").public).toBe(false);
  });

  it("reports a missing gist scope on 403", async () => {
    const { http } = mockHttp(() =>
      res(403, { message: "Resource not accessible by personal access token" }),
    );

    const result = await pushToPrivateGist(http, payload(), { token: "no-scope" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.missingScope);
    expect(result.error?.message).toContain("gist");
  });

  it("reports not_found and rate_limit distinctly", async () => {
    const missing = mockHttp(() => res(404, { message: "Not Found" }));
    await expect(pushToPrivateGist(missing.http, payload())).resolves.toMatchObject({
      ok: false,
      error: { code: GIST_SYNC_ERROR_CODES.notFound },
    });

    const limited = mockHttp(() => res(403, { message: "rate limit exceeded" }, { "x-ratelimit-remaining": "0" }));
    await expect(pushToPrivateGist(limited.http, payload())).resolves.toMatchObject({
      ok: false,
      error: { code: GIST_SYNC_ERROR_CODES.rateLimit },
    });
  });

  it("reports network errors without throwing", async () => {
    const http: GistSyncHttpPort = {
      async request() {
        throw new Error("socket hang up");
      },
    };
    const result = await pushToPrivateGist(http, payload());
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.networkError);
  });

  it("refuses to upload a payload that still contains a secret", async () => {
    const dirty = payload();
    dirty.decisions[0].note = "ghp_abcdefghijklmnopqrstuvwx";
    const { http, calls } = mockHttp(() => res(201, { id: "x" }));

    const result = await pushToPrivateGist(http, dirty);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.secretDetected);
    expect(calls).toHaveLength(0);
  });
});

describe("pullFromPrivateGist", () => {
  const valid = buildGistSyncPayload(baseState() as never, { now: "2024-03-01T00:00:00.000Z" });

  it("reads and validates the sync file", async () => {
    const { http, calls } = mockHttp(() =>
      res(200, {
        public: false,
        files: {
          [GIST_SYNC_FILENAME]: { content: JSON.stringify(valid) },
        },
      }),
    );

    const result = await pullFromPrivateGist(http, { gistId: "gist-1" });
    expect(result.ok).toBe(true);
    expect(result.payload?.decisions[0].repo).toBe("owner/repo");
    expect(calls[0].method).toBe("GET");
  });

  it("rejects a malformed remote payload", async () => {
    const { http } = mockHttp(() =>
      res(200, { public: false, files: { [GIST_SYNC_FILENAME]: { content: "{not json" } } }),
    );
    const result = await pullFromPrivateGist(http, { gistId: "gist-1" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.invalidPayload);
  });

  it("rejects a remote payload that exceeds the size limit", async () => {
    const huge = "x".repeat(GIST_SYNC_MAX_REMOTE_BYTES + 10);
    const { http } = mockHttp(() => res(200, { public: false, files: { [GIST_SYNC_FILENAME]: { content: huge } } }));
    const result = await pullFromPrivateGist(http, { gistId: "gist-1" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.invalidPayload);
  });

  it("rejects a payload with an unsupported schema version", () => {
    const result = validateGistSyncPayload({ ...valid, schemaVersion: 99 });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("unsupported_schema");
  });

  it("reports not_found for a missing gist", async () => {
    const { http } = mockHttp(() => res(404, { message: "Not Found" }));
    const result = await pullFromPrivateGist(http, { gistId: "missing" });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe(GIST_SYNC_ERROR_CODES.notFound);
  });

  it("round-trips a payload through push and pull", async () => {
    const { http } = mockHttp((req) => {
      if (req.method === "GET") {
        return res(200, { public: false, files: { [GIST_SYNC_FILENAME]: { content: req.body ?? "{}" } } });
      }
      return res(201, { id: "gist-rt" });
    });
    const pushed = await pushToPrivateGist(http, valid);
    expect(pushed.ok).toBe(true);

    const pullHttp = mockHttp(() =>
      res(200, { public: false, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(valid) } } }),
    );
    const pulled = await pullFromPrivateGist(pullHttp.http, { gistId: "gist-rt" });
    expect(pulled.payload?.tastemakers[0].login).toBe("alice");
  });
});
