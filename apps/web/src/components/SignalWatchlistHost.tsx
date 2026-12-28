import { useEffect, useMemo } from "react";
import type { SupportedLocale } from "@asterism/core";
import { signalNotificationsAvailable, usesMacSignalNotifications } from "../adapters/tauri";
import type { SignalWatchlist } from "../hooks/useSignalWatchlist";
import { SignalWatchlistDialog } from "./SignalWatchlistDialog";
import {
  signalWatchlistCopy,
  type SignalEventKind,
  type SignalWatchlistCopy,
} from "./SignalWatchlistPanel";

/** The engine names matched conditions for machines, such as `lang:Rust` or `curators>=2`. */
export function reasonLabel(reason: string, copy: SignalWatchlistCopy): string {
  const match = /^(kind|lang|topic|license|curators|stars)(:|>=|<=)(.+)$/.exec(reason);
  if (!match) return reason;
  const [, code, operator, value] = match;
  switch (code) {
    case "kind":
      return copy.eventKind[value as SignalEventKind] ?? value;
    case "lang":
      return `${copy.conditions.languages}: ${value}`;
    case "topic":
      return `${copy.conditions.topics}: ${value}`;
    case "curators":
      return `${copy.conditions.minCurators}: ${value}`;
    case "stars":
      return operator === "<=" ? `${copy.conditions.maxStars}: ${value}` : `★ ≥ ${value}`;
    default:
      return value;
  }
}

export interface SignalWatchlistHostProps {
  locale: SupportedLocale;
  watchlist: SignalWatchlist;
  onOpenRepo: (fullName: string) => void;
  onClose: () => void;
}

/** Connects the watchlist dialog to the saved rules and the alerts of the last scan. */
export function SignalWatchlistHost({
  locale,
  watchlist,
  onOpenRepo,
  onClose,
}: SignalWatchlistHostProps) {
  const { ready, load, alerts } = watchlist;
  useEffect(() => {
    if (!ready) load();
  }, [ready, load]);

  const labelled = useMemo(() => {
    const copy = signalWatchlistCopy(locale);
    return alerts.map((alert) => ({
      ...alert,
      matchedReasons: alert.matchedReasons.map((reason) => reasonLabel(reason, copy)),
    }));
  }, [alerts, locale]);

  return (
    <SignalWatchlistDialog
      locale={locale}
      watches={watchlist.watches}
      alerts={labelled}
      digestText={watchlist.digestText}
      notifyDesktop={signalNotificationsAvailable() ? watchlist.notifyDesktop : undefined}
      macNotifications={usesMacSignalNotifications()}
      macNotificationStatus={watchlist.macNotificationStatus}
      onNotifyDesktopChange={watchlist.setNotifyDesktop}
      onInspectRepo={onOpenRepo}
      onAcknowledgeAlert={watchlist.acknowledge}
      onAcknowledgeAll={watchlist.acknowledgeAll}
      onToggleWatch={watchlist.toggleWatch}
      onDeleteWatch={watchlist.deleteWatch}
      onCreateWatch={watchlist.createWatch}
      onClose={onClose}
    />
  );
}
