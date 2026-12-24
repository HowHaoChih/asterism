/**
 * Focus timer: runs the plan of the focus session planner as focus blocks and breaks.
 *
 * The countdown changes every second for the eye only. Screen readers get a separate live
 * region that speaks when something happens and every five minutes.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { ArrowRight, Pause, Play } from "@phosphor-icons/react";
import {
  createFocusTimer,
  currentFocusTimerPhase,
  finishFocusTimer,
  focusTimerAnnouncement,
  focusTimerLabels,
  focusTimerPhaseLabel,
  focusTimerProgress,
  focusTimerRemainingMs,
  formatFocusTimerClock,
  pauseFocusTimer,
  resetFocusTimerPhase,
  resumeFocusTimer,
  skipFocusTimerPhase,
  startFocusTimer,
  suggestFocusTimerPhases,
  summarizeFocusTimer,
} from "@asterism/core";
import {
  beginFocusTimer,
  clearFocusTimer,
  focusTimerAgendaItem,
  getFocusTimerSession,
  setFocusTimerNotice,
  subscribeFocusTimer,
  updateFocusTimer,
  type FocusTimerPlan,
} from "../store/focusTimer";

export interface FocusTimerPanelProps {
  /** One of the five supported locales; anything else falls back to English. */
  locale?: string;
  /** What the next session will run. A session that has started keeps its own plan. */
  plan: FocusTimerPlan;
  onOpenRepo?: (fullName: string) => void;
  /** Tells the reader about the end of a phase while the planner is closed. */
  onNotify?: (text: string) => void;
}

const secondaryButton = "btn-secondary h-8 min-w-0 px-2.5 text-[12px] [@media(hover:none)]:h-10";

export function FocusTimerPanel({ locale, plan, onOpenRepo, onNotify }: FocusTimerPanelProps) {
  const labels = focusTimerLabels(locale);
  const session = useSyncExternalStore(subscribeFocusTimer, getFocusTimerSession);
  const sectionRef = useRef<HTMLElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // While this panel is on screen its live region speaks; afterwards the notice takes over.
  const notice = useRef<() => void>(undefined);
  notice.current = () =>
    setFocusTimerNotice(onNotify ? (timer) => onNotify(focusTimerAnnouncement(timer, locale)) : null);
  useEffect(() => {
    setFocusTimerNotice(null);
    // A reader who comes back wants the timer first, not the plan above it.
    if (getFocusTimerSession()) sectionRef.current?.scrollIntoView({ block: "nearest" });
    return () => notice.current?.();
  }, []);

  const timer = session?.timer ?? createFocusTimer(suggestFocusTimerPhases(plan.plannedMinutes));
  const finished = session !== null && timer.status === "finished";

  // The other buttons leave with the session. Keep the keyboard on the one that stays.
  useEffect(() => {
    if (finished && document.activeElement === document.body) {
      primaryRef.current?.focus({ preventScroll: true });
    }
  }, [finished]);

  // Nothing to time: the plan is empty and no session is open.
  if (!session && timer.phases.length === 0) return null;

  const phase = currentFocusTimerPhase(timer);
  const kind = phase?.kind === "focus" ? "focus" : "break";
  const running = timer.status === "running";
  const summary = summarizeFocusTimer(timer);
  const minutesOf = (match: (isFocus: boolean) => boolean) =>
    timer.phases.reduce((sum, p) => (match(p.kind === "focus") ? sum + p.durationMs : sum), 0) / 60_000;
  // Rounded to 5% so that assistive technology is not told about every second.
  const percent = Math.floor(focusTimerProgress(timer) * 20) * 5;
  const current = session && phase?.kind === "focus" ? focusTimerAgendaItem(session) : undefined;

  const primary = !session
    ? { label: labels.start.focus, run: () => beginFocusTimer(plan) }
    : finished
      ? { label: labels.restart, run: clearFocusTimer }
      : running
        ? { label: labels.pause, run: () => updateFocusTimer(pauseFocusTimer) }
        : timer.status === "paused"
          ? { label: labels.resume, run: () => updateFocusTimer(resumeFocusTimer) }
          : { label: labels.start[kind], run: () => updateFocusTimer(startFocusTimer) };
  const PrimaryIcon = running ? Pause : Play;

  return (
    <section
      ref={sectionRef}
      aria-label={labels.title}
      data-testid="focus-timer"
      data-status={session ? timer.status : "idle"}
      data-phase={phase?.kind}
      className="flex min-w-0 flex-col gap-2.5 rounded-[var(--radius-md)] border border-solid border-[var(--border)] px-3 py-3"
      style={{ background: "var(--surface-subtle)" }}
    >
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="m-0 text-[12px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {finished ? labels.summaryTitle : labels.title}
        </h3>
        <span data-testid="focus-timer-phase" className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
          {!session
            ? labels.plan(summary.plannedBlocks, minutesOf((focus) => focus), minutesOf((focus) => !focus))
            : finished
              ? labels.finished
              : focusTimerPhaseLabel(timer.phases, timer.history.length, locale)}
        </span>
      </div>

      {finished ? (
        <dl data-testid="focus-timer-summary" className="m-0 flex flex-wrap gap-2">
          {[
            [labels.summaryFocus, formatFocusTimerClock(summary.focusMs)],
            [labels.summaryBreaks, formatFocusTimerClock(summary.breakMs)],
            [labels.summaryBlocks, labels.ofTotal(summary.completedBlocks, summary.plannedBlocks)],
            [labels.summaryPlanShare, `${summary.focusPercent}%`],
          ].map(([label, value]) => (
            <div
              key={label}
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
      ) : (
        <div className="flex min-w-0 items-center gap-3">
          <span
            role="timer"
            aria-label={labels.title}
            data-testid="focus-timer-clock"
            className="tabular shrink-0 text-[24px] font-semibold leading-none"
            style={{ color: "var(--ink)" }}
          >
            {formatFocusTimerClock(focusTimerRemainingMs(timer))}
          </span>
          <div
            role="progressbar"
            aria-label={labels.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            data-testid="focus-timer-progress"
            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
            style={{ background: "var(--surface-active)" }}
          >
            {/* No transition: the bar moves in steps too small to see. */}
            <div
              className="h-full rounded-full"
              style={{
                width: `${focusTimerProgress(timer) * 100}%`,
                background: kind === "focus" ? "var(--status-ok)" : "var(--signal-accent)",
              }}
            />
          </div>
        </div>
      )}

      {current && (
        <p className="m-0 flex min-w-0 items-center gap-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
          <span className="shrink-0">{labels.plannedNow}</span>
          <button
            type="button"
            disabled={!onOpenRepo}
            onClick={() => onOpenRepo?.(current.fullName)}
            title={labels.openRepo(current.fullName)}
            data-testid="focus-timer-current"
            className="btn-ghost h-auto min-w-0 px-1 py-0.5 text-[12.5px]"
            style={{ color: "var(--ink)" }}
          >
            <span className="truncate">{current.fullName}</span>
            <ArrowRight size={12} aria-hidden="true" className="shrink-0" />
          </button>
        </p>
      )}

      <div className="flex min-w-0 flex-wrap gap-1.5">
        {/* One button for every state, so the keyboard focus survives each change. */}
        <button
          ref={primaryRef}
          type="button"
          onClick={primary.run}
          data-testid="focus-timer-primary"
          className={secondaryButton}
        >
          {!finished && <PrimaryIcon size={13} weight="fill" aria-hidden="true" className="shrink-0" />}
          {primary.label}
        </button>
        {session && !finished && (
          <>
            <button
              type="button"
              onClick={() => updateFocusTimer(resetFocusTimerPhase)}
              data-testid="focus-timer-reset"
              className={secondaryButton}
            >
              {labels.reset}
            </button>
            <button
              type="button"
              onClick={() => updateFocusTimer(skipFocusTimerPhase)}
              data-testid="focus-timer-skip"
              className={secondaryButton}
            >
              {labels.skip[kind]}
            </button>
            <button
              type="button"
              onClick={() => updateFocusTimer(finishFocusTimer)}
              data-testid="focus-timer-finish"
              className={secondaryButton}
            >
              {labels.finish}
            </button>
          </>
        )}
      </div>

      <p role="status" data-testid="focus-timer-status" className="sr-only">
        {session ? focusTimerAnnouncement(timer, locale) : ""}
      </p>
    </section>
  );
}
