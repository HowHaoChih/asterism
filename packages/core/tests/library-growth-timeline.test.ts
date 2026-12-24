import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  LIBRARY_GROWTH_LOCALES,
  LIBRARY_GROWTH_RANGES,
  computeLibraryGrowthTimeline,
  formatLibraryGrowthSummary,
  resolveLibraryGrowthLocale,
  type LibraryGrowthRange,
  type LibraryGrowthRepoInput,
} from "../src/libraryGrowthTimeline.ts";

const NOW = "2026-12-24T12:00:00Z";
let serial = 0;
const repo = (starredAt: unknown, patch: Partial<LibraryGrowthRepoInput> = {}): LibraryGrowthRepoInput => ({
  fullName: `acme/repo-${(serial += 1)}`,
  starredAt: starredAt as string,
  ...patch,
});
const many = (count: number, starredAt: string, patch: Partial<LibraryGrowthRepoInput> = {}) =>
  Array.from({ length: count }, () => repo(starredAt, patch));
const compute = (repos: readonly LibraryGrowthRepoInput[], range: LibraryGrowthRange = 6, referenceDate: Date | string = NOW) =>
  computeLibraryGrowthTimeline(repos, { range, referenceDate });
const addedIn = (starredAt: unknown, referenceDate: Date | string = NOW) =>
  compute([repo(starredAt)], 6, referenceDate).months.find((m) => m.added > 0)?.month ?? null;

/** Every number anywhere in the result. */
function numbers(value: unknown): number[] {
  if (typeof value === "number") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(numbers) : [];
}

describe("months", () => {
  it("lists every month of the range with its additions, change and running total", () => {
    const { months, addedInRange, averagePerMonth, datedRepos } = compute([
      ...many(4, "2026-05-31"),
      ...many(2, "2026-07-10"),
      ...many(3, "2026-08-10", { archived: true }),
      repo("2026-12-01"),
    ]);
    expect(months.map((m) => [m.month, m.added, m.delta, m.cumulative, m.archived])).toEqual([
      ["2026-07", 2, 2, 6, 0],
      ["2026-08", 3, 1, 9, 3],
      ["2026-09", 0, -3, 9, 0],
      ["2026-10", 0, 0, 9, 0],
      ["2026-11", 0, 0, 9, 0],
      ["2026-12", 1, 1, 10, 0],
    ]);
    expect([addedInRange, averagePerMonth, datedRepos]).toEqual([6, 1, 10]);
  });

  it("measures the first change against the month before the range", () => {
    expect(compute([...many(5, "2026-06-30"), repo("2026-07-01")]).months[0].delta).toBe(-4);
  });

  it("supports 6, 12 and 24 months, and 12 for anything else", () => {
    for (const range of LIBRARY_GROWTH_RANGES) {
      const { months } = compute([repo("2020-01-01")], range);
      expect(months).toHaveLength(range);
      expect(months[range - 1].month).toBe("2026-12");
      expect(months.every((m) => m.cumulative === 1)).toBe(true);
    }
    for (const range of [0, -6, 7, 1e9, Number.NaN, "6", null, undefined]) {
      expect(computeLibraryGrowthTimeline([], { range: range as LibraryGrowthRange }).months).toHaveLength(12);
    }
    expect(compute([], 24).months[0].month).toBe("2025-01");
  });

  it("crosses a new year", () => {
    expect(compute([], 6, "2026-02-01").months.map((m) => m.month)).toEqual([
      "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02",
    ]);
  });
});

describe("dates", () => {
  it("puts a date into its UTC month, whatever its offset", () => {
    expect(addedIn("2026-11-30T23:59:59Z")).toBe("2026-11");
    expect(addedIn("2026-12-01T00:00:00Z")).toBe("2026-12");
    expect(addedIn("2026-12-01T07:59:00+08:00")).toBe("2026-11");
    expect(addedIn("2026-12-01T08:00:00+08:00")).toBe("2026-12");
    expect(addedIn("2026-11-30T20:00:00-0500")).toBe("2026-12");
    // Without an offset: as written, not in the time zone of the machine.
    expect(addedIn("2026-12-01T00:00:00")).toBe("2026-12");
    expect(addedIn(" 2026-12-01T00:00:00.123456Z ")).toBe("2026-12");
  });

  it("counts missing, unreadable and placeholder dates as undated", () => {
    const bad = [
      undefined, null, "", "soon", "1", "2026", "2026-13-01", "2026-02-30", "2025-02-29", "2026-00-10",
      "2026-12-01T25:00:00Z", "12/01/2026", Number.NaN, 1_796_000_000_000, new Date(NOW), {},
      "1970-01-01T00:00:00Z", "0001-01-01T00:00:00Z", "2007-12-31",
    ];
    const timeline = compute(bad.map((date) => repo(date)));
    expect(timeline).toMatchObject({
      totalRepos: bad.length, undatedRepos: bad.length, datedRepos: 0, futureRepos: 0, peakMonth: null,
    });
    expect(addedIn("2024-02-29", "2024-03-01")).toBe("2024-02");
  });

  it("leaves out the future, with a day of tolerance that opens no new month", () => {
    const timeline = compute([repo("2027-01-10"), repo("9999-12-31"), repo("2026-12-26")]);
    expect(timeline).toMatchObject({ futureRepos: 3, undatedRepos: 0, datedRepos: 0 });
    expect(addedIn("2026-12-25T11:00:00Z")).toBe("2026-12");
    expect(addedIn("2027-01-01T05:00:00Z", "2026-12-31T20:00:00Z")).toBe("2026-12");
  });

  it("falls back to the current time for an unusable reference date", () => {
    const today = new Date().toISOString().slice(0, 7);
    for (const date of [undefined, "never", new Date(Number.NaN)]) {
      expect(computeLibraryGrowthTimeline([], { referenceDate: date }).months.at(-1)?.month).toBe(today);
    }
  });
});

describe("records", () => {
  it("counts a project once, from its earliest usable date, and merges what is known", () => {
    const records: LibraryGrowthRepoInput[] = [
      { fullName: "Acme/One", starredAt: "2026-12-01", topics: ["CLI"] },
      { fullName: " acme/one ", starredAt: "2026-09-01", archived: true },
      { fullName: "ACME/ONE", starredAt: "2030-01-01" },
      { fullName: "acme/one", starredAt: "broken", language: "Rust" },
    ];
    const timeline = compute(records);
    expect(timeline).toMatchObject({
      totalRepos: 1, datedRepos: 1, undatedRepos: 0, futureRepos: 0, archivedInRange: 1,
      peakMonth: { month: "2026-09", added: 1 },
    });
    expect(compute([...records].reverse())).toEqual(timeline);
  });

  it("survives an empty library and malformed input", () => {
    for (const input of [[], null, undefined, "x", [null, 5, {}, { fullName: "  " }, { fullName: Number.NaN }]]) {
      const timeline = compute(input as unknown as LibraryGrowthRepoInput[]);
      expect(timeline).toMatchObject({
        totalRepos: 0, addedInRange: 0, averagePerMonth: 0, peakMonth: null, longestStreak: null, currentStreak: null,
      });
      expect(numbers(timeline).every(Number.isFinite)).toBe(true);
    }
    const odd = repo("2026-12-01", { topics: [null, 3, "", "x".repeat(80)] as never, language: 7 as never, archived: "yes" as never });
    expect(compute([odd])).toMatchObject({ datedRepos: 1, archivedInRange: 0 });
  });

  it("does not change its input and does not depend on its order", () => {
    const input = Array.from({ length: 60 }, (_, i) =>
      Object.freeze(repo(`2026-${String((i % 12) + 1).padStart(2, "0")}-15`, {
        language: ["Rust", "Go", "rust", "Zig"][(i * 7) % 4], topics: [["cli", "web", "ai"][i % 3]],
      })),
    );
    expect(compute([...input].reverse(), 12)).toEqual(compute(Object.freeze(input) as typeof input, 12));
  });
});

describe("peak and streaks", () => {
  it("names the busiest month of the range, the latest on a tie", () => {
    const repos = [...many(9, "2026-01-01"), ...many(2, "2026-08-01"), ...many(2, "2026-10-01")];
    expect(compute(repos).peakMonth).toEqual({ month: "2026-10", added: 2 });
    expect(compute(repos, 12).peakMonth).toEqual({ month: "2026-01", added: 9 });
  });

  it("finds streaks in the whole history", () => {
    const { longestStreak, currentStreak } = compute(
      ["2023-11", "2023-12", "2024-01", "2026-11", "2026-12"].map((m) => repo(`${m}-03`)),
    );
    expect(longestStreak).toEqual({ months: 3, start: "2023-11", end: "2024-01" });
    expect(currentStreak).toEqual({ months: 2, start: "2026-11", end: "2026-12" });
  });

  it("keeps a streak alive until the running month is over", () => {
    const streak = { months: 2, start: "2026-10", end: "2026-11" };
    const repos = [repo("2026-10-01"), repo("2026-11-01")];
    expect(compute(repos).currentStreak).toEqual(streak);
    expect(compute(repos, 6, "2027-01-01").currentStreak).toBeNull();
    expect(compute(repos, 6, "2027-01-01").longestStreak).toEqual(streak);
  });
});

describe("shifts", () => {
  const repos = [
    ...many(3, "2026-08-01", { language: "Go", topics: ["web", "api"] }),
    repo("2026-08-01", { language: "rust", topics: ["cli"] }),
    ...many(3, "2026-11-01", { language: "Rust", topics: ["CLI"] }),
    repo("2026-11-01", { language: "Go", topics: ["web"] }),
    // Neither has a language or a topic, so neither is part of a share.
    ...many(2, "2026-11-01"),
  ];

  it("compares the shares of the two halves of the range", () => {
    const { languages, topics, recentAdded, earlierAdded } = compute(repos);
    expect([recentAdded, earlierAdded]).toEqual([6, 4]);
    expect(languages).toEqual({
      comparable: true,
      rising: [{ name: "Rust", recentCount: 3, earlierCount: 1, recentShare: 75, earlierShare: 25, points: 50 }],
      fading: [{ name: "Go", recentCount: 1, earlierCount: 3, recentShare: 25, earlierShare: 75, points: -50 }],
    });
    expect(topics.rising.map((s) => [s.name, s.points])).toEqual([["cli", 50]]);
    expect(topics.fading.map((s) => [s.name, s.points])).toEqual([["api", -75], ["web", -50]]);
  });

  it("does not compare a handful of projects, and ignores single ones", () => {
    const few = compute([...many(2, "2026-08-01", { language: "Go" }), ...many(5, "2026-11-01", { language: "Rust" })]);
    expect(few.languages).toEqual({ comparable: false, rising: [], fading: [] });
    const single = compute([
      ...many(3, "2026-08-01", { language: "Go" }), ...many(3, "2026-11-01", { language: "Go" }), repo("2026-11-01", { language: "Zig" }),
    ]);
    expect(single.languages.rising).toEqual([]);
    expect(single.languages.fading.map((s) => s.name)).toEqual(["Go"]);
  });

  it("lists three at most", () => {
    const languages = ["A", "B", "C", "D", "E"];
    const { rising } = compute([
      ...many(4, "2026-08-01", { language: "Old" }), ...languages.flatMap((language) => many(2, "2026-11-01", { language })),
    ]).languages;
    expect(rising.map((s) => s.name)).toEqual(["A", "B", "C"]);
  });
});

describe("summary", () => {
  const timeline = compute([
    ...many(3, "2026-08-01", { language: "Go", topics: ["a|b"] }),
    ...many(1200, "2026-11-01", { language: "C_*", archived: true, topics: ["cli"] }),
    repo(null), repo("2031-01-01"),
  ]);

  it("writes Markdown with every figure and a table of the months", () => {
    const text = formatLibraryGrowthSummary(timeline, { locale: "en" });
    expect(text).toBe(`## Library growth timeline

- **Period (UTC)**: 2026-07 – 2026-12
- **Added**: 1,203 projects, 200.5 a month on average
- **Total at the end**: 1,203
- **Before and after**: 1,200 in the last 3 months, 3 in the 3 months before (+1,197)
- **Busiest month**: 2026-11 (1,200)
- **Longest streak**: 1 month (2026-11 – 2026-11)
- **Current streak**: 1 month (2026-11 – 2026-11)
- **Archived**: 1,200 of the 1,203 added are archived today
- **Language shift**: C\\_\\* 0% → 100% (+100 points), Go 100% → 0% (−100 points)
- **Topic shift**: cli 0% → 100% (+100 points), a\\|b 100% → 0% (−100 points)
- **Left out**: 1 without a usable date, 1 dated in the future

| Month | Added | Change | Total |
| --- | ---: | ---: | ---: |
| 2026-07 | 0 | 0 | 0 |
| 2026-08 | 3 | +3 | 3 |
| 2026-09 | 0 | −3 | 3 |
| 2026-10 | 0 | 0 | 3 |
| 2026-11 | 1,200 | +1,200 | 1,203 |
| 2026-12 | 0 | −1,200 | 1,203 |

Counts projects that are still in the library. The last month is not over yet.
`);
  });

  it("writes plain text without markup or table", () => {
    const text = formatLibraryGrowthSummary(timeline, { locale: "en", format: "text" });
    expect(text).toContain("Language shift: C_* 0% → 100%");
    expect(text).not.toMatch(/\*\*|^#|\\| \| /m);
  });

  it("speaks five languages, and English for any other", () => {
    const texts = LIBRARY_GROWTH_LOCALES.map((locale) => formatLibraryGrowthSummary(timeline, { locale }));
    expect(new Set(texts).size).toBe(5);
    for (const text of texts) {
      expect(text).not.toMatch(/undefined|NaN|\[object/);
      expect(text.split("\n")).toHaveLength(texts[0].split("\n").length);
    }
    const english = texts[LIBRARY_GROWTH_LOCALES.indexOf("en")];
    for (const locale of ["fr", "", "__proto__", "constructor", undefined, 5 as never]) {
      expect(formatLibraryGrowthSummary(timeline, { locale })).toBe(english);
    }
    const tags = ["zh-Hant", "zh_TW", "zh-HK", "zh", "zh-Hans-CN", "zh-SG", "ja-JP", "KO", "en-GB", "jav"];
    expect(tags.map(resolveLibraryGrowthLocale)).toEqual([
      "zh-TW", "zh-TW", "zh-TW", "zh-TW", "zh-CN", "zh-CN", "ja", "ko", "en", "en",
    ]);
  });

  it("says so when there is nothing to chart, or nothing in the range", () => {
    for (const locale of LIBRARY_GROWTH_LOCALES) {
      const empty = formatLibraryGrowthSummary(compute([]), { locale });
      expect(empty).not.toContain("|");
      const quiet = formatLibraryGrowthSummary(compute([repo("2020-01-01")]), { locale });
      expect(quiet).toContain("| 2026-12 | 0 | 0 | 1 |");
      expect(quiet).not.toMatch(/undefined|NaN/);
    }
    expect(formatLibraryGrowthSummary(compute([repo("bad")]), { locale: "en" })).toContain("1 without a usable date");
  });
});

it("is exported from the package", () => {
  expect(core.computeLibraryGrowthTimeline).toBe(computeLibraryGrowthTimeline);
  expect(core.formatLibraryGrowthSummary).toBe(formatLibraryGrowthSummary);
});

it("handles 5,000 stars quickly", () => {
  const start = Date.parse("2016-01-01");
  const input = Array.from({ length: 5000 }, (_, i) => ({
    fullName: `owner${i % 700}/repo-${i}`,
    starredAt: new Date(start + i * 69_000_000).toISOString(),
    language: ["TypeScript", "Rust", "Go", "Python", null][i % 5],
    topics: Array.from({ length: 20 }, (_, t) => `topic-${(i * 13 + t * 7) % 900}`),
    archived: i % 9 === 0,
  }));
  // The fastest run, so that a busy machine does not fail the build.
  const elapsed = Math.min(
    ...[1, 2, 3].map(() => {
      const started = performance.now();
      formatLibraryGrowthSummary(compute(input, 24));
      return performance.now() - started;
    }),
  );
  expect(compute(input, 24).datedRepos).toBe(5000);
  expect(elapsed).toBeLessThan(250);
});
