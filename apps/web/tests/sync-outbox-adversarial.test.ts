// @vitest-environment happy-dom
/**
 * Red team suite for the layer between a click and GitHub: the star and follow controllers with
 * the offline outbox behind them, and the Star Lists sync of the store. Everything runs against
 * a fake GitHub whose answers can be delayed, refused or lost.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useRef, useState } from "react";
import type {
  AppConfig,
  AsterismState,
  GithubListsSyncResult,
  HttpPort,
  HttpRequest,
  HttpResponse,
  LlmClient,
  StarCollection,
  StoragePort,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  createFollowSyncController,
  fetchOwnFollowing,
  followEndpoint,
  followUserOnGithub,
  type FollowSyncContext,
  type FollowSyncEntry,
} from "../src/store/githubFollowSync";
import {
  createStarSyncController,
  starEndpoint,
  type StarSyncContext,
  type StarSyncStatus,
} from "../src/store/githubStarSync";
import { isTransientSyncFailure, runSyncQueueDrain, syncOpKindFor } from "../src/store/offlineSyncQueue";
import { currentSyncQueue, enqueueSyncOpInState } from "../src/store/syncQueueStore";
import { useStarManager } from "../src/store/useStarManager";

const STAR = "https://api.github.com/user/starred";
const FOLLOWING = "https://api.github.com/user/following";
const OFFLINE = "offline" as const;

const response = (status: number, text = "", headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  text,
});

type Answer = HttpResponse | typeof OFFLINE | undefined;

/** Stars and follows are real sets, so a test can check the end result and not only the calls. */
function fakeGithub() {
  const calls: HttpRequest[] = [];
  const stars = new Set<string>();
  const following = new Set<string>();
  const gh = {
    calls,
    stars,
    following,
    /** Answers instead of the default behaviour; `undefined` lets the request through. */
    answer: undefined as ((req: HttpRequest) => Answer | Promise<Answer>) | undefined,
    http: {
      request: async (req: HttpRequest): Promise<HttpResponse> => {
        calls.push(req);
        const forced = await gh.answer?.(req);
        if (forced === OFFLINE) throw new Error("offline");
        if (forced) return forced;
        if (req.url.startsWith(`${FOLLOWING}?`)) {
          return response(200, JSON.stringify([...following].map((login) => ({ login }))));
        }
        const [set, key] = req.url.startsWith(STAR)
          ? [stars, req.url.slice(STAR.length + 1).toLowerCase()]
          : [following, req.url.slice(FOLLOWING.length + 1).toLowerCase()];
        if (req.method === "GET") return response(set.has(key) ? 204 : 404);
        if (req.method === "PUT") set.add(key);
        else set.delete(key);
        return response(204);
      },
    } satisfies HttpPort,
    writes: () =>
      calls
        .filter((c) => c.method !== "GET")
        .map((c) => `${c.method} ${c.url.replace(/^.*\/user\/(starred|following)\//, "")}`),
  };
  return gh;
}

/** The outbox of the store: temporary failures are queued, a drain sends them again. */
function outbox(http: HttpPort) {
  let state = createDemoState();
  return {
    add: (kind: "star" | "follow", action: "star" | "unstar" | "follow" | "unfollow", target: string, code: string) => {
      if (isTransientSyncFailure(kind, code)) state = enqueueSyncOpInState(state, syncOpKindFor(action), target);
    },
    replaceIntent: (target: string) => {
      const queue = currentSyncQueue(state);
      state = { ...state, syncQueue: { ...queue, items: queue.items.filter((item) => item.target !== target.toLowerCase()) } };
    },
    items: () => currentSyncQueue(state).items.map((i) => `${i.kind} ${i.target}`),
    drain: async () => {
      const result = await runSyncQueueDrain(currentSyncQueue(state), { http, token: "t" });
      state = { ...state, syncQueue: result.state };
      return result;
    },
  };
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

function followSetup(over: Partial<FollowSyncContext> = {}) {
  const gh = fakeGithub();
  const queue = outbox(gh.http);
  const ctx: FollowSyncContext = { live: true, syncEnabled: true, token: "t", ...over };
  const entries: Record<string, FollowSyncEntry | null> = {};
  const onFailure = vi.fn((login: string, action: "follow" | "unfollow", code: string) =>
    queue.add("follow", action, login, code),
  );
  const onEntry = vi.fn((key: string, entry: FollowSyncEntry | null) => {
    entries[key] = entry;
  });
  const sync = createFollowSyncController({
    http: gh.http,
    getContext: () => ({ ...ctx }),
    onEntry,
    onFailure,
    onIntent: queue.replaceIntent,
    batchDelayMs: 0,
  });
  return { gh, queue, ctx, entries, onEntry, onFailure, sync };
}

function starSetup(over: Partial<StarSyncContext> = {}) {
  const gh = fakeGithub();
  const queue = outbox(gh.http);
  const ctx: StarSyncContext = { enabled: true, live: true, token: "t", ...over };
  const status: Record<string, StarSyncStatus | null> = {};
  const onFailure = vi.fn((repo: string, action: "star" | "unstar", code: string) =>
    queue.add("star", action, repo, code),
  );
  const sync = createStarSyncController({
    http: gh.http,
    getContext: () => ({ ...ctx }),
    onStatus: (repo, next) => {
      status[repo] = next;
    },
    onFailure,
    onIntent: queue.replaceIntent,
  });
  return { gh, queue, ctx, status, onFailure, sync };
}

const people = (count: number) => Array.from({ length: count }, (_, i) => `user${i + 1}`);
const endsWith = (req: HttpRequest, name: string) => req.url.endsWith(`/${name}`);

afterEach(cleanup);

describe("rapid follow toggles", () => {
  it("sends only the last wish of follow, unfollow, follow", async () => {
    const { sync, gh, entries } = followSetup();
    const results = await Promise.all([
      sync.request("antfu", "follow"),
      sync.request("antfu", "unfollow"),
      sync.request("antfu", "follow"),
    ]);
    expect(results.map((r) => r.code)).toEqual(["aborted", "aborted", "ok"]);
    expect(gh.writes()).toEqual(["PUT antfu"]);
    expect(entries.antfu).toMatchObject({ action: "follow", status: "synced" });
  });

  it("ends where a burst of 51 clicks ended", async () => {
    const { sync, gh } = followSetup();
    await Promise.all(
      Array.from({ length: 51 }, (_, i) => sync.request("antfu", i % 2 ? "unfollow" : "follow")),
    );
    expect(gh.writes()).toHaveLength(1);
    expect(gh.following.has("antfu")).toBe(true);
  });

  it("does not let a slow first answer overwrite the newer wish", async () => {
    const { sync, gh, entries } = followSetup();
    const slow = gate();
    gh.answer = async (req) => {
      if (req.method === "PUT") await slow.opened;
      return undefined;
    };
    const first = sync.request("antfu", "follow");
    await vi.waitFor(() => expect(gh.calls).toHaveLength(1));
    const second = sync.request("antfu", "unfollow");
    slow.open();
    await first;
    expect(entries.antfu).toMatchObject({ action: "unfollow", status: "syncing" });
    await second;
    expect(gh.writes()).toEqual(["PUT antfu", "DELETE antfu"]);
    expect(gh.following.size).toBe(0);
  });

  it("treats another casing of the login as the same person", async () => {
    const { sync, gh } = followSetup();
    await Promise.all([sync.request("Antfu", "follow"), sync.request(" antfu ", "unfollow")]);
    expect(gh.writes()).toEqual(["DELETE antfu"]);
  });

  it("does not queue a failed follow that was already undone", async () => {
    const { sync, gh, queue, onFailure } = followSetup();
    const slow = gate();
    gh.answer = async (req) => {
      if (req.method !== "PUT") return undefined;
      await slow.opened;
      return response(503);
    };
    const first = sync.request("antfu", "follow");
    await vi.waitFor(() => expect(gh.calls).toHaveLength(1));
    const second = sync.request("antfu", "unfollow");
    slow.open();
    await Promise.all([first, second]);
    expect(onFailure).not.toHaveBeenCalled();
    expect(queue.items()).toEqual([]);
  });

  it("does not follow again from the outbox after a successful unfollow", async () => {
    const { sync, gh, queue } = followSetup();
    gh.answer = () => response(503);
    await sync.request("antfu", "follow");
    expect(queue.items()).toEqual(["follow_user antfu"]);
    gh.answer = undefined;
    await sync.request("antfu", "unfollow");
    await queue.drain();
    expect(gh.following.has("antfu")).toBe(false);
    expect(queue.items()).toEqual([]);
  });

  it("does not unfollow from the outbox after a successful follow", async () => {
    const { sync, gh, queue } = followSetup();
    gh.following.add("antfu");
    gh.answer = () => OFFLINE;
    await sync.request("antfu", "unfollow");
    gh.answer = undefined;
    await sync.request("antfu", "follow");
    await queue.drain();
    expect(gh.following.has("antfu")).toBe(true);
  });

  it("discards the outdated outbox entry even when the newer write is refused for good", async () => {
    const { sync, gh, queue } = followSetup();
    gh.answer = () => response(503);
    await sync.request("antfu", "follow");
    gh.answer = () => response(403);
    await sync.request("antfu", "unfollow");
    expect(queue.items()).toEqual([]);
    expect(gh.writes()).toEqual(["PUT antfu", "DELETE antfu"]);
  });

  it("does not report a success when nothing opposite was queued", async () => {
    const { sync, onFailure } = followSetup();
    await sync.request("antfu", "follow");
    await sync.request("antfu", "unfollow");
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("sends nothing while the switch is off", async () => {
    const { sync, gh, entries } = followSetup({ syncEnabled: false });
    for (const action of ["follow", "unfollow", "follow"] as const) {
      expect((await sync.request("antfu", action)).code).toBe("not_authenticated");
    }
    expect(gh.calls).toEqual([]);
    expect(entries.antfu).toBeNull();
  });

  it("stops queued clicks when the switch goes off behind a slow request", async () => {
    const { sync, gh, ctx, entries } = followSetup();
    const slow = gate();
    gh.answer = async () => (await slow.opened, undefined);
    const first = sync.request("a", "follow");
    const second = sync.request("b", "follow");
    await vi.waitFor(() => expect(gh.calls).toHaveLength(1));
    ctx.syncEnabled = false;
    slow.open();
    await first;
    expect((await second).code).toBe("not_authenticated");
    expect(gh.writes()).toEqual(["PUT a"]);
    expect(entries.b).toBeNull();
  });
});

describe("rapid star toggles", () => {
  it("stars once for keep, undo, keep", async () => {
    const { sync, gh, status } = starSetup();
    await Promise.all([sync.keep("o/r"), sync.undoKeep("o/r"), sync.keep("o/r")]);
    expect(gh.writes()).toEqual(["PUT o/r"]);
    expect(status["o/r"]).toBe("synced");
  });

  it("ends unstarred for keep, undo, keep, undo", async () => {
    const { sync, gh, status } = starSetup();
    await Promise.all([sync.keep("o/r"), sync.undoKeep("o/r"), sync.keep("o/r"), sync.undoKeep("o/r")]);
    expect(gh.stars.size).toBe(0);
    expect(status["o/r"]).toBeNull();
  });

  it("keeps the order of keep, explicit unstar, keep", async () => {
    const { sync, gh, status } = starSetup();
    await Promise.all([sync.keep("o/r"), sync.unstarExplicitly("o/r"), sync.keep("o/r")]);
    expect(gh.stars.has("o/r")).toBe(true);
    expect(status["o/r"]).toBe("synced");
  });

  it("sends nothing for any toggle while the switch is off", async () => {
    const { sync, gh } = starSetup({ enabled: false, live: false });
    await Promise.all([sync.keep("o/r"), sync.undoKeep("o/r"), sync.keep("o/r"), sync.unstarExplicitly("o/r")]);
    expect(gh.calls).toEqual([]);
  });

  it("does not star again from the outbox after the keep was undone", async () => {
    const { sync, gh, queue } = starSetup();
    gh.answer = (req) => (req.method === "PUT" ? response(503) : undefined);
    await sync.keep("o/r");
    expect(queue.items()).toEqual(["star_repo o/r"]);
    gh.answer = undefined;
    await sync.undoKeep("o/r");
    await queue.drain();
    expect(gh.stars.size).toBe(0);
  });

  it("cancels an offline keep when it is undone", async () => {
    const { sync, gh, queue } = starSetup();
    gh.answer = () => OFFLINE;
    await sync.keep("o/r");
    gh.answer = undefined;
    await sync.undoKeep("o/r");
    await queue.drain();
    expect(gh.stars.size).toBe(0);
  });

  it("never removes a star the user had before an offline keep", async () => {
    const { sync, gh, queue } = starSetup();
    gh.stars.add("o/r");
    gh.answer = () => OFFLINE;
    await sync.keep("o/r");
    gh.answer = undefined;
    await sync.undoKeep("o/r");
    await queue.drain();
    expect(gh.stars.has("o/r")).toBe(true);
    expect(gh.writes().filter((w) => w.startsWith("DELETE"))).toEqual([]);
  });

  it("leaves a star alone on undo when the PUT reply was lost", async () => {
    const { sync, gh } = starSetup();
    gh.answer = (req) => {
      if (req.method !== "PUT") return undefined;
      gh.stars.add("o/r");
      return OFFLINE;
    };
    await sync.keep("o/r");
    gh.answer = undefined;
    await sync.undoKeep("o/r");
    expect(gh.stars.has("o/r")).toBe(true);
    expect(gh.writes()).toEqual(["PUT o/r"]);
  });

  it("queues the unstar when an undo fails for a temporary reason", async () => {
    const { sync, gh, queue, status } = starSetup();
    await sync.keep("o/r");
    gh.answer = () => response(503);
    await sync.undoKeep("o/r");
    expect(status["o/r"]).toBe("unstar_failed");
    expect(queue.items()).toEqual(["unstar_repo o/r"]);
    gh.answer = undefined;
    await queue.drain();
    expect(gh.stars.size).toBe(0);
  });

  it("does not unstar from the outbox after the repo was kept again", async () => {
    const { sync, gh, queue } = starSetup();
    gh.stars.add("o/r");
    gh.answer = () => response(503);
    await sync.unstarExplicitly("o/r");
    expect(queue.items()).toEqual(["unstar_repo o/r"]);
    gh.answer = undefined;
    await sync.keep("o/r");
    await queue.drain();
    expect(gh.stars.has("o/r")).toBe(true);
  });

  it("does not queue a permanent refusal", async () => {
    const { sync, gh, queue, status } = starSetup();
    gh.answer = (req) => (req.method === "PUT" ? response(403) : undefined);
    await sync.keep("o/r");
    expect(status["o/r"]).toBe("missing_scope");
    expect(queue.items()).toEqual([]);
  });
});

describe("batch follow of 20 people with mixed failures", () => {
  const answers: Record<string, number> = { user3: 404, user7: 429, user12: 503 };
  const refuse = (req: HttpRequest) => {
    const status = answers[req.url.split("/").pop()!];
    return status ? response(status) : undefined;
  };

  it("skips the 404, stops at the 429 and leaves the rest unsent", async () => {
    const { sync, gh, entries } = followSetup();
    gh.answer = refuse;
    const res = await sync.followAll(people(20));
    expect(res.stopped).toBe("rate_limit");
    expect(res.failed.map((f) => [f.login, f.code])).toEqual([
      ["user3", "not_found"],
      ["user7", "rate_limit"],
    ]);
    // user8 shared the wave of user7; nobody after it was asked for.
    expect(res.remaining).toEqual(people(20).slice(8));
    expect(gh.calls).toHaveLength(8);
    expect(entries.user9).toMatchObject({ status: "idle", code: "rate_limit" });
    expect(Object.values(entries).some((e) => e?.status === "syncing")).toBe(false);
  });

  it("queues the limited login but never the deleted account", async () => {
    const { sync, gh, queue } = followSetup();
    gh.answer = refuse;
    await sync.followAll(people(20));
    expect(queue.items()).toEqual(["follow_user user7"]);
  });

  it("queues the 503 of the resumed batch and goes on after it", async () => {
    const { sync, gh, queue } = followSetup();
    gh.answer = refuse;
    const first = await sync.followAll(people(20));
    const second = await sync.followAll(first.remaining);
    expect(second).toMatchObject({ stopped: null, remaining: [] });
    expect(second.failed.map((f) => f.login)).toEqual(["user12"]);
    expect(queue.items()).toEqual(["follow_user user7", "follow_user user12"]);
    expect(gh.calls).toHaveLength(20);
    gh.answer = undefined;
    await queue.drain();
    expect([...gh.following].sort()).toEqual(people(20).filter((p) => p !== "user3").sort());
  });

  it("sends every login once when it is listed in several casings", async () => {
    const { sync, gh } = followSetup();
    const res = await sync.followAll(["A", "a", " a ", "b"]);
    expect(res.total).toBe(2);
    expect(gh.writes()).toEqual(["PUT A", "PUT b"]);
  });

  it("stops at a lost connection and queues what was tried", async () => {
    const { sync, gh, queue } = followSetup();
    gh.answer = () => OFFLINE;
    const res = await sync.followAll(people(6));
    expect(res).toMatchObject({ stopped: "network_error", remaining: people(6).slice(2) });
    expect(queue.items()).toEqual(["follow_user user1", "follow_user user2"]);
  });

  it("runs two batches one after the other without a repeated write", async () => {
    const { sync, gh } = followSetup();
    await Promise.all([sync.followAll(people(4)), sync.followAll(people(4))]);
    expect(gh.writes().sort()).toEqual(people(4).map((p) => `PUT ${p}`));
  });

  it("lets an unfollow during the batch win", async () => {
    const { sync, gh, queue } = followSetup();
    let later: Promise<unknown> | undefined;
    gh.answer = (req) => {
      if (req.method !== "PUT" || !endsWith(req, "user1")) return undefined;
      later = sync.request("user1", "unfollow");
      return response(503);
    };
    await sync.followAll(people(4));
    await later;
    expect(queue.items()).toEqual([]);
    expect(gh.following.has("user1")).toBe(false);
  });

  it("drops an outdated queued unfollow when the person turns out to be followed", async () => {
    const { sync, gh, queue } = followSetup();
    gh.following.add("a");
    gh.answer = () => OFFLINE;
    await sync.request("a", "unfollow");
    gh.answer = undefined;
    expect((await sync.followAll(["a"], { onlyMissing: true })).alreadyFollowing).toEqual(["a"]);
    await queue.drain();
    expect(gh.following.has("a")).toBe(true);
  });

  it("does not trust a following list read for another account", async () => {
    const { sync, gh, ctx, entries } = followSetup();
    gh.following.add("a");
    gh.answer = () => {
      ctx.token = "other";
      return undefined;
    };
    const res = await sync.followAll(["a", "b"], { onlyMissing: true });
    expect(res).toMatchObject({ stopped: "aborted", alreadyFollowing: [] });
    expect(entries.a).toMatchObject({ status: "idle" });
    expect(gh.writes()).toEqual([]);
  });

  it("reports a cancel during the first read as aborted, not as a network error", async () => {
    const abort = new AbortController();
    const http: HttpPort = {
      request: async () => {
        abort.abort();
        throw new Error("aborted");
      },
    };
    expect(await fetchOwnFollowing(http, { token: "t", signal: abort.signal })).toEqual({
      ok: false,
      code: "aborted",
    });
  });
});

describe("answers that arrive after a reset", () => {
  it("neither records nor queues a follow that failed after cancel", async () => {
    const { sync, gh, onEntry, onFailure } = followSetup();
    const slow = gate();
    gh.answer = async () => (await slow.opened, response(503));
    const pending = sync.request("antfu", "follow");
    await vi.waitFor(() => expect(gh.calls).toHaveLength(1));
    sync.cancel();
    onEntry.mockClear();
    slow.open();
    await pending;
    expect(onEntry).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });

  it("stops a batch after cancel and still serves the next click", async () => {
    const { sync, gh } = followSetup();
    const slow = gate();
    gh.answer = async () => (await slow.opened, undefined);
    const batch = sync.followAll(people(10));
    await vi.waitFor(() => expect(gh.calls).toHaveLength(2));
    sync.cancel();
    slow.open();
    expect((await batch).stopped).toBe("aborted");
    expect(gh.calls).toHaveLength(2);
    expect((await sync.request("later", "follow")).ok).toBe(true);
  });

  it("keeps the queue usable after a callback threw", async () => {
    const { sync, onEntry } = followSetup();
    onEntry.mockImplementationOnce(() => undefined).mockImplementationOnce(() => {
      throw new Error("render failed");
    });
    await expect(sync.request("a", "follow")).rejects.toThrow("render failed");
    expect((await sync.request("b", "follow")).ok).toBe(true);
  });
});

describe("invalid input and empty answers", () => {
  it.each(["", "noslash", "a/", "/b", "../b", "a/..", "a/b/c", "a b/c", "a/b c", "a/b\u0000", "a/b?x", "a/b\nc"])(
    "never addresses the repo name %j",
    async (name) => {
      const { sync, gh, queue, status } = starSetup();
      expect(starEndpoint(name)).toBeNull();
      await sync.keep(name);
      expect(status[name]).toBe("invalid_repo");
      expect((await sync.unstarExplicitly(name)).code).toBe("invalid_repo");
      expect(gh.calls).toEqual([]);
      expect(queue.items()).toEqual([]);
    },
  );

  it.each(["", "a/b", "..", "a".repeat(40), "a\u0000b", "a\u0007", "a\nb", "a b", "a%2Fb", "用戶"])(
    "never addresses the username %j",
    async (name) => {
      const { sync, gh, onFailure } = followSetup();
      expect(followEndpoint(name)).toBeNull();
      expect((await sync.request(name, "follow")).code).toBe("invalid_login");
      await sync.followAll([name]);
      expect(gh.calls).toEqual([]);
      expect(onFailure).not.toHaveBeenCalled();
    },
  );

  it("does not let an invalid username stop the batch", async () => {
    const { sync } = followSetup();
    const res = await sync.followAll(["a/b", "good", "x y", "fine"]);
    expect(res).toMatchObject({ synced: ["good", "fine"], stopped: null });
  });

  it.each([
    [500, "network_error"],
    [502, "network_error"],
    [403, "missing_scope"],
    [404, "not_found"],
    [429, "rate_limit"],
  ])("classifies an empty %i", async (status, code) => {
    const http: HttpPort = { request: async () => response(status) };
    expect(await followUserOnGithub(http, "a", { token: "t" })).toMatchObject({ code, status });
  });

  it.each(["", "null", "{}", "<html>"])("survives the following list %j", async (body) => {
    const http: HttpPort = { request: async () => response(200, body) };
    expect(await fetchOwnFollowing(http, { token: "t" })).toEqual({ ok: false, code: "network_error" });
  });
});

/* -------------------------------- Star Lists -------------------------------- */

const collection = (id: string, name: string, repoFullNames: string[]): StarCollection => ({
  id,
  name,
  createdAt: "2026-12-01T00:00:00Z",
  repoFullNames,
});

const graphql = (data: unknown) => response(200, JSON.stringify({ data }));

function renderLists(config: Partial<AppConfig> = {}) {
  const requests: HttpRequest[] = [];
  const onTransientFailure = vi.fn();
  const generation = { current: 0 };
  const signal = new AbortController().signal;
  const port = {
    /** Remote lists as name to members. */
    lists: {} as Record<string, string[]>,
    answer: undefined as ((req: HttpRequest) => Answer | Promise<Answer>) | undefined,
  };
  const http: HttpPort = {
    request: async (req) => {
      requests.push(req);
      const forced = await port.answer?.(req);
      if (forced === OFFLINE) throw new Error("offline");
      if (forced) return forced;
      const body = String(req.body);
      if (body.includes("createUserList")) return graphql({ createUserList: { list: { id: "UL_new" } } });
      if (body.includes("updateUserListsForItem")) {
        const { variables: { input } } = JSON.parse(body) as { variables: { input: { listIds: string[] } } };
        return graphql({ updateUserListsForItem: { lists: input.listIds.map((id) => ({ id })) } });
      }
      if (body.includes("repository(")) return graphql({ r0: { id: "R_0" } });
      const page = { hasNextPage: false, endCursor: null };
      const nodes = Object.entries(port.lists).map(([name, repos]) => ({
        id: `UL_${name}`,
        name,
        description: "",
        isPrivate: true,
        items: { nodes: repos.map((r) => ({ id: `R_${r}`, nameWithOwner: r })), pageInfo: page },
      }));
      return graphql({ viewer: { lists: { nodes, pageInfo: page } } });
    },
  };
  const view = renderHook(() => {
    const [state, setState] = useState<AsterismState>(() => {
      const base = createDemoState();
      return {
        ...base,
        demoSeed: false,
        config: { ...base.config, mode: "live", me: "me", syncListsToGithub: true, ...config },
        starCollections: [collection("c1", "Weekend", ["acme/tool"])],
      } as AsterismState;
    });
    const stateRef = useRef(state);
    stateRef.current = state;
    const manager = useStarManager({
      http,
      storage: { getCache: async () => null, setCache: async () => {} } as unknown as StoragePort,
      stateRef,
      setState,
      generationRef: generation,
      githubToken: "token",
      hasInjectedGithubAuth: false,
      llmClient: { enabled: false } as unknown as LlmClient,
      captureListsWrite: () => ({ accountId: 1, token: "token", signal, grant: "test", session: "test", isCurrent: () => true, http }),
      onListsSyncDeferred: onTransientFailure,
    });
    return { state, setState, manager };
  });
  const lists = () => view.result.current.state.starCollections ?? [];
  const setConfig = (patch: Partial<AppConfig>) =>
    act(() => view.result.current.setState((s) => ({ ...s, config: { ...s.config, ...patch } })));
  const start = (opts?: { mode?: "bidirectional" | "pull_only" }) => {
    let pending!: Promise<GithubListsSyncResult>;
    act(() => {
      pending = view.result.current.manager.syncGithubStarLists(opts);
    });
    return pending;
  };
  const finish = async (pending: Promise<GithubListsSyncResult>) => {
    let result!: GithubListsSyncResult;
    await act(async () => {
      result = await pending;
    });
    return result;
  };
  const writes = () => requests.filter((r) => String(r.body).includes("mutation"));
  return { view, port, requests, writes, lists, setConfig, start, finish, onTransientFailure, generation };
}

describe("Star Lists sync", () => {
  let store: ReturnType<typeof renderLists>;
  let slow: ReturnType<typeof gate>;
  /** Holds every answer back until `slow.open()`. */
  const hold = () => {
    store.port.answer = async () => (await slow.opened, undefined);
  };
  const syncing = () => store.view.result.current.manager.syncingStarLists;

  beforeEach(() => {
    store = renderLists();
    slow = gate();
  });

  it("refuses a second click without a request and lets the first one finish", async () => {
    hold();
    const first = store.start();
    const second = await store.finish(store.start());
    expect(second).toMatchObject({ ok: false, error: { code: "not_supported" } });
    expect(store.requests).toHaveLength(1);
    expect(syncing()).toBe(true);
    slow.open();
    expect((await store.finish(first)).ok).toBe(true);
    expect(syncing()).toBe(false);
    expect((await store.finish(store.start())).ok).toBe(true);
  });

  it("refuses the two-way mode while the switch is off, but not a pull", async () => {
    store.setConfig({ syncListsToGithub: false });
    expect((await store.finish(store.start({ mode: "bidirectional" }))).error?.code).toBe("not_supported");
    expect(store.requests).toEqual([]);
    expect((await store.finish(store.start({ mode: "pull_only" }))).ok).toBe(true);
    expect(store.writes()).toEqual([]);
  });

  it("never pushes demo collections", async () => {
    store.setConfig({ mode: "demo" });
    expect((await store.finish(store.start())).ok).toBe(false);
    expect(store.requests).toEqual([]);
  });

  it("reports a missing scope and does not queue it", async () => {
    store.port.answer = (req) =>
      String(req.body).includes("createUserList")
        ? response(200, JSON.stringify({ data: null, errors: [{ type: "INSUFFICIENT_SCOPES", message: "no" }] }))
        : undefined;
    const result = await store.finish(store.start());
    expect(result).toMatchObject({ ok: false, partial: true, error: { code: "missing_scope" } });
    expect(store.onTransientFailure).not.toHaveBeenCalled();
    expect(syncing()).toBe(false);
  });

  it.each([OFFLINE, response(503), response(429)])("queues a temporary failure once (%j)", async (answer) => {
    store.port.answer = () => answer;
    const before = store.lists();
    expect((await store.finish(store.start())).ok).toBe(false);
    expect(store.onTransientFailure).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 1 }),
      [expect.objectContaining({ id: "c1", name: "Weekend" })],
    );
    expect(store.lists()).toBe(before);
  });

  it("releases the lock after an unexpected exception", async () => {
    act(() =>
      store.view.result.current.setState((s) => ({ ...s, starCollections: [null as unknown as StarCollection] })),
    );
    const pending = store.start();
    await act(async () => {
      await expect(pending).rejects.toThrow();
    });
    expect(syncing()).toBe(false);
    act(() => store.view.result.current.setState((s) => ({ ...s, starCollections: [] })));
    expect((await store.finish(store.start())).ok).toBe(true);
  });

  it("stops writing once the switch goes off halfway", async () => {
    hold();
    const pending = store.start();
    store.setConfig({ syncListsToGithub: false });
    slow.open();
    expect(await store.finish(pending)).toMatchObject({ ok: false, cancelled: true });
    expect(store.writes()).toEqual([]);
    expect(store.onTransientFailure).not.toHaveBeenCalled();
    expect(syncing()).toBe(false);
  });

  it("keeps the edits made while it ran", async () => {
    store.port.lists = { Weekend: ["acme/remote"], Imported: ["acme/other"] };
    hold();
    const pending = store.start();
    act(() => {
      const { manager } = store.view.result.current;
      manager.createStarCollection("Fresh", { repoFullNames: ["acme/new"] });
      manager.renameStarCollection("c1", "Sunday");
      manager.toggleRepoCollection("c1", "acme/tool");
    });
    slow.open();
    await store.finish(pending);
    expect(store.lists().map((c) => [c.name, c.repoFullNames])).toEqual([
      ["Sunday", ["acme/remote"]],
      ["Fresh", ["acme/new"]],
      ["Imported", ["acme/other"]],
    ]);
  });

  it("does not bring back a collection deleted while it ran", async () => {
    store.port.lists = { Weekend: ["acme/remote"] };
    hold();
    const pending = store.start();
    act(() => store.view.result.current.manager.deleteStarCollection("c1"));
    slow.open();
    await store.finish(pending);
    expect(store.lists()).toEqual([]);
  });

  it("merges an imported list into a collection of the same name created while it ran", async () => {
    store.port.lists = { Tools: ["acme/remote"] };
    hold();
    const pending = store.start();
    act(() => void store.view.result.current.manager.createStarCollection("tools", { repoFullNames: ["acme/own"] }));
    slow.open();
    await store.finish(pending);
    expect(store.lists().map((c) => [c.name, c.repoFullNames])).toEqual([
      ["Weekend", ["acme/tool"]],
      ["tools", ["acme/own", "acme/remote"]],
    ]);
  });

  it.each([undefined, OFFLINE])("discards a result for replaced data (%s)", async (answer) => {
    store.port.lists = { Imported: ["acme/other"] };
    store.port.answer = async () => (await slow.opened, answer);
    const pending = store.start();
    const replaced = [collection("x", "Other account", [])];
    act(() => {
      store.generation.current += 1;
      store.view.result.current.setState((s) => ({ ...s, starCollections: replaced }));
    });
    slow.open();
    expect(await store.finish(pending)).toMatchObject({ ok: false, cancelled: true, mergedCollections: replaced });
    expect(store.lists()).toBe(replaced);
    expect(store.writes()).toEqual([]);
    expect(store.onTransientFailure).not.toHaveBeenCalled();
  });

  it("survives an answer after unmounting", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      hold();
      const pending = store.start();
      const before = store.view.result.current;
      store.view.unmount();
      slow.open();
      await expect(pending).resolves.toMatchObject({ ok: true });
      expect(store.view.result.current).toBe(before);
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});

describe("failed Gist updates", () => {
  it.each([
    [true, false],
    [true, true],
    [false, false],
  ])("never enqueues an unbound write (linked: %s, reset: %s)", async (linked, reset) => {
    const store = renderLists(linked ? { gistSync: { gistId: "abc123def456" } } : {});
    const slow = gate();
    store.port.answer = async () => (await slow.opened, OFFLINE);
    let pending!: Promise<unknown>;
    act(() => {
      pending = store.view.result.current.manager.pushGistSync();
    });
    if (reset) store.generation.current += 1;
    slow.open();
    await act(async () => void (await pending));
    expect(store.onTransientFailure).not.toHaveBeenCalled();
    expect(store.view.result.current.manager.gistSyncing).toBeNull();
  });
});
