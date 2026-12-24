import { useSyncExternalStore } from "react";
import { focusTimerRemainingMs, formatFocusTimerClock } from "@asterism/core";
import { getFocusTimerSession, subscribeFocusTimer } from "../store/focusTimer";

const readClock = (): string | null => {
  const timer = getFocusTimerSession()?.timer;
  return timer && timer.status !== "finished"
    ? formatFocusTimerClock(focusTimerRemainingMs(timer))
    : null;
};

/** The time left, next to the button that opens the planner. Renders nothing without a timer. */
export function FocusTimerClock() {
  const clock = useSyncExternalStore(subscribeFocusTimer, readClock);
  return clock === null ? null : (
    <span data-testid="reading-queue-focus-clock" className="tabular">
      {clock}
    </span>
  );
}
