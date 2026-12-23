import { ArrowsClockwise, Warning, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";
import { formatRetryClock } from "./helpers";

interface ExploreSyncBannerProps {
  locale: SupportedLocale;
  message: string;
  rateLimited: boolean;
  retryAt: string | null;
  retrying: boolean;
  onRetry: () => void;
  onDismiss: () => void;
  /** Optional heading override (e.g. "3 位同步失敗"). */
  title?: string | null;
}

/**
 * Persistent (never auto-dismissed) sync error / GitHub rate-limit banner, directly below the page header of Explore.
 * `role="alert"` announces it once; it stays until the user dismisses it or a retry succeeds.
 */
export function ExploreSyncBanner({
  locale,
  message,
  rateLimited,
  retryAt,
  retrying,
  onRetry,
  onDismiss,
  title: titleOverride = null,
}: ExploreSyncBannerProps) {
  const retryClock = formatRetryClock(retryAt, locale);
  const title =
    titleOverride ??
    (rateLimited
      ? t(locale, "explore.syncError.rateLimitTitle")
      : t(locale, "explore.syncError.failedTitle"));
  const retryLine = retryClock
    ? t(locale, "explore.syncError.retryAt", { time: retryClock })
    : rateLimited
      ? t(locale, "explore.syncError.retryLater")
      : null;

  return (
    <div
      role="alert"
      data-testid="explore-sync-banner"
      data-rate-limited={rateLimited ? "true" : "false"}
      className="border-b"
      style={{
        background: rateLimited ? "var(--status-warn-soft)" : "var(--status-danger-soft)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="page-shell flex min-h-9 items-center gap-2.5 text-[12.5px] leading-[1.4]">
        <Warning
          size={16}
          weight="fill"
          aria-hidden="true"
          className="shrink-0"
          style={{ color: rateLimited ? "var(--status-warn)" : "var(--status-danger)" }}
        />
        {/* One line from md up (full text in the tooltip); wraps below so nothing is lost on touch */}
        <p
          className="m-0 min-w-0 flex-1 break-words py-1 md:truncate"
          style={{ color: "var(--ink-secondary)" }}
          title={message}
        >
          <span className="font-medium" style={{ color: "var(--ink)" }}>
            {title}
          </span>
          {retryLine && <span className="tabular">{` · ${retryLine}`}</span>}
          {rateLimited && ` · ${t(locale, "explore.syncError.rateLimitHint")}`}
          {` · ${message}`}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            className="btn-secondary h-[26px]"
            style={{ padding: "0 9px", fontSize: 12 }}
          >
            <ArrowsClockwise
              size={13}
              weight="regular"
              className={retrying ? "animate-spin" : ""}
              aria-hidden="true"
            />
            {retrying
              ? t(locale, "explore.syncError.retrying")
              : t(locale, "explore.syncError.retry")}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={t(locale, "explore.syncError.dismiss")}
            className="btn-ghost h-[26px] w-[26px]"
            style={{ padding: 0 }}
          >
            <X size={14} weight="regular" />
          </button>
        </div>
      </div>
    </div>
  );
}
