/**
 * Curation habit studio engine: weekly goals, streaks and six-week progress.
 *
 * The reader picks three small weekly targets (new stars, notes written, queue reviews) and
 * the engine turns the activity already stored in Asterism into a deterministic progress
 * report. Everything is pure and local:
 *
 * - The reference time is an input, so the same activity and options always produce the same
 *   bytes. Weeks are Monday-to-Sunday in UTC, so results never depend on the device timezone.
 * - Missing, malformed, NaN and future dates are ignored; duplicates within a metric are
 *   counted once (earliest usable date wins) and records are keyed with Maps, never plain
 *   objects, so names such as "__proto__" are safe keys.
 * - Only counts leave the engine. Repository names, note text and queue goal notes never
 *   reach the report, the suggestions or the Markdown summary.
 * - Targets are clamped to whole numbers between 1 and 100; anything unusable falls back to
 *   the default targets. Completion percentages are always clamped to 0..100.
 * - Five locales ship built in and anything else falls back to English.
 */
import { parseUtcInstant } from "./isoTime.ts";

export const CURATION_HABIT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type CurationHabitLocale = (typeof CURATION_HABIT_LOCALES)[number];

export const CURATION_HABIT_METRICS = ["newStars", "notesWritten", "queueReviews"] as const;
export type CurationHabitMetric = (typeof CURATION_HABIT_METRICS)[number];

/** How many weeks the history strip shows, newest last. */
export const CURATION_HABIT_HISTORY_WEEKS = 6;

/** Shortest weekly goal a reader can set. */
export const MIN_CURATION_HABIT_TARGET = 1;
/** Longest weekly goal a reader can set. */
export const MAX_CURATION_HABIT_TARGET = 100;

/** How far back the longest-streak search looks (ten years of weeks). */
const MAX_STREAK_LOOKBACK_WEEKS = 520;

const DAY_MS = 86_400_000;
const WEEK_MS = DAY_MS * 7;

/** The weekly targets the studio starts with. */
export const DEFAULT_CURATION_HABIT_TARGETS: CurationHabitGoalTargets = {
  newStars: 5,
  notesWritten: 3,
  queueReviews: 2,
};

export interface CurationHabitGoalTargets {
  newStars: number;
  notesWritten: number;
  queueReviews: number;
}

/** One star event, at the shape the unified library already exposes. */
export interface CurationHabitStarActivity {
  /** `owner/repo`; used only to deduplicate, never printed. */
  fullName?: string | null;
  /** ISO timestamp or `YYYY-MM-DD`; missing or invalid values are ignored. */
  starredAt?: string | null;
}

/** One note event. Only whether a note exists is read, never its text. */
export interface CurationHabitNoteActivity {
  fullName?: string | null;
  /** True when the reader wrote a note. */
  hasNote?: boolean;
  /** Alternate presence signal: a non-blank note counts as a written note. */
  note?: string | null;
  /** When the note was written; falls back to `updatedAt`. */
  writtenAt?: string | null;
  updatedAt?: string | null;
}

/** One reading-queue entry, at the shape the queue already stores. */
export interface CurationHabitQueueActivity {
  fullName?: string | null;
  status?: string | null;
  addedAt?: string | null;
  updatedAt?: string | null;
  /** Explicit completion date; falls back to `updatedAt` when status is `done`. */
  completedAt?: string | null;
}

/** All library activity the habit engine reads. Any field may be missing. */
export interface CurationHabitActivity {
  stars?: readonly CurationHabitStarActivity[] | null;
  notes?: readonly CurationHabitNoteActivity[] | null;
  queue?: readonly CurationHabitQueueActivity[] | null;
}

export interface CurationHabitOptions {
  targets?: Partial<CurationHabitGoalTargets> | null;
  /** The "now" of the report. Defaults to the current time. */
  referenceDate?: Date | string | number | null;
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`; anything else falls back to English. */
  locale?: string | null;
}

export interface CurationHabitMetricProgress {
  metric: CurationHabitMetric;
  /** Localized metric name. */
  label: string;
  /** Events counted in the current week. */
  current: number;
  target: number;
  /** `max(0, target - current)`. */
  remaining: number;
  /** 0..100, rounded and clamped. */
  percent: number;
  met: boolean;
}

export interface CurationHabitWeekBucket {
  /** Monday of the week as `YYYY-MM-DD` (UTC). */
  weekStart: string;
  /** Sunday of the week as `YYYY-MM-DD` (UTC). */
  weekEnd: string;
  isCurrent: boolean;
  progress: Record<CurationHabitMetric, number>;
  completionPercent: number;
  met: boolean;
}

export interface CurationHabitSuggestion {
  /** The metric this suggestion addresses, or null when every goal is met. */
  metric: CurationHabitMetric | null;
  /** How many events are still missing for that metric; 0 when all goals are met. */
  remaining: number;
  text: string;
}

export interface CurationHabitReport {
  locale: CurationHabitLocale;
  /** Reference time as an ISO timestamp. */
  referenceDate: string;
  /** Monday of the current week as `YYYY-MM-DD` (UTC). */
  weekStart: string;
  /** Sunday of the current week as `YYYY-MM-DD` (UTC). */
  weekEnd: string;
  targets: CurationHabitGoalTargets;
  metrics: CurationHabitMetricProgress[];
  current: Record<CurationHabitMetric, number>;
  /** Weighted completion of all goals, 0..100. */
  completionPercent: number;
  goalsMet: boolean;
  /** Consecutive met weeks; an unfinished current week keeps the streak from last week. */
  currentStreak: number;
  longestStreak: number;
  /** Six buckets, oldest first; the last bucket is the current week. */
  history: CurationHabitWeekBucket[];
  /** The metric with the largest remaining shortfall this week, or null when all are met. */
  biggestGap: CurationHabitMetric | null;
  suggestions: CurationHabitSuggestion[];
  /** Number of usable, deduplicated activity records across every week. */
  activityCount: number;
  /** Plain-text summary in the report locale. */
  summaryText: string;
  /** Markdown summary in the report locale. */
  markdown: string;
}

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

interface HabitMarkdownCopy {
  week: (start: string, end: string) => string;
  overall: (percent: number) => string;
  streaks: (current: number, longest: number) => string;
  goalsHeading: string;
  goalLine: (label: string, current: number, target: number, percent: number) => string;
  historyHeading: string;
  historyLine: (start: string, end: string, percent: number, current: boolean) => string;
  currentTag: string;
  suggestionsHeading: string;
}

interface HabitCopy {
  title: string;
  metricLabels: Record<CurationHabitMetric, string>;
  summary: (
    details: string,
    percent: number,
    currentStreak: number,
    longestStreak: number,
    goalsMet: boolean,
  ) => string;
  detail: (label: string, current: number, target: number) => string;
  detailSeparator: string;
  suggestion: Record<CurationHabitMetric, (remaining: number) => string[]>;
  allMetSuggestions: string[];
  markdown: HabitMarkdownCopy;
}

const COPY: Record<CurationHabitLocale, HabitCopy> = {
  "zh-TW": {
    title: "策展習慣工作室",
    metricLabels: { newStars: "新增星標", notesWritten: "撰寫筆記", queueReviews: "完成研讀" },
    summary: (details, percent, current, longest, goalsMet) =>
      `${goalsMet ? "本週策展目標已全部完成" : `本週策展目標完成 ${percent}%`}（${details}）。目前連續達標 ${current} 週，最長 ${longest} 週。`,
    detail: (label, current, target) => `${label} ${current}/${target}`,
    detailSeparator: "、",
    suggestion: {
      newStars: (remaining) => [
        `從已收藏的專案中挑 ${remaining} 個這週真的會再打開的專案重新加上星標，用不到的先略過。`,
        "花十分鐘翻一下研讀清單或近期發布，只收錄真的想深入研究的專案。",
      ],
      notesWritten: (remaining) => [
        `替 ${remaining} 個已加星標的專案各寫一句筆記：它適合做什麼、什麼時候會用到。`,
        "打開清單裡的一個專案，記下它為什麼值得留在你的館藏。",
      ],
      queueReviews: (remaining) => [
        `從研讀清單挑 ${remaining} 個專案完成複習：快速看過或試用後就標記為完成。`,
        "先處理研讀清單裡最短的一個專案，留一小段專注時間把它讀完。",
      ],
    },
    allMetSuggestions: [
      "本週目標都達成了。維持節奏就好，下週安排一次短短的整理就能守住連續紀錄。",
      "如果這週感覺輕鬆，可以考慮把其中一個目標稍微調高。",
    ],
    markdown: {
      week: (start, end) => `週次：${start} 至 ${end}`,
      overall: (percent) => `整體完成度：${percent}%`,
      streaks: (current, longest) => `連續達標：目前 ${current} 週（最長 ${longest} 週）`,
      goalsHeading: "本週目標",
      goalLine: (label, current, target, percent) => `- ${label}：${current} / ${target}（${percent}%）`,
      historyHeading: "近六週",
      historyLine: (start, end, percent, current) =>
        `- ${start} 至 ${end}：${percent}%${current ? "（本週）" : ""}`,
      currentTag: "本週",
      suggestionsHeading: "建議",
    },
  },
  "zh-CN": {
    title: "策展习惯工作室",
    metricLabels: { newStars: "新增星标", notesWritten: "撰写笔记", queueReviews: "完成研读" },
    summary: (details, percent, current, longest, goalsMet) =>
      `${goalsMet ? "本周策展目标已全部完成" : `本周策展目标完成 ${percent}%`}（${details}）。目前连续达标 ${current} 周，最长 ${longest} 周。`,
    detail: (label, current, target) => `${label} ${current}/${target}`,
    detailSeparator: "、",
    suggestion: {
      newStars: (remaining) => [
        `从已收藏的项目中挑 ${remaining} 个这周真的会再打开的项目重新加星标，用不上的先略过。`,
        "花十分钟翻一下研读清单或近期发布，只收录真的想深入研究的项目。",
      ],
      notesWritten: (remaining) => [
        `给 ${remaining} 个已加星标的项目各写一句笔记：它适合做什么、什么时候会用到。`,
        "打开清单里的一个项目，记下它为什么值得留在你的收藏里。",
      ],
      queueReviews: (remaining) => [
        `从研读清单挑 ${remaining} 个项目完成复习：快速看过或试用后标记为完成。`,
        "先处理研读清单里最短的一个项目，留一小段专注时间把它读完。",
      ],
    },
    allMetSuggestions: [
      "本周目标都已达成。保持节奏就好，下周安排一次简短的整理就能守住连续纪录。",
      "如果这周感觉轻松，可以考虑把其中一个目标稍微调高。",
    ],
    markdown: {
      week: (start, end) => `周次：${start} 至 ${end}`,
      overall: (percent) => `整体完成度：${percent}%`,
      streaks: (current, longest) => `连续达标：目前 ${current} 周（最长 ${longest} 周）`,
      goalsHeading: "本周目标",
      goalLine: (label, current, target, percent) => `- ${label}：${current} / ${target}（${percent}%）`,
      historyHeading: "近六周",
      historyLine: (start, end, percent, current) =>
        `- ${start} 至 ${end}：${percent}%${current ? "（本周）" : ""}`,
      currentTag: "本周",
      suggestionsHeading: "建议",
    },
  },
  en: {
    title: "Curation habit studio",
    metricLabels: { newStars: "New stars", notesWritten: "Notes written", queueReviews: "Queue reviews" },
    summary: (details, percent, current, longest, goalsMet) =>
      `${goalsMet ? "All weekly curation goals are complete" : `This week is ${percent}% of the way through your curation goals`} (${details}). Current streak: ${current} ${current === 1 ? "week" : "weeks"}; longest: ${longest} ${longest === 1 ? "week" : "weeks"}.`,
    detail: (label, current, target) => `${label} ${current}/${target}`,
    detailSeparator: " · ",
    suggestion: {
      newStars: (remaining) => [
        `Pick ${remaining} saved ${remaining === 1 ? "repository" : "repositories"} you would genuinely revisit this week and star them from Explore; skip anything you would not open.`,
        "Spend ten minutes scanning your reading queue or recent releases for candidates worth starring.",
      ],
      notesWritten: (remaining) => [
        `Write ${remaining} short ${remaining === 1 ? "note" : "notes"} on projects you already starred: what it is for and when you would reach for it.`,
        "Open one project from your library and capture a single sentence about why it earned a place there.",
      ],
      queueReviews: (remaining) => [
        `Finish ${remaining} reading-queue ${remaining === 1 ? "review" : "reviews"} by opening a queued project and marking it done once you have skimmed or tried it.`,
        "Pick the shortest item in your reading queue and reserve a focused block to complete it.",
      ],
    },
    allMetSuggestions: [
      "All weekly goals are met. Keep the rhythm: one small triage session next week is enough to protect the streak.",
      "If this week felt comfortable, consider nudging one target slightly higher.",
    ],
    markdown: {
      week: (start, end) => `Week: ${start} to ${end}`,
      overall: (percent) => `Overall completion: ${percent}%`,
      streaks: (current, longest) => `Weekly streak: ${current} current (longest ${longest})`,
      goalsHeading: "Weekly goals",
      goalLine: (label, current, target, percent) => `- ${label}: ${current} / ${target} (${percent}%)`,
      historyHeading: "Last six weeks",
      historyLine: (start, end, percent, current) =>
        `- ${start} to ${end}: ${percent}%${current ? " (current week)" : ""}`,
      currentTag: "Current week",
      suggestionsHeading: "Suggestions",
    },
  },
  ja: {
    title: "キュレーション習慣スタジオ",
    metricLabels: { newStars: "新しいスター", notesWritten: "書いたメモ", queueReviews: "読書キューのレビュー" },
    summary: (details, percent, current, longest, goalsMet) =>
      `${goalsMet ? "今週のキュレーション目標はすべて達成しました" : `今週のキュレーション目標は ${percent}% 完了しました`}（${details}）。現在の連続達成は ${current} 週、最長は ${longest} 週です。`,
    detail: (label, current, target) => `${label} ${current}/${target}`,
    detailSeparator: "・",
    suggestion: {
      newStars: (remaining) => [
        `保存済みのリポジトリから今週本当に見返す ${remaining} 件を選び、Explore でスターを付け直しましょう。開かないものは見送って構いません。`,
        "読書キューや最近のリリースを 10 分ほど眺め、スターを付ける価値のある候補を探しましょう。",
      ],
      notesWritten: (remaining) => [
        `スター済みのプロジェクト ${remaining} 件に短いメモを書きましょう。何のためのものか、いつ使うかを一言で。`,
        "ライブラリから 1 件開いて、なぜ残す価値があるのかを一文で書き留めましょう。",
      ],
      queueReviews: (remaining) => [
        `読書キューから ${remaining} 件を開き、ざっと目を通すか試したら完了にしてレビューを進めましょう。`,
        "読書キューでいちばん短い項目を選び、集中できる時間を確保して終わらせましょう。",
      ],
    },
    allMetSuggestions: [
      "今週の目標はすべて達成です。この調子で、来週も短い仕分けの時間を 1 回取れば連続記録を守れます。",
      "今週が楽だったなら、目標のひとつを少し上げてみるのもよいでしょう。",
    ],
    markdown: {
      week: (start, end) => `週：${start} 〜 ${end}`,
      overall: (percent) => `全体の達成率：${percent}%`,
      streaks: (current, longest) => `連続達成：現在 ${current} 週（最長 ${longest} 週）`,
      goalsHeading: "今週の目標",
      goalLine: (label, current, target, percent) => `- ${label}：${current} / ${target}（${percent}%）`,
      historyHeading: "直近 6 週間",
      historyLine: (start, end, percent, current) =>
        `- ${start} 〜 ${end}：${percent}%${current ? "（今週）" : ""}`,
      currentTag: "今週",
      suggestionsHeading: "提案",
    },
  },
  ko: {
    title: "큐레이션 습관 스튜디오",
    metricLabels: { newStars: "새 스타", notesWritten: "작성한 메모", queueReviews: "독서 큐 리뷰" },
    summary: (details, percent, current, longest, goalsMet) =>
      `${goalsMet ? "이번 주 큐레이션 목표를 모두 달성했습니다" : `이번 주 큐레이션 목표를 ${percent}% 달성했습니다`} (${details}). 현재 연속 달성 ${current}주, 최장 ${longest}주입니다.`,
    detail: (label, current, target) => `${label} ${current}/${target}`,
    detailSeparator: " · ",
    suggestion: {
      newStars: (remaining) => [
        `저장해 둔 저장소 중 이번 주에 정말 다시 볼 ${remaining}개를 골라 탐색에서 스타를 다시 붙이세요. 열어 보지 않을 항목은 건너뛰어도 됩니다.`,
        "10분 정도 독서 큐나 최근 릴리스를 살펴보며 스타할 만한 후보를 찾아보세요.",
      ],
      notesWritten: (remaining) => [
        `이미 스타한 프로젝트 ${remaining}개에 짧은 메모를 남기세요. 무엇에 쓰는지, 언제 꺼내 쓸지 한 줄이면 충분합니다.`,
        "라이브러리에서 프로젝트 하나를 열고 이곳에 남길 이유를 한 문장으로 적어 보세요.",
      ],
      queueReviews: (remaining) => [
        `독서 큐에서 ${remaining}개를 열어 훑어보거나 써 본 뒤 완료로 표시하며 리뷰를 끝내세요.`,
        "독서 큐에서 가장 짧은 항목을 골라 집중할 수 있는 시간을 확보해 마무리하세요.",
      ],
    },
    allMetSuggestions: [
      "이번 주 목표를 모두 달성했습니다. 다음 주에도 짧은 정리 시간을 한 번만 잡으면 연속 기록을 지킬 수 있습니다.",
      "이번 주가 편안했다면 목표 중 하나를 조금 높여 보세요.",
    ],
    markdown: {
      week: (start, end) => `주간: ${start} ~ ${end}`,
      overall: (percent) => `전체 달성률: ${percent}%`,
      streaks: (current, longest) => `연속 달성: 현재 ${current}주 (최장 ${longest}주)`,
      goalsHeading: "이번 주 목표",
      goalLine: (label, current, target, percent) => `- ${label}: ${current} / ${target} (${percent}%)`,
      historyHeading: "최근 6주",
      historyLine: (start, end, percent, current) =>
        `- ${start} ~ ${end}: ${percent}%${current ? " (이번 주)" : ""}`,
      currentTag: "이번 주",
      suggestionsHeading: "제안",
    },
  },
};

/**
 * Resolves any locale string to one of the five shipped catalogues.
 * Regional variants map to their base language; anything unknown falls back to English.
 */
export function resolveCurationHabitLocale(locale?: string | null): CurationHabitLocale {
  if (typeof locale !== "string") return "en";
  const cleaned = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return "en";
  if (
    cleaned === "zh-tw" ||
    cleaned === "zh-hant" ||
    cleaned.startsWith("zh-hant-") ||
    cleaned === "zh-hk" ||
    cleaned === "zh-mo"
  ) {
    return "zh-TW";
  }
  if (
    cleaned === "zh-cn" ||
    cleaned === "zh-hans" ||
    cleaned.startsWith("zh-hans-") ||
    cleaned === "zh" ||
    cleaned === "zh-sg"
  ) {
    return "zh-CN";
  }
  if (cleaned === "en" || cleaned.startsWith("en-")) return "en";
  if (cleaned === "ja" || cleaned.startsWith("ja-")) return "ja";
  if (cleaned === "ko" || cleaned.startsWith("ko-")) return "ko";
  return "en";
}

/* ------------------------------------------------------------------ *
 * Targets
 * ------------------------------------------------------------------ */

function normalizeTarget(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  return Math.min(MAX_CURATION_HABIT_TARGET, Math.max(MIN_CURATION_HABIT_TARGET, rounded));
}

/** Clamps every target to a whole number in 1..100; unusable values use the defaults. */
export function normalizeCurationHabitTargets(
  input?: Partial<CurationHabitGoalTargets> | null,
): CurationHabitGoalTargets {
  const raw =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const read = (key: CurationHabitMetric): unknown =>
    Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined;
  return {
    newStars: normalizeTarget(read("newStars"), DEFAULT_CURATION_HABIT_TARGETS.newStars),
    notesWritten: normalizeTarget(
      read("notesWritten"),
      DEFAULT_CURATION_HABIT_TARGETS.notesWritten,
    ),
    queueReviews: normalizeTarget(
      read("queueReviews"),
      DEFAULT_CURATION_HABIT_TARGETS.queueReviews,
    ),
  };
}

/* ------------------------------------------------------------------ *
 * Dates and weeks (UTC, Monday start)
 * ------------------------------------------------------------------ */

const TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(?:([Zz])|([+-])(\d{2}):?(\d{2}))?)?$/;

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/**
 * Parses an ISO 8601 date or timestamp into UTC milliseconds, or null when unusable.
 *
 * Date-only strings are UTC midnight. Timestamps without an offset are treated as UTC, so
 * the result never depends on the device timezone. Invalid calendar days (such as February
 * 30) and out-of-range clock fields are rejected.
 */
export function parseCurationHabitTimestamp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length < 10 || text.length > 40) return null;
  // Almost every date in a library has one of the common forms, and there are thousands of them.
  const common = parseUtcInstant(text);
  if (common !== null) return common;
  const match = TIMESTAMP_RE.exec(text);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || year > 9999) return null;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  const hour = match[4] === undefined ? 0 : Number(match[4]);
  const minute = match[5] === undefined ? 0 : Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const fraction = match[7] === undefined ? 0 : Number(match[7].padEnd(3, "0"));
  let offsetMinutes = 0;
  if (match[9]) {
    const offsetHour = Number(match[10]);
    const offsetMinute = Number(match[11]);
    if (offsetHour > 23 || offsetMinute > 59) return null;
    offsetMinutes = (offsetHour * 60 + offsetMinute) * (match[9] === "-" ? -1 : 1);
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, fraction);
  if (!Number.isFinite(ms)) return null;
  return ms - offsetMinutes * 60_000;
}

function startOfUtcWeek(ms: number): number {
  const date = new Date(ms);
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return dayStart - daysSinceMonday * DAY_MS;
}

function utcDateKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function resolveReferenceMs(value: CurationHabitOptions["referenceDate"]): number {
  let ms: number | null = null;
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isFinite(time)) ms = time;
  } else if (typeof value === "number") {
    if (Number.isFinite(value)) ms = value;
  } else if (typeof value === "string") {
    ms = parseCurationHabitTimestamp(value);
  }
  return ms ?? Date.now();
}

/* ------------------------------------------------------------------ *
 * Activity normalization
 * ------------------------------------------------------------------ */

interface MetricBuckets {
  newStars: number;
  notesWritten: number;
  queueReviews: number;
}

interface NormalizedActivity {
  byWeek: Map<number, MetricBuckets>;
  earliestWeek: number | null;
  totalEvents: number;
}

function eventKey(fullName: unknown, fallbackPrefix: string, index: number): string {
  if (typeof fullName === "string") {
    const key = fullName.trim().toLowerCase();
    if (key) return key;
  }
  return `${fallbackPrefix}#${index}`;
}

function emptyBuckets(): MetricBuckets {
  return { newStars: 0, notesWritten: 0, queueReviews: 0 };
}

/**
 * Collects valid, non-future, deduplicated events per UTC week.
 *
 * Duplicates within one metric share the same key; the earliest valid date is attributed
 * once. Records are read field by field, never spread.
 */
function normalizeActivity(
  activity: CurationHabitActivity | null | undefined,
  referenceMs: number,
): NormalizedActivity {
  const byWeek = new Map<number, MetricBuckets>();
  let earliestWeek: number | null = null;

  const sorted = (items: readonly unknown[] | null | undefined): unknown[] =>
    Array.isArray(items) ? items.slice() : [];

  /** Keeps the earliest timestamp per key; later duplicates are dropped. */
  const dedupe = (entries: Iterable<[string, number]>): Map<string, number> => {
    const earliest = new Map<string, number>();
    for (const [key, ms] of entries) {
      const known = earliest.get(key);
      if (known === undefined || ms < known) earliest.set(key, ms);
    }
    return earliest;
  };

  const readTimestamp = (raw: unknown, key: string, out: Array<[string, number]>): void => {
    const ms = parseCurationHabitTimestamp(raw);
    if (ms === null || ms > referenceMs) return;
    out.push([key, ms]);
  };

  // Stars
  const starEntries: Array<[string, number]> = [];
  const stars = sorted(activity?.stars);
  for (let index = 0; index < stars.length; index += 1) {
    const raw = stars[index];
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    readTimestamp(
      record.starredAt,
      eventKey(record.fullName, "__star", index),
      starEntries,
    );
  }

  // Notes
  const noteEntries: Array<[string, number]> = [];
  const notes = sorted(activity?.notes);
  for (let index = 0; index < notes.length; index += 1) {
    const raw = notes[index];
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const hasNoteFlag = record.hasNote === true;
    const noteText = typeof record.note === "string" ? record.note.trim() : "";
    if (!hasNoteFlag && noteText.length === 0) continue;
    const timestamp = record.writtenAt ?? record.updatedAt;
    readTimestamp(
      timestamp,
      eventKey(record.fullName, "__note", index),
      noteEntries,
    );
  }

  // Reading-queue reviews: completed entries only.
  const queueEntries: Array<[string, number]> = [];
  const queue = sorted(activity?.queue);
  for (let index = 0; index < queue.length; index += 1) {
    const raw = queue[index];
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const status = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";
    const timestamp =
      record.completedAt !== undefined && record.completedAt !== null
        ? record.completedAt
        : status === "done"
          ? record.updatedAt
          : null;
    if (timestamp === null || timestamp === undefined) continue;
    readTimestamp(timestamp, eventKey(record.fullName, "__queue", index), queueEntries);
  }

  const add = (entries: Map<string, number>, metric: CurationHabitMetric): number => {
    let count = 0;
    for (const ms of entries.values()) {
      const week = startOfUtcWeek(ms);
      let buckets = byWeek.get(week);
      if (!buckets) byWeek.set(week, (buckets = emptyBuckets()));
      buckets[metric] += 1;
      count += 1;
      if (earliestWeek === null || week < earliestWeek) earliestWeek = week;
    }
    return count;
  };

  const starCount = add(dedupe(starEntries), "newStars");
  const noteCount = add(dedupe(noteEntries), "notesWritten");
  const queueCount = add(dedupe(queueEntries), "queueReviews");

  return {
    byWeek,
    earliestWeek,
    totalEvents: starCount + noteCount + queueCount,
  };
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

function percentOf(current: number, target: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(target) || target <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((current / target) * 100)));
}

function completionOf(progress: MetricBuckets, targets: CurationHabitGoalTargets): number {
  let total = 0;
  let achieved = 0;
  for (const metric of CURATION_HABIT_METRICS) {
    const target = targets[metric];
    total += target;
    achieved += Math.min(progress[metric], target);
  }
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((achieved / total) * 100)));
}

function metGoals(progress: MetricBuckets, targets: CurationHabitGoalTargets): boolean {
  return CURATION_HABIT_METRICS.every((metric) => progress[metric] >= targets[metric]);
}

function progressFor(activity: NormalizedActivity, week: number): MetricBuckets {
  const found = activity.byWeek.get(week);
  return found ? { ...found } : emptyBuckets();
}

function buildMarkdown(report: Omit<CurationHabitReport, "markdown" | "summaryText">, copy: HabitCopy): string {
  const lines: string[] = [
    "# " + copy.title,
    "",
    copy.markdown.week(report.weekStart, report.weekEnd),
    copy.markdown.overall(report.completionPercent),
    copy.markdown.streaks(report.currentStreak, report.longestStreak),
    "",
    "## " + copy.markdown.goalsHeading,
  ];
  for (const metric of report.metrics) {
    lines.push(
      copy.markdown.goalLine(metric.label, metric.current, metric.target, metric.percent),
    );
  }
  lines.push("", "## " + copy.markdown.historyHeading);
  for (const bucket of report.history) {
    lines.push(
      copy.markdown.historyLine(
        bucket.weekStart,
        bucket.weekEnd,
        bucket.completionPercent,
        bucket.isCurrent,
      ),
    );
  }
  lines.push("", "## " + copy.markdown.suggestionsHeading);
  for (const suggestion of report.suggestions) {
    lines.push("- " + suggestion.text);
  }
  return lines.join("\n") + "\n";
}

function buildSummaryText(
  metrics: CurationHabitMetricProgress[],
  completionPercent: number,
  currentStreak: number,
  longestStreak: number,
  goalsMet: boolean,
  copy: HabitCopy,
): string {
  const details = metrics
    .map((metric) => copy.detail(metric.label, metric.current, metric.target))
    .join(copy.detailSeparator);
  return copy.summary(details, completionPercent, currentStreak, longestStreak, goalsMet);
}

/**
 * Computes the weekly habit report from library activity and goal targets.
 *
 * Never throws on malformed input: missing arrays, bad records, invalid dates and NaN
 * targets are ignored or fall back to defaults.
 */
export function computeCurationHabitGoals(
  activity: CurationHabitActivity | null | undefined,
  options: CurationHabitOptions = {},
): CurationHabitReport {
  const locale = resolveCurationHabitLocale(options?.locale);
  const copy = COPY[locale];
  const targets = normalizeCurationHabitTargets(options?.targets);
  const referenceMs = resolveReferenceMs(options?.referenceDate);
  const referenceIso = new Date(referenceMs).toISOString();
  const currentWeek = startOfUtcWeek(referenceMs);
  const normalized = normalizeActivity(activity, referenceMs);
  const current = progressFor(normalized, currentWeek);

  const metrics: CurationHabitMetricProgress[] = CURATION_HABIT_METRICS.map((metric) => {
    const target = targets[metric];
    const value = current[metric];
    return {
      metric,
      label: copy.metricLabels[metric],
      current: value,
      target,
      remaining: Math.max(0, target - value),
      percent: percentOf(value, target),
      met: value >= target,
    };
  });

  const completionPercent = completionOf(current, targets);
  const goalsMet = metGoals(current, targets);

  // Six-week history strip, oldest first, ending with the current week.
  const history: CurationHabitWeekBucket[] = [];
  for (let offset = CURATION_HABIT_HISTORY_WEEKS - 1; offset >= 0; offset -= 1) {
    const weekStartMs = currentWeek - offset * WEEK_MS;
    const progress = progressFor(normalized, weekStartMs);
    const percent = completionOf(progress, targets);
    history.push({
      weekStart: utcDateKey(weekStartMs),
      weekEnd: utcDateKey(weekStartMs + 6 * DAY_MS),
      isCurrent: offset === 0,
      progress,
      completionPercent: percent,
      met: metGoals(progress, targets),
    });
  }

  // Streaks. An unfinished current week does not break the streak from last week.
  const isMetWeek = (weekStartMs: number): boolean =>
    metGoals(progressFor(normalized, weekStartMs), targets);

  let currentStreak = 0;
  let cursor = isMetWeek(currentWeek) ? currentWeek : currentWeek - WEEK_MS;
  const streakFloor = currentWeek - (MAX_STREAK_LOOKBACK_WEEKS - 1) * WEEK_MS;
  while (cursor >= streakFloor && isMetWeek(cursor)) {
    currentStreak += 1;
    cursor -= WEEK_MS;
  }

  let longestStreak = 0;
  const earliestCandidate = normalized.earliestWeek ?? currentWeek;
  const longestStart = Math.max(
    Math.min(earliestCandidate, currentWeek),
    currentWeek - (MAX_STREAK_LOOKBACK_WEEKS - 1) * WEEK_MS,
  );
  let run = 0;
  for (let week = longestStart; week <= currentWeek; week += WEEK_MS) {
    if (isMetWeek(week)) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
  }

  // Biggest gap and practical suggestions.
  let biggestGap: CurationHabitMetric | null = null;
  let biggestRemaining = 0;
  for (const metric of metrics) {
    if (metric.remaining > biggestRemaining) {
      biggestRemaining = metric.remaining;
      biggestGap = metric.metric;
    }
  }

  let suggestions: CurationHabitSuggestion[];
  if (biggestGap) {
    const gapMetric = biggestGap;
    suggestions = copy.suggestion[gapMetric](biggestRemaining).map((text) => ({
      metric: gapMetric,
      remaining: biggestRemaining,
      text,
    }));
  } else {
    suggestions = copy.allMetSuggestions.map((text) => ({
      metric: null,
      remaining: 0,
      text,
    }));
  }

  const reportBase: Omit<CurationHabitReport, "markdown" | "summaryText"> = {
    locale,
    referenceDate: referenceIso,
    weekStart: utcDateKey(currentWeek),
    weekEnd: utcDateKey(currentWeek + 6 * DAY_MS),
    targets,
    metrics,
    current,
    completionPercent,
    goalsMet,
    currentStreak,
    longestStreak,
    history,
    biggestGap,
    suggestions,
    activityCount: normalized.totalEvents,
  };

  return {
    ...reportBase,
    summaryText: buildSummaryText(
      metrics,
      completionPercent,
      currentStreak,
      longestStreak,
      goalsMet,
      copy,
    ),
    markdown: buildMarkdown(reportBase, copy),
  };
}

/**
 * Formats a report as Markdown in the requested locale (defaults to the report locale).
 * Keeps only aggregate numbers and week dates; no repository names or note text appear.
 */
export function formatCurationHabitMarkdown(
  report: CurationHabitReport,
  locale?: string | null,
): string {
  const active = locale === undefined || locale === null ? report.locale : resolveCurationHabitLocale(locale);
  const copy = COPY[active];
  const metrics: CurationHabitMetricProgress[] = CURATION_HABIT_METRICS.map((metric) => {
    const target = report.targets[metric];
    const value = report.current[metric];
    return {
      metric,
      label: copy.metricLabels[metric],
      current: value,
      target,
      remaining: Math.max(0, target - value),
      percent: percentOf(value, target),
      met: value >= target,
    };
  });
  const base: Omit<CurationHabitReport, "markdown" | "summaryText"> = {
    ...report,
    locale: active,
    metrics,
    suggestions: localizedSuggestions(report, copy),
  };
  return buildMarkdown(base, copy);
}

function localizedSuggestions(
  report: CurationHabitReport,
  copy: HabitCopy,
): CurationHabitSuggestion[] {
  const gap = report.biggestGap;
  if (!gap) {
    return copy.allMetSuggestions.map((text) => ({ metric: null, remaining: 0, text }));
  }
  const remaining = Math.max(0, report.targets[gap] - report.current[gap]);
  return copy.suggestion[gap](remaining).map((text) => ({
    metric: gap,
    remaining,
    text,
  }));
}

/** Formats a report as a one-paragraph plain-text summary in the requested locale. */
export function formatCurationHabitSummary(
  report: CurationHabitReport,
  locale?: string | null,
): string {
  const active = locale === undefined || locale === null ? report.locale : resolveCurationHabitLocale(locale);
  const copy = COPY[active];
  const metrics = CURATION_HABIT_METRICS.map((metric) => {
    const target = report.targets[metric];
    const value = report.current[metric];
    return {
      metric,
      label: copy.metricLabels[metric],
      current: value,
      target,
      remaining: Math.max(0, target - value),
      percent: percentOf(value, target),
      met: value >= target,
    };
  });
  return buildSummaryText(
    metrics,
    completionOf(report.current, report.targets),
    report.currentStreak,
    report.longestStreak,
    metGoals(report.current, report.targets),
    copy,
  );
}
