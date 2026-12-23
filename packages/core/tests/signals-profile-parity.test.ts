import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildUserInterestProfile,
  computeTasteDiff,
  computeTrending,
  extractRepoFeatures,
  findSimilarLibraryRepos,
  getCachedUserInterestProfile,
  rerankByOwnerTopicDiversity,
  type RepoFeatureVector,
  type UserInterestProfile,
} from "../src/signals.ts";
import type { Repo, StarEvent, TasteMemory } from "../src/types.ts";
import { buildTasteDiffFixture } from "./parityFixture.ts";

// SHA-256 of the full TasteDiff result (items + affinities + repo sets) on
// buildTasteDiffFixture(). Golden snapshot: re-recorded for corpus IDF and
// dual-timescale decay; update it only for intentional scoring changes.
const LEGACY_FIXTURE_DIGEST = "40710bef8b5170dca4a86acbde3ef3b30801fc412a4f27ca35a441dfec2dff7b";

function legacyFindSimilarLibraryRepos(
  cand: RepoFeatureVector,
  profile: UserInterestProfile,
  tastemakerSharedRepos?: Set<string>,
): Array<{ repo: string; score: number }> {
  const similarLibraryRepos: Array<{ repo: string; score: number }> = [];
  for (const [userRepoName, uFeat] of profile.repoFeatures) {
    let sharedTopics = 0;
    const sharedTopicSet = new Set<string>();
    for (const t of cand.topics) {
      if (uFeat.topics.has(t)) {
        sharedTopics++;
        sharedTopicSet.add(t);
      }
    }

    let sharedTerms = 0;
    for (const term of cand.terms) {
      if (sharedTopicSet.has(term)) continue;
      if (uFeat.terms.has(term) || uFeat.topics.has(term)) {
        sharedTerms++;
      }
    }

    if (sharedTopics === 0 && sharedTerms === 0) continue;

    const sameLang = Boolean(cand.language && cand.language === uFeat.language);
    const socialTieBreaker = tastemakerSharedRepos?.has(userRepoName) ? 0.15 : 0;
    const simScore = sharedTopics * 3 + sharedTerms * 1.5 + (sameLang ? 1 : 0) + socialTieBreaker;
    similarLibraryRepos.push({ repo: userRepoName, score: simScore });
  }
  similarLibraryRepos.sort((a, b) => b.score - a.score || a.repo.localeCompare(b.repo));
  return similarLibraryRepos;
}

interface LegacyDiversityItem {
  repo: string;
  score: number;
  extra: number;
}

function legacyRerankByOwnerTopicDiversity<T extends LegacyDiversityItem>(
  items: T[],
  getPrimaryTopic: (item: T) => string,
  round: (n: number) => number,
  tieBreak?: (a: T, b: T) => number,
): T[] {
  if (items.length <= 2) return items;
  const remaining = items.map((item) => ({ ...item }));
  const selected: T[] = [];
  const ownerCounts = new Map<string, number>();
  let lastPrimaryTopic = "";
  let consecutiveTopicRun = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestEffectiveScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const owner = (cand.repo.split("/", 2)[0] ?? "").toLowerCase();
      const ownerCount = ownerCounts.get(owner) ?? 0;
      const ownerPenalty = ownerCount >= 2 ? Math.pow(0.65, ownerCount - 1) : 1.0;
      const primaryTopic = getPrimaryTopic(cand);
      const topicPenalty =
        primaryTopic && primaryTopic === lastPrimaryTopic && consecutiveTopicRun >= 3 ? 0.8 : 1.0;
      const effectiveScore = cand.score * ownerPenalty * topicPenalty;
      const best = remaining[bestIdx];
      const cmp = tieBreak ? tieBreak(cand, best) : cand.repo.localeCompare(best.repo);
      if (effectiveScore > bestEffectiveScore || (effectiveScore === bestEffectiveScore && cmp < 0)) {
        bestIdx = i;
        bestEffectiveScore = effectiveScore;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    chosen.score = round(bestEffectiveScore);
    selected.push(chosen);
    const chosenOwner = (chosen.repo.split("/", 2)[0] ?? "").toLowerCase();
    ownerCounts.set(chosenOwner, (ownerCounts.get(chosenOwner) ?? 0) + 1);
    const chosenTopic = getPrimaryTopic(chosen);
    if (chosenTopic && chosenTopic === lastPrimaryTopic) consecutiveTopicRun++;
    else {
      lastPrimaryTopic = chosenTopic;
      consecutiveTopicRun = chosenTopic ? 1 : 0;
    }
  }
  return selected;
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

const LIB_TOPICS = ["ai-agents", "mcp", "cli", "pdf", "self-hosted", "devtools", "wasm", "editor"];
const LIB_TERMS = ["agent", "debugger", "viewer", "compiler", "renderer", "workflow", "testing", "audio"];
const LIB_LANGS = ["TypeScript", "Rust", "Python", "Go", ""];

function pick<T>(rnd: () => number, list: readonly T[]): T {
  return list[Math.floor(rnd() * list.length)];
}

function randomRepo(rnd: () => number, fullName: string): Repo {
  const topics = new Set<string>();
  const topicCount = Math.floor(rnd() * 4);
  for (let i = 0; i < topicCount; i++) topics.add(pick(rnd, LIB_TOPICS));
  const desc: string[] = [];
  const wordCount = 1 + Math.floor(rnd() * 5);
  for (let i = 0; i < wordCount; i++) desc.push(pick(rnd, LIB_TERMS));
  return {
    fullName,
    description: desc.join(" "),
    language: pick(rnd, LIB_LANGS),
    stars: 50 + Math.floor(rnd() * 2000),
    topics: [...topics],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function mkRepo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "Test project",
    language: "TypeScript",
    stars: 200,
    topics: ["devtools"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function fullResultDigest(result: ReturnType<typeof computeTasteDiff>): string {
  const payload = {
    items: result.items,
    affinities: result.affinities,
    myRepos: [...result.myRepos].sort(),
    mySignalRepos: [...result.mySignalRepos].sort(),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

describe("TasteDiff profile split & indexed matching parity", () => {
  it("matches the legacy quadratic similarity scan on randomized profiles and candidates", () => {
    let compared = 0;
    let nonEmpty = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const rnd = mulberry32(seed);
      const repos: Record<string, Repo> = {};
      const names: string[] = [];
      const libCount = 6 + Math.floor(rnd() * 40);
      const candCount = 8;
      for (let i = 0; i < libCount + candCount; i++) {
        const fullName = `owner${i % 7}/repo-${i}`;
        names.push(fullName);
        repos[fullName] = randomRepo(rnd, fullName);
      }
      const signalRepos = new Set(names.slice(0, libCount));
      const keptRepos = new Set(
        names.slice(0, libCount).filter(() => rnd() < 0.25),
      );
      const memory: TasteMemory = {
        summary: "",
        updatedAt: "2026-12-15T00:00:00Z",
        source: "manual",
        preferences: [
          {
            id: "pref",
            label: "Prefer",
            kind: "prefer",
            keywords: [pick(rnd, LIB_TOPICS)],
            enabled: true,
            origin: "manual",
          },
        ],
      };

      for (const excludeCuratedLists of [true, false]) {
        const profile = buildUserInterestProfile({
          signalRepos,
          keptRepos,
          repos,
          tasteMemory: memory,
          excludeCuratedLists,
        });
        for (const candName of names.slice(libCount)) {
          const candFeat = extractRepoFeatures(candName, repos[candName], excludeCuratedLists);
          const shared = new Set(names.slice(0, libCount).filter(() => rnd() < 0.15));
          const legacy = legacyFindSimilarLibraryRepos(candFeat, profile, shared);
          const indexed = findSimilarLibraryRepos(candFeat, profile, shared);
          expect(indexed).toEqual(legacy);
          compared++;
          if (legacy.length > 0) nonEmpty++;
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
    expect(nonEmpty).toBeGreaterThan(0);
  });

  it("matches the legacy O(n^2) diversity rerank on randomized inputs including ties", () => {
    const RANK_TOPICS = ["", "cli", "pdf", "mcp", "ai-agents", "wasm"];
    const customTieBreak = (a: LegacyDiversityItem, b: LegacyDiversityItem): number =>
      a.extra === b.extra ? a.repo.localeCompare(b.repo) : b.extra - a.extra;
    for (let seed = 1; seed <= 30; seed++) {
      const rnd = mulberry32(500 + seed);
      const count = 3 + Math.floor(rnd() * 80);
      const items: LegacyDiversityItem[] = [];
      for (let i = 0; i < count; i++) {
        items.push({
          repo: `owner${Math.floor(rnd() * 6)}/repo-${i}`,
          score: 1 + Math.floor(rnd() * 10) * 0.25,
          extra: Math.floor(rnd() * 4),
        });
      }
      const getTopic = (item: LegacyDiversityItem) => RANK_TOPICS[item.repo.length % RANK_TOPICS.length];
      const round = (n: number) => Math.round(n * 10000) / 10000;
      // Topic must be a deterministic function of item; use extra as topic index for richer mixes.
      const getTopic2 = (item: LegacyDiversityItem) => RANK_TOPICS[item.extra];
      expect(
        rerankByOwnerTopicDiversity(items, getTopic2, round),
      ).toEqual(legacyRerankByOwnerTopicDiversity(items, getTopic2, round));
      expect(
        rerankByOwnerTopicDiversity(items, getTopic2, round, customTieBreak),
      ).toEqual(legacyRerankByOwnerTopicDiversity(items, getTopic2, round, customTieBreak));
      expect(
        rerankByOwnerTopicDiversity(items, getTopic, round),
      ).toEqual(legacyRerankByOwnerTopicDiversity(items, getTopic, round));
    }
  });

  it("reuses the cached interest profile only when library, preferences, or version change", () => {
    const repos: Record<string, Repo> = {
      "a/one": mkRepo("a/one", { topics: ["cli", "mcp"] }),
      "a/two": mkRepo("a/two", { topics: ["pdf"], language: "Rust" }),
    };
    const memory1: TasteMemory = {
      summary: "",
      updatedAt: "2026-12-01T00:00:00Z",
      source: "manual",
      preferences: [
        { id: "p1", label: "CLI", kind: "prefer", keywords: ["cli"], enabled: true, origin: "manual" },
      ],
    };
    const memory2: TasteMemory = {
      ...memory1,
      updatedAt: "2026-12-02T00:00:00Z",
      preferences: [
        { id: "p1", label: "CLI", kind: "prefer", keywords: ["cli", "pdf"], enabled: true, origin: "manual" },
      ],
    };

    const base = getCachedUserInterestProfile({
      signalRepos: new Set(["a/one"]),
      repos,
      tasteMemory: memory1,
    });
    // A fresh Set instance with identical membership reuses the cached profile.
    const same = getCachedUserInterestProfile({
      signalRepos: ["a/one"],
      repos,
      tasteMemory: memory1,
    });
    expect(same).toBe(base);

    // Version mismatch forces a rebuild, and matching version reuses that build.
    const v1 = getCachedUserInterestProfile({
      signalRepos: ["a/one"],
      repos,
      tasteMemory: memory1,
      version: "v1",
    });
    expect(v1).not.toBe(base);
    const v1Again = getCachedUserInterestProfile({
      signalRepos: ["a/one"],
      repos,
      tasteMemory: memory1,
      version: "v1",
    });
    expect(v1Again).toBe(v1);
    const v2 = getCachedUserInterestProfile({
      signalRepos: ["a/one"],
      repos,
      tasteMemory: memory1,
      version: "v2",
    });
    expect(v2).not.toBe(v1);

    // Library membership change invalidates.
    const grown = getCachedUserInterestProfile({
      signalRepos: ["a/one", "a/two"],
      repos,
      tasteMemory: memory1,
    });
    expect(grown).not.toBe(v2);
    const grownAgain = getCachedUserInterestProfile({
      signalRepos: new Set(["a/one", "a/two"]),
      repos,
      tasteMemory: memory1,
    });
    expect(grownAgain).toBe(grown);

    // Preference content change invalidates even with identical repr-like inputs.
    const prefChanged = getCachedUserInterestProfile({
      signalRepos: ["a/one", "a/two"],
      repos,
      tasteMemory: memory2,
    });
    expect(prefChanged).not.toBe(grown);

    // A new repo catalog reference is a cache miss.
    const reposCopy = { ...repos };
    const newCatalog = getCachedUserInterestProfile({
      signalRepos: ["a/one", "a/two"],
      repos: reposCopy,
      tasteMemory: memory2,
    });
    expect(newCatalog).not.toBe(prefChanged);
  });

  it("returns identical full TasteDiff/Trending output with internal, cached, and prebuilt profiles", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rnd = mulberry32(1000 + seed);
      const repos: Record<string, Repo> = {};
      for (let i = 0; i < 60; i++) {
        const fullName = `org${i % 9}/tool-${i}`;
        repos[fullName] = mkRepo(fullName, {
          topics: [pick(rnd, LIB_TOPICS), ...(rnd() < 0.5 ? [pick(rnd, LIB_TOPICS)] : [])],
          description: `${pick(rnd, LIB_TERMS)} ${pick(rnd, LIB_TERMS)} ${pick(rnd, LIB_TERMS)}`,
          language: pick(rnd, LIB_LANGS.filter(Boolean)),
          stars: 20 + Math.floor(rnd() * 3000),
          pushedAt: rnd() < 0.2 ? "2024-01-01T00:00:00Z" : "2026-12-10T00:00:00Z",
        });
      }
      const names = Object.keys(repos);
      const tastemakers = [0, 1, 2, 3].map((i) => ({
        login: `tm${i}`,
        note: "",
        weight: 0.8 + i * 0.2,
      }));
      const events: StarEvent[] = [];
      for (let i = 0; i < 120; i++) {
        events.push({
          login: pick(rnd, ["tm0", "tm1", "tm2", "tm3"]),
          repo: pick(rnd, names),
          starredAt: `2026-12-${String(1 + Math.floor(rnd() * 19)).padStart(2, "0")}T00:00:00Z`,
          starsWhenSeen: 100,
        });
      }
      for (let i = 0; i < 12; i++) {
        events.push({
          login: "me",
          repo: pick(rnd, names),
          starredAt: `2026-11-${String(1 + Math.floor(rnd() * 19)).padStart(2, "0")}T00:00:00Z`,
          starsWhenSeen: 100,
        });
      }
      const keptRepos = new Set(names.filter(() => rnd() < 0.1));
      const memory: TasteMemory = {
        summary: "",
        updatedAt: "2026-12-15T00:00:00Z",
        source: "manual",
        preferences: [
          { id: "p1", label: "Agents", kind: "prefer", keywords: ["agent"], enabled: true, origin: "manual" },
          { id: "p2", label: "Audio", kind: "avoid", keywords: ["audio"], enabled: true, origin: "manual" },
        ],
      };
      const opts = {
        repos,
        tasteMemory: memory,
        keptRepos,
        now: new Date("2026-12-20T00:00:00Z"),
      };
      const baseline = computeTasteDiff(events, "me", tastemakers, opts);
      const cachedAgain = computeTasteDiff(events, "me", tastemakers, opts);
      expect(cachedAgain).toEqual(baseline);

      const explicitProfile = buildUserInterestProfile({
        signalRepos: baseline.mySignalRepos,
        keptRepos,
        repos,
        tasteMemory: memory,
        excludeCuratedLists: true,
      });
      const withProfile = computeTasteDiff(events, "me", tastemakers, {
        ...opts,
        profile: explicitProfile,
      });
      expect(withProfile).toEqual(baseline);

      const pool = names.slice(0, 25);
      const trendingBase = computeTrending(pool, repos, {
        myRepos: baseline.myRepos,
        keptRepos,
        tasteMemory: memory,
        now: opts.now,
      });
      const trendingProfile = buildUserInterestProfile({
        signalRepos: baseline.myRepos,
        keptRepos,
        repos,
        tasteMemory: memory,
        excludeCuratedLists: true,
      });
      const trendingWithProfile = computeTrending(pool, repos, {
        myRepos: baseline.myRepos,
        keptRepos,
        tasteMemory: memory,
        now: opts.now,
        profile: trendingProfile,
      });
      expect(trendingWithProfile).toEqual(trendingBase);
    }
  });

  it("matches the recorded output on a deterministic random fixture", () => {
    const fixture = buildTasteDiffFixture();
    const result = computeTasteDiff(fixture.events, fixture.me, fixture.tastemakers, {
      repos: fixture.repos,
      tasteMemory: fixture.tasteMemory,
      keptRepos: fixture.keptRepos,
      now: fixture.now,
    });
    expect(result.items.length).toBeGreaterThan(0);
    expect(fullResultDigest(result)).toBe(LEGACY_FIXTURE_DIGEST);
  });
});
