import { describe, expect, it } from "vitest";
import {
  MAX_SEARCH_QUERY_CHARS,
  SEARCH_CHIP_KINDS,
  parseSearchQueryToChips,
  removeSearchChip,
  serializeSearchChips,
  suggestQueryCompletions,
  upsertSearchChip,
  type SearchAutocompleteVocabulary,
} from "../src/searchQueryDsl.ts";

const VOCABULARY: SearchAutocompleteVocabulary = {
  languages: ["Rust", "TypeScript", "Jupyter Notebook"],
  tags: ["ai", "database"],
  topics: ["llm", "local-first"],
  curators: ["antirez"],
  licenses: ["MIT", "Apache-2.0"],
};

describe("parseSearchQueryToChips — operator parsing", () => {
  it("returns an empty result for an empty query", () => {
    const parsed = parseSearchQueryToChips("");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("");
    expect(parsed.freeTokens).toEqual([]);
  });

  it("parses a single lang operator", () => {
    const parsed = parseSearchQueryToChips("lang:rust");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.kind).toBe("lang");
    expect(parsed.chips[0]!.value).toBe("rust");
    expect(parsed.chips[0]!.negated).toBe(false);
    expect(parsed.chips[0]!.rawToken).toBe("lang:rust");
    expect(parsed.freeText).toBe("");
  });

  it("parses several operators at once", () => {
    const parsed = parseSearchQueryToChips("lang:rust stars:>1000 tag:ai is:archived");
    expect(parsed.chips.map((chip) => chip.kind)).toEqual([
      "lang",
      "stars",
      "tag",
      "is",
    ]);
    expect(parsed.chips.map((chip) => chip.value)).toEqual([
      "rust",
      ">1000",
      "ai",
      "archived",
    ]);
  });

  it("parses a negated lang operator", () => {
    const parsed = parseSearchQueryToChips("-lang:java");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.negated).toBe(true);
    expect(parsed.chips[0]!.value).toBe("java");
    expect(parsed.chips[0]!.rawToken).toBe("-lang:java");
  });

  it("parses a negated is operator", () => {
    const parsed = parseSearchQueryToChips("-is:archived");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.kind).toBe("is");
    expect(parsed.chips[0]!.negated).toBe(true);
  });

  it("supports every documented operator kind", () => {
    const parsed = parseSearchQueryToChips(
      "lang:rust stars:>10 tag:ai topic:llm curator:antirez license:MIT has:note is:active",
    );
    expect(parsed.chips).toHaveLength(SEARCH_CHIP_KINDS.length);
    expect(parsed.chips.map((chip) => chip.kind)).toEqual([...SEARCH_CHIP_KINDS]);
  });

  it("keeps an unknown operator in the free text", () => {
    const parsed = parseSearchQueryToChips("foo:bar");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("foo:bar");
    expect(parsed.freeTokens).toEqual(["foo:bar"]);
  });

  it("keeps a URL in the free text without swallowing it", () => {
    const parsed = parseSearchQueryToChips("https://github.com/antirez/redis");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("https://github.com/antirez/redis");
  });

  it("keeps plain words in the free text", () => {
    const parsed = parseSearchQueryToChips("local first database");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeTokens).toEqual(["local", "first", "database"]);
    expect(parsed.freeText).toBe("local first database");
  });

  it("keeps a quoted phrase in the free text with its quotes", () => {
    const parsed = parseSearchQueryToChips('"deep learning" rust');
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeTokens).toEqual(['"deep learning"', "rust"]);
  });

  it("accepts the language alias", () => {
    const parsed = parseSearchQueryToChips("language:rust");
    expect(parsed.chips[0]!.kind).toBe("lang");
    expect(parsed.chips[0]!.value).toBe("rust");
  });

  it("accepts a full width colon", () => {
    const parsed = parseSearchQueryToChips("lang：rust");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.value).toBe("rust");
  });

  it("accepts a space after the colon", () => {
    const parsed = parseSearchQueryToChips("lang: rust");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.kind).toBe("lang");
    expect(parsed.chips[0]!.value).toBe("rust");
  });
});

describe("parseSearchQueryToChips — quoted values", () => {
  it("parses a quoted value that contains a space", () => {
    const parsed = parseSearchQueryToChips('tag:"ai agent"');
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.kind).toBe("tag");
    expect(parsed.chips[0]!.value).toBe("ai agent");
    expect(parsed.chips[0]!.rawToken).toBe('tag:"ai agent"');
  });

  it("parses a negated quoted value", () => {
    const parsed = parseSearchQueryToChips('-lang:"Jupyter Notebook"');
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.negated).toBe(true);
    expect(parsed.chips[0]!.value).toBe("Jupyter Notebook");
  });

  it("keeps a quoted value together with following operators", () => {
    const parsed = parseSearchQueryToChips('tag:"ai agent" stars:>10');
    expect(parsed.chips).toHaveLength(2);
    expect(parsed.chips[0]!.value).toBe("ai agent");
    expect(parsed.chips[1]!.value).toBe(">10");
  });

  it("treats an unclosed quote as running to the end of the input", () => {
    const parsed = parseSearchQueryToChips('tag:"ai agent');
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.value).toBe("ai agent");
  });
});

describe("parseSearchQueryToChips — value validation", () => {
  it("accepts the documented stars comparisons", () => {
    expect(parseSearchQueryToChips("stars:>1000").chips[0]!.value).toBe(">1000");
    expect(parseSearchQueryToChips("stars:>=500").chips[0]!.value).toBe(">=500");
    expect(parseSearchQueryToChips("stars:<100").chips[0]!.value).toBe("<100");
    expect(parseSearchQueryToChips("stars:100..5000").chips[0]!.value).toBe("100..5000");
  });

  it("keeps an invalid stars value in the free text", () => {
    const parsed = parseSearchQueryToChips("stars:abc");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("stars:abc");
  });

  it("accepts the documented has values", () => {
    for (const value of ["note", "tags", "brief"]) {
      const parsed = parseSearchQueryToChips("has:" + value);
      expect(parsed.chips).toHaveLength(1);
      expect(parsed.chips[0]!.kind).toBe("has");
      expect(parsed.chips[0]!.value).toBe(value);
    }
  });

  it("keeps an invalid has value in the free text", () => {
    const parsed = parseSearchQueryToChips("has:whatever");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("has:whatever");
  });

  it("accepts the documented is values", () => {
    for (const value of ["archived", "active", "stale", "starred"]) {
      const parsed = parseSearchQueryToChips("is:" + value);
      expect(parsed.chips).toHaveLength(1);
      expect(parsed.chips[0]!.kind).toBe("is");
      expect(parsed.chips[0]!.value).toBe(value);
    }
  });

  it("keeps an invalid is value in the free text", () => {
    const parsed = parseSearchQueryToChips("is:whatever");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("is:whatever");
  });

  it("normalizes has and is values to lower case", () => {
    expect(parseSearchQueryToChips("is:Archived").chips[0]!.value).toBe("archived");
    expect(parseSearchQueryToChips("has:Note").chips[0]!.value).toBe("note");
  });
});
describe("parseSearchQueryToChips — safety", () => {
  it("deduplicates identical chips case insensitively", () => {
    const parsed = parseSearchQueryToChips("lang:Rust lang:rust LANG:RUST");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.value).toBe("Rust");
  });

  it("keeps a negated and a positive chip of the same kind apart", () => {
    const parsed = parseSearchQueryToChips("lang:rust -lang:rust");
    expect(parsed.chips).toHaveLength(2);
    expect(parsed.chips[0]!.negated).toBe(false);
    expect(parsed.chips[1]!.negated).toBe(true);
  });

  it("produces deterministic and unique chip ids", () => {
    const first = parseSearchQueryToChips("lang:rust -is:archived");
    const second = parseSearchQueryToChips("lang:rust -is:archived");
    expect(first.chips.map((chip) => chip.id)).toEqual(second.chips.map((chip) => chip.id));
    expect(first.chips[0]!.id).toBe("lang:rust");
    expect(first.chips[1]!.id).toBe("-is:archived");
  });

  it("strips control characters out of values", () => {
    const parsed = parseSearchQueryToChips("lang:ru\u0000st");
    expect(parsed.chips).toHaveLength(1);
    expect(parsed.chips[0]!.value).toBe("rust");
  });

  it("never treats a prototype pollution key as an operator", () => {
    const parsed = parseSearchQueryToChips("__proto__:x constructor:y");
    expect(parsed.chips).toEqual([]);
    expect(parsed.freeText).toBe("__proto__:x constructor:y");
  });

  it("truncates an over long input safely", () => {
    const parsed = parseSearchQueryToChips("x".repeat(MAX_SEARCH_QUERY_CHARS + 5000));
    expect(parsed.freeText).toHaveLength(MAX_SEARCH_QUERY_CHARS);
  });

  it("never throws on malformed input", () => {
    const inputs = ["", "-", ":", ":::", "-:", '""', "lang:", "lang:>"];
    for (const input of inputs) {
      expect(() => parseSearchQueryToChips(input)).not.toThrow();
    }
  });
});

describe("serializeSearchChips — round trip", () => {
  it("serializes a chip back to its canonical form", () => {
    const parsed = parseSearchQueryToChips("lang:rust");
    expect(serializeSearchChips(parsed)).toBe("lang:rust");
  });

  it("adds the quotes a value with a space needs", () => {
    const parsed = parseSearchQueryToChips('tag:"ai agent"');
    expect(serializeSearchChips(parsed)).toBe('tag:"ai agent"');
  });

  it("keeps the negation prefix", () => {
    const parsed = parseSearchQueryToChips("-is:archived");
    expect(serializeSearchChips(parsed)).toBe("-is:archived");
  });

  it("returns an empty string for an empty result", () => {
    expect(serializeSearchChips({ chips: [] })).toBe("");
    expect(serializeSearchChips({ chips: [], freeText: "  " })).toBe("");
  });

  it("round trips a mixed query without loss", () => {
    const raw = 'lang:rust tag:"ai agent" -is:archived free words';
    const first = parseSearchQueryToChips(raw);
    const serialized = serializeSearchChips(first);
    const second = parseSearchQueryToChips(serialized);
    expect(second.chips).toEqual(first.chips);
    expect(second.freeText).toBe(first.freeText);
    expect(serialized).toBe(raw);
  });

  it("round trips a query that holds an unknown operator", () => {
    const raw = "foo:bar lang:rust";
    const first = parseSearchQueryToChips(raw);
    const second = parseSearchQueryToChips(serializeSearchChips(first));
    expect(second.freeText).toBe("foo:bar");
    expect(second.chips).toEqual(first.chips);
  });

  it("round trips every documented operator", () => {
    const raw = [
      "lang:rust",
      "stars:>1000",
      "tag:ai",
      "topic:llm",
      "curator:antirez",
      "license:MIT",
      "has:note",
      "is:archived",
      "-lang:java",
    ].join(" ");
    const first = parseSearchQueryToChips(raw);
    const second = parseSearchQueryToChips(serializeSearchChips(first));
    expect(second.chips).toEqual(first.chips);
    expect(serializeSearchChips(first)).toBe(raw);
  });
});

describe("upsertSearchChip", () => {
  it("appends a new chip to the query", () => {
    expect(upsertSearchChip("lang:rust", { kind: "tag", value: "ai" })).toBe("lang:rust tag:ai");
  });

  it("adds a chip to an empty query", () => {
    expect(upsertSearchChip("", { kind: "lang", value: "rust" })).toBe("lang:rust");
  });

  it("is idempotent for an identical chip", () => {
    expect(upsertSearchChip("lang:rust", { kind: "lang", value: "rust" })).toBe("lang:rust");
  });

  it("toggles the negation of an existing chip", () => {
    expect(upsertSearchChip("lang:rust", { kind: "lang", value: "rust", negated: true })).toBe("-lang:rust");
    expect(upsertSearchChip("-lang:rust", { kind: "lang", value: "rust" })).toBe("lang:rust");
  });

  it("ignores a chip whose value is invalid", () => {
    expect(upsertSearchChip("lang:rust", { kind: "stars", value: "abc" })).toBe("lang:rust");
    expect(upsertSearchChip("lang:rust", { kind: "is", value: "nope" })).toBe("lang:rust");
  });

  it("keeps the free text of the original query", () => {
    expect(upsertSearchChip("some words", { kind: "lang", value: "rust" })).toBe("lang:rust some words");
  });
});

describe("removeSearchChip", () => {
  it("removes the chip that matches the id", () => {
    const raw = "lang:rust tag:ai";
    const parsed = parseSearchQueryToChips(raw);
    expect(removeSearchChip(raw, parsed.chips[0]!.id)).toBe("tag:ai");
  });

  it("removes a negated chip", () => {
    const raw = "lang:rust -is:archived";
    const parsed = parseSearchQueryToChips(raw);
    expect(removeSearchChip(raw, parsed.chips[1]!.id)).toBe("lang:rust");
  });

  it("returns the input unchanged for an unknown id", () => {
    const raw = "lang:rust";
    expect(removeSearchChip(raw, "does-not-exist")).toBe(raw);
  });

  it("keeps the free text of the original query", () => {
    const raw = "lang:rust some words";
    const parsed = parseSearchQueryToChips(raw);
    expect(removeSearchChip(raw, parsed.chips[0]!.id)).toBe("some words");
  });

  it("keeps the order and the spelling of the rest", () => {
    const raw = 'fast "local first" lang:rust Stars:>5 language:Rust cli';
    const parsed = parseSearchQueryToChips(raw);
    expect(removeSearchChip(raw, parsed.chips[0]!.id)).toBe('fast "local first" Stars:>5 cli');
  });
});
describe("suggestQueryCompletions — operators", () => {
  it("suggests every operator for an empty query", () => {
    const suggestions = suggestQueryCompletions("", 0, VOCABULARY, "en");
    expect(suggestions).toHaveLength(SEARCH_CHIP_KINDS.length);
    expect(suggestions.every((item) => item.category === "operator")).toBe(true);
    expect(suggestions[0]!.insertText).toBe("lang:");
  });

  it("filters the operators by their prefix", () => {
    const suggestions = suggestQueryCompletions("l", 1, VOCABULARY, "en");
    const labels = suggestions.map((item) => item.displayLabel);
    expect(labels).toContain("lang:");
    expect(labels).toContain("license:");
    expect(labels).not.toContain("stars:");
  });

  it("marks operator suggestions with the operator category", () => {
    const suggestions = suggestQueryCompletions("ta", 2, VOCABULARY, "en");
    expect(suggestions[0]!.category).toBe("operator");
    expect(suggestions[0]!.insertText).toBe("tag:");
  });

  it("returns nothing for an unknown operator", () => {
    expect(suggestQueryCompletions("foo:", 4, VOCABULARY, "en")).toEqual([]);
  });

  it("keeps the negation prefix of an operator suggestion", () => {
    const suggestions = suggestQueryCompletions("-is", 3, VOCABULARY, "en");
    expect(suggestions[0]!.insertText).toBe("-is:");
  });

  it("respects the limit", () => {
    expect(suggestQueryCompletions("", 0, VOCABULARY, "en", 3)).toHaveLength(3);
    expect(suggestQueryCompletions("", 0, VOCABULARY, "en", 0)).toHaveLength(0);
  });
});

describe("suggestQueryCompletions — values", () => {
  it("suggests the vocabulary values of an operator", () => {
    const suggestions = suggestQueryCompletions("lang:ru", 6, VOCABULARY, "en");
    const inserts = suggestions.map((item) => item.insertText);
    expect(inserts).toContain("lang:Rust ");
    expect(inserts).not.toContain("lang:Ruby ");
    expect(inserts.every((item) => item.endsWith(" "))).toBe(true);
  });

  it("marks value suggestions with the value category", () => {
    const suggestions = suggestQueryCompletions("lang:ru", 6, VOCABULARY, "en");
    expect(suggestions[0]!.category).toBe("value");
  });

  it("suggests the built in has values", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "en");
    const inserts = suggestions.map((item) => item.insertText);
    expect(inserts).toEqual(["has:note ", "has:tags ", "has:brief "]);
  });

  it("suggests the built in is values", () => {
    const suggestions = suggestQueryCompletions("is:", 3, VOCABULARY, "en");
    const inserts = suggestions.map((item) => item.insertText);
    expect(inserts).toEqual([
      "is:archived ",
      "is:active ",
      "is:stale ",
      "is:starred ",
    ]);
  });

  it("suggests the built in stars comparisons", () => {
    const suggestions = suggestQueryCompletions("stars:>", 6, VOCABULARY, "en");
    expect(suggestions.map((item) => item.insertText)).toContain("stars:>1000 ");
  });

  it("quotes a vocabulary value that contains a space", () => {
    const suggestions = suggestQueryCompletions("lang:Jup", 7, VOCABULARY, "en");
    expect(suggestions[0]!.insertText).toBe('lang:"Jupyter Notebook" ');
  });

  it("does not suggest a value that does not match the prefix", () => {
    const suggestions = suggestQueryCompletions("lang:zzz", 7, VOCABULARY, "en");
    expect(suggestions).toEqual([]);
  });

  it("completes a whole value when the operator is typed without a colon", () => {
    const suggestions = suggestQueryCompletions("Rust", 4, VOCABULARY, "en");
    expect(suggestions.map((item) => item.insertText)).toContain("lang:Rust ");
  });
});

describe("suggestQueryCompletions — replacement range", () => {
  it("points at the token the cursor sits in", () => {
    const raw = "tag:ai lang:rust";
    const suggestions = suggestQueryCompletions(raw, 9, VOCABULARY, "en");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions[0]!.replaceStart).toBe(7);
    expect(suggestions[0]!.replaceEnd).toBe(16);
  });

  it("replaces the whole token when the cursor sits in the middle", () => {
    const raw = "tag:ai lang:rust";
    const suggestions = suggestQueryCompletions(raw, 9, VOCABULARY, "en");
    const applied =
      raw.slice(0, suggestions[0]!.replaceStart) +
      suggestions[0]!.insertText +
      raw.slice(suggestions[0]!.replaceEnd);
    expect(applied).toBe("tag:ai lang:");
  });

  it("replaces nothing when the cursor sits between tokens", () => {
    const suggestions = suggestQueryCompletions("tag:ai lang:rust", 7, VOCABULARY, "en");
    expect(suggestions[0]!.replaceStart).toBe(7);
    expect(suggestions[0]!.replaceEnd).toBe(7);
  });

  it("clamps a cursor that is past the end of the query", () => {
    const raw = "lang:ru";
    const suggestions = suggestQueryCompletions(raw, 999, VOCABULARY, "en");
    expect(suggestions[0]!.replaceStart).toBe(0);
    expect(suggestions[0]!.replaceEnd).toBe(7);
  });
});

describe("suggestQueryCompletions — localisation", () => {
  it("describes the operators in zh-TW", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "zh-TW");
    expect(suggestions[0]!.description).toBe("含筆記");
  });

  it("describes the operators in zh-CN", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "zh-CN");
    expect(suggestions[0]!.description).toBe("含笔记");
  });

  it("describes the operators in en", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "en");
    expect(suggestions[0]!.description).toBe("Has a note");
  });

  it("describes the operators in ja", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "ja");
    expect(suggestions[0]!.description).toBe("ノートあり");
  });

  it("describes the operators in ko", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "ko");
    expect(suggestions[0]!.description).toBe("노트 있음");
  });

  it("falls back to en for an unknown locale", () => {
    const suggestions = suggestQueryCompletions("has:", 4, VOCABULARY, "xx-XX");
    expect(suggestions[0]!.description).toBe("Has a note");
  });

  it("describes an operator name in every supported locale", () => {
    const locales = ["zh-TW", "zh-CN", "en", "ja", "ko"];
    for (const locale of locales) {
      const suggestions = suggestQueryCompletions("lang", 4, VOCABULARY, locale);
      const operator = suggestions.find((item) => item.category === "operator");
      expect(operator?.description).toBeTruthy();
    }
  });
});

describe("searchQueryDsl — hostile input", () => {
  it("parses a 10k character hostile input in linear time", () => {
    const hostile = "lang:rust ".repeat(409) + "x".repeat(3000);
    const started = Date.now();
    const parsed = parseSearchQueryToChips(hostile);
    const elapsed = Date.now() - started;
    expect(parsed.chips).toHaveLength(1);
    expect(elapsed).toBeLessThan(1000);
  });

  it("parses a 10k character quoted value without hanging", () => {
    const hostile = 'tag:"' + "a".repeat(10000);
    const started = Date.now();
    const parsed = parseSearchQueryToChips(hostile);
    const elapsed = Date.now() - started;
    expect(parsed.chips).toHaveLength(1);
    expect(elapsed).toBeLessThan(1000);
  });

  it("suggests safely on a 10k character input", () => {
    const hostile = "lang:rust ".repeat(409) + "x".repeat(3000);
    const suggestions = suggestQueryCompletions(hostile, hostile.length, VOCABULARY, "en", 5);
    expect(suggestions.length).toBeLessThanOrEqual(5);
  });

  it("keeps the chip list stable across repeated parses", () => {
    const raw = "lang:rust tag:ai stars:>1000 -is:archived";
    const first = parseSearchQueryToChips(raw);
    const second = parseSearchQueryToChips(raw);
    expect(second.chips).toEqual(first.chips);
  });
});
