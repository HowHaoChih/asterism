// @vitest-environment happy-dom
/** Keeping a repo mirrors it to the user's GitHub stars, without ever risking the local Keep. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AsterismState, HttpPort, HttpRequest, HttpResponse } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  createStarSyncController,
  getStarSyncStatus,
  starEndpoint,
  starRepoOnGithub,
  unstarRepoExplicitly,
  unstarRepoOnGithub,
  type StarSyncContext,
  type StarSyncStatus,
} from "../src/store/githubStarSync";

const persisted: { current: unknown } = { current: null };
const session = { token: "", envToken: false };
const calls: Array<{ method: string; url: string; headers: Record<string, string> }> = [];
/** Fake GitHub: the starred set plus an optional override per method. */
const github = {
  starred: new Set<string>(),
  override: {} as Record<string, () => Promise<HttpResponse> | HttpResponse>,
};

const response = (
  status: number,
  text = "",
  headers: Record<string, string> = { "x-ratelimit-remaining": "4000" },
): HttpResponse => ({ status, headers, text });

const fakeHttp: HttpPort = {
  request: async (req: HttpRequest) => {
    if (req.url === "https://api.github.com/user") return response(200, '{"id":1,"login":"my-handle"}');
    const method = String(req.method);
    calls.push({ method, url: req.url, headers: req.headers ?? {} });
    const override = github.override[method];
    if (override) return override();
    const repo = req.url.replace("https://api.github.com/user/starred/", "");
    if (method === "GET") return response(github.starred.has(repo) ? 204 : 404);
    if (method === "PUT") github.starred.add(repo);
    if (method === "DELETE") github.starred.delete(repo);
    return response(204);
  },
};

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => (key === "github_token" ? session.token : ""),
      setSecret: async () => {},
    },
    http: { setBridgeState: () => {}, request: (req: HttpRequest) => fakeHttp.request(req) },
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
const { migrateAndNormalizeState, validateAndNormalizeImportedState } = await import(
  "../src/store/stateMigrations"
);

function liveState(config: Record<string, unknown> = {}): AsterismState {
  const demo = createDemoState();
  return {
    ...demo,
    demoSeed: false,
    config: { ...demo.config, mode: "live", me: "my-handle", tastemakers: [], lastSyncedAt: null, ...config },
    repos: {},
    events: [],
    decisions: {},
    suggestions: [],
  } as AsterismState;
}

async function hydratedHook() {
  const hook = renderHook(() => useAsterism());
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  if (session.token) await act(async () => { hook.result.current.setSyncKeepToGithub(true); });
  return hook;
}

/** Runs a store action and lets the background queue drain. */
const run = (fn: () => void) =>
  act(async () => {
    fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const writes = () => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
const STAR = "https://api.github.com/user/starred";

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  github.starred.clear();
  github.override = {};
  session.token = "ghp_manual";
  session.envToken = false;
  persisted.current = liveState();
});

afterEach(cleanup);

describe("star endpoint requests", () => {
  it("sends the standard GitHub headers and treats 204 as success", async () => {
    expect(await starRepoOnGithub(fakeHttp, "owner/repo", { token: "ghp_x" })).toEqual({
      code: "ok",
      status: 204,
    });
    expect((await unstarRepoOnGithub(fakeHttp, "owner/repo", { token: "ghp_x" })).code).toBe("ok");
    expect(writes()).toEqual([`PUT ${STAR}/owner/repo`, `DELETE ${STAR}/owner/repo`]);
    expect(calls[0].headers).toEqual({
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      Authorization: "Bearer ghp_x",
    });
  });

  it.each([
    [response(401), "invalid_token"],
    [response(403, "Resource not accessible by personal access token"), "missing_scope"],
    [response(404), "missing_scope"],
    [response(403, "", { "X-RateLimit-Remaining": "0" }), "rate_limit"],
    [response(403, "You have exceeded a secondary rate limit"), "rate_limit"],
    [response(403, "", { "retry-after": "60" }), "rate_limit"],
    [response(429), "rate_limit"],
    [response(500), "network_error"],
    [response(200), "network_error"],
  ])("classifies %o as %s", async (res, code) => {
    github.override.PUT = () => res;
    expect((await starRepoOnGithub(fakeHttp, "owner/repo", { token: "t" })).code).toBe(code);
  });

  it("maps a thrown transport error to network_error", async () => {
    github.override.PUT = () => Promise.reject(new Error("offline"));
    expect(await starRepoOnGithub(fakeHttp, "owner/repo", { token: "t" })).toEqual({
      code: "network_error",
      status: 0,
    });
  });

  it("sends nothing without credentials or for an unsafe repo name", async () => {
    expect((await starRepoOnGithub(fakeHttp, "owner/repo", {})).code).toBe("no_token");
    for (const name of ["owner", "../repo", "owner/..", "./repo", "a/b/c", "a/b?x=1", "a/b#c", "a b/c"]) {
      expect(starEndpoint(name)).toBeNull();
      expect((await starRepoOnGithub(fakeHttp, name, { token: "t" })).code).toBe("invalid_repo");
    }
    expect(calls).toEqual([]);
  });
});

describe("star sync queue", () => {
  function controller(ctx: StarSyncContext) {
    const status: Record<string, StarSyncStatus | null> = {};
    return {
      status,
      sync: createStarSyncController({
        http: fakeHttp,
        getContext: () => ctx,
        onStatus: (repo, next) => {
          status[repo] = next;
        },
      }),
    };
  }

  it("removes the star when the Keep is undone while the PUT is in flight", async () => {
    let release!: () => void;
    github.override.PUT = () =>
      new Promise((resolve) => {
        release = () => resolve(response(204));
      });
    const { sync, status } = controller({ enabled: true, token: "t" });
    void sync.keep("o/r");
    await vi.waitFor(() => expect(release).toBeDefined());
    const undone = sync.undoKeep("o/r");
    release();
    await undone;
    expect(writes()).toEqual([`PUT ${STAR}/o/r`, `DELETE ${STAR}/o/r`]);
    expect(status["o/r"]).toBeNull();
  });

  it("drops the write when the Keep is undone before it was sent", async () => {
    const { sync } = controller({ enabled: true, token: "t" });
    void sync.keep("o/r");
    await sync.undoKeep("o/r");
    expect(writes()).toEqual([]);
  });

  it("stops queued writes once the context is disabled", async () => {
    const ctx: StarSyncContext = { enabled: true, token: "t" };
    github.override.GET = () => {
      ctx.enabled = false;
      return response(404);
    };
    const { sync } = controller(ctx);
    await sync.keep("o/r");
    expect(writes()).toEqual([]);
  });

  it("never unstars with other credentials than the ones that starred", async () => {
    const ctx: StarSyncContext = { enabled: true, token: "account-a" };
    const { sync } = controller(ctx);
    await sync.keep("o/r");
    ctx.token = "account-b";
    await sync.undoKeep("o/r");
    expect(writes()).toEqual([`PUT ${STAR}/o/r`]);
  });

  it("does not claim ownership when the earlier star state is unknown", async () => {
    github.override.GET = () => response(500);
    const { sync, status } = controller({ enabled: true, token: "t" });
    await sync.keep("o/r");
    expect(status["o/r"]).toBe("synced");
    await sync.undoKeep("o/r");
    expect(writes()).toEqual([`PUT ${STAR}/o/r`]);
  });
});

describe("Keep in the store", () => {
  it("keeps locally at once and stars the repo in the background", async () => {
    const hook = await hydratedHook();
    let release!: () => void;
    github.override.PUT = () =>
      new Promise((resolve) => {
        release = () => resolve(response(204));
      });
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    expect(hook.result.current.state.decisions["owner/repo"].decision).toBe("keep");
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("pending");

    await run(() => release());
    expect(writes()).toEqual([`PUT ${STAR}/owner/repo`]);
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("synced");
    expect(hook.result.current.toast?.text).toContain("GitHub");
    expect(hook.result.current.toast?.undoRepo).toBe("owner/repo");
  });

  it("keeps locally when only an injected environment token is available", async () => {
    session.token = "";
    session.envToken = true;
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    expect(writes()).toEqual([]);
    expect(hook.result.current.state.decisions["owner/repo"]?.decision).toBe("keep");
  });

  it("does not cover a newer toast with the success message", async () => {
    const hook = await hydratedHook();
    await run(() => {
      hook.result.current.decide("owner/repo", "keep");
      hook.result.current.decide("owner/other", "skip");
    });
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("synced");
    expect(hook.result.current.toast?.undoRepo).toBe("owner/other");
  });

  it("sends nothing in demo mode, even with a token", async () => {
    persisted.current = createDemoState();
    const hook = await hydratedHook();
    expect(hook.result.current.state.config.mode).toBe("demo");
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    await run(() => hook.result.current.undoDecision("owner/repo"));
    expect(calls).toEqual([]);
  });

  it("sends nothing when switched off, without a token, or for a skip", async () => {
    const hook = await hydratedHook();
    expect(hook.result.current.syncKeepToGithub).toBe(true);
    await run(() => hook.result.current.decide("owner/skipped", "skip"));
    await run(() => hook.result.current.setSyncKeepToGithub(false));
    expect(hook.result.current.syncKeepToGithub).toBe(false);
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    await run(() => hook.result.current.setSyncKeepToGithub(true));
    await run(() => void hook.result.current.setGithubToken(""));
    await run(() => hook.result.current.decide("owner/two", "keep"));
    expect(calls).toEqual([]);
    expect(Object.keys(hook.result.current.state.decisions)).toHaveLength(3);
    expect(hook.result.current.starSyncStatus).toEqual({});
  });

  it("keeps the local decision, explains the missing permission, and pauses star writes on a 403", async () => {
    github.override.PUT = () => response(403, "Resource not accessible by personal access token");
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/one", "keep"));
    expect(hook.result.current.syncKeepToGithub).toBe(false);
    expect(hook.result.current.starSyncStatus["owner/one"]).toBe("missing_scope");
    expect(hook.result.current.toast?.text).toContain("Starring (Read & write)");
    expect(hook.result.current.toast?.text).toContain("重新開啟");
    await run(() => hook.result.current.decide("owner/two", "keep"));
    expect(Object.keys(hook.result.current.state.decisions)).toEqual(["owner/one", "owner/two"]);
    expect(writes()).toEqual([`PUT ${STAR}/owner/one`]);
    expect(hook.result.current.toast?.text).not.toContain("Starring");
  });

  it("records a known 503 failure and lets it be retried", async () => {
    github.override.PUT = () => ({ status: 503, headers: {}, text: "" });
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    expect(hook.result.current.state.decisions["owner/repo"].decision).toBe("keep");
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("network_error");
    github.override = {};
    await run(() => hook.result.current.retryStarSync("owner/repo"));
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("synced");
  });
});

describe("undoing a Keep", () => {
  it.each(["undoDecision", "undoLastDecision"] as const)("%s removes a star we just created", async (how) => {
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    await run(() => void hook.result.current[how]("owner/repo"));
    expect(writes()).toEqual([`PUT ${STAR}/owner/repo`, `DELETE ${STAR}/owner/repo`]);
    expect(hook.result.current.state.decisions["owner/repo"]).toBeUndefined();
    expect(hook.result.current.starSyncStatus).toEqual({});
  });

  it("never deletes a star the user already had", async () => {
    github.starred.add("owner/repo");
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("synced");
    await run(() => hook.result.current.undoDecision("owner/repo"));
    expect(writes()).toEqual([]);
    expect(github.starred.has("owner/repo")).toBe(true);
  });

  it("does not touch the star of a Keep made in an earlier session", async () => {
    const saved = liveState();
    saved.decisions = {
      "owner/repo": { repo: "owner/repo", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
    };
    persisted.current = saved;
    const hook = await hydratedHook();
    await run(() => hook.result.current.undoDecision("owner/repo"));
    expect(calls).toEqual([]);
  });

  it("leaves the star alone when undo lands on Keep again", async () => {
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    await run(() => hook.result.current.decide("owner/repo", "skip"));
    await run(() => void hook.result.current.undoLastDecision());
    expect(hook.result.current.state.decisions["owner/repo"].decision).toBe("keep");
    expect(writes()).toEqual([`PUT ${STAR}/owner/repo`]);
  });

  it("records a failed unstar so it can be retried", async () => {
    const hook = await hydratedHook();
    await run(() => hook.result.current.decide("owner/repo", "keep"));
    github.override.DELETE = () => response(500);
    await run(() => hook.result.current.undoDecision("owner/repo"));
    expect(hook.result.current.starSyncStatus["owner/repo"]).toBe("unstar_failed");
    github.override = {};
    await run(() => hook.result.current.retryStarSync("owner/repo"));
    expect(hook.result.current.starSyncStatus).toEqual({});
    expect(github.starred.size).toBe(0);
  });
});

describe("explicit unstar", () => {
  const stateWithStar = () => ({
    ...liveState({ syncKeepToGithub: false }),
    events: [
      { login: "My-Handle", repo: "Owner/repo", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 },
      { login: "alice", repo: "Owner/repo", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 },
      { login: "my-handle", repo: "owner/other", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 },
    ],
  });
  const unstar = (hook: Awaited<ReturnType<typeof hydratedHook>>, repo: string) =>
    act(async () => void (await hook.result.current.unstarFromGithub(repo)));

  it("removes a star from before this session and its local event", async () => {
    github.starred.add("Owner/repo");
    persisted.current = stateWithStar();
    const hook = await hydratedHook();
    await unstar(hook, "Owner/repo");
    expect(writes()).toEqual([`DELETE ${STAR}/Owner/repo`]);
    expect(hook.result.current.state.events.map((e) => `${e.login} ${e.repo}`)).toEqual([
      "alice Owner/repo",
      "my-handle owner/other",
    ]);
    expect(hook.result.current.starSyncStatus).toEqual({});
  });

  it("keeps the local star on failure and retries the unstar, even for a kept repo", async () => {
    github.starred.add("Owner/repo");
    persisted.current = {
      ...stateWithStar(),
      decisions: {
        "Owner/repo": { repo: "Owner/repo", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
      },
    };
    github.override.DELETE = () => response(500);
    const hook = await hydratedHook();
    await unstar(hook, "Owner/repo");
    expect(hook.result.current.state.events).toHaveLength(3);
    expect(hook.result.current.starSyncStatus["Owner/repo"]).toBe("unstar_failed");
    // GitHub addresses repositories case-insensitively; the durable queue stores the normalized path.
    github.starred.delete("Owner/repo");
    github.starred.add("owner/repo");
    github.override = {};
    await act(async () => { await hook.result.current.retryStarSync("Owner/repo"); });
    expect(writes()).toEqual([`DELETE ${STAR}/Owner/repo`, `DELETE ${STAR}/owner/repo`]);
    expect(github.starred.size).toBe(0);
    expect(hook.result.current.state.events).toHaveLength(2);
    expect(hook.result.current.state.decisions["Owner/repo"].decision).toBe("keep");
  });

  it("tells a vanished repository from a token without the scope on 404", async () => {
    github.override.DELETE = () => response(404);
    expect(await unstarRepoExplicitly(fakeHttp, "o/gone", { token: "t" })).toEqual({ code: "ok", status: 404 });
    github.starred.add("o/there");
    expect((await unstarRepoExplicitly(fakeHttp, "o/there", { token: "t" })).code).toBe("missing_scope");
  });

  it("sends nothing without credentials or for an unsafe name", async () => {
    expect((await unstarRepoExplicitly(fakeHttp, "o/r", {})).code).toBe("no_token");
    expect((await unstarRepoExplicitly(fakeHttp, "../r", { token: "t" })).code).toBe("invalid_repo");
    expect(calls).toEqual([]);
  });
});

describe("star sync persistence", () => {
  const syncFlag = (state: AsterismState) =>
    (state.config as { syncKeepToGithub?: boolean }).syncKeepToGithub;

  it("defaults the setting to on and keeps an explicit off", () => {
    expect(syncFlag(migrateAndNormalizeState(liveState()))).toBe(true);
    expect(syncFlag(migrateAndNormalizeState(liveState({ syncKeepToGithub: false })))).toBe(false);
    const damaged = validateAndNormalizeImportedState(liveState({ syncKeepToGithub: "yes" }));
    expect(damaged.ok && syncFlag(damaged.state)).toBe(true);
  });

  it("restores records, drops unknown values and makes an interrupted sync retryable", () => {
    const raw = {
      ...liveState(),
      starSyncStatus: { "a/ok": "synced", "a/cut": "pending", "a/bad": "nonsense" },
    } as unknown as AsterismState;
    expect(getStarSyncStatus(migrateAndNormalizeState(raw))).toEqual({
      "a/ok": "synced",
      "a/cut": "network_error",
    });
  });
});
