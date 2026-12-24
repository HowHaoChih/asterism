import { describe, expect, it } from "vitest";
import {
  describeStarListsNotes,
  fetchGithubStarLists,
  getStarListsCopy,
  parseStarLists,
  planStarListsCollections,
  planStarListsImport,
  previewGithubStarLists,
  selectAllStarLists,
  STAR_LIST_MAX_NAME_LENGTH,
  STAR_LIST_MAX_TAG_LENGTH,
  STAR_LISTS_MAX_BYTES,
  STAR_LISTS_MAX_LISTS,
  STAR_LISTS_MAX_MEMBERSHIPS,
  starListTag,
  summarizeStarLists,
  SUPPORTED_LOCALES,
  type HttpPort,
  type StarListsOptions,
  type StarListsPreview,
} from "../src/index.ts";

const TOKEN = `ghp_${"a1B2c3D4".repeat(5)}`;

function read(input: unknown, options?: StarListsOptions): StarListsPreview {
  const result = parseStarLists(typeof input === "string" ? input : JSON.stringify(input), options);
  if (!result.ok) throw new Error(`refused: ${result.error}`);
  return result;
}
const shape = ({ lists }: StarListsPreview) =>
  Object.fromEntries(lists.map((list) => [list.name, list.repoKeys]));
const node = (nameWithOwner: string, isArchived = false) => ({ nameWithOwner, isArchived });
const graphql = (...lists: Array<[name: string, repos: unknown[], more?: boolean]>) => ({
  data: {
    viewer: {
      lists: {
        nodes: lists.map(([name, nodes, hasNextPage = false]) => ({
          name,
          isPrivate: name === "Secret plans",
          items: { nodes, pageInfo: { hasNextPage } },
        })),
        pageInfo: { hasNextPage: false },
      },
    },
  },
});

describe("starListTag", () => {
  it.each([
    ["AI Tools", "ai-tools"],
    ["🚀 Rust & CLI", "rust-cli"],
    ["C++", "c++"],
    ["C#", "c#"],
    [".NET", ".net"],
    ["Node.js", "node.js"],
    ["#frontend", "frontend"],
    ["資料庫 工具", "資料庫-工具"],
    ["データ分析", "データ分析"],
    ["데이터베이스", "데이터베이스"],
    ["ＦＵＬＬ　ｗｉｄｔｈ", "full-width"],
    ["snake_case", "snake_case"],
    ["a -- b / c", "a-b-c"],
    ["1️⃣ first", "1-first"],
    ["❤️", ""],
    ["...", ""],
    ["", ""],
    ["in\u200bvisible", "invisible"],
  ])("%j becomes %j", (name, tag) => expect(starListTag(name)).toBe(tag));

  it("is stable when it is applied to its own result, and never too long", () => {
    for (const name of ["AI Tools", "C++", "İstanbul", "😀 ".repeat(50) + "x", "word ".repeat(40), "𠮷".repeat(60)]) {
      const tag = starListTag(name);
      expect(starListTag(tag)).toBe(tag);
      expect(tag.length).toBeLessThanOrEqual(STAR_LIST_MAX_TAG_LENGTH);
      expect(tag).not.toMatch(/[\ud800-\udbff]$|-$/);
    }
  });
});

describe("JSON", () => {
  it("reads the answer of GitHub's GraphQL API", () => {
    const preview = read(
      graphql(["AI", [node("acme/model"), node("acme/old", true)]], ["Secret plans", [node("Acme/Tool")], true]),
    );
    expect(preview.format).toBe("json");
    expect(preview.lists).toEqual([
      { id: "list-1", name: "AI", tag: "ai", isPrivate: false, incomplete: false, repoKeys: ["acme/model"] },
      {
        id: "list-2",
        name: "Secret plans",
        tag: "secret-plans",
        isPrivate: true,
        incomplete: true,
        repoKeys: ["acme/tool"],
      },
    ]);
    expect(preview.repos[1]).toEqual({
      fullName: "Acme/Tool",
      owner: "Acme",
      repo: "Tool",
      url: "https://github.com/Acme/Tool",
      inLibrary: false,
      libraryTags: [],
      listIds: ["list-2"],
    });
    expect(preview.skipped).toEqual({ archived: 1, invalid: 0, credentials: 0 });
  });

  it("reads several pages, as an array or printed one after the other", () => {
    const pages = [graphql(["A } \" {", [node("o/a")]]), graphql(["B", [node("o/b")]])];
    const expected = { 'A } " {': ["o/a"], B: ["o/b"] };
    expect(shape(read(pages))).toEqual(expected);
    expect(shape(read(pages.map((page) => JSON.stringify(page, null, 2)).join("\n")))).toEqual(expected);
  });

  it.each<[string, unknown]>([
    ["an array of lists", [{ name: "AI", repos: ["o/a", "o/b"] }, { name: "Web", repos: ["o/a"] }]],
    ["an object with lists", { lists: [{ title: "AI", repositories: [{ full_name: "o/a" }, { full_name: "o/b" }] }, { name: "Web", items: [{ html_url: "https://github.com/o/a" }] }] }],
    ["a map of names", { AI: ["o/a", "o/b"], Web: ["o/a"] }],
    ["lists that have an address", [{ name: "AI", url: "https://github.com/stars/me/lists/ai", repos: ["o/a", "o/b"] }, { name: "Web", url: "https://github.com/stars/me/lists/web", repos: ["o/a"] }]],
    ["repositories that name their lists", [{ full_name: "o/a", lists: ["AI", "Web"] }, { fullName: "o/b", list: "AI" }]],
    ["stars beside plain list names", { lists: ["AI", "Web"], stars: [{ repo: { full_name: "o/a" }, lists: [{ name: "AI" }, { name: "Web" }] }, { repo: "o/b", list: "AI" }] }],
    ["edges", { user: { lists: { edges: [{ node: { name: "AI", items: { edges: [{ node: node("o/a") }, { node: node("o/b") }] } } }, { node: { name: "Web", items: { nodes: [node("o/a")] } } }] } } }],
    ["local collections", { starCollections: [{ id: "x", name: "AI", repoFullNames: ["o/a", "o/b"] }, { id: "y", name: "Web", repoFullNames: ["o/a"] }] }],
  ])("reads %s", (_name, input) => {
    const preview = read(input);
    expect(shape(preview)).toEqual({ AI: ["o/a", "o/b"], Web: ["o/a"] });
    expect(preview).toMatchObject({ sharedCount: 1, duplicateCount: 0, skipped: { invalid: 0 } });
  });

  it("keeps repositories without a list in a group of their own", () => {
    const preview = read([{ full_name: "o/a", lists: ["AI"] }, { full_name: "o/b" }, "o/c"]);
    expect(preview.lists.map(({ name, tag, repoKeys }) => [name, tag, repoKeys])).toEqual([
      ["AI", "ai", ["o/a"]],
      ["", "", ["o/b", "o/c"]],
    ]);
  });

  it("is not confused by names from the prototype", () => {
    const preview = read('{"__proto__":["o/a"],"constructor":["o/b"],"toString":["o/a"]}');
    expect(preview.lists.map((list) => list.name)).toEqual(["__proto__", "constructor", "toString"]);
    expect(({} as Record<string, unknown>)["o/a"]).toBeUndefined();
  });
});

describe("CSV", () => {
  it.each([
    ["a header", "repository,list,archived\no/a,AI;Web,false\nhttps://github.com/o/b,AI,\no/old,AI,TRUE"],
    ["a header in another order", 'List Name,Full Name,Is Archived\n"AI;Web",o/a,no\nAI,o/b,\nAI,o/old,yes'],
    ["tabs", "list\turl\tarchived\nAI;Web\to/a\t\nAI\to/b\t\nAI\to/old\t1"],
    ["semicolons", "repo;list;archived\no/a;AI|Web;\no/b;AI;\no/old;AI;true"],
  ])("reads %s", (_name, csv) => {
    const preview = read(csv);
    expect(preview.format).toBe("csv");
    expect(shape(preview)).toEqual({ AI: ["o/a", "o/b"], Web: ["o/a"] });
    expect(preview.skipped.archived).toBe(1);
  });

  it("reads two columns without a header in either order", () => {
    expect(shape(read("o/a,AI\no/b,Web"))).toEqual({ AI: ["o/a"], Web: ["o/b"] });
    expect(shape(read("AI,o/a\r\n\r\nWeb,o/b"))).toEqual({ AI: ["o/a"], Web: ["o/b"] });
  });

  it("reads quoted names with commas and line breaks, and a single column", () => {
    expect(shape(read('list,repo\n"Dev, ops\nand more",o/a'))).toEqual({ "Dev, ops and more": ["o/a"] });
    expect(shape(read("full_name\no/a\nnot a repo"))).toEqual({ "": ["o/a"] });
  });
});

describe("Markdown", () => {
  it("takes headings as lists", () => {
    const preview = read(`# My stars

## [AI](https://github.com/stars/me/lists/ai)
- [Model](https://github.com/o/model) - fast, and/or small ![ci](https://img.shields.io/x.svg)
* https://github.com/o/plain.
1. o/numbered - with text
- [ ] \`o/todo\`

**Web**
| Repo | Text |
| --- | --- |
| [a](https://github.com/o/a/tree/main) | [home](https://example.com) |
o/bare
- [Elsewhere](https://example.com/x)
- either/or something
This and/or that is prose.`);
    expect(preview.format).toBe("markdown");
    expect(shape(preview)).toEqual({
      AI: ["o/model", "o/plain", "o/numbered", "o/todo"],
      Web: ["o/a", "o/bare"],
    });
    expect(preview.skipped.invalid).toBe(1);
  });

  it("may start with a link", () => {
    expect(shape(read("[a](https://github.com/o/a)\n[b](https://github.com/o/b)"))).toEqual({ "": ["o/a", "o/b"] });
  });
});

describe("validation", () => {
  it.each([
    "https://github.com.evil.test/o/a",
    "https://evil.test/github.com/o/a",
    "https://gist.github.com/o/a",
    "javascript:alert(1)//github.com/o/a",
    "ftp://github.com/o/a",
    "https://github.com/settings/tokens",
    "https://github.com/stars/me/lists/ai",
    "https://github.com/o",
    "https://github.com:8443/o/a",
    "o/a/b",
    "../a",
    "o/..",
    "-o/a",
    "o/a b",
    "o/a?x=1",
    "own%65r/a",
    `${"o".repeat(40)}/a`,
    `o/${"a".repeat(101)}`,
    "x".repeat(5_000),
    "",
  ])("refuses %j", (ref) => {
    const preview = read({ AI: ["o/ok", ref] });
    expect(preview.repos.map((repo) => repo.fullName)).toEqual(["o/ok"]);
    expect(preview.skipped).toEqual({ archived: 0, invalid: 1, credentials: 0 });
  });

  it("rebuilds every link from the validated name", () => {
    const preview = read({ AI: ["http://www.github.com/o/a.git?tab=x#y", "github.com/o/b", " o/c "] });
    expect(preview.repos.map((repo) => repo.url)).toEqual(
      ["a", "b", "c"].map((name) => `https://github.com/o/${name}`),
    );
  });

  it("drops everything that looks like a credential and does not repeat it", () => {
    const preview = read({
      AI: ["o/ok", `o/${TOKEN}`, `https://me:${TOKEN}@github.com/o/a`, "https://me:hunter2@github.com/o/b", TOKEN],
      [`Key ${TOKEN}`]: ["o/other"],
    });
    expect(preview.repos.map((repo) => repo.fullName)).toEqual(["o/ok", "o/other"]);
    expect(preview.skipped).toEqual({ archived: 0, invalid: 0, credentials: 5 });
    expect(preview.lists.map((list) => [list.name, list.tag])).toEqual([["AI", "ai"], ["", ""]]);
    const markdown = read(`# AI\n- o/ok\n- ${TOKEN}`);
    expect(markdown.skipped.credentials).toBe(1);
    expect(JSON.stringify([preview, markdown])).not.toMatch(/ghp_|hunter2/);
  });

  it("cleans list names and joins those that only differ in case or spacing", () => {
    const preview = read([
      { name: "  AI \n Tools\u202e ", repos: ["o/a"] },
      { name: "ai tools", isPrivate: true, repos: ["O/A", "o/b"] },
      { name: "n".repeat(500), repos: ["o/c"] },
    ]);
    expect(preview.lists.map((list) => list.name)).toEqual(["AI Tools", `${"n".repeat(STAR_LIST_MAX_NAME_LENGTH - 1)}…`]);
    expect(preview.lists[0]).toMatchObject({ isPrivate: true, repoKeys: ["o/a", "o/b"] });
    expect(preview.duplicateCount).toBe(1);
    expect(preview.repos[0].fullName).toBe("o/a");
  });

  it.each<[string, string]>([
    ["", "empty"],
    ["\ufeff  \n", "empty"],
    ["x".repeat(STAR_LISTS_MAX_BYTES + 1), "too_large"],
    ["星".repeat(STAR_LISTS_MAX_BYTES / 3 + 1), "too_large"],
    ['{"AI": ["o/a"', "invalid_json"],
    ["{}", "no_repos"],
    ["[]", "no_repos"],
    ['{"message":"Bad credentials"}', "no_repos"],
    ["just some words", "no_repos"],
    ['{"AI":["nope"]}', "all_skipped"],
    ['[{"full_name":"o/a","archived":true}]', "all_skipped"],
  ])("explains why %.20j cannot be read", (input, error) => {
    expect(parseStarLists(input)).toMatchObject({ ok: false, error });
  });

  it("never throws on values of the wrong type", () => {
    for (const value of [null, 1, "x", [null], [[]], { lists: null }, { lists: [{ name: 1, repos: {} }] }, { AI: [null, 1, {}, []] }, { data: { viewer: null } }]) {
      expect(() => parseStarLists(JSON.stringify(value))).not.toThrow();
    }
    expect(parseStarLists(undefined as never)).toMatchObject({ ok: false, error: "empty" });
    expect(parseStarLists("[".repeat(50_000) + "]".repeat(50_000))).toMatchObject({ ok: false });
  });
});

describe("limits", () => {
  it("stops at the limit of memberships and lists, and says so", () => {
    const many = read({ AI: Array.from({ length: STAR_LISTS_MAX_MEMBERSHIPS + 5 }, (_, i) => `o/r${i}`) });
    expect(many.repos).toHaveLength(STAR_LISTS_MAX_MEMBERSHIPS);
    expect(many.truncated).toBe(true);
    const lists = read(Object.fromEntries(Array.from({ length: STAR_LISTS_MAX_LISTS + 5 }, (_, i) => [`l${i}`, ["o/a"]])));
    expect(lists.lists).toHaveLength(STAR_LISTS_MAX_LISTS);
    expect(lists.truncated).toBe(true);
    expect(read({ AI: ["o/a", "o/b"] }, { maxMemberships: 2 }).truncated).toBe(false);
    expect(read({ AI: ["o/a", "o/b"] }, { maxMemberships: 1 }).repos).toHaveLength(1);
  });

  it.each([
    ["dots behind a link", `- https://github.com/o/a${".".repeat(400_000)}`],
    ["open brackets", `# ${"[".repeat(400_000)}`],
    ["dashes", `- ${"-".repeat(400_000)}`],
    ["quotes", `repo,list\n${'"'.repeat(400_000)}`],
    ["open objects", "{".repeat(400_000)],
    ["spaces", `# a${" ".repeat(400_000)}b`],
    ["a long list name", JSON.stringify({ ["a -".repeat(400_000)]: ["o/a"] })],
  ])("stays fast on %s", (_name, input) => {
    const start = performance.now();
    parseStarLists(input);
    // Quadratic work on this size takes minutes, so a slow machine does not matter.
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe("library", () => {
  const library = [
    { fullName: "Acme/Known", tags: ["AI", "mine"] },
    { fullName: "acme/untagged" },
  ];
  const preview = read(
    { AI: ["acme/known", "acme/untagged", "o/new"], Web: ["acme/known", "o/new"] },
    { library },
  );

  it("marks what is there already, whatever the casing", () => {
    expect(preview).toMatchObject({ newCount: 1, inLibraryCount: 2, sharedCount: 2 });
    expect(preview.repos[0]).toMatchObject({ inLibrary: true, libraryTags: ["AI", "mine"] });
  });

  it("plans only additions, once per repository", () => {
    expect(planStarListsImport(preview, selectAllStarLists(preview))).toEqual({
      entries: [
        { fullName: "acme/known", tags: ["web"] },
        { fullName: "acme/untagged", tags: ["ai"] },
        { fullName: "o/new", tags: ["ai", "web"] },
      ],
      newCount: 1,
      taggedCount: 2,
      unchangedCount: 0,
    });
  });

  it("follows the rows that were picked, the edited tags and the tag switch", () => {
    const [ai, web] = preview.lists;
    const picked = new Map([[ai.id, new Set(["acme/known", "o/new"])]]);
    expect(planStarListsImport(preview, picked)).toMatchObject({
      entries: [{ fullName: "o/new", tags: ["ai"] }],
      unchangedCount: 1,
    });
    const tags = new Map([[ai.id, " Machine Learning! "], [web.id, ""]]);
    expect(planStarListsImport(preview, selectAllStarLists(preview), { tags }).entries.map((e) => e.tags)).toEqual([
      ["machine-learning"],
      ["machine-learning"],
      ["machine-learning"],
    ]);
    expect(planStarListsImport(preview, selectAllStarLists(preview), { applyTags: false })).toEqual({
      entries: [{ fullName: "o/new", tags: [] }],
      newCount: 1,
      taggedCount: 0,
      unchangedCount: 2,
    });
    expect(planStarListsImport(preview, new Map()).entries).toEqual([]);
  });

  it("gives the same result for the same input", () => {
    const input = JSON.stringify(graphql(["B", [node("o/b"), node("o/a")]], ["A", [node("o/a")]]));
    expect(parseStarLists(input, { library })).toEqual(parseStarLists(input, { library }));
  });
});

describe("collections", () => {
  const preview = read({ "AI Tools": ["o/a", "o/b"], Later: ["o/b", "o/c"], "🚀": ["o/d"] });
  const [ai, later, rocket] = preview.lists.map(({ id }) => id);
  const all = selectAllStarLists(preview);

  it("creates one per list, with the name of the list as it is written", () => {
    const { additions, rows } = planStarListsCollections(preview, all);
    expect(additions).toEqual([
      { name: "AI Tools", isNew: true, repoFullNames: ["o/a", "o/b"] },
      { name: "Later", isNew: true, repoFullNames: ["o/b", "o/c"] },
      { name: "🚀", isNew: true, repoFullNames: ["o/d"] },
    ]);
    expect(rows.get(ai)).toMatchObject({ name: "AI Tools", isNew: true, addCount: 2, presentCount: 0 });
  });

  it("adds what an existing one lacks, whatever the casing or spacing, and keeps its name", () => {
    const collections = [
      { name: "ai  tools", repoFullNames: ["O/A", "own/kept"] },
      { name: "AI Tools", repoFullNames: ["o/b"] },
      { name: "LATER", repoFullNames: ["o/b", "O/C"] },
    ];
    const { additions, rows } = planStarListsCollections(preview, all, { collections });
    expect(additions).toEqual([
      { name: "ai  tools", isNew: false, repoFullNames: ["o/b"] },
      { name: "🚀", isNew: true, repoFullNames: ["o/d"] },
    ]);
    expect(rows.get(ai)).toMatchObject({ isNew: false, addCount: 1, presentCount: 1 });
    expect([...rows.get(ai)!.missingKeys]).toEqual(["o/b"]);
    expect(rows.get(later)).toMatchObject({ name: "LATER", isNew: false, addCount: 0, presentCount: 2 });
  });

  it("takes only the picked rows, and creates nothing without any", () => {
    const { additions, rows } = planStarListsCollections(preview, new Map([[later, new Set(["o/c"])]]));
    expect(additions).toEqual([{ name: "Later", isNew: true, repoFullNames: ["o/c"] }]);
    expect(rows.get(ai)).toMatchObject({ name: "AI Tools", isNew: true, addCount: 0 });
    expect(rows.get(rocket)!.missingKeys.size).toBe(1);
  });

  it("follows edited names: joins equal ones without duplicates and leaves blank ones out", () => {
    const names = new Map([
      [ai, "  Mine\u200b "],
      [later, "mine"],
      [rocket, " \n "],
    ]);
    const { additions, rows } = planStarListsCollections(preview, all, { names });
    expect(additions).toEqual([{ name: "Mine", isNew: true, repoFullNames: ["o/a", "o/b", "o/c"] }]);
    expect(rows.get(rocket)).toMatchObject({ name: "", addCount: 0 });
  });

  it("proposes none for repositories without a list, and copes with names from the prototype", () => {
    expect(planStarListsCollections(read("o/a"), selectAllStarLists(read("o/a"))).additions).toEqual([]);
    const odd = read([{ name: "__proto__", repos: ["o/a"] }]);
    const { additions } = planStarListsCollections(odd, selectAllStarLists(odd), {
      collections: [{ name: "constructor", repoFullNames: ["o/a"] }],
    });
    expect(additions).toEqual([{ name: "__proto__", isNew: true, repoFullNames: ["o/a"] }]);
  });

  it("changes neither the preview nor the collections", () => {
    const collections = [{ name: "Later", repoFullNames: ["own/kept"] }];
    const before = JSON.stringify([preview, collections]);
    planStarListsCollections(preview, all, { collections });
    expect(JSON.stringify([preview, collections])).toBe(before);
  });
});

describe("lists read from GitHub", () => {
  it("carries archived repositories and private lists over from the client", async () => {
    const http: HttpPort = {
      request: async () => ({
        status: 200,
        headers: {},
        text: JSON.stringify({
          data: {
            viewer: {
              lists: {
                totalCount: 2,
                nodes: [
                  {
                    id: "A",
                    name: "Secret plans",
                    isPrivate: true,
                    items: {
                      totalCount: 2,
                      nodes: [
                        { id: "R1", nameWithOwner: "o/live", isArchived: false },
                        { id: "R2", nameWithOwner: "o/old", isArchived: true },
                      ],
                      pageInfo: { hasNextPage: false },
                    },
                  },
                  { id: "B", name: "Empty", items: { nodes: [], pageInfo: { hasNextPage: false } } },
                ],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        }),
      }),
    };
    const fetched = await fetchGithubStarLists(http, { token: "t" });
    expect(fetched.lists[0].archivedRepoFullNames).toEqual(["o/old"]);
    const preview = previewGithubStarLists(fetched.lists, { incompleteLists: ["secret plans"] });
    expect(preview).toMatchObject({
      ok: true,
      format: "github",
      lists: [{ name: "Secret plans", isPrivate: true, incomplete: true, repoKeys: ["o/live"] }],
      skipped: { archived: 1 },
    });
    expect(previewGithubStarLists([])).toMatchObject({ ok: false, error: "no_repos" });
  });
});

describe("texts", () => {
  const preview = read(
    { AI: ["o/a", "o/a", "o/b", "nope", `o/${TOKEN}`, { full_name: "o/old", archived: true }], Web: ["o/a"] },
    { library: [{ fullName: "o/a" }], maxMemberships: 7 },
  );

  it("has a summary and every note in all five languages", () => {
    const summaries = SUPPORTED_LOCALES.map((locale) => summarizeStarLists(preview, locale));
    expect(new Set(summaries).size).toBe(5);
    expect(summarizeStarLists(preview, "en")).toBe(
      "Repositories found: 2. Lists: 2\nNew: 1. In your library already: 1",
    );
    for (const locale of SUPPORTED_LOCALES) {
      expect(describeStarListsNotes(preview, locale)).toHaveLength(5);
      expect(describeStarListsNotes({ ...preview, truncated: true }, locale)).toHaveLength(6);
      const copy = getStarListsCopy(locale);
      expect(copy.locale).toBe(locale);
      expect(new Set(Object.values(copy.errors)).size).toBe(5);
      expect(Object.keys(copy)).toEqual(Object.keys(getStarListsCopy("en")));
    }
  });

  it("falls back to English and explains a failure", () => {
    expect(getStarListsCopy("fr").locale).toBe("en");
    expect(getStarListsCopy(undefined).locale).toBe("en");
    expect(summarizeStarLists(parseStarLists(""), "fr")).toBe("There is nothing to read.");
    expect(describeStarListsNotes(parseStarLists('["nope"]'), "en")).toEqual([
      "Entries skipped that are not GitHub repositories: 1",
    ]);
  });

  it("names nobody and nothing", () => {
    const text = SUPPORTED_LOCALES.map((locale) =>
      [summarizeStarLists(preview, locale), ...describeStarListsNotes(preview, locale)].join("\n"),
    ).join("\n");
    expect(text).not.toMatch(/o\/|ghp_|\bWeb\b/);
  });
});
