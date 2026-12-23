import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  GITHUB_MAX_CACHED_ITEMS,
  GitHubApiError,
  GitHubClient,
  MemoryStoragePort,
  SYNC_PROGRESS_CODES,
  syncAllStars,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
} from "../src/index.ts";

function res(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function headerOf(req: HttpRequest, name: string): string | undefined {
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (k.toLowerCase() === low) return v;
  }
  return undefined;
}

describe("GitHub quota hardening: concurrency, backoff, cache slimming", () => {
  it("never exceeds the configured concurrency budget", async () => {
    let active = 0;
    let maxActive = 0;
    const http: HttpPort = {
      async request() {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return res(200, { ok: true });
      },
    };

    const client = new GitHubClient({ http, maxConcurrency: 2 });
    await Promise.all([
      client.getJson("https://api.github.com/a"),
      client.getJson("https://api.github.com/b"),
      client.getJson("https://api.github.com/c"),
      client.getJson("https://api.github.com/d"),
      client.getJson("https://api.github.com/e"),
    ]);

    expect(maxActive).toBe(2);
    expect(client.requests).toBe(5);
    expect(client.inFlight).toBe(0);
  });

  it("backs off and retries when GitHub reports a secondary rate limit", async () => {
    const slept: number[] = [];
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        if (calls === 1) {
          return res(
            403,
            { message: "You have exceeded a secondary rate limit." },
            { "x-ratelimit-remaining": "42", "retry-after": "2" },
          );
        }
        return res(200, { ok: true }, { "x-ratelimit-remaining": "41" });
      },
    };

    const client = new GitHubClient({
      http,
      maxRetries: 2,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    const out = await client.getJson<{ ok: boolean }>("https://api.github.com/repos/a/b");
    expect(out.data.ok).toBe(true);
    expect(calls).toBe(2);
    expect(slept).toEqual([2000]);
  });

  it("fails fast on the primary hourly quota without sleeping", async () => {
    const slept: number[] = [];
    const http: HttpPort = {
      async request() {
        return res(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
      },
    };
    const client = new GitHubClient({
      http,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    await expect(client.getJson("https://api.github.com/repos/a/b")).rejects.toMatchObject({
      name: "GitHubApiError",
      kind: "rate_limit",
    });
    expect(slept).toEqual([]);
  });

  it("keeps cached list payloads small", async () => {
    const storage = new MemoryStoragePort();
    const items = Array.from({ length: 150 }, (_, i) => ({ id: i }));
    const http: HttpPort = {
      async request() {
        return res(200, items, { etag: 'W/"list"', "x-ratelimit-remaining": "100" });
      },
    };

    const client = new GitHubClient({ http, storage });
    const out = await client.getJson<Array<{ id: number }>>("https://api.github.com/list");
    expect(out.data).toHaveLength(150);

    const cached = await storage.getCache("gh:application/vnd.github+json|https://api.github.com/list");
    expect(cached).not.toBeNull();
    expect(cached!.body).toHaveLength(GITHUB_MAX_CACHED_ITEMS);
  });

  it("does not persist oversized payloads", async () => {
    const storage = new MemoryStoragePort();
    const http: HttpPort = {
      async request() {
        return res(200, { blob: "x".repeat(300 * 1024) }, { etag: 'W/"big"' });
      },
    };

    const client = new GitHubClient({ http, storage });
    await client.getJson("https://api.github.com/big");
    const cached = await storage.getCache("gh:application/vnd.github+json|https://api.github.com/big");
    expect(cached).toBeNull();
  });

  it("ignores stale cache entries instead of sending a conditional request", async () => {
    const storage = new MemoryStoragePort();
    await storage.setCache("gh:application/vnd.github+json|https://api.github.com/old", {
      etag: 'W/"old"',
      headers: {},
      body: [{ id: 1 }],
      savedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    });

    const requests: HttpRequest[] = [];
    const http: HttpPort = {
      async request(req) {
        requests.push(req);
        return res(200, [{ id: 2 }]);
      },
    };

    const client = new GitHubClient({ http, storage });
    const out = await client.getJson<Array<{ id: number }>>("https://api.github.com/old");
    expect(out.data).toEqual([{ id: 2 }]);
    expect(headerOf(requests[0], "If-None-Match")).toBeUndefined();
    expect(client.cacheHits).toBe(0);
  });

  it("syncs the signed-in user before tastemakers", async () => {
    const order: string[] = [];
    const http: HttpPort = {
      async request(req) {
        const match = /\/users\/([^/]+)\/starred/.exec(req.url);
        if (match) {
          order.push(match[1]);
          return res(200, []);
        }
        return res(200, []);
      },
    };

    const result = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "me-user",
      tastemakers: [
        { login: "tastemaker-a", note: "", weight: 1 },
        { login: "tastemaker-b", note: "", weight: 1 },
      ],
      existingEvents: [],
    });

    expect(order).toEqual(["me-user", "tastemaker-a", "tastemaker-b"]);
    expect(result.progress.total).toBe(3);
  });

  it("still surfaces typed auth errors", async () => {
    const http: HttpPort = {
      async request() {
        return res(401, { message: "Bad credentials" });
      },
    };
    const client = new GitHubClient({ http, token: "bad" });
    await expect(client.getJson("https://api.github.com/user")).rejects.toBeInstanceOf(GitHubApiError);
  });
});

describe("syncAllStars failure reporting", () => {
  it("records per-login failures instead of silently reporting success", async () => {
    const http: HttpPort = {
      async request(req) {
        if (req.url.includes("/users/alice/starred")) {
          return res(403, { message: "Resource not accessible by personal access token" }, {
            "x-ratelimit-remaining": "42",
          });
        }
        if (req.url.includes("/users/bob/starred")) {
          return res(500, { message: "boom" });
        }
        if (req.url.includes("/users/carol/starred")) {
          return res(200, "not-json");
        }
        if (req.url.includes("/users/erin/starred")) {
          return res(404, { message: "Not Found" });
        }
        if (req.url.includes("/users/dave/starred")) {
          return res(200, [{ starred_at: "2026-02-01T00:00:00Z", repo: { full_name: "dave/repo" } }]);
        }
        throw new Error(`unexpected request ${req.url}`);
      },
    };

    const client = new GitHubClient({ http });
    const result = await syncAllStars({
      client,
      me: "dave",
      tastemakers: [
        { login: "alice", note: "", weight: 1 },
        { login: "bob", note: "", weight: 1 },
        { login: "carol", note: "", weight: 1 },
        { login: "erin", note: "", weight: 1 },
      ],
      existingEvents: [],
    });

        expect(result.progress.phase).toBe("done");
    expect(result.failedCount).toBe(4);
    expect(result.failures.map((f) => f.login).sort()).toEqual(["alice", "bob", "carol", "erin"]);
    const alice = result.failures.find((f) => f.login === "alice");
    expect(alice?.kind).toBe("forbidden");
    expect(alice?.reason).toContain("403");
    const bob = result.failures.find((f) => f.login === "bob");
    expect(bob?.kind).toBe("other");
    expect(bob?.reason).toContain("500");
    const carol = result.failures.find((f) => f.login === "carol");
    // core reports a stable code + params; the web layer localizes it.
    expect(carol?.code).toBe(GITHUB_ERROR_CODES.invalidResponse);
    expect(carol?.params?.status).toBe(200);
    // A missing or renamed account is reported too, so the user knows why it was skipped.
    const erin = result.failures.find((f) => f.login === "erin");
    expect(erin?.kind).toBe("not_found");
    expect(erin?.code).toBe(GITHUB_ERROR_CODES.notFound);
    expect(erin?.reason).toContain("404");

    // The progress message must surface the failure count.
    expect(result.progress.messageCode).toBe(SYNC_PROGRESS_CODES.completed);
    expect(result.progress.messageParams?.failedCount).toBe(4);
    expect(result.progress.failedCount).toBe(4);
    expect(result.progress.failedLogins?.sort()).toEqual(["alice", "bob", "carol", "erin"]);

    // Successful logins still contribute their events.
    expect(result.newEvents.map((e) => e.repo)).toEqual(["dave/repo"]);
  });

  it("reports a malformed JSON body as a typed GitHubApiError", async () => {
    const http: HttpPort = {
      async request() {
        return res(200, "<html>not json</html>");
      },
    };
    const client = new GitHubClient({ http });
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      name: "GitHubApiError",
      kind: "other",
      status: 200,
    });
  });
});

describe("304 handling without a usable cache", () => {
  it("never returns null data for a 304 that has no cache to revalidate", async () => {
    const storage = new MemoryStoragePort();
    // A stale entry is ignored as a cache source, so the 304 has nothing to serve.
    await storage.setCache("gh:application/vnd.github+json|https://api.github.com/stale", {
      etag: 'W/"stale"',
      headers: {},
      body: [{ id: 1 }],
      savedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    });

    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        return res(304, "");
      },
    };

    const client = new GitHubClient({ http, storage });
    await expect(client.getJson("https://api.github.com/stale")).rejects.toMatchObject({
      name: "GitHubApiError",
      status: 304,
    });
    expect(calls).toBe(2);
  });

  it("refetches without the conditional header and serves the fresh body", async () => {
    const storage = new MemoryStoragePort();
    await storage.setCache("gh:application/vnd.github+json|https://api.github.com/fresh", {
      etag: 'W/"fresh"',
      headers: {},
      body: [{ id: 1 }],
      savedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    });

    let calls = 0;
    const http: HttpPort = {
      async request(req) {
        calls++;
        if (calls === 1) return res(304, "");
        expect(headerOf(req, "If-None-Match")).toBeUndefined();
        return res(200, [{ id: 2 }]);
      },
    };

    const client = new GitHubClient({ http, storage });
    const out = await client.getJson<Array<{ id: number }>>("https://api.github.com/fresh");
    expect(out.data).toEqual([{ id: 2 }]);
    expect(calls).toBe(2);
  });
});
