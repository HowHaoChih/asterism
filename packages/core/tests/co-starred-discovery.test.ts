import { describe, expect, it } from "vitest";
import {
  discoverCrossCommunityGems,
  type CoStarEventInput,
  type CoStarredDiscoveryOptions,
  type CoStarredDiscoveryReport,
  type ConvergenceGemResult,
} from "../src/coStarredDiscovery.ts";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const NOW_MS = NOW.getTime();
const DAY = 86_400_000;

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

function daysAgo(days: number): string {
  return new Date(NOW_MS - days * DAY).toISOString();
}

function event(
  curatorLogin: string,
  repoFullName: string,
  overrides: Partial<CoStarEventInput> = {},
): CoStarEventInput {
  return {
    curatorLogin,
    repoFullName,
    starredAt: daysAgo(5),
    repoStars: 100,
    language: "TypeScript",
    topics: [],
    ...overrides,
  };
}

function run(
  events: readonly CoStarEventInput[],
  overrides: Partial<CoStarredDiscoveryOptions> = {},
): CoStarredDiscoveryReport {
  return discoverCrossCommunityGems(events, { now: NOW, locale: "en", ...overrides });
}

function gemOf(report: CoStarredDiscoveryReport, fullName: string): ConvergenceGemResult {
  const wanted = fullName.toLowerCase();
  const found = report.gems.find((gem) => gem.fullName.toLowerCase() === wanted);
  if (!found) throw new Error("no gem for " + fullName);
  return found;
}

/** Walks the whole report and fails on any number that is not finite. */
function assertFinite(value: unknown, path: string): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), path + " must be finite").toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertFinite(item, path + "[" + index + "]"));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      assertFinite(item, path + "." + key);
    }
  }
}

describe("discoverCrossCommunityGems: empty and malformed input", () => {
  it("returns an empty report for an empty event list", () => {
    const report = run([]);
    expect(report.gems).toEqual([]);
    expect(report.totalEventsScanned).toBe(0);
    expect(report.uniqueReposEvaluated).toBe(0);
    expect(report.crossCommunityCount).toBe(0);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("survives a non-array events argument", () => {
    const report = discoverCrossCommunityGems(undefined as unknown as CoStarEventInput[], { now: NOW });
    expect(report.gems).toEqual([]);
    expect(report.totalEventsScanned).toBe(0);
  });

  it("survives a non-object options argument", () => {
    const report = discoverCrossCommunityGems(
      [event("a", "o/r"), event("b", "o/r")],
      "nonsense" as unknown as CoStarredDiscoveryOptions,
    );
    expect(report.gems.length).toBe(1);
  });

  it("ignores entries that are not objects", () => {
    const report = run([null as unknown as CoStarEventInput, 42 as unknown as CoStarEventInput]);
    expect(report.gems).toEqual([]);
    expect(report.totalEventsScanned).toBe(2);
  });

  it("reports the locale, evaluation time and scan counters", () => {
    const report = run([event("alice", "owner/repo")]);
    expect(report.locale).toBe("en");
    expect(report.evaluatedAt).toBe(NOW.toISOString());
    expect(report.totalEventsScanned).toBe(1);
    expect(report.uniqueReposEvaluated).toBe(1);
  });

  it("keeps every number in the report finite", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: NaN }),
      event("bob", "owner/repo", { repoStars: Infinity }),
      event("carol", "other/repo", { repoStars: -12 }),
    ]);
    assertFinite(report, "report");
  });
});

describe("discoverCrossCommunityGems: repository name safety", () => {
  it("ignores malformed repository names", () => {
    const report = run([
      event("alice", ""),
      event("alice", "owner"),
      event("alice", "owner/repo/extra"),
      event("alice", "/repo"),
      event("alice", "owner/"),
      event("alice", "./repo"),
      event("alice", "../repo"),
      event("alice", "owner/.."),
    ]);
    expect(report.gems).toEqual([]);
    expect(report.uniqueReposEvaluated).toBe(0);
  });

  it("ignores empty and whitespace logins", () => {
    const report = run([
      event("", "owner/repo"),
      event("   ", "owner/repo"),
      event("a b", "owner/repo"),
    ]);
    expect(report.gems).toEqual([]);
  });

  it("treats a repository name case-insensitively", () => {
    const report = run([event("alice", "Owner/Repo"), event("bob", "owner/repo")]);
    expect(report.gems.length).toBe(1);
    expect(report.uniqueReposEvaluated).toBe(1);
    expect(gemOf(report, "owner/repo").curators.length).toBe(2);
  });

  it("keeps the first legal spelling of a repository", () => {
    const report = run([event("alice", "Owner/Repo"), event("bob", "owner/repo")]);
    expect(report.gems[0]!.fullName).toBe("Owner/Repo");
  });

  it("never writes user text into an object key", () => {
    const report = run([
      event("__proto__", "__proto__/__proto__"),
      event("other", "__proto__/__proto__"),
      event("constructor", "constructor/constructor"),
      event("other", "constructor/constructor"),
      event("prototype", "prototype/prototype"),
      event("other", "prototype/prototype"),
    ]);
    expect(report.gems.length).toBe(3);
    const pollution = ({} as Record<string, unknown>)["polluted"];
    expect(pollution).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, "polluted")).toBe(false);
  });

  it("handles a prototype-named curator without losing it", () => {
    const report = run([event("__proto__", "owner/repo"), event("bob", "owner/repo")]);
    const gem = gemOf(report, "owner/repo");
    expect(gem.curators.length).toBe(2);
    expect(gem.curators.some((login) => login === "__proto__")).toBe(true);
  });
});

describe("discoverCrossCommunityGems: curator and star deduplication", () => {
  it("counts a curator once no matter the letter case", () => {
    const report = run([event("Alice", "owner/repo"), event("alice", "owner/repo")], { minCurators: 1 });
    const gem = gemOf(report, "owner/repo");
    expect(gem.curators.length).toBe(1);
  });

  it("does not let a repeated star inflate the curator count", () => {
    const report = run(
      [
        event("alice", "owner/repo"),
        event("alice", "owner/repo"),
        event("alice", "owner/repo"),
      ],
      { minCurators: 1 },
    );
    expect(gemOf(report, "owner/repo").curators.length).toBe(1);
  });

  it("does not let a repeated star inflate the score", () => {
    const single = run([event("alice", "owner/repo")], { minCurators: 1 });
    const repeated = run(
      [event("alice", "owner/repo"), event("alice", "owner/repo"), event("alice", "owner/repo")],
      { minCurators: 1 },
    );
    expect(repeated.gems[0]!.convictionScore).toBe(single.gems[0]!.convictionScore);
  });

  it("keeps the curator list in a deterministic order", () => {
    const report = run([
      event("zoe", "owner/repo"),
      event("alice", "owner/repo"),
      event("mike", "owner/repo"),
    ]);
    expect(gemOf(report, "owner/repo").curators).toEqual(["alice", "mike", "zoe"]);
  });
});

describe("discoverCrossCommunityGems: automatic community derivation", () => {
  it("derives the community from the most starred language", () => {
    const report = run([
      event("alice", "owner/rust-a", { language: "Rust" }),
      event("alice", "owner/rust-b", { language: "Rust" }),
      event("alice", "owner/ts", { language: "TypeScript" }),
      event("bob", "owner/rust-a", { language: "Rust" }),
    ]);
    const gem = gemOf(report, "owner/rust-a");
    expect(gem.distinctClusters).toEqual(["rust"]);
  });

  it("falls back to the most starred topic when no language is known", () => {
    const report = run([
      event("alice", "owner/cli", { language: null, topics: ["cli", "cli", "web"] }),
      event("bob", "owner/cli", { language: null, topics: ["cli"] }),
    ]);
    expect(gemOf(report, "owner/cli").distinctClusters).toEqual(["cli"]);
  });

  it("falls back to a general community when nothing is known", () => {
    const report = run([
      event("alice", "owner/repo", { language: null, topics: [] }),
      event("bob", "owner/repo", { language: null, topics: [] }),
    ]);
    expect(gemOf(report, "owner/repo").distinctClusters).toEqual(["general"]);
  });

  it("prefers an explicit community over the derived one", () => {
    const report = run([
      event("alice", "owner/repo", { language: "Rust", curatorPrimaryCluster: "Systems Kernel" }),
      event("bob", "owner/repo", { language: "TypeScript" }),
    ]);
    const gem = gemOf(report, "owner/repo");
    expect(gem.distinctClusters.length).toBe(2);
    expect(gem.distinctClusters).toContain("Systems Kernel");
  });

  it("gives every curator at least one community", () => {
    const report = run([event("alice", "owner/repo")], { minCurators: 1 });
    expect(gemOf(report, "owner/repo").distinctClusters.length).toBe(1);
  });

  it("treats a community label case-insensitively", () => {
    const report = run([
      event("alice", "owner/repo", { curatorPrimaryCluster: "Rust Systems" }),
      event("bob", "owner/repo", { curatorPrimaryCluster: "rust systems" }),
    ]);
    expect(gemOf(report, "owner/repo").distinctClusters.length).toBe(1);
  });
});

describe("discoverCrossCommunityGems: conviction score", () => {
  const crossEvents = [
    event("rustacean", "owner/gem", { language: "Rust", repoStars: 120 }),
    event("designer", "owner/gem", { language: "TypeScript", repoStars: 120 }),
  ];
  const sameEvents = [
    event("tsdev1", "owner/gem", { language: "TypeScript", repoStars: 120 }),
    event("tsdev2", "owner/gem", { language: "TypeScript", repoStars: 120 }),
  ];

  it("scores a cross-community convergence above a same-community herd", () => {
    const cross = run(crossEvents).gems[0]!;
    const same = run(sameEvents).gems[0]!;
    expect(cross.convictionScore).toBeGreaterThan(same.convictionScore);
  });

  it("gives a cross-community convergence the breakout tier", () => {
    const gem = run(crossEvents).gems[0]!;
    expect(gem.distinctClusters.length).toBe(2);
    expect(gem.tier).toBe("cross_community_breakout");
    expect(gem.convictionScore).toBeGreaterThanOrEqual(70);
  });

  it("keeps a same-community herd out of the breakout tier", () => {
    const gem = run(sameEvents).gems[0]!;
    expect(gem.distinctClusters.length).toBe(1);
    expect(gem.tier).not.toBe("cross_community_breakout");
  });

  it("raises the score with more independent curators", () => {
    const two = run(crossEvents).gems[0]!;
    const three = run([
      ...crossEvents,
      event("researcher", "owner/gem", { language: "Python", repoStars: 120 }),
    ]).gems[0]!;
    expect(three.convictionScore).toBeGreaterThan(two.convictionScore);
  });

  it("rewards a lower star count", () => {
    const low = run([event("alice", "owner/repo", { repoStars: 10 }), event("bob", "owner/repo", { repoStars: 10 })])
      .gems[0]!;
    const high = run([
      event("alice", "owner/repo", { repoStars: 2900 }),
      event("bob", "owner/repo", { repoStars: 2900 }),
    ]).gems[0]!;
    expect(low.convictionScore).toBeGreaterThan(high.convictionScore);
  });

  it("rewards recent attention", () => {
    const fresh = run([
      event("alice", "owner/repo", { starredAt: daysAgo(1) }),
      event("bob", "owner/repo", { starredAt: daysAgo(1) }),
    ]).gems[0]!;
    const stale = run([
      event("alice", "owner/repo", { starredAt: daysAgo(200) }),
      event("bob", "owner/repo", { starredAt: daysAgo(200) }),
    ]).gems[0]!;
    expect(fresh.convictionScore).toBeGreaterThan(stale.convictionScore);
  });

  it("keeps the score an integer between 0 and 100", () => {
    const report = run([
      event("a", "owner/repo", { repoStars: 0 }),
      event("b", "owner/repo", { repoStars: 0 }),
      event("c", "owner/repo", { repoStars: 0 }),
      event("d", "owner/repo", { repoStars: 0 }),
      event("e", "owner/repo", { repoStars: 0 }),
    ]);
    for (const gem of report.gems) {
      expect(Number.isInteger(gem.convictionScore)).toBe(true);
      expect(gem.convictionScore).toBeGreaterThanOrEqual(0);
      expect(gem.convictionScore).toBeLessThanOrEqual(100);
    }
  });

  it("never produces NaN for unusable star counts", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: NaN }),
      event("bob", "owner/repo", { repoStars: NaN }),
    ]);
    const gem = report.gems[0]!;
    expect(Number.isFinite(gem.convictionScore)).toBe(true);
    expect(gem.stars).toBe(0);
  });

  it("treats a negative star count as unknown", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: -5 }),
      event("bob", "owner/repo", { repoStars: -5 }),
    ]);
    expect(report.gems[0]!.stars).toBe(0);
    expect(Number.isFinite(report.gems[0]!.convictionScore)).toBe(true);
  });

  it("treats an infinite star count as unknown", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: Infinity }),
      event("bob", "owner/repo", { repoStars: Infinity }),
    ]);
    expect(report.gems[0]!.stars).toBe(0);
  });
});

describe("discoverCrossCommunityGems: tiers", () => {
  it("assigns the breakout tier to a cross-community convergence", () => {
    const report = run([
      event("rustacean", "owner/gem", { language: "Rust", repoStars: 120 }),
      event("designer", "owner/gem", { language: "TypeScript", repoStars: 120 }),
    ]);
    expect(report.gems[0]!.tier).toBe("cross_community_breakout");
  });

  it("assigns the early consensus tier to a young same-community pick", () => {
    const report = run([
      event("alice", "owner/repo", { language: "TypeScript", repoStars: 800 }),
      event("bob", "owner/repo", { language: "TypeScript", repoStars: 800 }),
    ]);
    expect(report.gems[0]!.tier).toBe("early_consensus");
  });

  it("does not call an early pick of two communities a single one", () => {
    const events = [
      event("alice", "owner/repo", { language: "TypeScript", repoStars: 3000 }),
      event("bob", "owner/repo", { language: "Rust", repoStars: 3000 }),
    ];
    const gem = run(events, { locale: "en" }).gems[0]!;
    expect(gem.tier).toBe("early_consensus");
    expect(gem.reasonText).toContain("from 2 communities");
    expect(run(events, { locale: "zh-TW" }).gems[0]!.reasonText).toContain("分屬 2 個社群");
  });

  it("assigns the rising pick tier to a crowded mature project", () => {
    const report = run([
      event("alice", "owner/repo", { language: "TypeScript", repoStars: 9000 }),
      event("bob", "owner/repo", { language: "TypeScript", repoStars: 9000 }),
    ]);
    expect(report.gems[0]!.tier).toBe("rising_pick");
  });

  it("does not call a weak cross-community pick a breakout", () => {
    const report = run([
      event("rustacean", "owner/gem", { language: "Rust", repoStars: 2900, starredAt: daysAgo(200) }),
      event("designer", "owner/gem", { language: "TypeScript", repoStars: 2900, starredAt: daysAgo(200) }),
    ]);
    const gem = report.gems[0]!;
    expect(gem.distinctClusters.length).toBe(2);
    expect(gem.tier).not.toBe("cross_community_breakout");
  });

  it("keeps every tier inside the declared union", () => {
    const allowed = new Set(["cross_community_breakout", "early_consensus", "rising_pick"]);
    const report = run([
      event("a", "owner/one", { language: "Rust" }),
      event("b", "owner/one", { language: "TypeScript" }),
      event("a", "owner/two", { language: "Rust" }),
      event("b", "owner/two", { language: "TypeScript" }),
    ]);
    for (const gem of report.gems) {
      expect(allowed.has(gem.tier)).toBe(true);
    }
  });
});

describe("discoverCrossCommunityGems: filters", () => {
  const twoCurators = [
    event("alice", "owner/repo"),
    event("bob", "owner/repo"),
  ];

  it("needs two curators by default", () => {
    expect(run([event("alice", "owner/repo")]).gems).toEqual([]);
  });

  it("honours a lower minimum curator count", () => {
    expect(run([event("alice", "owner/repo")], { minCurators: 1 }).gems.length).toBe(1);
  });

  it("honours a higher minimum curator count", () => {
    expect(run(twoCurators, { minCurators: 3 }).gems).toEqual([]);
  });

  it("drops a project above the default star ceiling", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: 20000 }),
      event("bob", "owner/repo", { repoStars: 20000 }),
    ]);
    expect(report.gems).toEqual([]);
  });

  it("keeps a project at the star ceiling", () => {
    const report = run([
      event("alice", "owner/repo", { repoStars: 15000 }),
      event("bob", "owner/repo", { repoStars: 15000 }),
    ]);
    expect(report.gems.length).toBe(1);
  });

  it("accepts an infinite star ceiling", () => {
    const report = run(
      [
        event("alice", "owner/repo", { repoStars: 900000 }),
        event("bob", "owner/repo", { repoStars: 900000 }),
      ],
      { maxRepoStars: Infinity },
    );
    expect(report.gems.length).toBe(1);
  });

  it("excludes libraries by default", () => {
    const report = run([
      event("alice", "owner/repo", { alreadyInUserLibrary: true }),
      event("bob", "owner/repo", { alreadyInUserLibrary: true }),
    ]);
    expect(report.gems).toEqual([]);
  });

  it("keeps library projects when the filter is off", () => {
    const report = run(
      [
        event("alice", "owner/repo", { alreadyInUserLibrary: true }),
        event("bob", "owner/repo", { alreadyInUserLibrary: true }),
      ],
      { excludeAlreadyInLibrary: false },
    );
    expect(report.gems.length).toBe(1);
  });

  it("excludes archived projects by default", () => {
    const report = run([
      event("alice", "owner/repo", { archived: true }),
      event("bob", "owner/repo", { archived: true }),
    ]);
    expect(report.gems).toEqual([]);
  });

  it("keeps archived projects when the filter is off", () => {
    const report = run(
      [
        event("alice", "owner/repo", { archived: true }),
        event("bob", "owner/repo", { archived: true }),
      ],
      { excludeArchived: false },
    );
    expect(report.gems.length).toBe(1);
  });

  it("applies the default limit of thirty", () => {
    const events: CoStarEventInput[] = [];
    for (let index = 0; index < 45; index += 1) {
      events.push(event("alice", "owner/repo-" + index));
      events.push(event("bob", "owner/repo-" + index));
    }
    expect(run(events).gems.length).toBe(30);
  });

  it("caps the limit at one hundred", () => {
    const events: CoStarEventInput[] = [];
    for (let index = 0; index < 130; index += 1) {
      events.push(event("alice", "owner/repo-" + index));
      events.push(event("bob", "owner/repo-" + index));
    }
    expect(run(events, { limit: 5000 }).gems.length).toBe(100);
  });

  it("returns nothing for a zero limit", () => {
    expect(run([event("alice", "owner/repo"), event("bob", "owner/repo")], { limit: 0 }).gems).toEqual([]);
  });
});

describe("discoverCrossCommunityGems: dates", () => {
  it("ignores an unparseable date", () => {
    const report = run([
      event("alice", "owner/repo", { starredAt: "not-a-date" }),
      event("bob", "owner/repo", { starredAt: "not-a-date" }),
    ]);
    expect(report.gems[0]!.latestStarredAt).toBeNull();
  });

  it("ignores a future date", () => {
    const report = run([
      event("alice", "owner/repo", { starredAt: "2099-01-01T00:00:00.000Z" }),
      event("bob", "owner/repo", { starredAt: "2099-01-01T00:00:00.000Z" }),
    ]);
    expect(report.gems[0]!.latestStarredAt).toBeNull();
  });

  it("ignores a date older than GitHub", () => {
    const report = run([
      event("alice", "owner/repo", { starredAt: "1999-01-01T00:00:00.000Z" }),
      event("bob", "owner/repo", { starredAt: "1999-01-01T00:00:00.000Z" }),
    ]);
    expect(report.gems[0]!.latestStarredAt).toBeNull();
  });

  it("keeps the newest valid star moment", () => {
    const report = run([
      event("alice", "owner/repo", { starredAt: daysAgo(20) }),
      event("bob", "owner/repo", { starredAt: daysAgo(2) }),
    ]);
    expect(report.gems[0]!.latestStarredAt).toBe(daysAgo(2));
  });

  it("ignores a null date", () => {
    const report = run([
      event("alice", "owner/repo", { starredAt: null }),
      event("bob", "owner/repo", { starredAt: null }),
    ]);
    expect(report.gems[0]!.latestStarredAt).toBeNull();
  });
});

describe("discoverCrossCommunityGems: ordering and determinism", () => {
  it("orders by conviction score, then curator count, then name", () => {
    const events: CoStarEventInput[] = [
      event("a", "owner/zzz", { language: "Rust", repoStars: 100 }),
      event("b", "owner/zzz", { language: "TypeScript", repoStars: 100 }),
      event("a", "owner/aaa", { language: "Rust", repoStars: 100 }),
      event("b", "owner/aaa", { language: "TypeScript", repoStars: 100 }),
      event("a", "owner/mmm", { language: "Rust", repoStars: 100 }),
      event("b", "owner/mmm", { language: "TypeScript", repoStars: 100 }),
      event("c", "owner/mmm", { language: "Python", repoStars: 100 }),
    ];
    const names = run(events).gems.map((gem) => gem.fullName);
    expect(names[0]).toBe("owner/mmm");
    expect(names[1]).toBe("owner/aaa");
    expect(names[2]).toBe("owner/zzz");
  });

  it("gives the same answer for the same input", () => {
    const events = [
      event("a", "owner/one", { language: "Rust" }),
      event("b", "owner/one", { language: "TypeScript" }),
      event("c", "owner/two", { language: "Go" }),
      event("d", "owner/two", { language: "TypeScript" }),
    ];
    expect(JSON.stringify(run(events))).toBe(JSON.stringify(run(events)));
  });

  it("keeps the topics list unique and sorted", () => {
    const report = run([
      event("alice", "owner/repo", { topics: ["zeta", "Alpha", "alpha"] }),
      event("bob", "owner/repo", { topics: ["alpha", "beta"] }),
    ]);
    expect(gemOf(report, "owner/repo").topics).toEqual(["Alpha", "beta", "zeta"]);
  });

  it("reports the number of cross-community gems", () => {
    const report = run([
      event("a", "owner/one", { curatorPrimaryCluster: "Rust" }),
      event("b", "owner/one", { curatorPrimaryCluster: "TypeScript" }),
      event("c", "owner/two", { curatorPrimaryCluster: "Rust" }),
      event("d", "owner/two", { curatorPrimaryCluster: "Rust" }),
    ]);
    expect(report.gems.length).toBe(2);
    expect(report.crossCommunityCount).toBe(1);
  });
});

describe("discoverCrossCommunityGems: localization", () => {
  const events = [
    event("alice", "owner/gem", { language: "Rust", repoStars: 120 }),
    event("bob", "owner/gem", { language: "TypeScript", repoStars: 120 }),
  ];

  it("localizes the tier label in every supported language", () => {
    const labels = LOCALES.map((locale) => run(events, { locale }).gems[0]!.tierLabel);
    expect(new Set(labels).size).toBe(LOCALES.length);
    for (const label of labels) expect(label.length).toBeGreaterThan(0);
  });

  it("uses the Chinese traditional tier label", () => {
    expect(run(events, { locale: "zh-TW" }).gems[0]!.tierLabel).toBe("跨社群突圍黑馬");
  });

  it("uses the Chinese simplified tier label", () => {
    expect(run(events, { locale: "zh-CN" }).gems[0]!.tierLabel).toBe("跨社区突围黑马");
  });

  it("uses the English tier label", () => {
    expect(run(events, { locale: "en" }).gems[0]!.tierLabel).toBe("Cross-Community Breakout");
  });

  it("uses the Japanese tier label", () => {
    expect(run(events, { locale: "ja" }).gems[0]!.tierLabel).toBe("クロスコミュニティブレイクアウト");
  });

  it("uses the Korean tier label", () => {
    expect(run(events, { locale: "ko" }).gems[0]!.tierLabel).toBe("크로스 커뮤니티 브레이크아웃");
  });

  it("falls back to English for an unknown locale", () => {
    const report = run(events, { locale: "fr-FR" });
    expect(report.locale).toBe("en");
    expect(report.gems[0]!.tierLabel).toBe("Cross-Community Breakout");
  });

  it("accepts an underscore locale spelling", () => {
    expect(run(events, { locale: "zh_TW" }).locale).toBe("zh-TW");
  });

  it("falls back to English for a blank locale", () => {
    expect(run(events, { locale: "  " }).locale).toBe("en");
  });

  it("localizes the reason text in every supported language", () => {
    for (const locale of LOCALES) {
      const reason = run(events, { locale }).gems[0]!.reasonText;
      expect(reason.length).toBeGreaterThan(0);
      expect(reason).toContain("2");
    }
  });

  it("never leaks an internal tier code into the reason text", () => {
    for (const locale of LOCALES) {
      const gem = run(events, { locale }).gems[0]!;
      expect(gem.reasonText).not.toContain("cross_community_breakout");
      expect(gem.reasonText).not.toContain("early_consensus");
      expect(gem.reasonText).not.toContain("rising_pick");
      expect(gem.reasonText).not.toContain("_");
    }
  });

  it("never leaks an internal tier code into the tier label", () => {
    for (const locale of LOCALES) {
      expect(run(events, { locale }).gems[0]!.tierLabel).not.toContain("_");
    }
  });

  it("explains how many curators from how many communities", () => {
    const reason = run(events, { locale: "en" }).gems[0]!.reasonText;
    expect(reason).toContain("2 curators");
    expect(reason).toContain("2 different communities");
  });

  it("localizes the summary text in every supported language", () => {
    const summaries = LOCALES.map((locale) => run(events, { locale }).summaryText);
    expect(new Set(summaries).size).toBe(LOCALES.length);
    for (const summary of summaries) expect(summary.length).toBeGreaterThan(0);
  });

  it("localizes the summary text of an empty report", () => {
    const summaries = LOCALES.map((locale) => run([], { locale }).summaryText);
    expect(new Set(summaries).size).toBe(LOCALES.length);
  });

  it("uses the report locale for the reason text", () => {
    const zhTw = run(events, { locale: "zh-TW" }).gems[0]!.reasonText;
    const en = run(events, { locale: "en" }).gems[0]!.reasonText;
    expect(zhTw).not.toBe(en);
  });
});

describe("discoverCrossCommunityGems: scale", () => {
  it("scans five thousand events quickly", () => {
    const events: CoStarEventInput[] = [];
    const languages = ["Rust", "TypeScript", "Python", "Go", "Zig"];
    for (let index = 0; index < 5000; index += 1) {
      const repoIndex = index % 500;
      const curatorIndex = index % 200;
      events.push({
        curatorLogin: "curator-" + curatorIndex,
        repoFullName: "owner/repo-" + repoIndex,
        repoStars: 50 + repoIndex,
        language: languages[repoIndex % languages.length]!,
        topics: ["topic-" + (repoIndex % 7)!],
        starredAt: daysAgo(index % 120),
      });
    }
    const started = performance.now();
    const report = run(events);
    const elapsed = performance.now() - started;
    console.log("5k events scanned in " + elapsed.toFixed(2) + " ms");
    expect(report.totalEventsScanned).toBe(5000);
    expect(report.uniqueReposEvaluated).toBe(500);
    // A regression guard, not a benchmark: shared CI runners are several times slower.
    expect(elapsed).toBeLessThan(1000);
  });

  it("keeps the result deterministic at scale", () => {
    const events: CoStarEventInput[] = [];
    for (let index = 0; index < 1200; index += 1) {
      events.push(event("curator-" + (index % 60), "owner/repo-" + (index % 120)));
    }
    const first = JSON.stringify(run(events).gems);
    const second = JSON.stringify(run(events).gems);
    expect(first).toBe(second);
  });
});
