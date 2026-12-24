import { useId, useMemo, useState } from "react";
import {
  DECISION_REVIEW_INTERVAL_DAYS,
  DECISION_REVIEW_SNOOZE_DAYS,
  describeDecisionReview,
  describeDecisionReviewReason,
  evaluateDecisionReview,
  markDecisionReviewed,
  resumeDecisionReview,
  scoreRepoVitality,
  setDecisionReviewInterval,
  snoozeDecisionReview,
  type Decision,
  type DecisionReviewInterval,
  type DecisionReviewState,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { readDecisionReview, writeDecisionReview } from "../lib/decisionReviewStorage";

interface RevisitCopy {
  title: string;
  intro: string;
  show: string;
  hide: string;
  empty: string;
  schedule: (date: string, days: number) => string;
  snoozed: (date: string) => string;
  reasons: string;
  interval: string;
  auto: string;
  days: (count: number) => string;
  review: string;
  undo: string;
  snooze: (days: number) => string;
  resume: string;
  unsaved: string;
}

const COPY: Record<SupportedLocale, RevisitCopy> = {
  "zh-TW": {
    title: "決策回顧",
    intro: "收錄之後，過一段時間再確認它是否仍然合適。",
    show: "展開回顧",
    hide: "收合回顧",
    empty: "還沒有可回顧的決定。收錄這個專案後，就會自動排定第一次回顧。",
    schedule: (date, days) => `回顧日：${date}，每 ${days} 天一次。`,
    snoozed: (date) => `將在 ${date} 再次提醒。`,
    reasons: "依據",
    interval: "回顧間隔",
    auto: "自動",
    days: (count) => `${count} 天`,
    review: "標記為已回顧",
    undo: "復原回顧",
    snooze: (days) => `暫緩 ${days} 天`,
    resume: "取消暫緩",
    unsaved: "無法儲存在這台裝置上，這項變更在關閉專案後就會消失。",
  },
  "zh-CN": {
    title: "决策回顾",
    intro: "收录之后，过一段时间再确认它是否仍然合适。",
    show: "展开回顾",
    hide: "收起回顾",
    empty: "还没有可回顾的决定。收录这个项目后，就会自动安排第一次回顾。",
    schedule: (date, days) => `回顾日：${date}，每 ${days} 天一次。`,
    snoozed: (date) => `将在 ${date} 再次提醒。`,
    reasons: "依据",
    interval: "回顾间隔",
    auto: "自动",
    days: (count) => `${count} 天`,
    review: "标记为已回顾",
    undo: "撤销回顾",
    snooze: (days) => `暂缓 ${days} 天`,
    resume: "取消暂缓",
    unsaved: "无法保存在这台设备上，这项更改在关闭项目后就会消失。",
  },
  en: {
    title: "Decision review",
    intro: "Check after a while whether it is still the right choice.",
    show: "Show review",
    hide: "Hide review",
    empty: "There is no decision to review yet. Save this project and its first review is scheduled for you.",
    schedule: (date, days) => `Review date: ${date}, every ${days} days.`,
    snoozed: (date) => `The reminder returns on ${date}.`,
    reasons: "Why",
    interval: "Review interval",
    auto: "Auto",
    days: (count) => `${count} days`,
    review: "Mark as reviewed",
    undo: "Undo the review",
    snooze: (days) => `Snooze for ${days} days`,
    resume: "End the snooze",
    unsaved: "This could not be saved on this device and is lost once you close the project.",
  },
  ja: {
    title: "決定の見直し",
    intro: "保存してしばらくたったら、今も適切な選択かどうかを確認しましょう。",
    show: "見直しを表示",
    hide: "見直しを閉じる",
    empty: "見直す決定はまだありません。このプロジェクトを保存すると、最初の見直しが自動で予定されます。",
    schedule: (date, days) => `見直し日：${date}（${days} 日ごと）`,
    snoozed: (date) => `${date} に再び通知します。`,
    reasons: "理由",
    interval: "見直しの間隔",
    auto: "自動",
    days: (count) => `${count} 日`,
    review: "見直し済みにする",
    undo: "見直しを取り消す",
    snooze: (days) => `${days} 日延期`,
    resume: "延期をやめる",
    unsaved: "この端末に保存できませんでした。プロジェクトを閉じると変更は失われます。",
  },
  ko: {
    title: "결정 재검토",
    intro: "보관하고 시간이 지나면 여전히 알맞은 선택인지 확인하세요.",
    show: "재검토 보기",
    hide: "재검토 접기",
    empty: "아직 재검토할 결정이 없습니다. 이 프로젝트를 보관하면 첫 재검토 일정이 자동으로 잡힙니다.",
    schedule: (date, days) => `재검토 날짜: ${date}, ${days}일마다`,
    snoozed: (date) => `${date}에 다시 알립니다.`,
    reasons: "이유",
    interval: "재검토 간격",
    auto: "자동",
    days: (count) => `${count}일`,
    review: "재검토 완료로 표시",
    undo: "재검토 취소",
    snooze: (days) => `${days}일 미루기`,
    resume: "미루기 취소",
    unsaved: "이 기기에 저장하지 못했습니다. 프로젝트를 닫으면 변경 내용이 사라집니다.",
  },
};

const INTERVALS: readonly DecisionReviewInterval[] = ["auto", ...DECISION_REVIEW_INTERVAL_DAYS];

/** `day` is a calendar day, so no time zone may move it. */
const formatDay = (day: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(Date.parse(day));

interface DecisionRevisitSectionProps {
  repo: Repo;
  decision?: Decision;
  locale: SupportedLocale;
}

/** When to check a decision again. The date shows while folded; the rest waits for the reader. */
export function DecisionRevisitSection({ repo, decision, locale }: DecisionRevisitSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState(() => readDecisionReview(repo.fullName));
  /** What a review marked just now replaced. */
  const [replaced, setReplaced] = useState<DecisionReviewState | null>(null);
  const [saved, setSaved] = useState(true);
  const id = useId();
  const lang = COPY[locale] ? locale : "en";
  const copy = COPY[lang];

  const vitalityScore = useMemo(() => {
    // GitHub reports the license together with the homepage. Before that the score would count
    // everything unknown as missing and call a healthy project weak.
    const unsynced = !repo.license && repo.homepage === undefined;
    return unsynced ? null : scoreRepoVitality({ ...repo, licenseSpdx: repo.license }).score;
  }, [repo]);
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const review = evaluateDecisionReview(
    {
      repo: repo.fullName,
      decision: decision?.decision,
      keptAt: decision?.decidedAt,
      archived: repo.archived,
      pushedAt: repo.pushedAt,
      vitalityScore,
      note: decision?.note,
      reason: decision?.reason,
      review: state,
    },
    { timeZone },
  );
  const waiting = review.status === "due" || review.status === "overdue";

  const change = (next: DecisionReviewState, undo: DecisionReviewState | null = null) => {
    setState(next);
    setReplaced(undo);
    setSaved(writeDecisionReview(repo.fullName, next));
  };

  return (
    <div
      data-testid="decision-revisit-section"
      data-status={review.tracked ? review.status : "none"}
      lang={lang}
      className="card-surface px-4 py-4 sm:px-5"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 grow basis-[140px]">
          <h3 className="m-0 text-[13px] font-semibold text-[var(--ink)]">{copy.title}</h3>
          <p
            role="status"
            data-testid="revisit-status"
            className={`tabular m-0 mt-0.5 text-[12px] ${
              waiting ? "font-medium text-[var(--status-warn)]" : "text-[var(--ink-muted)]"
            }`}
          >
            {review.tracked ? describeDecisionReview(review, lang) : copy.intro}
          </p>
        </div>
        <button
          type="button"
          data-testid="revisit-toggle"
          aria-expanded={expanded}
          aria-controls={`${id}-panel`}
          aria-label={`${expanded ? copy.hide : copy.show} — ${copy.title}`}
          onClick={() => setExpanded(!expanded)}
          className="btn-ghost shrink-0"
          style={{ padding: "6px 12px", minHeight: 24 }}
        >
          {expanded ? copy.hide : copy.show}
        </button>
      </div>
      <div id={`${id}-panel`} hidden={!expanded}>
        {expanded && !review.dueOn && (
          <p
            data-testid="revisit-empty"
            className="m-0 mt-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
          >
            {copy.empty}
          </p>
        )}
        {expanded && review.dueOn && (
          <div className="mt-3 flex flex-col gap-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
            <p data-testid="revisit-date" className="tabular m-0 text-[var(--ink-secondary)]">
              {review.status === "paused"
                ? copy.snoozed(formatDay(review.dueOn, lang))
                : copy.schedule(formatDay(review.dueOn, lang), review.intervalDays)}
            </p>
            <div>
              <h4 id={`${id}-reasons`} className="m-0 text-[12px] font-medium text-[var(--ink-secondary)]">
                {copy.reasons}
              </h4>
              <ul
                aria-labelledby={`${id}-reasons`}
                data-testid="revisit-reasons"
                className="m-0 mt-1 list-disc space-y-0.5 pl-4"
              >
                {review.reasons.map((reason) => (
                  <li key={reason.code} data-reason={reason.code}>
                    {describeDecisionReviewReason(reason, lang)}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 id={`${id}-interval`} className="m-0 text-[12px] font-medium text-[var(--ink-secondary)]">
                {copy.interval}
              </h4>
              <div
                role="group"
                aria-labelledby={`${id}-interval`}
                className="mt-1 flex w-fit max-w-full flex-wrap gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] p-0.5"
              >
                {INTERVALS.map((interval) => (
                  <button
                    key={interval}
                    type="button"
                    data-testid={`revisit-interval-${interval}`}
                    aria-pressed={interval === review.interval}
                    onClick={() => {
                      if (interval !== review.interval) change(setDecisionReviewInterval(state, interval));
                    }}
                    className={`btn-press tabular h-7 cursor-pointer whitespace-nowrap rounded-[var(--radius-xs)] border-0 px-2 text-[12.5px] sm:px-2.5 font-medium [@media(hover:none)]:h-11 ${
                      interval === review.interval
                        ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
                        : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {interval === "auto" ? copy.auto : copy.days(interval)}
                  </button>
                ))}
              </div>
            </div>
            {/* Each button turns into its own reversal, so the focus stays where it was. */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="revisit-review"
                onClick={() =>
                  replaced ? change(replaced) : change(markDecisionReviewed(state), state)
                }
                className="btn-secondary h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11"
              >
                {replaced ? copy.undo : copy.review}
              </button>
              {(waiting || review.status === "paused") && (
                <button
                  type="button"
                  data-testid="revisit-snooze"
                  onClick={() =>
                    change(
                      waiting ? snoozeDecisionReview(state, { timeZone }) : resumeDecisionReview(state),
                    )
                  }
                  className="btn-ghost h-8 max-w-full px-3 text-[12.5px] [@media(hover:none)]:h-11"
                >
                  {waiting ? copy.snooze(DECISION_REVIEW_SNOOZE_DAYS) : copy.resume}
                </button>
              )}
            </div>
            {!saved && (
              <p role="alert" data-testid="revisit-unsaved" className="m-0 text-[var(--status-warn)]">
                {copy.unsaved}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
