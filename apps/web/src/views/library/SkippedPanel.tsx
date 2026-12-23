import { ArrowCounterClockwise } from "@phosphor-icons/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { formatDecisionReason } from "../../lib/skipReasons";
import { LibraryEmpty } from "./LibraryEmpty";
import { QueryChips } from "./LibrarySearchBar";
import type { LibraryTagCount, SkippedEntry, Translate } from "./model";
import { TagFilter } from "./TagFilter";

interface SkippedPanelProps {
  tr: Translate;
  locale: SupportedLocale;
  repos: Record<string, Repo>;
  total: number;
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
  visible,
  query,
  onQueryChange,
  tags,
  tag,
  onTagChange,
  onRestore,
}: SkippedPanelProps) {
  if (total === 0) {
    return (
      <LibraryEmpty title={tr("library.skipped.emptyTitle")} body={tr("library.skipped.emptyBody")} />
    );
  }
  return (
    <div>
      <QueryChips tr={tr} query={query} onChange={onQueryChange} />
      {tags.length > 0 && (
        <div className="mb-4">
          <TagFilter
            ariaLabel={tr("library.tags.filterSkippedAria")}
            allLabel={tr("library.tags.all")}
            tags={tags}
            active={tag}
            onChange={onTagChange}
          />
        </div>
      )}
      {/* The export uses exactly this filtered list. */}
      {(query.trim() || tag) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--ink-muted)]">
          <span className="inline-flex items-center gap-2">
            <span>{tr("library.skipped.visibleCount", { visible: visible.length, total })}</span>
            {tag && <span>{tr("library.skipped.activeTag", { tag })}</span>}
          </span>
          {tag && (
            <button
              type="button"
              onClick={() => onTagChange(null)}
              className="btn-ghost"
              style={{ padding: "5px 10px", fontSize: 12.5 }}
            >
              {tr("library.skipped.clearTag")}
            </button>
          )}
        </div>
      )}
      {visible.length === 0 ? (
        <LibraryEmpty
          title={tr("library.skipped.emptyFilteredTitle")}
          body={tr("library.skipped.emptyFilteredBody")}
        />
      ) : (
        <ul className="m-0 list-none divide-x-0 divide-y divide-solid divide-[var(--divider)] border-0 border-y border-solid border-[var(--border)] p-0">
          {visible.map(({ decision }) => {
            const [owner, name] = decision.repo.split("/", 2);
            const reason = formatDecisionReason(locale, decision);
            return (
              <li
                key={decision.repo}
                className="row-interactive flex min-h-[44px] items-center justify-between gap-3 px-2"
              >
                <div className="flex min-w-0 items-baseline gap-3">
                  <a
                    href={repos[decision.repo]?.htmlUrl ?? `https://github.com/${decision.repo}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 truncate font-mono-code text-[13.5px] text-[var(--ink)] hover:underline"
                    title={decision.repo}
                  >
                    <span className="text-[var(--ink-muted)]">{owner}/</span>
                    <span className="font-medium">{name}</span>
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
                    className="btn-ghost"
                    style={{ padding: "5px 10px", fontSize: 12.5, color: "var(--ink-secondary)" }}
                  >
                    <ArrowCounterClockwise size={13} weight="regular" />
                    {tr("library.skipped.restore")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
