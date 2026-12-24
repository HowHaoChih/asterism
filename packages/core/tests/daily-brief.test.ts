/** The daily brief: what makes the plan, in which order, on which day, and what stays private. */
import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  DAILY_BRIEF_ACTION_KINDS,
  DAILY_BRIEF_RELEASE_DAYS,
  DAILY_BRIEF_STALE_DAYS,
  buildDailyBrief,
  dailyBriefLabels,
  formatDailyBriefDate,
  formatDailyBriefMarkdown,
  type DailyBriefOptions,
  type DailyBriefQueueInput,
  type DailyBriefRepoInput,
  type DailyBriefSnapshot,
} from "../src/dailyBrief.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import type { SpacedReviewItemInput } from "../src/spacedReview.ts";

/** A Friday. */
const NOW = "2026-12-25T12:00:00Z";
const daysAgo = (days: number, from = NOW) => new Date(Date.parse(from) - days * 86_400_000).toISOString();

/** A project that needs nothing. */
const repo = (fullName: string, patch: Partial<DailyBriefRepoInput> = {}): DailyBriefRepoInput => ({
  fullName,
  starredAt: daysAgo(20),
  archived: false,
  pushedAt: daysAgo(2),
  license: "MIT",
  vitalityScore: 80,
  hasNote: true,
  ...patch,
});
const queued = (fullName: string, patch: Partial<DailyBriefQueueInput> = {}): DailyBriefQueueInput => ({
  fullName,
  status: "queued",
  addedAt: daysAgo(5),
  updatedAt: daysAgo(5),
  ...patch,
});
const review = (fullName: string, dueOn: string): SpacedReviewItemInput => ({
  fullName,
  lastReviewedAt: daysAgo(20),
  reviewCount: 2,
  confidence: "good",
  level: 2,
  streak: 2,
  dueOn,
});
const major = (days: number) => ({ publishedAt: daysAgo(days), isMajor: true });
const brief = (snapshot: DailyBriefSnapshot, options: DailyBriefOptions = {}) =>
  buildDailyBrief(snapshot, { referenceDate: NOW, ...options });
const ids = (snapshot: DailyBriefSnapshot, options?: DailyBriefOptions) =>
  brief(snapshot, options).actions.map(({ id }) => id);

/** One candidate for every kind of action. */
const EVERYTHING: Required<DailyBriefSnapshot> = {
  repos: [
    repo("acme/archived", { archived: true, usageStatus: "using" }),
    repo("acme/shipped", { latestRelease: major(3), usageStatus: "using" }),
    repo("acme/unlicensed", { license: "", usageStatus: "using" }),
    repo("acme/quiet", { pushedAt: daysAgo(500), usageStatus: "using" }),
    repo("acme/fresh", { starredAt: daysAgo(1), hasNote: false }),
    repo("acme/old", { starredAt: daysAgo(400) }),
  ],
  queue: [queued("acme/waiting")],
  reviews: [review("acme/due", "2026-12-21")],
};

describe("the plan", () => {
  it("keeps the three most important actions and adds up their time", () => {
    const result = brief(EVERYTHING);
    expect(result).toMatchObject({
      status: "plan",
      date: "2026-12-25",
      projectCount: 6,
      estimatedMinutes: 23,
      reviews: { overdue: 1, dueToday: 0 },
      queue: { waiting: 1, reading: 0 },
      revisit: { repo: "acme/old", savedDaysAgo: 400 },
      skipped: 0,
    });
    expect(result.actions).toEqual([
      {
        id: "archived:acme/archived",
        kind: "archived",
        repo: "acme/archived",
        count: 1,
        reason: { code: "archived", value: null },
        relation: "using",
        minutes: 10,
      },
      {
        id: "release:acme/shipped",
        kind: "release",
        repo: "acme/shipped",
        count: 1,
        reason: { code: "released", value: 3 },
        relation: "using",
        minutes: 10,
      },
      {
        id: "review:acme/due",
        kind: "review",
        repo: "acme/due",
        count: 1,
        reason: { code: "review_overdue", value: 4 },
        relation: "saved",
        minutes: 3,
      },
    ]);
  });

  it("moves on to the next kind once one is dealt with", () => {
    let left = EVERYTHING;
    const order: string[] = [];
    for (;;) {
      const [first] = brief(left).actions;
      if (!first) break;
      order.push(first.kind);
      const others = <T extends { fullName: string }>(list: readonly (T | null | undefined)[] | null) =>
        (list ?? []).filter((item): item is T => item?.fullName !== first.repo);
      left = { repos: others(left.repos), queue: others(left.queue), reviews: others(left.reviews) };
    }
    expect(order).toEqual(["archived", "release", "review", "license", "maintenance", "read", "note"]);
    expect(new Set(order)).toEqual(new Set(DAILY_BRIEF_ACTION_KINDS));
  });

  it("puts what the reader uses before what is merely saved", () => {
    const saved = [repo("acme/a", { archived: true }), repo("acme/b", { archived: true })];
    expect(ids({ repos: [...saved, repo("acme/z", { archived: true, usageStatus: "using" })] })).toEqual([
      "archived:acme/z",
    ]);
    expect(brief({ repos: saved, queue: [queued("acme/b")] }).actions[0]).toMatchObject({
      id: "archived:acme/b",
      relation: "reading",
    });
    expect(brief({ repos: [repo("acme/t", { archived: true, usageStatus: "want-to-try" })] }).actions[0]!.relation).toBe(
      "trying",
    );
    // A saved project that was archived is less urgent than a promise to read.
    expect(ids({ repos: saved.slice(0, 1), queue: [queued("acme/r")] })).toEqual(["read:acme/r", "archived:acme/a"]);
  });

  it("names every project once", () => {
    const everywhere = repo("acme/one", {
      archived: true,
      usageStatus: "using",
      latestRelease: major(1),
      starredAt: daysAgo(3),
      hasNote: false,
    });
    const result = brief({
      repos: [everywhere],
      queue: [queued("ACME/one", { status: "reading" }), queued("acme/two")],
      reviews: [review("acme/one", "2026-12-20"), review("acme/two", "2026-12-24")],
    });
    // The second review stands in for the first, and still covers both.
    expect(result.actions.map(({ id, count }) => [id, count])).toEqual([
      ["archived:acme/one", 1],
      ["review:acme/two", 2],
    ]);
  });

  it("groups reviews and plans at most five of them", () => {
    const reviews = Array.from({ length: 9 }, (_, i) => review(`acme/r${i}`, i < 2 ? "2026-12-24" : "2026-12-25"));
    const result = brief({ reviews: [...reviews, review("acme/later", "2026-12-26")] });
    expect(result.reviews).toEqual({ overdue: 2, dueToday: 7 });
    expect(result.actions).toMatchObject([
      { kind: "review", count: 9, minutes: 15, reason: { code: "review_overdue", value: 1 } },
    ]);
    expect(brief({ reviews: reviews.slice(2) }).actions[0]!.reason).toEqual({ code: "review_today", value: null });
  });

  it("finishes what was begun, then takes the longest wait", () => {
    const queue = [
      queued("acme/new", { addedAt: daysAgo(1) }),
      queued("acme/undated", { addedAt: null, updatedAt: "nonsense" }),
      queued("acme/old", { addedAt: daysAgo(40) }),
      queued("acme/done", { status: "done", addedAt: daysAgo(90) }),
    ];
    const waiting = brief({ queue });
    expect(waiting.queue).toEqual({ waiting: 3, reading: 0 });
    expect(waiting.actions).toMatchObject([{ repo: "acme/old", reason: { code: "waiting", value: 40 }, minutes: 25 }]);
    const reading = brief({ queue: [...queue, queued("acme/open", { status: "reading", updatedAt: daysAgo(6) })] });
    expect(reading.actions).toMatchObject([{ repo: "acme/open", reason: { code: "in_progress", value: 6 } }]);
    expect(brief({ queue: queue.slice(1, 2) }).actions[0]!.reason).toEqual({ code: "waiting", value: null });
  });

  it("asks for a note only while the memory is fresh and the note is known to be missing", () => {
    const fresh = (patch: Partial<DailyBriefRepoInput>) => ids({ repos: [repo("acme/a", patch)] });
    expect(fresh({ starredAt: daysAgo(14), hasNote: false })).toEqual(["note:acme/a"]);
    expect(fresh({ starredAt: daysAgo(15), hasNote: false })).toEqual([]);
    expect(fresh({ starredAt: daysAgo(1), hasNote: null })).toEqual([]);
    expect(fresh({ starredAt: null, hasNote: false })).toEqual([]);
  });

  it("is calm when nothing needs attention, and empty without a library", () => {
    const calm = brief({ repos: [repo("acme/a")] });
    expect(calm).toMatchObject({ status: "clear", actions: [], alerts: [], estimatedMinutes: 0, revisit: null });
    for (const snapshot of [{}, null, undefined, { repos: null, queue: null, reviews: null }]) {
      expect(buildDailyBrief(snapshot, { referenceDate: NOW })).toMatchObject({
        status: "empty",
        date: "2026-12-25",
        projectCount: 0,
        actions: [],
      });
    }
  });
});

describe("alerts", () => {
  it("counts each kind and how many of them are in use", () => {
    expect(brief(EVERYTHING).alerts).toEqual([
      { kind: "archived", count: 1, inUse: 1 },
      { kind: "release", count: 1, inUse: 1 },
      { kind: "maintenance", count: 1, inUse: 1 },
      { kind: "license", count: 1, inUse: 1 },
    ]);
    expect(brief({ repos: [repo("acme/a", { archived: true }), repo("acme/b", { archived: true })] }).alerts).toEqual([
      { kind: "archived", count: 2, inUse: 0 },
    ]);
  });

  it("does not report an archived project as unmaintained or unlicensed, too", () => {
    const { alerts } = brief({ repos: [repo("acme/a", { archived: true, license: "", pushedAt: daysAgo(900) })] });
    expect(alerts.map(({ kind }) => kind)).toEqual(["archived"]);
  });

  it("does not take unknown facts for bad ones", () => {
    const unknown = { fullName: "acme/a", starredAt: daysAgo(20) };
    expect(brief({ repos: [unknown] })).toMatchObject({ status: "clear", alerts: [] });
  });

  it("respects the limits of a release, a silence and a weak score", () => {
    const kinds = (patch: Partial<DailyBriefRepoInput>) =>
      brief({ repos: [repo("acme/a", patch)] }).alerts.map(({ kind }) => kind);
    expect(kinds({ latestRelease: major(DAILY_BRIEF_RELEASE_DAYS) })).toEqual(["release"]);
    expect(kinds({ latestRelease: major(DAILY_BRIEF_RELEASE_DAYS + 1) })).toEqual([]);
    expect(kinds({ latestRelease: { publishedAt: daysAgo(1), isMajor: false } })).toEqual([]);
    expect(kinds({ pushedAt: daysAgo(DAILY_BRIEF_STALE_DAYS) })).toEqual(["maintenance"]);
    expect(kinds({ pushedAt: daysAgo(DAILY_BRIEF_STALE_DAYS - 1) })).toEqual([]);
    expect(kinds({ vitalityScore: 34 })).toEqual(["maintenance"]);
    for (const vitalityScore of [35, -1, 101, Number.NaN, null]) expect(kinds({ vitalityScore })).toEqual([]);
  });

  it("leaves skipped projects alone", () => {
    const result = brief({
      repos: [repo("acme/a", { archived: true, starredAt: daysAgo(90), decision: "skip" })],
    });
    expect(result).toMatchObject({ status: "clear", alerts: [], revisit: null, projectCount: 1 });
  });
});

describe("the day", () => {
  it("begins at local midnight", () => {
    const at = (referenceDate: string, utcOffsetMinutes: number) =>
      brief({ reviews: [review("acme/a", "2026-12-25")] }, { referenceDate, utcOffsetMinutes });
    // 15:59 and 16:00 UTC are the last minute and midnight in Taipei.
    expect(at("2026-12-24T15:59:59Z", 480)).toMatchObject({ date: "2026-12-24", reviews: { dueToday: 0 } });
    expect(at("2026-12-24T16:00:00Z", 480)).toMatchObject({ date: "2026-12-25", reviews: { dueToday: 1 } });
    expect(at("2026-12-26T07:59:59Z", -480)).toMatchObject({ date: "2026-12-25", reviews: { dueToday: 1 } });
    expect(at("2026-12-26T08:00:00Z", -480)).toMatchObject({ date: "2026-12-26", reviews: { overdue: 1 } });
  });

  it("counts days on the calendar and not in hours", () => {
    const released = (publishedAt: string, utcOffsetMinutes: number) =>
      brief(
        { repos: [repo("acme/a", { latestRelease: { publishedAt, isMajor: true } })] },
        { referenceDate: "2026-12-25T00:30:00Z", utcOffsetMinutes },
      ).actions[0]!.reason.value;
    expect(released("2026-12-24T23:30:00Z", 0)).toBe(1);
    expect(released("2026-12-24T23:30:00Z", 480)).toBe(0);
  });

  it("reads dates, timestamps and Date objects, and limits absurd offsets", () => {
    const day = (options: DailyBriefOptions) => buildDailyBrief({}, options).date;
    expect(day({ referenceDate: new Date(NOW) })).toBe("2026-12-25");
    expect(day({ referenceDate: Date.parse(NOW) })).toBe("2026-12-25");
    expect(day({ referenceDate: "2028-02-29" })).toBe("2028-02-29");
    expect(day({ referenceDate: NOW, utcOffsetMinutes: Number.NaN })).toBe("2026-12-25");
    expect(day({ referenceDate: NOW, utcOffsetMinutes: 1e9 })).toBe("2026-12-26");
  });

  it("falls back to the clock for an unusable reference date", () => {
    for (const referenceDate of ["soon", "2026-02-30", "", null, Number.NaN, Infinity, 8.64e15, new Date(Number.NaN)]) {
      const before = new Date().toISOString().slice(0, 10);
      const { date } = buildDailyBrief({}, { referenceDate });
      expect([before, new Date().toISOString().slice(0, 10)], String(referenceDate)).toContain(date);
    }
  });

  it("ignores dates that cannot be right", () => {
    for (const date of ["soon", "2026-02-30", "1970-01-01T00:00:00Z", "2031-01-01T00:00:00Z", "", null, 7, {}]) {
      const result = brief({
        repos: [
          repo("acme/a", {
            starredAt: date as string,
            keptAt: date as string,
            pushedAt: date as string,
            latestRelease: { publishedAt: date as string, isMajor: true },
            hasNote: false,
          }),
        ],
        queue: [queued("acme/b", { status: "reading", addedAt: date as string, updatedAt: date as string })],
      });
      expect(result.alerts, String(date)).toEqual([]);
      expect(result.actions, String(date)).toMatchObject([{ id: "read:acme/b", reason: { value: null } }]);
      expect(result.revisit, String(date)).toEqual({ repo: "acme/a", savedDaysAgo: null });
    }
    // A clock that runs a few hours ahead is no reason to lose a release.
    expect(brief({ repos: [repo("acme/a", { latestRelease: major(-0.5) })] }).actions[0]!.reason.value).toBe(0);
  });

  it("measures an older snapshot on the day it was recorded", () => {
    const repos = [repo("acme/a", { pushedAt: "2025-11-01T00:00:00Z", latestRelease: major(5), starredAt: daysAgo(90) })];
    const later = { referenceDate: "2027-12-25T12:00:00Z" };
    expect(brief({ repos }, later).alerts.map(({ kind }) => kind)).toEqual(["maintenance"]);
    const recorded = brief({ repos }, { ...later, recordedAt: NOW });
    expect(recorded.date).toBe("2027-12-25");
    expect(recorded.alerts.map(({ kind }) => kind)).toEqual(["release", "maintenance"]);
    expect(recorded.actions[0]!.reason).toEqual({ code: "released", value: 5 });
  });
});

describe("the rediscovery", () => {
  const library = Array.from({ length: 40 }, (_, i) => repo(`acme/p${i}`, { starredAt: daysAgo(100 + i) }));

  it("stays for the day and changes with it", () => {
    const pick = (referenceDate: string) => brief({ repos: library }, { referenceDate }).revisit!.repo;
    expect(pick("2026-12-25T00:00:00Z")).toBe(pick("2026-12-25T23:59:59Z"));
    const month = Array.from({ length: 30 }, (_, i) => pick(daysAgo(-i)));
    expect(new Set(month).size).toBeGreaterThan(12);
  });

  it("is old enough, alive, dated if possible and not on the plan already", () => {
    const pick = (snapshot: DailyBriefSnapshot) => brief(snapshot).revisit;
    expect(pick({ repos: [repo("acme/a", { starredAt: daysAgo(29) })] })).toBeNull();
    expect(pick({ repos: [repo("acme/a", { starredAt: daysAgo(30) })] })).toEqual({ repo: "acme/a", savedDaysAgo: 30 });
    expect(pick({ repos: [repo("acme/a", { starredAt: daysAgo(90), archived: true })] })).toBeNull();
    const undated = Array.from({ length: 30 }, (_, i) => repo(`acme/u${i}`, { starredAt: null }));
    expect(pick({ repos: [...undated, library[0]!] })!.repo).toBe("acme/p0");
    const [first] = library;
    expect(pick({ repos: [first!], queue: [queued("ACME/P0")] })).toBeNull();
    expect(pick({ repos: [first!], reviews: [review("acme/p0", "2026-12-25")] })).toBeNull();
    expect(pick({ repos: [first!], queue: [queued("acme/p0", { status: "done" })] })!.repo).toBe("acme/p0");
  });

  it("rotates equal suggestions, so that an ignored one does not come back every day", () => {
    const repos = library.map((item) => ({ ...item, archived: true }));
    const week = Array.from({ length: 7 }, (_, i) => ids({ repos }, { referenceDate: daysAgo(-i) })[0]);
    expect(new Set(week).size).toBeGreaterThan(3);
  });
});

describe("the input", () => {
  it("does not depend on the order, and is not changed", () => {
    const snapshot: Required<DailyBriefSnapshot> = {
      repos: [
        ...EVERYTHING.repos!,
        ...Array.from({ length: 30 }, (_, i) =>
          repo(`acme/x${i}`, { archived: i % 3 === 0, starredAt: daysAgo(50 + i), pushedAt: daysAgo(i * 30) }),
        ),
        repo("ACME/Shipped", { license: null, hasNote: null, pushedAt: null }),
      ],
      queue: [queued("acme/q1"), queued("acme/q2"), queued("Acme/Q1", { status: "reading" })],
      reviews: [review("acme/r1", "2026-12-25"), review("acme/r2", "2026-12-25")],
    };
    const frozen = JSON.stringify(snapshot);
    const reversed = {
      repos: [...snapshot.repos!].reverse(),
      queue: [...snapshot.queue!].reverse(),
      reviews: [...snapshot.reviews!].reverse(),
    };
    expect(brief(reversed)).toEqual(brief(snapshot));
    expect(brief(snapshot)).toEqual(brief(snapshot));
    expect(JSON.stringify(snapshot)).toBe(frozen);
  });

  it("merges duplicates whatever their case", () => {
    const result = brief({
      repos: [
        repo("Acme/One", { archived: null, starredAt: daysAgo(10), hasNote: false }),
        repo(" acme/one ", { archived: true, starredAt: daysAgo(50), hasNote: true, usageStatus: "using" }),
      ],
      queue: [
        queued("acme/two", { status: "reading", updatedAt: daysAgo(9) }),
        queued("ACME/two", { status: "done", updatedAt: daysAgo(1) }),
      ],
    });
    expect(result).toMatchObject({
      projectCount: 1,
      alerts: [{ kind: "archived", count: 1, inUse: 1 }],
      queue: { waiting: 0, reading: 0 },
    });
    expect(result.actions.map(({ repo: name }) => name)).toEqual(["Acme/One"]);
  });

  it("skips records without a usable name or status and survives hostile ones", () => {
    const bad = [null, undefined, 7, "x", {}, { fullName: 3 }, { fullName: "../etc" }, { fullName: "a/b/c" }];
    const result = brief({
      repos: [...bad, { fullName: "constructor/prototype" }] as DailyBriefRepoInput[],
      queue: [...bad, { fullName: "acme/a", status: "constructor" }, queued("acme/b")] as DailyBriefQueueInput[],
      reviews: [...bad, review("acme/c", "2026-12-25")] as SpacedReviewItemInput[],
    });
    expect(result.skipped).toBe(bad.length * 3 + 1);
    expect(result).toMatchObject({ projectCount: 1, queue: { waiting: 1 }, reviews: { dueToday: 1 } });
    for (const list of ["text", 7, { length: 3 }]) {
      const broken = { repos: list, queue: list, reviews: list } as unknown as DailyBriefSnapshot;
      expect(brief(broken).status).toBe("empty");
    }
  });
});

describe("the words", () => {
  it("covers every action, reason and alert in five languages", () => {
    const seen = new Map<string, Set<string>>();
    for (const locale of SUPPORTED_LOCALES) {
      const labels = dailyBriefLabels(locale);
      const texts = [labels.title, labels.clear, labels.empty, labels.minutes(5), labels.saved(40), labels.saved(null)];
      for (const kind of DAILY_BRIEF_ACTION_KINDS) {
        for (const code of ["in_progress", "waiting"] as const) {
          texts.push(labels.action({ kind, count: 2, reason: { code, value: 1 } }));
        }
      }
      for (const code of [
        "archived", "released", "review_overdue", "review_today", "in_progress", "waiting",
        "no_license", "no_push", "weak_vitality", "no_note",
      ] as const) {
        for (const value of [0, 1, 12, null]) {
          texts.push(labels.reason({ kind: "archived", count: 1, relation: "using", reason: { code, value } }));
        }
      }
      for (const { kind } of brief(EVERYTHING).alerts) texts.push(labels.alert({ kind, count: 2, inUse: 1 }));
      for (const text of texts) expect(text, locale).toMatch(/\S/);
      expect(texts.join(), locale).not.toMatch(/undefined|null|NaN|\[object/);
      seen.set(locale, new Set([labels.title]));
    }
    expect(new Set([...seen.values()].flatMap((titles) => [...titles])).size).toBe(5);
  });

  it("falls back to English, and reads the variants of a language", () => {
    for (const locale of [undefined, null, "", "fr", "xx-YY"]) {
      expect(dailyBriefLabels(locale).title).toBe("Daily curator brief");
    }
    expect(dailyBriefLabels("zh-Hant-HK").title).toBe("今日策展簡報");
    expect(dailyBriefLabels("ja-JP").title).toBe(dailyBriefLabels("ja").title);
  });

  it("does not repeat the queue in a reading reason, and says one day, not one days", () => {
    const labels = dailyBriefLabels("en");
    const reason = { code: "waiting" as const, value: 1 };
    expect(labels.reason({ kind: "read", count: 1, relation: "reading", reason })).toBe("Waiting for 1 day");
    expect(labels.reason({ kind: "read", count: 1, relation: "using", reason })).toBe("Waiting for 1 day, in use");
    expect(labels.reviews(0, 0)).toBe("No reviews due");
    expect(labels.queue(2, 1)).toBe("1 in progress, 2 to read");
  });

  it("writes the day with its weekday", () => {
    expect(formatDailyBriefDate("2026-12-25", "en")).toBe("Friday, December 25, 2026");
    expect(formatDailyBriefDate("2026-12-25", "fr")).toBe("Friday, December 25, 2026");
    expect(formatDailyBriefDate("2026-12-25", "zh-TW")).toMatch(/2026年12月25日.*星期五/);
    expect(formatDailyBriefDate("2026-12-25", "ja")).toMatch(/12月25日.*金曜日/);
    expect(formatDailyBriefDate("2026-12-25", "ko")).toMatch(/12월 25일.*금요일/);
    expect(formatDailyBriefDate("2026-13-45", "en")).toBe("2026-13-45");
    expect(formatDailyBriefDate("soon")).toBe("soon");
  });
});

describe("the summary", () => {
  it("is a checklist with counts", () => {
    expect(formatDailyBriefMarkdown(brief(EVERYTHING), "en")).toBe(
      [
        "# Daily curator brief",
        "",
        "- Date: 2026-12-25",
        "- Plan: 3 actions, about 23 min",
        "- Reviews: 1 overdue",
        "- Reading queue: 1 to read",
        "",
        "## Today",
        "",
        "- [ ] Decide whether to replace this archived project: Archived by its owner, no more updates, in use (10 min)",
        "- [ ] Read the breaking changes before you update: Major release 3 days ago, in use (10 min)",
        "- [ ] Review 1 project: The oldest is 4 days overdue (3 min)",
        "",
        "## Alerts",
        "",
        "- 1 archived, 1 in use",
        "- 1 major release, 1 in use",
        "- 1 unmaintained, 1 in use",
        "- 1 without a license, 1 in use",
        "",
        "## Rediscover",
        "",
        "- Look at an older project again (saved 400 days ago)",
        "",
        "_This summary contains no project names, notes or account names._",
        "",
      ].join("\n"),
    );
  });

  it.each(SUPPORTED_LOCALES)("names no project, note or token in %s", (locale) => {
    const secret = ["gh", "p_", "Q7w8".repeat(9)].join("");
    const hostile = (snapshot: Required<DailyBriefSnapshot>): DailyBriefSnapshot => ({
      ...snapshot,
      repos: snapshot.repos!.map((item, i) => ({
        ...item!,
        fullName: `private-owner/${secret}${i}`,
        note: "a private note",
        description: "[x](javascript:alert(1))",
        license: item!.license && `MIT ${secret}`,
      })),
    });
    for (const snapshot of [hostile(EVERYTHING), EVERYTHING]) {
      const text = formatDailyBriefMarkdown(brief(snapshot), locale);
      expect(text).toContain(dailyBriefLabels(locale).title);
      expect(text.match(/^- \[ \] /gm)).toHaveLength(3);
      expect(text).not.toMatch(/acme|private-|javascript|Q7w8|undefined|NaN/);
      // No `owner/name` anywhere; "35 / 100" has spaces.
      expect(text).not.toMatch(/[\w.-]+\/[\w.-]+/);
    }
  });

  it("says so when there is nothing to do or nothing at all", () => {
    const clear = formatDailyBriefMarkdown(brief({ repos: [repo("acme/a")] }), "en");
    expect(clear).toContain("Nothing needs your attention today.");
    expect(clear).not.toMatch(/Plan:|Alerts|Rediscover/);
    const empty = formatDailyBriefMarkdown(brief({}), "xx");
    expect(empty).toContain("No projects saved yet.");
    expect(empty).not.toContain("Reviews:");
  });
});

it("plans 5,000 projects within 250 ms", () => {
  const snapshot: DailyBriefSnapshot = {
    repos: Array.from({ length: 5000 }, (_, i) =>
      repo(`owner-${i % 700}/repo-${i}`, {
        archived: i % 40 === 0,
        license: i % 9 === 0 ? "" : "MIT",
        pushedAt: daysAgo(i % 800),
        starredAt: daysAgo(i % 1500),
        latestRelease: major(i % 60),
        usageStatus: i % 50 === 0 ? "using" : "inbox",
        hasNote: i % 3 === 0,
        vitalityScore: i % 100,
      }),
    ),
    queue: Array.from({ length: 5000 }, (_, i) => queued(`owner-${i % 700}/repo-${i}`, { addedAt: daysAgo(i % 300) })),
    reviews: Array.from({ length: 5000 }, (_, i) => review(`owner-${i % 700}/repo-${i}`, daysAgo((i % 60) - 30).slice(0, 10))),
  };
  brief(snapshot);
  const elapsed = Math.min(
    ...Array.from({ length: 3 }, () => {
      const started = performance.now();
      formatDailyBriefMarkdown(brief(snapshot), "en");
      return performance.now() - started;
    }),
  );
  expect(brief(snapshot)).toMatchObject({ projectCount: 5000, status: "plan" });
  expect(elapsed).toBeLessThan(250);
});

it("is exported from the package without replacing anything", () => {
  expect(core.buildDailyBrief).toBe(buildDailyBrief);
  expect(core.formatDailyBriefMarkdown).toBe(formatDailyBriefMarkdown);
  for (const kept of [core.buildSpacedReviewPlan, core.buildWeeklyReviewPlan, core.computeSinceLastVisit]) {
    expect(typeof kept).toBe("function");
  }
});
