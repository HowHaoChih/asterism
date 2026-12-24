/**
 * The focus timer of this window.
 *
 * It lives outside React so that it keeps running while the planner is closed and the reader
 * studies a project. It is held in memory only: a reload ends it, and nothing is saved.
 * Read it with `useSyncExternalStore`.
 */
import {
  advanceFocusTimer,
  createFocusTimer,
  focusTimerFocusMs,
  focusTimerRemainingMs,
  startFocusTimer,
  suggestFocusTimerPhases,
  type FocusTimerState,
} from "@asterism/core";

/** One project of the plan; `endOffsetMinutes` is the reading time by which it should be done. */
export interface FocusTimerAgendaItem {
  fullName: string;
  endOffsetMinutes: number;
}

/** What the reader sets out to do when the timer starts. */
export interface FocusTimerPlan {
  plannedMinutes: number;
  agenda: readonly FocusTimerAgendaItem[];
}

export interface FocusTimerSession {
  timer: FocusTimerState;
  /** The agenda at the start. Later changes to the plan do not move a running session. */
  agenda: readonly FocusTimerAgendaItem[];
}

let session: FocusTimerSession | null = null;
/** When the running phase was last brought up to date. */
let settledAt = 0;
let wakeUp: ReturnType<typeof setTimeout> | undefined;
let onPhaseEnd: ((timer: FocusTimerState) => void) | null = null;
const listeners = new Set<() => void>();

export function getFocusTimerSession(): FocusTimerSession | null {
  return session;
}

export function subscribeFocusTimer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called when a phase runs out by itself. The planner takes this over while it is open. */
export function setFocusTimerNotice(notice: ((timer: FocusTimerState) => void) | null): void {
  onPhaseEnd = notice;
}

function commit(next: FocusTimerSession | null): void {
  session = next;
  clearTimeout(wakeUp);
  if (next?.timer.status === "running") {
    // Wake up when the shown second changes, so a late tick never adds up to a drift.
    wakeUp = setTimeout(settle, focusTimerRemainingMs(next.timer) % 1000 || 1000);
  }
  for (const listener of listeners) listener();
}

/** Counts the time since the last call. Returns false when that ended the current phase. */
function settle(): boolean {
  if (session?.timer.status !== "running") return true;
  const now = Date.now();
  const timer = advanceFocusTimer(session.timer, now - settledAt);
  settledAt = now;
  const samePhase = timer.history.length === session.timer.history.length;
  commit({ ...session, timer });
  if (!samePhase) onPhaseEnd?.(timer);
  return samePhase;
}

/** Applies a step such as pause or skip. It is dropped if the phase it was meant for just ended. */
export function updateFocusTimer(step: (timer: FocusTimerState) => FocusTimerState): void {
  if (!settle() || !session) return;
  settledAt = Date.now();
  commit({ ...session, timer: step(session.timer) });
}

/** Starts a new session with the first focus block of the plan. */
export function beginFocusTimer({ plannedMinutes, agenda }: FocusTimerPlan): void {
  const timer = createFocusTimer(suggestFocusTimerPhases(plannedMinutes));
  if (timer.status === "finished") return;
  settledAt = Date.now();
  commit({ timer: startFocusTimer(timer), agenda });
}

export function clearFocusTimer(): void {
  commit(null);
}

/** The project the plan has at this point of the reading time. */
export function focusTimerAgendaItem({ timer, agenda }: FocusTimerSession): FocusTimerAgendaItem | undefined {
  const focusMs = focusTimerFocusMs(timer);
  return agenda.find((item) => item.endOffsetMinutes * 60_000 > focusMs) ?? agenda.at(-1);
}
