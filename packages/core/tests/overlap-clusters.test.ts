import { describe, expect, it } from "vitest";
import {
  computeRepoOverlapSimilarity,
  detectOverlapClusters,
  type OverlapCandidateRepo,
  type OverlapCluster,
} from "../src/overlapClusters.ts";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");
const DAY = 86_400_000;

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY).toISOString();
}

function repo(
  fullName: string,
  overrides: Partial<OverlapCandidateRepo> = {},
): OverlapCandidateRepo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    topics: [],
    stars: 100,
    archived: false,
    pushedAt: daysAgo(10),
    ...overrides,
  };
}

function ragFamily(): OverlapCandidateRepo[] {
  return [
    repo("acme/vector-db", {
      description:
        "A vector database for embeddings and similarity search powered by large language models.",
      language: "Rust",
      topics: ["rag", "vector-database", "embeddings", "llm", "ai"],
      stars: 12_000,
      pushedAt: daysAgo(20),
    }),
    repo("acme/rag-framework", {
      description:
        "Build retrieval augmented generation pipelines with embeddings and large language models.",
      language: "Python",
      topics: ["rag", "llm", "embeddings", "ai", "agents"],
      stars: 30_000,
      pushedAt: daysAgo(5),
    }),
    repo("acme/rag-toolkit", {
      description:
        "Toolkit for retrieval augmented generation with vector search and embeddings.",
      language: "TypeScript",
      topics: ["rag", "llm", "ai", "embeddings", "vector-search"],
      stars: 4_000,
      pushedAt: daysAgo(200),
    }),
  ];
}

function unrelatedFamily(): OverlapCandidateRepo[] {
  return [
    repo("acme/react-kit", {
      description: "Accessible React UI components for dashboards and design systems.",
      topics: ["react", "ui", "components", "frontend"],
      stars: 5_000,
    }),
    repo("acme/pg-driver", {
      description: "Fast PostgreSQL driver with connection pooling and transactions.",
      topics: ["postgres", "database", "driver", "sql"],
      stars: 800,
    }),
    repo("acme/ml-infra", {
      description: "Machine learning infrastructure operators for Kubernetes clusters.",
      language: "Go",
      topics: ["kubernetes", "operators", "deployment"],
      stars: 300,
    }),
  ];
}

function clusterWith(clusters: OverlapCluster[], name: string): OverlapCluster {
  const found = clusters.find((cluster) =>
    cluster.members.some((member) => member.fullName === name),
  );
  if (!found) throw new Error("missing cluster for " + name);
  return found;
}

describe("detectOverlapClusters: shape of the result", () => {
  it("returns nothing for an empty library", () => {
    expect(detectOverlapClusters([])).toEqual([]);
  });

  it("returns nothing for a library with one project", () => {
    expect(detectOverlapClusters([repo("acme/solo")])).toEqual([]);
  });

  it("returns nothing when every project is empty", () => {
    expect(detectOverlapClusters([repo("acme/a"), repo("acme/b")])).toEqual([]);
  });

  it("groups three related RAG projects into one cluster", () => {
    const clusters = detectOverlapClusters(ragFamily(), { referenceDate: new Date(NOW) });
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.members).toHaveLength(3);
    expect(clusters[0]!.members.map((member) => member.fullName)).toEqual([
      "acme/rag-framework",
      "acme/vector-db",
      "acme/rag-toolkit",
    ]);
  });

  it("keeps unrelated projects out of every cluster", () => {
    const clusters = detectOverlapClusters(
      [...ragFamily(), ...unrelatedFamily()],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
    const names = clusters.flatMap((cluster) => cluster.members.map((member) => member.fullName));
    expect(names).not.toContain("acme/react-kit");
    expect(names).not.toContain("acme/pg-driver");
    expect(names).not.toContain("acme/ml-infra");
  });

  it("never clusters two projects of the same language alone", () => {
    const clusters = detectOverlapClusters(unrelatedFamily(), { referenceDate: new Date(NOW) });
    expect(clusters).toEqual([]);
  });

  it("names the recommended primary and flags exactly one member", () => {
    const clusters = detectOverlapClusters(ragFamily(), { referenceDate: new Date(NOW) });
    const cluster = clusters[0]!;
    expect(cluster.recommendedPrimary).toBe(cluster.members[0]!.fullName);
    expect(cluster.members.filter((member) => member.isRecommendedPrimary)).toHaveLength(1);
  });

  it("reports at most four shared concepts", () => {
    const clusters = detectOverlapClusters(ragFamily(), { referenceDate: new Date(NOW) });
    expect(clusters[0]!.sharedConcepts.length).toBeLessThanOrEqual(4);
    expect(clusters[0]!.sharedConcepts).toContain("rag");
  });

  it("rounds the average similarity to three decimals", () => {
    const clusters = detectOverlapClusters(ragFamily(), { referenceDate: new Date(NOW) });
    const average = clusters[0]!.averageSimilarity;
    expect(average).toBeGreaterThan(0);
    expect(average).toBeLessThanOrEqual(1);
    expect(Math.round(average * 1000)).toBe(average * 1000);
  });

  it("builds a deterministic slug id", () => {
    const clusters = detectOverlapClusters(ragFamily(), { referenceDate: new Date(NOW) });
    expect(clusters[0]!.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
  });

  it("gives every cluster at least two members", () => {
    const clusters = detectOverlapClusters(
      [...ragFamily(), ...unrelatedFamily()],
      { referenceDate: new Date(NOW) },
    );
    for (const cluster of clusters) {
      expect(cluster.members.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("puts every project in at most one cluster", () => {
    const clusters = detectOverlapClusters(
      [...ragFamily(), ...unrelatedFamily()],
      { referenceDate: new Date(NOW) },
    );
    const seen = new Set<string>();
    for (const cluster of clusters) {
      for (const member of cluster.members) {
        expect(seen.has(member.fullName)).toBe(false);
        seen.add(member.fullName);
      }
    }
  });
});

describe("detectOverlapClusters: keeping the right project", () => {
  const library: OverlapCandidateRepo[] = [
    repo("acme/rag-alpha", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 1_000,
      pushedAt: daysAgo(5),
      hasPersonalNote: true,
    }),
    repo("acme/rag-beta", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 9_000,
      pushedAt: daysAgo(120),
    }),
    repo("acme/rag-gamma", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 500,
      pushedAt: daysAgo(500),
    }),
    repo("acme/rag-delta", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 20_000,
      archived: true,
      pushedAt: daysAgo(30),
    }),
  ];

  it("prefers the active project that carries a personal note", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const cluster = clusterWith(clusters, "acme/rag-alpha");
    expect(cluster.recommendedPrimary).toBe("acme/rag-alpha");
  });

  it("explains the primary with the active and annotated reasons", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const primary = clusterWith(clusters, "acme/rag-alpha").members[0]!;
    expect(primary.reasons).toContain("active");
    expect(primary.reasons).toContain("annotated");
  });

  it("penalises an archived project and says so", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const member = clusterWith(clusters, "acme/rag-delta").members.find(
      (entry) => entry.fullName === "acme/rag-delta",
    )!;
    expect(member.reasons).toContain("archived_penalty");
  });

  it("penalises a project that stopped being maintained and says so", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const member = clusterWith(clusters, "acme/rag-gamma").members.find(
      (entry) => entry.fullName === "acme/rag-gamma",
    )!;
    expect(member.reasons).toContain("stale_penalty");
  });

  it("marks the most starred member of the cluster", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const member = clusterWith(clusters, "acme/rag-delta").members.find(
      (entry) => entry.fullName === "acme/rag-delta",
    )!;
    expect(member.reasons).toContain("most_starred");
  });

  it("sorts the members by keep score, descending", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const scores = clusterWith(clusters, "acme/rag-alpha").members.map((member) => member.keepScore);
    const sorted = [...scores].sort((a, b) => b - a);
    expect(scores).toEqual(sorted);
  });

  it("keeps every keep score inside 0..100", () => {
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    for (const cluster of clusters) {
      for (const member of cluster.members) {
        expect(member.keepScore).toBeGreaterThanOrEqual(0);
        expect(member.keepScore).toBeLessThanOrEqual(100);
      }
    }
  });

  it("ranks a project with a personal tag above one without", () => {
    const withTag = repo("acme/tagged", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 1_000,
      pushedAt: daysAgo(5),
      customTags: ["keep-me"],
    });
    const withoutTag = repo("acme/plain", {
      description: "Retrieval augmented generation pipelines with embeddings.",
      topics: ["rag", "llm", "embeddings"],
      stars: 1_000,
      pushedAt: daysAgo(5),
    });
    const clusters = detectOverlapClusters([withoutTag, withTag], { referenceDate: new Date(NOW) });
    const cluster = clusterWith(clusters, "acme/tagged");
    expect(cluster.recommendedPrimary).toBe("acme/tagged");
    expect(cluster.members[0]!.reasons).toContain("annotated");
  });
});

describe("detectOverlapClusters: determinism", () => {
  it("returns the same clusters whatever order the library arrives in", () => {
    const library = [...ragFamily(), ...unrelatedFamily()];
    const forward = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const backward = detectOverlapClusters([...library].reverse(), { referenceDate: new Date(NOW) });
    expect(backward).toEqual(forward);
  });

  it("returns the same result when the input array is shuffled", () => {
    const library = [...ragFamily(), ...unrelatedFamily()];
    const shuffled = [
      library[3]!,
      library[0]!,
      library[5]!,
      library[2]!,
      library[4]!,
      library[1]!,
    ];
    expect(detectOverlapClusters(shuffled, { referenceDate: new Date(NOW) })).toEqual(
      detectOverlapClusters(library, { referenceDate: new Date(NOW) }),
    );
  });

  it("gives the same member order on a repeated call", () => {
    const library = ragFamily();
    const first = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const second = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    expect(second).toEqual(first);
  });
});

describe("detectOverlapClusters: defensive edges", () => {
  it("ignores duplicated names, ignoring case", () => {
    const clusters = detectOverlapClusters(
      [
        repo("acme/Rag-Alpha", { topics: ["rag", "llm"], description: "rag pipelines" }),
        repo("acme/rag-alpha", { topics: ["rag", "llm"], description: "rag pipelines" }),
        repo("acme/rag-beta", { topics: ["rag", "llm"], description: "rag pipelines" }),
      ],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.members).toHaveLength(2);
  });

  it("survives an invalid pushedAt value", () => {
    const clusters = detectOverlapClusters(
      [
        repo("acme/broken", {
          description: "Retrieval augmented generation with embeddings.",
          topics: ["rag", "llm", "embeddings"],
          pushedAt: "not-a-date",
        }),
        repo("acme/fine", {
          description: "Retrieval augmented generation with embeddings.",
          topics: ["rag", "llm", "embeddings"],
          pushedAt: daysAgo(10),
        }),
      ],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
    for (const member of clusters[0]!.members) {
      expect(Number.isFinite(member.keepScore)).toBe(true);
    }
  });

  it("survives a NaN star count", () => {
    const clusters = detectOverlapClusters(
      [
        repo("acme/nan-stars", {
          description: "Retrieval augmented generation with embeddings.",
          topics: ["rag", "llm", "embeddings"],
          stars: Number.NaN,
        }),
        repo("acme/good-stars", {
          description: "Retrieval augmented generation with embeddings.",
          topics: ["rag", "llm", "embeddings"],
          stars: 500,
        }),
      ],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
    const broken = clusters[0]!.members.find((member) => member.fullName === "acme/nan-stars")!;
    expect(Number.isFinite(broken.keepScore)).toBe(true);
  });

  it("treats a negative star count as zero", () => {
    const score = computeRepoOverlapSimilarity(
      repo("acme/negative", { stars: -50 }),
      repo("acme/negative-2", { stars: -1 }),
    );
    expect(Number.isFinite(score.score)).toBe(true);
  });

  it("handles an extremely long description", () => {
    const long = "vector database embeddings retrieval ".repeat(4_000);
    const clusters = detectOverlapClusters(
      [
        repo("acme/long", { description: long, topics: ["rag", "llm"] }),
        repo("acme/short", {
          description: "A vector database for embeddings.",
          topics: ["rag", "llm"],
        }),
      ],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
  });

  it("skips entries that are not repositories", () => {
    const broken = null as unknown as OverlapCandidateRepo;
    const clusters = detectOverlapClusters(
      [broken, ...ragFamily()],
      { referenceDate: new Date(NOW) },
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.members).toHaveLength(3);
  });

  it("ignores a non-finite similarity option", () => {
    const clusters = detectOverlapClusters(ragFamily(), {
      minSimilarity: Number.NaN,
      referenceDate: new Date(NOW),
    });
    expect(clusters).toHaveLength(1);
  });

  it("ignores a non-finite cluster limit", () => {
    const clusters = detectOverlapClusters(ragFamily(), {
      maxClusters: Number.POSITIVE_INFINITY,
      referenceDate: new Date(NOW),
    });
    expect(clusters.length).toBeLessThanOrEqual(1);
  });
});

describe("detectOverlapClusters: options", () => {
  it("truncates the number of clusters", () => {
    const library: OverlapCandidateRepo[] = [];
    for (let family = 0; family < 8; family++) {
      for (let index = 0; index < 4; index++) {
        library.push(
          repo("syn/family-" + family + "-repo-" + index, {
            description: "topic" + family + " engine number " + index + " for topic" + family,
            topics: ["topic" + family, "topic" + family + "-unit"],
            stars: 100 + index,
          }),
        );
      }
    }
    const clusters = detectOverlapClusters(library, {
      maxClusters: 3,
      referenceDate: new Date(NOW),
    });
    expect(clusters).toHaveLength(3);
  });

  it("truncates the number of members per cluster", () => {
    const library: OverlapCandidateRepo[] = [];
    for (let index = 0; index < 10; index++) {
      library.push(
        repo("syn/rag-" + index, {
          description: "Retrieval augmented generation with embeddings for index " + index,
          topics: ["rag", "llm", "embeddings", "unique" + index],
          stars: 100 + index,
        }),
      );
    }
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.members.length).toBeLessThanOrEqual(6);

    const narrow = detectOverlapClusters(library, {
      maxMembersPerCluster: 3,
      referenceDate: new Date(NOW),
    });
    expect(narrow[0]!.members).toHaveLength(3);
  });

  it("drops everything when the similarity bar is out of reach", () => {
    const clusters = detectOverlapClusters(ragFamily(), {
      minSimilarity: 0.95,
      referenceDate: new Date(NOW),
    });
    expect(clusters).toEqual([]);
  });

  it("reads the reference date from a string", () => {
    const library = [
      repo("acme/old", {
        description: "Retrieval augmented generation with embeddings.",
        topics: ["rag", "llm", "embeddings"],
        pushedAt: daysAgo(100),
      }),
      repo("acme/other", {
        description: "Retrieval augmented generation with embeddings.",
        topics: ["rag", "llm", "embeddings"],
        pushedAt: daysAgo(100),
      }),
    ];
    const soon = detectOverlapClusters(library, {
      referenceDate: new Date(NOW).toISOString(),
    });
    const later = detectOverlapClusters(library, {
      referenceDate: new Date(NOW + 300 * DAY).toISOString(),
    });
    const soonMember = soon[0]!.members.find((member) => member.fullName === "acme/old")!;
    const laterMember = later[0]!.members.find((member) => member.fullName === "acme/old")!;
    expect(soonMember.reasons).not.toContain("stale_penalty");
    expect(laterMember.reasons).toContain("stale_penalty");
  });
});

describe("computeRepoOverlapSimilarity", () => {
  it("scores related projects far above the cluster threshold", () => {
    const [a, b] = ragFamily();
    expect(computeRepoOverlapSimilarity(a!, b!).score).toBeGreaterThan(0.34);
  });

  it("scores unrelated projects of the same language below 0.15", () => {
    const [react, driver] = unrelatedFamily();
    const score = computeRepoOverlapSimilarity(react!, driver!);
    expect(score.score).toBeLessThan(0.15);
  });

  it("is symmetric", () => {
    const [a, b] = ragFamily();
    const forward = computeRepoOverlapSimilarity(a!, b!);
    const backward = computeRepoOverlapSimilarity(b!, a!);
    expect(backward.score).toBeCloseTo(forward.score, 6);
    expect(backward.sharedConcepts).toEqual(forward.sharedConcepts);
  });

  it("reports the concepts two projects share", () => {
    const [a, b] = ragFamily();
    const shared = computeRepoOverlapSimilarity(a!, b!).sharedConcepts;
    expect(shared).toContain("rag");
    expect(shared).toContain("embeddings");
  });

  it("scores a project against itself at the top of the range", () => {
    const [a] = ragFamily();
    expect(computeRepoOverlapSimilarity(a!, a!).score).toBeGreaterThan(0.9);
  });

  it("scores two empty projects at zero", () => {
    const score = computeRepoOverlapSimilarity(
      { fullName: "acme/alpha" },
      { fullName: "acme/beta" },
    );
    expect(score.score).toBe(0);
    expect(score.sharedConcepts).toEqual([]);
  });

  it("keeps the score inside 0..1", () => {
    const [a, b] = ragFamily();
    const score = computeRepoOverlapSimilarity(a!, b!).score;
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(1);
  });
});

/** Families of near-identical projects: every family is one dense clique of pairs. */
function familyLibrary(families: number, size: number): OverlapCandidateRepo[] {
  const library: OverlapCandidateRepo[] = [];
  for (let family = 0; family < families; family++) {
    for (let index = 0; index < size; index++) {
      library.push(
        repo("syn/topic" + family + "-unit-" + index, {
          description:
            "topic" + family + " engine unit " + index + " for topic" + family + " workloads",
          topics: ["topic" + family, "topic" + family + "-unit-" + index],
          stars: 100 + index * 7,
          pushedAt: daysAgo(index % 200),
        }),
      );
    }
  }
  return library;
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A library with a long-tailed vocabulary: a few words everywhere, most of them rare. */
function longTailLibrary(count: number): OverlapCandidateRepo[] {
  const random = seededRandom(7);
  const word = (size: number) => Math.floor(size ** random()) - 1;
  return Array.from({ length: count }, (_, index) =>
    repo("owner" + (index % 700) + "/w" + word(3000) + "-" + index, {
      description: Array.from({ length: 12 }, () => "w" + word(3000)).join(" "),
      topics: Array.from({ length: 5 }, () => "t" + word(600)),
      language: ["Go", "Rust", "TypeScript", null][index % 4],
      stars: Math.floor(10 ** (random() * 5)),
      pushedAt: daysAgo(Math.floor(random() * 900)),
    }),
  );
}

function shuffled<T>(items: readonly T[], seed: number): T[] {
  const random = seededRandom(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Fastest of a few cold runs. Features are cached per repository object, so each run
 * gets fresh ones; the minimum keeps a busy machine from failing the test.
 */
function coldRunMs(library: readonly OverlapCandidateRepo[], runs = 5): number {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < runs; run++) {
    const fresh = library.map((entry) => ({ ...entry }));
    const started = performance.now();
    detectOverlapClusters(fresh, { referenceDate: new Date(NOW) });
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

/** Room for several 5,000-star runs in one test on a slow shared CI runner. */
const LARGE_LIBRARY_TIMEOUT_MS = 30_000;

describe("detectOverlapClusters: pairing on large libraries", () => {
  it("never joins projects that no chain of strong pairs links", () => {
    // Reference: every pair compared directly.
    const library = longTailLibrary(240);
    const bar = 0.5;
    const parent = library.map((_, index) => index);
    const find = (x: number): number => (parent[x] === x ? x : find(parent[x]!));
    for (let i = 0; i < library.length; i++) {
      for (let j = i + 1; j < library.length; j++) {
        if (computeRepoOverlapSimilarity(library[i]!, library[j]!).score >= bar) {
          parent[find(j)] = find(i);
        }
      }
    }
    const clusters = detectOverlapClusters(library, {
      minSimilarity: bar,
      maxClusters: 1000,
      maxMembersPerCluster: 100,
      referenceDate: new Date(NOW),
    });
    expect(clusters.length).toBeGreaterThan(0);
    const position = new Map(library.map((entry, index) => [entry.fullName, index]));
    for (const cluster of clusters) {
      const roots = cluster.members.map((member) => find(position.get(member.fullName)!));
      expect(new Set(roots).size).toBe(1);
    }
  });

  it("counts a generic topic in the score without letting it open a pair", () => {
    // Everyone carries "common". Two words alone score about 0.13; with it, about 0.55.
    const library = Array.from({ length: 30 }, (_, index) =>
      repo("acme/n" + index, {
        topics: ["common"],
        description:
          (index < 2 ? "alpha9 beta9 " : "") +
          Array.from({ length: 8 }, (_unused, word) => "u" + index + "x" + word).join(" "),
      }),
    );
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.members.map((member) => member.fullName)).toEqual(["acme/n0", "acme/n1"]);
  });

  it("returns the same 5,000-star result in any order", () => {
    for (const library of [familyLibrary(20, 250), longTailLibrary(5000)]) {
      const options = { referenceDate: new Date(NOW), maxClusters: 1000 };
      const expected = detectOverlapClusters(library, options);
      expect(expected.length).toBeGreaterThan(0);
      expect(detectOverlapClusters([...library].reverse(), options)).toEqual(expected);
      expect(detectOverlapClusters(shuffled(library, 11), options)).toEqual(expected);
    }
  }, LARGE_LIBRARY_TIMEOUT_MS);

  it("numbers clusters with equal ids the same in any order", () => {
    // Different concepts, one slug: the symbols are dropped from both.
    const pair = (owner: string, topic: string) =>
      [1, 2].map((n) => repo(owner + "/x" + n, { topics: [topic], language: null }));
    const library = [...pair("beta", "kit9##"), ...pair("alpha", "kit9#")];
    const options = { referenceDate: new Date(NOW) };
    const forward = detectOverlapClusters(library, options);
    expect(forward.map((cluster) => cluster.id)).toEqual(["kit9", "kit9-2"]);
    expect(detectOverlapClusters([...library].reverse(), options)).toEqual(forward);
  });

  it("keeps one family per cluster at 5,000 stars", () => {
    const clusters = detectOverlapClusters(familyLibrary(20, 250), {
      referenceDate: new Date(NOW),
    });
    expect(clusters).toHaveLength(20);
    for (const cluster of clusters) {
      const families = cluster.members.map((member) => member.fullName.split("-")[0]);
      expect(new Set(families).size).toBe(1);
      expect(cluster.members).toHaveLength(6);
    }
  });
});

describe("detectOverlapClusters: performance", () => {
  it("handles a thousand starred projects in time", () => {
    const library = familyLibrary(20, 50);
    const started = performance.now();
    const clusters = detectOverlapClusters(library, { referenceDate: new Date(NOW) });
    const elapsed = performance.now() - started;

    expect(clusters.length).toBeGreaterThan(0);
    expect(clusters.length).toBeLessThanOrEqual(20);
    for (const cluster of clusters) {
      expect(cluster.members.length).toBeGreaterThanOrEqual(2);
      expect(cluster.members.length).toBeLessThanOrEqual(6);
      expect(Number.isFinite(cluster.averageSimilarity)).toBe(true);
      expect(cluster.recommendedPrimary).toBe(cluster.members[0]!.fullName);
    }
    expect(elapsed).toBeLessThan(500);
  });

  // The limits leave headroom for shared CI runners. They catch a return to quadratic
  // pairing, not small slowdowns.
  it("scans 1,000 cold stars within 300 ms", () => {
    expect(coldRunMs(familyLibrary(20, 50), 8)).toBeLessThan(300);
  });

  it.each([
    ["dense families", () => familyLibrary(20, 250)],
    ["a few huge families", () => familyLibrary(4, 1250)],
    ["a long-tailed vocabulary", () => longTailLibrary(5000)],
  ])("scans 5,000 cold stars within 1,500 ms: %s", (_name, build) => {
    expect(coldRunMs(build())).toBeLessThan(1500);
  }, LARGE_LIBRARY_TIMEOUT_MS);
});
