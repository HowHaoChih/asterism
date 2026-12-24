import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  DECISION_REVIEW_GRACE_DAYS,
  DECISION_REVIEW_INTERVAL_DAYS,
  MAX_DECISION_REVIEW_SNOOZE_DAYS,
  buildDecisionReviewQueue,
  describeDecisionReview,
  describeDecisionReviewReason,
  evaluateDecisionReview,
  formatDecisionReviewSummary,
  markDecisionReviewed,
  normalizeDecisionReviewState,
  resumeDecisionReview,
  setDecisionReviewInterval,
  snoozeDecisionReview,
  type DecisionReview,
  type DecisionReviewReasonCode,
  type DecisionReviewRecord,
  type DecisionReviewState,
} from "../src/decisionReviewScheduler.ts";

const NOW = "2026-12-16T12:00:00Z";
const TODAY = Date.UTC(2026, 11, 16);
const DAY = 86_400_000;
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/** `YYYY-MM-DD`, some days before the reference day; negative numbers lie ahead. */
const ago = (days: number) => new Date(TODAY - days * DAY).toISOString().slice(0, 10);

const record = (patch: Partial<DecisionReviewRecord> = {}): DecisionReviewRecord => ({
  repo: "acme/tool",
  decision: "keep",
  keptAt: ago(10),
  archived: false,
  pushedAt: ago(5),
  note: "Small and fast",
  ...patch,
});
const review = (patch: Partial<DecisionReviewRecord> = {}, options = {}) =>
  evaluateDecisionReview(record(patch), { now: NOW, ...options });
const codes = ({ reasons }: DecisionReview) => reasons.map(({ code }) => code);
const state = (patch: Partial<DecisionReviewState> = {}) => ({ review: patch });

describe("status and due date", () => {
  it("counts the interval from the decision", () => {
    expect(review()).toEqual({
      repo: "acme/tool",
      tracked: true,
      status: "upcoming",
      stage: "kept",
      interval: "auto",
      intervalDays: 90,
      dueOn: ago(-80),
      daysUntilDue: 80,
      priority: 4,
      reasons: [{ code: "since-decision", value: 10 }],
    });
  });

  it("turns from upcoming to due on the day itself and to overdue after the grace period", () => {
    const at = (days: number) => review({ keptAt: ago(days) });
    expect([at(89).status, at(89).daysUntilDue]).toEqual(["upcoming", 1]);
    expect([at(90).status, at(90).daysUntilDue]).toEqual(["due", 0]);
    expect(at(90 + DECISION_REVIEW_GRACE_DAYS - 1).status).toBe("due");
    expect(at(90 + DECISION_REVIEW_GRACE_DAYS).status).toBe("overdue");
  });

  it("counts from the last review, unless the project was kept again afterwards", () => {
    const later = review({ keptAt: ago(200), ...state({ lastReviewedAt: ago(20) }) });
    expect(later.reasons[0]).toEqual({ code: "since-review", value: 20 });
    expect(later.daysUntilDue).toBe(70);

    const again = review({ keptAt: ago(3), ...state({ lastReviewedAt: ago(20) }) });
    expect(again.reasons[0]).toEqual({ code: "since-decision", value: 3 });
    expect(again.daysUntilDue).toBe(87);
  });

  it.each(DECISION_REVIEW_INTERVAL_DAYS)("follows a chosen interval of %i days, whatever the risk", (interval) => {
    const result = review({ archived: true, usageStatus: "want-to-try", ...state({ interval }) });
    expect(result.intervalDays).toBe(interval);
    expect(result.daysUntilDue).toBe(interval - 10);
    expect(codes(result)).toContain("archived");
  });

  it("schedules nothing without a keep decision", () => {
    for (const decision of ["skip", undefined, null, "KEEP" as "keep"] as const) {
      const result = review({ decision });
      expect(result).toMatchObject({ tracked: false, status: "paused", dueOn: null, priority: 0 });
      expect(codes(result)).toEqual(["not-kept"]);
    }
  });
});

describe("automatic interval", () => {
  const auto = (patch: Partial<DecisionReviewRecord>) => {
    const result = review(patch);
    return [result.stage, result.intervalDays, codes(result).slice(1)];
  };

  it("depends on the stage", () => {
    expect(auto({ usageStatus: "want-to-try" })).toEqual(["trial", 30, ["trial"]]);
    expect(auto({ usageStatus: "using" })).toEqual(["adopted", 90, []]);
    expect(auto({ usageStatus: "reference" })).toEqual(["reference", 180, ["reference"]]);
    expect(auto({ usageStatus: "inbox" })).toEqual(["kept", 90, []]);
    expect(auto({ usageStatus: "constructor" as "using" })).toEqual(["kept", 90, []]);
  });

  it("is longer for a healthy project, but not while it is on trial", () => {
    expect(auto({ vitalityScore: 80 })).toEqual(["kept", 180, ["healthy"]]);
    expect(auto({ vitalityScore: 79 })).toEqual(["kept", 90, []]);
    expect(auto({ vitalityScore: 99, usageStatus: "want-to-try" })).toEqual(["trial", 30, ["trial"]]);
  });

  it("is shorter for an unhealthy project and names one cause only", () => {
    expect(auto({ archived: true, pushedAt: ago(900), vitalityScore: 5 })).toEqual(["kept", 30, ["archived"]]);
    expect(auto({ pushedAt: ago(366), vitalityScore: 5 })).toEqual(["kept", 30, ["stale"]]);
    expect(auto({ pushedAt: ago(365), vitalityScore: 49 })).toEqual(["kept", 30, ["weak-vitality"]]);
    expect(auto({ vitalityScore: 50 })).toEqual(["kept", 90, []]);
    expect(auto({ usageStatus: "reference", archived: true })).toEqual(["reference", 30, ["archived"]]);
  });

  it("brings the review forward after a major release, but not to a day before it", () => {
    const early = review({ keptAt: ago(10), majorReleaseAt: ago(2) });
    expect([early.intervalDays, early.daysUntilDue]).toEqual([30, 20]);
    const late = review({ keptAt: ago(60), majorReleaseAt: ago(2) });
    expect([late.status, late.daysUntilDue]).toEqual(["due", -2]);
    // It was already due before the release.
    expect(review({ keptAt: ago(95), majorReleaseAt: ago(2) }).daysUntilDue).toBe(-5);
    expect(late.reasons).toContainEqual({ code: "major-release", value: 2 });
  });

  it("ignores a release from before the last check, and one that is still to come", () => {
    for (const majorReleaseAt of [ago(10), ago(11), ago(-30), "soon"]) {
      expect(codes(review({ majorReleaseAt }))).toEqual(["since-decision"]);
    }
  });
});

describe("snooze", () => {
  it("pauses a due review until the chosen day", () => {
    const paused = review({ keptAt: ago(100), ...state({ snoozedUntil: ago(-7) }) });
    expect(paused).toMatchObject({ status: "paused", tracked: true, dueOn: ago(-7), daysUntilDue: 7, priority: 0 });
    expect(paused.reasons[0]).toEqual({ code: "snoozed", value: 7 });
  });

  it("is due again on the last day of the snooze and counts from there", () => {
    expect(review({ keptAt: ago(200), ...state({ snoozedUntil: ago(0) }) })).toMatchObject({ status: "due", daysUntilDue: 0 });
    expect(review({ keptAt: ago(200), ...state({ snoozedUntil: ago(9) }) })).toMatchObject({ status: "overdue", daysUntilDue: -9 });
  });

  it("never brings a review forward and never lasts longer than the longest snooze", () => {
    expect(review(state({ snoozedUntil: ago(-7) }))).toMatchObject({ status: "upcoming", daysUntilDue: 80 });
    const day = (days: number) => review({ keptAt: ago(100), ...state({ snoozedUntil: ago(-days) }) }).status;
    expect(day(MAX_DECISION_REVIEW_SNOOZE_DAYS)).toBe("paused");
    expect(day(MAX_DECISION_REVIEW_SNOOZE_DAYS + 1)).toBe("overdue");
  });
});

describe("unusable input", () => {
  const BAD_DATES = [undefined, null, "", "soon", "2026-02-30", "2026-13-01", Number.NaN, 0, {}, [], ago(-2), "9999-12-31"];

  it.each(BAD_DATES)("is due today when the decision date is %j", (keptAt) => {
    const result = review({ keptAt: keptAt as string });
    expect(result).toMatchObject({ status: "due", dueOn: ago(0), daysUntilDue: 0 });
    expect(codes(result)[0]).toBe("date-unknown");
  });

  it.each(BAD_DATES)("falls back to the decision when the last review is %j", (value) => {
    expect(review(state({ lastReviewedAt: value as string })).reasons[0].code).toBe("since-decision");
  });

  it("accepts a clock that runs a day ahead", () => {
    expect(review({ keptAt: ago(-1) })).toMatchObject({ status: "upcoming", daysUntilDue: 90 });
  });

  it("ignores vitality scores that are no numbers and clamps the others", () => {
    for (const vitalityScore of [Number.NaN, Number.POSITIVE_INFINITY, "10" as unknown as number, null]) {
      expect(codes(review({ vitalityScore }))).toEqual(["since-decision"]);
    }
    expect(review({ vitalityScore: -20 }).reasons).toContainEqual({ code: "weak-vitality", value: 0 });
    expect(review({ vitalityScore: 900 }).reasons).toContainEqual({ code: "healthy", value: 100 });
  });

  it("does not track malformed records or names", () => {
    const records = [null, undefined, 7, "acme/tool", [], {}, record({ repo: "tool" }), record({ repo: "a/b/c" }),
      record({ repo: "a/`b`" }), record({ repo: "a/b\nc" }), record({ repo: `a/${"b".repeat(200)}` }), record({ repo: 5 as unknown as string })];
    for (const value of records) {
      const result = evaluateDecisionReview(value as DecisionReviewRecord, { now: NOW });
      expect(result).toMatchObject({ repo: "", tracked: false });
    }
    expect(buildDecisionReviewQueue(records as DecisionReviewRecord[], { now: NOW }).items).toEqual([]);
    expect(buildDecisionReviewQueue(null).items).toEqual([]);
    expect(buildDecisionReviewQueue({} as never).items).toEqual([]);
  });

  it("falls back to the clock when the reference time is unusable", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const now of [Number.NaN, 8.64e15, -1, "never", new Date(Number.NaN), null]) {
      const { lastReviewedAt } = markDecisionReviewed(null, { now });
      expect(Math.abs(Date.parse(lastReviewedAt!) - Date.parse(today))).toBeLessThan(2 * DAY);
      expect(evaluateDecisionReview(record(), { now }).dueOn).toMatch(/^\d{4}-\d\d-\d\d$/);
    }
  });
});

describe("time zones", () => {
  const late = "2026-12-16T23:30:00Z";

  it("counts days on the calendar of the reader", () => {
    // Already the 17th in Taipei, still the 16th in Los Angeles.
    const due = (timeZone: string) =>
      evaluateDecisionReview(record({ keptAt: "2026-09-18T01:00:00Z" }), { now: late, timeZone });
    expect(due("Asia/Taipei")).toMatchObject({ dueOn: "2026-12-17", daysUntilDue: 0, status: "due" });
    expect(due("America/Los_Angeles")).toMatchObject({ dueOn: "2026-12-16", daysUntilDue: 0 });
    expect(due("UTC")).toMatchObject({ dueOn: "2026-12-17", daysUntilDue: 1, status: "upcoming" });
  });

  it("keeps a plain date on its day everywhere", () => {
    for (const timeZone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "UTC"]) {
      expect(evaluateDecisionReview(record({ keptAt: "2026-12-01" }), { now: NOW, timeZone }).dueOn).toBe("2027-03-01");
    }
  });

  it("does not lose a day when the clocks change", () => {
    const at = (now: string) =>
      evaluateDecisionReview(record({ keptAt: "2026-03-01T04:30:00Z", ...state({ interval: 30 }) }), {
        now,
        timeZone: "America/New_York",
      }).daysUntilDue;
    // Kept on February 28 at 23:30; the clocks change on March 8.
    expect(at("2026-03-30T03:59:00Z")).toBe(1);
    expect(at("2026-03-30T04:00:00Z")).toBe(0);
  });

  it("treats an unknown zone as UTC", () => {
    for (const timeZone of ["Mars/Olympus", "", null, 5 as unknown as string]) {
      expect(review({}, { timeZone })).toEqual(review());
    }
  });
});

describe("changes by the reader", () => {
  const before: DecisionReviewState = Object.freeze({
    interval: 30,
    lastReviewedAt: "2026-01-01",
    snoozedUntil: "2026-12-20",
  });

  it("marks a review as done and ends the snooze", () => {
    const after = markDecisionReviewed(before, { now: NOW });
    expect(after).toEqual({ interval: 30, lastReviewedAt: "2026-12-16T12:00:00.000Z", snoozedUntil: null });
    expect(review({ keptAt: ago(300), review: after })).toMatchObject({ status: "upcoming", daysUntilDue: 30 });
  });

  it("snoozes from today on the calendar of the reader", () => {
    const until = (options: object) => snoozeDecisionReview(before, { now: "2026-12-16T23:30:00Z", ...options }).snoozedUntil;
    expect(until({})).toBe("2026-12-23");
    expect(until({ timeZone: "Asia/Taipei" })).toBe("2026-12-24");
    expect(until({ days: 30 })).toBe("2027-01-15");
    expect(until({ days: Number.NaN })).toBe("2026-12-23");
    expect(until({ days: -4 })).toBe("2026-12-17");
    expect(until({ days: 1e9 })).toBe("2027-12-16");
  });

  it("resumes a snoozed review", () => {
    expect(resumeDecisionReview(before)).toEqual({ ...before, snoozedUntil: null });
  });

  it("changes the interval and drops the old snooze, but ignores an unknown interval", () => {
    expect(setDecisionReviewInterval(before, 180)).toEqual({ ...before, interval: 180, snoozedUntil: null });
    expect(setDecisionReviewInterval(before, 45 as 30)).toEqual(before);
  });

  it("copies known fields only", () => {
    const hostile = JSON.parse('{"__proto__":{"interval":30},"interval":"90","lastReviewedAt":5,"snoozedUntil":"x","extra":1}');
    const empty = { interval: "auto", lastReviewedAt: null, snoozedUntil: null };
    for (const value of [hostile, null, undefined, 3, "x", []]) {
      expect(normalizeDecisionReviewState(value)).toEqual(empty);
    }
    expect(normalizeDecisionReviewState({ ...before, extra: 1 })).toEqual(before);
  });
});

describe("priority and queue", () => {
  it("rises with the delay and the risk, and stays between 0 and 100", () => {
    const priority = (patch: Partial<DecisionReviewRecord>) => review(patch).priority;
    expect(priority({ keptAt: ago(120) })).toBeGreaterThan(priority({ keptAt: ago(90) }));
    expect(priority({ keptAt: ago(90) })).toBeGreaterThan(priority({ keptAt: ago(89) }));
    expect(priority({ note: " ", reason: null })).toBe(priority({}) + 5);
    expect(priority({ note: "", reason: "Fits our stack" })).toBe(priority({}));
    const worst = priority({
      keptAt: ago(5000), archived: true, majorReleaseAt: ago(1), usageStatus: "want-to-try", note: "",
    });
    expect(worst).toBe(100);
  });

  const mixed = [
    record({ repo: "b/upcoming" }),
    record({ repo: "a/snoozed", keptAt: ago(100), ...state({ snoozedUntil: ago(-3) }) }),
    record({ repo: "c/overdue", keptAt: ago(200) }),
    record({ repo: "d/due", keptAt: ago(91) }),
    record({ repo: "e/archived", keptAt: ago(200), archived: true }),
    record({ repo: "f/skipped", decision: "skip" }),
    null,
  ];

  it("lists the most urgent first and counts each status", () => {
    const queue = buildDecisionReviewQueue(mixed, { now: NOW });
    expect(queue.items.map(({ repo }) => repo)).toEqual(["e/archived", "c/overdue", "d/due", "b/upcoming", "a/snoozed"]);
    expect(queue.counts).toEqual({ overdue: 2, due: 1, upcoming: 1, paused: 1 });
  });

  it("does not depend on the order of the input, also with duplicates", () => {
    const records = [...mixed, record({ repo: "B/Upcoming", keptAt: ago(400) }), record({ repo: "__proto__/constructor" })];
    const queue = buildDecisionReviewQueue(records, { now: NOW });
    // Of the two records of one project, the older decision is the more urgent one.
    expect(queue.items.map(({ repo }) => repo).filter((repo) => /upcoming/i.test(repo))).toEqual(["B/Upcoming"]);
    expect(buildDecisionReviewQueue([...records].reverse(), { now: NOW })).toEqual(queue);
  });

  it("handles 20,000 records without touching them", () => {
    const records = Array.from({ length: 20_000 }, (_, i) =>
      Object.freeze(record({ repo: `owner-${i % 97}/repo-${i}`, keptAt: ago(i % 400), archived: i % 11 === 0 })),
    );
    const queue = buildDecisionReviewQueue(Object.freeze(records), { now: NOW, timeZone: "Asia/Taipei" });
    expect(queue.items).toHaveLength(20_000);
    expect(Object.values(queue.counts).reduce((a, b) => a + b)).toBe(20_000);
    expect(queue.items.every(({ priority }) => Number.isInteger(priority) && priority >= 0 && priority <= 100)).toBe(true);
  });
});

describe("texts", () => {
  const ALL_CODES: DecisionReviewReasonCode[] = [
    "not-kept", "date-unknown", "since-decision", "since-review", "snoozed", "archived", "stale",
    "weak-vitality", "major-release", "trial", "reference", "healthy", "no-rationale",
  ];
  const states = [
    review(),
    review({ keptAt: ago(90) }),
    review({ keptAt: ago(92) }),
    review({ keptAt: ago(120) }),
    review({ keptAt: ago(120), ...state({ snoozedUntil: ago(-4) }) }),
    review({ decision: "skip" }),
  ];

  it("describes every state and reason in five languages", () => {
    const all = LOCALES.map((locale) => [
      ...states.map((item) => describeDecisionReview(item, locale)),
      ...ALL_CODES.flatMap((code) => [0, 1, 42].map((value) => describeDecisionReviewReason({ code, value }, locale))),
    ]);
    for (const texts of all) {
      expect(texts.every((text) => text.length > 0 && !/undefined|NaN|null/.test(text))).toBe(true);
      expect(new Set(texts.slice(0, states.length)).size).toBe(states.length);
    }
    expect(new Set(all.map((texts) => texts.join("|"))).size).toBe(LOCALES.length);
  });

  it("says one day, not one days", () => {
    expect(describeDecisionReview(review({ keptAt: ago(89) }), "en")).toBe("Next review in 1 day");
    expect(describeDecisionReview(review({ keptAt: ago(97) }), "en")).toBe("Review overdue by 7 days");
  });

  it("falls back to English", () => {
    const queue = buildDecisionReviewQueue([record()], { now: NOW });
    const english = formatDecisionReviewSummary(queue, { locale: "en" });
    for (const locale of ["fr", "", null, undefined, 4 as unknown as string]) {
      expect(formatDecisionReviewSummary(queue, { locale })).toBe(english);
    }
    expect(formatDecisionReviewSummary(queue, { locale: "zh-Hant-HK" })).toContain("決策回顧");
  });

  it("summarizes counts only, and names on request, but never what the reader wrote", () => {
    const secret = "ghp_private remark";
    const records = Array.from({ length: 12 }, (_, i) =>
      record({ repo: `acme/tool_${i}`, keptAt: ago(200 - i), note: secret, reason: secret }),
    );
    const queue = buildDecisionReviewQueue(records, { now: NOW });
    expect(JSON.stringify(queue)).not.toContain("private");
    for (const locale of LOCALES) {
      const counts = formatDecisionReviewSummary(queue, { locale });
      expect(counts).not.toMatch(/acme|private/);
      expect(counts).toContain("12");
      const named = formatDecisionReviewSummary(queue, { locale, includeProjects: true });
      expect(named).toContain("`acme/tool_0`");
      expect(named.match(/acme/g)).toHaveLength(10);
      expect(named).not.toContain("private");
      expect(formatDecisionReviewSummary({ ...queue, items: [] }, { locale })).not.toContain("12");
    }
    expect(formatDecisionReviewSummary(queue, { includeProjects: true })).toContain("- 2 more projects");
  });
});

it("is exported from the package", () => {
  expect(core.evaluateDecisionReview).toBe(evaluateDecisionReview);
  expect(core.buildDecisionReviewQueue).toBe(buildDecisionReviewQueue);
});
