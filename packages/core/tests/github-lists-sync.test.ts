import { describe, expect, it } from "vitest";
import {
  computeStarListsMergePlan,
  fetchGithubStarLists,
  normalizeStarListName,
  syncStarListsBidirectional,
  type GithubStarList,
} from "../src/githubListsSync.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { StarCollection } from "../src/smartLists.ts";

const now = new Date("2026-12-22T00:00:00.000Z");
const TOKEN = "test-token";

function col(id: string, name: string, repos: string[] = [], over: Partial<StarCollection> = {}) {
  return { id, name, createdAt: "2026-01-01T00:00:00.000Z", repoFullNames: repos, ...over };
}

const nodeId = (repo: string) => `R_${repo.toLowerCase()}`;

function remote(id: string, name: string, repos: string[] = []): GithubStarList {
  return {
    id,
    name,
    description: "",
    isPrivate: false,
    repoFullNames: repos,
    repoNodeIds: Object.fromEntries(repos.map((repo) => [repo, nodeId(repo)])),
  };
}

type Kind = "lists" | "items" | "resolve" | "create" | "update";
interface Call {
  kind: Kind;
  query: string;
  variables: Record<string, any>;
  req: HttpRequest;
}
type Reply = { status?: number; headers?: Record<string, string>; body: unknown };

const gqlError = (type: string, message = type, path?: string[]) => ({
  body: { data: null, errors: [{ type, message, path }] },
});

/** In-memory GitHub with the real overwrite semantics of `updateUserListsForItem`. */
function fakeGithub(
  seed: GithubStarList[],
  opts: {
    listPage?: number;
    itemPage?: number;
    /** Old repo name -> node id, as GitHub resolves renamed repositories. */
    aliases?: Record<string, string>;
    missing?: string[];
    /** Overrides the answer when it returns something. */
    intercept?: (call: Call, nth: number) => Reply | undefined | Promise<Reply | undefined>;
  } = {},
) {
  const lists = seed.map((list) => ({
    ...list,
    items: new Map(list.repoFullNames.map((r) => [list.repoNodeIds?.[r] ?? nodeId(r), r])),
  }));
  const calls: Call[] = [];
  const stats = { active: 0, maxActive: 0 };
  const listPage = opts.listPage ?? 32;
  const itemPage = opts.itemPage ?? 100;

  const paginate = <T,>(all: T[], after: string | null, size: number) => {
    const start = after ? Number(after) : 0;
    const end = start + size;
    return {
      totalCount: all.length,
      nodes: all.slice(start, end),
      pageInfo: { hasNextPage: end < all.length, endCursor: String(end) },
    };
  };
  const items = (list: (typeof lists)[number], after: string | null) =>
    paginate(
      [...list.items].map(([id, nameWithOwner]) => ({ id, nameWithOwner })),
      after,
      itemPage,
    );

  const answer = ({ kind, variables }: Call): unknown => {
    if (kind === "lists") {
      const nodes = lists.map((list) => ({
        id: list.id,
        name: list.name,
        description: list.description,
        isPrivate: list.isPrivate,
        items: items(list, null),
      }));
      return { data: { viewer: { lists: paginate(nodes, variables.after, listPage) } } };
    }
    if (kind === "items") {
      const list = lists.find((l) => l.id === variables.id)!;
      return { data: { node: { items: items(list, variables.after) } } };
    }
    if (kind === "resolve") {
      const data: Record<string, unknown> = {};
      const errors: unknown[] = [];
      for (let i = 0; variables[`o${i}`]; i++) {
        const name = `${variables[`o${i}`]}/${variables[`n${i}`]}`;
        if (opts.missing?.includes(name)) {
          data[`r${i}`] = null;
          errors.push({ type: "NOT_FOUND", path: [`r${i}`], message: "Could not resolve" });
        } else data[`r${i}`] = { id: opts.aliases?.[name] ?? nodeId(name) };
      }
      return errors.length > 0 ? { data, errors } : { data };
    }
    if (kind === "create") {
      const list = { ...remote(`NEW_${lists.length}`, variables.input.name), items: new Map() };
      list.isPrivate = variables.input.isPrivate;
      lists.push(list);
      return { data: { createUserList: { list: { id: list.id } } } };
    }
    const { itemId, listIds } = variables.input as { itemId: string; listIds: string[] };
    for (const list of lists) {
      if (listIds.includes(list.id)) list.items.set(itemId, list.items.get(itemId) ?? itemId.slice(2));
      else list.items.delete(itemId);
    }
    return { data: { updateUserListsForItem: { lists: listIds.map((id) => ({ id })) } } };
  };

  const http: HttpPort = {
    async request(req): Promise<HttpResponse> {
      const { query, variables } = JSON.parse(req.body ?? "{}");
      const kind: Kind = query.includes("createUserList(")
        ? "create"
        : query.includes("updateUserListsForItem(")
          ? "update"
          : query.includes("viewer")
            ? "lists"
            : query.includes("node(id")
              ? "items"
              : "resolve";
      const call = { kind, query, variables, req };
      calls.push(call);
      stats.active++;
      stats.maxActive = Math.max(stats.maxActive, stats.active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const nth = calls.filter((c) => c.kind === kind).length;
        const custom = await opts.intercept?.(call, nth);
        const reply = custom ?? { body: answer(call) };
        return {
          status: reply.status ?? 200,
          headers: reply.headers ?? {},
          text: typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body),
        };
      } finally {
        stats.active--;
      }
    },
  };
  return {
    http,
    calls,
    stats,
    of: (kind: Kind) => calls.filter((c) => c.kind === kind),
    writes: () => calls.filter((c) => c.kind === "create" || c.kind === "update"),
    members: (id: string) => [...lists.find((l) => l.id === id)!.items.keys()].sort(),
    lists,
  };
}

const names = (n: number, prefix = "r") => Array.from({ length: n }, (_, i) => `o/${prefix}${i}`);
const codes = (warnings: Array<{ code: string }>) => warnings.map((w) => w.code);

describe("fetchGithubStarLists", () => {
  it("maps lists, members and node ids", async () => {
    const gh = fakeGithub([{ ...remote("A", "AI", ["o/x"]), description: "d", isPrivate: true }]);
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res).toEqual({
      ok: true,
      complete: true,
      cancelled: false,
      warnings: [],
      lists: [
        {
          id: "A",
          name: "AI",
          description: "d",
          isPrivate: true,
          repoFullNames: ["o/x"],
          repoNodeIds: { "o/x": "R_o/x" },
        },
      ],
    });
    expect(gh.calls[0].req).toMatchObject({
      url: "https://api.github.com/graphql",
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
  });

  it("follows the cursor of the lists", async () => {
    const gh = fakeGithub(names(5).map((n, i) => remote(`L${i}`, n)), { listPage: 2 });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res.lists.map((l) => l.id)).toEqual(["L0", "L1", "L2", "L3", "L4"]);
    expect(gh.of("lists").map((c) => c.variables.after)).toEqual([null, "2", "4"]);
    expect(res.ok).toBe(true);
  });

  it("follows the cursor of every list's members", async () => {
    const gh = fakeGithub([remote("A", "a", names(5)), remote("B", "b", names(3, "q"))], {
      itemPage: 2,
    });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res.lists.map((l) => l.repoFullNames)).toEqual([names(5), names(3, "q")]);
    expect(gh.of("items").map((c) => [c.variables.id, c.variables.after])).toEqual([
      ["A", "2"],
      ["A", "4"],
      ["B", "2"],
    ]);
  });

  it("stops at the page cap of the lists and reports missing data", async () => {
    const gh = fakeGithub(names(5).map((n, i) => remote(`L${i}`, n)), { listPage: 1 });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN, maxListPages: 2 });
    expect(res.lists).toHaveLength(2);
    expect(res).toMatchObject({ ok: false, complete: false });
    expect(codes(res.warnings)).toEqual(["incomplete_remote"]);
  });

  it("stops at the page cap of the members and reports missing data", async () => {
    const gh = fakeGithub([remote("A", "a", names(9))], { itemPage: 2 });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN, maxItemPages: 3 });
    expect(res.lists[0].repoFullNames).toHaveLength(6);
    expect(res.complete).toBe(false);
    expect(res.warnings[0]).toMatchObject({ code: "incomplete_remote", list: "a" });
  });

  it("does not loop on a repeated cursor", async () => {
    const lists = { nodes: [], pageInfo: { hasNextPage: true, endCursor: "same" } };
    const gh = fakeGithub([], { intercept: () => ({ body: { data: { viewer: { lists } } } }) });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(gh.calls).toHaveLength(2);
    expect(res.complete).toBe(false);
  });

  it("requires a token and sends nothing without one", async () => {
    const gh = fakeGithub([]);
    const res = await fetchGithubStarLists(gh.http);
    expect(res.error?.code).toBe("unauthorized");
    expect(gh.calls).toHaveLength(0);
  });

  it("supports a token injected by the port", async () => {
    const gh = fakeGithub([remote("A", "a")]);
    const res = await fetchGithubStarLists(gh.http, { authenticated: true });
    expect(res.ok).toBe(true);
    expect(gh.calls[0].req.headers).not.toHaveProperty("Authorization");
  });

  it.each<[string, Reply, string]>([
    ["HTTP 401", { status: 401, body: { message: "Bad credentials" } }, "unauthorized"],
    ["HTTP 403", { status: 403, body: { message: "Resource not accessible" } }, "missing_scope"],
    ["HTTP 429", { status: 429, body: {} }, "rate_limit"],
    [
      "HTTP 403 without budget",
      { status: 403, headers: { "x-ratelimit-remaining": "0" }, body: {} },
      "rate_limit",
    ],
    ["HTTP 404", { status: 404, body: {} }, "not_supported"],
    ["HTTP 502", { status: 502, body: "<html>" }, "network_error"],
    ["FORBIDDEN", gqlError("FORBIDDEN"), "missing_scope"],
    ["INSUFFICIENT_SCOPES", gqlError("INSUFFICIENT_SCOPES"), "missing_scope"],
    [
      "a scope message",
      gqlError("", "Your token has not been granted the required scopes to execute this query."),
      "missing_scope",
    ],
    [
      "a fine-grained token refusal",
      gqlError("", "Resource not accessible by personal access token"),
      "missing_scope",
    ],
    ["RATE_LIMITED", gqlError("RATE_LIMITED"), "rate_limit"],
    ["an unknown field", gqlError("", "Field 'lists' doesn't exist on type 'User'"), "not_supported"],
    ["any other error", gqlError("INTERNAL", "Something broke"), "graphql_error"],
    ["invalid JSON", { body: "{" }, "graphql_error"],
    ["a JSON array", { body: [] }, "graphql_error"],
    ["null data", { body: { data: null } }, "graphql_error"],
    ["a null viewer", { body: { data: { viewer: null } } }, "graphql_error"],
    ["non-array nodes", { body: { data: { viewer: { lists: { nodes: 1 } } } } }, "graphql_error"],
  ])("maps %s to a typed error", async (_label, reply, code) => {
    const gh = fakeGithub([], { intercept: () => reply });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res.error?.code).toBe(code);
    expect(res).toMatchObject({ ok: false, complete: false, lists: [] });
  });

  it("maps a rejected request to network_error", async () => {
    const http: HttpPort = { request: () => Promise.reject(new Error("offline")) };
    const res = await fetchGithubStarLists(http, { token: TOKEN });
    expect(res.error?.code).toBe("network_error");
  });

  it("keeps the pages read before a failure", async () => {
    const gh = fakeGithub([remote("A", "a", ["o/x"]), remote("B", "b")], {
      listPage: 1,
      intercept: (_call, nth) => (nth === 2 ? gqlError("RATE_LIMITED") : undefined),
    });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res.lists.map((l) => l.id)).toEqual(["A"]);
    expect(res).toMatchObject({ complete: false, error: { code: "rate_limit" } });
  });

  it("skips malformed nodes, keeps the readable ones and flags the gap", async () => {
    const pageInfo = { hasNextPage: false, endCursor: null };
    const nodes = [
      null,
      { id: "X" },
      {
        id: "A",
        name: "a",
        items: {
          nodes: [null, {}, { id: 1, nameWithOwner: "bad" }, { id: "R", nameWithOwner: "o/x" }],
          pageInfo,
        },
      },
      { id: "B", name: "b", items: null },
    ];
    const gh = fakeGithub([], {
      intercept: () => ({ body: { data: { viewer: { lists: { nodes, pageInfo } } } } }),
    });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN });
    expect(res.lists.map((l) => [l.id, l.repoFullNames])).toEqual([
      ["A", ["o/x"]],
      ["B", []],
    ]);
    expect(res).toMatchObject({ ok: false, complete: false });
    expect(res.error).toBeUndefined();
  });

  it("flags a list that hides members behind totalCount", async () => {
    const pageInfo = { hasNextPage: false };
    const list = { id: "A", name: "a", items: { totalCount: 2, nodes: [], pageInfo } };
    const gh = fakeGithub([], {
      intercept: () => ({ body: { data: { viewer: { lists: { nodes: [list], pageInfo } } } } }),
    });
    expect((await fetchGithubStarLists(gh.http, { token: TOKEN })).complete).toBe(false);
  });

  it("sends nothing when already aborted", async () => {
    const gh = fakeGithub([]);
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN, signal: AbortSignal.abort() });
    expect(res).toMatchObject({ ok: false, cancelled: true, complete: false });
    expect(res.error).toBeUndefined();
    expect(gh.calls).toHaveLength(0);
  });

  it("stops between pages when aborted and passes the signal on", async () => {
    const controller = new AbortController();
    const gh = fakeGithub([remote("A", "a"), remote("B", "b")], {
      listPage: 1,
      intercept: () => void controller.abort(),
    });
    const res = await fetchGithubStarLists(gh.http, { token: TOKEN, signal: controller.signal });
    expect(res.cancelled).toBe(true);
    expect(res.lists).toHaveLength(1);
    expect(gh.calls).toHaveLength(1);
    expect(gh.calls[0].req.signal).toBe(controller.signal);
  });
});

describe("computeStarListsMergePlan", () => {
  it("normalizes case, whitespace and Unicode composition", () => {
    expect(normalizeStarListName("  Agent \t Tools ")).toBe("agent tools");
    expect(normalizeStarListName("Cafe\u0301")).toBe(normalizeStarListName("CAF\u00c9"));
  });

  it("pairs by name ignoring case and keeps the local identity", () => {
    const local = col("c1", "Agent Tools", ["o/local"], { icon: "robot", color: "red" });
    const plan = computeStarListsMergePlan([local], [remote("A", "agent  tools", ["o/far"])], { now });
    expect(plan.mergedCollections).toEqual([
      { ...local, repoFullNames: ["o/local", "o/far"], updatedAt: now.toISOString() },
    ]);
    expect(plan.listsToCreateOnGithub).toEqual([]);
    expect(plan.repoListAssignmentsToPush).toEqual([
      { repoFullName: "o/local", listIds: ["A"], newListKeys: [] },
    ]);
  });

  it("does nothing when both sides agree, ignoring repo casing", () => {
    const local = col("c1", "AI", ["O/X"]);
    const plan = computeStarListsMergePlan([local], [remote("A", "ai", ["o/x"])], { now });
    expect(plan.mergedCollections[0]).toBe(local);
    expect(plan.repoListAssignmentsToPush).toEqual([]);
    expect(plan.summary).toEqual({
      importedLists: 0,
      createdRemoteLists: 0,
      updatedRepos: 0,
      totalLists: 1,
    });
  });

  it("imports remote lists with a stable id", () => {
    const plan = computeStarListsMergePlan([], [remote("A", "AI", ["o/x"])], { now });
    expect(plan.mergedCollections).toEqual([
      {
        id: "gh-A",
        name: "AI",
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        repoFullNames: ["o/x"],
      },
    ]);
    expect(plan.summary).toMatchObject({ importedLists: 1, totalLists: 1 });
  });

  it("avoids an id clash when an imported collection was renamed locally", () => {
    const plan = computeStarListsMergePlan([col("gh-A", "Renamed")], [remote("A", "AI")], { now });
    expect(plan.mergedCollections.map((c) => c.id)).toEqual(["gh-A", "gh-A-2"]);
  });

  it("keeps every other membership in the complete listIds of a repo", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "Two", ["o/x"])],
      [remote("A", "One", ["o/x"]), remote("B", "Two"), remote("C", "Three", ["O/X"])],
      { now },
    );
    expect(plan.repoListAssignmentsToPush).toEqual([
      { repoFullName: "o/x", repoNodeId: "R_o/x", listIds: ["A", "C", "B"], newListKeys: [] },
    ]);
  });

  it("preserves the membership in a remote list without a name", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "Two", ["o/x"])],
      [remote("A", " ", ["o/x"]), remote("B", "Two")],
      { now },
    );
    expect(plan.repoListAssignmentsToPush[0].listIds).toEqual(["A", "B"]);
    expect(plan.mergedCollections).toHaveLength(1);
    expect(codes(plan.warnings)).toEqual(["empty_name"]);
  });

  it("groups several new lists of one repo into one assignment", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "One", ["o/x"]), col("c2", "Two", ["O/x"])],
      [remote("A", "Old", ["o/x"])],
      { now },
    );
    expect(plan.listsToCreateOnGithub.map((l) => l.name)).toEqual(["One", "Two"]);
    expect(plan.repoListAssignmentsToPush).toHaveLength(1);
    expect(plan.repoListAssignmentsToPush[0]).toMatchObject({
      listIds: ["A"],
      newListKeys: ["one", "two"],
    });
  });

  it("creates a list once for local collections sharing a name", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "AI", ["o/x"]), col("c2", "ai", ["o/y"])],
      [],
      { now },
    );
    expect(plan.listsToCreateOnGithub).toEqual([
      { name: "AI", key: "ai", repoFullNames: ["o/x", "o/y"] },
    ]);
    expect(plan.mergedCollections.map((c) => c.id)).toEqual(["c1", "c2"]);
  });

  it("does not push a repo already in one of several same-named remote lists", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "AI", ["o/x"])],
      [remote("A", "AI"), remote("B", "ai", ["o/x"])],
      { now },
    );
    expect(plan.repoListAssignmentsToPush).toEqual([]);
  });

  it("skips unusable lists and repos with a warning but keeps them locally", () => {
    const locals = [
      col("c1", "  ", ["o/x"]),
      col("c2", "n".repeat(33), ["o/x"]),
      col("c3", "Fits", ["not a repo"]),
      col("c4", "No room", ["o/x"]),
    ];
    const plan = computeStarListsMergePlan(locals, [remote("A", "Fits")], { now, maxLists: 1 });
    expect(codes(plan.warnings)).toEqual([
      "empty_name",
      "name_too_long",
      "invalid_repo",
      "too_many_lists",
    ]);
    expect(plan.mergedCollections).toEqual(locals);
    expect(plan.listsToCreateOnGithub).toEqual([]);
    expect(plan.repoListAssignmentsToPush).toEqual([]);
  });

  it("does not overfill a list", () => {
    const plan = computeStarListsMergePlan(
      [col("c1", "Full", ["o/b", "o/c"]), col("c2", "New", ["o/b", "o/c", "o/d"])],
      [remote("A", "Full", ["o/a"])],
      { now, maxReposPerList: 2 },
    );
    expect(codes(plan.warnings)).toEqual(["list_full", "list_full"]);
    expect(plan.repoListAssignmentsToPush).toEqual([]);
    expect(plan.listsToCreateOnGithub).toEqual([]);
  });

  it("does not mutate its inputs", () => {
    const locals = [col("c1", "AI", ["o/x"])];
    const remotes = [remote("A", "ai", ["o/y"])];
    const before = structuredClone({ locals, remotes });
    computeStarListsMergePlan(locals, remotes, { now });
    expect({ locals, remotes }).toEqual(before);
  });
});

describe("syncStarListsBidirectional", () => {
  const opts = { token: TOKEN, now };

  it("never drops a repo from its other remote lists", async () => {
    const gh = fakeGithub([
      remote("A", "One", ["o/x", "o/other"]),
      remote("B", "Two"),
      remote("C", "Three", ["o/x"]),
    ]);
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "two", ["o/x"])], opts);
    expect(res).toMatchObject({ ok: true, partial: false, summary: { updatedRepos: 1 } });
    expect(gh.members("A")).toEqual(["R_o/other", "R_o/x"]);
    expect(gh.members("B")).toEqual(["R_o/x"]);
    expect(gh.members("C")).toEqual(["R_o/x"]);
    expect(gh.of("resolve")).toHaveLength(0);
  });

  it("never drops memberships of a repo that was renamed on GitHub", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/new"]), remote("B", "Two")], {
      aliases: { "o/old": nodeId("o/new") },
    });
    await syncStarListsBidirectional(gh.http, [col("c1", "Two", ["o/old"])], opts);
    expect(gh.of("update")[0].variables.input).toEqual({
      itemId: nodeId("o/new"),
      listIds: ["A", "B"],
    });
    expect(gh.members("A")).toEqual([nodeId("o/new")]);
  });

  it("merges the old and the new name of a repo into one write", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/new"]), remote("B", "Two"), remote("C", "3")], {
      aliases: { "o/old": nodeId("o/new") },
    });
    await syncStarListsBidirectional(
      gh.http,
      [col("c1", "Two", ["o/old"]), col("c2", "3", ["o/new"])],
      opts,
    );
    expect(gh.of("update")).toHaveLength(1);
    expect([...gh.of("update")[0].variables.input.listIds].sort()).toEqual(["A", "B", "C"]);
  });

  it("creates missing lists privately and fills them", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/x"])]);
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "New", ["o/x", "o/y"])], opts);
    expect(gh.of("create").map((c) => c.variables.input)).toEqual([{ name: "New", isPrivate: true }]);
    expect(gh.members("NEW_1")).toEqual(["R_o/x", "R_o/y"]);
    expect(gh.members("A")).toEqual(["R_o/x"]);
    expect(res.summary).toEqual({
      importedLists: 1,
      createdRemoteLists: 1,
      updatedRepos: 2,
      totalLists: 2,
    });
  });

  it("creates public lists only on request", async () => {
    const gh = fakeGithub([]);
    await syncStarListsBidirectional(gh.http, [col("c1", "New")], { ...opts, newListsPrivate: false });
    expect(gh.of("create")[0].variables.input.isPrivate).toBe(false);
  });

  it("is idempotent", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/x"])]);
    const first = await syncStarListsBidirectional(gh.http, [col("c1", "New", ["o/x"])], opts);
    const writes = gh.writes().length;
    const second = await syncStarListsBidirectional(gh.http, first.mergedCollections, opts);
    expect(gh.writes()).toHaveLength(writes);
    expect(second.mergedCollections).toEqual(first.mergedCollections);
  });

  it("never writes in pull_only mode", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/x"])]);
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "New", ["o/y"])], {
      ...opts,
      mode: "pull_only",
    });
    expect(gh.calls.map((c) => c.kind)).toEqual(["lists"]);
    expect(res).toMatchObject({ ok: true, partial: false });
    expect(res.summary).toMatchObject({ importedLists: 1, createdRemoteLists: 0, updatedRepos: 0 });
    expect(res.plan.listsToCreateOnGithub).toHaveLength(1);
  });

  it("writes nothing when the remote lists were only partly read", async () => {
    const gh = fakeGithub([remote("A", "One", names(5)), remote("B", "Two")], { itemPage: 2 });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "Two", ["o/r4"])], {
      ...opts,
      maxItemPages: 1,
    });
    expect(gh.writes()).toHaveLength(0);
    expect(res).toMatchObject({ ok: false, partial: true });
    expect(res.mergedCollections[1].repoFullNames).toEqual(["o/r0", "o/r1"]);
    expect(codes(res.warnings)).toContain("incomplete_remote");
  });

  it("returns the local collections untouched when the pull fails", async () => {
    const gh = fakeGithub([], { intercept: () => gqlError("INSUFFICIENT_SCOPES") });
    const locals = [col("c1", "AI", ["o/x"])];
    const res = await syncStarListsBidirectional(gh.http, locals, opts);
    expect(res).toMatchObject({ ok: false, partial: true, error: { code: "missing_scope" } });
    expect(res.mergedCollections).toEqual(locals);
    expect(gh.calls).toHaveLength(1);
  });

  it("resolves node ids 40 per query, passing names as variables", async () => {
    const gh = fakeGithub([remote("A", "AI")]);
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "AI", names(85))], opts);
    expect(gh.of("resolve").map((c) => Object.keys(c.variables).length / 2)).toEqual([40, 40, 5]);
    expect(gh.of("resolve")[0].variables).toMatchObject({ o0: "o", n0: "r0" });
    expect(res.summary.updatedRepos).toBe(85);
    expect(gh.members("A")).toHaveLength(85);
  });

  it("keeps at most two updates in flight", async () => {
    const gh = fakeGithub([remote("A", "AI")]);
    await syncStarListsBidirectional(gh.http, [col("c1", "AI", names(12))], opts);
    expect(gh.stats.maxActive).toBe(2);
  });

  it("skips repos GitHub cannot find and pushes the others", async () => {
    const gh = fakeGithub([remote("A", "AI")], { missing: ["o/gone"] });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "AI", ["o/gone", "o/x"])], opts);
    expect(gh.members("A")).toEqual(["R_o/x"]);
    expect(res).toMatchObject({ ok: true, partial: true });
    expect(res.warnings).toMatchObject([{ code: "repo_unresolved", repo: "o/gone" }]);
  });

  it.each(["create", "resolve", "update"] as const)(
    "stops at once when %s is rate limited",
    async (kind) => {
      const gh = fakeGithub([remote("A", "Far", ["o/far"])], {
        intercept: (call) => (call.kind === kind ? gqlError("RATE_LIMITED") : undefined),
      });
      const locals = [col("c1", "New", names(10)), col("c2", "New 2")];
      const res = await syncStarListsBidirectional(gh.http, locals, opts);
      expect(res).toMatchObject({ ok: false, partial: true, error: { code: "rate_limit" } });
      expect(res.mergedCollections.map((c) => c.name)).toEqual(["New", "New 2", "Far"]);
      expect(gh.calls.at(-1)?.kind).toBe(kind);
      // The second worker may already have sent its request.
      expect(gh.of(kind).length).toBeLessThanOrEqual(kind === "update" ? 2 : 1);
    },
  );

  it.each(["create", "update"] as const)("stops at once when %s lacks the scope", async (kind) => {
    const gh = fakeGithub([remote("A", "Far", ["o/far"])], {
      intercept: (call) => (call.kind === kind ? gqlError("INSUFFICIENT_SCOPES") : undefined),
    });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "New", names(10))], opts);
    expect(res).toMatchObject({ ok: false, partial: true, error: { code: "missing_scope" } });
    expect(res.mergedCollections).toHaveLength(2);
    expect(res.summary.createdRemoteLists).toBe(kind === "create" ? 0 : 1);
    expect(gh.of("update").length).toBeLessThanOrEqual(kind === "create" ? 0 : 2);
  });

  it("counts the updates done before a failure", async () => {
    const gh = fakeGithub([remote("A", "AI")], {
      intercept: (call, nth) =>
        call.kind === "update" && nth > 4 ? gqlError("RATE_LIMITED") : undefined,
    });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "AI", names(20))], opts);
    expect(res.summary.updatedRepos).toBe(gh.members("A").length);
    expect(res.summary.updatedRepos).toBeGreaterThan(0);
    expect(gh.of("update").length).toBeLessThan(20);
  });

  it("continues after a list is refused and never writes an empty listIds", async () => {
    const gh = fakeGithub([], {
      intercept: (call) =>
        call.kind === "create" && call.variables.input.name === "Bad"
          ? gqlError("UNPROCESSABLE", "Name is invalid")
          : undefined,
    });
    const res = await syncStarListsBidirectional(
      gh.http,
      [col("c1", "Bad", ["o/only-bad", "o/both"]), col("c2", "Good", ["o/both"])],
      opts,
    );
    expect(res).toMatchObject({ ok: true, partial: true });
    expect(res.warnings).toMatchObject([{ code: "create_failed", list: "Bad" }]);
    expect(gh.of("update").map((c) => c.variables.input)).toEqual([
      { itemId: "R_o/both", listIds: ["NEW_0"] },
    ]);
  });

  it("continues after one repo is refused", async () => {
    const gh = fakeGithub([remote("A", "AI")], {
      intercept: (call) =>
        call.variables.input?.itemId === "R_o/r1" ? gqlError("UNPROCESSABLE") : undefined,
    });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "AI", names(4))], opts);
    expect(res.summary.updatedRepos).toBe(3);
    expect(res.warnings).toMatchObject([{ code: "update_failed", repo: "o/r1" }]);
  });

  it.each(["create", "update"] as const)("stops after a malformed %s receipt without counting it as done", async (kind) => {
    const gh = fakeGithub([remote("A", "AI")], {
      intercept: (call) =>
        call.kind !== kind ? undefined
          : kind === "create"
          ? { body: { data: { createUserList: { list: null } } } }
          : { body: { data: { updateUserListsForItem: null } } },
    });
    const locals = kind === "create" ? [col("c1", "AI", ["o/x"]), col("c2", "New"), col("c3", "Later")]
      : [col("c1", "AI", ["o/x"])];
    const res = await syncStarListsBidirectional(gh.http, locals, opts);
    expect(res.summary).toMatchObject({ createdRemoteLists: 0, updatedRepos: 0 });
    expect(res).toMatchObject({ ok: false, partial: true, error: { code: "network_error" } });
    expect(gh.of(kind)).toHaveLength(1);
    if (kind === "create") expect(gh.of("update")).toHaveLength(0);
  });

  it("stops pushing when aborted and keeps the merged result", async () => {
    const controller = new AbortController();
    const gh = fakeGithub([remote("A", "Far", ["o/far"])], {
      intercept: (call) => void (call.kind === "create" && controller.abort()),
    });
    const res = await syncStarListsBidirectional(gh.http, [col("c1", "New", ["o/x"])], {
      ...opts,
      signal: controller.signal,
    });
    expect(res).toMatchObject({ ok: false, partial: true, cancelled: true });
    expect(res.error).toBeUndefined();
    expect(res.mergedCollections).toHaveLength(2);
    expect(gh.of("update")).toHaveLength(0);
  });

  it("never sends a delete or rename mutation", async () => {
    const gh = fakeGithub([remote("A", "One", ["o/x"]), remote("B", "Two")]);
    await syncStarListsBidirectional(gh.http, [col("c1", "New", ["o/x"])], opts);
    expect(gh.calls.some((c) => /deleteUserList|updateUserList\(/.test(c.query))).toBe(false);
  });
});
