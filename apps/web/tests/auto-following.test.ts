// @vitest-environment happy-dom
/** Star sync auto-imports the user's GitHub following, honouring removals. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AsterismState, HttpRequest } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";

const persisted: { current: unknown } = { current: null };
const calls: string[] = [];
const github = { following: [] as string[], followingStatus: 200 };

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
        calls.push(req.url);
        const res = (status: number, body: unknown) => ({
          status,
          headers: { "x-ratelimit-remaining": "4000" },
          text: JSON.stringify(body),
        });
        if (req.url.includes("/following")) {
          return res(
            github.followingStatus,
            github.followingStatus === 200
              ? github.following.map((login) => ({ login, type: "User" }))
              : { message: "boom" },
          );
        }
        const login = /\/users\/([^/]+)\/starred/.exec(req.url)?.[1];
        if (!login) return res(200, []);
        return res(200, [
          {
            starred_at: "2026-12-01T00:00:00Z",
            repo: { full_name: `${login}/pick`, stargazers_count: 50, owner: { login } },
          },
        ]);
      },
    },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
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
      tastemakers: [],
      excludedPeople: { "dismissed-dev": "no" },
      lastSyncedAt: null,
    },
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

type Hook = Awaited<ReturnType<typeof hydratedHook>>;
const tracked = (hook: Hook) => hook.result.current.state.config.tastemakers.map((t) => t.login);
const sync = (hook: Hook) => act(async () => hook.result.current.syncStars());

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  github.following = ["Alice", "bob", "my-handle", "ci-bot", "dismissed-dev"];
  github.followingStatus = 200;
  persisted.current = liveState();
});

afterEach(cleanup);

describe("GitHub following auto-import on sync", () => {
  it("imports followed accounts and syncs their stars in the same run", async () => {
    const hook = await hydratedHook();
    await sync(hook);

    expect(tracked(hook)).toEqual(["Alice", "bob"]);
    expect(hook.result.current.state.config.tastemakers[0]).toMatchObject({
      note: "GitHub following",
      weight: 1,
    });
    expect(hook.result.current.state.events.map((e) => e.login).sort()).toEqual([
      "Alice",
      "bob",
      "my-handle",
    ]);
  });

  it("does not re-add a removed account until it is added back by hand", async () => {
    const hook = await hydratedHook();
    await sync(hook);
    await act(async () => hook.result.current.removeTastemaker("Alice"));
    expect(hook.result.current.state.config.excludedTastemakers).toEqual(["alice"]);

    calls.length = 0;
    await sync(hook);
    expect(tracked(hook)).toEqual(["bob"]);
    expect(calls.some((url) => url.includes("/users/Alice/starred"))).toBe(false);
    // The exemption survives a reload
    const reloaded = migrateAndNormalizeState(
      JSON.parse(JSON.stringify(hook.result.current.state)),
    );
    expect(reloaded.config.excludedTastemakers).toEqual(["alice"]);

    await act(async () => {
      hook.result.current.addTastemaker("alice");
    });
    expect(hook.result.current.state.config.excludedTastemakers).toEqual([]);
    await sync(hook);
    expect(tracked(hook)).toEqual(["bob", "alice"]);
  });

  it("still syncs when the following list cannot be fetched", async () => {
    github.followingStatus = 500;
    const hook = await hydratedHook();
    await sync(hook);
    expect(tracked(hook)).toEqual([]);
    expect(hook.result.current.state.events.map((e) => e.login)).toEqual(["my-handle"]);
  });

  it("never mixes demo sample accounts into an import from a demo session", async () => {
    const demo = createDemoState();
    persisted.current = { ...demo, config: { ...demo.config, me: "my-handle" } };
    const sample = demo.config.tastemakers[0].login;
    const hook = await hydratedHook();
    await sync(hook);

    expect(hook.result.current.state.config.mode).toBe("live");
    expect(tracked(hook)).toEqual(["Alice", "bob", "dismissed-dev"].filter(
      (login) => !(login in demo.config.excludedPeople),
    ));
    expect(calls.some((url) => url.includes(`/users/${sample}/starred`))).toBe(false);
  });
});
