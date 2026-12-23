import { describe, expect, it } from "vitest";
import {
  analyzeCuratorTrustSignals,
  type CuratorSignalArchetype,
  type CuratorSignalProfile,
  type CuratorStarEventInput,
  type CuratorTrustSignalsOptions,
  type ObservatorySignalNetworkReport,
} from "../src/curatorTrustSignals.ts";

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
  overrides: Partial<CuratorStarEventInput> = {},
): CuratorStarEventInput {
  return {
    curatorLogin,
    repoFullName,
    starredAt: daysAgo(10),
    repoStars: 100,
    language: "TypeScript",
    topics: [],
    ...overrides,
  };
}

function analyze(
  events: readonly CuratorStarEventInput[],
  overrides: Partial<CuratorTrustSignalsOptions> = {},
): ObservatorySignalNetworkReport {
  return analyzeCuratorTrustSignals(events, { now: NOW, locale: "en", ...overrides });
}

function profileOf(report: ObservatorySignalNetworkReport, login: string): CuratorSignalProfile {
  const wanted = login.toLowerCase();
  const found = report.profiles.find((profile) => profile.login.toLowerCase() === wanted);
  if (!found) throw new Error("no profile for " + login);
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
    for (const [key, item] of Object.entries(value)) assertFinite(item, path + "." + key);
  }
}

/**
 * One fixture per archetype. Every curator of a fixture carries a name of its
 * own, so the fixtures can also be combined inside a single report.
 */
const ARCHETYPE_FIXTURES: Record<
  CuratorSignalArchetype,
  { login: string; events: CuratorStarEventInput[] }
> = {
  pioneer: {
    login: "pioneer-lead",
    events: [
      event("pioneer-lead", "acme/pioneer-one", { repoStars: 100 }),
      event("pioneer-lead", "acme/pioneer-two", { repoStars: 100 }),
      event("pioneer-lead", "acme/pioneer-three", { repoStars: 100 }),
      event("pioneer-lead", "acme/pioneer-four", { repoStars: 100 }),
    ],
  },
  specialist: {
    login: "niche-lead",
    events: [
      event("niche-lead", "acme/niche-one", { topics: ["cli"] }),
      event("niche-lead", "acme/niche-two", { topics: ["cli"] }),
      event("niche-lead", "acme/niche-three", { topics: ["cli"] }),
      event("niche-lead", "acme/niche-four", { topics: ["cli"] }),
      event("niche-partner", "acme/niche-one", { topics: ["cli"], starredAt: daysAgo(20) }),
      event("niche-partner", "acme/niche-two", { topics: ["cli"], starredAt: daysAgo(20) }),
      event("niche-partner", "acme/niche-three", { topics: ["cli"], starredAt: daysAgo(20) }),
      event("niche-partner", "acme/niche-x1"),
      event("niche-partner", "acme/niche-x2"),
      event("niche-partner", "acme/niche-x3"),
      event("niche-partner", "acme/niche-x4"),
    ],
  },
  broadcaster: {
    login: "broad-lead",
    events: [
      event("broad-lead", "acme/broad-one", { topics: ["a", "b"] }),
      event("broad-lead", "acme/broad-two", { topics: ["c", "d"] }),
      event("broad-lead", "acme/broad-three", { topics: ["e", "f"] }),
      event("broad-lead", "acme/broad-four", { topics: ["g", "h"] }),
      event("broad-partner", "acme/broad-one", { topics: ["a", "b"], starredAt: daysAgo(20) }),
      event("broad-partner", "acme/broad-two", { topics: ["c", "d"], starredAt: daysAgo(20) }),
      event("broad-partner", "acme/broad-three", { topics: ["e", "f"], starredAt: daysAgo(20) }),
      event("broad-partner", "acme/broad-x1"),
      event("broad-partner", "acme/broad-x2"),
      event("broad-partner", "acme/broad-x3"),
      event("broad-partner", "acme/broad-x4"),
      event("broad-partner", "acme/broad-x5"),
    ],
  },
  quiet: {
    login: "silent-one",
    events: [event("silent-one", "acme/silent-one", { starredAt: daysAgo(200) })],
  },
  echo_heavy: {
    login: "echo-a",
    events: [
      event("echo-a", "acme/echo-r1"),
      event("echo-a", "acme/echo-r2"),
      event("echo-a", "acme/echo-r3"),
      event("echo-a", "acme/echo-r4"),
      event("echo-a", "acme/echo-r5"),
      event("echo-b", "acme/echo-r1"),
      event("echo-b", "acme/echo-r2"),
      event("echo-b", "acme/echo-r3"),
      event("echo-b", "acme/echo-r4"),
      event("echo-b", "acme/echo-r5"),
    ],
  },
};

describe("analyzeCuratorTrustSignals: the shape of the report", () => {
  it("returns an empty report when there are no events", () => {
    const report = analyze([]);
    expect(report.curatorCount).toBe(0);
    expect(report.uniqueRepoCount).toBe(0);
    expect(report.profiles).toEqual([]);
    expect(report.echoChamberPairs).toEqual([]);
    expect(report.quietCurators).toEqual([]);
    expect(report.networkDiversityScore).toBe(0);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("survives a missing event list", () => {
    const report = analyzeCuratorTrustSignals(undefined as never, { now: NOW });
    expect(report.curatorCount).toBe(0);
    expect(report.profiles).toEqual([]);
  });

  it("counts one curator and one repository", () => {
    const report = analyze([event("alice", "acme/one")]);
    expect(report.curatorCount).toBe(1);
    expect(report.uniqueRepoCount).toBe(1);
    expect(report.profiles[0]!.login).toBe("alice");
    expect(report.profiles[0]!.totalStars).toBe(1);
  });

  it("defaults the locale to English", () => {
    const report = analyzeCuratorTrustSignals([event("alice", "acme/one")]);
    expect(report.locale).toBe("en");
  });

  it("falls back to English for an unknown locale", () => {
    const report = analyze([event("alice", "acme/one")], { locale: "fr-FR" });
    expect(report.locale).toBe("en");
  });

  it("reports the reference time of the analysis", () => {
    const report = analyze([event("alice", "acme/one")]);
    expect(report.evaluatedAt).toBe(NOW.toISOString());
  });

  it("sorts profiles by originality and then by login", () => {
    const report = analyze([
      event("zoe", "acme/z"),
      event("amy", "acme/a"),
      event("bob", "acme/b"),
    ]);
    const scores = report.profiles.map((profile) => profile.originalityScore);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
    expect(report.profiles.map((profile) => profile.login)).toEqual(["amy", "bob", "zoe"]);
  });
});

describe("analyzeCuratorTrustSignals: dirty input", () => {
  it("merges curators that differ only in case", () => {
    const report = analyze([event("Alice", "acme/one"), event("alice", "acme/two")]);
    expect(report.curatorCount).toBe(1);
    expect(report.profiles[0]!.login).toBe("Alice");
    expect(report.profiles[0]!.totalStars).toBe(2);
  });

  it("keeps the first legal spelling of a repository", () => {
    const report = analyze([event("alice", "Acme/One"), event("alice", "acme/one")]);
    expect(report.uniqueRepoCount).toBe(1);
    expect(report.profiles[0]!.totalStars).toBe(1);
  });

  it("counts a repeated star of the same repository once", () => {
    const report = analyze([event("alice", "acme/one"), event("alice", "ACME/ONE")]);
    expect(report.profiles[0]!.totalStars).toBe(1);
    expect(report.uniqueRepoCount).toBe(1);
  });

  it("ignores an empty curator login", () => {
    const report = analyze([event("", "acme/one"), event("   ", "acme/two")]);
    expect(report.curatorCount).toBe(0);
    expect(report.uniqueRepoCount).toBe(0);
  });

  it("ignores a curator login that holds whitespace", () => {
    const report = analyze([event("al ice", "acme/one")]);
    expect(report.curatorCount).toBe(0);
  });

  it("ignores repository names that are not owner/repo", () => {
    const report = analyze([
      event("alice", "acme"),
      event("alice", "acme/one/extra"),
      event("alice", "/one"),
      event("alice", "acme/"),
    ]);
    expect(report.uniqueRepoCount).toBe(0);
    expect(report.curatorCount).toBe(0);
  });

  it("accepts repository names with dashes and dots", () => {
    const report = analyze([event("alice", "acme/awesome-list.js")]);
    expect(report.uniqueRepoCount).toBe(1);
  });

  it("keeps __proto__ as ordinary data without polluting the prototype", () => {
    const report = analyze([event("__proto__", "acme/one"), event("alice", "acme/one")]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect(report.curatorCount).toBe(2);
    expect(profileOf(report, "__proto__").totalStars).toBe(1);
  });

  it("treats constructor and prototype logins as ordinary curators", () => {
    const report = analyze([event("constructor", "acme/one"), event("prototype", "acme/two")]);
    expect(report.curatorCount).toBe(2);
    const logins = report.profiles.map((profile) => profile.login);
    expect(logins).toContain("constructor");
    expect(logins).toContain("prototype");
  });

  it("ignores a NaN star count", () => {
    const report = analyze([event("alice", "acme/one", { repoStars: Number.NaN })]);
    expect(profileOf(report, "alice").earlyGemHits).toBe(0);
  });

  it("ignores an infinite star count", () => {
    const report = analyze([event("alice", "acme/one", { repoStars: Number.POSITIVE_INFINITY })]);
    expect(profileOf(report, "alice").earlyGemHits).toBe(0);
  });

  it("ignores a negative star count", () => {
    const report = analyze([event("alice", "acme/one", { repoStars: -42 })]);
    expect(profileOf(report, "alice").earlyGemHits).toBe(0);
  });

  it("ignores a corrupt future star date", () => {
    const future = new Date(NOW_MS + 30 * DAY).toISOString();
    const report = analyze([event("alice", "acme/one", { starredAt: future })]);
    const profile = profileOf(report, "alice");
    expect(profile.cadence).toBe("dormant");
    expect(profile.lastStarredAt).toBeNull();
  });

  it("accepts a small clock skew", () => {
    const skewed = new Date(NOW_MS + 3_600_000).toISOString();
    const report = analyze([event("alice", "acme/one", { starredAt: skewed })]);
    expect(profileOf(report, "alice").cadence).toBe("active");
  });

  it("ignores an invalid date string", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: "not-a-date" })]);
    const profile = profileOf(report, "alice");
    expect(profile.lastStarredAt).toBeNull();
    expect(profile.cadence).toBe("dormant");
  });

  it("treats a missing date as no date", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: null })]);
    expect(profileOf(report, "alice").lastStarredAt).toBeNull();
  });
});

describe("analyzeCuratorTrustSignals: activity cadence", () => {
  it("reads a star from today as active", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(0) })]);
    expect(profileOf(report, "alice").cadence).toBe("active");
  });

  it("reads a star from 14 days ago as active", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(14) })]);
    expect(profileOf(report, "alice").cadence).toBe("active");
  });

  it("reads a star from 15 days ago as steady", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(15) })]);
    expect(profileOf(report, "alice").cadence).toBe("steady");
  });

  it("reads a star from 45 days ago as steady", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(45) })]);
    expect(profileOf(report, "alice").cadence).toBe("steady");
  });

  it("reads a star from 46 days ago as quiet", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(46) })]);
    expect(profileOf(report, "alice").cadence).toBe("quiet");
  });

  it("reads a star from 120 days ago as quiet", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(120) })]);
    expect(profileOf(report, "alice").cadence).toBe("quiet");
  });

  it("reads a star from 121 days ago as dormant", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: daysAgo(121) })]);
    expect(profileOf(report, "alice").cadence).toBe("dormant");
  });

  it("reads a curator without a usable date as dormant", () => {
    const report = analyze([event("alice", "acme/one", { starredAt: null })]);
    expect(profileOf(report, "alice").cadence).toBe("dormant");
  });
});

describe("analyzeCuratorTrustSignals: discoveries and early gems", () => {
  it("credits a repository only one curator starred to that curator", () => {
    const report = analyze([event("alice", "acme/one"), event("bob", "acme/two")]);
    expect(profileOf(report, "alice").uniqueDiscoveries).toBe(1);
    expect(profileOf(report, "bob").uniqueDiscoveries).toBe(1);
  });

  it("credits the earliest curator of a shared repository", () => {
    const report = analyze([
      event("alice", "acme/one", { starredAt: daysAgo(20) }),
      event("bob", "acme/one", { starredAt: daysAgo(10) }),
    ]);
    expect(profileOf(report, "alice").uniqueDiscoveries).toBe(1);
    expect(profileOf(report, "bob").uniqueDiscoveries).toBe(0);
  });

  it("credits both curators when they share the earliest date", () => {
    const report = analyze([
      event("alice", "acme/one", { starredAt: daysAgo(10) }),
      event("bob", "acme/one", { starredAt: daysAgo(10) }),
    ]);
    expect(profileOf(report, "alice").uniqueDiscoveries).toBe(1);
    expect(profileOf(report, "bob").uniqueDiscoveries).toBe(1);
  });

  it("keeps the earliest star date when the same repository arrives twice", () => {
    const report = analyze([
      event("alice", "acme/one", { starredAt: daysAgo(30) }),
      event("alice", "acme/one", { starredAt: daysAgo(2) }),
      event("bob", "acme/one", { starredAt: daysAgo(20) }),
    ]);
    expect(profileOf(report, "alice").uniqueDiscoveries).toBe(1);
    expect(profileOf(report, "bob").uniqueDiscoveries).toBe(0);
  });

  it("counts early gems among the discoveries", () => {
    const report = analyze([
      event("alice", "acme/low", { repoStars: 100 }),
      event("alice", "acme/mid", { repoStars: 900 }),
      event("alice", "acme/high", { repoStars: 50_000 }),
    ]);
    const profile = profileOf(report, "alice");
    expect(profile.uniqueDiscoveries).toBe(3);
    expect(profile.earlyGemHits).toBe(2);
  });

  it("honours the early star threshold option", () => {
    const events = [
      event("alice", "acme/low", { repoStars: 100 }),
      event("alice", "acme/high", { repoStars: 50_000 }),
    ];
    expect(profileOf(analyze(events), "alice").earlyGemHits).toBe(1);
    expect(profileOf(analyze(events, { earlyStarThreshold: 100 }), "alice").earlyGemHits).toBe(1);
    expect(profileOf(analyze(events, { earlyStarThreshold: 100_000 }), "alice").earlyGemHits).toBe(2);
  });
});

describe("analyzeCuratorTrustSignals: originality and breadth", () => {
  it("keeps every score inside 0..100", () => {
    const report = analyze([
      ...ARCHETYPE_FIXTURES.pioneer.events,
      ...ARCHETYPE_FIXTURES.echo_heavy.events,
      ...ARCHETYPE_FIXTURES.broadcaster.events,
    ]);
    for (const profile of report.profiles) {
      expect(profile.originalityScore).toBeGreaterThanOrEqual(0);
      expect(profile.originalityScore).toBeLessThanOrEqual(100);
      expect(Number.isInteger(profile.originalityScore)).toBe(true);
      expect(profile.topicBreadthScore).toBeGreaterThanOrEqual(0);
      expect(profile.topicBreadthScore).toBeLessThanOrEqual(100);
      expect(Number.isInteger(profile.topicBreadthScore)).toBe(true);
    }
    expect(report.networkDiversityScore).toBeGreaterThanOrEqual(0);
    expect(report.networkDiversityScore).toBeLessThanOrEqual(100);
  });

  it("scores a lone discoverer above a curator inside an echo chamber", () => {
    const report = analyze([
      ...ARCHETYPE_FIXTURES.echo_heavy.events,
      event("solo", "acme/solo-1", { repoStars: 100 }),
      event("solo", "acme/solo-2", { repoStars: 100 }),
      event("solo", "acme/solo-3", { repoStars: 100 }),
      event("solo", "acme/solo-4", { repoStars: 100 }),
      event("solo", "acme/solo-5", { repoStars: 100 }),
    ]);
    expect(profileOf(report, "solo").originalityScore).toBeGreaterThan(
      profileOf(report, "echo-a").originalityScore,
    );
  });

  it("reads an even topic spread as a full breadth score", () => {
    const report = analyze([
      event("alice", "acme/one", { topics: ["a", "b"] }),
      event("alice", "acme/two", { topics: ["c", "d"] }),
      event("alice", "acme/three", { topics: ["e", "f"] }),
      event("alice", "acme/four", { topics: ["g", "h"] }),
    ]);
    expect(profileOf(report, "alice").topicBreadthScore).toBe(100);
  });

  it("reads a single topic as no breadth at all", () => {
    const report = analyze([
      event("alice", "acme/one", { topics: ["cli"] }),
      event("alice", "acme/two", { topics: ["cli"] }),
      event("alice", "acme/three", { topics: ["cli"] }),
    ]);
    expect(profileOf(report, "alice").topicBreadthScore).toBe(0);
  });

  it("reads a curator without topics as no breadth at all", () => {
    const report = analyze([event("alice", "acme/one"), event("alice", "acme/two")]);
    expect(profileOf(report, "alice").topicBreadthScore).toBe(0);
  });

  it("keeps at most three languages and five topics", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 0; index < 8; index++) {
      events.push(
        event("alice", "acme/repo" + index, {
          language: "lang" + index,
          topics: ["topic" + index],
        }),
      );
    }
    const profile = profileOf(analyze(events), "alice");
    expect(profile.topLanguages).toHaveLength(3);
    expect(profile.topTopics).toHaveLength(5);
    expect(profile.topLanguages).toEqual(["lang0", "lang1", "lang2"]);
    expect(profile.topTopics).toEqual([
      "topic0",
      "topic1",
      "topic2",
      "topic3",
      "topic4",
    ]);
  });

  it("unions the topics of a repository across its curators", () => {
    const report = analyze([
      event("alice", "acme/one", { topics: ["cli"] }),
      event("bob", "acme/one", { topics: ["terminal"] }),
    ]);
    expect(profileOf(report, "alice").topTopics).toEqual(["cli", "terminal"]);
    expect(profileOf(report, "bob").topTopics).toEqual(["cli", "terminal"]);
  });
});

describe("analyzeCuratorTrustSignals: overlap and echo chambers", () => {
  it("computes the Jaccard index of a shared pair", () => {
    const report = analyze([
      event("alice", "acme/r1"),
      event("alice", "acme/r2"),
      event("alice", "acme/r3"),
      event("alice", "acme/r4"),
      event("bob", "acme/r1"),
      event("bob", "acme/r2"),
      event("bob", "acme/r3"),
      event("bob", "acme/r5"),
    ]);
    const peer = profileOf(report, "alice").overlapPeers.find((entry) => entry.peerLogin === "bob");
    expect(peer).toBeDefined();
    expect(peer!.sharedRepos).toBe(3);
    expect(peer!.jaccard).toBeCloseTo(0.6, 6);
  });

  it("gives two identical star sets a Jaccard index of one", () => {
    const report = analyze(ARCHETYPE_FIXTURES.echo_heavy.events);
    const peer = profileOf(report, "echo-a").overlapPeers.find(
      (entry) => entry.peerLogin === "echo-b",
    );
    expect(peer!.jaccard).toBe(1);
    expect(peer!.sharedRepos).toBe(5);
  });

  it("lists the heaviest peers first", () => {
    const report = analyze([
      event("alice", "acme/r1"),
      event("alice", "acme/r2"),
      event("alice", "acme/r3"),
      event("alice", "acme/r4"),
      event("bob", "acme/r1"),
      event("bob", "acme/r2"),
      event("bob", "acme/r3"),
      event("bob", "acme/r5"),
      event("carol", "acme/r1"),
      event("carol", "acme/r2"),
      event("carol", "acme/r9"),
      event("carol", "acme/r10"),
    ]);
    const peers = profileOf(report, "alice").overlapPeers;
    expect(peers.map((peer) => peer.peerLogin)).toEqual(["bob", "carol"]);
    expect(peers[0]!.jaccard).toBeGreaterThan(peers[1]!.jaccard);
  });

  it("hides peers below the overlap threshold", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 0; index < 10; index++) events.push(event("alice", "acme/a" + index));
    events.push(event("bob", "acme/a0"));
    const report = analyze(events);
    expect(profileOf(report, "alice").overlapPeers).toHaveLength(0);
    expect(profileOf(report, "bob").overlapPeers).toHaveLength(0);
  });

  it("shows at most five shared repositories in a stable order", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 1; index <= 8; index++) {
      events.push(event("alice", "acme/repo" + index));
      events.push(event("bob", "acme/repo" + index));
    }
    const peer = profileOf(analyze(events), "alice").overlapPeers[0]!;
    expect(peer.sampleSharedRepos).toHaveLength(5);
    expect(peer.sampleSharedRepos).toEqual([
      "acme/repo1",
      "acme/repo2",
      "acme/repo3",
      "acme/repo4",
      "acme/repo5",
    ]);
  });

  it("detects an echo chamber pair", () => {
    const report = analyze(ARCHETYPE_FIXTURES.echo_heavy.events);
    expect(report.echoChamberPairs).toHaveLength(1);
    const pair = report.echoChamberPairs[0]!;
    expect(pair.curatorA).toBe("echo-a");
    expect(pair.curatorB).toBe("echo-b");
    expect(pair.sharedRepos).toBe(5);
    expect(pair.jaccard).toBe(1);
  });

  it("ignores a pair below the echo threshold", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 1; index <= 4; index++) {
      events.push(event("alice", "acme/s" + index));
      events.push(event("bob", "acme/s" + index));
    }
    for (let index = 5; index <= 10; index++) {
      events.push(event("alice", "acme/a" + index));
      events.push(event("bob", "acme/b" + index));
    }
    const report = analyze(events);
    expect(report.echoChamberPairs).toHaveLength(0);
    expect(profileOf(report, "alice").overlapPeers).toHaveLength(1);
  });

  it("ignores a pair that shares too few repositories", () => {
    const report = analyze([
      event("alice", "acme/r1"),
      event("alice", "acme/r2"),
      event("bob", "acme/r1"),
      event("bob", "acme/r2"),
    ]);
    expect(report.echoChamberPairs).toHaveLength(0);
  });

  it("orders the two curators of a pair by login", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 1; index <= 5; index++) {
      events.push(event("zeta", "acme/r" + index));
      events.push(event("alpha", "acme/r" + index));
    }
    const pair = analyze(events).echoChamberPairs[0]!;
    expect(pair.curatorA).toBe("alpha");
    expect(pair.curatorB).toBe("zeta");
  });

  it("lists the curators whose signal went quiet", () => {
    const report = analyze([
      event("alice", "acme/one", { starredAt: daysAgo(200) }),
      event("bob", "acme/two", { starredAt: daysAgo(60) }),
      event("carol", "acme/three", { starredAt: daysAgo(2) }),
    ]);
    expect(report.quietCurators).toEqual(["alice", "bob"]);
  });
});

describe("analyzeCuratorTrustSignals: archetypes", () => {
  it("labels a silent curator as quiet", () => {
    const report = analyze(ARCHETYPE_FIXTURES.quiet.events);
    expect(profileOf(report, "silent-one").archetype).toBe("quiet");
  });

  it("labels a curator that repeats another one as an echo chamber", () => {
    const report = analyze(ARCHETYPE_FIXTURES.echo_heavy.events);
    expect(profileOf(report, "echo-a").archetype).toBe("echo_heavy");
    expect(profileOf(report, "echo-b").archetype).toBe("echo_heavy");
  });

  it("labels a curator that finds early gems alone as a pioneer", () => {
    const report = analyze(ARCHETYPE_FIXTURES.pioneer.events);
    expect(profileOf(report, "pioneer-lead").archetype).toBe("pioneer");
  });

  it("labels a curator with many topics as a broadcaster", () => {
    const report = analyze(ARCHETYPE_FIXTURES.broadcaster.events);
    expect(profileOf(report, "broad-lead").archetype).toBe("broadcaster");
  });

  it("labels a focused curator as a specialist", () => {
    const report = analyze(ARCHETYPE_FIXTURES.specialist.events);
    expect(profileOf(report, "niche-lead").archetype).toBe("specialist");
  });

  it("keeps the archetype and the quiet list in step", () => {
    const report = analyze([
      ...ARCHETYPE_FIXTURES.quiet.events,
      ...ARCHETYPE_FIXTURES.echo_heavy.events,
      ...ARCHETYPE_FIXTURES.pioneer.events,
    ]);
    for (const profile of report.profiles) {
      const isQuiet = profile.cadence === "quiet" || profile.cadence === "dormant";
      expect(profile.archetype === "quiet").toBe(isQuiet);
    }
    expect(report.quietCurators).toContain("silent-one");
  });
});

describe("analyzeCuratorTrustSignals: locales", () => {
  it("gives every locale its own archetype label", () => {
    const labels = LOCALES.map((locale) => {
      const report = analyze(ARCHETYPE_FIXTURES.pioneer.events, { locale });
      return profileOf(report, "pioneer-lead").archetypeLabel;
    });
    expect(new Set(labels).size).toBe(LOCALES.length);
  });

  it("gives every locale its own summary line", () => {
    const summaries = LOCALES.map(
      (locale) => analyze([event("alice", "acme/one")], { locale }).summaryText,
    );
    expect(new Set(summaries).size).toBe(LOCALES.length);
  });

  it("labels every archetype in every locale", () => {
    for (const locale of LOCALES) {
      const labels = new Set<string>();
      for (const fixture of Object.values(ARCHETYPE_FIXTURES)) {
        const report = analyze(fixture.events, { locale });
        expect(report.locale).toBe(locale);
        const label = profileOf(report, fixture.login).archetypeLabel;
        expect(label.length).toBeGreaterThan(0);
        expect(label).not.toBe(fixture.login);
        labels.add(label);
      }
      expect(labels.size).toBe(Object.keys(ARCHETYPE_FIXTURES).length);
    }
  });

  it("never leaks a development code into a label", () => {
    for (const locale of LOCALES) {
      for (const fixture of Object.values(ARCHETYPE_FIXTURES)) {
        const report = analyze(fixture.events, { locale });
        const label = profileOf(report, fixture.login).archetypeLabel;
        expect(label.toLowerCase()).not.toMatch(/pioneer|specialist|broadcaster|quiet|echo_heavy/);
      }
    }
  });

  it("never leaks a development code into the summary", () => {
    for (const locale of LOCALES) {
      const summary = analyze([event("alice", "acme/one")], { locale }).summaryText;
      expect(summary.toLowerCase()).not.toMatch(/pioneer|specialist|broadcaster|echo_heavy/);
      expect(summary.length).toBeGreaterThan(10);
    }
  });

  it("keeps the summary in the requested locale", () => {
    const zhTW = analyze([event("alice", "acme/one")], { locale: "zh-TW" }).summaryText;
    const ja = analyze([event("alice", "acme/one")], { locale: "ja" }).summaryText;
    expect(zhTW).toMatch(/[\u4e00-\u9fff]/);
    expect(ja).toMatch(/[\u3040-\u30ff]/);
  });
});

describe("analyzeCuratorTrustSignals: determinism and scale", () => {
  it("returns the same report for the same input", () => {
    const events = [
      ...ARCHETYPE_FIXTURES.pioneer.events,
      ...ARCHETYPE_FIXTURES.echo_heavy.events,
      event("third-party", "acme/echo-r1", { topics: ["cli"], starredAt: daysAgo(3) }),
    ];
    expect(analyze(events)).toEqual(analyze(events));
  });

  it("does not depend on the order of the events", () => {
    const events: CuratorStarEventInput[] = [];
    for (let index = 0; index < 40; index++) {
      events.push(
        event("curator" + (index % 5), "acme/repo" + index, {
          language: "typescript",
          topics: ["topic" + (index % 4)],
          starredAt: daysAgo(index % 20),
        }),
      );
    }
    const reversed = [...events].reverse();
    expect(analyze(reversed)).toEqual(analyze(events));
  });

  it("never returns NaN or Infinity", () => {
    const report = analyze([
      event("alice", "acme/one", { repoStars: Number.NaN }),
      event("alice", "acme/two", { repoStars: Number.POSITIVE_INFINITY }),
      event("alice", "acme/three", { repoStars: -1 }),
      event("bob", "acme/one", { starredAt: new Date(NOW_MS + 400 * DAY).toISOString() }),
      event("carol", "acme/one", { starredAt: "broken" }),
    ]);
    assertFinite(report, "report");
    expect(() => JSON.stringify(report)).not.toThrow();
  });

  it("handles 100 curators and 5000 events in milliseconds", () => {
    const events: CuratorStarEventInput[] = [];
    for (let repo = 0; repo < 250; repo++) {
      for (let offset = 0; offset < 20; offset++) {
        events.push(
          event("curator" + ((repo + offset) % 100), "acme/repo" + repo, {
            starredAt: daysAgo((repo + offset) % 30),
          }),
        );
      }
    }
    expect(events).toHaveLength(5000);

    // One warm-up call, so the measurement covers the engine and not the
    // one-off cost of the first call into freshly compiled code.
    analyze(events.slice(0, 500));

    const start = performance.now();
    const report = analyze(events);
    const elapsed = performance.now() - start;

    expect(report.curatorCount).toBe(100);
    expect(report.uniqueRepoCount).toBe(250);
    expect(report.echoChamberPairs.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });
});
