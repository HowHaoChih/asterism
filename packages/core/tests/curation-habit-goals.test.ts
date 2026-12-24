import { describe, expect, it } from "vitest";
import {
  CURATION_HABIT_HISTORY_WEEKS,
  CURATION_HABIT_LOCALES,
  CURATION_HABIT_METRICS,
  DEFAULT_CURATION_HABIT_TARGETS,
  MAX_CURATION_HABIT_TARGET,
  MIN_CURATION_HABIT_TARGET,
  computeCurationHabitGoals,
  formatCurationHabitMarkdown,
  formatCurationHabitSummary,
  normalizeCurationHabitTargets,
  parseCurationHabitTimestamp,
  resolveCurationHabitLocale,
  type CurationHabitActivity,
  type CurationHabitGoalTargets,
} from "../src/curationHabitGoals.ts";

/** Wednesday noon UTC: the current week is Monday 2026-12-14 to Sunday 2026-12-20. */
const NOW = new Date("2026-12-16T12:00:00Z");
const DAY = 86_400_000;

/** UTC midnight of the Monday `weeksAgo` weeks before the current week. */
function weekStart(weeksAgo: number): string {
  return new Date(Date.UTC(2026, 11, 14) - weeksAgo * 7 * DAY).toISOString().slice(0, 10);
}

function isoOn(dateKey: string, hours = 10): string {
  return dateKey + "T" + String(hours).padStart(2, "0") + ":00:00.000Z";
}

/** One valid event of every metric in a week (for targets of 1/1/1). */
function completeWeek(weeksAgo: number): CurationHabitActivity {
  const day = weekStart(weeksAgo);
  return {
    stars: [{ fullName: `week-${weeksAgo}/star`, starredAt: isoOn(day) }],
    notes: [{ fullName: `week-${weeksAgo}/note`, hasNote: true, writtenAt: isoOn(day, 11) }],
    queue: [
      {
        fullName: `week-${weeksAgo}/queue`,
        status: "done",
        addedAt: isoOn(day, 8),
        updatedAt: isoOn(day, 12),
      },
    ],
  };
}

function mergeActivity(...parts: CurationHabitActivity[]): CurationHabitActivity {
  return {
    stars: parts.flatMap((part) => part.stars ?? []),
    notes: parts.flatMap((part) => part.notes ?? []),
    queue: parts.flatMap((part) => part.queue ?? []),
  };
}

const ONE_OF_EACH: CurationHabitGoalTargets = { newStars: 1, notesWritten: 1, queueReviews: 1 };

describe("target normalization", () => {
  it("keeps whole targets inside the allowed range", () => {
    expect(normalizeCurationHabitTargets({ newStars: 4, notesWritten: 2, queueReviews: 8 })).toEqual(
      { newStars: 4, notesWritten: 2, queueReviews: 8 },
    );
    expect(normalizeCurationHabitTargets({ newStars: 0, notesWritten: -5, queueReviews: 500 })).toEqual(
      {
        newStars: MIN_CURATION_HABIT_TARGET,
        notesWritten: MIN_CURATION_HABIT_TARGET,
        queueReviews: MAX_CURATION_HABIT_TARGET,
      },
    );
  });

  it("rounds fractional targets", () => {
    expect(normalizeCurationHabitTargets({ newStars: 2.6, notesWritten: 3.2, queueReviews: 1.5 })).toEqual(
      { newStars: 3, notesWritten: 3, queueReviews: 2 },
    );
  });

  it("falls back to defaults for NaN, Infinity, strings and missing values", () => {
    const fallback = { ...DEFAULT_CURATION_HABIT_TARGETS };
    expect(normalizeCurationHabitTargets(undefined)).toEqual(fallback);
    expect(normalizeCurationHabitTargets(null)).toEqual(fallback);
    expect(
      normalizeCurationHabitTargets({
        newStars: Number.NaN,
        notesWritten: Number.POSITIVE_INFINITY,
        queueReviews: "5" as unknown as number,
      }),
    ).toEqual(fallback);
    expect(normalizeCurationHabitTargets({ notesWritten: 7 } as Partial<CurationHabitGoalTargets>)).toEqual({
      ...fallback,
      notesWritten: 7,
    });
  });

  it("ignores array and prototype-shaped input", () => {
    expect(normalizeCurationHabitTargets([] as unknown as Partial<CurationHabitGoalTargets>)).toEqual(
      DEFAULT_CURATION_HABIT_TARGETS,
    );
    const weird = JSON.parse('{"__proto__":{"newStars":99},"notesWritten":4}');
    expect(normalizeCurationHabitTargets(weird)).toEqual({
      ...DEFAULT_CURATION_HABIT_TARGETS,
      notesWritten: 4,
    });
  });
});

describe("timestamp parsing", () => {
  it("reads date-only strings as UTC midnight", () => {
    expect(parseCurationHabitTimestamp("2026-12-14")).toBe(Date.UTC(2026, 11, 14));
  });

  it("treats timestamps without an offset as UTC", () => {
    expect(parseCurationHabitTimestamp("2026-12-14T12:30:00")).toBe(Date.UTC(2026, 11, 14, 12, 30));
  });

  it("applies positive and negative offsets", () => {
    expect(parseCurationHabitTimestamp("2026-12-14T00:30:00+02:00")).toBe(
      Date.UTC(2026, 11, 13, 22, 30),
    );
    expect(parseCurationHabitTimestamp("2026-12-13T23:30:00-05:00")).toBe(
      Date.UTC(2026, 11, 14, 4, 30),
    );
    expect(parseCurationHabitTimestamp("2026-12-14T00:30:00+0200")).toBe(
      Date.UTC(2026, 11, 13, 22, 30),
    );
  });

  it("rejects impossible calendar days and clock fields", () => {
    for (const bad of [
      "2026-02-30",
      "2026-13-01",
      "2026-12-14T24:00:00Z",
      "2026-12-14T12:60:00Z",
      "2026-12-14T12:00:61Z",
      "not a date",
      "",
      "2026-12-14T12:00:00+25:00",
      "0000-01-01",
    ]) {
      expect(parseCurationHabitTimestamp(bad), bad).toBeNull();
    }
    expect(parseCurationHabitTimestamp(null)).toBeNull();
    expect(parseCurationHabitTimestamp(undefined)).toBeNull();
    expect(parseCurationHabitTimestamp(Number.NaN)).toBeNull();
    expect(parseCurationHabitTimestamp(1_700_000_000_000)).toBeNull();
  });
});

describe("computeCurationHabitGoals - progress and completion", () => {
  it("reports the current week progress against the targets", () => {
    const report = computeCurationHabitGoals(
      {
        stars: [
          { fullName: "acme/one", starredAt: "2026-12-14T09:00:00Z" },
          { fullName: "acme/two", starredAt: "2026-12-15T09:00:00Z" },
          { fullName: "acme/three", starredAt: "2026-12-16T09:00:00Z" },
        ],
        notes: [{ fullName: "acme/one", hasNote: true, writtenAt: "2026-12-16T10:00:00Z" }],
        queue: [
          {
            fullName: "acme/one",
            status: "done",
            addedAt: "2026-12-14T08:00:00Z",
            updatedAt: "2026-12-16T11:00:00Z",
          },
          {
            fullName: "acme/two",
            status: "done",
            addedAt: "2026-12-14T08:00:00Z",
            updatedAt: "2026-12-15T11:00:00Z",
          },
        ],
      },
      { targets: { newStars: 4, notesWritten: 2, queueReviews: 2 }, referenceDate: NOW, locale: "en" },
    );

    expect(report.weekStart).toBe("2026-12-14");
    expect(report.weekEnd).toBe("2026-12-20");
    expect(report.current).toEqual({ newStars: 3, notesWritten: 1, queueReviews: 2 });
    expect(report.targets).toEqual({ newStars: 4, notesWritten: 2, queueReviews: 2 });
    expect(report.metrics.map((metric) => [metric.metric, metric.current, metric.target, metric.remaining, metric.percent, metric.met])).toEqual([
      ["newStars", 3, 4, 1, 75, false],
      ["notesWritten", 1, 2, 1, 50, false],
      ["queueReviews", 2, 2, 0, 100, true],
    ]);
    // Weighted: (3 + 1 + 2) / (4 + 2 + 2) = 75%.
    expect(report.completionPercent).toBe(75);
    expect(report.goalsMet).toBe(false);
    expect(report.activityCount).toBe(6);
  });

  it("clamps completion and metric percentages to 0..100 when goals are exceeded", () => {
    const stars = Array.from({ length: 20 }, (_, index) => ({
      fullName: `acme/r${index}`,
      starredAt: "2026-12-15T00:00:00Z",
    }));
    const report = computeCurationHabitGoals(
      { stars },
      { targets: { newStars: 2, notesWritten: 1, queueReviews: 1 }, referenceDate: NOW },
    );
    expect(report.current.newStars).toBe(20);
    // Extra stars beyond the target are capped: 2 of 4 weighted goals = 50%.
    expect(report.completionPercent).toBe(50);
    expect(report.metrics[0]!.percent).toBe(100);
    expect(report.metrics[0]!.remaining).toBe(0);
    for (const metric of report.metrics) {
      expect(metric.percent).toBeGreaterThanOrEqual(0);
      expect(metric.percent).toBeLessThanOrEqual(100);
    }
    expect(report.completionPercent).toBeGreaterThanOrEqual(0);
    expect(report.completionPercent).toBeLessThanOrEqual(100);

    const allOver = computeCurationHabitGoals(
      {
        stars,
        notes: [{ fullName: "acme/note", hasNote: true, writtenAt: "2026-12-15T00:00:00Z" }],
        queue: [{ fullName: "acme/queue", status: "done", updatedAt: "2026-12-15T00:00:00Z" }],
      },
      { targets: { newStars: 2, notesWritten: 1, queueReviews: 1 }, referenceDate: NOW },
    );
    expect(allOver.completionPercent).toBe(100);
    expect(allOver.goalsMet).toBe(true);
  });

  it("uses the defaults when options are missing and produces no NaN or Infinity", () => {
    const report = computeCurationHabitGoals(undefined, { referenceDate: NOW });
    expect(report.targets).toEqual(DEFAULT_CURATION_HABIT_TARGETS);
    expect(report.completionPercent).toBe(0);
    expect(report.goalsMet).toBe(false);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("NaN");
    expect(serialized).not.toContain("Infinity");
  });

  it("is deterministic and does not mutate its input", () => {
    const activity: CurationHabitActivity = {
      stars: [{ fullName: "acme/a", starredAt: "2026-12-15T00:00:00Z" }],
      notes: [{ fullName: "acme/a", note: "keep", writtenAt: "2026-12-15T00:00:00Z" }],
      queue: [{ fullName: "acme/a", status: "done", updatedAt: "2026-12-15T00:00:00Z" }],
    };
    const snapshot = JSON.stringify(activity);
    const first = computeCurationHabitGoals(activity, { referenceDate: NOW, locale: "ja" });
    const second = computeCurationHabitGoals(activity, { referenceDate: NOW, locale: "ja" });
    expect(first).toEqual(second);
    expect(first.markdown).toBe(second.markdown);
    expect(JSON.stringify(activity)).toBe(snapshot);
  });
});

describe("computeCurationHabitGoals - dates, duplicates and malformed activity", () => {
  it("ignores missing, invalid and future dates", () => {
    const report = computeCurationHabitGoals(
      {
        stars: [
          { fullName: "acme/valid", starredAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/missing" },
          { fullName: "acme/null", starredAt: null },
          { fullName: "acme/bad", starredAt: "2026-02-30" },
          { fullName: "acme/garbage", starredAt: "yesterday" },
          { fullName: "acme/nan", starredAt: Number.NaN as unknown as string },
          { fullName: "acme/future", starredAt: "2026-12-17T00:00:00Z" },
          { fullName: "acme/way-future", starredAt: "2030-01-01T00:00:00Z" },
        ],
        notes: [
          { fullName: "acme/valid", hasNote: true, writtenAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/future", hasNote: true, writtenAt: "2026-12-20T00:00:00Z" },
          { fullName: "acme/blank", hasNote: false, note: "   ", writtenAt: "2026-12-15T00:00:00Z" },
        ],
        queue: [
          { fullName: "acme/valid", status: "done", updatedAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/future", status: "done", updatedAt: "2026-12-17T00:00:00Z" },
          { fullName: "acme/queued", status: "queued", updatedAt: "2026-12-15T00:00:00Z" },
        ],
      },
      { referenceDate: NOW },
    );
    expect(report.current).toEqual({ newStars: 1, notesWritten: 1, queueReviews: 1 });
    expect(report.activityCount).toBe(3);
  });

  it("counts the reference instant itself as not future", () => {
    const report = computeCurationHabitGoals(
      { stars: [{ fullName: "acme/now", starredAt: NOW.toISOString() }] },
      { referenceDate: NOW },
    );
    expect(report.current.newStars).toBe(1);
  });

  it("deduplicates case-insensitively and attributes the earliest date", () => {
    const report = computeCurationHabitGoals(
      {
        stars: [
          { fullName: "ACME/Tool", starredAt: "2026-12-08T00:00:00Z" },
          { fullName: "acme/tool", starredAt: "2026-12-15T00:00:00Z" },
          { fullName: "  acme/tool  ", starredAt: "2026-12-09T00:00:00Z" },
        ],
        notes: [
          { fullName: "acme/tool", note: "first", writtenAt: "2026-12-08T00:00:00Z" },
          { fullName: "Acme/Tool", hasNote: true, writtenAt: "2026-12-15T00:00:00Z" },
        ],
        queue: [
          { fullName: "acme/tool", status: "done", updatedAt: "2026-12-09T00:00:00Z" },
          { fullName: "ACME/TOOL", status: "done", updatedAt: "2026-12-15T00:00:00Z" },
        ],
      },
      { referenceDate: NOW },
    );
    // Every duplicate lands in the previous week, once.
    expect(report.current).toEqual({ newStars: 0, notesWritten: 0, queueReviews: 0 });
    expect(report.history[4]!.weekStart).toBe(weekStart(1));
    expect(report.history[4]!.progress).toEqual({ newStars: 1, notesWritten: 1, queueReviews: 1 });
    expect(report.activityCount).toBe(3);
  });

  it("reads note presence without reading note text and accepts fallback dates", () => {
    const report = computeCurationHabitGoals(
      {
        notes: [
          { fullName: "acme/a", note: "a real note", updatedAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/b", hasNote: true, writtenAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" },
          { fullName: "acme/c", note: "" },
          { fullName: "acme/d", hasNote: false },
        ],
      },
      { referenceDate: NOW },
    );
    expect(report.current.notesWritten).toBe(2);
  });

  it("counts a queue review with an explicit completion date or done status", () => {
    const report = computeCurationHabitGoals(
      {
        queue: [
          { fullName: "acme/a", status: "reading", completedAt: "2026-12-15T00:00:00Z", updatedAt: "2026-12-15T01:00:00Z" },
          { fullName: "acme/b", status: "done", updatedAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/c", status: "done", addedAt: "2026-12-15T00:00:00Z" },
          { fullName: "acme/d", status: "reading", updatedAt: "2026-12-15T00:00:00Z" },
        ],
      },
      { referenceDate: NOW },
    );
    expect(report.current.queueReviews).toBe(2);
  });

  it("survives null, non-array and malformed records", () => {
    const malformed = {
      stars: [null, undefined, 42, "x", { fullName: 99, starredAt: "2026-12-15T00:00:00Z" }, { fullName: "acme/ok", starredAt: "2026-12-15T00:00:00Z" }],
      notes: "not an array",
      queue: [{ fullName: "__proto__", status: "done", updatedAt: "2026-12-15T00:00:00Z" }, 7],
    } as unknown as CurationHabitActivity;
    const report = computeCurationHabitGoals(malformed, { referenceDate: NOW });
    expect(report.current.newStars).toBe(2);
    expect(report.current.notesWritten).toBe(0);
    expect(report.current.queueReviews).toBe(1);
    expect(computeCurationHabitGoals(null, { referenceDate: NOW }).activityCount).toBe(0);
  });
});

describe("computeCurationHabitGoals - timezone edges", () => {
  it("assigns offset timestamps to the UTC Monday-based week", () => {
    const report = computeCurationHabitGoals(
      {
        stars: [
          // Monday 2026-12-14 04:30 UTC, although the local date is still the 13th.
          { fullName: "acme/monday", starredAt: "2026-12-13T23:30:00-05:00" },
          // Sunday 2026-12-13 22:30 UTC: previous week, although the local date is the 14th.
          { fullName: "acme/sunday", starredAt: "2026-12-14T00:30:00+02:00" },
          // Date-only is UTC midnight on Monday.
          { fullName: "acme/dateonly", starredAt: "2026-12-14" },
        ],
      },
      { referenceDate: new Date("2026-12-16T00:00:00Z") },
    );
    expect(report.current.newStars).toBe(2);
    expect(report.history[4]!.weekStart).toBe("2026-12-07");
    expect(report.history[4]!.progress.newStars).toBe(1);
  });

  it("starts a new week at Monday 00:00 UTC exactly", () => {
    const sunday = computeCurationHabitGoals(
      { stars: [{ fullName: "acme/a", starredAt: "2026-12-13T23:59:59.999Z" }] },
      { referenceDate: new Date("2026-12-14T00:00:00Z") },
    );
    expect(sunday.current.newStars).toBe(0);
    expect(sunday.history[4]!.progress.newStars).toBe(1);

    const monday = computeCurationHabitGoals(
      { stars: [{ fullName: "acme/a", starredAt: "2026-12-14T00:00:00.000Z" }] },
      { referenceDate: new Date("2026-12-14T00:00:00.000Z") },
    );
    expect(monday.current.newStars).toBe(1);
  });
});

describe("computeCurationHabitGoals - six-week history and streaks", () => {
  it("returns six weekly buckets, oldest first, ending with the current week", () => {
    const report = computeCurationHabitGoals(
      mergeActivity(completeWeek(5), completeWeek(3), completeWeek(0)),
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.history).toHaveLength(CURATION_HABIT_HISTORY_WEEKS);
    expect(report.history.map((bucket) => bucket.weekStart)).toEqual([5, 4, 3, 2, 1, 0].map(weekStart));
    expect(report.history.map((bucket) => bucket.isCurrent)).toEqual([false, false, false, false, false, true]);
    expect(report.history[0]!.completionPercent).toBe(100);
    expect(report.history[1]!.completionPercent).toBe(0);
    expect(report.history[2]!.completionPercent).toBe(100);
    expect(report.history[5]!.completionPercent).toBe(100);
    expect(report.history[5]!.weekEnd).toBe("2026-12-20");
    expect(report.history[5]!.met).toBe(true);
    expect(report.history[4]!.met).toBe(false);
  });

  it("counts the current streak including the current week when met", () => {
    const report = computeCurationHabitGoals(
      mergeActivity(completeWeek(5), completeWeek(4), completeWeek(1), completeWeek(0)),
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.currentStreak).toBe(2);
    expect(report.longestStreak).toBe(2);
  });

  it("keeps the streak alive while the current week is still in progress", () => {
    const report = computeCurationHabitGoals(
      mergeActivity(completeWeek(2), completeWeek(1)),
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.history[5]!.met).toBe(false);
    expect(report.currentStreak).toBe(2);
    expect(report.longestStreak).toBe(2);
  });

  it("reports the longest streak separately from the current one", () => {
    const report = computeCurationHabitGoals(
      mergeActivity(completeWeek(5), completeWeek(4), completeWeek(3), completeWeek(1), completeWeek(0)),
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.currentStreak).toBe(2);
    expect(report.longestStreak).toBe(3);
  });

  it("resets the current streak after an unmet past week", () => {
    const report = computeCurationHabitGoals(
      mergeActivity(completeWeek(5), completeWeek(4), completeWeek(2), completeWeek(1)),
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.currentStreak).toBe(2);
    expect(report.longestStreak).toBe(2);
    expect(report.history[5]!.met).toBe(false);
  });

  it("counts a streak that reaches back beyond the six-week strip", () => {
    const parts: CurationHabitActivity[] = [];
    for (let ago = 9; ago >= 0; ago -= 1) parts.push(completeWeek(ago));
    const report = computeCurationHabitGoals(mergeActivity(...parts), {
      targets: ONE_OF_EACH,
      referenceDate: NOW,
    });
    expect(report.history).toHaveLength(6);
    expect(report.currentStreak).toBe(10);
    expect(report.longestStreak).toBe(10);
  });

  it("needs every target of a week, not just one", () => {
    const onlyStars = completeWeek(1);
    const report = computeCurationHabitGoals(
      { ...onlyStars, notes: [], queue: [] },
      { targets: ONE_OF_EACH, referenceDate: NOW },
    );
    expect(report.currentStreak).toBe(0);
    expect(report.longestStreak).toBe(0);
    expect(report.history[4]!.met).toBe(false);
    expect(report.history[4]!.progress.newStars).toBe(1);
  });
});

describe("computeCurationHabitGoals - suggestions and locales", () => {
  const activity: CurationHabitActivity = {
    stars: [
      { fullName: "secret/private-repo", starredAt: "2026-12-15T00:00:00Z" },
      { fullName: "secret/other", starredAt: "2026-12-15T00:00:00Z" },
    ],
    notes: [{ fullName: "secret/private-repo", note: "top secret note text", writtenAt: "2026-12-16T00:00:00Z" }],
    queue: [{ fullName: "secret/private-repo", status: "done", updatedAt: "2026-12-16T00:00:00Z" }],
  };

  it("points the suggestions at the biggest gap", () => {
    const report = computeCurationHabitGoals(activity, {
      targets: { newStars: 5, notesWritten: 3, queueReviews: 1 },
      referenceDate: NOW,
      locale: "en",
    });
    // Gaps: stars 3, notes 2, queue 0.
    expect(report.biggestGap).toBe("newStars");
    expect(report.suggestions.length).toBeGreaterThan(0);
    for (const suggestion of report.suggestions) {
      expect(suggestion.metric).toBe("newStars");
      expect(suggestion.remaining).toBe(3);
    }
    expect(report.suggestions.some((suggestion) => suggestion.text.includes("3"))).toBe(true);
  });

  it("offers maintenance suggestions when every goal is met", () => {
    const report = computeCurationHabitGoals(activity, {
      targets: { newStars: 2, notesWritten: 1, queueReviews: 1 },
      referenceDate: NOW,
      locale: "en",
    });
    expect(report.goalsMet).toBe(true);
    expect(report.completionPercent).toBe(100);
    expect(report.biggestGap).toBeNull();
    expect(report.suggestions).toHaveLength(2);
    expect(report.suggestions.every((suggestion) => suggestion.metric === null)).toBe(true);
  });

  it("never includes repository names or note text in the report, summary or Markdown", () => {
    const report = computeCurationHabitGoals(activity, { referenceDate: NOW, locale: "en" });
    const outputs = [JSON.stringify(report), report.summaryText, report.markdown];
    for (const output of outputs) {
      expect(output).not.toContain("secret/private-repo");
      expect(output).not.toContain("secret/other");
      expect(output).not.toContain("top secret note text");
      expect(output).not.toContain("private-repo");
    }
  });

  it("writes a Markdown and text summary in every shipped locale", () => {
    const expectedHeadings: Record<(typeof CURATION_HABIT_LOCALES)[number], string> = {
      "zh-TW": "# 策展習慣工作室",
      "zh-CN": "# 策展习惯工作室",
      en: "# Curation habit studio",
      ja: "# キュレーション習慣スタジオ",
      ko: "# 큐레이션 습관 스튜디오",
    };
    for (const locale of CURATION_HABIT_LOCALES) {
      const report = computeCurationHabitGoals(activity, {
        targets: { newStars: 4, notesWritten: 2, queueReviews: 2 },
        referenceDate: NOW,
        locale,
      });
      expect(report.locale).toBe(locale);
      expect(report.markdown.split("\n")[0]).toBe(expectedHeadings[locale]);
      expect(report.summaryText.length).toBeGreaterThan(20);
      expect(report.summaryText).not.toBe(report.markdown);
      expect(report.markdown).toContain("2026-12-14");
      expect(report.markdown).toContain("2026-12-20");
    }
  });

  it("falls back to English for unknown locales and supports locale overrides in formatters", () => {
    for (const locale of ["fr-FR", "de", "", undefined, null, 42 as unknown as string]) {
      expect(resolveCurationHabitLocale(locale)).toBe("en");
    }
    expect(resolveCurationHabitLocale("zh-Hant-HK")).toBe("zh-TW");
    expect(resolveCurationHabitLocale("zh-Hans-SG")).toBe("zh-CN");
    expect(resolveCurationHabitLocale("en-US")).toBe("en");
    expect(resolveCurationHabitLocale("ja-JP")).toBe("ja");
    expect(resolveCurationHabitLocale("ko_KR")).toBe("ko");

    const report = computeCurationHabitGoals(activity, {
      targets: { newStars: 4, notesWritten: 2, queueReviews: 2 },
      referenceDate: NOW,
      locale: "en",
    });
    expect(report.locale).toBe("en");
    expect(formatCurationHabitMarkdown(report, "ja").split("\n")[0]).toBe(
      "# キュレーション習慣スタジオ",
    );
    expect(formatCurationHabitSummary(report, "ko")).toContain("새 스타");
    expect(formatCurationHabitSummary(report)).toBe(report.summaryText);
    expect(formatCurationHabitMarkdown(report)).toBe(report.markdown);
  });
});

describe("computeCurationHabitGoals - empty activity", () => {
  it("returns a calm, complete report without any activity", () => {
    const report = computeCurationHabitGoals(
      { stars: [], notes: [], queue: [] },
      { referenceDate: NOW, locale: "en" },
    );
    expect(report.activityCount).toBe(0);
    expect(report.current).toEqual({ newStars: 0, notesWritten: 0, queueReviews: 0 });
    expect(report.completionPercent).toBe(0);
    expect(report.goalsMet).toBe(false);
    expect(report.currentStreak).toBe(0);
    expect(report.longestStreak).toBe(0);
    expect(report.history).toHaveLength(6);
    expect(report.history.every((bucket) => bucket.completionPercent === 0)).toBe(true);
    expect(report.history[5]!.isCurrent).toBe(true);
    expect(report.biggestGap).toBe("newStars");
    expect(report.suggestions.length).toBeGreaterThan(0);
    expect(report.summaryText.length).toBeGreaterThan(10);
    expect(report.markdown).toContain("# Curation habit studio");
  });
});

describe("computeCurationHabitGoals - scale", () => {
  it("handles 5,000 records within 250 ms", () => {
    const stars = Array.from({ length: 2500 }, (_, index) => ({
      fullName: `acme/star-${index}`,
      starredAt: new Date(NOW.getTime() - (index % 60) * DAY).toISOString(),
    }));
    const notes = Array.from({ length: 1250 }, (_, index) => ({
      fullName: `acme/note-${index}`,
      hasNote: true,
      writtenAt: new Date(NOW.getTime() - (index % 60) * DAY).toISOString(),
    }));
    const queue = Array.from({ length: 1250 }, (_, index) => ({
      fullName: `acme/queue-${index}`,
      status: "done",
      addedAt: new Date(NOW.getTime() - (index % 60) * DAY).toISOString(),
      updatedAt: new Date(NOW.getTime() - (index % 60) * DAY).toISOString(),
    }));

    const started = performance.now();
    const report = computeCurationHabitGoals(
      { stars, notes, queue },
      { referenceDate: NOW, locale: "en" },
    );
    const elapsed = performance.now() - started;

    expect(report.activityCount).toBe(5000);
    // Indices 0..2 of every 60-day cycle fall in the current Monday..Wednesday window.
    expect(report.current).toEqual({ newStars: 126, notesWritten: 63, queueReviews: 63 });
    expect(report.history).toHaveLength(6);
    for (const metric of CURATION_HABIT_METRICS) {
      expect(Number.isInteger(report.current[metric])).toBe(true);
    }
    expect(elapsed).toBeLessThan(250);
  });
});
