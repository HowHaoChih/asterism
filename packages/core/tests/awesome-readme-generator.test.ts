import { describe, expect, it } from "vitest";
import {
  awesomeReadmeLabels,
  awesomeReadmeRepoUrl,
  generateAwesomeReadme,
  resolveAwesomeReadmeLanguage,
  type AwesomeReadmeOptions,
  type AwesomeReadmeRepo,
} from "../src/awesomeReadmeGenerator.ts";
import { redactForPublic } from "../src/awesomeExport.ts";
import { mayContainSecret, SECRET_PLACEHOLDER } from "../src/gistSync.ts";
import * as core from "../src/index.ts";

/** Put together at run time, so that no credential-shaped text is in the repository. */
const fake = (...parts: string[]) => parts.join("");
const RUN = "a1B2".repeat(9);
const GH_TOKEN = fake("gh", "p_", RUN);

const repo = (fullName: string, patch: Partial<AwesomeReadmeRepo> = {}): AwesomeReadmeRepo => ({
  fullName,
  ...patch,
});
const render = (repos: AwesomeReadmeRepo[], options?: AwesomeReadmeOptions) =>
  generateAwesomeReadme(repos, options).markdown;
const one = (patch: Partial<AwesomeReadmeRepo>, options?: AwesomeReadmeOptions) =>
  render([repo("a/b", patch)], { groupBy: "flat", includeToc: false, ...options });
/** The names of the entries, in document order. */
const order = (markdown: string) =>
  [...markdown.matchAll(/^- \[([^\]]+)\]\(https/gm)].map((match) => match[1]);
/** Every link target of the document. */
const targets = (markdown: string) =>
  [...markdown.matchAll(/(?<!\\)\]\(([^)]*)\)/g)].map((match) => match[1]!);

const LIBRARY: AwesomeReadmeRepo[] = [
  repo("rust-lang/rust", {
    description: "The Rust programming language",
    language: "Rust",
    topics: ["rust", "compiler"],
    stars: 98_700,
    license: "Apache-2.0",
    pushedAt: "2026-12-20T00:00:00Z",
    collections: ["Languages", "Daily"],
    personalNote: "Read the async chapter",
  }),
  repo("tokio-rs/tokio", {
    description: "A runtime for async applications.",
    language: "Rust",
    topics: ["async", "rust"],
    stars: 27_000,
    license: "MIT",
    pushedAt: "2026-12-23T00:00:00Z",
    collections: ["Daily"],
  }),
  repo("denoland/deno", {
    description: "A modern runtime for JavaScript",
    language: "TypeScript",
    topics: ["javascript"],
    stars: 97_000,
    license: "MIT",
    pushedAt: "2026-12-01T00:00:00Z",
  }),
  repo("old/tool", {
    description: "No longer maintained",
    language: "Rust",
    topics: ["rust"],
    stars: 12,
    archived: true,
    pushedAt: "2019-01-01T00:00:00Z",
    collections: ["Daily"],
  }),
];

describe("document", () => {
  it("renders the whole document", () => {
    expect(render(LIBRARY, { title: "My tools", subtitle: "What I use." })).toBe(
      [
        "# My tools",
        "",
        "What I use.",
        "",
        "## Contents",
        "",
        "- [rust](#rust)",
        "- [Other](#other)",
        "",
        "## rust",
        "",
        "- [rust-lang/rust](https://github.com/rust-lang/rust) - The Rust programming language. ★ 98.7k `Apache-2.0`",
        "- [tokio-rs/tokio](https://github.com/tokio-rs/tokio) - A runtime for async applications. ★ 27k `MIT`",
        "",
        "## Other",
        "",
        "- [denoland/deno](https://github.com/denoland/deno) - A modern runtime for JavaScript. ★ 97k `MIT`",
        "",
      ].join("\n"),
    );
  });

  it("reports what it wrote and what it left out", () => {
    const { markdown, ...result } = generateAwesomeReadme([
      ...LIBRARY,
      repo("Rust-Lang/Rust"),
      repo("not a name"),
    ]);
    expect(result).toEqual({
      sections: [
        { label: "rust", anchor: "rust", count: 2 },
        { label: "Other", anchor: "other", count: 1 },
      ],
      repoCount: 3,
      sectionCount: 2,
      excludedArchivedCount: 1,
      skippedCount: 2,
      maskedSecretCount: 0,
      byteLength: Buffer.byteLength(markdown),
    });
  });

  it("counts bytes, not characters", () => {
    const result = generateAwesomeReadme([repo("a/b", { description: "工具 🚀" })], { locale: "ja" });
    expect(result.byteLength).toBe(Buffer.byteLength(result.markdown));
    expect(result.byteLength).toBeGreaterThan(result.markdown.length);
  });

  it.each([[[]], [undefined], [null], ["a/b"]])("writes only a title for %j", (repos) => {
    const result = generateAwesomeReadme(repos as never);
    expect(result.markdown).toBe("# Awesome starred projects\n");
    expect(result).toMatchObject({ sections: [], repoCount: 0, sectionCount: 0, skippedCount: 0 });
  });

  it("is part of the public core API", () => {
    expect(core.generateAwesomeReadme).toBe(generateAwesomeReadme);
  });
});

describe("determinism", () => {
  it.each(["topic", "language", "list", "flat"] as const)(
    "renders the same bytes for any input order, grouped by %s",
    (groupBy) => {
      const options = { groupBy, excludeArchived: false } as const;
      const expected = render(LIBRARY, options);
      expect(render(LIBRARY, options)).toBe(expected);
      expect(render([...LIBRARY].reverse(), options)).toBe(expected);
      expect(render([...LIBRARY.slice(2), ...LIBRARY.slice(0, 2)], options)).toBe(expected);
    },
  );

  it("does not change its input", () => {
    const before = structuredClone(LIBRARY);
    generateAwesomeReadme(LIBRARY, { groupBy: "list", includePersonalNotes: true });
    expect(LIBRARY).toEqual(before);
  });

  it("spells a section the same way whichever repository comes first", () => {
    const repos = [repo("a/a", { language: "rust" }), repo("b/b", { language: "Rust" })];
    for (const list of [repos, [...repos].reverse()]) {
      expect(generateAwesomeReadme(list, { groupBy: "language" }).sections).toEqual([
        { label: "Rust", anchor: "rust", count: 2 },
      ]);
    }
  });
});

describe("grouping", () => {
  const labels = (options: AwesomeReadmeOptions, repos = LIBRARY) =>
    generateAwesomeReadme(repos, options).sections.map(({ label, count }) => `${label}:${count}`);

  it("groups by the topic a repository shares with the most others", () => {
    expect(labels({ groupBy: "topic" })).toEqual(["rust:2", "Other:1"]);
  });

  it("groups by topic by default", () => {
    expect(render(LIBRARY)).toBe(render(LIBRARY, { groupBy: "topic" }));
  });

  it("ignores topics that say nothing about the project", () => {
    const repos = ["a/a", "b/b"].map((name) => repo(name, { topics: ["hacktoberfest"] }));
    expect(labels({ groupBy: "topic" }, repos)).toEqual(["Other:2"]);
  });

  it("does not count a topic a repository repeats", () => {
    expect(labels({ groupBy: "topic" }, [repo("a/a", { topics: ["cli", "CLI"] })])).toEqual(["Other:1"]);
  });

  it("groups by language", () => {
    expect(labels({ groupBy: "language" })).toEqual(["Rust:2", "TypeScript:1"]);
  });

  it("lists a repository in each of its lists, but counts it once", () => {
    const result = generateAwesomeReadme(LIBRARY, { groupBy: "list" });
    expect(result.sections.map(({ label, count }) => `${label}:${count}`)).toEqual([
      "Daily:2",
      "Languages:1",
      "Other:1",
    ]);
    expect(result.repoCount).toBe(3);
    expect(order(result.markdown).filter((name) => name === "rust-lang/rust")).toHaveLength(2);
  });

  it("lists a repository once in lists that differ only by case", () => {
    const repos = [repo("a/a", { collections: ["Daily", "daily"] })];
    expect(labels({ groupBy: "list" }, repos)).toEqual(["Daily:1"]);
  });

  it("puts everything in one section without grouping", () => {
    expect(labels({ groupBy: "flat" })).toEqual(["All projects:3"]);
  });

  it("keeps the catch-all section last, and merges a list of the same name into it", () => {
    const repos = [
      repo("a/a", { collections: ["Zebra"] }),
      repo("b/b"),
      repo("c/c", { collections: ["other"] }),
    ];
    expect(labels({ groupBy: "list" }, repos)).toEqual(["Zebra:1", "Other:2"]);
  });

  it.each(["__proto__", "constructor", "toString"])("treats a list named %s as ordinary", (name) => {
    const repos = [repo("a/a", { collections: [name] }), repo("b/b", { collections: [name] })];
    expect(generateAwesomeReadme(repos, { groupBy: "list" }).sections).toMatchObject([
      { count: 2 },
    ]);
    expect(({} as Record<string, unknown>).count).toBeUndefined();
  });
});

describe("ordering", () => {
  const flat = (sort: AwesomeReadmeOptions["sort"], repos = LIBRARY) =>
    order(render(repos, { groupBy: "flat", sort }));

  it("puts the most stars first by default", () => {
    expect(flat(undefined)).toEqual(["rust-lang/rust", "denoland/deno", "tokio-rs/tokio"]);
    expect(flat("stars_desc")).toEqual(flat(undefined));
  });

  it("orders by name without regard to case", () => {
    expect(flat("name_asc", ["b/b", "C/c", "a/a"].map((name) => repo(name)))).toEqual([
      "a/a",
      "b/b",
      "C/c",
    ]);
  });

  it("puts the latest push first", () => {
    expect(flat("recent_push")).toEqual(["tokio-rs/tokio", "rust-lang/rust", "denoland/deno"]);
  });

  it("puts unknown stars and dates last, by name", () => {
    const repos = [
      repo("z/unknown", { stars: NaN, pushedAt: "yesterday" }),
      repo("a/unknown", { stars: null }),
      repo("m/zero", { stars: 0, pushedAt: "2001-01-01T00:00:00Z" }),
    ];
    const expected = ["m/zero", "a/unknown", "z/unknown"];
    expect(flat("stars_desc", repos)).toEqual(expected);
    expect(flat("recent_push", repos)).toEqual(expected);
  });

  it("orders the entries of every section", () => {
    const markdown = render(LIBRARY, { groupBy: "language", sort: "name_asc" });
    expect(order(markdown)).toEqual(["rust-lang/rust", "tokio-rs/tokio", "denoland/deno"]);
  });
});

describe("table of contents", () => {
  const sections = (names: string[], options: AwesomeReadmeOptions = {}) =>
    generateAwesomeReadme(
      names.map((name, index) => repo(`o/r${index}`, { collections: [name] })),
      { groupBy: "list", ...options },
    );

  it("numbers repeated anchors like GitHub", () => {
    expect(sections(["C", "C++", "C#"]).sections.map(({ anchor }) => anchor)).toEqual(["c", "c-1", "c-2"]);
  });

  it("counts the title and its own heading among the anchors", () => {
    const { sections: list, markdown } = sections(["Tools", "Contents"], { title: "Tools" });
    expect(list.map(({ anchor }) => anchor)).toEqual(["contents-1", "tools-1"]);
    expect(markdown).toContain("- [Tools](#tools-1)");
  });

  it("can be left out, which frees its anchor", () => {
    const { sections: list, markdown } = sections(["Contents"], { includeToc: false });
    expect(list[0]!.anchor).toBe("contents");
    expect(markdown).not.toContain("](#");
  });

  it.each([
    ["資料庫 工具", "資料庫-工具"],
    ["한국어 도구", "한국어-도구"],
    ["🚀 Tools", "-tools"],
    ["AI / ML & Data", "ai--ml--data"],
    ["snake_case", "snake_case"],
  ])("links %s to #%s", (label, anchor) => {
    const { markdown } = sections([label]);
    expect(targets(markdown)[0]).toBe(`#${anchor}`);
  });

  it("does not link a heading that has no anchor", () => {
    const { markdown, sections: list } = sections(["🚀"]);
    expect(list[0]!.anchor).toBe("");
    expect(markdown).toContain("## Contents\n\n- 🚀\n");
  });
});

describe("options", () => {
  it("leaves archived repositories out unless asked", () => {
    expect(render(LIBRARY)).not.toContain("old/tool");
    const all = generateAwesomeReadme(LIBRARY, { excludeArchived: false });
    expect(all.markdown).toContain("old/tool");
    expect(all.excludedArchivedCount).toBe(0);
  });

  it("can leave out stars and license", () => {
    const markdown = render(LIBRARY, { includeStarsAndLicense: false });
    expect(markdown).not.toMatch(/★|MIT/);
  });

  it.each([
    [0, "★ 0"],
    [999, "★ 999"],
    [1000, "★ 1k"],
    [999_950, "★ 999.9k"],
    [1_250_000, "★ 1.2M"],
  ])("writes %d stars as %s", (stars, text) => {
    expect(one({ stars })).toContain(`${text}\n`);
  });

  it.each([-1, NaN, Infinity, "9"])("writes no star count for %s", (stars) => {
    expect(one({ stars: stars as number })).not.toContain("★");
  });

  it("writes no license GitHub could not identify, and no stray backtick", () => {
    expect(one({ license: "NOASSERTION" })).not.toContain("`");
    expect(one({ license: "M`IT`" })).toContain(" `MIT`\n");
  });
});

describe("languages", () => {
  it.each([
    ["zh-TW", "Awesome 收藏專案", "目錄", "其他", "全部專案"],
    ["zh-CN", "Awesome 收藏项目", "目录", "其他", "全部项目"],
    ["en", "Awesome starred projects", "Contents", "Other", "All projects"],
    ["ja", "Awesome スター一覧", "目次", "その他", "すべてのリポジトリ"],
    ["ko", "Awesome 스타 목록", "목차", "기타", "전체 저장소"],
  ])("writes its own headings in %s", (locale, title, contents, other, all) => {
    const grouped = render([repo("a/b")], { locale });
    expect(grouped).toContain(`# ${title}\n\n## ${contents}\n\n- [${other}](#${other.toLowerCase()})\n`);
    expect(render([repo("a/b")], { locale, groupBy: "flat" })).toContain(`\n## ${all}\n`);
  });

  it.each([
    ["zh-Hant-HK", "zh-TW"],
    ["zh_tw", "zh-TW"],
    ["zh", "zh-CN"],
    ["zh-Hans-TW", "zh-CN"],
    ["JA-jp", "ja"],
    ["en-GB", "en"],
    ["fr", "en"],
    ["", "en"],
    [null, "en"],
    [undefined, "en"],
    [42, "en"],
  ])("maps %s to %s", (tag, language) => {
    expect(resolveAwesomeReadmeLanguage(tag as string)).toBe(language);
    expect(awesomeReadmeLabels(tag as string)).toBe(awesomeReadmeLabels(language));
  });
});

describe("privacy", () => {
  const note = "my private thought";

  it.each([undefined, false, "true", 1])("writes no note when the option is %s", (value) => {
    const options = { includePersonalNotes: value as boolean };
    expect(one({ personalNote: note }, options)).not.toContain(note);
  });

  it("does not even read a note it may not write", () => {
    const guarded = {
      fullName: "a/b",
      get personalNote(): string {
        throw new Error("read");
      },
    };
    expect(() => render([guarded])).not.toThrow();
    expect(() => render([guarded], { includePersonalNotes: true })).toThrow("read");
  });

  it("writes the note below its entry on request", () => {
    expect(one({ personalNote: `${note}\nsecond line` }, { includePersonalNotes: true })).toContain(
      `(https://github.com/a/b)\n  > ${note} second line\n`,
    );
  });

  it("ignores fields it does not know, such as tags", () => {
    const extra = { fullName: "a/b", tags: ["secret-project"], note, brief: note };
    expect(render([extra], { includePersonalNotes: true })).not.toMatch(/secret-project|private/);
  });
});

describe("links", () => {
  it.each(["a/b", "A-1/b.c", "octo/.github", "x/_y-z", `${"o".repeat(39)}/${"r".repeat(100)}`])(
    "accepts %s",
    (name) => expect(awesomeReadmeRepoUrl(name)).toBe(`https://github.com/${name}`),
  );

  it.each([
    "",
    "a",
    "a/",
    "/b",
    "a/b/c",
    "../b",
    "a/..",
    "a/.",
    "a/b.git",
    "-a/b",
    "a b/c",
    "a/b?x=1",
    "a/b#c",
    "a/b)[x](evil",
    "a\\b/c",
    "a@evil.example/b",
    "https://github.com/a/b",
    "javascript:alert(1)/b",
    "а/b", // Cyrillic
    `${"o".repeat(40)}/b`,
    `a/${"r".repeat(101)}`,
    `a/${GH_TOKEN}`,
    null,
    undefined,
    {},
  ])("refuses %s", (name) => {
    expect(awesomeReadmeRepoUrl(name)).toBeNull();
    expect(generateAwesomeReadme([{ fullName: name as string }])).toMatchObject({
      repoCount: 0,
      skippedCount: 1,
    });
  });

  it("never uses a link the caller passes", () => {
    const hostile = { fullName: "a/b", url: "https://evil.example", htmlUrl: "javascript:alert(1)" };
    expect(targets(render([hostile]))).toEqual(["#other", "https://github.com/a/b"]);
  });

  it("trims the name", () => {
    expect(render([repo("  a/b\n")])).toContain("- [a/b](https://github.com/a/b)\n");
  });

  it.each([
    ["See https://evil.example/x.", "See `https://evil.example/x`."],
    ["at HTTP://evil.example", "at `HTTP://evil.example`."],
    ["(www.evil.example)", "(`www.evil.example`)."],
    ["mail me@evil.example", "mail `me@evil.example`."],
    ["mailto:me@evil.example now", "`mailto:me@evil.example` now."],
    ["文件在https://evil.example。", "文件在`https://evil.example`。"],
    ["_https://x.example/_y_ z", "\\_`https://x.example/_y`\\_ z."],
  ])("gives GitHub no address to link in %s", (description, text) => {
    expect(one({ description })).toContain(` - ${text}\n`);
  });

  it("gives GitHub no address in a title, list name, subtitle or note either", () => {
    const url = "https://evil.example";
    const markdown = render([repo("a/b", { collections: [url], personalNote: url })], {
      title: url,
      subtitle: url,
      groupBy: "list",
      includePersonalNotes: true,
    });
    const outside = markdown.replace(/`[^`]*`/g, "").replaceAll("https://github.com/a/b", "");
    expect(outside).not.toContain("://");
    expect(markdown.split(url)).toHaveLength(6);
  });
});

describe("markup", () => {
  it.each([
    ["<script>alert(1)</script>", "\\<script\\>alert(1)\\</script\\>."],
    ["![x](y)", "!\\[x\\](y)."],
    ["[x][y] `z` *b* ~~s~~ a|b $m$", "\\[x\\]\\[y\\] \\`z\\` \\*b\\* \\~\\~s\\~\\~ a\\|b \\$m\\$."],
    ["&lt;b&gt; R&D", "\\&lt;b\\&gt; R&D."],
    ["back\\slash", "back\\\\slash."],
    ["snake_case _em_", "snake_case \\_em\\_."],
    ["<!-- hidden", "\\<!-- hidden."],
  ])("writes %s as text", (description, text) => {
    expect(one({ description })).toContain(` - ${text}\n`);
  });

  it.each(["# x", "- x", "+ x", "1. x", "2) x", "=== x", "> x", "--- x"])(
    "does not let a subtitle or note open a block with %s",
    (text) => {
      const markdown = one({ personalNote: text }, { subtitle: text, includePersonalNotes: true });
      const [, subtitle] = markdown.split("\n\n");
      expect(subtitle).toMatch(/^(?:\\|\d+\\)/);
      expect(markdown).toMatch(/\n {2}> (?:\\|\d+\\)/);
    },
  );

  it("keeps a list name on one line and its number signs visible", () => {
    const { markdown } = generateAwesomeReadme([repo("a/b", { collections: ["C #\n## Injected"] })], {
      groupBy: "list",
    });
    expect(markdown).toContain("\n## C \\# \\## Injected\n");
    expect(markdown.match(/^## /gm)).toHaveLength(2);
  });

  it("drops characters that reorder or hide text", () => {
    expect(one({ description: "a\u202eb\u200bc\u0000d\ufeff" })).toContain(" - abc d.\n");
  });

  it("drops half of a surrogate pair, which has no UTF-8 form", () => {
    const markdown = one({ description: "a\ud83d b" });
    expect(markdown).toContain(" - a b.\n");
    expect(Buffer.from(markdown).toString()).toBe(markdown);
  });

  it("shortens long text without cutting through a character", () => {
    const markdown = one({ description: "🚀".repeat(500) }, { title: "t".repeat(500) });
    expect(markdown).toContain(`- [a/b](https://github.com/a/b) - ${"🚀".repeat(239)}…\n`);
    expect(markdown).toContain(`# ${"t".repeat(119)}…\n`);
  });

  it("survives fields of the wrong type", () => {
    const wrong = {
      fullName: "a/b",
      description: 5,
      language: {},
      topics: "cli",
      license: [],
      pushedAt: 7,
      collections: [null, 3, "ok"],
      personalNote: {},
    } as unknown as AwesomeReadmeRepo;
    for (const groupBy of ["topic", "language", "list", "flat"] as const) {
      expect(() => render([wrong], { groupBy, includePersonalNotes: true })).not.toThrow();
    }
    expect(render([wrong], { groupBy: "list" })).toContain("## ok\n");
  });
});

describe("credentials", () => {
  const SECRETS: Array<[string, string]> = [
    ["a GitHub token", GH_TOKEN],
    ["a fine-grained GitHub token", fake("github", "_pat_", RUN)],
    ["an OpenAI key", fake("sk", "-proj-", RUN)],
    ["an Anthropic key", fake("sk", "-ant-api03-", RUN)],
    ["a Google key", fake("AI", "za", RUN)],
    ["an AWS key id", fake("AK", "IA", "ABCD1234EFGH5678")],
    ["a Slack token", fake("xo", "xb-", "1234567890-abcdefghij")],
    ["a Stripe key", fake("sk", "_live_", RUN)],
    ["an npm token", fake("np", "m_", RUN)],
    ["a JSON Web Token", fake("ey", "JhbGciOiJI.", RUN, ".", RUN)],
    ["a Slack webhook", fake("hooks.slack", ".com/services/", "T000/B000/abcdef")],
    ["a private key", fake("-----BEGIN RSA ", "PRIVATE KEY-----\n", RUN, "\n-----END RSA PRIVATE KEY-----")],
    ["a long opaque value", "0f1e2d3c4b5a69788796a5b4c3d2e1f0"],
  ];

  it.each(SECRETS)("masks %s in every text it writes", (_name, secret) => {
    const text = `before ${secret} after`;
    const result = generateAwesomeReadme([repo("a/b", { description: text, personalNote: text })], {
      title: text,
      subtitle: text,
      includePersonalNotes: true,
    });
    const visible = result.markdown.replaceAll("\\", "");
    expect(visible).not.toContain(secret.split("\n")[1] ?? secret);
    expect(visible.split(SECRET_PLACEHOLDER)).toHaveLength(5);
    expect(result.maskedSecretCount).toBe(4);
  });

  it.each([
    ["password=hunter2", "hunter2"],
    ["api_key: 'abc def'", "abc def"],
    ["密碼：開門芝麻開門", "開門芝麻"],
    ["https://user:pa55@host.example/", "pa55"],
    ["Authorization: Bearer abcdef123456789", "abcdef123456789"],
  ])("masks the value in %s", (description, value) => {
    const result = generateAwesomeReadme([repo("a/b", { description })]);
    expect(result.markdown).not.toContain(value);
    expect(result.maskedSecretCount).toBeGreaterThan(0);
  });

  it.each(["\u200b", "\u200d", "\u2060", "\u00ad", "\ufeff"])(
    "masks a token split by an invisible character",
    (gap) => {
      const split = GH_TOKEN.slice(0, 12) + gap + GH_TOKEN.slice(12);
      const result = generateAwesomeReadme([repo("a/b", { description: split })]);
      expect(result.markdown).not.toContain(GH_TOKEN.slice(12));
      expect(result.maskedSecretCount).toBe(1);
    },
  );

  it("masks a token before it shortens the text", () => {
    for (const words of [110, 118, 200]) {
      const description = `${"x ".repeat(words)}${GH_TOKEN}`;
      expect(one({ description })).not.toMatch(/ghp|a1B2/);
    }
  });

  it("drops a topic, list, language or license that holds a credential", () => {
    const repos = ["a/a", "b/b"].map((name) =>
      repo(name, { topics: [GH_TOKEN], collections: [GH_TOKEN], language: GH_TOKEN, license: GH_TOKEN }),
    );
    for (const groupBy of ["topic", "language", "list"] as const) {
      const result = generateAwesomeReadme(repos, { groupBy });
      expect(result.sections).toEqual([{ label: "Other", anchor: "other", count: 2 }]);
      expect(result.markdown).not.toMatch(/a1B2|redacted/);
      expect(result.maskedSecretCount).toBeGreaterThan(0);
    }
  });

  it("counts a credential once when its repository is in several lists", () => {
    const repos = [repo("a/b", { collections: ["x", "y"], description: GH_TOKEN })];
    expect(generateAwesomeReadme(repos, { groupBy: "list" }).maskedSecretCount).toBe(1);
  });

  it("does not report a credential that the shortening cut off", () => {
    const description = `${"x ".repeat(200)}${GH_TOKEN}`;
    expect(generateAwesomeReadme([repo("a/b", { description })]).maskedSecretCount).toBe(0);
  });

  it("does not report a note it leaves out, or a placeholder that was already there", () => {
    const repos = [repo("a/b", { personalNote: GH_TOKEN, description: `was ${SECRET_PLACEHOLDER}` })];
    expect(generateAwesomeReadme(repos).maskedSecretCount).toBe(0);
  });

  it("leaves ordinary text alone", () => {
    const description = "A high-performance, general-purpose task-runner for sk-learn pipelines";
    const result = generateAwesomeReadme([repo("a/b", { description })]);
    expect(result.markdown).toContain(` - ${description}.`);
    expect(result.maskedSecretCount).toBe(0);
  });

  it("only skips the redaction rules for text they would not change", () => {
    for (const [, secret] of SECRETS) {
      expect(mayContainSecret(`x ${secret} y`)).toBe(true);
      expect(redactForPublic(`x ${secret} y`)).toContain(SECRET_PLACEHOLDER);
    }
    for (const text of ["pwd＝abcd", "token：abcd", "secret=abcd", "basic abcdefghijk1"]) {
      expect(mayContainSecret(text)).toBe(true);
    }
    expect(mayContainSecret("A small tool for the terminal")).toBe(false);
  });
});

describe("adversarial input", () => {
  /** A small seeded generator, so that a failure can be repeated. */
  function random(seed: number): () => number {
    let state = seed;
    return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  }
  const PIECES = [
    "`", "``", "\\", "[", "](", ")", "<", ">", "*", "_", "|", "#", "\n", " ", "&amp;", "$", "~",
    "https://e.x", "HTTP://", "www.e.x", "me@e.x", "mailto:", "-", "1.", "word", "資料", "🚀", "\u200d",
    ".", ",", "javascript:alert(1)", "<img src=x onerror=1>", GH_TOKEN,
  ];

  it("keeps structure and links intact for 2,000 random texts", () => {
    const next = random(20_261_224);
    const text = () =>
      Array.from({ length: 1 + Math.floor(next() * 8) }, () => PIECES[Math.floor(next() * PIECES.length)]).join("");
    for (let i = 0; i < 2000; i++) {
      const input = { description: text(), personalNote: text(), collections: [text()] };
      const { markdown, sections } = generateAwesomeReadme([repo("a/b", input)], {
        title: text(),
        subtitle: text(),
        groupBy: "list",
        includePersonalNotes: true,
      });
      const context = JSON.stringify(input);
      expect(markdown, context).not.toContain("a1B2");
      // Backslash escapes, then code spans: what is left is markup or plain text.
      const plain = markdown.replace(/\\[!-/:-@[-`{-~]/g, " ").replace(/`[^`\n]+`/g, "");
      expect(plain, context).not.toMatch(/[`<|$~*]|www\.|\w@\w/);
      expect(plain.replace("](https://github.com/a/b)", ""), context).not.toMatch(/(?:https?|ftp):\/\//i);
      expect(plain.match(/\]\(/g)!.length, context).toBe(sections[0]!.anchor ? 2 : 1);
      expect(markdown.match(/^#{1,6} /gm), context).toEqual(["# ", "## ", "## "]);
    }
  });

  it("stays fast on hostile text", () => {
    const started = performance.now();
    for (const unit of ["a", "a.", "sk-", "www.", "://", "a@", "@a.", "eyJ", "`", "_", "-----BEGIN PRIVATE KEY-----"]) {
      one({ description: unit.repeat(20_000 / unit.length) });
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("performance", () => {
  const DESCRIPTIONS = [
    "A fast and small tool that does one thing and does it well for people who like terminals",
    "A reasonably long description of what this project does, with a link to https://docs.example/guide and more",
    "High-performance general-purpose toolkit for distributed systems and machine learning",
    "快速的開源工具，適合終端機使用者",
  ];
  const LARGE = Array.from({ length: 5000 }, (_, i) =>
    repo(`owner${i % 700}/repository-${i}`, {
      description: `${DESCRIPTIONS[i % 4]} ${i}`,
      language: ["Rust", "TypeScript", "Go", "Python"][i % 4],
      topics: [`topic-${i % 50}`, `area-${i % 90}`, "cli", `rare-${i}`],
      stars: (i * 7919) % 90_000,
      license: "MIT",
      pushedAt: new Date(1.7e12 + i * 1e6).toISOString(),
      collections: [`List ${i % 30}`, `Area ${i % 7}`],
    }),
  );

  it.each(["topic", "language", "list", "flat"] as const)(
    "builds 5,000 repositories by %s in under 250 ms",
    (groupBy) => {
      // One undisturbed run is enough: the budget is about this code, not about a busy machine.
      let best = Infinity;
      for (let run = 0; run < 20 && best >= 250; run++) {
        const started = performance.now();
        expect(generateAwesomeReadme(LARGE, { groupBy }).repoCount).toBe(5000);
        best = Math.min(best, performance.now() - started);
      }
      expect(best).toBeLessThan(250);
    },
  );
});
