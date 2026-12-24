import { afterAll, describe, expect, it } from "vitest";
import {
  findSimilarStarredRepos,
  searchLibraryItems,
  type LibrarySearchItem,
  type LibrarySearchOptions,
} from "../src/librarySearch.ts";

function item(fullName: string, description: string, extra: Partial<LibrarySearchItem> = {}): LibrarySearchItem {
  return { fullName, description, language: "", stars: 100, topics: [], ...extra };
}

const LIBRARY: LibrarySearchItem[] = [
  item("tmux/tmux", "tmux source code", { language: "C", stars: 35_000 }),
  item("zellij-org/zellij", "A terminal workspace with batteries included", { language: "Rust", stars: 21_000, topics: ["terminal", "multiplexer"] }),
  item("qdrant/qdrant", "High-performance, massive-scale similarity search engine", { language: "Rust", stars: 20_000, topics: ["hnsw", "nearest-neighbor"] }),
  item("milvus-io/milvus", "Cloud-native vector database built for scalable ANN search", { language: "Go", stars: 30_000, topics: ["vector-database"] }),
  item("gohugoio/hugo", "The world's fastest framework for building websites", { language: "Go", stars: 75_000, topics: ["static-site-generator", "blog-engine"] }),
  item("11ty/eleventy", "A simpler SSG, alternative to Jekyll", { language: "JavaScript", stars: 17_000, tags: ["blog"] }),
  item("docling-project/docling", "Document parsing for gen AI", { language: "Python", stars: 40_000, tags: ["ai"] }),
  item("tesseract-ocr/tesseract", "Open source OCR engine", { language: "C++", stars: 60_000, note: "Tried it on receipts" }),
  item("facebook/react", "The library for web and native user interfaces", { language: "JavaScript", stars: 230_000, topics: ["ui"] }),
  item("old/crawler", "A web crawler", { language: "Python", stars: 40, archived: true }),
  item("scrapy/scrapy", "Scrapy, a fast high-level scraping framework", { language: "Python", stars: 52_000, status: "using" }),
  item("zh/vec", "輕量的向量資料庫", { language: "Go", stars: 900 }),
];

const search = (query: string, options: LibrarySearchOptions = {}, items = LIBRARY) =>
  searchLibraryItems(items, query, { semantic: true, ...options });
const names = (results: Array<{ item: LibrarySearchItem }>) => results.map((r) => r.item.fullName);
const semanticNames = (query: string, items = LIBRARY) =>
  names(search(query, {}, items).filter((r) => r.matchKind === "semantic"));

describe("backward compatibility", () => {
  it("adds neither results nor fields without the option", () => {
    expect(searchLibraryItems(LIBRARY, "terminal multiplexer").map((r) => Object.keys(r))).toEqual([
      ["item", "score", "matchedFields", "snippet"],
    ]);
    expect(searchLibraryItems(LIBRARY, "fuzzy finder")).toEqual([]);
  });

  it.each(["vector", "lang:rust", "terminal multiplexer", '"web crawler"', "-ocr stars:>30000", ""])(
    "keeps the literal results of %j first, in the same order and with the same score",
    (query) => {
      const plain = searchLibraryItems(LIBRARY, query);
      const exact = search(query).slice(0, plain.length);
      expect(exact).toEqual(plain.map((result) => ({ ...result, matchKind: "exact" })));
    },
  );

  it("labels literal matches exact, without a semantic score", () => {
    const [hit] = search("milvus");
    expect(hit!.matchKind).toBe("exact");
    expect(hit).not.toHaveProperty("semanticScore");
  });
});

describe("concept recall", () => {
  it.each([
    ["terminal multiplexer", "tmux/tmux"],
    ["vector database", "qdrant/qdrant"],
    ["static site generator", "11ty/eleventy"],
    ["pdf parser", "docling-project/docling"],
    ["pdf parser", "tesseract-ocr/tesseract"],
    ["web scraping", "scrapy/scrapy"],
  ])("%s finds %s", (query, expected) => {
    expect(semanticNames(query)).toContain(expected);
  });

  it("works from a project name to its peers", () => {
    const peers = LIBRARY.filter((repo) => repo.fullName !== "tmux/tmux");
    expect(semanticNames("tmux", peers)).toEqual(["zellij-org/zellij"]);
  });

  it("ranks a repo naming the concept above one only hinting at it", () => {
    const found = semanticNames("pdf parser");
    expect(found.indexOf("docling-project/docling")).toBeLessThan(found.indexOf("tesseract-ocr/tesseract"));
  });

  it("matches plural and singular forms", () => {
    expect(semanticNames("vector databases")).toContain("milvus-io/milvus");
  });

  it("scores semantic matches between 0 and 1, sorted, below every literal match", () => {
    const results = search("vector database");
    const exact = results.filter((r) => r.matchKind === "exact");
    const semantic = results.filter((r) => r.matchKind === "semantic");
    expect(names(exact)).toEqual(["milvus-io/milvus"]);
    expect(semantic.length).toBeGreaterThan(0);
    for (const result of semantic) {
      expect(result.semanticScore).toBeGreaterThan(0);
      expect(result.semanticScore).toBeLessThanOrEqual(1);
      expect(result.score).toBe(result.semanticScore);
    }
    const scores = results.map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("does not list a repo twice", () => {
    const found = names(search("static site generator"));
    expect(new Set(found).size).toBe(found.length);
  });

  it("leaves a one-word query with literal matches alone", () => {
    expect(semanticNames("ocr")).toEqual([]);
  });

  it("returns nothing for generic, unknown or half-covered queries", () => {
    expect(search("fast simple tool")).toEqual([]);
    expect(search("qwertyuiop zxcvbnm")).toEqual([]);
    expect(semanticNames("vector qwertyuiop")).toEqual([]);
  });

  it("honours minScore and limit", () => {
    expect(search("vector database", { semantic: { minScore: 0.99 } })).toHaveLength(1);
    expect(search("vector database", { semantic: { limit: 1 } })).toHaveLength(2);
  });
});

describe("operators stay strict", () => {
  it("applies lang, stars and is filters to semantic matches", () => {
    expect(names(search("vector database lang:rust"))).toEqual(["qdrant/qdrant"]);
    expect(names(search("web scraping"))).toContain("old/crawler");
    expect(names(search("web scraping stars:>1000"))).toEqual(["scrapy/scrapy"]);
    expect(names(search("web scraping -is:archived"))).toEqual(["scrapy/scrapy"]);
  });

  it("applies tag, has and status filters to semantic matches", () => {
    expect(names(search("static site generator tag:blog"))).toEqual(["11ty/eleventy"]);
    expect(names(search("pdf parser has:note"))).toEqual(["tesseract-ocr/tesseract"]);
    expect(names(search("web scraping status:using"))).toEqual(["scrapy/scrapy"]);
  });

  it("drops semantic matches containing an excluded word or phrase", () => {
    expect(names(search("pdf parser -ocr"))).toEqual(["docling-project/docling"]);
    expect(names(search('pdf parser -"document parsing"'))).toEqual(["tesseract-ocr/tesseract"]);
  });

  it("never loosens a quoted phrase", () => {
    expect(names(search('"vector database"'))).toEqual(["milvus-io/milvus"]);
    expect(search('"terminal multiplexer"')).toEqual([]);
    expect(names(search('vector database "similarity search"'))).toEqual(["qdrant/qdrant"]);
  });

  it("puts the item with the exact phrase before conceptual ones", () => {
    const [first, ...rest] = search("vector database");
    expect(first!.item.fullName).toBe("milvus-io/milvus");
    expect(rest.every((r) => r.matchKind === "semantic")).toBe(true);
  });
});

describe("Unicode", () => {
  it("connects CJK and English names of a concept, both ways", () => {
    expect(names(search("向量資料庫"))).toEqual(expect.arrayContaining(["zh/vec", "milvus-io/milvus"]));
    const others = LIBRARY.filter((repo) => repo.fullName !== "zh/vec");
    expect(semanticNames("向量数据库", others)).toContain("qdrant/qdrant");
    expect(semanticNames("ベクトルデータベース", others)).toContain("qdrant/qdrant");
    expect(semanticNames("벡터 데이터베이스", others)).toContain("qdrant/qdrant");
    expect(semanticNames("vector database")).toContain("zh/vec");
  });

  it("survives emoji, lone surrogates and missing fields", () => {
    const items: LibrarySearchItem[] = [{ fullName: "a/b" }, { fullName: "", description: "🚀\ud800" }];
    expect(() => search("🚀 \ud800 向量", {}, items)).not.toThrow();
    expect(findSimilarStarredRepos("a/b", items)).toEqual([]);
  });
});

describe("findSimilarStarredRepos", () => {
  const similar = (target: string, options = {}) => findSimilarStarredRepos(target, LIBRARY, options);

  it("ranks the closest repo first and explains why", () => {
    const [first] = similar("qdrant/qdrant");
    expect(["milvus-io/milvus", "zh/vec"]).toContain(first!.item.fullName);
    expect(first!.sharedConcepts).toContain("vector-database");
    expect(similar("tmux/tmux")[0]!.item.fullName).toBe("zellij-org/zellij");
  });

  it("leaves out the target, whatever its case, and unrelated repos", () => {
    const found = names(similar("QDRANT/Qdrant", { topK: 50 }));
    expect(found.length).toBeGreaterThan(0);
    expect(found).not.toContain("qdrant/qdrant");
    expect(found).not.toContain("facebook/react");
  });

  it("does not take a shared language for similarity", () => {
    const items = [
      item("a/one", "Weather forecast", { language: "Rust" }),
      item("b/two", "Chess puzzles", { language: "Rust" }),
    ];
    expect(findSimilarStarredRepos("a/one", items, { minSimilarity: 0 })).toEqual([]);
  });

  it("sorts by similarity and honours topK and minSimilarity", () => {
    const scores = similar("milvus-io/milvus", { topK: 50, minSimilarity: 0 }).map((r) => r.similarity);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores.every((score) => score > 0 && score <= 1)).toBe(true);
    expect(similar("milvus-io/milvus", { topK: 1 })).toHaveLength(1);
    expect(similar("milvus-io/milvus", { topK: 0 })).toEqual([]);
    expect(similar("milvus-io/milvus", { minSimilarity: 1.01 })).toEqual([]);
  });

  it("returns nothing for an empty library or an unknown target", () => {
    expect(findSimilarStarredRepos("a/b", [])).toEqual([]);
    expect(findSimilarStarredRepos("a/b", {})).toEqual([]);
    expect(similar("no/such")).toEqual([]);
  });

  it("accepts the repos record of the app state", () => {
    const record = Object.fromEntries(LIBRARY.map((repo) => [repo.fullName, repo]));
    expect(findSimilarStarredRepos("tmux/tmux", record)).toEqual(similar("tmux/tmux"));
  });

  it("compares CJK descriptions and joins the shared characters into words", () => {
    const items = [
      item("a/one", "繁體中文輸入法引擎"),
      item("b/two", "跨平台輸入法引擎"),
      item("c/three", "天氣預報服務"),
    ];
    const found = findSimilarStarredRepos("a/one", items);
    expect(names(found)).toEqual(["b/two"]);
    expect(found[0]!.sharedConcepts).toEqual(["輸入法引擎"]);
  });

  it("notices items replaced in the same array", () => {
    const items = [item("a/one", "terminal multiplexer"), item("b/two", "weather forecast")];
    expect(findSimilarStarredRepos("a/one", items)).toEqual([]);
    items[1] = item("b/two", "tmux clone");
    expect(names(findSimilarStarredRepos("a/one", items))).toEqual(["b/two"]);
  });
});

describe("5,000 stars", () => {
  const WORDS = [
    "terminal", "agent", "debugger", "viewer", "compiler", "renderer", "workflow", "embedded",
    "database", "streaming", "parser", "vector", "multiplexer", "editor", "incremental", "typed",
    "offline", "distributed", "scheduler", "profiler", "sandbox", "runtime", "gateway", "search",
  ];
  const library = (size = 5_000) => {
    let seed = 7;
    const pick = () => WORDS[(seed = (seed * 48_271) % 2_147_483_647) % WORDS.length]!;
    return Array.from({ length: size }, (_, i) =>
      item(`owner${i % 900}/${pick()}-${pick()}-${i}`, Array.from({ length: 10 }, pick).join(" "), {
        language: ["Rust", "Go", "Python"][i % 3],
        topics: [pick(), `${pick()}-${pick()}`],
      }),
    );
  };
  const time = (run: () => void) => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };
  const report: string[] = [];
  afterAll(() => console.info(`5k semantic\n${report.join("\n")}`));

  /** Fastest of several runs: the cost of the work, not of a busy machine. */
  function measure(label: string, run: (items: LibrarySearchItem[]) => void) {
    const cold: number[] = [];
    const warm: number[] = [];
    const warmQuarter: number[] = [];
    for (let i = 0; i < 3; i++) {
      const items = library();
      const quarter = library(1_250);
      cold.push(time(() => run(items)));
      run(quarter);
      // Alternating the sizes exposes both to the same load.
      for (let j = 0; j < 5; j++) {
        warm.push(time(() => run(items)));
        warmQuarter.push(time(() => run(quarter)));
      }
    }
    const result = { cold: Math.min(...cold), warm: Math.min(...warm), warmQuarter: Math.min(...warmQuarter) };
    report.push(
      `${label}: cold ${cold.map((ms) => ms.toFixed(1)).join("/")} ms, warm ${result.warm.toFixed(1)} ms, ` +
        `warm at a quarter of the size ${result.warmQuarter.toFixed(1)} ms`,
    );
    return result;
  }

  /**
   * A warm call takes well under 40 ms when idle; the limit leaves room for a fully loaded
   * machine. The two comparisons hold at any load: a repeated call must profit from the cached
   * features, and four times the stars must cost about four times as much, not sixteen.
   */
  function expectFast({ cold, warm, warmQuarter }: ReturnType<typeof measure>) {
    expect(warm).toBeLessThan(200);
    expect(warm).toBeLessThan(cold / 2);
    expect(warm / warmQuarter).toBeLessThan(10);
    // The first call also reads every description; many times the measured value.
    expect(cold).toBeLessThan(1_500);
  }

  it("finds similar repos quickly and in linear time", () => {
    expectFast(
      measure("findSimilarStarredRepos", (items) => {
        expect(findSimilarStarredRepos(items[42]!.fullName, items)).toHaveLength(5);
      }),
    );
  });

  it("answers a concept query quickly and in linear time", () => {
    expectFast(
      measure("semantic search", (items) => {
        expect(search("vector database", {}, items).length).toBeGreaterThan(0);
      }),
    );
  });
});
