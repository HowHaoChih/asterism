/**
 * Weekly review wizard: walks the reader through the plan of the week, one section at a time.
 *
 * The planner (weeklyReviewPlanner.ts in core) decides what belongs in the plan. This dialog
 * shows it in steps, keeps the check marks of the ISO week in localStorage, and hands out a
 * summary without any project name. The plan is remembered as well, so an action keeps its place
 * all week and work done elsewhere in the app counts as done here.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  ArrowSquareOut,
  Check,
  Copy,
  DownloadSimple,
  X,
} from "@phosphor-icons/react";
import {
  buildWeeklyReviewPlan,
  computeWeeklyReviewProgress,
  formatWeeklyReviewDueCounts,
  formatWeeklyReviewMarkdown,
  getWeeklyReviewWeek,
  resolveWeeklyReviewLocale,
  type WeeklyReviewAction,
  type WeeklyReviewSectionId,
  type WeeklyReviewSnapshot,
  type WeeklyReviewTally,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { downloadTextFile } from "../lib/download";
import {
  emptyWeeklyReviewRecord,
  readWeeklyReviewWeeks,
  recentlyDoneActionIds,
  writeWeeklyReviewWeek,
  type WeeklyReviewRecord,
} from "../lib/weeklyReviewStorage";
import { WEEKLY_REVIEW_STRINGS, type WeeklyReviewStrings } from "./weeklyReviewStrings";

export interface WeeklyReviewModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The library, the reading queue and the spaced reviews. */
  snapshot?: WeeklyReviewSnapshot | null;
  /** The "now" of the plan; defaults to the moment the wizard opens. */
  referenceDate?: Date | string | number | null;
  /** Minutes east of UTC; decides on which day a spaced review is due. Defaults to 0. */
  utcOffsetMinutes?: number;
  /** Whose check marks these are: the demo and every account have their own. */
  scope?: string;
  /** Opens the details of a project; without it the projects are not clickable. */
  onOpenRepo?: (fullName: string) => void;
  onClose: () => void;
}

/** Only a real ISO week reaches the filename, so it cannot hold a path or user text. */
export function buildWeeklyReviewFilename(weekKey: unknown): string {
  const week = typeof weekKey === "string" && /^\d{4}-W\d{2}$/.test(weekKey) ? weekKey : "plan";
  return `asterism-weekly-review-${week}.md`;
}

export function WeeklyReviewModal({ open, ...props }: WeeklyReviewModalProps) {
  return open ? <WeeklyReviewPanel {...props} /> : null;
}

type StepId = "focus" | WeeklyReviewSectionId | "wrap";
type ExportState = "copied" | "copyFailed" | "downloaded" | "downloadFailed" | null;

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

function WeeklyReviewPanel({
  locale,
  snapshot,
  referenceDate,
  utcOffsetMinutes,
  scope = "default",
  onOpenRepo,
  onClose,
}: Omit<WeeklyReviewModalProps, "open">) {
  const activeLocale = resolveWeeklyReviewLocale(locale);
  const copy = WEEKLY_REVIEW_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const exportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [openedAt] = useState(() => Date.now());
  const now = referenceDate ?? openedAt;
  const { weekKey } = useMemo(() => getWeeklyReviewWeek(now), [now]);

  const [weeks] = useState(() => readWeeklyReviewWeeks(scope));
  const [record, setRecord] = useState<WeeklyReviewRecord>(
    () => weeks.get(weekKey) ?? emptyWeeklyReviewRecord(),
  );
  const [saved, setSaved] = useState(true);
  const [exportState, setExportState] = useState<ExportState>(null);

  const { planned, focus: plannedFocus } = record;
  const plan = useMemo(
    () =>
      buildWeeklyReviewPlan(snapshot, {
        referenceDate: now,
        utcOffsetMinutes,
        locale: activeLocale,
        plannedActionIds: planned,
        focusActionIds: plannedFocus,
        recentlyDoneActionIds: recentlyDoneActionIds(weeks, weekKey),
      }),
    [snapshot, now, utcOffsetMinutes, activeLocale, planned, plannedFocus, weeks, weekKey],
  );
  const done = useMemo(() => new Set(record.done), [record.done]);
  const progress = useMemo(() => computeWeeklyReviewProgress(plan, done), [plan, done]);

  const update = (patch: Partial<WeeklyReviewRecord>) => {
    const next = { ...record, ...patch };
    setRecord(next);
    setSaved(writeWeeklyReviewWeek(scope, weekKey, next));
  };

  // The plan of the week is settled the first time it is seen.
  useEffect(() => {
    if (plan.actions.length === 0) return;
    const nextPlanned = plan.actions.map((action) => action.id);
    const nextFocus = plan.focus.map((action) => action.id);
    if (sameIds(nextPlanned, planned) && sameIds(nextFocus, plannedFocus)) return;
    update({ planned: nextPlanned, focus: nextFocus });
  });

  useEffect(
    () => () => {
      if (exportTimer.current) clearTimeout(exportTimer.current);
    },
    [],
  );

  const steps: Array<{ id: StepId; title: string; short: string; body: string; tally: WeeklyReviewTally }> = [
    { id: "focus", title: copy.focusTitle, short: copy.focusShort, body: copy.focusBody, tally: progress.focus },
    ...plan.sections.map((section) => ({
      id: section.id,
      title: section.title,
      short: copy.sectionShort[section.id],
      body: section.description,
      tally: progress.sections[section.id],
    })),
    { id: "wrap", title: copy.wrapTitle, short: copy.wrapShort, body: copy.wrapBody, tally: progress },
  ];
  const stepIndex = Math.min(record.step, steps.length - 1);
  const step = steps[stepIndex]!;
  const section = plan.sections.find((entry) => entry.id === step.id);
  const dueCounts = formatWeeklyReviewDueCounts(section?.dueCounts, activeLocale);
  const isLast = stepIndex === steps.length - 1;

  const goTo = (index: number, target: "heading" | "step") => {
    update({ step: index });
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    // The heading and the step buttons are always mounted, so focus may move right away.
    if (target === "heading") headingRef.current?.focus({ preventScroll: true });
    else document.getElementById(`${id}-step-${index}`)?.focus();
  };

  const onStepKeyDown = (ev: KeyboardEvent<HTMLButtonElement>, index: number) => {
    // Alt + Left is "back" in the browser.
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const last = steps.length - 1;
    const next =
      ev.key === "ArrowRight"
        ? Math.min(last, index + 1)
        : ev.key === "ArrowLeft"
          ? Math.max(0, index - 1)
          : ev.key === "Home"
            ? 0
            : ev.key === "End"
              ? last
              : null;
    if (next === null) return;
    ev.preventDefault();
    if (next !== index) goTo(next, "step");
  };

  const toggle = (actionId: string) =>
    update({
      done: done.has(actionId)
        ? record.done.filter((entry) => entry !== actionId)
        : [...record.done, actionId],
    });

  const report = (state: ExportState) => {
    setExportState(state);
    if (exportTimer.current) clearTimeout(exportTimer.current);
    exportTimer.current = setTimeout(() => setExportState(null), 2400);
  };
  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatWeeklyReviewMarkdown(plan, done));
      report("copied");
    } catch {
      report("copyFailed");
    }
  };
  const downloadSummary = () => {
    try {
      downloadTextFile({
        content: formatWeeklyReviewMarkdown(plan, done),
        filename: buildWeeklyReviewFilename(plan.weekKey),
        mimeType: "text/markdown;charset=utf-8",
      });
      report("downloaded");
    } catch {
      report("downloadFailed");
    }
  };

  const actionList = (actions: readonly WeeklyReviewAction[]) => (
    <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0" data-testid="weekly-review-actions">
      {actions.map((action) => (
        <ActionRow
          key={action.id}
          action={action}
          checked={action.resolved || done.has(action.id)}
          copy={copy}
          onToggle={() => toggle(action.id)}
          onOpenRepo={onOpenRepo}
        />
      ))}
    </ul>
  );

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
        aria-labelledby={`${id}-title`}
        lang={activeLocale}
        data-testid="weekly-review-modal"
        tabIndex={-1}
        // One height for every step, so that "Next" stays under the pointer.
        data-mobile="page"
        className={`dialog-surface relative flex max-h-full w-full max-w-[680px] flex-col overflow-hidden ${
          plan.actions.length > 0 ? "h-[720px]" : ""
        }`}
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            data-testid="weekly-review-title"
            className="m-0 min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <span className="tabular mr-auto shrink-0 text-[12px] text-[var(--ink-muted)]">
            <span data-testid="weekly-review-week">{plan.weekKey}</span>
            <span className="max-sm:hidden"> · {copy.week(plan.weekStart, plan.weekEnd)}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            data-testid="weekly-review-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        {plan.actions.length === 0 ? (
          <div
            data-testid={plan.isEmpty ? "weekly-review-empty" : "weekly-review-clear"}
            className="min-h-0 overflow-y-auto px-4 py-10 text-center sm:px-6"
          >
            <h3 className="m-0 text-[15px] font-semibold text-[var(--ink)]">
              {plan.isEmpty ? copy.emptyTitle : copy.clearTitle}
            </h3>
            <p className="mx-auto mb-0 mt-2 max-w-[44ch] text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
              {plan.isEmpty ? copy.emptyBody : copy.clearBody}
            </p>
          </div>
        ) : (
          <>
            <nav aria-label={copy.steps} className="shrink-0 px-2 pt-2 sm:px-4">
              <ol
                className="m-0 grid list-none gap-1 p-0"
                style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
              >
                {steps.map(({ id: stepId, title, short, tally }, index) => {
                  const current = index === stepIndex;
                  // The last step sums up the others, so it has no check mark of its own.
                  const complete = stepId !== "wrap" && tally.total > 0 && tally.done === tally.total;
                  return (
                    <li key={stepId} className="min-w-0">
                      <button
                        type="button"
                        id={`${id}-step-${index}`}
                        data-testid={`weekly-review-step-${stepId}`}
                        data-complete={complete}
                        aria-current={current ? "step" : undefined}
                        onClick={() => goTo(index, "step")}
                        onKeyDown={(ev) => onStepKeyDown(ev, index)}
                        className="btn-ghost relative min-h-11 w-full min-w-0 flex-col gap-0.5"
                        style={{
                          padding: "4px 2px",
                          height: "auto",
                          fontSize: 11.5,
                          ...(current
                            ? { background: "var(--accent-soft)", color: "var(--ink)", fontWeight: 600 }
                            : {}),
                        }}
                      >
                        <span className="tabular flex h-4 items-center">
                          {complete ? (
                            <Check size={13} weight="bold" color="var(--status-ok)" aria-hidden="true" />
                          ) : (
                            index + 1
                          )}
                        </span>{" "}
                        <span className="block max-w-full truncate">{short}</span>
                        {/* The rest of the name; it starts with what is visible, for speech input. */}
                        <span className="sr-only">
                          {`: ${title}${
                            stepId !== "wrap" && tally.total > 0 ? copy.stepDone(tally.done, tally.total) : ""
                          }`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </nav>

            <div
              ref={bodyRef}
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6"
            >
              <section aria-labelledby={`${id}-heading`} data-testid={`weekly-review-panel-${step.id}`}>
                <h3
                  ref={headingRef}
                  id={`${id}-heading`}
                  tabIndex={-1}
                  data-testid="weekly-review-heading"
                  className="m-0 text-[15px] font-semibold text-[var(--ink)] outline-none"
                >
                  {step.title}
                </h3>
                <p className="m-0 mt-1 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
                  {step.body}
                </p>
                {dueCounts && (
                  <p
                    data-testid="weekly-review-due-counts"
                    className="tabular m-0 mt-2 text-[12.5px] font-[550] leading-[1.5] text-[var(--ink)]"
                  >
                    {dueCounts}
                  </p>
                )}

                {step.id === "focus" && (
                  <>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Goal name="focus" label={copy.focusGoal} tally={progress.focus} copy={copy} />
                      <Goal name="plan" label={copy.planGoal} tally={progress} copy={copy} />
                    </div>
                    {actionList(plan.focus)}
                  </>
                )}

                {section &&
                  (section.actions.length > 0 ? (
                    actionList(section.actions)
                  ) : (
                    <p
                      data-testid="weekly-review-section-clear"
                      className="card-surface m-0 mt-3 p-3.5 text-[13px] text-[var(--ink-muted)]"
                    >
                      {copy.sectionClear}
                    </p>
                  ))}
                {section && section.leftOutCount > 0 && (
                  <p
                    data-testid="weekly-review-left-out"
                    className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
                  >
                    {copy.leftOut(section.leftOutCount)}
                  </p>
                )}

                {step.id === "wrap" && (
                  <>
                    {progress.done === progress.total && (
                      <div className="card-surface mt-3 p-3.5" data-testid="weekly-review-finished">
                        <p className="m-0 text-[13px] font-semibold text-[var(--status-ok)]">
                          {copy.finishedTitle}
                        </p>
                        <p className="m-0 mt-1 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)]">
                          {copy.finishedBody}
                        </p>
                      </div>
                    )}
                    <div className="mt-3 flex flex-col gap-2">
                      <Goal name="plan" label={copy.planGoal} tally={progress} copy={copy} />
                      <Goal name="focus" label={copy.focusGoal} tally={progress.focus} copy={copy} />
                      {plan.sections
                        .filter((entry) => entry.actions.length > 0)
                        .map((entry) => (
                          <Goal
                            key={entry.id}
                            name={entry.id}
                            label={entry.title}
                            tally={progress.sections[entry.id]}
                            copy={copy}
                          />
                        ))}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void copySummary()}
                        data-testid="weekly-review-copy"
                        className="btn-secondary h-8 [@media(hover:none)]:h-11"
                        style={{ padding: "0 10px", fontSize: 12 }}
                      >
                        <Copy size={14} aria-hidden="true" />
                        {copy.copy}
                      </button>
                      <button
                        type="button"
                        onClick={downloadSummary}
                        data-testid="weekly-review-download"
                        className="btn-secondary h-8 [@media(hover:none)]:h-11"
                        style={{ padding: "0 10px", fontSize: 12 }}
                      >
                        <DownloadSimple size={14} aria-hidden="true" />
                        {copy.download}
                      </button>
                      <span
                        role="status"
                        data-testid="weekly-review-export-status"
                        className="text-[12px] text-[var(--ink-secondary)]"
                      >
                        {exportState ? copy[exportState] : ""}
                      </span>
                    </div>
                    <p className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
                      {copy.privacy}
                    </p>
                  </>
                )}
              </section>
            </div>

            <div className="shrink-0 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6">
              {!saved && (
                <p
                  role="alert"
                  data-testid="weekly-review-not-saved"
                  className="m-0 mb-2 text-[12px] leading-[1.5] text-[var(--status-warn)]"
                >
                  {copy.notSaved}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => goTo(stepIndex - 1, "heading")}
                  disabled={stepIndex === 0}
                  data-testid="weekly-review-back"
                  className="btn-ghost h-8 shrink-0 [@media(hover:none)]:h-11"
                  style={{ padding: "0 10px", fontSize: 12.5 }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  {copy.back}
                </button>
                <span
                  className="tabular mx-auto min-w-0 truncate text-[12px] text-[var(--ink-muted)]"
                  data-testid="weekly-review-minutes"
                >
                  {copy.minutesLeft(progress.remainingMinutes)}
                </span>
                <button
                  type="button"
                  onClick={() => (isLast ? onClose() : goTo(stepIndex + 1, "heading"))}
                  data-testid="weekly-review-next"
                  className="btn-primary h-8 shrink-0 [@media(hover:none)]:h-11"
                  style={{ padding: "0 12px", fontSize: 12.5 }}
                >
                  {isLast ? copy.finish : copy.next}
                  {!isLast && <ArrowRight size={14} aria-hidden="true" />}
                </button>
              </div>
              <span role="status" className="sr-only" data-testid="weekly-review-step-status">
                {copy.stepOf(stepIndex + 1, steps.length, step.title)}
              </span>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** One goal with its progress bar. */
function Goal({
  name,
  label,
  tally,
  copy,
}: {
  name: string;
  label: string;
  tally: WeeklyReviewTally;
  copy: WeeklyReviewStrings;
}) {
  const text = copy.progress(tally.done, tally.total, tally.percent);
  return (
    <div className="card-surface min-w-0 p-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="min-w-0 text-[12.5px] font-[550] text-[var(--ink)]">{label}</span>
        <span className="tabular text-[12px] text-[var(--ink-muted)]">{text}</span>
      </div>
      <div
        role="progressbar"
        data-testid={`weekly-review-goal-${name}`}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={tally.percent}
        aria-valuetext={text}
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: "var(--divider)" }}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${tally.percent}%`,
            background: tally.percent === 100 ? "var(--status-ok)" : "var(--accent)",
          }}
        />
      </div>
    </div>
  );
}

function ActionRow({
  action,
  checked,
  copy,
  onToggle,
  onOpenRepo,
}: {
  action: WeeklyReviewAction;
  checked: boolean;
  copy: WeeklyReviewStrings;
  onToggle: () => void;
  onOpenRepo?: (fullName: string) => void;
}) {
  const details = [action.releaseTag, action.detail, copy.minutes(action.estimatedMinutes)].filter(Boolean);
  return (
    <li
      data-testid="weekly-review-action"
      data-action-id={action.id}
      data-resolved={action.resolved}
      className="card-surface flex min-w-0 items-start gap-2 p-1"
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-[var(--radius-md)] p-2">
        <input
          type="checkbox"
          checked={checked}
          disabled={action.resolved}
          onChange={onToggle}
          className="m-0 mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
        />
        <span className="min-w-0 flex-1">
          <span
            className={`block text-[13px] font-semibold [overflow-wrap:anywhere] ${
              checked ? "text-[var(--ink-muted)] line-through" : "text-[var(--ink)]"
            }`}
          >
            {action.fullName}
          </span>{" "}
          <span className="block text-[12.5px] leading-[1.5] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
            {action.title}
          </span>{" "}
          <span className="tabular mt-0.5 block text-[12px] leading-[1.5] text-[var(--ink-muted)] [overflow-wrap:anywhere]">
            {details.join(" · ")}
          </span>
        </span>
      </label>
      {onOpenRepo && (
        <button
          type="button"
          onClick={() => onOpenRepo(action.fullName)}
          data-testid="weekly-review-open"
          aria-label={copy.open(action.fullName)}
          title={copy.open(action.fullName)}
          className="btn-ghost m-1 h-7 w-7 shrink-0 [@media(hover:none)]:m-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
          style={{ padding: 0 }}
        >
          <ArrowSquareOut size={15} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
