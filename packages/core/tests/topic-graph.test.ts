import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTopicGalaxyGraph,
  type TopicGalaxyGraph,
  type TopicGraphRepoInput,
} from "../src/topicGraph.ts";

afterEach(() => vi.restoreAllMocks());

const repo = (
  fullName: string,
  topics: readonly string[] = [],
  language: string | null = null,
): TopicGraphRepoInput => ({ fullName, topics, language });

/** Deterministic numbers in [0, 1). */
function sequence(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const next = sequence(seed);
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function library(size: number, vocabulary = 400): TopicGraphRepoInput[] {
  const next = sequence(7);
  const languages = ["TypeScript", "Rust", "Python", "Go", "C++", null];
  return Array.from({ length: size }, (_, i) =>
    repo(
      `owner${i % 97}/repo-${i}`,
      Array.from({ length: 3 + Math.floor(next() * 7) }, () =>
        // Squared, so that a few topics are common and most are rare.
        `topic-${Math.floor(next() ** 2 * vocabulary)}`,
      ),
      languages[Math.floor(next() * languages.length)],
    ),
  );
}

const node = (graph: TopicGalaxyGraph, id: string) => graph.nodes.find((n) => n.id === id)!;
const edge = (graph: TopicGalaxyGraph, a: string, b: string) =>
  graph.edges.find(
    (e) => (e.source === a && e.target === b) || (e.source === b && e.target === a),
  );
const times = (count: number, make: (i: number) => TopicGraphRepoInput) =>
  Array.from({ length: count }, (_, i) => make(i));

/** Two tight groups with one topic, "broker", that belongs to both. */
const TWO_WORLDS = [
  ...times(4, (i) => repo(`web/${i}`, ["react", "css", "vite"])),
  ...times(4, (i) => repo(`ml/${i}`, ["llm", "rag", "embeddings"])),
  ...times(4, (i) => repo(`web/broker-${i}`, ["broker", "react"])),
  ...times(4, (i) => repo(`ml/broker-${i}`, ["broker", "llm"])),
];

function expectInside(graph: TopicGalaxyGraph) {
  for (const { x, y, radius } of graph.nodes) {
    expect([x, y, radius].every(Number.isFinite)).toBe(true);
    expect(x).toBeGreaterThanOrEqual(60);
    expect(x).toBeLessThanOrEqual(940);
    expect(y).toBeGreaterThanOrEqual(50);
    expect(y).toBeLessThanOrEqual(570);
    expect(radius).toBeGreaterThanOrEqual(10);
    expect(radius).toBeLessThanOrEqual(28);
  }
}

describe("empty and broken input", () => {
  const EMPTY = { nodes: [], edges: [], bridgeTopics: [] };

  it("returns an empty graph for an empty library", () => {
    expect(buildTopicGalaxyGraph([])).toEqual({ ...EMPTY, totalReposAnalyzed: 0 });
  });

  it("still counts repositories that have no topics", () => {
    expect(buildTopicGalaxyGraph([repo("a/a"), { fullName: "b/b" }])).toEqual({
      ...EMPTY,
      totalReposAnalyzed: 2,
    });
  });

  it("survives malformed data from outside the type system", () => {
    const broken = [null, {}, { fullName: 3 }, { fullName: "a/a", topics: [null, 4, "ok"] }];
    const graph = buildTopicGalaxyGraph(broken as unknown as TopicGraphRepoInput[]);
    expect(graph.nodes.map((n) => n.id)).toEqual(["ok"]);
    expect(graph.totalReposAnalyzed).toBe(1);
    expect(buildTopicGalaxyGraph(null as unknown as TopicGraphRepoInput[]).nodes).toEqual([]);
  });

  it("ignores blank topics and languages", () => {
    expect(buildTopicGalaxyGraph([repo("a/a", ["", "  "], " ")]).nodes).toEqual([]);
  });

  it("does not modify its input", () => {
    const input = [repo("a/a", ["B", "a"], "Rust")];
    const before = structuredClone(input);
    buildTopicGalaxyGraph(input);
    expect(input).toEqual(before);
  });
});

describe("topics", () => {
  it("merges spellings that differ in case and outer spaces", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["LLM"]), repo("b/b", [" llm "])]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({ id: "llm", label: "llm", repoCount: 2 });
  });

  it("counts a topic once per repository", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["cli", "CLI", "cli"])]);
    expect(node(graph, "cli").repoCount).toBe(1);
  });

  it("merges a language with the topic of the same name and keeps its spelling", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["rust"], "Rust"), repo("b/b", ["rust"])]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0]).toMatchObject({ id: "rust", label: "Rust", repoCount: 2 });
  });

  it("matches a language with spaces to its hyphenated topic", () => {
    const graph = buildTopicGalaxyGraph([
      repo("a/a", [], "Jupyter Notebook"),
      repo("b/b", ["jupyter-notebook"]),
    ]);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.nodes[0].repoCount).toBe(2);
  });

  it("links a language to the topics it appears with", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["wasm"], "Rust")]);
    expect(edge(graph, "rust", "wasm")?.weight).toBe(1);
  });

  it("merges duplicate repositories, whatever their case", () => {
    const graph = buildTopicGalaxyGraph([repo("Acme/App", ["cli"]), repo("acme/app", ["cli", "tui"])]);
    expect(graph.totalReposAnalyzed).toBe(1);
    expect(node(graph, "cli").repoCount).toBe(1);
    expect(edge(graph, "cli", "tui")?.weight).toBe(1);
  });

  it("treats names of object members as ordinary topics", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["constructor", "__proto__"])]);
    expect(graph.nodes.map((n) => n.id).sort()).toEqual(["__proto__", "constructor"]);
  });

  it("orders nodes by use, then by name", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["b", "a", "z"]), repo("b/b", ["z"])]);
    expect(graph.nodes.map((n) => n.id)).toEqual(["z", "a", "b"]);
  });

  it("gives at most three samples, the best covered first", () => {
    const graph = buildTopicGalaxyGraph([
      repo("d/d", ["cli"]),
      repo("c/c", ["cli"]),
      repo("b/b", ["cli"]),
      repo("z/z", ["cli", "tui", "rust"]),
    ]);
    expect(node(graph, "cli").sampleRepos).toEqual(["z/z", "b/b", "c/c"]);
  });
});

describe("edges", () => {
  it("weighs an edge by the repositories that carry both topics", () => {
    const graph = buildTopicGalaxyGraph([
      ...times(3, (i) => repo(`both/${i}`, ["agents", "mcp"])),
      repo("one/a", ["agents"]),
    ]);
    expect(graph.edges).toEqual([
      { source: "agents", target: "mcp", weight: 3, jaccard: 0.75 },
    ]);
  });

  it("rounds the Jaccard index to three decimals", () => {
    const graph = buildTopicGalaxyGraph([repo("a/a", ["x", "y"]), repo("b/b", ["x"]), repo("c/c", ["y"])]);
    expect(edge(graph, "x", "y")?.jaccard).toBe(0.333);
  });

  it("reaches a Jaccard index of 1 for inseparable topics", () => {
    const graph = buildTopicGalaxyGraph(times(4, (i) => repo(`a/${i}`, ["x", "y"])));
    expect(edge(graph, "x", "y")?.jaccard).toBe(1);
  });

  it("keeps every edge valid, unique and free of self links", () => {
    const graph = buildTopicGalaxyGraph(library(600));
    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(graph.edges.length).toBeGreaterThan(0);
    for (const e of graph.edges) {
      expect(ids.has(e.source) && ids.has(e.target)).toBe(true);
      expect(e.source < e.target).toBe(true);
      expect(e.jaccard).toBeGreaterThan(0);
      expect(e.jaccard).toBeLessThanOrEqual(1);
    }
    expect(new Set(graph.edges.map((e) => `${e.source} ${e.target}`)).size).toBe(graph.edges.length);
  });

  it("reports the degree of the edges that were kept", () => {
    const graph = buildTopicGalaxyGraph(library(600), { maxEdges: 20 });
    for (const n of graph.nodes) {
      const kept = graph.edges.filter((e) => e.source === n.id || e.target === n.id);
      expect(n.degree).toBe(kept.length);
    }
  });
});

describe("options", () => {
  it("defaults to 28 nodes and 60 edges", () => {
    const graph = buildTopicGalaxyGraph(library(2000));
    expect(graph.nodes).toHaveLength(28);
    expect(graph.edges).toHaveLength(60);
  });

  it("links topics that meet once only below 15 repositories", () => {
    const pair = repo("a/pair", ["x", "y"]);
    const filler = (count: number) => times(count, (i) => repo(`f/${i}`, ["x"]));
    expect(buildTopicGalaxyGraph([pair, ...filler(13)]).edges).toHaveLength(1);
    expect(buildTopicGalaxyGraph([pair, ...filler(14)]).edges).toHaveLength(0);
  });

  it("respects an explicit minimum weight in a small library", () => {
    const input = [repo("a/a", ["x", "y"])];
    expect(buildTopicGalaxyGraph(input, { minEdgeWeight: 2 }).edges).toHaveLength(0);
  });

  it("keeps the heaviest edges and the most used topics", () => {
    const input = [
      ...times(3, (i) => repo(`a/${i}`, ["x", "y"])),
      ...times(2, (i) => repo(`b/${i}`, ["y", "z"])),
      repo("c/c", ["w"]),
    ];
    const graph = buildTopicGalaxyGraph(input, { maxNodes: 3, maxEdges: 1 });
    expect(graph.nodes.map((n) => n.id)).toEqual(["y", "x", "z"]);
    expect(graph.edges.map((e) => [e.source, e.target])).toEqual([["x", "y"]]);
  });

  it("falls back or clamps when an option makes no sense", () => {
    const input = library(300);
    const nan = buildTopicGalaxyGraph(input, { maxNodes: NaN, maxEdges: NaN, minEdgeWeight: NaN });
    expect(nan).toEqual(buildTopicGalaxyGraph(input));
    expect(buildTopicGalaxyGraph(input, { maxNodes: -3 }).nodes).toEqual([]);
    expect(buildTopicGalaxyGraph(input, { maxEdges: 0 }).edges).toEqual([]);
    expect(buildTopicGalaxyGraph(input, { maxNodes: Infinity }).nodes).toHaveLength(120);
  });
});

describe("groups and bridges", () => {
  it("separates two unrelated groups", () => {
    const graph = buildTopicGalaxyGraph(TWO_WORLDS.slice(0, 8));
    const group = (id: string) => node(graph, id).clusterIndex;
    expect(new Set(["react", "css", "vite"].map(group)).size).toBe(1);
    expect(new Set(["llm", "rag", "embeddings"].map(group)).size).toBe(1);
    expect(group("react")).not.toBe(group("llm"));
    expect(graph.bridgeTopics).toEqual([]);
  });

  it("finds the topic that joins two groups, and only that one", () => {
    const graph = buildTopicGalaxyGraph(TWO_WORLDS);
    expect(graph.bridgeTopics).toEqual(["broker"]);
    expect(node(graph, "broker").isBridge).toBe(true);
    expect(node(graph, "css").isBridge).toBe(false);
  });

  it("lists exactly the nodes marked as bridges, each with neighbours in two groups", () => {
    const graph = buildTopicGalaxyGraph(library(900));
    expect(graph.bridgeTopics).toEqual(graph.nodes.filter((n) => n.isBridge).map((n) => n.id));
    for (const id of graph.bridgeTopics) {
      const groups = graph.edges
        .filter((e) => e.source === id || e.target === id)
        .map((e) => node(graph, e.source === id ? e.target : e.source).clusterIndex);
      expect(new Set(groups).size).toBeGreaterThanOrEqual(2);
    }
  });

  it("folds many groups into five palette slots", () => {
    const graph = buildTopicGalaxyGraph(
      times(27, (i) => repo(`g/${i}`, [`left-${i % 9}`, `right-${i % 9}`])),
    );
    expect(new Set(graph.nodes.map((n) => n.clusterIndex))).toEqual(new Set([0, 1, 2, 3, 4]));
  });
});

describe("layout", () => {
  it("stays inside the chart for libraries of any size", () => {
    for (const size of [1, 2, 3, 14, 15, 60, 800]) expectInside(buildTopicGalaxyGraph(library(size)));
    expectInside(buildTopicGalaxyGraph(library(800), { maxNodes: 120, maxEdges: 500 }));
  });

  it("centres a single topic", () => {
    expect(buildTopicGalaxyGraph([repo("a/a", ["solo"])]).nodes[0]).toMatchObject({ x: 500, y: 310 });
  });

  it("stays inside the chart when nothing is linked", () => {
    const graph = buildTopicGalaxyGraph(times(28, (i) => repo(`a/${i}`, [`t-${i}`])));
    expect(graph.edges).toEqual([]);
    expectInside(graph);
  });

  it("never lets two stars overlap at the default size", () => {
    const { nodes } = buildTopicGalaxyGraph(library(900));
    for (const [i, a] of nodes.entries()) {
      for (const b of nodes.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.radius + b.radius);
      }
    }
  });

  it("draws more used topics at least as large", () => {
    const { nodes } = buildTopicGalaxyGraph(library(900));
    const radii = nodes.map((n) => n.radius);
    expect(radii).toEqual([...radii].sort((a, b) => b - a));
    expect(radii[0]).toBe(28);
  });
});

describe("determinism and speed", () => {
  it("gives the same graph for any order of repositories and topics", () => {
    const input = library(500);
    const expected = buildTopicGalaxyGraph(input);
    for (const seed of [1, 2, 3]) {
      const mixed = shuffled(input, seed).map((r) => ({ ...r, topics: shuffled(r.topics!, seed) }));
      expect(buildTopicGalaxyGraph(mixed)).toEqual(expected);
    }
  });

  it("does not depend on the order of duplicates and spellings", () => {
    const input = [
      repo("Acme/App", ["CLI"], "Rust"),
      repo("acme/app", ["tui"], "RUST"),
      repo("b/b", ["cli", "rust"], "rust"),
    ];
    expect(buildTopicGalaxyGraph([...input].reverse())).toEqual(buildTopicGalaxyGraph(input));
  });

  it("never asks for a random number", () => {
    const random = vi.spyOn(Math, "random");
    buildTopicGalaxyGraph(library(200));
    expect(random).not.toHaveBeenCalled();
  });

  it("handles 5,000 repositories within the CI limit", () => {
    const input = library(5000);
    const runs = Array.from({ length: 5 }, () => {
      const start = performance.now();
      buildTopicGalaxyGraph(input);
      return performance.now() - start;
    });
    console.info(`topic galaxy, 5,000 repositories: ${runs.map((ms) => ms.toFixed(1)).join(", ")} ms`);
    expect(Math.max(...runs)).toBeLessThan(1000);
  });
});
