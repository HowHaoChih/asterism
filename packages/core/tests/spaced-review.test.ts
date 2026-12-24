import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  SPACED_REVIEW_DEFAULT_SNOOZE_DAYS,
  SPACED_REVIEW_GRADES,
  SPACED_REVIEW_INTERVALS_DAYS,
  buildSpacedReviewPlan,
  formatSpacedReviewMarkdown,
  formatSpacedReviewSummary,
  gradeSpacedReview,
  normalizeSpacedReviewState,
  previewSpacedReview,
  snoozeSpacedReview,
  spacedReviewLabels,
  type SpacedReviewGrade,
  type SpacedReviewItemInput,
  type SpacedReviewOptions,
  type SpacedReviewPlan,
} from "../src/spacedReview.ts";

const NOW = "2026-12-24T12:00:00Z";
const TODAY = "2026-12-24";
const at = (referenceDate: string, utcOffsetMinutes = 0): SpacedReviewOptions => ({ referenceDate, utcOffsetMinutes });
const item = (patch: Partial<Record<keyof SpacedReviewItemInput, unknown>> = {}) =>
  ({ fullName: "acme/one", ...patch }) as SpacedReviewItemInput;
const plan = (items: readonly SpacedReviewItemInput[], options: SpacedReviewOptions = at(NOW)) =>
  buildSpacedReviewPlan(items, options);
const entries = ({ overdue, dueToday, upcoming }: SpacedReviewPlan) => [...overdue, ...dueToday, ...upcoming];
const only = (patch: Parameters<typeof item>[0], options?: SpacedReviewOptions) => {
  const all = entries(plan([item(patch)], options));
  expect(all).toHaveLength(1);
  return all[0];
};
const dayAfter = (days: number, from = TODAY) =>
  new Date(Date.parse(from) + days * 86_400_000).toISOString().slice(0, 10);

/** Grades one project again and again, each time on the day it is due. */
function run(grades: readonly SpacedReviewGrade[]) {
  let state = item({ keptAt: "2026-01-01T09:00:00Z" });
  let day = "2026-01-02";
  return grades.map((grade) => {
    const next = gradeSpacedReview(state, grade, at(`${day}T09:00:00Z`));
    const interval = (Date.parse(next.dueOn!) - Date.parse(day)) / 86_400_000;
    state = next;
    day = next.dueOn!;
    return { ...next, interval };
  });
}

describe("grading", () => {
  it("walks through every interval and stays at the longest one", () => {
    expect(SPACED_REVIEW_INTERVALS_DAYS).toEqual([1, 3, 7, 14, 30, 60, 120]);
    expect(only({ keptAt: "2026-12-24T01:00:00Z" }).dueOn).toBe(dayAfter(1));
    const steps = run(Array(8).fill("good"));
    expect(steps.map((s) => s.interval)).toEqual([3, 7, 14, 30, 60, 120, 120, 120]);
    expect(steps.map((s) => s.streak)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(steps.at(-1)).toMatchObject({ reviewCount: 8, level: 6, confidence: "good" });
  });

  it("starts over on again, repeats on hard and jumps ahead on easy", () => {
    expect(run(["easy", "hard", "easy", "again", "hard", "good"]).map((s) => [s.interval, s.level, s.streak])).toEqual([
      [7, 2, 1],
      [7, 2, 1],
      [30, 4, 2],
      [1, 0, 0],
      [1, 0, 0],
      [3, 1, 1],
    ]);
  });

  it("previews exactly what each grade then does, on every level", () => {
    for (let level = 0; level < SPACED_REVIEW_INTERVALS_DAYS.length; level += 1) {
      const known = item({ lastReviewedAt: "2026-12-01T00:00:00Z", reviewCount: 9, level });
      const preview = previewSpacedReview(known, at(NOW));
      for (const grade of SPACED_REVIEW_GRADES) {
        expect(gradeSpacedReview(known, grade, at(NOW)).dueOn).toBe(dayAfter(preview[grade]));
      }
      expect(preview.again).toBe(1);
      expect(preview.hard).toBeLessThanOrEqual(preview.good);
      expect(preview.good).toBeLessThanOrEqual(preview.easy);
    }
  });

  it("counts from the day of the review and not from the missed date", () => {
    const late = item({ lastReviewedAt: "2026-06-01T00:00:00Z", reviewCount: 1, level: 1, dueOn: "2026-06-04" });
    expect(gradeSpacedReview(late, "good", at(NOW))).toEqual({
      fullName: "acme/one",
      lastReviewedAt: "2026-12-24T12:00:00.000Z",
      reviewCount: 2,
      confidence: "good",
      level: 2,
      streak: 1,
      dueOn: "2026-12-31",
    });
  });

  it("changes nothing for an unknown grade and never the item it was given", () => {
    const known = Object.freeze(item({ lastReviewedAt: "2026-12-20T00:00:00Z", reviewCount: 2, level: 2 }));
    const state = gradeSpacedReview(known, "perfect" as SpacedReviewGrade, at(NOW));
    expect(state).toMatchObject({ reviewCount: 2, level: 2, dueOn: "2026-12-27" });
    gradeSpacedReview(known, "easy", at(NOW));
    snoozeSpacedReview(known, at(NOW));
  });

  it("feeds its own result back into the plan", () => {
    for (const grade of SPACED_REVIEW_GRADES) {
      const state = gradeSpacedReview(item(), grade, at(NOW));
      expect(normalizeSpacedReviewState(JSON.parse(JSON.stringify(state)))).toEqual(state);
      expect(entries(plan([state]))[0]).toMatchObject({ ...state, bucket: "upcoming", lastReviewedOn: TODAY });
    }
  });
});

describe("snoozing", () => {
  const known = item({ lastReviewedAt: "2026-12-01T00:00:00Z", reviewCount: 3, level: 2, streak: 2, confidence: "good" });

  it("puts the date off and keeps the progress", () => {
    expect(snoozeSpacedReview(known, at(NOW))).toEqual({
      ...known,
      lastReviewedAt: "2026-12-01T00:00:00.000Z",
      dueOn: dayAfter(SPACED_REVIEW_DEFAULT_SNOOZE_DAYS),
    });
    const fresh = snoozeSpacedReview(item({ keptAt: "2026-12-01" }), at(NOW));
    expect(fresh).toMatchObject({ reviewCount: 0, lastReviewedAt: null, dueOn: "2026-12-27" });
    expect(entries(plan([{ ...fresh, keptAt: "2026-12-01" }]))[0].bucket).toBe("upcoming");
  });

  it("never brings a review closer", () => {
    expect(snoozeSpacedReview(item({ dueOn: "2027-02-01" }), at(NOW)).dueOn).toBe("2027-02-01");
  });

  it("takes 1 to 30 days and the default for anything else", () => {
    const days = (value: unknown) => snoozeSpacedReview(known, { ...at(NOW), days: value as number }).dueOn;
    expect(days(1)).toBe(dayAfter(1));
    expect(days(7.9)).toBe(dayAfter(7));
    expect(days(1e9)).toBe(dayAfter(30));
    for (const value of [0, -4, Number.NaN, "5", null, undefined]) expect(days(value)).toBe(dayAfter(3));
  });
});

describe("the plan", () => {
  it("sorts projects into overdue, due today and upcoming", () => {
    const result = plan([
      item({ fullName: "acme/later", dueOn: "2027-01-10" }),
      item({ fullName: "acme/today", dueOn: TODAY }),
      item({ fullName: "acme/late", dueOn: "2026-12-20" }),
      item({ fullName: "acme/tomorrow", dueOn: "2026-12-25" }),
      item({ fullName: "acme/latest", dueOn: "2026-11-24" }),
    ]);
    expect(result).toMatchObject({ today: TODAY, total: 5, dueCount: 3, skipped: 0 });
    const shown = (list: SpacedReviewPlan["overdue"]) => list.map((e) => [e.fullName, e.daysUntilDue, e.bucket]);
    expect(shown(result.overdue)).toEqual([
      ["acme/latest", -30, "overdue"],
      ["acme/late", -4, "overdue"],
    ]);
    expect(shown(result.dueToday)).toEqual([["acme/today", 0, "dueToday"]]);
    expect(shown(result.upcoming)).toEqual([
      ["acme/tomorrow", 1, "upcoming"],
      ["acme/later", 17, "upcoming"],
    ]);
  });

  it("puts the weakest memory first on one day, then projects with notes, then the name", () => {
    const due = (name: string, confidence: SpacedReviewGrade | null, hasNotes = false) =>
      item({ fullName: `acme/${name}`, dueOn: TODAY, reviewCount: confidence ? 1 : 0, confidence, hasNotes });
    const list = [
      due("b", null), due("easy", "easy"), due("again", "again"), due("a", null), due("noted", null, true),
      due("good", "good"), due("hard", "hard"),
    ];
    const names = plan(list).dueToday.map((e) => e.fullName.slice(5));
    expect(names).toEqual(["again", "hard", "noted", "a", "b", "good", "easy"]);
    expect(plan([...list].reverse())).toEqual(plan(list));
  });

  it("counts from the day a project was saved, or from its star", () => {
    expect(only({ keptAt: "2026-12-23T08:00:00Z", starredAt: "2020-01-01T00:00:00Z" }).dueOn).toBe(TODAY);
    expect(only({ keptAt: "someday", starredAt: "2026-12-22T08:00:00Z" }).dueOn).toBe("2026-12-23");
  });

  it("derives the date of a review that has none stored", () => {
    expect(only({ lastReviewedAt: "2026-12-20T08:00:00Z", reviewCount: 2 })).toMatchObject({
      level: 2,
      dueOn: "2026-12-27",
      lastReviewedOn: "2026-12-20",
    });
    expect(only({ lastReviewedAt: "2026-12-20T08:00:00Z", reviewCount: 5, confidence: "again" }).dueOn).toBe("2026-12-21");
    expect(only({ lastReviewedAt: "2026-12-20T08:00:00Z" })).toMatchObject({ reviewCount: 1, level: 1 });
  });
});

describe("calendar days", () => {
  it("begins the day where the reader is", () => {
    // 01:30 on the 25th in Taipei, still the 24th in UTC and in New York.
    const moment = "2026-12-24T17:30:00Z";
    const due = { dueOn: "2026-12-25" };
    expect(only(due, at(moment, 480)).bucket).toBe("dueToday");
    expect(only(due, at(moment)).bucket).toBe("upcoming");
    expect(only(due, at(moment, -300)).bucket).toBe("upcoming");
    expect(gradeSpacedReview(item(), "again", at(moment, 480)).dueOn).toBe("2026-12-26");
    expect(only({ lastReviewedAt: moment, level: 0, reviewCount: 1 }, at(moment, 480)).lastReviewedOn).toBe("2026-12-25");
  });

  it("gives the same day for a grade in the morning and at midnight", () => {
    for (const time of ["00:00:00", "09:30:00", "23:59:59"]) {
      expect(gradeSpacedReview(item(), "good", at(`2026-02-27T${time}Z`)).dueOn).toBe("2026-03-02");
    }
  });

  it("crosses leap days and new years", () => {
    expect(gradeSpacedReview(item(), "good", at("2028-02-27T12:00:00Z")).dueOn).toBe("2028-03-01");
    expect(gradeSpacedReview(item(), "easy", at("2026-12-28T12:00:00Z")).dueOn).toBe("2027-01-04");
  });

  it("limits the offset and ignores one that is no number", () => {
    expect(plan([], at(NOW, 1e9)).today).toBe("2026-12-25");
    expect(plan([], at(NOW, -1e9)).today).toBe(TODAY);
    expect(plan([], at(NOW, Number.NaN)).today).toBe(TODAY);
  });

  it("uses the clock without a usable reference date", () => {
    const today = () => new Date().toISOString().slice(0, 10);
    for (const referenceDate of [undefined, "nonsense", new Date(Number.NaN)]) {
      const before = today();
      expect([before, today()]).toContain(plan([], { referenceDate }).today);
    }
    expect(plan([], { referenceDate: new Date(NOW) }).today).toBe(TODAY);
  });
});

describe("unusable input", () => {
  const BROKEN = [undefined, null, "", "someday", "1", "2026-02-30", "2026-13-01", "1970-01-01T00:00:00.000Z", 5, Number.NaN, {}, []];

  it("asks about a project without a usable date today instead of losing it", () => {
    for (const value of BROKEN) {
      const entry = only({ keptAt: value, starredAt: value, lastReviewedAt: value, dueOn: value });
      expect(entry).toMatchObject({ dueOn: TODAY, bucket: "dueToday", lastReviewedAt: null, reviewCount: 0 });
    }
    // Reviewed, but nobody knows when.
    expect(only({ reviewCount: 4, keptAt: "2026-01-01" })).toMatchObject({ dueOn: TODAY, reviewCount: 4 });
  });

  it("does not believe dates from the future", () => {
    const future = "2031-01-01T00:00:00Z";
    expect(only({ keptAt: future }).bucket).toBe("dueToday");
    expect(only({ lastReviewedAt: future, keptAt: "2026-12-23" })).toMatchObject({ lastReviewedAt: null, dueOn: TODAY });
    // Beyond the longest interval a stored day can only be damage.
    expect(only({ dueOn: dayAfter(120) }).dueOn).toBe(dayAfter(120));
    expect(only({ dueOn: dayAfter(121) }).dueOn).toBe(TODAY);
    // A clock that ran a little ahead means now.
    expect(only({ lastReviewedAt: "2026-12-25T06:00:00Z", level: 0 })).toMatchObject({
      lastReviewedOn: TODAY,
      dueOn: dayAfter(1),
    });
  });

  it("repairs numbers", () => {
    const lastReviewedAt = "2026-12-24T00:00:00Z";
    for (const value of [Number.NaN, -3, "7", null, {}, -Infinity]) {
      const entry = only({ lastReviewedAt, reviewCount: value, level: value, streak: value });
      expect(entry).toMatchObject({ reviewCount: 1, level: 1, streak: 0, dueOn: dayAfter(3) });
    }
    expect(only({ lastReviewedAt, reviewCount: Infinity, level: 1e9, streak: 1e9 })).toMatchObject({
      reviewCount: 9_999,
      level: 6,
      streak: 9_999,
    });
    expect(only({ lastReviewedAt, reviewCount: 2, level: 2.9, streak: 50 })).toMatchObject({ level: 2, streak: 2 });
    expect(only({ lastReviewedAt, confidence: "perfect" }).confidence).toBeNull();
  });

  it("skips and counts records that do not name a repository", () => {
    const bad = [null, undefined, 5, {}, "acme/one", ...["", "acme", "acme/", "/one", "a/b/c", "a b/c", "acme/..", "acme/<b>", 7].map((fullName) => ({ fullName }))];
    const result = plan([...(bad as SpacedReviewItemInput[]), item()]);
    expect([result.total, result.skipped]).toEqual([1, bad.length]);
    for (const list of [[], null, undefined, "acme/one", {}]) {
      expect(plan(list as unknown as SpacedReviewItemInput[])).toMatchObject({ total: 0, dueCount: 0, skipped: 0 });
    }
  });

  it("merges duplicates into the latest review, whatever their order", () => {
    const records = [
      item({ fullName: "Acme/One", keptAt: "2026-12-01", hasNotes: true }),
      item({ lastReviewedAt: "2026-12-20T00:00:00Z", reviewCount: 2, level: 2, dueOn: "2026-12-27" }),
      item({ fullName: " acme/ONE ", lastReviewedAt: "2026-12-10T00:00:00Z", reviewCount: 9, level: 6 }),
    ];
    const expected = plan(records);
    expect(expected).toMatchObject({ total: 1, skipped: 0 });
    expect(expected.upcoming[0]).toMatchObject({ fullName: "Acme/One", reviewCount: 2, dueOn: "2026-12-27", hasNotes: true });
    for (const order of [[0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      expect(plan(order.map((i) => records[i]))).toEqual(expected);
    }
  });

  it("reads stored records field by field", () => {
    for (const raw of [null, undefined, 1, "acme/one", [], {}, { fullName: "nope" }, { fullName: ["acme/one"] }]) {
      expect(normalizeSpacedReviewState(raw)).toBeNull();
    }
    const raw = JSON.parse('{"fullName":"acme/one","reviewCount":"3","level":99,"note":"private","__proto__":{"x":1}}');
    expect(normalizeSpacedReviewState(raw)).toEqual({
      fullName: "acme/one",
      lastReviewedAt: null,
      reviewCount: 0,
      confidence: null,
      level: 6,
      streak: 0,
      dueOn: null,
    });
  });
});

describe("summary and Markdown", () => {
  const sample = plan([
    item({ fullName: "acme/late_one", dueOn: "2026-12-20", lastReviewedAt: "2026-12-17T00:00:00Z", reviewCount: 1, hasNotes: true }),
    item({ fullName: "acme/today", dueOn: TODAY }),
    item({ fullName: "acme/later", dueOn: "2026-12-30", lastReviewedAt: "2026-12-23T00:00:00Z", reviewCount: 2 }),
  ]);

  it("writes a checklist", () => {
    expect(formatSpacedReviewMarkdown(sample, { locale: "en" })).toBe(
      [
        "## Spaced review (2026-12-24)",
        "",
        "1 overdue, 1 due today, 1 upcoming.",
        "",
        "### Overdue (1)",
        "",
        "- [ ] [acme/late\\_one](https://github.com/acme/late_one): Due 2026-12-20, 4 days overdue, Last reviewed 2026-12-17, 1 review",
        "",
        "### Due today (1)",
        "",
        "- [ ] [acme/today](https://github.com/acme/today): Due 2026-12-24, Not reviewed yet",
        "",
        "### Upcoming (1)",
        "",
        "- [acme/later](https://github.com/acme/later): Due 2026-12-30, Last reviewed 2026-12-23, 2 reviews",
        "",
        "Project names and dates only. Notes and reading goals are not included.",
        "",
      ].join("\n"),
    );
  });

  it("speaks five languages and English for the rest", () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      const text = formatSpacedReviewMarkdown(sample, { locale });
      const summary = formatSpacedReviewSummary(sample, locale);
      expect(text).toContain(summary);
      expect(text).toContain(spacedReviewLabels(locale).title);
      expect(text).not.toMatch(/undefined|NaN|\[object/);
      expect(summary).not.toContain("acme");
      seen.add(text);
      seen.add(formatSpacedReviewSummary(plan([]), locale));
    }
    expect(seen.size).toBe(10);
    for (const locale of ["fr", "", "xx-YY", undefined, 5 as unknown as string]) {
      expect(formatSpacedReviewMarkdown(sample, { locale })).toBe(formatSpacedReviewMarkdown(sample, { locale: "en" }));
    }
    expect(spacedReviewLabels("zh-Hant").title).toBe("間隔複習");
    expect(spacedReviewLabels("ja-JP").title).toBe("間隔復習");
  });

  it("never repeats anything but names and dates", () => {
    const leaky = { ...item({ dueOn: TODAY, hasNotes: true }), note: "my secret plan", goalNote: "ghp_abcdefghijklmnopqrst" };
    const result = plan([leaky]);
    expect(JSON.stringify(result) + formatSpacedReviewMarkdown(result)).not.toMatch(/secret plan|ghp_/);
  });

  it("masks names that look like a credential and leaves ordinary ones alone", () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const masked = formatSpacedReviewMarkdown(plan([item({ fullName: `acme/${token}` }), item({ fullName: "acme/sk-proj-abcdefghij0123456789xyz" })]));
    expect(masked).not.toMatch(/ghp_|sk-proj/);
    expect(masked.match(/\\\[REDACTED\\\]/g)).toHaveLength(2);
    for (const name of ["acme/task-management-system", "acme/disk-usage-analyzer-tool", "acme/sk-learn-extension-pack-two"]) {
      expect(formatSpacedReviewMarkdown(plan([item({ fullName: name })]))).toContain(`(https://github.com/${name})`);
    }
  });

  it("shortens long lists and says how many are missing", () => {
    const many = plan(Array.from({ length: 60 }, (_, i) => item({ fullName: `acme/r${i}`, dueOn: TODAY })));
    const count = (text: string) => text.match(/^- \[ \]/gm)!.length;
    expect(count(formatSpacedReviewMarkdown(many))).toBe(50);
    expect(formatSpacedReviewMarkdown(many)).toContain("- 10 more");
    expect(count(formatSpacedReviewMarkdown(many, { limit: 2 }))).toBe(2);
    expect(count(formatSpacedReviewMarkdown(many, { limit: Number.NaN }))).toBe(50);
  });

  it("stays calm without projects", () => {
    expect(formatSpacedReviewMarkdown(plan([]), { locale: "en" })).toBe(
      "## Spaced review (2026-12-24)\n\nThere are no projects to review yet.\n",
    );
  });
});

describe("the module", () => {
  it("is part of the public surface", () => {
    expect(core.buildSpacedReviewPlan).toBe(buildSpacedReviewPlan);
    expect(core.gradeSpacedReview).toBe(gradeSpacedReview);
  });

  it("plans 5,000 projects quickly and in a stable order", () => {
    const items = Array.from({ length: 5_000 }, (_, i) =>
      item({
        fullName: `owner-${i % 97}/project-${i}`,
        keptAt: new Date(Date.parse(NOW) - (i % 900) * 86_400_000).toISOString(),
        lastReviewedAt: i % 3 ? new Date(Date.parse(NOW) - (i % 150) * 86_400_000).toISOString() : null,
        reviewCount: i % 3 ? i % 9 : 0,
        confidence: SPACED_REVIEW_GRADES[i % 4],
        hasNotes: i % 2 === 0,
      }),
    );
    plan(items);
    // The best of three: other work on the machine must not decide.
    let best = Infinity;
    let result = plan([]);
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now();
      result = plan(items);
      formatSpacedReviewMarkdown(result);
      best = Math.min(best, performance.now() - start);
    }
    expect(best).toBeLessThan(250);
    expect(result.total).toBe(5_000);
    expect(entries(plan([...items].reverse())).map((e) => e.fullName)).toEqual(entries(result).map((e) => e.fullName));
  });
});
