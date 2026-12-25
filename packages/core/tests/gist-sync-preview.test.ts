import { describe, expect, it } from "vitest";
import { buildGistSyncPayload, mergeGistSyncPayload, type GistSyncSource } from "../src/gistSync.ts";
import {
  GIST_SYNC_SECTIONS,
  compareGistSyncPayloads,
  findLostNotes,
  summarizeGistSyncEffect,
  type GistSyncSection,
} from "../src/gistSyncPreview.ts";
import { expectWithin } from "./timing.ts";

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const T3 = "2026-03-01T00:00:00.000Z";

const build = (state: GistSyncSource, now = T3) => buildGistSyncPayload(state, { now });
const decided = (...rows: Array<[repo: string, over?: object]>) =>
  Object.fromEntries(rows.map(([repo, over]) => [repo, { repo, decision: "keep", decidedAt: T1, ...over }]));
const queued = (repo: string, goalNote = "", over: object = {}) => ({ repo, status: "queued", goalNote, addedAt: T1, updatedAt: T1, ...over });
const changes = (a: GistSyncSource, b: GistSyncSource, section: GistSyncSection) =>
  compareGistSyncPayloads(build(a), build(b))
    .differences.filter((row) => row.section === section)
    .map((row) => `${row.label} ${row.change}`);

const everything: GistSyncSource = {
  config: { tastemakers: [{ login: "alice", weight: 2, note: "n" }], excludedTastemakers: ["bot"] },
  decisions: decided(["a/a", { note: "note", tags: ["x"] }]),
  decisionAnnotations: { "b/b": { note: "beside", tags: ["y"] } },
  tasteMemory: { summary: "small tools", preferences: [{ id: "p", label: "rust", kind: "prefer" }] },
  collections: [{ id: "c", name: "List", repos: ["a/a"], updatedAt: T1 }],
  usageStatus: [{ repo: "a/a", status: "using", updatedAt: T1 }],
  savedViews: [{ id: "v", name: "View", query: "lang:go", updatedAt: T1 }],
  curationRules: [
    { id: "r", name: "Rule", enabled: true, conditions: { languages: ["Go"] }, actions: { addTags: ["go"] } },
  ],
  smartCollections: [{ id: "s", name: "Smart", rules: { minStars: 10 } }],
  readingQueue: [queued("a/a", "goal")],
  preferences: { "goals.newStars": 5 },
};

describe("compareGistSyncPayloads", () => {
  it("finds no difference between a payload and itself, whatever the order and the dates", () => {
    const local = build(everything);
    const { identical, totals, sections } = compareGistSyncPayloads(local, { ...build(everything, T1), device: "other" });
    expect(identical).toBe(true);
    expect(totals).toMatchObject({ localOnly: 0, remoteOnly: 0, changed: 0, conflicts: 0 });
    expect(totals.same).toBeGreaterThanOrEqual(GIST_SYNC_SECTIONS.length);
    expect(sections.map((row) => row.section)).toEqual([...GIST_SYNC_SECTIONS]);
  });

  it("counts every section as only here against an empty gist, and the other way round", () => {
    const [full, empty] = [build(everything), build({})];
    const here = compareGistSyncPayloads(full, empty);
    const there = compareGistSyncPayloads(empty, full);
    expect(here.sections.every((row) => row.localOnly > 0 && row.remoteOnly === 0)).toBe(true);
    expect(there.sections.map((row) => row.remoteOnly)).toEqual(here.sections.map((row) => row.localOnly));
    expect(here.differences.map((row) => row.label)).toEqual(there.differences.map((row) => row.label));
  });

  it("matches names ignoring case, and a note wherever it is kept", () => {
    const a = { decisions: decided(["Acme/One", { note: "n" }]) };
    const b = { decisions: decided(["acme/one"]), decisionAnnotations: { "ACME/ONE": { note: "n" } } };
    expect(compareGistSyncPayloads(build(a), build(b)).identical).toBe(true);
  });

  it("tells a conflict from a change with the record of the last sync", () => {
    const local = build({ decisions: decided(["a/a", { note: "mine" }], ["b/b", { note: "mine" }], ["c/c", { note: "mine" }]) });
    const remote = build({ decisions: decided(["a/a", { note: "theirs" }], ["b/b", { note: "theirs" }], ["c/c", { note: "theirs" }]) });
    const known = new Set(["local a/a", "remote b/b"]);
    const { differences } = compareGistSyncPayloads(local, remote, (side, _section, key) => known.has(`${side} ${key}`));
    expect(differences.map((row) => `${row.key} ${row.change}`)).toEqual(["a/a changed", "b/b changed", "c/c conflict"]);
  });

  it("does not call it a conflict when both sides are united", () => {
    expect(changes({ decisions: decided(["a/a", { tags: ["x"] }]) }, { decisions: decided(["a/a", { tags: ["y"] }]) }, "tags")).toEqual(["a/a changed"]);
    const list = (name: string, repos: string[]) => ({ collections: [{ id: "c", name, repos, updatedAt: T1 }] });
    expect(changes(list("L", ["a/a"]), list("L", ["b/b"]), "collections")).toEqual(["L changed"]);
    expect(changes(list("L", ["a/a"]), list("M", ["a/a"]), "collections")).toEqual(["L conflict"]);
    const stage = (status: string) => ({ usageStatus: [{ repo: "a/a", status, updatedAt: T1 }] });
    expect(changes(stage("using"), stage("tried"), "usageStatus")).toEqual(["a/a changed"]);
    expect(changes(stage("inbox"), {}, "usageStatus")).toEqual([]);
  });

  it("stays fast with thousands of projects", () => {
    const rows = (note: string) => decided(...Array.from({ length: 5000 }, (_, i): [string, object] => [`o/r${i}`, { note: `${note} ${i}`, tags: ["t"] }]));
    const [a, b] = [build({ decisions: rows("a") }), build({ decisions: rows("b") })];
    expect(expectWithin(1000, () => compareGistSyncPayloads(a, b)).result.totals.conflicts).toBe(5000);
  });
});

describe("summarizeGistSyncEffect", () => {
  it("counts what is added, updated and removed on one side", () => {
    const before = build({ decisions: decided(["a/a"], ["b/b"], ["c/c"]) });
    const after = build({ decisions: decided(["a/a"], ["b/b", { decision: "skip" }], ["d/d"], ["e/e"]) });
    expect(summarizeGistSyncEffect(before, after)).toEqual({ added: 2, updated: 1, removed: 1 });
    expect(summarizeGistSyncEffect(after, after)).toEqual({ added: 0, updated: 0, removed: 0 });
  });
});

describe("findLostNotes", () => {
  it("names every note and goal that would be gone, and none that was extended", () => {
    const before = build({
      decisions: decided(["a/a", { note: "one" }], ["b/b", { note: "two" }], ["c/c", { note: "three  lines" }]),
      decisionAnnotations: { "d/d": { note: "four" } },
      readingQueue: [queued("a/a", "goal a"), queued("b/b", "goal b"), queued("c/c")],
    });
    const after = build({
      decisions: decided(["a/a", { note: "one and more" }], ["b/b", { note: "other" }], ["c/c", { note: "three lines" }]),
      readingQueue: [queued("a/a", "goal a · more")],
    });
    expect(findLostNotes(before, after).map((row) => `${row.section} ${row.repo}`)).toEqual(["notes b/b", "notes d/d", "readingQueue b/b"]);
    expect(findLostNotes(before, before)).toEqual([]);
  });

  it("does not count goals against a side that does not know the queue", () => {
    expect(findLostNotes(build({ readingQueue: [queued("a/a", "goal")] }), build({}))).toEqual([]);
  });

  it("reports the older note a plain newest-wins merge would replace", () => {
    const local = build({ decisions: decided(["a/a", { note: "written here", decidedAt: T1 }]) });
    const remote = build({ decisions: decided(["a/a", { note: "written there", decidedAt: T2 }]) });
    const { payload } = mergeGistSyncPayload(local, remote);
    expect(findLostNotes(local, payload).map((row) => row.repo)).toEqual(["a/a"]);
  });
});
