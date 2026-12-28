/**
 * Curation habit studio: weekly goals, streaks and a six-week progress strip.
 *
 * The core engine (curationHabitGoals.ts) turns the reader's real library activity into a
 * deterministic report. This modal is the surface for that report: it lets the reader tune
 * the three weekly targets with keyboard steppers, shows clamped progress bars with proper
 * ARIA semantics, draws the six-week history strip, and copies or downloads a redacted
 * Markdown summary whose filename is built only from the week date.
 *
 * The chosen targets are saved in localStorage as three numbers, with every storage access
 * wrapped in try/catch so blocked or full storage never breaks the studio. No repository
 * names, note text or credentials ever reach the report, the summary or the saved payload.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, DownloadSimple, X } from "@phosphor-icons/react";
import {
  CURATION_HABIT_HISTORY_WEEKS,
  MAX_CURATION_HABIT_TARGET,
  MIN_CURATION_HABIT_TARGET,
  computeCurationHabitGoals,
  normalizeCurationHabitTargets,
  resolveCurationHabitLocale,
  type CurationHabitActivity,
  type CurationHabitGoalTargets,
  type CurationHabitLocale,
  type CurationHabitMetric,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import {
  readCurationHabitTargets,
  subscribeCurationHabitTargets,
  writeCurationHabitTargets,
} from "../lib/curationHabitStorage";
import { downloadTextFile } from "../lib/download";

export interface CurationHabitStudioModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Real library activity: stars, notes and reading-queue entries. */
  activity?: CurationHabitActivity | null;
  /** The "now" of the report; defaults to the current time. */
  referenceDate?: Date | string | number | null;
  /** Optional starting targets instead of the saved ones. */
  initialTargets?: Partial<CurationHabitGoalTargets> | null;
  /** Called after a stepper changes the targets. */
  onTargetsChange?: (targets: CurationHabitGoalTargets) => void;
  /** Optional clipboard override; the default writes the Markdown summary. */
  onCopySummary?: (markdown: string) => void | Promise<void>;
  /** Optional download override; receives the Markdown and the safe filename. */
  onDownloadSummary?: (markdown: string, filename: string) => void | Promise<void>;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Safe filename                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Builds the download filename from the report's week start only.
 *
 * Anything that is not a strict `YYYY-MM-DD` date becomes `report`, so no path separators,
 * control characters or user text can enter the filename.
 */
export function buildCurationHabitSummaryFilename(weekStart: unknown): string {
  const text = typeof weekStart === "string" ? weekStart : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "report";
  return "asterism-curation-habits-" + date + ".md";
}

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                */
/* -------------------------------------------------------------------------- */

export const CURATION_HABIT_STUDIO_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

interface CurationHabitStudioCopy {
  title: string;
  subtitle: string;
  close: string;
  privacyNote: string;
  saveFailed: string;
  retrySave: string;
  overallHeading: string;
  overallProgress: string;
  weeklyStreak: string;
  currentStreak: string;
  longestStreak: string;
  weeks: (count: number) => string;
  goalsHeading: string;
  goalGroup: (label: string) => string;
  decreaseGoal: (label: string) => string;
  increaseGoal: (label: string) => string;
  progressValue: (current: number, target: number, percent: number) => string;
  remaining: (count: number) => string;
  met: string;
  historyHeading: string;
  historyWeekLabel: (
    start: string,
    end: string,
    percent: number,
    current: boolean,
    met: boolean,
  ) => string;
  currentWeekTag: string;
  suggestionsHeading: string;
  emptyTitle: string;
  emptyBody: string;
  copySummary: string;
  copied: string;
  copyFailed: string;
  downloadSummary: string;
  downloaded: string;
  downloadFailed: string;
}

const COPY: Record<CurationHabitLocale, CurationHabitStudioCopy> = {
  "zh-TW": {
    title: "策展習慣工作室",
    subtitle:
      "把每週想維持的策展節奏變成三個小目標：新增星標、撰寫筆記與完成研讀。所有計算都在本機完成。",
    close: "關閉策展習慣工作室",
    privacyNote: "目標只會以三個數字儲存在這台裝置；摘要不含專案名稱或筆記內容。",
    saveFailed: "本次有效，尚未儲存",
    retrySave: "重試儲存",
    overallHeading: "本週進度",
    overallProgress: "整體完成度",
    weeklyStreak: "每週連續達標",
    currentStreak: "目前連續",
    longestStreak: "最長連續",
    weeks: (count) => count + " 週",
    goalsHeading: "每週目標",
    goalGroup: (label) => label + "每週目標",
    decreaseGoal: (label) => "減少「" + label + "」每週目標",
    increaseGoal: (label) => "增加「" + label + "」每週目標",
    progressValue: (current, target, percent) =>
      current + " / " + target + "（" + percent + "%）",
    remaining: (count) => "還差 " + count,
    met: "已達標",
    historyHeading: "近六週",
    historyWeekLabel: (start, end, percent, current, met) =>
      start + " 至 " + end + "：" + percent + "%" + (current ? "（本週）" : "") + (met ? "，已達標" : ""),
    currentWeekTag: "本週",
    suggestionsHeading: "下一步建議",
    emptyTitle: "還沒有可計算的策展活動",
    emptyBody: "先收藏一個專案、寫下一句筆記，或完成一項研讀；這裡會安靜地記下你的節奏。",
    copySummary: "複製摘要",
    copied: "已複製摘要",
    copyFailed: "複製失敗，請再試一次",
    downloadSummary: "下載 Markdown",
    downloaded: "已下載摘要",
    downloadFailed: "下載失敗，請再試一次",
  },
  "zh-CN": {
    title: "策展习惯工作室",
    subtitle:
      "把每周想维持的策展节奏变成三个小目标：新增星标、撰写笔记与完成研读。所有计算都在本机完成。",
    close: "关闭策展习惯工作室",
    privacyNote: "目标只会以三个数字保存在这台设备；摘要不含项目名称或笔记内容。",
    saveFailed: "本次有效，尚未保存",
    retrySave: "重试保存",
    overallHeading: "本周进度",
    overallProgress: "整体完成度",
    weeklyStreak: "每周连续达标",
    currentStreak: "目前连续",
    longestStreak: "最长连续",
    weeks: (count) => count + " 周",
    goalsHeading: "每周目标",
    goalGroup: (label) => label + "每周目标",
    decreaseGoal: (label) => "减少“" + label + "”每周目标",
    increaseGoal: (label) => "增加“" + label + "”每周目标",
    progressValue: (current, target, percent) =>
      current + " / " + target + "（" + percent + "%）",
    remaining: (count) => "还差 " + count,
    met: "已达标",
    historyHeading: "近六周",
    historyWeekLabel: (start, end, percent, current, met) =>
      start + " 至 " + end + "：" + percent + "%" + (current ? "（本周）" : "") + (met ? "，已达标" : ""),
    currentWeekTag: "本周",
    suggestionsHeading: "下一步建议",
    emptyTitle: "还没有可计算的策展活动",
    emptyBody: "先收藏一个项目、写下一句笔记，或完成一项研读；这里会安静地记下你的节奏。",
    copySummary: "复制摘要",
    copied: "已复制摘要",
    copyFailed: "复制失败，请再试一次",
    downloadSummary: "下载 Markdown",
    downloaded: "已下载摘要",
    downloadFailed: "下载失败，请再试一次",
  },
  en: {
    title: "Curation habit studio",
    subtitle:
      "Turn the weekly curation rhythm you want into three small goals: new stars, notes written and queue reviews. Everything is computed on this device.",
    close: "Close the curation habit studio",
    privacyNote:
      "Targets are saved as three numbers on this device; the summary never includes project names or note text.",
    saveFailed: "Active for now, not saved yet",
    retrySave: "Retry saving",
    overallHeading: "This week",
    overallProgress: "Overall completion",
    weeklyStreak: "Weekly streak",
    currentStreak: "Current",
    longestStreak: "Longest",
    weeks: (count) => count + (count === 1 ? " week" : " weeks"),
    goalsHeading: "Weekly goals",
    goalGroup: (label) => label + " weekly goal",
    decreaseGoal: (label) => "Decrease " + label + " weekly goal",
    increaseGoal: (label) => "Increase " + label + " weekly goal",
    progressValue: (current, target, percent) =>
      current + " / " + target + " (" + percent + "%)",
    remaining: (count) => count + " to go",
    met: "Goal met",
    historyHeading: "Last six weeks",
    historyWeekLabel: (start, end, percent, current, met) =>
      start + " to " + end + ": " + percent + "%" + (current ? " (current week)" : "") + (met ? ", goal met" : ""),
    currentWeekTag: "Current week",
    suggestionsHeading: "Next steps",
    emptyTitle: "No curation activity to count yet",
    emptyBody:
      "Star a project, write a short note, or finish a queue review. This studio will quietly keep track of your rhythm.",
    copySummary: "Copy summary",
    copied: "Summary copied",
    copyFailed: "Copy failed, try again",
    downloadSummary: "Download Markdown",
    downloaded: "Summary downloaded",
    downloadFailed: "Download failed, try again",
  },
  ja: {
    title: "キュレーション習慣スタジオ",
    subtitle:
      "毎週続けたいキュレーションのリズムを 3 つの小さな目標に。新しいスター、書いたメモ、読書キューのレビュー。計算はすべてこの端末で行います。",
    close: "キュレーション習慣スタジオを閉じる",
    privacyNote:
      "目標は 3 つの数値としてこの端末に保存されます。要約にプロジェクト名やメモの内容は含まれません。",
    saveFailed: "今回は有効ですが、まだ保存されていません",
    retrySave: "保存を再試行",
    overallHeading: "今週の進捗",
    overallProgress: "全体の達成率",
    weeklyStreak: "週間連続達成",
    currentStreak: "現在",
    longestStreak: "最長",
    weeks: (count) => count + " 週",
    goalsHeading: "毎週の目標",
    goalGroup: (label) => label + "の毎週の目標",
    decreaseGoal: (label) => label + "の毎週の目標を下げる",
    increaseGoal: (label) => label + "の毎週の目標を上げる",
    progressValue: (current, target, percent) =>
      current + " / " + target + "（" + percent + "%）",
    remaining: (count) => "あと " + count,
    met: "達成",
    historyHeading: "直近 6 週間",
    historyWeekLabel: (start, end, percent, current, met) =>
      start + " 〜 " + end + "：" + percent + "%" + (current ? "（今週）" : "") + (met ? "、達成" : ""),
    currentWeekTag: "今週",
    suggestionsHeading: "次の一歩",
    emptyTitle: "まだ数えられるキュレーション活動がありません",
    emptyBody:
      "プロジェクトにスターを付け、短いメモを書き、読書キューのレビューを終えてみましょう。ここに静かにリズムが記録されます。",
    copySummary: "要約をコピー",
    copied: "要約をコピーしました",
    copyFailed: "コピーに失敗しました。もう一度お試しください",
    downloadSummary: "Markdown をダウンロード",
    downloaded: "要約をダウンロードしました",
    downloadFailed: "ダウンロードに失敗しました。もう一度お試しください",
  },
  ko: {
    title: "큐레이션 습관 스튜디오",
    subtitle:
      "매주 이어 가고 싶은 큐레이션 리듬을 세 가지 작은 목표로 만들어 보세요. 새 스타, 작성한 메모, 독서 큐 리뷰. 모든 계산은 이 기기에서 이루어집니다.",
    close: "큐레이션 습관 스튜디오 닫기",
    privacyNote:
      "목표는 세 개의 숫자로만 이 기기에 저장됩니다. 요약에는 프로젝트 이름이나 메모 내용이 포함되지 않습니다.",
    saveFailed: "이번에는 적용되지만 아직 저장되지 않았습니다",
    retrySave: "저장 다시 시도",
    overallHeading: "이번 주 진행 상황",
    overallProgress: "전체 달성률",
    weeklyStreak: "주간 연속 달성",
    currentStreak: "현재",
    longestStreak: "최장",
    weeks: (count) => count + "주",
    goalsHeading: "주간 목표",
    goalGroup: (label) => label + " 주간 목표",
    decreaseGoal: (label) => label + " 주간 목표 줄이기",
    increaseGoal: (label) => label + " 주간 목표 늘리기",
    progressValue: (current, target, percent) =>
      current + " / " + target + " (" + percent + "%)",
    remaining: (count) => count + "개 남음",
    met: "달성",
    historyHeading: "최근 6주",
    historyWeekLabel: (start, end, percent, current, met) =>
      start + " ~ " + end + ": " + percent + "%" + (current ? " (이번 주)" : "") + (met ? ", 달성" : ""),
    currentWeekTag: "이번 주",
    suggestionsHeading: "다음 단계",
    emptyTitle: "아직 집계할 큐레이션 활동이 없습니다",
    emptyBody:
      "프로젝트에 스타를 붙이거나 짧은 메모를 쓰거나 독서 큐 리뷰를 끝내 보세요. 이곳에서 조용히 리듬을 기록합니다.",
    copySummary: "요약 복사",
    copied: "요약을 복사했습니다",
    copyFailed: "복사하지 못했습니다. 다시 시도해 주세요",
    downloadSummary: "Markdown 다운로드",
    downloaded: "요약을 다운로드했습니다",
    downloadFailed: "다운로드하지 못했습니다. 다시 시도해 주세요",
  },
};

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function CurationHabitStudioModal({
  open,
  locale,
  activity,
  referenceDate,
  initialTargets,
  onTargetsChange,
  onCopySummary,
  onDownloadSummary,
  onClose,
}: CurationHabitStudioModalProps) {
  if (!open) return null;
  return (
    <CurationHabitStudioPanel
      locale={locale}
      activity={activity}
      referenceDate={referenceDate}
      initialTargets={initialTargets}
      onTargetsChange={onTargetsChange}
      onCopySummary={onCopySummary}
      onDownloadSummary={onDownloadSummary}
      onClose={onClose}
    />
  );
}

type CopyState = "idle" | "copied" | "failed";
type DownloadState = "idle" | "downloaded" | "failed";

function CurationHabitStudioPanel({
  locale,
  activity,
  referenceDate,
  initialTargets,
  onTargetsChange,
  onCopySummary,
  onDownloadSummary,
  onClose,
}: Omit<CurationHabitStudioModalProps, "open">) {
  const activeLocale = resolveCurationHabitLocale(locale);
  const copy = COPY[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const downloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [targets, setTargets] = useState<CurationHabitGoalTargets>(() =>
    initialTargets
      ? normalizeCurationHabitTargets(initialTargets)
      : readCurationHabitTargets(),
  );
  const targetsRef = useRef(targets);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveFailedRef = useRef(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const [downloadState, setDownloadState] = useState<DownloadState>("idle");

  const report = useMemo(
    () =>
      computeCurationHabitGoals(activity ?? {}, {
        targets,
        referenceDate,
        locale: activeLocale,
      }),
    [activity, targets, referenceDate, activeLocale],
  );

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
      if (downloadTimer.current) clearTimeout(downloadTimer.current);
    },
    [],
  );

  useEffect(
    () =>
      subscribeCurationHabitTargets((next) => {
        targetsRef.current = next;
        setTargets(next);
        saveFailedRef.current = false;
        setSaveFailed(false);
      }),
    [],
  );

  const updateTarget = (metric: CurationHabitMetric, delta: number) => {
    // Start from the saved targets when there is no injected test baseline or pending unsaved
    // change, so a change from another tab is not overwritten by an older render.
    const base =
      initialTargets || saveFailedRef.current
        ? targetsRef.current
        : readCurationHabitTargets();
    const current = base[metric];
    const nextValue = Math.min(
      MAX_CURATION_HABIT_TARGET,
      Math.max(MIN_CURATION_HABIT_TARGET, current + delta),
    );
    if (nextValue === current) return;
    const next = normalizeCurationHabitTargets({ ...base, [metric]: nextValue });
    targetsRef.current = next;
    setTargets(next);
    const saved = writeCurationHabitTargets(next);
    saveFailedRef.current = !saved;
    setSaveFailed(!saved);
    onTargetsChange?.(next);
  };

  const retrySave = () => {
    const saved = writeCurationHabitTargets(targetsRef.current);
    saveFailedRef.current = !saved;
    setSaveFailed(!saved);
  };

  const copySummary = async () => {
    const markdown = report.markdown;
    let ok = true;
    try {
      if (onCopySummary) {
        await onCopySummary(markdown);
      } else {
        await navigator.clipboard.writeText(markdown);
      }
    } catch {
      ok = false;
    }
    setCopyState(ok ? "copied" : "failed");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState("idle"), 2400);
  };

  const downloadSummary = async () => {
    const markdown = report.markdown;
    const filename = buildCurationHabitSummaryFilename(report.weekStart);
    let ok = true;
    try {
      if (onDownloadSummary) {
        await onDownloadSummary(markdown, filename);
      } else {
        downloadTextFile({
          content: markdown,
          filename,
          mimeType: "text/markdown;charset=utf-8",
        });
      }
    } catch {
      ok = false;
    }
    setDownloadState(ok ? "downloaded" : "failed");
    if (downloadTimer.current) clearTimeout(downloadTimer.current);
    downloadTimer.current = setTimeout(() => setDownloadState("idle"), 2400);
  };

  const statusText =
    copyState === "copied"
      ? copy.copied
      : copyState === "failed"
        ? copy.copyFailed
        : downloadState === "downloaded"
          ? copy.downloaded
          : downloadState === "failed"
            ? copy.downloadFailed
            : "";

  return createPortal(
    <div
      className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      lang={activeLocale}
    >
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id + "-title"}
        lang={activeLocale}
        data-testid="curation-habit-studio-modal"
        tabIndex={-1}
        data-mobile="page"
        className="dialog-surface relative flex max-h-full w-full max-w-[680px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={id + "-title"}
            data-testid="curation-habit-studio-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            data-testid="curation-habit-studio-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
            {copy.subtitle}
          </p>

          {report.activityCount === 0 ? (
            <div
              data-testid="curation-habit-studio-empty"
              className="card-surface mt-3 p-3.5"
            >
              <p className="m-0 text-[13px] font-semibold text-[var(--ink)]">{copy.emptyTitle}</p>
              <p className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
                {copy.emptyBody}
              </p>
            </div>
          ) : null}

          <section
            aria-label={copy.overallHeading}
            data-testid="curation-habit-studio-overall"
            className="card-surface mt-3 p-3.5"
          >
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div className="min-w-0">
                <h3 className="m-0 text-[12px] font-[550] text-[var(--ink-muted)]">
                  {copy.overallHeading}
                </h3>
                <p
                  data-testid="curation-habit-studio-percent"
                  className="tabular m-0 mt-1 text-[26px] font-semibold leading-none text-[var(--ink)]"
                >
                  {report.completionPercent}%
                </p>
              </div>
              <div
                role="group"
                aria-label={copy.weeklyStreak}
                className="flex shrink-0 flex-wrap items-center gap-1.5"
              >
                <span className="badge-subtle" data-testid="curation-habit-studio-current-streak">
                  {copy.currentStreak}{" "}
                  <span className="tabular">{copy.weeks(report.currentStreak)}</span>
                </span>
                <span className="badge-subtle" data-testid="curation-habit-studio-longest-streak">
                  {copy.longestStreak}{" "}
                  <span className="tabular">{copy.weeks(report.longestStreak)}</span>
                </span>
              </div>
            </div>
            <div
              role="progressbar"
              data-testid="curation-habit-studio-overall-progress"
              aria-label={copy.overallProgress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={report.completionPercent}
              aria-valuetext={copy.progressValue(
                report.completionPercent,
                100,
                report.completionPercent,
              )}
              className="mt-3 h-2 w-full overflow-hidden rounded-full"
              style={{ background: "var(--divider)" }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: report.completionPercent + "%",
                  background:
                    report.completionPercent >= 100
                      ? "var(--status-ok)"
                      : "var(--accent)",
                }}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void copySummary()}
                data-testid="curation-habit-studio-copy"
                className="btn-primary h-8 [@media(hover:none)]:h-11"
                style={{ padding: "0 10px", fontSize: 12 }}
              >
                <Copy size={14} aria-hidden="true" />
                {copyState === "copied"
                  ? copy.copied
                  : copyState === "failed"
                    ? copy.copyFailed
                    : copy.copySummary}
              </button>
              <button
                type="button"
                onClick={() => void downloadSummary()}
                data-testid="curation-habit-studio-download"
                className="btn-secondary h-8 [@media(hover:none)]:h-11"
                style={{ padding: "0 10px", fontSize: 12 }}
              >
                <DownloadSimple size={14} aria-hidden="true" />
                {downloadState === "downloaded"
                  ? copy.downloaded
                  : downloadState === "failed"
                    ? copy.downloadFailed
                    : copy.downloadSummary}
              </button>
              <span
                role="status"
                data-testid="curation-habit-studio-copy-status"
                className="sr-only"
              >
                {statusText}
              </span>
            </div>
            <p className="m-0 mt-2 text-[11.5px] leading-[1.5] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
              {copy.privacyNote}
            </p>
          </section>

          <section aria-labelledby={id + "-goals"} className="mt-4">
            <h3
              id={id + "-goals"}
              className="m-0 text-[12px] font-[550] text-[var(--ink-muted)]"
            >
              {copy.goalsHeading}
            </h3>
            {saveFailed ? (
              <div
                role="alert"
                data-testid="curation-habit-studio-save-warning"
                className="card-surface mt-2 flex flex-wrap items-center justify-between gap-2 p-3"
              >
                <p
                  className="m-0 min-w-0 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere]"
                  style={{ color: "var(--status-danger)" }}
                >
                  {copy.saveFailed}
                </p>
                <button
                  type="button"
                  onClick={retrySave}
                  data-testid="curation-habit-studio-save-retry"
                  className="btn-secondary h-8 shrink-0 [@media(hover:none)]:h-11"
                  style={{ padding: "0 10px", fontSize: 12 }}
                >
                  {copy.retrySave}
                </button>
              </div>
            ) : null}
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {report.metrics.map((metric) => {
                const testId = "curation-habit-studio-metric-" + metric.metric;
                return (
                  <li
                    key={metric.metric}
                    data-testid={testId}
                    className="card-surface min-w-0 p-3"
                  >
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <h4 className="m-0 min-w-0 text-[13px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                            {metric.label}
                          </h4>
                          <span className="tabular text-[12px] text-[var(--ink-muted)]">
                            {metric.current} / {metric.target}
                          </span>
                          <span
                            data-testid={testId + "-status"}
                            className="badge-subtle"
                          >
                            {metric.met ? copy.met : copy.remaining(metric.remaining)}
                          </span>
                        </div>
                      </div>
                      <div
                        role="group"
                        aria-label={copy.goalGroup(metric.label)}
                        data-testid={testId + "-stepper"}
                        className="flex shrink-0 items-center gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => updateTarget(metric.metric, -1)}
                          disabled={metric.target <= MIN_CURATION_HABIT_TARGET}
                          data-testid={testId + "-decrease"}
                          aria-label={copy.decreaseGoal(metric.label)}
                          title={copy.decreaseGoal(metric.label)}
                          className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
                          style={{ padding: 0, fontSize: 15 }}
                        >
                          <span aria-hidden="true">−</span>
                        </button>
                        <span
                          data-testid={testId + "-target"}
                          className="tabular inline-flex h-7 min-w-7 items-center justify-center px-1 text-[13px] font-semibold text-[var(--ink)]"
                        >
                          {metric.target}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateTarget(metric.metric, 1)}
                          disabled={metric.target >= MAX_CURATION_HABIT_TARGET}
                          data-testid={testId + "-increase"}
                          aria-label={copy.increaseGoal(metric.label)}
                          title={copy.increaseGoal(metric.label)}
                          className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
                          style={{ padding: 0, fontSize: 15 }}
                        >
                          <span aria-hidden="true">+</span>
                        </button>
                      </div>
                    </div>
                    <div
                      role="progressbar"
                      data-testid={testId + "-progress"}
                      aria-label={metric.label}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={metric.percent}
                      aria-valuetext={copy.progressValue(
                        metric.current,
                        metric.target,
                        metric.percent,
                      )}
                      className="mt-2 h-2 w-full overflow-hidden rounded-full"
                      style={{ background: "var(--divider)" }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: metric.percent + "%",
                          background: metric.met ? "var(--status-ok)" : "var(--accent)",
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby={id + "-history"} className="mt-4">
            <h3
              id={id + "-history"}
              className="m-0 text-[12px] font-[550] text-[var(--ink-muted)]"
            >
              {copy.historyHeading}
            </h3>
            <ol
              aria-label={copy.historyHeading}
              data-testid="curation-habit-studio-history"
              className="m-0 mt-2 grid list-none grid-cols-6 gap-1.5 p-0"
              style={{ gridTemplateColumns: "repeat(" + CURATION_HABIT_HISTORY_WEEKS + ", minmax(0, 1fr))" }}
            >
              {report.history.map((bucket) => (
                <li
                  key={bucket.weekStart}
                  data-testid="curation-habit-studio-history-week"
                  data-week-start={bucket.weekStart}
                  data-current={bucket.isCurrent ? "true" : "false"}
                  data-met={bucket.met ? "true" : "false"}
                  aria-label={copy.historyWeekLabel(
                    bucket.weekStart,
                    bucket.weekEnd,
                    bucket.completionPercent,
                    bucket.isCurrent,
                    bucket.met,
                  )}
                  className={
                    "card-surface flex min-w-0 flex-col items-center gap-1 p-1.5 text-center" +
                    (bucket.isCurrent ? " ring-1 ring-[var(--accent)]" : "")
                  }
                  style={bucket.isCurrent ? { background: "var(--accent-soft)" } : undefined}
                >
                  <span
                    aria-hidden="true"
                    className="tabular max-w-full truncate text-[10.5px] text-[var(--ink-muted)]"
                  >
                    {bucket.weekStart.slice(5)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-full items-end overflow-hidden rounded-[var(--radius-xs)]"
                    style={{ background: "var(--divider)" }}
                  >
                    <span
                      className="block w-full rounded-t-[var(--radius-xs)]"
                      style={{
                        height: Math.max(6, bucket.completionPercent) + "%",
                        background: bucket.met ? "var(--status-ok)" : "var(--accent)",
                      }}
                    />
                  </span>
                  <span
                    aria-hidden="true"
                    className="tabular max-w-full text-[11px] font-[550] text-[var(--ink-secondary)]"
                  >
                    {bucket.completionPercent}%
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby={id + "-suggestions"} className="mt-4">
            <h3
              id={id + "-suggestions"}
              className="m-0 text-[12px] font-[550] text-[var(--ink-muted)]"
            >
              {copy.suggestionsHeading}
            </h3>
            <ul
              data-testid="curation-habit-studio-suggestions"
              className="card-surface m-0 mt-2 flex list-none flex-col gap-1.5 p-3"
            >
              {report.suggestions.map((suggestion, index) => (
                <li
                  key={(suggestion.metric ?? "all-met") + "-" + index}
                  data-testid="curation-habit-studio-suggestion"
                  className="min-w-0 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)] [overflow-wrap:anywhere]"
                >
                  {suggestion.text}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
