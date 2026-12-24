import { useState, type ReactNode } from "react";
import { ArrowsClockwise, CaretDown, FolderSimple, Lightning, Plus } from "@phosphor-icons/react";
import type { RepoUsageStatus, StarCollection, SupportedLocale } from "@asterism/core";
import { CollectionNameForm } from "./CollectionMenu";
import { RAIL_GROUPS, railListName, type LibraryScope, type Translate } from "./model";
import { SavedViewsSection, type SavedViewsSectionProps } from "./SavedViewsSection";
import { SMART_COLLECTION_LABELS, type SmartCollectionPanel } from "./smartCollections";
import { StageRing } from "./StageRing";

interface SmartListRailProps {
  /** Stays below the lists while they scroll. */
  footer?: ReactNode;
  tr: Translate;
  locale: SupportedLocale;
  scope: LibraryScope;
  counts: Record<string, number>;
  collections: readonly StarCollection[];
  /** Library repositories per collection id; members that left the library do not count. */
  collectionCounts: Record<string, number>;
  onSelect: (scope: LibraryScope) => void;
  /** While one of them is open, no list is marked as current. */
  savedViews: Omit<SavedViewsSectionProps, "tr" | "locale">;
  /** Omit in read-only mode. Returns false when the name is rejected. */
  onCreate?: (name: string) => boolean;
  /** Runs the two-way sync with the native GitHub Star Lists. */
  onSyncGithubLists?: () => void;
  /** The Star Lists switch in Settings; the sync writes to GitHub, so it obeys it. */
  listsSyncEnabled?: boolean;
  /** True while the Star Lists sync is running. */
  syncingGithubLists?: boolean;
  /** Collections filled by rules. */
  smart?: SmartCollectionPanel;
}

// Groups dissolve into one scrolling row below `lg` and stack as a column above it.
const GROUP = "contents lg:mb-4 lg:block";
const HEADING =
  "m-0 hidden px-2.5 pb-1 text-[11.5px] font-medium text-[var(--ink-muted)] lg:block";

/** Workflow lists drawn with the progress orbit of the stage they collect. */
const LIST_STAGE: Record<string, RepoUsageStatus> = {
  inbox: "inbox",
  "want-to-try": "want-to-try",
  "using-stack": "using",
  reference: "reference",
};

export function SmartListRail({
  footer,
  tr,
  locale,
  scope,
  counts,
  collections,
  collectionCounts,
  onSelect,
  savedViews,
  onCreate,
  onSyncGithubLists,
  listsSyncEnabled = false,
  syncingGithubLists,
  smart,
}: SmartListRailProps) {
  const [creating, setCreating] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);

  const item = (next: LibraryScope, name: string, count: number) => {
    const active =
      !savedViews.activeId && scope.kind === next.kind && scope.id === next.id;
    const stage = next.kind === "smart" ? LIST_STAGE[next.id] : undefined;
    return (
      <button
        key={next.id}
        type="button"
        aria-pressed={active}
        data-testid={`library-list-${next.id}`}
        onClick={() => onSelect(next)}
        className="library-rail-item"
      >
        {stage && <StageRing stage={stage} />}
        {next.kind === "collection" && (
          <FolderSimple size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
        )}
        {next.kind === "rules" && (
          <Lightning size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
        )}
        <span
          className="no-shift-label min-w-0 overflow-hidden lg:flex-1"
          // Inline because the class is unlayered and would win over a utility.
          style={{ justifyItems: "start" }}
          data-label={name}
        >
          <span className="max-w-full truncate" title={name}>
            {name}
          </span>
        </span>
        {count > 0 && (
          <span className="tabular text-[11.5px] text-[var(--ink-muted)]">{count}</span>
        )}
      </button>
    );
  };

  return (
    <div className="flex min-w-0 flex-col lg:sticky lg:top-[102px] lg:max-h-[calc(100dvh-136px)] lg:self-start">
      <nav
        aria-label={tr("library.rail.aria")}
        className="library-scroll-x library-rail-lists"
      >
        {RAIL_GROUPS.map((group) => {
          const render = (list: (typeof group.lists)[number]) =>
            item({ kind: "smart", id: list.id }, railListName(list, tr, locale), counts[list.id] ?? 0);
          // Only chores fold away when done. The list on screen always stays visible.
          const folded =
            group.titleKey === "library.rail.tidy"
              ? group.lists.filter((list) => !counts[list.id] && list.id !== scope.id)
              : [];
          return (
            <div key={group.titleKey ?? "all"} className={GROUP}>
              {group.titleKey && <h2 className={HEADING}>{tr(group.titleKey)}</h2>}
              {group.lists.filter((list) => !folded.includes(list)).map(render)}
              {folded.length > 0 && (
                <button
                  type="button"
                  data-testid="library-rail-more"
                  aria-expanded={showEmpty}
                  onClick={() => setShowEmpty(!showEmpty)}
                  className="library-rail-item"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {tr("library.rail.more")}
                  <CaretDown size={11} weight="bold" className={`library-caret ${showEmpty ? "rotate-180" : ""}`} />
                </button>
              )}
              {showEmpty && folded.map(render)}
            </div>
          );
        })}
        <div className={GROUP}>
          <div className="flex shrink-0 items-center justify-between gap-2 whitespace-nowrap px-2.5 lg:pb-1">
            <h2 className="m-0 text-[11.5px] font-medium text-[var(--ink-muted)]">
              {tr("library.rail.collections")}
            </h2>
            {onSyncGithubLists && (
              <button
                type="button"
                data-testid="library-sync-github-lists"
                disabled={!listsSyncEnabled || syncingGithubLists}
                aria-disabled={!listsSyncEnabled || Boolean(syncingGithubLists)}
                title={
                  listsSyncEnabled
                    ? tr("library.lists.sync")
                    : `${tr("settings.github.listsSyncLabel")} · ${tr("settings.desktop.shortcutOff")}`
                }
                aria-label={tr("library.lists.sync")}
                onClick={onSyncGithubLists}
                className="btn-ghost library-tool library-tool-xs w-6 shrink-0 disabled:cursor-not-allowed disabled:opacity-50"
                style={{ padding: 0, outlineOffset: -2 }}
              >
                <ArrowsClockwise
                  size={13}
                  weight="regular"
                  className={syncingGithubLists ? "animate-spin" : ""}
                />
              </button>
            )}
          </div>
          {collections.map((collection) =>
            item(
              { kind: "collection", id: collection.id },
              collection.name,
              collectionCounts[collection.id] ?? 0,
            ),
          )}
          {creating && onCreate ? (
            <div className="shrink-0 lg:mt-1">
              <CollectionNameForm
                tr={tr}
                label={tr("library.rail.create")}
                submitLabel={tr("library.collection.confirmCreate")}
                autoFocus
                onSubmit={(name) => {
                  const ok = onCreate(name);
                  if (ok) setCreating(false);
                  return ok;
                }}
                onCancel={() => setCreating(false)}
              />
            </div>
          ) : (
            <button
              type="button"
              disabled={!onCreate}
              title={onCreate ? undefined : tr("library.readOnly")}
              onClick={() => setCreating(true)}
              className="library-rail-item"
              style={{ color: "var(--ink-muted)" }}
            >
              <Plus size={14} weight="regular" />
              {tr("library.rail.create")}
            </button>
          )}
        </div>
        {smart && (smart.collections.length > 0 || smart.onCreate) && (
          <div className={GROUP} data-testid="library-smart-collections">
            {smart.collections.length > 0 && (
              <h2 className={HEADING}>{SMART_COLLECTION_LABELS[locale].title}</h2>
            )}
            {smart.collections.map(({ id, name }) =>
              item({ kind: "rules", id }, name, smart.matches.get(id)?.size ?? 0),
            )}
            {smart.onCreate && (
              <button
                type="button"
                data-testid="library-smart-collection-new"
                aria-haspopup="dialog"
                onClick={smart.onCreate}
                className="library-rail-item"
                style={{ color: "var(--ink-muted)" }}
              >
                <Lightning size={14} weight="regular" className="shrink-0" />
                <span className="min-w-0 truncate">{SMART_COLLECTION_LABELS[locale].create}</span>
              </button>
            )}
          </div>
        )}
        <SavedViewsSection tr={tr} locale={locale} {...savedViews} />
      </nav>
      {footer}
    </div>
  );
}
