import { describe, expect, it } from "vitest";
import type { AsterismState, Decision, Repo, StarEvent } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  BUILTIN_SMART_LISTS,
  countSmartLists,
} from "@asterism/core";
import {
  buildUnifiedStarLibrary,
  bulkAssignCollection,
  createCollection,
  deleteCollection,
  getRepoUsageStatus,
  renameCollection,
  setRepoUsageStatus,
  toggleRepoInCollection,
  type RepoUsageStatus,
  type StarCollection,
  type UnifiedStarLibraryState,
} from "../src/store/starCollections";
import { applyDecision, applyDecisionNote, applyUndoDecision } from "../src/store/stateTransitions";

const AT = "2026-01-01T00:00:00Z";

/** Freezes the fixture so that any in-place mutation throws. */
function collections(...entries: Array<[id: string, name: string, repos?: string[]]>): StarCollection[] {
  const list = entries.map(([id, name, repos = []]) =>
    Object.freeze({ id, name, createdAt: AT, repoFullNames: Object.freeze(repos) as string[] }),
  );
  return Object.freeze(list) as StarCollection[];
}

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "desc",
    language: "Rust",
    stars: 10,
    topics: ["cli"],
    createdAt: AT,
    pushedAt: AT,
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function star(login: string, name: string, starredAt = AT): StarEvent {
  return { login, repo: name, starredAt, starsWhenSeen: null };
}

function decide(name: string, decision: Decision["decision"], extra: Partial<Decision> = {}): Decision {
  return { repo: name, decision, decidedAt: AT, ...extra };
}

function library(overrides: Partial<UnifiedStarLibraryState>): UnifiedStarLibraryState {
  return { config: { me: "me" }, repos: {}, events: [], decisions: {}, ...overrides };
}

describe("collection CRUD", () => {
  it("creates a collection with a cleaned name and deduplicated repos", () => {
    const next = createCollection(collections(), {
      id: "c1",
      name: "  AI   agents ",
      icon: "robot",
      color: "#fff",
      createdAt: AT,
      repoFullNames: ["Acme/Tool", "acme/tool", " acme/other ", "broken"],
    });
    expect(next).toEqual([
      {
        id: "c1",
        name: "AI agents",
        icon: "robot",
        color: "#fff",
        createdAt: AT,
        repoFullNames: ["Acme/Tool", "acme/other"],
      },
    ]);
  });

  it("generates distinct ids and a valid creation date", () => {
    const next = createCollection(createCollection([], { name: "A" }), { name: "B" });
    expect(next).toHaveLength(2);
    expect(next[0].id).not.toBe(next[1].id);
    expect(Number.isNaN(Date.parse(next[0].createdAt))).toBe(false);
  });

  it("rejects blank names, duplicate names and duplicate ids", () => {
    const base = collections(["c1", "Tools"]);
    expect(createCollection(base, { name: " \t " })).toBe(base);
    expect(createCollection(base, { name: " TOOLS " })).toBe(base);
    expect(createCollection(base, { id: "c1", name: "Other" })).toBe(base);
  });

  it("renames without touching other collections", () => {
    const base = collections(["c1", "Tools"], ["c2", "Data"]);
    const next = renameCollection(base, "c1", " Dev  tools ");
    expect(next.map((c) => c.name)).toEqual(["Dev tools", "Data"]);
    expect(next[1]).toBe(base[1]);
    expect(renameCollection(base, "c1", "TOOLS")[0].name).toBe("TOOLS");
  });

  it("rejects blank, duplicate, unchanged or unknown renames", () => {
    const base = collections(["c1", "Tools"], ["c2", "Data"]);
    expect(renameCollection(base, "c1", " ")).toBe(base);
    expect(renameCollection(base, "c1", "data")).toBe(base);
    expect(renameCollection(base, "c1", "Tools")).toBe(base);
    expect(renameCollection(base, "nope", "New")).toBe(base);
  });

  it("deletes by id and ignores unknown ids", () => {
    const base = collections(["c1", "Tools"], ["c2", "Data"]);
    expect(deleteCollection(base, "c1").map((c) => c.id)).toEqual(["c2"]);
    expect(deleteCollection(base, "nope")).toBe(base);
  });
});

describe("collection membership", () => {
  it("toggles a repo ignoring case", () => {
    const base = collections(["c1", "Tools"]);
    const added = toggleRepoInCollection(base, "c1", "Acme/Tool");
    expect(added[0].repoFullNames).toEqual(["Acme/Tool"]);
    expect(toggleRepoInCollection(added, "c1", "acme/TOOL")[0].repoFullNames).toEqual([]);
  });

  it("ignores malformed repos and unknown collections", () => {
    const base = collections(["c1", "Tools"]);
    for (const bad of ["", "tool", "a/b/c", "a /b"]) {
      expect(toggleRepoInCollection(base, "c1", bad)).toBe(base);
    }
    expect(toggleRepoInCollection(base, "nope", "a/b")).toBe(base);
  });

  it("bulk adds without duplicates and bulk removes", () => {
    const base = collections(["c1", "Tools", ["a/one"]], ["c2", "Data"]);
    const added = bulkAssignCollection(base, "c1", ["A/One", "a/two", "a/TWO", "bad", "a/three"]);
    expect(added[0].repoFullNames).toEqual(["a/one", "a/two", "a/three"]);
    expect(added[1]).toBe(base[1]);
    expect(bulkAssignCollection(added, "c1", ["A/ONE", "a/three"], "remove")[0].repoFullNames).toEqual([
      "a/two",
    ]);
    expect(bulkAssignCollection(base, "c1", ["A/ONE"])).toBe(base);
    expect(bulkAssignCollection(base, "c1", ["a/none"], "remove")).toBe(base);
  });
});

describe("usage status", () => {
  it("stores one entry per repo whatever the casing", () => {
    const first = setRepoUsageStatus(Object.freeze({}), "Acme/Tool", "using");
    const second = setRepoUsageStatus(first, "acme/tool", "reference");
    expect(first).toEqual({ "acme/tool": "using" });
    expect(second).toEqual({ "acme/tool": "reference" });
    expect(getRepoUsageStatus(second, "ACME/tool")).toBe("reference");
  });

  it("defaults to inbox and clears with null", () => {
    const map = setRepoUsageStatus({}, "a/b", "using");
    expect(getRepoUsageStatus({}, "a/b")).toBe("inbox");
    expect(setRepoUsageStatus(map, "A/B", null)).toEqual({});
  });

  it("returns the same map when nothing changes or the input is invalid", () => {
    const map = setRepoUsageStatus({}, "a/b", "using");
    expect(setRepoUsageStatus(map, "a/b", "using")).toBe(map);
    expect(setRepoUsageStatus(map, "a/c", null)).toBe(map);
    expect(setRepoUsageStatus(map, "bad", "using")).toBe(map);
    expect(setRepoUsageStatus(map, "a/b", "nope" as RepoUsageStatus)).toBe(map);
  });
});

describe("buildUnifiedStarLibrary", () => {
  it("fuses GitHub stars and Asterism keeps into one item per repo", () => {
    const items = buildUnifiedStarLibrary(
      library({
        config: { me: " Me " },
        repos: { "Acme/Both": repo("Acme/Both"), "acme/star": repo("acme/star") },
        events: [
          star("ME", "acme/both", "2026-02-01T00:00:00Z"),
          star("me", "acme/star", "2026-01-15T00:00:00Z"),
          star("alice", "acme/unrelated"),
        ],
        decisions: {
          "ACME/both": decide("ACME/both", "keep", { decidedAt: "2026-03-01T00:00:00Z" }),
          "acme/kept": decide("acme/kept", "keep", { decidedAt: "2026-02-15T00:00:00Z" }),
          "acme/skipped": decide("acme/skipped", "skip"),
        },
      }),
    );
    expect(
      items.map((i) => [i.fullName, i.fromGithubStar, i.fromAsterismKeep, i.starredAt, i.keptAt]),
    ).toEqual([
      ["Acme/Both", true, true, "2026-02-01T00:00:00Z", "2026-03-01T00:00:00Z"],
      ["acme/kept", false, true, null, "2026-02-15T00:00:00Z"],
      ["acme/star", true, false, "2026-01-15T00:00:00Z", null],
    ]);
  });

  it("attaches metadata, notes, tags, status, collections and curators", () => {
    const [item] = buildUnifiedStarLibrary(
      library({
        repos: { "acme/tool": repo("acme/tool") },
        events: [
          star("me", "acme/tool"),
          star("alice", "acme/tool", "2026-01-02T00:00:00Z"),
          star("bob", "Acme/Tool", "2026-01-04T00:00:00Z"),
          star("Alice", "acme/tool", "2026-01-05T00:00:00Z"),
        ],
        decisions: {
          "acme/tool": decide("acme/tool", "keep", { note: " great ", tags: ["cli", " cli ", ""] }),
        },
        starCollections: [
          { id: "c1", name: "Tools", icon: "wrench", createdAt: AT, repoFullNames: ["ACME/TOOL"] },
          { id: "c2", name: "Data", createdAt: AT, repoFullNames: ["a/b"] },
        ],
        repoUsageStatus: { "acme/tool": "using" },
      }),
    );
    expect(item).toEqual({
      fullName: "acme/tool",
      description: "desc",
      language: "Rust",
      stars: 10,
      topics: ["cli"],
      pushedAt: AT,
      archived: false,
      htmlUrl: "https://github.com/acme/tool",
      note: "great",
      tags: ["cli"],
      usageStatus: "using",
      fromGithubStar: true,
      fromAsterismKeep: true,
      starredAt: AT,
      keptAt: AT,
      collections: [{ id: "c1", name: "Tools", icon: "wrench" }],
      curators: ["Alice", "bob"],
    });
  });

  it("keeps the note and tags of a starred repo after its decision is undone", () => {
    const base: AsterismState = {
      ...createDemoState(),
      repos: {},
      decisions: {},
      events: [star("me", "acme/tool")],
    };
    let state: AsterismState = { ...base, config: { ...base.config, me: "me" } };
    state = applyDecision(state, "acme/tool", "keep");
    state = applyDecisionNote(state, "acme/tool", "remember", ["infra"]);
    state = applyUndoDecision(state, "acme/tool");
    expect(buildUnifiedStarLibrary(state)).toMatchObject([
      { fullName: "acme/tool", fromAsterismKeep: false, note: "remember", tags: ["infra"] },
    ]);
  });

  it("still lists a skipped repo the user starred, without marking it kept", () => {
    const [item] = buildUnifiedStarLibrary(
      library({
        events: [star("me", "a/b")],
        decisions: { "a/b": decide("a/b", "skip", { note: "too heavy" }) },
      }),
    );
    expect(item).toMatchObject({ fromGithubStar: true, fromAsterismKeep: false, keptAt: null, note: "too heavy" });
  });

  it("uses the latest star and tolerates missing metadata and dates", () => {
    const items = buildUnifiedStarLibrary(
      library({
        events: [
          star("me", "a/b", "2026-01-01T00:00:00Z"),
          star("me", "A/B", "2026-04-01T00:00:00Z"),
          star("me", "a/undated", ""),
        ],
      }),
    );
    expect(items).toMatchObject([
      { fullName: "A/B", starredAt: "2026-04-01T00:00:00Z", stars: null, pushedAt: "" },
      { fullName: "a/undated", starredAt: null, htmlUrl: "https://github.com/a/undated" },
    ]);
  });

  it("claims nobody's stars while no login is configured", () => {
    const state = library({ config: { me: " " }, events: [star("alice", "a/b"), star("", "a/c")] });
    expect(buildUnifiedStarLibrary(state)).toEqual([]);
  });

  it("does not mutate its input and feeds the smart lists", () => {
    const state = library({
      repos: { "a/old": repo("a/old", { pushedAt: "2024-01-01T00:00:00Z" }), "a/new": repo("a/new") },
      events: [star("me", "a/old"), star("me", "a/new")],
      decisions: { "a/new": decide("a/new", "keep", { note: "n", tags: ["t"] }) },
      repoUsageStatus: { "a/new": "using" },
    });
    const before = structuredClone(state);
    const items = buildUnifiedStarLibrary(state);
    expect(state).toEqual(before);
    expect(countSmartLists(BUILTIN_SMART_LISTS, items, new Date("2026-01-10T00:00:00Z"))).toEqual({
      untagged: 1,
      "recently-active": 1,
      "using-stack": 1,
      "want-to-try": 0,
      annotated: 1,
      "needs-cleanup": 1,
    });
  });
});
