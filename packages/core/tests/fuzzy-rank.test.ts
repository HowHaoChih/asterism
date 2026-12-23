/**
 * The fuzzy matching engine behind the command palette.
 *
 * The suite checks the three things the palette depends on: the ranking order a user
 * feels (exact, prefix, word-initial, scattered), the exactness of the highlight
 * intervals (the highlighted text must rebuild the original string), and the safety
 * of the engine under hostile input (long queries, regular-expression metacharacters,
 * Unicode scripts and a 5,000 item library).
 */
import { describe, expect, it } from "vitest";
import {
  fuzzyMatch,
  fuzzyRank,
  splitHighlightSegments,
  type FuzzyMatchResult,
  type FuzzyRankItem,
  type HighlightRange,
} from "../src/fuzzyRank.ts";

const CANDIDATES = [
  "deepseek-ai/deepseek-harness",
  "andersen shading",
  "Zen Focus Triage",
  "TasteMomentumCard",
  "Tampered minuscule chartlet",
] as const;

function scoreOf(query: string, candidate: string): number {
  const result = fuzzyMatch(query, candidate);
  if (!result) throw new Error(`no match for ${query} in ${candidate}`);
  return result.score;
}

function rangesOf(query: string, candidate: string): HighlightRange[] {
  const result = fuzzyMatch(query, candidate);
  if (!result) throw new Error(`no match for ${query} in ${candidate}`);
  return result.ranges;
}

function rankOf(items: readonly string[], query: string): FuzzyRankItem<string>[] {
  return fuzzyRank(items, query, { getPrimary: (item) => item });
}

/** The highlighted parts, in order, as plain text. */
function highlightedText(text: string, ranges: readonly HighlightRange[]): string {
  return splitHighlightSegments(text, ranges)
    .filter((segment) => segment.highlighted)
    .map((segment) => segment.text)
    .join("");
}

describe("fuzzyMatch: matching layers", () => {
  it("scores an exact match highest", () => {
    expect(scoreOf("abc", "abc")).toBeGreaterThan(scoreOf("abc", "abcdef"));
  });

  it("matches exactly, ignoring case", () => {
    const result = fuzzyMatch("ABC", "abc");
    expect(result).not.toBeNull();
    expect(result!.score).toBeGreaterThan(0);
    expect(result!.ranges).toEqual([[0, 3]]);
  });

  it("ranks a prefix above a word-boundary substring", () => {
    expect(scoreOf("abc", "abcdef")).toBeGreaterThan(scoreOf("abc", "xx abc"));
  });

  it("ranks a word-boundary substring above a plain substring", () => {
    expect(scoreOf("abc", "xx abc")).toBeGreaterThan(scoreOf("abc", "xxabc"));
  });

  it("ranks a plain substring above a scattered subsequence", () => {
    expect(scoreOf("abc", "xxabc")).toBeGreaterThan(scoreOf("abc", "axxbxxc"));
  });

  it("finds a word-initial abbreviation in a repository name", () => {
    const result = fuzzyMatch("dsh", "deepseek-ai/deepseek-harness");
    expect(result).not.toBeNull();
    expect(result!.score).toBeGreaterThan(0);
    expect(result!.ranges.length).toBeGreaterThan(0);
  });

  it("prefers the word-initial abbreviation over scattered letters", () => {
    expect(scoreOf("dsh", "deepseek-ai/deepseek-harness")).toBeGreaterThan(
      scoreOf("dsh", "andersen shading"),
    );
  });

  it("prefers the word-initial abbreviation over scattered letters (spaces)", () => {
    expect(scoreOf("zft", "Zen Focus Triage")).toBeGreaterThan(
      scoreOf("zft", "zebra flinty trinket"),
    );
  });

  it("rewards camelCase boundaries", () => {
    expect(scoreOf("tmc", "TasteMomentumCard")).toBeGreaterThan(
      scoreOf("tmc", "Tampered minuscule chartlet"),
    );
  });

  it("prefers a consecutive substring over the same letters spread out", () => {
    expect(scoreOf("focus", "Zen Focus Triage")).toBeGreaterThan(
      scoreOf("focus", "Fickle Organic Citrus Store"),
    );
  });

  it("returns null when the query is not present", () => {
    expect(fuzzyMatch("zzz", "deepseek-ai/deepseek-harness")).toBeNull();
    expect(fuzzyMatch("abc", "")).toBeNull();
  });

  it("never returns a score of zero or less", () => {
    for (const candidate of CANDIDATES) {
      for (const query of ["d", "ds", "dsh", "z", "zt", "t", "tm", "a", "e", "i", "o", "u"]) {
        const result = fuzzyMatch(query, candidate);
        if (result) expect(result.score).toBeGreaterThan(0);
      }
    }
  });
});

describe("fuzzyMatch: highlight ranges", () => {
  it("covers the whole string for an exact match", () => {
    expect(rangesOf("abc", "abc")).toEqual([[0, 3]]);
  });

  it("covers only the matched prefix", () => {
    expect(rangesOf("ab", "abcdef")).toEqual([[0, 2]]);
  });

  it("merges adjacent indices into one range", () => {
    const ranges = rangesOf("abc", "abcdef");
    expect(ranges).toEqual([[0, 3]]);
  });

  it("keeps ranges strictly increasing and never overlapping", () => {
    const ranges = rangesOf("dsh", "deepseek-ai/deepseek-harness");
    expect(ranges.length).toBeGreaterThan(1);
    for (let i = 1; i < ranges.length; i += 1) {
      expect(ranges[i]![0]).toBeGreaterThan(ranges[i - 1]![1]);
    }
    for (const [start, end] of ranges) {
      expect(end).toBeGreaterThan(start);
    }
  });

  it("keeps every range inside the candidate", () => {
    const candidate = "deepseek-ai/deepseek-harness";
    for (const [start, end] of rangesOf("dsh", candidate)) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(candidate.length);
    }
  });

  it("rebuilds the original text from the segments", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["d", "deepseek-ai/deepseek-harness"],
      ["ds", "deepseek-ai/deepseek-harness"],
      ["dsh", "deepseek-ai/deepseek-harness"],
      ["zft", "Zen Focus Triage"],
      ["tmc", "TasteMomentumCard"],
      ["a", "andersen shading"],
      ["e", "Zen Focus Triage"],
    ];
    for (const [query, candidate] of pairs) {
      const ranges = rangesOf(query, candidate);
      const rebuilt = splitHighlightSegments(candidate, ranges)
        .map((segment) => segment.text)
        .join("");
      expect(rebuilt).toBe(candidate);
    }
  });

  it("highlights the matched characters", () => {
    expect(highlightedText("abcdef", rangesOf("abc", "abcdef"))).toBe("abc");
    expect(highlightedText("Zen Focus Triage", rangesOf("zft", "Zen Focus Triage"))).toBe(
      "ZFT",
    );
  });

  it("marks the highlighted segments as highlighted", () => {
    const segments = splitHighlightSegments("abcdef", [[2, 4]]);
    expect(segments).toEqual([
      { text: "ab", highlighted: false },
      { text: "cd", highlighted: true },
      { text: "ef", highlighted: false },
    ]);
  });

  it("returns the whole text as one plain segment when there is no range", () => {
    expect(splitHighlightSegments("abcdef", [])).toEqual([
      { text: "abcdef", highlighted: false },
    ]);
  });

  it("ignores out-of-bounds and inverted ranges without losing characters", () => {
    const segments = splitHighlightSegments("abcdef", [
      [2, 99],
      [-5, 1],
      [4, 3],
    ]);
    expect(segments.map((segment) => segment.text).join("")).toBe("abcdef");
  });

  it("never splits a surrogate pair", () => {
    const text = "a\u{1F600}b";
    const result = fuzzyMatch("b", text);
    expect(result).not.toBeNull();
    const segments = splitHighlightSegments(text, result!.ranges);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(segments.map((segment) => segment.text).join("")).toContain("\u{1F600}");
    expect(highlightedText(text, result!.ranges)).toBe("b");
  });

  it("matches an astral character as one range", () => {
    const text = "a\u{1F600}b";
    const result = fuzzyMatch("\u{1F600}", text);
    expect(result).not.toBeNull();
    expect(result!.ranges).toEqual([[1, 3]]);
    expect(text.slice(1, 3)).toBe("\u{1F600}");
  });
});

describe("fuzzyMatch: Unicode and CJK", () => {
  it("matches Traditional Chinese", () => {
    const result = fuzzyMatch("星標", "星標收藏");
    expect(result).not.toBeNull();
    expect(highlightedText("星標收藏", result!.ranges)).toBe("星標");
  });

  it("matches Simplified Chinese", () => {
    const result = fuzzyMatch("收藏", "星标收藏夹");
    expect(result).not.toBeNull();
    expect(highlightedText("星标收藏夹", result!.ranges)).toBe("收藏");
  });

  it("matches Japanese", () => {
    const result = fuzzyMatch("検索", "全文検索エンジン");
    expect(result).not.toBeNull();
    expect(highlightedText("全文検索エンジン", result!.ranges)).toBe("検索");
  });

  it("matches Korean", () => {
    const result = fuzzyMatch("검색", "빠른검색엔진");
    expect(result).not.toBeNull();
    expect(highlightedText("빠른검색엔진", result!.ranges)).toBe("검색");
  });

  it("matches a subsequence of CJK characters", () => {
    const result = fuzzyMatch("星收", "星標收藏");
    expect(result).not.toBeNull();
    expect(result!.ranges.length).toBe(2);
    expect(highlightedText("星標收藏", result!.ranges)).toBe("星收");
  });

  it("matches a mixed Latin and CJK query", () => {
    const result = fuzzyMatch("cmdk星", "Cmd+K 星標面板");
    expect(result).not.toBeNull();
    expect(result!.ranges.length).toBeGreaterThanOrEqual(2);
  });

  it("folds full-width ASCII to half-width", () => {
    const result = fuzzyMatch("abc", "ＡＢＣ");
    expect(result).not.toBeNull();
    expect(result!.score).toBeGreaterThan(0);
  });

  it("rebuilds a mixed-script text exactly", () => {
    const text = "cmd+k 星標 検索 검색";
    const ranges = rangesOf("k星検", text);
    expect(splitHighlightSegments(text, ranges).map((s) => s.text).join("")).toBe(text);
  });
});

describe("fuzzyRank", () => {
  it("keeps the given order for an empty query", () => {
    const ranked = rankOf(["c", "a", "b"], "");
    expect(ranked.map((entry) => entry.item)).toEqual(["c", "a", "b"]);
    expect(ranked.every((entry) => entry.score === 0)).toBe(true);
    expect(ranked.every((entry) => entry.ranges.length === 0)).toBe(true);
  });

  it("treats a blank query as an empty query", () => {
    expect(rankOf(["c", "a"], "   ").map((entry) => entry.item)).toEqual(["c", "a"]);
  });

  it("cuts the result at the limit", () => {
    const items = Array.from({ length: 200 }, (_, i) => `item-${i}`);
    expect(rankOf(items, "item").length).toBe(50);
    expect(fuzzyRank(items, "item", { getPrimary: (item) => item, limit: 5 }).length).toBe(5);
  });

  it("does not return more items than it has", () => {
    expect(rankOf(["alpha"], "alpha").length).toBe(1);
  });

  it("orders exact, prefix, boundary substring, substring and subsequence", () => {
    const ranked = rankOf([
      "a x b x c",
      "xxabcxx",
      "xx abc",
      "abcdef",
      "abc",
    ], "abc");
    expect(ranked.map((entry) => entry.item)).toEqual([
      "abc",
      "abcdef",
      "xx abc",
      "xxabcxx",
      "a x b x c",
    ]);
  });

  it("scores every hit above zero and sorts by descending score", () => {
    const ranked = rankOf(CANDIDATES, "d");
    expect(ranked.length).toBeGreaterThan(0);
    for (const entry of ranked) expect(entry.score).toBeGreaterThan(0);
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i]!.score).toBeLessThanOrEqual(ranked[i - 1]!.score);
    }
  });

  it("keeps the original order of equally scored items", () => {
    const ranked = rankOf(["aa", "bb", "cc", "dd"], "x");
    expect(ranked).toHaveLength(0);
    const same = rankOf(["one", "owe", "three"], "o");
    expect(same.map((entry) => entry.item)).toEqual(["one", "owe"]);
    expect(same[0]!.score).toBe(same[1]!.score);
  });

  it("drops items below the minimum score", () => {
    const items = ["alpha", "alphabet", "alpine"];
    const ranked = fuzzyRank(items, "alp", {
      getPrimary: (item) => item,
      minScore: 100_000,
    });
    expect(ranked).toHaveLength(0);
  });

  it("weights a primary hit above a secondary hit", () => {
    const ranked = fuzzyRank(
      [
        { name: "unrelated", keyword: "needle" },
        { name: "needle", keyword: "unrelated" },
      ],
      "needle",
      { getPrimary: (item) => item.name, getSecondary: (item) => item.keyword },
    );
    expect(ranked[0]!.item.name).toBe("needle");
    expect(ranked[0]!.matchedField).toBe("primary");
    expect(ranked[1]!.matchedField).toBe("secondary");
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });

  it("keeps the primary ranges valid for the primary text", () => {
    const ranked = fuzzyRank(
      [{ name: "needle", keyword: "haystack" }],
      "needle",
      { getPrimary: (item) => item.name, getSecondary: (item) => item.keyword },
    );
    const entry = ranked[0]!;
    expect(splitHighlightSegments(entry.item.name, entry.ranges).map((s) => s.text).join("")).toBe(
      entry.item.name,
    );
  });

  it("accepts a list of secondary keywords", () => {
    const ranked = fuzzyRank(
      [
        { name: "unrelated", keywords: ["alpha", "beta"] },
        { name: "other", keywords: ["gamma"] },
      ],
      "beta",
      { getPrimary: (item) => item.name, getSecondary: (item) => item.keywords },
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.matchedField).toBe("secondary");
    expect(ranked[0]!.item.name).toBe("unrelated");
  });

  it("survives a null or undefined secondary field", () => {
    const ranked = fuzzyRank(
      [
        { name: "alpha", keyword: null },
        { name: "beta", keyword: undefined },
        { name: "alpha2", keyword: "alpha" },
      ],
      "alpha",
      { getPrimary: (item) => item.name, getSecondary: (item) => item.keyword },
    );
    expect(ranked.length).toBe(2);
    expect(ranked[0]!.matchedField).toBe("primary");
  });

  it("reports the field that matched", () => {
    const ranked = fuzzyRank(
      [
        { name: "primary-name", keyword: "keyword" },
        { name: "other", keyword: "primary-name" },
      ],
      "primary-name",
      { getPrimary: (item) => item.name, getSecondary: (item) => item.keyword },
    );
    expect(ranked[0]!.matchedField).toBe("primary");
    expect(ranked[1]!.matchedField).toBe("secondary");
  });
});

describe("fuzzyRank: hostile input", () => {
  it("survives a 10,000 character query", () => {
    const query = "a".repeat(10_000);
    const start = performance.now();
    const ranked = rankOf(["aaaa", "deepseek-ai/deepseek-harness"], query);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(250);
    expect(Array.isArray(ranked)).toBe(true);
  });

  it("treats regular-expression metacharacters as literal text", () => {
    const candidates = ["a.*b", "c+d?", "e^f$g", "(h)", "i|j", "k[l]", "m\\n"];
    for (const candidate of candidates) {
      const result = fuzzyMatch(candidate, candidate);
      expect(result).not.toBeNull();
      expect(result!.score).toBeGreaterThan(0);
    }
    expect(fuzzyMatch(".*", "abc")).toBeNull();
  });

  it("does not blow up on a long repeated pattern", () => {
    const query = "(a+)+$";
    const candidate = `${"a".repeat(2_000)}!`;
    const start = performance.now();
    const result = fuzzyMatch(query, candidate);
    expect(performance.now() - start).toBeLessThan(250);
    expect(result === null || result.score > 0).toBe(true);
  });

  it("handles an empty candidate", () => {
    expect(fuzzyMatch("a", "")).toBeNull();
  });

  it("handles an empty item list", () => {
    expect(rankOf([], "abc")).toEqual([]);
  });

  it("handles a query that is only spaces", () => {
    expect(fuzzyMatch("   ", "abc")).toBeNull();
  });
});

describe("fuzzyRank: 5,000 candidates", () => {
  const items = Array.from({ length: 5_000 }, (_, i) => `owner${i % 900}/repo-${i}-toolkit`);

  it("answers in well under a quarter of a second", () => {
    const start = performance.now();
    const ranked = fuzzyRank(items, "rtk", { getPrimary: (item) => item });
    const elapsed = performance.now() - start;
    console.info(`fuzzyRank over 5,000 candidates: ${elapsed.toFixed(2)} ms`);
    expect(elapsed).toBeLessThan(250);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.length).toBeLessThanOrEqual(50);
  });

  it("answers a single-character query just as fast", () => {
    const start = performance.now();
    const ranked = fuzzyRank(items, "r", { getPrimary: (item) => item });
    const elapsed = performance.now() - start;
    console.info(`fuzzyRank over 5,000 candidates (one character): ${elapsed.toFixed(2)} ms`);
    expect(elapsed).toBeLessThan(250);
    expect(ranked.length).toBe(50);
  });

  it("keeps the results sorted", () => {
    const ranked = fuzzyRank(items, "toolkit", { getPrimary: (item) => item });
    for (let i = 1; i < ranked.length; i += 1) {
      expect(ranked[i]!.score).toBeLessThanOrEqual(ranked[i - 1]!.score);
    }
    for (const entry of ranked) {
      expect(entry.ranges.length).toBeGreaterThan(0);
    }
  });
});

describe("fuzzyMatch: determinism", () => {
  it("returns the same result for the same pair", () => {
    for (const candidate of CANDIDATES) {
      const first: FuzzyMatchResult | null = fuzzyMatch("ds", candidate);
      const second: FuzzyMatchResult | null = fuzzyMatch("ds", candidate);
      expect(first).toEqual(second);
    }
  });
});
