import { describe, expect, it } from "vitest";
import {
  buildContributionIssueQuery,
  buildContributionRadar,
  buildContributionRepoQuery,
  CONTRIBUTION_RADAR_MAX_IMPORT_BYTES,
  CONTRIBUTION_RADAR_MAX_ISSUES,
  getContributionRadarCopy,
  normalizeContributionTopic,
  parseContributionIssues,
  parseContributionIssueUrl,
  renderContributionRadarSummary,
  selectContributionRepos,
  SUPPORTED_LOCALES,
  type ContributionFilters,
  type ContributionRepo,
} from "../src/index.ts";

const NOW = "2026-06-30T12:00:00.000Z";
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();
// Put together here, so that no scanner takes the test for a leak.
const TOKEN = ["gh", "p_", "Ab3".repeat(12)].join("");

/** An issue as the GitHub search returns it. */
function issue(repo: string, number: number, patch: Record<string, unknown> = {}) {
  return {
    html_url: `https://github.com/${repo}/issues/${number}`,
    url: `https://api.github.com/repos/${repo}/issues/${number}`,
    title: `Issue ${number}`,
    labels: [{ name: "good first issue" }],
    user: { login: "octocat" },
    comments: 2,
    state: "open",
    locked: false,
    assignees: [],
    created_at: daysAgo(40),
    updated_at: daysAgo(3),
    ...patch,
  };
}
const label = (...names: string[]) => ({ labels: names.map((name) => ({ name })) });
const build = (issues: unknown[], filters: ContributionFilters = {}, repos: ContributionRepo[] = []) =>
  buildContributionRadar(issues, { now: NOW, filters, repos });
const numbers = (issues: unknown[], filters?: ContributionFilters, repos?: ContributionRepo[]) =>
  build(issues, filters, repos).items.map((item) => item.number);
const only = (patch: Record<string, unknown>, repos?: ContributionRepo[]) =>
  build([issue("acme/tool", 1, patch)], {}, repos).items[0]!;

describe("links", () => {
  it("accepts an exact issue link only", () => {
    expect(parseContributionIssueUrl(" https://github.com/acme/my.tool-kit/issues/42 ")).toEqual({
      url: "https://github.com/acme/my.tool-kit/issues/42",
      fullName: "acme/my.tool-kit",
      number: 42,
    });
  });

  it.each([
    "http://github.com/acme/tool/issues/1",
    "https://github.com.evil.dev/acme/tool/issues/1",
    "https://evil.dev/https://github.com/acme/tool/issues/1",
    "https://user:pass@github.com/acme/tool/issues/1",
    "https://github.com:8443/acme/tool/issues/1",
    "https://www.github.com/acme/tool/issues/1",
    "https://github.com/acme/tool/pull/1",
    "https://github.com/acme/tool/issues/0",
    "https://github.com/acme/tool/issues/1/../../x",
    "https://github.com/acme/tool/issues/1?x=1",
    "https://github.com/acme/tool/issues/1#x",
    "https://github.com/acme/tool/issues/1\n.evil.dev",
    "https://github.com/acme/../issues/1",
    "https://github.com/acme/tool/issues/12345678901",
    "javascript:alert(1)",
    `https://github.com/acme/${TOKEN}/issues/1`,
    "",
    null,
    7,
    {},
  ])("rejects %j", (raw) => {
    expect(parseContributionIssueUrl(raw)).toBeNull();
    expect(build([issue("acme/tool", 1, { html_url: raw, url: raw })])).toMatchObject({
      items: [],
      skipped: { invalid: 1 },
    });
  });
});

describe("reading issues", () => {
  it("keeps what a card needs", () => {
    const report = build(
      [issue("Acme/Tool", 7, { title: "  Fix the\n docs ", ...label("Good First Issue", "docs") })],
      {},
      [{ fullName: "acme/tool", language: "Rust", starred: true }],
    );
    expect(report).toEqual({
      asOf: NOW,
      items: [
        {
          url: "https://github.com/Acme/Tool/issues/7",
          fullName: "Acme/Tool",
          number: 7,
          title: "Fix the docs",
          labels: ["Good First Issue", "docs"],
          language: "Rust",
          comments: 2,
          createdAt: daysAgo(40),
          updatedAt: daysAgo(3),
          author: "octocat",
          starred: true,
          taken: false,
          level: "starter",
          score: 86,
          reasons: ["goodFirst", "docs", "fresh", "fewComments", "starred"],
        },
      ],
      matchedCount: 1,
      repoCount: 1,
      totalCount: 1,
      languages: [{ language: "Rust", count: 1 }],
      skipped: { invalid: 0, duplicate: 0, closed: 0, unlabelled: 0 },
      truncated: false,
    });
  });

  it("reads the output of the GitHub CLI", () => {
    const [searched, listed] = build([
      {
        url: "https://github.com/acme/tool/issues/1",
        title: "From gh search",
        labels: [{ name: "help wanted" }],
        commentsCount: 9,
        createdAt: daysAgo(9),
        updatedAt: daysAgo(8),
        author: { login: "ada", type: "User" },
        state: "OPEN",
      },
      {
        url: "https://github.com/acme/tool/issues/2",
        title: "From gh issue list",
        labels: ["help wanted"],
        comments: [{ body: "a" }, { body: "b" }],
        createdAt: daysAgo(9),
        author: "bob",
      },
    ]).items.sort((a, b) => a.number - b.number);
    expect(searched).toMatchObject({ comments: 9, author: "ada", updatedAt: daysAgo(8) });
    // Without an update, the issue is as old as itself.
    expect(listed).toMatchObject({ comments: 2, author: "bob", updatedAt: daysAgo(9) });
  });

  it("counts what it cannot use, and never throws", () => {
    const report = build([
      null,
      undefined,
      NaN,
      "text",
      [],
      {},
      issue("acme/tool", 1, { title: " \u200b " }),
      issue("acme/tool", 2, { title: 5 }),
      issue("acme/tool", 3, { pull_request: { url: "x" } }),
      issue("acme/tool", 4, { state: "closed" }),
      issue("acme/tool", 5, { locked: true }),
      issue("acme/old", 6),
      issue("acme/tool", 7, { labels: [] }),
      issue("acme/tool", 8, { labels: "good first issue" }),
      issue("acme/tool", 9, label("bug")),
      issue("acme/tool", 10),
      issue("ACME/tool", 10),
    ], {}, [{ fullName: "acme/old", archived: true }]);
    expect(report.skipped).toEqual({ invalid: 9, duplicate: 1, closed: 3, unlabelled: 3 });
    expect(report.items.map((item) => item.number)).toEqual([10]);
    expect(buildContributionRadar(null as never).items).toEqual([]);
    expect(buildContributionRadar({ length: 3 } as never).totalCount).toBe(0);
  });

  it("treats impossible numbers, dates and names as unknown", () => {
    for (const comments of [NaN, Infinity, -1, "3", null, undefined, {}]) {
      expect(only({ comments }).comments).toBeNull();
    }
    for (const date of ["", "soon", "2026-99-99", 1_700_000_000, null, daysAgo(-30)]) {
      expect(only({ created_at: date, updated_at: date })).toMatchObject({ createdAt: null, updatedAt: null });
    }
    for (const login of ["a b", "<b>", "-x", "x".repeat(60), TOKEN, 5, null]) {
      expect(only({ user: { login } }).author).toBe("");
    }
    expect(only({ user: { login: "dependabot[bot]" } }).author).toBe("dependabot[bot]");
    // A clock that is a little behind is no mistake.
    expect(only({ updated_at: daysAgo(-0.5) }).reasons).toContain("fresh");
  });

  it("keeps the newer copy of an issue, whatever the order", () => {
    const copies = [
      issue("acme/tool", 1, { title: "Old", updated_at: daysAgo(9) }),
      issue("acme/tool", 1, { title: "New", updated_at: daysAgo(1) }),
      issue("acme/tool", 1, { title: "Tie", updated_at: daysAgo(1) }),
    ];
    const titles = [copies, [...copies].reverse(), [copies[1], copies[0], copies[2]]].map(
      (list) => build(list).items.map((item) => item.title).join(),
    );
    expect(new Set(titles)).toEqual(new Set(["Tie"]));
  });

  it("removes credentials and hidden characters", () => {
    const item = only({
      title: `Rotate ${TOKEN} \u202Enow\u200b ${TOKEN.slice(0, 9)}\u200b${TOKEN.slice(9)}`,
      ...label("good first issue", `key ${TOKEN}`),
    });
    expect(item.title).toBe("Rotate [redacted-secret] now [redacted-secret]");
    expect(JSON.stringify(item)).not.toContain(TOKEN.slice(4, 24));
    const long = only({ title: `${"a ".repeat(98)}🚀🚀🚀 ${"b ".repeat(2_000)}` }).title;
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).toMatch(/…$/);
    // No half of an emoji is left.
    expect(encodeURIComponent(long)).toContain("%F0%9F%9A%80");
  });
});

describe("ranking", () => {
  it.each([
    "good first issue",
    "good-first-issue",
    ":seedling: Good First Bug",
    "E-easy",
    "difficulty: easy",
    "beginner friendly",
    "first-timers-only",
    "low-hanging fruit",
    "新手友善",
    "입문",
  ])("knows that %j is for newcomers", (name) => {
    expect(only(label(name))).toMatchObject({ level: "starter", labels: [name] });
  });

  it.each(["help wanted", "Help-Wanted!", "contributions welcome", "up-for-grabs", "PRs welcome"])(
    "knows that %j asks for help",
    (name) => expect(only(label(name))).toMatchObject({ level: "moderate", reasons: expect.arrayContaining(["helpWanted"]) }),
  );

  it.each(["hardware", "bug", "easygoing-ui", "starter kit", "unassigned"])("reads nothing into %j", (name) => {
    expect(only(label("help wanted", name)).reasons).toEqual(["helpWanted", "fresh", "fewComments"]);
  });

  it("puts newcomer issues first, then the fresh and quiet ones", () => {
    const issues = [
      issue("a/hard", 1, label("good first issue", "E-hard")),
      issue("b/help", 2, label("help wanted")),
      issue("c/stale", 3, { updated_at: daysAgo(500) }),
      issue("d/taken", 4, { assignees: [{ login: "x" }] }),
      issue("e/busy", 5, { comments: 90 }),
      issue("f/best", 6, label("good first issue", "help wanted", "documentation", "E-mentor")),
      issue("g/good", 7),
    ];
    expect(numbers(issues).slice(0, 2)).toEqual([6, 7]);
    const byNumber = Object.fromEntries(build(issues).items.map((item) => [item.number, item]));
    expect(byNumber[1]).toMatchObject({ level: "advanced", reasons: expect.arrayContaining(["hard"]) });
    expect(byNumber[3]!.reasons).toContain("stale");
    expect(byNumber[4]).toMatchObject({ taken: true, reasons: expect.arrayContaining(["taken"]) });
    expect(byNumber[5]).toMatchObject({ level: "advanced", reasons: expect.arrayContaining(["busy"]) });
    expect(byNumber[6]!.reasons).toEqual(expect.arrayContaining(["docs", "mentored"]));
    for (const { score } of Object.values(byNumber)) {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(100);
    }
  });

  it("gives the same report for every order", () => {
    const issues = Array.from({ length: 60 }, (_, i) =>
      issue(`o${i % 7}/r`, i + 1, { comments: i % 5, updated_at: daysAgo(i % 11), ...label(i % 3 ? "good first issue" : "help wanted") }),
    );
    const first = build(issues);
    expect(build([...issues].reverse())).toEqual(first);
    expect(build([...issues.slice(31), ...issues.slice(0, 31)])).toEqual(first);
  });

  it("does not let one repository fill the start of the list", () => {
    const issues = [
      ...Array.from({ length: 5 }, (_, i) => issue("big/repo", i + 1)),
      issue("small/repo", 9, { updated_at: daysAgo(200) }),
    ];
    // Nothing is left out: the rest of the big one follows.
    expect(numbers(issues)).toEqual([1, 2, 3, 9, 4, 5]);
  });

  it("uses the newest date when no moment is given", () => {
    const issues = [issue("a/a", 1, { updated_at: daysAgo(400) }), issue("b/b", 2, { updated_at: daysAgo(0) })];
    for (const now of [undefined, NaN, "never", new Date(NaN)]) {
      const report = buildContributionRadar(issues, { now });
      expect(report.asOf).toBe(NOW);
      expect(report.items[1]!.reasons).toContain("stale");
    }
    expect(buildContributionRadar([issue("a/a", 1, { created_at: "", updated_at: "" })])).toMatchObject({
      asOf: null,
      matchedCount: 1,
    });
  });
});

describe("filters", () => {
  const repos: ContributionRepo[] = [
    { fullName: "me/rust", language: "Rust", starred: true },
    { fullName: "me/go", language: "Go", starred: true },
    { fullName: "you/rust", language: "Rust" },
  ];
  const issues = [
    issue("me/rust", 1),
    issue("me/go", 2, { ...label("help wanted"), updated_at: daysAgo(60) }),
    issue("you/rust", 3, { ...label("good first issue", "docs"), assignee: { login: "x" } }),
    issue("you/none", 4, { created_at: null, updated_at: null }),
  ];
  it.each<[ContributionFilters, number[]]>([
    [{}, [1, 2, 3, 4]],
    [{ label: "goodFirst" }, [1, 3, 4]],
    [{ label: "helpWanted" }, [2]],
    [{ label: "docs" }, [3]],
    [{ language: " rust " }, [1, 3]],
    [{ language: "COBOL" }, []],
    [{ updatedWithinDays: 30 }, [1, 3]],
    [{ updatedWithinDays: 90 }, [1, 2, 3]],
    [{ updatedWithinDays: NaN }, [1, 2, 3, 4]],
    [{ updatedWithinDays: null, language: null }, [1, 2, 3, 4]],
    [{ starredOnly: true }, [1, 2]],
    [{ availableOnly: true }, [1, 2, 4]],
    [{ starredOnly: true, language: "Go", label: "goodFirst" }, []],
  ])("applies %j", (filters, expected) => {
    expect(numbers(issues, filters, repos).sort()).toEqual(expected);
  });

  it("counts everything but shows a bounded list", () => {
    const many = Array.from({ length: 300 }, (_, i) => issue(`o${i % 20}/r`, i + 1));
    const sizes = [undefined, 5, 0, -3, NaN, 1e9].map(
      (limit) => buildContributionRadar(many, { now: NOW, limit }).items.length,
    );
    expect(sizes).toEqual([30, 5, 1, 1, 30, 200]);
    expect(buildContributionRadar(many, { now: NOW, limit: 5 })).toMatchObject({
      matchedCount: 300,
      repoCount: 20,
      totalCount: 300,
    });
    expect(build(issues, { starredOnly: true }, repos).languages).toEqual([
      { language: "Rust", count: 2 },
      { language: "Go", count: 1 },
    ]);
  });
});

describe("size", () => {
  it("reads 5,000 issues in about 250 ms and stops there", () => {
    const issues = Array.from({ length: CONTRIBUTION_RADAR_MAX_ISSUES + 1 }, (_, i) =>
      issue(`owner-${i % 400}/project_${i % 900}`, i + 1, {
        title: `Crash in src/module_${i}/handler.ts when token: value${i} is missing (see #${i})`,
        comments: i % 60,
        updated_at: daysAgo(i % 700),
        ...label("good first issue", `area/module-${i % 300}`, "priority: high"),
      }),
    );
    build(issues);
    // The fastest of some runs, so that a busy machine does not fail the build.
    let best = Infinity;
    for (let run = 0; run < 15 && best >= 250; run += 1) {
      const start = performance.now();
      build(issues, { label: "goodFirst" });
      best = Math.min(best, performance.now() - start);
    }
    const report = build(issues);
    expect(report).toMatchObject({ totalCount: CONTRIBUTION_RADAR_MAX_ISSUES, truncated: true });
    expect(best).toBeLessThan(250);
  });
});

describe("searches", () => {
  it("asks for open, public issues of valid repositories", () => {
    const query = buildContributionIssueQuery(["acme/tool", " acme/tool ", "x/y repo:evil/z", "a/..", 'b/"c', "o.o/x"])!;
    expect(query).toMatch(/^is:issue state:open is:public archived:false label:"good first issue",/);
    expect(query).toContain('"help wanted"');
    expect(query.match(/repo:\S+/g)).toEqual(["repo:acme/tool"]);
    expect(buildContributionIssueQuery(["nope", ""])).toBeNull();
  });

  it("quotes a language and cleans a topic", () => {
    const base = "good-first-issues:>0 stars:>=50 is:public archived:false";
    expect(buildContributionRepoQuery({})).toBe(base);
    expect(buildContributionRepoQuery({ language: "Jupyter Notebook", topic: "#Machine Learning" })).toBe(
      `${base} language:"Jupyter Notebook" topic:machine-learning`,
    );
    expect(buildContributionRepoQuery({ language: 'C++" user:evil "', topic: "x user:evil" })).toBe(
      `${base} language:"C++ user:evil" topic:x-userevil`,
    );
    expect(normalizeContributionTopic("  --  ")).toBe("");
  });

  it("selects active repositories of the chosen language and topic", () => {
    const repos: ContributionRepo[] = [
      { fullName: "a/old", language: "Rust", topics: ["cli"], pushedAt: daysAgo(90) },
      { fullName: "b/new", language: "rust", topics: ["CLI", "x"], pushedAt: daysAgo(1) },
      { fullName: "c/unknown", language: null, topics: null, pushedAt: "?" },
      { fullName: "d/archived", language: "Rust", topics: ["cli"], archived: true },
      { fullName: "e/quiet", language: "Rust", topics: ["cli"], openIssues: 0 },
      { fullName: "broken", language: "Rust", topics: ["cli"] },
    ];
    const names = (scope?: Parameters<typeof selectContributionRepos>[1]) =>
      selectContributionRepos(repos, scope).map((repo) => repo.fullName);
    expect(names()).toEqual(["b/new", "a/old", "c/unknown"]);
    expect(names({ language: "Rust" })).toEqual(["b/new", "a/old"]);
    expect(names({ topic: "#cli" })).toEqual(["b/new", "a/old"]);
    expect(names({ language: "Go" })).toEqual([]);
  });
});

describe("importing", () => {
  it("finds the issues in a list or a response", () => {
    const list = [issue("acme/tool", 1)];
    for (const value of [list, { items: list }, { issues: list }]) {
      expect(parseContributionIssues(`\uFEFF ${JSON.stringify(value)}`)).toEqual({ issues: list });
    }
  });

  it.each([
    ["", "empty"],
    ["  \n", "empty"],
    [undefined, "empty"],
    ["{", "invalidJson"],
    ["[]", "noIssues"],
    ["{}", "noIssues"],
    ["null", "noIssues"],
    ['{"items":5}', "noIssues"],
    [" ".repeat(3) + "1".repeat(CONTRIBUTION_RADAR_MAX_IMPORT_BYTES + 1), "tooLarge"],
  ])("explains a problem (%#)", (raw, error) => {
    expect(parseContributionIssues(raw)).toEqual({ issues: [], error });
  });
});

describe("summary", () => {
  const report = build(
    [
      issue("acme/my_tool", 12, {
        title: "Fix [link](javascript:alert(1)) <img> `x` | *y*",
        ...label("good first issue", "a_b"),
      }),
      issue("acme/other", 3, { ...label("help wanted"), comments: 1234, updated_at: null, created_at: null }),
    ],
    {},
    [{ fullName: "acme/my_tool", language: "C#", starred: true }],
  );

  it("writes Markdown that shows the title as text", () => {
    expect(renderContributionRadarSummary(report, { locale: "en" })).toBe(
      [
        "# Contribution Radar",
        "",
        "As of 2026-06-30",
        "",
        "Issues: 2 · Projects: 2",
        "",
        "1. [Fix \\[link\\](javascript:alert(1)) \\<img\\> \\`x\\` \\| \\*y\\*](https://github.com/acme/my_tool/issues/12)",
        "   - acme/my\\_tool\\#12 · Good start · C\\# · Comments: 2 · Updated 2026-06-27",
        "   - Labels: good first issue, a\\_b",
        "2. [Issue 3](https://github.com/acme/other/issues/3)",
        "   - acme/other\\#3 · Challenging · Comments: 1,234",
        "   - Labels: help wanted",
        "",
        "_Sorted by Asterism from public labels and activity. Ask in the issue whether help is still wanted before you start._",
        "",
      ].join("\n"),
    );
  });

  it("writes plain text, and says how many are left", () => {
    const text = renderContributionRadarSummary(report, { locale: "en", format: "text", maxItems: 1 });
    expect(text).toContain("1. Fix [link](javascript:alert(1)) <img> `x` | *y*\n   https://github.com/acme/my_tool/issues/12\n");
    expect(text).toContain("\nMore issues: 1\n");
    expect(text).not.toContain("acme/other");
  });

  it("names neither authors nor stars, and cleans a report from elsewhere", () => {
    const [item] = report.items;
    const forged = {
      ...report,
      items: [{ ...item!, title: `key ${TOKEN}` }, { ...item!, url: "https://evil.dev/x", title: "Evil" }],
    };
    for (const format of ["markdown", "text"] as const) {
      const text = renderContributionRadarSummary(forged, { locale: "en", format });
      expect(text).not.toMatch(/octocat|stars|evil/i);
      expect(text).not.toContain(TOKEN);
    }
  });

  it("speaks five languages and falls back to English", () => {
    const texts = SUPPORTED_LOCALES.map((locale) => renderContributionRadarSummary(report, { locale }));
    expect(new Set(texts).size).toBe(5);
    texts.forEach((text, i) => {
      expect(text).toContain(`# ${getContributionRadarCopy(SUPPORTED_LOCALES[i]).title}`);
      expect(text).toContain("https://github.com/acme/my_tool/issues/12");
    });
    for (const locale of [undefined, "fr", ""]) {
      expect(renderContributionRadarSummary(report, { locale })).toBe(texts[SUPPORTED_LOCALES.indexOf("en")]);
    }
    expect(renderContributionRadarSummary(build([]), { locale: "ko" })).toContain("조건에 맞는 이슈가 없습니다.");
  });
});
