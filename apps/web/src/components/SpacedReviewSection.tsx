/**
 * Spaced review inside the reading queue: the saved projects that are due for another look, a
 * grade that plans the next one, and what comes later. Folded until the reader asks for it.
 *
 * The dates come from the engine in core and are kept in this browser. Reading goals are shown on
 * the cards but never stored with the dates or copied.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, CaretDown, CaretUp, ClockCounterClockwise, Copy } from "@phosphor-icons/react";
import {
  SPACED_REVIEW_DEFAULT_SNOOZE_DAYS,
  SPACED_REVIEW_GRADES,
  buildSpacedReviewPlan,
  formatSpacedReviewMarkdown,
  gradeSpacedReview,
  normalizeLocale,
  previewSpacedReview,
  snoozeSpacedReview,
  spacedReviewLabels,
  type SpacedReviewEntry,
  type SpacedReviewOptions,
  type SpacedReviewState,
  type SupportedLocale,
} from "@asterism/core";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import {
  SPACED_REVIEW_STORAGE_KEY,
  findSpacedReview,
  readSpacedReviews,
  replaceSpacedReview,
  writeSpacedReviews,
} from "../lib/spacedReviewStorage";

interface Strings {
  intro: string;
  due: (n: number) => string;
  overdue: (n: number) => string;
  noneDue: string;
  gradeGroup: (repo: string) => string;
  snooze: (days: string) => string;
  openOnGitHub: (repo: string) => string;
  goal: string;
  planned: (repo: string, date: string) => string;
  undo: string;
  undone: (repo: string) => string;
  notSaved: string;
  caughtUp: string;
  next: (repo: string, date: string) => string;
  noProjects: string;
  upcoming: (n: number) => string;
  copy: string;
  copied: string;
  copyFailed: string;
}

export const SPACED_REVIEW_STRINGS: Record<SupportedLocale, Strings> = {
  "zh-TW": {
    intro: "再看一眼這些專案，選出你還記得多少，下次複習日期會跟著調整。",
    due: (n) => `${n} 個到期`,
    overdue: (n) => `${n} 個逾期`,
    noneDue: "今天沒有到期",
    gradeGroup: (repo) => `你還記得 ${repo} 多少？按鈕上的天數是下次複習的時間`,
    snooze: (days) => `延後 ${days}`,
    openOnGitHub: (repo) => `在 GitHub 開啟 ${repo}`,
    goal: "研讀目標：",
    planned: (repo, date) => `${repo} 下次複習：${date}`,
    undo: "復原",
    undone: (repo) => `已復原 ${repo} 的複習`,
    notSaved: "瀏覽器無法儲存這次變更，關閉清單後就會遺失。",
    caughtUp: "今天沒有要複習的專案。",
    next: (repo, date) => `下一個是 ${repo}，${date}。`,
    noProjects: "把專案加入研讀清單後，隔天就會出現在這裡。",
    upcoming: (n) => `之後的複習（${n}）`,
    copy: "複製複習清單",
    copied: "已複製複習清單，不含研讀目標。",
    copyFailed: "無法複製，請檢查剪貼簿權限。",
  },
  "zh-CN": {
    intro: "再看一眼这些项目，选出你还记得多少，下次复习日期会随之调整。",
    due: (n) => `${n} 个到期`,
    overdue: (n) => `${n} 个逾期`,
    noneDue: "今天没有到期",
    gradeGroup: (repo) => `你还记得 ${repo} 多少？按钮上的天数是下次复习的时间`,
    snooze: (days) => `推迟 ${days}`,
    openOnGitHub: (repo) => `在 GitHub 打开 ${repo}`,
    goal: "研读目标：",
    planned: (repo, date) => `${repo} 下次复习：${date}`,
    undo: "撤销",
    undone: (repo) => `已撤销 ${repo} 的复习`,
    notSaved: "浏览器无法保存这次更改，关闭清单后就会丢失。",
    caughtUp: "今天没有要复习的项目。",
    next: (repo, date) => `下一个是 ${repo}，${date}。`,
    noProjects: "把项目加入研读清单后，第二天就会出现在这里。",
    upcoming: (n) => `之后的复习（${n}）`,
    copy: "复制复习清单",
    copied: "已复制复习清单，不含研读目标。",
    copyFailed: "无法复制，请检查剪贴板权限。",
  },
  en: {
    intro: "Take another look and say how well you remember each project. That sets its next date.",
    due: (n) => `${n} due`,
    overdue: (n) => `${n} overdue`,
    noneDue: "Nothing due today",
    gradeGroup: (repo) => `How well do you remember ${repo}? The days on a button lead to the next review`,
    snooze: (days) => `Snooze ${days}`,
    openOnGitHub: (repo) => `Open ${repo} on GitHub`,
    goal: "Research goal:",
    planned: (repo, date) => `Next review of ${repo}: ${date}`,
    undo: "Undo",
    undone: (repo) => `Review of ${repo} undone`,
    notSaved: "The browser could not save this change. It is lost when you close the queue.",
    caughtUp: "Nothing to review today.",
    next: (repo, date) => `Next is ${repo} on ${date}.`,
    noProjects: "Add a project to the reading queue and it comes up here the next day.",
    upcoming: (n) => `Later reviews (${n})`,
    copy: "Copy review list",
    copied: "Review list copied, without research goals.",
    copyFailed: "Could not copy. Check the clipboard permission.",
  },
  ja: {
    intro: "もう一度見て、どれくらい覚えているかを選ぶと、次の復習日が決まります。",
    due: (n) => `${n} 件が期限`,
    overdue: (n) => `${n} 件超過`,
    noneDue: "今日の復習なし",
    gradeGroup: (repo) => `${repo} をどれくらい覚えていますか？ボタンの日数は次の復習までの期間です`,
    snooze: (days) => `${days}延期`,
    openOnGitHub: (repo) => `GitHub で ${repo} を開く`,
    goal: "読書の目的：",
    planned: (repo, date) => `${repo} の次の復習：${date}`,
    undo: "元に戻す",
    undone: (repo) => `${repo} の復習を元に戻しました`,
    notSaved: "ブラウザーに保存できませんでした。キューを閉じるとこの変更は失われます。",
    caughtUp: "今日復習するプロジェクトはありません。",
    next: (repo, date) => `次は ${date} の ${repo} です。`,
    noProjects: "読書キューにプロジェクトを追加すると、翌日ここに表示されます。",
    upcoming: (n) => `今後の復習（${n}）`,
    copy: "復習リストをコピー",
    copied: "復習リストをコピーしました（読書の目的は含みません）。",
    copyFailed: "コピーできません。クリップボードの権限を確認してください。",
  },
  ko: {
    intro: "다시 살펴보고 얼마나 기억나는지 고르면 다음 복습일이 정해집니다.",
    due: (n) => `복습 ${n}개`,
    overdue: (n) => `${n}개 지남`,
    noneDue: "오늘 복습 없음",
    gradeGroup: (repo) => `${repo}, 얼마나 기억나나요? 버튼의 일수는 다음 복습까지의 기간입니다`,
    snooze: (days) => `${days} 미루기`,
    openOnGitHub: (repo) => `GitHub에서 ${repo} 열기`,
    goal: "독서 목표:",
    planned: (repo, date) => `${repo} 다음 복습: ${date}`,
    undo: "실행 취소",
    undone: (repo) => `${repo} 복습을 되돌렸습니다`,
    notSaved: "브라우저에 저장하지 못했습니다. 큐를 닫으면 이 변경은 사라집니다.",
    caughtUp: "오늘 복습할 프로젝트가 없습니다.",
    next: (repo, date) => `다음은 ${date}, ${repo}입니다.`,
    noProjects: "독서 큐에 프로젝트를 추가하면 다음 날 여기에 나타납니다.",
    upcoming: (n) => `이후 복습 (${n})`,
    copy: "복습 목록 복사",
    copied: "복습 목록을 복사했습니다. 독서 목표는 포함되지 않습니다.",
    copyFailed: "복사하지 못했습니다. 클립보드 권한을 확인하세요.",
  },
};

export interface SpacedReviewSectionProps {
  /** The reading queue. Every project in it takes part, whatever its stage. */
  items: readonly ReadingQueueEntry[];
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
  /** Opens the project in the app. Without it the name leads to GitHub. */
  onSelectRepo?: (fullName: string) => void;
}

/** Where the keyboard goes after a card has left or come back. */
type FocusTarget = { index: number } | { fullName: string };

function clock(now: Date): SpacedReviewOptions {
  return { referenceDate: now, utcOffsetMinutes: -now.getTimezoneOffset() };
}

export function SpacedReviewSection({ items, locale, onSelectRepo }: SpacedReviewSectionProps) {
  const language = normalizeLocale(locale, "en");
  const strings = SPACED_REVIEW_STRINGS[language];
  const labels = spacedReviewLabels(language);
  const titleId = useId();
  const panelId = `${titleId}-panel`;

  const [expanded, setExpanded] = useState(false);
  const [reviews, setReviews] = useState(() => readSpacedReviews());
  /** The last change, for the message and for undo. */
  const [last, setLast] = useState<{ fullName: string; before: SpacedReviewState | null } | null>(null);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState(true);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const focusTarget = useRef<FocusTarget | null>(null);

  // Another tab may have graded a project. A null key means that everything was cleared.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SPACED_REVIEW_STORAGE_KEY) return;
      setReviews(readSpacedReviews());
      setLast(null);
      setMessage("");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const now = new Date();
  const today = now.toDateString();
  const plan = useMemo(() => {
    const known = new Map(reviews.map((review) => [review.fullName.toLowerCase(), review]));
    return buildSpacedReviewPlan(
      items.map(({ fullName, addedAt, goalNote }) => ({
        ...known.get(fullName.toLowerCase()),
        fullName,
        keptAt: addedAt,
        hasNotes: goalNote.trim() !== "",
      })),
      clock(new Date()),
    );
    // `today` stands for the clock: a plan is valid for one calendar day.
  }, [items, reviews, today]);
  const goals = useMemo(
    () => new Map(items.map((item) => [item.fullName.toLowerCase(), item.goalNote.trim()])),
    [items],
  );
  const due = [...plan.overdue, ...plan.dueToday];

  // The graded card leaves with the button that had the focus. Go on with the card in its place.
  useEffect(() => {
    const target = focusTarget.current;
    if (!target) return;
    focusTarget.current = null;
    const names = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-review-open]") ?? [])];
    const next =
      "index" in target
        ? names[Math.min(target.index, names.length - 1)]
        : names.find((el) => el.dataset.reviewOpen === target.fullName);
    (next ?? toggleRef.current)?.focus();
  }, [reviews]);

  const dateFormat = useMemo(() => {
    const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" };
    const near = new Intl.DateTimeFormat(language, options);
    const far = new Intl.DateTimeFormat(language, { ...options, year: "numeric" });
    // The year only where it differs from this one.
    return (day: string) =>
      (day.slice(0, 4) === plan.today.slice(0, 4) ? near : far).format(new Date(`${day}T00:00:00Z`));
  }, [language, plan.today]);

  const apply = (fullName: string, record: SpacedReviewState | null, target: FocusTarget) => {
    const next = replaceSpacedReview(reviews, fullName, record);
    focusTarget.current = target;
    setReviews(next);
    setSaved(writeSpacedReviews(next));
    setCopyState("idle");
  };
  const change = (entry: SpacedReviewEntry, record: SpacedReviewState) => {
    const { fullName } = entry;
    setLast({ fullName, before: findSpacedReview(reviews, fullName) });
    setMessage(strings.planned(fullName, dateFormat(record.dueOn!)));
    apply(fullName, record, { index: due.indexOf(entry) });
  };
  const undo = () => {
    if (!last) return;
    apply(last.fullName, last.before, { fullName: last.fullName });
    setMessage(strings.undone(last.fullName));
    setLast(null);
  };
  const copyList = async () => {
    try {
      await navigator.clipboard.writeText(formatSpacedReviewMarkdown(plan, { locale: language }));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const Caret = expanded ? CaretUp : CaretDown;
  const snoozeLabel = strings.snooze(labels.days(SPACED_REVIEW_DEFAULT_SNOOZE_DAYS));
  const smallButton = "h-7 px-2 text-[11.5px] [@media(hover:none)]:h-10";

  return (
    <section
      aria-labelledby={titleId}
      lang={language}
      data-testid="spaced-review-section"
      className="mb-3 min-w-0 rounded-[var(--radius-md)] border border-solid"
      style={{ borderColor: "var(--border)", background: "var(--surface)" }}
    >
      <h3 className="m-0">
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          data-testid="spaced-review-toggle"
          onClick={() => setExpanded(!expanded)}
          className="btn-ghost w-full min-w-0 text-left"
          style={{ justifyContent: "flex-start", gap: 8, minHeight: 40, padding: "6px 10px" }}
        >
          <ClockCounterClockwise size={15} aria-hidden="true" className="shrink-0" />
          <span id={titleId} className="shrink-0 text-[12.5px] font-semibold" style={{ color: "var(--ink)" }}>
            {labels.title}
          </span>{" "}
          <span
            data-testid="spaced-review-count"
            className="tabular min-w-0 flex-1 truncate text-right text-[11.5px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {plan.dueCount === 0 ? (
              strings.noneDue
            ) : (
              <>
                <span style={{ color: "var(--ink)" }}>{strings.due(plan.dueCount)}</span>
                {plan.overdue.length > 0 && (
                  <span style={{ color: "var(--status-warn)" }}> · {strings.overdue(plan.overdue.length)}</span>
                )}
              </>
            )}
          </span>
          <Caret size={13} aria-hidden="true" className="shrink-0" />
        </button>
      </h3>

      <div
        id={panelId}
        hidden={!expanded}
        className="border-0 border-t border-solid px-2.5 pb-2.5 pt-2"
        style={{ borderColor: "var(--divider)" }}
      >
        {expanded && (
          <>
            {due.length > 0 && (
              <p className="m-0 text-[12px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
                {strings.intro}
              </p>
            )}

            <div className="flex min-w-0 items-center gap-2 text-[12px] leading-[1.5]">
              <p
                role="status"
                data-testid="spaced-review-status"
                className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere]"
                style={{ color: "var(--ink-secondary)" }}
              >
                {message && <span className="block py-1.5">{message}</span>}
                {!saved && (
                  <span className="block pb-1.5" style={{ color: "var(--status-danger)" }}>
                    {strings.notSaved}
                  </span>
                )}
              </p>
              {last && (
                <button
                  type="button"
                  data-testid="spaced-review-undo"
                  onClick={undo}
                  className={`btn-secondary shrink-0 ${smallButton}`}
                >
                  {strings.undo}
                </button>
              )}
            </div>

            {due.length > 0 ? (
              <ul ref={listRef} data-testid="spaced-review-list" className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
                {due.map((entry) => {
                  const { fullName } = entry;
                  const url = `https://github.com/${fullName}`;
                  const goal = goals.get(fullName.toLowerCase());
                  const preview = previewSpacedReview(entry, clock(now));
                  return (
                    <li
                      key={fullName.toLowerCase()}
                      data-testid="spaced-review-card"
                      data-fullname={fullName}
                      data-bucket={entry.bucket}
                      className="min-w-0 rounded-[var(--radius-sm)] px-2.5 py-2"
                      style={{ background: "var(--surface-subtle)" }}
                    >
                      <div className="flex min-w-0 items-center gap-1">
                        <div className="min-w-0 flex-1">
                          {onSelectRepo ? (
                            <button
                              type="button"
                              data-review-open={fullName}
                              title={fullName}
                              onClick={() => onSelectRepo(fullName)}
                              className="btn-ghost min-w-0 max-w-full text-left"
                              style={{ color: "var(--ink)", padding: "6px 2px" }}
                            >
                              {/* The button is a flex box, which cannot shorten its own text. */}
                              <span className="truncate leading-[1.3]">{fullName}</span>
                            </button>
                          ) : (
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-review-open={fullName}
                              title={fullName}
                              className="block truncate px-0.5 py-1 text-[13px] font-medium underline underline-offset-2"
                              style={{ color: "var(--ink)" }}
                            >
                              {fullName}
                            </a>
                          )}
                        </div>
                        <a
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={strings.openOnGitHub(fullName)}
                          title={strings.openOnGitHub(fullName)}
                          data-testid="spaced-review-github"
                          className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
                          style={{ padding: 0 }}
                        >
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </a>
                      </div>
                      <p
                        data-testid="spaced-review-dates"
                        className="tabular m-0 px-0.5 text-[11.5px] leading-[1.5]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {entry.bucket === "overdue" ? (
                          <>
                            {labels.dueOn(dateFormat(entry.dueOn))}
                            {" · "}
                            <span style={{ color: "var(--status-warn)" }}>{labels.overdueBy(-entry.daysUntilDue)}</span>
                          </>
                        ) : (
                          labels.buckets.dueToday
                        )}
                        {" · "}
                        {entry.lastReviewedOn
                          ? labels.lastReviewed(dateFormat(entry.lastReviewedOn))
                          : labels.neverReviewed}
                      </p>
                      {goal && (
                        <p
                          data-testid="spaced-review-goal"
                          className="m-0 mt-1 px-0.5 text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
                          style={{ color: "var(--ink-secondary)" }}
                        >
                          <span style={{ color: "var(--ink-muted)" }}>{strings.goal}</span> {goal}
                        </p>
                      )}
                      <div
                        role="group"
                        aria-label={strings.gradeGroup(fullName)}
                        className="mt-2 grid grid-cols-4 gap-1.5"
                      >
                        {SPACED_REVIEW_GRADES.map((grade) => (
                          <button
                            key={grade}
                            type="button"
                            data-grade={grade}
                            onClick={() => change(entry, gradeSpacedReview(entry, grade, clock(new Date())))}
                            className="btn-secondary min-h-10 min-w-0 flex-col text-[12px]"
                            style={{ padding: "4px 2px", gap: 3 }}
                          >
                            <span>{labels.grades[grade]}</span>{" "}
                            <span className="tabular text-[11px] font-normal" style={{ color: "var(--ink-muted)" }}>
                              {labels.days(preview[grade])}
                            </span>
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        data-testid="spaced-review-snooze"
                        aria-label={`${snoozeLabel} — ${fullName}`}
                        onClick={() => change(entry, snoozeSpacedReview(entry, clock(new Date())))}
                        className={`btn-ghost -ml-1.5 mt-1 ${smallButton}`}
                        style={{ padding: "0 8px" }}
                      >
                        {snoozeLabel}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p
                data-testid="spaced-review-empty"
                className="m-0 text-[12.5px] leading-[1.6] [overflow-wrap:anywhere]"
                style={{ color: "var(--ink-muted)" }}
              >
                {plan.total === 0 ? (
                  strings.noProjects
                ) : (
                  <>
                    <span className="font-medium" style={{ color: "var(--ink-secondary)" }}>
                      {strings.caughtUp}
                    </span>{" "}
                    {strings.next(plan.upcoming[0].fullName, dateFormat(plan.upcoming[0].dueOn))}
                  </>
                )}
              </p>
            )}

            {plan.upcoming.length > 0 && (
              <details className="mt-2 min-w-0" data-testid="spaced-review-upcoming">
                <summary
                  className="w-fit cursor-pointer rounded-[var(--radius-xs)] py-1 text-[12px] font-medium [@media(hover:none)]:py-2.5"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {strings.upcoming(plan.upcoming.length)}
                </summary>
                <ul className="m-0 list-none p-0 text-[12px]">
                  {plan.upcoming.map((entry) => (
                    <li key={entry.fullName.toLowerCase()} className="flex min-h-6 min-w-0 items-baseline gap-2">
                      <span
                        title={entry.fullName}
                        className="min-w-0 flex-1 truncate"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        {entry.fullName}
                      </span>
                      <span className="tabular shrink-0" style={{ color: "var(--ink-muted)" }}>
                        {dateFormat(entry.dueOn)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {plan.total > 0 && (
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <button
                  type="button"
                  data-testid="spaced-review-copy"
                  onClick={() => void copyList()}
                  className={`btn-secondary shrink-0 ${smallButton}`}
                >
                  <Copy size={13} aria-hidden="true" className="shrink-0" />
                  {strings.copy}
                </button>
                <p
                  role="status"
                  data-testid="spaced-review-copy-status"
                  className="m-0 min-w-0 text-[11.5px] leading-[1.5]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {copyState !== "idle" && (copyState === "copied" ? strings.copied : strings.copyFailed)}
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
