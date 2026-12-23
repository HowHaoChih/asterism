/**
 * The snapshot diff engine decides whether a restore is safe. The reader only
 * sees counts and names - never the text of a private note - so the tests
 * check the counts, the risk grade and that nothing private leaks.
 */
import { describe, expect, it, vi } from "vitest";
import {
  SNAPSHOT_DIFF_DESTRUCTIVE_NOTES,
  SNAPSHOT_DIFF_DESTRUCTIVE_RULES,
  SNAPSHOT_DIFF_DESTRUCTIVE_STARS,
  computeStateSnapshotDiff,
  type StateSnapshotComparable,
} from "../src/stateDiff.ts";

vi.setConfig({ testTimeout: 30_000 });

/** A snapshot with the given starred repositories. */
function starred(names: string[]): StateSnapshotComparable {
  return { repos: Object.fromEntries(names.map((name) => [name, { fullName: name }])) };
}

function listOf(names: string[]): StateSnapshotComparable {
  return { repos: names };
}

/** Deep freezes a snapshot so a mutating implementation fails the test. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/* ------------------------------------------------------------------ *
 * No change
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: no change", () => {
  it("reports no change for two identical snapshots", () => {
    const snapshot = {
      repos: { "acme/widget": { fullName: "acme/widget" } },
      decisions: { "acme/widget": { decision: "keep", note: "hello", tags: ["cli"] } },
      tastemakers: ["alice"],
      curationRules: [{ id: "r1", name: "Rust", enabled: true }],
      collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/widget"] }],
    };
    const report = computeStateSnapshotDiff(snapshot, snapshot);
    expect(report.risk).toBe("no_change");
    expect(report.stars).toEqual({ added: [], removed: [], unchangedCount: 1 });
    expect(report.notes).toEqual({ addedCount: 0, removedCount: 0, modifiedCount: 0 });
    expect(report.tags.reposWithTagChanges).toBe(0);
    expect(report.tastemakers).toEqual({ added: [], removed: [], unchangedCount: 1 });
    expect(report.curationRules.addedIds).toEqual([]);
    expect(report.curationRules.removedIds).toEqual([]);
    expect(report.curationRules.modifiedIds).toEqual([]);
    expect(report.collections.addedIds).toEqual([]);
    expect(report.collections.removedIds).toEqual([]);
    expect(report.collections.modifiedIds).toEqual([]);
  });

  it("reports no change for two empty snapshots", () => {
    const report = computeStateSnapshotDiff({}, {});
    expect(report.risk).toBe("no_change");
    expect(report.summaryLine.length).toBeGreaterThan(0);
  });

  it("reports no change for null and undefined snapshots", () => {
    expect(computeStateSnapshotDiff(null, null).risk).toBe("no_change");
    expect(computeStateSnapshotDiff(undefined, undefined).risk).toBe("no_change");
    expect(computeStateSnapshotDiff(null, undefined).risk).toBe("no_change");
  });

  it("treats a snapshot with only missing fields as empty", () => {
    const report = computeStateSnapshotDiff({}, { repos: undefined, decisions: undefined });
    expect(report.risk).toBe("no_change");
    expect(report.stars.unchangedCount).toBe(0);
  });

  it("ignores a snapshot that is not an object", () => {
    const report = computeStateSnapshotDiff(
      "not a snapshot" as unknown as StateSnapshotComparable,
      42 as unknown as StateSnapshotComparable,
    );
    expect(report.risk).toBe("no_change");
  });

  it("does not mutate the snapshots it compares", () => {
    const current = deepFreeze({
      repos: { "acme/widget": { fullName: "acme/widget" } },
      decisions: { "acme/widget": { decision: "keep", note: "secret", tags: ["cli"] } },
    });
    const incoming = deepFreeze({
      repos: { "acme/other": { fullName: "acme/other" } },
      decisions: { "acme/widget": { decision: "keep", note: "changed", tags: ["cli"] } },
    });
    const before = JSON.stringify({ current, incoming });
    computeStateSnapshotDiff(current, incoming);
    expect(JSON.stringify({ current, incoming })).toBe(before);
  });
});

/* ------------------------------------------------------------------ *
 * Stars
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: stars", () => {
  it("counts a star only in the incoming snapshot as added", () => {
    const report = computeStateSnapshotDiff(starred(["acme/one"]), starred(["acme/one", "acme/two"]));
    expect(report.stars.added).toEqual(["acme/two"]);
    expect(report.stars.removed).toEqual([]);
    expect(report.stars.unchangedCount).toBe(1);
    expect(report.risk).toBe("safe");
  });

  it("counts a star only in the current snapshot as removed", () => {
    const report = computeStateSnapshotDiff(starred(["acme/one", "acme/two"]), starred(["acme/one"]));
    expect(report.stars.added).toEqual([]);
    expect(report.stars.removed).toEqual(["acme/two"]);
    expect(report.risk).toBe("moderate");
  });

  it("keeps the same star when only the case differs", () => {
    const report = computeStateSnapshotDiff(
      starred(["Acme/Widget"]),
      starred(["acme/widget"]),
    );
    expect(report.stars.added).toEqual([]);
    expect(report.stars.removed).toEqual([]);
    expect(report.stars.unchangedCount).toBe(1);
    expect(report.risk).toBe("no_change");
  });

  it("compares a list of repositories with a map of repositories", () => {
    const report = computeStateSnapshotDiff(listOf(["acme/one", "acme/two"]), starred(["acme/one"]));
    expect(report.stars.removed).toEqual(["acme/two"]);
    expect(report.stars.unchangedCount).toBe(1);
  });

  it("falls back to the map key when the entry has no full name", () => {
    const report = computeStateSnapshotDiff(
      { repos: { "acme/widget": {} } },
      { repos: { "acme/widget": {} } },
    );
    expect(report.stars.unchangedCount).toBe(1);
    expect(report.risk).toBe("no_change");
  });

  it("prefers the full name over the map key", () => {
    const report = computeStateSnapshotDiff(
      { repos: { key: { fullName: "acme/widget" } } },
      { repos: { key: { fullName: "acme/widget" } } },
    );
    expect(report.stars.unchangedCount).toBe(1);
  });

  it("sorts the added and removed lists alphabetically", () => {
    const report = computeStateSnapshotDiff(
      starred(["acme/one"]),
      starred(["acme/one", "acme/beta", "acme/alpha", "acme/gamma"]),
    );
    expect(report.stars.added).toEqual(["acme/alpha", "acme/beta", "acme/gamma"]);
  });

  it("gives the same result whatever the order of the input", () => {
    const a = computeStateSnapshotDiff(
      starred(["acme/one", "acme/two"]),
      starred(["acme/two", "acme/three", "acme/one"]),
    );
    const b = computeStateSnapshotDiff(
      starred(["acme/two", "acme/one"]),
      starred(["acme/three", "acme/one", "acme/two"]),
    );
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

/* ------------------------------------------------------------------ *
 * Notes
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: notes", () => {
  it("counts a new decision as an added note", () => {
    const report = computeStateSnapshotDiff(
      { decisions: {} },
      { decisions: { "acme/one": { decision: "keep", note: "first" } } },
    );
    expect(report.notes.addedCount).toBe(1);
    expect(report.notes.removedCount).toBe(0);
    expect(report.notes.modifiedCount).toBe(0);
    expect(report.risk).toBe("safe");
  });

  it("counts a missing decision as a removed note", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "first" } } },
      { decisions: {} },
    );
    expect(report.notes.removedCount).toBe(1);
    expect(report.risk).toBe("moderate");
  });

  it("counts a changed note as a modified note", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "before" } } },
      { decisions: { "acme/one": { decision: "keep", note: "after" } } },
    );
    expect(report.notes.modifiedCount).toBe(1);
    expect(report.notes.addedCount).toBe(0);
    expect(report.notes.removedCount).toBe(0);
    expect(report.risk).toBe("moderate");
  });

  it("counts a changed decision as a modified note", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "same" } } },
      { decisions: { "acme/one": { decision: "discard", note: "same" } } },
    );
    expect(report.notes.modifiedCount).toBe(1);
  });

  it("matches decisions whose repository differs only in case", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "Acme/Widget": { decision: "keep", note: "same" } } },
      { decisions: { "acme/widget": { decision: "keep", note: "same" } } },
    );
    expect(report.notes.addedCount).toBe(0);
    expect(report.notes.removedCount).toBe(0);
    expect(report.notes.modifiedCount).toBe(0);
    expect(report.risk).toBe("no_change");
  });

  it("never puts the text of a note into the report", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "my private diary entry" } } },
      { decisions: { "acme/one": { decision: "keep", note: "another private diary entry" } } },
    );
    expect(report.notes.modifiedCount).toBe(1);
    expect(JSON.stringify(report)).not.toContain("private diary entry");
    expect(report.summaryLine).not.toContain("private");
  });

  it("never puts a secret into the summary line", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "sk-token-abcdef" } } },
      { decisions: { "acme/one": { decision: "keep", note: "sk-token-abcdef" } } },
    );
    expect(report.summaryLine).not.toContain("sk-token");
  });
});

/* ------------------------------------------------------------------ *
 * Tags
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: tags", () => {
  it("counts a repository whose tags changed", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "", tags: ["cli"] } } },
      { decisions: { "acme/one": { decision: "keep", note: "", tags: ["cli", "rust"] } } },
    );
    expect(report.tags.reposWithTagChanges).toBe(1);
  });

  it("ignores a tag change that only differs in case or order", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "", tags: ["cli", "rust"] } } },
      { decisions: { "acme/one": { decision: "keep", note: "", tags: ["Rust", "CLI"] } } },
    );
    expect(report.tags.reposWithTagChanges).toBe(0);
    expect(report.risk).toBe("no_change");
  });

  it("does not count a repository that only exists on one side", () => {
    const report = computeStateSnapshotDiff(
      { decisions: {} },
      { decisions: { "acme/one": { decision: "keep", note: "", tags: ["cli"] } } },
    );
    expect(report.tags.reposWithTagChanges).toBe(0);
    expect(report.notes.addedCount).toBe(1);
  });

  it("keeps a tag change out of the modified note count", () => {
    const report = computeStateSnapshotDiff(
      { decisions: { "acme/one": { decision: "keep", note: "same", tags: ["cli"] } } },
      { decisions: { "acme/one": { decision: "keep", note: "same", tags: ["rust"] } } },
    );
    expect(report.notes.modifiedCount).toBe(0);
    expect(report.tags.reposWithTagChanges).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * Tastemakers
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: tastemakers", () => {
  it("reports added, removed and unchanged curators", () => {
    const report = computeStateSnapshotDiff(
      { tastemakers: ["alice", "bob"] },
      { tastemakers: ["bob", "carol"] },
    );
    expect(report.tastemakers.added).toEqual(["carol"]);
    expect(report.tastemakers.removed).toEqual(["alice"]);
    expect(report.tastemakers.unchangedCount).toBe(1);
    expect(report.risk).toBe("safe");
  });

  it("keeps the same curator when only the case differs", () => {
    const report = computeStateSnapshotDiff({ tastemakers: ["Alice"] }, { tastemakers: ["alice"] });
    expect(report.tastemakers.added).toEqual([]);
    expect(report.tastemakers.removed).toEqual([]);
    expect(report.tastemakers.unchangedCount).toBe(1);
    expect(report.risk).toBe("no_change");
  });

  it("reads a curator given as an object", () => {
    const report = computeStateSnapshotDiff(
      { tastemakers: [{ login: "alice" }] },
      { tastemakers: [{ login: "alice" }] },
    );
    expect(report.tastemakers.unchangedCount).toBe(1);
    expect(report.risk).toBe("no_change");
  });

  it("ignores curator entries that are neither a string nor an object with a login", () => {
    const report = computeStateSnapshotDiff(
      { tastemakers: [42 as unknown as string, null as unknown as string] },
      { tastemakers: [] },
    );
    expect(report.risk).toBe("no_change");
  });
});

/* ------------------------------------------------------------------ *
 * Curation rules
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: curation rules", () => {
  it("reports an added rule", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [] },
      { curationRules: [{ id: "r1", name: "Rust", enabled: true }] },
    );
    expect(report.curationRules.addedIds).toEqual(["r1"]);
    expect(report.curationRules.removedIds).toEqual([]);
    expect(report.risk).toBe("safe");
  });

  it("reports a removed rule", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [{ id: "r1", name: "Rust", enabled: true }] },
      { curationRules: [] },
    );
    expect(report.curationRules.removedIds).toEqual(["r1"]);
    expect(report.risk).toBe("moderate");
  });

  it("reports a rule whose name changed", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [{ id: "r1", name: "Rust", enabled: true }] },
      { curationRules: [{ id: "r1", name: "Rust and Go", enabled: true }] },
    );
    expect(report.curationRules.modifiedIds).toEqual(["r1"]);
    expect(report.curationRules.addedIds).toEqual([]);
    expect(report.curationRules.removedIds).toEqual([]);
    expect(report.risk).toBe("moderate");
  });

  it("reports a rule that was switched off", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [{ id: "r1", name: "Rust", enabled: true }] },
      { curationRules: [{ id: "r1", name: "Rust", enabled: false }] },
    );
    expect(report.curationRules.modifiedIds).toEqual(["r1"]);
  });

  it("treats rule ids as exact", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [{ id: "r1", name: "Rust", enabled: true }] },
      { curationRules: [{ id: "R1", name: "Rust", enabled: true }] },
    );
    expect(report.curationRules.addedIds).toEqual(["R1"]);
    expect(report.curationRules.removedIds).toEqual(["r1"]);
    expect(report.curationRules.modifiedIds).toEqual([]);
  });

  it("sorts the rule ids", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [] },
      { curationRules: [{ id: "r3" }, { id: "r1" }, { id: "r2" }] },
    );
    expect(report.curationRules.addedIds).toEqual(["r1", "r2", "r3"]);
  });

  it("ignores a rule without an id", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [] },
      { curationRules: [{ name: "no id" } as unknown as { id: string }] },
    );
    expect(report.curationRules.addedIds).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * Collections
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: collections", () => {
  it("reports an added collection", () => {
    const report = computeStateSnapshotDiff(
      { collections: [] },
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/one"] }] },
    );
    expect(report.collections.addedIds).toEqual(["c1"]);
    expect(report.risk).toBe("safe");
  });

  it("reports a removed collection", () => {
    const report = computeStateSnapshotDiff(
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/one"] }] },
      { collections: [] },
    );
    expect(report.collections.removedIds).toEqual(["c1"]);
    // The risk grade counts stars, notes and rules only, so a lost collection
    // is reported but does not raise the grade on its own.
    expect(report.risk).toBe("safe");
  });

  it("reports a collection whose repositories changed", () => {
    const report = computeStateSnapshotDiff(
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/one"] }] },
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/two"] }] },
    );
    expect(report.collections.modifiedIds).toEqual(["c1"]);
    expect(report.risk).toBe("safe");
  });

  it("ignores a collection whose repositories only changed in order or case", () => {
    const report = computeStateSnapshotDiff(
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["acme/one", "acme/two"] }] },
      { collections: [{ id: "c1", name: "Tools", repoFullNames: ["ACME/TWO", "Acme/One"] }] },
    );
    expect(report.collections.modifiedIds).toEqual([]);
    expect(report.risk).toBe("no_change");
  });

  it("reports a collection whose name changed", () => {
    const report = computeStateSnapshotDiff(
      { collections: [{ id: "c1", name: "Tools", repoFullNames: [] }] },
      { collections: [{ id: "c1", name: "Best tools", repoFullNames: [] }] },
    );
    expect(report.collections.modifiedIds).toEqual(["c1"]);
  });
});

/* ------------------------------------------------------------------ *
 * Risk grades
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: risk grades", () => {
  it("grades a pure addition as safe", () => {
    const report = computeStateSnapshotDiff(
      starred(["acme/one"]),
      starred(["acme/one", "acme/two", "acme/three"]),
    );
    expect(report.risk).toBe("safe");
  });

  it("grades a small loss as moderate", () => {
    const current = starred(Array.from({ length: 3 }, (_, i) => `acme/repo${i}`));
    const report = computeStateSnapshotDiff(current, starred(["acme/repo0"]));
    expect(report.stars.removed).toHaveLength(2);
    expect(report.risk).toBe("moderate");
  });

  it("grades a large loss of stars as destructive", () => {
    const names = Array.from({ length: SNAPSHOT_DIFF_DESTRUCTIVE_STARS }, (_, i) => `acme/repo${i}`);
    const report = computeStateSnapshotDiff(starred(names), starred([]));
    expect(report.stars.removed).toHaveLength(SNAPSHOT_DIFF_DESTRUCTIVE_STARS);
    expect(report.risk).toBe("destructive");
  });

  it("keeps one star below the destructive limit at moderate", () => {
    const names = Array.from({ length: SNAPSHOT_DIFF_DESTRUCTIVE_STARS - 1 }, (_, i) => `acme/repo${i}`);
    const report = computeStateSnapshotDiff(starred(names), starred([]));
    expect(report.risk).toBe("moderate");
  });

  it("grades a loss of three notes as destructive", () => {
    const decisions = Object.fromEntries(
      ["a", "b", "c"].map((key) => [`acme/${key}`, { decision: "keep", note: "n" }]),
    );
    const report = computeStateSnapshotDiff({ decisions }, { decisions: {} });
    expect(report.notes.removedCount).toBe(SNAPSHOT_DIFF_DESTRUCTIVE_NOTES);
    expect(report.risk).toBe("destructive");
  });

  it("keeps a loss of two notes at moderate", () => {
    const decisions = Object.fromEntries(
      ["a", "b"].map((key) => [`acme/${key}`, { decision: "keep", note: "n" }]),
    );
    const report = computeStateSnapshotDiff({ decisions }, { decisions: {} });
    expect(report.notes.removedCount).toBe(SNAPSHOT_DIFF_DESTRUCTIVE_NOTES - 1);
    expect(report.risk).toBe("moderate");
  });

  it("grades a loss of three rules as destructive", () => {
    const rules = [{ id: "r1" }, { id: "r2" }, { id: "r3" }];
    const report = computeStateSnapshotDiff({ curationRules: rules }, { curationRules: [] });
    expect(report.curationRules.removedIds).toHaveLength(SNAPSHOT_DIFF_DESTRUCTIVE_RULES);
    expect(report.risk).toBe("destructive");
  });

  it("keeps a loss of two rules at moderate", () => {
    const rules = [{ id: "r1" }, { id: "r2" }];
    const report = computeStateSnapshotDiff({ curationRules: rules }, { curationRules: [] });
    expect(report.curationRules.removedIds).toHaveLength(SNAPSHOT_DIFF_DESTRUCTIVE_RULES - 1);
    expect(report.risk).toBe("moderate");
  });

  it("grades replacing a note or a rule as moderate", () => {
    const report = computeStateSnapshotDiff(
      {
        repos: { "acme/one": { fullName: "acme/one" } },
        decisions: { "acme/one": { decision: "keep", note: "before" } },
      },
      {
        repos: { "acme/one": { fullName: "acme/one" }, "acme/two": { fullName: "acme/two" } },
        decisions: { "acme/one": { decision: "keep", note: "after" } },
      },
    );
    expect(report.risk).toBe("moderate");
  });
});

/* ------------------------------------------------------------------ *
 * Hostile input
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: hostile input", () => {
  it("ignores prototype pollution keys in the repository map", () => {
    const polluted = JSON.parse(
      '{"__proto__":{"fullName":"evil/one"},"constructor":{"fullName":"evil/two"},"prototype":{"fullName":"evil/three"},"acme/widget":{"fullName":"acme/widget"}}',
    );
    const report = computeStateSnapshotDiff({ repos: polluted }, { repos: {} });
    expect(report.stars.removed).toEqual(["acme/widget"]);
    expect(JSON.stringify(report)).not.toContain("evil");
  });

  it("ignores prototype pollution keys in the decision map", () => {
    const polluted = JSON.parse(
      '{"__proto__":{"decision":"keep","note":"secret"},"acme/widget":{"decision":"keep","note":"secret"}}',
    );
    const report = computeStateSnapshotDiff({ decisions: polluted }, { decisions: {} });
    expect(report.notes.removedCount).toBe(1);
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("ignores a curator whose login is a prototype pollution key", () => {
    const report = computeStateSnapshotDiff(
      { tastemakers: ["__proto__", "constructor", "alice"] },
      { tastemakers: [] },
    );
    expect(report.tastemakers.removed).toEqual(["alice"]);
  });

  it("ignores a rule whose id is a prototype pollution key", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: [{ id: "__proto__" }, { id: "r1" }] },
      { curationRules: [] },
    );
    expect(report.curationRules.removedIds).toEqual(["r1"]);
  });

  it("survives an entry whose getter throws", () => {
    const repos: Record<string, { fullName?: string }> = {};
    Object.defineProperty(repos, "boom", {
      enumerable: true,
      get() {
        throw new Error("no");
      },
    });
    repos["acme/widget"] = { fullName: "acme/widget" };
    const report = computeStateSnapshotDiff({ repos }, { repos: {} });
    expect(report.stars.removed).toEqual(["acme/widget"]);
  });

  it("survives a list full of entries of the wrong type", () => {
    const report = computeStateSnapshotDiff(
      { repos: [42, null, undefined, {}] as unknown as string[] },
      { repos: [] },
    );
    expect(report.risk).toBe("no_change");
  });

  it("survives a rule entry that is not an object", () => {
    const report = computeStateSnapshotDiff(
      { curationRules: ["r1" as unknown as { id: string }] },
      { curationRules: [] },
    );
    expect(report.risk).toBe("no_change");
  });

  it("survives a snapshot whose fields have the wrong type", () => {
    const report = computeStateSnapshotDiff(
      { repos: 42, decisions: "no", tastemakers: 7, curationRules: 8, collections: 9 } as unknown as StateSnapshotComparable,
      { repos: 42, decisions: "no", tastemakers: 7, curationRules: 8, collections: 9 } as unknown as StateSnapshotComparable,
    );
    expect(report.risk).toBe("no_change");
  });
});

/* ------------------------------------------------------------------ *
 * The summary line
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: summary line", () => {
  const current = starred(Array.from({ length: 13 }, (_, i) => `acme/repo${i}`));
  const incoming = starred(["acme/repo0"]);

  it("writes the summary in Traditional Chinese", () => {
    const report = computeStateSnapshotDiff(current, incoming, "zh-TW");
    expect(report.summaryLine).toContain("比對完成");
    expect(report.summaryLine).toContain("12");
  });

  it("writes the summary in Simplified Chinese", () => {
    const report = computeStateSnapshotDiff(current, incoming, "zh-CN");
    expect(report.summaryLine).toContain("比对完成");
    expect(report.summaryLine).toContain("12");
  });

  it("writes the summary in English", () => {
    const report = computeStateSnapshotDiff(current, incoming, "en");
    expect(report.summaryLine).toContain("Comparison complete");
    expect(report.summaryLine).toContain("12");
  });

  it("writes the summary in Japanese", () => {
    const report = computeStateSnapshotDiff(current, incoming, "ja");
    expect(report.summaryLine).toContain("比較完了");
    expect(report.summaryLine).toContain("12");
  });

  it("writes the summary in Korean", () => {
    const report = computeStateSnapshotDiff(current, incoming, "ko");
    expect(report.summaryLine).toContain("비교 완료");
    expect(report.summaryLine).toContain("12");
  });

  it("falls back to Traditional Chinese for an unknown locale", () => {
    const report = computeStateSnapshotDiff(current, incoming, "fr");
    expect(report.summaryLine).toContain("比對完成");
  });

  it("accepts a locale with a region", () => {
    const report = computeStateSnapshotDiff(current, incoming, "zh-Hant-TW");
    expect(report.summaryLine).toContain("比對完成");
  });

  it("says so when nothing changes", () => {
    const report = computeStateSnapshotDiff(starred(["acme/one"]), starred(["acme/one"]), "en");
    expect(report.summaryLine).toContain("identical");
  });

  it("warns about a destructive restore", () => {
    const report = computeStateSnapshotDiff(current, incoming, "en");
    expect(report.summaryLine).toContain("destructive");
  });

  it("says that nothing is lost in a safe restore", () => {
    const report = computeStateSnapshotDiff(starred(["acme/one"]), starred(["acme/one", "acme/two"]), "en");
    expect(report.summaryLine).toContain("No stars, notes or rules are lost");
  });
});

/* ------------------------------------------------------------------ *
 * Scale
 * ------------------------------------------------------------------ */

describe("computeStateSnapshotDiff: scale", () => {
  const REPO_COUNT = 5_000;

  function build(count: number): string[] {
    return Array.from({ length: count }, (_, i) => `owner${i % 700}/repo${i}`);
  }

  /** The middle of three runs: one slow run must not fail the comparison. */
  function medianRun(
    current: StateSnapshotComparable,
    incoming: StateSnapshotComparable,
  ): number {
    const runs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      computeStateSnapshotDiff(current, incoming);
      runs.push(performance.now() - started);
    }
    runs.sort((a, b) => a - b);
    return runs[1]!;
  }

  it("compares 5,000 stars quickly", () => {
    const names = build(REPO_COUNT);
    const current = { repos: Object.fromEntries(names.map((n) => [n, { fullName: n }])) };
    const incoming = { repos: Object.fromEntries(names.slice(0, REPO_COUNT - 25).map((n) => [n, { fullName: n }])) };
    const report = computeStateSnapshotDiff(current, incoming);
    expect(report.stars.removed).toHaveLength(25);
    expect(report.risk).toBe("destructive");
    expect(medianRun(current, incoming)).toBeLessThan(40);
  });

  it("compares 5,000 stars given as a list quickly", () => {
    const names = build(REPO_COUNT);
    const current = { repos: names };
    const incoming = { repos: names.slice(0, REPO_COUNT - 25) };
    const report = computeStateSnapshotDiff(current, incoming);
    expect(report.stars.removed).toHaveLength(25);
    expect(medianRun(current, incoming)).toBeLessThan(40);
  });
});
