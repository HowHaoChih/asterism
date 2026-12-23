import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GITHUB_ERROR_CODES,
  GITHUB_MAX_CACHED_BYTES,
  GITHUB_MAX_PAGES,
  GitHubClient,
  GitHubMemoryCache,
  MemoryStoragePort,
  syncAllStars,
  type CacheEntry,
  type GitHubClientOptions,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type StoragePort,
  type Tastemaker,
} from "../src/index.ts";

const API = "https://api.github.com";
const JSON_KEY = `gh:application/vnd.github+json|${API}`;
const SECONDARY = { message: "You have exceeded a secondary rate limit." };

type Handler = (req: HttpRequest, call: number) => HttpResponse | Promise<HttpResponse>;

function res(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return { status, headers, text: typeof body === "string" ? body : JSON.stringify(body) };
}

function star(fullName: string, starredAt = "2026-03-01T00:00:00Z") {
  return { starred_at: starredAt, repo: { full_name: fullName, stargazers_count: 5 } };
}

function tastemaker(login: string): Tastemaker {
  return { login, note: "", weight: 1 };
}

/** Client on a scripted transport, with a sleep that records and returns instantly. */
function setup(handler: Handler, opts: Partial<GitHubClientOptions> = {}) {
  const calls: HttpRequest[] = [];
  const slept: number[] = [];
  const http: HttpPort = {
    async request(req) {
      calls.push({ ...req, headers: { ...req.headers } });
      return handler(req, calls.length);
    },
  };
  const client = new GitHubClient({
    http,
    sleep: async (ms) => {
      slept.push(ms);
    },
    ...opts,
  });
  return { client, calls, slept };
}

function hanging(): Promise<HttpResponse> {
  return new Promise(() => {});
}

async function storageWith(path: string, entry: unknown): Promise<MemoryStoragePort> {
  const storage = new MemoryStoragePort();
  await storage.setCache(`${JSON_KEY}${path}`, entry as CacheEntry);
  return storage;
}

function entry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    etag: 'W/"v1"',
    headers: {},
    body: { v: 1 },
    savedAt: new Date().toISOString(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ETag cache", () => {
  /** Answers 304 when the etag matches, like GitHub does. */
  const revalidating =
    (body: unknown, headers: Record<string, string> = {}): Handler =>
    (req) =>
      req.headers?.["If-None-Match"] === 'W/"v1"'
        ? res(304, "", { "x-ratelimit-remaining": "4999", ...headers })
        : res(200, body, { etag: 'W/"v1"', "x-ratelimit-remaining": "4999" });

  it("replays the cached body on 304 without spending quota", async () => {
    const { client, calls } = setup(revalidating({ v: 1 }), { storage: new MemoryStoragePort() });
    await client.getJson(`${API}/x`);
    const second = await client.getJson(`${API}/x`);
    expect(second.data).toEqual({ v: 1 });
    expect(calls).toHaveLength(2);
    expect(client.cacheHits).toBe(1);
    expect(client.remaining).toBe(4999);
  });

  it("updates quota state and returned headers from the 304 itself", async () => {
    const { client } = setup(
      revalidating({ v: 1 }, {
        "X-RateLimit-Remaining": "123",
        "x-ratelimit-remaining": "123",
        "X-RateLimit-Reset": "4000000000",
        "X-RateLimit-Limit": "5000",
      }),
    );
    await client.getJson(`${API}/x`);
    const { headers } = await client.getJson(`${API}/x`);
    expect(client.remaining).toBe(123);
    expect(client.resetAt).toBe("4000000000");
    expect(headers).toEqual({
      "x-ratelimit-limit": "5000",
      "x-ratelimit-remaining": "123",
      "x-ratelimit-reset": "4000000000",
    });
  });

  it("never stores quota headers in the cache", async () => {
    const storage = new MemoryStoragePort();
    const { client } = setup(revalidating({ v: 1 }), { storage });
    await client.getJson(`${API}/x`);
    expect((await storage.getCache(`${JSON_KEY}/x`))?.headers).toEqual({});
  });

  it("caches a realistic 100-star page that is far over the raw size limit", async () => {
    const page = Array.from({ length: 100 }, (_, i) => {
      const item = star(`owner/repo-${i}`);
      return { ...item, repo: { ...item.repo, topics: ["ai"], owner: { padding: "x".repeat(5000) } } };
    });
    expect(JSON.stringify(page).length).toBeGreaterThan(GITHUB_MAX_CACHED_BYTES);
    const { client } = setup(revalidating(page), { storage: new MemoryStoragePort() });
    const first = await client.fetchStarred("alice");
    const second = await client.fetchStarred("alice");
    expect(client.cacheHits).toBe(1);
    expect(second).toHaveLength(100);
    expect(second).toEqual(first);
  });

  it("keeps license, dates and flags intact through the slimmed starred cache", async () => {
    const repo = {
      full_name: "a/b",
      description: "d",
      language: "Go",
      stargazers_count: 7,
      topics: ["cli"],
      created_at: "2020-01-01T00:00:00Z",
      pushed_at: "2026-01-01T00:00:00Z",
      archived: true,
      html_url: "https://github.com/a/b",
      license: { spdx_id: "MIT" },
    };
    const { client } = setup(revalidating([{ starred_at: "2026-02-01T00:00:00Z", repo }]));
    const first = await client.fetchStarred("alice");
    expect(first[0].repo.license).toBe("MIT");
    expect(await client.fetchStarred("alice")).toEqual(first);
    expect(client.cacheHits).toBe(1);
  });

  it("shares one entry between differently cased logins and repositories", async () => {
    const { client } = setup(revalidating([]));
    await client.fetchStarred("Alice");
    await client.fetchStarred("alice");
    await client.fetchRepoStargazers("Org/Repo");
    await client.fetchRepoStargazers("org/repo");
    expect(client.cacheHits).toBe(2);
  });

  it("keeps case-sensitive file paths apart", async () => {
    const { client, calls } = setup(revalidating({ v: 1 }));
    await client.getJson(`${API}/repos/a/b/contents/README`);
    await client.getJson(`${API}/repos/a/b/contents/readme`);
    expect(calls[1].headers).not.toHaveProperty("If-None-Match");
  });

  it("reads etag and link headers in any letter case", async () => {
    const { client } = setup((req, call) =>
      call === 1
        ? res(200, [star("a/one")], { ETag: 'W/"v1"', Link: `<${API}/p?page=2>; rel="next"` })
        : req.headers?.["If-None-Match"]
          ? res(304, "")
          : res(200, [star("a/two")]),
    );
    expect(await client.fetchStarred("alice")).toHaveLength(2);
    expect(await client.fetchStarred("alice", { maxPages: 1 })).toHaveLength(1);
    expect(client.cacheHits).toBe(1);
  });

  it.each([
    ["a non-object entry", "garbage"],
    ["a numeric etag", entry({ etag: 42 })],
    ["an etag with a line break", entry({ etag: 'W/"a"\r\nX-Evil: 1' })],
    ["a missing body", entry({ body: undefined })],
    ["a null body", entry({ body: null })],
    ["an invalid date", entry({ savedAt: "yesterday-ish" })],
    ["a numeric date", entry({ savedAt: 5 })],
    ["a date far in the future", entry({ savedAt: "2999-01-01T00:00:00Z" })],
  ])("refetches instead of trusting %s", async (_name, corrupted) => {
    const storage = await storageWith("/x", corrupted);
    const { client, calls } = setup(() => res(200, { v: 2 }), { storage });
    expect((await client.getJson(`${API}/x`)).data).toEqual({ v: 2 });
    expect(calls).toHaveLength(1);
    expect(calls[0].headers).not.toHaveProperty("If-None-Match");
  });

  it("refetches when the cached body has the wrong shape for a list", async () => {
    const storage = await storageWith("/users/alice/following?per_page=100", entry());
    const { client, calls } = setup(() => res(200, [{ login: "bob" }]), { storage });
    expect(await client.fetchFollowing("alice")).toEqual(["bob"]);
    expect(calls[0].headers).not.toHaveProperty("If-None-Match");
  });

  it("ignores malformed cached headers but still uses the body", async () => {
    const storage = await storageWith("/x", entry({ headers: { link: 9 } }));
    const { client } = setup(() => res(304, ""), { storage });
    expect(await client.getJson(`${API}/x`)).toEqual({ data: { v: 1 }, headers: {} });
  });

  it("survives a storage that throws on read and write", async () => {
    const broken = {
      getCache: async () => {
        throw new Error("db closed");
      },
      setCache: async () => {
        throw new Error("QuotaExceededError");
      },
    } as unknown as StoragePort;
    const { client } = setup(revalidating({ v: 1 }), { storage: broken });
    expect((await client.getJson(`${API}/x`)).data).toEqual({ v: 1 });
  });

  it("extends the lifetime of an entry the server confirmed", async () => {
    const savedAt = new Date(Date.now() - 23 * 3_600_000).toISOString();
    const storage = await storageWith("/x", entry({ savedAt }));
    const { client } = setup(revalidating({ v: 1 }), { storage });
    await client.getJson(`${API}/x`);
    const stored = await storage.getCache(`${JSON_KEY}/x`);
    expect(Date.parse(stored!.savedAt)).toBeGreaterThan(Date.parse(savedAt) + 22 * 3_600_000);
    expect(stored!.body).toEqual({ v: 1 });
  });

  it("does not rewrite a recently saved entry on every hit", async () => {
    const storage = await storageWith("/x", entry());
    const write = vi.spyOn(storage, "setCache");
    const { client } = setup(revalidating({ v: 1 }), { storage });
    await client.getJson(`${API}/x`);
    expect(client.cacheHits).toBe(1);
    expect(write).not.toHaveBeenCalled();
  });

  it("never replays a truncated list as if it were complete", async () => {
    const list = Array.from({ length: 150 }, (_, i) => i);
    const { client } = setup(revalidating(list));
    await client.getJson(`${API}/list`);
    expect((await client.getJson<number[]>(`${API}/list`)).data).toHaveLength(150);
  });
});

describe("GitHubMemoryCache", () => {
  const item = (body: unknown): CacheEntry => ({ etag: '"e"', body, savedAt: "2026-01-01" });

  it("evicts the least recently used entry beyond the entry cap", async () => {
    const cache = new GitHubMemoryCache(2);
    await cache.setCache("a", item(1));
    await cache.setCache("b", item(2));
    await cache.getCache("a");
    await cache.setCache("c", item(3));
    expect(await cache.getCache("b")).toBeNull();
    expect((await cache.getCache("a"))?.body).toBe(1);
    expect((await cache.getCache("c"))?.body).toBe(3);
    expect(cache.size).toBe(2);
  });

  it("stays within the byte cap and rejects an entry larger than the whole cache", async () => {
    const cache = new GitHubMemoryCache(100, 1000);
    for (let i = 0; i < 20; i++) await cache.setCache(`k${i}`, item("x".repeat(200)));
    expect(cache.totalBytes).toBeLessThanOrEqual(1000);
    expect(cache.size).toBeGreaterThan(1);
    const before = cache.size;
    await cache.setCache("huge", item("x".repeat(2000)));
    expect(await cache.getCache("huge")).toBeNull();
    expect(cache.size).toBe(before);
  });

  it("does not leak size when a key is overwritten", async () => {
    const cache = new GitHubMemoryCache();
    await cache.setCache("a", item("x".repeat(500)));
    await cache.setCache("a", item(1));
    expect(cache.size).toBe(1);
    expect(cache.totalBytes).toBe(JSON.stringify(item(1)).length);
  });

  it("isolates cached payloads from caller mutations", async () => {
    const cache = new GitHubMemoryCache();
    await cache.setCache("a", item([1]));
    ((await cache.getCache("a"))!.body as number[]).push(2);
    expect((await cache.getCache("a"))!.body).toEqual([1]);
  });
});

describe("rate limits and retries", () => {
  const limitedOnce =
    (headers: Record<string, string>, status = 403, body: unknown = SECONDARY): Handler =>
    (_req, call) =>
      call === 1 ? res(status, body, headers) : res(200, { ok: true });

  it("waits for Retry-After given in seconds", async () => {
    const { client, slept } = setup(limitedOnce({ "x-ratelimit-remaining": "9", "retry-after": "7" }));
    await client.getJson(`${API}/x`);
    expect(slept).toEqual([7000]);
  });

  it("waits the full 60 seconds GitHub asks for on a secondary limit", async () => {
    const { client, slept } = setup(limitedOnce({ "x-ratelimit-remaining": "9", "retry-after": "60" }));
    await client.getJson(`${API}/x`);
    expect(slept).toEqual([60_000]);
  });

  it("waits for Retry-After given as an HTTP-date", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-05-01T00:00:00Z"), toFake: ["Date"] });
    const date = new Date(Date.now() + 12_000).toUTCString();
    const { client, slept } = setup(limitedOnce({ "x-ratelimit-remaining": "9", "retry-after": date }));
    await client.getJson(`${API}/x`);
    expect(slept).toEqual([12_000]);
  });

  it.each(["99999999999999999999", "Fri, 31 Dec 2999 23:59:59 GMT"])(
    "caps an absurd Retry-After of %s",
    async (value) => {
      const { client, slept } = setup(
        limitedOnce({ "x-ratelimit-remaining": "9", "retry-after": value }),
      );
      await client.getJson(`${API}/x`);
      expect(slept).toEqual([120_000]);
    },
  );

  it.each(["0", "Wed, 21 Oct 2015 07:28:00 GMT", "soon"])(
    "falls back to backoff instead of hammering on Retry-After %s",
    async (value) => {
      const { client, slept } = setup(
        limitedOnce({ "x-ratelimit-remaining": "9", "retry-after": value }),
      );
      await client.getJson(`${API}/x`);
      expect(slept).toEqual([1000]);
    },
  );

  it("recognizes a secondary limit that omits the quota headers", async () => {
    const { client, slept } = setup(limitedOnce({}));
    await expect(client.getJson(`${API}/x`)).resolves.toMatchObject({ data: { ok: true } });
    expect(slept).toEqual([1000]);
  });

  it("treats a bare 429 as a retryable rate limit", async () => {
    const { client } = setup(limitedOnce({}, 429, "slow down"));
    await expect(client.getJson(`${API}/x`)).resolves.toMatchObject({ data: { ok: true } });
  });

  it("gives up on a persistent secondary limit after the configured retries", async () => {
    const { client, calls, slept } = setup(() => res(429, SECONDARY), { maxRetries: 2 });
    await expect(client.getJson(`${API}/x`)).rejects.toMatchObject({ kind: "rate_limit", status: 429 });
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([1000, 2000]);
  });

  it.each([
    [401, "auth"],
    [403, "forbidden"],
    [404, "not_found"],
    [410, "other"],
    [422, "other"],
    [500, "other"],
  ])("fails HTTP %i on the first response", async (status, kind) => {
    const { client, calls, slept } = setup(() => res(status, { message: "no" }));
    await expect(
      client.getJson(`${API}/x`, undefined, { retryNetwork: true }),
    ).rejects.toMatchObject({ status, kind });
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it.each([502, 503, 504])("recovers from HTTP %i with exponential backoff", async (status) => {
    const { client, calls, slept } = setup((_req, call) =>
      call < 3 ? res(status, "<html>") : res(200, { ok: true }),
    );
    await expect(client.getJson(`${API}/x`)).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([500, 1000]);
  });

  it("honors Retry-After on a 503", async () => {
    const { client, slept } = setup(limitedOnce({ "retry-after": "3" }, 503));
    await client.getJson(`${API}/x`);
    expect(slept).toEqual([3000]);
  });

  it("retries a dropped connection only when asked to", async () => {
    const flaky: Handler = (_req, call) => {
      if (call === 1) throw new Error("ECONNRESET");
      return res(200, { ok: true });
    };
    const plain = setup(flaky);
    await expect(plain.client.getJson(`${API}/x`)).rejects.toMatchObject({ kind: "network" });
    expect(plain.calls).toHaveLength(1);
    const retrying = setup(flaky);
    await retrying.client.getJson(`${API}/x`, undefined, { retryNetwork: true });
    expect(retrying.calls).toHaveLength(2);
  });

  it("does not count the unconditional refetch after a stray 304 as a retry", async () => {
    const { client } = setup(
      (_req, call) => [res(304, ""), res(503, ""), res(200, { ok: true })][call - 1],
      { maxRetries: 1 },
    );
    await expect(client.getJson(`${API}/x`)).resolves.toMatchObject({ data: { ok: true } });
  });

  it("reports an unfollowed redirect as an error instead of data", async () => {
    const { client } = setup(() => res(301, { message: "Moved Permanently" }));
    await expect(client.getJson(`${API}/x`)).rejects.toMatchObject({ status: 301 });
  });

  it("does not mistake a blank quota header for an exhausted quota", async () => {
    const { client, calls } = setup(() => res(200, {}, { "x-ratelimit-remaining": "" }));
    await client.getJson(`${API}/x`);
    await client.getJson(`${API}/y`);
    expect(calls).toHaveLength(2);
  });

  it("blocks until the hourly quota resets, then resumes", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-05-01T00:00:00Z"), toFake: ["Date"] });
    const reset = String(Date.now() / 1000 + 600);
    const { client, calls } = setup((_req, call) =>
      res(200, {}, call === 1 ? { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset } : {}),
    );
    await client.getJson(`${API}/x`);
    await expect(client.getJson(`${API}/y`)).rejects.toMatchObject({ kind: "rate_limit" });
    expect(calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 601_000);
    await client.getJson(`${API}/y`);
    expect(calls).toHaveLength(2);
  });

  it("keeps the search quota separate from the core quota", async () => {
    const { client } = setup((req) =>
      req.url.includes("/search/")
        ? res(200, { items: [] }, { "x-ratelimit-remaining": "0", "x-ratelimit-resource": "search" })
        : res(200, { ok: true }),
    );
    await client.searchTrendingRepos();
    await expect(client.getJson(`${API}/x`)).resolves.toMatchObject({ data: { ok: true } });
  });

  it("does not exceed the concurrency budget when a call arrives as a slot is handed over", async () => {
    let active = 0;
    let maxActive = 0;
    const { client } = setup(
      async () => {
        maxActive = Math.max(maxActive, ++active);
        await Promise.resolve();
        active--;
        return res(200, {});
      },
      { maxConcurrency: 1 },
    );
    const chain = async (id: string) => {
      for (let i = 0; i < 20; i++) await client.getJson(`${API}/${id}${i}`);
    };
    await Promise.all(["a", "b", "c", "d"].map(chain));
    expect(maxActive).toBe(1);
    expect(client.inFlight).toBe(0);
  });
});

describe("cancellation", () => {
  const aborted = { kind: "network", code: GITHUB_ERROR_CODES.networkUnreachable };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  /** Uses the built-in sleep, so leaked timers are visible to the fake clock. */
  const realSleep = { sleep: undefined };

  it("sends nothing when the signal is already aborted", async () => {
    const { client, calls } = setup(() => res(200, {}));
    await expect(
      client.getJson(`${API}/x`, undefined, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject(aborted);
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["a 503 backoff", res(503, "")],
    ["a rate-limit pause", res(403, SECONDARY, { "retry-after": "20", "x-ratelimit-remaining": "9" })],
  ])("releases %s and its timer at once", async (_name, response) => {
    const { client, calls } = setup(() => response, realSleep);
    const controller = new AbortController();
    const pending = client.getJson(`${API}/x`, undefined, { signal: controller.signal });
    const outcome = expect(pending).rejects.toMatchObject(aborted);
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await outcome;
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).toHaveLength(1);
    expect(client.inFlight).toBe(0);
  });

  it("releases an in-flight request even if the transport ignores the signal", async () => {
    const { client, calls } = setup(hanging);
    const controller = new AbortController();
    const outcome = expect(
      client.getJson(`${API}/x`, undefined, { signal: controller.signal, retryNetwork: true }),
    ).rejects.toMatchObject(aborted);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[0].signal).toBe(controller.signal);
    controller.abort();
    await outcome;
    expect(calls).toHaveLength(1);
    expect(client.inFlight).toBe(0);
  });

  it("removes a queued request without losing the slot", async () => {
    let finish: (r: HttpResponse) => void = () => {};
    const { client, calls } = setup(
      (_req, call) =>
        call === 1 ? new Promise((resolve) => (finish = resolve)) : res(200, { ok: true }),
      { maxConcurrency: 1 },
    );
    const controller = new AbortController();
    const first = client.getJson(`${API}/a`);
    const outcome = expect(
      client.getJson(`${API}/b`, undefined, { signal: controller.signal }),
    ).rejects.toMatchObject(aborted);
    const third = client.getJson(`${API}/c`);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await outcome;
    finish(res(200, {}));
    await Promise.all([first, third]);
    expect(calls.map((c) => c.url)).toEqual([`${API}/a`, `${API}/c`]);
    expect(client.inFlight).toBe(0);
  });

  it("keeps a shared pause running for the requests that did not abort", async () => {
    const start = Date.now();
    const { client, calls } = setup(
      (_req, call) =>
        call <= 2
          ? res(403, SECONDARY, { "retry-after": "5", "x-ratelimit-remaining": "9" })
          : res(200, { at: Date.now() - start }),
      realSleep,
    );
    const controller = new AbortController();
    const outcome = expect(
      client.getJson(`${API}/a`, undefined, { signal: controller.signal }),
    ).rejects.toMatchObject(aborted);
    const kept = client.getJson<{ at: number }>(`${API}/b`);
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    await outcome;
    await vi.advanceTimersByTimeAsync(3900);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect((await kept).data.at).toBeGreaterThanOrEqual(5000);
  });

  it("still enforces the server's deadline on requests made after an aborted pause", async () => {
    const { client, calls } = setup(
      (_req, call) =>
        call === 1
          ? res(403, SECONDARY, { "retry-after": "5", "x-ratelimit-remaining": "9" })
          : res(200, {}),
      realSleep,
    );
    const controller = new AbortController();
    const outcome = expect(
      client.getJson(`${API}/a`, undefined, { signal: controller.signal }),
    ).rejects.toMatchObject(aborted);
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    await outcome;
    const later = client.getJson(`${API}/b`);
    await vi.advanceTimersByTimeAsync(3900);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    await later;
    expect(calls).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops a whole sync, keeps finished accounts and starts no new ones", async () => {
    const controller = new AbortController();
    const { client, calls } = setup((req) => {
      if (req.url.includes("/users/me/")) return res(200, [star("me/repo")]);
      return hanging();
    });
    const pending = syncAllStars({
      client,
      me: "me",
      tastemakers: Array.from({ length: 10 }, (_, i) => tastemaker(`u${i}`)),
      existingEvents: [],
      concurrency: 2,
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    const result = await pending;
    expect(result.progress.phase).toBe("error");
    expect(result.newEvents.map((e) => e.repo)).toEqual(["me/repo"]);
    expect(calls).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("pagination safety", () => {
  /** First page advertises `link`; anything else would be a followed link. */
  const linking = (link: string) =>
    setup((_req, call) => res(200, [star(`p/${call}`)], call === 1 ? { link } : {}), {
      token: "ghp_secret",
    });

  it.each([
    ["another host", "https://evil.example/users/a/starred?page=2"],
    ["a look-alike suffix", "https://api.github.com.evil.example/x?page=2"],
    ["userinfo disguising the host", "https://api.github.com@evil.example/x?page=2"],
    ["embedded credentials", "https://user:pw@api.github.com/x?page=2"],
    ["plain http", "http://api.github.com/x?page=2"],
    ["another port", "https://api.github.com:8443/x?page=2"],
    ["a loopback address", "http://127.0.0.1/x?page=2"],
    ["a non-http scheme", "file:///etc/passwd"],
    ["a relative URL", "/users/a/starred?page=2"],
    ["an empty URL", ""],
    ["an oversized page number", `${API}/x?page=99999999999`],
    ["a negative page number", `${API}/x?page=-1`],
  ])("does not follow a next link to %s", async (_name, target) => {
    const { client, calls } = linking(`<${target}>; rel="next"`);
    expect(await client.fetchStarred("alice", { maxPages: 5 })).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["unclosed bracket", `<${API}/x?page=2; rel="next"`],
    ["missing brackets", `${API}/x?page=2; rel="next"`],
    ["doubled brackets", `<<${API}/x?page=2>; title="next"`],
    ["no rel", `<${API}/x?page=2>`],
    ["oversized header", `<${API}/x?page=2&p=${"a".repeat(20_000)}>; rel="next"`],
  ])("stops on a malformed header: %s", async (_name, link) => {
    const { client, calls } = linking(link);
    await client.fetchStarred("alice", { maxPages: 5 });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["unquoted rel", `<${API}/x?page=2>; rel=next`],
    ["several rel values", `<${API}/x?page=2>; rel="last next"`],
    ["extra parameters", `<${API}/x?page=2>; title="p"; REL="next"`],
    ["comma inside the URL", `<${API}/x?q=a,b&page=2>; rel="next", <${API}/x?page=9>; rel="last"`],
  ])("follows a valid header: %s", async (_name, link) => {
    const { client, calls } = linking(link);
    await client.fetchStarred("alice", { maxPages: 5 });
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain("page=2");
  });

  it("rejects a foreign next link replayed from a tampered cache", async () => {
    const storage = await storageWith(
      "/users/alice/following?per_page=100",
      entry({ body: [{ login: "bob" }], headers: { link: '<https://evil.example/?page=2>; rel="next"' } }),
    );
    const { client, calls } = setup(() => res(304, ""), { storage, token: "ghp_secret" });
    expect(await client.fetchFollowing("alice", 5)).toEqual(["bob"]);
    expect(calls).toHaveLength(1);
  });

  it("never attaches the token to a foreign URL passed in directly", async () => {
    const { client, calls } = setup(() => res(200, {}), { token: "ghp_secret" });
    await client.getJson("https://evil.example/x");
    await client.getJson(`${API}/x`);
    expect(calls[0].headers).not.toHaveProperty("Authorization");
    expect(calls[1].headers).toHaveProperty("Authorization", "Bearer ghp_secret");
  });

  it("stops when a page links to itself or back to an earlier page", async () => {
    const self = setup((req) => res(200, [star("a/b")], { link: `<${req.url}>; rel="next"` }));
    await self.client.fetchStarred("alice", { maxPages: 50 });
    expect(self.calls).toHaveLength(1);

    const cycle = setup((req) =>
      res(200, [star("a/b")], {
        link: `<${API}/x?page=${req.url.endsWith("page=2") ? 3 : 2}>; rel="next"`,
      }),
    );
    await cycle.client.fetchStarred("alice", { maxPages: 50 });
    expect(cycle.calls).toHaveLength(3);
  });

  it("enforces the hard page cap on an endless listing", async () => {
    const { client, calls } = setup((_req, call) =>
      res(200, [], { link: `<${API}/x?page=${call + 1}>; rel="next"` }),
    );
    await client.fetchStarred("alice", { maxPages: Infinity });
    expect(calls).toHaveLength(GITHUB_MAX_PAGES);
  });

  it("reports a non-list answer as a typed error and skips null items", async () => {
    const bad = setup(() => res(200, { message: "surprise" }));
    await expect(bad.client.fetchStarred("alice")).rejects.toMatchObject({
      code: GITHUB_ERROR_CODES.invalidResponse,
    });
    const holes = setup(() => res(200, [null, star("a/b"), {}]));
    expect(await holes.client.fetchStarred("alice")).toHaveLength(1);
  });
});

describe("syncAllStars failure isolation", () => {
  const loginOf = (req: HttpRequest) => /\/users\/([^/]+)\//.exec(req.url)?.[1] ?? "";
  const run = (handler: Handler, logins: string[], extra: { me?: string; concurrency?: number } = {}) => {
    const ctx = setup((req, call) =>
      req.url.includes("/orgs") ? res(200, []) : handler(req, call),
    );
    const result = syncAllStars({
      client: ctx.client,
      me: extra.me ?? "",
      tastemakers: logins.map(tastemaker),
      existingEvents: [],
      concurrency: extra.concurrency ?? 4,
    });
    return { ...ctx, result };
  };

  it("isolates one deleted account out of fifty", async () => {
    const logins = Array.from({ length: 50 }, (_, i) => `u${i}`);
    const { result, calls } = run(
      (req) => (loginOf(req) === "u7" ? res(404, {}) : res(200, [star(`${loginOf(req)}/r`)])),
      logins,
    );
    const { progress, failures, newEvents } = await result;
    expect(progress).toMatchObject({ phase: "done", completed: 50, failedLogins: ["u7"] });
    expect(failures).toMatchObject([{ login: "u7", kind: "not_found", code: GITHUB_ERROR_CODES.notFound }]);
    expect(newEvents).toHaveLength(49);
    expect(calls.filter((c) => loginOf(c) === "u7")).toHaveLength(1);
  });

  it("hides a single dropped connection behind a retry", async () => {
    let dropped = false;
    const { result } = run(
      (req) => {
        if (loginOf(req) === "b" && !dropped) {
          dropped = true;
          throw new Error("ECONNRESET");
        }
        return res(200, [star(`${loginOf(req)}/r`)]);
      },
      ["a", "b", "c"],
    );
    expect(await result).toMatchObject({ failedCount: 0, progress: { phase: "done" } });
  });

  it("skips one persistently unreachable account and finishes the rest", async () => {
    const { result } = run(
      (req) => {
        if (loginOf(req) === "b") throw new Error("ETIMEDOUT");
        return res(200, [star(`${loginOf(req)}/r`)]);
      },
      ["a", "b", "c", "d"],
      { concurrency: 1 },
    );
    const { progress, failures, newEvents } = await result;
    expect(progress).toMatchObject({ phase: "done", completed: 4 });
    expect(failures).toMatchObject([{ login: "b", kind: "network" }]);
    expect(newEvents.map((e) => e.login)).toEqual(["a", "c", "d"]);
  });

  it("aborts once the connection is evidently down", async () => {
    const { result, calls } = run(
      (req) => {
        if (loginOf(req) === "me") return res(200, []);
        throw new Error("offline");
      },
      Array.from({ length: 30 }, (_, i) => `u${i}`),
      { me: "me", concurrency: 1 },
    );
    const { progress, failures } = await result;
    expect(progress).toMatchObject({ phase: "error", messageCode: GITHUB_ERROR_CODES.networkUnreachable });
    expect(failures).toHaveLength(3);
    expect(new Set(calls.map(loginOf)).size).toBe(4);
  });

  it("reports an error when the only account is unreachable", async () => {
    const { result } = run(() => {
      throw new Error("offline");
    }, ["a"]);
    expect((await result).progress.phase).toBe("error");
  });

  it("syncs an account listed twice with different casing once", async () => {
    const { result, calls } = run(() => res(200, [star("x/y")]), ["Bob", "bob"]);
    expect((await result).progress.total).toBe(1);
    expect(calls.filter((c) => c.url.includes("/starred"))).toHaveLength(1);
  });

  it("stays incremental when the stored login uses different casing", async () => {
    const { client } = setup((req) =>
      req.url.includes("/orgs")
        ? res(200, [])
        : res(200, [star("New/Repo", "2026-04-01T00:00:00Z"), star("Old/Repo", "2026-01-01T00:00:00Z")]),
    );
    const { newEvents, updatedRepos } = await syncAllStars({
      client,
      me: "",
      tastemakers: [tastemaker("Bob")],
      existingEvents: [
        { login: "bob", repo: "old/repo", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: 1 },
      ],
    });
    expect(newEvents.map((e) => e.repo)).toEqual(["New/Repo"]);
    expect(Object.keys(updatedRepos)).toEqual(["New/Repo"]);
  });
});
