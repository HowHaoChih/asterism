import { describe, expect, it } from "vitest";
import {
  allocateLearningPathSlots,
  buildTopicLearningPath,
  escapeLearningPathMarkdown,
  formatLearningPathMarkdown,
  LEARNING_PATH_DEFAULT_MAX_STEPS,
  LEARNING_PATH_MAX_STEPS,
  LEARNING_PATH_REDACTED,
  maskLearningPathSecrets,
  normalizeLearningPathStars,
  resolveLearningPathLocale,
  type LearningPathOptions,
  type LearningPathRepoInput,
  type LearningPathStageGroup,
  type TopicLearningPathReport,
} from "../src/learningPathBuilder.ts";

/**
 * The fake credentials are assembled at runtime on purpose: a literal token in
 * this file would trip the repository push protection.
 */
const FAKE = {
  ghp: ["ghp", "_", "a1b2c3d4e5f6g7h8i9j0"].join(""),
  pat: ["github_pat", "_", "11ABCDEFG0abcdefghij"].join(""),
  sk: ["sk", "-", "abcdEFGH1234ijklMNOP5678"].join(""),
  google: ["AIza", "SyD3xQ0aZb7c9d1e2f3g4h5i6j7k8l9m0n1"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: ["Bearer", " ", "abcdefghijklmnopqrstuvwxyz012345"].join(""),
};

/** The reference date every deterministic test runs against. */
const NOW = "2026-12-24T00:00:00Z";
/** Well inside the 180 day window. */
const RECENT = "2026-11-20T00:00:00Z";
/** Far outside the 180 day window. */
const OLD = "2023-02-01T00:00:00Z";

function repo(
  fullName: string,
  overrides: Partial<LearningPathRepoInput> = {},
): LearningPathRepoInput {
  return { fullName, ...overrides };
}

function build(
  repos: readonly LearningPathRepoInput[],
  overrides: Partial<LearningPathOptions> = {},
): TopicLearningPathReport {
  return buildTopicLearningPath(repos, { now: NOW, ...overrides });
}

function steps(report: TopicLearningPathReport) {
  return report.stages.flatMap((stage) => stage.steps);
}

function stage(report: TopicLearningPathReport, id: string): LearningPathStageGroup {
  const found = report.stages.find((group) => group.stage === id);
  if (!found) throw new Error("missing stage " + id);
  return found;
}

/* ------------------------------------------------------------------ *
 * Empty input
 * ------------------------------------------------------------------ */

describe("learning path builder: empty input", () => {
  it("returns four empty stages for an empty shelf", () => {
    const report = build([]);
    expect(report.stages).toHaveLength(4);
    expect(report.stages.map((group) => group.stage)).toEqual([
      "foundations",
      "core",
      "deep_dive",
      "emerging",
    ]);
    expect(report.includedCount).toBe(0);
  });

  it("reports zero minutes for an empty shelf", () => {
    const report = build([]);
    expect(report.totalEstimatedMinutes).toBe(0);
    for (const group of report.stages) expect(group.estimatedMinutes).toBe(0);
  });

  it("counts an empty shelf as zero considered", () => {
    const report = build([]);
    expect(report.totalReposConsidered).toBe(0);
    expect(report.skippedArchivedCount).toBe(0);
  });

  it("writes a summary even when nothing was found", () => {
    const report = build([], { topicLabel: "rust" });
    expect(report.summaryText.length).toBeGreaterThan(0);
    expect(report.summaryText).toContain("rust");
  });

  it("still renders a complete syllabus for an empty shelf", () => {
    const markdown = formatLearningPathMarkdown(build([]));
    expect(markdown.split("\n").filter((line) => line.startsWith("## "))).toHaveLength(4);
  });
});

/* ------------------------------------------------------------------ *
 * Classification
 * ------------------------------------------------------------------ */

describe("learning path builder: stage classification", () => {
  it("puts a curated list into foundations", () => {
    const report = build([repo("acme/awesome-rust", { stars: 40000 })]);
    expect(stage(report, "foundations").steps.map((step) => step.fullName)).toEqual([
      "acme/awesome-rust",
    ]);
  });

  it("puts a guide-like description into foundations", () => {
    const report = build([
      repo("acme/thing", { description: "A step by step tutorial for beginners", stars: 9000 }),
    ]);
    expect(stage(report, "foundations").steps).toHaveLength(1);
  });

  it("puts a learning topic into foundations", () => {
    const report = build([
      repo("acme/thing", { topics: ["roadmap", "learning"], stars: 12000 }),
    ]);
    expect(stage(report, "foundations").steps).toHaveLength(1);
  });

  it("treats a standalone course number as foundations", () => {
    const report = build([repo("acme/rust-101", { stars: 7000 })]);
    expect(stage(report, "foundations").steps).toHaveLength(1);
  });

  it("does not read a number as a course number when it is glued to letters", () => {
    const report = build([
      repo("acme/tool1101x", { stars: 100, pushedAt: OLD, description: "utility" }),
    ]);
    expect(stage(report, "foundations").steps).toHaveLength(0);
  });

  it("puts a small recently pushed project into emerging", () => {
    const report = build([repo("acme/newthing", { stars: 120, pushedAt: RECENT })]);
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });

  it("keeps a small stale project out of emerging", () => {
    const report = build([repo("acme/quiet", { stars: 120, pushedAt: OLD })]);
    expect(stage(report, "emerging").steps).toHaveLength(0);
    expect(stage(report, "deep_dive").steps).toHaveLength(1);
  });

  it("puts an experimental topic into emerging", () => {
    const report = build([
      repo("acme/lab", { topics: ["experimental"], stars: 8000, pushedAt: OLD }),
    ]);
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });

  it("puts a preview tag into emerging", () => {
    const report = build([repo("acme/lab", { tags: ["preview"], stars: 300 })]);
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });

  it("reads an alpha marker in the name into emerging", () => {
    const report = build([repo("acme/alpha-core", { stars: 300 })]);
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });

  it("does not read a word that merely starts with alpha as an alpha marker", () => {
    const report = build([
      repo("acme/alphavantage", { stars: 300, pushedAt: OLD, description: "quotes" }),
    ]);
    expect(stage(report, "emerging").steps).toHaveLength(0);
  });

  it("puts a very starred project into core", () => {
    const report = build([repo("acme/framework", { stars: 5200 })]);
    expect(stage(report, "core").steps).toHaveLength(1);
  });

  it("puts a mid starred project with a homepage into core", () => {
    const report = build([repo("acme/framework", { stars: 2400, hasHomepage: true })]);
    expect(stage(report, "core").steps).toHaveLength(1);
  });

  it("puts a mid starred actively maintained project into core", () => {
    const report = build([repo("acme/framework", { stars: 2600, pushedAt: RECENT })]);
    expect(stage(report, "core").steps).toHaveLength(1);
  });

  it("keeps a small actively maintained project in the emerging stage", () => {
    const report = build([repo("acme/framework", { stars: 2400, pushedAt: RECENT })]);
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });

  it("keeps a mid starred idle project in the deep dive stage", () => {
    const report = build([repo("acme/framework", { stars: 2400, pushedAt: OLD })]);
    expect(stage(report, "core").steps).toHaveLength(0);
    expect(stage(report, "deep_dive").steps).toHaveLength(1);
  });

  it("puts an ordinary tool into the deep dive stage", () => {
    const report = build([repo("acme/tool", { stars: 900, pushedAt: OLD })]);
    expect(stage(report, "deep_dive").steps).toHaveLength(1);
  });

  it("always writes the four stages in reading order", () => {
    const report = build([
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/core-x", { stars: 6000 }),
      repo("acme/tool-x", { stars: 300, pushedAt: OLD }),
      repo("acme/new-x", { stars: 100, pushedAt: RECENT }),
    ]);
    expect(report.stages.map((group) => group.stage)).toEqual([
      "foundations",
      "core",
      "deep_dive",
      "emerging",
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * Ordering
 * ------------------------------------------------------------------ */

describe("learning path builder: ordering", () => {
  it("sorts a stage by stars, most starred first", () => {
    const report = build([
      repo("acme/small", { stars: 100, pushedAt: OLD }),
      repo("acme/big", { stars: 800, pushedAt: OLD }),
      repo("acme/medium", { stars: 400, pushedAt: OLD }),
    ]);
    const order = stage(report, "deep_dive").steps.map((step) => step.fullName);
    expect(order).toEqual(["acme/big", "acme/medium", "acme/small"]);
  });

  it("breaks a star tie with the repository name", () => {
    const report = build([
      repo("acme/zeta", { stars: 500, pushedAt: OLD }),
      repo("acme/aaa", { stars: 500, pushedAt: OLD }),
      repo("acme/mmm", { stars: 500, pushedAt: OLD }),
    ]);
    const order = stage(report, "deep_dive").steps.map((step) => step.fullName);
    expect(order).toEqual(["acme/aaa", "acme/mmm", "acme/zeta"]);
  });

  it("numbers the whole path from one without a gap", () => {
    const report = build([
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/core-x", { stars: 6000 }),
      repo("acme/tool-x", { stars: 300, pushedAt: OLD }),
      repo("acme/new-x", { stars: 100, pushedAt: RECENT }),
    ]);
    const numbers = steps(report).map((step) => step.order);
    expect(numbers).toEqual([1, 2, 3, 4]);
  });

  it("groups the steps by stage in the order of the path", () => {
    const report = build([
      repo("acme/tool-x", { stars: 300, pushedAt: OLD }),
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/new-x", { stars: 100, pushedAt: RECENT }),
    ]);
    const stageOrder = steps(report).map((step) => step.stage);
    expect(stageOrder).toEqual(["foundations", "deep_dive", "emerging"]);
  });

  it("counts the steps it kept", () => {
    const report = build([
      repo("acme/a", { stars: 100, pushedAt: OLD }),
      repo("acme/b", { stars: 200, pushedAt: OLD }),
    ]);
    expect(report.includedCount).toBe(steps(report).length);
  });
});

/* ------------------------------------------------------------------ *
 * Archived projects
 * ------------------------------------------------------------------ */

describe("learning path builder: archived projects", () => {
  it("leaves archived projects out by default", () => {
    const report = build([
      repo("acme/old", { stars: 400, pushedAt: OLD, archived: true }),
      repo("acme/live", { stars: 400, pushedAt: OLD }),
    ]);
    expect(steps(report).map((step) => step.fullName)).toEqual(["acme/live"]);
  });

  it("counts the archived projects it left out", () => {
    const report = build([
      repo("acme/old", { archived: true }),
      repo("acme/older", { archived: true }),
      repo("acme/live"),
    ]);
    expect(report.skippedArchivedCount).toBe(2);
  });

  it("keeps archived projects when the caller asks for them", () => {
    const report = build(
      [
        repo("acme/old", { stars: 400, pushedAt: OLD, archived: true }),
        repo("acme/live", { stars: 400, pushedAt: OLD }),
      ],
      { includeArchived: true },
    );
    expect(report.includedCount).toBe(2);
    expect(report.skippedArchivedCount).toBe(0);
  });

  it("counts every project the caller handed over", () => {
    const report = build([repo("acme/a"), repo("acme/b", { archived: true })]);
    expect(report.totalReposConsidered).toBe(2);
  });
});

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

describe("learning path builder: limits", () => {
  function shelf(count: number): LearningPathRepoInput[] {
    const out: LearningPathRepoInput[] = [];
    for (let index = 0; index < count; index++) {
      out.push(repo("acme/tool-" + String(index).padStart(4, "0"), {
        stars: 100 + index,
        pushedAt: OLD,
      }));
    }
    return out;
  }

  it("writes at most the requested number of steps", () => {
    const report = build(shelf(40), { maxSteps: 5 });
    expect(report.includedCount).toBe(5);
  });

  it("numbers the kept steps without a gap", () => {
    const report = build(shelf(40), { maxSteps: 5 });
    expect(steps(report).map((step) => step.order)).toEqual([1, 2, 3, 4, 5]);
  });

  it("caps the path at sixty steps", () => {
    const report = build(shelf(120), { maxSteps: 500 });
    expect(report.includedCount).toBeLessThanOrEqual(LEARNING_PATH_MAX_STEPS);
  });

  it("keeps the whole shelf when the limit is larger than the shelf", () => {
    const report = build(shelf(6), { maxSteps: 60 });
    expect(report.includedCount).toBe(6);
  });

  it("writes twenty four steps by default", () => {
    const report = build(shelf(40));
    expect(report.includedCount).toBe(LEARNING_PATH_DEFAULT_MAX_STEPS);
  });

  it("keeps at least one step when the limit is one", () => {
    const report = build(shelf(10), { maxSteps: 1 });
    expect(report.includedCount).toBe(1);
  });

  it("never writes a negative number of steps", () => {
    const report = build(shelf(10), { maxSteps: -5 });
    expect(report.includedCount).toBeGreaterThan(0);
  });

  it("keeps every stage represented when the limit allows it", () => {
    const report = build(
      [
        repo("acme/awesome-a", { stars: 5000 }),
        repo("acme/core-a", { stars: 6000 }),
        repo("acme/tool-a", { stars: 300, pushedAt: OLD }),
        repo("acme/new-a", { stars: 100, pushedAt: RECENT }),
      ],
      { maxSteps: 4 },
    );
    for (const group of report.stages) expect(group.steps.length).toBeGreaterThan(0);
  });

  it("shares the slots over the stages in proportion to their size", () => {
    const slots = allocateLearningPathSlots([10, 2, 2, 2], 8);
    expect(slots.reduce((sum, value) => sum + value, 0)).toBe(8);
    expect(slots[0]).toBeGreaterThan(slots[1]);
  });

  it("keeps one slot per stage when the limit allows it", () => {
    const slots = allocateLearningPathSlots([10, 2, 2, 2], 4);
    expect(slots).toEqual([1, 1, 1, 1]);
  });

  it("gives the slots to the first stages when the limit is too small", () => {
    const slots = allocateLearningPathSlots([10, 2, 2, 2], 2);
    expect(slots).toEqual([1, 1, 0, 0]);
  });
});

/* ------------------------------------------------------------------ *
 * Estimated time
 * ------------------------------------------------------------------ */

describe("learning path builder: estimated time", () => {
  it("writes a positive whole number of minutes for every step", () => {
    const report = build([
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/core-x", { stars: 6000 }),
      repo("acme/tool-x", { stars: 300, pushedAt: OLD }),
      repo("acme/new-x", { stars: 100, pushedAt: RECENT }),
    ]);
    for (const step of steps(report)) {
      expect(Number.isInteger(step.estimatedMinutes)).toBe(true);
      expect(step.estimatedMinutes).toBeGreaterThan(0);
      expect([20, 45, 60, 90]).toContain(step.estimatedMinutes);
    }
  });

  it("adds up the minutes of every stage", () => {
    const report = build([
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/awesome-y", { stars: 900 }),
      repo("acme/core-x", { stars: 6000 }),
    ]);
    for (const group of report.stages) {
      const sum = group.steps.reduce((total, step) => total + step.estimatedMinutes, 0);
      expect(group.estimatedMinutes).toBe(sum);
    }
  });

  it("adds up the minutes of the whole path", () => {
    const report = build([
      repo("acme/awesome-x", { stars: 5000 }),
      repo("acme/core-x", { stars: 6000 }),
      repo("acme/tool-x", { stars: 300, pushedAt: OLD }),
    ]);
    const sum = steps(report).reduce((total, step) => total + step.estimatedMinutes, 0);
    expect(report.totalEstimatedMinutes).toBe(sum);
  });

  it("adds up the minutes of the stages into the total", () => {
    const report = build([repo("acme/a", { stars: 100, pushedAt: OLD })]);
    const sum = report.stages.reduce((total, group) => total + group.estimatedMinutes, 0);
    expect(report.totalEstimatedMinutes).toBe(sum);
  });
});

/* ------------------------------------------------------------------ *
 * Safety
 * ------------------------------------------------------------------ */

describe("learning path builder: safety", () => {
  it("removes a repository that is listed twice in a different case", () => {
    const report = build([
      repo("Acme/Thing", { stars: 100, pushedAt: OLD }),
      repo("acme/thing", { stars: 100, pushedAt: OLD }),
    ]);
    expect(report.includedCount).toBe(1);
  });

  it("keeps the first of two repositories that differ in case", () => {
    const report = build([
      repo("acme/thing", { stars: 111, pushedAt: OLD }),
      repo("ACME/Thing", { stars: 222, pushedAt: OLD }),
    ]);
    expect(steps(report)[0].fullName).toBe("acme/thing");
    expect(steps(report)[0].stars).toBe(111);
  });

  it("skips a name that is not a repository reference", () => {
    const report = build([
      repo("not-a-reference"),
      repo("owner/repo/extra"),
      repo("owner/"),
      repo("/repo"),
      repo(""),
    ]);
    expect(report.includedCount).toBe(0);
  });

  it("skips the names that would poison a prototype chain", () => {
    const report = build([
      repo("__proto__/repo"),
      repo("owner/__proto__"),
      repo("constructor/repo"),
      repo("owner/constructor"),
      repo("owner/prototype"),
    ]);
    expect(report.includedCount).toBe(0);
  });

  it("leaves the prototype chain alone", () => {
    build([repo("__proto__/repo"), repo("owner/constructor")]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys({}).length).toBe(0);
  });

  it("reads a broken star count as zero", () => {
    const report = build([repo("acme/a", { stars: Number.NaN })]);
    expect(steps(report)[0].stars).toBe(0);
  });

  it("reads an infinite star count as zero", () => {
    const report = build([repo("acme/a", { stars: Number.POSITIVE_INFINITY })]);
    expect(steps(report)[0].stars).toBe(0);
  });

  it("reads a negative star count as zero", () => {
    const report = build([repo("acme/a", { stars: -12 })]);
    expect(steps(report)[0].stars).toBe(0);
  });

  it("reads a missing star count as zero", () => {
    const report = build([repo("acme/a")]);
    expect(steps(report)[0].stars).toBe(0);
  });

  it("writes no broken number into the report", () => {
    const report = build([
      repo("acme/a", { stars: Number.NaN }),
      repo("acme/b", { stars: Number.POSITIVE_INFINITY }),
      repo("acme/c", { stars: -1 }),
    ]);
    const json = JSON.stringify(report);
    expect(json).not.toContain("NaN");
    expect(json).not.toContain("Infinity");
    for (const step of steps(report)) {
      expect(Number.isFinite(step.stars)).toBe(true);
      expect(Number.isFinite(step.estimatedMinutes)).toBe(true);
    }
  });

  it("reads a broken star count as zero through the helper", () => {
    expect(normalizeLearningPathStars(Number.NaN)).toBe(0);
    expect(normalizeLearningPathStars(Number.POSITIVE_INFINITY)).toBe(0);
    expect(normalizeLearningPathStars(-3)).toBe(0);
    expect(normalizeLearningPathStars(12.7)).toBe(12);
  });

  it("never writes the private note of the reader", () => {
    const report = build([
      repo("acme/a", {
        stars: 100,
        pushedAt: OLD,
        personalNote: "private: only for my own eyes, secret plan 42",
      }),
    ]);
    const json = JSON.stringify(report);
    expect(json).not.toContain("private");
    expect(json).not.toContain("secret plan 42");
  });

  it("never writes the private note into the syllabus", () => {
    const markdown = formatLearningPathMarkdown(
      build([
        repo("acme/a", {
          stars: 100,
          pushedAt: OLD,
          personalNote: "private: only for my own eyes",
        }),
      ]),
    );
    expect(markdown).not.toContain("private");
    expect(markdown).not.toContain("only for my own eyes");
  });
});

/* ------------------------------------------------------------------ *
 * Markdown syllabus
 * ------------------------------------------------------------------ */

describe("learning path builder: markdown syllabus", () => {
  const report = build(
    [
      repo("acme/awesome-rust", { stars: 40000, language: "Rust" }),
      repo("acme/tokio", { stars: 25000, language: "Rust" }),
      repo("acme/lab", { stars: 120, language: "Rust", pushedAt: RECENT }),
    ],
    { topicLabel: "rust" },
  );
  const markdown = formatLearningPathMarkdown(report);

  it("starts with a title that holds the topic", () => {
    expect(markdown.startsWith("# ")).toBe(true);
    expect(markdown).toContain("rust");
  });

  it("writes a heading for every stage", () => {
    expect(markdown.split("\n").filter((line) => line.startsWith("## "))).toHaveLength(4);
  });

  it("writes the standard repository link of every step", () => {
    for (const step of steps(report)) {
      expect(markdown).toContain("https://github.com/" + step.fullName);
    }
  });

  it("writes no other address than the standard repository link", () => {
    const links = markdown.match(/https?:\/\/[^)\s]+/g) ?? [];
    for (const link of links) {
      expect(link.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("numbers the steps of the syllabus", () => {
    expect(markdown).toContain("1. **[acme/awesome-rust]");
  });

  it("writes the estimated time of every stage", () => {
    expect(markdown).toContain("Estimated time");
  });

  it("writes the language of a step when it is known", () => {
    expect(markdown).toContain("Language: Rust");
  });

  it("escapes the characters that would break the markup", () => {
    const tricky = formatLearningPathMarkdown(
      build([repo("acme/a", { stars: 100, pushedAt: OLD })], {
        topicLabel: "a *topic* with [brackets]",
      }),
    );
    expect(tricky).toContain("\\*topic\\*");
    expect(tricky).toContain("\\[brackets\\]");
  });

  it("masks a credential hidden in the language", () => {
    const leaky = formatLearningPathMarkdown(
      build([repo("acme/a", { stars: 100, pushedAt: OLD, language: FAKE.ghp })], {
        topicLabel: "safe",
      }),
    );
    expect(leaky).not.toContain(FAKE.ghp);
    expect(leaky).toContain(LEARNING_PATH_REDACTED);
  });

  it("masks a credential hidden in the topic name", () => {
    const leaky = formatLearningPathMarkdown(
      build([repo("acme/a", { stars: 100, pushedAt: OLD })], { topicLabel: FAKE.sk }),
    );
    expect(leaky).not.toContain(FAKE.sk);
  });

  it("masks every credential shape it knows", () => {
    for (const secret of [FAKE.ghp, FAKE.pat, FAKE.sk, FAKE.google, FAKE.aws, FAKE.bearer]) {
      expect(maskLearningPathSecrets("token " + secret + " end")).not.toContain(secret);
    }
  });

  it("leaves a repository with a credential shaped name out of the path", () => {
    const report = build([repo("acme/" + FAKE.ghp)]);
    expect(report.includedCount).toBe(0);
  });

  it("escapes the markup of a free text", () => {
    expect(escapeLearningPathMarkdown("a *b* [c]")).toBe("a \\*b\\* \\[c\\]");
  });

  it("writes the summary of the report", () => {
    expect(markdown).toContain(report.summaryText);
  });
});

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

describe("learning path builder: locales", () => {
  const shelf = [
    repo("acme/awesome-rust", { stars: 40000 }),
    repo("acme/tokio", { stars: 25000 }),
    repo("acme/tool", { stars: 900, pushedAt: OLD }),
    repo("acme/lab", { stars: 120, pushedAt: RECENT }),
  ];

  it("writes every stage title in the chosen language", () => {
    const report = build(shelf, { locale: "zh-TW" });
    expect(stage(report, "foundations").title).toBe("基礎入門與地圖");
  });

  it("writes the traditional Chinese titles", () => {
    const report = build(shelf, { locale: "zh-TW" });
    expect(stage(report, "core").title).toBe("核心框架與主力工具");
    expect(stage(report, "deep_dive").title).toBe("實戰生態與進階工具");
    expect(stage(report, "emerging").title).toBe("前沿探索與新銳訊號");
  });

  it("writes the simplified Chinese titles", () => {
    const report = build(shelf, { locale: "zh-CN" });
    expect(stage(report, "foundations").title).toBe("基础入门与地图");
    expect(stage(report, "core").title).toBe("核心框架与主力工具");
  });

  it("writes the Japanese titles", () => {
    const report = build(shelf, { locale: "ja" });
    expect(stage(report, "foundations").title).toBe("基礎入門と全体像");
  });

  it("writes the Korean titles", () => {
    const report = build(shelf, { locale: "ko" });
    expect(stage(report, "foundations").title).toBe("기초 입문과 지도");
  });

  it("writes the English titles", () => {
    const report = build(shelf, { locale: "en" });
    expect(stage(report, "foundations").title).toBe("Foundations & Guides");
    expect(stage(report, "core").title).toBe("Core Frameworks");
  });

  it("falls back to English for an unknown language", () => {
    const report = build(shelf, { locale: "fr" });
    expect(report.locale).toBe("en");
    expect(stage(report, "foundations").title).toBe("Foundations & Guides");
  });

  it("falls back to English for a missing language", () => {
    expect(build(shelf).locale).toBe("en");
  });

  it("resolves the language codes it knows", () => {
    expect(resolveLearningPathLocale("zh-TW")).toBe("zh-TW");
    expect(resolveLearningPathLocale("zh_CN")).toBe("zh-CN");
    expect(resolveLearningPathLocale("zh")).toBe("zh-TW");
    expect(resolveLearningPathLocale("JA-JP")).toBe("ja");
    expect(resolveLearningPathLocale("ko-KR")).toBe("ko");
    expect(resolveLearningPathLocale("de")).toBe("en");
    expect(resolveLearningPathLocale("")).toBe("en");
  });

  it("keeps the four stages in every language", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const report = build(shelf, { locale });
      expect(report.stages).toHaveLength(4);
      expect(report.stages.map((group) => group.stage)).toEqual([
        "foundations",
        "core",
        "deep_dive",
        "emerging",
      ]);
    }
  });

  it("gives a different text to every language", () => {
    const texts = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(
      (locale) => build(shelf, { locale }).summaryText,
    );
    expect(new Set(texts).size).toBe(5);
  });

  it("gives a topic name to every language", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const report = build([], { locale });
      expect(report.topicLabel.length).toBeGreaterThan(0);
    }
  });

  it("writes a reason for every step in the chosen language", () => {
    const report = build(shelf, { locale: "ja" });
    for (const step of steps(report)) expect(step.rationale.length).toBeGreaterThan(0);
  });

  it("keeps the internal names out of the visible text", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const report = build(shelf, { locale, topicLabel: "rust" });
      const visible = [
        report.summaryText,
        ...report.stages.map((group) => group.title + " " + group.description),
        ...steps(report).map((step) => step.rationale),
      ].join(" ");
      expect(visible).not.toContain("foundations");
      expect(visible).not.toContain("deep_dive");
      expect(visible).not.toContain("emerging");
    }
  });
});

/* ------------------------------------------------------------------ *
 * Determinism
 * ------------------------------------------------------------------ */

describe("learning path builder: determinism", () => {
  const shelf = [
    repo("acme/awesome-rust", { stars: 40000 }),
    repo("acme/tokio", { stars: 25000 }),
    repo("acme/tool", { stars: 900, pushedAt: OLD }),
    repo("acme/lab", { stars: 120, pushedAt: RECENT }),
  ];

  it("writes the same report for the same shelf", () => {
    expect(JSON.stringify(build(shelf))).toBe(JSON.stringify(build(shelf)));
  });

  it("writes the same syllabus for the same shelf", () => {
    expect(formatLearningPathMarkdown(build(shelf))).toBe(
      formatLearningPathMarkdown(build(shelf)),
    );
  });

  it("does not change the shelf it was given", () => {
    const before = JSON.stringify(shelf);
    build(shelf);
    expect(JSON.stringify(shelf)).toBe(before);
  });

  it("reads the recent window from the reference date", () => {
    const early = build([repo("acme/lab", { stars: 120, pushedAt: "2026-01-01T00:00:00Z" })], {
      now: "2026-03-01T00:00:00Z",
    });
    const late = build([repo("acme/lab", { stars: 120, pushedAt: "2026-01-01T00:00:00Z" })], {
      now: NOW,
    });
    expect(stage(early, "emerging").steps).toHaveLength(1);
    expect(stage(late, "emerging").steps).toHaveLength(0);
  });

  it("accepts a date object as the reference date", () => {
    const report = build([repo("acme/lab", { stars: 120, pushedAt: RECENT })], {
      now: new Date("2026-12-24T00:00:00Z"),
    });
    expect(stage(report, "emerging").steps).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * Scale
 * ------------------------------------------------------------------ */

describe("learning path builder: scale", () => {
  it("builds a path of two thousand projects in well under a quarter of a second", () => {
    const shelf: LearningPathRepoInput[] = [];
    for (let index = 0; index < 2000; index++) {
      const stars = (index * 37) % 9000;
      const isGuide = index % 7 === 0;
      shelf.push(
        repo("acme/project-" + String(index).padStart(4, "0"), {
          stars,
          language: "Rust",
          pushedAt: index % 3 === 0 ? RECENT : OLD,
          description: isGuide ? "a tutorial and roadmap for the topic" : "a tool for the topic",
          topics: isGuide ? ["tutorial"] : ["tooling"],
          hasHomepage: index % 2 === 0,
        }),
      );
    }
    // One warm up round, so the number reports the steady cost and not the
    // cost of the first run through the interpreter.
    buildTopicLearningPath(shelf, { now: NOW, locale: "zh-TW" });
    const samples: number[] = [];
    let report = buildTopicLearningPath(shelf, { now: NOW, locale: "zh-TW" });
    for (let round = 0; round < 5; round++) {
      const started = performance.now();
      report = buildTopicLearningPath(shelf, { now: NOW, locale: "zh-TW" });
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const elapsed = samples[Math.floor(samples.length / 2)];
    console.log(
      "2k learning path build: median " +
        elapsed.toFixed(2) +
        " ms (runs " +
        samples.map((value) => value.toFixed(1)).join(", ") +
        ")",
    );
    expect(elapsed).toBeLessThan(250);
    expect(report.includedCount).toBeGreaterThan(0);
    expect(report.stages).toHaveLength(4);
  });

  it("writes a syllabus of two thousand projects without a broken number", () => {
    const shelf: LearningPathRepoInput[] = [];
    for (let index = 0; index < 2000; index++) {
      shelf.push(repo("acme/p-" + String(index), { stars: index, pushedAt: OLD }));
    }
    const report = buildTopicLearningPath(shelf, { now: NOW, maxSteps: 60 });
    const markdown = formatLearningPathMarkdown(report);
    expect(markdown).not.toContain("NaN");
    expect(markdown).not.toContain("Infinity");
    expect(markdown).not.toContain("undefined");
  });
});
