/**
 * Focus session planner: the weekend reading list turned into a time-boxed
 * study plan.
 *
 * The dialog is presentation only. The caller runs the focus session engine
 * and hands the result over as a plain report; this file mirrors the shape of
 * that engine without importing it, so the plan can ship in five languages
 * without touching the shared dictionaries.
 *
 * Two rules shape everything here:
 *  - nothing the plan shows is built from a string of markup, and
 *  - the exported plan is de-identified: only well formed `owner/repo` pairs
 *    become links, and text that looks like a credential is masked first.
 */

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, DownloadSimple, Play, Timer, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { downloadTextFile } from "../lib/download";

/* -------------------------------------------------------------------------- */
/* Public contract                                                            */
/* -------------------------------------------------------------------------- */

/** How the planner is asked to spend the available minutes. */
export type FocusSessionMode = "balanced" | "quick_wins" | "deep_dive" | "fresh_releases";

/** One project the engine placed in the agenda. */
export interface FocusSessionPickView {
  slotOrder: number;
  fullName: string;
  estimatedMinutes: number;
  startOffsetMinutes: number;
  endOffsetMinutes: number;
  priority: "high" | "normal" | "low";
  reasonText: string;
}

/** The whole plan, as the engine produced it. */
export interface FocusSessionPlanReportView {
  mode: FocusSessionMode;
  modeLabel?: string;
  budgetMinutes: number;
  plannedMinutes: number;
  remainingMinutes: number;
  utilizationPercent: number;
  totalCandidates: number;
  skippedDoneCount: number;
  skippedArchivedCount: number;
  picks: readonly FocusSessionPickView[];
  deferredCount: number;
  summaryText?: string;
}

export interface FocusSessionPlannerModalProps {
  /** The modal is a pure projection of this flag. */
  open: boolean;
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
  /** The time box the reader picked, in minutes. */
  budgetMinutes: number;
  /** The focus mode the reader picked. */
  mode: FocusSessionMode;
  /** The plan to show. */
  report: FocusSessionPlanReportView;
  /** Reports the new time box; the caller re-runs the engine. */
  onBudgetChange: (minutes: number) => void;
  /** Reports the new focus mode; the caller re-runs the engine. */
  onModeChange: (mode: FocusSessionMode) => void;
  /** Opens a project somewhere else in the app. */
  onOpenRepo?: (fullName: string) => void;
  /** Optional formatter: when present it replaces the built-in Markdown. */
  onFormatMarkdown?: (report: FocusSessionPlanReportView) => string;
  /** Optional clipboard writer; the built-in clipboard is used otherwise. */
  onCopyMarkdown?: (markdown: string) => void | Promise<void>;
  /** Optional download writer; the built-in download is used otherwise. */
  onDownloadMarkdown?: (markdown: string, filename: string) => void;
  /** Optional focus timer, shown between the numbers of the plan and its agenda. */
  timer?: ReactNode;
  /** Closes the modal. */
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Options                                                                    */
/* -------------------------------------------------------------------------- */

/** The time boxes a reader can pick. */
export const FOCUS_SESSION_BUDGETS: readonly number[] = [15, 30, 45, 60, 90, 120];

/** The focus modes a reader can pick. */
export const FOCUS_SESSION_MODES: readonly FocusSessionMode[] = [
  "balanced",
  "quick_wins",
  "deep_dive",
  "fresh_releases",
];

/* -------------------------------------------------------------------------- */
/* Localised copy                                                             */
/* -------------------------------------------------------------------------- */

export const FOCUS_SESSION_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type FocusSessionLocale = (typeof FOCUS_SESSION_LOCALES)[number];

export interface FocusSessionStrings {
  title: string;
  subtitle: string;
  close: string;
  budgetLabel: string;
  modeLabel: string;
  utilizationLabel: string;
  plannedLabel: string;
  remainingLabel: string;
  deferredLabel: string;
  candidatesLabel: string;
  skippedDoneLabel: string;
  skippedArchivedLabel: string;
  summaryFallback: string;
  agendaLabel: string;
  agendaEmpty: string;
  agendaEmptyHint: string;
  startFirst: string;
  startFirstHint: string;
  repoTitle: (fullName: string) => string;
  invalidRepo: string;
  priorityLabels: Record<"high" | "normal" | "low", string>;
  modeLabels: Record<FocusSessionMode, string>;
  slotLabel: (start: number, end: number) => string;
  minutesLabel: (minutes: number) => string;
  estimateLabel: (minutes: number) => string;
  copyMarkdown: string;
  downloadMarkdown: string;
  copied: string;
  copyFailed: string;
  downloaded: string;
  downloadFailed: string;
  markdownHeading: string;
  markdownMode: string;
  markdownBudget: string;
  markdownPlanned: string;
  markdownUtilization: string;
  markdownDeferred: string;
  markdownAgenda: string;
  markdownReason: string;
}

export const FOCUS_SESSION_STRINGS: Record<FocusSessionLocale, FocusSessionStrings> = {
  "zh-TW": {
    title: "專注時段排程",
    subtitle: "把週末研讀清單切成一個有時間上限的專注計畫。",
    close: "關閉專注排程",
    budgetLabel: "時間預算",
    modeLabel: "專注模式",
    utilizationLabel: "時間利用率",
    plannedLabel: "已排入",
    remainingLabel: "剩餘",
    deferredLabel: "暫緩",
    candidatesLabel: "候選",
    skippedDoneLabel: "已完成略過",
    skippedArchivedLabel: "封存略過",
    summaryFallback: "依目前預算排出這個議程。",
    agendaLabel: "時間盒議程",
    agendaEmpty: "這個預算裡沒有可排入的專案。",
    agendaEmptyHint: "放寬時間預算，或先在研讀清單裡加一個專案。",
    startFirst: "立即開始第一項",
    startFirstHint: "從第一個專案開始。",
    repoTitle: (fullName) => "開啟 " + fullName,
    invalidRepo: "這個名稱不是合法的 owner/repo。",
    priorityLabels: { high: "高", normal: "一般", low: "低" },
    modeLabels: {
      balanced: "平衡",
      quick_wins: "先拿小成果",
      deep_dive: "深入閱讀",
      fresh_releases: "新近發布",
    },
    slotLabel: (start, end) => start + "–" + end + " 分",
    minutesLabel: (minutes) => minutes + " 分鐘",
    estimateLabel: (minutes) => "預估 " + minutes + " 分鐘",
    copyMarkdown: "複製 Markdown 計畫",
    downloadMarkdown: "下載計畫（.md）",
    copied: "已複製計畫",
    copyFailed: "無法複製，請檢查剪貼簿權限。",
    downloaded: "已開始下載計畫",
    downloadFailed: "下載失敗，請再試一次。",
    markdownHeading: "專注計畫",
    markdownMode: "專注模式",
    markdownBudget: "時間預算",
    markdownPlanned: "已排入",
    markdownUtilization: "時間利用率",
    markdownDeferred: "暫緩",
    markdownAgenda: "時間盒議程",
    markdownReason: "理由",
  },
  "zh-CN": {
    title: "专注时段排程",
    subtitle: "把周末研读清单切成一段有上限的专注计划。",
    close: "关闭专注排程",
    budgetLabel: "时间预算",
    modeLabel: "专注模式",
    utilizationLabel: "时间利用率",
    plannedLabel: "已排入",
    remainingLabel: "剩余",
    deferredLabel: "暂缓",
    candidatesLabel: "候选",
    skippedDoneLabel: "已完成跳过",
    skippedArchivedLabel: "封存跳过",
    summaryFallback: "按当前预算排出这份议程。",
    agendaLabel: "时间盒议程",
    agendaEmpty: "这个预算里没有可排入的项目。",
    agendaEmptyHint: "放宽时间预算，或先在研读清单里加入一个项目。",
    startFirst: "立即开始第一项",
    startFirstHint: "从第一个项目开始。",
    repoTitle: (fullName) => "打开 " + fullName,
    invalidRepo: "这个名称不是合法的 owner/repo。",
    priorityLabels: { high: "高", normal: "一般", low: "低" },
    modeLabels: {
      balanced: "平衡",
      quick_wins: "先拿小成果",
      deep_dive: "深入阅读",
      fresh_releases: "最新发布",
    },
    slotLabel: (start, end) => start + "–" + end + " 分",
    minutesLabel: (minutes) => minutes + " 分钟",
    estimateLabel: (minutes) => "预计 " + minutes + " 分钟",
    copyMarkdown: "复制 Markdown 计划",
    downloadMarkdown: "下载计划（.md）",
    copied: "已复制计划",
    copyFailed: "无法复制，请检查剪贴板权限。",
    downloaded: "已开始下载计划",
    downloadFailed: "下载失败，请重试。",
    markdownHeading: "专注计划",
    markdownMode: "专注模式",
    markdownBudget: "时间预算",
    markdownPlanned: "已排入",
    markdownUtilization: "时间利用率",
    markdownDeferred: "暂缓",
    markdownAgenda: "时间盒议程",
    markdownReason: "理由",
  },
  en: {
    title: "Focus session planner",
    subtitle: "Turn the weekend reading list into a time-boxed study plan.",
    close: "Close the focus session planner",
    budgetLabel: "Time budget",
    modeLabel: "Focus mode",
    utilizationLabel: "Time utilization",
    plannedLabel: "Planned",
    remainingLabel: "Remaining",
    deferredLabel: "Deferred",
    candidatesLabel: "Candidates",
    skippedDoneLabel: "Skipped, done",
    skippedArchivedLabel: "Skipped, archived",
    summaryFallback: "This agenda is what fits in the current budget.",
    agendaLabel: "Time-boxed agenda",
    agendaEmpty: "Nothing fits in this budget.",
    agendaEmptyHint: "Give it more minutes, or pin a project in the reading queue first.",
    startFirst: "Start the first item now",
    startFirstHint: "Open the first project of the plan.",
    repoTitle: (fullName) => "Open " + fullName,
    invalidRepo: "This name is not a valid owner/repo.",
    priorityLabels: { high: "High", normal: "Normal", low: "Low" },
    modeLabels: {
      balanced: "Balanced",
      quick_wins: "Quick wins",
      deep_dive: "Deep dive",
      fresh_releases: "Fresh releases",
    },
    slotLabel: (start, end) => start + "–" + end + " min",
    minutesLabel: (minutes) => minutes + " min",
    estimateLabel: (minutes) => minutes + " min estimated",
    copyMarkdown: "Copy Markdown plan",
    downloadMarkdown: "Download plan (.md)",
    copied: "Plan copied",
    copyFailed: "Could not copy. Check the clipboard permission.",
    downloaded: "Download started",
    downloadFailed: "The download failed. Try again.",
    markdownHeading: "Focus plan",
    markdownMode: "Focus mode",
    markdownBudget: "Time budget",
    markdownPlanned: "Planned",
    markdownUtilization: "Time utilization",
    markdownDeferred: "Deferred",
    markdownAgenda: "Time-boxed agenda",
    markdownReason: "Why",
  },
  ja: {
    title: "集中セッションの計画",
    subtitle: "週末の読書リストを、時間上限のある学習計画に変えます。",
    close: "集中セッションの計画を閉じる",
    budgetLabel: "時間予算",
    modeLabel: "集中モード",
    utilizationLabel: "時間の利用率",
    plannedLabel: "予定済み",
    remainingLabel: "残り",
    deferredLabel: "保留",
    candidatesLabel: "候補",
    skippedDoneLabel: "完了で除外",
    skippedArchivedLabel: "保管で除外",
    summaryFallback: "現在の予算で組めた議程です。",
    agendaLabel: "時間ボックス議程",
    agendaEmpty: "この予算に収まるプロジェクトはありません。",
    agendaEmptyHint: "予算を伸ばすか、先に読書キューへプロジェクトを追加してください。",
    startFirst: "最初の項目をすぐ始める",
    startFirstHint: "計画の最初のプロジェクトを開きます。",
    repoTitle: (fullName) => fullName + " を開く",
    invalidRepo: "この名前は有効な owner/repo ではありません。",
    priorityLabels: { high: "高", normal: "普通", low: "低" },
    modeLabels: {
      balanced: "バランス",
      quick_wins: "小さな成果",
      deep_dive: "深く読む",
      fresh_releases: "新着リリース",
    },
    slotLabel: (start, end) => start + "–" + end + " 分",
    minutesLabel: (minutes) => minutes + " 分",
    estimateLabel: (minutes) => "推定 " + minutes + " 分",
    copyMarkdown: "Markdown 計画をコピー",
    downloadMarkdown: "計画をダウンロード（.md）",
    copied: "計画をコピーしました",
    copyFailed: "コピーできません。クリップボードの権限を確認してください。",
    downloaded: "ダウンロードを開始しました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください。",
    markdownHeading: "集中計画",
    markdownMode: "集中モード",
    markdownBudget: "時間予算",
    markdownPlanned: "予定済み",
    markdownUtilization: "時間の利用率",
    markdownDeferred: "保留",
    markdownAgenda: "時間ボックス議程",
    markdownReason: "理由",
  },
  ko: {
    title: "집중 세션 플래너",
    subtitle: "주말 독서 목록을 시간이 정해진 학습 계획으로 바꿉니다.",
    close: "집중 세션 플래너 닫기",
    budgetLabel: "시간 예산",
    modeLabel: "집중 모드",
    utilizationLabel: "시간 활용률",
    plannedLabel: "배정됨",
    remainingLabel: "남음",
    deferredLabel: "보류",
    candidatesLabel: "후보",
    skippedDoneLabel: "완료로 제외",
    skippedArchivedLabel: "보관으로 제외",
    summaryFallback: "현재 예산으로 짠 일정입니다.",
    agendaLabel: "타임박스 일정",
    agendaEmpty: "이 예산에 들어갈 수 있는 프로젝트가 없습니다.",
    agendaEmptyHint: "시간을 늘리거나, 독서 큐에 프로젝트를 먼저 추가하세요.",
    startFirst: "첫 항목 바로 시작",
    startFirstHint: "계획의 첫 프로젝트를 엽니다.",
    repoTitle: (fullName) => fullName + " 열기",
    invalidRepo: "이 이름은 올바른 owner/repo가 아닙니다.",
    priorityLabels: { high: "높음", normal: "보통", low: "낮음" },
    modeLabels: {
      balanced: "균형",
      quick_wins: "작은 성과",
      deep_dive: "깊이 읽기",
      fresh_releases: "새로운 릴리스",
    },
    slotLabel: (start, end) => start + "–" + end + "분",
    minutesLabel: (minutes) => minutes + "분",
    estimateLabel: (minutes) => "예상 " + minutes + "분",
    copyMarkdown: "Markdown 계획 복사",
    downloadMarkdown: "계획 다운로드(.md)",
    copied: "계획을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 클립보드 권한을 확인하세요.",
    downloaded: "다운로드를 시작했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도하세요.",
    markdownHeading: "집중 계획",
    markdownMode: "집중 모드",
    markdownBudget: "시간 예산",
    markdownPlanned: "배정됨",
    markdownUtilization: "시간 활용률",
    markdownDeferred: "보류",
    markdownAgenda: "타임박스 일정",
    markdownReason: "이유",
  },
};

/** Unknown and malformed locales fall back to English. */
export function resolveFocusSessionLocale(input: unknown): FocusSessionLocale {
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
/* Safe helpers                                                               */
/* -------------------------------------------------------------------------- */

const INVISIBLE_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2060\ufeff]/;
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * Whether a string is a usable `owner/repo`: no blanks, no control or
 * invisible characters, no traversal segments and no exotic punctuation.
 */
export function isValidFocusSessionFullName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > 140) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS.test(value)) return false;
  if (value.includes("..") || value.includes("\\") || value.includes(" ")) return false;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  return repo !== ".";
}

/** Patterns that look like a credential and must never leave the machine. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{12,}\b/g,
  /-----BEGIN[A-Z ]*PRIVATE KEY-----/g,
];

/** Hides text that looks like a token, a key or a private key block. */
export function maskFocusSessionSecrets(text: string): string {
  let masked = text;
  for (const pattern of SECRET_PATTERNS) {
    masked = masked.replace(pattern, "[redacted]");
  }
  return masked;
}

/** A minute count that is never NaN and never negative. */
export function safeFocusSessionMinutes(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.round(numeric));
}

/** Clamps a utilization value into a sane percentage, even when it is NaN. */
export function clampFocusSessionPercent(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.min(100, Math.max(0, Math.round(numeric)));
}

/** A file name that is valid everywhere and says what the plan is. */
export function focusSessionPlanFilename(mode: string, budgetMinutes: number): string {
  const modeSlug = mode.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "plan";
  const minutes = Number.isFinite(budgetMinutes) ? Math.max(0, Math.round(budgetMinutes)) : 0;
  return "asterism-focus-" + modeSlug + "-" + minutes + "m.md";
}

/* -------------------------------------------------------------------------- */
/* Built-in Markdown                                                          */
/* -------------------------------------------------------------------------- */

/**
 * The dependency-free plan writer.
 *
 * It only ever links a well formed `owner/repo` pair, and every piece of
 * free text is masked before it leaves the machine.
 */
export function buildFocusSessionMarkdown(
  report: FocusSessionPlanReportView,
  locale?: string,
): string {
  const copy = FOCUS_SESSION_STRINGS[resolveFocusSessionLocale(locale)];
  const picks: readonly FocusSessionPickView[] = Array.isArray(report?.picks)
    ? report.picks
    : [];
  const utilization = clampFocusSessionPercent(report?.utilizationPercent);
  const lines: string[] = [];

  lines.push("# " + copy.markdownHeading);
  lines.push("");
  const mode = report?.mode;
  const modeLabel = (mode && copy.modeLabels[mode]) || mode || "balanced";
  lines.push("- " + copy.markdownMode + ": " + modeLabel);
  lines.push("- " + copy.markdownBudget + ": " + safeFocusSessionMinutes(report?.budgetMinutes) + " min");
  lines.push("- " + copy.markdownPlanned + ": " + safeFocusSessionMinutes(report?.plannedMinutes) + " min");
  lines.push("- " + copy.markdownUtilization + ": " + utilization + "%");
  lines.push("- " + copy.markdownDeferred + ": " + safeFocusSessionMinutes(report?.deferredCount));
  if (report?.summaryText) {
    lines.push("");
    lines.push(maskFocusSessionSecrets(report.summaryText));
  }

  lines.push("");
  lines.push("## " + copy.markdownAgenda);
  lines.push("");
  if (picks.length === 0) {
    lines.push(copy.agendaEmpty);
    return lines.join("\n") + "\n";
  }

  picks.forEach((pick, index) => {
    const order = Number.isFinite(pick.slotOrder) ? pick.slotOrder : index + 1;
    const slot = copy.slotLabel(
      safeFocusSessionMinutes(pick.startOffsetMinutes),
      safeFocusSessionMinutes(pick.endOffsetMinutes),
    );
    const priority = copy.priorityLabels[pick.priority] ?? pick.priority;
    const name = maskFocusSessionSecrets(String(pick.fullName ?? ""));
    const label = isValidFocusSessionFullName(pick.fullName)
      ? "[" + name + "](https://github.com/" + name + ")"
      : name;
    lines.push(
      order +
        ". " +
        label +
        " — " +
        slot +
        " · " +
        priority +
        " · " +
        copy.estimateLabel(safeFocusSessionMinutes(pick.estimatedMinutes)),
    );
    const reason = maskFocusSessionSecrets(String(pick.reasonText ?? ""));
    if (reason) lines.push("   - " + copy.markdownReason + ": " + reason);
  });

  return lines.join("\n") + "\n";
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                     */
/* -------------------------------------------------------------------------- */

type FocusSessionStatus = "copied" | "copyFailed" | "downloaded" | "downloadFailed";

export function FocusSessionPlannerModal({
  open,
  ...props
}: FocusSessionPlannerModalProps) {
  // Mounting per opening resets the transient status every time.
  return open ? <FocusSessionPlannerDialog {...props} /> : null;
}

function FocusSessionPlannerDialog({
  locale,
  budgetMinutes,
  mode,
  report,
  onBudgetChange,
  onModeChange,
  onOpenRepo,
  onFormatMarkdown,
  onCopyMarkdown,
  onDownloadMarkdown,
  timer,
  onClose,
}: Omit<FocusSessionPlannerModalProps, "open">) {
  const activeLocale = resolveFocusSessionLocale(locale);
  const copy = FOCUS_SESSION_STRINGS[activeLocale];
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const [status, setStatus] = useState<FocusSessionStatus | null>(null);

  const picks = useMemo<readonly FocusSessionPickView[]>(
    () => (Array.isArray(report?.picks) ? report.picks : []),
    [report],
  );
  const utilization = clampFocusSessionPercent(report?.utilizationPercent);
  const firstOpenable = picks.find((pick) => isValidFocusSessionFullName(pick.fullName));
  const hasPicks = picks.length > 0;
  const canStart = Boolean(firstOpenable) && Boolean(onOpenRepo);

  const markdown = useMemo(() => {
    if (onFormatMarkdown) {
      try {
        const custom = onFormatMarkdown(report);
        if (typeof custom === "string" && custom.length > 0) return custom;
      } catch {
        // A broken formatter must not break the dialog: fall through.
      }
    }
    return buildFocusSessionMarkdown(report, activeLocale);
  }, [onFormatMarkdown, report, activeLocale]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 2500);
    return () => window.clearTimeout(timer);
  }, [status]);

  const copyPlan = async () => {
    if (!hasPicks) return;
    try {
      if (onCopyMarkdown) await onCopyMarkdown(markdown);
      else await navigator.clipboard.writeText(markdown);
      setStatus("copied");
    } catch {
      setStatus("copyFailed");
    }
  };

  const downloadPlan = () => {
    if (!hasPicks) return;
    const filename = focusSessionPlanFilename(mode, budgetMinutes);
    try {
      if (onDownloadMarkdown) onDownloadMarkdown(markdown, filename);
      else {
        downloadTextFile({
          filename,
          content: markdown,
          mimeType: "text/markdown;charset=utf-8",
        });
      }
      setStatus("downloaded");
    } catch {
      setStatus("downloadFailed");
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  const stats: [key: string, label: string, value: number][] = [
    ["planned", copy.plannedLabel, safeFocusSessionMinutes(report?.plannedMinutes)],
    ["remaining", copy.remainingLabel, safeFocusSessionMinutes(report?.remainingMinutes)],
    ["deferred", copy.deferredLabel, safeFocusSessionMinutes(report?.deferredCount)],
    ["candidates", copy.candidatesLabel, safeFocusSessionMinutes(report?.totalCandidates)],
    ["skippedDone", copy.skippedDoneLabel, safeFocusSessionMinutes(report?.skippedDoneCount)],
    ["skippedArchived", copy.skippedArchivedLabel, safeFocusSessionMinutes(report?.skippedArchivedCount)],
  ];

  return createPortal(
    <div className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        lang={activeLocale}
        data-testid="focus-session-planner-modal"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[min(760px,94vw)] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <Timer size={16} className="shrink-0" aria-hidden="true" />
          <h2
            data-testid="focus-session-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-4 py-4 sm:px-6">
          <p className="m-0 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
            {copy.subtitle}
          </p>

          <div
            role="group"
            aria-label={copy.budgetLabel}
            data-testid="focus-session-budgets"
            className="flex min-w-0 flex-wrap gap-1.5"
          >
            {FOCUS_SESSION_BUDGETS.map((minutes) => {
              const selected = budgetMinutes === minutes;
              return (
                <button
                  key={minutes}
                  type="button"
                  aria-pressed={selected}
                  data-budget={minutes}
                  onClick={() => onBudgetChange(minutes)}
                  className="btn-secondary h-8 min-w-0 px-2.5 text-[12px] font-medium"
                  style={{
                    borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                    color: selected ? "var(--ink)" : undefined,
                  }}
                >
                  {copy.minutesLabel(minutes)}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              {copy.modeLabel}
            </span>
            <span
              data-testid="focus-session-mode-label"
              className="text-[12px]"
              style={{ color: "var(--ink-muted)" }}
            >
              {report?.modeLabel ?? copy.modeLabels[mode]}
            </span>
          </div>

          <div
            role="group"
            aria-label={copy.modeLabel}
            data-testid="focus-session-modes"
            className="flex min-w-0 flex-wrap gap-1.5"
          >
            {FOCUS_SESSION_MODES.map((option) => {
              const selected = mode === option;
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={selected}
                  data-mode={option}
                  onClick={() => onModeChange(option)}
                  className="btn-secondary h-8 min-w-0 px-2.5 text-[12px] font-medium"
                  style={{
                    borderColor: selected ? "var(--ink)" : "var(--border-strong)",
                    color: selected ? "var(--ink)" : undefined,
                  }}
                >
                  {copy.modeLabels[option]}
                </button>
              );
            })}
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                {copy.utilizationLabel}
              </span>
              <span
                data-testid="focus-session-utilization-text"
                className="tabular text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {utilization}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={copy.utilizationLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={utilization}
              aria-valuetext={utilization + "%"}
              data-testid="focus-session-utilization"
              className="h-1.5 w-full overflow-hidden rounded-full"
              style={{ background: "var(--surface-subtle)" }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: utilization + "%", background: "var(--status-ok)" }}
              />
            </div>
            <dl className="m-0 flex flex-wrap gap-2">
              {stats.map(([key, label, value]) => (
                <div
                  key={key}
                  data-testid={"focus-session-stat-" + key}
                  className="flex items-baseline gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-[12px]"
                  style={{ background: "var(--surface-active)" }}
                >
                  <dt style={{ color: "var(--ink-muted)" }}>{label}</dt>
                  <dd className="tabular m-0 font-semibold" style={{ color: "var(--ink)" }}>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <p
              data-testid="focus-session-summary"
              className="m-0 text-[12px] leading-[1.6]"
              style={{ color: "var(--ink-muted)" }}
            >
              {report?.summaryText ?? copy.summaryFallback}
            </p>
          </div>

          {timer}

          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="text-[12px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                {copy.agendaLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (firstOpenable) onOpenRepo?.(firstOpenable.fullName);
                }}
                disabled={!canStart}
                title={copy.startFirstHint}
                data-testid="focus-session-start-first"
                className="btn-primary h-8 min-w-0 px-2.5 text-[12px] font-medium"
              >
                <Play size={13} aria-hidden="true" className="shrink-0" />
                {copy.startFirst}
              </button>
            </div>

            {!hasPicks ? (
              <div
                data-testid="focus-session-empty"
                className="rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-4 py-6 text-center"
              >
                <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
                  {copy.agendaEmpty}
                </p>
                <p className="m-0 mt-1 text-[12.5px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
                  {copy.agendaEmptyHint}
                </p>
              </div>
            ) : (
              <ol
                data-testid="focus-session-agenda"
                aria-label={copy.agendaLabel}
                className="m-0 flex list-none flex-col gap-2 p-0"
              >
                {picks.map((pick, index) => {
                  const valid = isValidFocusSessionFullName(pick.fullName);
                  const slot = copy.slotLabel(
                    safeFocusSessionMinutes(pick.startOffsetMinutes),
                    safeFocusSessionMinutes(pick.endOffsetMinutes),
                  );
                  const priority = copy.priorityLabels[pick.priority] ?? pick.priority;
                  const order = Number.isFinite(pick.slotOrder) ? pick.slotOrder : index + 1;
                  return (
                    <li
                      key={pick.fullName + "-" + order}
                      data-testid="focus-session-item"
                      data-fullname={pick.fullName}
                      data-priority={pick.priority}
                      data-slot-order={order}
                      className="min-w-0 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-2.5 py-2.5"
                      style={{ background: "var(--surface-subtle)" }}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className="tabular shrink-0 rounded-[var(--radius-xs)] px-1.5 text-[11px] font-semibold"
                          style={{ background: "var(--surface-active)", color: "var(--ink-muted)" }}
                        >
                          {order}
                        </span>
                        <span
                          data-testid="focus-session-item-slot"
                          className="tabular shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {slot}
                        </span>
                        {valid ? (
                          <button
                            type="button"
                            onClick={() => onOpenRepo?.(pick.fullName)}
                            title={copy.repoTitle(pick.fullName)}
                            className="btn-ghost h-auto min-w-0 max-w-full truncate px-1 py-0.5 text-left text-[13px] font-medium"
                            style={{ color: "var(--ink)" }}
                          >
                            {pick.fullName}
                          </button>
                        ) : (
                          <span
                            data-testid="focus-session-item-invalid"
                            title={copy.invalidRepo}
                            className="min-w-0 truncate px-1 text-[13px]"
                            style={{ color: "var(--ink-faint)" }}
                          >
                            {pick.fullName}
                          </span>
                        )}
                        <span
                          data-testid="focus-session-item-priority"
                          className="shrink-0 rounded-[var(--radius-xs)] px-1.5 text-[11px] font-medium"
                          style={{
                            background: "var(--surface-active)",
                            color:
                              pick.priority === "high"
                                ? "var(--status-warn)"
                                : "var(--ink-muted)",
                          }}
                        >
                          {priority}
                        </span>
                        <span
                          data-testid="focus-session-item-estimate"
                          className="tabular shrink-0 text-[11.5px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {copy.estimateLabel(safeFocusSessionMinutes(pick.estimatedMinutes))}
                        </span>
                      </div>
                      {pick.reasonText ? (
                        <p
                          data-testid="focus-session-item-reason"
                          className="m-0 mt-1.5 text-[12px] leading-[1.6]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {pick.reasonText}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>

        <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 pb-2 pt-3 sm:px-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              type="button"
              onClick={() => void copyPlan()}
              disabled={!hasPicks}
              data-testid="focus-session-copy"
              className="btn-secondary h-9 min-w-0 flex-auto px-3 text-[12.5px] sm:max-sm:w-full"
            >
              {status === "copied" ? (
                <Check size={15} weight="bold" aria-hidden="true" />
              ) : (
                <Copy size={15} aria-hidden="true" />
              )}
              {status === "copied" ? copy.copied : copy.copyMarkdown}
            </button>
            <button
              type="button"
              onClick={downloadPlan}
              disabled={!hasPicks}
              data-testid="focus-session-download"
              className="btn-secondary h-9 min-w-0 flex-auto px-3 text-[12.5px] sm:max-sm:w-full"
            >
              <DownloadSimple size={15} aria-hidden="true" />
              {copy.downloadMarkdown}
            </button>
          </div>
          <p
            role="status"
            data-testid="focus-session-status"
            className="m-0 mt-1.5 min-h-[18px] text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
            style={{
              color:
                status === "copyFailed" || status === "downloadFailed"
                  ? "var(--status-danger)"
                  : "var(--ink-muted)",
            }}
          >
            {status ? copy[status] : ""}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default FocusSessionPlannerModal;
