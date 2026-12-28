import { useEffect, useRef, type ReactNode } from "react";
import { ArrowRight, Article, Broadcast, Compass, Diamond, TrendUp } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { TabList } from "../../components/TabList";
import { t } from "../../i18n";
import { findNextSignals } from "./nextSignals";
import type { ExploreCounts, ExploreSubTab } from "./types";

export interface SummaryActionProps {
  missingSummaryRepos: string[];
  summarizing: { active: boolean; done: number; total: number };
  llmEnabled: boolean;
  onSummarizeVisible: (repoNames: string[]) => void;
}

interface ExploreHeaderProps {
  locale: SupportedLocale;
  subTab: ExploreSubTab;
  onSelectSubTab: (tab: ExploreSubTab) => void;
  tabCounts: Pick<ExploreCounts, "consensus" | "gems" | "forYou" | "trending">;
  summaryAction: SummaryActionProps;
  /** Further view-level actions, at the end of the title row (at most 30px high). */
  actions?: ReactNode;
  /** A short note right after the title. */
  note?: ReactNode;
}

/** View-level action on the title row: fills summaries still missing in this list. */
function SummaryAction({
  locale,
  missingSummaryRepos,
  summarizing,
  llmEnabled,
  onSummarizeVisible,
}: SummaryActionProps & { locale: SupportedLocale }) {
  if (missingSummaryRepos.length === 0) return null;
  const label = summarizing.active
    ? t(locale, "explore.summarizingProgress", {
        done: summarizing.done,
        total: summarizing.total,
      })
    : t(locale, "explore.fillSummaries", { count: missingSummaryRepos.length });
  return (
    <button
      type="button"
      disabled={summarizing.active}
      onClick={() => onSummarizeVisible(missingSummaryRepos.slice(0, 20))}
      className="btn-ghost h-[30px] shrink-0"
      style={{ padding: "0 8px", fontSize: 12.5 }}
      aria-label={label}
      title={
        llmEnabled
          ? t(locale, "explore.summarizeTooltipEnabled")
          : t(locale, "explore.summarizeTooltipDisabled")
      }
    >
      <Article size={15} weight="regular" />
      <span className="tabular hidden sm:inline md:hidden lg:inline">{label}</span>
    </button>
  );
}

const TABS = [
  { id: "consensus", labelKey: "explore.tab.consensus", countKey: "consensus", icon: Broadcast },
  { id: "gems", labelKey: "explore.tab.gems", countKey: "gems", icon: Diamond },
  { id: "for_you", labelKey: "explore.tab.forYou", countKey: "forYou", icon: Compass },
  { id: "trending", labelKey: "explore.tab.trending", countKey: "trending", icon: TrendUp },
] as const;

/**
 * Where to go when the open tab never had anything, e.g. no consensus after a first sync.
 * A list the reader just finished is left alone: its empty state already offers the next one.
 */
function useEmptyTabTarget(
  subTab: ExploreSubTab,
  tabCounts: ExploreHeaderProps["tabCounts"],
) {
  const filledTabsRef = useRef(new Set<ExploreSubTab>());
  const count = tabCounts[subTab === "for_you" ? "forYou" : subTab];
  useEffect(() => {
    if (count) filledTabsRef.current.add(subTab);
  }, [count, subTab]);
  // Null means "not counted yet", which is not empty.
  if (count !== 0 || filledTabsRef.current.has(subTab)) return null;
  return findNextSignals({ ...tabCounts, trendingTailored: 0 }, subTab, "global");
}

/** Shared page frame (design-system 5.1): title row, tab row and nothing else. */
export function ExploreHeader({
  locale,
  subTab,
  onSelectSubTab,
  tabCounts,
  summaryAction,
  actions,
  note,
}: ExploreHeaderProps) {
  const tabsRowRef = useRef<HTMLDivElement | null>(null);

  // Narrow screens scroll the tab strip sideways: keep the active tab in view.
  useEffect(() => {
    const row = tabsRowRef.current;
    if (!row || row.scrollWidth <= row.clientWidth) return;
    row
      .querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [subTab]);

  const target = useEmptyTabTarget(subTab, tabCounts);
  // The button disappears with the jump, so the keyboard focus goes on to the opened tab.
  const jumpedRef = useRef(false);
  useEffect(() => {
    if (!jumpedRef.current) return;
    jumpedRef.current = false;
    tabsRowRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [subTab]);

  return (
    <header className="page-chrome explore-chrome">
      <div className="page-shell">
        <div className="page-header-row !gap-2 sm:!gap-4">
          <h1 className="heading-page">{t(locale, "explore.title")}</h1>
          {note}
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            {target && (
              <button
                type="button"
                data-testid="explore-empty-tab-jump"
                onClick={() => {
                  jumpedRef.current = true;
                  onSelectSubTab(target.subTab);
                }}
                className="btn-ghost h-[30px] min-w-0 !gap-1 !px-1 sm:!px-2"
                style={{ fontSize: 12.5, color: "var(--accent)" }}
                title={`${t(locale, target.labelKey)} · ${target.count}`}
              >
                <span className="tabular truncate">
                  {t(locale, target.labelKey)}
                  {/* No room beside the title on a phone; the tab right below shows it too. */}
                  <span className="hidden sm:inline"> · {target.count}</span>
                </span>
                <ArrowRight size={14} weight="regular" className="shrink-0" aria-hidden="true" />
              </button>
            )}
            <SummaryAction locale={locale} {...summaryAction} />
            {actions}
          </div>
        </div>
        <div ref={tabsRowRef} className="page-tabs-row">
          <TabList
            ariaLabel={t(locale, "explore.tabsAria")}
            activeId={subTab}
            panelIdPrefix="explore"
            onSelect={onSelectSubTab}
            items={TABS.map(({ id, labelKey, countKey, icon: Icon }) => ({
              id,
              label: t(locale, labelKey),
              icon: <Icon size={15} weight={subTab === id ? "fill" : "regular"} aria-hidden="true" />,
              badge: (
                <span className="tabular text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  {tabCounts[countKey] ?? (
                    // Not known yet: hold the width of a usual count, so nothing moves later.
                    <span aria-hidden="true" className="inline-block w-[2ch]" />
                  )}
                </span>
              ),
            }))}
          />
        </div>
      </div>
    </header>
  );
}
