/**
 * The reading session log inside the reading queue: how long the reader has focused, the last
 * seven days as bars and the last sessions. Folded until the reader asks for it.
 *
 * The numbers come from the engine in core and the sessions from the focus timer. They stay in
 * this browser; the copied and downloaded summary names no project.
 */
import { useId, useMemo, useState, useSyncExternalStore } from "react";
import { CaretDown, CaretUp, Copy, DownloadSimple, Timer } from "@phosphor-icons/react";
import {
  buildReadingSessionReport,
  formatReadingSessionMarkdown,
  normalizeLocale,
  readingSessionLogLabels,
  readingSessionWeekEnd,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";
import { getReadingSessionLog, subscribeReadingSessionLog } from "../store/readingSessionLog";

interface Strings {
  none: string;
  emptyHint: string;
  /** Under the ratio. */
  breaks: (duration: string) => string;
  noBreaks: string;
  copy: string;
  copied: string;
  copyFailed: string;
  download: string;
  downloaded: string;
  privacy: string;
  notSaved: string;
}

export const READING_SESSION_LOG_STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    none: "還沒有紀錄",
    emptyHint: "把專案加入清單，打開「時間盒排程」並開始計時。每段滿 1 分鐘的專注都會記在這裡。",
    breaks: (duration) => `休息 ${duration}`,
    noBreaks: "還沒有休息紀錄",
    copy: "複製摘要",
    copied: "已複製摘要，不含專案名稱。",
    copyFailed: "無法複製，請改用下載。",
    download: "下載 .md",
    downloaded: "已下載摘要，不含專案名稱。",
    privacy: "紀錄只存在這個瀏覽器。複製與下載的摘要不含專案名稱與時刻。",
    notSaved: "瀏覽器無法儲存最近的紀錄，關閉視窗後就會遺失。",
  },
  "zh-CN": {
    none: "还没有记录",
    emptyHint: "把项目加入清单，打开“时间盒排程”并开始计时。每段满 1 分钟的专注都会记在这里。",
    breaks: (duration) => `休息 ${duration}`,
    noBreaks: "还没有休息记录",
    copy: "复制摘要",
    copied: "已复制摘要，不含项目名称。",
    copyFailed: "无法复制，请改用下载。",
    download: "下载 .md",
    downloaded: "已下载摘要，不含项目名称。",
    privacy: "记录只存在这个浏览器。复制与下载的摘要不含项目名称与时刻。",
    notSaved: "浏览器无法保存最近的记录，关闭窗口后就会丢失。",
  },
  en: {
    none: "Nothing logged yet",
    emptyHint:
      "Add a project, open “Focus session” and start the timer. Every focus block of a minute or more is logged here.",
    breaks: (duration) => `${duration} of breaks`,
    noBreaks: "No breaks logged yet",
    copy: "Copy summary",
    copied: "Summary copied, without project names.",
    copyFailed: "Could not copy. Download it instead.",
    download: "Download .md",
    downloaded: "Summary downloaded, without project names.",
    privacy: "The log stays in this browser. Copied and downloaded summaries leave out project names and times of day.",
    notSaved: "The browser could not save the latest session. It will be lost when this window closes.",
  },
  ja: {
    none: "記録はまだありません",
    emptyHint:
      "プロジェクトを追加し、「集中セッション」を開いてタイマーを始めてください。1 分以上の集中がここに記録されます。",
    breaks: (duration) => `休憩 ${duration}`,
    noBreaks: "休憩の記録はまだありません",
    copy: "要約をコピー",
    copied: "要約をコピーしました。プロジェクト名は含みません。",
    copyFailed: "コピーできませんでした。ダウンロードをお使いください。",
    download: ".md をダウンロード",
    downloaded: "要約をダウンロードしました。プロジェクト名は含みません。",
    privacy: "記録はこのブラウザーにだけ保存されます。コピーやダウンロードの要約にプロジェクト名と時刻は含みません。",
    notSaved: "ブラウザーが最新の記録を保存できませんでした。ウィンドウを閉じると失われます。",
  },
  ko: {
    none: "아직 기록 없음",
    emptyHint: "프로젝트를 추가하고 ‘집중 세션’을 열어 타이머를 시작하세요. 1분 이상 집중하면 여기에 기록됩니다.",
    breaks: (duration) => `휴식 ${duration}`,
    noBreaks: "아직 휴식 기록이 없습니다",
    copy: "요약 복사",
    copied: "요약을 복사했습니다. 프로젝트 이름은 포함하지 않습니다.",
    copyFailed: "복사하지 못했습니다. 다운로드를 이용하세요.",
    download: ".md 다운로드",
    downloaded: "요약을 다운로드했습니다. 프로젝트 이름은 포함하지 않습니다.",
    privacy: "기록은 이 브라우저에만 저장됩니다. 복사하거나 다운로드한 요약에는 프로젝트 이름과 시각이 없습니다.",
    notSaved: "브라우저가 최근 기록을 저장하지 못했습니다. 창을 닫으면 사라집니다.",
  },
};

/** Sessions in the list; the copied summary has a few more. */
const SHOWN_SESSIONS = 5;

export interface ReadingSessionLogProps {
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
}

export function ReadingSessionLog({ locale }: ReadingSessionLogProps) {
  const language = normalizeLocale(locale, "en");
  const strings = READING_SESSION_LOG_STRINGS[language];
  const labels = readingSessionLogLabels(language);
  const titleId = useId();
  const panelId = `${titleId}-panel`;

  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const { sessions, saved } = useSyncExternalStore(subscribeReadingSessionLog, getReadingSessionLog);

  const today = new Date().toDateString();
  const report = useMemo(() => {
    const now = new Date();
    return buildReadingSessionReport(sessions, {
      referenceDate: now,
      utcOffsetMinutes: -now.getTimezoneOffset(),
    });
    // `today` stands for the clock: a report is valid for one calendar day.
  }, [sessions, today]);

  const formatDay = useMemo(() => {
    const formats = {
      date: new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" }),
      weekday: new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", timeZone: "UTC" }),
    };
    return (day: string, format: keyof typeof formats) => formats[format].format(new Date(`${day}T00:00:00Z`));
  }, [language]);

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatReadingSessionMarkdown(report, { locale: language }));
      setMessage(strings.copied);
    } catch {
      setMessage(strings.copyFailed);
    }
  };
  const downloadSummary = () => {
    downloadTextFile({
      // The day is digits and dashes only, so the name is safe on every system.
      filename: `asterism-reading-log-${report.today}.md`,
      content: formatReadingSessionMarkdown(report, { locale: language }),
      mimeType: "text/markdown;charset=utf-8",
    });
    setMessage(strings.downloaded);
  };

  const { bestDay, bestWeek, focusBreakRatio, lastDays } = report;
  const isEmpty = report.sessionCount === 0;
  const weekMinutes = lastDays.reduce((sum, { minutes }) => sum + minutes, 0);
  const longestDay = Math.max(1, ...lastDays.map(({ minutes }) => minutes));
  const stats: Array<{ key: string; label: string; value: string; detail: string }> = [
    {
      key: "focus",
      label: labels.focusTime,
      value: labels.duration(report.focusMinutes),
      detail: labels.sessionCount(report.sessionCount),
    },
    {
      key: "average",
      label: labels.average,
      value: labels.duration(report.averageMinutes),
      detail: `${labels.longest} ${labels.duration(report.longestMinutes)}`,
    },
    {
      key: "streak",
      label: labels.currentStreak,
      value: labels.days(report.currentStreak),
      detail: `${labels.longestStreak} ${labels.days(report.longestStreak)}`,
    },
    {
      key: "ratio",
      label: labels.focusBreakRatio,
      value: focusBreakRatio === null ? "–" : labels.ratio(focusBreakRatio),
      detail: focusBreakRatio === null ? strings.noBreaks : strings.breaks(labels.duration(report.breakMinutes)),
    },
    ...(bestDay
      ? [
          {
            key: "best-day",
            label: labels.bestDay,
            value: labels.duration(bestDay.minutes),
            detail: formatDay(bestDay.day, "date"),
          },
        ]
      : []),
    ...(bestWeek
      ? [
          {
            key: "best-week",
            label: labels.bestWeek,
            value: labels.duration(bestWeek.minutes),
            detail: `${formatDay(bestWeek.day, "date")} – ${formatDay(readingSessionWeekEnd(bestWeek.day), "date")}`,
          },
        ]
      : []),
  ];

  const Caret = expanded ? CaretUp : CaretDown;
  const smallButton = "btn-secondary h-7 min-w-0 px-2 text-[11.5px] [@media(hover:none)]:h-10";
  const heading = "m-0 mt-3 text-[12px] font-medium";

  return (
    <section
      aria-labelledby={titleId}
      lang={language}
      data-testid="reading-log"
      className="mb-3 min-w-0 rounded-[var(--radius-md)] border border-solid"
      style={{ borderColor: "var(--border)", background: "var(--surface)" }}
    >
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          data-testid="reading-log-toggle"
          onClick={() => {
            setExpanded(!expanded);
            setMessage("");
          }}
          className="btn-ghost w-full min-w-0 text-left"
          style={{ justifyContent: "flex-start", gap: 8, minHeight: 40, padding: "6px 10px" }}
        >
          <Timer size={15} aria-hidden="true" className="shrink-0" />
          <span id={titleId} className="shrink-0 text-[12.5px] font-semibold" style={{ color: "var(--ink)" }}>
            {labels.title}
          </span>{" "}
          <span
            data-testid="reading-log-brief"
            className="tabular min-w-0 flex-1 truncate text-right text-[11.5px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {isEmpty ? strings.none : `${labels.lastDays} · ${labels.duration(weekMinutes)}`}
          </span>
          <Caret size={13} aria-hidden="true" className="shrink-0" />
        </button>
      </h3>

      <div
        id={panelId}
        hidden={!expanded}
        className="border-0 border-t border-solid px-2.5 pb-2.5 pt-2.5"
        style={{ borderColor: "var(--divider)" }}
      >
        {expanded && (
          <>
            {!saved && (
              <p
                role="alert"
                data-testid="reading-log-not-saved"
                className="m-0 mb-2 text-[12px] leading-[1.5]"
                style={{ color: "var(--status-danger)" }}
              >
                {strings.notSaved}
              </p>
            )}
            {isEmpty ? (
              <p
                data-testid="reading-log-empty"
                className="m-0 text-[12.5px] leading-[1.6] [overflow-wrap:anywhere]"
                style={{ color: "var(--ink-muted)" }}
              >
                <span className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                  {labels.empty}
                </span>{" "}
                {strings.emptyHint}
              </p>
            ) : (
              <>
                <dl data-testid="reading-log-stats" className="m-0 grid grid-cols-2 gap-1.5">
                  {stats.map(({ key, label, value, detail }) => (
                    <div
                      key={key}
                      data-stat={key}
                      className="min-w-0 rounded-[var(--radius-sm)] px-2.5 py-2 [overflow-wrap:anywhere]"
                      style={{ background: "var(--surface-subtle)" }}
                    >
                      <dt className="text-[11.5px] leading-[1.4]" style={{ color: "var(--ink-muted)" }}>
                        {label}
                      </dt>
                      <dd className="tabular m-0 text-[15px] font-semibold leading-[1.4]" style={{ color: "var(--ink)" }}>
                        {value}
                      </dd>
                      <dd className="tabular m-0 text-[11.5px] leading-[1.4]" style={{ color: "var(--ink-muted)" }}>
                        {detail}
                      </dd>
                    </div>
                  ))}
                </dl>

                <h4 id={`${titleId}-days`} className={heading} style={{ color: "var(--ink-secondary)" }}>
                  {labels.lastDays}
                </h4>
                {/* Every bar has its number next to it, so the bars themselves say nothing new. */}
                <ul
                  aria-labelledby={`${titleId}-days`}
                  data-testid="reading-log-days"
                  className="tabular m-0 mt-1 grid list-none grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 p-0 text-[11.5px] leading-[1.6]"
                >
                  {lastDays.map(({ day, minutes }) => (
                    <li key={day} data-day={day} className="col-span-3 grid grid-cols-subgrid items-center">
                      <span style={{ color: "var(--ink-muted)" }}>{formatDay(day, "weekday")}</span>{" "}
                      <span aria-hidden="true" className="block min-w-0">
                        <span
                          data-bar=""
                          className="block h-2 rounded-r-[4px]"
                          style={{
                            width: `${(minutes / longestDay) * 100}%`,
                            minWidth: minutes > 0 ? 2 : 0,
                            background: "var(--signal-accent)",
                          }}
                        />
                      </span>{" "}
                      <span className="text-right" style={{ color: minutes > 0 ? "var(--ink)" : "var(--ink-muted)" }}>
                        {labels.duration(minutes)}
                      </span>
                    </li>
                  ))}
                </ul>

                <h4 id={`${titleId}-recent`} className={heading} style={{ color: "var(--ink-secondary)" }}>
                  {labels.recent}
                </h4>
                <ul
                  aria-labelledby={`${titleId}-recent`}
                  data-testid="reading-log-recent"
                  className="m-0 mt-1 flex list-none flex-col gap-1.5 p-0 text-[12px] leading-[1.5]"
                >
                  {report.recent.slice(0, SHOWN_SESSIONS).map((session) => {
                    const { id, day, time, activeMinutes, plannedMinutes, notesCount } = session;
                    const repos = session.repos.join(", ");
                    const details = [
                      ...(plannedMinutes === null ? [] : [labels.planned(labels.duration(plannedMinutes))]),
                      ...(notesCount > 0 ? [labels.notes(notesCount)] : []),
                    ];
                    return (
                      <li key={id} data-testid="reading-log-session" className="min-w-0">
                        <div className="tabular flex min-w-0 flex-wrap items-baseline gap-x-2">
                          <span style={{ color: "var(--ink-secondary)" }}>
                            {formatDay(day, "date")} {time}
                          </span>{" "}
                          <span className="font-medium" style={{ color: "var(--ink)" }}>
                            {labels.duration(activeMinutes)}
                          </span>{" "}
                          <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                            {details.join(" · ")}
                          </span>
                        </div>
                        {repos && (
                          <p title={repos} className="m-0 truncate text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                            {repos}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <div className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="reading-log-copy"
                    onClick={() => void copySummary()}
                    className={smallButton}
                  >
                    <Copy size={13} aria-hidden="true" className="shrink-0" />
                    {strings.copy}
                  </button>
                  <button
                    type="button"
                    data-testid="reading-log-download"
                    onClick={downloadSummary}
                    className={smallButton}
                  >
                    <DownloadSimple size={13} aria-hidden="true" className="shrink-0" />
                    {strings.download}
                  </button>
                </div>
                <p
                  role="status"
                  data-testid="reading-log-status"
                  className="m-0 text-[11.5px] leading-[1.5]"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {message && <span className="block pt-1.5">{message}</span>}
                </p>
                <p className="m-0 mt-1.5 text-[11.5px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
                  {strings.privacy}
                </p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
