/**
 * Reading session log: the focus blocks and breaks that are over, and what they add up to.
 *
 * Pure and deterministic: with a fixed `referenceDate` and `utcOffsetMinutes` the result depends
 * on the set of sessions only, never on their order, the machine's time zone or its locale.
 *
 * Rules that hold for every number:
 * - Only the time that was really spent counts. A pause makes a session end later, not longer.
 * - The same minute counts once. Two windows with a timer each do not double the reading time.
 * - A session belongs to the calendar day on which its reading began, in the time zone it was
 *   read in. A later journey or clock change does not move it, so it cannot break a streak.
 * - A record that cannot be right is left out and counted in `skipped`. Nothing throws.
 */
import { parseRepoFullName } from "./graphql.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export const READING_SESSION_MODES = ["focus", "break"] as const;
export type ReadingSessionMode = (typeof READING_SESSION_MODES)[number];

/** Anything but the two times and the mode may be missing or unusable. */
export interface ReadingSessionInput {
  /** ISO 8601 */
  startedAt: string;
  /** ISO 8601 */
  endedAt: string;
  mode: ReadingSessionMode;
  /** Time really spent, without pauses. Defaults to the time between start and end. */
  activeMinutes?: number | null;
  plannedMinutes?: number | null;
  /** `owner/name` of the projects the session was for. */
  repos?: readonly string[] | null;
  /** How many notes were written. Never their text. */
  notesCount?: number | null;
  /** Minutes east of UTC where the session was read. Defaults to the offset of the report. */
  utcOffsetMinutes?: number | null;
}

export interface ReadingSession {
  /** Follows from the times and the mode, so the same session always has the same id. */
  id: string;
  startedAt: string;
  endedAt: string;
  mode: ReadingSessionMode;
  activeMinutes: number;
  plannedMinutes: number | null;
  repos: string[];
  notesCount: number;
  utcOffsetMinutes: number | null;
}

export interface ReadingSessionOptions {
  /** Defaults to the current time, also when it cannot be read as a date. */
  referenceDate?: Date | string;
  /** Minutes east of UTC, e.g. 480 in Taipei. Decides which day today is. Defaults to 0. */
  utcOffsetMinutes?: number;
}

export interface ReadingSessionDay {
  /** `YYYY-MM-DD`; the Monday for a week. */
  day: string;
  minutes: number;
  sessions: number;
}

export interface RecentReadingSession extends ReadingSession {
  /** `YYYY-MM-DD` on which the reading began. */
  day: string;
  /** `HH:MM` at which it began, on the clock of the reader back then. */
  time: string;
}

/** Whole minutes everywhere. Sessions are focus sessions; breaks only count where it says so. */
export interface ReadingSessionReport {
  /** `YYYY-MM-DD` */
  today: string;
  focusMinutes: number;
  breakMinutes: number;
  sessionCount: number;
  breakCount: number;
  averageMinutes: number;
  longestMinutes: number;
  /** The day with the most focus time; the earlier one when two are equal. */
  bestDay: ReadingSessionDay | null;
  /** The best week from Monday to Sunday. */
  bestWeek: ReadingSessionDay | null;
  /** Days in a row with a session, up to today. A day that is not over yet does not end it. */
  currentStreak: number;
  longestStreak: number;
  /** Focus minutes for every minute of break, to one decimal. Null without both. */
  focusBreakRatio: number | null;
  /** The last seven days, the oldest first. Days without a session are there with 0. */
  lastDays: ReadingSessionDay[];
  /** The last focus sessions, the newest first. */
  recent: RecentReadingSession[];
  /** Damaged, future and duplicate records that were left out. */
  skipped: number;
}

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

/** The most sessions a log keeps. The oldest ones leave first. */
export const READING_SESSION_LOG_LIMIT = 2_000;
/** Anything shorter was a try and no session. */
export const READING_SESSION_MIN_MINUTES = 1;
/** Nobody reads for longer without a stop: such a record has a wrong clock. */
export const READING_SESSION_MAX_MINUTES = 720;
export const READING_SESSION_MAX_REPOS = 8;
export const READING_SESSION_RECENT_LIMIT = 10;
const LAST_DAYS = 7;
const MAX_NOTES = 999;

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;
/** GitHub opened in 2008. Earlier dates are placeholders such as 1970-01-01. */
const FIRST_MS = Date.UTC(2008, 0, 1);
/** A clock that was just corrected may put the last session a little into the future. */
const FUTURE_TOLERANCE_MS = 5 * MS_PER_MINUTE;

/* ------------------------------------------------------------------ *
 * Reading values
 * ------------------------------------------------------------------ */

const INSTANT_PATTERN = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/;

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const formatDay = (day: number) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

/** Epoch milliseconds, or null. Without an offset the time is read as UTC. */
function parseInstant(value: unknown): number | null {
  const match = typeof value === "string" ? INSTANT_PATTERN.exec(value) : null;
  if (!match) return null;
  // February 30th is refused instead of becoming March 2nd.
  const day = Date.parse(`${match[1]}T00:00:00Z`);
  if (!Number.isFinite(day) || formatDay(day / MS_PER_DAY) !== match[1]) return null;
  const ms = Date.parse(match[2] ? match[0] : `${match[0]}Z`);
  return Number.isFinite(ms) && ms >= FIRST_MS ? ms : null;
}

const isPositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const readCount = (value: unknown, max: number) =>
  isPositive(value) ? Math.min(max, Math.floor(value)) : 0;

/** UTC-12 to UTC+14 are the offsets in use. Adding zero turns -0 into 0. */
const readOffset = (value: unknown): number | null =>
  typeof value === "number" && value >= -720 && value <= 840 ? Math.round(value) + 0 : null;

const roundMinutes = (minutes: number) => Math.round(minutes * 100) / 100;

function readRepos(value: unknown): string[] {
  const repos = new Map<string, string>();
  for (const raw of Array.isArray(value) ? (value as unknown[]) : []) {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!parseRepoFullName(name) || repos.has(name.toLowerCase())) continue;
    repos.set(name.toLowerCase(), name);
    if (repos.size === READING_SESSION_MAX_REPOS) break;
  }
  return [...repos.values()];
}

interface Clock {
  now: number;
  offset: number;
  today: number;
}

function readClock({ referenceDate, utcOffsetMinutes }: ReadingSessionOptions): Clock {
  const reference = referenceDate instanceof Date ? referenceDate.getTime() : parseInstant(referenceDate);
  const now = reference !== null && Number.isFinite(reference) ? reference : Date.now();
  const offset = readOffset(utcOffsetMinutes) ?? 0;
  return { now, offset, today: Math.floor((now + offset * MS_PER_MINUTE) / MS_PER_DAY) };
}

const isFuture = (session: ReadingSession, now: number) =>
  Date.parse(session.endedAt) > now + FUTURE_TOLERANCE_MS;

/* ------------------------------------------------------------------ *
 * The log
 * ------------------------------------------------------------------ */

/**
 * Reads one record, or returns null when it is no session: a time is missing or impossible, the
 * end is before the start, or it lasted less than a minute or more than twelve hours. Fields are
 * read one by one, so nothing else of a damaged or hostile payload survives.
 */
export function normalizeReadingSession(raw: unknown): ReadingSession | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<keyof ReadingSessionInput, unknown>;
  const { mode } = item;
  if (mode !== "focus" && mode !== "break") return null;
  const started = parseInstant(item.startedAt);
  const ended = parseInstant(item.endedAt);
  if (started === null || ended === null || ended <= started) return null;
  const span = (ended - started) / MS_PER_MINUTE;
  const activeMinutes = roundMinutes(isPositive(item.activeMinutes) ? Math.min(span, item.activeMinutes) : span);
  if (activeMinutes < READING_SESSION_MIN_MINUTES || activeMinutes > READING_SESSION_MAX_MINUTES) return null;
  return {
    id: `${mode}-${started.toString(36)}-${ended.toString(36)}`,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date(ended).toISOString(),
    mode,
    activeMinutes,
    plannedMinutes: isPositive(item.plannedMinutes)
      ? roundMinutes(Math.min(READING_SESSION_MAX_MINUTES, item.plannedMinutes))
      : null,
    repos: readRepos(item.repos),
    notesCount: readCount(item.notesCount, MAX_NOTES),
    utcOffsetMinutes: readOffset(item.utcOffsetMinutes),
  };
}

/** Which of two records of one session says more. Zero only for equal records. */
function compareDetail(a: ReadingSession, b: ReadingSession): number {
  return (
    a.activeMinutes - b.activeMinutes ||
    a.repos.length - b.repos.length ||
    a.notesCount - b.notesCount ||
    (a.plannedMinutes ?? 0) - (b.plannedMinutes ?? 0) ||
    compareText(JSON.stringify(a), JSON.stringify(b))
  );
}

/** ISO dates in UTC sort as text. */
const newestFirst = (a: ReadingSession, b: ReadingSession) =>
  compareText(b.endedAt, a.endedAt) || compareText(b.startedAt, a.startedAt) || compareText(a.id, b.id);

/** Keeps the newest sessions of a log. */
export function trimReadingSessionLog(
  log: readonly ReadingSession[],
  limit: number = READING_SESSION_LOG_LIMIT,
): ReadingSession[] {
  const kept = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : READING_SESSION_LOG_LIMIT;
  return [...log].sort(newestFirst).slice(0, kept);
}

/** Every usable session once, the newest first. It does not look at the clock. */
function readLog(raw: unknown): ReadingSession[] {
  const sessions = new Map<string, ReadingSession>();
  for (const item of Array.isArray(raw) ? (raw as unknown[]) : []) {
    const session = normalizeReadingSession(item);
    if (!session) continue;
    const known = sessions.get(session.id);
    if (!known || compareDetail(session, known) > 0) sessions.set(session.id, session);
  }
  return [...sessions.values()].sort(newestFirst);
}

/**
 * Reads a stored log: the usable sessions without duplicates, the newest first, up to the limit.
 * Future sessions stay, because a wrong clock today must not delete what was read yesterday.
 */
export function normalizeReadingSessionLog(
  raw: unknown,
  limit: number = READING_SESSION_LOG_LIMIT,
): ReadingSession[] {
  return trimReadingSessionLog(readLog(raw), limit);
}

/** Adds one session. A session that is unusable or not over yet leaves the log as it is. */
export function addReadingSession(
  log: readonly ReadingSession[],
  input: ReadingSessionInput,
  { limit, ...options }: ReadingSessionOptions & { limit?: number } = {},
): ReadingSession[] {
  const session = normalizeReadingSession(input);
  const valid = session && !isFuture(session, readClock(options).now);
  return normalizeReadingSessionLog(valid ? [...log, session] : log, limit);
}

/** Drops what is older than `maxAgeDays`, counted from now, and what lies in the future. */
export function pruneReadingSessionLog(
  log: readonly ReadingSession[],
  { maxAgeDays, limit, ...options }: ReadingSessionOptions & { maxAgeDays?: number; limit?: number } = {},
): ReadingSession[] {
  const { now } = readClock(options);
  const oldest = isPositive(maxAgeDays) ? now - maxAgeDays * MS_PER_DAY : -Infinity;
  return normalizeReadingSessionLog(log, Infinity)
    .filter((session) => Date.parse(session.endedAt) >= oldest && !isFuture(session, now))
    .slice(0, readCount(limit, READING_SESSION_LOG_LIMIT) || READING_SESSION_LOG_LIMIT);
}

/* ------------------------------------------------------------------ *
 * The report
 * ------------------------------------------------------------------ */

interface Counted {
  session: ReadingSession;
  /** Days since 1970. */
  day: number;
  /** When the reading began, as if the clock on the wall were UTC. */
  local: number;
  /** Minutes that no earlier session of the same mode has counted yet. */
  minutes: number;
}

/**
 * Nobody knows when a pause was, so the active time is taken as one piece that ends with the
 * session. Pieces that overlap count once, for the one that began first.
 */
function countSessions(sessions: readonly ReadingSession[], { offset, today }: Clock): Counted[] {
  const pieces = sessions
    .map((session) => {
      const end = Date.parse(session.endedAt);
      return { session, start: end - session.activeMinutes * MS_PER_MINUTE, end };
    })
    .sort((a, b) => a.start - b.start || a.end - b.end || compareText(a.session.id, b.session.id));
  let covered = -Infinity;
  return pieces.map(({ session, start, end }) => {
    const minutes = Math.max(0, end - Math.max(start, covered)) / MS_PER_MINUTE;
    covered = Math.max(covered, end);
    const local = start + (session.utcOffsetMinutes ?? offset) * MS_PER_MINUTE;
    // A reader who has flown west may have a session from "tomorrow".
    return { session, minutes, local, day: Math.min(today, Math.floor(local / MS_PER_DAY)) };
  });
}

interface Bucket {
  minutes: number;
  sessions: number;
}

function bucketBy(counted: readonly Counted[], keyOf: (day: number) => number): Map<number, Bucket> {
  const buckets = new Map<number, Bucket>();
  for (const { day, minutes } of counted) {
    const key = keyOf(day);
    const bucket = buckets.get(key) ?? { minutes: 0, sessions: 0 };
    buckets.set(key, { minutes: bucket.minutes + minutes, sessions: bucket.sessions + 1 });
  }
  return buckets;
}

const toDay = (day: number, { minutes, sessions }: Bucket = { minutes: 0, sessions: 0 }): ReadingSessionDay => ({
  day: formatDay(day),
  minutes: Math.round(minutes),
  sessions,
});

function best(buckets: ReadonlyMap<number, Bucket>): ReadingSessionDay | null {
  let top: [number, Bucket] | null = null;
  for (const entry of buckets) {
    // Compared as shown, so that two equal days are not told apart by a hidden second.
    const difference = top ? Math.round(entry[1].minutes) - Math.round(top[1].minutes) : 1;
    if (!top || difference > 0 || (difference === 0 && entry[0] < top[0])) top = entry;
  }
  return top && toDay(...top);
}

/** 1970-01-01 was a Thursday. */
const mondayOf = (day: number) => day - ((((day + 3) % 7) + 7) % 7);

function streaks(days: ReadonlySet<number>, today: number): { current: number; longest: number } {
  let longest = 0;
  let current = 0;
  let run = 0;
  let previous = -Infinity;
  for (const day of [...days].sort((a, b) => a - b)) {
    run = day === previous + 1 ? run + 1 : 1;
    previous = day;
    longest = Math.max(longest, run);
  }
  if (previous >= today - 1) current = run;
  return { current, longest };
}

export function buildReadingSessionReport(
  sessions: readonly ReadingSessionInput[],
  { recentLimit, ...options }: ReadingSessionOptions & { recentLimit?: number } = {},
): ReadingSessionReport {
  const clock = readClock(options);
  const usable = readLog(sessions).filter((session) => !isFuture(session, clock.now));
  const focus = countSessions(usable.filter(({ mode }) => mode === "focus"), clock);
  const breaks = countSessions(usable.filter(({ mode }) => mode === "break"), clock);
  const sum = (counted: readonly Counted[]) => counted.reduce((total, { minutes }) => total + minutes, 0);
  const focusMinutes = sum(focus);
  const breakMinutes = sum(breaks);

  const days = bucketBy(focus, (day) => day);
  const { current, longest } = streaks(new Set(days.keys()), clock.today);
  const byId = new Map(focus.map((counted) => [counted.session.id, counted]));
  const shown = readCount(recentLimit, READING_SESSION_LOG_LIMIT) || READING_SESSION_RECENT_LIMIT;

  return {
    today: formatDay(clock.today),
    focusMinutes: Math.round(focusMinutes),
    breakMinutes: Math.round(breakMinutes),
    sessionCount: focus.length,
    breakCount: breaks.length,
    averageMinutes: focus.length > 0 ? Math.round(focusMinutes / focus.length) : 0,
    longestMinutes: Math.round(focus.reduce((max, { session }) => Math.max(max, session.activeMinutes), 0)),
    bestDay: best(days),
    bestWeek: best(bucketBy(focus, mondayOf)),
    currentStreak: current,
    longestStreak: longest,
    focusBreakRatio:
      focusMinutes > 0 && breakMinutes > 0
        ? Math.max(0.1, Math.round((focusMinutes / breakMinutes) * 10) / 10)
        : null,
    lastDays: Array.from({ length: LAST_DAYS }, (_, index) => {
      const day = clock.today - LAST_DAYS + 1 + index;
      return toDay(day, days.get(day));
    }),
    recent: usable
      .filter(({ mode }) => mode === "focus")
      .slice(0, shown)
      .map((session) => {
        const { day, local } = byId.get(session.id)!;
        return { ...session, day: formatDay(day), time: new Date(local).toISOString().slice(11, 16) };
      }),
    skipped: (Array.isArray(sessions) ? sessions.length : 0) - usable.length,
  };
}

/* ------------------------------------------------------------------ *
 * Words
 * ------------------------------------------------------------------ */

/** What the summary and the section in the app have in common. */
export interface ReadingSessionLogLabels {
  title: string;
  focusTime: string;
  sessions: string;
  average: string;
  longest: string;
  currentStreak: string;
  longestStreak: string;
  bestDay: string;
  bestWeek: string;
  focusBreakRatio: string;
  lastDays: string;
  recent: string;
  empty: string;
  /** "1 h 25 min", or "25 min" below an hour. */
  duration: (minutes: number) => string;
  days: (n: number) => string;
  sessionCount: (n: number) => string;
  planned: (duration: string) => string;
  projects: (n: number) => string;
  notes: (n: number) => string;
  ratio: (focusPerBreak: number) => string;
}

interface SummaryCopy {
  day: string;
  colon: string;
  comma: string;
  note: string;
}

const splitHours = (minutes: number): [hours: number, rest: number] => {
  const whole = isPositive(minutes) ? Math.round(minutes) : 0;
  return [Math.floor(whole / 60), whole % 60];
};

/** Joins the parts that are not zero; zero minutes stay when there is nothing else. */
const durationWith =
  (hour: string, minute: string) =>
  (minutes: number): string => {
    const [hours, rest] = splitHours(minutes);
    if (hours === 0) return `${rest}${minute}`;
    return `${hours}${hour}` + (rest > 0 ? ` ${rest}${minute}` : "");
  };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ratio = (value: number) => `${value} : 1`;

const COPY: Record<SupportedLocale, ReadingSessionLogLabels & SummaryCopy> = {
  "zh-TW": {
    title: "閱讀紀錄",
    focusTime: "專注時間",
    sessions: "專注次數",
    average: "平均每次",
    longest: "最長一次",
    currentStreak: "目前連續",
    longestStreak: "最長連續",
    bestDay: "最佳單日",
    bestWeek: "最佳單週",
    focusBreakRatio: "專注與休息比",
    lastDays: "最近 7 天",
    recent: "最近的專注",
    empty: "還沒有專注紀錄。",
    duration: durationWith(" 小時", " 分鐘"),
    days: (n) => `${n} 天`,
    sessionCount: (n) => `${n} 次`,
    planned: (duration) => `預計 ${duration}`,
    projects: (n) => `${n} 個專案`,
    notes: (n) => `${n} 則筆記`,
    ratio,
    day: "日期",
    colon: "：",
    comma: "，",
    note: "只包含日期與時間長度，不含專案名稱、時刻與筆記。",
  },
  "zh-CN": {
    title: "阅读记录",
    focusTime: "专注时间",
    sessions: "专注次数",
    average: "平均每次",
    longest: "最长一次",
    currentStreak: "当前连续",
    longestStreak: "最长连续",
    bestDay: "最佳单日",
    bestWeek: "最佳单周",
    focusBreakRatio: "专注与休息比",
    lastDays: "最近 7 天",
    recent: "最近的专注",
    empty: "还没有专注记录。",
    duration: durationWith(" 小时", " 分钟"),
    days: (n) => `${n} 天`,
    sessionCount: (n) => `${n} 次`,
    planned: (duration) => `预计 ${duration}`,
    projects: (n) => `${n} 个项目`,
    notes: (n) => `${n} 条笔记`,
    ratio,
    day: "日期",
    colon: "：",
    comma: "，",
    note: "只包含日期与时长，不含项目名称、时刻与笔记。",
  },
  en: {
    title: "Reading log",
    focusTime: "Focus time",
    sessions: "Sessions",
    average: "Average session",
    longest: "Longest session",
    currentStreak: "Current streak",
    longestStreak: "Longest streak",
    bestDay: "Best day",
    bestWeek: "Best week",
    focusBreakRatio: "Focus to break",
    lastDays: "Last 7 days",
    recent: "Recent sessions",
    empty: "No focus sessions yet.",
    duration: durationWith(" h", " min"),
    days: (n) => plural(n, "day"),
    sessionCount: (n) => plural(n, "session"),
    planned: (duration) => `planned ${duration}`,
    projects: (n) => plural(n, "project"),
    notes: (n) => plural(n, "note"),
    ratio,
    day: "Day",
    colon: ": ",
    comma: ", ",
    note: "Dates and durations only. Project names, times of day and notes are not included.",
  },
  ja: {
    title: "読書記録",
    focusTime: "集中時間",
    sessions: "集中回数",
    average: "1 回の平均",
    longest: "最長の 1 回",
    currentStreak: "現在の連続",
    longestStreak: "最長の連続",
    bestDay: "最も集中した日",
    bestWeek: "最も集中した週",
    focusBreakRatio: "集中と休憩の比",
    lastDays: "直近 7 日間",
    recent: "最近の集中",
    empty: "集中の記録はまだありません。",
    duration: durationWith(" 時間", " 分"),
    days: (n) => `${n} 日`,
    sessionCount: (n) => `${n} 回`,
    planned: (duration) => `予定 ${duration}`,
    projects: (n) => `プロジェクト ${n} 件`,
    notes: (n) => `メモ ${n} 件`,
    ratio,
    day: "日付",
    colon: "：",
    comma: "、",
    note: "日付と長さのみです。プロジェクト名、時刻、メモは含みません。",
  },
  ko: {
    title: "읽기 기록",
    focusTime: "집중 시간",
    sessions: "집중 횟수",
    average: "평균 집중",
    longest: "최장 집중",
    currentStreak: "현재 연속",
    longestStreak: "최장 연속",
    bestDay: "최고의 날",
    bestWeek: "최고의 주",
    focusBreakRatio: "집중 대 휴식",
    lastDays: "최근 7일",
    recent: "최근 집중",
    empty: "아직 집중 기록이 없습니다.",
    duration: durationWith("시간", "분"),
    days: (n) => `${n}일`,
    sessionCount: (n) => `${n}회`,
    planned: (duration) => `예정 ${duration}`,
    projects: (n) => `프로젝트 ${n}개`,
    notes: (n) => `메모 ${n}개`,
    ratio,
    day: "날짜",
    colon: ": ",
    comma: ", ",
    note: "날짜와 시간 길이만 포함하며 프로젝트 이름, 시각, 메모는 포함하지 않습니다.",
  },
};

const copyFor = (locale: string | null | undefined) => COPY[normalizeLocale(locale, "en")];

/** The words of one locale; English for anything unknown. */
export function readingSessionLogLabels(locale?: string | null): ReadingSessionLogLabels {
  return copyFor(locale);
}

/** The last day of the week that starts on `monday`. */
export function readingSessionWeekEnd(monday: string): string {
  return formatDay(Date.parse(`${monday}T00:00:00Z`) / MS_PER_DAY + 6);
}

/**
 * The report as Markdown to share. It holds dates, durations and counts only: a project may be
 * private, and the time of day tells when somebody is at the desk.
 */
export function formatReadingSessionMarkdown(
  report: ReadingSessionReport,
  { locale }: { locale?: string | null } = {},
): string {
  const copy = copyFor(locale);
  const { colon, comma, duration } = copy;
  const lines = [`## ${copy.title} (${report.today})`, ""];
  if (report.sessionCount === 0) return [...lines, copy.empty, ""].join("\n");

  const facts: Array<[label: string, value: string]> = [
    [copy.focusTime, duration(report.focusMinutes)],
    [copy.sessions, String(report.sessionCount)],
    [copy.average, duration(report.averageMinutes)],
    [copy.longest, duration(report.longestMinutes)],
    [copy.currentStreak, copy.days(report.currentStreak)],
    [copy.longestStreak, copy.days(report.longestStreak)],
  ];
  const { bestDay, bestWeek, focusBreakRatio } = report;
  if (bestDay) facts.push([copy.bestDay, `${bestDay.day}${comma}${duration(bestDay.minutes)}`]);
  if (bestWeek) {
    const week = `${bestWeek.day} – ${readingSessionWeekEnd(bestWeek.day)}`;
    facts.push([copy.bestWeek, `${week}${comma}${duration(bestWeek.minutes)}`]);
  }
  if (focusBreakRatio !== null) facts.push([copy.focusBreakRatio, copy.ratio(focusBreakRatio)]);
  lines.push(...facts.map(([label, value]) => `- ${label}${colon}${value}`));

  lines.push("", `### ${copy.lastDays}`, "");
  lines.push(`| ${copy.day} | ${copy.focusTime} | ${copy.sessions} |`, "| --- | ---: | ---: |");
  for (const { day, minutes, sessions } of report.lastDays) {
    lines.push(`| ${day} | ${duration(minutes)} | ${sessions} |`);
  }

  lines.push("", `### ${copy.recent}`, "");
  for (const { day, activeMinutes, plannedMinutes, repos, notesCount } of report.recent) {
    const details = [
      duration(activeMinutes),
      ...(plannedMinutes === null ? [] : [copy.planned(duration(plannedMinutes))]),
      ...(repos.length > 0 ? [copy.projects(repos.length)] : []),
      ...(notesCount > 0 ? [copy.notes(notesCount)] : []),
    ];
    lines.push(`- ${day}${colon}${details.join(comma)}`);
  }
  return [...lines, "", copy.note, ""].join("\n");
}
