// @vitest-environment happy-dom
/** Star sync wiring: GraphQL profile / freshness hydration and desktop notifications. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AsterismState, HttpRequest } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";

const persisted: { current: unknown } = { current: null };
const session = { envToken: true };
const github = { graphqlStatus: 200, aliceStars: true };
const graphqlCalls: HttpRequest[] = [];
const notify = vi.hoisted(() => vi.fn(async () => true));

const AVATAR = "https://avatars.githubusercontent.com/u/1?v=4";

function graphqlBody(req: HttpRequest): unknown {
  const { query, variables } = JSON.parse(req.body ?? "{}") as {
    query: string;
    variables: Record<string, string>;
  };
  const data: Record<string, unknown> = {
    rateLimit: { cost: 1, remaining: 4999, resetAt: "2026-12-22T00:00:00Z" },
  };
  if (query.includes("UserFields")) {
    data.u0 = { login: variables.u0, name: "Alice A.", avatarUrl: AVATAR, bio: "builds tools" };
  } else if (query.includes("PolicyFields")) {
    for (let i = 0; `o${i}` in variables; i++) {
      data[`r${i}`] = { isSecurityPolicyEnabled: true };
    }
  } else {
    data.r0 = {
      nameWithOwner: `${variables.o0}/${variables.n0}`,
      stargazerCount: 321,
      pushedAt: "2026-12-20T00:00:00Z",
      isArchived: true,
      description: "fresh",
      licenseInfo: { spdxId: "MIT" },
      primaryLanguage: { name: "Rust" },
      repositoryTopics: { totalCount: 0, nodes: [] },
    };
  }
  return { data };
}

vi.mock("../src/adapters/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/adapters/tauri")>()),
  notifyDesktopSignals: notify,
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        const res = (status: number, body: unknown) => ({
          status,
          headers: { "x-ratelimit-remaining": "4000" },
          text: JSON.stringify(body),
        });
        if (req.url.endsWith("/graphql")) {
          graphqlCalls.push(req);
          return res(github.graphqlStatus, github.graphqlStatus === 200 ? graphqlBody(req) : {});
        }
        const login = /\/users\/([^/]+)\/starred/.exec(req.url)?.[1];
        if (!login || (login === "alice" && !github.aliceStars)) return res(200, []);
        return res(200, [
          {
            starred_at: "2026-12-01T00:00:00Z",
            repo: { full_name: `${login}/pick`, stargazers_count: 50, owner: { login } },
          },
        ]);
      },
    },
    bootstrap: async () => ({
      available: session.envToken,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: session.envToken,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");

function liveState(): AsterismState {
  const demo = createDemoState();
  return {
    ...demo,
    demoSeed: false,
    config: {
      ...demo.config,
      mode: "live",
      me: "my-handle",
      tastemakers: [{ login: "alice", note: "my note", weight: 2 }],
      lastSyncedAt: null,
    },
    repos: {
      "old/repo": {
        fullName: "old/repo",
        description: "stale",
        language: "",
        stars: 300,
        topics: [],
        createdAt: "2020-01-01T00:00:00Z",
        pushedAt: "2024-01-01T00:00:00Z",
        archived: false,
        htmlUrl: "https://github.com/old/repo",
      },
    },
    events: [],
    decisions: {},
    suggestions: [],
  } as AsterismState;
}

async function syncedHook() {
  const hook = renderHook(() => useAsterism());
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(session.envToken);
  });
  await act(async () => hook.result.current.syncStars());
  return hook.result.current;
}

beforeEach(() => {
  localStorage.clear();
  graphqlCalls.length = 0;
  notify.mockClear();
  session.envToken = true;
  github.graphqlStatus = 200;
  github.aliceStars = true;
  persisted.current = liveState();
});

afterEach(cleanup);

describe("GraphQL hydration on sync", () => {
  it("writes profiles and repo freshness back, and they survive a reload", async () => {
    const { state } = await syncedHook();
    const reloaded = migrateAndNormalizeState(JSON.parse(JSON.stringify(state)));
    for (const s of [state, reloaded]) {
      expect(s.config.tastemakers).toEqual([
        {
          login: "alice",
          note: "my note",
          weight: 2,
          displayName: "Alice A.",
          avatarUrl: AVATAR,
          bio: "builds tools",
        },
      ]);
      expect(s.repos["old/repo"]).toMatchObject({ stars: 321, archived: true, license: "MIT" });
      // Synced repos are fresh except for the security policy, which the third query answers.
      expect(s.repos["my-handle/pick"].hasSecurityPolicy).toBe(true);
      expect(s.repos["alice/pick"].hasSecurityPolicy).toBe(true);
    }
    expect(graphqlCalls).toHaveLength(3);
    const policyQuery = JSON.parse(graphqlCalls[2].body ?? "{}").query as string;
    expect(policyQuery).toContain("...PolicyFields");
    expect(policyQuery).not.toContain("stargazerCount");
    expect(policyQuery).not.toContain("vulnerabilityAlerts");
  });

  it("still completes the star sync when GraphQL is unavailable", async () => {
    github.graphqlStatus = 502;
    const { state, syncProgress, lastSyncError } = await syncedHook();
    expect(graphqlCalls).toHaveLength(1);
    expect(syncProgress.phase).toBe("done");
    expect(lastSyncError).toBeNull();
    expect(state.config.tastemakers).toEqual([{ login: "alice", note: "my note", weight: 2 }]);
    expect(state.events.map((e) => e.login).sort()).toEqual(["alice", "my-handle"]);
  });

  it("sends no GraphQL request without GitHub credentials", async () => {
    session.envToken = false;
    const { syncProgress } = await syncedHook();
    expect(syncProgress.phase).toBe("done");
    expect(graphqlCalls).toEqual([]);
  });
});

describe("desktop signal notification on sync", () => {
  it("notifies once when a tracked person starred something new", async () => {
    await syncedHook();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("Asterism", expect.stringMatching(/\d/));
  });

  it("stays quiet when only the user's own stars are new", async () => {
    github.aliceStars = false;
    const { state } = await syncedHook();
    expect(state.events.map((e) => e.login)).toEqual(["my-handle"]);
    expect(notify).not.toHaveBeenCalled();
  });
});
