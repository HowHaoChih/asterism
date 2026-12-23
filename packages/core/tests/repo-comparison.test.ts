import { describe, expect, it } from "vitest";
import {
  classifyLicense,
  compareRepos,
  type RepoComparisonRow,
} from "../src/repoComparison.ts";
import type { Decision, Repo, StarEvent, Tastemaker } from "../src/types.ts";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const DAY = 86_400_000;

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY).toISOString();
}

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "Rust",
    stars: 100,
    topics: ["cli"],
    createdAt: daysAgo(500),
    pushedAt: daysAgo(10),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function rowFor(rows: RepoComparisonRow[], fullName: string): RepoComparisonRow {
  const found = rows.find((r) => r.fullName === fullName);
  if (!found) throw new Error(`missing row ${fullName}`);
  return found;
}

describe("classifyLicense", () => {
  it("classifies permissive licenses", () => {
    expect(classifyLicense("MIT")).toBe("permissive");
    expect(classifyLicense("Apache-2.0")).toBe("permissive");
    expect(classifyLicense("BSD-3-Clause")).toBe("permissive");
    expect(classifyLicense("ISC")).toBe("permissive");
    expect(classifyLicense("Unlicense")).toBe("permissive");
    expect(classifyLicense("0BSD")).toBe("permissive");
  });

  it("classifies weak copyleft licenses", () => {
    expect(classifyLicense("MPL-2.0")).toBe("weak_copyleft");
    expect(classifyLicense("LGPL-3.0")).toBe("weak_copyleft");
    expect(classifyLicense("EPL-2.0")).toBe("weak_copyleft");
  });

  it("classifies copyleft licenses", () => {
    expect(classifyLicense("GPL-3.0")).toBe("copyleft");
    expect(classifyLicense("AGPL-3.0")).toBe("copyleft");
    expect(classifyLicense("gpl-2.0")).toBe("copyleft");
  });

  it("classifies source available licenses", () => {
    expect(classifyLicense("BUSL-1.1")).toBe("source_available");
    // SPDX BSL-1.0 is the Boost Software License, not the Business Source License.
    expect(classifyLicense("BSL-1.0")).toBe("permissive");
    expect(classifyLicense("SSPL-1.0")).toBe("source_available");
    expect(classifyLicense("Elastic-License-2.0")).toBe("source_available");
  });

  it("returns unknown for missing, empty and unrecognized licenses", () => {
    expect(classifyLicense(undefined)).toBe("unknown");
    expect(classifyLicense(null)).toBe("unknown");
    expect(classifyLicense("")).toBe("unknown");
    expect(classifyLicense("   ")).toBe("unknown");
    expect(classifyLicense("SEE LICENSE IN COPYING")).toBe("unknown");
  });

  it("is case and whitespace insensitive", () => {
    expect(classifyLicense("  mit  ")).toBe("permissive");
    expect(classifyLicense("apache-2.0")).toBe("permissive");
  });
});

describe("compareRepos - empty and single", () => {
  it("returns an empty matrix for no repositories", () => {
    const matrix = compareRepos([], { now: NOW });
    expect(matrix.rows).toEqual([]);
    expect(matrix.winners).toEqual({
      mostActive: null,
      mostStarred: null,
      mostEndorsed: null,
      mostPermissiveActive: null,
    });
    expect(matrix.commonTopics).toEqual([]);
    expect(matrix.commonLanguages).toEqual([]);
  });

  it("compares a single repository", () => {
    const matrix = compareRepos([repo("a/b", { topics: ["cli", "rust"] })], { now: NOW });
    expect(matrix.rows).toHaveLength(1);
    expect(matrix.rows[0].fullName).toBe("a/b");
    expect(matrix.winners.mostStarred).toBe("a/b");
    expect(matrix.winners.mostActive).toBe("a/b");
    expect(matrix.commonTopics).toEqual(["cli", "rust"]);
  });

  it("keeps input order in rows", () => {
    const matrix = compareRepos([repo("a/b"), repo("c/d"), repo("e/f")], { now: NOW });
    expect(matrix.rows.map((r) => r.fullName)).toEqual(["a/b", "c/d", "e/f"]);
  });

  it("is deterministic across repeated calls", () => {
    const repos = [repo("a/b"), repo("c/d", { stars: 500 })];
    const first = compareRepos(repos, { now: NOW });
    const second = compareRepos(repos, { now: NOW });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});

describe("compareRepos - freshness tiers", () => {
  it("maps recent pushes to active", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: daysAgo(2) })], { now: NOW });
    expect(matrix.rows[0].freshnessTier).toBe("active");
  });

  it("maps moderate gaps to maintained and slowing", () => {
    expect(compareRepos([repo("a/b", { pushedAt: daysAgo(90) })], { now: NOW }).rows[0].freshnessTier).toBe(
      "maintained",
    );
    expect(compareRepos([repo("a/b", { pushedAt: daysAgo(300) })], { now: NOW }).rows[0].freshnessTier).toBe(
      "slowing",
    );
  });

  it("maps long gaps to stale", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: daysAgo(900) })], { now: NOW });
    expect(matrix.rows[0].freshnessTier).toBe("stale");
  });

  it("marks archived repositories as archived regardless of push date", () => {
    const matrix = compareRepos([repo("a/b", { archived: true, pushedAt: daysAgo(1) })], { now: NOW });
    expect(matrix.rows[0].freshnessTier).toBe("archived");
    expect(matrix.rows[0].riskFlags).toContain("archived");
  });

  it("reports days since last push", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: daysAgo(12) })], { now: NOW });
    expect(matrix.rows[0].daysSinceLastPush).toBe(12);
  });

  it("falls back to createdAt when pushedAt is missing", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: "", createdAt: daysAgo(40) })], { now: NOW });
    expect(matrix.rows[0].daysSinceLastPush).toBe(40);
  });

  it("reports unknown push time as -1 days", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: "", createdAt: "" })], { now: NOW });
    expect(matrix.rows[0].daysSinceLastPush).toBe(-1);
    expect(matrix.rows[0].freshnessTier).toBe("stale");
  });
});

describe("compareRepos - licenses and risk flags", () => {
  it("flags missing licenses", () => {
    const matrix = compareRepos([repo("a/b", { license: undefined })], { now: NOW });
    expect(matrix.rows[0].licenseCategory).toBe("unknown");
    expect(matrix.rows[0].riskFlags).toContain("no_license");
  });

  it("flags copyleft licenses", () => {
    const matrix = compareRepos([repo("a/b", { license: "GPL-3.0" })], { now: NOW });
    expect(matrix.rows[0].licenseCategory).toBe("copyleft");
    expect(matrix.rows[0].riskFlags).toContain("copyleft_license");
    expect(matrix.rows[0].riskFlags).not.toContain("no_license");
  });

  it("does not flag permissive licenses as risky", () => {
    const matrix = compareRepos([repo("a/b", { license: "MIT" })], { now: NOW });
    expect(matrix.rows[0].riskFlags).not.toContain("no_license");
    expect(matrix.rows[0].riskFlags).not.toContain("copyleft_license");
  });

  it("flags stale repositories", () => {
    const matrix = compareRepos([repo("a/b", { pushedAt: daysAgo(1000) })], { now: NOW });
    expect(matrix.rows[0].riskFlags).toContain("stale");
  });

  it("flags very new repositories", () => {
    const matrix = compareRepos(
      [repo("a/b", { createdAt: daysAgo(3), pushedAt: daysAgo(1) })],
      { now: NOW },
    );
    expect(matrix.rows[0].riskFlags).toContain("very_new");
  });

  it("does not flag mature repositories as very new", () => {
    const matrix = compareRepos([repo("a/b", { createdAt: daysAgo(400) })], { now: NOW });
    expect(matrix.rows[0].riskFlags).not.toContain("very_new");
  });
});

describe("compareRepos - topics", () => {
  it("computes shared topics across the group", () => {
    const matrix = compareRepos(
      [repo("a/b", { topics: ["cli", "rust"] }), repo("c/d", { topics: ["cli", "wasm"] })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "a/b").sharedTopics).toEqual(["cli"]);
    expect(rowFor(matrix.rows, "c/d").sharedTopics).toEqual(["cli"]);
  });

  it("computes unique topics as differentiators", () => {
    const matrix = compareRepos(
      [repo("a/b", { topics: ["cli", "rust"] }), repo("c/d", { topics: ["cli", "wasm"] })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "a/b").uniqueTopics).toEqual(["rust"]);
    expect(rowFor(matrix.rows, "c/d").uniqueTopics).toEqual(["wasm"]);
  });

  it("computes common topics as the intersection", () => {
    const matrix = compareRepos(
      [
        repo("a/b", { topics: ["cli", "rust"] }),
        repo("c/d", { topics: ["cli", "wasm"] }),
        repo("e/f", { topics: ["cli"] }),
      ],
      { now: NOW },
    );
    expect(matrix.commonTopics).toEqual(["cli"]);
  });

  it("computes common languages when all agree", () => {
    const matrix = compareRepos(
      [repo("a/b", { language: "Rust" }), repo("c/d", { language: "rust" })],
      { now: NOW },
    );
    expect(matrix.commonLanguages).toEqual(["rust"]);
  });

  it("reports no common language when they differ", () => {
    const matrix = compareRepos(
      [repo("a/b", { language: "Rust" }), repo("c/d", { language: "Go" })],
      { now: NOW },
    );
    expect(matrix.commonLanguages).toEqual([]);
  });

  it("ignores blank and duplicate topics", () => {
    const matrix = compareRepos(
      [repo("a/b", { topics: ["cli", " cli ", "", "  "] }), repo("c/d", { topics: ["cli"] })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "a/b").topics).toEqual(["cli"]);
    expect(matrix.commonTopics).toEqual(["cli"]);
  });
});

describe("compareRepos - tastemaker endorsement", () => {
  const tastemakers: Tastemaker[] = [
    { login: "alice", note: "", weight: 3 },
    { login: "bob", note: "", weight: 1 },
  ];

  function starEvent(login: string, repoName: string): StarEvent {
    return { login, repo: repoName, starredAt: daysAgo(5), starsWhenSeen: 10 };
  }

  it("collects endorsing logins and sums their weights", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      tastemakers,
      events: [starEvent("alice", "a/b"), starEvent("bob", "a/b")],
    });
    expect(matrix.rows[0].endorsedBy).toEqual(["alice", "bob"]);
    expect(matrix.rows[0].endorsementWeight).toBe(4);
  });

  it("ignores stars from people the user does not follow", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      tastemakers,
      events: [starEvent("carol", "a/b")],
    });
    expect(matrix.rows[0].endorsedBy).toEqual([]);
    expect(matrix.rows[0].endorsementWeight).toBe(0);
  });

  it("counts each tastemaker once per repository", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      tastemakers,
      events: [starEvent("alice", "a/b"), starEvent("alice", "a/b")],
    });
    expect(matrix.rows[0].endorsementWeight).toBe(3);
  });

  it("matches repository names case insensitively", () => {
    const matrix = compareRepos([repo("A/B")], {
      now: NOW,
      tastemakers,
      events: [starEvent("alice", "a/b")],
    });
    expect(matrix.rows[0].endorsementWeight).toBe(3);
  });

  it("picks the most endorsed repository as winner", () => {
    const matrix = compareRepos(
      [repo("a/b"), repo("c/d", { stars: 10 })],
      {
        now: NOW,
        tastemakers,
        events: [starEvent("alice", "c/d"), starEvent("bob", "c/d")],
      },
    );
    expect(matrix.winners.mostEndorsed).toBe("c/d");
  });

  it("has no endorsement winner when nobody endorsed anything", () => {
    const matrix = compareRepos([repo("a/b")], { now: NOW, tastemakers, events: [] });
    expect(matrix.winners.mostEndorsed).toBeNull();
  });
});

describe("compareRepos - decisions", () => {
  const decisions: Record<string, Decision> = {
    "a/b": { repo: "a/b", decision: "skip", decidedAt: daysAgo(1) },
  };

  it("excludes skipped repositories", () => {
    const matrix = compareRepos([repo("a/b"), repo("c/d")], { now: NOW, decisions });
    expect(matrix.rows.map((r) => r.fullName)).toEqual(["c/d"]);
  });

  it("keeps repositories the user kept", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      decisions: { "a/b": { repo: "a/b", decision: "keep", decidedAt: daysAgo(1) } },
    });
    expect(matrix.rows).toHaveLength(1);
  });
});

describe("compareRepos - limits and options", () => {
  it("defaults to at most six repositories", () => {
    const repos = Array.from({ length: 10 }, (_, i) => repo(`o/r${i}`));
    expect(compareRepos(repos, { now: NOW }).rows).toHaveLength(6);
  });

  it("honours a custom maxRepos", () => {
    const repos = Array.from({ length: 10 }, (_, i) => repo(`o/r${i}`));
    expect(compareRepos(repos, { now: NOW, maxRepos: 3 }).rows).toHaveLength(3);
  });

  it("uses the supplied stars velocity map", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      starsVelocityMap: { "a/b": 12.5 },
    });
    expect(matrix.rows[0].starsVelocityPerDay).toBe(12.5);
  });

  it("estimates stars velocity from age when not supplied", () => {
    const matrix = compareRepos([repo("a/b", { stars: 1000, createdAt: daysAgo(100) })], { now: NOW });
    expect(matrix.rows[0].starsVelocityPerDay).toBe(10);
  });

  it("reports zero velocity for unknown creation dates", () => {
    const matrix = compareRepos([repo("a/b", { stars: 1000, createdAt: "" })], { now: NOW });
    expect(matrix.rows[0].starsVelocityPerDay).toBe(0);
  });
});

describe("compareRepos - winners", () => {
  it("picks the most recently pushed active repository", () => {
    const matrix = compareRepos(
      [repo("a/b", { pushedAt: daysAgo(100) }), repo("c/d", { pushedAt: daysAgo(2) })],
      { now: NOW },
    );
    expect(matrix.winners.mostActive).toBe("c/d");
  });

  it("excludes archived repositories from the activity winner", () => {
    const matrix = compareRepos(
      [repo("a/b", { archived: true, pushedAt: daysAgo(1) }), repo("c/d", { pushedAt: daysAgo(30) })],
      { now: NOW },
    );
    expect(matrix.winners.mostActive).toBe("c/d");
  });

  it("has no activity winner when everything is archived", () => {
    const matrix = compareRepos([repo("a/b", { archived: true })], { now: NOW });
    expect(matrix.winners.mostActive).toBeNull();
  });

  it("picks the most starred repository", () => {
    const matrix = compareRepos(
      [repo("a/b", { stars: 10 }), repo("c/d", { stars: 900 })],
      { now: NOW },
    );
    expect(matrix.winners.mostStarred).toBe("c/d");
  });

  it("picks the most permissive active repository", () => {
    const matrix = compareRepos(
      [
        repo("a/b", { license: "GPL-3.0", pushedAt: daysAgo(1) }),
        repo("c/d", { license: "MIT", pushedAt: daysAgo(20) }),
      ],
      { now: NOW },
    );
    expect(matrix.winners.mostPermissiveActive).toBe("c/d");
  });

  it("has no permissive winner when no active repository is permissive", () => {
    const matrix = compareRepos([repo("a/b", { license: "GPL-3.0" })], { now: NOW });
    expect(matrix.winners.mostPermissiveActive).toBeNull();
  });

  it("ignores archived permissive repositories for the permissive winner", () => {
    const matrix = compareRepos(
      [repo("a/b", { license: "MIT", archived: true }), repo("c/d", { license: "MIT" })],
      { now: NOW },
    );
    expect(matrix.winners.mostPermissiveActive).toBe("c/d");
  });
});

describe("compareRepos - differentiators", () => {
  it("tags the most starred repository", () => {
    const matrix = compareRepos(
      [repo("a/b", { stars: 10 }), repo("c/d", { stars: 900 })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "c/d").differentiators).toContain("highest_stars");
    expect(rowFor(matrix.rows, "a/b").differentiators).not.toContain("highest_stars");
  });

  it("tags the most recently pushed repository", () => {
    const matrix = compareRepos(
      [repo("a/b", { pushedAt: daysAgo(100) }), repo("c/d", { pushedAt: daysAgo(1) })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "c/d").differentiators).toContain("most_recent_push");
  });

  it("tags the top tastemaker pick", () => {
    const matrix = compareRepos(
      [repo("a/b"), repo("c/d")],
      {
        now: NOW,
        tastemakers: [{ login: "alice", note: "", weight: 2 }],
        events: [{ login: "alice", repo: "c/d", starredAt: daysAgo(1), starsWhenSeen: 1 }],
      },
    );
    expect(rowFor(matrix.rows, "c/d").differentiators).toContain("top_tastemaker_pick");
    expect(rowFor(matrix.rows, "a/b").differentiators).not.toContain("top_tastemaker_pick");
  });

  it("tags permissive licenses", () => {
    const matrix = compareRepos(
      [repo("a/b", { license: "MIT" }), repo("c/d", { license: "GPL-3.0" })],
      { now: NOW },
    );
    expect(rowFor(matrix.rows, "a/b").differentiators).toContain("permissive_license");
    expect(rowFor(matrix.rows, "c/d").differentiators).not.toContain("permissive_license");
  });

  it("does not tag the top tastemaker pick when nobody endorsed anything", () => {
    const matrix = compareRepos([repo("a/b")], { now: NOW });
    expect(matrix.rows[0].differentiators).not.toContain("top_tastemaker_pick");
  });
});

describe("compareRepos - larger groups", () => {
  it("compares four agent frameworks end to end", () => {
    const repos = [
      repo("a/one", { language: "Python", topics: ["agent", "llm"], stars: 1200, license: "MIT" }),
      repo("b/two", { language: "Python", topics: ["agent", "cli"], stars: 3000, license: "Apache-2.0" }),
      repo("c/three", { language: "TypeScript", topics: ["agent"], stars: 500, license: "MIT", archived: true }),
      repo("d/four", { language: "Rust", topics: ["agent", "wasm"], stars: 800, license: "GPL-3.0" }),
    ];
    const matrix = compareRepos(repos, { now: NOW });
    expect(matrix.rows).toHaveLength(4);
    expect(matrix.commonTopics).toEqual(["agent"]);
    expect(matrix.commonLanguages).toEqual([]);
    expect(matrix.winners.mostStarred).toBe("b/two");
    expect(matrix.winners.mostActive).toBe("a/one");
    expect(matrix.winners.mostPermissiveActive).toBe("a/one");
    expect(rowFor(matrix.rows, "c/three").riskFlags).toContain("archived");
    expect(rowFor(matrix.rows, "d/four").riskFlags).toContain("copyleft_license");
  });

  it("returns an empty matrix when every repository is skipped", () => {
    const matrix = compareRepos([repo("a/b")], {
      now: NOW,
      decisions: { "a/b": { repo: "a/b", decision: "skip", decidedAt: daysAgo(1) } },
    });
    expect(matrix.rows).toEqual([]);
    expect(matrix.winners.mostStarred).toBeNull();
  });

  it("handles repositories with no topics at all", () => {
    const matrix = compareRepos([repo("a/b", { topics: [] }), repo("c/d", { topics: [] })], { now: NOW });
    expect(matrix.commonTopics).toEqual([]);
    expect(matrix.rows.every((r) => r.sharedTopics.length === 0)).toBe(true);
  });
});
