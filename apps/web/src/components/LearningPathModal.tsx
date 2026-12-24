/**
 * Learning path studio: turn a topic's starred projects into a four-stage
 * reading curriculum.
 *
 * The dialog is presentation only. The caller runs the learning path builder
 * and hands over the report as plain data; the dialog shows the four stages
 * (foundations → core → deep dive → emerging), the estimated reading time, and
 * the actions that turn a stage into a weekend reading queue entry.
 *
 * It mirrors the shapes of the core learning path builder without importing
 * it, and keeps its own five-locale copy, so the surface can ship on its own.
 *
 * Everything untrusted (topic labels, stage prose, rationales) is rendered as
 * React text nodes only, so no markup from the report ever reaches the DOM as
 * HTML. The built-in Markdown fallback only ever links to
 * `https://github.com/owner/repo`.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, Star, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

export type LearningStageId = "foundations" | "core" | "deep_dive" | "emerging";

export interface LearningPathStepView {
  order: number;
  fullName: string;
  stage: LearningStageId;
  estimatedMinutes: number;
  stars: number;
  language: string | null;
  rationale: string;
}

export interface LearningPathStageGroupView {
  stage: LearningStageId;
  title: string;
  description: string;
  estimatedMinutes: number;
  steps: readonly LearningPathStepView[];
}

export interface TopicLearningPathReportView {
  topicLabel: string;
  totalReposConsidered: number;
  skippedArchivedCount: number;
  includedCount: number;
  totalEstimatedMinutes: number;
  stages: readonly LearningPathStageGroupView[];
  summaryText?: string;
}

export interface LearningPathModalProps {
  open: boolean;
  locale?: string;
  report: TopicLearningPathReportView;
  /** Controls of the host, shown above the overview. */
  toolbar?: ReactNode;
  /** Called with the `owner/repo` of a step the reader clicked. */
  onSelectRepo?: (fullName: string) => void;
  /**
   * Called with a stage and the repositories it holds, for the reading queue. A returned text
   * says what really happened and replaces the standard confirmation.
   */
  onAddStageToQueue?: (
    stage: LearningStageId,
    repoFullNames: readonly string[],
  ) => string | void;
  /** Lets the host build the Markdown itself; the dialog falls back to its own. */
  onFormatMarkdown?: (report: TopicLearningPathReportView) => string;
  /** Without it, the dialog writes to the clipboard itself. */
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  /** Without it, the dialog downloads the Markdown itself. */
  onDownloadMarkdown?: (markdown: string, filename: string) => void;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const LEARNING_PATH_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type LearningPathLocale = (typeof LEARNING_PATH_LOCALES)[number];

/** The four stages, in the order the curriculum is meant to be read. */
export const LEARNING_PATH_STAGE_ORDER: readonly LearningStageId[] = [
  "foundations",
  "core",
  "deep_dive",
  "emerging",
];

export interface LearningPathStrings {
  title: string;
  close: string;
  subtitle: string;
  /** Label of the topic row in the overview. */
  topic: string;
  /** Used when the report carries no topic label at all. */
  topicFallback: string;
  /** How many steps made it into the path. */
  included: string;
  /** How many archived repositories were left out. */
  skipped: string;
  /** The whole reading time of the path. */
  totalTime: string;
  /** The one-paragraph summary of the path. */
  summary: string;
  hours: (hours: number) => string;
  minutes: (minutes: number) => string;
  duration: (hours: number, minutes: number) => string;
  /** Accessible name of the stage filter row. */
  filterLabel: string;
  /** Visible label of the "no filter" capsule. */
  all: string;
  stageName: Record<LearningStageId, string>;
  /** How many steps a capsule holds. */
  steps: (count: number) => string;
  /** Visible label of the "queue this stage" button. */
  addStage: string;
  /** Confirmation after a stage was handed to the reading queue. */
  queued: string;
  copyMarkdown: string;
  copied: string;
  copyFailed: string;
  downloadMarkdown: string;
  downloaded: string;
  downloadFailed: string;
  /** Shown when the topic has no path yet. */
  empty: string;
  emptyHint: string;
  /** Accessible name of a repository button. */
  repoLabel: (fullName: string) => string;
  /** Accessible name of a step row. */
  stepLabel: (order: number) => string;
  /** Accessible name of the language badge. */
  language: string;
  /** Shown when the language of a repository is unknown. */
  unknownLanguage: string;
  stars: (count: number) => string;
}

export const LEARNING_PATH_STRINGS: Record<LearningPathLocale, LearningPathStrings> = {
  "zh-TW": {
    title: "學習路徑工作室",
    close: "關閉學習路徑工作室",
    subtitle: "把這個主題的星標專案整理成四階段課綱：基礎入門 → 核心框架 → 實戰生態 → 前沿探索。",
    topic: "主題",
    topicFallback: "未命名主題",
    included: "收錄步驟",
    skipped: "已排除封存",
    totalTime: "總預估研讀時數",
    summary: "課綱摘要",
    hours: (h) => `${h} 小時`,
    minutes: (m) => `${m} 分鐘`,
    duration: (h, m) => (h > 0 ? `${h} 小時 ${m} 分鐘` : `${m} 分鐘`),
    filterLabel: "依階段篩選",
    all: "全部",
    stageName: {
      foundations: "基礎入門",
      core: "核心框架",
      deep_dive: "實戰生態",
      emerging: "前沿探索",
    },
    steps: (n) => `${n} 步`,
    addStage: "加入本階段至研讀清單",
    queued: "已加入研讀清單",
    copyMarkdown: "複製 Markdown 課綱",
    copied: "已複製課綱",
    copyFailed: "複製失敗，請允許使用剪貼簿。",
    downloadMarkdown: "下載課綱（.md）",
    downloaded: "已開始下載",
    downloadFailed: "下載失敗，請再試一次。",
    empty: "這個主題還沒有學習路徑",
    emptyHint: "先收藏幾個相關的星標專案，再回來整理課綱。",
    repoLabel: (name) => `開啟專案：${name}`,
    stepLabel: (n) => `步驟 ${n}`,
    language: "語言",
    unknownLanguage: "未知語言",
    stars: (n) => `${n} 星`,
  },
  "zh-CN": {
    title: "学习路径工作室",
    close: "关闭学习路径工作室",
    subtitle: "把这个主题的星标项目整理成四阶段课纲：基础入门 → 核心框架 → 实战生态 → 前沿探索。",
    topic: "主题",
    topicFallback: "未命名主题",
    included: "收录步骤",
    skipped: "已排除封存",
    totalTime: "总预估研读时长",
    summary: "课纲摘要",
    hours: (h) => `${h} 小时`,
    minutes: (m) => `${m} 分钟`,
    duration: (h, m) => (h > 0 ? `${h} 小时 ${m} 分钟` : `${m} 分钟`),
    filterLabel: "按阶段筛选",
    all: "全部",
    stageName: {
      foundations: "基础入门",
      core: "核心框架",
      deep_dive: "实战生态",
      emerging: "前沿探索",
    },
    steps: (n) => `${n} 步`,
    addStage: "加入本阶段至研读清单",
    queued: "已加入研读清单",
    copyMarkdown: "复制 Markdown 课纲",
    copied: "已复制课纲",
    copyFailed: "复制失败，请允许使用剪贴板。",
    downloadMarkdown: "下载课纲（.md）",
    downloaded: "已开始下载",
    downloadFailed: "下载失败，请重试。",
    empty: "这个主题还没有学习路径",
    emptyHint: "先收藏几个相关的星标项目，再回来整理课纲。",
    repoLabel: (name) => `打开项目：${name}`,
    stepLabel: (n) => `步骤 ${n}`,
    language: "语言",
    unknownLanguage: "未知语言",
    stars: (n) => `${n} 星`,
  },
  en: {
    title: "Learning path studio",
    close: "Close learning path studio",
    subtitle:
      "Turn a topic's starred projects into a four-stage curriculum: foundations, core, practice and frontier.",
    topic: "Topic",
    topicFallback: "Untitled topic",
    included: "Steps included",
    skipped: "Archived excluded",
    totalTime: "Estimated reading time",
    summary: "Path summary",
    hours: (h) => `${h} h`,
    minutes: (m) => `${m} min`,
    duration: (h, m) => (h > 0 ? `${h} h ${m} min` : `${m} min`),
    filterLabel: "Filter by stage",
    all: "All",
    stageName: {
      foundations: "Foundations",
      core: "Core framework",
      deep_dive: "Practice & ecosystem",
      emerging: "Frontier exploration",
    },
    steps: (n) => `${n} ${n === 1 ? "step" : "steps"}`,
    addStage: "Add this stage to the reading queue",
    queued: "Added to the reading queue",
    copyMarkdown: "Copy Markdown curriculum",
    copied: "Curriculum copied",
    copyFailed: "Could not copy. Allow clipboard access and try again.",
    downloadMarkdown: "Download curriculum (.md)",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
    empty: "This topic has no learning path yet",
    emptyHint: "Star a few related projects first, then come back and build the curriculum.",
    repoLabel: (name) => `Open project: ${name}`,
    stepLabel: (n) => `Step ${n}`,
    language: "Language",
    unknownLanguage: "Unknown language",
    stars: (n) => `${n} stars`,
  },
  ja: {
    title: "学習パススタジオ",
    close: "学習パススタジオを閉じる",
    subtitle:
      "テーマのスターしたリポジトリを 4 段階のカリキュラムに整理します。基礎 → コア → 実践 → 最前線。",
    topic: "テーマ",
    topicFallback: "無題のテーマ",
    included: "収録ステップ",
    skipped: "アーカイブ除外",
    totalTime: "想定読了時間",
    summary: "パスの概要",
    hours: (h) => `${h} 時間`,
    minutes: (m) => `${m} 分`,
    duration: (h, m) => (h > 0 ? `${h} 時間 ${m} 分` : `${m} 分`),
    filterLabel: "段階で絞り込む",
    all: "すべて",
    stageName: {
      foundations: "基礎入門",
      core: "コアフレームワーク",
      deep_dive: "実践とエコシステム",
      emerging: "最前線の探索",
    },
    steps: (n) => `${n} ステップ`,
    addStage: "この段階を読書キューに追加",
    queued: "読書キューに追加しました",
    copyMarkdown: "Markdown カリキュラムをコピー",
    copied: "カリキュラムをコピーしました",
    copyFailed: "コピーできませんでした。クリップボードの使用を許可してください。",
    downloadMarkdown: "カリキュラムをダウンロード（.md）",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
    empty: "このテーマにはまだ学習パスがありません",
    emptyHint: "関連するプロジェクトをまずスターしてから、カリキュラムを作りましょう。",
    repoLabel: (name) => `プロジェクトを開く: ${name}`,
    stepLabel: (n) => `ステップ ${n}`,
    language: "言語",
    unknownLanguage: "不明な言語",
    stars: (n) => `${n} スター`,
  },
  ko: {
    title: "학습 경로 스튜디오",
    close: "학습 경로 스튜디오 닫기",
    subtitle:
      "주제의 스타 프로젝트 네 단계로 정리하세요. 기초 → 핵심 → 실전 → 최전선.",
    topic: "주제",
    topicFallback: "제목 없는 주제",
    included: "포함 단계",
    skipped: "보관 제외",
    totalTime: "예상 학습 시간",
    summary: "경로 요약",
    hours: (h) => `${h} 시간`,
    minutes: (m) => `${m} 분`,
    duration: (h, m) => (h > 0 ? `${h} 시간 ${m} 분` : `${m} 분`),
    filterLabel: "단계로 거르기",
    all: "전체",
    stageName: {
      foundations: "기초 입문",
      core: "핵심 프레임워크",
      deep_dive: "실전과 생태계",
      emerging: "최전선 탐색",
    },
    steps: (n) => `${n} 단계`,
    addStage: "이 단계를 독서 큐에 추가",
    queued: "독서 큐에 추가했습니다",
    copyMarkdown: "Markdown 커리큘럼 복사",
    copied: "커리큘럼을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 사용을 허용하세요.",
    downloadMarkdown: "커리큘럼 다운로드(.md)",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
    empty: "이 주제에는 아직 학습 경로가 없습니다",
    emptyHint: "관련 프로젝트를 먼저 스타한 뒤 커리큘럼을 만들어 보세요.",
    repoLabel: (name) => `프로젝트 열기: ${name}`,
    stepLabel: (n) => `${n}단계`,
    language: "언어",
    unknownLanguage: "알 수 없는 언어",
    stars: (n) => `${n} 스타`,
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveLearningPathLocale(input: unknown): LearningPathLocale {
  if (typeof input !== "string") return "en";
  const tag = input.trim().replace(/_/g, "-").toLowerCase();
  const [language, ...subtags] = tag.split("-");
  if (language === "zh") {
    if (subtags.includes("hans")) return "zh-CN";
    return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
  }
  return language === "ja" || language === "ko" ? language : "en";
}

/* -------------------------------------------------------------------------- */
/* Numbers, names and links                                                   */
/* -------------------------------------------------------------------------- */

/** A whole, non-negative number; anything else becomes zero. */
export function safeLearningPathNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Reading time as hours and minutes, never negative and never `NaN`. */
export function formatLearningPathDuration(
  totalMinutes: unknown,
): { hours: number; minutes: number } {
  const safe = safeLearningPathNumber(totalMinutes);
  return { hours: Math.floor(safe / 60), minutes: safe % 60 };
}

/** GitHub owner and repository names, as they appear in `fullName`. */
const REPO_FULL_NAME = /^[A-Za-z0-9-]{1,100}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** True when the name can form a safe `https://github.com/owner/repo` link. */
export function isLearningPathRepoFullName(value: unknown): value is string {
  return typeof value === "string" && REPO_FULL_NAME.test(value);
}

/** The GitHub page of a repository, or null when the name is not usable. */
export function learningPathRepoUrl(fullName: string): string | null {
  if (!isLearningPathRepoFullName(fullName)) return null;
  return `https://github.com/${fullName}`;
}

/* -------------------------------------------------------------------------- */
/* Credential masking                                                         */
/* -------------------------------------------------------------------------- */

/** Written in place of anything that looks like a credential. */
export const LEARNING_PATH_REDACTED = "[REDACTED]";

/**
 * Credential shapes that must never reach a curriculum. The bounds are
 * deliberately loose: a false positive costs one word, a miss leaks a key that
 * is still valid.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{6,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g,
  /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];

/** Replaces credential-shaped text with the placeholder. */
export function maskLearningPathSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) return "";
  let masked = text;
  for (const pattern of SECRET_PATTERNS) {
    masked = masked.replace(pattern, LEARNING_PATH_REDACTED);
  }
  return masked;
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                   */
/* -------------------------------------------------------------------------- */

/** Untrusted text as literal Markdown. */
const markdownText = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]{}()#|~]/g, "\\$&");

/**
 * Masked first, escaped second: a credential is still recognisable in raw
 * text, and the placeholder stays readable after the escape pass.
 */
function safeMarkdownText(text: string): string {
  const escaped = markdownText(maskLearningPathSecrets(typeof text === "string" ? text : ""));
  // The placeholder is markup, not prose: keep it readable.
  return escaped.split(markdownText(LEARNING_PATH_REDACTED)).join(LEARNING_PATH_REDACTED);
}

/** A file name that is valid on every desktop system and keeps CJK titles readable. */
export function learningPathFilename(topicLabel: string): string {
  const slug = Array.from(
    (typeof topicLabel === "string" ? topicLabel : "")
      .replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"/\\|?*]+/gu, " ")
      .trim()
      .replace(/[\s.]+/g, "-")
      .replace(/^-+/, ""),
  )
    .slice(0, 60)
    .join("")
    .replace(/-+$/, "");
  return `${slug || "asterism"}-learning-path.md`;
}

/**
 * The built-in curriculum: plain Markdown, no dependency, and only links that
 * point at `https://github.com/owner/repo`.
 */
export function buildLearningPathMarkdown(
  report: TopicLearningPathReportView,
  locale?: string | null,
): string {
  const t = LEARNING_PATH_STRINGS[resolveLearningPathLocale(locale)];
  const stages = Array.isArray(report?.stages) ? report.stages : [];
  const lines: string[] = [];

  const topic = typeof report?.topicLabel === "string" ? report.topicLabel.trim() : "";
  lines.push(`# ${safeMarkdownText(topic) || t.topicFallback}`);
  lines.push("");
  lines.push(`- ${t.included}: ${safeLearningPathNumber(report?.includedCount)}`);
  lines.push(`- ${t.skipped}: ${safeLearningPathNumber(report?.skippedArchivedCount)}`);
  const total = formatLearningPathDuration(report?.totalEstimatedMinutes);
  lines.push(`- ${t.totalTime}: ${t.duration(total.hours, total.minutes)}`);

  const summary = typeof report?.summaryText === "string" ? report.summaryText.trim() : "";
  if (summary) {
    lines.push("");
    lines.push(`## ${t.summary}`);
    lines.push("");
    lines.push(safeMarkdownText(summary));
  }

  let order = 0;
  for (const stage of LEARNING_PATH_STAGE_ORDER) {
    const group = stages.find((candidate) => candidate?.stage === stage);
    const steps = Array.isArray(group?.steps) ? group.steps : [];
    if (!group || steps.length === 0) continue;
    lines.push("");
    lines.push(`## ${safeMarkdownText(group.title || t.stageName[stage])}`);
    lines.push("");
    if (group.description) lines.push(safeMarkdownText(group.description));
    lines.push("");
    for (const step of steps) {
      order += 1;
      const name = typeof step?.fullName === "string" ? step.fullName : "";
      const label = safeMarkdownText(name);
      const link = learningPathRepoUrl(name) ? `[${label}](${learningPathRepoUrl(name)})` : label;
      const minutes = safeLearningPathNumber(step?.estimatedMinutes);
      const language =
        typeof step?.language === "string" && step.language.trim() ? step.language.trim() : t.unknownLanguage;
      const stars = safeLearningPathNumber(step?.stars);
      const rationale = typeof step?.rationale === "string" ? step.rationale.trim() : "";
      lines.push(
        `- **#${order}** ${link} — ${t.minutes(minutes)} · ${safeMarkdownText(language)} · ${t.stars(
          stars,
        )}${rationale ? ` — ${safeMarkdownText(rationale)}` : ""}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

const ACTION_CLASS = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";
const CHIP = "badge-subtle max-w-full";

type Status = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

type StageFilter = LearningStageId | "all";

interface StageModel {
  stage: LearningStageId;
  title: string;
  description: string;
  estimatedMinutes: number;
  steps: readonly LearningPathStepView[];
  /** The position of each step in the whole path, starting at 1. */
  numbers: readonly number[];
}

function toStageModels(stages: readonly LearningPathStageGroupView[] | undefined): StageModel[] {
  const safeStages = Array.isArray(stages) ? stages : [];
  // The path is read in stage order, whatever order the builder wrote.
  const ordered = LEARNING_PATH_STAGE_ORDER.map((stage) =>
    safeStages.find((group) => group?.stage === stage),
  ).filter((group): group is LearningPathStageGroupView => Boolean(group));

  // Steps are numbered across the whole path, so the numbers stay 1..N.
  let counter = 0;
  return ordered.map((group) => {
    const steps = Array.isArray(group.steps) ? group.steps : [];
    const entries = steps
      .map((step) => ({ step, number: ++counter }))
      .sort((a, b) => {
        const orderA = Number.isFinite(a.step?.order) ? a.step.order : a.number;
        const orderB = Number.isFinite(b.step?.order) ? b.step.order : b.number;
        return orderA - orderB;
      });
    return {
      stage: group.stage,
      title: typeof group.title === "string" ? group.title : "",
      description: typeof group.description === "string" ? group.description : "",
      estimatedMinutes: safeLearningPathNumber(group.estimatedMinutes),
      steps: entries.map((entry) => entry.step),
      numbers: entries.map((entry) => entry.number),
    };
  });
}

export function LearningPathModal({ open, ...props }: LearningPathModalProps) {
  // Mounting per opening restores the safe defaults (the "all" filter) every time.
  return open ? <LearningPathDialog {...props} /> : null;
}

function LearningPathDialog({
  locale,
  report,
  toolbar,
  onSelectRepo,
  onAddStageToQueue,
  onFormatMarkdown,
  onCopyMarkdown,
  onDownloadMarkdown,
  onClose,
}: Omit<LearningPathModalProps, "open">) {
  const activeLocale = resolveLearningPathLocale(locale);
  const t = LEARNING_PATH_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  const [filter, setFilter] = useState<StageFilter>("all");
  const [status, setStatus] = useState<Status | null>(null);
  /** Tied to its report, so it disappears together with the path it is about. */
  const [queued, setQueued] = useState<{
    report: TopicLearningPathReportView;
    stage: LearningStageId;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const stages = useMemo(() => toStageModels(report?.stages), [report?.stages]);
  const stepCount = useMemo(
    () => stages.reduce((sum, stage) => sum + stage.steps.length, 0),
    [stages],
  );
  const isEmpty = safeLearningPathNumber(report?.includedCount) === 0 || stepCount === 0;

  const visibleStages = useMemo(
    () =>
      (filter === "all" ? stages : stages.filter((stage) => stage.stage === filter)).filter(
        (stage) => stage.steps.length > 0,
      ),
    [filter, stages],
  );

  const counts = useMemo(() => {
    const map = new Map<LearningStageId, number>();
    for (const stage of stages) map.set(stage.stage, stage.steps.length);
    return map;
  }, [stages]);

  const markdown = useMemo(() => {
    try {
      const custom = onFormatMarkdown?.(report);
      if (typeof custom === "string" && custom.trim().length > 0) return custom;
    } catch {
      // A host formatter that throws must not take the dialog down.
    }
    return buildLearningPathMarkdown(report, activeLocale);
  }, [onFormatMarkdown, report, activeLocale]);

  const filename = useMemo(() => learningPathFilename(report?.topicLabel ?? ""), [report?.topicLabel]);
  const total = formatLearningPathDuration(report?.totalEstimatedMinutes);
  const topic = typeof report?.topicLabel === "string" ? report.topicLabel.trim() : "";

  const copyCurriculum = async () => {
    if (isEmpty) return;
    try {
      if (onCopyMarkdown) await onCopyMarkdown(markdown);
      else await navigator.clipboard.writeText(markdown);
      setStatus("copied");
    } catch {
      setStatus("copyFailed");
    }
  };

  const downloadCurriculum = () => {
    if (isEmpty) return;
    try {
      if (onDownloadMarkdown) onDownloadMarkdown(markdown, filename);
      else
        downloadTextFile({
          filename,
          content: markdown,
          mimeType: "text/markdown;charset=utf-8",
        });
      setStatus("downloaded");
    } catch {
      setStatus("downloadFailed");
    }
  };

  const queueStage = (stage: LearningStageId, repos: readonly string[]) => {
    if (!onAddStageToQueue || repos.length === 0) return;
    const message = onAddStageToQueue(stage, repos) || t.queued;
    setQueued({ report, stage, message });
  };

  const filters: { id: StageFilter; label: string; count: number }[] = [
    { id: "all", label: t.all, count: stepCount },
    ...LEARNING_PATH_STAGE_ORDER.map((stage) => ({
      id: stage as StageFilter,
      label: t.stageName[stage],
      count: counts.get(stage) ?? 0,
    })),
  ];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-heading`}
        lang={activeLocale}
        data-testid="learning-path-dialog"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[960px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-heading`}
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
            {t.subtitle}
          </p>

          {toolbar}

          <div
            data-testid="learning-path-overview"
            className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3"
            style={{ background: "var(--surface-subtle)" }}
          >
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                {t.topic}
              </span>
              <span
                data-testid="learning-path-topic"
                className="min-w-0 break-words text-[13.5px] font-semibold"
                style={{ color: "var(--ink)" }}
              >
                {topic || t.topicFallback}
              </span>
            </div>
            <dl className="m-0 flex flex-wrap gap-2">
              <div
                className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                style={{ background: "var(--surface-active)" }}
              >
                <dt style={{ color: "var(--ink-muted)" }}>{t.included}</dt>
                <dd className="tabular m-0 font-semibold" style={{ color: "var(--ink)" }}>
                  {safeLearningPathNumber(report?.includedCount)}
                </dd>
              </div>
              <div
                className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                style={{ background: "var(--surface-active)" }}
              >
                <dt style={{ color: "var(--ink-muted)" }}>{t.skipped}</dt>
                <dd className="tabular m-0 font-semibold" style={{ color: "var(--ink)" }}>
                  {safeLearningPathNumber(report?.skippedArchivedCount)}
                </dd>
              </div>
              <div
                className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                style={{ background: "var(--surface-active)" }}
              >
                <dt style={{ color: "var(--ink-muted)" }}>{t.totalTime}</dt>
                <dd
                  data-testid="learning-path-total-time"
                  className="tabular m-0 font-semibold"
                  style={{ color: "var(--ink)" }}
                >
                  {t.duration(total.hours, total.minutes)}
                </dd>
              </div>
            </dl>
            {report?.summaryText ? (
              <p
                data-testid="learning-path-summary"
                className="m-0 text-[12.5px] leading-[1.6]"
                style={{ color: "var(--ink-secondary)" }}
              >
                {report.summaryText}
              </p>
            ) : null}
          </div>

          <div
            role="group"
            aria-label={t.filterLabel}
            data-testid="learning-path-filters"
            className="flex min-w-0 flex-wrap gap-1.5"
          >
            {filters.map((entry) => {
              const pressed = filter === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setFilter(entry.id)}
                  aria-pressed={pressed}
                  data-stage-filter={entry.id}
                  className={`flex h-8 max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] border border-solid px-2.5 text-[12px] ${
                    pressed ? "font-semibold" : ""
                  }`}
                  style={{
                    borderColor: pressed ? "var(--border-strong)" : "var(--border)",
                    background: pressed ? "var(--accent-soft)" : "transparent",
                    color: pressed ? "var(--ink)" : "var(--ink-muted)",
                  }}
                >
                  <span className="min-w-0 truncate">{entry.label}</span>
                  <span className="tabular shrink-0" style={{ color: pressed ? "var(--ink-secondary)" : "var(--ink-faint)" }}>
                    {entry.count}
                  </span>
                </button>
              );
            })}
          </div>

          {isEmpty ? (
            <div
              data-testid="learning-path-empty"
              className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-8 text-center text-[13px] leading-[1.6]"
              style={{ color: "var(--ink-muted)" }}
            >
              <p className="m-0 font-medium" style={{ color: "var(--ink)" }}>
                {t.empty}
              </p>
              <p className="m-0 mt-1">{t.emptyHint}</p>
            </div>
          ) : (
            <div data-testid="learning-path-timeline" className="flex min-w-0 flex-col gap-4">
              {visibleStages.map((stage) => {
                const repos = stage.steps
                  .map((step) => step.fullName)
                  .filter((name): name is string => isLearningPathRepoFullName(name));
                const uniqueRepos = Array.from(new Set(repos));
                const stageTotal = formatLearningPathDuration(stage.estimatedMinutes);
                return (
                  <section
                    key={stage.stage}
                    data-testid={`learning-path-stage-${stage.stage}`}
                    aria-labelledby={`${id}-${stage.stage}`}
                    className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-3"
                    style={{ background: "var(--surface-subtle)" }}
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                      <h3
                        id={`${id}-${stage.stage}`}
                        className="m-0 min-w-0 break-words text-[13px] font-semibold"
                        style={{ color: "var(--ink)" }}
                      >
                        {stage.title || t.stageName[stage.stage]}
                      </h3>
                      <span className="tabular shrink-0 text-[11.5px]" style={{ color: "var(--ink-faint)" }}>
                        {t.duration(stageTotal.hours, stageTotal.minutes)}
                      </span>
                    </div>
                    {stage.description ? (
                      <p className="m-0 text-[12px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
                        {stage.description}
                      </p>
                    ) : null}
                    {onAddStageToQueue ? (
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => queueStage(stage.stage, uniqueRepos)}
                          disabled={uniqueRepos.length === 0}
                          aria-label={`${t.addStage}：${stage.title || t.stageName[stage.stage]}`}
                          data-testid={`learning-path-queue-${stage.stage}`}
                          className={`btn-secondary ${ACTION_CLASS}`}
                        >
                          {t.addStage}
                        </button>
                        {queued?.report === report && queued.stage === stage.stage ? (
                          <span
                            role="status"
                            data-testid="learning-path-queued"
                            className="text-[11.5px]"
                            style={{ color: "var(--status-ok)" }}
                          >
                            {queued.message}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <ol className="m-0 flex list-none flex-col gap-2 p-0">
                      {stage.steps.map((step, index) => {
                        const number = stage.numbers[index] ?? index + 1;
                        const usable = isLearningPathRepoFullName(step.fullName);
                        const minutes = safeLearningPathNumber(step.estimatedMinutes);
                        const language =
                          typeof step.language === "string" && step.language.trim()
                            ? step.language.trim()
                            : t.unknownLanguage;
                        return (
                          <li
                            key={`${stage.stage}-${step.fullName}-${number}`}
                            data-testid="learning-path-step"
                            data-stage={stage.stage}
                            title={t.stepLabel(number)}
                            className="flex min-w-0 flex-col gap-1 border-0 border-t border-solid border-[var(--divider)] pt-2 first:border-t-0 first:pt-0"
                          >
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <span className="tabular shrink-0 font-mono-code text-[11.5px]" style={{ color: "var(--ink-faint)" }}>
                                #{number}
                              </span>
                              {usable && onSelectRepo ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectRepo(step.fullName)}
                                  aria-label={t.repoLabel(step.fullName)}
                                  title={step.fullName}
                                  className="min-w-0 break-all text-left font-mono-code text-[12.5px] underline decoration-dotted underline-offset-2"
                                  style={{ color: "var(--signal-accent)" }}
                                >
                                  {step.fullName}
                                </button>
                              ) : (
                                <span
                                  className="min-w-0 break-all font-mono-code text-[12.5px]"
                                  style={{ color: usable ? "var(--ink-secondary)" : "var(--ink-faint)" }}
                                >
                                  {step.fullName}
                                </span>
                              )}
                              <span className={`${CHIP} tabular shrink-0`}>{t.minutes(minutes)}</span>
                              <span className={`${CHIP} shrink-0`}>{language}</span>
                              <span className={`${CHIP} tabular flex shrink-0 items-center gap-1`}>
                                <Star size={11} aria-hidden="true" />
                                {t.stars(safeLearningPathNumber(step.stars))}
                              </span>
                            </div>
                            {step.rationale ? (
                              <p className="m-0 min-w-0 break-words text-[12px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
                                {step.rationale}
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                );
              })}
            </div>
          )}
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => void copyCurriculum()}
              disabled={isEmpty}
              data-testid="learning-path-copy"
              className={`btn-secondary ${ACTION_CLASS}`}
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {status === "copied" ? t.copied : t.copyMarkdown}
            </button>
            <button
              type="button"
              onClick={downloadCurriculum}
              disabled={isEmpty}
              data-testid="learning-path-download"
              className={`btn-primary ${ACTION_CLASS}`}
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {t.downloadMarkdown}
            </button>
          </div>
          <div className="mt-1.5 min-h-[18px] text-[12px] leading-[1.5]">
            <p
              role="status"
              data-testid="learning-path-status"
              className="m-0"
              style={{
                color:
                  status === "copyFailed" || status === "downloadFailed"
                    ? "var(--status-danger)"
                    : "var(--ink-muted)",
              }}
            >
              {status ? t[status] : ""}
            </p>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
