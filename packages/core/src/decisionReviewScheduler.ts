/**
 * Decision review scheduler: when a kept project deserves a second look.
 *
 * Keeping a project is a decision made with what was known that day. This engine turns the
 * stored decision into a next review date, says why, and orders many of them by urgency.
 *
 * - Pure and deterministic: the reference time and the time zone are inputs, and nothing is
 *   mutated. Only an unusable reference time falls back to the clock.
 * - Everything is counted in calendar days of the given time zone, so a daylight saving change
 *   never moves a review by a day.
 * - Missing, malformed and future dates never throw. A kept project without a usable date is due
 *   today, because nobody can tell how old the decision is.
 * - Notes and remarks are only checked for presence. Their text never leaves the engine.
 */

import { parseCurationHabitTimestamp } from "./curationHabitGoals.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import type { RepoUsageStatus } from "./smartLists.ts";
import type { DecisionKind } from "./types.ts";

/** Fixed intervals a reader can choose, in days. */
export const DECISION_REVIEW_INTERVAL_DAYS = [30, 90, 180] as const;
export type DecisionReviewIntervalDays = (typeof DECISION_REVIEW_INTERVAL_DAYS)[number];
/** `auto` follows the stage and the health of the project. */
export type DecisionReviewInterval = "auto" | DecisionReviewIntervalDays;

/** Days after the due date during which a review is due, not yet overdue. */
export const DECISION_REVIEW_GRACE_DAYS = 7;
export const DECISION_REVIEW_SNOOZE_DAYS = 7;
export const MAX_DECISION_REVIEW_SNOOZE_DAYS = 365;
/** Days without a push after which a project counts as stale. */
export const DECISION_REVIEW_STALE_DAYS = 365;
/** Vitality scores (0-100) below the first shorten the interval, from the second on extend it. */
export const DECISION_REVIEW_WEAK_VITALITY = 50;
export const DECISION_REVIEW_STRONG_VITALITY = 80;
/** A device clock may run ahead by this much before its dates stop being believed. */
const CLOCK_SKEW_DAYS = 1;

/** What the reader changed about the reviews of one project. */
export interface DecisionReviewState {
  interval: DecisionReviewInterval;
  /** ISO timestamp, or `YYYY-MM-DD`. */
  lastReviewedAt: string | null;
  /** The day the reminder returns, as `YYYY-MM-DD` or an ISO timestamp. */
  snoozedUntil: string | null;
}

/** One decision with the facts already stored about its project. */
export interface DecisionReviewRecord {
  /** `owner/name`. */
  repo: string;
  /** Only `keep` is reviewed. */
  decision?: DecisionKind | null;
  keptAt?: string | null;
  /** `want-to-try` is a trial, `using` an adoption. */
  usageStatus?: RepoUsageStatus | null;
  archived?: boolean | null;
  pushedAt?: string | null;
  /** 0-100, see `scoreRepoVitality`. */
  vitalityScore?: number | null;
  /** When the newest major or breaking release came out. */
  majorReleaseAt?: string | null;
  /** The reader's note and remark; only whether one exists matters. */
  note?: string | null;
  reason?: string | null;
  review?: Partial<DecisionReviewState> | null;
}

export type DecisionReviewStatus = "overdue" | "due" | "upcoming" | "paused";
export type DecisionReviewStage = "trial" | "adopted" | "reference" | "kept";

export type DecisionReviewReasonCode =
  | "not-kept"
  | "date-unknown"
  | "since-decision"
  | "since-review"
  | "snoozed"
  | "archived"
  | "stale"
  | "weak-vitality"
  | "major-release"
  | "trial"
  | "reference"
  | "healthy"
  | "no-rationale";

export interface DecisionReviewReason {
  code: DecisionReviewReasonCode;
  /** Days for the dated reasons, the score for `weak-vitality` and `healthy`, else null. */
  value: number | null;
}

export interface DecisionReview {
  /** Empty when the record has no usable name. */
  repo: string;
  /** False when there is no decision to review; the status is `paused` then. */
  tracked: boolean;
  status: DecisionReviewStatus;
  stage: DecisionReviewStage;
  /** What the reader chose. */
  interval: DecisionReviewInterval;
  /** The days in effect, which `auto` works out. */
  intervalDays: DecisionReviewIntervalDays;
  /** Next review day as `YYYY-MM-DD`; the end of the snooze while paused. */
  dueOn: string | null;
  /** Negative once the day has passed. */
  daysUntilDue: number | null;
  /** 0-100, higher is more urgent; 0 while paused. */
  priority: number;
  /** Most relevant first. */
  reasons: DecisionReviewReason[];
}

export interface DecisionReviewOptions {
  /** The reference time; an unusable value falls back to the clock. */
  now?: Date | string | number | null;
  /** IANA name; missing or unknown zones count as UTC. */
  timeZone?: string | null;
}

export interface DecisionReviewQueue {
  /** One entry per kept project, most urgent first. */
  items: DecisionReview[];
  counts: Record<DecisionReviewStatus, number>;
}

/* ------------------------------------------------------------------ *
 * Calendar days
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
/** Far enough from the limits of `Date` for every sum in this file. */
const MAX_REFERENCE_MS = Date.UTC(9000, 0, 1);

/** Returns the day number of an instant: days since 1970-01-01 on the calendar of one zone. */
type DayOf = (ms: number) => number;

const utcDay: DayOf = (ms) => Math.floor(ms / DAY_MS);

function zoneDay(timeZone: string | null | undefined): DayOf {
  if (typeof timeZone !== "string" || !timeZone || timeZone === "UTC") return utcDay;
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      calendar: "gregory",
      numberingSystem: "latn",
      year: "numeric",
      month: "numeric",
      day: "numeric",
    });
  } catch {
    return utcDay;
  }
  return (ms) => {
    const part = { year: 0, month: 1, day: 1 };
    for (const { type, value } of format.formatToParts(ms)) {
      if (type === "year" || type === "month" || type === "day") part[type] = Number(value);
    }
    return Date.UTC(part.year, part.month - 1, part.day) / DAY_MS;
  };
}

/** A plain date is that day everywhere; a timestamp falls on a day of the zone. */
function parseDay(value: unknown, dayOf: DayOf): number | null {
  const ms = parseCurationHabitTimestamp(value);
  if (ms === null) return null;
  return (value as string).trim().length === 10 ? utcDay(ms) : dayOf(ms);
}

const dayKey = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

function resolveNow(value: DecisionReviewOptions["now"]): number {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? parseCurationHabitTimestamp(value)
        : value;
  return typeof ms === "number" && ms >= 0 && ms <= MAX_REFERENCE_MS ? ms : Date.now();
}

/* ------------------------------------------------------------------ *
 * What the reader changes
 * ------------------------------------------------------------------ */

const isInterval = (value: unknown): value is DecisionReviewInterval =>
  value === "auto" || (DECISION_REVIEW_INTERVAL_DAYS as readonly unknown[]).includes(value);

const usableDate = (value: unknown): string | null =>
  parseCurationHabitTimestamp(value) === null ? null : (value as string).trim();

/** Copies the known fields of any value; whatever is unusable takes its default. */
export function normalizeDecisionReviewState(value: unknown): DecisionReviewState {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    interval: isInterval(raw.interval) ? raw.interval : "auto",
    lastReviewedAt: usableDate(raw.lastReviewedAt),
    snoozedUntil: usableDate(raw.snoozedUntil),
  };
}

/** Starts a new interval today and ends a snooze. */
export function markDecisionReviewed(
  state: Partial<DecisionReviewState> | null | undefined,
  options: DecisionReviewOptions = {},
): DecisionReviewState {
  return {
    ...normalizeDecisionReviewState(state),
    lastReviewedAt: new Date(resolveNow(options.now)).toISOString(),
    snoozedUntil: null,
  };
}

/** Hides the reminder for some days, counted from today. */
export function snoozeDecisionReview(
  state: Partial<DecisionReviewState> | null | undefined,
  options: DecisionReviewOptions & { days?: number } = {},
): DecisionReviewState {
  const { days } = options;
  const span =
    typeof days === "number" && Number.isFinite(days)
      ? Math.min(MAX_DECISION_REVIEW_SNOOZE_DAYS, Math.max(1, Math.round(days)))
      : DECISION_REVIEW_SNOOZE_DAYS;
  const today = zoneDay(options.timeZone)(resolveNow(options.now));
  return { ...normalizeDecisionReviewState(state), snoozedUntil: dayKey(today + span) };
}

export function resumeDecisionReview(
  state: Partial<DecisionReviewState> | null | undefined,
): DecisionReviewState {
  return { ...normalizeDecisionReviewState(state), snoozedUntil: null };
}

/** Changes the interval and ends a snooze, which belonged to the old date. */
export function setDecisionReviewInterval(
  state: Partial<DecisionReviewState> | null | undefined,
  interval: DecisionReviewInterval,
): DecisionReviewState {
  const current = normalizeDecisionReviewState(state);
  return isInterval(interval) ? { ...current, interval, snoozedUntil: null } : current;
}

/* ------------------------------------------------------------------ *
 * One decision
 * ------------------------------------------------------------------ */

const REPO_NAME_RE = /^[\w.-]+\/[\w.-]+$/;
const MAX_REPO_NAME_LENGTH = 200;

const STAGES: Partial<Record<RepoUsageStatus, DecisionReviewStage>> = {
  "want-to-try": "trial",
  using: "adopted",
  reference: "reference",
};

const RISK_POINTS: Partial<Record<DecisionReviewReasonCode, number>> = {
  archived: 20,
  "major-release": 15,
  stale: 10,
  "weak-vitality": 10,
};
const MAX_RISK_POINTS = 30;

const hasText = (value: unknown) => typeof value === "string" && value.trim() !== "";

function evaluate(value: unknown, today: number, dayOf: DayOf): DecisionReview {
  const record = (value && typeof value === "object" ? value : {}) as Partial<DecisionReviewRecord>;
  const name = typeof record.repo === "string" ? record.repo.trim() : "";
  const repo = name.length <= MAX_REPO_NAME_LENGTH && REPO_NAME_RE.test(name) ? name : "";
  const { interval, lastReviewedAt, snoozedUntil } = normalizeDecisionReviewState(record.review);
  const usage = record.usageStatus;
  const stage =
    typeof usage === "string" && Object.hasOwn(STAGES, usage) ? STAGES[usage]! : "kept";

  if (!repo || record.decision !== "keep") {
    return {
      repo,
      tracked: false,
      status: "paused",
      stage,
      interval,
      intervalDays: interval === "auto" ? 90 : interval,
      dueOn: null,
      daysUntilDue: null,
      priority: 0,
      reasons: [{ code: "not-kept", value: null }],
    };
  }

  /** Days up to today; a date slightly ahead counts as today, a later one as unknown. */
  const pastDay = (date: unknown): number | null => {
    const day = parseDay(date, dayOf);
    return day === null || day > today + CLOCK_SKEW_DAYS ? null : Math.min(day, today);
  };
  const keptDay = pastDay(record.keptAt);
  const reviewedDay = pastDay(lastReviewedAt);
  // A project that was kept again after its last review starts over.
  const reviewed = reviewedDay !== null && (keptDay === null || reviewedDay >= keptDay);
  const baseDay = reviewed ? reviewedDay : keptDay;

  const reasons: DecisionReviewReason[] = [];
  const because = (code: DecisionReviewReasonCode, amount: number | null = null) =>
    reasons.push({ code, value: amount });

  if (baseDay === null) because("date-unknown");
  else because(reviewed ? "since-review" : "since-decision", today - baseDay);

  const pushedDay = pastDay(record.pushedAt);
  const vitality =
    typeof record.vitalityScore === "number" && Number.isFinite(record.vitalityScore)
      ? Math.min(100, Math.max(0, Math.round(record.vitalityScore)))
      : null;
  // Being archived explains the silence and the low score, and the silence the low score.
  if (record.archived === true) because("archived");
  else if (pushedDay !== null && today - pushedDay > DECISION_REVIEW_STALE_DAYS) {
    because("stale", today - pushedDay);
  } else if (vitality !== null && vitality < DECISION_REVIEW_WEAK_VITALITY) {
    because("weak-vitality", vitality);
  }
  const unhealthy = reasons.length > 1;
  const releaseDay = pastDay(record.majorReleaseAt);
  const newMajor = releaseDay !== null && baseDay !== null && releaseDay > baseDay;
  if (newMajor) because("major-release", today - releaseDay);

  let intervalDays: DecisionReviewIntervalDays;
  if (interval !== "auto") intervalDays = interval;
  else if (unhealthy || stage === "trial") intervalDays = 30;
  else if (stage === "reference") intervalDays = 180;
  else if (vitality !== null && vitality >= DECISION_REVIEW_STRONG_VITALITY) intervalDays = 180;
  else intervalDays = 90;

  let dueDay = baseDay === null ? today : baseDay + intervalDays;
  if (interval === "auto" && newMajor && intervalDays > 30) {
    // The release brings the review forward, but never to a day before it came out.
    dueDay = Math.min(dueDay, Math.max(baseDay + 30, releaseDay));
    intervalDays = 30;
  } else if (interval === "auto" && !unhealthy) {
    if (stage === "trial" || stage === "reference") because(stage);
    else if (intervalDays === 180) because("healthy", vitality);
  }
  if (!hasText(record.note) && !hasText(record.reason)) because("no-rationale");

  // A snooze only ever postpones, and never by more than the longest one that can be set.
  const snoozeDay = parseDay(snoozedUntil, dayOf);
  if (snoozeDay !== null && snoozeDay <= today + MAX_DECISION_REVIEW_SNOOZE_DAYS) {
    if (snoozeDay > today && snoozeDay > dueDay) {
      reasons.unshift({ code: "snoozed", value: snoozeDay - today });
    }
    dueDay = Math.max(dueDay, snoozeDay);
  }

  const daysUntilDue = dueDay - today;
  const status: DecisionReviewStatus =
    reasons[0].code === "snoozed"
      ? "paused"
      : daysUntilDue > 0
        ? "upcoming"
        : daysUntilDue > -DECISION_REVIEW_GRACE_DAYS
          ? "due"
          : "overdue";

  let priority = 0;
  if (status !== "paused") {
    const timing =
      daysUntilDue > 0
        ? Math.max(0, 20 - Math.floor(daysUntilDue / 5))
        : 40 + Math.min(30, Math.floor(-daysUntilDue / 3));
    const risk = reasons.reduce((sum, { code }) => sum + (RISK_POINTS[code] ?? 0), 0);
    const open = reasons.some(({ code }) => code === "no-rationale") ? 5 : 0;
    priority = Math.min(
      100,
      timing + Math.min(MAX_RISK_POINTS, risk) + (stage === "trial" ? 5 : 0) + open,
    );
  }

  return {
    repo,
    tracked: true,
    status,
    stage,
    interval,
    intervalDays,
    dueOn: dayKey(dueDay),
    daysUntilDue,
    priority,
    reasons,
  };
}

/** Works out the next review of one decision. */
export function evaluateDecisionReview(
  record: DecisionReviewRecord | null | undefined,
  options: DecisionReviewOptions = {},
): DecisionReview {
  const dayOf = zoneDay(options.timeZone);
  return evaluate(record, dayOf(resolveNow(options.now)), dayOf);
}

/* ------------------------------------------------------------------ *
 * Many decisions
 * ------------------------------------------------------------------ */

const STATUS_ORDER: readonly DecisionReviewStatus[] = ["overdue", "due", "upcoming", "paused"];

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function compareReviews(a: DecisionReview, b: DecisionReview): number {
  return (
    STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
    b.priority - a.priority ||
    a.daysUntilDue! - b.daysUntilDue! ||
    compareText(a.repo.toLowerCase(), b.repo.toLowerCase()) ||
    compareText(a.repo, b.repo)
  );
}

/**
 * The reviews of every kept project, most urgent first. Projects without a usable name or a
 * keep decision are left out. Of several records of one project the most urgent one counts, so
 * the order of the input does not matter.
 */
export function buildDecisionReviewQueue(
  records: readonly (DecisionReviewRecord | null | undefined)[] | null | undefined,
  options: DecisionReviewOptions = {},
): DecisionReviewQueue {
  const dayOf = zoneDay(options.timeZone);
  const today = dayOf(resolveNow(options.now));
  const counts: DecisionReviewQueue["counts"] = { overdue: 0, due: 0, upcoming: 0, paused: 0 };
  const seen = new Set<string>();
  const items = (Array.isArray(records) ? records : [])
    .map((record) => evaluate(record, today, dayOf))
    .filter((review) => review.tracked)
    .sort(compareReviews)
    .filter(({ repo }) => {
      const key = repo.toLowerCase();
      return !seen.has(key) && seen.add(key);
    });
  for (const { status } of items) counts[status] += 1;
  return { items, counts };
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

interface ReviewCopy {
  title: string;
  statuses: Record<DecisionReviewStatus, string>;
  /** The state of one review, by status and whole days. */
  untracked: string;
  today: string;
  late: (days: number) => string;
  overdue: (days: number) => string;
  upcoming: (days: number) => string;
  paused: (days: number) => string;
  reasons: Record<DecisionReviewReasonCode, (value: number) => string>;
  count: (label: string, count: number) => string;
  empty: string;
  item: (repo: string, state: string) => string;
  more: (count: number) => string;
}

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);

const COPY: Record<SupportedLocale, ReviewCopy> = {
  "zh-TW": {
    title: "決策回顧",
    statuses: { overdue: "已逾期", due: "該回顧了", upcoming: "尚未到期", paused: "暫緩中" },
    untracked: "未排程",
    today: "今天該回顧",
    late: (n) => `該回顧了，已過 ${n} 天`,
    overdue: (n) => `已逾期 ${n} 天`,
    upcoming: (n) => `${n} 天後回顧`,
    paused: (n) => `已暫緩，${n} 天後再提醒`,
    reasons: {
      "not-kept": () => "只有收錄的專案會排定回顧。",
      "date-unknown": () => "沒有可用的決定日期，無法判斷這個決定是多久以前做的。",
      "since-decision": (n) => (n === 0 ? "今天才收錄。" : `收錄至今 ${n} 天，還沒回顧過。`),
      "since-review": (n) => (n === 0 ? "今天回顧過。" : `上次回顧是 ${n} 天前。`),
      snoozed: (n) => `提醒已暫緩 ${n} 天。`,
      archived: () => "專案已封存，不會再有更新。",
      stale: (n) => `已經 ${n} 天沒有推送。`,
      "weak-vitality": (n) => `專案活力只有 ${n} 分（滿分 100）。`,
      "major-release": (n) =>
        n === 0 ? "今天發布了重大版本。" : `上次確認之後，在 ${n} 天前發布了重大版本。`,
      trial: () => "還在試用，間隔較短。",
      reference: () => "只作參考，間隔較長。",
      healthy: (n) => `專案活力良好（${n} 分），間隔較長。`,
      "no-rationale": () => "沒有寫下收錄的理由，回顧時可以補上。",
    },
    count: (label, count) => `${label}：${count}`,
    empty: "目前沒有需要回顧的決定。",
    item: (repo, state) => `${repo}：${state}`,
    more: (count) => `另有 ${count} 個專案`,
  },
  "zh-CN": {
    title: "决策回顾",
    statuses: { overdue: "已逾期", due: "该回顾了", upcoming: "尚未到期", paused: "暂缓中" },
    untracked: "未排期",
    today: "今天该回顾",
    late: (n) => `该回顾了，已过 ${n} 天`,
    overdue: (n) => `已逾期 ${n} 天`,
    upcoming: (n) => `${n} 天后回顾`,
    paused: (n) => `已暂缓，${n} 天后再提醒`,
    reasons: {
      "not-kept": () => "只有收录的项目会安排回顾。",
      "date-unknown": () => "没有可用的决定日期，无法判断这个决定是多久以前做的。",
      "since-decision": (n) => (n === 0 ? "今天才收录。" : `收录至今 ${n} 天，还没回顾过。`),
      "since-review": (n) => (n === 0 ? "今天回顾过。" : `上次回顾是 ${n} 天前。`),
      snoozed: (n) => `提醒已暂缓 ${n} 天。`,
      archived: () => "项目已归档，不会再有更新。",
      stale: (n) => `已经 ${n} 天没有推送。`,
      "weak-vitality": (n) => `项目活力只有 ${n} 分（满分 100）。`,
      "major-release": (n) =>
        n === 0 ? "今天发布了重大版本。" : `上次确认之后，在 ${n} 天前发布了重大版本。`,
      trial: () => "还在试用，间隔较短。",
      reference: () => "只作参考，间隔较长。",
      healthy: (n) => `项目活力良好（${n} 分），间隔较长。`,
      "no-rationale": () => "没有写下收录的理由，回顾时可以补上。",
    },
    count: (label, count) => `${label}：${count}`,
    empty: "目前没有需要回顾的决定。",
    item: (repo, state) => `${repo}：${state}`,
    more: (count) => `另有 ${count} 个项目`,
  },
  en: {
    title: "Decision reviews",
    statuses: { overdue: "Overdue", due: "Due", upcoming: "Upcoming", paused: "Snoozed" },
    untracked: "Not scheduled",
    today: "Review due today",
    late: (n) => `Review due, ${days(n)} past the date`,
    overdue: (n) => `Review overdue by ${days(n)}`,
    upcoming: (n) => `Next review in ${days(n)}`,
    paused: (n) => `Snoozed, back in ${days(n)}`,
    reasons: {
      "not-kept": () => "Only projects you save are scheduled for a review.",
      "date-unknown": () => "The decision has no usable date, so its age is unknown.",
      "since-decision": (n) =>
        n === 0 ? "You saved it today." : `You saved it ${days(n)} ago and have not reviewed it yet.`,
      "since-review": (n) => (n === 0 ? "You reviewed it today." : `Last reviewed ${days(n)} ago.`),
      snoozed: (n) => `The reminder is snoozed for ${days(n)}.`,
      archived: () => "The project is archived and gets no more updates.",
      stale: (n) => `Nothing was pushed for ${days(n)}.`,
      "weak-vitality": (n) => `Its vitality score is only ${n} out of 100.`,
      "major-release": (n) =>
        n === 0
          ? "A major version came out today."
          : `A major version came out ${days(n)} ago, after your last check.`,
      trial: () => "You are still trying it, so the interval is shorter.",
      reference: () => "You use it as a reference, so the interval is longer.",
      healthy: (n) => `Its vitality score is good (${n}), so the interval is longer.`,
      "no-rationale": () => "You did not write down why you saved it. A review is a good time to add that.",
    },
    count: (label, count) => `${label}: ${count}`,
    empty: "There are no decisions to review.",
    item: (repo, state) => `${repo}: ${state}`,
    more: (count) => (count === 1 ? "1 more project" : `${count} more projects`),
  },
  ja: {
    title: "決定の見直し",
    statuses: { overdue: "期限超過", due: "見直し時期", upcoming: "予定あり", paused: "延期中" },
    untracked: "予定なし",
    today: "今日が見直しの日です",
    late: (n) => `見直し時期です（${n} 日経過）`,
    overdue: (n) => `見直しの期限を ${n} 日過ぎています`,
    upcoming: (n) => `次の見直しは ${n} 日後`,
    paused: (n) => `延期中、${n} 日後に再通知`,
    reasons: {
      "not-kept": () => "見直しの予定が付くのは、保存したプロジェクトだけです。",
      "date-unknown": () => "決定日が使えないため、いつの決定か判断できません。",
      "since-decision": (n) =>
        n === 0 ? "今日保存しました。" : `保存から ${n} 日、まだ見直していません。`,
      "since-review": (n) => (n === 0 ? "今日見直しました。" : `前回の見直しは ${n} 日前です。`),
      snoozed: (n) => `通知を ${n} 日間延期しています。`,
      archived: () => "アーカイブ済みで、今後の更新はありません。",
      stale: (n) => `${n} 日間プッシュがありません。`,
      "weak-vitality": (n) => `活力スコアは 100 点中 ${n} 点にとどまります。`,
      "major-release": (n) =>
        n === 0
          ? "今日メジャーバージョンが公開されました。"
          : `前回の確認後、${n} 日前にメジャーバージョンが公開されました。`,
      trial: () => "試用中のため、間隔を短くしています。",
      reference: () => "参考用のため、間隔を長くしています。",
      healthy: (n) => `活力スコアが良好（${n} 点）なため、間隔を長くしています。`,
      "no-rationale": () => "保存した理由が書かれていません。見直しのときに書き足せます。",
    },
    count: (label, count) => `${label}: ${count}`,
    empty: "見直す決定はありません。",
    item: (repo, state) => `${repo}: ${state}`,
    more: (count) => `ほか ${count} 件`,
  },
  ko: {
    title: "결정 재검토",
    statuses: { overdue: "기한 지남", due: "재검토 시기", upcoming: "예정", paused: "미룸" },
    untracked: "예정 없음",
    today: "오늘 재검토할 차례입니다",
    late: (n) => `재검토할 때입니다 (${n}일 지남)`,
    overdue: (n) => `재검토 기한이 ${n}일 지났습니다`,
    upcoming: (n) => `${n}일 후 재검토`,
    paused: (n) => `미룸, ${n}일 후 다시 알림`,
    reasons: {
      "not-kept": () => "보관한 프로젝트만 재검토 일정이 잡힙니다.",
      "date-unknown": () => "쓸 수 있는 결정 날짜가 없어 언제 내린 결정인지 알 수 없습니다.",
      "since-decision": (n) =>
        n === 0 ? "오늘 보관했습니다." : `보관한 지 ${n}일, 아직 재검토하지 않았습니다.`,
      "since-review": (n) => (n === 0 ? "오늘 재검토했습니다." : `마지막 재검토는 ${n}일 전입니다.`),
      snoozed: (n) => `알림을 ${n}일 동안 미뤘습니다.`,
      archived: () => "아카이브된 프로젝트라 더 이상 업데이트되지 않습니다.",
      stale: (n) => `${n}일 동안 푸시가 없습니다.`,
      "weak-vitality": (n) => `활력 점수가 100점 중 ${n}점에 그칩니다.`,
      "major-release": (n) =>
        n === 0
          ? "오늘 메이저 버전이 나왔습니다."
          : `마지막 확인 이후인 ${n}일 전에 메이저 버전이 나왔습니다.`,
      trial: () => "아직 시험 중이라 간격이 짧습니다.",
      reference: () => "참고용이라 간격이 깁니다.",
      healthy: (n) => `활력 점수가 좋아(${n}점) 간격이 깁니다.`,
      "no-rationale": () => "보관한 이유가 적혀 있지 않습니다. 재검토할 때 적어 두면 좋습니다.",
    },
    count: (label, count) => `${label}: ${count}`,
    empty: "재검토할 결정이 없습니다.",
    item: (repo, state) => `${repo}: ${state}`,
    more: (count) => `그 외 ${count}개`,
  },
};

const copyFor = (locale: string | null | undefined) => COPY[normalizeLocale(locale, "en")];

/** One line on where a review stands, such as "Next review in 12 days". */
export function describeDecisionReview(review: DecisionReview, locale?: string | null): string {
  const copy = copyFor(locale);
  if (!review.tracked || review.daysUntilDue === null) return copy.untracked;
  if (review.daysUntilDue === 0) return copy.today;
  const count = Math.abs(review.daysUntilDue);
  return review.status === "due" ? copy.late(count) : copy[review.status](count);
}

export function describeDecisionReviewReason(
  reason: DecisionReviewReason,
  locale?: string | null,
): string {
  return copyFor(locale).reasons[reason.code](reason.value ?? 0);
}

export interface DecisionReviewSummaryOptions {
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`; anything else falls back to English. */
  locale?: string | null;
  /** Lists the most urgent projects by name. Off, so that a summary can be shared as it is. */
  includeProjects?: boolean;
}

const MAX_SUMMARY_PROJECTS = 10;

/** Markdown with the counts only, or with project names on request. Never notes or remarks. */
export function formatDecisionReviewSummary(
  queue: DecisionReviewQueue,
  options: DecisionReviewSummaryOptions = {},
): string {
  const copy = copyFor(options.locale);
  const lines = [`## ${copy.title}`, ""];
  if (queue.items.length === 0) return [...lines, copy.empty, ""].join("\n");
  for (const status of STATUS_ORDER) {
    lines.push(`- ${copy.count(copy.statuses[status], queue.counts[status])}`);
  }
  if (options.includeProjects === true) {
    lines.push("");
    for (const review of queue.items.slice(0, MAX_SUMMARY_PROJECTS)) {
      // Names only hold letters, digits, "_", "." and "-", so a code span cannot be broken.
      lines.push(`- ${copy.item(`\`${review.repo}\``, describeDecisionReview(review, options.locale))}`);
    }
    const rest = queue.items.length - MAX_SUMMARY_PROJECTS;
    if (rest > 0) lines.push(`- ${copy.more(rest)}`);
  }
  return [...lines, ""].join("\n");
}
