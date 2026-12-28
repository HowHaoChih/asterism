import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { SignalWatchRule, SupportedLocale, TriggeredSignalAlert } from "@asterism/core";
import {
  listenMacNotificationPermissionChanged,
  macSignalNotification,
  notifyDesktopSignals,
  signalNotificationsAvailable,
  usesMacSignalNotifications,
  type MacNotificationStatus,
} from "../adapters/tauri";
import {
  SIGNAL_WATCHLIST_STORAGE_KEY,
  addWatch,
  beginNotification,
  markAlertsNotified,
  markAlertsSeen,
  readSignalWatchlist,
  removeWatch,
  resolveNotification,
  setWatchEnabled,
  silenceAlerts,
  writeSignalWatchlist,
  type NewWatchRule,
  type SignalWatchlistState,
} from "../lib/signalWatchlistStorage";
import type { SignalSource } from "../views/watchlist/evaluate";

type Evaluator = typeof import("../views/watchlist/evaluate");

const NO_EVENTS: ReturnType<Evaluator["buildSignalEvents"]> = [];
const NO_ALERTS: TriggeredSignalAlert[] = [];
const MAC_NOTIFICATION_BATCH_LIMIT = 20;
const MAC_NOTIFICATION_MAX_ATTEMPTS = 2;

function macPendingState(state: SignalWatchlistState) {
  return {
    ...state,
    notifiedAlertKeys: [...state.notifiedAlertKeys, ...state.quietAlertKeys, ...state.unconfirmedAlertKeys],
  };
}

export interface SignalWatchlist {
  /** False until the engine is loaded and the first scan is done. */
  ready: boolean;
  watches: readonly SignalWatchRule[];
  /** Unread, most important first. */
  alerts: readonly TriggeredSignalAlert[];
  digestText: string;
  notifyDesktop: boolean;
  macNotificationStatus: MacNotificationStatus | null;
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
 * step with other tabs. It sends notifications on supported native platforms when turned on.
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
  const macNotifications = usesMacSignalNotifications();
  const [macNotificationStatus, setMacNotificationStatus] = useState<MacNotificationStatus | null>(null);
  const macSending = useRef(false);
  const permissionRead = useRef(0);
  const permissionReadInProgress = useRef(false);
  const refreshAfterSend = useRef(false);
  const macAttempts = useRef(new Map<string, number>());
  const macPendingKeys = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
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

  const refreshMacPermission = useCallback(() => {
    if (macSending.current) {
      refreshAfterSend.current = true;
      return;
    }
    const revision = ++permissionRead.current;
    permissionReadInProgress.current = true;
    void macSignalNotification().then((status) => {
      if (revision !== permissionRead.current) return;
      permissionReadInProgress.current = false;
      setMacNotificationStatus(status);
    });
  }, []);

  useEffect(() => {
    if (!ready || !macNotifications || !stored.notifyDesktop) return;
    let current = true;
    let unlisten: (() => void) | undefined;
    const refresh = () => {
      if (current) refreshMacPermission();
    };
    window.addEventListener("focus", refresh);
    void listenMacNotificationPermissionChanged(refresh).then((stop) => {
      if (!current) {
        stop();
        return;
      }
      unlisten = stop;
      // Read after subscribing so an authorization change cannot fall between the two.
      refresh();
    });
    return () => {
      current = false;
      permissionRead.current++;
      permissionReadInProgress.current = false;
      macPendingKeys.current.clear();
      refreshAfterSend.current = false;
      window.removeEventListener("focus", refresh);
      unlisten?.();
    };
  }, [ready, macNotifications, stored.notifyDesktop, refreshMacPermission]);

  useEffect(() => {
    if (macNotifications || !active || syncing || !stored.notifyDesktop || !signalNotificationsAvailable()) return;
    const fresh = active.pendingNotifications(events, latest.current, locale);
    const notification = active.notificationFor(fresh, locale);
    if (!notification) return;
    // Remembered first: one attempt for each alert, whatever the system does with it.
    update((state) => markAlertsNotified(state, fresh.map(({ alertKey }) => alertKey)));
    void notifyDesktopSignals(notification.title, notification.body);
  }, [macNotifications, active, syncing, stored, events, locale, update]);

  useEffect(() => {
    if (!macNotifications || !active || syncing || !stored.notifyDesktop || macSending.current) return;
    const pending = active.pendingNotifications(events, macPendingState(latest.current), locale);
    if (macNotificationStatus !== "permission-granted" && macNotificationStatus !== "scheduled") {
      const hasNewAlerts = pending.some(({ alertKey }) => !macPendingKeys.current.has(alertKey));
      for (const { alertKey } of pending) macPendingKeys.current.add(alertKey);
      // A later scan with new matches can recover from a transient failure. Re-rendering
      // or a signal disappearing and reappearing while blocked does not prompt another check.
      if (hasNewAlerts && !permissionReadInProgress.current &&
          (macNotificationStatus === "permission-unavailable" || macNotificationStatus === "outcome-unknown")) {
        refreshMacPermission();
      }
      return;
    }
    macPendingKeys.current = new Set(pending.map(({ alertKey }) => alertKey));
    const fresh = pending.slice(0, MAC_NOTIFICATION_BATCH_LIMIT);
    const notification = active.notificationFor(fresh, locale);
    if (!notification) return;

    const keys = fresh.map(({ alertKey }) => alertKey);
    macSending.current = true;
    // An earlier authorization read must not overwrite the outcome of this submission.
    permissionRead.current++;
    permissionReadInProgress.current = false;
    for (const key of keys) macAttempts.current.set(key, (macAttempts.current.get(key) ?? 0) + 1);
    update((state) => beginNotification(
      silenceAlerts(state, pending.slice(MAC_NOTIFICATION_BATCH_LIMIT).map(({ alertKey }) => alertKey)),
      keys,
    ));
    void macSignalNotification(notification).then((status) => {
      macSending.current = false;
      if (!mounted.current) return;
      if (status !== "outcome-unknown") {
        const exhausted = status === "scheduled"
          ? []
          : keys.filter((key) => (macAttempts.current.get(key) ?? 0) >= MAC_NOTIFICATION_MAX_ATTEMPTS);
        update((state) => silenceAlerts(
          resolveNotification(state, keys, status === "scheduled"),
          exhausted.filter((key) => state.unconfirmedAlertKeys.includes(key)),
        ));
        for (const key of keys) {
          if (status === "scheduled" || exhausted.includes(key)) macAttempts.current.delete(key);
        }
      } else {
        // The OS may still have accepted the request. Retain the separate unconfirmed keys.
        for (const key of keys) macAttempts.current.delete(key);
      }
      setMacNotificationStatus(status);
      if (refreshAfterSend.current && latest.current.notifyDesktop) {
        refreshAfterSend.current = false;
        refreshMacPermission();
      }
    });
  }, [active, events, locale, macNotificationStatus, macNotifications, refreshMacPermission, stored, syncing, update]);

  /** For changes the user makes: what matches right away is on screen and needs no notification. */
  const updateQuietly = useCallback(
    (change: (state: SignalWatchlistState) => SignalWatchlistState) =>
      update((state) => {
        const next = change(state);
        if (next === state || !active || !next.notifyDesktop) return next;
        if (macNotifications) {
          const previouslyEnabled = new Set(state.watches.filter(({ enabled }) => enabled).map(({ id }) => id));
          const matching = active.pendingNotifications(events, macPendingState(next), "en");
          return silenceAlerts(next, matching
            .filter(({ watchId }) => !state.notifyDesktop || !previouslyEnabled.has(watchId))
            .map(({ alertKey }) => alertKey));
        }
        const matching = active.pendingNotifications(events, next, "en");
        return markAlertsNotified(next, matching.map(({ alertKey }) => alertKey));
      }),
    [update, active, events, macNotifications],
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
    macNotificationStatus: macNotifications ? macNotificationStatus : null,
    load,
    acknowledge: (alertKey) => update((state) => markAlertsSeen(state, [alertKey])),
    acknowledgeAll: () =>
      update((state) =>
        active ? markAlertsSeen(state, active.allUnreadKeys(events, state)) : state,
      ),
    createWatch: (draft) => updateQuietly((state) => addWatch(state, draft)),
    toggleWatch: (id, enabled) => updateQuietly((state) => setWatchEnabled(state, id, enabled)),
    deleteWatch: (id) => update((state) => removeWatch(state, id)),
    setNotifyDesktop: (on) => {
      if (macNotifications && latest.current.notifyDesktop !== on) setMacNotificationStatus(null);
      updateQuietly((state) => ({ ...state, notifyDesktop: on }));
    },
  };
}
