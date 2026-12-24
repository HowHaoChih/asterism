import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import { SUPPORTED_LOCALES } from "../src/i18n.ts";
import {
  READING_SESSION_LOG_LIMIT,
  READING_SESSION_MAX_REPOS,
  READING_SESSION_RECENT_LIMIT,
  addReadingSession,
  buildReadingSessionReport,
  formatReadingSessionMarkdown,
  normalizeReadingSession,
  normalizeReadingSessionLog,
  pruneReadingSessionLog,
  readingSessionLogLabels,
  readingSessionWeekEnd,
  trimReadingSessionLog,
  type ReadingSessionInput,
  type ReadingSessionOptions,
} from "../src/readingSessionLog.ts";

/** A Thursday. */
const NOW = "2026-12-24T12:00:00Z";
const at = (referenceDate: string, utcOffsetMinutes = 0): ReadingSessionOptions => ({ referenceDate, utcOffsetMinutes });
const plus = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000).toISOString();

/** A session of `minutes` that starts at `startedAt`. The patch may hold anything. */
const session = (
  startedAt: string,
  minutes = 25,
  patch: Partial<Record<keyof ReadingSessionInput, unknown>> = {},
) => ({ startedAt, endedAt: plus(startedAt, minutes), mode: "focus", ...patch }) as ReadingSessionInput;
/** A session on a day in December 2026, at nine. */
const on = (day: number, minutes = 25, patch?: Parameters<typeof session>[2]) =>
  session(`2026-12-${String(day).padStart(2, "0")}T09:00:00Z`, minutes, patch);
const report = (sessions: readonly ReadingSessionInput[], options = at(NOW)) =>
  buildReadingSessionReport(sessions, options);

/** The same list in another, fixed order. */
const shuffled = <T,>(list: readonly T[]): T[] =>
  list
    .map((value, i) => ({ value, key: (i * 7919) % 104_729 }))
    .sort((a, b) => a.key - b.key)
    .map(({ value }) => value);

describe("one session", () => {
  it("reads the fields it knows and nothing else", () => {
    const raw = {
      ...on(24, 30, { activeMinutes: 25, plannedMinutes: 25, repos: ["acme/one"], notesCount: 2, utcOffsetMinutes: 480 }),
      id: "<script>",
      secret: "ghp_1234567890abcdefghij",
    };
    expect(normalizeReadingSession(raw)).toEqual({
      id: expect.stringMatching(/^focus-[a-z0-9]+-[a-z0-9]+$/),
      startedAt: "2026-12-24T09:00:00.000Z",
      endedAt: "2026-12-24T09:30:00.000Z",
      mode: "focus",
      activeMinutes: 25,
      plannedMinutes: 25,
      repos: ["acme/one"],
      notesCount: 2,
      utcOffsetMinutes: 480,
    });
  });

  it("gives the same session the same id, and another one another id", () => {
    const id = (input: ReadingSessionInput) => normalizeReadingSession(input)!.id;
    expect(id(on(24))).toBe(id({ ...on(24), startedAt: "2026-12-24T17:00:00+08:00" }));
    const ids = [on(24), on(24, 26), on(23), on(24, 25, { mode: "break" })].map(id);
    expect(new Set(ids).size).toBe(4);
  });

  it.each([undefined, null, NaN, Infinity, -Infinity, -5, 0, "25", {}])(
    "falls back to start and end when the active time is %s",
    (activeMinutes) => expect(normalizeReadingSession(on(24, 25, { activeMinutes }))!.activeMinutes).toBe(25),
  );

  it("never counts more than the time between start and end", () => {
    expect(normalizeReadingSession(on(24, 25, { activeMinutes: 90 }))!.activeMinutes).toBe(25);
  });

  it.each([
    ["no object", null],
    ["a list", []],
    ["text", "focus"],
    ["no start", { endedAt: NOW, mode: "focus" }],
    ["no end", { startedAt: NOW, mode: "focus" }],
    ["a number as time", { ...on(24), startedAt: 1_798_000_000_000 }],
    ["a day without a time", { ...on(24), startedAt: "2026-12-24" }],
    ["a day that does not exist", session("2026-12-24T09:00:00Z", 25, { startedAt: "2026-02-30T09:00:00Z" })],
    ["an hour that does not exist", { ...on(24), endedAt: "2026-12-24T25:00:00Z" }],
    ["a placeholder date", session("1970-01-01T00:00:00Z")],
    ["the end before the start", on(24, -25)],
    ["no time at all", on(24, 0)],
    ["less than a minute", on(24, 0.5)],
    ["less than a minute without the pause", on(24, 25, { activeMinutes: 0.4 })],
    ["more than twelve hours", on(23, 721)],
    ["an unknown mode", on(24, 25, { mode: "nap" })],
    ["no mode", on(24, 25, { mode: undefined })],
  ])("refuses %s", (_, raw) => expect(normalizeReadingSession(raw)).toBeNull());

  it("accepts a session that was paused overnight", () => {
    const paused = on(22, 1_500, { activeMinutes: 25 });
    expect(normalizeReadingSession(paused)!.activeMinutes).toBe(25);
    // The reading is taken to be at the end of it.
    expect(report([paused]).bestDay).toEqual({ day: "2026-12-23", minutes: 25, sessions: 1 });
  });

  it("cleans projects, plan, notes and offset", () => {
    const many = Array.from({ length: 20 }, (_, i) => `acme/repo-${i}`);
    const read = (patch: Parameters<typeof session>[2]) => normalizeReadingSession(on(24, 25, patch))!;
    expect(read({ repos: [" acme/one ", "ACME/One", "no-owner", "a/b/c", "../x", 7, null] }).repos).toEqual(["acme/one"]);
    expect(read({ repos: many }).repos).toEqual(many.slice(0, READING_SESSION_MAX_REPOS));
    expect(read({ repos: "acme/one" }).repos).toEqual([]);
    for (const bad of [NaN, -1, 0, "3", null, Infinity]) {
      expect(read({ plannedMinutes: bad, notesCount: bad })).toMatchObject({ plannedMinutes: null, notesCount: 0 });
    }
    expect(read({ notesCount: 2.9 }).notesCount).toBe(2);
    expect(read({ utcOffsetMinutes: 9_999 }).utcOffsetMinutes).toBeNull();
    expect(read({ utcOffsetMinutes: NaN }).utcOffsetMinutes).toBeNull();
  });
});

describe("the log", () => {
  it("adds sessions with the newest first and leaves the old log alone", () => {
    const first = addReadingSession([], on(23), at(NOW));
    const second = addReadingSession(first, on(24), at(NOW));
    const third = addReadingSession(second, on(22), at(NOW));
    expect(first).toHaveLength(1);
    expect(third.map((s) => s.startedAt.slice(8, 10))).toEqual(["24", "23", "22"]);
  });

  it("does not add a session twice, and not one that is unusable or not over", () => {
    const log = addReadingSession([], on(24), at(NOW));
    expect(addReadingSession(log, on(24), at(NOW))).toEqual(log);
    expect(addReadingSession(log, on(24, -3), at(NOW))).toEqual(log);
    expect(addReadingSession(log, on(25), at(NOW))).toEqual(log);
    // A clock that was set back by a moment does not lose the session.
    expect(addReadingSession(log, session("2026-12-24T11:37:00Z"), at(NOW))).toHaveLength(2);
  });

  it("stays within its limit and loses the oldest session first", () => {
    const start = "2026-01-01T00:00:00Z";
    const full = normalizeReadingSessionLog(
      Array.from({ length: READING_SESSION_LOG_LIMIT + 5 }, (_, i) => session(plus(start, i * 60))),
    );
    expect(full).toHaveLength(READING_SESSION_LOG_LIMIT);
    expect(full.at(-1)!.startedAt).toBe(plus(start, 300));
    const next = addReadingSession(full, on(24), at(NOW));
    expect(next).toHaveLength(READING_SESSION_LOG_LIMIT);
    expect(next.at(-1)!.startedAt).toBe(plus(start, 360));
    expect(addReadingSession(full, on(24), { ...at(NOW), limit: 3 })).toHaveLength(3);
  });

  it("trims to any limit without changing the log", () => {
    const log = normalizeReadingSessionLog([on(21), on(23), on(22)]);
    const copy = structuredClone(log);
    expect(trimReadingSessionLog(log, 2).map((s) => s.startedAt.slice(8, 10))).toEqual(["23", "22"]);
    expect(trimReadingSessionLog(log, 0)).toEqual([]);
    expect(trimReadingSessionLog(log, -1)).toEqual([]);
    expect(trimReadingSessionLog(log, NaN)).toEqual(log);
    expect(log).toEqual(copy);
  });

  it("reads a damaged log, and the result does not depend on the order", () => {
    const raw = [on(22), null, on(24), "x", on(23), on(23, 25, { repos: ["acme/one"] }), on(25)];
    const log = normalizeReadingSessionLog(raw);
    expect(log.map((s) => s.startedAt.slice(8, 10))).toEqual(["25", "24", "23", "22"]);
    // Of two records of one session the fuller one stays.
    expect(log[2]!.repos).toEqual(["acme/one"]);
    expect(normalizeReadingSessionLog([...raw].reverse())).toEqual(log);
    expect(normalizeReadingSessionLog(log)).toEqual(log);
    for (const bad of [null, undefined, {}, "[]", 5]) expect(normalizeReadingSessionLog(bad)).toEqual([]);
  });

  it("prunes by age, future and number", () => {
    const log = normalizeReadingSessionLog([on(1), on(20), on(24), on(28)]);
    const days = (options: Parameters<typeof pruneReadingSessionLog>[1]) =>
      pruneReadingSessionLog(log, { ...at(NOW), ...options }).map((s) => Number(s.startedAt.slice(8, 10)));
    expect(days({})).toEqual([24, 20, 1]);
    expect(days({ maxAgeDays: 7 })).toEqual([24, 20]);
    expect(days({ limit: 1 })).toEqual([24]);
    for (const maxAgeDays of [NaN, -1, 0]) expect(days({ maxAgeDays })).toEqual([24, 20, 1]);
  });
});

describe("the numbers", () => {
  it("is calm about an empty log", () => {
    const empty = {
      today: "2026-12-24",
      focusMinutes: 0,
      breakMinutes: 0,
      sessionCount: 0,
      breakCount: 0,
      averageMinutes: 0,
      longestMinutes: 0,
      bestDay: null,
      bestWeek: null,
      currentStreak: 0,
      longestStreak: 0,
      focusBreakRatio: null,
      recent: [],
      skipped: 0,
    };
    expect(report([])).toMatchObject(empty);
    expect(report(null as never)).toMatchObject(empty);
    expect(report([]).lastDays.map(({ day, minutes }) => [day.slice(8), minutes])).toEqual(
      ["18", "19", "20", "21", "22", "23", "24"].map((day) => [day, 0]),
    );
  });

  it("adds up focus and breaks on their own", () => {
    const result = report([
      session("2026-12-24T09:00:00Z", 25),
      session("2026-12-24T09:25:00Z", 5, { mode: "break" }),
      session("2026-12-24T09:30:00Z", 50),
      session("2026-12-24T10:20:00Z", 10, { mode: "break" }),
    ]);
    expect(result).toMatchObject({
      focusMinutes: 75,
      breakMinutes: 15,
      sessionCount: 2,
      breakCount: 2,
      averageMinutes: 38,
      longestMinutes: 50,
      focusBreakRatio: 5,
    });
    expect(report([on(24)]).focusBreakRatio).toBeNull();
    expect(report([on(24, 25, { mode: "break" })])).toMatchObject({ sessionCount: 0, focusBreakRatio: null, bestDay: null });
    expect(report([on(24, 1), on(23, 60, { mode: "break" })]).focusBreakRatio).toBe(0.1);
  });

  it("finds the best day and the best week from Monday to Sunday", () => {
    // The 14th is a Monday, the 20th a Sunday.
    const result = report([on(13, 60), on(14, 40), on(20, 45), on(21, 30), on(22, 30)]);
    expect(result.bestDay).toEqual({ day: "2026-12-13", minutes: 60, sessions: 1 });
    expect(result.bestWeek).toEqual({ day: "2026-12-14", minutes: 85, sessions: 2 });
    expect(readingSessionWeekEnd("2026-12-28")).toBe("2027-01-03");
    // The first of two equal days keeps the title.
    expect(report([on(22), on(20), on(21)]).bestDay!.day).toBe("2026-12-20");
  });

  it.each([
    ["today and the days before", [22, 23, 24], 3, 3],
    ["yesterday, while today is still open", [21, 22, 23], 3, 3],
    ["a gap of one day", [20, 21, 22], 0, 3],
    ["an older record", [10, 11, 12, 13, 23, 24], 2, 4],
    ["today only", [24], 1, 1],
  ])("counts the streak: %s", (_, days, currentStreak, longestStreak) => {
    expect(report(days.map((day) => on(day)))).toMatchObject({ currentStreak, longestStreak });
  });

  it("counts a day once and ignores breaks in a streak", () => {
    const sessions = [on(24), session("2026-12-24T10:00:00Z"), on(23, 5, { mode: "break" }), on(22)];
    expect(report(sessions)).toMatchObject({ currentStreak: 1, longestStreak: 1 });
  });

  it("counts a minute once when sessions overlap", () => {
    const result = report([
      session("2026-12-24T09:00:00Z", 30),
      session("2026-12-24T09:20:00Z", 30),
      session("2026-12-24T09:25:00Z", 10),
      // Read while the break of another window ran.
      session("2026-12-24T09:00:00Z", 20, { mode: "break" }),
    ]);
    expect(result).toMatchObject({ focusMinutes: 50, breakMinutes: 20, sessionCount: 3, longestMinutes: 30, skipped: 0 });
    expect(result.lastDays.at(-1)).toEqual({ day: "2026-12-24", minutes: 50, sessions: 3 });
  });

  it("does not let a long pause swallow the sessions in between", () => {
    const result = report([on(21, 3 * 1_440, { activeMinutes: 20 }), on(22), on(23)]);
    expect(result).toMatchObject({ focusMinutes: 70, currentStreak: 3 });
  });

  it("leaves out damaged, future and duplicate records and says how many", () => {
    const result = report([on(24), on(24), { ...on(23), endedAt: "soon" }, on(25), null as never]);
    expect(result).toMatchObject({ focusMinutes: 25, sessionCount: 1, skipped: 4 });
  });

  it("uses the time zone of the session, then the one of the reader", () => {
    const late = session("2026-12-23T17:00:00Z");
    expect(report([late]).bestDay!.day).toBe("2026-12-23");
    expect(report([late], at(NOW, 480)).bestDay!.day).toBe("2026-12-24");
    // Read in Taipei, looked at from New York.
    const taipei = { ...late, utcOffsetMinutes: 480 };
    expect(report([taipei], at(NOW, -300)).bestDay!.day).toBe("2026-12-24");
    expect(report([taipei], at(NOW, -300)).recent[0]).toMatchObject({ day: "2026-12-24", time: "01:00" });
    // A day that has not begun for the reader counts as today.
    const ahead = { ...session("2026-12-24T16:30:00Z"), utcOffsetMinutes: 480 };
    expect(report([ahead], at("2026-12-24T17:00:00Z", -300))).toMatchObject({
      today: "2026-12-24",
      currentStreak: 1,
      bestDay: { day: "2026-12-24" },
    });
  });

  it("lists the last focus sessions, up to a limit", () => {
    const sessions = Array.from({ length: 20 }, (_, i) => on(i + 1));
    expect(report(sessions).recent).toHaveLength(READING_SESSION_RECENT_LIMIT);
    expect(report([...sessions, on(24, 5, { mode: "break" })]).recent[0]).toMatchObject({ day: "2026-12-20", mode: "focus" });
    const limited = (recentLimit: number) => buildReadingSessionReport(sessions, { ...at(NOW), recentLimit }).recent.length;
    expect([limited(3), limited(0), limited(NaN)]).toEqual([3, 10, 10]);
  });

  it("uses the current time when the reference is no date", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(report([], { referenceDate: "soon" }).today >= today).toBe(true);
    expect(report([], { referenceDate: new Date(NaN) }).today >= today).toBe(true);
  });

  it("reports 5,000 sessions in time, the same in any order", () => {
    const start = "2025-01-01T06:00:00Z";
    const sessions = Array.from({ length: 5_000 }, (_, i) =>
      session(plus(start, i * 140), i % 5 === 4 ? 5 : 25 + (i % 7), {
        mode: i % 5 === 4 ? "break" : "focus",
        repos: [`acme/repo-${i % 40}`, `acme/repo-${i % 13}`],
      }),
    );
    // The best of a few runs, so that a busy machine does not fail the test.
    let fastest = Infinity;
    let result = report(sessions);
    for (let run = 0; run < 4; run += 1) {
      const begin = performance.now();
      result = report(sessions);
      fastest = Math.min(fastest, performance.now() - begin);
    }
    expect(fastest).toBeLessThan(250);
    expect(result).toMatchObject({ sessionCount: 4_000, breakCount: 1_000, skipped: 0 });
    expect(report(shuffled(sessions))).toEqual(result);
  });
});

describe("the summary", () => {
  const SESSIONS = [
    on(24, 25, { repos: ["acme/secret-plan", "acme/two"], plannedMinutes: 30, notesCount: 1 }),
    on(23, 65),
    on(22, 10, { mode: "break" }),
  ];

  it("says everything in English", () => {
    expect(formatReadingSessionMarkdown(report(SESSIONS), { locale: "en" })).toBe(
      [
        "## Reading log (2026-12-24)",
        "",
        "- Focus time: 1 h 30 min",
        "- Sessions: 2",
        "- Average session: 45 min",
        "- Longest session: 1 h 5 min",
        "- Current streak: 2 days",
        "- Longest streak: 2 days",
        "- Best day: 2026-12-23, 1 h 5 min",
        "- Best week: 2026-12-21 – 2026-12-27, 1 h 30 min",
        "- Focus to break: 9 : 1",
        "",
        "### Last 7 days",
        "",
        "| Day | Focus time | Sessions |",
        "| --- | ---: | ---: |",
        "| 2026-12-18 | 0 min | 0 |",
        "| 2026-12-19 | 0 min | 0 |",
        "| 2026-12-20 | 0 min | 0 |",
        "| 2026-12-21 | 0 min | 0 |",
        "| 2026-12-22 | 0 min | 0 |",
        "| 2026-12-23 | 1 h 5 min | 1 |",
        "| 2026-12-24 | 25 min | 1 |",
        "",
        "### Recent sessions",
        "",
        "- 2026-12-24: 25 min, planned 30 min, 2 projects, 1 note",
        "- 2026-12-23: 1 h 5 min",
        "",
        "Dates and durations only. Project names, times of day and notes are not included.",
        "",
      ].join("\n"),
    );
  });

  it.each(SUPPORTED_LOCALES)("names no project and no time of day in %s", (locale) => {
    const text = formatReadingSessionMarkdown(report(SESSIONS), { locale });
    const labels = readingSessionLogLabels(locale);
    for (const word of [labels.title, labels.focusTime, labels.bestWeek, labels.lastDays, labels.recent]) {
      expect(text).toContain(word);
    }
    expect(text).not.toMatch(/acme|secret|09:|undefined|null|NaN/);
    expect(formatReadingSessionMarkdown(report([]), { locale })).toBe(
      `## ${labels.title} (2026-12-24)\n\n${labels.empty}\n`,
    );
  });

  it("speaks five languages with the same words, and English for the rest", () => {
    const keys = Object.keys(readingSessionLogLabels("en")).sort();
    const titles = SUPPORTED_LOCALES.map((locale) => {
      const labels = readingSessionLogLabels(locale);
      expect(Object.keys(labels).sort()).toEqual(keys);
      return labels.title;
    });
    expect(new Set(titles).size).toBe(5);
    for (const locale of ["fr", "", undefined, null]) {
      expect(readingSessionLogLabels(locale)).toBe(readingSessionLogLabels("en"));
      expect(formatReadingSessionMarkdown(report(SESSIONS), { locale })).toContain("## Reading log");
    }
  });

  it("writes durations and counts", () => {
    const { duration, days, sessionCount } = readingSessionLogLabels("en");
    expect([0, 1, 59, 60, 61, 125, NaN, -5].map(duration)).toEqual([
      "0 min", "1 min", "59 min", "1 h", "1 h 1 min", "2 h 5 min", "0 min", "0 min",
    ]);
    expect([days(1), days(2), sessionCount(1), sessionCount(0)]).toEqual(["1 day", "2 days", "1 session", "0 sessions"]);
    expect(readingSessionLogLabels("ko").duration(125)).toBe("2시간 5분");
    expect(readingSessionLogLabels("zh-TW").duration(125)).toBe("2 小時 5 分鐘");
  });

  it("is part of the package", () => {
    expect(core.buildReadingSessionReport).toBe(buildReadingSessionReport);
    expect(core.addReadingSession).toBe(addReadingSession);
  });
});
