
import { describe, expect, it } from "vitest";
import { normalizeLocale } from "../src/i18n.ts";
import {
  computeLibraryHealthReport,
  formatLibraryHealthMarkdown,
  gradeForLibraryHealthScore,
  LIBRARY_HEALTH_MAX_ACTIONS,
  LIBRARY_HEALTH_MAX_LANGUAGES,
  resolveLibraryHealthLocale,
  type LibraryHealthRepoInput,
  type LibraryHealthReport,
} from "../src/libraryHealthReport.ts";

const NOW = new Date("2026-12-01T00:00:00Z");
const DAY_MS = 86_400_000;

const daysAgo = (days: number): string =>
  new Date(NOW.getTime() - days * DAY_MS).toISOString();

interface Overrides {
  language?: string | null;
  archived?: boolean;
  pushedAt?: string | null;
  stars?: number;
  hasPersonalNote?: boolean;
  tagsCount?: number;
  inCollection?: boolean;
  license?: string | null;
}

function repo(fullName: string, overrides: Overrides = {}): LibraryHealthRepoInput {
  return {
    fullName,
    language: "TypeScript",
    archived: false,
    pushedAt: daysAgo(10),
    stars: 100,
    hasPersonalNote: true,
    tagsCount: 2,
    inCollection: true,
    license: "MIT",
    ...overrides,
  };
}

/** A library where everything is fresh, tagged, noted, filed and licensed. */
function healthyLibrary(size: number): LibraryHealthRepoInput[] {
  const languages = ["TypeScript", "Rust", "Python", "Go", "Zig"];
  return Array.from({ length: size }, (_, index) =>
    repo("acme/healthy-" + index, { language: languages[index % languages.length] }),
  );
}

/** A library where nothing is maintained, tagged, noted or filed. */
function neglectedLibrary(size: number): LibraryHealthRepoInput[] {
  return Array.from({ length: size }, (_, index) =>
    repo("acme/neglected-" + index, {
      language: index % 3 === 0 ? "TypeScript" : null,
      archived: index % 2 === 0,
      pushedAt: index % 4 === 0 ? daysAgo(500) : daysAgo(30),
      hasPersonalNote: false,
      tagsCount: 0,
      inCollection: false,
      license: null,
    }),
  );
}

/** A library in the middle: a bit of everything, landing on grade C. */
function mixedLibrary(size: number): LibraryHealthRepoInput[] {
  return Array.from({ length: size }, (_, index) =>
    repo("acme/mixed-" + index, {
      language: index % 2 === 0 ? "TypeScript" : "Rust",
      archived: index % 5 === 0,
      pushedAt: index % 5 !== 0 && index % 2 === 0 ? daysAgo(500) : daysAgo(30),
      hasPersonalNote: index % 2 === 0,
      tagsCount: index % 2 === 0 ? 1 : 0,
      inCollection: index % 10 < 3,
      license: index % 5 === 0 ? null : "MIT",
    }),
  );
}

/** Every number of a report must be a finite, non-negative integer. */
function expectNoBrokenNumbers(report: LibraryHealthReport): void {
  const serialized = JSON.stringify(report);
  expect(serialized).not.toContain("NaN");
  expect(serialized).not.toContain("Infinity");
  expect(serialized).not.toContain("null");
  for (const value of Object.values(report.subscores)) {
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(100);
  }
  for (const value of Object.values(report.counts)) {
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
  }
  expect(Number.isInteger(report.score)).toBe(true);
  expect(report.score).toBeGreaterThanOrEqual(0);
  expect(report.score).toBeLessThanOrEqual(100);
}

describe("computeLibraryHealthReport - empty library", () => {
  it("reports an empty library without any repository", () => {
    const report = computeLibraryHealthReport([], { referenceDate: NOW });
    expect(report.totalRepos).toBe(0);
  });

  it("gives an empty library the perfect score and the A+ grade", () => {
    const report = computeLibraryHealthReport([], { referenceDate: NOW });
    expect(report.score).toBe(100);
    expect(report.grade).toBe("A+");
  });

  it("gives an empty library perfect subscores", () => {
    const report = computeLibraryHealthReport([], { referenceDate: NOW });
    expect(report.subscores).toEqual({ freshness: 100, organization: 100, diversity: 100 });
  });

  it("gives an empty library zeroed counters and no action", () => {
    const report = computeLibraryHealthReport([], { referenceDate: NOW });
    expect(report.counts).toEqual({
      active: 0,
      aging: 0,
      stale: 0,
      archived: 0,
      tagged: 0,
      annotated: 0,
      collected: 0,
      missingLicense: 0,
    });
    expect(report.actions).toEqual([]);
    expect(report.topLanguages).toEqual([]);
  });

  it("says so in the Markdown report", () => {
    const markdown = formatLibraryHealthMarkdown(
      computeLibraryHealthReport([], { referenceDate: NOW }),
      "en",
    );
    expect(markdown).toContain("The library is empty");
  });
});

describe("computeLibraryHealthReport - healthy library", () => {
  it("grades a fully healthy library A+", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    expect(report.grade).toBe("A+");
    expect(report.score).toBeGreaterThanOrEqual(95);
  });

  it("scores freshness and organization at the top", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    expect(report.subscores.freshness).toBe(100);
    expect(report.subscores.organization).toBe(100);
  });

  it("rewards a well spread library with a positive diversity score", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    expect(report.subscores.diversity).toBeGreaterThan(0);
  });

  it("finds nothing to fix in a fully healthy library", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    expect(report.actions).toEqual([]);
  });

  it("counts every healthy repository as active", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    expect(report.counts.active).toBe(20);
    expect(report.counts.archived).toBe(0);
    expect(report.counts.stale).toBe(0);
  });
});

describe("computeLibraryHealthReport - neglected library", () => {
  it("grades a neglected library D", () => {
    const report = computeLibraryHealthReport(neglectedLibrary(100), { referenceDate: NOW });
    expect(report.grade).toBe("D");
    expect(report.score).toBeLessThan(55);
  });

  it("drops the organization subscore to zero", () => {
    const report = computeLibraryHealthReport(neglectedLibrary(100), { referenceDate: NOW });
    expect(report.subscores.organization).toBe(0);
  });

  it("counts the archived repositories separately", () => {
    const report = computeLibraryHealthReport(neglectedLibrary(100), { referenceDate: NOW });
    expect(report.counts.archived).toBe(50);
  });

  it("counts the missing license for every repository", () => {
    const report = computeLibraryHealthReport(neglectedLibrary(100), { referenceDate: NOW });
    expect(report.counts.missingLicense).toBe(100);
  });
});

describe("computeLibraryHealthReport - mixed library", () => {
  it("grades a half-tended library C", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    expect(report.grade).toBe("C");
    expect(report.score).toBeGreaterThanOrEqual(55);
    expect(report.score).toBeLessThan(70);
  });

  it("keeps every subscore inside 0..100", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    expectNoBrokenNumbers(report);
  });

  it("splits the library into four exhaustive activity buckets", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const { active, aging, stale, archived } = report.counts;
    expect(active + aging + stale + archived).toBe(report.totalRepos);
  });

  it("never counts an archived repository as active", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const archived = mixedLibrary(100).filter((entry) => entry.archived === true).length;
    expect(report.counts.archived).toBe(archived);
    expect(report.counts.active).toBeLessThan(report.totalRepos - archived);
  });
});

describe("computeLibraryHealthReport - activity boundaries", () => {
  it("counts a repository pushed exactly 180 days ago as active", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/boundary", { pushedAt: daysAgo(180) })],
      { referenceDate: NOW },
    );
    expect(report.counts.active).toBe(1);
    expect(report.counts.aging).toBe(0);
  });

  it("counts a repository pushed 181 days ago as aging", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/boundary", { pushedAt: daysAgo(181) })],
      { referenceDate: NOW },
    );
    expect(report.counts.aging).toBe(1);
    expect(report.counts.active).toBe(0);
  });

  it("counts a repository pushed exactly 365 days ago as aging", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/boundary", { pushedAt: daysAgo(365) })],
      { referenceDate: NOW },
    );
    expect(report.counts.aging).toBe(1);
    expect(report.counts.stale).toBe(0);
  });

  it("counts a repository pushed 366 days ago as stale", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/boundary", { pushedAt: daysAgo(366) })],
      { referenceDate: NOW },
    );
    expect(report.counts.stale).toBe(1);
    expect(report.counts.aging).toBe(0);
  });

  it("treats a missing push date as unknown activity, not as active", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/unknown", { pushedAt: null })],
      { referenceDate: NOW },
    );
    expect(report.counts.active).toBe(0);
    expect(report.counts.aging).toBe(1);
  });

  it("ignores an unparseable push date instead of producing NaN", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/broken", { pushedAt: "not-a-date" })],
      { referenceDate: NOW },
    );
    expect(report.counts.aging).toBe(1);
    expectNoBrokenNumbers(report);
  });

  it("treats a future push date as active", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/future", { pushedAt: daysAgo(-30) })],
      { referenceDate: NOW },
    );
    expect(report.counts.active).toBe(1);
  });
});

describe("computeLibraryHealthReport - input hardening", () => {
  it("de-duplicates repositories whatever their casing", () => {
    const report = computeLibraryHealthReport(
      [repo("Acme/Dup"), repo("acme/dup"), repo("ACME/DUP")],
      { referenceDate: NOW },
    );
    expect(report.totalRepos).toBe(1);
  });

  it("keeps the first occurrence of a de-duplicated repository", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/kept", { language: "Rust" }), repo("acme/kept", { language: "Zig" })],
      { referenceDate: NOW },
    );
    expect(report.topLanguages).toEqual([{ name: "Rust", count: 1, percentage: 100 }]);
  });

  it("drops an entry without a usable name", () => {
    const report = computeLibraryHealthReport(
      [repo("   "), repo("acme/real")],
      { referenceDate: NOW },
    );
    expect(report.totalRepos).toBe(1);
  });

  it("treats a NaN tag count as no tag at all", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/nan", { tagsCount: Number.NaN })],
      { referenceDate: NOW },
    );
    expect(report.counts.tagged).toBe(0);
    expectNoBrokenNumbers(report);
  });

  it("treats a negative tag count as no tag at all", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/negative", { tagsCount: -4 })],
      { referenceDate: NOW },
    );
    expect(report.counts.tagged).toBe(0);
    expectNoBrokenNumbers(report);
  });

  it("treats an infinite tag count as no tag at all", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/infinite", { tagsCount: Number.POSITIVE_INFINITY })],
      { referenceDate: NOW },
    );
    expect(report.counts.tagged).toBe(0);
    expectNoBrokenNumbers(report);
  });

  it("survives a hostile input without a single broken number", () => {
    const hostile = [
      { fullName: "acme/hostile", stars: Number.NaN, tagsCount: Number.NEGATIVE_INFINITY },
      { fullName: "acme/hostile-2", stars: -1, pushedAt: "nonsense" },
    ] as unknown as LibraryHealthRepoInput[];
    const report = computeLibraryHealthReport(hostile, { referenceDate: NOW });
    expectNoBrokenNumbers(report);
    expect(report.totalRepos).toBe(2);
  });

  it("treats a noassertion license as missing", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/noassertion", { license: "noassertion" })],
      { referenceDate: NOW },
    );
    expect(report.counts.missingLicense).toBe(1);
  });

  it("treats a blank license as missing", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/blank", { license: "   " })],
      { referenceDate: NOW },
    );
    expect(report.counts.missingLicense).toBe(1);
  });
});

describe("computeLibraryHealthReport - diversity", () => {
  it("scores a single-language library at zero diversity", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/only", { language: "Rust" }), repo("acme/only-2", { language: "Rust" })],
      { referenceDate: NOW },
    );
    expect(report.subscores.diversity).toBe(0);
  });

  it("scores a library without any known language at zero diversity", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/unknown", { language: null }), repo("acme/unknown-2", { language: null })],
      { referenceDate: NOW },
    );
    expect(report.subscores.diversity).toBe(0);
  });

  it("scores an evenly spread library higher than a concentrated one", () => {
    const spread = computeLibraryHealthReport(
      ["A", "B", "C", "D"].map((language, index) =>
        repo("acme/spread-" + index, { language }),
      ),
      { referenceDate: NOW },
    );
    const concentrated = computeLibraryHealthReport(
      ["A", "A", "A", "A"].map((language, index) =>
        repo("acme/concentrated-" + index, { language }),
      ),
      { referenceDate: NOW },
    );
    expect(spread.subscores.diversity).toBeGreaterThan(concentrated.subscores.diversity);
  });

  it("groups languages case-insensitively", () => {
    const report = computeLibraryHealthReport(
      [repo("acme/case", { language: "TypeScript" }), repo("acme/case-2", { language: "typescript" })],
      { referenceDate: NOW },
    );
    expect(report.topLanguages).toHaveLength(1);
    expect(report.topLanguages[0].count).toBe(2);
  });
});

describe("computeLibraryHealthReport - languages", () => {
  it("sorts the languages by count", () => {
    const report = computeLibraryHealthReport(
      [
        repo("acme/a", { language: "Rust" }),
        repo("acme/b", { language: "Go" }),
        repo("acme/c", { language: "Go" }),
      ],
      { referenceDate: NOW },
    );
    expect(report.topLanguages.map((entry) => entry.name)).toEqual(["Go", "Rust"]);
    expect(report.topLanguages[0].count).toBe(2);
  });

  it("computes the language share against the library size", () => {
    const report = computeLibraryHealthReport(
      [
        repo("acme/a", { language: "Rust" }),
        repo("acme/b", { language: "Go" }),
        repo("acme/c", { language: "Go" }),
        repo("acme/d", { language: "Go" }),
      ],
      { referenceDate: NOW },
    );
    expect(report.topLanguages[0].percentage).toBe(75);
  });

  it("lists at most five languages", () => {
    const many = Array.from({ length: 12 }, (_, index) =>
      repo("acme/many-" + index, { language: "Lang" + index }),
    );
    const report = computeLibraryHealthReport(many, { referenceDate: NOW });
    expect(report.topLanguages).toHaveLength(LIBRARY_HEALTH_MAX_LANGUAGES);
  });
});

describe("computeLibraryHealthReport - actions", () => {
  it("returns at most five actions", () => {
    const report = computeLibraryHealthReport(neglectedLibrary(100), { referenceDate: NOW });
    expect(report.actions.length).toBeLessThanOrEqual(LIBRARY_HEALTH_MAX_ACTIONS);
    expect(report.actions).toHaveLength(5);
  });

  it("orders the actions by urgency before by impact", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const rank = { high: 0, medium: 1, low: 2 } as const;
    for (let index = 1; index < report.actions.length; index += 1) {
      const previous = report.actions[index - 1];
      const current = report.actions[index];
      expect(rank[previous.priority]).toBeLessThanOrEqual(rank[current.priority]);
      if (previous.priority === current.priority) {
        expect(previous.affectedCount).toBeGreaterThanOrEqual(current.affectedCount);
      }
    }
  });

  it("reports the archived repositories as a high priority action", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const action = report.actions.find((entry) => entry.id === "review-archived");
    expect(action).toBeDefined();
    expect(action?.priority).toBe("high");
    expect(action?.affectedCount).toBe(report.counts.archived);
  });

  it("counts the untagged repositories in the tagging action", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const action = report.actions.find((entry) => entry.id === "add-tags");
    expect(action?.affectedCount).toBe(report.totalRepos - report.counts.tagged);
  });

  it("counts the unfiled repositories in the collection action", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const action = report.actions.find((entry) => entry.id === "assign-collections");
    expect(action?.affectedCount).toBe(report.totalRepos - report.counts.collected);
  });

  it("never proposes an action that touches nothing", () => {
    const report = computeLibraryHealthReport(healthyLibrary(20), { referenceDate: NOW });
    for (const action of report.actions) {
      expect(action.affectedCount).toBeGreaterThan(0);
    }
  });

  it("explains the action with a number and a share", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const action = report.actions[0];
    expect(action.title.length).toBeGreaterThan(0);
    expect(action.detail).toContain(String(action.affectedCount));
    expect(action.detail).toContain("%");
  });

  it("gives every action a stable identifier", () => {
    const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });
    const ids = report.actions.map((action) => action.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("flags a dominant language as a diversity action", () => {
    const dominant = Array.from({ length: 10 }, (_, index) =>
      repo("acme/dominant-" + index, { language: "Rust" }),
    );
    const report = computeLibraryHealthReport(dominant, { referenceDate: NOW });
    const action = report.actions.find((entry) => entry.id === "diversify-languages");
    expect(action).toBeDefined();
    expect(action?.affectedCount).toBe(10);
  });
});

describe("computeLibraryHealthReport - locales", () => {
  it("localizes the action titles", () => {
    const english = computeLibraryHealthReport(mixedLibrary(100), {
      referenceDate: NOW,
      locale: "en",
    });
    const chinese = computeLibraryHealthReport(mixedLibrary(100), {
      referenceDate: NOW,
      locale: "zh-TW",
    });
    expect(english.actions[0].title).not.toBe(chinese.actions[0].title);
    expect(chinese.actions[0].title).toContain("專案");
  });

  it("falls back to English for an unknown locale", () => {
    const unknown = computeLibraryHealthReport(mixedLibrary(20), {
      referenceDate: NOW,
      locale: "xx-YY",
    });
    const english = computeLibraryHealthReport(mixedLibrary(20), {
      referenceDate: NOW,
      locale: "en",
    });
    expect(unknown.actions[0].title).toBe(english.actions[0].title);
  });

  it("resolves the supported locales", () => {
    expect(resolveLibraryHealthLocale("zh-TW")).toBe("zh-TW");
    expect(resolveLibraryHealthLocale("zh-TW")).toBe("zh-TW");
    expect(resolveLibraryHealthLocale("zh-CN")).toBe("zh-CN");
    expect(resolveLibraryHealthLocale("en")).toBe("en");
    expect(resolveLibraryHealthLocale("ja")).toBe("ja");
    expect(resolveLibraryHealthLocale("ko")).toBe("ko");
  });

  it("normalizes a sloppy locale tag", () => {
    expect(resolveLibraryHealthLocale("ZH_TW")).toBe("zh-TW");
    expect(resolveLibraryHealthLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveLibraryHealthLocale("zh-Hans")).toBe("zh-CN");
    expect(resolveLibraryHealthLocale("ja-JP")).toBe("ja");
    expect(resolveLibraryHealthLocale("")).toBe("en");
    expect(resolveLibraryHealthLocale(undefined)).toBe("en");
  });
});

describe("gradeForLibraryHealthScore", () => {
  it("maps the score onto the letter grades", () => {
    expect(gradeForLibraryHealthScore(100)).toBe("A+");
    expect(gradeForLibraryHealthScore(95)).toBe("A+");
    expect(gradeForLibraryHealthScore(94)).toBe("A");
    expect(gradeForLibraryHealthScore(85)).toBe("A");
    expect(gradeForLibraryHealthScore(84)).toBe("B");
    expect(gradeForLibraryHealthScore(70)).toBe("B");
    expect(gradeForLibraryHealthScore(69)).toBe("C");
    expect(gradeForLibraryHealthScore(55)).toBe("C");
    expect(gradeForLibraryHealthScore(54)).toBe("D");
    expect(gradeForLibraryHealthScore(0)).toBe("D");
  });
});

describe("formatLibraryHealthMarkdown", () => {
  const report = computeLibraryHealthReport(mixedLibrary(100), { referenceDate: NOW });

  it("writes the score and the grade", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).toContain("Health score");
    expect(markdown).toContain(String(report.score));
    expect(markdown).toContain("Health grade");
    expect(markdown).toContain(report.grade);
  });

  it("writes the three subscores", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).toContain("Maintenance activity");
    expect(markdown).toContain("Organization");
    expect(markdown).toContain("Language diversity");
  });

  it("writes the library overview", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).toContain("Library overview");
    expect(markdown).toContain("Archived");
    expect(markdown).toContain(String(report.counts.archived));
  });

  it("writes the language table", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).toContain("Top languages");
    expect(markdown).toContain("TypeScript");
  });

  it("writes the priority actions", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).toContain("Priority actions");
    expect(markdown).toContain("1.");
  });

  it("changes with the locale", () => {
    const english = formatLibraryHealthMarkdown(report, "en");
    const chinese = formatLibraryHealthMarkdown(report, "zh-TW");
    expect(english).not.toBe(chinese);
    expect(chinese).toContain("星標館藏健康度體檢報告");
  });

  it("renders every supported locale", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const markdown = formatLibraryHealthMarkdown(report, locale);
      expect(markdown.startsWith("# ")).toBe(true);
      expect(markdown).toContain(String(report.score));
    }
  });

  it("falls back to English for an unknown locale", () => {
    const markdown = formatLibraryHealthMarkdown(report, "xx");
    expect(markdown).toBe(formatLibraryHealthMarkdown(report, "en"));
  });

  it("never leaks the content of a personal note", () => {
    const secret = "PRIVATE-NOTE-CONTENT-MARKER";
    const noteCarrier = repo("acme/note", { hasPersonalNote: true });
    const withNote = [{ ...noteCarrier, personalNote: secret }] as unknown as LibraryHealthRepoInput[];
    const markdown = formatLibraryHealthMarkdown(
      computeLibraryHealthReport(withNote, { referenceDate: NOW }),
      "en",
    );
    expect(markdown).not.toContain(secret);
    expect(markdown).not.toContain("acme/note");
  });

  it("never leaks a repository name", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown).not.toContain("acme/mixed-");
  });

  it("is byte-identical for the same report", () => {
    expect(formatLibraryHealthMarkdown(report, "en")).toBe(
      formatLibraryHealthMarkdown(report, "en"),
    );
  });

  it("ends with a single trailing newline", () => {
    const markdown = formatLibraryHealthMarkdown(report, "en");
    expect(markdown.endsWith("\n")).toBe(true);
    expect(markdown.endsWith("\n\n")).toBe(false);
  });
});

describe("computeLibraryHealthReport - reference date", () => {
  it("accepts a Date and an ISO string alike", () => {
    const fromDate = computeLibraryHealthReport(mixedLibrary(20), { referenceDate: NOW });
    const fromString = computeLibraryHealthReport(mixedLibrary(20), {
      referenceDate: NOW.toISOString(),
    });
    expect(fromString).toEqual(fromDate);
  });

  it("moves a repository between buckets when the reference date moves", () => {
    const entries = [repo("acme/shift", { pushedAt: "2026-06-15T00:00:00.000Z" })];
    const early = computeLibraryHealthReport(entries, {
      referenceDate: "2026-07-01T00:00:00.000Z",
    });
    const late = computeLibraryHealthReport(entries, {
      referenceDate: "2027-09-01T00:00:00.000Z",
    });
    expect(early.counts.active).toBe(1);
    expect(late.counts.stale).toBe(1);
  });

  it("ignores an unusable reference date instead of failing", () => {
    const report = computeLibraryHealthReport(healthyLibrary(5), {
      referenceDate: "not-a-date",
    });
    expect(report.totalRepos).toBe(5);
    expectNoBrokenNumbers(report);
  });
});

describe("computeLibraryHealthReport - performance", () => {
  it("scores 5,000 synthetic stars well inside the CI budget", () => {
    const languages = ["TypeScript", "Rust", "Python", "Go", "Zig", "C++", null];
    const entries: LibraryHealthRepoInput[] = Array.from({ length: 5000 }, (_, index) => ({
      fullName: "acme/bench-" + index,
      language: languages[index % languages.length],
      archived: index % 5 === 0,
      pushedAt: daysAgo(index % 900),
      stars: index,
      hasPersonalNote: index % 3 === 0,
      tagsCount: index % 4,
      inCollection: index % 2 === 0,
      license: index % 8 === 0 ? null : "MIT",
    }));

    const runs: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      const started = performance.now();
      const report = computeLibraryHealthReport(entries, { referenceDate: NOW });
      runs.push(performance.now() - started);
      expect(report.totalRepos).toBe(5000);
      expectNoBrokenNumbers(report);
    }

    const sorted = [...runs].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    // The CI gate is deliberately loose: it catches a quadratic regression,
    // not a slow runner. The measured median is reported for the record.
    expect(median).toBeLessThan(250);
    // eslint-disable-next-line no-console
    console.log(
      "library health report: 5000 repos in " +
        median.toFixed(2) +
        " ms (runs: " +
        runs.map((run) => run.toFixed(2)).join(", ") +
        ")",
    );
  });
});

describe("locale resolution matches the app", () => {
  it.each(["zh", "zh-HK", "zh-MO", "zh_TW", "zh-Hant-HK", "zh-SG", "zh-Hans-CN", "en-GB", "ja-JP", "ko-KR", "fr", ""])(
    "%s",
    (tag) => {
      expect(resolveLibraryHealthLocale(tag)).toBe(normalizeLocale(tag, "en"));
    },
  );
  it("reads a bare zh as Simplified Chinese", () => {
    expect(resolveLibraryHealthLocale("zh")).toBe("zh-CN");
  });
});
