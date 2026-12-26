import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { SignalWatchRule, SupportedLocale, TriggeredSignalAlert } from "@asterism/core";
import { isTauriRuntime, notifyDesktopSignals } from "../adapters/tauri";
import { mobilePlatform } from "../lib/platform";
import {
  SIGNAL_WATCHLIST_STORAGE_KEY,
  addWatch,
  markAlertsNotified,
  markAlertsSeen,
  readSignalWatchlist,
  removeWatch,
  setWatchEnabled,
  writeSignalWatchlist,
  type NewWatchRule,
  type SignalWatchlistState,
} from "../lib/signalWatchlistStorage";
import type { SignalSource } from "../views/watchlist/evaluate";

type Evaluator = typeof import("../views/watchlist/evaluate");

const NO_EVENTS: ReturnType<Evaluator["buildSignalEvents"]> = [];
const NO_ALERTS: TriggeredSignalAlert[] = [];

export interface SignalWatchlist {
  /** False until the engine is loaded and the first scan is done. */
  ready: boolean;
  watches: readonly SignalWatchRule[];
  /** Unread, most important first. */
  alerts: readonly TriggeredSignalAlert[];
  digestText: string;
  notifyDesktop: boolean;
  /** Loads the engine again after a failure; does nothing once it is there. */
  load: () => void;
  acknowledge: (alertKey: string) => void;
  acknowledgeAll: () => void;
  createWatch: (draft: NewWatchRule) => void;
  toggleWatch: (id: string, enabled: boolean) => void;
  deleteWatch: (id: string) => void;
  setNotifyDesktop: (on: boolean) => void;
}

/**
 * The watch rules and their unread alerts, saved in this browser on every change and kept in
 * step with other tabs. In the desktop app it also sends the notifications, when turned on.
 */
export function useSignalWatchlist({
  ready,
  syncing,
  locale,
  source,
}: {
  /** False until the saved state has been read. */
  ready: boolean;
  /** A sync brings its signals in many small steps; notifications wait for its end. */
  syncing: boolean;
  locale: SupportedLocale;
  /** Keep the identity stable while nothing in it changes. */
  source: SignalSource;
}): SignalWatchlist {
  const [evaluator, setEvaluator] = useState<Evaluator | null>(null);
  const load = useCallback(() => {
    import("../views/watchlist/evaluate").then(
      (module) => setEvaluator(module),
      // Without the engine there are no alerts; opening the dialog tries again.
      () => undefined,
    );
  }, []);
  useEffect(() => {
    if (ready) load();
  }, [ready, load]);

  const [stored, setStored] = useState(() => readSignalWatchlist());
  const latest = useRef(stored);
  const update = useCallback((change: (state: SignalWatchlistState) => SignalWatchlistState) => {
    const next = change(latest.current);
    if (next === latest.current) return;
    latest.current = next;
    writeSignalWatchlist(next);
    setStored(next);
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // A null key means that the whole storage was cleared.
      if (event.key !== null && event.key !== SIGNAL_WATCHLIST_STORAGE_KEY) return;
      latest.current = readSignalWatchlist();
      setStored(latest.current);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Deferred, so that a decision in Explore never waits for the scan.
  const settledSource = useDeferredValue(source);
  const active = ready ? evaluator : null;
  const events = useMemo(
    () => active?.buildSignalEvents(settledSource) ?? NO_EVENTS,
    [active, settledSource],
  );
  const { watches, seenAlertKeys } = stored;
  const report = useMemo(
    () =>
      active?.evaluateUnread(events, { watches, seenAlertKeys, notifiedAlertKeys: [] }, locale),
    [active, events, watches, seenAlertKeys, locale],
  );

  useEffect(() => {
    if (!active || syncing || !stored.notifyDesktop || !isTauriRuntime() || mobilePlatform()) return;
    const fresh = active.pendingNotifications(events, latest.current, locale);
    const notification = active.notificationFor(fresh, locale);
    if (!notification) return;
    // Remembered first: one attempt for each alert, whatever the system does with it.
    update((state) => markAlertsNotified(state, fresh.map(({ alertKey }) => alertKey)));
    void notifyDesktopSignals(notification.title, notification.body);
  }, [active, syncing, stored, events, locale, update]);

  /** For changes the user makes: what matches right away is on screen and needs no notification. */
  const updateQuietly = useCallback(
    (change: (state: SignalWatchlistState) => SignalWatchlistState) =>
      update((state) => {
        const next = change(state);
        if (next === state || !active || !next.notifyDesktop) return next;
        const matching = active.pendingNotifications(events, next, "en");
        return markAlertsNotified(next, matching.map(({ alertKey }) => alertKey));
      }),
    [update, active, events],
  );

  return {
    ready: Boolean(report),
    watches: useMemo(
      () => active?.localizeWatches(watches, locale) ?? watches,
      [active, watches, locale],
    ),
    alerts: report?.alerts ?? NO_ALERTS,
    digestText: report?.digestText ?? "",
    notifyDesktop: stored.notifyDesktop,
    load,
    acknowledge: (alertKey) => update((state) => markAlertsSeen(state, [alertKey])),
    acknowledgeAll: () =>
      update((state) =>
        active ? markAlertsSeen(state, active.allUnreadKeys(events, state)) : state,
      ),
    createWatch: (draft) => updateQuietly((state) => addWatch(state, draft)),
    toggleWatch: (id, enabled) => updateQuietly((state) => setWatchEnabled(state, id, enabled)),
    deleteWatch: (id) => update((state) => removeWatch(state, id)),
    setNotifyDesktop: (on) => updateQuietly((state) => ({ ...state, notifyDesktop: on })),
  };
}
