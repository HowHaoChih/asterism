import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SYNC_CONCURRENCY,
  GITHUB_ERROR_CODES,
  GitHubClient,
  SYNC_PROGRESS_CODES,
  syncAllStars,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type Tastemaker,
} from "../src/index.ts";

function res(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tastemakers(count: number): Tastemaker[] {
  return Array.from({ length: count }, (_, i) => ({
    login: `user-${i}`,
    note: "",
    weight: 1,
  }));
}

// Wall-clock budgets only guard against hangs: a starved machine can stall any test for many
// seconds, while every concurrency and rate-limit assertion below counts requests instead.
const SUITE_TIMEOUT_MS = 60_000;
const WAIT_TIMEOUT_MS = 30_000;

describe("syncAllStars bounded parallel sync", { timeout: SUITE_TIMEOUT_MS }, () => {
  it("caps in-flight logins at the configured concurrency", async () => {
    let active = 0;
    let maxActive = 0;
    const seenLogins = new Set<string>();
    const http: HttpPort = {
      async request(req: HttpRequest) {
        active++;
        maxActive = Math.max(maxActive, active);
        const match = /\/users\/([^/]+)\//.exec(req.url);
        if (match) seenLogins.add(match[1]);
        await delay(8);
        active--;
        return res(200, []);
      },
    };

    // Client allows more HTTP requests than the sync pool should start.
    const client = new GitHubClient({ http, maxConcurrency: 16 });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(12),
      existingEvents: [],
      concurrency: 4,
    });

    expect(result.progress.phase).toBe("done");
    expect(result.progress.completed).toBe(12);
    expect(maxActive).toBe(4);
    expect(seenLogins.size).toBe(12);
  });

  it("uses DEFAULT_SYNC_CONCURRENCY when no concurrency option is given", async () => {
    let active = 0;
    let maxActive = 0;
    const http: HttpPort = {
      async request() {
        active++;
        maxActive = Math.max(maxActive, active);
        await delay(5);
        active--;
        return res(200, []);
      },
    };
    const client = new GitHubClient({ http, maxConcurrency: 32 });
    await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(DEFAULT_SYNC_CONCURRENCY + 2),
      existingEvents: [],
    });
    expect(maxActive).toBe(DEFAULT_SYNC_CONCURRENCY);
  });

  it("stops dispatching logins once a primary rate limit is hit", async () => {
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        await delay(5);
        return res(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
      },
    };
    const client = new GitHubClient({ http, maxConcurrency: 16 });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(20),
      existingEvents: [],
      concurrency: 4,
    });

    expect(result.progress.phase).toBe("error");
    expect(result.progress.messageCode).toBe(GITHUB_ERROR_CODES.rateLimited);
    // Only the first batch of 4 logins may have been started; the remaining 16
    // must never be dispatched.
    expect(calls).toBe(4);
    expect(result.progress.failedCount).toBeGreaterThanOrEqual(1);
    expect(result.failures.every((f) => f.kind === "rate_limit")).toBe(true);
  });

  it("does not send queued HTTP requests after a concurrent request exhausts the quota", async () => {
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        await delay(5);
        return res(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
      },
    };
    // Client allows only one in-flight request, so the other workers queue
    // inside GitHubClient when the first response exhausts the quota.
    const client = new GitHubClient({ http, maxConcurrency: 1 });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(8),
      existingEvents: [],
      concurrency: 4,
    });

    expect(result.progress.phase).toBe("error");
    expect(result.progress.messageCode).toBe(GITHUB_ERROR_CODES.rateLimited);
    expect(calls).toBe(1);
  });

  it("still backs off and retries secondary rate limits while other logins run", async () => {
    const slept: number[] = [];
    let secondarySent = false;
    const http: HttpPort = {
      async request(req: HttpRequest) {
        await delay(3);
        if (req.url.includes("/users/user-0/starred") && !secondarySent) {
          secondarySent = true;
          return res(
            403,
            { message: "You have exceeded a secondary rate limit." },
            { "x-ratelimit-remaining": "42", "retry-after": "1" },
          );
        }
        return res(200, []);
      },
    };
    const client = new GitHubClient({
      http,
      maxConcurrency: 16,
      maxRetries: 2,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(4),
      existingEvents: [],
      concurrency: 4,
    });

    expect(result.progress.phase).toBe("done");
    expect(result.progress.messageCode).toBe(SYNC_PROGRESS_CODES.completed);
    expect(result.progress.completed).toBe(4);
    expect(slept).toEqual([1000]);
    expect(result.failedCount).toBe(0);
  });

  it("stops dispatching on 401 and fails queued and later requests with the same code", async () => {
    let calls = 0;
    const http: HttpPort = {
      async request() {
        calls++;
        await delay(2);
        return res(401, { message: "Bad credentials" });
      },
    };
    const client = new GitHubClient({ http, maxConcurrency: 1, token: "bad" });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(6),
      existingEvents: [],
      concurrency: 4,
    });

    expect(result.progress.phase).toBe("error");
    expect(result.progress.messageCode).toBe(GITHUB_ERROR_CODES.invalidToken);
    // Only the first HTTP request is sent; queued workers fail locally with auth code.
    expect(calls).toBe(1);
    expect(result.failures.length).toBeGreaterThanOrEqual(1);
    expect(result.failures.every((f) => f.code === GITHUB_ERROR_CODES.invalidToken)).toBe(true);

    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "auth",
      code: GITHUB_ERROR_CODES.invalidToken,
    });
    expect(calls).toBe(1);
  });

  it("pauses the whole queue during secondary rate limit backoff and resumes after", async () => {
    const starredCalls: string[] = [];
    const slept: number[] = [];
    const sleepControl: { release: (() => void) | null } = { release: null };
    let user0Attempts = 0;
    const http: HttpPort = {
      async request(req: HttpRequest) {
        if (!req.url.includes("/starred")) return res(200, []);
        const match = /\/users\/([^/]+)\/starred/.exec(req.url);
        const login = match?.[1] ?? "";
        starredCalls.push(login);
        if (login === "user-0" && user0Attempts++ === 0) {
          return res(
            403,
            { message: "You have exceeded a secondary rate limit." },
            { "x-ratelimit-remaining": "42", "retry-after": "1" },
          );
        }
        return res(200, []);
      },
    };
    const client = new GitHubClient({
      http,
      maxConcurrency: 1,
      maxRetries: 2,
      sleep: (ms) => {
        slept.push(ms);
        return new Promise<void>((resolve) => {
          sleepControl.release = resolve;
        });
      },
    });
    const pending = syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(2),
      existingEvents: [],
      concurrency: 2,
    });

    // Wait for the backoff to start instead of assuming it has after a fixed delay,
    // then give queued work a chance to (wrongly) dispatch.
    await vi.waitFor(() => expect(slept).toEqual([1000]), { timeout: WAIT_TIMEOUT_MS });
    await delay(15);
    expect(starredCalls).toEqual(["user-0"]);
    expect(slept).toEqual([1000]);
    sleepControl.release?.();
    const result = await pending;
    expect(result.progress.phase).toBe("done");
    expect(result.progress.completed).toBe(2);
    expect(starredCalls.filter((l) => l === "user-0")).toHaveLength(2);
    expect(starredCalls.filter((l) => l === "user-1")).toHaveLength(1);
  });

  it("pauses queued requests on a retry-after rate limit response", async () => {
    const calls: string[] = [];
    const slept: number[] = [];
    const sleepControl: { release: (() => void) | null } = { release: null };
    const http: HttpPort = {
      async request(req: HttpRequest) {
        calls.push(req.url);
        if (calls.length === 1) {
          return res(403, { message: "API rate limit exceeded" }, { "retry-after": "2" });
        }
        return res(200, { ok: true });
      },
    };
    const client = new GitHubClient({
      http,
      maxConcurrency: 1,
      sleep: (ms) => {
        slept.push(ms);
        return new Promise<void>((resolve) => {
          sleepControl.release = resolve;
        });
      },
    });
    const first = client.getJson("https://api.github.com/a");
    const second = client.getJson("https://api.github.com/b");
    await expect(first).rejects.toMatchObject({ kind: "rate_limit", status: 403 });
    await vi.waitFor(() => expect(slept).toHaveLength(1), { timeout: WAIT_TIMEOUT_MS });
    await delay(10);
    expect(calls).toHaveLength(1);
    expect(slept).toHaveLength(1);
    sleepControl.release?.();
    await expect(second).resolves.toMatchObject({ data: { ok: true } });
    expect(calls).toHaveLength(2);
  });

  it("sleeps once per retry-after even when the clock advances between every read", async () => {
    // Regression: the pause used to be recorded again after the slot was released. If a
    // millisecond passed in between, the deadline moved past the sleep already running and
    // the queued request slept a second time, which hung the test above under load.
    let now = Date.parse("2026-01-01T00:00:00Z");
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now++);
    try {
      const calls: string[] = [];
      const slept: number[] = [];
      const releases: Array<() => void> = [];
      const http: HttpPort = {
        async request(req: HttpRequest) {
          calls.push(req.url);
          return calls.length === 1
            ? res(403, { message: "API rate limit exceeded" }, { "retry-after": "2" })
            : res(200, { ok: true });
        },
      };
      const client = new GitHubClient({
        http,
        maxConcurrency: 1,
        sleep: (ms) => {
          slept.push(ms);
          return new Promise<void>((resolve) => releases.push(resolve));
        },
      });
      const first = client.getJson("https://api.github.com/a");
      const second = client.getJson("https://api.github.com/b");
      await expect(first).rejects.toMatchObject({ kind: "rate_limit", status: 403 });
      await delay(0);
      expect(calls).toHaveLength(1);
      expect(slept).toHaveLength(1);
      // The pause still covers the requested 2s, minus the few reads of the ticking clock.
      expect(slept[0]).toBeGreaterThan(1_900);
      expect(slept[0]).toBeLessThanOrEqual(2_000);
      releases[0]();
      await delay(0);
      expect(slept).toHaveLength(1);
      expect(calls).toHaveLength(2);
      await expect(second).resolves.toMatchObject({ data: { ok: true } });
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps reporting per-login failures alongside successful parallel logins", async () => {
    const http: HttpPort = {
      async request(req: HttpRequest) {
        await delay(2);
        if (req.url.includes("/users/user-0/starred")) {
          return res(404, { message: "Not Found" });
        }
        if (req.url.includes("/users/user-1/starred")) {
          return res(500, { message: "boom" });
        }
        if (req.url.includes("/users/user-2/starred")) {
          return res(200, [
            {
              starred_at: "2026-03-01T00:00:00Z",
              repo: { full_name: "ok/repo", stargazers_count: 9 },
            },
          ]);
        }
        return res(200, []);
      },
    };
    const client = new GitHubClient({ http, maxConcurrency: 16 });
    const result = await syncAllStars({
      client,
      me: "",
      tastemakers: tastemakers(3),
      existingEvents: [],
      concurrency: 3,
    });

    expect(result.progress.phase).toBe("done");
    expect(result.progress.completed).toBe(3);
    expect(result.failedCount).toBe(2);
    expect(result.failures.map((f) => f.login).sort()).toEqual(["user-0", "user-1"]);
    expect(result.newEvents.map((e) => e.repo)).toEqual(["ok/repo"]);
    expect(result.updatedRepos["ok/repo"]?.fullName).toBe("ok/repo");
  });
});

describe("GitHubClient pause deadline", { timeout: SUITE_TIMEOUT_MS }, () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the longest retry-after when 1s and 5s arrive together", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const dispatched: Array<{ path: string; at: number }> = [];
    const secondary = (retryAfter: string) =>
      res(
        403,
        { message: "You have exceeded a secondary rate limit." },
        { "retry-after": retryAfter, "x-ratelimit-remaining": "42" },
      );
    const http: HttpPort = {
      async request(req: HttpRequest) {
        const path = new URL(req.url).pathname;
        dispatched.push({ path, at: Date.now() - start });
        const seen = dispatched.filter((d) => d.path === path).length;
        if (path === "/a" && seen === 1) return secondary("1");
        if (path === "/b" && seen === 1) return secondary("5");
        return res(200, { ok: true });
      },
    };
    const client = new GitHubClient({ http, maxConcurrency: 4, maxRetries: 2 });
    const a = client.getJson("https://api.github.com/a");
    const b = client.getJson("https://api.github.com/b");
    await vi.advanceTimersByTimeAsync(0);
    // Both rate-limited responses are in; a third request arrives while the pause runs.
    const c = client.getJson("https://api.github.com/c");
    await vi.advanceTimersByTimeAsync(1_100);
    expect(dispatched.map((d) => d.path)).toEqual(["/a", "/b"]);
    await vi.advanceTimersByTimeAsync(3_800);
    expect(dispatched.map((d) => d.path)).toEqual(["/a", "/b"]);
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([a, b, c]);
    for (const d of dispatched.slice(2)) expect(d.at).toBeGreaterThanOrEqual(5_000);
    expect(dispatched.map((d) => d.path).sort()).toEqual(["/a", "/a", "/b", "/b", "/c"]);
  });
});
