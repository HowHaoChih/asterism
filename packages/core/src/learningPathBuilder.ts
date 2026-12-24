/**
 * Topic learning path builder.
 *
 * A reader who stars dozens of projects about one topic rarely knows where to start.
 * This module turns such a shelf into a four-stage reading path:
 *
 * 1. Foundations & Guides - curated guides, roadmaps and tutorials.
 * 2. Core Frameworks - the mature, actively maintained heart of the topic.
 * 3. Ecosystem & Deep Dives - practical tooling and real-world usage.
 * 4. Emerging & Experimental - young but promising work worth watching.
 *
 * Rules that hold for every call:
 * - Pure and deterministic. No clock, no I/O, no network. The reference date is an
 *   option, so the same input always produces the same report.
 * - Defensive about numbers. Stars and minutes are always finite, non-negative
 *   integers; a report never contains NaN or Infinity.
 * - Careful with private text. The caller's own note is never read, and
 *   credential-shaped text is masked before it reaches a shared document.
 * - Prototype-safe. Every lookup uses a Map or a Set; no caller-controlled string
 *   is ever used as an object key.
 */

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** The four stages of a learning path, in reading order. */
export type LearningStageId = "foundations" | "core" | "deep_dive" | "emerging";

/** One project of the shelf the reader wants to work through. */
export interface LearningPathRepoInput {
  /** "owner/repo". Anything else is skipped. */
  fullName: string;
  /** Short description. Used for classification only, never written out. */
  description?: string | null;
  /** Main language of the project. */
  language?: string | null;
  /** Star count. Anything unusable becomes 0. */
  stars?: number | null;
  /** Archived projects are skipped unless the caller asks for them. */
  archived?: boolean;
  /** GitHub topics. */
  topics?: readonly string[];
  /** Reader tags. */
  tags?: readonly string[];
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /** Whether the project advertises a homepage. */
  hasHomepage?: boolean;
  /**
   * The reader's own note. Deliberately ignored: it never reaches the report
   * and never reaches the Markdown syllabus.
   */
  personalNote?: string | null;
}

/** One project inside the path. */
export interface LearningPathStep {
  /** Global 1-based position in the whole path. */
  order: number;
  /** "owner/repo". */
  fullName: string;
  /** Stage the project was classified into. */
  stage: LearningStageId;
  /** Estimated reading time, always a positive integer. */
  estimatedMinutes: number;
  /** Star count, always a finite non-negative integer. */
  stars: number;
  /** Main language, or null when unknown. */
  language: string | null;
  /** One sentence saying why this project comes here, in the report locale. */
  rationale: string;
}

/** One stage of the path with its projects. */
export interface LearningPathStageGroup {
  /** Stage id. */
  stage: LearningStageId;
  /** Stage title in the report locale. */
  title: string;
  /** Stage description in the report locale. */
  description: string;
  /** Sum of the estimated minutes of the stage's steps. */
  estimatedMinutes: number;
  /** The steps of this stage, in reading order. */
  steps: LearningPathStep[];
}

/** The whole report. */
export interface TopicLearningPathReport {
  /** The locale every visible string was written in. */
  locale: "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
  /** The topic the path is about. */
  topicLabel: string;
  /** How many projects the caller handed over. */
  totalReposConsidered: number;
  /** How many archived projects were left out. */
  skippedArchivedCount: number;
  /** How many projects ended up in the path. */
  includedCount: number;
  /** Sum of every step's estimated minutes. */
  totalEstimatedMinutes: number;
  /** Always four groups, in the order foundations, core, deep_dive, emerging. */
  stages: LearningPathStageGroup[];
  /** One sentence describing the path, in the report locale. */
  summaryText: string;
}

/** How the caller wants the path built. */
export interface LearningPathOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything else falls back to "en". */
  locale?: string;
  /** The topic name shown in the title. Defaults to a generic name per locale. */
  topicLabel?: string;
  /** Default false: archived projects are skipped. */
  includeArchived?: boolean;
  /** Default 24, capped at 60. */
  maxSteps?: number;
  /** Reference date for the "recently pushed" test. Defaults to now. */
  now?: Date | string;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** The stages, in the order they are read. */
export const LEARNING_STAGE_ORDER: readonly LearningStageId[] = [
  "foundations",
  "core",
  "deep_dive",
  "emerging",
];

/** Steps written when the caller does not choose a limit. */
export const LEARNING_PATH_DEFAULT_MAX_STEPS = 24;
/** Hard ceiling on the number of steps, whatever the caller asks for. */
export const LEARNING_PATH_MAX_STEPS = 60;
/** Smallest useful path. */
export const LEARNING_PATH_MIN_STEPS = 1;
/** Written in place of anything that looks like a credential. */
export const LEARNING_PATH_REDACTED = "[REDACTED]";
/** Days in which a push still counts as "recently maintained". */
export const LEARNING_PATH_RECENT_WINDOW_DAYS = 180;
/** Stars below which a recently pushed project counts as emerging. */
export const LEARNING_PATH_EMERGING_STAR_CEILING = 2500;
/** Stars at or above which a project counts as a mature core project. */
export const LEARNING_PATH_CORE_STAR_FLOOR = 5000;
/** Stars at or above which a project needs a homepage or recent push to be core. */
export const LEARNING_PATH_CORE_STAR_FLOOR_LOW = 2000;

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

/** The locales this module can write. */
export type LearningPathLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** Every visible string of one locale. */
interface LearningPathLabels {
  /** Markdown title. Supports {topic}. */
  docTitle: string;
  /** Summary line. Supports {topic}, {count} and {minutes}. */
  summary: string;
  /** Summary line used when nothing was found. Supports {topic}. */
  summaryEmpty: string;
  /** Stage heading. Supports {n}. */
  stageLabel: string;
  /** Label of the estimated time. */
  estimated: string;
  /** Label of the project count. */
  projects: string;
  /** Label of the star count. */
  stars: string;
  /** Label of the language. */
  language: string;
  /** Unit after a number of minutes. */
  minutesUnit: string;
  /** Line shown under a stage without projects. */
  emptyStage: string;
  /** Topic name used when the caller does not give one. */
  defaultTopic: string;
  /** Title of every stage. */
  stageTitles: Record<LearningStageId, string>;
  /** Description of every stage. */
  stageDescriptions: Record<LearningStageId, string>;
  /** Recommendation sentence of every stage. */
  rationales: Record<LearningStageId, string>;
}

const LABELS: Record<LearningPathLocale, LearningPathLabels> = {
  en: {
    docTitle: "{topic} Learning Path",
    summary:
      "A four-stage reading path for {topic}: {count} selected, about {minutes} minutes of study.",
    summaryEmpty: "A four-stage reading path for {topic}, but no project fits the shelf yet.",
    stageLabel: "Stage {n}",
    estimated: "Estimated time",
    projects: "Projects",
    stars: "Stars",
    language: "Language",
    minutesUnit: "min",
    emptyStage: "No project in this stage yet.",
    defaultTopic: "this topic",
    stageTitles: {
      foundations: "Foundations & Guides",
      core: "Core Frameworks",
      deep_dive: "Ecosystem & Deep Dives",
      emerging: "Emerging & Experimental",
    },
    stageDescriptions: {
      foundations:
        "Curated guides, roadmaps and tutorials that draw the map of the topic before you touch any code.",
      core:
        "The mature, actively maintained heart of the topic. Read these once the basics are clear.",
      deep_dive:
        "Practical tooling and real-world usage that show how the core is really built on.",
      emerging:
        "Young but promising work. Skim it now to see what the topic may look like next year.",
    },
    rationales: {
      foundations:
        "Start with the curated guide, so the whole topic is visible before you open any code.",
      core:
        "This is the mature, actively maintained core, so read it once the basics are behind you.",
      deep_dive:
        "Practical ecosystem tooling, worth reading to see how the core is used in the wild.",
      emerging:
        "Early but promising work, worth a quick look to catch what may come next.",
    },
  },
  "zh-TW": {
    docTitle: "{topic} 學習路徑",
    summary: "「{topic}」的四階段研讀路線：{count} 個專案，約 {minutes} 分鐘。",
    summaryEmpty: "「{topic}」的四階段研讀路線，目前還沒有適合的專案可以安排。",
    stageLabel: "階段 {n}",
    estimated: "預估時間",
    projects: "專案數",
    stars: "星數",
    language: "語言",
    minutesUnit: "分鐘",
    emptyStage: "這個階段目前還沒有專案。",
    defaultTopic: "本主題",
    stageTitles: {
      foundations: "基礎入門與地圖",
      core: "核心框架與主力工具",
      deep_dive: "實戰生態與進階工具",
      emerging: "前沿探索與新銳訊號",
    },
    stageDescriptions: {
      foundations: "整理好的指南、路線圖與教學，先把主題地圖畫出來，再開始動手。",
      core: "最成熟、也持續有人維護的主題核心，等基礎讀完再回來讀它。",
      deep_dive: "實戰工具與真實用法，可以看見核心在專案裡是怎麼被搭起來的。",
      emerging: "還很年輕但有潛力的專案，先快速瀏覽，長期追蹤它的變化。",
    },
    rationales: {
      foundations: "先從整理好的指南讀起，讓主題全貌先看見，再打開任何程式碼。",
      core: "這是最成熟、也持續維護的核心，基礎清楚了再回頭讀它最有價值。",
      deep_dive: "實戰生態的工具，讀它可以看到核心在真實專案裡怎麼被使用。",
      emerging: "早期但有潛力的嘗試，值得先快速看過，說不准就是接下來的主流。",
    },
  },
  "zh-CN": {
    docTitle: "{topic} 学习路径",
    summary: "「{topic}」的四阶段研读路线：{count} 个项目，约 {minutes} 分钟。",
    summaryEmpty: "「{topic}」的四阶段研读路线，目前还没有合适的项目可以安排。",
    stageLabel: "阶段 {n}",
    estimated: "预估时间",
    projects: "项目数",
    stars: "星数",
    language: "语言",
    minutesUnit: "分钟",
    emptyStage: "这个阶段目前还没有项目。",
    defaultTopic: "本主题",
    stageTitles: {
      foundations: "基础入门与地图",
      core: "核心框架与主力工具",
      deep_dive: "实战生态与进阶工具",
      emerging: "前沿探索与新兴信号",
    },
    stageDescriptions: {
      foundations: "整理好的指南、路线图与教程，先把主题地图画出来，再开始动手。",
      core: "最成熟、也有人持续维护的主题核心，等基础读完再回来读它。",
      deep_dive: "实战工具与真实用法，可以看到核心在项目里是怎么搭起来的。",
      emerging: "还很年轻但有潜力的项目，先快速浏览，长期追踪它的变化。",
    },
    rationales: {
      foundations: "先从整理好的指南读起，让主题全貌先看见，再打开任何代码。",
      core: "这是最成熟、也持续维护的核心，基础清楚了再回头读它最有价值。",
      deep_dive: "实战生态的工具，读它可以看到核心在真实项目里怎么被使用。",
      emerging: "早期但有潜力的尝试，值得先快速看过，说不定就是接下来的主流。",
    },
  },
  ja: {
    docTitle: "{topic} 学習パス",
    summary: "「{topic}」の 4 段階学習パス：{count} 件のプロジェクト、約 {minutes} 分。",
    summaryEmpty: "「{topic}」の 4 段階学習パス。まだ安排できるプロジェクトがありません。",
    stageLabel: "ステップ {n}",
    estimated: "推定時間",
    projects: "プロジェクト数",
    stars: "スター",
    language: "言語",
    minutesUnit: "分",
    emptyStage: "この段階にはまだプロジェクトがありません。",
    defaultTopic: "このトピック",
    stageTitles: {
      foundations: "基礎入門と全体像",
      core: "コアフレームワーク",
      deep_dive: "エコシステムと実践編",
      emerging: "新興と実験的な動向",
    },
    stageDescriptions: {
      foundations:
        "整理済みのガイド、ロードマップ、チュートリアルで全体像を掴んでから手を動かします。",
      core: "成熟し、維持も継続している中核部分。基本を掴んだあとに読みます。",
      deep_dive: "実践的なツールと現実での使われ方を見て、中核がどう組み立てられるかを追います。",
      emerging: "まだ若いが将来有望なプロジェクト。まず斜め読みして動きを追います。",
    },
    rationales: {
      foundations:
        "整理済みのガイドから始めると、コードを触る前にトピックの全体像が掴めます。",
      core:
        "最も成熟し、維持されている中核です。基本を把握したあとに読むと値がかさります。",
      deep_dive:
        "実践エコシステムのツールです。中核が現場でどう使われるかを学べます。",
      emerging:
        "初期段階ですが有望な取り組みです。軽く目を通すと次の主流が見えるかもしれません。",
    },
  },
  ko: {
    docTitle: "{topic} 학습 경로",
    summary: "『{topic}』의 4단계 학습 경로: 프로젝트 {count}개, 약 {minutes}분.",
    summaryEmpty: "『{topic}』의 4단계 학습 경로. 아직 배치할 프로젝트가 없습니다.",
    stageLabel: "{n}단계",
    estimated: "예상 시간",
    projects: "프로젝트 수",
    stars: "스타",
    language: "언어",
    minutesUnit: "분",
    emptyStage: "이 단계에는 아직 프로젝트가 없습니다.",
    defaultTopic: "이 주제",
    stageTitles: {
      foundations: "기초 입문과 지도",
      core: "핵심 프레임워크",
      deep_dive: "생태계와 심화 도구",
      emerging: "신흥과 실험적 동향",
    },
    stageDescriptions: {
      foundations: "정리된 가이드와 로드맵, 튜토리얼로 주제의 지도를 먼저 그립니다.",
      core: "가장 성숙하고 계속 유지되는 핵심 부분. 기초를 익힌 뒤에 읽습니다.",
      deep_dive: "실전 도구와 실제 사용 사례를 통해 핵심이 어떻게 쓰이는지 봅니다.",
      emerging: "어리지만 가능성이 있는 프로젝트. 먼저 훑어보고 변화를 지켜봅니다.",
    },
    rationales: {
      foundations:
        "정리된 가이드부터 읽으면 코드를 열기 전에 주제의 전체 그림이 잡힙니다.",
      core: "가장 성숙하고 유지되는 핵심이라 기초를 익힌 뒤에 읽는 것이 가치가 큽니다.",
      deep_dive: "실전 생태계 도구로, 핵심이 실제 프로젝트에서 어떻게 쓰이는지 볼 수 있습니다.",
      emerging: "초기 단계지만 유망한 시도입니다. 가볍게 훑어보면 다음 주류가 될지도 모릅니다.",
    },
  },
};

/**
 * Resolves a locale code. Anything unknown, empty or missing falls back to "en",
 * so that a caller never has to handle a second failure mode.
 */
export function resolveLearningPathLocale(locale?: string | null): LearningPathLocale {
  if (typeof locale !== "string") return "en";
  const low = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!low) return "en";
  if (low === "zh-tw" || low === "zh-hant" || low.startsWith("zh-hant-") || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low.startsWith("zh-hans-") || low === "zh-sg" || low === "zh-my") {
    return "zh-CN";
  }
  if (low === "zh") return "zh-TW";
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return "en";
}

/* ------------------------------------------------------------------ *
 * Secrets, links and plain text
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a shared syllabus. A miss leaks a
 * token, so the patterns are deliberately generous: a false positive only costs
 * a word.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-[A-Za-z0-9_-]{16,}/g,
  /AIza[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/**
 * The literal openings of the credential shapes. A plain substring scan is far
 * cheaper than running every pattern over every free text of a large shelf.
 */
const SECRET_HINTS: readonly string[] = [
  "ghp_",
  "gho_",
  "ghu_",
  "ghs_",
  "ghr_",
  "github_pat_",
  "sk-",
  "AIza",
  "AKIA",
  "Bearer",
  "bearer",
];

/** True when the text may carry something credential-shaped. */
function mayHoldSecret(value: string): boolean {
  for (const hint of SECRET_HINTS) {
    if (value.indexOf(hint) !== -1) return true;
  }
  return false;
}

/**
 * Replaces anything that looks like a credential with the placeholder.
 */
export function maskLearningPathSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  if (!mayHoldSecret(value)) return value;
  let out = value;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, LEARNING_PATH_REDACTED);
  return out;
}

/** True when the text carries something credential-shaped. */
function looksLikeSecret(value: string): boolean {
  if (typeof value !== "string" || !value) return false;
  if (!mayHoldSecret(value)) return false;
  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(value)) return true;
  }
  return false;
}

/** The redaction placeholder after the Markdown escaper touched it. */
const ESCAPED_REDACTED = "\\[REDACTED\\]";

/** Control characters and zero-width marks. */
const UNSAFE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** Longest free text kept in the report. */
const MAX_PLAIN_LENGTH = 400;

/**
 * Flattens free text: no control characters, no line breaks, no credential.
 */
function sanitizePlainText(value: unknown, maxLength = MAX_PLAIN_LENGTH): string {
  if (typeof value !== "string") return "";
  let text = maskLearningPathSecrets(value).replace(UNSAFE_CONTROL, " ");
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLength) text = text.slice(0, maxLength - 1).trimEnd() + "\u2026";
  return text;
}

/**
 * Escapes the characters Markdown would otherwise read as markup. Used for
 * every free text that reaches the syllabus.
 */
export function escapeLearningPathMarkdown(value: string): string {
  if (typeof value !== "string" || !value) return "";
  const escaped = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/([\\`*_[\]{}<>|#~!])/g, "\\$1");
  // The redaction placeholder is ours, not markup: keep it readable.
  return escaped.split(ESCAPED_REDACTED).join(LEARNING_PATH_REDACTED);
}

/** The only repository reference the syllabus may print. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Names that would poison a prototype chain if used as a key. */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/* ------------------------------------------------------------------ *
 * Classification
 * ------------------------------------------------------------------ */

/** Words that mark a project as reading material rather than a tool. */
const FOUNDATION_KEYWORDS: readonly string[] = [
  "awesome",
  "guide",
  "tutorial",
  "book",
  "course",
  "learn",
  "roadmap",
  "starter",
  "template",
  "handbook",
  "examples",
  "cheatsheet",
  "cheat sheet",
  "primer",
];

/** A standalone number, the way a course number is written. */
const NUMBER_101 = /(?:^|[^a-z0-9])101(?:[^a-z0-9]|$)/;

/** Words that mark a project as young or experimental. */
const EMERGING_KEYWORDS: readonly string[] = [
  "experimental",
  "preview",
  "alpha",
  "beta",
  "unstable",
  "prototype",
  "poc",
  "proof-of-concept",
  "work-in-progress",
  "incubating",
  "early-stage",
];

/** A keyword that stands on its own, so "alphavantage" is not an "alpha". */
const TOKEN_BOUNDARY = /[^a-z0-9]/;

/**
 * True when the project reads like learning material: a guide, a tutorial, a
 * curated list.
 */
function hasFoundationSignal(fullName: string, description: string, topics: readonly string[]): boolean {
  const haystack = [fullName, description, ...topics].join(" ").toLowerCase();
  if (!haystack) return false;
  for (const keyword of FOUNDATION_KEYWORDS) {
    if (haystack.includes(keyword)) return true;
  }
  return NUMBER_101.test(haystack);
}

/**
 * True when the project carries a young-or-experimental signal.
 */
function hasEmergingSignal(
  fullName: string,
  description: string,
  topics: readonly string[],
  tags: readonly string[],
): boolean {
  const labelled = [...topics, ...tags].join(" ").toLowerCase();
  for (const keyword of EMERGING_KEYWORDS) {
    if (labelled.includes(keyword)) return true;
  }
  const prose = [fullName, description].join(" ").toLowerCase();
  if (!prose) return false;
  for (const keyword of EMERGING_KEYWORDS) {
    let index = prose.indexOf(keyword);
    while (index !== -1) {
      const before = index === 0 ? "" : prose[index - 1];
      const after = prose[index + keyword.length] ?? "";
      const leftOk = before === "" || TOKEN_BOUNDARY.test(before);
      const rightOk = after === "" || TOKEN_BOUNDARY.test(after);
      if (leftOk && rightOk) return true;
      index = prose.indexOf(keyword, index + 1);
    }
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * Numbers and dates
 * ------------------------------------------------------------------ */

const MS_PER_DAY = 86_400_000;

/** ISO 8601, so that "1" is not silently read as a date. */
const ISO_PATTERN =
  /^(\d{4})-(\d\d)-(\d\d)(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(?:Z|([+-])([01]\d|2[0-3]):([0-5]\d))?)?$/i;

/** Epoch milliseconds, or NaN. */
function parseIso(value: unknown): number {
  const match = typeof value === "string" ? ISO_PATTERN.exec(value) : null;
  if (!match) return Number.NaN;
  const month = Number(match[2]);
  const day = Number(match[3]);
  const midnight = Date.UTC(Number(match[1]), month - 1, day);
  if (month < 1 || month > 12 || day < 1) return Number.NaN;
  if (day > 28 && new Date(midnight).getUTCDate() !== day) return Number.NaN;
  const minutes = Number(match[4] ?? 0) * 60 + Number(match[5] ?? 0);
  const offset = match[8] ? Number(match[9]) * 60 + Number(match[10]) : 0;
  const fraction = match[7] ? Math.floor(Number(`0.${match[7]}`) * 1000 + 1e-6) : 0;
  return (
    midnight +
    (minutes - (match[8] === "-" ? -offset : offset)) * 60_000 +
    Number(match[6] ?? 0) * 1000 +
    fraction
  );
}

/** The reference date of the call, in epoch milliseconds. */
function resolveNow(value: Date | string | undefined): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof value === "string") {
    const ms = parseIso(value);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

/** A star count that is always a finite, non-negative integer. */
export function normalizeLearningPathStars(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return Math.floor(value);
}

/* ------------------------------------------------------------------ *
 * Internal shape
 * ------------------------------------------------------------------ */

interface Candidate {
  fullName: string;
  stars: number;
  language: string | null;
  stage: LearningStageId;
  estimatedMinutes: number;
}

/**
 * Reading time per stage. Every value is one of 20, 45, 60 and 90 minutes, so
 * a reader can plan the path in familiar chunks.
 */
function estimateMinutes(stage: LearningStageId, stars: number): number {
  switch (stage) {
    case "foundations":
      return stars >= 2000 ? 60 : 45;
    case "core":
      return 90;
    case "deep_dive":
      return stars >= 1000 ? 60 : 45;
    case "emerging":
      return 20;
  }
}

/**
 * Reads a list of topics or tags, keeping only the strings.
 */
function readStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") out.push(item);
  }
  return out;
}

/**
 * Validates a repository reference. Returns null for anything that is not a
 * plain "owner/repo", including credential-shaped names.
 */
function readFullName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return null;
  if (trimmed.indexOf("/", slash + 1) !== -1) return null;
  const owner = trimmed.slice(0, slash);
  const repo = trimmed.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo)) return null;
  if (repo === "." || repo === "..") return null;
  const ownerKey = owner.toLowerCase();
  const repoKey = repo.toLowerCase();
  if (FORBIDDEN_KEYS.has(ownerKey) || FORBIDDEN_KEYS.has(repoKey)) return null;
  if (looksLikeSecret(trimmed)) return null;
  return `${owner}/${repo}`;
}

/**
 * Splits the limit over the stages, so that no stage of a long shelf is
 * silently swallowed by the stage before it. Every non-empty stage keeps at
 * least one slot when the limit allows it; the rest is shared in proportion to
 * the size of the stage.
 */
export function allocateLearningPathSlots(counts: readonly number[], limit: number): number[] {
  const sizes = counts.map((value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0));
  const slots = sizes.map(() => 0);
  const budget = Math.max(0, Math.floor(limit));
  if (budget === 0) return slots;
  const filled = sizes.map((size) => size > 0);
  const nonEmpty = filled.filter(Boolean).length;
  if (budget < nonEmpty) {
    let left = budget;
    for (let index = 0; index < sizes.length && left > 0; index++) {
      if (!filled[index]) continue;
      slots[index] = 1;
      left--;
    }
    return slots;
  }
  for (let index = 0; index < sizes.length; index++) {
    if (filled[index]) slots[index] = 1;
  }
  let remaining = budget - nonEmpty;
  let guard = 0;
  while (remaining > 0 && guard++ < 100_000) {
    let best = -1;
    let bestShare = -1;
    for (let index = 0; index < sizes.length; index++) {
      if (slots[index] >= sizes[index]) continue;
      const share = (sizes[index] - slots[index]) / sizes[index];
      if (share > bestShare) {
        bestShare = share;
        best = index;
      }
    }
    if (best < 0) break;
    slots[best] += 1;
    remaining--;
  }
  return slots;
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

/**
 * Builds the four-stage learning path of a topic shelf.
 */
export function buildTopicLearningPath(
  repos: readonly LearningPathRepoInput[],
  options: LearningPathOptions = {},
): TopicLearningPathReport {
  const locale = resolveLearningPathLocale(options.locale);
  const labels = LABELS[locale];
  const topicLabel = sanitizePlainText(options.topicLabel, 120) || labels.defaultTopic;
  const includeArchived = options.includeArchived === true;
  const rawLimit =
    typeof options.maxSteps === "number" && Number.isFinite(options.maxSteps)
      ? Math.floor(options.maxSteps)
      : LEARNING_PATH_DEFAULT_MAX_STEPS;
  const limit = Math.min(
    LEARNING_PATH_MAX_STEPS,
    Math.max(LEARNING_PATH_MIN_STEPS, rawLimit),
  );
  const nowMs = resolveNow(options.now);

  const list = Array.isArray(repos) ? repos : [];
  const totalReposConsidered = list.length;

  let skippedArchivedCount = 0;
  const seen = new Set<string>();
  const classified: Candidate[] = [];

  for (const repo of list) {
    if (!repo || typeof repo !== "object") continue;
    if (repo.archived === true && !includeArchived) {
      skippedArchivedCount += 1;
      continue;
    }
    const fullName = readFullName(repo.fullName);
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const description = sanitizePlainText(repo.description, 600);
    const topics = readStringList(repo.topics);
    const tags = readStringList(repo.tags);
    const stars = normalizeLearningPathStars(repo.stars);
    const language = sanitizePlainText(repo.language, 40) || null;

    const pushedMs = parseIso(repo.pushedAt);
    const active =
      Number.isFinite(pushedMs) &&
      nowMs - pushedMs <= LEARNING_PATH_RECENT_WINDOW_DAYS * MS_PER_DAY &&
      pushedMs - nowMs <= LEARNING_PATH_RECENT_WINDOW_DAYS * MS_PER_DAY;

    let stage: LearningStageId;
    if (hasFoundationSignal(fullName, description, topics)) {
      stage = "foundations";
    } else if (
      (stars < LEARNING_PATH_EMERGING_STAR_CEILING && active) ||
      hasEmergingSignal(fullName, description, topics, tags)
    ) {
      stage = "emerging";
    } else if (
      stars >= LEARNING_PATH_CORE_STAR_FLOOR ||
      (stars >= LEARNING_PATH_CORE_STAR_FLOOR_LOW &&
        (repo.hasHomepage === true || active))
    ) {
      stage = "core";
    } else {
      stage = "deep_dive";
    }

    classified.push({
      fullName,
      stars,
      language,
      stage,
      estimatedMinutes: estimateMinutes(stage, stars),
    });
  }

  const byStage = new Map<LearningStageId, Candidate[]>();
  for (const stage of LEARNING_STAGE_ORDER) byStage.set(stage, []);
  for (const candidate of classified) {
    byStage.get(candidate.stage)?.push(candidate);
  }

  const compareCandidates = (a: Candidate, b: Candidate): number => {
    if (a.stars !== b.stars) return b.stars - a.stars;
    return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
  };
  for (const stage of LEARNING_STAGE_ORDER) {
    byStage.get(stage)?.sort(compareCandidates);
  }

  const slots = allocateLearningPathSlots(
    LEARNING_STAGE_ORDER.map((stage) => byStage.get(stage)?.length ?? 0),
    limit,
  );

  const stages: LearningPathStageGroup[] = [];
  let order = 0;
  let totalEstimatedMinutes = 0;
  let includedCount = 0;

  LEARNING_STAGE_ORDER.forEach((stageId, index) => {
    const all = byStage.get(stageId) ?? [];
    const steps: LearningPathStep[] = [];
    for (const candidate of all.slice(0, slots[index] ?? 0)) {
      order += 1;
      steps.push({
        order,
        fullName: candidate.fullName,
        stage: stageId,
        estimatedMinutes: candidate.estimatedMinutes,
        stars: candidate.stars,
        language: candidate.language,
        rationale: labels.rationales[stageId],
      });
    }
    const estimatedMinutes = steps.reduce((sum, step) => sum + step.estimatedMinutes, 0);
    totalEstimatedMinutes += estimatedMinutes;
    includedCount += steps.length;
    stages.push({
      stage: stageId,
      title: labels.stageTitles[stageId],
      description: labels.stageDescriptions[stageId],
      estimatedMinutes,
      steps,
    });
  });

  const summaryText =
    includedCount > 0
      ? fillTemplate(labels.summary, {
          topic: topicLabel,
          count: String(includedCount),
          minutes: String(totalEstimatedMinutes),
        })
      : fillTemplate(labels.summaryEmpty, { topic: topicLabel });

  return {
    locale,
    topicLabel,
    totalReposConsidered,
    skippedArchivedCount,
    includedCount,
    totalEstimatedMinutes,
    stages,
    summaryText,
  };
}

/**
 * Fills a label template. Unknown placeholders are left alone.
 */
function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? values[key] : match,
  );
}

/* ------------------------------------------------------------------ *
 * Markdown syllabus
 * ------------------------------------------------------------------ */

/**
 * Writes the learning path as a Markdown syllabus that can be dropped into a
 * weekend reading list or shared with a team.
 *
 * The document only prints standard repository links, escapes every free text
 * and masks credential-shaped content.
 */
export function formatLearningPathMarkdown(report: TopicLearningPathReport): string {
  const locale = resolveLearningPathLocale(report?.locale);
  const labels = LABELS[locale];
  const topic = escapeLearningPathMarkdown(report.topicLabel);
  const lines: string[] = [];

  lines.push(`# ${fillTemplate(labels.docTitle, { topic })}`);
  lines.push("");
  lines.push(escapeLearningPathMarkdown(report.summaryText));
  lines.push("");

  const stages = Array.isArray(report.stages) ? report.stages : [];
  stages.forEach((group, index) => {
    lines.push(
      `## ${fillTemplate(labels.stageLabel, { n: String(index + 1) })} · ${escapeLearningPathMarkdown(group.title)}`,
    );
    lines.push("");
    lines.push(escapeLearningPathMarkdown(group.description));
    lines.push("");
    lines.push(`- ${labels.estimated}: ${group.estimatedMinutes} ${labels.minutesUnit}`);
    lines.push(`- ${labels.projects}: ${group.steps.length}`);
    lines.push("");
    if (!group.steps || group.steps.length === 0) {
      lines.push(labels.emptyStage);
      lines.push("");
      return;
    }
    for (const step of group.steps) {
      const meta: string[] = [`${step.estimatedMinutes} ${labels.minutesUnit}`];
      meta.push(`${labels.stars}: ${step.stars}`);
      if (step.language) meta.push(`${labels.language}: ${escapeLearningPathMarkdown(step.language)}`);
      lines.push(
        `${step.order}. **[${step.fullName}](https://github.com/${step.fullName})** — ${meta.join(" · ")}`,
      );
      lines.push(`   ${escapeLearningPathMarkdown(step.rationale)}`);
    }
    lines.push("");
  });

  return maskLearningPathSecrets(lines.join("\n"));
}
