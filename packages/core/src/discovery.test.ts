import { describe, expect, it } from "vitest";
import {
  discoverPeople,
  isBotAccount,
  resolveDiscoveryBudget,
  selectSeedReposForCostarrers,
  selectSeedTastemakers,
} from "./discovery.ts";
import { GitHubClient } from "./github.ts";
import { MemoryStoragePort, type HttpPort, type HttpRequest, type HttpResponse } from "./ports.ts";
import type { Decision, Repo, StarEvent, Tastemaker } from "./types.ts";

class FakeHttpPort implements HttpPort {
  calls: HttpRequest[] = [];

  constructor(private handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.handler(req);
  }
}

function jsonRes(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function ghUser(login: string, type = "User", avatarUrl?: string) {
  return {
    login,
    type,
    avatar_url: avatarUrl ?? `https://avatars.githubusercontent.com/${login}`,
    html_url: `https://github.com/${login}`,
  };
}

function makeRepo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: `Description of ${fullName}`,
    language: "TypeScript",
    stars: 420,
    topics: ["devtools"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-10-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function tm(login: string, weight = 1.0): Tastemaker {
  return { login, note: "", weight };
}

function headerValue(req: HttpRequest, name: string): string | undefined {
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (k.toLowerCase() === low) return v;
  }
  return undefined;
}

function starred(...items: Array<[repo: string, starredAt: string]>) {
  return items.map(([full, starredAt]) => ({
    starred_at: starredAt,
    repo: {
      full_name: full,
      stargazers_count: 100,
      html_url: `https://github.com/${full}`,
      owner: { login: full.split("/")[0] },
    },
  }));
}

/** A star made just now, for runs that do not pin `now`. */
function freshStar() {
  return starred(["some/tool", new Date().toISOString()]);
}

describe("isBotAccount", () => {
  it("filters known bots, [bot] suffixes, -bot/_bot suffixes, and non-User account types", () => {
    expect(isBotAccount("dependabot[bot]", "Bot")).toBe(true);
    expect(isBotAccount("github-actions[bot]", "User")).toBe(true);
    expect(isBotAccount("dependabot", "User")).toBe(true);
    expect(isBotAccount("renovate", "User")).toBe(true);
    expect(isBotAccount("release-bot", "User")).toBe(true);
    expect(isBotAccount("ci_bot", "User")).toBe(true);
    expect(isBotAccount("vercel", "Organization")).toBe(true);
    expect(isBotAccount("some-org", "Organization")).toBe(true);
  });

  it("keeps ordinary human handles including words ending in bot like talbot or robot", () => {
    expect(isBotAccount("antfu", "User")).toBe(false);
    expect(isBotAccount("talbot", "User")).toBe(false);
    expect(isBotAccount("robot", "User")).toBe(false);
    expect(isBotAccount("botanist", "User")).toBe(false);
  });
});

describe("resolveDiscoveryBudget & seed selection", () => {
  it("shrinks sampling depth in anonymous mode and tightens further when remaining quota is low", () => {
    const authBudget = resolveDiscoveryBudget({ hasAuth: true, remaining: 4800 });
    const anonBudget = resolveDiscoveryBudget({ hasAuth: false, remaining: 55 });
    const lowBudget = resolveDiscoveryBudget({ hasAuth: true, remaining: 28 });

    expect(authBudget.maxTastemakers).toBeGreaterThan(anonBudget.maxTastemakers);
    expect(authBudget.maxRequests).toBeGreaterThan(anonBudget.maxRequests);
    expect(anonBudget.maxProfileEnrichments).toBe(0);
    expect(anonBudget.maxSampledRepos).toBeLessThanOrEqual(1);
    expect(lowBudget.maxRequests).toBe(3); // 28 - 25 reserve
    expect(lowBudget.maxProfileEnrichments).toBe(0);
  });

  it("selectSeedTastemakers ranks by weight desc, local event count desc, then login asc", () => {
    const events: StarEvent[] = [
      { login: "bob", repo: "a/1", starredAt: "2026-10-01T00:00:00Z", starsWhenSeen: 10 },
      { login: "bob", repo: "a/2", starredAt: "2026-10-02T00:00:00Z", starsWhenSeen: 10 },
      { login: "charlie", repo: "a/1", starredAt: "2026-10-01T00:00:00Z", starsWhenSeen: 10 },
    ];
    const picked = selectSeedTastemakers(
      [tm("charlie", 1), tm("alice", 2), tm("bob", 1), tm("david", 1)],
      events,
      3,
    );
    expect(picked.map((t) => t.login)).toEqual(["alice", "bob", "charlie"]);
  });

  it("selectSeedReposForCostarrers prioritizes kept & consensus repos and excludes archived/awesome lists", () => {
    const repos: Record<string, Repo> = {
      "acme/awesome-ai": makeRepo("acme/awesome-ai", { topics: ["awesome", "awesome-list"] }),
      "acme/old-tool": makeRepo("acme/old-tool", { archived: true }),
      "acme/kept-cli": makeRepo("acme/kept-cli", { stars: 900 }),
      "acme/mega-framework": makeRepo("acme/mega-framework", { stars: 95_000 }),
      "acme/consensus-db": makeRepo("acme/consensus-db", { stars: 1_200 }),
    };
    const decisions: Record<string, Decision> = {
      "acme/kept-cli": { repo: "acme/kept-cli", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
      "acme/awesome-ai": { repo: "acme/awesome-ai", decision: "keep", decidedAt: "2026-12-02T00:00:00Z" },
    };
    const events: StarEvent[] = [
      { login: "tm1", repo: "acme/consensus-db", starredAt: "2026-11-01T00:00:00Z", starsWhenSeen: 1000 },
      { login: "tm2", repo: "acme/consensus-db", starredAt: "2026-11-02T00:00:00Z", starsWhenSeen: 1100 },
      { login: "me-user", repo: "acme/mega-framework", starredAt: "2026-11-03T00:00:00Z", starsWhenSeen: 95000 },
      { login: "me-user", repo: "acme/old-tool", starredAt: "2026-11-03T00:00:00Z", starsWhenSeen: 200 },
    ];

    const picked = selectSeedReposForCostarrers({
      me: "me-user",
      events,
      repos,
      decisions,
      excludeCuratedLists: true,
      limit: 3,
    });
    expect(picked).toEqual(["acme/kept-cli", "acme/consensus-db"]);
    expect(picked).not.toContain("acme/awesome-ai");
    expect(picked).not.toContain("acme/old-tool");
  });
});

describe("discoverPeople live pipeline", () => {
  it("scores 2-hop tastemaker co-occurrence, user following, and repo co-starrers deterministically", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/starred")) {
        return jsonRes(200, starred(["some/tool", "2026-12-15T00:00:00Z"]), {
          "x-ratelimit-remaining": "4893",
        });
      }
      if (req.url.includes("/users/me-user/following")) {
        return jsonRes(
          200,
          [
            ghUser("FollowedAndVouched"),
            ghUser("OnlyFollowed"),
            ghUser("tm-high"), // already a tastemaker -> filtered
            ghUser("dismissed-user"), // dismissed -> filtered
          ],
          { "x-ratelimit-remaining": "4900" },
        );
      }
      if (req.url.includes("/users/tm-high/following")) {
        return jsonRes(
          200,
          [
            ghUser("followedandvouched"), // case-insensitive merge with FollowedAndVouched
            ghUser("TwoHopStar"),
            ghUser("dependabot[bot]", "Bot"),
            ghUser("some-org", "Organization"),
            ghUser("me-user"), // self -> filtered
          ],
          { "x-ratelimit-remaining": "4899" },
        );
      }
      if (req.url.includes("/users/tm-normal/following")) {
        return jsonRes(
          200,
          [
            ghUser("TwoHopStar"),
            ghUser("SingleVouch"),
            ghUser("release-bot"),
          ],
          { "x-ratelimit-remaining": "4898" },
        );
      }
      if (req.url.includes("/repos/TwoHopStar/fast-cli/stargazers")) {
        return jsonRes(
          200,
          [
            ghUser("CoStarrerOnly"),
            ghUser("FollowedAndVouched"),
            ghUser("renovate"),
          ],
          { "x-ratelimit-remaining": "4897" },
        );
      }
      if (req.url.includes("/users/FollowedAndVouched")) {
        return jsonRes(
          200,
          {
            ...ghUser("FollowedAndVouched"),
            name: "Alice Lin",
            bio: "Systems & devtools builder",
          },
          { "x-ratelimit-remaining": "4896" },
        );
      }
      if (req.url.includes("/users/TwoHopStar")) {
        return jsonRes(
          200,
          {
            ...ghUser("TwoHopStar"),
            name: "Two Hop",
            bio: "Author of fast-cli",
          },
          { "x-ratelimit-remaining": "4895" },
        );
      }
      return jsonRes(200, ghUser("generic"), { "x-ratelimit-remaining": "4894" });
    });

    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "me-user",
      tastemakers: [tm("tm-high", 2.0), tm("tm-normal", 1.0)],
      excludedPeople: { "Dismissed-User": "Dismissed" },
      repos: {
        "TwoHopStar/fast-cli": makeRepo("TwoHopStar/fast-cli", { stars: 850 }),
      },
      decisions: {
        "TwoHopStar/fast-cli": {
          repo: "TwoHopStar/fast-cli",
          decision: "keep",
          decidedAt: "2026-12-10T00:00:00Z",
        },
      },
      hasAuth: true,
      includeFollowed: true,
      budget: { maxProfileEnrichments: 2 },
      now: new Date("2026-12-20T00:00:00Z"),
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(false);
    expect(res.meta.sampledTastemakers).toBe(2);
    expect(res.meta.sampledRepos).toBe(1);
    expect(res.meta.sourcesUsed).toEqual(
      expect.arrayContaining(["user_following", "two_hop", "repo_costarrer", "repo_overlap"]),
    );

    const logins = res.suggestions.map((s) => s.login);
    // Filtered out: self, tastemaker, dismissed, bots, orgs
    expect(logins).not.toContain("me-user");
    expect(logins).not.toContain("tm-high");
    expect(logins).not.toContain("dismissed-user");
    expect(logins).not.toContain("dependabot[bot]");
    expect(logins).not.toContain("some-org");
    expect(logins).not.toContain("release-bot");
    expect(logins).not.toContain("renovate");

    // Top two should be FollowedAndVouched (multi-signal: followed + high-weight vouch + co-star)
    // and TwoHopStar (2 vouches + authored kept repo)
    expect(logins.slice(0, 2)).toEqual(["FollowedAndVouched", "TwoHopStar"]);

    const top = res.suggestions[0];
    expect(top.followed).toBe(true);
    expect(top.vouched).toBe(1);
    expect(top.vouchedBy).toEqual(["tm-high"]);
    expect(top.costar).toBe(1);
    expect(top.shared).toContain("TwoHopStar/fast-cli");
    expect(top.name).toBe("Alice Lin");
    expect(top.bio).toBe("Systems & devtools builder");
    expect(top.reasons?.map((r) => r.kind)).toEqual(
      expect.arrayContaining(["vouched_by", "user_following", "repo_costarrer"]),
    );

    const second = res.suggestions[1];
    expect(second.vouched).toBe(2);
    expect(second.vouchedBy).toEqual(["tm-high", "tm-normal"]);
    expect(second.shared).toContain("TwoHopStar/fast-cli");
    expect(second.reasons?.map((r) => r.kind)).toEqual(
      expect.arrayContaining(["vouched_by", "repo_author"]),
    );

    // SingleVouch and OnlyFollowed have one weak signal and no overlap, so they are gated out
    expect(logins.slice(2)).toEqual(["CoStarrerOnly"]);
  });

  it("degrades gracefully on mid-run rate limit and returns partial ranked results without crashing", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/tm0/following")) {
        return jsonRes(200, [ghUser("partial-candidate")], { "x-ratelimit-remaining": "11" });
      }
      if (req.url.includes("/users/tm1/following")) {
        return jsonRes(200, [ghUser("partial-candidate")], { "x-ratelimit-remaining": "10" });
      }
      if (req.url.includes("/users/tm2/following")) {
        return jsonRes(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" });
      }
      throw new Error(`Should not have called ${req.url} after rate limit`);
    });

    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [tm("tm0", 3), tm("tm1", 2), tm("tm2", 1.5), tm("tm3", 1)],
      hasAuth: true,
      budget: { minRemainingReserve: 0 },
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("rate_limit");
    expect(res.suggestions.map((s) => s.login)).toEqual(["partial-candidate"]);
    // Stopped immediately after tm2 hit rate limit; tm3 was never requested
    expect(http.calls.some((c) => c.url.includes("/users/tm3/"))).toBe(false);
  });

  it("respects anonymous reduced budget and reports anonymous_budget status cleanly", async () => {
    const http = new FakeHttpPort((req) => {
      const body = req.url.includes("/starred") ? freshStar() : [ghUser("shared-cand")];
      return jsonRes(200, body, { "x-ratelimit-remaining": "45" });
    });

    const tastemakers = Array.from({ length: 10 }, (_, i) => tm(`tm-${i + 1}`, 2 - i * 0.1));
    const client = new GitHubClient({ http }); // no token
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers,
      hasAuth: false,
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("anonymous_budget");
    // Anonymous default caps tastemakers at 4 and skips profile enrichments
    expect(res.meta.sampledTastemakers).toBe(4);
    expect(http.calls).toHaveLength(5); // 4 networks + 1 activity check
    expect(res.suggestions.map((s) => s.login)).toEqual(["shared-cand"]);
  });

  it("leverages ETag 304 cache hits without burning uncached request budget", async () => {
    const storage = new MemoryStoragePort();
    const http = new FakeHttpPort((req) => {
      const etag = `W/"etag-${req.url}"`;
      if (headerValue(req, "If-None-Match") === etag) {
        return jsonRes(304, "", { "x-ratelimit-remaining": "40" });
      }
      if (req.url.includes("/users/tm1/following")) {
        return jsonRes(200, [ghUser("cached-dev")], { etag, "x-ratelimit-remaining": "40" });
      }
      if (req.url.includes("/users/tm2/following")) {
        return jsonRes(200, [ghUser("cached-dev"), ghUser("second-dev")], {
          etag,
          "x-ratelimit-remaining": "39",
        });
      }
      return jsonRes(200, freshStar(), { etag, "x-ratelimit-remaining": "38" });
    });

    const first = await discoverPeople({
      client: new GitHubClient({ http, storage }),
      me: "",
      tastemakers: [tm("tm1", 2), tm("tm2", 1)],
      hasAuth: false,
      budget: { maxRequests: 2 },
    });
    expect(first.meta.requests).toBe(2);
    expect(first.meta.cacheHits).toBe(0);
    expect(first.suggestions[0].login).toBe("cached-dev");
    expect(first.suggestions[0].vouched).toBe(2);

    // Second run with maxRequests: 1 still finishes BOTH cached tastemakers because 304 hits don't burn uncached budget
    const second = await discoverPeople({
      client: new GitHubClient({ http, storage }),
      me: "",
      tastemakers: [tm("tm1", 2), tm("tm2", 1)],
      hasAuth: false,
      budget: { maxRequests: 1 },
    });
    expect(second.meta.cacheHits).toBe(2);
    expect(second.suggestions[0].login).toBe("cached-dev");
    expect(second.suggestions[0].vouched).toBe(2);
  });

  it("falls back to local 0-API star overlap when remaining quota is already at reserve", async () => {
    const http = new FakeHttpPort(() => {
      throw new Error("Should not issue network calls when remaining <= reserve");
    });
    const client = new GitHubClient({ http, token: "ghp_test" });
    client.remaining = 10; // below auth minRemainingReserve (25)

    const res = await discoverPeople({
      client,
      me: "me-user",
      tastemakers: [tm("tm1")],
      events: [
        { login: "me-user", repo: "org/cool-lib", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 300 },
        { login: "local-peer", repo: "org/cool-lib", starredAt: "2026-12-05T00:00:00Z", starsWhenSeen: 310 },
      ],
      repos: { "org/cool-lib": makeRepo("org/cool-lib") },
      hasAuth: true,
      now: new Date("2026-12-20T00:00:00Z"),
    });

    expect(http.calls).toHaveLength(0);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("rate_limit");
    expect(res.suggestions.map((s) => s.login)).toEqual(["local-peer"]);
    expect(res.suggestions[0].overlap).toBe(1);
    expect(res.suggestions[0].recent).toBe(1);
    expect(res.suggestions[0].sources).toEqual(["repo_overlap"]);
  });

  it("surfaces 401 authentication errors as phase=error instead of silently succeeding", async () => {
    const http = new FakeHttpPort(() => jsonRes(401, { message: "Bad credentials" }));
    const client = new GitHubClient({ http, token: "bad_token" });
    const res = await discoverPeople({
      client,
      me: "me-user",
      tastemakers: [tm("tm1")],
      hasAuth: true,
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.message).toContain("401");
  });

  it("surfaces 401 during two_hop as fatal phase=error and stops the pipeline", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/tm1/following")) {
        return jsonRes(401, { message: "Bad credentials" });
      }
      throw new Error(`Should not have called ${req.url} after fatal 401`);
    });
    const client = new GitHubClient({ http, token: "bad_token" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [tm("tm1", 2), tm("tm2", 1)],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.stage).toBe("two_hop");
    expect(res.progress.currentTarget).toBe("tm1");
    expect(res.progress.messageCode).toBe("github.invalidToken");
    expect(res.progress.messageParams).toEqual({ status: 401 });
    expect(res.progress.message).toContain("401");
    expect(res.suggestions).toEqual([]);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(res.meta.sampledTastemakers).toBe(0);
    expect(res.meta.requests).toBe(1);
    expect(http.calls).toHaveLength(1);
  });

  it("surfaces 401 during repo_overlap as fatal phase=error and stops the pipeline", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/repos/org/cool-lib/stargazers")) {
        return jsonRes(401, { message: "Bad credentials" });
      }
      throw new Error(`Should not have called ${req.url} after fatal 401`);
    });
    const client = new GitHubClient({ http, token: "bad_token" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [],
      repos: { "org/cool-lib": makeRepo("org/cool-lib") },
      decisions: {
        "org/cool-lib": {
          repo: "org/cool-lib",
          decision: "keep",
          decidedAt: "2026-12-10T00:00:00Z",
        },
      },
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.stage).toBe("repo_overlap");
    expect(res.progress.currentTarget).toBe("org/cool-lib");
    expect(res.progress.messageCode).toBe("github.invalidToken");
    expect(res.progress.messageParams).toEqual({ status: 401 });
    expect(res.suggestions).toEqual([]);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(res.meta.sampledRepos).toBe(0);
    expect(res.meta.requests).toBe(1);
    expect(http.calls).toHaveLength(1);
  });

  it("surfaces network failure before any API success during two_hop as fatal phase=error", async () => {
    const http = new FakeHttpPort(() => {
      throw new Error("socket hang up");
    });
    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [tm("tm1", 2)],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.stage).toBe("two_hop");
    expect(res.progress.currentTarget).toBe("tm1");
    expect(res.progress.messageCode).toBe("github.networkUnreachable");
    expect(res.progress.messageParams).toEqual({ detail: "socket hang up" });
    expect(res.suggestions).toEqual([]);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(http.calls).toHaveLength(1);
  });

  it("surfaces network failure before any API success during repo_overlap as fatal phase=error", async () => {
    const http = new FakeHttpPort(() => {
      throw new Error("connection reset");
    });
    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [],
      repos: { "org/cool-lib": makeRepo("org/cool-lib") },
      decisions: {
        "org/cool-lib": {
          repo: "org/cool-lib",
          decision: "keep",
          decidedAt: "2026-12-10T00:00:00Z",
        },
      },
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.stage).toBe("repo_overlap");
    expect(res.progress.currentTarget).toBe("org/cool-lib");
    expect(res.progress.messageCode).toBe("github.networkUnreachable");
    expect(res.progress.messageParams).toEqual({ detail: "connection reset" });
    expect(res.suggestions).toEqual([]);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(http.calls).toHaveLength(1);
  });

  it("surfaces 401 during user_following with full error metadata", async () => {
    const http = new FakeHttpPort(() => jsonRes(401, { message: "Bad credentials" }));
    const client = new GitHubClient({ http, token: "bad_token" });
    const res = await discoverPeople({
      client,
      me: "me-user",
      tastemakers: [],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("error");
    expect(res.progress.stage).toBe("user_following");
    expect(res.progress.currentTarget).toBe("me-user");
    expect(res.progress.messageCode).toBe("github.invalidToken");
    expect(res.progress.messageParams).toEqual({ status: 401 });
    expect(res.suggestions).toEqual([]);
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(res.meta.requests).toBe(1);
  });

  it("skips non-rate-limit 403 errors in two_hop and keeps scanning remaining tastemakers", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/blocked-tm/following")) {
        return jsonRes(
          403,
          { message: "Repository access blocked" },
          { "x-ratelimit-remaining": "4900" },
        );
      }
      if (req.url.includes("/users/valid-tm/following")) {
        return jsonRes(200, [ghUser("good-candidate")], { "x-ratelimit-remaining": "4899" });
      }
      if (req.url.includes("/users/other-tm/following")) {
        return jsonRes(200, [ghUser("good-candidate")], { "x-ratelimit-remaining": "4898" });
      }
      if (req.url.includes("/starred")) {
        return jsonRes(200, freshStar(), { "x-ratelimit-remaining": "4897" });
      }
      throw new Error(`Unexpected request ${req.url}`);
    });
    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [tm("blocked-tm", 2), tm("valid-tm", 1), tm("other-tm", 1)],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(true);
    expect(res.meta.degradedReason).toBe("partial_errors");
    expect(res.meta.sampledTastemakers).toBe(2);
    expect(res.suggestions.map((s) => s.login)).toEqual(["good-candidate"]);
  });

  it("uses candidate stars when a repo's stargazer list is forbidden and keeps scanning remaining repos", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/repos/org/blocked-repo/stargazers")) {
        return jsonRes(
          403,
          { message: "Repository access blocked" },
          { "x-ratelimit-remaining": "4900" },
        );
      }
      if (req.url.includes("/repos/org/good-repo/stargazers")) {
        return jsonRes(200, [ghUser("co-star")], { "x-ratelimit-remaining": "4899" });
      }
      if (req.url.includes("/users/co-star/starred")) {
        return jsonRes(200, freshStar());
      }
      throw new Error(`Unexpected request ${req.url}`);
    });
    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [],
      repos: {
        "org/blocked-repo": makeRepo("org/blocked-repo", { stars: 5000 }),
        "org/good-repo": makeRepo("org/good-repo", { stars: 4000 }),
      },
      decisions: {
        "org/blocked-repo": {
          repo: "org/blocked-repo",
          decision: "keep",
          decidedAt: "2026-12-10T00:00:00Z",
        },
        "org/good-repo": {
          repo: "org/good-repo",
          decision: "keep",
          decidedAt: "2026-12-10T00:00:00Z",
        },
      },
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(false);
    expect(res.meta.degradedReason).toBeNull();
    expect(res.meta.sampledRepos).toBe(2);
    expect(res.suggestions.map((s) => s.login)).toEqual(["co-star"]);
  });

  it("skips non-fatal 404 tastemaker errors and keeps scanning remaining tastemakers", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/ghost-tm/following")) {
        return jsonRes(404, { message: "Not Found" }, { "x-ratelimit-remaining": "4900" });
      }
      if (req.url.includes("/starred")) {
        return jsonRes(200, freshStar(), { "x-ratelimit-remaining": "4897" });
      }
      return jsonRes(200, [ghUser("good-candidate")], { "x-ratelimit-remaining": "4898" });
    });

    const client = new GitHubClient({ http, token: "ghp_test" });
    const res = await discoverPeople({
      client,
      me: "",
      tastemakers: [tm("ghost-tm", 2), tm("valid-tm", 1), tm("other-tm", 1)],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    expect(res.progress.phase).toBe("done");
    expect(res.meta.degraded).toBe(false);
    expect(res.meta.degradedReason).toBeNull();
    expect(res.suggestions.map((s) => s.login)).toEqual(["good-candidate"]);
  });
});

describe("discoverPeople signal quality", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const recent = "2026-12-10T00:00:00Z";
  const old = "2025-01-01T00:00:00Z";

  function network(
    following: Record<string, string[]>,
    stars: Record<string, ReturnType<typeof starred>>,
    remaining = "4900",
  ) {
    return new FakeHttpPort((req) => {
      const [, login, kind] = /\/users\/([^/]+)\/(following|starred)/.exec(req.url) ?? [];
      const body =
        kind === "starred" ? (stars[login] ?? []) : (following[login] ?? []).map((l) => ghUser(l));
      return jsonRes(200, body, { "x-ratelimit-remaining": remaining });
    });
  }

  it("drops single-hop zero-overlap accounts and verified inactive ones", async () => {
    const http = network(
      { tm1: ["ask", "atl", "dormant", "active"], tm2: ["dormant", "active"] },
      {
        dormant: starred(["x/old", old]),
        active: starred(["x/new", recent], ["me/liked", old]),
      },
    );
    const res = await discoverPeople({
      client: new GitHubClient({ http, token: "ghp_test" }),
      me: "",
      tastemakers: [tm("tm1"), tm("tm2")],
      decisions: {
        "me/liked": { repo: "me/liked", decision: "keep", decidedAt: recent },
      },
      hasAuth: true,
      budget: { maxProfileEnrichments: 0, maxSampledRepos: 0 },
      now,
    });

    expect(res.suggestions.map((s) => s.login)).toEqual(["active"]);
    expect(res.suggestions[0]).toMatchObject({
      recent90dStars: 1,
      recent: 1,
      overlap: 1,
      shared: ["me/liked"],
    });
    // Gated-out accounts never cost a request
    expect(http.calls.some((c) => /\/users\/(ask|atl)\//.test(c.url))).toBe(false);
  });

  it("never suggests accounts the user follows or has removed", async () => {
    const people = ["already-followed", "Removed-One", "fresh"];
    const http = network(
      { "me-user": ["already-followed"], tm1: people, tm2: people },
      Object.fromEntries(people.map((p) => [p, starred(["x/new", recent])])),
    );
    const res = await discoverPeople({
      client: new GitHubClient({ http, token: "ghp_test" }),
      me: "me-user",
      tastemakers: [tm("tm1"), tm("tm2")],
      excludedTastemakers: ["removed-one"],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
      now,
    });
    expect(res.suggestions.map((s) => s.login)).toEqual(["fresh"]);
  });

  it("stops paging at the request budget and withholds results when following is incomplete", async () => {
    const http = new FakeHttpPort((req) => {
      expect(req.url).toContain("/users/me-user/following");
      return jsonRes(200, [], {
        link: '<https://api.github.com/users/me-user/following?per_page=100&page=2>; rel="next"',
        "x-ratelimit-remaining": "4900",
      });
    });
    const res = await discoverPeople({
      client: new GitHubClient({ http, token: "ghp_test" }),
      me: "me-user",
      tastemakers: [tm("tm1"), tm("tm2")],
      budget: { maxRequests: 1, userFollowingPages: 10 },
      now,
    });

    expect(http.calls).toHaveLength(1);
    expect(res.meta.degradedReason).toBe("budget_cap");
    expect(res.suggestions).toEqual([]);
  });

  it("finishes without a budget warning when only optional profile enrichment is skipped", async () => {
    const http = network(
      { tm1: ["fresh"], tm2: ["fresh"] },
      { fresh: starred(["x/new", recent]) },
    );
    const res = await discoverPeople({
      client: new GitHubClient({ http, token: "ghp_test" }),
      me: "",
      tastemakers: [tm("tm1"), tm("tm2")],
      budget: { maxRequests: 3 },
      now,
    });

    expect(http.calls).toHaveLength(3);
    expect(res.meta.degradedReason).toBeNull();
    expect(res.suggestions.map((s) => s.login)).toEqual(["fresh"]);
  });

  it("leaves unchecked activity undefined and ranks verified candidates first", async () => {
    const http = network(
      { tm1: ["aaa-popular", "zzz-leader"], tm2: ["aaa-popular", "zzz-leader"], tm3: ["zzz-leader"] },
      { "zzz-leader": starred(["x/new", recent]) },
    );
    const res = await discoverPeople({
      client: new GitHubClient({ http, token: "ghp_test" }),
      me: "",
      tastemakers: [tm("tm1"), tm("tm2"), tm("tm3")],
      hasAuth: true,
      budget: { maxProfileEnrichments: 0, maxActivityChecks: 1 },
      now,
    });
    expect(res.suggestions.map((s) => [s.login, s.recent90dStars])).toEqual([
      ["zzz-leader", 1],
      ["aaa-popular", undefined],
    ]);
  });
});
