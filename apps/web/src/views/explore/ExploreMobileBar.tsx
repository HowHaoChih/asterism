import type { RefObject } from "react";
import { DotsThree, MagnifyingGlass, SlidersHorizontal } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";
import { EXPLORE_MOBILE_COPY } from "./mobileCopy";

interface ExploreMobileBarProps {
  locale: SupportedLocale;
  query: string;
  onQueryChange: (query: string) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  /** Filters in use, besides the search. */
  filterCount: number;
  openSheet: "filters" | "more" | null;
  onOpenFilters: () => void;
  onOpenMore: () => void;
}

/** The one row above the cards on a phone. */
export function ExploreMobileBar({
  locale,
  query,
  onQueryChange,
  searchInputRef,
  filterCount,
  openSheet,
  onOpenFilters,
  onOpenMore,
}: ExploreMobileBarProps) {
  const copy = EXPLORE_MOBILE_COPY[locale];
  return (
    <div className="explore-mobile-bar" data-testid="explore-mobile-bar">
      <div className="explore-mobile-search">
        <MagnifyingGlass size={18} aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(ev) => onQueryChange(ev.target.value)}
          onKeyDown={(ev) => {
            // Enter also picks a word in an input method.
            if (ev.nativeEvent.isComposing) return;
            if (ev.key === "Enter") {
              // The list is filtered already: put the keyboard away and show it.
              ev.preventDefault();
              ev.currentTarget.blur();
            } else if (ev.key === "Escape") {
              ev.preventDefault();
              ev.stopPropagation();
              onQueryChange("");
              ev.currentTarget.blur();
            }
          }}
          placeholder={t(locale, "explore.searchPlaceholder")}
          aria-label={t(locale, "explore.searchAria")}
          aria-keyshortcuts="/"
          className="field-input"
        />
      </div>
      <button
        type="button"
        data-testid="explore-filter-button"
        className="btn-ghost"
        aria-haspopup="dialog"
        aria-expanded={openSheet === "filters"}
        aria-label={
          filterCount > 0 ? copy.filtersOn.replace("{count}", String(filterCount)) : copy.filters
        }
        onClick={onOpenFilters}
      >
        <SlidersHorizontal size={20} aria-hidden="true" />
        {filterCount > 0 && (
          <span aria-hidden="true" className="explore-filter-count tabular">
            {filterCount}
          </span>
        )}
      </button>
      <button
        type="button"
        data-testid="explore-more-button"
        className="btn-ghost"
        aria-haspopup="dialog"
        aria-expanded={openSheet === "more"}
        aria-label={copy.more}
        onClick={onOpenMore}
      >
        <DotsThree size={24} weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}
