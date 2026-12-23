import { describe, expect, it } from "vitest";
import {
  GITHUB_ERROR_CODES,
  GitHubApiError,
  GitHubClient,
  MemoryStoragePort,
  SYNC_PROGRESS_CODES,
  syncAllStars,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type StarEvent,
  type Tastemaker,
} from "@asterism/core";
import { translateCode, translateSyncProgress } from "../src/i18n/coreErrors";

class FakeHttpPort implements HttpPort {
  calls: HttpRequest[] = [];

  constructor(private handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.handler(req);
  }
}

function response(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function rawRepo(fullName: string, overrides: Record<string, unknown> = {}) {
  return {
    full_name: fullName,
    description: `desc ${fullName}`,
    language: "TypeScript",
    stargazers_count: 42,
    topics: ["test"],
    created_at: "2025-01-01T00:00:00Z",
    pushed_at: "2026-01-01T00:00:00Z",
    archived: false,
    html_url: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function starredItem(fullName: string, starredAt: string, overrides: Record<string, unknown> = {}) {
  return { starred_at: starredAt, repo: rawRepo(fullName, overrides) };
}

function event(login: string, repo: string, starredAt: string): StarEvent {
  return { login, repo, starredAt, starsWhenSeen: 10 };
}

const tastemaker = (login: string, weight = 1): Tastemaker => ({ login, note: "", weight });

function headerValue(req: HttpRequest, name: string): string | undefined {
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (k.toLowerCase() === low) return v;
  }
  return undefined;
}

describe("syncAllStars incremental sync", () => {
  it("fetches new events since the latest existing star, merges repos and orgs, and reports progress", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/alice/starred")) {
        return response(200, [
          starredItem("new/alice-repo", "2026-02-01T00:00:00Z"),
          starredItem("old/alice-repo", "2026-01-10T00:00:00Z"),
        ]);
      }
      if (req.url.includes("/users/alice/orgs")) {
        return response(200, [{ login: "acme" }, { login: "labs" }]);
      }
      if (req.url.includes("/users/bob/starred")) {
        return response(200, [starredItem("bob/repo", "2026-02-03T00:00:00Z")]);
      }
      throw new Error(`unexpected request ${req.url}`);
    });

    const client = new GitHubClient({ http, token: "ghp_test" });
    const progressEvents: string[] = [];
    const res = await syncAllStars({
      client,
      me: "bob",
      tastemakers: [tastemaker("alice", 1.5)],
      existingEvents: [event("alice", "old/alice-repo", "2026-01-10T00:00:00Z")],
      onProgress: (p) => progressEvents.push(p.phase),
    });

    // "me" is synced first so a limited quota still captures the user's own library.
    expect(res.newEvents).toEqual([
      { login: "bob", repo: "bob/repo", starredAt: "2026-02-03T00:00:00Z", starsWhenSeen: 42 },
      { login: "alice", repo: "new/alice-repo", starredAt: "2026-02-01T00:00:00Z", starsWhenSeen: 42 },
    ]);
    expect(Object.keys(res.updatedRepos).sort()).toEqual(["bob/repo", "new/alice-repo"]);
    expect(res.userOrgs).toEqual({ alice: ["acme", "labs"] });
    expect(res.progress.phase).toBe("done");
    expect(res.progress.total).toBe(2);
    expect(res.progress.completed).toBe(2);
    expect(res.progress.newEvents).toBe(2);
    expect(res.progress.requests).toBe(3);
    // core emits a code + params; the web layer localizes it.
    expect(res.progress.messageCode).toBe(SYNC_PROGRESS_CODES.completed);
    expect(res.progress.messageParams?.newEvents).toBe(2);
    expect(
      translateSyncProgress("zh-TW", res.progress.messageCode, res.progress.messageParams),
    ).toContain("新增 2");
    expect(
      translateSyncProgress("en", res.progress.messageCode, res.progress.messageParams),
    ).toContain("2 new stars");
    expect(progressEvents).toEqual(["running", "running", "done"]);

    // Since cutoff stopped pagination after the older item; old event is not re-emitted.
    const aliceStarredCalls = http.calls.filter((c) => c.url.includes("/users/alice/starred"));
    expect(aliceStarredCalls).toHaveLength(1);
    expect(headerValue(aliceStarredCalls[0], "Authorization")).toBe("Bearer ghp_test");
    expect(res.newEvents.some((e) => e.repo === "old/alice-repo")).toBe(false);
  });

  it("does not duplicate the current user when they are also listed as a tastemaker (case-insensitive)", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/starred")) {
        return response(200, [starredItem("a/b", "2026-01-01T00:00:00Z")]);
      }
      throw new Error(`unexpected request ${req.url}`);
    });
    const res = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "ALICE",
      tastemakers: [tastemaker("alice")],
      existingEvents: [],
    });
    expect(http.calls).toHaveLength(1);
    expect(res.newEvents).toHaveLength(1);
    expect(res.userOrgs).toEqual({});
    expect(res.progress.total).toBe(1);
  });

  it("skips non-fatal per-user errors and continues with remaining logins", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/alice/starred")) {
        return response(404, { message: "Not Found" });
      }
      if (req.url.includes("/users/carol/starred")) {
        return response(403, { message: "forbidden" }, { "x-ratelimit-remaining": "50" });
      }
      if (req.url.includes("/users/bob/starred")) {
        return response(200, [starredItem("bob/repo", "2026-02-03T00:00:00Z")]);
      }
      return response(404, { message: "Not Found" });
    });

    const res = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "bob",
      tastemakers: [tastemaker("alice"), tastemaker("carol")],
      existingEvents: [],
    });

    expect(res.progress.phase).toBe("done");
    expect(res.progress.completed).toBe(3);
    expect(res.newEvents.map((e) => e.repo)).toEqual(["bob/repo"]);
    // core emits a code + params; the web layer localizes it.
    expect(res.progress.messageCode).toBe(SYNC_PROGRESS_CODES.completed);
    expect(res.progress.messageParams?.newEvents).toBe(1);
    expect(
      translateSyncProgress("zh-TW", res.progress.messageCode, res.progress.messageParams),
    ).toContain("新增 1");
    expect(
      translateSyncProgress("en", res.progress.messageCode, res.progress.messageParams),
    ).toContain("1 new stars");
  });

  it("aborts with partial results on auth errors", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/alice/starred")) {
        return response(200, [starredItem("alice/repo", "2026-02-01T00:00:00Z")]);
      }
      if (req.url.includes("/users/alice/orgs")) return response(200, []);
      if (req.url.includes("/users/bob/starred")) {
        return response(401, { message: "Bad credentials" });
      }
      throw new Error(`unexpected request ${req.url}`);
    });

    const res = await syncAllStars({
      client: new GitHubClient({ http, token: "bad" }),
      me: "bob",
      tastemakers: [tastemaker("alice")],
      existingEvents: [],
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.currentLogin).toBe("bob");
    expect(res.progress.completed).toBe(0);
    expect(res.progress.messageCode).toBe(GITHUB_ERROR_CODES.invalidToken);
    expect(
      translateCode("zh-TW", res.progress.messageCode, res.progress.messageParams),
    ).toContain("Token 無效");
    expect(
      translateCode("en", res.progress.messageCode, res.progress.messageParams),
    ).toContain("token is invalid");
    expect(res.newEvents.map((e) => e.repo)).toEqual([]);
    expect(res.updatedRepos["alice/repo"]).toBeUndefined();
  });

  it("aborts on rate limit errors without continuing to later logins", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/alice/starred")) {
        return response(403, { message: "rate limited" }, { "x-ratelimit-remaining": "0" });
      }
      throw new Error(`unexpected request ${req.url}`);
    });
    const res = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "alice",
      tastemakers: [],
      existingEvents: [],
    });
    expect(res.progress.phase).toBe("error");
    expect(res.progress.messageCode).toBe(GITHUB_ERROR_CODES.rateLimited);
    expect(
      translateCode("zh-TW", res.progress.messageCode, res.progress.messageParams),
    ).toContain("額度受限");
    expect(
      translateCode("en", res.progress.messageCode, res.progress.messageParams),
    ).toContain("rate limit");
    expect(http.calls).toHaveLength(1);
  });

  it("aborts on network errors", async () => {
    const http = new FakeHttpPort(() => {
      throw new Error("socket hang up");
    });
    const res = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "alice",
      tastemakers: [],
      existingEvents: [],
    });
    expect(res.progress.phase).toBe("error");
    expect(res.progress.messageCode).toBe(GITHUB_ERROR_CODES.networkUnreachable);
    expect(
      translateCode("zh-TW", res.progress.messageCode, res.progress.messageParams),
    ).toContain("無法連線至 GitHub");
    expect(
      translateCode("en", res.progress.messageCode, res.progress.messageParams),
    ).toContain("Could not reach GitHub");
  });

  it("tolerates org fetch failures without failing the sync", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/alice/starred")) {
        return response(200, [starredItem("alice/repo", "2026-02-01T00:00:00Z")]);
      }
      if (req.url.includes("/users/alice/orgs")) {
        return response(500, { message: "boom" });
      }
      if (req.url.includes("/users/bob/starred")) {
        return response(200, []);
      }
      throw new Error(`unexpected request ${req.url}`);
    });
    const res = await syncAllStars({
      client: new GitHubClient({ http }),
      me: "bob",
      tastemakers: [tastemaker("alice")],
      existingEvents: [],
    });
    expect(res.progress.phase).toBe("done");
    expect(res.userOrgs).toEqual({});
    expect(res.newEvents).toHaveLength(1);
  });
});

describe("GitHubClient ETag cache and pagination", () => {
  it("sends If-None-Match and reuses cached body on 304 without counting it as a new response", async () => {
    const storage = new MemoryStoragePort();
    const body = [starredItem("cached/repo", "2026-01-01T00:00:00Z")];
    const http = new FakeHttpPort((req) => {
      if (headerValue(req, "If-None-Match") === 'W/"etag-1"') {
        return response(304, "", {});
      }
      return response(200, body, { etag: 'W/"etag-1"', link: '<https://api.github.com/x?page=2>; rel="next"' });
    });

    const first = new GitHubClient({ http, storage });
    const items = await first.fetchStarred("alice", { maxPages: 1 });
    expect(items).toHaveLength(1);
    expect(first.requests).toBe(1);
    expect(first.cacheHits).toBe(0);

    const second = new GitHubClient({ http, storage });
    const cachedItems = await second.fetchStarred("alice", { maxPages: 1 });
    expect(cachedItems).toHaveLength(1);
    expect(second.requests).toBe(1);
    expect(second.cacheHits).toBe(1);
    expect(headerValue(http.calls[1], "If-None-Match")).toBe('W/"etag-1"');
  });

  it("reports cache hits during a second sync run", async () => {
    const storage = new MemoryStoragePort();
    const http = new FakeHttpPort((req) => {
      if (headerValue(req, "If-None-Match") === 'W/"etag-sync"') {
        return response(304, "", {});
      }
      return response(
        200,
        [starredItem("sync/repo", "2026-03-01T00:00:00Z")],
        { etag: 'W/"etag-sync"' },
      );
    });

    const first = await syncAllStars({
      client: new GitHubClient({ http, storage }),
      me: "alice",
      tastemakers: [],
      existingEvents: [],
    });
    expect(first.newEvents).toHaveLength(1);
    expect(first.progress.cacheHits).toBe(0);

    const second = await syncAllStars({
      client: new GitHubClient({ http, storage }),
      me: "alice",
      tastemakers: [],
      existingEvents: first.newEvents,
    });
    expect(second.progress.phase).toBe("done");
    expect(second.progress.cacheHits).toBe(1);
    expect(second.newEvents).toEqual([]);
    expect(second.updatedRepos).toEqual({});
    expect(http.calls).toHaveLength(2);
  });

  it("follows Link rel=next pages up to maxPages", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("page=2")) {
        return response(200, [starredItem("page/two", "2026-01-02T00:00:00Z")]);
      }
      return response(
        200,
        [starredItem("page/one", "2026-01-03T00:00:00Z")],
        { link: '<https://api.github.com/users/alice/starred?page=2>; rel="next"' },
      );
    });
    const client = new GitHubClient({ http });
    const items = await client.fetchStarred("alice", { maxPages: 2 });
    expect(items.map((i) => i.repo.fullName)).toEqual(["page/one", "page/two"]);
    expect(http.calls).toHaveLength(2);

    const limited = new GitHubClient({ http: new FakeHttpPort(httpHandlerWithNext) });
    const onePage = await limited.fetchStarred("alice", { maxPages: 1 });
    expect(onePage).toHaveLength(1);
  });

  it("maps HTTP errors to typed GitHubApiError kinds", async () => {
    const make = (status: number, headers: Record<string, string> = {}) =>
      new GitHubClient({
        http: new FakeHttpPort(() => response(status, { message: "msg" }, headers)),
      });

    await expect(make(401).getJson("https://api.github.com/user")).rejects.toMatchObject({
      name: "GitHubApiError",
      kind: "auth",
      status: 401,
    });
    await expect(make(403, { "retry-after": "60" }).getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "rate_limit",
      status: 403,
    });
    await expect(make(403).getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "forbidden",
      status: 403,
    });
    await expect(make(404).getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "not_found",
      status: 404,
    });
    await expect(make(500).getJson("https://api.github.com/user")).rejects.toMatchObject({
      kind: "other",
      status: 500,
    });
    const err = await make(403).getJson("https://api.github.com/user").catch((e) => e);
    expect(err).toBeInstanceOf(GitHubApiError);
  });

  it("stops making requests once rate limit is exhausted", async () => {
    const http = new FakeHttpPort(() =>
      response(200, { resources: { core: { remaining: 0, limit: 60 } } }, { "x-ratelimit-remaining": "0" }),
    );
    const client = new GitHubClient({ http });
    await client.getJson("https://api.github.com/rate_limit");
    expect(client.remaining).toBe(0);
    await expect(client.getJson("https://api.github.com/user")).rejects.toMatchObject({ kind: "rate_limit" });
    expect(http.calls).toHaveLength(1);
  });
});

function httpHandlerWithNext(req: HttpRequest): HttpResponse {
  if (req.url.includes("page=2")) {
    return response(200, [starredItem("page/two", "2026-01-02T00:00:00Z")]);
  }
  return response(200, [starredItem("page/one", "2026-01-03T00:00:00Z")], {
    link: '<https://api.github.com/users/alice/starred?page=2>; rel="next"',
  });
}
