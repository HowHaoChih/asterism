import { ArrowsClockwise, Star, Warning } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { useJustSynced } from "../../hooks/useJustSynced";
import { t } from "../../i18n";
import { formatStarScopeHint, type StarSyncStatus } from "../../store/githubStarSync";

/** SPDX id as a quiet mono chip. */
export function LicenseBadge({
  locale,
  license,
  className = "",
}: {
  locale: SupportedLocale;
  license: string | undefined;
  className?: string;
}) {
  if (!license) return null;
  return (
    <span
      data-testid="license-badge"
      title={t(locale, "explore.licenseTitle", { license })}
      className={`font-mono-code max-w-[128px] shrink-0 truncate rounded-[var(--radius-xs)] px-1.5 py-[3px] text-[11px] leading-none ${className}`}
      style={{ background: "var(--surface-active)", color: "var(--ink-secondary)" }}
    >
      {license}
    </span>
  );
}

/** Whether the star of a kept repo reached GitHub. Failures offer a retry when one is wired. */
export function StarSyncIndicator({
  locale,
  repo,
  status,
  onRetry,
  tabIndex,
}: {
  locale: SupportedLocale;
  repo: string;
  status: StarSyncStatus | undefined;
  onRetry?: (repoFullName: string) => void;
  tabIndex?: number;
}) {
  const justSynced = useJustSynced(repo, status);
  if (!status) return null;
  const base = "inline-flex shrink-0 items-center gap-1 text-[12px] whitespace-nowrap";

  if (status === "synced" || status === "pending") {
    const pending = status === "pending";
    return (
      <span
        data-testid="star-sync"
        data-status={status}
        className={base}
        style={{ color: "var(--ink-muted)" }}
      >
        {pending ? (
          <ArrowsClockwise size={12} aria-hidden="true" className="motion-safe:animate-spin" />
        ) : (
          <Star
            size={12}
            weight="fill"
            aria-hidden="true"
            className={justSynced ? "sync-pop" : undefined}
            style={{ color: "var(--starlight)" }}
          />
        )}
        {t(locale, pending ? "explore.starSync.pending" : "explore.starSync.synced")}
      </span>
    );
  }

  const failed = t(locale, "explore.starSync.failed");
  const hint = status === "missing_scope" ? formatStarScopeHint(locale) : undefined;
  const label = (
    <>
      <Warning size={12} weight="fill" aria-hidden="true" />
      {failed}
    </>
  );
  if (!onRetry) {
    return (
      <span
        data-testid="star-sync"
        data-status={status}
        className={base}
        style={{ color: "var(--status-warn)" }}
        title={hint}
      >
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="star-sync"
      data-status={status}
      onClick={() => onRetry(repo)}
      tabIndex={tabIndex}
      title={hint}
      aria-label={t(locale, "explore.starSync.retryAria", { repo })}
      className={`${base} group/sync cursor-pointer border-0 bg-transparent p-0`}
      style={{ color: "var(--status-warn)" }}
    >
      {label}
      <span className="underline decoration-[var(--border-strong)] underline-offset-2 group-hover/sync:decoration-current">
        {t(locale, "explore.starSync.retry")}
      </span>
    </button>
  );
}
