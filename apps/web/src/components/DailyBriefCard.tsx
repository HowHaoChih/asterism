/**
 * The daily curator brief: today's date, at most three actions with their reasons, what else is
 * waiting, and an older project to look at again.
 *
 * The plan comes from the engine in core. The copied and downloaded summary names no project.
 */
import { useId, useState } from "react";
import { ArrowCounterClockwise, Check, CheckCircle, Copy, DownloadSimple } from "@phosphor-icons/react";
import {
  dailyBriefLabels,
  formatDailyBriefDate,
  formatDailyBriefMarkdown,
  normalizeLocale,
  type DailyBrief,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";

interface Strings {
  /** Names the list for screen readers. */
  actions: string;
  alerts: string;
  reviews: string;
  queue: string;
  revisit: string;
  /** The project drawer has no grades. */
  reviewHint: string;
  open: string;
  firstRun: string;
  clearHint: string;
  markDone: string;
  reopen: string;
  done: string;
  doneHint: string;
  notSaved: string;
  copy: string;
  /** Before anything is copied; afterwards the result takes its place. */
  summaryHint: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
}

export const DAILY_BRIEF_STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    actions: "今天優先處理",
    alerts: "提醒",
    reviews: "複習",
    queue: "研讀清單",
    revisit: "重新認識",
    reviewHint: "在研讀清單中評分。",
    open: "開啟",
    firstRun: "在 GitHub 加星，或在這裡收錄專案。之後每天都會有一份簡短的計畫，告訴你先看什麼。",
    clearHint: "可以放心探索新的專案。",
    markDone: "標記今天完成",
    reopen: "重新打開今天",
    done: "今天的簡報完成了。",
    doneHint: "明天會有新的計畫。",
    notSaved: "瀏覽器無法儲存這個標記，離開這個頁面後就會消失。",
    copy: "複製摘要",
    summaryHint: "摘要不含專案名稱。",
    copied: "已複製摘要，不含專案名稱。",
    copyFailed: "無法複製，請改用下載。",
    download: "下載 .md",
    downloaded: "已下載摘要，不含專案名稱。",
  },
  "zh-CN": {
    actions: "今天优先处理",
    alerts: "提醒",
    reviews: "复习",
    queue: "研读清单",
    revisit: "重新认识",
    reviewHint: "在研读清单中评分。",
    open: "打开",
    firstRun: "在 GitHub 加星，或在这里收录项目。之后每天都会有一份简短的计划，告诉你先看什么。",
    clearHint: "可以放心探索新的项目。",
    markDone: "标记今天完成",
    reopen: "重新打开今天",
    done: "今天的简报完成了。",
    doneHint: "明天会有新的计划。",
    notSaved: "浏览器无法保存这个标记，离开这个页面后就会消失。",
    copy: "复制摘要",
    summaryHint: "摘要不含项目名称。",
    copied: "已复制摘要，不含项目名称。",
    copyFailed: "无法复制，请改用下载。",
    download: "下载 .md",
    downloaded: "已下载摘要，不含项目名称。",
  },
  en: {
    actions: "First today",
    alerts: "Alerts",
    reviews: "Reviews",
    queue: "Reading queue",
    revisit: "Rediscover",
    reviewHint: "Grade them in the reading queue.",
    open: "Open",
    firstRun:
      "Star projects on GitHub or keep them here. From then on, a short plan tells you every day what to look at first.",
    clearHint: "A good day to explore something new.",
    markDone: "Mark today done",
    reopen: "Reopen today",
    done: "Today’s brief is done.",
    doneHint: "Tomorrow brings a new plan.",
    notSaved: "The browser could not save this mark. It is lost when you leave this page.",
    copy: "Copy summary",
    summaryHint: "The summary leaves out project names.",
    copied: "Summary copied, without project names.",
    copyFailed: "Could not copy. Download it instead.",
    download: "Download .md",
    downloaded: "Summary downloaded, without project names.",
  },
  ja: {
    actions: "今日の優先事項",
    alerts: "お知らせ",
    reviews: "復習",
    queue: "読書キュー",
    revisit: "再発見",
    reviewHint: "評価は読書キューで行います。",
    open: "開く",
    firstRun:
      "GitHub でスターを付けるか、ここでプロジェクトを保存してください。その後は毎日、最初に見るものを短い計画でお知らせします。",
    clearHint: "新しいプロジェクトを探すのに良い日です。",
    markDone: "今日の分を完了にする",
    reopen: "今日の分を再開する",
    done: "今日のブリーフは完了です。",
    doneHint: "明日、新しい計画が届きます。",
    notSaved: "ブラウザーがこの印を保存できませんでした。このページを離れると消えます。",
    copy: "要約をコピー",
    summaryHint: "要約にプロジェクト名は含まれません。",
    copied: "要約をコピーしました。プロジェクト名は含みません。",
    copyFailed: "コピーできませんでした。ダウンロードをお使いください。",
    download: ".md をダウンロード",
    downloaded: "要約をダウンロードしました。プロジェクト名は含みません。",
  },
  ko: {
    actions: "오늘 먼저 할 일",
    alerts: "알림",
    reviews: "복습",
    queue: "독서 큐",
    revisit: "다시 보기",
    reviewHint: "평가는 독서 큐에서 합니다.",
    open: "열기",
    firstRun:
      "GitHub에서 스타를 누르거나 여기서 프로젝트를 저장하세요. 그러면 무엇부터 볼지 매일 짧은 계획으로 알려 드립니다.",
    clearHint: "새 프로젝트를 둘러보기 좋은 날입니다.",
    markDone: "오늘 완료로 표시",
    reopen: "오늘 다시 열기",
    done: "오늘의 브리핑을 마쳤습니다.",
    doneHint: "내일 새 계획이 준비됩니다.",
    notSaved: "브라우저가 이 표시를 저장하지 못했습니다. 이 페이지를 떠나면 사라집니다.",
    copy: "요약 복사",
    summaryHint: "요약에는 프로젝트 이름이 들어가지 않습니다.",
    copied: "요약을 복사했습니다. 프로젝트 이름은 포함하지 않습니다.",
    copyFailed: "복사하지 못했습니다. 다운로드를 이용하세요.",
    download: ".md 다운로드",
    downloaded: "요약을 다운로드했습니다. 프로젝트 이름은 포함하지 않습니다.",
  },
};

export interface DailyBriefCardProps {
  brief: DailyBrief;
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
  done: boolean;
  /** False when the browser refused to store the mark. */
  saved?: boolean;
  onDoneChange: (done: boolean) => void;
  onOpenRepo: (fullName: string) => void;
}

export function DailyBriefCard({ brief, locale, done, saved = true, onDoneChange, onOpenRepo }: DailyBriefCardProps) {
  const language = normalizeLocale(locale, "en");
  const strings = DAILY_BRIEF_STRINGS[language];
  const labels = dailyBriefLabels(language);
  const id = useId();
  const [message, setMessage] = useState("");

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatDailyBriefMarkdown(brief, language));
      setMessage(strings.copied);
    } catch {
      setMessage(strings.copyFailed);
    }
  };
  const downloadSummary = () => {
    downloadTextFile({
      // The day is digits and dashes only, so the name is safe on every system.
      filename: `asterism-daily-brief-${brief.date}.md`,
      content: formatDailyBriefMarkdown(brief, language),
      mimeType: "text/markdown;charset=utf-8",
    });
    setMessage(strings.downloaded);
  };

  const { status, actions, alerts, reviews, queue, revisit } = brief;
  const smallButton = "h-8 min-w-0 px-2.5 text-[12px] [@media(hover:none)]:h-10";
  const openButton = (repo: string) => (
    <button
      type="button"
      data-testid="daily-brief-open"
      aria-label={`${strings.open} ${repo}`}
      onClick={() => onOpenRepo(repo)}
      className={`btn-secondary shrink-0 ${smallButton}`}
    >
      {strings.open}
    </button>
  );

  return (
    <section
      aria-labelledby={`${id}-title`}
      lang={language}
      data-testid="daily-brief-card"
      data-status={status}
      data-done={done}
      className="card-surface flex min-w-0 flex-col gap-3 p-3.5 text-[12.5px] leading-[1.5] sm:p-4"
      style={{ color: "var(--ink-secondary)" }}
    >
      <header className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h2 id={`${id}-title`} className="heading-section m-0" style={{ color: "var(--ink)" }}>
          {labels.title}
        </h2>
        <time dateTime={brief.date} data-testid="daily-brief-date" className="tabular" style={{ color: "var(--ink-muted)" }}>
          {formatDailyBriefDate(brief.date, language)}
        </time>
        {status === "plan" && !done && (
          <span data-testid="daily-brief-plan" className="tabular sm:ml-auto" style={{ color: "var(--ink-muted)" }}>
            {labels.plan(actions.length, brief.estimatedMinutes)}
          </span>
        )}
      </header>

      {status === "empty" ? (
        <p data-testid="daily-brief-empty" className="m-0 max-w-[68ch] text-pretty">
          <span className="font-medium" style={{ color: "var(--ink)" }}>
            {labels.empty}
          </span>{" "}
          {strings.firstRun}
        </p>
      ) : (
        <>
          {/* Always there, so that a screen reader hears the change. */}
          <div role="status" data-testid="daily-brief-state" className="empty:hidden">
            {(done || status === "clear") && (
              <p className="m-0 flex items-start gap-1.5">
                <CheckCircle
                  size={16}
                  weight="fill"
                  aria-hidden="true"
                  className="mt-px shrink-0"
                  style={{ color: "var(--status-ok)" }}
                />
                <span className="min-w-0">
                  <span className="font-medium" style={{ color: "var(--ink)" }}>
                    {done ? strings.done : labels.clear}
                  </span>{" "}
                  {done ? strings.doneHint : strings.clearHint}
                </span>
              </p>
            )}
          </div>

          {actions.length > 0 && !done && (
            <ol aria-label={strings.actions} data-testid="daily-brief-actions" className="m-0 flex list-none flex-col p-0">
              {actions.map((action, index) => (
                <li
                  key={action.id}
                  data-testid="daily-brief-action"
                  data-kind={action.kind}
                  className="flex min-w-0 items-start gap-2.5 border-0 border-t border-solid py-2.5 last:pb-0"
                  style={{ borderColor: "var(--divider)" }}
                >
                  <span
                    aria-hidden="true"
                    className="tabular flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px]"
                    style={{ background: "var(--surface-active)", color: "var(--ink-muted)" }}
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <p className="m-0 text-[13px] font-semibold leading-[1.45]" style={{ color: "var(--ink)" }}>
                      {labels.action(action)}
                    </p>
                    <p className="font-mono-code m-0 text-[12px]">{action.repo}</p>
                    <p className="tabular m-0 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                      {labels.reason(action)} ·{" "}
                      <span className="whitespace-nowrap">{labels.minutes(action.minutes)}</span>
                      {action.kind === "review" && <span className="block">{strings.reviewHint}</span>}
                    </p>
                  </div>
                  {openButton(action.repo)}
                </li>
              ))}
            </ol>
          )}

          {alerts.length > 0 && (
            <ul aria-label={strings.alerts} data-testid="daily-brief-alerts" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {alerts.map((alert) => (
                <li
                  key={alert.kind}
                  data-alert={alert.kind}
                  className="tabular rounded-[var(--radius-xs)] px-2 py-0.5 text-[11.5px]"
                  // Only what the reader uses deserves a warning colour.
                  style={
                    alert.inUse > 0
                      ? { background: "var(--status-warn-soft)", color: "var(--status-warn)" }
                      : { background: "var(--surface-active)", color: "var(--ink-muted)" }
                  }
                >
                  {labels.alert(alert)}
                </li>
              ))}
            </ul>
          )}

          <dl
            className="tabular m-0 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-0 border-t border-solid pt-2.5"
            style={{ borderColor: "var(--divider)" }}
          >
            <dt style={{ color: "var(--ink-muted)" }}>{strings.reviews}</dt>
            <dd data-testid="daily-brief-reviews" className="m-0">
              {labels.reviews(reviews.overdue, reviews.dueToday)}
            </dd>
            <dt style={{ color: "var(--ink-muted)" }}>{strings.queue}</dt>
            <dd data-testid="daily-brief-queue" className="m-0">
              {labels.queue(queue.waiting, queue.reading)}
            </dd>
            {revisit && (
              <>
                <dt className="self-center" style={{ color: "var(--ink-muted)" }}>
                  {strings.revisit}
                </dt>
                <dd data-testid="daily-brief-revisit" className="m-0 flex min-w-0 items-center justify-between gap-2.5">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-mono-code text-[12px]">{revisit.repo}</span>{" "}
                    <span style={{ color: "var(--ink-muted)" }}>· {labels.saved(revisit.savedDaysAgo)}</span>
                  </span>
                  {openButton(revisit.repo)}
                </dd>
              </>
            )}
          </dl>

          {/* A grid on a phone, so no language wraps the buttons in its own way. */}
          <div
            className="grid min-w-0 grid-cols-2 items-center gap-1.5 border-0 border-t border-solid pt-3 sm:flex"
            style={{ borderColor: "var(--divider)" }}
          >
            <button
              type="button"
              data-testid="daily-brief-done"
              onClick={() => {
                setMessage("");
                onDoneChange(!done);
              }}
              className={`${done ? "btn-secondary" : "btn-primary"} ${smallButton} max-sm:col-span-2`}
            >
              {done ? (
                <ArrowCounterClockwise size={14} aria-hidden="true" className="shrink-0" />
              ) : (
                <Check size={14} aria-hidden="true" className="shrink-0" />
              )}
              {done ? strings.reopen : strings.markDone}
            </button>
            <button
              type="button"
              data-testid="daily-brief-copy"
              onClick={() => void copySummary()}
              className={`btn-ghost ${smallButton}`}
            >
              <Copy size={14} aria-hidden="true" className="shrink-0" />
              {strings.copy}
            </button>
            <button
              type="button"
              data-testid="daily-brief-download"
              onClick={downloadSummary}
              className={`btn-ghost ${smallButton}`}
            >
              <DownloadSimple size={14} aria-hidden="true" className="shrink-0" />
              {strings.download}
            </button>
            {/* One of the two lines is always there, so a result does not push the list down. */}
            <div
              className="min-w-0 text-[12px] leading-[1.5] max-sm:col-span-2 sm:order-first sm:flex-1"
              style={{ color: "var(--ink-muted)" }}
            >
              {!message && <p className="m-0">{strings.summaryHint}</p>}
              <p role="status" data-testid="daily-brief-message" className="m-0">
                {message}
              </p>
            </div>
          </div>
          {!saved && (
            <p role="alert" data-testid="daily-brief-not-saved" className="m-0" style={{ color: "var(--status-danger)" }}>
              {strings.notSaved}
            </p>
          )}
        </>
      )}
    </section>
  );
}
