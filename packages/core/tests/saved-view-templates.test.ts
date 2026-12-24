import { describe, expect, it } from "vitest";
import {
  SAVED_VIEW_KIT_IDS,
  SAVED_VIEW_KIT_LOCALES,
  evaluateSavedViewKit,
  listSavedViewKits,
  recommendSavedViewKits,
  type SavedViewRepoInput,
} from "../src/savedViewTemplates.ts";
import { parseLibraryQuery, searchLibraryItems } from "../src/librarySearch.ts";

const NOW = new Date("2026-06-01T00:00:00.000Z");
/** 31 天前：活躍。 */
const RECENT = "2026-05-01T00:00:00.000Z";
/** 396 天前：停更（超過 365 天）。 */
const MID_OLD = "2025-05-01T00:00:00.000Z";
/** 更久以前：停更。 */
const OLD = "2024-01-01T00:00:00.000Z";

const ALLOWED_OPERATORS = new Set(["lang", "stars", "topic", "license", "has", "is"]);

const FIXTURE: SavedViewRepoInput[] = [
  {
    fullName: "acme/ai-agent",
    language: "Python",
    stars: 3200,
    topics: ["ai", "llm"],
    tags: ["agent"],
    pushedAt: RECENT,
  },
  {
    fullName: "acme/rust-cli",
    language: "Rust",
    stars: 900,
    topics: ["cli", "terminal"],
    pushedAt: RECENT,
  },
  {
    fullName: "acme/react-ui",
    language: "TypeScript",
    stars: 12000,
    topics: ["react", "frontend"],
    licenseSpdx: "MIT",
    pushedAt: RECENT,
  },
  {
    fullName: "acme/old-tool",
    language: "Go",
    stars: 120,
    topics: ["cli"],
    pushedAt: MID_OLD,
  },
  {
    fullName: "acme/archived-tool",
    language: "C",
    stars: 40,
    topics: ["system"],
    archived: true,
    pushedAt: RECENT,
  },
  {
    fullName: "acme/note-repo",
    language: "Python",
    stars: 800,
    topics: ["machine-learning"],
    tags: ["ml"],
    licenseSpdx: "Apache-2.0",
    hasPersonalNote: true,
    inList: true,
    pushedAt: RECENT,
  },
  {
    fullName: "acme/untagged",
    language: "JavaScript",
    stars: 60,
    topics: ["web-design"],
    pushedAt: RECENT,
  },
];

function repo(fullName: string, overrides: Partial<SavedViewRepoInput> = {}): SavedViewRepoInput {
  return { fullName, pushedAt: RECENT, ...overrides };
}

describe("savedViewTemplates — 內建範本結構", () => {
  it("提供至少十組內建範本", () => {
    expect(listSavedViewKits().length).toBeGreaterThanOrEqual(10);
  });

  it("內建範本 id 唯一", () => {
    const ids = listSavedViewKits().map((kit) => kit.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("內建範本 id 皆為可讀的 kebab-case（無內部開發代號）", () => {
    for (const kit of listSavedViewKits()) {
      expect(kit.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(kit.id).not.toMatch(/tmp|internal|dev-|wip|xxx/i);
    }
  });

  it("每組範本都有非空查詢字串", () => {
    for (const kit of listSavedViewKits()) {
      expect(kit.query.trim().length).toBeGreaterThan(0);
      expect(kit.query).toBe(kit.query.trim());
    }
  });

  it("每組範本的查詢只使用標準 Asterism 運算子", () => {
    for (const kit of listSavedViewKits()) {
      const parsed = parseLibraryQuery(kit.query);
      expect(parsed.terms).toEqual([]);
      expect(parsed.filters.length).toBeGreaterThan(0);
      for (const filter of parsed.filters) {
        expect(ALLOWED_OPERATORS.has(filter.kind)).toBe(true);
      }
    }
  });

  it("範本涵蓋 lang / stars / topic / license / has / is 全部運算子", () => {
    const seen = new Set<string>();
    for (const kit of listSavedViewKits()) {
      for (const filter of parseLibraryQuery(kit.query).filters) {
        seen.add(filter.kind);
      }
    }
    for (const operator of ALLOWED_OPERATORS) {
      expect(seen.has(operator)).toBe(true);
    }
  });

  it("涵蓋 workflow / domain / maintenance 三大類", () => {
    const categories = new Set(listSavedViewKits().map((kit) => kit.category));
    expect(categories).toEqual(new Set(["workflow", "domain", "maintenance"]));
  });

  it("每組範本都推薦至少一個標籤", () => {
    for (const kit of listSavedViewKits()) {
      expect(kit.recommendedTags.length).toBeGreaterThan(0);
      for (const tag of kit.recommendedTags) {
        expect(tag.trim()).toBe(tag);
        expect(tag.length).toBeGreaterThan(0);
      }
    }
  });

  it("公開的範本 id 清單與實際範本一致", () => {
    expect([...SAVED_VIEW_KIT_IDS]).toEqual(listSavedViewKits().map((kit) => kit.id));
  });
});

describe("savedViewTemplates — 五語系完整性", () => {
  it("五個語系都提供完整十組範本", () => {
    for (const locale of SAVED_VIEW_KIT_LOCALES) {
      expect(listSavedViewKits(locale).length).toBe(10);
    }
  });

  it("每個語系的每組範本都有標題與說明", () => {
    for (const locale of SAVED_VIEW_KIT_LOCALES) {
      for (const kit of listSavedViewKits(locale)) {
        expect(kit.title.trim().length).toBeGreaterThan(0);
        expect(kit.description.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("每個語系的標題互不相同", () => {
    const perLocale = SAVED_VIEW_KIT_LOCALES.map(
      (locale) => new Set(listSavedViewKits(locale).map((kit) => kit.title)).size,
    );
    for (const count of perLocale) {
      expect(count).toBe(10);
    }
  });

  it("繁體中文與英文文案不同", () => {
    const tw = listSavedViewKits("zh-TW");
    const en = listSavedViewKits("en");
    expect(tw.map((kit) => kit.title)).not.toEqual(en.map((kit) => kit.title));
  });

  it("簡體中文與繁體中文文案不同", () => {
    const tw = listSavedViewKits("zh-TW");
    const cn = listSavedViewKits("zh-CN");
    expect(tw.map((kit) => kit.title)).not.toEqual(cn.map((kit) => kit.title));
  });

  it("日文與韓文文案不同於英文", () => {
    const en = listSavedViewKits("en").map((kit) => kit.title);
    expect(listSavedViewKits("ja").map((kit) => kit.title)).not.toEqual(en);
    expect(listSavedViewKits("ko").map((kit) => kit.title)).not.toEqual(en);
  });

  it("未知語系退回英文", () => {
    expect(listSavedViewKits("de-DE").map((kit) => kit.title)).toEqual(
      listSavedViewKits("en").map((kit) => kit.title),
    );
    expect(listSavedViewKits(undefined).map((kit) => kit.title)).toEqual(
      listSavedViewKits("en").map((kit) => kit.title),
    );
  });

  it("接受繁簡變體與大小寫混寫", () => {
    const tw = listSavedViewKits("zh-TW").map((kit) => kit.title);
    expect(listSavedViewKits("zh-Hant").map((kit) => kit.title)).toEqual(tw);
    expect(listSavedViewKits("zh_hk").map((kit) => kit.title)).toEqual(tw);
    expect(listSavedViewKits("ZH-TW ").map((kit) => kit.title)).toEqual(tw);
    expect(listSavedViewKits("zh-Hans").map((kit) => kit.title)).toEqual(
      listSavedViewKits("zh-CN").map((kit) => kit.title),
    );
  });

  it("文案不含內部開發代號或替代字元", () => {
    for (const locale of SAVED_VIEW_KIT_LOCALES) {
      for (const kit of listSavedViewKits(locale)) {
        expect(kit.title).not.toContain("\uFFFD");
        expect(kit.description).not.toContain("\uFFFD");
        expect(kit.title).not.toMatch(/\b(TODO|FIXME|WIP|internal)\b/i);
        expect(kit.description).not.toMatch(/\b(TODO|FIXME|WIP|internal)\b/i);
      }
    }
  });

  it("listSavedViewKits 回傳新物件，呼叫端修改不會污染內建資料", () => {
    const first = listSavedViewKits("en");
    first[0]!.title = "mutated";
    first[0]!.recommendedTags = [...first[0]!.recommendedTags, "mutated"];
    const second = listSavedViewKits("en");
    expect(second[0]!.title).not.toBe("mutated");
    expect(second[0]!.recommendedTags).not.toContain("mutated");
  });
});

describe("savedViewTemplates — 範本精準匹配", () => {
  it("固定館藏下每組範本的命中數完全符合預期", () => {
    const report = recommendSavedViewKits(FIXTURE, { now: NOW });
    const counts = new Map(report.previews.map((preview) => [preview.kit.id, preview.matchedCount]));
    expect(counts.get("deep-notes-highlights")).toBe(1);
    expect(counts.get("curated-list-shortlist")).toBe(1);
    expect(counts.get("permissive-license-shortlist")).toBe(2);
    expect(counts.get("hidden-gems-under-1k")).toBe(3);
    expect(counts.get("ai-agent-ecosystem")).toBe(2);
    expect(counts.get("rust-and-systems-tooling")).toBe(3);
    expect(counts.get("frontend-and-design-engineering")).toBe(2);
    expect(counts.get("stale-and-archived-audit")).toBe(2);
    expect(counts.get("license-review-queue")).toBe(2);
    expect(counts.get("untagged-inbox-triage")).toBe(5);
  });

  it("隱藏寶石：活躍且星數低於 1500 才命中", () => {
    const repos = [
      repo("a/low", { stars: 10 }),
      repo("a/high", { stars: 5000 }),
      repo("a/archived", { stars: 10, archived: true }),
    ];
    const preview = evaluateSavedViewKit("hidden-gems-under-1k", repos, { now: NOW });
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/low"]);
  });

  it("隱藏寶石：星數邊界 1499 命中、1500 不命中", () => {
    const preview = evaluateSavedViewKit(
      "hidden-gems-under-1k",
      [repo("a/1499", { stars: 1499 }), repo("a/1500", { stars: 1500 })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/1499"]);
  });

  it("隱藏寶石：非活躍（停更）專案不命中", () => {
    const preview = evaluateSavedViewKit(
      "hidden-gems-under-1k",
      [repo("a/stale", { stars: 10, pushedAt: OLD })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(0);
  });

  it("AI 生態：依 topic 命中且大小寫不敏感", () => {
    const preview = evaluateSavedViewKit(
      "ai-agent-ecosystem",
      [repo("a/llm", { topics: ["LLM"] }), repo("a/db", { topics: ["database"] })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/llm"]);
  });

  it("AI 生態：多個 topic 為替代方案（OR）", () => {
    const preview = evaluateSavedViewKit(
      "ai-agent-ecosystem",
      [repo("a/rag", { topics: ["rag"] }), repo("a/agents", { topics: ["agents"] })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(2);
  });

  it("Rust 與系統工具：依語言命中且大小寫不敏感", () => {
    const preview = evaluateSavedViewKit(
      "rust-and-systems-tooling",
      [repo("a/rust", { language: "Rust" }), repo("a/ts", { language: "TypeScript" })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/rust"]);
  });

  it("前端與設計工程：topic 需完全相符，不做子字串誤判", () => {
    const preview = evaluateSavedViewKit(
      "frontend-and-design-engineering",
      [repo("a/react", { topics: ["react"] }), repo("a/react-native", { topics: ["react-native"] })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/react"]);
  });

  it("停更與封存稽核：停更或封存都命中", () => {
    const preview = evaluateSavedViewKit(
      "stale-and-archived-audit",
      [
        repo("a/stale", { pushedAt: OLD }),
        repo("a/archived", { archived: true }),
        repo("a/fresh", { pushedAt: RECENT }),
      ],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(2);
    expect(preview?.sampleRepoFullNames).toEqual(["a/archived", "a/stale"]);
  });

  it("授權待檢視：有授權才命中", () => {
    const preview = evaluateSavedViewKit(
      "license-review-queue",
      [repo("a/mit", { licenseSpdx: "MIT" }), repo("a/none")],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/mit"]);
  });

  it("可自由改作的授權：只命中寬鬆授權", () => {
    const preview = evaluateSavedViewKit(
      "permissive-license-shortlist",
      [
        repo("a/mit", { licenseSpdx: "MIT" }),
        repo("a/apache", { licenseSpdx: "Apache-2.0" }),
        repo("a/gpl", { licenseSpdx: "GPL-3.0" }),
      ],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(2);
  });

  it("尚未分類待整理：沒有標籤才命中", () => {
    const preview = evaluateSavedViewKit(
      "untagged-inbox-triage",
      [repo("a/none"), repo("a/tagged", { tags: ["keep"] })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/none"]);
  });

  it("深度筆記：有筆記且星數達標才命中", () => {
    const preview = evaluateSavedViewKit(
      "deep-notes-highlights",
      [
        repo("a/note", { stars: 800, hasPersonalNote: true }),
        repo("a/note-small", { stars: 100, hasPersonalNote: true }),
        repo("a/no-note", { stars: 800 }),
      ],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/note"]);
  });

  it("收藏清單精選：在清單中且星數達標才命中", () => {
    const preview = evaluateSavedViewKit(
      "curated-list-shortlist",
      [
        repo("a/in-list", { stars: 800, inList: true }),
        repo("a/out-list", { stars: 800, inList: false }),
        repo("a/small", { stars: 20, inList: true }),
      ],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/in-list"]);
  });

  it("星數條件為 inclusive 下限", () => {
    const preview = evaluateSavedViewKit(
      "deep-notes-highlights",
      [repo("a/499", { stars: 499, hasPersonalNote: true }), repo("a/500", { stars: 500, hasPersonalNote: true })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
    expect(preview?.sampleRepoFullNames).toEqual(["a/500"]);
  });

  it("evaluateSavedViewKit 對未知 id 回傳 null", () => {
    expect(evaluateSavedViewKit("does-not-exist", FIXTURE, { now: NOW })).toBeNull();
    expect(evaluateSavedViewKit("", FIXTURE, { now: NOW })).toBeNull();
  });

  it("evaluateSavedViewKit 回傳的範本依 locale 本地化", () => {
    const preview = evaluateSavedViewKit("ai-agent-ecosystem", FIXTURE, { locale: "ja", now: NOW });
    expect(preview?.kit.title).toBe(
      listSavedViewKits("ja").find((kit) => kit.id === "ai-agent-ecosystem")?.title,
    );
  });
});

describe("savedViewTemplates — 髒輸入與安全性", () => {
  it("NaN 星數視為未知，不會命中任何星數條件", () => {
    const preview = evaluateSavedViewKit(
      "hidden-gems-under-1k",
      [repo("a/nan", { stars: Number.NaN })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(0);
    expect(Number.isFinite(preview?.relevanceScore)).toBe(true);
  });

  it("Infinity 與負數星數視為未知", () => {
    const preview = evaluateSavedViewKit(
      "hidden-gems-under-1k",
      [
        repo("a/inf", { stars: Number.POSITIVE_INFINITY }),
        repo("a/neg", { stars: -5 }),
        repo("a/nan", { stars: Number.NaN }),
      ],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(0);
  });

  it("非法日期不會讓專案被視為活躍或停更", () => {
    const preview = evaluateSavedViewKit(
      "stale-and-archived-audit",
      [repo("a/bad-date", { pushedAt: "not-a-date" })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(0);
    const active = evaluateSavedViewKit(
      "hidden-gems-under-1k",
      [repo("a/bad-date", { stars: 5, pushedAt: "not-a-date" })],
      { now: NOW },
    );
    expect(active?.matchedCount).toBe(0);
  });

  it("空字串 fullName 的項目會被略過", () => {
    const preview = evaluateSavedViewKit(
      "untagged-inbox-triage",
      [repo(""), repo("   "), repo("a/ok")],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
  });

  it("非物件的館藏項目會被安全略過", () => {
    const dirty = [null, undefined, 42, "acme/x", repo("a/ok")] as unknown as SavedViewRepoInput[];
    const preview = evaluateSavedViewKit("untagged-inbox-triage", dirty, { now: NOW });
    expect(preview?.matchedCount).toBe(1);
  });

  it("fullName 大小寫不敏感去重", () => {
    const preview = evaluateSavedViewKit(
      "untagged-inbox-triage",
      [repo("Acme/Dup"), repo("acme/dup"), repo("ACME/DUP")],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
  });

  it("topics 陣列中的非字串元素會被忽略", () => {
    const preview = evaluateSavedViewKit(
      "ai-agent-ecosystem",
      [repo("a/x", { topics: ["llm", 42, null, "", "LLM"] as unknown as string[] })],
      { now: NOW },
    );
    expect(preview?.matchedCount).toBe(1);
  });

  it("原型污染關鍵字不會污染 Object.prototype", () => {
    const dirty = [
      repo("__proto__"),
      repo("constructor"),
      repo("prototype"),
      repo("a/ok", { topics: ["__proto__"], tags: ["constructor"] }),
    ];
    const report = recommendSavedViewKits(dirty, { now: NOW });
    expect(report.totalRepos).toBe(4);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("所有分數皆為 0..100 的整數，沒有 NaN", () => {
    const report = recommendSavedViewKits(FIXTURE, { now: NOW });
    for (const preview of report.previews) {
      expect(Number.isInteger(preview.relevanceScore)).toBe(true);
      expect(preview.relevanceScore).toBeGreaterThanOrEqual(0);
      expect(preview.relevanceScore).toBeLessThanOrEqual(100);
    }
  });

  it("髒館藏不會讓報告丟出例外", () => {
    const dirty = [
      repo("a/x", { stars: Number.NaN, pushedAt: "nope", topics: undefined, tags: undefined }),
      { fullName: "b/y", stars: -1, language: null, licenseSpdx: null },
    ] as SavedViewRepoInput[];
    expect(() => recommendSavedViewKits(dirty, { now: NOW })).not.toThrow();
    const report = recommendSavedViewKits(dirty, { now: NOW });
    expect(report.totalRepos).toBe(2);
  });
});

describe("savedViewTemplates — 空館藏安全", () => {
  it("空館藏時所有範本命中數為零", () => {
    const report = recommendSavedViewKits([], { now: NOW });
    expect(report.totalRepos).toBe(0);
    for (const preview of report.previews) {
      expect(preview.matchedCount).toBe(0);
      expect(preview.sampleRepoFullNames).toEqual([]);
    }
  });

  it("空館藏時沒有任何首推範本", () => {
    const report = recommendSavedViewKits([], { now: NOW });
    expect(report.topRecommended).toEqual([]);
  });

  it("空館藏時分數為零且不拋錯", () => {
    const report = recommendSavedViewKits([], { now: NOW });
    for (const preview of report.previews) {
      expect(preview.relevanceScore).toBe(0);
    }
  });

  it("空館藏時仍列出全部十組範本", () => {
    expect(recommendSavedViewKits([], { now: NOW }).previews.length).toBe(10);
  });

  it("空館藏時 summaryText 仍可用", () => {
    const report = recommendSavedViewKits([], { now: NOW });
    expect(report.summaryText.trim().length).toBeGreaterThan(0);
    expect(report.summaryText).toContain("0");
  });

  it("空館藏時 evaluateSavedViewKit 回傳零命中", () => {
    expect(evaluateSavedViewKit("ai-agent-ecosystem", [], { now: NOW })?.matchedCount).toBe(0);
  });
});

describe("savedViewTemplates — 已安裝偵測與防重複推薦", () => {
  it("查詢完全相同時視為已安裝", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["is:untagged"],
    });
    const preview = report.previews.find((item) => item.kit.id === "untagged-inbox-triage");
    expect(preview?.alreadyInstalled).toBe(true);
  });

  it("查詢大小寫不同仍視為已安裝", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["IS:UNTAGGED"],
    });
    expect(
      report.previews.find((item) => item.kit.id === "untagged-inbox-triage")?.alreadyInstalled,
    ).toBe(true);
  });

  it("查詢空白差異仍視為已安裝", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["   is:active    stars:<1500   "],
    });
    expect(
      report.previews.find((item) => item.kit.id === "hidden-gems-under-1k")?.alreadyInstalled,
    ).toBe(true);
  });

  it("查詢 token 順序不同仍視為已安裝", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["stars:<1500 is:active"],
    });
    expect(
      report.previews.find((item) => item.kit.id === "hidden-gems-under-1k")?.alreadyInstalled,
    ).toBe(true);
  });

  it("已安裝的範本不會出現在首推名單", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["is:untagged", "is:active stars:<1500"],
    });
    const recommendedIds = report.topRecommended.map((preview) => preview.kit.id);
    expect(recommendedIds).not.toContain("untagged-inbox-triage");
    expect(recommendedIds).not.toContain("hidden-gems-under-1k");
  });

  it("已安裝的範本會排在預覽清單最後", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["is:untagged"],
    });
    const installedIndex = report.previews.findIndex(
      (preview) => preview.kit.id === "untagged-inbox-triage",
    );
    const firstInstalled = report.previews.findIndex((preview) => preview.alreadyInstalled);
    expect(firstInstalled).toBe(installedIndex);
    for (const preview of report.previews.slice(0, installedIndex)) {
      expect(preview.alreadyInstalled).toBe(false);
    }
  });

  it("不同查詢不會被誤判為已安裝", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      now: NOW,
      existingQueries: ["lang:rust", "stars:>99999", "is:starred"],
    });
    for (const preview of report.previews) {
      expect(preview.alreadyInstalled).toBe(false);
    }
  });

  it("existingQueries 缺少或不是可迭代物件時不會拋錯", () => {
    expect(() => recommendSavedViewKits(FIXTURE, { now: NOW })).not.toThrow();
    const dirty = { nope: true } as unknown as Iterable<string>;
    expect(() => recommendSavedViewKits(FIXTURE, { now: NOW, existingQueries: dirty })).not.toThrow();
  });

  it("existingQueries 中的非字串項目會被安全忽略", () => {
    const dirty = [null, 42, undefined, "is:untagged"] as unknown as Iterable<string>;
    const report = recommendSavedViewKits(FIXTURE, { now: NOW, existingQueries: dirty });
    expect(
      report.previews.find((item) => item.kit.id === "untagged-inbox-triage")?.alreadyInstalled,
    ).toBe(true);
  });
});

describe("savedViewTemplates — 排序與確定性", () => {
  it("預覽依 alreadyInstalled asc -> relevanceScore desc -> id asc 排序", () => {
    const report = recommendSavedViewKits(FIXTURE, { now: NOW });
    expect(report.previews.map((preview) => preview.kit.id)).toEqual([
      "untagged-inbox-triage",
      "hidden-gems-under-1k",
      "rust-and-systems-tooling",
      "ai-agent-ecosystem",
      "frontend-and-design-engineering",
      "license-review-queue",
      "permissive-license-shortlist",
      "stale-and-archived-audit",
      "curated-list-shortlist",
      "deep-notes-highlights",
    ]);
  });

  it("預覽清單一定包含全部十組範本", () => {
    const report = recommendSavedViewKits(FIXTURE, { now: NOW });
    expect(report.previews.length).toBe(10);
    expect(new Set(report.previews.map((preview) => preview.kit.id)).size).toBe(10);
  });

  it("首推名單最多四組，且僅含未安裝且有命中的範本", () => {
    const report = recommendSavedViewKits(FIXTURE, { now: NOW });
    expect(report.topRecommended.length).toBe(4);
    for (const preview of report.topRecommended) {
      expect(preview.alreadyInstalled).toBe(false);
      expect(preview.matchedCount).toBeGreaterThan(0);
    }
  });

  it("首推名單可透過 maxRecommendations 調整", () => {
    expect(recommendSavedViewKits(FIXTURE, { now: NOW, maxRecommendations: 2 }).topRecommended.length).toBe(2);
    expect(recommendSavedViewKits(FIXTURE, { now: NOW, maxRecommendations: 0 }).topRecommended.length).toBe(0);
  });

  it("maxRecommendations 為非法值時退回預設四組", () => {
    expect(
      recommendSavedViewKits(FIXTURE, { now: NOW, maxRecommendations: Number.NaN }).topRecommended.length,
    ).toBe(4);
    expect(
      recommendSavedViewKits(FIXTURE, { now: NOW, maxRecommendations: -3 }).topRecommended.length,
    ).toBe(0);
  });

  it("館藏順序不同仍得到完全相同的結果", () => {
    const shuffled = [...FIXTURE].reverse();
    const a = recommendSavedViewKits(FIXTURE, { now: NOW });
    const b = recommendSavedViewKits(shuffled, { now: NOW });
    expect(b.previews.map((preview) => [preview.kit.id, preview.matchedCount, preview.relevanceScore])).toEqual(
      a.previews.map((preview) => [preview.kit.id, preview.matchedCount, preview.relevanceScore]),
    );
    expect(b.topRecommended.map((preview) => preview.kit.id)).toEqual(
      a.topRecommended.map((preview) => preview.kit.id),
    );
  });

  it("重複呼叫結果完全一致", () => {
    const a = recommendSavedViewKits(FIXTURE, { now: NOW });
    const b = recommendSavedViewKits(FIXTURE, { now: NOW });
    expect(JSON.stringify(b.previews)).toBe(JSON.stringify(a.previews));
    expect(b.summaryText).toBe(a.summaryText);
  });

  it("代表專案最多五個並依星數排序", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      repo(`acme/repo-${String(index).padStart(2, "0")}`, { stars: index * 10 }),
    );
    const preview = evaluateSavedViewKit("untagged-inbox-triage", many, { now: NOW });
    expect(preview?.sampleRepoFullNames.length).toBe(5);
    expect(preview?.sampleRepoFullNames[0]).toBe("acme/repo-11");
    expect(preview?.sampleRepoFullNames[4]).toBe("acme/repo-07");
  });

  it("星數相同的代表專案依名稱排序", () => {
    const preview = evaluateSavedViewKit(
      "untagged-inbox-triage",
      [repo("acme/beta"), repo("acme/alpha")],
      { now: NOW },
    );
    expect(preview?.sampleRepoFullNames).toEqual(["acme/alpha", "acme/beta"]);
  });

  it("總數與去重後的館藏數量一致", () => {
    const withDup = [...FIXTURE, repo("ACME/AI-AGENT")];
    const report = recommendSavedViewKits(withDup, { now: NOW });
    expect(report.totalRepos).toBe(7);
  });
});

describe("savedViewTemplates — 報告內容", () => {
  it("報告語系會被正規化", () => {
    expect(recommendSavedViewKits(FIXTURE, { locale: "zh-Hant", now: NOW }).locale).toBe("zh-TW");
    expect(recommendSavedViewKits(FIXTURE, { locale: "xx", now: NOW }).locale).toBe("en");
  });

  it("每個語系都能產生可讀的摘要文字", () => {
    for (const locale of SAVED_VIEW_KIT_LOCALES) {
      const report = recommendSavedViewKits(FIXTURE, { locale, now: NOW });
      expect(report.summaryText.trim().length).toBeGreaterThan(10);
      expect(report.summaryText).toContain("7");
    }
  });

  it("摘要文字會帶入首推範本名稱", () => {
    const report = recommendSavedViewKits(FIXTURE, { locale: "en", now: NOW });
    expect(report.summaryText).toContain(report.topRecommended[0]!.kit.title);
  });

  it("摘要文字會帶入已安裝組數", () => {
    const report = recommendSavedViewKits(FIXTURE, {
      locale: "en",
      now: NOW,
      existingQueries: ["is:untagged", "has:license"],
    });
    expect(report.summaryText).toContain("2 built-in kits");
  });

  it("now 可接受字串型 ISO 時間戳", () => {
    const a = recommendSavedViewKits(FIXTURE, { now: NOW.toISOString() });
    const b = recommendSavedViewKits(FIXTURE, { now: NOW });
    expect(a.previews.map((preview) => preview.matchedCount)).toEqual(
      b.previews.map((preview) => preview.matchedCount),
    );
  });

  it("非法 now 不會讓評估拋錯", () => {
    expect(() => recommendSavedViewKits(FIXTURE, { now: "not-a-date" })).not.toThrow();
  });
});

describe("savedViewTemplates — 5,000 筆館藏效能基準", () => {
  it("評估全部十組範本低於 250 毫秒", () => {
    const repos: SavedViewRepoInput[] = Array.from({ length: 5000 }, (_, index) => ({
      fullName: `owner-${index % 500}/repo-${index}`,
      language: ["TypeScript", "Rust", "Python", "Go", "C++"][index % 5],
      stars: (index * 37) % 90000,
      archived: index % 17 === 0,
      topics: [["ai", "llm"], ["cli"], ["react", "frontend"], ["local-first"], ["system"]][index % 5],
      tags: index % 3 === 0 ? ["keep"] : [],
      licenseSpdx: index % 4 === 0 ? "MIT" : null,
      hasPersonalNote: index % 5 === 0,
      inList: index % 7 === 0,
      pushedAt: index % 11 === 0 ? OLD : RECENT,
    }));

    const run = () => recommendSavedViewKits(repos, { now: NOW });
    // The fastest run, so that a busy machine does not fail the build.
    const elapsed = Math.min(
      ...[1, 2, 3].map(() => {
        const started = performance.now();
        run();
        return performance.now() - started;
      }),
    );
    const report = run();

    expect(report.previews.length).toBe(10);
    expect(report.totalRepos).toBe(5000);
    console.log(`[saved-view-templates] 5,000 repos x 10 kits: ${elapsed.toFixed(2)} ms`);
    expect(elapsed).toBeLessThan(250);
  });
});

describe("kits and the library search", () => {
  const now = new Date("2026-06-15T12:00:00.000Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const languages = ["Rust", "C++", "C", "TypeScript", undefined];
  const licenses = ["MIT", "Apache-2.0", "GPL-3.0", undefined];
  const topics = [["ai"], ["react", "llm"], ["svelte"], ["cli"], []];
  const ages = [1, 179, 180, 181, 182, 364, 365, 366, 900];
  const items = Array.from({ length: 540 }, (_, i) => ({
    fullName: `acme/repo-${i}`,
    language: languages[i % 5],
    license: licenses[i % 4],
    topics: topics[(i * 3 + 1) % 5],
    stars: [0, 99, 100, 499, 500, 1499, 1500, 9000][i % 8],
    pushedAt: i % 11 === 0 ? undefined : daysAgo(ages[i % 9]!),
    archived: i % 7 === 0,
    note: i % 6 === 0 ? "Private" : undefined,
    tags: i % 3 === 0 ? ["tool"] : [],
    lists: i % 4 === 0 ? ["Weekend"] : [],
  }));
  const repos = items.map(({ license, note, lists, ...item }) => ({
    ...item,
    licenseSpdx: license,
    hasPersonalNote: Boolean(note),
    inList: lists.length > 0,
  }));

  it.each(listSavedViewKits("en"))("previews $id as the installed view will show it", (kit) => {
    const preview = evaluateSavedViewKit(kit.id, repos, { now })!;
    expect(preview.matchedCount).toBe(searchLibraryItems(items, kit.query, { now }).length);
    expect(preview.matchedCount).toBeGreaterThan(0);
  });
});
