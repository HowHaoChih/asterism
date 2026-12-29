// @vitest-environment happy-dom
/**
 * Private gist sync end to end: two devices, each with its own store hook, share one fake GitHub.
 * Plus the local bridge body limits and the cancellation of a running star sync.
 */
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  GIST_SYNC_FILENAME,
  type AsterismState,
  type GistSyncPayload,
  type HttpRequest,
  type HttpResponse,
} from "@asterism/core";
import { createLocalBridgeMiddleware } from "../server/local-bridge";

const persisted: { current: unknown } = { current: null };
const storedSecrets = new Map<string, string>();
const requests: HttpRequest[] = [];
let respond: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>;

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => persisted.current,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => storedSecrets.get(key) ?? "",
      setSecret: async (key: string, value: string) => { storedSecrets.set(key, value); },
      clearSecret: async (key: string) => { storedSecrets.delete(key); },
    },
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
      hasGithubToken: true,
      followConfig: null,
    }),
  }),
}));

const { useAsterism } = await import("../src/store/useAsterism");
const { migrateAndNormalizeState } = await import("../src/store/stateMigrations");
const { applyGistPull, buildLocalGistPayload } = await import("../src/store/starManager");
const { addTastemakerState, applyDecisionNote, removeTastemakerState } = await import(
  "../src/store/stateTransitions"
);
const { getGistSyncMeta } = await import("../src/store/gistSyncMeta");

const GIST_ID = "abc123def456";
const GIST_URL = `https://api.github.com/gists/${GIST_ID}`;
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const T3 = "2026-01-03T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";

const reply = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: { "x-ratelimit-remaining": "4000" },
  text: JSON.stringify(body),
});

/** The one gist of the fake GitHub; null until it is created. */
const gist: { content: string | null } = { content: null };
const remote = (): GistSyncPayload => JSON.parse(gist.content!) as GistSyncPayload;
const gistResponse = () =>
  reply(200, { id: GIST_ID, owner: { id: 1 }, public: false, files: { [GIST_SYNC_FILENAME]: { content: gist.content } } });

function fakeGithub(req: HttpRequest): HttpResponse {
  if (req.url === "https://api.github.com/user") return reply(200, { login: "me", id: 1 });
  if (!req.url.startsWith("https://api.github.com/gists")) return reply(200, []);
  if (req.method === "GET") return gist.content === null ? reply(404, {}) : gistResponse();
  const body = JSON.parse(req.body!) as { files: Record<string, { content: string }> };
  gist.content = body.files[GIST_SYNC_FILENAME].content;
  return gistResponse();
}

function live(over: Partial<AsterismState> = {}, linked = true): AsterismState {
  const base = migrateAndNormalizeState({ version: 2, demoSeed: false } as AsterismState);
  const repo = (fullName: string) => ({
    fullName,
    description: "",
    language: "",
    stars: 1,
    topics: [],
    createdAt: "",
    pushedAt: "",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  });
  return {
    ...base,
    config: { ...base.config, mode: "live", me: "me", ...(linked ? { gistSync: { gistId: GIST_ID, ownerId: 1 } } : {}) },
    repos: { "a/a": repo("a/a"), "b/b": repo("b/b"), "s/s": repo("s/s") },
    ...over,
  };
}

const kept = (repo: string, note: string, decidedAt = T1, tags: string[] = []) => ({
  [repo]: { repo, decision: "keep" as const, decidedAt, note, tags },
});
const view = (id: string, name: string, at = T1) => ({
  id,
  name,
  query: `lang:${name}`,
  createdAt: at,
  updatedAt: at,
});

async function device(state: AsterismState) {
  persisted.current = state;
  const hook = renderHook(() => useAsterism());
  await waitFor(() => {
    expect(hook.result.current.hydrated).toBe(true);
    expect(hook.result.current.localBridge.available).toBe(true);
  });
  return {
    ...hook,
    app: () => hook.result.current,
    state: () => hook.result.current.state,
    push: async () => {
      let res: Awaited<ReturnType<typeof hook.result.current.pushGistSync>>;
      await act(async () => {
        res = await hook.result.current.pushGistSync();
      });
      return res!;
    },
    pull: async () => {
      let res: Awaited<ReturnType<typeof hook.result.current.pullGistSync>>;
      await act(async () => {
        res = await hook.result.current.pullGistSync();
      });
      return res!;
    },
  };
}

/** Two devices that start from the same, already synced library. */
async function pair(state: AsterismState) {
  gist.content = JSON.stringify(buildLocalGistPayload(state, T1));
  const a = await device(state);
  const b = await device(state);
  await a.push();
  await b.push();
  requests.length = 0;
  return { a, b };
}

const gistCalls = () =>
  requests.filter((r) => r.url.startsWith("https://api.github.com/gists")).map((r) => r.method);

beforeEach(() => {
  gist.content = null;
  storedSecrets.clear();
  requests.length = 0;
  respond = fakeGithub;
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("pull before push", () => {
  it("creates the first gist without reading, then reads before every update", async () => {
    const a = await device(live({}, false));
    expect(await a.push()).toMatchObject({ ok: true, gistId: GIST_ID });
    expect(gistCalls()).toEqual(["POST"]);
    expect(await a.push()).toMatchObject({ ok: true, direction: "push" });
    expect(gistCalls()).toEqual(["POST", "GET", "PATCH"]);
  });

  it("bypasses the HTTP cache when it reads", async () => {
    const { a } = await pair(live());
    await a.push();
    expect(requests.find((r) => r.method === "GET")?.headers).toHaveProperty("if-none-match");
  });

  it("keeps notes, views and star history that two devices edited in turn", async () => {
    const { a, b } = await pair(
      live({
        decisions: { ...kept("a/a", "old a"), ...kept("b/b", "old b") },
        savedViews: [view("v0", "go")],
        starHistory: { "a/a": [{ d: "2026-01-01", s: 1 }] },
      }),
    );
    act(() => {
      a.app().updateDecisionNote("a/a", "from A", []);
      a.app().createSavedLibraryView({ name: "Rust", query: "lang:rust" });
    });
    await a.push();
    act(() => {
      b.app().updateDecisionNote("b/b", "from B", []);
      b.app().createSavedLibraryView({ name: "Zig", query: "lang:zig" });
    });
    await b.push();
    await a.pull();
    for (const state of [a.state(), b.state()]) {
      expect(state.decisions["a/a"].note).toBe("from A");
      expect(state.decisions["b/b"].note).toBe("from B");
      expect(state.savedViews?.map((v) => v.name).sort()).toEqual(["Rust", "Zig", "go"]);
      expect(state.starHistory?.["a/a"]).toEqual([{ d: "2026-01-01", s: 1 }]);
    }
    expect(remote().decisions.map((d) => d.note)).toEqual(["from A", "from B"]);
  });

  it("does not put back a stale note of a repository without a decision", async () => {
    const { a, b } = await pair(live({ decisionAnnotations: { "s/s": { note: "old" } } }));
    act(() => a.app().updateDecisionNote("s/s", "new", []));
    await a.push();
    await b.push();
    expect(remote().decisionAnnotations).toMatchObject([{ repo: "s/s", note: "new" }]);
    expect(b.state().decisionAnnotations?.["s/s"].note).toBe("new");
  });

  it("keeps the local note when both devices edited it", async () => {
    const { a, b } = await pair(live({ decisionAnnotations: { "s/s": { note: "old" } } }));
    act(() => a.app().updateDecisionNote("s/s", "A", []));
    act(() => b.app().updateDecisionNote("s/s", "B", []));
    await a.push();
    await b.push();
    expect(b.state().decisionAnnotations?.["s/s"].note).toBe("B");
    expect(a.state().decisionAnnotations?.["s/s"].note).toBe("A");
  });

  it("does not bring back what was undone, untagged or cleared here", async () => {
    const { a } = await pair(
      live({
        decisions: { ...kept("a/a", "note", T1, ["x", "y"]), ...kept("b/b", "") },
        starCollections: [{ id: "c1", name: "C", createdAt: T1, repoFullNames: ["a/a", "b/b"] }],
      }),
    );
    act(() => {
      a.app().undoDecision("b/b");
      a.app().updateDecisionNote("a/a", "", ["x"]);
      a.app().toggleRepoCollection("c1", "b/b");
    });
    await a.push();
    expect(Object.keys(a.state().decisions)).toEqual(["a/a"]);
    expect(remote().decisions).toMatchObject([{ repo: "a/a", note: "", tags: ["x"] }]);
    expect(remote().collections).toMatchObject([{ id: "c1", repos: ["a/a"] }]);
  });

  it("treats the gist as the backup when a whole section vanished locally", () => {
    const full = live({ decisions: { ...kept("a/a", "1"), ...kept("b/b", "2") } });
    const payload = buildLocalGistPayload(full, T2);
    const synced = applyGistPull(full, payload, T2).state;
    const { state } = applyGistPull({ ...synced, decisions: {} }, payload, T3, { keepLocalRemovals: true });
    expect(Object.keys(state.decisions).sort()).toEqual(["a/a", "b/b"]);
  });

  it("uploads nothing when the gist cannot be read", async () => {
    const { a } = await pair(live());
    const before = gist.content;
    respond = (req) => (req.method === "GET" && req.url.includes("/gists/") ? reply(500, {}) : fakeGithub(req));
    expect(await a.push()).toMatchObject({ ok: false, code: "gist_sync.network_error" });
    respond = (req) => (req.method === "GET" && req.url.includes("/gists/") ? reply(404, {}) : fakeGithub(req));
    expect(await a.push()).toMatchObject({ ok: false, code: "gist_sync.not_found" });
    expect(gistCalls()).toEqual(["GET", "GET"]);
    expect(gist.content).toBe(before);
  });

  it("keeps the merged data when only the upload fails", async () => {
    const { a, b } = await pair(live({ decisions: kept("a/a", "old") }));
    act(() => a.app().updateDecisionNote("a/a", "from A", []));
    await a.push();
    respond = (req) => (req.method === "PATCH" ? reply(401, {}) : fakeGithub(req));
    expect(await b.push()).toMatchObject({ ok: false, code: "gist_sync.unauthorized" });
    expect(b.state().decisions["a/a"].note).toBe("from A");
  });

  it("stops before the upload when a restore replaced the local data", async () => {
    const { a } = await pair(live());
    let release!: (res: HttpResponse) => void;
    respond = (req) => req.url.includes("/gists/") ? new Promise((resolve) => (release = resolve)) : fakeGithub(req);
    let run: Promise<unknown> | undefined;
    act(() => {
      run = a.app().pushGistSync();
    });
    await waitFor(() => expect(gistCalls()).toEqual(["GET"]));
    await act(async () => void (await a.app().importJsonConfig(JSON.stringify(live()))));
    await act(async () => {
      release(gistResponse());
      expect(await run).toMatchObject({ ok: false, code: "gist_sync.superseded" });
    });
    expect(gistCalls()).toEqual(["GET"]);
  });

  it("carries smart lists it does not know itself", async () => {
    const { a } = await pair(live());
    const list = { id: "l", name: "L", query: "q", updatedAt: T1 };
    gist.content = JSON.stringify({ ...remote(), smartLists: [list] });
    await a.push();
    expect(remote().smartLists).toEqual([list]);
  });
});

describe("removals", () => {
  it("removes a collection and a view on the other device", async () => {
    const { a, b } = await pair(
      live({
        savedViews: [view("v1", "go"), view("v2", "zig")],
        starCollections: [{ id: "c1", name: "C", createdAt: T1, repoFullNames: ["a/a"] }],
      }),
    );
    act(() => {
      a.app().deleteSavedLibraryView("v1");
      a.app().deleteStarCollection("c1");
    });
    await a.push();
    await b.push();
    expect(b.state().savedViews?.map((v) => v.id)).toEqual(["v2"]);
    expect(b.state().starCollections).toEqual([]);
    expect(remote()).toMatchObject({
      collections: [],
      removedCollections: [{ id: "c1" }],
      removedSavedViews: [{ id: "v1" }],
    });
  });

  it("lets a later edit on the other device win over the removal", () => {
    const local = live({ savedViews: [view("v1", "go", T3)] });
    const payload = { ...buildLocalGistPayload(live(), T2), removedSavedViews: [{ id: "v1", removedAt: T2 }] };
    expect(applyGistPull(local, payload, T3).state.savedViews).toHaveLength(1);
  });

  it("does not revive a deleted list inside a new one of the same name", async () => {
    const { a } = await pair(
      live({ starCollections: [{ id: "c1", name: "C", createdAt: T1, repoFullNames: ["a/a"] }] }),
    );
    act(() => a.app().deleteStarCollection("c1"));
    act(() => void a.app().createStarCollection("C", { repoFullNames: ["b/b"] }));
    await a.push();
    expect(remote().collections.map((c) => c.repos)).toEqual([["b/b"]]);
  });

  it("syncs a removed tastemaker, and one who was added back", () => {
    const base = live();
    const tm = { login: "Ann", note: "", weight: 1 };
    const tracked = { ...base, config: { ...base.config, tastemakers: [tm] } };
    const removed = removeTastemakerState(tracked, "ann", T2);
    const onB = applyGistPull(tracked, buildLocalGistPayload(removed, T2), T2).state;
    expect(onB.config.tastemakers).toEqual([]);
    const again = addTastemakerState(removed, "Ann");
    if (again.status !== "added") throw new Error(again.status);
    const payload = buildLocalGistPayload(again.state, T3);
    expect(applyGistPull(again.state, payload, T3).state.config.tastemakers).toHaveLength(1);
    expect(applyGistPull(tracked, payload, T3).state.config.tastemakers).toHaveLength(1);
  });

  it("survives storage, and damaged rows are dropped", () => {
    const state = migrateAndNormalizeState({
      ...live(),
      gistSyncMeta: {
        removedSavedViews: [{ id: "v1", removedAt: T1 }, { id: "v2", removedAt: "?" }, null],
        removedCollections: "x",
        noteEditedAt: { "a/a": T2, "b/b": "?" },
        seenRows: { "d:a/a": ["abc", 5, "NOT A HASH"], bogus: ["abc"] },
      },
    } as unknown as AsterismState);
    expect(getGistSyncMeta(state)).toEqual({
      removedSavedViews: [{ id: "v1", removedAt: T1 }],
      noteEditedAt: { "a/a": T2 },
      seenRows: { "d:a/a": ["abc"] },
    });
  });
});

describe("gists written by older versions", () => {
  it("do not touch local views, history or removals", () => {
    const local = live({
      savedViews: [view("v1", "go")],
      starHistory: { "a/a": [{ d: "2026-01-01", s: 1 }] },
    });
    const { savedViews: _v, starHistory: _h, ...old } = buildLocalGistPayload(live(), T2);
    const { state } = applyGistPull(local, old as GistSyncPayload, T3);
    expect(state.savedViews).toEqual(local.savedViews);
    expect(state.starHistory).toEqual(local.starHistory);
  });

  it("leave the fields absent when neither side has them", () => {
    const { state } = applyGistPull(live(), buildLocalGistPayload(live(), T2), T3);
    expect(state).not.toHaveProperty("savedViews");
    expect(state).not.toHaveProperty("starHistory");
  });
});

describe("applyDecisionNote", () => {
  const state = live({ decisions: kept("a/a", "old", T1, ["x"]) });

  it("dates the edit, so the newer note wins in both directions, but keeps decidedAt", () => {
    const edited = applyDecisionNote(state, "a/a", "new", ["x"], T2);
    // The library is ordered by decidedAt; the row must not jump.
    expect(edited.decisions["a/a"].decidedAt).toBe(T1);
    expect(buildLocalGistPayload(edited, T2).decisions[0].decidedAt).toBe(T2);
    const pulled = applyGistPull(state, buildLocalGistPayload(edited, T2), T3).state;
    expect(pulled.decisions["a/a"]).toMatchObject({ note: "new", decidedAt: T1 });
    // The receiving device passes the date of the edit on.
    expect(buildLocalGistPayload(pulled, T3).decisions[0].decidedAt).toBe(T2);
    const stale = applyGistPull(edited, buildLocalGistPayload(state, T3), T3).state;
    expect(stale.decisions["a/a"].note).toBe("new");
  });

  it("changes nothing when the same text is saved again", () => {
    expect(applyDecisionNote(state, "a/a", "old", ["x"], T2)).toBe(state);
  });

  it("wins even against a date from a clock that runs ahead", () => {
    const ahead = live({ decisions: kept("a/a", "old", FUTURE) });
    const edited = applyDecisionNote(ahead, "a/a", "new", [], T2);
    const { decidedAt } = buildLocalGistPayload(edited, T2).decisions[0];
    expect(Date.parse(decidedAt)).toBe(Date.parse(FUTURE) + 1);
  });
});

describe("local bridge body limit", () => {
  const MB = 1024 * 1024;
  const servers: http.Server[] = [];
  afterEach(async () => {
    for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
  });

  async function send(target: { method: string; url: string }, bytes: number) {
    const upstream = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    );
    const middleware = createLocalBridgeMiddleware({
      env: { GITHUB_TOKEN: "test-token" },
      fetchImpl: upstream as unknown as typeof fetch,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    const server = http.createServer((req, res) => void middleware(req, res, () => res.end()));
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };
    const body = JSON.stringify({ ...target, body: "x".repeat(bytes), auth: { kind: "github" } });
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/api/local/proxy",
          headers: { "content-type": "application/json" },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        },
      );
      req.on("error", reject);
      req.end(body);
    });
    const sent = upstream.mock.calls[0]?.[1]?.body;
    return { status, forwarded: typeof sent === "string" ? sent.length : 0 };
  }

  it.each([
    ["POST", "https://api.github.com/gists"],
    ["PATCH", GIST_URL],
  ])("forwards a 3 MB %s to the gist endpoint", async (method, url) => {
    expect(await send({ method, url }, 3 * MB)).toEqual({ status: 200, forwarded: 3 * MB });
  });

  it.each([
    ["POST", "https://api.openai.com/v1/responses"],
    ["POST", "https://api.github.com/graphql"],
    ["PATCH", `${GIST_URL}/comments`],
    ["GET", GIST_URL],
  ])("still refuses a 3 MB %s to %s", async (method, url) => {
    expect(await send({ method, url }, 3 * MB)).toEqual({ status: 400, forwarded: 0 });
  });

  it("refuses more than 8 MB for a gist too", async () => {
    expect(await send({ method: "PATCH", url: GIST_URL }, 8 * MB)).toEqual({ status: 400, forwarded: 0 });
  });
});

describe("cancelling a star sync", () => {
  /** Starts a sync whose star request hangs until its signal aborts. */
  async function hanging() {
    const a = await device(live());
    let signal: AbortSignal | undefined;
    respond = (req) => {
      if (!req.url.includes("/starred")) return reply(200, []);
      signal = req.signal;
      return new Promise((_, reject) => {
        req.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    };
    let run: Promise<void> | undefined;
    act(() => {
      run = a.app().syncStars();
    });
    await waitFor(() => expect(signal).toBeDefined());
    const count = requests.length;
    return {
      a,
      signal: signal!,
      settled: async (credentialChanged = false) => {
        await act(async () => void (await run));
        expect(requests.slice(count).map(({ method, url }) => [method, url])).toEqual(
          credentialChanged ? [["GET", "https://api.github.com/user"]] : [],
        );
      },
    };
  }

  it("aborts the request in flight, sends no more and reports no error", async () => {
    const { a, signal, settled } = await hanging();
    act(() => expect(a.app().cancelSync()).toBe(true));
    expect(signal.aborted).toBe(true);
    await settled();
    expect(a.app().syncProgress.phase).toBe("idle");
    expect(a.app().lastSyncError).toBeNull();
    expect(a.app().toast).toBeNull();
    expect(a.app().cancelSync()).toBe(false);
  });

  it("aborts when the account changes, and a new sync can start at once", async () => {
    const { a, signal, settled } = await hanging();
    act(() => a.app().updateConfig((c) => ({ ...c, me: "other" })));
    expect(signal.aborted).toBe(true);
    await settled();
    respond = fakeGithub;
    await act(async () => void (await a.app().syncStars()));
    expect(requests.some((r) => r.url.includes("/users/other/starred"))).toBe(true);
    expect(a.app().syncProgress.phase).toBe("done");
  });

  it("aborts when the token changes", async () => {
    const { a, signal, settled } = await hanging();
    await act(async () => void (await a.app().setGithubToken("new-token")));
    expect(storedSecrets.get("github_token")).toBe("new-token");
    expect(a.app().githubToken).toBe("new-token");
    expect(signal.aborted).toBe(true);
    await settled(true);
  });

  it("aborts when the app unmounts", async () => {
    const { a, signal } = await hanging();
    a.unmount();
    expect(signal.aborted).toBe(true);
  });
});
