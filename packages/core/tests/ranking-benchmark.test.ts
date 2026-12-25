import { describe, expect, it } from "vitest";
import {
  computeNdcgAtK,
  computeOwnerDiversityEntropy,
  evaluateRankingSuite,
  type RankingFixture,
} from "../src/eval/rankingBenchmark.ts";
import { buildCorpusIdf, computeTasteDiff } from "../src/signals.ts";
import type { Repo, StarEvent, Tastemaker } from "../src/types.ts";
import { expectFastest, timeOnce } from "./timing.ts";

const NOW = new Date("2026-12-18T00:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const TASTEMAKERS: Tastemaker[] = [{ login: "alice", note: "", weight: 1 }];

function mkRepo(fullName: string, topics: string[], overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "Rust",
    stars: 500,
    topics,
    createdAt: "2025-06-01T00:00:00Z",
    pushedAt: daysAgo(10),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

const catalog = (list: Repo[]) => Object.fromEntries(list.map((r) => [r.fullName, r]));
const star = (login: string, repo: string, days: number): StarEvent => ({
  login,
  repo,
  starredAt: daysAgo(days),
  starsWhenSeen: 100,
});

/** `shared/base` gives alice a social overlap with `me` without adding interests. */
const BASE = mkRepo("shared/base", [], { language: "" });
const baseEvents = [star("me", "shared/base", 100), star("alice", "shared/base", 100)];

const ranking = (events: StarEvent[], repos: Record<string, Repo>) =>
  computeTasteDiff(events, "me", TASTEMAKERS, { repos, now: NOW }).items.map((i) => i.repo);

describe("offline ranking metrics", () => {
  it("computes NDCG@k against the ideal ordering", () => {
    const grades = { a: 3, b: 2, c: 1 };
    expect(computeNdcgAtK(["a", "b", "c"], grades)).toBe(1);
    expect(computeNdcgAtK(["c", "b", "a"], grades)).toBeLessThan(1);
    expect(computeNdcgAtK(["x", "y"], grades)).toBe(0);
    expect(computeNdcgAtK(["a"], {})).toBe(0);
    expect(computeNdcgAtK(["a", "a", "a"], grades, 3)).toBeLessThan(1);
    expect(computeNdcgAtK(["b", "a"], grades, 1)).toBeCloseTo(3 / 7, 10);
  });

  it("measures owner entropy over the top k", () => {
    expect(computeOwnerDiversityEntropy([])).toBe(0);
    expect(computeOwnerDiversityEntropy(["a/1", "A/2"])).toBe(0);
    expect(computeOwnerDiversityEntropy(["a/1", "b/1", "c/1", "d/1"])).toBeCloseTo(2, 10);
    expect(computeOwnerDiversityEntropy([{ repo: "a/1" }, { repo: "b/1" }], 1)).toBe(0);
  });
});

describe("scenario 1: rare vs generic term discrimination", () => {
  const corpus = [
    BASE,
    mkRepo("me/kernel-probe", ["ebpf"]),
    mkRepo("me/shell-helper", ["cli"]),
    mkRepo("cand/a-generic", ["cli"]),
    mkRepo("cand/z-rare", ["ebpf"]),
    // `cli` is everywhere in the catalog; `ebpf` appears only twice.
    ...Array.from({ length: 300 }, (_, i) => mkRepo(`filler${i}/x${i}`, ["cli"])),
  ];
  const events = [
    ...baseEvents,
    star("me", "me/kernel-probe", 20),
    star("me", "me/shell-helper", 20),
    star("alice", "cand/a-generic", 5),
    star("alice", "cand/z-rare", 5),
  ];

  it("ranks the rare-domain hit strictly first", () => {
    const items = computeTasteDiff(events, "me", TASTEMAKERS, { repos: catalog(corpus), now: NOW }).items;
    expect(items.map((i) => i.repo)).toEqual(["cand/z-rare", "cand/a-generic"]);
    expect(items[0].score).toBeGreaterThan(items[1].score * 1.2);

    const idf = buildCorpusIdf(catalog(corpus));
    expect(idf.get("ebpf")!).toBeGreaterThan(idf.get("cli")! * 2);
  });
});

describe("scenario 2: dual-timescale interest shift", () => {
  const repos = catalog([
    BASE,
    mkRepo("me/old-graphics", ["webgl"]),
    mkRepo("me/new-observability", ["ebpf"]),
    mkRepo("a1/webgl-one", ["webgl"]),
    mkRepo("a2/webgl-two", ["webgl"]),
    mkRepo("z1/ebpf-one", ["ebpf"]),
    mkRepo("z2/ebpf-two", ["ebpf"]),
  ]);
  const candidates = ["a1/webgl-one", "a2/webgl-two", "z1/ebpf-one", "z2/ebpf-two"];
  const run = (graphicsAge: number, observabilityAge: number) =>
    ranking(
      [
        ...baseEvents,
        star("me", "me/old-graphics", graphicsAge),
        star("me", "me/new-observability", observabilityAge),
        ...candidates.map((c) => star("alice", c, 5)),
      ],
      repos,
    );

  it("puts the recently adopted domain above year-old stars, and follows the timestamps", () => {
    expect(run(365, 7).slice(0, 2)).toEqual(["z1/ebpf-one", "z2/ebpf-two"]);
    expect(run(7, 365).slice(0, 2)).toEqual(["a1/webgl-one", "a2/webgl-two"]);
  });

  it("lets a recent keep outweigh a year-old star", () => {
    const events = [
      ...baseEvents,
      star("me", "me/old-graphics", 365),
      ...candidates.map((c) => star("alice", c, 5)),
    ];
    const items = computeTasteDiff(events, "me", TASTEMAKERS, {
      repos,
      keptRepos: new Set(["me/new-observability"]),
      signalTimestamps: { "me/new-observability": daysAgo(3) },
      now: NOW,
    }).items;
    expect(items.slice(0, 2).map((i) => i.repo)).toEqual(["z1/ebpf-one", "z2/ebpf-two"]);
  });
});

/** Fixed labelled set covering noise, owner flooding, interest shift and cold start. */
function buildLabelledFixture(): RankingFixture {
  const flood = Array.from({ length: 8 }, (_, i) =>
    mkRepo(`flood/agent-kit-${i}`, ["mcp"], { stars: 9000 }),
  );
  const strong = [
    mkRepo("acme/mcp-inspector", ["mcp", "ai-agents", "ebpf"]),
    mkRepo("bolt/agent-tracer", ["mcp", "ai-agents", "ebpf"]),
    mkRepo("core9/probe-agent", ["ai-agents", "ebpf"]),
    mkRepo("delta/mcp-ebpf", ["mcp", "ebpf"]),
  ];
  const medium = [
    mkRepo("echo/agent-shell", ["ai-agents"]),
    mkRepo("fox/mcp-bridge", ["mcp"]),
    mkRepo("golf/kernel-lens", ["ebpf"]),
    mkRepo("hotel/agent-memory", ["ai-agents"]),
  ];
  const stale = [mkRepo("india/shader-lab", ["webgl"]), mkRepo("juliet/mesh-viewer", ["webgl"])];
  // Same language as the library, unrelated domain.
  const noise = [
    mkRepo("kilo/pasta-recipes", ["cooking"], { stars: 40000 }),
    mkRepo("lima/chess-puzzles", ["chess"], { stars: 30000 }),
    mkRepo("mike/wedding-planner", ["wedding"]),
  ];
  const library = [
    BASE,
    mkRepo("me/mcp-server", ["mcp", "ai-agents"]),
    mkRepo("me/ebpf-tracer", ["ebpf"]),
    mkRepo("me/webgl-demo", ["webgl"]),
  ];
  const candidates = [...flood, ...strong, ...medium, ...stale, ...noise];
  const relevance: Record<string, number> = {};
  for (const r of strong) relevance[r.fullName] = 3;
  for (const r of medium) relevance[r.fullName] = 2;
  for (const r of flood) relevance[r.fullName] = 1;
  for (const r of stale) relevance[r.fullName] = 1;

  return {
    me: "me",
    tastemakers: TASTEMAKERS,
    repos: catalog([...library, ...candidates]),
    events: [
      ...baseEvents,
      star("me", "me/mcp-server", 10),
      star("me", "me/ebpf-tracer", 25),
      star("me", "me/webgl-demo", 400),
      ...candidates.map((r) => star("alice", r.fullName, 5)),
    ],
    now: NOW,
    relevance,
    noiseRepos: noise.map((r) => r.fullName),
    recentInterestRepos: medium.map((r) => r.fullName),
    staleInterestRepos: stale.map((r) => r.fullName),
    coldStart: {
      keptRepos: new Set(["me/ebpf-tracer"]),
      expectedRepos: ["acme/mcp-inspector", "bolt/agent-tracer", "core9/probe-agent", "delta/mcp-ebpf", "golf/kernel-lens"],
    },
  };
}

describe("scenarios 3 + 4: noise, flooding, cold start and the NDCG@10 floor", () => {
  const fixture = buildLabelledFixture();
  const report = evaluateRankingSuite(fixture);

  it("reports the replay metrics", () => {
    console.info("[ranking-benchmark]", JSON.stringify(report));
    expect(evaluateRankingSuite(fixture)).toEqual(report);
  });

  it("leaks no same-language noise", () => {
    expect(report.noiseLeakRate).toBe(0);
  });

  it("stops one high-star owner from occupying the top 10", () => {
    const top = computeTasteDiff(fixture.events, "me", TASTEMAKERS, {
      repos: fixture.repos,
      now: NOW,
    }).items.slice(0, 10);
    expect(top.filter((i) => i.repo.startsWith("flood/")).length).toBeLessThanOrEqual(3);
    expect(report.ownerEntropy).toBeGreaterThanOrEqual(2.5);
  });

  it("holds the permanent quality floor", () => {
    expect(report.ndcgAt10).toBeGreaterThanOrEqual(0.8);
    expect(report.recencyLift).toBeGreaterThan(0);
    expect(report.coldStartRecall).toBeGreaterThanOrEqual(0.8);
  });
});

describe("scale regression guard", () => {
  const TOPICS = ["mcp", "cli", "ebpf", "crdt", "wasm", "devtools", "editor", "database"];

  function scaled(size: number) {
    const repos = catalog([
      BASE,
      ...Array.from({ length: size }, (_, i) =>
        mkRepo(`org${i % 97}/tool-${i}`, [TOPICS[i % 8], TOPICS[(i * 3) % 8]], {
          description: `module${i % 211} helper${i % 53}`,
        }),
      ),
    ]);
    const names = Object.keys(repos).slice(1);
    // The library stays fixed; only the catalog and candidate pool grow.
    const events = [
      ...baseEvents,
      ...names.slice(0, 40).map((n, i) => star("me", n, i * 5)),
      ...names.slice(40).map((n) => star("alice", n, 5)),
    ];
    return { repos, events };
  }

  const rank = ({ repos, events }: ReturnType<typeof scaled>) => {
    buildCorpusIdf(repos);
    computeTasteDiff(events, "me", TASTEMAKERS, { repos, now: NOW });
  };

  it("handles 1,500 repos without quadratic growth", { timeout: 30_000 }, () => {
    const inputs = { small: scaled(375), large: scaled(1500) };
    const { small, large } = expectFastest(
      () => ({ small: timeOnce(() => rank(inputs.small)), large: timeOnce(() => rank(inputs.large)) }),
      ({ small, large }) => {
        expect(large).toBeLessThan(2000);
        // 4x input: linear is ~4x, quadratic ~16x. The 20ms floor absorbs timer noise.
        expect(large).toBeLessThan(Math.max(small, 20) * 10);
      },
    );
    console.info(`[ranking-benchmark] 375 repos ${small.toFixed(1)}ms, 1500 repos ${large.toFixed(1)}ms`);
  });
});
