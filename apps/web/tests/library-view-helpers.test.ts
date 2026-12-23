import { describe, expect, it } from "vitest";
import { searchLibraryItems, type AsterismState, type Decision, type Repo } from "@asterism/core";
import {
  aggregateStarredBy,
  collectTagCounts,
  toSkippedEntries,
} from "../src/views/library/model";
import { formatLibraryMarkdownDigest } from "../src/store/libraryExport";

describe("LibraryView helpers", () => {
  it("aggregates star sources per repo, deduplicates logins, and sorts newest first", () => {
    const aggregated = aggregateStarredBy([
      { login: "bob", repo: "acme/widget", starredAt: "2026-12-18T08:00:00Z", starsWhenSeen: null },
      { login: "alice", repo: "acme/widget", starredAt: "2026-12-10T10:00:00Z", starsWhenSeen: null },
      { login: "alice", repo: "acme/widget", starredAt: "2026-12-20T10:00:00Z", starsWhenSeen: null },
      { login: "carol", repo: "other/repo", starredAt: "2026-01-01T10:00:00Z", starsWhenSeen: null },
    ]);

    expect(aggregated["acme/widget"]).toEqual([
      { login: "alice", starredAt: "2026-12-20T10:00:00Z" },
      { login: "bob", starredAt: "2026-12-18T08:00:00Z" },
    ]);
    expect(aggregated["other/repo"]).toEqual([
      { login: "carol", starredAt: "2026-01-01T10:00:00Z" },
    ]);
  });

  it("counts tags across repos, deduplicating repeats within one repo and sorting by frequency", () => {
    expect(
      collectTagCounts([
        ["cli", "devtools", "cli"],
        ["devtools"],
        undefined,
        ["rust", "cli"],
        ["  ", "rust"],
      ]),
    ).toEqual([
      { tag: "cli", count: 2 },
      { tag: "devtools", count: 2 },
      { tag: "rust", count: 2 },
    ]);
  });

  it("searches skipped repositories by metadata, reason tags and localized summary", () => {
    const decision: Decision = {
      repo: "acme/notes",
      decision: "skip",
      decidedAt: "2026-12-20T10:00:00Z",
      reason: "already have similar",
      tags: ["cli"],
    };
    const entries = toSkippedEntries(
      [decision],
      { "acme/notes": { description: "Note taking", language: "Rust" } as Repo },
      { summaries: { "acme/notes": "在地化摘要" }, briefs: {} },
    );
    for (const query of ["", "taking", "在地化", "lang:rust", "#cli"]) {
      expect(searchLibraryItems(entries, query), query).toHaveLength(1);
    }
    for (const query of ["config", "lang:go", "#other"]) {
      expect(searchLibraryItems(entries, query), query).toHaveLength(0);
    }
  });

  it("keeps the exported skipped section aligned with the visible skipped list", () => {
    const decisions: Decision[] = [
      {
        repo: "acme/widget",
        decision: "skip",
        decidedAt: "2026-12-20T10:00:00Z",
        reason: "already have similar",
        tags: ["cli"],
      },
      {
        repo: "acme/notes",
        decision: "skip",
        decidedAt: "2026-12-19T10:00:00Z",
        reason: "not now",
      },
    ];
    const repos = {
      "acme/widget": { description: "Widget toolkit" } as Repo,
      "acme/notes": { description: "Note taking" } as Repo,
    };

    // The screen scope and the export scope are derived from the same search.
    const visible = searchLibraryItems(
      toSkippedEntries(decisions, repos, { summaries: {}, briefs: {} }),
      "widget",
    ).map((result) => result.item.decision);
    expect(visible.map((d) => d.repo)).toEqual(["acme/widget"]);

    const state = {
      config: { me: "me", mode: "live" as const },
      repos,
      events: [],
      decisions: Object.fromEntries(
        decisions.map((d) => [d.repo, d]),
      ),
    } as unknown as AsterismState;

    const md = formatLibraryMarkdownDigest(state, {
      date: "2026-12-22",
      locale: "en",
      includeSkippedDetails: true,
      skippedRepos: visible.map((d) => d.repo),
    });

    expect(md).toContain("- Skipped repositories: 1");
    expect(md).toContain("- [acme/widget](https://github.com/acme/widget) — already have similar");
    expect(md).not.toContain("acme/notes");
  });
});
