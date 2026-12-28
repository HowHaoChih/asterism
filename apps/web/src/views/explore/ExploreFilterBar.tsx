import type { RefObject } from "react";
import { ArrowsClockwise, CaretUpDown, MagnifyingGlass, SlidersHorizontal } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";
import { TIME_PRESETS } from "./helpers";
import type { ExploreSubTab, TrendingScope } from "./types";

export interface ExploreFilterBarProps {
  locale: SupportedLocale;
  subTab: ExploreSubTab;
  trendingScope: TrendingScope;
  onSelectTrendingScope: (scope: TrendingScope) => void;
  trendingGlobalCount: number;
  trendingTailoredCount: number;
  sinceDays: number | null;
  onSelectSinceDays: (days: number | null) => void;
  onlyNew: boolean;
  newSignalCount: number;
  onToggleOnlyNew: () => void;
  availableLanguages: string[];
  language: string;
  onLanguageChange: (language: string) => void;
  query: string;
  onQueryChange: (query: string) => void;
  /** Lets the list-level `/` shortcut focus the search box. */
  searchInputRef?: RefObject<HTMLInputElement | null>;
  showAdvanced: boolean;
  onToggleAdvanced: () => void;
  refreshingTrending: boolean;
  onRefreshTrending: () => void;
}

const SEGMENTED_CLASS =
  "explore-segments inline-flex h-[30px] shrink-0 items-center gap-0.5 rounded-[var(--radius-sm)] bg-[var(--surface-active)] p-[3px]";
const SEGMENT_CLASS =
  "btn-press inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-[var(--radius-xs)] border-0 px-2.5 text-[12px] font-medium whitespace-nowrap";

function segmentTone(active: boolean): string {
  return active
    ? "bg-[var(--segment-active-bg)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--border-strong)]"
    : "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]";
}

export function ExploreFilterBar({
  locale,
  subTab,
  trendingScope,
  onSelectTrendingScope,
  trendingGlobalCount,
  trendingTailoredCount,
  sinceDays,
  onSelectSinceDays,
  onlyNew,
  newSignalCount,
  onToggleOnlyNew,
  availableLanguages,
  language,
  onLanguageChange,
  query,
  onQueryChange,
  searchInputRef,
  showAdvanced,
  onToggleAdvanced,
  refreshingTrending,
  onRefreshTrending,
}: ExploreFilterBarProps) {
  const noNewSignals = newSignalCount === 0;
  const actionLabel =
    subTab === "trending"
      ? refreshingTrending
        ? t(locale, "explore.trending.refreshing")
        : t(locale, "explore.trending.refresh")
      : t(locale, "explore.thresholds");

  return (
    // One row from 1024px on; beside the rail a tablet has no room for it, so the search wraps.
    <div className="flex flex-wrap items-center gap-2 py-[7px] lg:h-11 lg:flex-nowrap lg:py-0">
      {/* Scope Toggle for Trending OR Time Presets for Social Signals */}
      {subTab === "trending" ? (
        <div
          className={SEGMENTED_CLASS}
          role="group"
          aria-label={t(locale, "explore.trending.scopeAria")}
        >
          {(
            [
              {
                id: "global",
                labelKey: "explore.trending.global",
                count: trendingGlobalCount,
              },
              {
                id: "tailored",
                labelKey: "explore.trending.tailored",
                count: trendingTailoredCount,
              },
            ] as const
          ).map((item) => {
            const active = trendingScope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTrendingScope(item.id)}
                aria-pressed={active}
                className={`${SEGMENT_CLASS} ${segmentTone(active)}`}
              >
                <span>{t(locale, item.labelKey)}</span>
                <span
                  className="tabular text-[11px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div
          className={SEGMENTED_CLASS}
        >
          {TIME_PRESETS.map((preset) => {
            const active = sinceDays === preset.days;
            return (
              <button
                key={preset.labelKey}
                type="button"
                onClick={() => onSelectSinceDays(preset.days)}
                aria-pressed={active}
                className={`${SEGMENT_CLASS} ${segmentTone(active)}`}
              >
                {t(locale, preset.labelKey)}
              </button>
            );
          })}
        </div>
      )}

      {/* Only-new-signals toggle (N) */}
      <button
        type="button"
        data-testid="only-new-toggle"
        onClick={() => {
          // aria-disabled (instead of disabled) keeps the control focusable and
          // discoverable while making the unavailable state explicit.
          if (noNewSignals) return;
          onToggleOnlyNew();
        }}
        aria-disabled={noNewSignals}
        aria-pressed={onlyNew}
        aria-keyshortcuts="N"
        title={
          noNewSignals
            ? t(locale, "explore.onlyNewDisabledTitle")
            : t(locale, "explore.onlyNewToggleTitle")
        }
        className={`btn-press inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border-0 px-2.5 text-[12.5px] font-medium whitespace-nowrap ${
          noNewSignals ? "cursor-not-allowed" : "cursor-pointer"
        }`}
        style={{
          // Amber is allowed here: the filter is about time-sensitive NEW signals.
          background: onlyNew ? "var(--starlight-soft)" : "transparent",
          boxShadow: onlyNew
            ? "inset 0 0 0 1px var(--starlight-line)"
            : noNewSignals
              ? "none"
              : "inset 0 0 0 1px var(--border-strong)",
          color: onlyNew
            ? "var(--starlight-ink)"
            : noNewSignals
              ? "var(--ink-muted)"
              : "var(--ink-secondary)",
        }}
      >
        <span>{t(locale, "explore.onlyNew")}</span>
        {!noNewSignals && (
          <span className="tabular text-[11px]" style={{ color: "inherit" }}>
            {newSignalCount}
          </span>
        )}
      </button>

      {/* Language Select */}
      <div className="relative inline-flex max-w-[160px] shrink-0">
        <select
          value={language}
          onChange={(e) => onLanguageChange(e.target.value)}
          aria-label={t(locale, "explore.filterLanguageAria")}
          className="field-input h-[30px] cursor-pointer appearance-none border-transparent bg-[var(--surface-active)] focus:border-[var(--accent)] truncate py-0 pl-2.5 pr-7 text-[12.5px]"
          style={{
            color: language ? "var(--ink)" : "var(--ink-secondary)",
          }}
        >
          <option value="">{t(locale, "explore.allLanguages")}</option>
          {/* A saved filter can ask for a language this list does not have */}
          {language && !availableLanguages.includes(language) && (
            <option value={language}>{language}</option>
          )}
          {availableLanguages.map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
        </select>
        <CaretUpDown
          size={12}
          weight="regular"
          aria-hidden="true"
          className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
          style={{ color: "var(--ink-muted)" }}
        />
      </div>

      {/* Search: on a tablet it shares a row with just the 30px button after it (and the 8px gap);
          from 1024px on it is a fixed slot, over which the focused field grows to the left.
          The `!` outranks the unlayered widths in explore.css. */}
      <div className="relative ml-auto h-[30px] min-w-[110px] flex-1 sm:min-w-[150px] explore-search-slot md:max-lg:basis-[calc(100%-38px)] lg:w-[180px] lg:flex-none">
        <div className="explore-search md:max-lg:w-full!">
          <MagnifyingGlass
            size={14}
            weight="regular"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: "var(--ink-muted)" }}
          />
          <input
            ref={searchInputRef}
            type="search"
            enterKeyHint="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // Esc: clear the filter and hand the keyboard back to the list.
                e.preventDefault();
                e.stopPropagation();
                onQueryChange("");
                e.currentTarget.blur();
              }
            }}
            placeholder={t(locale, "explore.searchPlaceholder")}
            aria-label={t(locale, "explore.searchAria")}
            aria-keyshortcuts="/"
            className="field-input h-[30px] border-transparent bg-[var(--surface-active)] focus:border-[var(--accent)] py-0 pl-8 pr-8 text-[12.5px]"
          />
          {!query && (
            <kbd
              aria-hidden="true"
              className="kbd-key pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 sm:inline-block"
            >
              /
            </kbd>
          )}
        </div>
      </div>

      {/* Refresh Trending OR Thresholds Toggle */}
      {subTab === "trending" ? (
        <button
          type="button"
          disabled={refreshingTrending}
          onClick={onRefreshTrending}
          className="btn-ghost h-[30px] w-[30px] shrink-0"
          style={{ padding: 0 }}
          aria-label={actionLabel}
          title={actionLabel}
        >
          <ArrowsClockwise
            size={16}
            weight="regular"
            className={refreshingTrending ? "animate-spin" : ""}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={onToggleAdvanced}
          aria-expanded={showAdvanced}
          className="btn-ghost h-[30px] w-[30px] shrink-0"
          style={{
            padding: 0,
            ...(showAdvanced && { background: "var(--surface-active)", color: "var(--ink)" }),
          }}
          aria-label={actionLabel}
          title={actionLabel}
        >
          <SlidersHorizontal size={16} weight="regular" />
        </button>
      )}
    </div>
  );
}
