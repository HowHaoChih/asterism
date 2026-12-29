import {
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  ArrowsDownUp,
  Broom,
  CaretDown,
  FadersHorizontal,
  FolderSimpleMinus,
  ListChecks,
  PencilSimple,
  Robot,
  SlidersHorizontal,
  Tag,
  Trash,
  UploadSimple,
  X,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";
import {
  countSavedViews,
  describeSmartCollectionRules,
  isRepoUsageStatus,
  REPO_USAGE_STATUSES,
  type SavedLibraryView,
  type StarCollection,
  type SupportedLocale,
} from "@asterism/core";
import { ListDensityToggle, type ListDensity } from "../../components/ListDensityToggle";
import { repoKey } from "../../store/starCollections";
import type { StarSyncStatus } from "../../store/githubStarSync";
import type { DecisionNoteEdit } from "../../store/stateTransitions";
import { useBackLayer } from "../../hooks/useBackNavigation";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useProgressiveWindow } from "../../lib/useProgressiveWindow";
import { useRowWindow } from "../../lib/useRowWindow";
import { isInteractiveTarget } from "../explore/helpers";
import type { AutoTagAiResult, AutoTagResult } from "../../store/useStarManager";
import { SelectField } from "../settings/controls";
import { CollectionMenu, CollectionNameForm } from "./CollectionMenu";
import { CLEAR_FILTERS_LABEL, ClearFiltersButton, FilterBar } from "./FilterBar";
import { HealthSummary } from "./HealthSummary";
import { LibraryEmpty } from "./LibraryEmpty";
import { LibraryRow } from "./LibraryRow";
import { QueryChips } from "./LibrarySearchBar";
import { LibrarySheet } from "./LibrarySheet";
import { LIBRARY_MOBILE_COPY } from "./mobileStrings";
import {
  ALL_SCOPE,
  auditLibrary,
  countRailLists,
  findRailList,
  queryChips,
  railListName,
  type LibraryEntry,
  type LibraryScope,
  type LibrarySlice,
  type LibraryTagCount,
  type StarManagerActions,
  type Translate,
} from "./model";
import {
  CARE_GROUP_LABEL,
  CLEANUP_TITLE,
  CURATION_TITLE,
  ORGANIZE_TAGS_LABEL,
  TAGS_GROUP_LABEL,
} from "./organizeLabels";
import { MENU_ITEM_CLASS, Popover } from "./Popover";
import { TagFilter } from "./TagFilter";
import { PHONE_QUERY, SELECT_MODE_QUERY, useMediaQuery } from "./useMediaQuery";
import { findViewByQuery, NO_VIEWS, suggestViews } from "./savedViews";
import { RowGap } from "./RowGap";
import { SMART_COLLECTION_LABELS, type SmartCollectionPanel } from "./smartCollections";
import { SmartListRail } from "./SmartListRail";
import { LIBRARY_SORT_KEYS, type LibrarySortKey } from "./sortStats";
import { useBottomBarOffset } from "./useBottomBarOffset";
import { useClearOfBatchBar } from "./useClearOfBatchBar";
import { useKeyboardList } from "./useKeyboardList";

const PAGE_SIZE = 40;
/** Keeps the memoized rows stable when the state has no lists. */
const NO_COLLECTIONS: readonly StarCollection[] = [];
const TOOL_BUTTON = { paddingInline: 10, fontSize: 12.5 } as const;
const SMALL_TOOL = { paddingInline: 8, fontSize: 12 } as const;
const DEFAULT_SORT: LibrarySortKey = "recent";
/** An open menu, a note being written and the unstar question. Their rows stay in the page. */
const OPEN_ROW = "[data-popover], .library-row-extra > *";

function describeAutoTag(tr: Translate, result: AutoTagResult): string {
  return result.taggedRepos > 0
    ? tr("library.autotag.done", { repos: result.taggedRepos, tags: result.addedTags })
    : tr("library.autotag.none");
}

function describeAiAutoTag(tr: Translate, result: AutoTagAiResult): string {
  return [
    result.aborted && tr("library.autotag.aborted"),
    // "No new tags" would be misleading for a run the user stopped at once.
    (result.taggedRepos > 0 || !result.aborted) && describeAutoTag(tr, result),
    result.aiTaggedRepos > 0 && tr("library.autotag.aiCount", { count: result.aiTaggedRepos }),
    result.degraded && result.taggedRepos > 0 && tr("library.autotag.degraded"),
  ]
    .filter(Boolean)
    .join(" ");
}

interface StarsPanelProps {
  density?: ListDensity;
  onDensityChange?: (density: ListDensity) => void;
  tr: Translate;
  locale: SupportedLocale;
  slice: LibrarySlice;
  /** The whole library, newest first. */
  entries: readonly LibraryEntry[];
  /** The entries of the current list, search and tag, in display order. */
  visible: readonly LibraryEntry[];
  /** The list element; the search field hands the focus back to it. */
  listRef: RefObject<HTMLUListElement | null>;
  scope: LibraryScope;
  onScopeChange: (scope: LibraryScope) => void;
  query: string;
  onQueryChange: (query: string) => void;
  tags: LibraryTagCount[];
  tag: string | null;
  onTagChange: (tag: string | null) => void;
  sort: LibrarySortKey;
  onSortChange: (sort: LibrarySortKey) => void;
  starManager?: StarManagerActions;
  starSyncStatus?: Record<string, StarSyncStatus>;
  onRetryStarSync?: (fullName: string) => void;
  onKeepStarredRepo?: (repoKey: string) => void;
  onOpen: (fullName: string) => void;
  onUpdateNote: (fullName: string, edit: DecisionNoteEdit) => boolean | void;
  onRemove: (fullName: string) => void;
  /** Runs the two-way sync with the native GitHub Star Lists. */
  onSyncGithubLists?: () => void;
  /** The Star Lists switch in Settings; while it is off the sync button is disabled. */
  listsSyncEnabled?: boolean;
  /** True while the Star Lists sync is running. */
  syncingGithubLists?: boolean;
  /** The result of the last Star Lists sync, rendered as a status line. */
  listsStatus?: string;
  /** Removes the GitHub star of one repository. */
  onUnstarFromGithub?: (fullName: string) => void;
  /** Opens the templates for saved views. */
  onOpenViewKits?: () => void;
  /** Open the studios of the Organize menu: tags, automatic rules and cleanup. */
  onOrganizeTags: () => void;
  onOpenRules: () => void;
  onOpenCleanup: () => void;
  /** Opens the import of stars; an empty library offers it. */
  onImport?: () => void;
  /** Collections filled by rules. */
  smart?: SmartCollectionPanel;
  /** More ways to narrow the list, shown in the filter sheet of a phone. */
  sheetExtra?: ReactNode;
}

/** The star workspace: lists on the left, the filtered repositories on the right. */
export function StarsPanel({
  density,
  onDensityChange,
  tr,
  locale,
  slice,
  entries,
  visible,
  listRef,
  scope,
  onScopeChange,
  query,
  onQueryChange,
  tags,
  tag,
  onTagChange,
  sort,
  onSortChange,
  starManager,
  starSyncStatus,
  onRetryStarSync,
  onKeepStarredRepo,
  onOpen,
  onUpdateNote,
  onRemove,
  onSyncGithubLists,
  listsSyncEnabled,
  syncingGithubLists,
  listsStatus,
  onUnstarFromGithub,
  onOpenViewKits,
  onOrganizeTags,
  onOpenRules,
  onOpenCleanup,
  onImport,
  smart,
  sheetExtra,
}: StarsPanelProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState("");
  const phone = useMediaQuery(PHONE_QUERY);
  const touchSelect = useMediaQuery(SELECT_MODE_QUERY);
  /** Selection mode was asked for; a mouse or the keyboard can pick rows without it. */
  const [selectAsked, setSelectAsked] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const copy = LIBRARY_MOBILE_COPY[locale];
  const [collectionAction, setCollectionAction] = useState<"rename" | "delete" | null>(null);
  const [renamingView, setRenamingView] = useState<string | null>(null);
  // Tied to the current filter, so any new result list starts at its first page.
  const pageKey = [scope.kind, scope.id, query, tag ?? "", sort].join("\n");
  const { mounted, showMore, ensureIndex, endRef } = useProgressiveWindow<HTMLDivElement>({
    total: visible.length,
    resetKey: pageKey,
    pageSize: PAGE_SIZE,
  });
  /** What the last shortcut did, for screen readers; sighted users see the row change. */
  const [announcement, setAnnouncement] = useState("");

  const collections = slice.starCollections ?? NO_COLLECTIONS;
  const counts = useMemo(() => countRailLists(entries.map((entry) => entry.star)), [entries]);
  // These read the whole library several times. They may lag behind an edit of a large one, so
  // that the edit itself shows at once.
  const settledEntries = useDeferredValue(entries);
  const settledRepos = useDeferredValue(slice.repos);
  const health = useMemo(
    () => auditLibrary(settledEntries, settledRepos),
    [settledEntries, settledRepos],
  );
  const healthByRepo = useMemo(
    () => new Map(health.reports.map((report) => [repoKey(report.repo), report])),
    [health],
  );
  const collectionCounts = useMemo(() => {
    const result: Record<string, number> = {};
    for (const { star } of entries) {
      for (const { id } of star.collections) result[id] = (result[id] ?? 0) + 1;
    }
    return result;
  }, [entries]);

  const savedViews = slice.savedViews ?? NO_VIEWS;
  const viewCounts = useMemo(
    () => countSavedViews(savedViews, settledEntries),
    [savedViews, settledEntries],
  );
  const canCreateViews = Boolean(starManager?.createSavedLibraryView);
  const suggestions = useMemo(
    () => (canCreateViews ? suggestViews(tr, settledEntries, savedViews) : []),
    [canCreateViews, savedViews, settledEntries, tr],
  );
  /** A view covers the whole library, so it is only open while nothing else narrows the list. */
  const activeView =
    scope.kind === ALL_SCOPE.kind && scope.id === ALL_SCOPE.id && !tag
      ? findViewByQuery(savedViews, query)
      : undefined;
  const updateView = starManager?.updateSavedLibraryView;

  const collection: StarCollection | undefined =
    scope.kind === "collection" ? collections.find((c) => c.id === scope.id) : undefined;
  const smartCollection =
    scope.kind === "rules" ? smart?.collections.find((c) => c.id === scope.id) : undefined;
  const smartLabels = SMART_COLLECTION_LABELS[locale];
  const title =
    activeView?.name ??
    collection?.name ??
    smartCollection?.name ??
    railListName(findRailList(scope.id), tr, locale);
  const readOnly = !starManager;
  const readOnlyTitle = readOnly ? tr("library.readOnly") : undefined;
  const tagging = starManager?.autoTagProgress.active ?? false;

  // Only what is on screen can be acted on: a filter must never hide part of a selection.
  const picked = visible.filter((entry) => selected.has(entry.fullName)).map((e) => e.fullName);
  const allPicked = visible.length > 0 && picked.length === visible.length;
  const selecting = touchSelect && (selectAsked || picked.length > 0);
  const exitSelection = () => {
    setSelected(new Set());
    setSelectAsked(false);
  };
  // An open menu holds its own, newer place on the back stack, so it closes first.
  useBackLayer(selecting, exitSelection);

  const selectScope = (next: LibraryScope) => {
    exitSelection();
    setFiltersOpen(false);
    setCollectionAction(null);
    // Its query is what makes the view; choosing a list leaves it.
    if (activeView) onQueryChange("");
    onScopeChange(next);
  };

  const openSmartCollection = useStableCallback((id: string) => {
    selectScope({ kind: "rules", id });
    // The row that offered it can leave the screen.
    sectionRef.current?.focus({ preventScroll: true });
  });

  /** What the delete confirmation is about. */
  const deletable = collection
    ? {
        name: collection.name,
        label: tr("library.collection.delete"),
        remove: starManager && (() => starManager.deleteStarCollection(collection.id)),
      }
    : smartCollection && {
        name: smartCollection.name,
        label: smartLabels.delete,
        remove: smart?.onDelete && (() => smart.onDelete?.(smartCollection.id)),
      };

  const selectView = (view: SavedLibraryView) => {
    exitSelection();
    setFiltersOpen(false);
    setCollectionAction(null);
    onScopeChange(ALL_SCOPE);
    onTagChange(null);
    onQueryChange(view.query);
  };

  const keepClear = useClearOfBatchBar({
    sectionRef,
    barRef: selectionRef,
    shown: picked.length > 0,
  });
  const toggleSelected = useStableCallback((fullName: string) => {
    const next = new Set(picked);
    if (!next.delete(fullName)) next.add(fullName);
    setSelected(next);
    const row = Array.from(listRef.current?.children ?? []).find(
      (el) => (el as HTMLElement).dataset.repo === fullName,
    );
    keepClear(row?.querySelector<HTMLElement>(".library-row-check input"));
    return next.size;
  });

  const keys = useMemo(() => visible.map((entry) => entry.fullName), [visible]);
  const { index, select, beginAction } = useKeyboardList({
    keys,
    listKey: pageKey,
    listRef,
    onMove: (next) => {
      ensureIndex(next);
      setAnnouncement(
        tr("explore.selectionStatus", { index: next + 1, total: visible.length, repo: keys[next] }),
      );
    },
    onKey: (key, ev) => {
      const { fullName, star } = visible[index];
      const target = ev.target as HTMLElement | null;
      if ((key === "Enter" || key === " ") && isInteractiveTarget(target)) return;
      if (key === "Escape") {
        if (picked.length === 0 && !selecting) return;
        ev.preventDefault();
        exitSelection();
        setAnnouncement(tr("library.select.count", { count: 0 }));
        return;
      }
      if (!/^([1-4lnvo ]|Enter)$/.test(key)) return;
      ev.preventDefault();
      const row = beginAction();
      if (key === "v" || key === " ") {
        setAnnouncement(tr("library.select.count", { count: toggleSelected(fullName) }));
      } else if (key === "o") {
        window.open(star.htmlUrl, "_blank", "noopener,noreferrer");
      } else if (key === "Enter") {
        onOpen(fullName);
      } else if (key === "n") {
        const field = row?.querySelector<HTMLElement>(".library-row-extra form input");
        if (field) field.focus();
        else row?.querySelector<HTMLElement>(".library-note-button")?.click();
      } else if (!starManager) {
        setAnnouncement(tr("library.readOnly"));
      } else if (key === "l") {
        const trigger = row?.querySelector<HTMLElement>(".library-lists-button");
        trigger?.focus({ preventScroll: true });
        flushSync(() => trigger?.click());
        // The first list, or the name field when there is none yet.
        row?.querySelector<HTMLElement>("[data-popover] input")?.focus();
      } else {
        const status = REPO_USAGE_STATUSES[Number(key) - 1];
        starManager.setRepoUsageStatus(fullName, status);
        setAnnouncement(
          tr("library.stage.changed", { repo: fullName, stage: tr(`library.stage.${status}`) }),
        );
      }
    },
  });
  // A new result list starts at its first row, also when the toolbar was used far down the old one.
  const shownKey = useRef(pageKey);
  useLayoutEffect(() => {
    if (shownKey.current === pageKey) return;
    shownKey.current = pageKey;
    const [section, bar] = [sectionRef.current, barRef.current];
    if (!section || !bar) return;
    // The bar leaves the top of the section only while it is pinned.
    const pinned = bar.getBoundingClientRect().top - section.getBoundingClientRect().top > 1;
    if (pinned) section.scrollIntoView({ block: "start", behavior: "instant" });
  }, [pageKey]);

  useBottomBarOffset(selectionRef, picked.length > 0);

  // New entries can push the current row past the mounted pages without any key press.
  useLayoutEffect(() => ensureIndex(index), [ensureIndex, index]);

  const smartIdsOf = (entry: LibraryEntry) =>
    (smart?.collections ?? [])
      .flatMap(({ id }) => (smart?.matches.get(id)?.has(entry) ? [id] : []))
      .join("\n");
  const segments = useRowWindow({
    keys,
    total: mounted,
    listRef,
    current: index,
    openSelector: OPEN_ROW,
  });

  const filtered = query.trim() !== "" || tag !== null;
  const clearFilters = () => {
    // The button goes away with the filters. The focus stays here and opens no phone keyboard.
    sectionRef.current?.focus({ preventScroll: true });
    onQueryChange("");
    onTagChange(null);
  };

  const tagInstantly = (repoKeys?: string[]) => {
    if (starManager) setNotice(describeAutoTag(tr, starManager.autoTagReposInstant(repoKeys)));
  };

  const tagWithAi = async () => {
    if (!starManager) return;
    setNotice("");
    try {
      setNotice(describeAiAutoTag(tr, await starManager.autoTagReposWithAi()));
    } catch {
      setNotice(tr("library.autotag.failed"));
    }
  };

  const railSmart = smart && {
    ...smart,
    onCreate:
      smart.onCreate &&
      (() => {
        setFiltersOpen(false);
        smart.onCreate?.();
      }),
  };
  const rail = (
    <SmartListRail
      footer={
        health.total > 0 && (
          <HealthSummary
            tr={tr}
            health={health}
            stale={counts.stale ?? 0}
            archived={counts.archived ?? 0}
            disabled={readOnly || tagging}
            onOrganize={() => tagInstantly()}
          />
        )
      }
      tr={tr}
      locale={locale}
      scope={scope}
      counts={counts}
      collections={collections}
      collectionCounts={collectionCounts}
      onSelect={selectScope}
      savedViews={{
        views: savedViews,
        counts: viewCounts,
        activeId: activeView?.id,
        suggestions,
        onSelect: selectView,
        onCreate: starManager?.createSavedLibraryView,
        onDelete: starManager?.deleteSavedLibraryView,
        onOpenKits:
          onOpenViewKits &&
          (() => {
            setFiltersOpen(false);
            onOpenViewKits();
          }),
      }}
      onCreate={
        starManager &&
        ((name) => {
          const id = starManager.createStarCollection(name);
          if (id) selectScope({ kind: "collection", id });
          return id !== null;
        })
      }
      onSyncGithubLists={onSyncGithubLists}
      listsSyncEnabled={listsSyncEnabled}
      syncingGithubLists={syncingGithubLists}
      smart={railSmart}
    />
  );

  const activeFilters = queryChips(query).length + (tag !== null ? 1 : 0);
  const listChosen = scope.kind !== ALL_SCOPE.kind || scope.id !== ALL_SCOPE.id;

  return (
    <div className="grid gap-y-1.5 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-x-5 xl:grid-cols-[212px_minmax(0,1fr)] xl:gap-x-7 min-[1680px]:grid-cols-[200px_minmax(0,1fr)]">
      {!phone && rail}

      <section
        ref={sectionRef}
        tabIndex={-1}
        className="library-section min-w-0 lg:-mt-1.5"
        data-filtered={filtered}
        aria-label={title}
      >
        <div ref={barRef} className="library-bar" data-testid="library-bar">
          <div className="library-bar-heading" data-chips={phone && filtered && !selecting}>
            {/* Sits in the checkbox column of the rows, so the title lines up with their names. */}
            <span
              className="library-bar-check mr-1 inline-flex w-9 shrink-0 pl-4"
              hidden={touchSelect && !selecting}
            >
              <input
                type="checkbox"
                checked={allPicked}
                disabled={visible.length === 0}
                ref={(input) => {
                  if (input) input.indeterminate = picked.length > 0 && !allPicked;
                }}
                onChange={() =>
                  setSelected(new Set(allPicked ? [] : visible.map((entry) => entry.fullName)))
                }
                aria-label={tr("library.select.all")}
                title={tr("library.select.all")}
                className="library-checkbox"
              />
            </span>
            <h2 className="heading-section m-0 truncate">{title}</h2>
            {phone && filtered && !selecting && (
              <>
              <div className="library-scroll-x library-bar-chips" data-testid="library-filters">
                <QueryChips tr={tr} query={query} onChange={onQueryChange} />
                {tag !== null && (
                  <TagFilter
                    ariaLabel={tr("library.tags.filterAria")}
                    allLabel={tr("library.tags.all")}
                    tags={tags.filter((item) => item.tag === tag)}
                    active={tag}
                    onChange={onTagChange}
                  />
                )}
              </div>
              <ClearFiltersButton label={CLEAR_FILTERS_LABEL[locale]} onClear={clearFilters} />
              </>
            )}
            <span
              data-testid="library-visible-count"
              aria-live="polite"
              title={tr("library.count", { count: visible.length })}
              className="shrink-0 text-[12px] tabular text-[var(--ink-muted)]"
            >
              {/* The number alone on narrow windows, so the tools stay on the title's line. */}
              <span className="min-[1120px]:hidden">{visible.length}</span>
              <span className="hidden min-[1120px]:inline">
                {tr("library.count", { count: visible.length })}
              </span>
            </span>
            {activeView && updateView && (
              <button
                type="button"
                aria-label={tr("library.savedViews.rename")}
                title={tr("library.savedViews.rename")}
                onClick={() => setRenamingView(activeView.id)}
                className="btn-ghost library-tool library-tool-sm w-7 shrink-0"
                style={{ padding: 0 }}
              >
                <PencilSimple size={13} weight="regular" />
              </button>
            )}
            {collection && (
              <span className="inline-flex shrink-0">
                {(["rename", "delete"] as const).map((action) => {
                  const Icon = action === "rename" ? PencilSimple : Trash;
                  const label = tr(`library.collection.${action}`);
                  return (
                    <button
                      key={action}
                      type="button"
                      disabled={readOnly}
                      aria-label={label}
                      title={readOnlyTitle ?? label}
                      onClick={() => setCollectionAction(action)}
                      className="btn-ghost library-tool library-tool-sm w-7"
                      style={{ padding: 0 }}
                    >
                      <Icon size={13} weight="regular" />
                    </button>
                  );
                })}
              </span>
            )}
            {smartCollection && smart?.onEdit && smart.onDelete && (
              <span className="inline-flex shrink-0">
                <button
                  type="button"
                  data-testid="smart-collection-edit"
                  aria-haspopup="dialog"
                  aria-label={smartLabels.edit}
                  title={smartLabels.edit}
                  onClick={() => smart.onEdit?.(smartCollection.id)}
                  className="btn-ghost library-tool library-tool-sm w-7"
                  style={{ padding: 0 }}
                >
                  <PencilSimple size={13} weight="regular" />
                </button>
                <button
                  type="button"
                  data-testid="smart-collection-delete"
                  aria-label={smartLabels.delete}
                  title={smartLabels.delete}
                  onClick={() => setCollectionAction("delete")}
                  className="btn-ghost library-tool library-tool-sm w-7"
                  style={{ padding: 0 }}
                >
                  <Trash size={13} weight="regular" />
                </button>
              </span>
            )}
          </div>

          <div className="library-bar-tools">
            {phone && !selecting && (
              <button
                type="button"
                data-testid="library-filter-button"
                aria-haspopup="dialog"
                aria-label={
                  activeFilters > 0 ? copy.filtersActive(activeFilters) : copy.filters
                }
                data-active={activeFilters > 0 || listChosen}
                onClick={() => setFiltersOpen(true)}
                className="btn-secondary library-tool library-filter-button"
                style={TOOL_BUTTON}
              >
                <FadersHorizontal size={16} weight="regular" aria-hidden="true" />
              </button>
            )}
            {touchSelect && (
              <button
                type="button"
                data-testid="library-select-mode"
                aria-pressed={selecting}
                disabled={!selecting && visible.length === 0}
                onClick={() => (selecting ? exitSelection() : setSelectAsked(true))}
                className="btn-ghost library-tool library-select-mode"
                style={TOOL_BUTTON}
              >
                {selecting ? copy.done : copy.select}
              </button>
            )}
            {phone && selecting ? null : tagging && starManager ? (
              <span className="library-bar-progress inline-flex min-w-0 items-center gap-2 text-[12.5px] tabular text-[var(--ink-secondary)]">
                <span role="status" className="truncate">
                  {tr("library.autotag.running", {
                    completed: starManager.autoTagProgress.completed,
                    total: starManager.autoTagProgress.total,
                  })}
                </span>
                <button
                  type="button"
                  autoFocus
                  onClick={starManager.cancelAutoTag}
                  className="btn-secondary library-tool shrink-0"
                  style={TOOL_BUTTON}
                >
                  {tr("library.cancel")}
                </button>
              </span>
            ) : (
              <Popover
                label={tr("library.organize.menu")}
                width={264}
                trigger={
                  <>
                    <Tag size={14} weight="regular" />
                    <span className="max-sm:hidden">{tr("library.organize.menu")}</span>
                    <CaretDown size={10} weight="bold" className="max-sm:hidden" />
                  </>
                }
                triggerProps={{
                  className: "btn-secondary library-tool",
                  style: TOOL_BUTTON,
                  disabled: readOnly,
                  title: readOnlyTitle ?? tr("library.organize.menu"),
                  "data-testid": "library-organize",
                }}
              >
                {(close) => {
                  const item = (
                    id: string,
                    Icon: PhosphorIcon,
                    label: string,
                    run: () => void,
                    extra: { title?: string; disabled?: boolean; dialog?: boolean } = {},
                  ) => (
                    <button
                      type="button"
                      data-testid={id}
                      title={extra.title}
                      disabled={extra.disabled}
                      aria-haspopup={extra.dialog ? "dialog" : undefined}
                      onClick={() => {
                        // The menu button gets the focus first; a dialog returns it there.
                        close();
                        run();
                      }}
                      className={MENU_ITEM_CLASS}
                    >
                      <Icon size={14} weight="regular" className="shrink-0 text-[var(--ink-muted)]" />
                      {label}
                    </button>
                  );
                  const empty = entries.length === 0;
                  return (
                    <>
                      <div role="group" aria-label={TAGS_GROUP_LABEL[locale]} className="library-menu-group">
                        <p aria-hidden="true" className="library-menu-heading">
                          {TAGS_GROUP_LABEL[locale]}
                        </p>
                        {item("library-autotag-instant", Tag, tr("library.autotag.instant"), tagInstantly, {
                          title: tr("library.autotag.instantTitle"),
                          disabled: empty,
                        })}
                        {item("library-autotag-ai", Robot, tr("library.autotag.ai"), () => void tagWithAi(), {
                          disabled: empty,
                        })}
                        {item(
                          "library-organize-tags",
                          SlidersHorizontal,
                          ORGANIZE_TAGS_LABEL[locale],
                          onOrganizeTags,
                          { disabled: empty, dialog: true },
                        )}
                      </div>
                      <div role="group" aria-label={CARE_GROUP_LABEL[locale]} className="library-menu-group">
                        <p aria-hidden="true" className="library-menu-heading">
                          {CARE_GROUP_LABEL[locale]}
                        </p>
                        {item("library-curation", ListChecks, CURATION_TITLE[locale], onOpenRules, {
                          dialog: true,
                        })}
                        {item("library-cleanup", Broom, CLEANUP_TITLE[locale], onOpenCleanup, {
                          dialog: true,
                        })}
                      </div>
                    </>
                  );
                }}
              </Popover>
            )}
            <span aria-hidden="true" className="library-bar-rule" />
            <span hidden={phone && selecting} className="library-sort" data-active={sort !== DEFAULT_SORT}>
              <ArrowsDownUp size={14} weight="regular" aria-hidden="true" />
              <SelectField
                value={sort}
                onChange={(event) => onSortChange(event.target.value as LibrarySortKey)}
                data-testid="library-sort"
                aria-label={tr("library.sort.label")}
                title={`${tr("library.sort.label")}: ${tr(`library.sort.${sort}`)}`}
                wrapperClassName="shrink-0"
                className="h-[30px] w-auto py-0 text-[12.5px]"
              >
                {LIBRARY_SORT_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {tr(`library.sort.${key}`)}
                  </option>
                ))}
              </SelectField>
            </span>
            {!phone && density && onDensityChange && (
              <span className="library-density">
                <ListDensityToggle
                  iconOnly
                  value={density}
                  onChange={onDensityChange}
                  locale={locale}
                />
              </span>
            )}
          </div>
        </div>

        {activeView && updateView && renamingView === activeView.id && (
          <div className="mb-3 max-w-[340px]">
            <CollectionNameForm
              key={activeView.id}
              tr={tr}
              label={tr("library.savedViews.rename")}
              submitLabel={tr("library.collection.save")}
              placeholder={tr("library.savedViews.name")}
              initial={activeView.name}
              autoFocus
              onSubmit={(name) => {
                if (!updateView(activeView.id, { name }).updated) {
                  return tr("library.savedViews.nameInvalid");
                }
                setRenamingView(null);
                return true;
              }}
              onCancel={() => setRenamingView(null)}
            />
          </div>
        )}
        {collection && starManager && collectionAction === "rename" && (
          <div className="mb-3 max-w-[340px]">
            <CollectionNameForm
              key={collection.id}
              tr={tr}
              label={tr("library.collection.rename")}
              submitLabel={tr("library.collection.save")}
              initial={collection.name}
              autoFocus
              onSubmit={(name) => {
                // The store reports an unchanged name like a rejected one.
                const ok =
                  name.trim() === collection.name ||
                  starManager.renameStarCollection(collection.id, name);
                if (ok) setCollectionAction(null);
                return ok;
              }}
              onCancel={() => setCollectionAction(null)}
            />
          </div>
        )}
        {deletable?.remove && collectionAction === "delete" && (
          <div
            role="alertdialog"
            aria-label={deletable.label}
            className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius-sm)] bg-[var(--status-danger-soft)] px-3 py-2 text-[12.5px]"
          >
            <span className="min-w-0 flex-1">
              {tr("library.collection.deleteConfirm", { name: deletable.name })}
            </span>
            <button
              type="button"
              autoFocus
              onClick={() => setCollectionAction(null)}
              className="btn-ghost library-tool"
              style={TOOL_BUTTON}
            >
              {tr("library.cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                deletable.remove?.();
                selectScope(ALL_SCOPE);
                // This button goes away with the collection.
                sectionRef.current?.focus({ preventScroll: true });
              }}
              className="btn-secondary library-tool"
              style={{ ...TOOL_BUTTON, color: "var(--status-danger)" }}
            >
              {deletable.label}
            </button>
          </div>
        )}
        {smartCollection && (
          <p
            data-testid="smart-collection-summary"
            className="m-0 mb-2 break-words text-[12.5px] leading-[1.5] text-[var(--ink-secondary)]"
          >
            {describeSmartCollectionRules(smartCollection.rules, locale).join(" · ")}
          </p>
        )}

        {listsStatus && (
          <p
            role="status"
            aria-live="polite"
            className="m-0 mb-3 text-[12.5px]"
            style={{ color: "var(--ink-secondary)" }}
            data-testid="library-lists-status"
          >
            {listsStatus}
          </p>
        )}

        <p aria-live="polite" className="sr-only" data-testid="library-keyboard-status">
          {announcement}
        </p>
        <div role="status" data-testid="library-notice">
          {notice && (
            <p className="m-0 mb-3 flex items-center justify-between gap-3 rounded-[var(--radius-sm)] bg-[var(--surface-active)] px-3 py-1.5 text-[12.5px] text-[var(--ink)]">
              {notice}
              <button
                type="button"
                onClick={() => setNotice("")}
                aria-label={tr("app.dismissNotification")}
                className="btn-ghost library-tool library-tool-xs w-6 shrink-0"
                style={{ padding: 0 }}
              >
                <X size={11} weight="bold" />
              </button>
            </p>
          )}
        </div>

        {!phone && entries.length > 0 && (
          <FilterBar
            tr={tr}
            query={query}
            onQueryChange={onQueryChange}
            tagsLabel={tr("library.tags.filterAria")}
            tags={tags}
            tag={tag}
            onTagChange={onTagChange}
          >
            {filtered && (
              <ClearFiltersButton label={CLEAR_FILTERS_LABEL[locale]} onClear={clearFilters} />
            )}
          </FilterBar>
        )}

        {visible.length === 0 ? (
          entries.length === 0 ? (
            <LibraryEmpty
              title={tr("library.saved.emptyTitle")}
              body={tr("library.saved.emptyBody")}
              mark="constellation"
              action={
                onImport && (
                  <button
                    type="button"
                    data-testid="library-empty-import"
                    aria-haspopup="dialog"
                    onClick={onImport}
                    className="btn-secondary library-tool"
                    style={TOOL_BUTTON}
                  >
                    <UploadSimple size={14} weight="regular" aria-hidden="true" />
                    {tr("library.import.title")}
                  </button>
                )
              }
            />
          ) : filtered ? (
            <LibraryEmpty
              title={tr("library.saved.emptyQueryTitle")}
              body={tr("library.saved.emptyQueryBody")}
              mark="telescope"
              action={
                <button
                  type="button"
                  data-testid="library-empty-clear"
                  onClick={clearFilters}
                  className="btn-secondary library-tool"
                  style={TOOL_BUTTON}
                >
                  {CLEAR_FILTERS_LABEL[locale]}
                </button>
              }
            />
          ) : (
            <LibraryEmpty
              title={tr("library.list.emptyTitle")}
              body={smartCollection ? smartLabels.emptyBody : tr("library.list.emptyBody")}
              mark={smartCollection ? "signal" : "archive"}
            />
          )
        ) : (
          <>
            <div
              className="card-surface library-list"
              data-selecting={picked.length > 0}
              data-select-mode={touchSelect ? (selecting ? "on" : "off") : undefined}
              data-density={density}
            >
              <ul
                ref={listRef}
                tabIndex={-1}
                aria-label={title}
                className="m-0 list-none p-0"
              >
                {segments.flatMap((segment) =>
                  segment.kind === "gap" ? (
                    <RowGap key={`gap-${segment.start}`} height={segment.height} />
                  ) : (
                    visible.slice(segment.start, segment.end).map((entry, offset) => {
                      const { fullName } = entry;
                      const key = repoKey(fullName);
                      const i = segment.start + offset;
                      return (
                        <LibraryRow
                          key={key}
                          tr={tr}
                          locale={locale}
                          entry={entry}
                          health={healthByRepo.get(key)}
                          repo={slice.repos[fullName]}
                          collections={collections}
                          collection={collection}
                          starManager={starManager}
                          syncStatus={starSyncStatus?.[fullName]}
                          selected={selected.has(fullName)}
                          selecting={selecting}
                          phone={phone}
                          current={i === index}
                          position={i + 1}
                          listSize={visible.length}
                          smartCollections={smart?.collections}
                          smartIds={smartIdsOf(entry)}
                          smartTitle={smartLabels.title}
                          onActivate={select}
                          onToggleSelected={toggleSelected}
                          onOpen={onOpen}
                          onRetryStarSync={onRetryStarSync}
                          onKeep={onKeepStarredRepo}
                          onUpdateNote={onUpdateNote}
                          onRemove={onRemove}
                          onUnstarFromGithub={onUnstarFromGithub}
                          onOpenSmart={openSmartCollection}
                        />
                      );
                    })
                  ),
                )}
              </ul>
            </div>
            {visible.length > mounted && (
              <div ref={endRef} className="mt-3 text-center">
                <button
                  type="button"
                  onClick={showMore}
                  className="btn-secondary library-tool"
                  style={TOOL_BUTTON}
                >
                  {tr("library.showMore", { count: Math.min(PAGE_SIZE, visible.length - mounted) })}
                </button>
              </div>
            )}
          </>
        )}

        {picked.length > 0 && (
          <div
            ref={selectionRef}
            role="toolbar"
            aria-label={tr("library.select.count", { count: picked.length })}
            className="library-batch-bar sticky bottom-4 z-10 mx-auto mt-4 flex w-fit max-w-full flex-wrap items-center gap-1 rounded-[var(--radius-md)] bg-[var(--surface-elevated)] px-3 py-1.5 shadow-[var(--shadow-toast)]"
          >
            <span className="mr-1 text-[12.5px] font-medium tabular">
              {tr("library.select.count", { count: picked.length })}
            </span>
            <CollectionMenu
              tr={tr}
              label={tr("library.select.addToList")}
              text={tr("library.select.addToList")}
              collections={collections}
              disabled={readOnly}
              placement="top"
              onPick={(id) => starManager?.bulkAssignStarCollection(id, picked, "add")}
              onCreate={(name) =>
                Boolean(starManager?.createStarCollection(name, { repoFullNames: picked }))
              }
            />
            {collection && (
              <button
                type="button"
                disabled={readOnly}
                title={readOnlyTitle}
                aria-label={tr("library.select.removeFromList")}
                onClick={() => starManager?.bulkAssignStarCollection(collection.id, picked, "remove")}
                className="btn-ghost library-tool library-tool-sm"
                style={SMALL_TOOL}
              >
                <FolderSimpleMinus size={14} weight="regular" aria-hidden="true" />
                {tr("library.select.removeFromList")}
              </button>
            )}
            <SelectField
              value=""
              disabled={readOnly}
              title={readOnlyTitle}
              aria-label={tr("library.select.stage")}
              onChange={(event) => {
                const status = event.target.value;
                if (!isRepoUsageStatus(status)) return;
                for (const repo of picked) starManager?.setRepoUsageStatus(repo, status);
              }}
              wrapperClassName="shrink-0"
              className="h-7 w-auto border-transparent bg-transparent py-0 pl-2 text-[12px] disabled:opacity-50"
            >
              <option value="" disabled>
                {tr("library.select.stage")}
              </option>
              {REPO_USAGE_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {tr(`library.stage.${status}`)}
                </option>
              ))}
            </SelectField>
            <button
              type="button"
              disabled={readOnly || tagging}
              title={readOnlyTitle ?? tr("library.autotag.instant")}
              aria-label={tr("library.autotag.instant")}
              onClick={() => tagInstantly(picked)}
              className="btn-ghost library-tool library-tool-sm"
              style={SMALL_TOOL}
            >
              <Tag size={14} weight="regular" aria-hidden="true" />
              {tr("library.autotag.instant")}
            </button>
            <button
              type="button"
              onClick={exitSelection}
              aria-label={tr("library.select.clear")}
              title={tr("library.select.clear")}
              className="btn-ghost library-tool library-tool-sm library-batch-clear w-7"
              style={{ padding: 0 }}
            >
              <X size={12} weight="bold" />
            </button>
          </div>
        )}
      </section>

      {phone && filtersOpen && (
        <LibrarySheet
          tr={tr}
          title={copy.filters}
          testId="library-filter-sheet"
          onClose={() => setFiltersOpen(false)}
          footer={
            <>
              {filtered && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    onQueryChange("");
                    onTagChange(null);
                  }}
                >
                  {CLEAR_FILTERS_LABEL[locale]}
                </button>
              )}
              <button
                type="button"
                className="btn-primary library-sheet-apply"
                onClick={() => setFiltersOpen(false)}
              >
                {copy.show(visible.length)}
              </button>
            </>
          }
        >
          {tags.length > 0 && (
            <section className="library-sheet-section library-sheet-tags">
              <TagFilter
                ariaLabel={tr("library.tags.filterAria")}
                allLabel={tr("library.tags.all")}
                tags={tags}
                active={tag}
                onChange={onTagChange}
              />
            </section>
          )}
          <section className="library-sheet-section">{rail}</section>
          {onSyncGithubLists && !listsSyncEnabled && (
            <p className="m-0 text-[12px] text-[var(--ink-muted)]">
              {`${tr("settings.github.listsSyncLabel")} · ${tr("settings.desktop.shortcutOff")}`}
            </p>
          )}
          {sheetExtra && <section className="library-sheet-section">{sheetExtra}</section>}
          {density && onDensityChange && (
            <section className="library-sheet-section library-density">
              <ListDensityToggle value={density} onChange={onDensityChange} locale={locale} />
            </section>
          )}
        </LibrarySheet>
      )}
    </div>
  );
}
