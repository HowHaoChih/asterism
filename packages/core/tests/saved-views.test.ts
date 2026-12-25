import { describe, expect, it } from "vitest";
import { searchLibraryItems, type LibrarySearchItem } from "../src/librarySearch.ts";
import {
  countSavedViews,
  createSavedView,
  deleteSavedView,
  evaluateSavedView,
  MAX_SAVED_VIEWS,
  normalizeSavedViews,
  suggestSmartViewsFromLibrary,
  updateSavedView,
  type SavedLibraryView,
} from "../src/savedViews.ts";
import { expectWithin } from "./timing.ts";

const NOW = Date.parse("2026-06-01T00:00:00Z");
const ISO = "2026-06-01T00:00:00.000Z";
// Assembled at runtime so that secret scanners do not flag this file.
const GH_TOKEN = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2";
const PROJECT_KEY = "sk-" + "proj-abc123DEF456ghi789-tail_XYZ";

function view(overrides: Partial<SavedLibraryView> = {}): SavedLibraryView {
  return { id: "v1", name: "Rust", query: "lang:rust", createdAt: ISO, updatedAt: ISO, ...overrides };
}

function manyViews(count: number): SavedLibraryView[] {
  return Array.from({ length: count }, (_, i) =>
    view({ id: `v${i}`, name: `View ${i}`, query: `word${i}` }),
  );
}

/** 40 repos: 16 Rust, 12 TypeScript, 8 Go, 4 Jupyter Notebook. */
function library(): LibrarySearchItem[] {
  return Array.from({ length: 40 }, (_, i): LibrarySearchItem => {
    const language = i < 16 ? "Rust" : i < 28 ? "TypeScript" : i < 36 ? "Go" : "Jupyter Notebook";
    return {
      fullName: `org${i}/repo${i}`,
      description: i % 5 === 0 ? "Contains an email parser" : "A project",
      language,
      stars: i * 1000,
      topics: [...(i % 4 === 0 ? ["database"] : []), ...(i % 20 === 0 ? [] : ["hacktoberfest"])],
      tags: i % 7 === 0 ? ["Daily Use"] : [],
      pushedAt: i % 6 === 0 ? "2020-01-01T00:00:00Z" : "2026-05-20T00:00:00Z",
      archived: i % 13 === 0,
      note: i % 9 === 0 ? "my private thought" : "",
      status: i % 3 === 0 ? "using" : i % 11 === 0 ? "want-to-try" : "inbox",
    };
  });
}

const suggest = (
  items: readonly LibrarySearchItem[] = library(),
  existing: readonly SavedLibraryView[] = [],
  opts = {},
) => suggestSmartViewsFromLibrary(items, existing, { now: NOW, ...opts });

describe("normalizeSavedViews", () => {
  it("returns nothing for input that is not a list", () => {
    for (const raw of [null, undefined, "x", 3, {}, { views: [view()] }]) {
      expect(normalizeSavedViews(raw)).toEqual([]);
    }
  });

  it("keeps a valid view unchanged and is idempotent", () => {
    const views = [view({ icon: "🦀", pinned: true }), view({ id: "v2", name: "Go" })];
    expect(normalizeSavedViews(views)).toEqual(views);
    expect(normalizeSavedViews(normalizeSavedViews(views))).toEqual(views);
  });

  it("drops malformed entries, blank names and queries that constrain nothing", () => {
    expect(
      normalizeSavedViews([
        null,
        "view",
        [],
        view({ name: "  " }),
        view({ query: " " }),
        view({ query: '""' }),
        { id: "x", name: 3, query: "a" },
      ]),
    ).toEqual([]);
  });

  it("drops unknown fields and a pinned flag that is not true", () => {
    const [result] = normalizeSavedViews([{ ...view(), token: GH_TOKEN, pinned: "yes" }]);
    expect(result).toEqual(view());
  });

  it("keeps the first view of a repeated id or name", () => {
    const result = normalizeSavedViews([
      view(),
      view({ id: "v2", name: " RUST " }),
      view({ id: "v1", name: "Other" }),
      view({ id: "v3", name: "Ｒust" }),
      view({ id: "v4", name: "Go" }),
    ]);
    expect(result.map((v) => v.id)).toEqual(["v1", "v4"]);
  });

  it("caps the list, counting valid views only", () => {
    const result = normalizeSavedViews([null, view({ name: "" }), ...manyViews(60)]);
    expect(result).toHaveLength(MAX_SAVED_VIEWS);
    expect(result.at(-1)!.id).toBe("v49");
  });

  it("derives a stable, unique id when it is missing or unsafe", () => {
    const raw = [
      { name: "A", query: "a" },
      { id: "../x y", name: "B", query: "b" },
      { id: GH_TOKEN, name: "C", query: "c" },
    ];
    const ids = normalizeSavedViews(raw).map((v) => v.id);
    expect(ids.every((id) => /^view-[a-z0-9]+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(3);
    expect(normalizeSavedViews(raw).map((v) => v.id)).toEqual(ids);
  });

  it("repairs dates without reading the clock", () => {
    const [bad, numeric, reversed] = normalizeSavedViews([
      { name: "A", query: "a", createdAt: "nope", updatedAt: 1e300 },
      { name: "B", query: "b", createdAt: NOW },
      { name: "C", query: "c", createdAt: ISO, updatedAt: "2020-01-01" },
    ]);
    expect(bad!.createdAt).toBe("1970-01-01T00:00:00.000Z");
    expect(numeric).toMatchObject({ createdAt: ISO, updatedAt: ISO });
    expect(reversed!.updatedAt).toBe(ISO);
  });

  it("never lets a credential through", () => {
    const result = normalizeSavedViews([
      view({ name: `key ${GH_TOKEN}`, query: `foo ${PROJECT_KEY}`, icon: GH_TOKEN }),
    ]);
    const json = JSON.stringify(result);
    expect(result).toHaveLength(1);
    expect(json).not.toContain(GH_TOKEN.slice(4, 14));
    expect(json).not.toContain("abc123");
    expect(json).not.toContain("tail_XYZ");
  });

  it("limits text length without splitting a surrogate pair", () => {
    const [result] = normalizeSavedViews([view({ name: "🦀".repeat(200) })]);
    expect(result!.name).toBe("🦀".repeat(80));
  });
});

describe("createSavedView", () => {
  it("appends a trimmed view without touching the input", () => {
    const existing = Object.freeze([view()]);
    const { views, created, error } = createSavedView(
      existing,
      { name: "  My   Go ", query: " lang:go ", icon: "🐹", pinned: true },
      NOW,
    );
    expect(error).toBeUndefined();
    expect(created).toMatchObject({ name: "My Go", query: "lang:go", icon: "🐹", pinned: true });
    expect(created).toMatchObject({ createdAt: ISO, updatedAt: ISO });
    expect(views).toEqual([view(), created]);
    expect(existing).toHaveLength(1);
  });

  it.each([
    ["empty_name", { name: " ", query: "a" }],
    ["empty_query", { name: "A", query: "  " }],
    ["empty_query", { name: "A", query: '""' }],
    ["duplicate_name", { name: "rUST", query: "a" }],
  ])("reports %s", (error, input) => {
    expect(createSavedView([view()], input, NOW)).toEqual({ views: [view()], created: null, error });
  });

  it("reports limit_reached at the cap only", () => {
    const input = { name: "New", query: "a" };
    expect(createSavedView(manyViews(49), input, NOW).views).toHaveLength(50);
    expect(createSavedView(manyViews(50), input, NOW).error).toBe("limit_reached");
  });

  it("allows two names for the same query", () => {
    expect(createSavedView([view()], { name: "Crab", query: "lang:rust" }, NOW).created).not.toBeNull();
  });

  it("gives distinct ids within one millisecond, even for a reused name", () => {
    const first = createSavedView([], { name: "A", query: "a" }, NOW);
    const renamed = updateSavedView(first.views, first.created!.id, { name: "B" }, NOW).views;
    const second = createSavedView(renamed, { name: "A", query: "a" }, NOW);
    expect(second.created!.id).not.toBe(first.created!.id);
  });

  it("produces views that survive normalization", () => {
    const { views } = createSavedView([], { name: "A", query: 'list:"My  Stack"' }, NOW);
    expect(normalizeSavedViews(JSON.parse(JSON.stringify(views)))).toEqual(views);
  });

  it("redacts a pasted token", () => {
    const { created } = createSavedView([], { name: GH_TOKEN, query: `x ${GH_TOKEN}` }, NOW);
    expect(JSON.stringify(created)).not.toContain(GH_TOKEN);
  });
});

describe("updateSavedView", () => {
  const LATER = NOW + 1000;

  it("changes only the given fields and bumps updatedAt", () => {
    const { views, updated } = updateSavedView([view({ icon: "🦀" })], "v1", { query: "lang:go" }, LATER);
    expect(updated).toEqual(
      view({ icon: "🦀", query: "lang:go", updatedAt: new Date(LATER).toISOString() }),
    );
    expect(views).toEqual([updated]);
  });

  it("removes the icon and the pin", () => {
    const { updated } = updateSavedView(
      [view({ icon: "🦀", pinned: true })],
      "v1",
      { icon: "", pinned: false },
      LATER,
    );
    expect(updated).not.toHaveProperty("icon");
    expect(updated).not.toHaveProperty("pinned");
  });

  it("keeps updatedAt when nothing changes", () => {
    expect(updateSavedView([view()], "v1", { name: " Rust " }, LATER).updated).toEqual(view());
  });

  it("lets a view change the case of its own name", () => {
    expect(updateSavedView([view()], "v1", { name: "RUST" }, LATER).updated!.name).toBe("RUST");
  });

  it.each([
    ["not_found", "nope", { name: "A" }],
    ["empty_name", "v1", { name: "" }],
    ["empty_query", "v1", { query: " " }],
    ["duplicate_name", "v1", { name: "go" }],
  ])("reports %s", (error, id, patch) => {
    const existing = [view(), view({ id: "v2", name: "Go" })];
    expect(updateSavedView(existing, id, patch, LATER)).toEqual({ views: existing, updated: null, error });
  });
});

describe("deleteSavedView", () => {
  it("removes the view and returns it", () => {
    const other = view({ id: "v2", name: "Go" });
    expect(deleteSavedView([view(), other], "v1")).toEqual({ views: [other], deleted: view() });
  });

  it("ignores an unknown id", () => {
    expect(deleteSavedView([view()], "x")).toEqual({ views: [view()], deleted: null });
  });
});

describe("evaluateSavedView and countSavedViews", () => {
  it.each([
    "lang:rust stars:>5000",
    '#"daily use" -is:archived',
    "status:using has:note",
    "is:stale",
    "email -lang:go",
  ])("returns what the library search returns for %s", (query) => {
    const items = library();
    const expected = searchLibraryItems(items, query, { now: new Date(NOW) }).map((r) => r.item);
    expect(expected.length).toBeGreaterThan(0);
    expect(evaluateSavedView(view({ query }), items, NOW)).toEqual(expected);
  });

  it("uses the given time for stale repositories", () => {
    const items = [{ fullName: "a/b", pushedAt: "2026-01-01T00:00:00Z" }];
    expect(evaluateSavedView(view({ query: "is:stale" }), items, NOW)).toEqual([]);
    expect(evaluateSavedView(view({ query: "is:stale" }), items, NOW + 400 * 86_400_000)).toEqual(items);
  });

  it("counts per view id, including zero and unusual ids", () => {
    const counts = countSavedViews(
      [view(), view({ id: "none", query: "zzz" }), view({ id: "__proto__", query: "lang:go" })],
      library(),
      NOW,
    );
    expect(Object.entries(counts)).toEqual([["v1", 16], ["none", 0], ["__proto__", 8]]);
  });
});

describe("suggestSmartViewsFromLibrary", () => {
  it("suggests a varied set for a realistic library", () => {
    expect(suggest().map((s) => s.query)).toEqual([
      "lang:Rust",
      '"database"',
      "status:using stars:>=20000",
      "is:stale",
      "has:note",
      '#"Daily Use"',
    ]);
  });

  it("reports the exact count and the most starred samples", () => {
    const items = library();
    for (const s of suggest(items)) {
      const matches = evaluateSavedView(view({ query: s.query }), items, NOW);
      expect(s.matchCount).toBe(matches.length);
      const top = [...matches].sort((a, b) => b.stars! - a.stars!).slice(0, 3);
      expect(s.sampleRepos).toEqual(top.map((item) => item.fullName));
      expect(s.reason).toContain(String(s.matchCount));
    }
  });

  it("does not depend on the order of the items", () => {
    expect(suggest([...library()].reverse())).toEqual(suggest());
  });

  it("skips an equivalent query, however it is written, and moves on", () => {
    const queries = suggest(library(), [view({ name: "Crab", query: "language:RUST" })]).map((s) => s.query);
    expect(queries).not.toContain("lang:Rust");
    expect(queries).toContain("lang:TypeScript");
  });

  it("skips a view with the same name", () => {
    const names = suggest(library(), [view({ name: "rust PROJECTS", query: "other" })]).map((s) => s.name);
    expect(names).not.toContain("Rust projects");
  });

  it("never repeats a suggestion once it is saved", () => {
    let views: SavedLibraryView[] = [];
    for (let round = 0; round < 6; round++) {
      for (const s of suggest(library(), views)) {
        const result = createSavedView(views, s, NOW);
        expect(result.error).toBeUndefined();
        views = result.views;
      }
    }
    expect(new Set(views.map((v) => v.query)).size).toBe(views.length);
  });

  it("honours maxSuggestions and never exceeds six", () => {
    expect(suggest(library(), [], { maxSuggestions: 2 })).toHaveLength(2);
    expect(suggest(library(), [], { maxSuggestions: 0 })).toEqual([]);
    expect(suggest(library(), [], { maxSuggestions: 99 })).toHaveLength(6);
  });

  it("honours minCount", () => {
    const suggestions = suggest(library(), [], { minCount: 10 });
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.every((s) => s.matchCount >= 10)).toBe(true);
  });

  it("suggests nothing for an empty or uniform library", () => {
    expect(suggest([])).toEqual([]);
    const uniform = Array.from({ length: 9 }, (_, i) => ({ fullName: `a/r${i}`, language: "Rust" }));
    expect(suggest(uniform)).toEqual([]);
  });

  it("rejects a topic whose search would mostly match something else", () => {
    const items = library().map((item, i) => ({
      ...item,
      description: "Sends email",
      topics: i < 5 ? ["ai"] : [],
    }));
    expect(suggest(items).map((s) => s.name)).not.toContain("Topic: ai");
  });

  it("ignores generic topics", () => {
    expect(suggest().some((s) => s.query.includes("hacktoberfest"))).toBe(false);
  });

  it("quotes a language containing a space", () => {
    const items = library().filter((_, i) => i >= 34);
    expect(suggest(items).map((s) => s.query)).toContain('lang:"Jupyter Notebook"');
  });

  it("does not offer two views holding the same repositories", () => {
    const items = library().map((item) => ({
      ...item,
      topics: item.language === "Rust" ? ["systems"] : [],
    }));
    const queries = suggest(items).map((s) => s.query);
    expect(queries).toContain("lang:Rust");
    expect(queries).not.toContain('"systems"');
  });

  it("never exposes notes or a token used as a tag", () => {
    const items = library().map((item) => ({ ...item, tags: [GH_TOKEN] }));
    const json = JSON.stringify(suggest(items));
    expect(json).not.toContain("private thought");
    expect(json).not.toContain(GH_TOKEN);
  });

  it("handles 5,000 repositories and 50 views quickly", () => {
    const base = library();
    // The search caches the text of each item, so every run gets new ones.
    const setup = () =>
      Array.from({ length: 5000 }, (_, i) => ({
        ...base[i % 40]!,
        fullName: `o${i}/r${i}`,
      }));
    expectWithin(
      3000,
      (items) => {
        countSavedViews(manyViews(50), items, NOW);
        suggest(items);
      },
      { setup },
    );
  });
});
