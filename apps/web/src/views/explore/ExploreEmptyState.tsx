import type { SupportedLocale } from "@asterism/core";
import { AsterismLogo } from "../../components/AsterismLogo";
import { StarChartEmpty } from "../../components/StarChartEmpty";
import { t } from "../../i18n";
import { TAB_LABEL_KEYS, type NextSignals } from "./nextSignals";
import type { ExploreSubTab, TrendingScope } from "./types";

interface EmptyAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

interface ExploreEmptyStateProps {
  locale: SupportedLocale;
  subTab: ExploreSubTab;
  trendingScope: TrendingScope;
  language: string;
  query: string;
  eventsCount: number;
  /** True in live mode; swaps the empty copy for the demo→live guidance. */
  liveMode?: boolean;
  /** False when neither a manual token nor a local bridge token is configured. */
  hasGithubToken?: boolean;
  onGoSettings?: () => void;
  myReposCount: number;
  keptReposCount: number;
  sinceDays: number | null;
  onlyNew: boolean;
  trendingGlobalCount: number;
  trendingTailoredCount: number;
  refreshingTrending: boolean;
  onRefreshTrending: () => void;
  onShowGlobal: () => void;
  onSync: () => void;
  onShowAll: () => void;
  /** Set once the reader has decided every row of this list: what they did this session. */
  triaged?: { kept: number; skipped: number } | null;
  /** Where unread signals are left, once this list is finished. */
  next?: NextSignals | null;
  onContinue?: () => void;
  /** Nothing is left in any tab. False while a count is still unknown. */
  allDone?: boolean;
}

export function ExploreEmptyState({
  locale,
  subTab,
  trendingScope,
  language,
  query,
  eventsCount,
  liveMode = false,
  hasGithubToken = true,
  onGoSettings,
  myReposCount,
  keptReposCount,
  sinceDays,
  onlyNew,
  trendingGlobalCount,
  trendingTailoredCount,
  refreshingTrending,
  onRefreshTrending,
  onShowGlobal,
  onSync,
  onShowAll,
  triaged = null,
  next = null,
  onContinue,
  allDone = false,
}: ExploreEmptyStateProps) {
  const unfiltered = !language && !query;
  if (triaged && unfiltered && !onlyNew) {
    const listLabelKey =
      subTab === "trending" && trendingScope === "tailored"
        ? "explore.trending.tailored"
        : TAB_LABEL_KEYS[subTab];
    let action: Omit<EmptyAction, "disabled"> | null = null;
    if (next && onContinue) {
      action = {
        label: t(locale, "explore.triageDone.continue", {
          tab: t(locale, next.labelKey),
          count: next.count,
        }),
        onClick: onContinue,
      };
    } else if (sinceDays !== null) {
      action = { label: t(locale, "explore.empty.showAll"), onClick: onShowAll };
    }
    return (
      <StarChartEmpty
        variant={allDone ? "triage-complete" : "radar"}
        title={
          allDone
            ? t(locale, "explore.triageDone.title")
            : t(locale, "explore.triageDone.tabTitle", { tab: t(locale, listLabelKey) })
        }
        description={t(locale, "explore.triageDone.body")}
        stats={[
          { label: t(locale, "explore.triageDone.kept"), value: triaged.kept },
          { label: t(locale, "explore.triageDone.skipped"), value: triaged.skipped },
        ]}
        actionLabel={action?.label}
        onAction={action?.onClick}
      />
    );
  }

  const syncAction: EmptyAction = { label: t(locale, "explore.empty.syncNow"), onClick: onSync };

  let title: string;
  let body: string;
  let action: EmptyAction | null = null;
  let showSettingsLink = false;

  if (liveMode && eventsCount === 0 && unfiltered) {
    title = t(locale, "explore.empty.liveTitle");
    body = t(locale, "explore.empty.liveBody");
    action = syncAction;
    showSettingsLink = !hasGithubToken;
  } else if (subTab === "trending" && trendingGlobalCount === 0 && unfiltered) {
    title = t(locale, "explore.trending.emptyTitle");
    body = t(locale, "explore.trending.emptyBody");
    action = {
      label: refreshingTrending
        ? t(locale, "explore.trending.refreshing")
        : t(locale, "explore.trending.refresh"),
      onClick: onRefreshTrending,
      disabled: refreshingTrending,
    };
  } else if (
    subTab === "trending" &&
    trendingScope === "tailored" &&
    trendingTailoredCount === 0 &&
    unfiltered
  ) {
    const noStars = myReposCount === 0 && keptReposCount === 0;
    title = t(locale, noStars ? "explore.empty.noMyStarsTitle" : "explore.empty.noMatchTitle");
    body = t(locale, noStars ? "explore.empty.noMyStarsBody" : "explore.empty.noMatchBody");
    action = { label: t(locale, "explore.trending.showGlobal"), onClick: onShowGlobal };
  } else if (eventsCount === 0) {
    title = t(locale, "explore.empty.noEventsTitle");
    body = t(locale, "explore.empty.noEventsBody");
    action = syncAction;
  } else {
    if (subTab === "for_you" && myReposCount === 0) {
      title = t(locale, "explore.empty.noMyStarsTitle");
      body = t(locale, "explore.empty.noMyStarsBody");
    } else if (onlyNew) {
      title = t(locale, "explore.empty.onlyNewTitle");
      body = t(locale, "explore.empty.onlyNewBody");
    } else {
      title = t(locale, "explore.empty.noMatchTitle");
      body = t(locale, "explore.empty.noMatchBody");
    }
    if (sinceDays !== null || language || query || onlyNew) {
      action = { label: t(locale, "explore.empty.showAll"), onClick: onShowAll };
    }
  }

  return (
    <div className="mx-auto flex max-w-[360px] flex-col items-center py-20 text-center">
      <span style={{ color: "var(--ink-muted)" }}>
        <AsterismLogo size={32} />
      </span>
      <p className="heading-section m-0 mt-4" style={{ color: "var(--ink)" }}>
        {title}
      </p>
      <p className="m-0 mt-2 text-[13px] leading-[1.6]" style={{ color: "var(--ink-muted)" }}>
        {body}
      </p>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          disabled={action.disabled}
          className="btn-secondary mt-4"
        >
          {action.label}
        </button>
      )}
      {showSettingsLink && onGoSettings && (
        <button type="button" onClick={onGoSettings} className="btn-ghost mt-1">
          {t(locale, "explore.empty.liveSettings")}
        </button>
      )}
    </div>
  );
}
