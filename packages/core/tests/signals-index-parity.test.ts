import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createDemoState } from "../src/demo/snapshot.ts";
import {
  buildRepoEventIndex,
  computeConsensus,
  computeGems,
  type ConsensusOptions,
  type GemOptions,
} from "../src/signals.ts";
import type { Repo, StarEvent } from "../src/types.ts";
import { buildTasteDiffFixture } from "./parityFixture.ts";

// SHA-256 digests of the full consensus/gems outputs produced by the
// pre-index implementation (HEAD 81e4dd0) on the deterministic fixtures below.
const LEGACY_FIXTURE_CONSENSUS_DIGEST =
  "06e039a11e8e1e2df9c79970abff380a82a3ef4da68a116ea75f274fbdb8d626";
const LEGACY_FIXTURE_GEMS_DIGEST =
  "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945";
const LEGACY_DEMO_COMBINED_DIGEST =
  "99bdf3cee0d6a15b03ce0b7d2b50c03cc298eb15b4ff895e2d1358418e610d65";

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rnd: () => number, list: readonly T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

function offsetIso(baseMs: number, offsetMinutes: number): string {
  const local = new Date(baseMs + offsetMinutes * 60_000);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  return `${local.toISOString().slice(0, 19)}${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

interface RandomDataset {
  events: StarEvent[];
  repos: Record<string, Repo>;
  excludeRepos: Set<string>;
}

function buildRandomDataset(seed: number): RandomDataset {
  const rnd = mulberry32(seed);
  const repos: Record<string, Repo> = {};
  const names: string[] = [];
  for (let i = 0; i < 60; i++) {
    const owner = pick(rnd, ["org", "labs", "indie", "tm0", "alice"]);
    const fullName = `${owner}/repo-${i}`;
    names.push(fullName);
    repos[fullName] = {
      fullName,
      description: pick(rnd, [
        "A practical developer tool",
        "A curated list of awesome things",
        "personal dotfiles and notes",
        "proof of concept exploit",
      ]),
      language: pick(rnd, ["TypeScript", "Rust", "Go", "Python", ""]),
      stars: 5 + Math.floor(rnd() * 2000),
      topics: rnd() < 0.2 ? ["awesome-list"] : rnd() < 0.2 ? ["cli"] : [],
      createdAt: "2025-01-01T00:00:00Z",
      pushedAt: rnd() < 0.15 ? "2024-01-01T00:00:00Z" : "2026-12-01T00:00:00Z",
      archived: rnd() < 0.05,
      htmlUrl: `https://github.com/${fullName}`,
    };
  }

  const logins = ["tm0", "tm1", "tm2", "TM3", "alice", "Alice", "bob", "me"];
  const anchorMs = Date.parse("2026-12-18T00:00:00.000Z");
  const events: StarEvent[] = [];
  for (let i = 0; i < 260; i++) {
    const login = pick(rnd, logins);
    let repo = pick(rnd, names);
    if (rnd() < 0.08) {
      // Self-starred repos are filtered by grouping; exercise case variants.
      const owner = rnd() < 0.5 ? login : login.toLowerCase();
      repo = `${owner}/own-${i}`;
    } else if (rnd() < 0.05) {
      repo = names[0];
    }

    const r = rnd();
    let starredAt: string;
    if (r < 0.04) {
      starredAt = pick(rnd, ["not-a-date", "", "2026-13-40T00:00:00Z"]);
    } else if (r < 0.35) {
      const baseMs = anchorMs - Math.floor(rnd() * 20 * 86_400_000);
      starredAt = offsetIso(baseMs, pick(rnd, [-330, -300, -60, 120, 330, 0]));
    } else {
      const baseMs = anchorMs - Math.floor(rnd() * 30 * 86_400_000);
      starredAt = new Date(Math.floor(baseMs / 3_600_000) * 3_600_000).toISOString();
    }

    events.push({
      login,
      repo,
      starredAt,
      starsWhenSeen: rnd() < 0.2 ? null : 10 + Math.floor(rnd() * 1500),
    });
  }

  const excludeRepos = new Set<string>([names[0], names[3]]);
  return { events, repos, excludeRepos };
}

function fixtureOptions() {
  const fixture = buildTasteDiffFixture();
  const myRepos = new Set(
    fixture.events.filter((e) => e.login === fixture.me).map((e) => e.repo),
  );
  const weights = Object.fromEntries(
    fixture.tastemakers.map((tm) => [tm.login, tm.weight]),
  );
  const consensus: ConsensusOptions = {
    weights,
    excludeRepos: myRepos,
    repos: fixture.repos,
    now: fixture.now,
    windowDays: 14,
    minTastemakers: 2,
    sinceIso: "2026-10-15T00:00:00.000Z",
    excludeCuratedLists: true,
    excludeImpractical: true,
  };
  const gems: GemOptions = {
    weights,
    excludeRepos: myRepos,
    repos: fixture.repos,
    now: fixture.now,
    minStars: 10,
    maxStars: 5000,
    sinceIso: "2026-10-15T00:00:00.000Z",
    excludePersonal: true,
    excludeCuratedLists: true,
    excludeImpractical: true,
    excludeOwners: [],
    excludeOwnOrgs: true,
    userOrgs: {},
  };
  return { fixture, consensus, gems };
}

describe("Shared repo event index parity", () => {
  it("matches the pre-index digest for fixture and demo data with or without a prebuilt index", () => {
    const { fixture, consensus: consensusOpts, gems: gemsOpts } = fixtureOptions();
    const baseConsensus = computeConsensus(fixture.events, consensusOpts);
    const baseGems = computeGems(fixture.events, gemsOpts);
    expect(digest(baseConsensus)).toBe(LEGACY_FIXTURE_CONSENSUS_DIGEST);
    expect(digest(baseGems)).toBe(LEGACY_FIXTURE_GEMS_DIGEST);

    const index = buildRepoEventIndex(fixture.events, consensusOpts.excludeRepos);
    const indexedConsensus = computeConsensus(fixture.events, { ...consensusOpts, index });
    const indexedGems = computeGems(fixture.events, { ...gemsOpts, index });
    expect(digest(indexedConsensus)).toBe(digest(baseConsensus));
    expect(digest(indexedGems)).toBe(digest(baseGems));

    const demo = createDemoState();
    const demoMyRepos = new Set(
      demo.events.filter((e) => e.login === demo.config.me).map((e) => e.repo),
    );
    const demoWeights = Object.fromEntries(
      demo.config.tastemakers.map((tm) => [tm.login, tm.weight]),
    );
    const demoNow = new Date("2026-12-20T00:00:00Z");
    const demoConsensusOpts: ConsensusOptions = {
      weights: demoWeights,
      excludeRepos: demoMyRepos,
      repos: demo.repos,
      now: demoNow,
      windowDays: 14,
      minTastemakers: 2,
      sinceIso: null,
      excludeCuratedLists: true,
      excludeImpractical: true,
    };
    const demoGemOpts: GemOptions = {
      weights: demoWeights,
      excludeRepos: demoMyRepos,
      repos: demo.repos,
      now: demoNow,
      minStars: demo.config.gems.minStars,
      maxStars: 1000,
      sinceIso: null,
      excludePersonal: demo.config.gems.excludePersonal ?? true,
      excludeCuratedLists: demo.config.gems.excludeCuratedLists ?? true,
      excludeImpractical: demo.config.gems.excludeImpractical ?? true,
      personalPatterns: demo.config.gems.personalPatterns,
      excludeOwners: demo.config.gems.excludeOwners,
      userOrgs: demo.userOrgs,
      excludeOwnOrgs: demo.config.gems.excludeOwnOrgs ?? true,
    };
    const demoBase = {
      consensus: computeConsensus(demo.events, demoConsensusOpts),
      gems: computeGems(demo.events, demoGemOpts),
    };
    expect(digest(demoBase)).toBe(LEGACY_DEMO_COMBINED_DIGEST);

    const demoIndex = buildRepoEventIndex(demo.events, demoMyRepos);
    const demoIndexed = {
      consensus: computeConsensus(demo.events, { ...demoConsensusOpts, index: demoIndex }),
      gems: computeGems(demo.events, { ...demoGemOpts, index: demoIndex }),
    };
    expect(digest(demoIndexed)).toBe(digest(demoBase));
    expect(digest(demoIndexed.consensus)).toBe(digest(demoBase.consensus));
    expect(digest(demoIndexed.gems)).toBe(digest(demoBase.gems));
  });

  it("matches hash-for-hash on randomized datasets including offsets, ties, invalid dates, and own repos", () => {
    let compared = 0;
    let nonEmptyConsensus = 0;
    let nonEmptyGems = 0;

    for (let seed = 1; seed <= 24; seed++) {
      const rnd = mulberry32(10_000 + seed);
      const { events, repos, excludeRepos } = buildRandomDataset(seed);
      const weights: Record<string, number> = {
        tm0: 1,
        tm1: 1.5,
        TM2: 0.75,
        TM3: 1,
        alice: 1.25,
      };
      const now = seed % 5 === 0 ? undefined : new Date("2026-12-20T00:00:00Z");
      const sinceIso = seed % 2 === 0 ? "2026-11-20T00:00:00.000Z" : null;
      const consensusOpts: ConsensusOptions = {
        weights,
        excludeRepos,
        repos,
        now,
        windowDays: pick(rnd, [7, 14, 21]),
        minTastemakers: pick(rnd, [1, 2, 3]),
        sinceIso,
        excludeCuratedLists: seed % 3 !== 0,
        excludeImpractical: seed % 4 !== 0,
      };
      const gemsOpts: GemOptions = {
        weights,
        excludeRepos,
        repos,
        now,
        minStars: pick(rnd, [10, 20, 50]),
        maxStars: pick(rnd, [800, 1500, 5000]),
        maxPerTastemaker: pick(rnd, [0, 2, 3]),
        topDiversityLimit: pick(rnd, [5, 12, 20]),
        sinceIso,
        excludePersonal: seed % 2 === 0,
        excludeCuratedLists: seed % 3 !== 0,
        excludeImpractical: seed % 4 !== 0,
        personalPatterns: null,
        excludeOwners: seed % 4 === 0 ? ["org"] : [],
        userOrgs: { tm0: ["labs"], Alice: ["indie"] },
        excludeOwnOrgs: seed % 3 !== 0,
      };

      const baseConsensus = computeConsensus(events, consensusOpts);
      const baseGems = computeGems(events, gemsOpts);

      const index = buildRepoEventIndex(events, excludeRepos);
      const indexedConsensus = computeConsensus(events, { ...consensusOpts, index });
      const indexedGems = computeGems(events, { ...gemsOpts, index });
      expect(digest(indexedConsensus), `consensus seed ${seed}`).toBe(
        digest(baseConsensus),
      );
      expect(digest(indexedGems), `gems seed ${seed}`).toBe(digest(baseGems));

      // Reusing the same index must neither mutate it nor drift on a second call.
      const reusedConsensus = computeConsensus(events, {
        ...consensusOpts,
        windowDays: consensusOpts.windowDays === 7 ? 14 : 7,
        index,
      });
      expect(digest(reusedConsensus), `reused consensus seed ${seed}`).toBe(
        digest(
          computeConsensus(events, {
            ...consensusOpts,
            windowDays: consensusOpts.windowDays === 7 ? 14 : 7,
          }),
        ),
      );

      compared++;
      if (baseConsensus.length > 0) nonEmptyConsensus++;
      if (baseGems.length > 0) nonEmptyGems++;
    }

    expect(compared).toBe(24);
    expect(nonEmptyConsensus).toBeGreaterThan(0);
    expect(nonEmptyGems).toBeGreaterThan(0);
  });

  it("handles empty, invalid, and fully excluded event lists consistently", () => {
    const emptyIndex = buildRepoEventIndex([], new Set());
    expect(emptyIndex.validEventCount).toBe(0);
    expect(emptyIndex.groups.size).toBe(0);
    expect(computeConsensus([], { index: emptyIndex })).toEqual([]);
    expect(computeGems([], { index: emptyIndex })).toEqual([]);

    const invalid: StarEvent[] = [
      { login: "a", repo: "x/y", starredAt: "not-a-date", starsWhenSeen: 100 },
      { login: "b", repo: "x/y", starredAt: "", starsWhenSeen: 100 },
    ];
    const invalidIndex = buildRepoEventIndex(invalid, new Set());
    expect(invalidIndex.validEventCount).toBe(0);
    expect(invalidIndex.maxEventMs).toBe(-Infinity);
    expect(computeConsensus(invalid, { index: invalidIndex })).toEqual([]);
    expect(computeGems(invalid, { index: invalidIndex })).toEqual([]);

    const excludedEvents: StarEvent[] = [
      { login: "a", repo: "a/one", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 100 },
      { login: "b", repo: "a/one", starredAt: "2026-12-02T00:00:00Z", starsWhenSeen: 100 },
    ];
    const exclude = new Set(["a/one"]);
    const excludedIndex = buildRepoEventIndex(excludedEvents, exclude);
    expect(excludedIndex.validEventCount).toBe(2);
    expect(excludedIndex.groups.size).toBe(0);
    expect(computeConsensus(excludedEvents, { excludeRepos: exclude, index: excludedIndex })).toEqual(
      [],
    );
    expect(computeGems(excludedEvents, { excludeRepos: exclude, index: excludedIndex })).toEqual([]);
  });
});
