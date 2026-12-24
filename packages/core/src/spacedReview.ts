/**
 * Spaced review: brings saved projects back after 1, 3, 7, 14, 30, 60 and 120 days, so that a
 * star is looked at again instead of being forgotten.
 *
 * Pure and deterministic: with a fixed `referenceDate` and `utcOffsetMinutes` the result depends
 * on the set of items only, never on their order, the machine's time zone or its locale.
 *
 * A review is due on a calendar day (`YYYY-MM-DD`) and not at an instant. "In 3 days" then means
 * the same day whether the grade was given in the morning or late at night, and a clock change or
 * a journey cannot move it.
 *
 * The engine only hears whether a project has notes. It never sees the text, so no summary can
 * leak it.
 */
import { parseRepoFullName } from "./graphql.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { isoDay, isoInstant, parseUtcInstant } from "./isoTime.ts";

/** Days until the next review, by level. A new project starts at level 0. */
export const SPACED_REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60, 120] as const;

export const SPACED_REVIEW_GRADES = ["again", "hard", "good", "easy"] as const;
export type SpacedReviewGrade = (typeof SPACED_REVIEW_GRADES)[number];

/** Long enough to differ from "again", which comes back tomorrow. */
export const SPACED_REVIEW_DEFAULT_SNOOZE_DAYS = 3;
export const SPACED_REVIEW_MAX_SNOOZE_DAYS = 30;

/** What has to be remembered about one project between two sessions. */
export interface SpacedReviewState {
  /** `owner/name`; matched case-insensitively. */
  fullName: string;
  /** ISO 8601, or null before the first review. */
  lastReviewedAt: string | null;
  reviewCount: number;
  /** The grade of the last review. */
  confidence: SpacedReviewGrade | null;
  /** Index into `SPACED_REVIEW_INTERVALS_DAYS`. */
  level: number;
  /** Reviews in a row graded good or easy. "Hard" keeps it, "again" ends it. */
  streak: number;
  /** `YYYY-MM-DD` set by the last grade or snooze; null means that it follows from the dates. */
  dueOn: string | null;
}

/** Anything may be missing or unusable except the name. */
export interface SpacedReviewItemInput {
  fullName: string;
  /** When the project was saved. The first review counts from here. */
  keptAt?: string | null;
  /** Used when `keptAt` has no usable date. */
  starredAt?: string | null;
  lastReviewedAt?: string | null;
  reviewCount?: number | null;
  confidence?: SpacedReviewGrade | null;
  /** Without it the level follows from the number of reviews. */
  level?: number | null;
  streak?: number | null;
  dueOn?: string | null;
  /** Whether the reader wrote something about it. Never the text itself. */
  hasNotes?: boolean | null;
}

export type SpacedReviewBucket = "overdue" | "dueToday" | "upcoming";

export interface SpacedReviewEntry extends SpacedReviewState {
  dueOn: string;
  bucket: SpacedReviewBucket;
  /** Negative when overdue, 0 today. */
  daysUntilDue: number;
  /** The calendar day of `lastReviewedAt`. */
  lastReviewedOn: string | null;
  hasNotes: boolean;
}

export interface SpacedReviewPlan {
  /** `YYYY-MM-DD` */
  today: string;
  /** Each list starts with the earliest day, then the weakest memory, then projects with notes. */
  overdue: SpacedReviewEntry[];
  dueToday: SpacedReviewEntry[];
  upcoming: SpacedReviewEntry[];
  /** Distinct projects in the three lists. */
  total: number;
  /** Overdue and due today. */
  dueCount: number;
  /** Records left out because they do not name a repository. */
  skipped: number;
}

export interface SpacedReviewOptions {
  /** Defaults to the current time, also when it cannot be read as a date. */
  referenceDate?: Date | string;
  /** Minutes east of UTC, e.g. 480 in Taipei. Decides where a day begins. Defaults to 0. */
  utcOffsetMinutes?: number;
}

const MS_PER_DAY = 86_400_000;
const MAX_LEVEL = SPACED_REVIEW_INTERVALS_DAYS.length - 1;
const MAX_INTERVAL = SPACED_REVIEW_INTERVALS_DAYS[MAX_LEVEL];
const MAX_COUNT = 9_999;
/** GitHub opened in 2008. Earlier dates are placeholders such as 1970-01-01. */
const FIRST_DAY = Date.UTC(2008, 0, 1) / MS_PER_DAY;

// ---------------------------------------------------------------------------
// Reading values
// ---------------------------------------------------------------------------

const DAY_PATTERN = /^\d{4}-\d\d-\d\d$/;
const INSTANT_PATTERN = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/;

/** Days since 1970, or null. February 30th is refused instead of becoming March 2nd. */
function parseDay(value: unknown): number | null {
  if (typeof value !== "string" || value.length !== 10) return null;
  const common = parseUtcInstant(value);
  if (common !== null) return common / MS_PER_DAY;
  if (!DAY_PATTERN.test(value)) return null;
  const day = Date.parse(value) / MS_PER_DAY;
  return Number.isFinite(day) && isoDay(day) === value ? day : null;
}

/** Epoch milliseconds, or null. Without an offset the time is read as UTC. */
function parseInstant(value: unknown): number | null {
  const text = typeof value === "string" ? value.trim() : "";
  const common = parseUtcInstant(text);
  if (common !== null) return common;
  const match = INSTANT_PATTERN.exec(text);
  if (!match || parseDay(match[1]) === null) return null;
  const ms = Date.parse(text.includes("T") && !match[2] ? `${text}Z` : text);
  return Number.isFinite(ms) ? ms : null;
}

function readCount(value: unknown, max: number): number {
  return typeof value === "number" && value > 0 ? Math.min(max, Math.floor(value)) : 0;
}

const isGrade = (value: unknown): value is SpacedReviewGrade =>
  (SPACED_REVIEW_GRADES as readonly unknown[]).includes(value);

interface Clock {
  now: number;
  offsetMs: number;
  today: number;
}

function readClock({ referenceDate, utcOffsetMinutes }: SpacedReviewOptions): Clock {
  const reference = referenceDate instanceof Date ? referenceDate.getTime() : parseInstant(referenceDate);
  const now = reference !== null && Number.isFinite(reference) ? reference : Date.now();
  // UTC-12 to UTC+14 are the offsets in use.
  const offset = Number.isFinite(utcOffsetMinutes) ? Math.min(840, Math.max(-720, utcOffsetMinutes!)) : 0;
  const offsetMs = offset * 60_000;
  return { now, offsetMs, today: Math.floor((now + offsetMs) / MS_PER_DAY) };
}

/**
 * An instant that can have happened, or null. A day of tolerance covers clocks that run ahead;
 * what lies in it counts as now.
 */
function readPast(value: unknown, now: number): number | null {
  const ms = parseInstant(value);
  if (ms === null || ms < FIRST_DAY * MS_PER_DAY || ms > now + MS_PER_DAY) return null;
  return Math.min(ms, now);
}

/** One record with its usable values only. */
interface Reading {
  fullName: string;
  reviewedAt: number | null;
  reviewCount: number;
  confidence: SpacedReviewGrade | null;
  level: number;
  streak: number;
  /** The stored day; null when there is none or it cannot be right. */
  dueDay: number | null;
  /** When the project was saved. */
  savedAt: number | null;
  hasNotes: boolean;
}

function readItem(item: SpacedReviewItemInput, { now, today }: Clock): Reading {
  const reviewedAt = readPast(item.lastReviewedAt, now);
  const reviewCount = Math.max(readCount(item.reviewCount, MAX_COUNT), reviewedAt === null ? 0 : 1);
  const confidence = reviewCount > 0 && isGrade(item.confidence) ? item.confidence : null;
  const stored = typeof item.level === "number" && item.level >= 0 ? readCount(item.level, MAX_LEVEL) : null;
  const level =
    reviewCount === 0 ? 0 : (stored ?? (confidence === "again" ? 0 : Math.min(reviewCount, MAX_LEVEL)));
  const dueDay = parseDay(item.dueOn);
  return {
    fullName: item.fullName.trim(),
    reviewedAt,
    reviewCount,
    confidence,
    level,
    streak: readCount(item.streak, reviewCount),
    // Nothing is ever planned further ahead than the longest interval. A later day comes from a
    // wrong clock or a damaged file and would hide the project for good.
    dueDay: dueDay !== null && dueDay >= FIRST_DAY && dueDay <= today + MAX_INTERVAL ? dueDay : null,
    savedAt: readPast(item.keptAt, now) ?? readPast(item.starredAt, now),
    hasNotes: item.hasNotes === true,
  };
}

/** Without any usable date the project is due today: nobody knows it was ever looked at. */
function dueDayOf(reading: Reading, { offsetMs, today }: Clock): number {
  if (reading.dueDay !== null) return reading.dueDay;
  const from = reading.reviewedAt ?? (reading.reviewCount === 0 ? reading.savedAt : null);
  if (from === null) return today;
  return Math.floor((from + offsetMs) / MS_PER_DAY) + SPACED_REVIEW_INTERVALS_DAYS[reading.level];
}

function toState(reading: Reading, dueDay: number): SpacedReviewState & { dueOn: string } {
  return {
    fullName: reading.fullName,
    lastReviewedAt: reading.reviewedAt === null ? null : isoInstant(reading.reviewedAt),
    reviewCount: reading.reviewCount,
    confidence: reading.confidence,
    level: reading.level,
    streak: reading.streak,
    dueOn: isoDay(dueDay),
  };
}

/**
 * Reads one stored record, or returns null when it does not name a repository. Fields are read
 * one by one, so nothing else of a damaged or hostile payload survives. Whether the dates make
 * sense today is decided when they are used.
 */
export function normalizeSpacedReviewState(raw: unknown): SpacedReviewState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<keyof SpacedReviewState, unknown>;
  if (!parseRepoFullName(item.fullName)) return null;
  const reviewedAt = parseInstant(item.lastReviewedAt);
  const dueDay = parseDay(item.dueOn);
  const reviewCount = readCount(item.reviewCount, MAX_COUNT);
  return {
    fullName: item.fullName as string,
    lastReviewedAt: reviewedAt === null ? null : isoInstant(reviewedAt),
    reviewCount,
    confidence: isGrade(item.confidence) ? item.confidence : null,
    level: readCount(item.level, MAX_LEVEL),
    streak: readCount(item.streak, reviewCount),
    dueOn: dueDay === null ? null : isoDay(dueDay),
  };
}

// ---------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------

/** "Again" starts over, "hard" repeats the interval, "good" and "easy" move on by one and two. */
function nextLevel(level: number, grade: SpacedReviewGrade): number {
  if (grade === "again") return 0;
  return Math.min(MAX_LEVEL, level + { hard: 0, good: 1, easy: 2 }[grade]);
}

/** Records a review now and plans the next one. An unknown grade changes nothing. */
export function gradeSpacedReview(
  item: SpacedReviewItemInput,
  grade: SpacedReviewGrade,
  options: SpacedReviewOptions = {},
): SpacedReviewState {
  const clock = readClock(options);
  const reading = readItem(item, clock);
  if (!isGrade(grade)) return toState(reading, dueDayOf(reading, clock));
  const level = nextLevel(reading.level, grade);
  return {
    fullName: reading.fullName,
    lastReviewedAt: new Date(clock.now).toISOString(),
    reviewCount: Math.min(MAX_COUNT, reading.reviewCount + 1),
    confidence: grade,
    level,
    streak: grade === "again" ? 0 : reading.streak + (grade === "hard" ? 0 : 1),
    dueOn: isoDay(clock.today + SPACED_REVIEW_INTERVALS_DAYS[level]),
  };
}

/** Days until the next review for each grade, to show before the reader decides. */
export function previewSpacedReview(
  item: SpacedReviewItemInput,
  options: SpacedReviewOptions = {},
): Record<SpacedReviewGrade, number> {
  const { level } = readItem(item, readClock(options));
  const days = (grade: SpacedReviewGrade) => SPACED_REVIEW_INTERVALS_DAYS[nextLevel(level, grade)];
  return { again: days("again"), hard: days("hard"), good: days("good"), easy: days("easy") };
}

/** Puts a review off. It is no review: level, streak and count stay, and no date moves closer. */
export function snoozeSpacedReview(
  item: SpacedReviewItemInput,
  options: SpacedReviewOptions & { days?: number } = {},
): SpacedReviewState {
  const clock = readClock(options);
  const reading = readItem(item, clock);
  const days = readCount(options.days, SPACED_REVIEW_MAX_SNOOZE_DAYS) || SPACED_REVIEW_DEFAULT_SNOOZE_DAYS;
  return toState(reading, Math.max(dueDayOf(reading, clock), clock.today + days));
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A grade as a number, weakest first. Not reviewed yet sits between "hard" and "good". */
const confidenceRank = (grade: SpacedReviewGrade | null) =>
  grade === null ? 1.5 : SPACED_REVIEW_GRADES.indexOf(grade);

/** Positive when `a` tells more about the last review than `b`. Zero only for equal states. */
function compareProgress(a: Reading, b: Reading): number {
  return (
    (a.reviewedAt ?? -1) - (b.reviewedAt ?? -1) ||
    a.reviewCount - b.reviewCount ||
    (a.dueDay ?? -1) - (b.dueDay ?? -1) ||
    a.level - b.level ||
    a.streak - b.streak ||
    confidenceRank(a.confidence) - confidenceRank(b.confidence)
  );
}

/** Two records of one project: the later review counts, with the first date it was saved. */
function mergeReadings(a: Reading, b: Reading): Reading {
  const savedAt = Math.min(a.savedAt ?? Infinity, b.savedAt ?? Infinity);
  return {
    ...(compareProgress(a, b) >= 0 ? a : b),
    fullName: a.fullName < b.fullName ? a.fullName : b.fullName,
    savedAt: Number.isFinite(savedAt) ? savedAt : null,
    hasNotes: a.hasNotes || b.hasNotes,
  };
}

/** Sorts the projects into overdue, due today and upcoming. */
export function buildSpacedReviewPlan(
  items: readonly SpacedReviewItemInput[],
  options: SpacedReviewOptions = {},
): SpacedReviewPlan {
  const clock = readClock(options);
  const readings = new Map<string, Reading>();
  let skipped = 0;
  for (const item of Array.isArray(items) ? (items as Array<SpacedReviewItemInput | null>) : []) {
    if (!item || typeof item.fullName !== "string" || !parseRepoFullName(item.fullName.trim())) {
      skipped += 1;
      continue;
    }
    const reading = readItem(item, clock);
    const key = reading.fullName.toLowerCase();
    const known = readings.get(key);
    readings.set(key, known ? mergeReadings(known, reading) : reading);
  }

  const sorted = [...readings].map(([key, reading]) => {
    const dueDay = dueDayOf(reading, clock);
    const daysUntilDue = dueDay - clock.today;
    const { reviewedAt } = reading;
    const entry: SpacedReviewEntry = {
      ...toState(reading, dueDay),
      bucket: daysUntilDue < 0 ? "overdue" : daysUntilDue === 0 ? "dueToday" : "upcoming",
      daysUntilDue,
      lastReviewedOn:
        reviewedAt === null ? null : isoDay(Math.floor((reviewedAt + clock.offsetMs) / MS_PER_DAY)),
      hasNotes: reading.hasNotes,
    };
    return { key, entry };
  });
  sorted.sort(
    (a, b) =>
      a.entry.daysUntilDue - b.entry.daysUntilDue ||
      confidenceRank(a.entry.confidence) - confidenceRank(b.entry.confidence) ||
      Number(b.entry.hasNotes) - Number(a.entry.hasNotes) ||
      compareText(a.key, b.key),
  );

  const pick = (bucket: SpacedReviewBucket) =>
    sorted.filter(({ entry }) => entry.bucket === bucket).map(({ entry }) => entry);
  const overdue = pick("overdue");
  const dueToday = pick("dueToday");
  return {
    today: isoDay(clock.today),
    overdue,
    dueToday,
    upcoming: pick("upcoming"),
    total: sorted.length,
    dueCount: overdue.length + dueToday.length,
    skipped,
  };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** What the summary and the review cards have in common. */
export interface SpacedReviewLabels {
  title: string;
  buckets: Record<SpacedReviewBucket, string>;
  grades: Record<SpacedReviewGrade, string>;
  days: (n: number) => string;
  overdueBy: (n: number) => string;
  /** `date` is written by the caller. */
  dueOn: (date: string) => string;
  lastReviewed: (date: string) => string;
  neverReviewed: string;
}

interface SummaryCopy {
  counts: (overdue: number, today: number, upcoming: number) => string;
  reviews: (n: number) => string;
  more: (n: number) => string;
  empty: string;
  /** Between two facts. */
  comma: string;
  /** Between the project and its facts. */
  colon: string;
  note: string;
}

const COPY: Record<SupportedLocale, SpacedReviewLabels & SummaryCopy> = {
  "zh-TW": {
    title: "間隔複習",
    buckets: { overdue: "已逾期", dueToday: "今天到期", upcoming: "即將到期" },
    grades: { again: "忘了", hard: "模糊", good: "記得", easy: "很熟" },
    days: (n) => `${n} 天`,
    overdueBy: (n) => `逾期 ${n} 天`,
    dueOn: (date) => `${date} 到期`,
    lastReviewed: (date) => `上次複習 ${date}`,
    neverReviewed: "尚未複習",
    counts: (overdue, today, upcoming) => `${overdue} 個已逾期，${today} 個今天到期，${upcoming} 個即將到期。`,
    reviews: (n) => `複習 ${n} 次`,
    more: (n) => `還有 ${n} 個`,
    empty: "還沒有可複習的專案。",
    comma: "，",
    colon: "：",
    note: "只包含專案名稱與日期，不含筆記與研讀目標。",
  },
  "zh-CN": {
    title: "间隔复习",
    buckets: { overdue: "已逾期", dueToday: "今天到期", upcoming: "即将到期" },
    grades: { again: "忘了", hard: "模糊", good: "记得", easy: "很熟" },
    days: (n) => `${n} 天`,
    overdueBy: (n) => `逾期 ${n} 天`,
    dueOn: (date) => `${date} 到期`,
    lastReviewed: (date) => `上次复习 ${date}`,
    neverReviewed: "尚未复习",
    counts: (overdue, today, upcoming) => `${overdue} 个已逾期，${today} 个今天到期，${upcoming} 个即将到期。`,
    reviews: (n) => `复习 ${n} 次`,
    more: (n) => `还有 ${n} 个`,
    empty: "还没有可复习的项目。",
    comma: "，",
    colon: "：",
    note: "只包含项目名称与日期，不含笔记与研读目标。",
  },
  en: {
    title: "Spaced review",
    buckets: { overdue: "Overdue", dueToday: "Due today", upcoming: "Upcoming" },
    grades: { again: "Again", hard: "Hard", good: "Good", easy: "Easy" },
    days: (n) => `${n} ${n === 1 ? "day" : "days"}`,
    overdueBy: (n) => `${n} ${n === 1 ? "day" : "days"} overdue`,
    dueOn: (date) => `Due ${date}`,
    lastReviewed: (date) => `Last reviewed ${date}`,
    neverReviewed: "Not reviewed yet",
    counts: (overdue, today, upcoming) => `${overdue} overdue, ${today} due today, ${upcoming} upcoming.`,
    reviews: (n) => `${n} ${n === 1 ? "review" : "reviews"}`,
    more: (n) => `${n} more`,
    empty: "There are no projects to review yet.",
    comma: ", ",
    colon: ": ",
    note: "Project names and dates only. Notes and reading goals are not included.",
  },
  ja: {
    title: "間隔復習",
    buckets: { overdue: "期限切れ", dueToday: "今日が期限", upcoming: "今後の予定" },
    grades: { again: "忘れた", hard: "難しい", good: "覚えた", easy: "簡単" },
    days: (n) => `${n} 日`,
    overdueBy: (n) => `${n} 日超過`,
    dueOn: (date) => `期限 ${date}`,
    lastReviewed: (date) => `前回の復習 ${date}`,
    neverReviewed: "未復習",
    counts: (overdue, today, upcoming) => `期限切れ ${overdue} 件、今日が期限 ${today} 件、今後の予定 ${upcoming} 件。`,
    reviews: (n) => `復習 ${n} 回`,
    more: (n) => `ほか ${n} 件`,
    empty: "復習するプロジェクトはまだありません。",
    comma: "、",
    colon: "：",
    note: "プロジェクト名と日付のみです。メモと読書の目的は含みません。",
  },
  ko: {
    title: "간격 복습",
    buckets: { overdue: "기한 지남", dueToday: "오늘 복습", upcoming: "예정" },
    grades: { again: "잊음", hard: "어려움", good: "기억남", easy: "쉬움" },
    days: (n) => `${n}일`,
    overdueBy: (n) => `${n}일 지남`,
    dueOn: (date) => `복습일 ${date}`,
    lastReviewed: (date) => `마지막 복습 ${date}`,
    neverReviewed: "아직 복습 안 함",
    counts: (overdue, today, upcoming) => `기한 지남 ${overdue}개, 오늘 복습 ${today}개, 예정 ${upcoming}개.`,
    reviews: (n) => `복습 ${n}회`,
    more: (n) => `그 외 ${n}개`,
    empty: "아직 복습할 프로젝트가 없습니다.",
    comma: ", ",
    colon: ": ",
    note: "프로젝트 이름과 날짜만 포함하며 메모와 독서 목표는 포함하지 않습니다.",
  },
};

const copyFor = (locale: string | undefined) => COPY[normalizeLocale(locale, "en")];

/** The words of one locale; English for anything unknown. */
export function spacedReviewLabels(locale?: string): SpacedReviewLabels {
  return copyFor(locale);
}

/** The state of the plan in one sentence. It counts projects and never names one. */
export function formatSpacedReviewSummary(plan: SpacedReviewPlan, locale?: string): string {
  const copy = copyFor(locale);
  if (plan.total === 0) return copy.empty;
  return copy.counts(plan.overdue.length, plan.dueToday.length, plan.upcoming.length);
}

export interface SpacedReviewMarkdownOptions {
  /** Unknown locales read English. */
  locale?: string;
  /** Projects listed per section, from 1 to 500. Defaults to 50. */
  limit?: number;
}

/**
 * Token shapes at the start of a word. The patterns for free text would also catch names such as
 * `task-management-system`.
 */
const CREDENTIAL_PATTERN =
  /(?:^|[^A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_\w{20,}|sk-(?:[a-z0-9]+-)*\w{20,}|AIza[\w-]{20,}|AKIA[0-9A-Z]{12,})/;

/** A link to the project. A name that looks like a credential is replaced and not linked. */
function projectLink(fullName: string): string {
  if (CREDENTIAL_PATTERN.test(fullName)) return "\\[REDACTED\\]";
  return `[${fullName.replace(/_/g, "\\_")}](https://github.com/${fullName})`;
}

/** The plan as a Markdown checklist for the clipboard: names and dates, never notes. */
export function formatSpacedReviewMarkdown(
  plan: SpacedReviewPlan,
  { locale, limit }: SpacedReviewMarkdownOptions = {},
): string {
  const copy = copyFor(locale);
  const shown = readCount(limit, 500) || 50;
  const lines = [`## ${copy.title} (${plan.today})`, "", formatSpacedReviewSummary(plan, locale)];

  for (const bucket of ["overdue", "dueToday", "upcoming"] as const) {
    const entries = plan[bucket];
    if (entries.length === 0) continue;
    lines.push("", `### ${copy.buckets[bucket]} (${entries.length})`, "");
    for (const entry of entries.slice(0, shown)) {
      const facts = [
        copy.dueOn(entry.dueOn),
        ...(bucket === "overdue" ? [copy.overdueBy(-entry.daysUntilDue)] : []),
        entry.lastReviewedOn ? copy.lastReviewed(entry.lastReviewedOn) : copy.neverReviewed,
        ...(entry.reviewCount > 0 ? [copy.reviews(entry.reviewCount)] : []),
      ];
      const box = bucket === "upcoming" ? "-" : "- [ ]";
      lines.push(`${box} ${projectLink(entry.fullName)}${copy.colon}${facts.join(copy.comma)}`);
    }
    if (entries.length > shown) lines.push(`- ${copy.more(entries.length - shown)}`);
  }
  if (plan.total > 0) lines.push("", copy.note);
  return [...lines, ""].join("\n");
}
