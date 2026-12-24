/**
 * Weekly review planner: turns the starred library into a short, checkable plan for one week.
 *
 * The planner reads what Asterism already stores (star and keep dates, whether a note or a
 * decision exists, the reading queue, push dates, archive flags and known releases) and answers
 * one question: what deserves attention this week? Everything is pure and local:
 *
 * - The reference time is an input, so the same input always produces the same plan. Weeks are
 *   ISO 8601 weeks, Monday to Sunday in UTC, and never depend on the device timezone.
 * - Every section is capped, so a library of thousands of stars still gives a plan that fits in
 *   one sitting. What did not fit is counted, never hidden.
 * - A plan can be carried over. Actions planned earlier in the week keep their place, and an
 *   action whose cause is gone (the note was written, the project unstarred) counts as done
 *   instead of being replaced by the next one from the backlog. The checklist therefore ends.
 * - Projects with a spaced review follow its schedule. The waiting times of the reading queue only
 *   serve the projects, and the callers, without one.
 * - Unusable dates, NaN and malformed names degrade quietly, and records are keyed with Maps,
 *   so a repository called "__proto__" is a plain key.
 * - The Markdown summary holds counts, minutes and progress only. No repository name, note text,
 *   release tag or account name ever reaches it.
 */
import {
  parseCurationHabitTimestamp,
  resolveCurationHabitLocale,
  type CurationHabitLocale,
} from "./curationHabitGoals.ts";
import { isoDay } from "./isoTime.ts";
import { analyzeReleaseImpact } from "./releaseImpact.ts";
import {
  scoreRepoVitality,
  VITALITY_AT_RISK_SCORE,
  VITALITY_STALE_DAYS,
} from "./repoVitalityScore.ts";
import {
  buildSpacedReviewPlan,
  spacedReviewLabels,
  type SpacedReviewEntry,
  type SpacedReviewItemInput,
} from "./spacedReview.ts";
import { detectDeprecationSignal } from "./starHealth.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export const WEEKLY_REVIEW_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type WeeklyReviewLocale = CurationHabitLocale;

/**
 * The sections of a plan, in the order they are walked through. `review` needs spaced reviews in
 * the snapshot; `queue` is left out when they already cover the whole reading queue.
 */
export const WEEKLY_REVIEW_SECTIONS = ["review", "queue", "notes", "stale", "risk"] as const;
export type WeeklyReviewSectionId = (typeof WEEKLY_REVIEW_SECTIONS)[number];

export const WEEKLY_REVIEW_REASONS = [
  "review_due",
  "queue_reading",
  "queue_waiting",
  "missing_decision",
  "missing_note",
  "archived",
  "deprecated",
  "stale",
  "security_release",
  "breaking_release",
  "low_vitality",
] as const;
export type WeeklyReviewReason = (typeof WEEKLY_REVIEW_REASONS)[number];

/** A known release, at the shape the release radar already stores. */
export interface WeeklyReviewReleaseInput {
  tagName?: string | null;
  publishedAt?: string | null;
  name?: string | null;
  excerpt?: string | null;
  isPrerelease?: boolean;
  impact?: string | null;
  isMajorVersion?: boolean;
  hasBreakingChanges?: boolean;
}

/** One project of the library. Every field but the name may be missing. */
export interface WeeklyReviewProjectInput {
  fullName: string;
  starredAt?: string | null;
  keptAt?: string | null;
  /** Whether a note exists; its text is never needed. */
  hasNote?: boolean;
  /** Whether the reader already decided what to do with the project. */
  hasDecision?: boolean;
  /** `inbox`, `want-to-try`, `using` or `reference`. */
  usageStatus?: string | null;
  archived?: boolean;
  /** Missing or invalid when GitHub has not reported it; such a project raises no alert. */
  pushedAt?: string | null;
  createdAt?: string | null;
  description?: string | null;
  topics?: readonly string[] | null;
  license?: string | null;
  homepage?: string | null;
  stars?: number | null;
  forks?: number | null;
  openIssues?: number | null;
  releases?: readonly WeeklyReviewReleaseInput[] | null;
}

/** One reading-queue entry, at the shape the queue already stores. */
export interface WeeklyReviewQueueInput {
  fullName: string;
  /** `queued`, `reading` or `done`. */
  status?: string | null;
  addedAt?: string | null;
  updatedAt?: string | null;
  /** An explicit due date wins over the built-in waiting times. */
  dueAt?: string | null;
}

export interface WeeklyReviewSnapshot {
  projects?: readonly WeeklyReviewProjectInput[] | null;
  queue?: readonly WeeklyReviewQueueInput[] | null;
  /**
   * The projects that take part in spaced review, with what is stored about them. A project in
   * this list follows its schedule and not the waiting times of the reading queue. Without the
   * list the plan has no `review` section.
   */
  spacedReviews?: readonly SpacedReviewItemInput[] | null;
}

export interface WeeklyReviewOptions {
  /** The "now" of the plan. Defaults to the current time. */
  referenceDate?: Date | string | number | null;
  /** Minutes east of UTC. Decides on which day a spaced review is due; weeks stay in UTC. */
  utcOffsetMinutes?: number;
  /** `zh-TW`, `zh-CN`, `en`, `ja` or `ko`; anything else falls back to English. */
  locale?: string | null;
  /** Action ids planned earlier this week; they keep their place in the plan. */
  plannedActionIds?: readonly string[] | null;
  /** Focus list chosen earlier this week. */
  focusActionIds?: readonly string[] | null;
  /** Action ids finished in recent weeks; the same advice moves behind everything else. */
  recentlyDoneActionIds?: readonly string[] | null;
}

export interface WeeklyReviewWeek {
  /** ISO 8601 week such as `2026-W52`. */
  weekKey: string;
  /** Monday as `YYYY-MM-DD` (UTC). */
  weekStart: string;
  /** Sunday as `YYYY-MM-DD` (UTC). */
  weekEnd: string;
}

export interface WeeklyReviewAction {
  /** Stable id: the reason, the project and, for a release, its date. */
  id: string;
  section: WeeklyReviewSectionId;
  reason: WeeklyReviewReason;
  fullName: string;
  /** What to do, in the plan locale; never contains the project name. */
  title: string;
  /** Why it is in the plan, in the plan locale; empty when there is nothing to add. */
  detail: string;
  /** The release behind a release action, cleaned for display. */
  releaseTag: string | null;
  estimatedMinutes: number;
  /** 1..100; higher comes first. */
  priority: number;
  /** The cause is gone, so the action counts as done without a check mark. */
  resolved: boolean;
}

/** Spaced reviews by the day they are due, planned or not. */
export interface WeeklyReviewDueCounts {
  overdue: number;
  dueToday: number;
  laterThisWeek: number;
}

export interface WeeklyReviewSection {
  id: WeeklyReviewSectionId;
  title: string;
  description: string;
  actions: WeeklyReviewAction[];
  /** Everything that qualifies for the section and is still open, planned or not. */
  totalCandidates: number;
  /** Open candidates that did not fit into this week's plan. */
  leftOutCount: number;
  estimatedMinutes: number;
  /** Only in the `review` section. */
  dueCounts?: WeeklyReviewDueCounts;
}

export interface WeeklyReviewPlan extends WeeklyReviewWeek {
  locale: WeeklyReviewLocale;
  /** Reference time as an ISO timestamp. */
  referenceDate: string;
  /** True when there is no project, queue entry or spaced review to look at. */
  isEmpty: boolean;
  projectCount: number;
  sections: WeeklyReviewSection[];
  /** Every action once, section by section. */
  actions: WeeklyReviewAction[];
  /** The few actions to start with, most important first; at most one per project. */
  focus: WeeklyReviewAction[];
  estimatedMinutes: number;
}

export interface WeeklyReviewTally {
  total: number;
  done: number;
  /** 0..100; 0 when there is nothing to do. */
  percent: number;
  totalMinutes: number;
  remainingMinutes: number;
}

export interface WeeklyReviewProgress extends WeeklyReviewTally {
  focus: WeeklyReviewTally;
  sections: Record<WeeklyReviewSectionId, WeeklyReviewTally>;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
const WEEK_MS = DAY_MS * 7;

/** Open actions planned per section and week. */
export const WEEKLY_REVIEW_SECTION_LIMITS: Readonly<Record<WeeklyReviewSectionId, number>> = {
  review: 5,
  queue: 3,
  notes: 5,
  stale: 5,
  risk: 3,
};

/** How many actions the focus list holds. */
export const WEEKLY_REVIEW_FOCUS_LIMIT = 5;
/** Focus slots one section may take while other sections still have something to offer. */
const FOCUS_PER_SECTION = 2;

/** A project being read is due again after this many quiet days. */
export const WEEKLY_REVIEW_READING_DUE_DAYS = 3;
/** A queued project is due after waiting this many days. */
export const WEEKLY_REVIEW_QUEUED_DUE_DAYS = 7;
/** How long before the week a release may be published; the window holds still all week. */
export const WEEKLY_REVIEW_RELEASE_WINDOW_DAYS = 14;

const MAX_NAME_LENGTH = 140;
const MAX_TAG_LENGTH = 60;

const SECTION_OF: Record<WeeklyReviewReason, WeeklyReviewSectionId> = {
  review_due: "review",
  queue_reading: "queue",
  queue_waiting: "queue",
  missing_decision: "notes",
  missing_note: "notes",
  archived: "stale",
  deprecated: "stale",
  stale: "stale",
  security_release: "risk",
  breaking_release: "risk",
  low_vitality: "risk",
};

const MINUTES: Record<WeeklyReviewReason, number> = {
  review_due: 5,
  queue_reading: 20,
  queue_waiting: 15,
  missing_decision: 3,
  missing_note: 4,
  archived: 5,
  deprecated: 5,
  stale: 4,
  security_release: 15,
  breaking_release: 12,
  low_vitality: 6,
};

const BASE_PRIORITY: Record<WeeklyReviewReason, number> = {
  security_release: 88,
  review_due: 72,
  queue_reading: 70,
  breaking_release: 62,
  archived: 56,
  deprecated: 54,
  queue_waiting: 52,
  low_vitality: 42,
  stale: 38,
  missing_decision: 34,
  missing_note: 30,
};

/** Projects the reader works with, or plans to, matter more than the rest of the library. */
const USAGE_BONUS = new Map<string, number>([
  ["using", 12],
  ["want-to-try", 6],
]);
/** Starred this week: the reason for the star is still fresh. */
const FRESH_STAR_BONUS = 14;
/** Due later this week: it belongs in the plan, but behind what is already late. */
const NOT_YET_DUE_PENALTY = 20;
/** Keeps a review that is long overdue behind a security release. */
const MAX_REVIEW_OVERDUE_BONUS = 10;

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

interface WeeklyReviewCopy {
  title: string;
  sections: Record<WeeklyReviewSectionId, { title: string; description: string }>;
  actions: Record<WeeklyReviewReason, string>;
  details: {
    waiting: (days: number) => string;
    due: (date: string) => string;
    noDate: string;
    saved: (date: string) => string;
    quiet: (days: number) => string;
    released: (date: string) => string;
    vitality: (score: number) => string;
    resolved: string;
  };
  dueCounts: {
    overdue: (count: number) => string;
    dueToday: (count: number) => string;
    laterThisWeek: (count: number) => string;
    separator: string;
  };
  markdown: {
    week: (key: string, start: string, end: string) => string;
    progress: (done: number, total: number, percent: number) => string;
    time: (total: number, remaining: number) => string;
    focusHeading: string;
    sectionLine: (done: number, total: number, minutes: number) => string;
    leftOut: (count: number) => string;
    reasonLine: (label: string, done: number, total: number) => string;
    minutes: (count: number) => string;
    empty: string;
    allClear: string;
    privacy: string;
  };
}

const COPY: Record<WeeklyReviewLocale, WeeklyReviewCopy> = {
  "zh-TW": {
    title: "每週回顧計畫",
    sections: {
      review: {
        title: "到期的複習",
        description:
          "間隔複習排在本週結束前的專案。在研讀清單評分後，這裡就算完成。",
      },
      queue: { title: "到期的研讀項目", description: "本週結束前該回頭看的研讀清單項目。" },
      notes: { title: "補上筆記與決定", description: "還沒決定去留，或留下了卻沒寫原因的專案。" },
      stale: { title: "封存與停滯", description: "已封存、宣告停止維護，或超過一年沒有推送的專案。" },
      risk: { title: "維護與發布風險", description: "近兩週的安全性或重大更新，以及生命力偏低的專案。" },
    },
    actions: {
      review_due: "再看一眼，選出還記得多少",
      queue_reading: "接續讀完，或標記為完成",
      queue_waiting: "開始閱讀，或移出研讀清單",
      missing_decision: "決定保留或略過",
      missing_note: "寫一句留下它的理由",
      archived: "確認是否仍要保留這個已封存的專案",
      deprecated: "找替代方案，或記下仍要保留的原因",
      stale: "確認它是否還值得留在收藏",
      security_release: "查看安全性更新並安排升級",
      breaking_release: "先讀重大變更，再決定是否升級",
      low_vitality: "檢查維護狀況，想好備案",
    },
    details: {
      waiting: (days) => `已等候 ${days} 天`,
      due: (date) => `${date} 到期`,
      noDate: "加入日期不明",
      saved: (date) => `${date} 收藏`,
      quiet: (days) => `${days} 天沒有推送`,
      released: (date) => `${date} 發布`,
      vitality: (score) => `生命力 ${score} / 100`,
      resolved: "已不需處理",
    },
    dueCounts: {
      overdue: (count) => `${count} 個已逾期`,
      dueToday: (count) => `${count} 個今天到期`,
      laterThisWeek: (count) => `${count} 個本週稍後到期`,
      separator: "，",
    },
    markdown: {
      week: (key, start, end) => `週次：${key}（${start} 至 ${end}）`,
      progress: (done, total, percent) => `進度：${done} / ${total}（${percent}%）`,
      time: (total, remaining) => `預估時間：共 ${total} 分鐘，還剩 ${remaining} 分鐘`,
      focusHeading: "本週重點",
      sectionLine: (done, total, minutes) => `已完成 ${done} / ${total}，約 ${minutes} 分鐘`,
      leftOut: (count) => `另有 ${count} 項留待之後`,
      reasonLine: (label, done, total) => `${label}：${done} / ${total}`,
      minutes: (count) => `${count} 分鐘`,
      empty: "收藏庫還是空的，目前沒有可回顧的內容。",
      allClear: "這週沒有需要處理的項目。",
      privacy: "這份摘要不含專案名稱、筆記內容與帳號。",
    },
  },
  "zh-CN": {
    title: "每周回顾计划",
    sections: {
      review: {
        title: "到期的复习",
        description:
          "间隔复习排在本周结束前的项目。在研读清单评分后，这里就算完成。",
      },
      queue: { title: "到期的研读项目", description: "本周结束前该回头看的研读清单项目。" },
      notes: { title: "补上笔记与决定", description: "还没决定去留，或留下了却没写原因的项目。" },
      stale: { title: "归档与停滞", description: "已归档、宣布停止维护，或超过一年没有推送的项目。" },
      risk: { title: "维护与发布风险", description: "近两周的安全或重大更新，以及生命力偏低的项目。" },
    },
    actions: {
      review_due: "再看一眼，选出还记得多少",
      queue_reading: "接着读完，或标记为完成",
      queue_waiting: "开始阅读，或移出研读清单",
      missing_decision: "决定保留或略过",
      missing_note: "写一句留下它的理由",
      archived: "确认是否仍要保留这个已归档的项目",
      deprecated: "寻找替代方案，或记下仍要保留的原因",
      stale: "确认它是否还值得留在收藏",
      security_release: "查看安全更新并安排升级",
      breaking_release: "先读重大变更，再决定是否升级",
      low_vitality: "检查维护状况，想好备选方案",
    },
    details: {
      waiting: (days) => `已等候 ${days} 天`,
      due: (date) => `${date} 到期`,
      noDate: "加入日期不明",
      saved: (date) => `${date} 收藏`,
      quiet: (days) => `${days} 天没有推送`,
      released: (date) => `${date} 发布`,
      vitality: (score) => `生命力 ${score} / 100`,
      resolved: "已无需处理",
    },
    dueCounts: {
      overdue: (count) => `${count} 个已逾期`,
      dueToday: (count) => `${count} 个今天到期`,
      laterThisWeek: (count) => `${count} 个本周稍后到期`,
      separator: "，",
    },
    markdown: {
      week: (key, start, end) => `周次：${key}（${start} 至 ${end}）`,
      progress: (done, total, percent) => `进度：${done} / ${total}（${percent}%）`,
      time: (total, remaining) => `预计时间：共 ${total} 分钟，还剩 ${remaining} 分钟`,
      focusHeading: "本周重点",
      sectionLine: (done, total, minutes) => `已完成 ${done} / ${total}，约 ${minutes} 分钟`,
      leftOut: (count) => `另有 ${count} 项留待之后`,
      reasonLine: (label, done, total) => `${label}：${done} / ${total}`,
      minutes: (count) => `${count} 分钟`,
      empty: "收藏库还是空的，目前没有可回顾的内容。",
      allClear: "这周没有需要处理的项目。",
      privacy: "这份摘要不含项目名称、笔记内容与账号。",
    },
  },
  en: {
    title: "Weekly review plan",
    sections: {
      review: {
        title: "Reviews due",
        description:
          "Spaced reviews that come up before the week ends. Grading one in the reading queue completes it here.",
      },
      queue: {
        title: "Reading due",
        description: "Reading-queue projects to return to before the week ends.",
      },
      notes: {
        title: "Notes and decisions",
        description: "Projects without a decision, or kept without a word on why.",
      },
      stale: {
        title: "Archived and stale",
        description: "Projects that are archived, deprecated or without a push for over a year.",
      },
      risk: {
        title: "Maintenance and releases",
        description:
          "Security and breaking releases from the last two weeks, and projects with low vitality.",
      },
    },
    actions: {
      review_due: "Look at it again and grade how well you remember it",
      queue_reading: "Finish reading it, or mark it done",
      queue_waiting: "Start reading it, or drop it from the queue",
      missing_decision: "Decide whether to keep or skip it",
      missing_note: "Write one line on why you kept it",
      archived: "Check whether this archived project should stay",
      deprecated: "Find a replacement, or note why it stays",
      stale: "Check whether it still earns its place",
      security_release: "Read the security release and plan the upgrade",
      breaking_release: "Read the breaking changes before upgrading",
      low_vitality: "Check how it is maintained and plan a fallback",
    },
    details: {
      waiting: (days) => `Waiting for ${days} ${days === 1 ? "day" : "days"}`,
      due: (date) => `Due ${date}`,
      noDate: "Date added unknown",
      saved: (date) => `Saved ${date}`,
      quiet: (days) => `No push for ${days} days`,
      released: (date) => `Released ${date}`,
      vitality: (score) => `Vitality ${score} / 100`,
      resolved: "No longer needs attention",
    },
    dueCounts: {
      overdue: (count) => `${count} overdue`,
      dueToday: (count) => `${count} due today`,
      laterThisWeek: (count) => `${count} due later this week`,
      separator: ", ",
    },
    markdown: {
      week: (key, start, end) => `Week: ${key} (${start} to ${end})`,
      progress: (done, total, percent) => `Progress: ${done} / ${total} (${percent}%)`,
      time: (total, remaining) => `Estimated time: ${total} min in total, ${remaining} min left`,
      focusHeading: "Focus this week",
      sectionLine: (done, total, minutes) => `${done} / ${total} done, about ${minutes} min`,
      leftOut: (count) => `${count} more left for later`,
      reasonLine: (label, done, total) => `${label}: ${done} / ${total}`,
      minutes: (count) => `${count} min`,
      empty: "The library is still empty, so there is nothing to review yet.",
      allClear: "Nothing needs attention this week.",
      privacy: "This summary leaves out project names, note text and account names.",
    },
  },
  ja: {
    title: "週次レビュー計画",
    sections: {
      review: {
        title: "期限の来た復習",
        description:
          "今週中に期限が来る間隔復習です。読書キューで評価すると、ここでも完了になります。",
      },
      queue: { title: "期限の来た読書", description: "今週中に見直したい読書キューのプロジェクト。" },
      notes: {
        title: "メモと判断の補完",
        description: "残すかどうか未決定、または残した理由が書かれていないプロジェクト。",
      },
      stale: {
        title: "アーカイブと停滞",
        description: "アーカイブ済み、保守終了、または 1 年以上プッシュのないプロジェクト。",
      },
      risk: {
        title: "保守とリリースのリスク",
        description: "直近 2 週間のセキュリティ更新や破壊的変更と、生命力の低いプロジェクト。",
      },
    },
    actions: {
      review_due: "もう一度見て、どれくらい覚えているかを選ぶ",
      queue_reading: "続きを読み終えるか、完了にする",
      queue_waiting: "読み始めるか、キューから外す",
      missing_decision: "残すか見送るかを決める",
      missing_note: "残した理由を一行書く",
      archived: "アーカイブ済みでも残すか確認する",
      deprecated: "代替を探すか、残す理由をメモする",
      stale: "まだ残す価値があるか確認する",
      security_release: "セキュリティ更新を読み、更新を計画する",
      breaking_release: "更新前に破壊的変更を確認する",
      low_vitality: "保守状況を確認し、代替案を考える",
    },
    details: {
      waiting: (days) => `${days} 日待機中`,
      due: (date) => `期限 ${date}`,
      noDate: "追加日不明",
      saved: (date) => `${date} に保存`,
      quiet: (days) => `${days} 日間プッシュなし`,
      released: (date) => `${date} リリース`,
      vitality: (score) => `生命力 ${score} / 100`,
      resolved: "対応は不要になりました",
    },
    dueCounts: {
      overdue: (count) => `期限切れ ${count} 件`,
      dueToday: (count) => `今日が期限 ${count} 件`,
      laterThisWeek: (count) => `今週これから ${count} 件`,
      separator: "、",
    },
    markdown: {
      week: (key, start, end) => `週：${key}（${start} 〜 ${end}）`,
      progress: (done, total, percent) => `進捗：${done} / ${total}（${percent}%）`,
      time: (total, remaining) => `目安時間：合計 ${total} 分、残り ${remaining} 分`,
      focusHeading: "今週の重点",
      sectionLine: (done, total, minutes) => `${done} / ${total} 完了、約 ${minutes} 分`,
      leftOut: (count) => `ほか ${count} 件は後日`,
      reasonLine: (label, done, total) => `${label}：${done} / ${total}`,
      minutes: (count) => `${count} 分`,
      empty: "ライブラリはまだ空で、見直すものがありません。",
      allClear: "今週対応が必要なものはありません。",
      privacy: "この要約にプロジェクト名、メモの内容、アカウント名は含まれません。",
    },
  },
  ko: {
    title: "주간 리뷰 계획",
    sections: {
      review: {
        title: "기한이 된 복습",
        description:
          "이번 주 안에 돌아오는 간격 복습입니다. 독서 큐에서 평가하면 여기서도 완료됩니다.",
      },
      queue: { title: "기한이 된 읽기", description: "이번 주 안에 다시 볼 독서 큐 프로젝트입니다." },
      notes: {
        title: "메모와 결정 채우기",
        description: "아직 결정하지 않았거나, 남긴 이유를 적지 않은 프로젝트입니다.",
      },
      stale: {
        title: "보관 및 정체",
        description: "보관되었거나 유지보수가 끝났거나 1년 넘게 푸시가 없는 프로젝트입니다.",
      },
      risk: {
        title: "유지보수와 릴리스 위험",
        description: "최근 2주의 보안 및 주요 변경 릴리스와 생명력이 낮은 프로젝트입니다.",
      },
    },
    actions: {
      review_due: "다시 살펴보고 얼마나 기억나는지 고르기",
      queue_reading: "마저 읽거나 완료로 표시하기",
      queue_waiting: "읽기 시작하거나 큐에서 빼기",
      missing_decision: "유지할지 건너뛸지 결정하기",
      missing_note: "남긴 이유를 한 줄로 적기",
      archived: "보관된 프로젝트를 계속 둘지 확인하기",
      deprecated: "대안을 찾거나 남기는 이유 적기",
      stale: "아직 남겨 둘 가치가 있는지 확인하기",
      security_release: "보안 릴리스를 읽고 업그레이드 계획하기",
      breaking_release: "업그레이드 전에 주요 변경 사항 읽기",
      low_vitality: "유지보수 상태를 확인하고 대안 마련하기",
    },
    details: {
      waiting: (days) => `${days}일째 대기 중`,
      due: (date) => `${date} 기한`,
      noDate: "추가한 날짜 알 수 없음",
      saved: (date) => `${date} 저장`,
      quiet: (days) => `${days}일 동안 푸시 없음`,
      released: (date) => `${date} 릴리스`,
      vitality: (score) => `생명력 ${score} / 100`,
      resolved: "더 이상 처리할 필요 없음",
    },
    dueCounts: {
      overdue: (count) => `기한 지남 ${count}개`,
      dueToday: (count) => `오늘 복습 ${count}개`,
      laterThisWeek: (count) => `이번 주 남은 복습 ${count}개`,
      separator: ", ",
    },
    markdown: {
      week: (key, start, end) => `주간: ${key} (${start} ~ ${end})`,
      progress: (done, total, percent) => `진행: ${done} / ${total} (${percent}%)`,
      time: (total, remaining) => `예상 시간: 총 ${total}분, ${remaining}분 남음`,
      focusHeading: "이번 주 핵심",
      sectionLine: (done, total, minutes) => `${done} / ${total} 완료, 약 ${minutes}분`,
      leftOut: (count) => `${count}개는 다음으로 미룸`,
      reasonLine: (label, done, total) => `${label}: ${done} / ${total}`,
      minutes: (count) => `${count}분`,
      empty: "라이브러리가 아직 비어 있어 리뷰할 내용이 없습니다.",
      allClear: "이번 주에 처리할 항목이 없습니다.",
      privacy: "이 요약에는 프로젝트 이름, 메모 내용, 계정 이름이 포함되지 않습니다.",
    },
  },
};

/** Maps any locale string to a shipped one; anything unknown becomes English. */
export function resolveWeeklyReviewLocale(locale?: string | null): WeeklyReviewLocale {
  return resolveCurationHabitLocale(locale);
}

/* ------------------------------------------------------------------ *
 * Dates and weeks
 * ------------------------------------------------------------------ */

/** Milliseconds of a usable date. The epoch marks a lost date in stored data. */
function timeOf(value: unknown): number | null {
  const ms = parseCurationHabitTimestamp(value);
  return ms !== null && ms > 0 ? ms : null;
}

/** The furthest instant whose whole week still is a valid `Date`. */
const MAX_REFERENCE_MS = Date.UTC(9999, 11, 1);

function resolveReferenceMs(value: WeeklyReviewOptions["referenceDate"]): number {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? parseCurationHabitTimestamp(value)
        : value;
  return typeof ms === "number" && ms >= 0 && ms <= MAX_REFERENCE_MS ? ms : Date.now();
}

const dateKey = (ms: number): string => isoDay(Math.floor(ms / DAY_MS));

function startOfWeek(ms: number): number {
  const day = Math.floor(ms / DAY_MS);
  // 1970-01-01 was a Thursday, three days after a Monday.
  return (day - ((day + 3) % 7)) * DAY_MS;
}

/** The ISO 8601 week of a moment, in UTC. The week belongs to the year of its Thursday. */
export function getWeeklyReviewWeek(
  referenceDate?: WeeklyReviewOptions["referenceDate"],
): WeeklyReviewWeek {
  const start = startOfWeek(resolveReferenceMs(referenceDate));
  const thursday = start + 3 * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / WEEK_MS) + 1;
  return {
    weekKey: `${year}-W${String(week).padStart(2, "0")}`,
    weekStart: dateKey(start),
    weekEnd: dateKey(start + 6 * DAY_MS),
  };
}

/** Whole days from `ms` to `now`; a date in the future counts as today. */
const daysSince = (ms: number, now: number): number => Math.max(0, Math.floor((now - ms) / DAY_MS));

/* ------------------------------------------------------------------ *
 * Names and ids
 * ------------------------------------------------------------------ */

const FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
const ACTION_ID = /^([a-z_]+):([^\s:@]+)(?:@(\d{4}-\d{2}-\d{2}))?$/;

function cleanFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name.length <= MAX_NAME_LENGTH && FULL_NAME.test(name) ? name : null;
}

function cleanTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // Control, bidirectional and zero-width characters could disguise what a tag says.
  const tag = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "")
    .trim();
  return tag ? Array.from(tag).slice(0, MAX_TAG_LENGTH).join("") : null;
}

interface ParsedActionId {
  reason: WeeklyReviewReason;
  /** Lowercased `owner/repo`. */
  key: string;
  date: string | null;
}

/** Reads an action id back, or returns null for anything the planner would not have written. */
export function parseWeeklyReviewActionId(id: unknown): ParsedActionId | null {
  if (typeof id !== "string" || id.length > MAX_NAME_LENGTH + 40) return null;
  const match = ACTION_ID.exec(id);
  if (!match) return null;
  const [, reason, key, date] = match;
  if (!(WEEKLY_REVIEW_REASONS as readonly string[]).includes(reason)) return null;
  if (!cleanFullName(key) || key !== key.toLowerCase()) return null;
  return { reason: reason as WeeklyReviewReason, key, date: date ?? null };
}

/* ------------------------------------------------------------------ *
 * Candidates
 * ------------------------------------------------------------------ */

interface Project {
  key: string;
  fullName: string;
  savedMs: number | null;
  hasNote: boolean;
  hasDecision: boolean;
  raw: WeeklyReviewProjectInput;
}

interface Candidate {
  id: string;
  reason: WeeklyReviewReason;
  key: string;
  fullName: string;
  detail: string;
  releaseTag: string | null;
  priority: number;
  /** Decides between equal priorities; higher comes first. */
  weight: number;
}

const listOf = <T>(value: readonly T[] | null | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];

const isRecord = (value: unknown): value is object => typeof value === "object" && value !== null;

/** Unique projects. A duplicate adds what it knows about notes, decisions and dates. */
function readProjects(input: WeeklyReviewSnapshot["projects"]): Map<string, Project> {
  const projects = new Map<string, Project>();
  for (const raw of listOf(input)) {
    if (!isRecord(raw)) continue;
    const fullName = cleanFullName(raw.fullName);
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    const starred = timeOf(raw.starredAt);
    const kept = timeOf(raw.keptAt);
    const savedMs = starred === null && kept === null ? null : Math.max(starred ?? 0, kept ?? 0);
    const known = projects.get(key);
    if (known) {
      known.hasNote ||= raw.hasNote === true;
      known.hasDecision ||= raw.hasDecision === true;
      if (savedMs !== null) known.savedMs = Math.max(known.savedMs ?? 0, savedMs);
      continue;
    }
    projects.set(key, {
      key,
      fullName,
      savedMs,
      hasNote: raw.hasNote === true,
      hasDecision: raw.hasDecision === true,
      raw,
    });
  }
  return projects;
}

const clampPriority = (value: number): number => Math.min(100, Math.max(1, Math.round(value)));

const usageBonus = (project: Project | undefined): number =>
  USAGE_BONUS.get(project?.raw.usageStatus ?? "") ?? 0;

function makeCandidate(
  reason: WeeklyReviewReason,
  project: Pick<Project, "key" | "fullName">,
  rest: { detail: string; bonus: number; weight: number; date?: string; releaseTag?: string | null },
): Candidate {
  return {
    id: `${reason}:${project.key}${rest.date ? `@${rest.date}` : ""}`,
    reason,
    key: project.key,
    fullName: project.fullName,
    detail: rest.detail,
    releaseTag: rest.releaseTag ?? null,
    priority: clampPriority(BASE_PRIORITY[reason] + rest.bonus),
    weight: rest.weight,
  };
}

interface ReviewReading {
  candidates: Candidate[];
  counts: WeeklyReviewDueCounts;
  /** Every project with a schedule, due or not. */
  scheduled: Set<string>;
}

/**
 * Spaced reviews that are due by the end of the week. The engine in spacedReview.ts reads the
 * records and decides on the days, so the plan never disagrees with the reading queue.
 */
function reviewCandidates(
  input: readonly SpacedReviewItemInput[],
  projects: ReadonlyMap<string, Project>,
  nowMs: number,
  week: WeeklyReviewWeek,
  { locale, utcOffsetMinutes }: { locale: WeeklyReviewLocale; utcOffsetMinutes?: number },
): ReviewReading {
  const labels = spacedReviewLabels(locale);
  const items = input.filter((item) => isRecord(item) && cleanFullName(item.fullName) !== null);
  const plan = buildSpacedReviewPlan(items, { referenceDate: new Date(nowMs), utcOffsetMinutes });
  const later = plan.upcoming.filter(
    // Graded this week: the work is done, even if a short interval ends before Sunday.
    ({ dueOn, lastReviewedOn }) =>
      dueOn <= week.weekEnd && (lastReviewedOn === null || lastReviewedOn < week.weekStart),
  );

  const toCandidate = (entry: SpacedReviewEntry, index: number): Candidate => {
    const key = entry.fullName.toLowerCase();
    const project = projects.get(key);
    const due =
      entry.bucket === "overdue"
        ? labels.overdueBy(-entry.daysUntilDue)
        : entry.bucket === "dueToday"
          ? labels.buckets.dueToday
          : labels.dueOn(entry.dueOn);
    const last = entry.lastReviewedOn ? labels.lastReviewed(entry.lastReviewedOn) : labels.neverReviewed;
    return makeCandidate("review_due", { key, fullName: project?.fullName ?? entry.fullName }, {
      detail: `${due} · ${last}`,
      bonus:
        usageBonus(project) +
        (entry.bucket === "upcoming"
          ? -NOT_YET_DUE_PENALTY
          : Math.min(MAX_REVIEW_OVERDUE_BONUS, -entry.daysUntilDue / 3)),
      // The engine sorts by day, memory and notes; equal priorities keep that order.
      weight: -index,
    });
  };
  return {
    candidates: [...plan.overdue, ...plan.dueToday, ...later].map(toCandidate),
    counts: {
      overdue: plan.overdue.length,
      dueToday: plan.dueToday.length,
      laterThisWeek: later.length,
    },
    scheduled: new Set(
      [...plan.overdue, ...plan.dueToday, ...plan.upcoming].map((entry) => entry.fullName.toLowerCase()),
    ),
  };
}

function queueCandidates(
  input: WeeklyReviewSnapshot["queue"],
  scheduled: ReadonlySet<string> | undefined,
  projects: ReadonlyMap<string, Project>,
  nowMs: number,
  weekEndMs: number,
  copy: WeeklyReviewCopy,
): { candidates: Candidate[]; entryCount: number } {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const entry of listOf(input)) {
    if (!isRecord(entry)) continue;
    const fullName = cleanFullName(entry.fullName);
    if (!fullName || seen.has(fullName.toLowerCase())) continue;
    const key = fullName.toLowerCase();
    seen.add(key);
    if (entry.status === "done" || scheduled?.has(key)) continue;

    const reading = entry.status === "reading";
    const added = timeOf(entry.addedAt);
    const since = reading ? (timeOf(entry.updatedAt) ?? added) : (added ?? timeOf(entry.updatedAt));
    const explicitDue = timeOf(entry.dueAt);
    const waitDays = reading ? WEEKLY_REVIEW_READING_DUE_DAYS : WEEKLY_REVIEW_QUEUED_DUE_DAYS;
    const due = explicitDue ?? (since === null ? null : since + waitDays * DAY_MS);
    // An entry that lost its dates is shown: nobody can tell that it may still wait.
    if (due !== null && due >= weekEndMs) continue;

    const overdueDays = due === null ? 0 : daysSince(due, nowMs);
    const project = projects.get(key);
    candidates.push(
      makeCandidate(reading ? "queue_reading" : "queue_waiting", { key, fullName: project?.fullName ?? fullName }, {
        detail:
          explicitDue !== null
            ? copy.details.due(dateKey(explicitDue))
            : since === null
              ? copy.details.noDate
              : copy.details.waiting(daysSince(since, nowMs)),
        bonus:
          usageBonus(project) +
          (due !== null && due > nowMs ? -NOT_YET_DUE_PENALTY : Math.min(10, overdueDays / 3)),
        weight: overdueDays,
      }),
    );
  }
  return { candidates, entryCount: seen.size };
}

/** Words worth a full look at the release notes; most releases have none of them. */
const SECURITY_HINT = /cve-|ghsa-|secur|vulnerab|exploit|漏洞|安全|脆弱|セキュリティ|보안|취약/i;

/** The most important recent release: security first, then breaking, then the newest one. */
function releaseCandidate(
  project: Project,
  nowMs: number,
  weekStartMs: number,
  copy: WeeklyReviewCopy,
): Candidate | null {
  const oldestMs = weekStartMs - WEEKLY_REVIEW_RELEASE_WINDOW_DAYS * DAY_MS;
  let best: { ms: number; security: boolean; tag: string | null } | null = null;
  for (const release of listOf(project.raw.releases)) {
    if (!isRecord(release) || release.isPrerelease === true) continue;
    const ms = timeOf(release.publishedAt);
    if (ms === null || ms < oldestMs || ms > nowMs + DAY_MS) continue;
    const text = `${release.name ?? ""}\n${release.excerpt ?? ""}`;
    const security =
      SECURITY_HINT.test(text) &&
      analyzeReleaseImpact({
        repoFullName: project.fullName,
        tagName: release.tagName ?? "",
        title: release.name,
        body: release.excerpt,
      }).impactLevel === "critical_security";
    const breaking =
      release.impact === "major" ||
      release.isMajorVersion === true ||
      release.hasBreakingChanges === true;
    if (!security && !breaking) continue;
    const better = !best || (security === best.security ? ms > best.ms : security);
    if (better) best = { ms, security, tag: cleanTag(release.tagName) };
  }
  if (!best) return null;
  const date = dateKey(best.ms);
  return makeCandidate(best.security ? "security_release" : "breaking_release", project, {
    detail: copy.details.released(date),
    bonus: usageBonus(project),
    weight: best.ms / DAY_MS,
    date,
    releaseTag: best.tag,
  });
}

/** Archived, deprecated or silent for too long; null when the project looks alive. */
function staleCandidate(
  project: Project,
  pushedMs: number | null,
  nowMs: number,
  copy: WeeklyReviewCopy,
): Candidate | null {
  const { raw } = project;
  const quietDays = pushedMs === null ? null : daysSince(pushedMs, nowMs);
  const reason: WeeklyReviewReason | null =
    raw.archived === true
      ? "archived"
      : detectDeprecationSignal({
            description: raw.description ?? "",
            topics: Array.isArray(raw.topics) ? [...raw.topics] : [],
            archived: false,
          }).deprecated
        ? "deprecated"
        : quietDays !== null && quietDays >= VITALITY_STALE_DAYS
          ? "stale"
          : null;
  if (!reason) return null;
  return makeCandidate(reason, project, {
    detail: quietDays === null ? "" : copy.details.quiet(quietDays),
    bonus: usageBonus(project),
    weight: quietDays ?? 0,
  });
}

function vitalityCandidate(project: Project, nowMs: number, copy: WeeklyReviewCopy): Candidate | null {
  const { raw } = project;
  const { score } = scoreRepoVitality(
    {
      fullName: project.fullName,
      stars: raw.stars,
      forks: raw.forks,
      openIssues: raw.openIssues,
      pushedAt: raw.pushedAt,
      createdAt: raw.createdAt,
      licenseSpdx: raw.license,
      description: raw.description,
      homepage: raw.homepage ?? undefined,
      topics: Array.isArray(raw.topics) ? raw.topics : [],
    },
    { now: new Date(nowMs) },
  );
  if (score >= VITALITY_AT_RISK_SCORE) return null;
  return makeCandidate("low_vitality", project, {
    detail: copy.details.vitality(score),
    bonus: usageBonus(project) + (VITALITY_AT_RISK_SCORE - score) / 5,
    weight: VITALITY_AT_RISK_SCORE - score,
  });
}

function notesCandidate(project: Project, weekStartMs: number, copy: WeeklyReviewCopy): Candidate | null {
  const staged = Boolean(project.raw.usageStatus) && project.raw.usageStatus !== "inbox";
  const decided = project.hasDecision || staged;
  if (decided && project.hasNote) return null;
  const fresh = project.savedMs !== null && project.savedMs >= weekStartMs;
  return makeCandidate(decided ? "missing_note" : "missing_decision", project, {
    detail: project.savedMs === null ? "" : copy.details.saved(dateKey(project.savedMs)),
    bonus: usageBonus(project) + (fresh ? FRESH_STAR_BONUS : 0),
    weight: (project.savedMs ?? 0) / DAY_MS,
  });
}

/* ------------------------------------------------------------------ *
 * Plan
 * ------------------------------------------------------------------ */

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function toAction(candidate: Candidate, copy: WeeklyReviewCopy): WeeklyReviewAction {
  return {
    id: candidate.id,
    section: SECTION_OF[candidate.reason],
    reason: candidate.reason,
    fullName: candidate.fullName,
    title: copy.actions[candidate.reason],
    detail: candidate.detail,
    releaseTag: candidate.releaseTag,
    estimatedMinutes: MINUTES[candidate.reason],
    priority: candidate.priority,
    resolved: false,
  };
}

/** A planned action whose cause is gone. */
function resolvedAction(
  id: string,
  { reason, key }: ParsedActionId,
  fullName: string,
  copy: WeeklyReviewCopy,
): WeeklyReviewAction {
  return {
    ...toAction(
      { id, reason, key, fullName, detail: copy.details.resolved, releaseTag: null, priority: 1, weight: 0 },
      copy,
    ),
    resolved: true,
  };
}

/**
 * Builds the plan of one week.
 *
 * Without `plannedActionIds` this is a fresh plan. With them, planned actions stay, and only the
 * free places of a section are filled. A security release is always added, even to a full section.
 */
export function buildWeeklyReviewPlan(
  snapshot?: WeeklyReviewSnapshot | null,
  options: WeeklyReviewOptions = {},
): WeeklyReviewPlan {
  const locale = resolveWeeklyReviewLocale(options.locale);
  const copy = COPY[locale];
  const nowMs = resolveReferenceMs(options.referenceDate);
  const week = getWeeklyReviewWeek(nowMs);
  const weekStartMs = startOfWeek(nowMs);

  const projects = readProjects(snapshot?.projects);
  const reviews = Array.isArray(snapshot?.spacedReviews)
    ? reviewCandidates(snapshot.spacedReviews, projects, nowMs, week, {
        locale,
        utcOffsetMinutes: options.utcOffsetMinutes,
      })
    : null;
  const queue = queueCandidates(
    snapshot?.queue,
    reviews?.scheduled,
    projects,
    nowMs,
    weekStartMs + WEEK_MS,
    copy,
  );
  const isEmpty = projects.size === 0 && queue.entryCount === 0 && !reviews?.scheduled.size;

  const bySection: Record<WeeklyReviewSectionId, Candidate[]> = {
    review: reviews?.candidates ?? [],
    queue: queue.candidates,
    notes: [],
    stale: [],
    risk: [],
  };
  for (const project of projects.values()) {
    const release = releaseCandidate(project, nowMs, weekStartMs, copy);
    if (release) bySection.risk.push(release);

    const pushedMs = timeOf(project.raw.pushedAt);
    const stale = staleCandidate(project, pushedMs, nowMs, copy);
    if (stale) {
      // Whether to keep it at all is the question now, so nothing else is asked about it.
      bySection.stale.push(stale);
      continue;
    }
    // Without a push date nothing is known about the maintenance.
    if (!release && pushedMs !== null) {
      const weak = vitalityCandidate(project, nowMs, copy);
      if (weak) bySection.risk.push(weak);
    }
    const note = notesCandidate(project, weekStartMs, copy);
    if (note) bySection.notes.push(note);
  }

  const recentlyDone = new Set(
    // A review that is due again is not the same advice twice: its schedule asked for it.
    listOf(options.recentlyDoneActionIds).filter(
      (id) => parseWeeklyReviewActionId(id)?.reason !== "review_due",
    ),
  );
  const planned: Record<WeeklyReviewSectionId, Array<[string, ParsedActionId]>> = {
    review: [],
    queue: [],
    notes: [],
    stale: [],
    risk: [],
  };
  if (!isEmpty) {
    for (const id of new Set(listOf(options.plannedActionIds))) {
      const parsed = parseWeeklyReviewActionId(id);
      if (!parsed) continue;
      const sectionId = SECTION_OF[parsed.reason];
      // Planned from the queue before the project had a schedule: its review stands for it now.
      if (sectionId === "queue" && reviews?.scheduled.has(parsed.key)) continue;
      planned[sectionId].push([id, parsed]);
    }
  }
  const shown = WEEKLY_REVIEW_SECTIONS.filter((id) => {
    if (id === "review") return reviews !== null;
    // Next to spaced reviews the queue only matters for projects without a schedule.
    if (id === "queue") return !reviews || bySection.queue.length > 0 || planned.queue.length > 0;
    return true;
  });

  const sections = shown.map((id): WeeklyReviewSection => {
    const limit = WEEKLY_REVIEW_SECTION_LIMITS[id];
    const candidates = bySection[id].sort(
      (a, b) =>
        Number(recentlyDone.has(a.id)) - Number(recentlyDone.has(b.id)) ||
        b.priority - a.priority ||
        b.weight - a.weight ||
        compareText(a.key, b.key),
    );
    const open = new Map(candidates.map((candidate) => [candidate.id, candidate]));
    // Urgent additions may take a section to twice its size, and never further.
    const actions = planned[id].slice(0, limit * 2).flatMap(([actionId, parsed]) => {
      const candidate = open.get(actionId);
      if (candidate) return toAction(candidate, copy);
      // A newer release of the project takes the place of the planned one.
      if (parsed.date && candidates.some((other) => other.key === parsed.key)) return [];
      return resolvedAction(actionId, parsed, projects.get(parsed.key)?.fullName ?? parsed.key, copy);
    });
    const taken = new Set(actions.map((action) => action.id));
    for (const candidate of candidates) {
      if (taken.has(candidate.id)) continue;
      const urgent = candidate.reason === "security_release" && !recentlyDone.has(candidate.id);
      if (actions.length < (urgent ? limit * 2 : limit)) actions.push(toAction(candidate, copy));
    }
    return {
      id,
      ...copy.sections[id],
      actions,
      totalCandidates: candidates.length,
      leftOutCount: candidates.length - actions.filter((action) => !action.resolved).length,
      estimatedMinutes: actions.reduce((sum, action) => sum + action.estimatedMinutes, 0),
      ...(id === "review" && reviews ? { dueCounts: reviews.counts } : {}),
    };
  });

  const actions = sections.flatMap((section) => section.actions);
  return {
    ...week,
    locale,
    referenceDate: new Date(nowMs).toISOString(),
    isEmpty,
    projectCount: projects.size,
    sections,
    actions,
    focus: pickFocus(actions, listOf(options.focusActionIds), recentlyDone),
    estimatedMinutes: actions.reduce((sum, action) => sum + action.estimatedMinutes, 0),
  };
}

function pickFocus(
  actions: readonly WeeklyReviewAction[],
  chosenEarlier: readonly string[],
  recentlyDone: ReadonlySet<string>,
): WeeklyReviewAction[] {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const focus: WeeklyReviewAction[] = [];
  const names = new Set<string>();
  const perSection = new Map<WeeklyReviewSectionId, number>();
  const add = (action: WeeklyReviewAction, sectionCap: number): void => {
    const key = action.fullName.toLowerCase();
    const used = perSection.get(action.section) ?? 0;
    if (focus.length >= WEEKLY_REVIEW_FOCUS_LIMIT || names.has(key) || used >= sectionCap) return;
    focus.push(action);
    names.add(key);
    perSection.set(action.section, used + 1);
  };

  for (const id of chosenEarlier) {
    const action = byId.get(id);
    if (action) add(action, Infinity);
  }
  const ranked = actions
    .filter((action) => !action.resolved)
    .sort(
      (a, b) =>
        Number(recentlyDone.has(a.id)) - Number(recentlyDone.has(b.id)) || b.priority - a.priority,
    );
  // First a mix of sections, then whatever is left by priority.
  for (const action of ranked) add(action, FOCUS_PER_SECTION);
  for (const action of ranked) add(action, Infinity);
  // The order chosen earlier in the week stays; a new list starts with the most important one.
  return chosenEarlier.length > 0 ? focus : focus.sort((a, b) => b.priority - a.priority);
}

/* ------------------------------------------------------------------ *
 * Progress
 * ------------------------------------------------------------------ */

function tally(actions: readonly WeeklyReviewAction[], done: ReadonlySet<string>): WeeklyReviewTally {
  let count = 0;
  let totalMinutes = 0;
  let remainingMinutes = 0;
  for (const action of actions) {
    totalMinutes += action.estimatedMinutes;
    if (action.resolved || done.has(action.id)) count += 1;
    else remainingMinutes += action.estimatedMinutes;
  }
  const total = actions.length;
  return {
    total,
    done: count,
    // Rounded down, so that 100% always means finished.
    percent: total === 0 ? 0 : Math.floor((count / total) * 100),
    totalMinutes,
    remainingMinutes,
  };
}

/** How far the plan is. Ids that are not in the plan are ignored. */
export function computeWeeklyReviewProgress(
  plan: WeeklyReviewPlan,
  completedActionIds?: Iterable<string> | null,
): WeeklyReviewProgress {
  const done = new Set(completedActionIds ?? []);
  const sections = {} as Record<WeeklyReviewSectionId, WeeklyReviewTally>;
  // A section that is not in the plan counts as empty.
  for (const id of WEEKLY_REVIEW_SECTIONS) {
    sections[id] = tally(plan.sections.find((section) => section.id === id)?.actions ?? [], done);
  }
  return { ...tally(plan.actions, done), focus: tally(plan.focus, done), sections };
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

/** "2 overdue, 1 due today": only what there is, and an empty string for nothing. */
export function formatWeeklyReviewDueCounts(
  counts: WeeklyReviewDueCounts | null | undefined,
  locale?: string | null,
): string {
  const copy = COPY[resolveWeeklyReviewLocale(locale)].dueCounts;
  return (["overdue", "dueToday", "laterThisWeek"] as const)
    .flatMap((key) => (counts && counts[key] > 0 ? copy[key](counts[key]) : []))
    .join(copy.separator);
}

/**
 * The plan and its progress as Markdown that is safe to share: built from the planner's own
 * wording and numbers only, so no project name, note, tag or account can be in it.
 */
export function formatWeeklyReviewMarkdown(
  plan: WeeklyReviewPlan,
  completedActionIds?: Iterable<string> | null,
): string {
  const { title, actions: labels, markdown: copy } = COPY[plan.locale];
  const done = new Set(completedActionIds ?? []);
  const isDone = (action: WeeklyReviewAction) => action.resolved || done.has(action.id);
  const progress = computeWeeklyReviewProgress(plan, done);
  const lines = [`# ${title}`, "", `- ${copy.week(plan.weekKey, plan.weekStart, plan.weekEnd)}`];

  if (progress.total === 0) {
    lines.push("", plan.isEmpty ? copy.empty : copy.allClear);
  } else {
    lines.push(
      `- ${copy.progress(progress.done, progress.total, progress.percent)}`,
      `- ${copy.time(progress.totalMinutes, progress.remainingMinutes)}`,
      "",
      `## ${copy.focusHeading}`,
      "",
      ...plan.focus.map(
        (action) =>
          `- [${isDone(action) ? "x" : " "}] ${labels[action.reason]} (${copy.minutes(action.estimatedMinutes)})`,
      ),
    );
    for (const section of plan.sections) {
      if (section.actions.length === 0) continue;
      const { done: finished, total, totalMinutes } = progress.sections[section.id];
      lines.push("", `## ${section.title}`, "", copy.sectionLine(finished, total, totalMinutes), "");
      for (const reason of WEEKLY_REVIEW_REASONS) {
        const group = section.actions.filter((action) => action.reason === reason);
        if (group.length === 0) continue;
        lines.push(`- ${copy.reasonLine(labels[reason], group.filter(isDone).length, group.length)}`);
      }
      const due = formatWeeklyReviewDueCounts(section.dueCounts, plan.locale);
      if (due) lines.push(`- ${due}`);
      if (section.leftOutCount > 0) lines.push(`- ${copy.leftOut(section.leftOutCount)}`);
    }
  }
  lines.push("", `_${copy.privacy}_`, "");
  return lines.join("\n");
}
