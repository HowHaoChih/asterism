import { describe, expect, it } from "vitest";
import {
  buildCorpusIdf,
  computeConsensus,
  computeGems,
  computeTasteFingerprint,
  computeTrending,
  dualTimescaleWeight,
  timestampWeight,
} from "../src/signals.ts";
import { computeStarVelocity, createTriageTools } from "../src/agent/tools.ts";
import {
  discoverPeople,
  isBotAccount,
  selectSeedTastemakers,
} from "../src/discovery.ts";
import { GitHubClient } from "../src/github.ts";
import type { HttpPort, HttpRequest, HttpResponse } from "../src/ports.ts";
import type { Repo, StarEvent, Tastemaker } from "../src/types.ts";

const MS_PER_DAY = 86_400_000;

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A focused developer tool",
    language: "TypeScript",
    stars: 1200,
    topics: ["devtools"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function event(login: string, repoName: string, starredAt: string): StarEvent {
  return { login, repo: repoName, starredAt, starsWhenSeen: 100 };
}

function jsonRes(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: {},
    text: typeof body === "string" ? body : JSON.stringify(body),
  };
}

/** HTTP port that always answers with the given raw body. */
function rawHttp(text: string, status = 200): HttpPort {
  return {
    async request(_req: HttpRequest) {
      return jsonRes(status, text);
    },
  };
}

describe("Core edge cases: empty and degenerate inputs", () => {
  it("returns empty results for an empty repo collection without throwing", () => {
    expect(computeConsensus([])).toEqual([]);
    expect(computeGems([])).toEqual([]);
    expect(buildCorpusIdf({}).size).toBe(0);
    expect(computeTasteFingerprint([], {})).toEqual({
      languages: [],
      topics: [],
      total: 0,
    });
    const trending = computeTrending([], {});
    expect(trending.global).toEqual([]);
    expect(trending.tailored).toEqual([]);
  });

  it("ignores events whose timestamps are all invalid", () => {
    const events: StarEvent[] = [
      event("alice", "acme/tool", "not-a-date"),
      event("bob", "acme/tool", ""),
      event("carol", "acme/other", "also-not-a-date"),
    ];
    expect(computeConsensus(events)).toEqual([]);
    expect(computeGems(events)).toEqual([]);
    // A valid pair in the same batch still survives the invalid ones.
    const mixed = [
      ...events,
      event("alice", "acme/tool", "2026-12-01T00:00:00Z"),
      event("bob", "acme/tool", "2026-12-02T00:00:00Z"),
    ];
    expect(computeConsensus(mixed).length).toBe(1);
  });

  it("stays deterministic and finite for extreme star counts", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    const huge = repo("acme/huge", { stars: 1e7, createdAt: "2026-12-20T00:00:00Z" });
    const velocity = computeStarVelocity(huge, now);
    expect(Number.isFinite(velocity.starsPerDay)).toBe(true);
    expect(velocity.stars).toBe(1e7);
    expect(velocity.level).toBe("viral");

    const repos = { "acme/huge": huge };
    const trending = computeTrending(["acme/huge"], repos, { now });
    expect(Number.isFinite(trending.global[0].starsPerDay)).toBe(true);
    expect(trending.global[0].starsPerDay).toBeGreaterThan(0);

    // The same input always yields the same output.
    expect(computeTrending(["acme/huge"], repos, { now }).global).toEqual(trending.global);
  });

  it("does not amplify noise for a degenerate corpus IDF", () => {
    // Below the 5-repo minimum the table stays empty so terms weigh a flat 1.0.
    expect(buildCorpusIdf({}).size).toBe(0);
    expect(buildCorpusIdf({ "a/b": repo("a/b") }).size).toBe(0);
    const four: Record<string, Repo> = {
      "a/b": repo("a/b"),
      "c/d": repo("c/d"),
      "e/f": repo("e/f"),
      "g/h": repo("g/h"),
    };
    expect(buildCorpusIdf(four).size).toBe(0);

    // At the threshold the table is populated and every weight stays in range.
    const five: Record<string, Repo> = { ...four, "i/j": repo("i/j") };
    const idf = buildCorpusIdf(five);
    expect(idf.size).toBeGreaterThan(0);
    for (const weight of idf.values()) {
      expect(weight).toBeGreaterThanOrEqual(0.5);
      expect(weight).toBeLessThanOrEqual(2.2);
    }
  });
});

describe("Core edge cases: dual-timescale decay guards", () => {
  it("clamps negative ages and rejects non-finite ages", () => {
    expect(dualTimescaleWeight(0)).toBe(1);
    expect(dualTimescaleWeight(-100)).toBe(1);
    expect(dualTimescaleWeight(Number.NaN)).toBe(0.6);
    expect(dualTimescaleWeight(Number.POSITIVE_INFINITY)).toBe(0.6);
    expect(dualTimescaleWeight(Number.NEGATIVE_INFINITY)).toBe(0.6);

    const ancient = dualTimescaleWeight(100_000);
    expect(ancient).toBeGreaterThanOrEqual(0.15);
    expect(ancient).toBeLessThanOrEqual(1);
  });

  it("treats future timestamps as brand new and unparsable ones as undated", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    const future = new Date(now.getTime() + 5 * MS_PER_DAY).toISOString();
    expect(timestampWeight(future, now)).toBe(1);
    expect(timestampWeight("not-a-date", now)).toBe(0.6);
    expect(timestampWeight(undefined, now)).toBe(0.6);
    expect(timestampWeight(now.toISOString(), now)).toBe(1);
  });
});

describe("Core edge cases: check_community_buzz tolerates malformed responses", () => {
  const target = repo("acme/tool");

  it("survives a malformed GitHub issues body", async () => {
    const github = new GitHubClient({ http: rawHttp("<html>not json</html>") });
    const tools = createTriageTools({
      repo: target,
      userLibraryRepos: [],
      collectedEvidence: [],
      github,
      http: rawHttp(JSON.stringify({ hits: [] })),
    });
    const buzz = tools.find((t) => t.name === "check_community_buzz")!;

    const result = await buzz.execute({}, { remainingMs: 5_000, step: 1 });
    const data = result.data as { hotIssues: unknown[]; hackerNews: unknown[] };
    expect(data.hotIssues).toEqual([]);
    expect(data.hackerNews).toEqual([]);
  });

  it("survives a malformed Hacker News body", async () => {
    const github = new GitHubClient({ http: rawHttp(JSON.stringify([])) });
    const tools = createTriageTools({
      repo: target,
      userLibraryRepos: [],
      collectedEvidence: [],
      github,
      http: rawHttp("{not json at all"),
    });
    const buzz = tools.find((t) => t.name === "check_community_buzz")!;

    const result = await buzz.execute({}, { remainingMs: 5_000, step: 1 });
    const data = result.data as { hotIssues: unknown[]; hackerNews: unknown[] };
    expect(data.hotIssues).toEqual([]);
    expect(data.hackerNews).toEqual([]);
  });

  it("keeps working without any transport at all", async () => {
    const tools = createTriageTools({
      repo: target,
      userLibraryRepos: [],
      collectedEvidence: [],
    });
    const buzz = tools.find((t) => t.name === "check_community_buzz")!;
    const result = await buzz.execute({}, { remainingMs: 5_000, step: 1 });
    const data = result.data as { hotIssues: unknown[]; hackerNews: unknown[] };
    expect(data.hotIssues).toEqual([]);
    expect(data.hackerNews).toEqual([]);
  });

  it("computes star velocity without a usable creation date", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    const subject = repo("acme/tool", { stars: 5_000, createdAt: "" });
    const velocity = computeStarVelocity(subject, now);
    expect(velocity.ageDays).toBeNull();
    expect(velocity.starsPerDay).toBeNull();
    expect(velocity.level).toBe("unknown");
  });
});

describe("Core edge cases: discovery with empty or bot-only candidates", () => {
  const emptyHttp: HttpPort = {
    async request() {
      return jsonRes(200, []);
    },
  };

  it("selects no seed tastemakers from an empty list", () => {
    expect(selectSeedTastemakers([], [], 5)).toEqual([]);
    expect(selectSeedTastemakers([{ login: "alice", note: "", weight: 1 }], [], 0)).toEqual([]);
  });

  it("classifies bot accounts deterministically", () => {
    expect(isBotAccount("dependabot[bot]")).toBe(true);
    expect(isBotAccount("renovate-bot")).toBe(true);
    expect(isBotAccount("github-actions")).toBe(true);
    expect(isBotAccount("")).toBe(true);
    expect(isBotAccount("talbot")).toBe(false);
    expect(isBotAccount("robot")).toBe(false);
    expect(isBotAccount("alice", "Bot")).toBe(true);
    expect(isBotAccount("alice", "User")).toBe(false);
  });

  it("returns no suggestions when every candidate is a bot", async () => {
    const bots: Tastemaker[] = [
      { login: "dependabot[bot]", note: "", weight: 1 },
      { login: "renovate-bot", note: "", weight: 1 },
    ];
    const result = await discoverPeople({
      client: new GitHubClient({ http: emptyHttp }),
      me: "me",
      tastemakers: bots,
      hasAuth: false,
      now: new Date("2026-12-22T00:00:00Z"),
    });
    expect(result.suggestions).toEqual([]);
  });

  it("returns no suggestions and no crash when the tastemaker list is empty", async () => {
    const result = await discoverPeople({
      client: new GitHubClient({ http: emptyHttp }),
      me: "me",
      tastemakers: [],
      hasAuth: false,
      now: new Date("2026-12-22T00:00:00Z"),
    });
    expect(result.suggestions).toEqual([]);
    expect(result.meta.sampledTastemakers).toBe(0);
    expect(result.meta.sampledRepos).toBe(0);
  });
});
