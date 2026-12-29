// @vitest-environment happy-dom
/** Star Manager actions through the real store hook, with a scripted GitHub and LLM. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  GIST_SYNC_FILENAME,
  type AsterismState,
  type HttpRequest,
  type HttpResponse,
} from "@asterism/core";

const persisted: { current: unknown } = { current: null };
const session = { envToken: true };
const requests: HttpRequest[] = [];
let respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers: { "x-ratelimit-remaining": "4000", ...headers },
  text: JSON.stringify(body),
});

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
        requests.push(req);
        return respond(req);
      },
    },
    bootstrap: async () => ({
      available: true,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: session.envToken,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");
const { buildLocalGistPayload } = await import("../src/store/starManager");

const GIST_ID = "abc123def456";

function liveState(over: Partial<AsterismState> = {}, ollama = false): AsterismState {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  const llm = ollama
    ? { ...base.config.llm, providerPreset: "ollama" as const, protocol: "ollama" as const, baseUrl: "http://127.0.0.1:11434", model: "m" }
    : base.config.llm;
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me", llm },
    repos: {
      "a/agent": {
        fullName: "a/agent",
        description: "LLM agent framework",
        language: "Python",
        stars: 5,
        topics: ["llm", "ai-agents"],
        createdAt: "",
        pushedAt: "",
        archived: false,
        htmlUrl: "https://github.com/a/agent",
      },
    },
    events: [{ login: "me", repo: "a/agent", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 }],
    ...over,
  };
}

async function mount(state = liveState()) {
  persisted.current = state;
  const hook = renderHook(() => useAsterism());
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(true);
  });
  requests.length = 0;
  return hook;
}

beforeEach(() => {
  session.envToken = true;
  respond = () => reply(200, []);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("collections and usage", () => {
  it("creates, renames, fills and deletes a collection", async () => {
    const { result } = await mount();
    let id: string | null = null;
    act(() => {
      id = result.current.createStarCollection(" AI ", { icon: "star" });
    });
    expect(id).toEqual(expect.any(String));
    act(() => {
      expect(result.current.createStarCollection("ai")).toBeNull();
      expect(result.current.renameStarCollection(id!, "Agents")).toBe(true);
      result.current.toggleRepoCollection(id!, "a/agent");
      result.current.bulkAssignStarCollection(id!, ["b/b", "c/c"], "add");
      result.current.bulkAssignStarCollection(id!, ["b/b"], "remove");
      result.current.setRepoUsageStatus("A/agent", "using");
    });
    expect(result.current.state.starCollections).toMatchObject([
      { id, name: "Agents", icon: "star", repoFullNames: ["a/agent", "c/c"] },
    ]);
    expect(result.current.state.repoUsageStatus).toEqual({ "a/agent": "using" });
    act(() => result.current.deleteStarCollection(id!));
    expect(result.current.state.starCollections).toEqual([]);
  });
});

describe("saved views", () => {
  it("creates, updates and deletes a view without any request", async () => {
    const { result } = await mount();
    let id = "";
    act(() => {
      const { created, error } = result.current.createSavedLibraryView({
        name: " Rust ",
        query: "lang:rust",
      });
      expect(error).toBeUndefined();
      id = created!.id;
    });
    expect(result.current.state.savedViews).toMatchObject([{ id, name: "Rust", query: "lang:rust" }]);

    act(() => {
      const { updated } = result.current.updateSavedLibraryView(id, { name: "Crates", pinned: true });
      expect(updated).toMatchObject({ id, name: "Crates", pinned: true });
    });
    expect(result.current.state.savedViews).toMatchObject([
      { id, name: "Crates", query: "lang:rust", pinned: true },
    ]);

    act(() => {
      expect(result.current.deleteSavedLibraryView(id)).toMatchObject({ id, name: "Crates" });
    });
    expect(result.current.state.savedViews).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("reports rejected edits and leaves the state alone", async () => {
    const { result } = await mount();
    act(() => void result.current.createSavedLibraryView({ name: "Rust", query: "lang:rust" }));
    const before = result.current.state;
    const id = before.savedViews![0].id;
    act(() => {
      const { createSavedLibraryView: create, updateSavedLibraryView: update } = result.current;
      expect(create({ name: "rust", query: "lang:go" })).toEqual({
        created: null,
        error: "duplicate_name",
      });
      expect(create({ name: "Go", query: " " }).error).toBe("empty_query");
      expect(update("missing", { name: "Go" }).error).toBe("not_found");
      expect(update(id, { name: "Rust" }).updated).toMatchObject({ id });
      expect(result.current.deleteSavedLibraryView("missing")).toBeNull();
    });
    expect(result.current.state).toBe(before);
  });

  it("keeps both views created in one tick", async () => {
    const { result } = await mount();
    act(() => {
      result.current.createSavedLibraryView({ name: "Rust", query: "lang:rust" });
      result.current.createSavedLibraryView({ name: "Go", query: "lang:go" });
    });
    expect(result.current.state.savedViews?.map((view) => view.name)).toEqual(["Rust", "Go"]);
  });
});

describe("auto-tagging", () => {
  it("tags instantly without any request", async () => {
    const { result } = await mount();
    let res = { taggedRepos: 0, addedTags: 0 };
    act(() => {
      res = result.current.autoTagReposInstant();
    });
    const tags = result.current.state.decisionAnnotations?.["a/agent"].tags ?? [];
    expect(res).toEqual({ taggedRepos: 1, addedTags: tags.length });
    expect(tags.length).toBeGreaterThan(0);
    expect(requests).toEqual([]);
  });

  it("uses the model when configured", async () => {
    const { result } = await mount(liveState({}, true));
    const content = '{"results":[{"id":1,"tags":["ai-agents"]}]}';
    respond = () =>
      reply(200, { message: { role: "assistant", content }, choices: [{ message: { content } }], done: true });
    let res: unknown;
    await act(async () => {
      res = await result.current.autoTagReposWithAi();
    });
    expect(requests.length).toBeGreaterThan(0);
    expect(res).toMatchObject({ taggedRepos: 1, aiTaggedRepos: 1, degraded: false, aborted: false });
    expect(result.current.autoTagProgress.active).toBe(false);
  });

  it("falls back to the instant rules when the model fails or is missing", async () => {
    for (const ollama of [true, false]) {
      const { result, unmount } = await mount(liveState({}, ollama));
      respond = () => reply(401, { error: "nope" });
      let res: unknown;
      await act(async () => {
        res = await result.current.autoTagReposWithAi();
      });
      expect(res).toMatchObject({ taggedRepos: 1, aiTaggedRepos: 0, degraded: true, aborted: false });
      unmount();
    }
  });

  it("can be cancelled", async () => {
    const { result } = await mount(liveState({}, true));
    respond = (req) =>
      new Promise((_, reject) => req.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    let run: Promise<unknown> | undefined;
    act(() => {
      run = result.current.autoTagReposWithAi();
    });
    await waitFor(() => expect(requests.length).toBe(1));
    expect(result.current.autoTagProgress).toMatchObject({ active: true, total: 1 });
    await act(async () => {
      result.current.cancelAutoTag();
      expect(await run).toMatchObject({ taggedRepos: 0, aborted: true });
    });
    expect(result.current.autoTagProgress.active).toBe(false);
  });
});

describe("release scan", () => {
  it("stores the radar and returns notable releases", async () => {
    const { result } = await mount();
    respond = () =>
      reply(200, {
        data: {
          r0: {
            latestRelease: {
              tagName: "v2.0.0",
              name: "Two",
              publishedAt: new Date().toISOString(),
              url: "https://github.com/a/agent/releases/tag/v2.0.0",
              isPrerelease: false,
              description: "BREAKING CHANGE: new API",
            },
          },
        },
      });
    let first: unknown;
    await act(async () => {
      const [a, b] = await Promise.all([result.current.scanStarReleases(), result.current.scanStarReleases()]);
      first = a;
      expect(b).toBeNull();
    });
    expect(first).toMatchObject({ checkedRepos: 1, stopped: null, notable: [{ tagName: "v2.0.0" }] });
    expect(requests.map((r) => r.url)).toEqual(["https://api.github.com/graphql"]);
    expect(result.current.state.releaseRadar?.seen["a/agent"].lastSeenTag).toBe("v2.0.0");
    await act(async () => {
      expect(await result.current.scanStarReleases()).toMatchObject({ notable: [] });
    });
  });
});

describe("gist sync", () => {
  const account = reply(200, { login: "me", id: 1 });
  const privateGist = { id: GIST_ID, owner: { id: 1 }, public: false };

  it("creates a private gist, then updates the same one", async () => {
    const { result } = await mount();
    respond = (req) => req.url.endsWith("/user") ? account
      : reply(201, { ...privateGist, html_url: `https://gist.github.com/me/${GIST_ID}` });
    await act(async () => {
      const [a, b] = await Promise.all([result.current.pushGistSync(), result.current.pushGistSync()]);
      expect(a).toMatchObject({ ok: true, direction: "push", gistId: GIST_ID });
      expect(b).toMatchObject({ ok: false, code: "gist_sync.busy" });
    });
    expect(result.current.state.config.gistSync).toMatchObject({ gistId: GIST_ID, ownerId: 1, lastDirection: "push" });
    const { content } = JSON.parse(requests[1].body!).files[GIST_SYNC_FILENAME];
    respond = (req) => req.url.endsWith("/user") ? account
      : reply(200, { ...privateGist, files: { [GIST_SYNC_FILENAME]: { content } } });
    await act(async () => void (await result.current.pushGistSync()));
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET https://api.github.com/user",
      "POST https://api.github.com/gists",
      "GET https://api.github.com/user",
      `GET https://api.github.com/gists/${GIST_ID}`,
      `PATCH https://api.github.com/gists/${GIST_ID}`,
    ]);
    expect(JSON.parse(requests[1].body!)).toMatchObject({ public: false });
  });

  it("maps errors to codes and leaves the config alone", async () => {
    const { result } = await mount();
    const push = async () => {
      let res: unknown;
      await act(async () => {
        res = await result.current.pushGistSync();
      });
      return res;
    };
    respond = (req) => req.method === "GET" ? reply(200, { login: "me", id: 1 }) : reply(404, { message: "Not Found" });
    expect(await push()).toMatchObject({ ok: false, code: "gist_sync.missing_scope", status: 404 });
    // Nothing is created for a sign-in GitHub names no account for.
    requests.length = 0;
    respond = () => reply(404, { message: "Not Found" });
    expect(await push()).toMatchObject({ ok: false, code: "gist_sync.account_unknown" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
    respond = () => reply(401, {});
    expect(await push()).toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
    // Without a connection the account cannot be checked, so no creation goes out.
    respond = () => Promise.reject(new Error("offline"));
    requests.length = 0;
    expect(await push()).toMatchObject({ ok: false, code: "gist_sync.network_error" });
    expect(requests.map((r) => r.method)).toEqual(["GET"]);
    respond = (req) => req.method === "POST" ? Promise.reject(new Error("lost")) : reply(200, { login: "me", id: 1 });
    expect(await push()).toMatchObject({ ok: false, code: "gist_sync.create_unknown" });
    expect(result.current.state.config.gistSync).toBeUndefined();
  });

  it("sends nothing without a token or a usable gist id", async () => {
    session.envToken = false;
    const { result } = await mount();
    await act(async () => {
      expect(await result.current.pushGistSync()).toMatchObject({ code: "gist_sync.unauthorized" });
      expect(await result.current.pullGistSync()).toMatchObject({ code: "gist_sync.not_configured" });
      expect(await result.current.pullGistSync("../user")).toMatchObject({ code: "gist_sync.invalid_gist_id" });
    });
    expect(requests).toEqual([]);
  });

  it("merges a pulled gist and remembers its id", async () => {
    const { result } = await mount();
    const remote = buildLocalGistPayload(
      liveState({ repoUsageStatus: { "z/z": "reference" }, repoUsageStatusUpdatedAt: { "z/z": "2026-12-02T00:00:00.000Z" } }),
      "2026-12-02T00:00:00.000Z",
    );
    act(() => result.current.setRepoUsageStatus("a/agent", "using"));
    respond = (req) => req.url.endsWith("/user") ? account
      : reply(200, { ...privateGist, files: { [GIST_SYNC_FILENAME]: { content: JSON.stringify(remote) } } });
    await act(async () => {
      expect(await result.current.pullGistSync(GIST_ID)).toMatchObject({ ok: true, gistId: GIST_ID });
    });
    expect(result.current.state.repoUsageStatus).toEqual({ "a/agent": "using", "z/z": "reference" });
    expect(result.current.state.config.gistSync).toMatchObject({ gistId: GIST_ID, ownerId: 1, lastDirection: "pull" });
  });

  it("does not apply a pull that a restore overtook", async () => {
    const { result } = await mount();
    let release!: (res: HttpResponse) => void;
    respond = (req) => req.url.endsWith("/user") ? account : new Promise((resolve) => (release = resolve));
    let run: Promise<unknown> | undefined;
    act(() => {
      run = result.current.pullGistSync(GIST_ID);
    });
    await waitFor(() => expect(requests.length).toBe(2));
    await act(async () => void (await result.current.importJsonConfig(JSON.stringify(liveState()))));
    await act(async () => {
      const content = JSON.stringify(buildLocalGistPayload(liveState(), "2026-12-02T00:00:00.000Z"));
      release(reply(200, { ...privateGist, files: { [GIST_SYNC_FILENAME]: { content } } }));
      expect(await run).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    });
    expect(result.current.state.config.gistSync).toBeUndefined();
  });
});

describe("own star sync depth", () => {
  const starPages = () =>
    requests.filter((r) => r.url.includes("/users/me/starred")).length;

  async function syncWithEndlessPages() {
    const { result } = await mount();
    respond = (req) => {
      const page = Number(/[?&]page=(\d+)/.exec(req.url)?.[1] ?? 1);
      if (!req.url.includes("/users/me/starred")) return reply(200, []);
      const items = [
        { starred_at: "2026-11-01T00:00:00Z", repo: { full_name: `p/r${page}`, stargazers_count: 1, owner: { login: "p" } } },
      ];
      return reply(200, items, {
        link: `<https://api.github.com/users/me/starred?per_page=100&page=${page + 1}>; rel="next"`,
      });
    };
    await act(async () => result.current.syncStars());
    return result.current.state;
  }

  it("reads up to 10 pages with auth, past stars already known", async () => {
    const state = await syncWithEndlessPages();
    expect(starPages()).toBe(10);
    expect(state.repos["p/r10"]).toBeDefined();
  });

  it("stays at one page anonymously", async () => {
    session.envToken = false;
    await syncWithEndlessPages();
    expect(starPages()).toBe(1);
  });
});
