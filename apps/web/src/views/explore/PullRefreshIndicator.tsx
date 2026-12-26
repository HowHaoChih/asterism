import { ArrowClockwise, ArrowDown } from "@phosphor-icons/react";
import { useSyncExternalStore, type CSSProperties, type RefObject } from "react";
import type { SupportedLocale } from "@asterism/core";
import { usePullToRefresh } from "../../hooks/usePullToRefresh";
import { t } from "../../i18n";
import { getGistAutoStatus, subscribeGistAutoStatus } from "../../store/gistAutoStatus";

interface Props {
  rootRef: RefObject<HTMLDivElement | null>;
  blocked: boolean;
  locale: SupportedLocale;
  onRefresh: () => Promise<void> | void;
}

export function PullRefreshIndicator({ rootRef, blocked, locale, onRefresh }: Props) {
  const gistPhase = useSyncExternalStore(subscribeGistAutoStatus, getGistAutoStatus).phase;
  const pull = usePullToRefresh(
    rootRef,
    blocked || gistPhase === "checking" || gistPhase === "syncing",
    onRefresh,
  );
  const label = t(locale, pull.refreshing ? "mobile.pull.syncing" :
    pull.ready ? "mobile.pull.release" : "mobile.pull.hint");

  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {pull.failed ? t(locale, "sidebar.syncFailed") : pull.refreshing || pull.ready ? label : ""}
      </div>
      {(pull.distance > 0 || pull.refreshing) && (
        <div
          className="explore-pull-indicator"
          data-testid="pull-refresh-indicator"
          aria-hidden="true"
          style={{ "--pull-offset": `${pull.refreshing ? 12 : 6 + pull.distance / 3}px` } as CSSProperties}
        >
          {pull.refreshing || pull.ready ? <ArrowClockwise size={15} /> : <ArrowDown size={15} />}
          {label}
        </div>
      )}
    </>
  );
}
