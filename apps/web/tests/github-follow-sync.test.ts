// @vitest-environment happy-dom
/** Tracked people are mirrored to the user's GitHub following, never the other way round. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { GIST_SYNC_FILENAME, type AsterismState, type HttpPort, type HttpRequest, type HttpResponse } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  createFollowSyncController,
  fetchOwnFollowing,
  followEndpoint,
  followSyncKey,
  followUserOnGithub,
  syncFollowBatchToGithub,
  unfollowUserOnGithub,
  type FollowSyncContext,
  type FollowSyncEntry,
} from "../src/store/githubFollowSync";

const FOLLOWING = "https://api.github.com/user/following";
const GIST_ID = "abc123def456";
const persisted: { current: unknown } = { current: null };
const session = { token: "", envToken: false };
const calls: HttpRequest[] = [];
const github = {
  following: new Set<string>(),
  override: null as ((req: HttpRequest) => Promise<HttpResponse | undefined> | HttpResponse | undefined) | null,
};

const response = (
  status: number,
  text = "",
  headers: Record<string, string> = { "x-ratelimit-remaining": "4000" },
): HttpResponse => ({ status, headers, text });

const fakeHttp: HttpPort = {
  request: async (req: HttpRequest) => {
    calls.push(req);
    const overridden = await github.override?.(req);
    if (overridden) return overridden;
    if (req.url.startsWith(`${FOLLOWING}?`)) {
      const page = Number(new URL(req.url).searchParams.get("page"));
      const users = [...github.following].slice((page - 1) * 100, page * 100);
      return response(200, JSON.stringify(users.map((login) => ({ login }))));
    }
    const login = req.url.replace(`${FOLLOWING}/`, "");
    if (req.method === "PUT") github.following.add(login);
    if (req.method === "DELETE") github.following.delete(login);
    return req.method === "PUT" || req.method === "DELETE" ? response(204) : response(200, "[]");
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
const { getStarterPack } = await import("../src/store/starterPacks");

const person = (login: string) => ({ login, note: "", weight: 1 });

function liveState(config: Record<string, unknown> = {}): AsterismState {
  const demo = createDemoState();
  return {
    ...demo,
    demoSeed: false,
    config: { ...demo.config, mode: "live", me: "my-handle", tastemakers: [], excludedPeople: {}, lastSyncedAt: null, ...config },
    repos: {},
    events: [],
    decisions: {},
    suggestions: [],
  } as AsterismState;
}

async function hydratedHook() {
  const hook = renderHook(() => useAsterism());
  await waitFor(() => expect(hook.result.current.hydrated).toBe(true));
  return hook;
}

const run = (fn: () => void) =>
  act(async () => {
    fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const writes = () => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  github.following.clear();
  github.override = null;
  session.token = "ghp_manual";
  session.envToken = false;
  persisted.current = liveState();
});

afterEach(cleanup);

describe("follow endpoint requests", () => {
  it("sends PUT / DELETE with the standard GitHub headers", async () => {
    expect(await followUserOnGithub(fakeHttp, "antfu", { token: "ghp_x" })).toEqual({
      ok: true,
      login: "antfu",
      code: "ok",
      status: 204,
    });
    expect((await unfollowUserOnGithub(fakeHttp, "antfu", { token: "ghp_x" })).ok).toBe(true);
    expect(writes()).toEqual([`PUT ${FOLLOWING}/antfu`, `DELETE ${FOLLOWING}/antfu`]);
    expect(calls[0]).toMatchObject({
      auth: { kind: "github" },
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: "Bearer ghp_x",
      },
    });
  });

  it.each([
    [response(200), "ok", "network_error"],
    [response(401), "unauthorized", "unauthorized"],
    [response(403, "Resource not accessible by personal access token"), "missing_scope", "missing_scope"],
    [response(404), "not_found", "ok"],
    [response(403, "", { "X-RateLimit-Remaining": "0" }), "rate_limit", "rate_limit"],
    [response(403, "You have exceeded a secondary rate limit"), "rate_limit", "rate_limit"],
    [response(403, "", { "retry-after": "60" }), "rate_limit", "rate_limit"],
    [response(429), "rate_limit", "rate_limit"],
    [response(500), "network_error", "network_error"],
  ])("classifies %o", async (res, follow, unfollow) => {
    github.override = () => res;
    expect((await followUserOnGithub(fakeHttp, "antfu", { token: "t" })).code).toBe(follow);
    expect((await unfollowUserOnGithub(fakeHttp, "antfu", { token: "t" })).code).toBe(unfollow);
  });

  it("maps a thrown transport error to network_error", async () => {
    github.override = () => Promise.reject(new Error("offline"));
    expect(await followUserOnGithub(fakeHttp, "antfu", { token: "t" })).toMatchObject({
      code: "network_error",
      status: 0,
    });
  });

  it("sends nothing without credentials, for an invalid login or after an abort", async () => {
    expect((await followUserOnGithub(fakeHttp, "antfu", {})).code).toBe("not_authenticated");
    for (const login of ["", "..", "a/b", "a b", "a.b", "-a", "a-", "a?x=1", "a".repeat(40)]) {
      expect(followEndpoint(login)).toBeNull();
      expect((await followUserOnGithub(fakeHttp, login, { token: "t" })).code).toBe("invalid_login");
    }
    const signal = AbortSignal.abort();
    expect((await followUserOnGithub(fakeHttp, "antfu", { token: "t", signal })).code).toBe("aborted");
    expect(calls).toEqual([]);
  });

  it("reads every page of the own following list", async () => {
    for (let i = 0; i < 130; i++) github.following.add(`User${i}`);
    const res = await fetchOwnFollowing(fakeHttp, { token: "t" });
    expect(res.ok && res.logins.size).toBe(130);
    expect(res.ok && res.logins.has("user129")).toBe(true);
    expect(calls).toHaveLength(2);
  });
});

describe("follow batch", () => {
  const opts = { token: "t", delayMs: 0 };

  it("follows everyone once, at most two at a time", async () => {
    let active = 0;
    let peak = 0;
    github.override = async () => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return undefined;
    };
    const res = await syncFollowBatchToGithub(fakeHttp, ["a", "b", "A", "c", "d", "e"], opts);
    expect(res).toMatchObject({ ok: true, total: 5, synced: ["a", "b", "c", "d", "e"], remaining: [], stopped: null });
    expect(peak).toBe(2);
  });

  it.each([
    [429, "rate_limit"],
    [401, "unauthorized"],
  ])("stops at a %i and reports the rest", async (status, code) => {
    github.override = (req) => (req.url.endsWith("/c") ? response(status) : undefined);
    const res = await syncFollowBatchToGithub(fakeHttp, ["a", "b", "c", "d", "e", "f"], opts);
    expect(res).toMatchObject({ ok: false, synced: ["a", "b", "d"], remaining: ["e", "f"], stopped: code });
    expect(res.failed.map((f) => f.login)).toEqual(["c"]);
    expect(calls).toHaveLength(4);
  });

  it("stops at a 403 only while no follow went through", async () => {
    github.override = () => response(403);
    expect(await syncFollowBatchToGithub(fakeHttp, ["a", "b", "c"], opts)).toMatchObject({
      stopped: "missing_scope",
      remaining: ["c"],
    });
    github.override = (req) => (req.url.endsWith("/b") ? response(403) : undefined);
    expect(await syncFollowBatchToGithub(fakeHttp, ["a", "b", "c"], opts)).toMatchObject({
      stopped: null,
      synced: ["a", "c"],
    });
  });

  it("continues past an unknown account", async () => {
    github.override = (req) => (req.url.endsWith("/a") ? response(404) : undefined);
    const res = await syncFollowBatchToGithub(fakeHttp, ["a", "b", "c"], opts);
    expect(res).toMatchObject({ ok: false, synced: ["b", "c"], stopped: null });
    expect(res.failed).toMatchObject([{ login: "a", code: "not_found" }]);
  });

  it("honours an abort during the pause and needs credentials", async () => {
    const abort = new AbortController();
    const res = await syncFollowBatchToGithub(fakeHttp, ["a", "b", "c"], {
      token: "t",
      delayMs: 60_000,
      signal: abort.signal,
      onResult: () => abort.abort(),
    });
    expect(res).toMatchObject({ synced: ["a", "b"], remaining: ["c"], stopped: "aborted" });
    calls.length = 0;
    expect(await syncFollowBatchToGithub(fakeHttp, ["a"], {})).toMatchObject({
      stopped: "not_authenticated",
      remaining: ["a"],
    });
    expect(calls).toEqual([]);
  });
});

describe("follow sync queue", () => {
  function setup(over: Partial<FollowSyncContext> = {}) {
    const ctx: FollowSyncContext = { live: true, syncEnabled: true, token: "t", ...over };
    const entries: Record<string, FollowSyncEntry | null> = {};
    const sync = createFollowSyncController({
      http: fakeHttp,
      getContext: () => ctx,
      onEntry: (key, entry) => {
        entries[key] = entry;
      },
      batchDelayMs: 0,
    });
    return { ctx, entries, sync };
  }

  it("only sends the latest wish of a quick follow and unfollow", async () => {
    const { sync, entries } = setup();
    const first = sync.request("antfu", "follow");
    const second = sync.request("antfu", "unfollow");
    expect((await first).code).toBe("aborted");
    expect((await second).ok).toBe(true);
    expect(writes()).toEqual([`DELETE ${FOLLOWING}/antfu`]);
    expect(entries.antfu).toMatchObject({ action: "unfollow", status: "synced" });
  });

  it("does not follow someone who was removed while the batch was reading the list", async () => {
    const { sync, entries } = setup();
    github.override = (req) => {
      if (req.method === "GET") void sync.request("b", "unfollow");
      return undefined;
    };
    await sync.followAll(["a", "b"], { onlyMissing: true });
    await vi.waitFor(() => expect(entries.b?.status).toBe("synced"));
    expect(writes()).toEqual([`PUT ${FOLLOWING}/a`, `DELETE ${FOLLOWING}/b`]);
  });

  it("stops queued work on cancel, on a switch to demo and on other credentials", async () => {
    const cancelled = setup();
    const run1 = cancelled.sync.followAll(["a"]);
    cancelled.sync.cancel();
    expect((await run1).stopped).toBe("aborted");

    const demo = setup();
    const run2 = demo.sync.request("a", "follow");
    demo.ctx.live = false;
    expect((await run2).code).toBe("not_authenticated");
    expect(demo.entries.a).toBeNull();
    expect(calls).toEqual([]);

    const switched = setup();
    github.override = () => {
      switched.ctx.token = "other-account";
      return undefined;
    };
    expect(await switched.sync.followAll(["a", "b", "c"])).toMatchObject({
      stopped: "aborted",
      remaining: ["c"],
    });
    expect(switched.entries.c).toMatchObject({ status: "idle", code: "aborted" });
  });

  it("writes nothing while the setting is off, and stops a running batch", async () => {
    const off = setup({ syncEnabled: false });
    expect((await off.sync.request("a", "follow")).code).toBe("not_authenticated");
    expect((await off.sync.followAll(["a", "b"])).stopped).toBe("not_authenticated");
    expect(calls).toEqual([]);

    const { ctx, sync } = setup();
    github.override = () => {
      ctx.syncEnabled = false;
      return undefined;
    };
    expect(await sync.followAll(["a", "b", "c", "d"])).toMatchObject({ remaining: ["c", "d"], stopped: "aborted" });
    expect(writes()).toHaveLength(2);
  });
});

describe("tracked people in the store", () => {
  it("adds locally at once and follows in the background", async () => {
    let release!: () => void;
    github.override = () => new Promise((resolve) => (release = () => resolve(response(204))));
    const hook = await hydratedHook();
    await run(() => void hook.result.current.addTastemaker("Antfu"));
    expect(hook.result.current.state.config.tastemakers.map((t) => t.login)).toEqual(["Antfu"]);
    expect(hook.result.current.followSyncStatus[followSyncKey(" Antfu ")]?.status).toBe("syncing");
    await run(() => release());
    expect(hook.result.current.followSyncStatus.antfu).toMatchObject({ login: "Antfu", status: "synced" });
    expect(writes()).toEqual([`PUT ${FOLLOWING}/Antfu`]);
  });

  it("unfollows a removed person and keeps the local exemption when that fails", async () => {
    persisted.current = liveState({ tastemakers: [person("antfu")] });
    github.override = () => response(500);
    const hook = await hydratedHook();
    await run(() => hook.result.current.removeTastemaker("antfu"));
    expect(writes()).toEqual([`DELETE ${FOLLOWING}/antfu`]);
    expect(hook.result.current.state.config.excludedTastemakers).toEqual(["antfu"]);
    expect(hook.result.current.followSyncStatus.antfu).toMatchObject({ status: "failed", action: "unfollow" });

    github.override = null;
    await act(async () => {
      expect((await hook.result.current.retryFollowSync("antfu")).ok).toBe(true);
    });
    expect(writes()).toEqual([`DELETE ${FOLLOWING}/antfu`, `DELETE ${FOLLOWING}/antfu`]);
  });

  it("follows an accepted suggestion with the environment token", async () => {
    session.token = "";
    session.envToken = true;
    const hook = await hydratedHook();
    await run(() => void hook.result.current.followSuggestion("antfu"));
    expect(writes()).toEqual([`PUT ${FOLLOWING}/antfu`]);
    expect(calls[0].headers).not.toHaveProperty("Authorization");
  });

  it("sends nothing in demo mode", async () => {
    persisted.current = createDemoState();
    const hook = await hydratedHook();
    const sample = hook.result.current.state.config.tastemakers[0].login;
    await run(() => hook.result.current.removeTastemaker(sample));
    await run(() => void hook.result.current.addTastemaker("antfu"));
    await act(async () => {
      expect((await hook.result.current.retryFollowSync("antfu")).code).toBe("not_authenticated");
      expect((await hook.result.current.syncAllFollowingToGithub()).stopped).toBe("not_authenticated");
      expect((await hook.result.current.unstarFromGithub("o/r")).code).toBe("no_token");
    });
    expect(calls).toEqual([]);
    expect(hook.result.current.followSyncStatus).toEqual({});
  });

  it("sends nothing without a token, when switched off, for the user or for an untracked person", async () => {
    session.token = "";
    let hook = await hydratedHook();
    await run(() => void hook.result.current.addTastemaker("antfu"));
    cleanup();
    session.token = "ghp_manual";
    persisted.current = liveState({ syncFollowToGithub: false });
    hook = await hydratedHook();
    await run(() => void hook.result.current.addTastemaker("antfu"));
    await run(() => hook.result.current.removeTastemaker("antfu"));
    cleanup();
    persisted.current = liveState();
    hook = await hydratedHook();
    await run(() => void hook.result.current.addTastemaker("my-handle"));
    await run(() => hook.result.current.removeTastemaker("never-tracked"));
    expect(calls).toEqual([]);
    expect(hook.result.current.followSyncStatus).toEqual({});
  });

  it("aligns only the people missing on GitHub", async () => {
    persisted.current = liveState({
      tastemakers: [person("Alice"), person("bob"), person("my-handle")],
    });
    github.following.add("alice");
    const hook = await hydratedHook();
    await act(async () => {
      expect(await hook.result.current.syncAllFollowingToGithub()).toMatchObject({
        ok: true,
        total: 2,
        synced: ["bob"],
        alreadyFollowing: ["Alice"],
      });
    });
    expect(writes()).toEqual([`PUT ${FOLLOWING}/bob`]);
    expect(hook.result.current.followSyncStatus).toMatchObject({
      alice: { status: "synced" },
      bob: { status: "synced" },
    });
  });

  it("sends no request for a full sync while the switch is off, not even a read", async () => {
    persisted.current = liveState({
      syncFollowToGithub: false,
      tastemakers: [person("alice"), person("my-handle")],
    });
    const hook = await hydratedHook();
    await act(async () => {
      expect(await hook.result.current.syncAllFollowingToGithub()).toEqual({
        ok: false,
        total: 1,
        synced: [],
        alreadyFollowing: [],
        failed: [],
        remaining: ["alice"],
        stopped: "not_authenticated",
      });
    });
    expect(calls).toEqual([]);
    expect(hook.result.current.followSyncStatus).toEqual({});
  });

  it("writes nothing by a retry, a starter pack or the offline queue once the switch is off", async () => {
    persisted.current = liveState({ tastemakers: [person("alice")] });
    github.override = () => response(500);
    const hook = await hydratedHook();
    await act(async () => {
      expect((await hook.result.current.retryFollowSync("alice")).ok).toBe(false);
    });
    const queue = hook.result.current.state.syncQueue!;
    expect(queue.items.map((item) => item.kind)).toEqual(["follow_user"]);
    github.override = null;
    calls.length = 0;
    await run(() => hook.result.current.updateConfig((c) => ({ ...c, syncFollowToGithub: false })));
    await act(async () => {
      expect((await hook.result.current.retryFollowSync("alice")).ok).toBe(false);
      const due = { ...queue, items: queue.items.map((item) => ({ ...item, nextRetryAt: undefined })) };
      expect((await hook.result.current.drainSyncQueueNow({ queue: due }))?.succeeded).toEqual([]);
    });
    await run(() => void hook.result.current.applyStarterPack("ai-infra", { syncToGithub: true }));
    expect(writes()).toEqual([]);
  });

  it("leaves no toast timer behind after unmounting", async () => {
    const hook = await hydratedHook();
    const set = vi.spyOn(window, "setTimeout");
    const clear = vi.spyOn(window, "clearTimeout");
    const toastTimers = () => set.mock.results.filter((_, i) => set.mock.calls[i][1] === 4200).map((r) => r.value);
    try {
      await run(() => void hook.result.current.addTastemaker("antfu"));
      expect(toastTimers()).toHaveLength(1);
      const { removeTastemaker } = hook.result.current;
      hook.unmount();
      expect(clear).toHaveBeenCalledWith(toastTimers()[0]);
      await run(() => removeTastemaker("antfu"));
      expect(toastTimers()).toHaveLength(1);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });

  it("follows a starter pack only when asked to", async () => {
    const pack = getStarterPack("ai-infra")!;
    const hook = await hydratedHook();
    await run(() => void hook.result.current.applyStarterPack(pack.id));
    expect(calls).toEqual([]);
    // Stop after the first wave so the test does not wait for the pauses.
    github.override = () => response(429);
    await run(() => void hook.result.current.applyStarterPack(pack.id, { syncToGithub: true }));
    expect(writes()).toHaveLength(2);
    const entries = Object.values(hook.result.current.followSyncStatus);
    expect(entries).toHaveLength(hook.result.current.state.config.tastemakers.length);
    expect(entries.filter((e) => e.status === "failed")).toHaveLength(2);
    expect(entries.filter((e) => e.status === "idle" && e.code === "rate_limit").length).toBe(entries.length - 2);
  });
});

describe("automatic gist push after a star sync", () => {
  const patches = () => calls.filter((c) => c.method === "PATCH");
  const synced = (config: Record<string, unknown>) =>
    liveState({ autoGistSync: true, gistSync: { gistId: GIST_ID }, ...config });

  beforeEach(() => {
    github.override = (req) => {
      if (req.method === "PATCH") return response(200, JSON.stringify({ id: GIST_ID }));
      if (req.url.endsWith(`/gists/${GIST_ID}`)) {
        const content = JSON.stringify({ schemaVersion: 1, decisions: [], tastemakers: [], tasteMemory: {} });
        return response(200, JSON.stringify({ public: false, files: { [GIST_SYNC_FILENAME]: { content } } }));
      }
      if (/\/users\/[^/]+\/starred/.test(req.url)) {
        return response(200, JSON.stringify([
          { starred_at: "2026-12-01T00:00:00Z", repo: { full_name: "o/fresh", stargazers_count: 5, owner: { login: "o" } } },
        ]));
      }
      if (req.url.includes("/users/my-handle/following")) {
        return response(200, JSON.stringify([{ login: "newly-followed", type: "User" }]));
      }
      return undefined;
    };
  });

  it("pushes once, including what the sync just fetched", async () => {
    persisted.current = synced({});
    const hook = await hydratedHook();
    await run(() => void hook.result.current.syncStars());
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0].url).toBe(`https://api.github.com/gists/${GIST_ID}`);
    expect(patches()[0].body).toContain("newly-followed");
    await waitFor(() => expect(hook.result.current.state.config.gistSync?.lastDirection).toBe("push"));
    await run(() => hook.result.current.setSyncKeepToGithub(false));
    expect(patches()).toHaveLength(1);
  });

  it.each([{ autoGistSync: false }, { gistSync: undefined }])("does not push with %o", async (config) => {
    persisted.current = synced(config);
    const hook = await hydratedHook();
    await act(async () => hook.result.current.syncStars());
    await run(() => {});
    expect(hook.result.current.state.events.length).toBeGreaterThan(0);
    expect(patches()).toEqual([]);
  });

  it("stays silent when the push fails", async () => {
    persisted.current = synced({});
    const base = github.override!;
    github.override = (req) => (req.method === "PATCH" ? response(500) : base(req));
    const hook = await hydratedHook();
    await act(async () => hook.result.current.syncStars());
    await waitFor(() => expect(patches()).toHaveLength(1));
    await run(() => {});
    expect(hook.result.current.toast?.kind).not.toBe("error");
  });
});
