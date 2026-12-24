import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  compareTasteTwin,
  getTasteTwinCopy,
  parseTasteTwinLogin,
  parseTasteTwinStars,
  renderTasteTwinSummary,
  TASTE_TWIN_MAX_IMPORT_BYTES,
  TASTE_TWIN_MAX_IMPORT_REPOS,
  type TasteTwinInput,
  type TasteTwinRepoInput,
} from "../src/tasteTwin.ts";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
/** Assembled at runtime, so that no scanner takes the source for a leak. */
const TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

const repo = (
  fullName: string,
  topics: string[] = [],
  stars: number | null = 500,
  patch: Partial<TasteTwinRepoInput> = {},
): TasteTwinRepoInput => ({ fullName, topics, stars, ...patch });
const names = (items: ReadonlyArray<{ fullName: string }>) => items.map((item) => item.fullName);
const many = (count: number, make: (index: number) => TasteTwinRepoInput) =>
  Array.from({ length: count }, (_, index) => make(index));

/** Both like inference, the reader likes storage and the other one likes shaders. */
const INPUT: TasteTwinInput = {
  mine: [
    repo("acme/engine", ["inference", "gpu"], 30_000),
    repo("acme/runtime", ["inference"], 900),
    repo("acme/database", ["storage"], 9000),
    repo("acme/kv", ["storage"], 300),
  ],
  theirs: [
    repo("Acme/Engine", ["inference", "gpu"], 30_000),
    repo("acme/runtime", ["inference"], 900),
    repo("glow/shade", ["shaders"], 120),
    repo("glow/light", ["shaders"], 4000),
    repo("small/llm", ["inference"], 80),
  ],
};

describe("compareTasteTwin", () => {
  it("splits two lists into shared, only yours and only theirs, whatever the case", () => {
    const report = compareTasteTwin(INPUT);
    // The least known one says most about a shared taste.
    expect(names(report.shared)).toEqual(["acme/runtime", "acme/engine"]);
    expect(names(report.onlyMine)).toEqual(["acme/kv", "acme/database"]);
    expect(names(report.onlyTheirs)).toEqual(["small/llm", "glow/shade", "glow/light"]);
    expect(report).toMatchObject({
      mineCount: 4,
      theirsCount: 5,
      sharedCount: 2,
      onlyMineCount: 2,
      onlyTheirsCount: 3,
      smallSample: true,
    });
  });

  it("scores the cosine of the stars and of the topics", () => {
    const report = compareTasteTwin(INPUT);
    // 2 / sqrt(4 * 5)
    expect(report.starMatch).toBe(45);
    // (2 * 3 + 1 * 1) / sqrt((4 + 1 + 4) * (9 + 1 + 4))
    expect(report.topicMatch).toBe(62);
    expect(report.score).toBe(52);
    expect(report.level).toBe("close");
  });

  it("is symmetric and does not depend on the order of the lists", () => {
    const report = compareTasteTwin(INPUT);
    const swapped = compareTasteTwin({ mine: INPUT.theirs, theirs: INPUT.mine });
    expect([swapped.score, swapped.starMatch, swapped.topicMatch]).toEqual([
      report.score,
      report.starMatch,
      report.topicMatch,
    ]);
    const shuffled = compareTasteTwin({
      mine: [...INPUT.mine].reverse(),
      theirs: [...INPUT.theirs].reverse(),
    });
    expect(shuffled).toEqual(report);
  });

  it("keeps 100 for equal lists and 0 for nothing in common", () => {
    expect(compareTasteTwin({ mine: INPUT.mine, theirs: INPUT.mine })).toMatchObject({
      score: 100,
      starMatch: 100,
      topicMatch: 100,
      level: "twin",
    });
    expect(
      compareTasteTwin({ mine: [repo("a/a", ["cli"])], theirs: [repo("b/b", ["css"])] }),
    ).toMatchObject({ score: 0, starMatch: 0, topicMatch: 0, level: "distant" });
    const almost = many(2000, (i) => repo(`a/r${i}`, ["cli"]));
    expect(compareTasteTwin({ mine: almost, theirs: almost.slice(1) }).score).toBe(99);
    const one = compareTasteTwin({
      mine: [repo("x/one"), ...many(999, (i) => repo(`a/r${i}`))],
      theirs: [repo("x/one"), ...many(999, (i) => repo(`b/r${i}`))],
    });
    expect(one.score).toBe(1);
  });

  it("does not count missing topics as a difference, nor borrow them from the other side", () => {
    const theirs = INPUT.theirs.map(({ fullName }) => ({ fullName }));
    const report = compareTasteTwin({ mine: INPUT.mine, theirs });
    expect(report).toMatchObject({ topicMatch: null, starMatch: 45, score: 45 });
    expect(report.topics).toEqual({ shared: [], mostlyMine: [], mostlyTheirs: [] });
    // What the library knows about a shared project is still shown.
    expect(report.shared[0]).toMatchObject({ fullName: "acme/runtime", stars: 900, topics: ["inference"] });
    expect(new Set(report.explore.map((item) => item.reason))).toEqual(new Set(["gem"]));
  });

  it("tells shared topics from those of one side", () => {
    const { topics } = compareTasteTwin(INPUT);
    expect(topics.shared.map((t) => t.topic)).toEqual(["inference", "gpu"]);
    expect(topics.shared[0]).toEqual({
      topic: "inference",
      mine: 2,
      theirs: 3,
      mineShare: 0.5,
      theirsShare: 0.6,
    });
    expect(topics.mostlyMine.map((t) => t.topic)).toEqual(["storage"]);
    expect(topics.mostlyTheirs.map((t) => t.topic)).toEqual(["shaders"]);
  });

  it("suggests familiar projects first and new ground every third time", () => {
    const theirs = [
      ...many(4, (i) => repo(`fam${i}/x`, ["inference"], 100 + i)),
      ...many(4, (i) => repo(`new${i}/x`, ["shaders"], 100 + i)),
      repo("old/x", ["inference"], 100, { archived: true }),
      repo("acme/runtime", ["inference"], 900),
    ];
    const { explore } = compareTasteTwin({ mine: INPUT.mine, theirs }, { maxSuggestions: 6 });
    expect(explore.map((item) => item.reason)).toEqual([
      "familiar",
      "familiar",
      "newGround",
      "familiar",
      "familiar",
      "newGround",
    ]);
    expect(explore[0]!.because).toEqual(["inference"]);
    expect(explore[2]!.because).toEqual(["shaders"]);
    expect(names(explore)).not.toContain("old/x");
    expect(names(explore)).not.toContain("acme/runtime");
  });

  it("takes at most two suggestions from one owner", () => {
    const theirs = many(9, (i) => repo(`mono/r${i}`, ["inference"]));
    expect(compareTasteTwin({ mine: INPUT.mine, theirs }).explore).toHaveLength(2);
  });

  it("suggests the twin, like-minded curators and makers, but nobody already known", () => {
    const curators = [
      { login: "ada", repos: ["glow/shade", "GLOW/light", "small/llm", "else/where"] },
      { login: "bob", repos: ["glow/shade", "acme/engine"] },
      { login: "once", repos: ["glow/shade"] },
      { login: "twin", repos: names(INPUT.theirs) },
      { login: "me", repos: names(INPUT.theirs) },
      { login: "followed", repos: names(INPUT.theirs) },
      { login: "not a login", repos: names(INPUT.theirs) },
      null as never,
    ];
    const options = { twinLogin: "@Twin", myLogin: "Me", excludedLogins: ["Followed"], curators };
    const { follow } = compareTasteTwin(INPUT, options);
    expect(follow.map((item) => [item.kind, item.login, item.matches])).toEqual([
      ["twin", "Twin", 2],
      ["curator", "ada", 3],
      ["curator", "bob", 2],
      ["maker", "Acme", 2],
      ["maker", "glow", 2],
    ]);
    expect(follow[1]!.examples).toEqual(["small/llm", "glow/shade", "glow/light"]);
    const again = compareTasteTwin(INPUT, { ...options, excludedLogins: ["twin", "ada", "GLOW"] });
    expect(again.follow.map((item) => item.login)).toEqual(["followed", "bob", "Acme"]);
  });

  it("does not suggest a twin with a different taste", () => {
    const theirs = many(30, (i) => repo(`z/r${i}`, ["css"]));
    const report = compareTasteTwin({ mine: INPUT.mine, theirs }, { twinLogin: "twin" });
    expect(report.level).toBe("distant");
    expect(report.follow.filter((item) => item.kind === "twin")).toEqual([]);
  });

  it("merges duplicates, drops malformed entries and counts both", () => {
    const report = compareTasteTwin({
      mine: [
        repo("acme/engine", [], null, { localOnly: true }),
        repo("ACME/engine", ["inference"], 7, { description: "Fast", language: "Rust" }),
        ...([
          null,
          undefined,
          7,
          "acme/engine",
          {},
          repo("no-slash"),
          repo("a/b/c"),
          repo("a/.."),
          repo("../a"),
          repo("a b/c"),
          repo(" "),
          { fullName: 7 },
        ] as TasteTwinRepoInput[]),
      ],
      theirs: [
        {
          fullName: " acme/engine ",
          topics: "inference" as never,
          stars: Number.NaN,
          description: 5 as never,
        },
        { fullName: "acme/.github", topics: [null, 7, "Inference", "<img>"] as never, stars: -4 },
      ],
    });
    expect(report).toMatchObject({ mineCount: 1, theirsCount: 2, malformedCount: 12, duplicateCount: 1 });
    expect(report.shared).toEqual([
      {
        fullName: "acme/engine",
        description: "Fast",
        language: "Rust",
        topics: ["inference"],
        stars: 7,
        archived: false,
        localOnly: false,
      },
    ]);
    expect(report.onlyTheirs[0]).toMatchObject({ topics: ["inference"], stars: null });
  });

  it("treats names of built-in properties as plain text", () => {
    const odd = [repo("constructor/prototype", ["constructor", "tostring"])];
    expect(compareTasteTwin({ mine: odd, theirs: odd })).toMatchObject({ score: 100, sharedCount: 1 });
  });

  it("removes invisible characters from texts", () => {
    const theirs = [repo("a/b", [], 1, { description: "safe\u202e \u0007text\u200b" })];
    expect(compareTasteTwin({ mine: [], theirs }).onlyTheirs[0]!.description).toBe("safe text");
  });

  it("leaves awesome lists out on both sides, or keeps them on request", () => {
    // Only one side knows the topic that gives the list away.
    const mine = [...INPUT.mine, repo("some/reading", ["awesome-list"])];
    const theirs = [...INPUT.theirs, repo("some/reading"), repo("x/awesome-go")];
    const report = compareTasteTwin({ mine, theirs });
    expect(report).toMatchObject({ listCount: 2, mineCount: 4, theirsCount: 5, sharedCount: 2 });
    const all = compareTasteTwin({ mine, theirs }, { excludeCuratedLists: false });
    expect(all).toMatchObject({ listCount: 0, mineCount: 5, theirsCount: 7, sharedCount: 3 });
  });

  it.each([
    ["both", { mine: [], theirs: [] }],
    ["mine", { ...INPUT, mine: [] }],
    ["theirs", { ...INPUT, theirs: [] }],
    ["the input", null],
    ["lists", { mine: "x", theirs: 7 }],
  ])("has no score without %s", (_label, input) => {
    const report = compareTasteTwin(input as TasteTwinInput, { twinLogin: "twin" });
    expect(report).toMatchObject({
      score: null,
      starMatch: null,
      topicMatch: null,
      level: null,
      smallSample: false,
      explore: [],
      follow: [],
    });
    expect(renderTasteTwinSummary(report)).toContain("One side has no repositories to compare.");
  });

  it("limits the lists but not the counts", () => {
    const input = {
      mine: many(300, (i) => repo(`m${i}/x`, ["cli"])),
      theirs: many(300, (i) => repo(`t${i}/x`, ["cli"])),
    };
    const report = compareTasteTwin(input, { maxRepos: 3, maxTopics: Number.NaN, maxSuggestions: 0 });
    expect(report.onlyMine).toHaveLength(3);
    expect(report.onlyMineCount).toBe(300);
    expect(report.explore).toHaveLength(1);
    expect(compareTasteTwin(input, { maxRepos: 1e9 }).onlyTheirs).toHaveLength(200);
  });

  it("compares two lists of 5,000 stars quickly", () => {
    const topics = many(400, (i) => repo(`t/${i}`)).map((_, i) => `topic-${i}`);
    const list = (from: number) =>
      many(5000, (i) =>
        repo(
          `owner${(i + from) % 900}/repo-${i + from}`,
          [topics[(i + from) % 400]!, topics[(i * 7) % 400]!, topics[(i * 13) % 400]!],
          (i * 37) % 50_000,
          { description: `A curated tool number ${i} for people who build things`, language: "Rust" },
        ),
      );
    const input = { mine: list(0), theirs: list(2500) };
    const curators = many(40, (i) => repo(`c/${i}`)).map((_, i) => ({
      login: `curator${i}`,
      repos: names(input.theirs.slice(i * 100, i * 100 + 500)),
    }));
    compareTasteTwin(input, { curators });
    const times = [0, 1, 2].map(() => {
      const start = performance.now();
      expect(compareTasteTwin(input, { curators }).sharedCount).toBe(2500);
      return performance.now() - start;
    });
    expect(Math.min(...times)).toBeLessThan(process.env.CI ? 1000 : 250);
  });
});

describe("parseTasteTwinLogin", () => {
  it.each([
    ["octocat", "octocat"],
    [" @Octo-Cat ", "Octo-Cat"],
    ["https://github.com/octocat", "octocat"],
    ["github.com/octocat/", "octocat"],
    ["https://www.github.com/octocat?tab=stars", "octocat"],
  ])("reads %s", (raw, login) => expect(parseTasteTwinLogin(raw)).toBe(login));

  it.each(["", "-a", "a-", "a--b", "a b", "../user", "https://evil.example/octocat", "a".repeat(40), null, 7])(
    "refuses %s",
    (raw) => expect(parseTasteTwinLogin(raw)).toBeNull(),
  );
});

describe("parseTasteTwinStars", () => {
  it("reads the GitHub API, with and without dates", () => {
    const item = {
      full_name: "acme/engine",
      description: "Fast",
      language: null,
      topics: ["gpu"],
      stargazers_count: 12,
      archived: true,
    };
    const expected = [
      {
        fullName: "acme/engine",
        description: "Fast",
        language: "",
        topics: ["gpu"],
        stars: 12,
        archived: true,
      },
    ];
    expect(parseTasteTwinStars(JSON.stringify([item])).repos).toEqual(expected);
    expect(parseTasteTwinStars(JSON.stringify([{ starred_at: "x", repo: item }])).repos).toEqual(expected);
  });

  it("reads other JSON, but never a note", () => {
    const raw = JSON.stringify({
      stars: [
        "acme/plain",
        { nameWithOwner: "acme/graph", stargazerCount: 3, note: "private words" },
        { url: "https://github.com/acme/linked", tags: ["cli", 7] },
        { url: "https://example.com/acme/other" },
        null,
      ],
    });
    const result = parseTasteTwinStars(raw);
    expect(names(result.repos)).toEqual(["acme/plain", "acme/graph", "acme/linked"]);
    expect(result).toMatchObject({ skippedCount: 2, truncated: false });
    expect(JSON.stringify(result)).not.toContain("private words");
  });

  it.each([
    ["CSV", "repo,topics,note\nacme/a,cli;css,private words\nhttps://github.com/acme/b,,\n"],
    ["Markdown", "## Tools\n- [a](https://github.com/acme/a) - private words\n- [b](https://github.com/acme/b)"],
    ["Markdown starting with a link", "[a](https://github.com/acme/a)\n- [b](https://github.com/acme/b)"],
    ["plain lines", "acme/a\n\n- https://github.com/acme/b/issues\n"],
    ["numbered lines", "1. acme/a — private words\n2) <https://github.com/acme/b>"],
  ])("reads %s", (_label, raw) => {
    const result = parseTasteTwinStars(raw);
    expect(result.error).toBeUndefined();
    expect(names(result.repos)).toEqual(["acme/a", "acme/b"]);
    expect(JSON.stringify(result)).not.toContain("private words");
  });

  it.each([
    ["", "empty"],
    [" \n ", "empty"],
    [null, "empty"],
    ["[{", "invalidJson"],
    ['{"version":2}', "unknownFormat"],
    ["[]", "noRepos"],
    ["[1,2]", "noRepos"],
    ["Use it and/or leave it.\nThis is prose\nabout nothing", "unknownFormat"],
    ["x".repeat(TASTE_TWIN_MAX_IMPORT_BYTES + 1), "tooLarge"],
    ["字".repeat(TASTE_TWIN_MAX_IMPORT_BYTES / 3 + 1), "tooLarge"],
  ])("explains bad input %#", (raw, error) => {
    expect(parseTasteTwinStars(raw as string)).toMatchObject({ repos: [], error });
  });

  it("cuts a very long list and says so", () => {
    const lines = many(TASTE_TWIN_MAX_IMPORT_REPOS + 5, (i) => repo(`a/r${i}`)).map((r) => r.fullName);
    for (const raw of [lines.join("\n"), JSON.stringify(lines), `repo\n${lines.join("\n")}`]) {
      const result = parseTasteTwinStars(raw);
      expect(result.repos).toHaveLength(TASTE_TWIN_MAX_IMPORT_REPOS);
      expect(result.truncated).toBe(true);
    }
  });

  it("stays fast on hostile lines", () => {
    const start = performance.now();
    for (const raw of ["[".repeat(300_000), "- ".repeat(300_000), "[a](".repeat(100_000), "a/".repeat(300_000)]) {
      expect(parseTasteTwinStars(raw).repos).toEqual([]);
    }
    expect(performance.now() - start).toBeLessThan(process.env.CI ? 8000 : 2000);
  });
});

describe("renderTasteTwinSummary", () => {
  const report = compareTasteTwin(
    {
      mine: [...INPUT.mine, repo("acme/secret-plan", ["storage"], 20, { localOnly: true })],
      theirs: [...INPUT.theirs, repo("acme/secret-plan", ["storage"], 20)],
    },
    { twinLogin: "twin-login", curators: [{ login: "ada", repos: ["glow/shade", "glow/light"] }] },
  );

  it("writes Markdown with links to GitHub only", () => {
    const text = renderTasteTwinSummary(report, { locale: "en" });
    expect(text).toMatch(/^# Taste Twin\n\n- Affinity: \d+\/100 \(/);
    expect(text).toContain("## Shared treasures");
    expect(text).toContain("- [acme/engine](https://github.com/acme/engine) · ★ 30,000");
    expect(text).toContain("## Shared topics\n\n- inference, gpu");
    for (const link of text.match(/https?:\/\/[^\s)]+/g)!) {
      expect(link).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    }
  });

  it("writes plain text without markup", () => {
    const text = renderTasteTwinSummary(report, { locale: "en", format: "text" });
    expect(text).toContain("- acme/engine (https://github.com/acme/engine) · ★ 30,000");
    expect(text).not.toMatch(/[#*[\]_]/);
  });

  it("names nobody unless asked, and never the suggested people", () => {
    for (const format of ["markdown", "text"] as const) {
      const text = renderTasteTwinSummary(report, { format, myLogin: "my-login" });
      expect(text).not.toMatch(/twin-login|my-login|ada/);
    }
    const named = renderTasteTwinSummary(report, { includeLogins: true, myLogin: "my-login" });
    expect(named).toContain("@twin-login");
    expect(named).toContain("@my-login");
    expect(named).not.toContain("ada");
    expect(renderTasteTwinSummary(report, { includeLogins: true, myLogin: "](x)" })).toContain("(Me)");
  });

  it("leaves out what is only kept locally unless asked", () => {
    const text = renderTasteTwinSummary(report);
    expect(text).not.toContain("secret-plan");
    expect(text).toContain("only kept locally: 1");
    const full = renderTasteTwinSummary(report, { includeLocalOnly: true });
    expect(full).toContain("acme/secret-plan");
    expect(full).not.toContain("only kept locally");
  });

  it("drops names and topics that look like credentials and escapes the rest", () => {
    const list = many(3, (i) => repo(`a/b_${i}_c`, ["snake_case", TOKEN.toLowerCase()]));
    const leaky = compareTasteTwin({ mine: list, theirs: [...list, repo(`a/${TOKEN}`)] });
    const text = renderTasteTwinSummary(leaky);
    expect(text.toLowerCase()).not.toContain(TOKEN.toLowerCase());
    expect(text).toContain("[a/b\\_0\\_c](https://github.com/a/b_0_c)");
    expect(text).toContain("snake\\_case");
  });

  it("says how many projects it leaves out", () => {
    const list = many(1200, (i) => repo(`a${i}/x`));
    const text = renderTasteTwinSummary(compareTasteTwin({ mine: list, theirs: list }), { maxRepos: 2 });
    expect(text).toContain("- And 1,198 more");
  });

  it("speaks five languages and falls back to English", () => {
    const texts = LOCALES.map((locale) => renderTasteTwinSummary(report, { locale }));
    expect(new Set(texts).size).toBe(5);
    expect(texts[0]).toContain("品味雙生");
    expect(texts[1]).toContain("品味双生");
    expect(texts[3]).toContain("テイストツイン");
    expect(texts[4]).toContain("취향 쌍둥이");
    for (const locale of ["fr", "", undefined, "constructor"]) {
      expect(renderTasteTwinSummary(report, { locale })).toBe(texts[2]);
    }
    const shape = (locale: string) =>
      Object.entries(getTasteTwinCopy(locale)).map(([key, value]) => [key, typeof value]);
    for (const locale of LOCALES) expect(shape(locale)).toEqual(shape("en"));
  });
});

it("is part of the public API", () => {
  expect(core.compareTasteTwin).toBe(compareTasteTwin);
  expect(core.renderTasteTwinSummary).toBe(renderTasteTwinSummary);
});
