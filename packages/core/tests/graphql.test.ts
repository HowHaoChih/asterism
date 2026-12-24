import { describe, expect, it } from "vitest";
import {
  GitHubClient,
  applyRepoFreshness,
  applyUsersMetadata,
  detectRepoBreakout,
  fetchReposFreshnessBatch,
  fetchReposSecurityPolicyBatch,
  fetchUsersMetadataBatch,
  isValidGithubLogin,
  normalizeSpdxId,
  parseRepoFullName,
  syncAllStars,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type Repo,
} from "../src/index.ts";

interface GqlBody {
  query: string;
  variables: Record<string, string>;
}
type Reply = { status?: number; headers?: Record<string, string>; body: unknown };

function harness(reply: (body: GqlBody, call: number, req: HttpRequest) => Reply, token = "ghp_t") {
  const calls: Array<{ req: HttpRequest; body: GqlBody }> = [];
  const http: HttpPort = {
    async request(req): Promise<HttpResponse> {
      const body = JSON.parse(req.body ?? "{}") as GqlBody;
      calls.push({ req, body });
      const r = reply(body, calls.length, req);
      return {
        status: r.status ?? 200,
        headers: r.headers ?? {},
        text: typeof r.body === "string" ? r.body : JSON.stringify(r.body),
      };
    },
  };
  return { calls, client: new GitHubClient({ http, token, sleep: async () => {} }) };
}

const rateLimit = { cost: 1, remaining: 4999, resetAt: "2026-01-01T00:00:00Z" };

function repoNode(name: string, over: Record<string, unknown> = {}) {
  return {
    nameWithOwner: name,
    stargazerCount: 100,
    pushedAt: "2026-01-02T00:00:00Z",
    isArchived: false,
    description: "desc",
    licenseInfo: { spdxId: "MIT" },
    primaryLanguage: { name: "Rust" },
    repositoryTopics: { totalCount: 1, nodes: [{ topic: { name: "cli" } }] },
    ...over,
  };
}

/** Answers every requested repo alias. */
function answerRepos(body: GqlBody, over: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { rateLimit };
  for (let i = 0; body.variables[`o${i}`]; i++) {
    data[`r${i}`] = repoNode(`${body.variables[`o${i}`]}/${body.variables[`n${i}`]}`, over);
  }
  return data;
}

function repo(fullName: string, over: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: "",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...over,
  };
}

const names = (n: number) => Array.from({ length: n }, (_, i) => `o/r${i}`);

describe("input validation", () => {
  it.each(['a"b', "a(b", "a)b", "a\nb", "a\n", "a b", "a{b", "", "-a", "__proto__", "a".repeat(40)])(
    "rejects login %j",
    (login) => expect(isValidGithubLogin(login)).toBe(false),
  );

  it.each(['o/r"', "o/r)", "o/r\n", "o", "o/r/x", "/r", "o/", "o/..", "o/.", "o.x/r"])(
    "rejects repo %j",
    (name) => expect(parseRepoFullName(name)).toBeNull(),
  );

  it("accepts legal names", () => {
    expect(isValidGithubLogin("octo-cat_corp")).toBe(true);
    expect(parseRepoFullName("o-1/.github_x-y")).toEqual({ owner: "o-1", name: ".github_x-y" });
  });

  it("never sends invalid input and keeps names out of the query text", async () => {
    const evil = 'x") { id } evil: user(login: "y';
    const { client, calls } = harness(() => ({ body: { data: { rateLimit, u0: { login: "torvalds" } } } }));
    const result = await fetchUsersMetadataBatch(client, [evil, "torvalds"]);
    expect(result.invalid).toEqual([evil]);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.variables).toEqual({ u0: "torvalds" });
    expect(calls[0].body.query).not.toMatch(/torvalds|evil/);
    expect(calls[0].req).toMatchObject({ method: "POST", url: "https://api.github.com/graphql" });
  });

  it("sends nothing when every input is invalid", async () => {
    const { client, calls } = harness(() => ({ body: {} }));
    expect((await fetchReposFreshnessBatch(client, ["bad"])).invalid).toEqual(["bad"]);
    expect(calls).toHaveLength(0);
  });
});

describe("fetchUsersMetadataBatch", () => {
  it("parses profiles and drops blank or non-https values", async () => {
    const { client } = harness(() => ({
      body: {
        data: {
          rateLimit,
          u0: {
            login: "Octo",
            name: " Octo Cat ",
            avatarUrl: "https://avatars.githubusercontent.com/u/1",
            bio: "hi",
            followers: { totalCount: 7 },
            starredRepositories: { totalCount: 9 },
          },
          u1: { login: "b", name: null, avatarUrl: "javascript:alert(1)", bio: "" },
        },
      },
    }));
    const result = await fetchUsersMetadataBatch(client, ["octo", "b"]);
    expect(result.users).toEqual({
      octo: {
        login: "Octo",
        displayName: "Octo Cat",
        avatarUrl: "https://avatars.githubusercontent.com/u/1",
        bio: "hi",
        followers: 7,
        starredCount: 9,
      },
      b: { login: "b" },
    });
    expect(result.rateLimit).toEqual(rateLimit);

    const [tm] = applyUsersMetadata([{ login: "OCTO", note: "n", weight: 2, bio: "old" }], result.users);
    expect(tm).toMatchObject({ login: "OCTO", note: "n", weight: 2, bio: "hi", displayName: "Octo Cat" });
  });

  it("keeps successful aliases when others are NOT_FOUND or unavailable", async () => {
    const { client } = harness(() => ({
      body: {
        data: { rateLimit, u0: { login: "a" }, u1: null, u2: null },
        errors: [
          { type: "NOT_FOUND", path: ["u1"], message: "Could not resolve" },
          { type: "FORBIDDEN", path: ["u2"], message: "SSO" },
        ],
      },
    }));
    const result = await fetchUsersMetadataBatch(client, ["a", "ghost", "sso"]);
    expect(Object.keys(result.users)).toEqual(["a"]);
    expect(result.notFound).toEqual(["ghost"]);
    expect(result.unavailable).toEqual(["sso"]);
    expect(result.aborted).toBeUndefined();
  });

  it("queries case variants once and answers every spelling", async () => {
    const { client, calls } = harness(() => ({ body: { data: { u0: { login: "Octo" } } } }));
    const result = await fetchUsersMetadataBatch(client, ["octo", "Octo", "octo"]);
    expect(calls[0].body.variables).toEqual({ u0: "octo" });
    expect(Object.keys(result.users)).toEqual(["octo", "Octo"]);
  });
});

describe("fetchReposFreshnessBatch", () => {
  it("splits 65 repos into 40 + 25", async () => {
    const { client, calls } = harness((body) => ({ body: { data: answerRepos(body) } }));
    const result = await fetchReposFreshnessBatch(client, names(65));
    expect(calls.map((c) => Object.keys(c.body.variables).length / 2)).toEqual([40, 25]);
    expect(Object.keys(result.patches)).toHaveLength(65);
    expect(result.requests).toBe(2);
    expect(result.pending).toEqual([]);
  });

  it("returns mergeable patches and clears licenses GitHub does not assert", async () => {
    const { client } = harness((body) => ({
      body: {
        data: {
          ...answerRepos(body),
          r1: repoNode("o/r1", { licenseInfo: { spdxId: "NOASSERTION" }, description: null, pushedAt: null }),
        },
      },
    }));
    const stored = {
      "o/r0": repo("o/r0"),
      "o/r1": repo("o/r1", { license: "MIT", pushedAt: "2025-01-01T00:00:00Z" }),
    };
    const { patches } = await fetchReposFreshnessBatch(client, Object.keys(stored));
    const merged = applyRepoFreshness(stored, patches);
    expect(merged["o/r0"]).toMatchObject({
      license: "MIT",
      language: "Rust",
      topics: ["cli"],
      pushedAt: "2026-01-02T00:00:00Z",
      createdAt: "2020-01-01T00:00:00Z",
    });
    expect(merged["o/r1"].license).toBeUndefined();
    expect(merged["o/r1"].pushedAt).toBe("2025-01-01T00:00:00Z");
    expect(stored["o/r1"].license).toBe("MIT");
    expect([normalizeSpdxId("NOASSERTION"), normalizeSpdxId(null), normalizeSpdxId("Apache-2.0")]).toEqual([
      undefined,
      undefined,
      "Apache-2.0",
    ]);
  });

  it("reads where a repository comes from and how busy it is", async () => {
    const { client, calls } = harness(() => ({
      body: {
        data: {
          r0: repoNode("o/r0", {
            homepageUrl: null,
            forkCount: 7,
            isFork: true,
            parent: { nameWithOwner: "up/stream" },
            issues: { totalCount: 4 },
            pullRequests: { totalCount: 2 },
          }),
          r1: repoNode("o/r1", { homepageUrl: "https://r1.dev/docs", isFork: false, parent: null }),
          r2: repoNode("o/r2"),
        },
      },
    }));
    const { patches } = await fetchReposFreshnessBatch(client, names(3));
    expect(calls[0].body.query).toContain("parent { nameWithOwner }");
    expect(patches["o/r0"]).toMatchObject({
      homepage: "",
      forks: 7,
      openIssues: 6,
      isFork: true,
      parentFullName: "up/stream",
    });
    expect(patches["o/r1"]).toMatchObject({ homepage: "https://r1.dev/docs", isFork: false });
    expect(patches["o/r1"]).not.toHaveProperty("openIssues");
    // Whatever GitHub did not answer stays unknown.
    for (const field of ["homepage", "forks", "openIssues", "isFork", "parentFullName"]) {
      expect(patches["o/r2"]).not.toHaveProperty(field);
    }
  });

  it("reads the security policy and never guesses it", async () => {
    const answers = [true, false, null, undefined, "true", 1, {}];
    const { client, calls } = harness(() => ({
      body: {
        data: Object.fromEntries(
          answers.map((value, i) => [`r${i}`, repoNode(`o/r${i}`, { isSecurityPolicyEnabled: value })]),
        ),
      },
    }));
    const { patches } = await fetchReposFreshnessBatch(client, names(answers.length));
    expect(calls[0].body.query).toContain("isSecurityPolicyEnabled");
    // Open alert counts are maintainer-only, so that field is never asked for.
    expect(calls[0].body.query).not.toMatch(/vulnerabilityAlerts|hasVulnerabilityAlertsEnabled/);
    expect(patches["o/r0"].hasSecurityPolicy).toBe(true);
    expect(patches["o/r1"].hasSecurityPolicy).toBe(false);
    for (let i = 2; i < answers.length; i++) {
      expect(patches[`o/r${i}`]).not.toHaveProperty("hasSecurityPolicy");
    }
    // No clear answer keeps the last known one.
    const stored = { "o/r2": repo("o/r2", { hasSecurityPolicy: true }), "o/r1": repo("o/r1", { hasSecurityPolicy: true }) };
    const merged = applyRepoFreshness(stored, patches);
    expect(merged["o/r2"].hasSecurityPolicy).toBe(true);
    expect(merged["o/r1"].hasSecurityPolicy).toBe(false);
  });

  it("does not replace a fuller topic list with a truncated page", async () => {
    const nodes = Array.from({ length: 10 }, (_, i) => ({ topic: { name: `t${i}` } }));
    const { client } = harness((body) => ({
      body: { data: answerRepos(body, { repositoryTopics: { totalCount: 15, nodes } }) },
    }));
    const previousRepos = {
      "o/r0": repo("o/r0", { topics: Array.from({ length: 15 }, (_, i) => `t${i}`) }),
      "o/r1": repo("o/r1"),
    };
    const { patches } = await fetchReposFreshnessBatch(client, names(2), { previousRepos });
    expect(patches["o/r0"]).not.toHaveProperty("topics");
    expect(patches["o/r1"].topics).toHaveLength(10);
  });

  it("reports star deltas, breakouts and renames", async () => {
    const { client } = harness(() => ({
      body: {
        data: {
          r0: repoNode("o/r0", { stargazerCount: 1500 }),
          r1: repoNode("new/home", { stargazerCount: 90 }),
        },
      },
    }));
    const result = await fetchReposFreshnessBatch(client, names(2), {
      previousRepos: { "o/r0": repo("o/r0", { stars: 1000 }), "o/r1": repo("o/r1") },
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(result.starsDelta).toEqual({ "o/r0": 500, "o/r1": -10 });
    expect(result.breakouts).toEqual([
      { fullName: "o/r0", previousStars: 1000, stars: 1500, starsDelta: 500, growth: 0.5 },
    ]);
    expect(result.renamed).toEqual({ "o/r1": "new/home" });
  });

  it("only treats old repos with a large absolute and relative gain as breakouts", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const old = repo("o/r", { stars: 1000 });
    expect(detectRepoBreakout(old, 1200, { now })).not.toBeNull();
    expect(detectRepoBreakout(old, 1199, { now })).toBeNull();
    expect(detectRepoBreakout({ ...old, stars: 10_000 }, 10_500, { now })).toBeNull();
    expect(detectRepoBreakout({ ...old, createdAt: "2025-12-01T00:00:00Z" }, 5000, { now })).toBeNull();
    expect(detectRepoBreakout({ ...old, createdAt: "" }, 5000, { now })).toBeNull();
  });
});

describe("fetchReposSecurityPolicyBatch", () => {
  it("asks for that one field, in batches, and sorts out every kind of answer", async () => {
    const { client, calls } = harness((_body, call) =>
      call === 1
        ? {
            body: {
              data: {
                r0: { isSecurityPolicyEnabled: true },
                r1: { isSecurityPolicyEnabled: false },
                r2: { isSecurityPolicyEnabled: null },
                r3: null,
                r4: null,
              },
              errors: [
                { type: "FORBIDDEN", path: ["r2", "isSecurityPolicyEnabled"], message: "SSO" },
                { type: "NOT_FOUND", path: ["r3"], message: "gone" },
              ],
            },
          }
        : { status: 429, body: { message: "slow down" } },
    );
    const result = await fetchReposSecurityPolicyBatch(
      client,
      ["o/a", "o/b", "o/c", "o/d", "o/e", "o/f", "../evil", "o/a) { x }"],
      { batchSize: 5 },
    );
    expect(result.policies).toEqual({ "o/a": true, "o/b": false });
    expect(result).toMatchObject({
      unavailable: ["o/c", "o/e"],
      notFound: ["o/d"],
      invalid: ["../evil", "o/a) { x }"],
      pending: ["o/f"],
      aborted: { reason: "rate_limit" },
    });
    expect(calls).toHaveLength(2);
    for (const { req, body } of calls) {
      expect(req.url).toBe("https://api.github.com/graphql");
      expect(body.query).not.toMatch(/evil|vulnerabilityAlerts|stargazerCount/);
      expect(req.body).not.toContain("ghp_t");
    }
    expect(JSON.stringify(result)).not.toContain("ghp_t");
  });
});

describe("quota and failure handling", () => {
  it("skips without a token and sends nothing", async () => {
    const { client, calls } = harness(() => ({ body: {} }), "");
    const users = await fetchUsersMetadataBatch(client, ["a"]);
    const repos = await fetchReposFreshnessBatch(client, ["o/r"]);
    expect(users).toMatchObject({ users: {}, skipped: "auth_required", requests: 0 });
    expect(repos).toMatchObject({ patches: {}, skipped: "auth_required", requests: 0 });
    expect(calls).toHaveLength(0);
  });

  it("runs without a client token when the HttpPort injects one", async () => {
    const { client, calls } = harness(() => ({ body: { data: { u0: { login: "a" } } } }), "");
    const result = await fetchUsersMetadataBatch(client, ["a"], { authenticated: true });
    expect(result.users.a.login).toBe("a");
    expect(calls[0].req.headers).not.toHaveProperty("Authorization");
  });

  it.each<[string, number, Record<string, string>, string, string]>([
    ["primary 403", 403, { "x-ratelimit-remaining": "0" }, "API rate limit exceeded", "rate_limit"],
    ["secondary 403", 403, { "x-ratelimit-remaining": "50" }, "secondary rate limit", "rate_limit"],
    ["429", 429, {}, "slow down", "rate_limit"],
    ["401", 401, {}, "Bad credentials", "auth"],
    ["plain 403", 403, {}, "Resource not accessible", "forbidden"],
    ["502", 502, {}, "Bad gateway", "other"],
  ])("stops at once on %s and keeps earlier batches", async (_n, status, headers, message, reason) => {
    const { client, calls } = harness((body, call) =>
      call === 1
        ? { body: { data: answerRepos(body) } }
        : { status, headers, body: { message } },
    );
    const result = await fetchReposFreshnessBatch(client, names(130));
    expect(calls).toHaveLength(2);
    expect(result.aborted?.reason).toBe(reason);
    expect(Object.keys(result.patches)).toHaveLength(40);
    expect(result.pending).toEqual(names(130).slice(40));
  });

  it("stops on a RATE_LIMITED error delivered with HTTP 200", async () => {
    const { client, calls } = harness(() => ({
      body: { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] },
    }));
    const result = await fetchReposFreshnessBatch(client, names(65));
    expect(calls).toHaveLength(1);
    expect(result.aborted?.reason).toBe("rate_limit");
    expect(result.pending).toHaveLength(65);
  });

  it("stops before overspending the reported budget", async () => {
    const { client, calls } = harness((body) => ({
      body: { data: { ...answerRepos(body), rateLimit: { ...rateLimit, remaining: 0 } } },
    }));
    const result = await fetchReposFreshnessBatch(client, names(65));
    expect(calls).toHaveLength(1);
    expect(result.aborted?.reason).toBe("rate_limit");
    expect(result.pending).toHaveLength(25);
  });

  it("reports malformed answers, network failures and cancellation without throwing", async () => {
    const malformed = harness(() => ({ body: "<html>" }));
    expect((await fetchUsersMetadataBatch(malformed.client, ["a"])).aborted?.reason).toBe("other");

    const offline = harness(() => {
      throw new Error("offline");
    });
    expect((await fetchUsersMetadataBatch(offline.client, ["a"])).aborted?.reason).toBe("network");

    const cancelled = harness(() => ({ body: {} }));
    const signal = AbortSignal.abort();
    expect((await fetchUsersMetadataBatch(cancelled.client, ["a"], { signal })).aborted?.reason).toBe("cancelled");
    expect(cancelled.calls).toHaveLength(0);
  });

  it("keeps REST usable after the GraphQL budget is exhausted", async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 3600);
    const { client, calls } = harness((_b, _c, req): Reply =>
      req.method === "POST"
        ? {
            status: 403,
            headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset },
            body: { message: "rate limit" },
          }
        : { headers: { "x-ratelimit-remaining": "4000" }, body: { ok: true } },
    );
    await fetchUsersMetadataBatch(client, ["a"]);
    const again = await fetchUsersMetadataBatch(client, ["a"]);
    expect(again.aborted?.reason).toBe("rate_limit");
    expect(calls).toHaveLength(1);
    await expect(client.getJson("https://api.github.com/user")).resolves.toMatchObject({ data: { ok: true } });
  });
});

describe("syncAllStars hydration", () => {
  const starred = [
    {
      starred_at: "2026-01-01T00:00:00Z",
      repo: { full_name: "o/new", stargazers_count: 5, license: { spdx_id: "MIT" }, fork: true, homepage: null, forks_count: 3, open_issues_count: 1 },
    },
  ];
  const run = (
    graphql: (body: GqlBody) => Reply,
    hydrate = true,
    token = "ghp_t",
    more: { existing?: Record<string, Repo>; maxRepos?: number; stars?: unknown[] } = {},
  ) => {
    const h = harness((body, _call, req) => {
      if (req.method === "POST") return graphql(body);
      return { body: req.url.includes("/starred") ? (more.stars ?? starred) : [] };
    }, token);
    return syncAllStars({
      client: h.client,
      me: "",
      tastemakers: [{ login: "alice", note: "", weight: 1 }],
      existingEvents: [],
      ...(hydrate
        ? {
            hydrate: {
              existingRepos: more.existing ?? { "o/old": repo("o/old"), "O/New": repo("O/New") },
              maxRepos: more.maxRepos,
            },
          }
        : {}),
    }).then((result) => ({ result, posts: h.calls.filter((c) => c.req.method === "POST") }));
  };

  it("refreshes profiles and stored repos the sync did not touch", async () => {
    const { result, posts } = await run((body) => ({
      body: {
        data: body.variables.u0
          ? { u0: { login: "alice", avatarUrl: "https://a.test/1" } }
          : answerRepos(body, { stargazerCount: 321, isArchived: true }),
      },
    }));
    expect(posts).toHaveLength(3);
    expect(posts[1].body.variables).toEqual({ o0: "o", n0: "old" });
    // The synced repo is fresh, except for the policy, which this answer leaves open.
    expect(posts[2].body.variables).toEqual({ o0: "o", n0: "new" });
    expect(posts[2].body.query).not.toContain("stargazerCount");
    expect(result.updatedRepos["o/new"]).not.toHaveProperty("hasSecurityPolicy");
    expect(result.updatedRepos["o/old"]).toMatchObject({ stars: 321, archived: true, license: "MIT" });
    expect(result.updatedRepos["o/new"]).toMatchObject({
      stars: 5,
      license: "MIT",
      isFork: true,
      homepage: "",
      forks: 3,
      openIssues: 1,
    });
    expect(result.hydration?.users.users.alice.avatarUrl).toBe("https://a.test/1");
  });

  it("adds the security policy to synced and refreshed repos, unknown ones first", async () => {
    const stars = ["o/known", "o/missing", "o/fresh"].map((full_name, i) => ({
      starred_at: `2026-01-0${3 - i}T00:00:00Z`,
      repo: { full_name, stargazers_count: 5 },
    }));
    const existing = {
      "o/old": repo("o/old"),
      "O/Known": repo("O/Known", { hasSecurityPolicy: true }),
      "o/missing": repo("o/missing"),
    };
    const answer = (body: GqlBody) => ({
      body: { data: answerRepos(body, { isSecurityPolicyEnabled: false }) },
    });
    const { result, posts } = await run(answer, true, "ghp_t", { stars, existing });
    expect(Object.values(posts.at(-1)!.body.variables)).toEqual(["o", "missing", "o", "fresh", "o", "known"]);
    for (const name of ["o/old", "o/known", "o/missing", "o/fresh"]) {
      expect(result.updatedRepos[name].hasSecurityPolicy).toBe(false);
    }
    expect(result.updatedRepos["o/fresh"].stars).toBe(5);

    const capped = await run(answer, true, "ghp_t", { stars, existing, maxRepos: 1 });
    expect(capped.result.hydration?.security).toMatchObject({
      policies: { "o/missing": false },
      pending: ["o/fresh", "o/known"],
    });
    expect(capped.result.updatedRepos["o/fresh"]).not.toHaveProperty("hasSecurityPolicy");
  });

  it("keeps the stars and the refresh when only the policy query fails", async () => {
    const { result } = await run((body) =>
      body.query.includes("PolicyFields")
        ? { status: 502, body: "<html>" }
        : { body: { data: answerRepos(body, { stargazerCount: 321 }) } },
    );
    expect(result.progress.phase).toBe("done");
    expect(result.failures).toEqual([]);
    expect(result.updatedRepos["o/old"].stars).toBe(321);
    expect(result.updatedRepos["o/new"].stars).toBe(5);
    expect(result.updatedRepos["o/new"]).not.toHaveProperty("hasSecurityPolicy");
    expect(result.hydration?.security.pending).toEqual(["o/new"]);
  });

  it("still completes when GraphQL is throttled, without a second query", async () => {
    const { result, posts } = await run(() => ({ status: 429, body: { message: "slow down" } }));
    expect(posts).toHaveLength(1);
    expect(result.progress.phase).toBe("done");
    expect(result.failures).toEqual([]);
    expect(result.newEvents).toHaveLength(1);
    expect(result.hydration?.repos).toMatchObject({
      aborted: { reason: "rate_limit" },
      pending: ["o/old"],
    });
    expect(result.hydration?.security).toMatchObject({
      aborted: { reason: "rate_limit" },
      policies: {},
      pending: ["o/new"],
    });
  });

  it("sends no GraphQL request when anonymous or not requested", async () => {
    const anonymous = await run(() => ({ body: {} }), true, "");
    expect(anonymous.posts).toHaveLength(0);
    expect(anonymous.result.hydration?.users.skipped).toBe("auth_required");
    expect(anonymous.result.hydration?.security.skipped).toBe("auth_required");
    expect(anonymous.result.progress.phase).toBe("done");

    const plain = await run(() => ({ body: {} }), false);
    expect(plain.posts).toHaveLength(0);
    expect(plain.result).not.toHaveProperty("hydration");
  });
});
