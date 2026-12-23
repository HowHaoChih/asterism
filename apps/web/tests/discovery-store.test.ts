import { describe, expect, it } from "vitest";
import {
  GitHubClient,
  MemoryStoragePort,
  type AsterismState,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  applyDiscoveryResult,
  dismissSuggestionPersistentState,
  followSuggestionState,
  formatDiscoveryToast,
  hasDiscoverySeeds,
  resolveDiscoveryMe,
  runDiscoveryRefresh,
} from "../src/store/discovery";

class FakeHttpPort implements HttpPort {
  calls: HttpRequest[] = [];

  constructor(private handler: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.handler(req);
  }
}

function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers,
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

function ghUser(login: string, type = "User") {
  return {
    login,
    type,
    avatar_url: `https://avatars.githubusercontent.com/${login}`,
    html_url: `https://github.com/${login}`,
  };
}

/** One recent star, so activity verification sees a live account. */
function recentStars() {
  return jsonRes(200, [
    {
      starred_at: new Date().toISOString(),
      repo: { full_name: "some/tool", stargazers_count: 10, owner: { login: "some" } },
    },
  ]);
}

function liveState(overrides: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: {
      ...base.config,
      mode: "live",
      me: "my-handle",
      tastemakers: [
        { login: "tm-alpha", note: "rust", weight: 2.0 },
        { login: "tm-beta", note: "ts", weight: 1.0 },
      ],
      excludedPeople: {},
    },
    events: [],
    decisions: {},
    suggestions: [],
    ...overrides,
  };
}

describe("web discovery store coordination", () => {
  it("refreshes suggestions, updates lastDiscoveryAt & discoveryMeta, and emits progress", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/users/my-handle/following")) {
        return jsonRes(200, [ghUser("cand-one"), ghUser("cand-two")], {
          "x-ratelimit-remaining": "4950",
        });
      }
      if (req.url.includes("/users/tm-alpha/following")) {
        return jsonRes(200, [ghUser("cand-one"), ghUser("cand-three")], {
          "x-ratelimit-remaining": "4949",
        });
      }
      if (req.url.includes("/users/tm-beta/following")) {
        return jsonRes(200, [ghUser("cand-one")], {
          "x-ratelimit-remaining": "4948",
        });
      }
      return jsonRes(200, ghUser("generic"), { "x-ratelimit-remaining": "4947" });
    });

    const state0 = liveState();
    const phases: string[] = [];
    const { result, applyToState } = await runDiscoveryRefresh({
      state: state0,
      client: new GitHubClient({ http, token: "ghp_test" }),
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
      now: new Date("2026-12-21T10:00:00Z"),
      onProgress: (p) => phases.push(p.phase),
    });

    const state1 = applyToState(state0);
    expect(result.progress.phase).toBe("done");
    expect(phases[phases.length - 1]).toBe("done");
    expect(state1.lastDiscoveryAt).toBe("2026-12-21T10:00:00.000Z");
    expect(state1.discoveryMeta?.sampledTastemakers).toBe(2);
    expect(state1.discoveryMeta?.remaining).toBeLessThanOrEqual(4948);
    // cand-one / cand-two are already followed; cand-three has one voucher and no overlap
    expect(state1.suggestions.map((s) => s.login)).toEqual([]);
  });

  it("promotes a suggestion to a tastemaker and removes it from suggestions", async () => {
    const state0 = liveState({
      suggestions: [
        {
          login: "AliceDev",
          followed: true,
          costar: 0,
          vouched: 2,
          overlap: 1,
          recent: 3,
          score: 10.5,
          shared: ["AliceDev/tool"],
        },
        {
          login: "BobDev",
          followed: false,
          costar: 0,
          vouched: 1,
          overlap: 0,
          recent: 0,
          score: 3.0,
          shared: [],
        },
      ],
    });

    const followed = followSuggestionState(state0, "AliceDev", "From Discover", 1.0);
    expect(followed.status).toBe("added");
    if (followed.status !== "added") return;

    expect(followed.state.config.tastemakers.map((tm) => tm.login)).toContain("AliceDev");
    expect(followed.state.suggestions.map((s) => s.login)).toEqual(["BobDev"]);
  });

  it("persists dismissed suggestions in excludedPeople and keeps them excluded on subsequent refreshes", async () => {
    const storage = new MemoryStoragePort();
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/starred")) return recentStars();
      if (req.url.includes("/users/my-handle/following")) {
        return jsonRes(200, [ghUser("already-followed")], {
          "x-ratelimit-remaining": "4900",
        });
      }
      if (req.url.includes("/users/tm-alpha/following")) {
        return jsonRes(200, [ghUser("dismiss-me"), ghUser("keep-me")], {
          "x-ratelimit-remaining": "4899",
        });
      }
      if (req.url.includes("/users/tm-beta/following")) {
        return jsonRes(200, [ghUser("Dismiss-Me"), ghUser("keep-me")], {
          "x-ratelimit-remaining": "4898",
        });
      }
      return jsonRes(200, [], { "x-ratelimit-remaining": "4897" });
    });

    // First refresh discovers both candidates
    const s0 = liveState();
    const first = await runDiscoveryRefresh({
      state: s0,
      client: new GitHubClient({ http, storage, token: "ghp_test" }),
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });
    const s1 = first.applyToState(s0);
    expect(s1.suggestions.map((s) => s.login)).toEqual(["dismiss-me", "keep-me"]);

    // User dismisses "dismiss-me" and persists state via StoragePort
    const s2 = dismissSuggestionPersistentState(s1, "dismiss-me", "Not my stack");
    expect(s2.suggestions.map((s) => s.login)).toEqual(["keep-me"]);
    expect(s2.config.excludedPeople["dismiss-me"]).toBe("Not my stack");

    await storage.saveState(s2);
    const reloaded = await storage.loadState();
    expect(reloaded).not.toBeNull();

    // Second refresh after reload must NEVER resurface "dismiss-me" (even with different casing)
    const second = await runDiscoveryRefresh({
      state: reloaded!,
      client: new GitHubClient({ http, storage, token: "ghp_test" }),
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });
    const s3 = second.applyToState(reloaded!);
    expect(s3.suggestions.map((s) => s.login)).toEqual(["keep-me"]);
    expect(s3.config.excludedPeople["dismiss-me"]).toBe("Not my stack");
  });

  it("re-filters concurrent follow/dismiss mutations when applying an in-flight discovery result", async () => {
    const http = new FakeHttpPort((req) => {
      if (req.url.includes("/starred")) return recentStars();
      if (/\/users\/tm-(alpha|beta)\/following/.test(req.url)) {
        return jsonRes(200, [ghUser("in-flight-dismissed"), ghUser("in-flight-followed"), ghUser("still-valid")], {
          "x-ratelimit-remaining": "4900",
        });
      }
      return jsonRes(200, [], { "x-ratelimit-remaining": "4899" });
    });

    const s0 = liveState({ config: { ...liveState().config, me: "" } });
    const run = await runDiscoveryRefresh({
      state: s0,
      client: new GitHubClient({ http, token: "ghp_test" }),
      hasAuth: true,
      budget: { maxProfileEnrichments: 0 },
    });

    // Simulate user dismissing one and following another while scan was in flight
    const sMutated1 = dismissSuggestionPersistentState(s0, "in-flight-dismissed");
    const sMutated2Res = followSuggestionState(sMutated1, "in-flight-followed");
    expect(sMutated2Res.status).toBe("added");
    if (sMutated2Res.status !== "added") return;

    const finalState = run.applyToState(sMutated2Res.state);
    expect(finalState.suggestions.map((s) => s.login)).toEqual(["still-valid"]);
  });

  it("preserves existing suggestions when discovery fails with a fatal error", async () => {
    const http = new FakeHttpPort(() => jsonRes(401, { message: "Bad credentials" }));
    const existing = [
      {
        login: "existing-demo",
        followed: true,
        costar: 0,
        vouched: 1,
        overlap: 2,
        recent: 5,
        score: 6,
        shared: ["a/b"],
      },
    ];
    const s0 = liveState({ suggestions: existing });
    const { result } = await runDiscoveryRefresh({
      state: s0,
      client: new GitHubClient({ http, token: "bad" }),
      hasAuth: true,
    });
    const s1 = applyDiscoveryResult(s0, result);
    expect(result.progress.phase).toBe("error");
    expect(s1.suggestions).toEqual(existing);
  });

  it("strips demo-explorer placeholder in demo mode and preserves demo suggestions until refreshed", () => {
    const demo = createDemoState();
    expect(demo.config.mode).toBe("demo");
    expect(demo.suggestions.length).toBeGreaterThan(0);
    expect(resolveDiscoveryMe(demo)).toBe("");
    expect(hasDiscoverySeeds(demo)).toBe(true);

    const emptyLive = liveState({
      config: { ...liveState().config, me: "", tastemakers: [] },
      decisions: {},
    });
    expect(hasDiscoverySeeds(emptyLive)).toBe(false);
  });

  it("formats localized discovery toast messages for all outcomes", () => {
    const baseMeta = {
      lastDiscoveryAt: "2026-12-21T00:00:00Z",
      requests: 3,
      cacheHits: 0,
      remaining: 50,
      degraded: false,
      degradedReason: null,
      sourcesUsed: ["two_hop" as const],
      sampledTastemakers: 2,
      sampledRepos: 0,
    };
    const baseProgress = {
      phase: "done" as const,
      completed: 2,
      total: 2,
      candidatesFound: 2,
      requests: 3,
      cacheHits: 0,
      remaining: 50,
      degraded: false,
      message: "ok",
    };

    expect(
      formatDiscoveryToast("en", {
        suggestions: [{ login: "a", followed: false, costar: 0, vouched: 1, overlap: 0, recent: 0, score: 3, shared: [] }],
        progress: baseProgress,
        meta: baseMeta,
      }),
    ).toContain("found 1");

    expect(
      formatDiscoveryToast("zh-TW", {
        suggestions: [{ login: "a", followed: false, costar: 0, vouched: 1, overlap: 0, recent: 0, score: 3, shared: [] }],
        progress: { ...baseProgress, degraded: true },
        meta: { ...baseMeta, degraded: true, degradedReason: "anonymous_budget" },
      }),
    ).toContain("節流模式");

    expect(
      formatDiscoveryToast("ja", {
        suggestions: [],
        progress: baseProgress,
        meta: baseMeta,
      }),
    ).toContain("新しい候補");

    expect(
      formatDiscoveryToast("ko", {
        suggestions: [],
        progress: { ...baseProgress, phase: "error", message: "HTTP 401" },
        meta: baseMeta,
      }),
    ).toContain("HTTP 401");
  });
});
