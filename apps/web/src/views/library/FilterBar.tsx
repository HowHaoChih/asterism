import { useLayoutEffect, useRef, type ReactNode } from "react";
import { FunnelX } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { QueryChips } from "./LibrarySearchBar";
import type { LibraryTagCount, Translate } from "./model";
import { TagFilter } from "./TagFilter";

export const CLEAR_FILTERS_LABEL: Record<SupportedLocale, string> = {
  en: "Clear filters",
  "zh-TW": "清除篩選",
  "zh-CN": "清除筛选",
  ja: "絞り込みを解除",
  ko: "필터 지우기",
};

/** Takes back the search and the tag in one step. Only the icon stays on phones. */
export function ClearFiltersButton({
  label,
  testId = "library-clear-filters",
  onClear,
}: {
  label: string;
  testId?: string;
  onClear: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      title={label}
      aria-label={label}
      onClick={onClear}
      className="btn-ghost library-tool library-tool-sm shrink-0"
      style={{ paddingInline: 8, fontSize: 12 }}
    >
      <FunnelX size={14} weight="regular" aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

interface FilterBarProps {
  tr: Translate;
  query: string;
  onQueryChange: (query: string) => void;
  /** Accessible name of the tags. */
  tagsLabel: string;
  tags: LibraryTagCount[];
  tag: string | null;
  onTagChange: (tag: string | null) => void;
  /** Stay at the end of the row while the filters scroll. */
  children?: ReactNode;
}

/**
 * The filters of a list on one line: what is active, then the tags to choose from. The line has the
 * same height with and without filters, so turning one on never moves the list.
 */
export function FilterBar({
  tr,
  query,
  onQueryChange,
  tagsLabel,
  tags,
  tag,
  onTagChange,
  children,
}: FilterBarProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // The active filters come first; a new one must not start out of sight.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, [query]);

  return (
    <div className="library-filters" data-testid="library-filters">
      <div ref={scrollRef} className="library-scroll-x library-filters-scroll">
        <QueryChips tr={tr} query={query} onChange={onQueryChange} />
        {tags.length > 0 && (
          <TagFilter
            ariaLabel={tagsLabel}
            allLabel={tr("library.tags.all")}
            tags={tags}
            active={tag}
            onChange={onTagChange}
          />
        )}
      </div>
      {children}
    </div>
  );
}
