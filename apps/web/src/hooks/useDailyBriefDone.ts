import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { localDay, parseDailyBriefDays, readDailyBriefText, writeDailyBriefDay } from "../lib/dailyBriefStorage";

const DAY_CHECK_MS = 30_000;

function subscribeDay(notify: () => void): () => void {
  const timer = setInterval(notify, DAY_CHECK_MS);
  // Timers rest in a hidden window, for example overnight.
  document.addEventListener("visibilitychange", notify);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", notify);
  };
}

/** Today on the reader's clock, also when midnight passes while the app is open. */
export function useLocalDay(): string {
  return useSyncExternalStore(subscribeDay, () => localDay());
}

/** `storage` events only reach the other windows. */
const listeners = new Set<() => void>();
function subscribeDone(notify: () => void): () => void {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export interface DailyBriefDone {
  done: boolean;
  /** False when the browser refused to store the last change, which then ends with this view. */
  saved: boolean;
  setDone: (done: boolean) => void;
}

/** Whether the brief of a day is done, for one library. */
export function useDailyBriefDone(scope: string, day: string): DailyBriefDone {
  const text = useSyncExternalStore(subscribeDone, () => readDailyBriefText(scope));
  const stored = useMemo(() => parseDailyBriefDays(text).includes(day), [text, day]);
  const id = `${scope}:${day}`;
  /** A mark that could not be stored. */
  const [unsaved, setUnsaved] = useState<{ id: string; done: boolean } | null>(null);
  const pending = unsaved?.id === id ? unsaved : null;

  const setDone = useCallback(
    (done: boolean) => {
      setUnsaved(writeDailyBriefDay(scope, day, done) ? null : { id: `${scope}:${day}`, done });
      for (const notify of listeners) notify();
    },
    [scope, day],
  );
  return { done: pending ? pending.done : stored, saved: pending === null, setDone };
}
