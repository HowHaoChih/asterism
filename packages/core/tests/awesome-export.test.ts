import { describe, expect, it } from "vitest";
import {
  AWESOME_SNIPPET_END,
  AWESOME_SNIPPET_START,
  createGithubSlugger,
  formatAwesomeMarkdown,
  githubHeadingSlug,
  type AwesomeExportItem,
  type AwesomeExportOptions,
} from "../src/awesomeExport.ts";

function item(fullName: string, overrides: Partial<AwesomeExportItem> = {}): AwesomeExportItem {
  return { fullName, url: `https://github.com/${fullName}`, ...overrides };
}

const render = (items: AwesomeExportItem[], opts?: AwesomeExportOptions) =>
  formatAwesomeMarkdown(items, opts).markdown;

const headings = (markdown: string) =>
  markdown.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3));

const order = (markdown: string) =>
  [...markdown.matchAll(/^- \[([^\]]+)\]\(https/gm)].map((match) => match[1]);

const withNote = (note: string) => render([item("a/b", { note })], { includeNotes: true });

describe("githubHeadingSlug", () => {
  it.each([
    ["Hello World", "hello-world"],
    ["C++", "c"],
    ["Node.js & Deno", "nodejs--deno"],
    ["🚀 Tools", "-tools"],
    ["資料庫 工具", "資料庫-工具"],
    ["한국어 도구", "한국어-도구"],
    ["snake_case-and-dash", "snake_case-and-dash"],
    ["Café (2024)!", "café-2024"],
    ["a  b", "a--b"],
    ["「引用」、句點。", "引用句點"],
    ["½ off", "-off"],
  ])("turns %s into %s", (text, slug) => {
    expect(githubHeadingSlug(text)).toBe(slug);
  });

  it("numbers repeated anchors, stepping over taken ones", () => {
    const slug = createGithubSlugger();
    expect(["C", "C++", "C#", "c-1", "C"].map(slug)).toEqual(["c", "c-1", "c-2", "c-1-1", "c-3"]);
  });
});

describe("document layout", () => {
  it("renders the whole document", () => {
    const result = formatAwesomeMarkdown(
      [
        item("z/last", { collections: ["My Stack"], description: "Fast tool" }),
        item("A/first", { collections: ["My Stack"], stars: 12345, license: "MIT", note: "love it" }),
        item("m/none", { description: "已經結束。" }),
      ],
      {
        title: "Awesome Me",
        description: "My picks.",
        includeStars: true,
        includeLicense: true,
        includeNotes: true,
      },
    );
    expect(result).toEqual({
      markdown: `# Awesome Me

My picks.

## Contents

- [My Stack](#my-stack)
- [Other](#other)

## My Stack

- [A/first](https://github.com/A/first) ★ 12.3k \`MIT\`
  > love it
- [z/last](https://github.com/z/last) - Fast tool.

## Other

- [m/none](https://github.com/m/none) - 已經結束。
`,
      repoCount: 3,
      sectionCount: 2,
      skippedCount: 0,
    });
  });

  it("leaves out stars, license and notes by default", () => {
    const markdown = render([item("a/b", { stars: 5, license: "MIT", note: "private" })]);
    expect(markdown).not.toMatch(/★|MIT|private/);
  });

  it("can omit the table of contents", () => {
    expect(headings(render([item("a/b")], { includeToc: false }))).toEqual(["Other"]);
  });

  it("renders an empty library", () => {
    expect(formatAwesomeMarkdown([])).toEqual({
      markdown: "# Awesome Stars\n",
      repoCount: 0,
      sectionCount: 0,
      skippedCount: 0,
    });
  });

  it("links every section to the anchor GitHub generates", () => {
    const markdown = render(
      ["C", "C++", "C#", "Contents", "Awesome Stars"].map((language, i) => item(`a/r${i}`, { language })),
      { groupBy: "language" },
    );
    const links = [...markdown.matchAll(/\]\(#(.+)\)$/gm)].map((match) => match[1]);
    expect(links).toEqual(["awesome-stars-1", "c", "c-1", "c-2", "contents-1"]);
    expect(headings(markdown)).toEqual(["Contents", "Awesome Stars", "C", "C#", "C++", "Contents"]);
  });

  it("does not link a section without an anchor", () => {
    expect(render([item("a/b", { collections: ["🚀"] })])).toContain("\n- 🚀\n");
  });

  it("localizes the fixed texts", () => {
    const markdown = render([item("a/b"), item("c/d", { stage: "using" })], {
      groupBy: "stage",
      labels: { contents: "目錄", stages: { using: "使用中" } },
    });
    expect(headings(markdown)).toEqual(["目錄", "使用中", "Inbox"]);
    expect(markdown).toContain("- [使用中](#使用中)");
  });
});

describe("grouping", () => {
  it("lists a repo in each of its collections but counts it once", () => {
    const result = formatAwesomeMarkdown([item("a/b", { collections: ["Y", "X", "x"] })]);
    expect(headings(result.markdown)).toEqual(["Contents", "X", "Y"]);
    expect(order(result.markdown)).toEqual(["a/b", "a/b"]);
    expect(result).toMatchObject({ repoCount: 1, sectionCount: 2 });
  });

  it("merges a collection named like the catch-all and keeps it last", () => {
    const markdown = render([
      item("a/b", { collections: ["other"] }),
      item("c/d"),
      item("e/f", { collections: ["Zoo"] }),
    ]);
    expect(headings(markdown)).toEqual(["Contents", "Zoo", "Other"]);
  });

  it("groups by language ignoring case", () => {
    const items = [item("a/a", { language: "rust" }), item("b/b", { language: "Rust" }), item("c/c")];
    expect(headings(render(items, { groupBy: "language" }))).toEqual(["Contents", "Rust", "Other"]);
    expect(render([...items].reverse(), { groupBy: "language" })).toBe(render(items, { groupBy: "language" }));
  });

  it("groups by the most shared topic, without generic or lone ones", () => {
    const markdown = render(
      [
        item("a/a", { topics: ["cli", "database", "hacktoberfest"] }),
        item("b/b", { topics: ["Database", "hacktoberfest"] }),
        item("c/c", { topics: ["unique", "hacktoberfest"] }),
      ],
      { groupBy: "topic" },
    );
    expect(headings(markdown)).toEqual(["Contents", "database", "Other"]);
    expect(order(markdown)).toEqual(["a/a", "b/b", "c/c"]);
  });

  it("orders stages by usefulness and treats an unknown one as inbox", () => {
    const markdown = render(
      [
        item("a/a", { stage: "nope" as never }),
        item("b/b", { stage: "reference" }),
        item("c/c", { stage: "using" }),
        item("d/d", { stage: "want-to-try" }),
      ],
      { groupBy: "stage", includeToc: false },
    );
    expect(headings(markdown)).toEqual(["Using", "Want to try", "Reference", "Inbox"]);
  });
});

describe("deterministic order", () => {
  const items = [
    item("b/B", { stars: 10, savedAt: "2026-01-01" }),
    item("a/z", { stars: 10, savedAt: "2026-01-01" }),
    item("A/y", { stars: 10, savedAt: "bad" }),
    item("c/c", { stars: 99, savedAt: "2025-01-01" }),
    item("d/d"),
  ];

  it.each([
    ["name", ["A/y", "a/z", "b/B", "c/c", "d/d"]],
    ["stars", ["c/c", "A/y", "a/z", "b/B", "d/d"]],
    ["recent", ["a/z", "b/B", "c/c", "A/y", "d/d"]],
  ] as const)("sorts by %s, then by lowercased name", (sort, expected) => {
    expect(order(render(items, { sort }))).toEqual(expected);
  });

  it.each(["collection", "language", "topic", "stage"] as const)(
    "gives the same bytes for any input order when grouped by %s",
    (groupBy) => {
      const many = Array.from({ length: 60 }, (_, i) =>
        item(`o${i % 7}/r${i}`, {
          stars: i % 4,
          language: ["Go", "go", "Rust"][i % 3],
          topics: ["x", "y", "z"].slice(i % 3),
          collections: [["Ab", "aB", "c"][i % 3]!],
          stage: (["using", "inbox"] as const)[i % 2],
        }),
      );
      const shuffled = many.map((_, i) => many[(i * 37) % 60]!);
      const opts = { groupBy, sort: "stars" } as const;
      expect(render(shuffled, opts)).toBe(render(many, opts));
    },
  );

  it("adds a single line for a new repo in a known section", () => {
    const before = render(items).split("\n");
    const after = render([item("b/a"), ...items]).split("\n");
    expect(after.filter((line) => !before.includes(line))).toHaveLength(1);
    expect(after).toHaveLength(before.length + 1);
  });

  it("does not change when only a hidden star count does", () => {
    expect(render([item("a/b", { stars: 1 })])).toBe(render([item("a/b", { stars: 2 })]));
  });
});

describe("invalid items", () => {
  it.each([
    "",
    "   ",
    "not a url",
    "javascript:alert(1)",
    "data:text/html,x",
    "ftp://github.com/a/b",
    "https://",
    "https://localhost/a",
    "https://user:pw@github.com/a/b",
    "https://github.com/a/b c",
    `https://github.com/a/b?access_token=${"x".repeat(12)}`,
  ])("skips the URL %j", (url) => {
    expect(formatAwesomeMarkdown([item("a/b", { url })])).toMatchObject({ repoCount: 0, skippedCount: 1 });
  });

  it("skips malformed items and duplicates", () => {
    const result = formatAwesomeMarkdown([
      item("a/b"),
      item("A/B"),
      item("nope"),
      item("a/b/c"),
      null as never,
      { fullName: "c/d" } as never,
    ]);
    expect(result).toMatchObject({ repoCount: 1, skippedCount: 5 });
  });

  it("prefers a valid duplicate over an earlier invalid one", () => {
    expect(formatAwesomeMarkdown([item("a/b", { url: "" }), item("a/b")]).repoCount).toBe(1);
  });

  it("keeps a repo whose long name merely looks opaque", () => {
    const name = "Organization1/AVeryLongRepositoryNameV22";
    expect(name).toHaveLength(40);
    expect(order(render([item(name), item("a/" + "abc123".repeat(8))]))).toHaveLength(2);
  });

  it("encodes characters that would end the link", () => {
    const markdown = render([item("a/b", { url: "https://example.com/x)(y" })]);
    expect(markdown).toContain("(https://example.com/x%29%28y)");
  });
});

describe("credential redaction", () => {
  // Assembled at runtime so that secret scanners do not flag this file.
  const body = "a1B2c3D4e5F6g7H8i9J0k1L2";
  it.each([
    ["GitHub", "ghp_" + body],
    ["GitHub fine-grained", "github_pat_" + body],
    ["Anthropic", "sk-ant-" + "api03-" + body],
    ["OpenAI project", "sk-" + "proj-" + body + "-" + body],
    ["OpenRouter", "sk-" + "or-v1-" + body],
    ["Google", "AIza" + body],
    ["AWS id", "AKIA" + "ABCDEFGH12345678"],
    ["AWS secret", "wJalrXUtnFEMI/K7MDENG/bPxRfiCY" + "a1B2c3D4e5"],
    ["Slack", "xoxb-" + "1234567890-abcdef"],
    ["GitLab", "glpat-" + body],
    ["npm", "npm_" + body],
    ["Hugging Face", "hf_" + body],
    ["Stripe", "sk_" + "live_" + body],
    ["JWT", "eyJ" + "hbGciOiJIUzI1NiJ9." + "eyJzdWIiOiIxIn0." + body],
    ["opaque", "0123456789abcdef".repeat(3)],
  ])("removes a %s token from every field", (_name, token) => {
    const text = `before ${token} after`;
    const markdown = render(
      [
        item("a/b", { note: text, description: text, license: token, collections: [text] }),
        item("c/d", { url: `https://example.com/x?k=${token}` }),
      ],
      { title: text, description: text, includeNotes: true, includeLicense: true },
    );
    for (let i = 0; i + 12 <= token.length; i += 6) {
      expect(markdown).not.toContain(token.slice(i, i + 12));
    }
    expect(markdown).toContain("before");
    expect(markdown).toContain("after");
  });

  it.each([
    "password: hunter2!",
    "DB_PASSWORD=hunter2!",
    '"api_key": "hunter2!"',
    "密碼：hunter2!",
    "postgres://admin:hunter2!@db.example.com/x",
  ])("removes the secret of %j", (note) => {
    const markdown = withNote(note);
    expect(markdown).toContain("redacted-secret");
    expect(markdown).not.toContain("hunter2");
  });

  it("removes a multi-line private key", () => {
    const note = `k -----BEGIN RSA PRIVATE KEY-----\nMIIabc\nxyz\n-----END RSA PRIVATE KEY----- ok`;
    expect(withNote(note)).toMatch(/> k .*redacted-secret.* ok\n/);
    expect(withNote(note)).not.toContain("MIIabc");
  });

  it("sees through invisible characters", () => {
    for (const hidden of ["\u200b", "\u200d", "\ufeff"]) {
      expect(withNote(`ghp_a1B2c3D4${hidden}e5F6g7H8i9J0`)).not.toMatch(/a1B2c3D4|e5F6g7H8/);
    }
  });

  it("redacts before shortening, so no partial token is left", () => {
    expect(withNote(`${"x ".repeat(190)}ghp_${body}`)).not.toContain("ghp_");
  });

  it("keeps ordinary prose intact", () => {
    const note = "Uses sk-learn-extension-toolkit; token based auth, see https://example.com/a_b/c.";
    expect(withNote(note)).toContain(`> ${note}`);
    expect(withNote("👩‍💻 friendly")).toContain("👩‍💻 friendly");
  });
});

describe("markdown safety", () => {
  it("keeps notes and descriptions on one escaped line", () => {
    const markdown = render(
      [item("a/b", { description: "x\n\n## Evil <img src=x> [l](u) `c` *b*", note: "# head\n- li" })],
      { includeNotes: true },
    );
    expect(markdown).toContain("- x ## Evil \\<img src=x\\> \\[l\\](u) \\`c\\` \\*b\\*.");
    expect(markdown).toContain("  > \\# head - li");
    expect(headings(markdown)).toEqual(["Contents", "Other"]);
  });

  it("keeps a trailing hash in a heading", () => {
    expect(headings(render([item("a/b", { collections: ["C #"] })]))).toContain("C \\#");
  });

  it("shortens long text on a character boundary", () => {
    const markdown = render([item("a/b", { description: "🦀".repeat(500) })]);
    expect(markdown).toContain(`${"🦀".repeat(239)}…\n`);
  });

  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1k"],
    [999_950, "999.9k"],
    [1_250_000, "1.2M"],
  ])("formats %d stars as %s", (stars, text) => {
    expect(render([item("a/b", { stars })], { includeStars: true })).toContain(`★ ${text}\n`);
  });

  it("ignores unusable stars and license", () => {
    const markdown = render(
      [item("a/b", { stars: NaN, license: "NOASSERTION" }), item("c/d", { stars: -1 })],
      { includeStars: true, includeLicense: true },
    );
    expect(markdown).not.toMatch(/★|NOASSERTION/);
  });
});

describe("profile snippet", () => {
  it("renders a compact block between the markers", () => {
    const markdown = render(
      [
        item("a/b", { language: "Go", stars: 1 }),
        item("c/d", { language: "Rust", stars: 9, description: "Nice" }),
      ],
      { profileSnippet: true, groupBy: "language" },
    );
    expect(markdown).toBe(`<!-- ASTERISM:START -->

### Featured toolbox

**Go**

- [a/b](https://github.com/a/b)

**Rust**

- [c/d](https://github.com/c/d) - Nice.

<!-- ASTERISM:END -->
`);
  });

  it("keeps the twelve most starred repos by default", () => {
    const items = Array.from({ length: 20 }, (_, i) => item(`o/r${i}`, { stars: i }));
    const result = formatAwesomeMarkdown(items, { profileSnippet: true });
    expect(result).toMatchObject({ repoCount: 12, sectionCount: 1, skippedCount: 0 });
    expect(order(result.markdown)[0]).toBe("o/r19");
    expect(result.markdown).not.toContain("**Other**");
    expect(formatAwesomeMarkdown(items, { profileSnippet: true, maxItems: 3 }).repoCount).toBe(3);
  });

  it("cannot be broken out of by repository text", () => {
    const text = `${AWESOME_SNIPPET_END} x ${AWESOME_SNIPPET_START}`;
    const markdown = render([item("a/b", { description: text, note: text, collections: [text] })], {
      profileSnippet: true,
      includeNotes: true,
      title: text,
    });
    expect(markdown.split(AWESOME_SNIPPET_START)).toHaveLength(2);
    expect(markdown.split(AWESOME_SNIPPET_END)).toHaveLength(2);
  });

  it("renders only the markers when there is nothing to show", () => {
    expect(render([], { profileSnippet: true })).toBe(
      `${AWESOME_SNIPPET_START}\n\n${AWESOME_SNIPPET_END}\n`,
    );
  });
});

describe("performance", () => {
  it("exports 5,000 repositories quickly", () => {
    const items = Array.from({ length: 5000 }, (_, i) =>
      item(`o${i}/r${i}`, {
        description: "A reasonably long description of what this project does ".repeat(3),
        note: "Some personal note about it ".repeat(5),
        topics: [`t${i % 50}`, `u${i % 90}`],
        stars: i,
      }),
    );
    const start = performance.now();
    const result = formatAwesomeMarkdown(items, { groupBy: "topic", includeNotes: true });
    expect(result.repoCount).toBe(5000);
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it("stays fast on hostile text", () => {
    const start = performance.now();
    for (const unit of ["a", "sk-", "token", "://", "eyJ", "-----BEGIN PRIVATE KEY-----", "_"]) {
      withNote(unit.repeat(20_000 / unit.length));
    }
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
