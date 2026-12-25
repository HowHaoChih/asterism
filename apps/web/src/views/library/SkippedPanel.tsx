import { useMemo, useRef } from "react";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { formatDecisionReason } from "../../lib/skipReasons";
import { useRowWindow } from "../../lib/useRowWindow";
import { CLEAR_FILTERS_LABEL, ClearFiltersButton, FilterBar } from "./FilterBar";
import { LibraryEmpty } from "./LibraryEmpty";
import { queryChips, type LibraryTagCount, type SkippedEntry, type Translate } from "./model";
import { RowGap } from "./RowGap";

interface SkippedPanelProps {
  tr: Translate;
  locale: SupportedLocale;
  repos: Record<string, Repo>;
  total: number;
  /** Matching repositories, with those further down that are not loaded yet. */
  matching: number;
  /** The loaded ones. */
  visible: readonly SkippedEntry[];
  query: string;
  onQueryChange: (query: string) => void;
  tags: LibraryTagCount[];
  tag: string | null;
  onTagChange: (tag: string | null) => void;
  onRestore: (repo: string) => void;
}

/** Dense recovery ledger of the skipped repositories. */
export function SkippedPanel({
  tr,
  locale,
  repos,
  total,
  matching,
  visible,
  query,
  onQueryChange,
  tags,
  tag,
  onTagChange,
  onRestore,
}: SkippedPanelProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const keys = useMemo(() => visible.map(({ fullName }) => fullName), [visible]);
  const segments = useRowWindow({ keys, total: visible.length, listRef });
  if (total === 0) {
    return (
      <LibraryEmpty title={tr("library.skipped.emptyTitle")} body={tr("library.skipped.emptyBody")} />
    );
  }
  const filtered = query.trim() !== "" || tag !== null;
  const hasFilterRow = tags.length > 0 || queryChips(query).length > 0;
  const clear = () => {
    onQueryChange("");
    onTagChange(null);
  };
  /** A tag alone keeps the more precise name of the button. */
  const clearLabel = query.trim() ? CLEAR_FILTERS_LABEL[locale] : tr("library.skipped.clearTag");

  return (
    <div className="library-section" data-filtered={filtered}>
      {/* The export uses exactly this filtered list. */}
      <div className="library-bar" data-lowest={!hasFilterRow}>
        <p className="tabular m-0 flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--ink-muted)]">
          <span className="truncate">
            {tr("library.skipped.visibleCount", { visible: matching, total })}
          </span>
          {tag && (
            <span className="truncate max-sm:hidden">{tr("library.skipped.activeTag", { tag })}</span>
          )}
        </p>
        {filtered && <ClearFiltersButton label={clearLabel} onClear={clear} />}
      </div>
      {hasFilterRow && (
        <FilterBar
          tr={tr}
          query={query}
          onQueryChange={onQueryChange}
          tagsLabel={tr("library.tags.filterSkippedAria")}
          tags={tags}
          tag={tag}
          onTagChange={onTagChange}
        />
      )}
      {visible.length === 0 ? (
        <LibraryEmpty
          title={tr("library.skipped.emptyFilteredTitle")}
          body={tr("library.skipped.emptyFilteredBody")}
        />
      ) : (
        <ul
          ref={listRef}
          className="card-surface m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--divider)] p-0"
        >
          {segments.flatMap((segment) =>
            segment.kind === "gap" ? (
              <RowGap key={`gap-${segment.start}`} height={segment.height} />
            ) : (
              visible.slice(segment.start, segment.end).map(({ decision }, offset) => {
                const [owner, name] = decision.repo.split("/", 2);
                const reason = formatDecisionReason(locale, decision);
                return (
                  <li
                    key={decision.repo}
                    aria-posinset={segment.start + offset + 1}
                    aria-setsize={matching}
                    className="row-interactive flex min-h-12 items-center justify-between gap-3 pl-4 pr-2 first:rounded-t-[var(--radius-md)] last:rounded-b-[var(--radius-md)]"
                  >
                    <div className="flex min-w-0 items-baseline gap-3">
                      <a
                        href={repos[decision.repo]?.htmlUrl ?? `https://github.com/${decision.repo}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="library-row-name font-mono-code text-[13.5px] text-[var(--ink)] hover:underline"
                        title={decision.repo}
                      >
                        <span className="library-row-owner text-[var(--ink-muted)]">{owner}/</span>
                        <span className="library-row-repo font-medium">{name}</span>
                      </a>
                      {reason && (
                        <span className="hidden min-w-0 truncate text-[12.5px] text-[var(--ink-muted)] sm:inline">
                          · {reason}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-[12px] tabular text-[var(--ink-muted)]">
                        {decision.decidedAt.slice(0, 10)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRestore(decision.repo)}
                        aria-label={tr("library.skipped.restore")}
                        title={tr("library.skipped.restore")}
                        className="btn-ghost library-tool library-tool-sm"
                        style={{ paddingInline: 10, fontSize: 12.5 }}
                      >
                        <ArrowCounterClockwise size={14} weight="regular" aria-hidden="true" />
                        <span className="max-sm:hidden">{tr("library.skipped.restore")}</span>
                      </button>
                    </div>
                  </li>
                );
              })
            ),
          )}
        </ul>
      )}
    </div>
  );
}
