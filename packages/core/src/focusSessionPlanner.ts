/**
 * Focus session planner: a time-boxed study agenda for a weekend reading queue.
 *
 * The reading queue usually holds far more projects than a free afternoon can cover, and
 * picking what to open first is the expensive part. This module turns a queue plus a time
 * budget into one concrete agenda: which projects, in which order, for how long, and why.
 *
 * Rules that hold for every call:
 * - Pure and deterministic. No clock, no I/O, no locale-dependent formatting: the same
 *   candidates and the same options always produce the same report and the same bytes.
 * - The budget is never exceeded. plannedMinutes is always <= budgetMinutes, the offsets
 *   are continuous, and the last slot ends exactly at plannedMinutes.
 * - Untrusted text is validated. Only a real "owner/repo" name survives, a name that looks
 *   like a credential is rejected, and the private note is never read, so it cannot leak.
 * - Every lookup uses a Map or a Set, so a project called "__proto__" or "constructor" is
 *   an ordinary key instead of a prototype problem.
 */
import { normalizeLocale } from "./i18n.ts";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** How the queue is turned into an agenda. */
export type FocusSessionMode = "balanced" | "quick_wins" | "deep_dive" | "fresh_releases";

/** The locales this module can write. */
export type FocusSessionLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** How urgent a project is for the reader. */
export type FocusPriority = "high" | "normal" | "low";

/** One project the reader might open during a focus session. */
export interface FocusCandidateRepoInput {
  /** "owner/repo". Anything else is skipped. */
  fullName: string;
  /** What the project is, in the reader's words. Never printed. */
  description?: string | null;
  /** Main language of the project. */
  language?: string | null;
  /** Star count at planning time. */
  stars?: number | null;
  /** Topic tags. */
  topics?: readonly string[];
  /** The reader already finished this one. */
  done?: boolean;
  /** The project is no longer maintained. */
  archived?: boolean;
  /** The reader's own priority. */
  priority?: FocusPriority;
  /** The project shipped something recently. */
  hasRecentRelease?: boolean;
  /** The project carries a security advisory. */
  hasSecurityNote?: boolean;
  /** The reader's own estimate. Clamped to 5..240 when present. */
  estimatedMinutesOverride?: number | null;
  /** A private note. Strictly ignored: it never reaches the report or the Markdown. */
  personalNote?: string | null;
}

/** One slot of the agenda. */
export interface FocusSessionPick {
  /** 1-based position in the agenda. */
  slotOrder: number;
  /** "owner/repo". */
  fullName: string;
  /** How long the slot lasts, 5..240. */
  estimatedMinutes: number;
  /** Minutes from the start of the session. */
  startOffsetMinutes: number;
  /** Minutes from the start of the session, after this slot. */
  endOffsetMinutes: number;
  /** The reader's priority for this project. */
  priority: FocusPriority;
  /** One sentence, in the language of the report, saying why it was picked. */
  reasonText: string;
}

/** What the planner produced. */
export interface FocusSessionPlanReport {
  /** The language everything was written in. */
  locale: FocusSessionLocale;
  /** The mode that was used. */
  mode: FocusSessionMode;
  /** The mode, in the language of the report. Never an internal code. */
  modeLabel: string;
  /** The time the reader had, 10..480. */
  budgetMinutes: number;
  /** The time the agenda fills, never more than the budget. */
  plannedMinutes: number;
  /** budgetMinutes - plannedMinutes. */
  remainingMinutes: number;
  /** How much of the budget is used, 0..100. */
  utilizationPercent: number;
  /** Projects that could be scheduled, after filtering. */
  totalCandidates: number;
  /** Projects skipped because they are already done. */
  skippedDoneCount: number;
  /** Projects skipped because they are archived. */
  skippedArchivedCount: number;
  /** The agenda, in order. */
  picks: FocusSessionPick[];
  /** Projects that did not fit. */
  deferredCount: number;
  /** One sentence about the plan, in the language of the report. */
  summaryText: string;
}

/** What the reader asks for. */
export interface FocusSessionOptions {
  /** "zh-TW" / "zh-CN" / "en" / "ja" / "ko"; anything else falls back to "en". */
  locale?: string;
  /** Minutes available. Default 45, clamped to 10..480. */
  budgetMinutes?: number;
  /** Default "balanced". */
  mode?: FocusSessionMode;
  /** Default false: an archived project is left out. */
  includeArchived?: boolean;
  /** How many slots at most. Default 12, clamped to 1..240. */
  maxPicks?: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Minutes available when the caller does not say. */
export const FOCUS_SESSION_DEFAULT_BUDGET_MINUTES = 45;
/** The shortest budget worth planning. */
export const FOCUS_SESSION_MIN_BUDGET_MINUTES = 10;
/** The longest budget worth planning. */
export const FOCUS_SESSION_MAX_BUDGET_MINUTES = 480;
/** Slots written when the caller does not choose a limit. */
export const FOCUS_SESSION_DEFAULT_MAX_PICKS = 12;
/** The hard ceiling on slots, whatever the caller asks for. */
export const FOCUS_SESSION_MAX_PICKS = 240;
/** The shortest estimate a slot may carry. */
export const FOCUS_SESSION_MIN_ESTIMATE_MINUTES = 5;
/** The longest estimate a slot may carry. */
export const FOCUS_SESSION_MAX_ESTIMATE_MINUTES = 240;
/** The estimate used when nothing else is known about a project. */
export const FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES = 20;
/** Written in place of anything that looks like a credential. */
export const FOCUS_SESSION_REDACTED = "[redacted]";

/** A GitHub owner. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/;
/** A GitHub repository name. */
const REPOSITORY_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Names that would be dangerous as a plain object key. They are refused outright, so a
 * project can never reach a prototype.
 */
const RESERVED_NAMES: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Credential shapes that must never reach a shared document. The patterns are generous on
 * purpose: a false positive costs one word, a miss costs a credential.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
];

/** Replaces every known credential shape with a marker. */
function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, FOCUS_SESSION_REDACTED);
  return out;
}

/** Minutes of reading a project in a given language takes, before any other signal. */
const LANGUAGE_BASE: Record<string, number> = {
  bash: 10,
  shell: 10,
  javascript: 15,
  typescript: 15,
  ruby: 15,
  php: 18,
  python: 20,
  go: 20,
  kotlin: 22,
  swift: 22,
  elixir: 22,
  java: 25,
  rust: 25,
  scala: 25,
  "c#": 25,
  zig: 28,
  c: 30,
  "c++": 30,
  cpp: 30,
  haskell: 30,
};

/** How much a larger community adds to the reading time. */
function starWeight(stars: number): number {
  if (stars >= 10000) return 20;
  if (stars >= 3000) return 14;
  if (stars >= 800) return 9;
  if (stars >= 150) return 5;
  if (stars >= 30) return 2;
  return 0;
}

/** How much the priority of the project adds to the reading time. */
const PRIORITY_TIME: Record<FocusPriority, number> = {
  high: 5,
  normal: 0,
  low: -5,
};

/** How much the priority of the project adds to the ranking score. */
const PRIORITY_POINTS: Record<FocusPriority, number> = {
  high: 100,
  normal: 50,
  low: 20,
};

/** The order of the priorities, used to break a tie. */
const PRIORITY_RANK: Record<FocusPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

/** A slot this long or longer counts as a substantial project. */
const CORE_MINUTES = 40;
/** A slot this short or shorter counts as a quick item. */
const SHORT_MINUTES = 20;

/** How many minutes the priority buys in the "quick wins" ordering. */
const QUICK_WINS_PRIORITY_BOOST = 8;

/* ------------------------------------------------------------------ *
 * Copy
 * ------------------------------------------------------------------ */

/** The reason a project was put into the agenda. */
type FocusReasonKind =
  | "security"
  | "freshRelease"
  | "highPriority"
  | "quickShort"
  | "deepCore"
  | "mixedCore"
  | "filler";

/** The facts a summary sentence is built from. */
interface FocusSummaryFacts {
  modeLabel: string;
  budget: number;
  planned: number;
  utilization: number;
  picks: number;
  deferred: number;
}

/** Every visible string of one locale. */
interface FocusCopy {
  title: string;
  modeLabel: Record<FocusSessionMode, string>;
  reason: Record<FocusReasonKind, string>;
  labels: {
    mode: string;
    budget: string;
    planned: string;
    remaining: string;
    candidates: string;
    deferred: string;
    agenda: string;
    slot: string;
    minutes: string;
    priority: string;
    reason: string;
    empty: string;
  };
  priorityLabel: Record<FocusPriority, string>;
  summary: (facts: FocusSummaryFacts) => string;
}

const COPY: Record<FocusSessionLocale, FocusCopy> = {
  en: {
    title: "Focus session plan",
    modeLabel: {
      balanced: "Mixed focus",
      quick_wins: "Quick wins",
      deep_dive: "Deep dive",
      fresh_releases: "Fresh releases",
    },
    reason: {
      security: "It carries a security advisory, so the fix comes before anything else.",
      freshRelease: "It shipped a new release recently, so the changelog is worth reading now.",
      highPriority: "It is on your high priority list, so it goes before the rest.",
      quickShort: "It only takes a few minutes, so it clears the backlog fast.",
      deepCore: "It is a substantial core project, so it deserves a solid block of time.",
      mixedCore: "It is the core project of this session, so it goes first.",
      filler: "The rest of the budget goes here, so the session ends on a finished item.",
    },
    labels: {
      mode: "Mode",
      budget: "Time budget",
      planned: "Planned",
      remaining: "Remaining",
      candidates: "Candidates",
      deferred: "Deferred",
      agenda: "Agenda",
      slot: "Slot",
      minutes: "min",
      priority: "Priority",
      reason: "Why",
      empty: "There is nothing ready for a focus session yet.",
    },
    priorityLabel: { high: "High", normal: "Normal", low: "Low" },
    summary: (facts) =>
      "Planned " +
      String(facts.picks) +
      (facts.picks === 1 ? " project" : " projects") +
      " in " +
      String(facts.planned) +
      " of " +
      String(facts.budget) +
      " minutes (" +
      String(facts.utilization) +
      "% of the budget) with the " +
      facts.modeLabel +
      " approach; " +
      String(facts.deferred) +
      (facts.deferred === 1 ? " candidate is" : " candidates are") +
      " deferred.",
  },
  "zh-TW": {
    title: "專注研讀計畫",
    modeLabel: {
      balanced: "重點與小品兼顧",
      quick_wins: "快速清倉",
      deep_dive: "深入研讀",
      fresh_releases: "新版本與安全公告",
    },
    reason: {
      security: "這個專案有安全公告，先確認修補內容再說。",
      freshRelease: "這個專案最近剛發布新版本，趁記憶猶新先看異動紀錄。",
      highPriority: "這個專案在你的高優先清單裡，先處理它。",
      quickShort: "這個專案只需要短暫時間，可以快速清掉一份待辦。",
      deepCore: "這是份量十足的主力專案，值得給它一整段時間慢慢讀。",
      mixedCore: "這是本次的核心專案，先從它開始。",
      filler: "把剩下的時間留給它，讓這段專注有個收尾。",
    },
    labels: {
      mode: "模式",
      budget: "時間預算",
      planned: "已排入",
      remaining: "剩餘",
      candidates: "候選",
      deferred: "延後",
      agenda: "議程",
      slot: "時段",
      minutes: "分鐘",
      priority: "優先度",
      reason: "排入理由",
      empty: "目前沒有可以排入專注時段的候選專案。",
    },
    priorityLabel: { high: "高", normal: "一般", low: "低" },
    summary: (facts) =>
      "以「" +
      facts.modeLabel +
      "」安排 " +
      String(facts.picks) +
      " 個專案，佔 " +
      String(facts.planned) +
      "／" +
      String(facts.budget) +
      " 分鐘（" +
      String(facts.utilization) +
      "%），另有 " +
      String(facts.deferred) +
      " 個候選延後到下次。",
  },
  "zh-CN": {
    title: "专注研读计划",
    modeLabel: {
      balanced: "重点与小品兼顾",
      quick_wins: "快速清仓",
      deep_dive: "深入研读",
      fresh_releases: "新版本与安全公告",
    },
    reason: {
      security: "这个项目有安全公告，先确认修补内容再说。",
      freshRelease: "这个项目最近刚发布新版本，趁记忆犹新先看变更记录。",
      highPriority: "这个项目在你的高优先清单里，先处理它。",
      quickShort: "这个项目只需要很短时间，可以快速清掉一项待办。",
      deepCore: "这是分量十足的主力项目，值得给它一整段时间慢慢读。",
      mixedCore: "这是本次的核心项目，先从它开始。",
      filler: "把剩下的时间留给它，让这段专注有个收尾。",
    },
    labels: {
      mode: "模式",
      budget: "时间预算",
      planned: "已排入",
      remaining: "剩余",
      candidates: "候选",
      deferred: "延后",
      agenda: "议程",
      slot: "时段",
      minutes: "分钟",
      priority: "优先级",
      reason: "排入理由",
      empty: "目前没有可以排入专注时段的候选项目。",
    },
    priorityLabel: { high: "高", normal: "一般", low: "低" },
    summary: (facts) =>
      "以「" +
      facts.modeLabel +
      "」安排 " +
      String(facts.picks) +
      " 个项目，占 " +
      String(facts.planned) +
      "／" +
      String(facts.budget) +
      " 分钟（" +
      String(facts.utilization) +
      "%），另有 " +
      String(facts.deferred) +
      " 个候选延后到下次。",
  },
  ja: {
    title: "集中学習プラン",
    modeLabel: {
      balanced: "重点と小品の両立",
      quick_wins: "クイック実績",
      deep_dive: "深掘り",
      fresh_releases: "新リリースとセキュリティ",
    },
    reason: {
      security: "セキュリティ推奨があるため、まず修正内容を確認します。",
      freshRelease: "最近新しいリリースが出たので、この機会に変更点を確認します。",
      highPriority: "優先度が高いリストにあるので、先に着手します。",
      quickShort: "短時間で終えられるので、溜まった分を素早く片づけられます。",
      deepCore: "中核となる大きめのプロジェクトなので、まとまった時間を割きます。",
      mixedCore: "今回の中心となるプロジェクトなので、最初に着手します。",
      filler: "残った時間をここに充てると、このセッションが最後まで完了できます。",
    },
    labels: {
      mode: "モード",
      budget: "時間枠",
      planned: "計画",
      remaining: "残り",
      candidates: "候補",
      deferred: "次回",
      agenda: "アジェンダ",
      slot: "枠",
      minutes: "分",
      priority: "優先度",
      reason: "理由",
      empty: "集中セッションに並べる候補がまだありません。",
    },
    priorityLabel: { high: "高", normal: "中", low: "低" },
    summary: (facts) =>
      "「" +
      facts.modeLabel +
      "」で " +
      String(facts.budget) +
      " 分のうち " +
      String(facts.planned) +
      " 分（" +
      String(facts.utilization) +
      "%）に " +
      String(facts.picks) +
      " 件を配置し、" +
      String(facts.deferred) +
      " 件は次回に回しました。",
  },
  ko: {
    title: "집중 학습 계획",
    modeLabel: {
      balanced: "핵심과 소소한 작업 병행",
      quick_wins: "빠른 정리",
      deep_dive: "심층 학습",
      fresh_releases: "신규 릴리스와 보안",
    },
    reason: {
      security: "보안 권고가 있어 먼저 패치 내용을 확인합니다.",
      freshRelease: "최근에 새 릴리스가 나와 변경 내역을 먼저 봅니다.",
      highPriority: "우선순위가 높은 목록에 있어 먼저 다룹니다.",
      quickShort: "짧은 시간에 끝나서 밀린 작업을 빠르게 정리할 수 있습니다.",
      deepCore: "핵심 규모 프로젝트라 넉넉한 시간을 배정합니다.",
      mixedCore: "이번 세션의 중심 프로젝트라 가장 먼저 시작합니다.",
      filler: "남은 시간을 여기에 배정하면 이번 세션이 깔끔하게 끝납니다.",
    },
    labels: {
      mode: "방식",
      budget: "시간 예산",
      planned: "배치",
      remaining: "남은 시간",
      candidates: "후보",
      deferred: "연기",
      agenda: "아젠다",
      slot: "시간대",
      minutes: "분",
      priority: "우선순위",
      reason: "이유",
      empty: "집중 세션에 배치할 후보가 아직 없습니다.",
    },
    priorityLabel: { high: "높음", normal: "보통", low: "낮음" },
    summary: (facts) =>
      "「" +
      facts.modeLabel +
      "」 방식으로 " +
      String(facts.budget) +
      "분 중 " +
      String(facts.planned) +
      "분(" +
      String(facts.utilization) +
      "%)에 " +
      String(facts.picks) +
      "건을 배치하고, " +
      String(facts.deferred) +
      "건은 다음 세션으로 미뤘습니다.",
  },
};

/* ------------------------------------------------------------------ *
 * Input hygiene
 * ------------------------------------------------------------------ */

/** Clamps a number into a range, falling back when the value cannot be read. */
function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

/**
 * Returns the trimmed "owner/repo" or null when the name cannot be a GitHub project.
 * A name that looks like a credential is refused, so it can never reach a shared document.
 */
function readFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 140) return null;
  if (redactSecrets(trimmed) !== trimmed) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0] ?? "";
  const repository = parts[1] ?? "";
  if (!OWNER_PATTERN.test(owner) || !REPOSITORY_PATTERN.test(repository)) return null;
  if (repository === "." || repository === "..") return null;
  const ownerLow = owner.toLowerCase();
  const repositoryLow = repository.toLowerCase();
  if (RESERVED_NAMES.has(ownerLow) || RESERVED_NAMES.has(repositoryLow)) return null;
  return owner + "/" + repository;
}

/** The priority of a project, with anything unknown treated as normal. */
function readPriority(value: unknown): FocusPriority {
  if (value === "high" || value === "normal" || value === "low") return value;
  return "normal";
}

/** The star count of a project, with anything unreadable treated as zero. */
function readStars(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

/** The number of readable topics of a project. */
function readTopicCount(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  let count = 0;
  for (const topic of value) {
    if (typeof topic === "string" && topic.trim()) count += 1;
  }
  return count;
}

/** The length of the description, used as a hint of how much there is to read. */
function readDescriptionLength(value: unknown): number {
  if (typeof value !== "string") return 0;
  return value.trim().length;
}

/** The language of a project, lowercased, or an empty string when it is unknown. */
function readLanguage(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length > 40) return "";
  return trimmed;
}

/** The mode the caller asked for, with anything unknown treated as balanced. */
function resolveMode(value: unknown): FocusSessionMode {
  if (value === "balanced" || value === "quick_wins" || value === "deep_dive" || value === "fresh_releases") {
    return value;
  }
  return "balanced";
}

/* ------------------------------------------------------------------ *
 * Estimation
 * ------------------------------------------------------------------ */

/**
 * Estimates how long reading one project takes, in whole minutes.
 *
 * The estimate is derived from the language, the size of the community, the topics, the
 * length of the description and the priority of the project. A caller who knows better can
 * pass "estimatedMinutesOverride", which is clamped to 5..240 and always wins.
 */
export function estimateRepoStudyMinutes(repo: FocusCandidateRepoInput): number {
  if (!repo || typeof repo !== "object") return FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES;

  const override = repo.estimatedMinutesOverride;
  if (typeof override === "number" && Number.isFinite(override)) {
    return clampInt(
      override,
      FOCUS_SESSION_MIN_ESTIMATE_MINUTES,
      FOCUS_SESSION_MAX_ESTIMATE_MINUTES,
      FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES,
    );
  }

  const language = readLanguage(repo.language);
  const languageBase = LANGUAGE_BASE[language] ?? FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES;
  let minutes = languageBase;
  minutes += starWeight(readStars(repo.stars));
  minutes += Math.min(readTopicCount(repo.topics), 6) * 2;
  if (readDescriptionLength(repo.description) >= 120) minutes += 5;
  if (repo.hasSecurityNote === true) minutes += 10;
  if (repo.hasRecentRelease === true) minutes += 5;
  minutes += PRIORITY_TIME[readPriority(repo.priority)];
  return clampInt(
    minutes,
    FOCUS_SESSION_MIN_ESTIMATE_MINUTES,
    FOCUS_SESSION_MAX_ESTIMATE_MINUTES,
    FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES,
  );
}

/* ------------------------------------------------------------------ *
 * Ranking
 * ------------------------------------------------------------------ */

/** One candidate, already cleaned and measured. */
interface NormalizedCandidate {
  fullName: string;
  estimatedMinutes: number;
  priority: FocusPriority;
  hasRecentRelease: boolean;
  hasSecurityNote: boolean;
  stars: number;
  topics: number;
  descriptionLength: number;
  /** The reader already finished this project. */
  done: boolean;
  /** The project is no longer maintained. */
  archived: boolean;
  /** The score of this candidate in the mode that is being planned. */
  score: number;
  /** The minutes used by the "quick wins" ordering, where a shorter slot wins. */
  adjustedMinutes: number;
}

function normalizeCandidate(fullName: string, raw: FocusCandidateRepoInput): NormalizedCandidate {
  return {
    fullName,
    estimatedMinutes: estimateRepoStudyMinutes(raw),
    priority: readPriority(raw.priority),
    hasRecentRelease: raw.hasRecentRelease === true,
    hasSecurityNote: raw.hasSecurityNote === true,
    stars: readStars(raw.stars),
    topics: readTopicCount(raw.topics),
    descriptionLength: readDescriptionLength(raw.description),
    done: raw.done === true,
    archived: raw.archived === true,
    score: 0,
    adjustedMinutes: 0,
  };
}

/** How much the community, the topics and the description add to the ranking score. */
function valuePoints(candidate: NormalizedCandidate): number {
  let points = Math.min(Math.floor(candidate.stars / 500), 30);
  points += Math.min(candidate.topics, 6) * 2;
  if (candidate.descriptionLength >= 120) points += 5;
  return points;
}

/**
 * The score of one candidate in one mode.
 *
 * Every mode looks at the same signals with a different weight, so the four modes pick
 * genuinely different projects: the "quick wins" mode prefers short slots, the "deep dive"
 * mode prefers large valuable ones, the "fresh releases" mode prefers what just moved and
 * the balanced mode prefers the reader's own priority.
 */
function scoreFor(mode: FocusSessionMode, candidate: NormalizedCandidate): number {
  const priority = PRIORITY_POINTS[candidate.priority];
  const value = valuePoints(candidate);
  if (mode === "quick_wins") return 0;
  if (mode === "deep_dive") {
    return (
      priority +
      value * 2.5 +
      Math.min(Math.round(candidate.estimatedMinutes / 10), 12) +
      (candidate.hasRecentRelease ? 3 : 0) +
      (candidate.hasSecurityNote ? 5 : 0)
    );
  }
  if (mode === "fresh_releases") {
    return (
      (candidate.hasSecurityNote ? 300 : 0) +
      (candidate.hasRecentRelease ? 200 : 0) +
      priority +
      value * 0.5
    );
  }
  return (
    priority +
    value +
    (candidate.hasRecentRelease ? 5 : 0) +
    (candidate.hasSecurityNote ? 10 : 0)
  );
}

/** The minutes used by the "quick wins" ordering, where a shorter slot wins. */
function adjustedMinutesFor(candidate: NormalizedCandidate): number {
  if (candidate.priority === "high") {
    return candidate.estimatedMinutes - QUICK_WINS_PRIORITY_BOOST;
  }
  if (candidate.priority === "low") {
    return candidate.estimatedMinutes + QUICK_WINS_PRIORITY_BOOST;
  }
  return candidate.estimatedMinutes;
}

/**
 * Orders the candidates. The order is total, so the same input always produces the same
 * agenda: the mode decides the first key, then the priority, then the length, then the
 * name.
 */
function compareCandidates(mode: FocusSessionMode, a: NormalizedCandidate, b: NormalizedCandidate): number {
  if (mode === "quick_wins") {
    if (a.adjustedMinutes !== b.adjustedMinutes) return a.adjustedMinutes - b.adjustedMinutes;
  } else if (a.score !== b.score) {
    return b.score - a.score;
  }
  const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (rank !== 0) return rank;
  if (a.estimatedMinutes !== b.estimatedMinutes) return a.estimatedMinutes - b.estimatedMinutes;
  if (a.fullName < b.fullName) return -1;
  if (a.fullName > b.fullName) return 1;
  return 0;
}

/* ------------------------------------------------------------------ *
 * Reasons
 * ------------------------------------------------------------------ */

/**
 * The reason a project was picked, in the mode that was used.
 *
 * The reason is one sentence and it names the signal that put the project into the
 * agenda, so the reader can see why the order looks the way it does.
 */
function reasonKindFor(
  mode: FocusSessionMode,
  candidate: NormalizedCandidate,
  slotOrder: number,
): FocusReasonKind {
  const isCore = candidate.estimatedMinutes >= CORE_MINUTES;
  const isShort = candidate.estimatedMinutes <= SHORT_MINUTES;
  if (mode === "fresh_releases") {
    if (candidate.hasSecurityNote) return "security";
    if (candidate.hasRecentRelease) return "freshRelease";
    if (candidate.priority === "high") return "highPriority";
    return "filler";
  }
  if (mode === "quick_wins") {
    if (isShort) return "quickShort";
    if (candidate.priority === "high") return "highPriority";
    return "filler";
  }
  if (mode === "deep_dive") {
    if (isCore || slotOrder === 1) return "deepCore";
    if (candidate.priority === "high") return "highPriority";
    return "filler";
  }
  if (slotOrder === 1 && isCore) return "mixedCore";
  if (candidate.priority === "high") return "highPriority";
  if (isCore) return "mixedCore";
  if (isShort) return "quickShort";
  return "filler";
}

/* ------------------------------------------------------------------ *
 * Planner
 * ------------------------------------------------------------------ */

/**
 * Plans a focus session.
 *
 * The call is pure and deterministic: the same candidates and the same options always
 * produce the same report. Projects that are already done or archived are left out and
 * counted, the same project in two spellings is one project, and the agenda never runs
 * past the budget. No input can make the function throw.
 */
export function planFocusSession(
  candidates: readonly FocusCandidateRepoInput[],
  options?: FocusSessionOptions,
): FocusSessionPlanReport {
  const locale = normalizeLocale(options?.locale, "en");
  const copy = COPY[locale];
  const mode = resolveMode(options?.mode);
  const budgetMinutes = clampInt(
    options?.budgetMinutes,
    FOCUS_SESSION_MIN_BUDGET_MINUTES,
    FOCUS_SESSION_MAX_BUDGET_MINUTES,
    FOCUS_SESSION_DEFAULT_BUDGET_MINUTES,
  );
  const maxPicks = clampInt(options?.maxPicks, 1, FOCUS_SESSION_MAX_PICKS, FOCUS_SESSION_DEFAULT_MAX_PICKS);
  const includeArchived = options?.includeArchived === true;

  // A Map keeps a project called "__proto__" an ordinary key instead of a prototype problem.
  const unique = new Map<string, NormalizedCandidate>();
  const list = Array.isArray(candidates) ? candidates : [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const fullName = readFullName(raw.fullName);
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    // The same project twice, in any spelling, is one project.
    if (unique.has(key)) continue;
    unique.set(key, normalizeCandidate(fullName, raw));
  }

  const eligible: NormalizedCandidate[] = [];
  let skippedDoneCount = 0;
  let skippedArchivedCount = 0;
  for (const candidate of unique.values()) {
    if (candidate.done) {
      skippedDoneCount += 1;
      continue;
    }
    if (candidate.archived && !includeArchived) {
      skippedArchivedCount += 1;
      continue;
    }
    eligible.push(candidate);
  }

  for (const candidate of eligible) {
    candidate.score = scoreFor(mode, candidate);
    candidate.adjustedMinutes = adjustedMinutesFor(candidate);
  }
  eligible.sort((a, b) => compareCandidates(mode, a, b));

  const picks: FocusSessionPick[] = [];
  let elapsed = 0;
  for (const candidate of eligible) {
    if (picks.length >= maxPicks) break;
    // A project that does not fit is skipped, not fatal: a shorter one may still fit.
    if (elapsed + candidate.estimatedMinutes > budgetMinutes) continue;
    const start = elapsed;
    const end = elapsed + candidate.estimatedMinutes;
    elapsed = end;
    const slotOrder = picks.length + 1;
    picks.push({
      slotOrder,
      fullName: candidate.fullName,
      estimatedMinutes: candidate.estimatedMinutes,
      startOffsetMinutes: start,
      endOffsetMinutes: end,
      priority: candidate.priority,
      reasonText: copy.reason[reasonKindFor(mode, candidate, slotOrder)],
    });
  }

  const plannedMinutes = elapsed;
  const remainingMinutes = budgetMinutes - plannedMinutes;
  const utilizationPercent = clampInt(
    Math.round((plannedMinutes / budgetMinutes) * 100),
    0,
    100,
    0,
  );
  const deferredCount = Math.max(0, eligible.length - picks.length);

  const summaryText = copy.summary({
    modeLabel: copy.modeLabel[mode],
    budget: budgetMinutes,
    planned: plannedMinutes,
    utilization: utilizationPercent,
    picks: picks.length,
    deferred: deferredCount,
  });

  return {
    locale,
    mode,
    modeLabel: copy.modeLabel[mode],
    budgetMinutes,
    plannedMinutes,
    remainingMinutes,
    utilizationPercent,
    totalCandidates: eligible.length,
    skippedDoneCount,
    skippedArchivedCount,
    picks,
    deferredCount,
    summaryText,
  };
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

/**
 * Renders the plan as a Markdown checklist.
 *
 * The document holds the agenda, the numbers and one link per project, and that link is
 * always the project page on GitHub. The private note is not part of the report at all, and
 * anything that looks like a credential is masked before it is written.
 */
export function formatFocusSessionMarkdown(report: FocusSessionPlanReport): string {
  const locale = normalizeLocale(report?.locale, "en");
  const copy = COPY[locale];
  const mode = resolveMode(report?.mode);
  const picks = Array.isArray(report?.picks) ? report.picks : [];
  const labels = copy.labels;

  const budgetMinutes = clampInt(
    report?.budgetMinutes,
    FOCUS_SESSION_MIN_BUDGET_MINUTES,
    FOCUS_SESSION_MAX_BUDGET_MINUTES,
    FOCUS_SESSION_DEFAULT_BUDGET_MINUTES,
  );
  const plannedMinutes = clampInt(
    report?.plannedMinutes,
    0,
    FOCUS_SESSION_MAX_BUDGET_MINUTES,
    0,
  );
  const remainingMinutes = Math.max(0, budgetMinutes - plannedMinutes);
  const utilizationPercent = clampInt(report?.utilizationPercent, 0, 100, 0);
  const totalCandidates = clampInt(report?.totalCandidates, 0, Number.MAX_SAFE_INTEGER, 0);
  const deferredCount = clampInt(report?.deferredCount, 0, Number.MAX_SAFE_INTEGER, 0);
  const summaryText = typeof report?.summaryText === "string" ? report.summaryText : "";

  const lines: string[] = [];
  lines.push("# " + copy.title);
  lines.push("");
  lines.push("> " + summaryText);
  lines.push("");
  lines.push("- " + labels.mode + ": " + copy.modeLabel[mode]);
  lines.push("- " + labels.budget + ": " + String(budgetMinutes) + " " + labels.minutes);
  lines.push(
    "- " +
      labels.planned +
      ": " +
      String(plannedMinutes) +
      " " +
      labels.minutes +
      " (" +
      String(utilizationPercent) +
      "%)",
  );
  lines.push("- " + labels.remaining + ": " + String(remainingMinutes) + " " + labels.minutes);
  lines.push(
    "- " +
      labels.candidates +
      ": " +
      String(totalCandidates) +
      " / " +
      labels.deferred +
      ": " +
      String(deferredCount),
  );
  lines.push("");

  if (picks.length === 0) {
    lines.push(labels.empty);
    lines.push("");
    return redactSecrets(lines.join("\n"));
  }

  lines.push("## " + labels.agenda);
  lines.push("");
  for (const pick of picks) {
    const fullName = typeof pick?.fullName === "string" ? pick.fullName : "";
    if (!fullName) continue;
    const estimatedMinutes = clampInt(
      pick?.estimatedMinutes,
      FOCUS_SESSION_MIN_ESTIMATE_MINUTES,
      FOCUS_SESSION_MAX_ESTIMATE_MINUTES,
      FOCUS_SESSION_DEFAULT_ESTIMATE_MINUTES,
    );
    const start = clampInt(pick?.startOffsetMinutes, 0, FOCUS_SESSION_MAX_BUDGET_MINUTES, 0);
    const end = clampInt(pick?.endOffsetMinutes, start, FOCUS_SESSION_MAX_BUDGET_MINUTES, start);
    const priority = readPriority(pick?.priority);
    const reasonText = typeof pick?.reasonText === "string" ? pick.reasonText : "";
    lines.push("### " + String(pick?.slotOrder ?? 0) + ". " + fullName);
    lines.push("");
    lines.push(
      "- " +
        labels.slot +
        ": " +
        String(start) +
        "-" +
        String(end) +
        " " +
        labels.minutes +
        " (" +
        String(estimatedMinutes) +
        " " +
        labels.minutes +
        ")",
    );
    lines.push("- " + labels.priority + ": " + copy.priorityLabel[priority]);
    lines.push("- " + labels.reason + ": " + reasonText);
    lines.push("- https://github.com/" + fullName);
    lines.push("");
  }

  return redactSecrets(lines.join("\n"));
}
