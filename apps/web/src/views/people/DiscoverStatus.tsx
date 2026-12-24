import { useMemo, type ReactNode } from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import type { DiscoveryProgress, DiscoverySourceKind, SupportedLocale } from "@asterism/core";
import { createTranslator, type MessageKey } from "../../i18n";
import { translateCode } from "../../i18n/coreErrors";
import { formatRelativeTime } from "../../lib/format";
import type { PeopleViewSlice } from "../viewSlices";

const SOURCE_KEY: Record<DiscoverySourceKind, MessageKey> = {
  two_hop: "people.discover.source.two_hop",
  user_following: "people.discover.source.user_following",
  repo_costarrer: "people.discover.source.repo_costarrer",
  repo_overlap: "people.discover.source.repo_overlap",
};

const STAGE_KEY: Record<NonNullable<DiscoveryProgress["stage"]>, MessageKey> = {
  user_following: "people.discover.stage.user_following",
  two_hop: "people.discover.stage.two_hop",
  repo_overlap: "people.discover.stage.repo_overlap",
  profiles: "people.discover.stage.profiles",
  scoring: "people.discover.stage.scoring",
};

export interface DiscoverStatusProps {
  locale: SupportedLocale;
  isDemo: boolean;
  meta: PeopleViewSlice["discoveryMeta"];
  lastDiscoveryAt: string | null;
  progress?: DiscoveryProgress;
  onRefresh?: () => void;
  onGoSettings?: () => void;
}

/**
 * What the last scan did, what the running one is doing, and the button that starts it.
 *
 * Both texts share one place that is as tall as the taller of them, and the progress runs along
 * the lower edge, so a scan never moves the people below.
 */
export function DiscoverStatus({
  locale,
  isDemo,
  meta,
  lastDiscoveryAt,
  progress,
  onRefresh,
  onGoSettings,
}: DiscoverStatusProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const running = progress?.phase === "running";
  const percent =
    progress && progress.total > 0
      ? Math.min(100, Math.max(8, Math.round((progress.completed / progress.total) * 100)))
      : 12;
  const stage = progress?.stage ? tr(STAGE_KEY[progress.stage]) : tr("people.discover.scanning");

  // One notice at a time, the most serious first.
  const settings = onGoSettings && (
    <button type="button" onClick={onGoSettings} className="btn-ghost people-notice-action">
      {tr("people.discover.demoSwitchSettings")}
    </button>
  );
  let notice: { tone: "danger" | "warn" | "info"; text: string; action?: ReactNode } | null =
    null;
  if (!running && progress?.phase === "error" && progress.message) {
    notice = {
      tone: "danger",
      text: translateCode(locale, progress.messageCode, progress.messageParams, progress.message),
    };
  } else if (!running && meta?.degraded) {
    const anonymous = meta.degradedReason === "anonymous_budget";
    notice = {
      tone: "warn",
      text: tr(
        meta.degradedReason === "rate_limit"
          ? "people.discover.degradedRateLimit"
          : anonymous
            ? "people.discover.degradedAnon"
            : "people.discover.degradedPartial",
      ),
      action: anonymous && settings,
    };
  } else if (isDemo && !lastDiscoveryAt) {
    notice = { tone: "info", text: tr("people.discover.demoBanner"), action: settings };
  }

  return (
    <>
      <div className="people-status" data-running={running || undefined} data-testid="people-discover-status">
        <div className="people-status-texts">
          <div className="people-status-rest">
            <p>
              <span style={{ color: "var(--ink)" }} className="font-medium">
                {lastDiscoveryAt
                  ? tr("people.discover.lastUpdated", {
                      time: formatRelativeTime(lastDiscoveryAt, locale),
                    })
                  : tr("people.discover.neverRun")}
              </span>
              {meta?.remaining !== null && meta?.remaining !== undefined && (
                <span className="tabular">
                  {tr("people.discover.quotaRemaining", { remaining: meta.remaining })}
                </span>
              )}
            </p>
            {meta && (
              <p>
                <span className="tabular">
                  {tr("people.discover.metaSummary", {
                    tastemakers: meta.sampledTastemakers,
                    repos: meta.sampledRepos,
                    requests: meta.requests,
                    cacheHits: meta.cacheHits,
                  })}
                </span>
                {meta.sourcesUsed.map((source) => (
                  <span key={source} className="badge-subtle">
                    {tr(SOURCE_KEY[source])}
                  </span>
                ))}
              </p>
            )}
          </div>
          {running && (
            <div className="people-status-live" data-testid="people-discover-progress">
              <p>
                <span className="status-dot" style={{ background: "var(--accent)" }} />
                <span className="shrink-0 font-medium" style={{ color: "var(--ink)" }}>
                  {stage}
                </span>
                {progress.currentTarget && (
                  <span className="min-w-0 truncate font-mono-code">{progress.currentTarget}</span>
                )}
              </p>
              <p className="tabular">
                <span className="truncate">
                  {tr("people.discover.progressDetail", {
                    completed: progress.completed,
                    total: progress.total,
                    found: progress.candidatesFound,
                  })}
                </span>
              </p>
            </div>
          )}
        </div>
        {onRefresh && (
          <button
            type="button"
            disabled={running}
            onClick={onRefresh}
            className="btn-secondary people-status-action"
          >
            <ArrowsClockwise
              size={14}
              weight="regular"
              className={running ? "animate-spin motion-reduce:animate-none" : ""}
            />
            {running
              ? tr("people.discover.scanning")
              : lastDiscoveryAt
                ? tr("people.discover.refreshAgain")
                : tr("people.discover.refresh")}
          </button>
        )}
        {running && (
          <div
            role="progressbar"
            aria-label={stage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="people-status-bar"
          >
            <span style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>

      {notice && (
        <div className="people-notice" data-tone={notice.tone} data-testid="people-discover-notice">
          <span aria-hidden="true" className="status-dot" />
          <p className="m-0 min-w-0">{notice.text}</p>
          {notice.action}
        </div>
      )}
    </>
  );
}
