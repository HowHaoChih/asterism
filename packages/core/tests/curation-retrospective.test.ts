import { describe, expect, it } from "vitest";
import {
  computeCurationRetrospective,
  formatRetrospectiveMarkdown,
  type RetrospectiveEventInput,
  type RetrospectivePeriodDays,
} from "../src/curationRetrospective.ts";

const REF = "2026-06-30T12:00:00Z";
const DAY = 86_400_000;

const daysAgo = (days: number) => new Date(Date.parse(REF) - days * DAY).toISOString();

function event(
  repoFullName: string,
  overrides: Partial<RetrospectiveEventInput> = {},
): RetrospectiveEventInput {
  return { repoFullName, decision: "keep", timestamp: daysAgo(1), ...overrides };
}

const compute = (events: readonly RetrospectiveEventInput[], periodDays?: RetrospectivePeriodDays) =>
  computeCurationRetrospective(events, { periodDays, referenceDate: REF });

const EMPTY = {
  totalReviewed: 0,
  keptCount: 0,
  skippedCount: 0,
  selectivityPercent: 0,
  annotatedCount: 0,
  activeDays: 0,
  busiestDay: null,
  topLanguages: [],
  topTopics: [],
  mvpCurators: [],
  standoutRepos: [],
};

describe("computeCurationRetrospective: period", () => {
  const events = [
    event("a/today", { timestamp: REF }),
    event("a/d29", { timestamp: daysAgo(29) }),
    event("a/d60", { timestamp: daysAgo(60) }),
    event("a/d200", { timestamp: daysAgo(200) }),
    event("a/d400", { timestamp: daysAgo(400) }),
  ];

  it.each([
    [30, 2],
    [90, 3],
    [365, 4],
  ] as const)("covers the last %i days", (period, expected) => {
    const summary = compute(events, period);
    expect(summary.periodDays).toBe(period);
    expect(summary.totalReviewed).toBe(expected);
  });

  it("includes the exact start and leaves out the millisecond before it", () => {
    const start = Date.parse(REF) - 30 * DAY;
    const summary = compute([
      event("a/in", { timestamp: new Date(start).toISOString() }),
      event("a/out", { timestamp: new Date(start - 1).toISOString() }),
    ]);
    expect(summary.standoutRepos.map((repo) => repo.fullName)).toEqual(["a/in"]);
  });

  it("uses 30 days by default and for an unsupported period", () => {
    expect(compute(events).periodDays).toBe(30);
    expect(compute(events, 7 as RetrospectivePeriodDays).periodDays).toBe(30);
  });

  it("accepts the reference as a Date or a string", () => {
    expect(computeCurationRetrospective(events, { referenceDate: new Date(REF) })).toEqual(
      compute(events),
    );
  });

  it("falls back to the current time for an invalid reference", () => {
    const recent = event("a/now", { timestamp: new Date(Date.now() - 1000).toISOString() });
    for (const referenceDate of ["nope", new Date(Number.NaN)]) {
      expect(computeCurationRetrospective([recent], { referenceDate }).totalReviewed).toBe(1);
    }
  });
});

describe("computeCurationRetrospective: counts", () => {
  it("returns a complete zero summary without events", () => {
    expect(compute([])).toEqual({ periodDays: 30, ...EMPTY });
  });

  it("survives input that is not a list", () => {
    expect(compute(null as unknown as RetrospectiveEventInput[])).toMatchObject(EMPTY);
  });

  it("splits kept and skipped and rounds the keep rate to one decimal", () => {
    const summary = compute([
      event("a/1"),
      event("a/2", { decision: "skip" }),
      event("a/3", { decision: "skip" }),
    ]);
    expect(summary).toMatchObject({
      totalReviewed: 3,
      keptCount: 1,
      skippedCount: 2,
      selectivityPercent: 33.3,
    });
  });

  it("reaches 0% and 100%", () => {
    expect(compute([event("a/1", { decision: "skip" })]).selectivityPercent).toBe(0);
    expect(compute([event("a/1")]).selectivityPercent).toBe(100);
  });

  it("counts annotated repositories, kept or skipped", () => {
    const summary = compute([
      event("a/1", { hasPersonalNote: true }),
      event("a/2", { hasPersonalNote: true, decision: "skip" }),
      event("a/3"),
    ]);
    expect(summary.annotatedCount).toBe(2);
  });

  it("counts UTC days and finds the busiest one", () => {
    const summary = compute([
      event("a/1", { timestamp: "2026-06-10T00:00:00Z" }),
      event("a/2", { timestamp: "2026-06-10T23:59:59Z" }),
      // 01:00 in Taipei is still the 10th in UTC.
      event("a/3", { timestamp: "2026-06-11T01:00:00+08:00" }),
      event("a/4", { timestamp: "2026-06-12T08:00:00Z" }),
    ]);
    expect(summary.activeDays).toBe(2);
    expect(summary.busiestDay).toEqual({ dateKey: "2026-06-10", count: 3 });
  });

  it("prefers the most recent day on a tie", () => {
    const summary = compute([
      event("a/1", { timestamp: "2026-06-10T00:00:00Z" }),
      event("a/2", { timestamp: "2026-06-20T00:00:00Z" }),
    ]);
    expect(summary.busiestDay).toEqual({ dateKey: "2026-06-20", count: 1 });
  });
});

describe("computeCurationRetrospective: guards", () => {
  it.each(["", "garbage", "2026-02-31", "2026-13-01T00:00:00Z", "June 20, 2026", "2026-06-20T99:00:00Z"])(
    "drops the invalid timestamp %j",
    (timestamp) => {
      expect(compute([event("a/1", { timestamp })]).totalReviewed).toBe(0);
    },
  );

  it("drops future events", () => {
    const summary = compute([
      event("a/1", { timestamp: "2026-06-30T12:00:00.001Z" }),
      event("a/2", { timestamp: "2027-01-01T00:00:00Z" }),
    ]);
    expect(summary).toMatchObject(EMPTY);
  });

  it("reads a date-time without an offset as UTC", () => {
    const summary = compute([event("a/1", { timestamp: "2026-06-20T23:30:00" })]);
    expect(summary.busiestDay?.dateKey).toBe("2026-06-20");
  });

  it("drops malformed events, names and decisions", () => {
    const summary = compute([
      null as unknown as RetrospectiveEventInput,
      event("no-slash"),
      event("a/b/c"),
      event("a/.."),
      event("a/<img>"),
      event("a/ok", { decision: "later" as "keep" }),
    ]);
    expect(summary.totalReviewed).toBe(0);
  });

  it("counts a repository once, whatever its casing, by its newest decision", () => {
    const older = event("Owner/Repo", { timestamp: daysAgo(5) });
    const newer = event("owner/repo", { timestamp: daysAgo(2), decision: "skip" });
    for (const events of [[older, newer], [newer, older]]) {
      expect(compute(events)).toMatchObject({ totalReviewed: 1, keptCount: 0, skippedCount: 1 });
    }
  });

  it("fills metadata the newest decision lacks from older ones", () => {
    const summary = compute([
      event("a/1", { timestamp: daysAgo(5), language: "Rust", stars: 9, curators: ["ada"] }),
      event("a/1", { timestamp: daysAgo(2) }),
    ]);
    expect(summary.standoutRepos).toEqual([
      { fullName: "a/1", language: "Rust", stars: 9, curatorsCount: 1 },
    ]);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -5, "12" as unknown as number])(
    "treats %s stars as 0",
    (stars) => {
      expect(compute([event("a/1", { stars })]).standoutRepos[0].stars).toBe(0);
    },
  );
});

describe("computeCurationRetrospective: rankings", () => {
  it("ranks at most five languages of kept repositories, merging their casing", () => {
    const languages = ["Rust", "rust", "Go", "C", "Zig", "Lua", "Perl", null, " "];
    const summary = compute([
      ...languages.map((language, i) => event(`a/${i}`, { language })),
      event("a/skipped", { decision: "skip", language: "PHP" }),
    ]);
    expect(summary.topLanguages.map((row) => row.name)).toEqual(["Rust", "C", "Go", "Lua", "Perl"]);
    // Seven of the kept repositories have a known language.
    expect(summary.topLanguages[0]).toEqual({ name: "Rust", count: 2, percentage: 28.6 });
  });

  it("ranks at most six topics and counts each once per repository", () => {
    const summary = compute([
      event("a/1", { topics: ["cli", "CLI", "b", "c", "d"] }),
      event("a/2", { topics: ["cli", "e", "f", "g"] }),
      event("a/3", { topics: ["skipped"], decision: "skip" }),
    ]);
    expect(summary.topTopics).toHaveLength(6);
    expect(summary.topTopics[0]).toEqual({ topic: "cli", count: 2 });
    expect(summary.topTopics.map((row) => row.topic)).not.toContain("skipped");
  });

  it("ranks the top three curators by kept repositories and then by login", () => {
    const summary = compute([
      event("a/1", { curators: ["zoe", "bob", "ada"] }),
      event("a/2", { curators: ["zoe", "bob"] }),
      event("a/3", { curators: ["zoe", "Cid"] }),
    ]);
    expect(summary.mvpCurators).toEqual([
      { login: "zoe", keptCount: 3 },
      { login: "bob", keptCount: 2 },
      { login: "ada", keptCount: 1 },
    ]);
  });

  it("gives curators no credit for skipped repositories", () => {
    const summary = compute([
      event("a/1", { curators: ["ada"], decision: "skip" }),
      event("a/2", { curators: ["ada"], decision: "skip" }),
      event("a/3", { curators: ["bob"] }),
    ]);
    expect(summary.mvpCurators).toEqual([{ login: "bob", keptCount: 1 }]);
  });

  it("merges curator spellings and drops invalid logins", () => {
    const summary = compute([
      event("a/1", { curators: ["@Ada", "ada", "", "not a login", 5 as unknown as string] }),
    ]);
    expect(summary.mvpCurators).toEqual([{ login: "Ada", keptCount: 1 }]);
    expect(summary.standoutRepos[0].curatorsCount).toBe(1);
  });

  it("picks three standouts by resonance, stars and name", () => {
    const summary = compute([
      event("a/popular", { stars: 90_000 }),
      event("a/shared", { stars: 10, curators: ["ada", "bob"] }),
      event("a/tie-b", { stars: 50, curators: ["ada"] }),
      event("a/tie-a", { stars: 50, curators: ["ada"] }),
      event("a/skipped", { stars: 1e6, curators: ["ada", "bob", "cid"], decision: "skip" }),
    ]);
    expect(summary.standoutRepos.map((repo) => repo.fullName)).toEqual([
      "a/shared",
      "a/tie-a",
      "a/tie-b",
    ]);
  });
});

describe("computeCurationRetrospective: determinism", () => {
  const events = Object.freeze([
    Object.freeze(event("a/1", { language: "Rust", topics: ["cli"], curators: ["ada", "bob"], stars: 5 })),
    Object.freeze(event("a/2", { language: "rust", topics: ["CLI"], curators: ["Ada"], timestamp: daysAgo(3) })),
    Object.freeze(event("a/3", { language: "Go", decision: "skip", timestamp: daysAgo(3) })),
  ]);

  it("gives the same result on every run without touching its input", () => {
    const before = JSON.stringify(events);
    expect(compute(events)).toEqual(compute(events));
    expect(JSON.stringify(events)).toBe(before);
  });

  it("does not depend on the order of the events", () => {
    expect(compute([...events].reverse())).toEqual(compute(events));
  });
});

describe("formatRetrospectiveMarkdown", () => {
  const summary = compute([
    event("vercel/next.js", { language: "TypeScript", topics: ["react"], curators: ["ada"], stars: 132_000 }),
    event("a/skipped", { decision: "skip" }),
  ]);

  it("writes the full recap", () => {
    expect(formatRetrospectiveMarkdown(summary, "en")).toBe(
      [
        "# Observatory recap: the last 30 days",
        "",
        "## Overview",
        "",
        "- Reviewed: 2",
        "- Kept: 1",
        "- Skipped: 1",
        "- Keep rate: 50%",
        "- With personal notes: 0",
        "- Active days: 1",
        "- Busiest day: 2026-06-29 (reviewed: 2)",
        "",
        "## Tech spectrum",
        "",
        "- TypeScript: 1 (100%)",
        "",
        "## Top topics",
        "",
        "- react: 1",
        "",
        "## MVP curators",
        "",
        "1. ada (kept repos: 1)",
        "",
        "## Standout picks",
        "",
        "1. [vercel/next.js](https://github.com/vercel/next.js) · TypeScript · ★ 132,000 · curators: 1",
        "",
      ].join("\n"),
    );
  });

  it.each([
    ["zh-TW", "# 開源探索回顧：過去 30 天", "精選率：50%"],
    ["zh-CN", "# 开源探索回顾：过去 30 天", "精选率：50%"],
    ["en", "# Observatory recap: the last 30 days", "Keep rate: 50%"],
    ["ja", "# オープンソース探索の振り返り：過去30日間", "保存率：50%"],
    ["ko", "# 오픈소스 탐색 회고: 최근 30일", "보관율: 50%"],
  ])("speaks %s", (locale, title, rate) => {
    const markdown = formatRetrospectiveMarkdown(summary, locale);
    expect(markdown.startsWith(`${title}\n`)).toBe(true);
    expect(markdown).toContain(rate);
  });

  it("falls back to English without a known locale", () => {
    const english = formatRetrospectiveMarkdown(summary, "en");
    expect(formatRetrospectiveMarkdown(summary, "fr")).toBe(english);
    expect(formatRetrospectiveMarkdown(summary)).toBe(english);
  });

  it("replaces the sections with one line when there is no activity", () => {
    const markdown = formatRetrospectiveMarkdown(compute([]), "en");
    expect(markdown).toContain("No curation activity");
    expect(markdown).not.toContain("##");
  });

  it("leaves out sections without data", () => {
    const markdown = formatRetrospectiveMarkdown(compute([event("a/1", { decision: "skip" })]), "en");
    expect(markdown.match(/^## .*/gm)).toEqual(["## Overview"]);
  });

  it("escapes markup in names and topics", () => {
    const markdown = formatRetrospectiveMarkdown(
      compute([event("a/my_repo_x", { language: "<b>C*</b>", topics: ["[x](javascript:1)\n# hi"] })]),
      "en",
    );
    expect(markdown).toContain("[a/my\\_repo\\_x](https://github.com/a/my_repo_x)");
    expect(markdown).toContain("&lt;b&gt;C\\*&lt;/b&gt;");
    expect(markdown).toContain("\\[x\\](javascript:1) \\# hi");
    expect(markdown).not.toMatch(/^# hi/m);
  });

  it("never prints NaN or Infinity from a hand-made summary", () => {
    const markdown = formatRetrospectiveMarkdown(
      { ...summary, keptCount: Number.NaN, selectivityPercent: Number.POSITIVE_INFINITY },
      "en",
    );
    expect(markdown).not.toMatch(/NaN|Infinity/);
  });
});
