/** The weekly plan with spaced reviews: what is due, what gives way to it, and what stays out. */
import { describe, expect, it } from "vitest";
import { gradeSpacedReview, snoozeSpacedReview, type SpacedReviewItemInput } from "../src/spacedReview.ts";
import {
  WEEKLY_REVIEW_LOCALES,
  WEEKLY_REVIEW_SECTION_LIMITS,
  buildWeeklyReviewPlan,
  computeWeeklyReviewProgress,
  formatWeeklyReviewDueCounts,
  formatWeeklyReviewMarkdown,
  parseWeeklyReviewActionId,
  type WeeklyReviewOptions,
  type WeeklyReviewPlan,
  type WeeklyReviewProjectInput,
  type WeeklyReviewQueueInput,
  type WeeklyReviewSectionId,
} from "../src/weeklyReviewPlanner.ts";

/** A Thursday; its week runs from 2026-12-21 to 2026-12-27. */
const NOW = "2026-12-24T12:00:00Z";
const daysAgo = (days: number) => new Date(Date.parse(NOW) - days * 86_400_000).toISOString();

const review = (fullName: string, patch: Partial<SpacedReviewItemInput> = {}): SpacedReviewItemInput => ({
  fullName,
  keptAt: daysAgo(40),
  lastReviewedAt: daysAgo(10),
  reviewCount: 2,
  confidence: "good",
  level: 2,
  streak: 2,
  dueOn: "2026-12-24",
  ...patch,
});
const queued = (fullName: string, patch: Partial<WeeklyReviewQueueInput> = {}): WeeklyReviewQueueInput => ({
  fullName,
  status: "queued",
  addedAt: daysAgo(30),
  updatedAt: daysAgo(30),
  ...patch,
});
/** A project that needs nothing. */
const project = (fullName: string, patch: Partial<WeeklyReviewProjectInput> = {}): WeeklyReviewProjectInput => ({
  fullName,
  starredAt: daysAgo(60),
  hasNote: true,
  hasDecision: true,
  pushedAt: daysAgo(2),
  createdAt: daysAgo(900),
  description: "A fine project",
  topics: ["one", "two", "three"],
  license: "MIT",
  homepage: "https://example.com",
  stars: 1000,
  forks: 200,
  openIssues: 5,
  ...patch,
});

interface Input {
  projects?: WeeklyReviewProjectInput[];
  queue?: WeeklyReviewQueueInput[];
  spacedReviews?: readonly SpacedReviewItemInput[] | null;
}
const plan = (input: Input, options: WeeklyReviewOptions = {}) =>
  buildWeeklyReviewPlan(input, { referenceDate: NOW, locale: "en", ...options });
const section = (result: WeeklyReviewPlan, id: WeeklyReviewSectionId) =>
  result.sections.find((entry) => entry.id === id);
const names = (result: WeeklyReviewPlan, id: WeeklyReviewSectionId = "review") =>
  section(result, id)?.actions.map((action) => action.fullName);

describe("reviews that are due", () => {
  it("lists overdue, today and later this week in that order, and leaves next week out", () => {
    const result = plan({
      spacedReviews: [
        review("acme/next-week", { dueOn: "2026-12-28" }),
        review("acme/sunday", { dueOn: "2026-12-27" }),
        review("acme/today"),
        review("acme/late", { dueOn: "2026-12-14" }),
        review("acme/yesterday", { dueOn: "2026-12-23", lastReviewedAt: null, reviewCount: 0 }),
      ],
    });
    expect(section(result, "review")!.actions.map(({ fullName, detail }) => [fullName, detail])).toEqual([
      ["acme/late", "10 days overdue · Last reviewed 2026-12-14"],
      ["acme/yesterday", "1 day overdue · Not reviewed yet"],
      ["acme/today", "Due today · Last reviewed 2026-12-14"],
      ["acme/sunday", "Due 2026-12-27 · Last reviewed 2026-12-14"],
    ]);
    expect(section(result, "review")).toMatchObject({
      title: "Reviews due",
      totalCandidates: 4,
      leftOutCount: 0,
      dueCounts: { overdue: 2, dueToday: 1, laterThisWeek: 1 },
    });
  });

  it("puts the weaker memory first on the same day, as the reading queue does", () => {
    const spacedReviews = (["easy", "good", "hard", "again"] as const).map((confidence) =>
      review(`acme/${confidence}`, { confidence }),
    );
    expect(names(plan({ spacedReviews }))).toEqual(["acme/again", "acme/hard", "acme/good", "acme/easy"]);
  });

  it("puts a project in use first, and a security release before any review", () => {
    const secure = project("acme/secure", {
      releases: [{ tagName: "v1.0.1", publishedAt: daysAgo(1), excerpt: "Fixes CVE-2026-0001, a security vulnerability" }],
    });
    const result = plan({
      projects: [project("acme/used", { usageStatus: "using" }), secure],
      spacedReviews: [review("acme/late", { dueOn: "2026-12-20" }), review("acme/used"), review("acme/ancient", { dueOn: "2025-01-01" })],
    });
    expect(names(result)).toEqual(["acme/used", "acme/ancient", "acme/late"]);
    expect(result.focus[0]!.reason).toBe("security_release");
  });

  it("follows the interval when no day is stored", () => {
    const due = (level: number, reviewedDaysAgo: number) =>
      plan({ spacedReviews: [review("acme/x", { dueOn: null, level, lastReviewedAt: daysAgo(reviewedDaysAgo) })] })
        .sections[0]!.dueCounts;
    expect(due(2, 8)).toEqual({ overdue: 1, dueToday: 0, laterThisWeek: 0 });
    expect(due(2, 7)).toEqual({ overdue: 0, dueToday: 1, laterThisWeek: 0 });
    expect(due(2, 5)).toEqual({ overdue: 0, dueToday: 0, laterThisWeek: 1 });
    expect(due(3, 8)).toEqual({ overdue: 0, dueToday: 0, laterThisWeek: 0 });
  });

  it("counts the days on the calendar of the reader", () => {
    // Already the 25th in Taipei.
    const late = { referenceDate: "2026-12-24T20:00:00Z" };
    const input = { spacedReviews: [review("acme/x", { dueOn: "2026-12-25" })] };
    expect(section(plan(input, late), "review")!.dueCounts).toMatchObject({ dueToday: 0, laterThisWeek: 1 });
    expect(section(plan(input, { ...late, utcOffsetMinutes: 480 }), "review")!.dueCounts).toMatchObject({
      dueToday: 1,
      laterThisWeek: 0,
    });
  });

  it("caps the section and counts everything that is due", () => {
    const spacedReviews = Array.from({ length: 12 }, (_, i) => review(`acme/p${i}`));
    const { actions, leftOutCount, dueCounts } = section(plan({ spacedReviews }), "review")!;
    expect(actions).toHaveLength(WEEKLY_REVIEW_SECTION_LIMITS.review);
    expect(leftOutCount).toBe(12 - WEEKLY_REVIEW_SECTION_LIMITS.review);
    expect(dueCounts!.dueToday).toBe(12);
  });
});

describe("the reading queue next to it", () => {
  it("asks about a project once: its review stands for the waiting time", () => {
    const result = plan({
      queue: [queued("Acme/Due"), queued("acme/unscheduled"), queued("acme/idle", { status: "reading" })],
      spacedReviews: [review("acme/due"), review("ACME/idle", { dueOn: "2026-12-01" })],
    });
    expect(names(result)).toEqual(["ACME/idle", "acme/due"]);
    expect(names(result, "queue")).toEqual(["acme/unscheduled"]);
  });

  it("does not bring a project back that is snoozed or scheduled for later", () => {
    const options = { referenceDate: NOW };
    const result = plan({
      queue: [queued("acme/snoozed"), queued("acme/known")],
      spacedReviews: [
        snoozeSpacedReview(review("acme/snoozed"), { ...options, days: 7 }),
        gradeSpacedReview(review("acme/known"), "easy", options),
      ],
    });
    expect(result.actions).toEqual([]);
    expect(result.isEmpty).toBe(false);
    // Nothing is left for the queue to say, so its step is gone.
    expect(result.sections.map(({ id }) => id)).toEqual(["review", "notes", "stale", "risk"]);
  });

  it("keeps a review that was snoozed until later this week", () => {
    const snoozed = snoozeSpacedReview(review("acme/x"), { referenceDate: NOW, days: 3 });
    expect(section(plan({ spacedReviews: [snoozed] }), "review")!.actions[0]!.detail).toContain("Due 2026-12-27");
  });

  it("stays as it was for callers without spaced reviews", () => {
    const input = { projects: [project("acme/old", { archived: true })], queue: [queued("acme/waits")] };
    const before = plan(input);
    expect(before.sections.map(({ id }) => id)).toEqual(["queue", "notes", "stale", "risk"]);
    expect(names(before, "queue")).toEqual(["acme/waits"]);
    expect(before.sections.some((entry) => "dueCounts" in entry)).toBe(false);
    for (const spacedReviews of [undefined, null, "x" as never]) {
      const result = plan({ ...input, spacedReviews });
      expect(result).toEqual(before);
      expect(formatWeeklyReviewMarkdown(result)).toBe(formatWeeklyReviewMarkdown(before));
    }
    expect(computeWeeklyReviewProgress(before).sections.review).toMatchObject({ total: 0, percent: 0 });
  });

  it("only adds its own empty section for an empty schedule", () => {
    const input = { projects: [project("acme/old", { archived: true })], queue: [queued("acme/waits")] };
    const result = plan({ ...input, spacedReviews: [] });
    expect(result.sections.map(({ id }) => id)).toEqual(["review", "queue", "notes", "stale", "risk"]);
    expect(result.actions).toEqual(plan(input).actions);
    expect(plan({ spacedReviews: [] }).isEmpty).toBe(true);
  });
});

describe("through the week", () => {
  const carry = (from: WeeklyReviewPlan): WeeklyReviewOptions => ({
    plannedActionIds: from.actions.map(({ id }) => id),
    focusActionIds: from.focus.map(({ id }) => id),
  });

  it("keeps the id while a review goes from later to today to overdue", () => {
    const input = { spacedReviews: [review("acme/x", { dueOn: "2026-12-23" })] };
    const days = ["2026-12-21", "2026-12-23", "2026-12-26"].map((day) =>
      plan(input, { referenceDate: `${day}T12:00:00Z` }),
    );
    expect(days.map((day) => day.actions.map(({ id }) => id))).toEqual(Array(3).fill(["review_due:acme/x"]));
    expect(days.map((day) => day.actions[0]!.detail.split(" · ")[0])).toEqual([
      "Due 2026-12-23",
      "Due today",
      "3 days overdue",
    ]);
    expect(parseWeeklyReviewActionId("review_due:acme/x")).toEqual({ reason: "review_due", key: "acme/x", date: null });
  });

  it("counts a grade as done, even if a short interval ends before Sunday", () => {
    const monday = plan({ spacedReviews: [review("acme/x"), review("acme/y")] });
    const graded = gradeSpacedReview(review("acme/x"), "again", { referenceDate: NOW });
    expect(graded.dueOn).toBe("2026-12-25");
    const later = plan({ spacedReviews: [graded, review("acme/y")] }, carry(monday));
    expect(later.actions.map(({ id, resolved }) => [id, resolved])).toEqual([
      ["review_due:acme/x", true],
      ["review_due:acme/y", false],
    ]);
    expect(computeWeeklyReviewProgress(later).sections.review).toMatchObject({ total: 2, done: 1, percent: 50 });
    // The next day it is due again, as in the reading queue.
    const friday = plan({ spacedReviews: [graded] }, { ...carry(monday), referenceDate: "2026-12-25T12:00:00Z" });
    expect(friday.actions[0]).toMatchObject({ id: "review_due:acme/x", resolved: false });
  });

  it("replaces what was planned from the queue once the project has a schedule", () => {
    const queue = [queued("acme/x")];
    const before = plan({ queue });
    expect(before.actions.map(({ id }) => id)).toEqual(["queue_waiting:acme/x"]);
    const after = plan({ queue, spacedReviews: [review("acme/x")] }, carry(before));
    expect(after.actions.map(({ id }) => id)).toEqual(["review_due:acme/x"]);
    expect(after.focus.map(({ id }) => id)).toEqual(["review_due:acme/x"]);
  });

  it("does not move a review back because it was done in an earlier week", () => {
    const result = plan(
      { spacedReviews: [review("acme/again", { dueOn: "2026-12-10" }), review("acme/new")] },
      { recentlyDoneActionIds: ["review_due:acme/again"] },
    );
    expect(names(result)).toEqual(["acme/again", "acme/new"]);
  });
});

describe("broken input", () => {
  it("treats unusable dates, levels and grades as the reading queue does", () => {
    const broken = [
      { dueOn: "2026-02-30", lastReviewedAt: "x", keptAt: "", reviewCount: Number.NaN, level: Number.NaN },
      { dueOn: "9999-12-31", lastReviewedAt: "2099-01-01", keptAt: "1970-01-01", level: -4 },
      { dueOn: 7, lastReviewedAt: {}, keptAt: null, reviewCount: Infinity, level: 1e9, confidence: "great" },
    ];
    for (const patch of broken) {
      const result = plan({ spacedReviews: [review("acme/x", patch as never)] });
      expect(section(result, "review")!.dueCounts, JSON.stringify(patch)).toEqual({
        overdue: 0,
        dueToday: 1,
        laterThisWeek: 0,
      });
      expect(JSON.stringify(result)).not.toMatch(/NaN|Infinity|undefined|Invalid/);
    }
  });

  it("skips malformed records and merges duplicates", () => {
    const spacedReviews = [
      null, 7, "x", [], {}, { fullName: 3 }, { fullName: "no-slash" }, { fullName: "a/.." }, { fullName: "a b/c" },
      review("Acme/One", { dueOn: "2026-12-01", lastReviewedAt: daysAgo(30) }),
      review("acme/one"),
      review("acme/__proto__"),
    ] as SpacedReviewItemInput[];
    const result = plan({ projects: [project("ACME/one")], spacedReviews });
    // The later review counts, and the library knows how the name is written.
    expect(section(result, "review")!.dueCounts).toEqual({ overdue: 0, dueToday: 2, laterThisWeek: 0 });
    expect(names(result)!.sort()).toEqual(["ACME/one", "acme/__proto__"]);
    expect(({} as Record<string, unknown>).fullName).toBeUndefined();
  });

  it("gives the same plan in any order and changes no input", () => {
    const spacedReviews = Array.from({ length: 30 }, (_, i) =>
      review(`acme/p${i}`, { dueOn: `2026-12-${10 + (i % 18)}`, confidence: i % 2 ? "again" : "easy" }),
    );
    const before = JSON.stringify(spacedReviews);
    const first = plan({ spacedReviews });
    expect(plan({ spacedReviews: [...spacedReviews].reverse() })).toEqual(first);
    expect(JSON.stringify(spacedReviews)).toBe(before);
  });
});

describe("words", () => {
  const spacedReviews = [
    review("secret-owner/late", { dueOn: "2026-12-20" }),
    review("secret-owner/later", { dueOn: "2026-12-19" }),
    review("secret-owner/today"),
    review("secret-owner/sunday", { dueOn: "2026-12-27" }),
  ];

  it.each(WEEKLY_REVIEW_LOCALES)("adds the section to the redacted summary in %s", (locale) => {
    const result = plan({ spacedReviews }, { locale });
    const { title, description, actions, dueCounts } = result.sections[0]!;
    const markdown = formatWeeklyReviewMarkdown(result, ["review_due:secret-owner/late"]);
    expect(markdown).toContain(`## ${title}\n`);
    expect(markdown).toMatch(new RegExp(`^- ${actions[0]!.title}.*1 / 4$`, "m"));
    expect(markdown).toContain(`\n- ${formatWeeklyReviewDueCounts(dueCounts, locale)}\n`);
    expect(markdown).not.toMatch(/secret|undefined|null|NaN/i);
    if (locale !== "en") {
      const english = plan({ spacedReviews }).sections[0]!;
      expect(title).not.toBe(english.title);
      expect(description).not.toBe(english.description);
      expect(actions[0]!.title).not.toBe(english.actions[0]!.title);
      expect(actions[0]!.detail).not.toBe(english.actions[0]!.detail);
    }
  });

  it("mentions only the counts that are there", () => {
    const text = (overdue: number, dueToday: number, laterThisWeek: number) =>
      formatWeeklyReviewDueCounts({ overdue, dueToday, laterThisWeek }, "en");
    expect(text(2, 1, 3)).toBe("2 overdue, 1 due today, 3 due later this week");
    expect(text(0, 1, 0)).toBe("1 due today");
    expect(text(0, 0, 0)).toBe("");
    expect(formatWeeklyReviewDueCounts(undefined, "zh-TW")).toBe("");
    const all = WEEKLY_REVIEW_LOCALES.map((locale) =>
      formatWeeklyReviewDueCounts({ overdue: 1, dueToday: 2, laterThisWeek: 3 }, locale),
    );
    expect(new Set(all).size).toBe(all.length);
  });
});

it("plans 5,000 projects, all of them in spaced review, within 250 ms", () => {
  const projects = Array.from({ length: 5000 }, (_, i) =>
    project(`owner-${i % 700}/repo-${i}`, { hasNote: i % 3 === 0, archived: i % 40 === 0, pushedAt: daysAgo(i % 800) }),
  );
  const spacedReviews = projects.map(({ fullName }, i) =>
    review(fullName, { level: i % 7, lastReviewedAt: daysAgo(i % 90), dueOn: i % 2 ? null : daysAgo((i % 60) - 30).slice(0, 10) }),
  );
  const queue = projects.map(({ fullName }) => queued(fullName));
  // The best of a few runs, so that a busy machine does not decide.
  const elapsed = Math.min(
    ...Array.from({ length: 5 }, () => {
      const started = performance.now();
      plan({ projects, queue, spacedReviews });
      return performance.now() - started;
    }),
  );
  const result = plan({ projects, queue, spacedReviews });
  expect(section(result, "review")!.totalCandidates).toBeGreaterThan(1000);
  expect(section(result, "queue")).toBeUndefined();
  expect(elapsed).toBeLessThan(250);
});
