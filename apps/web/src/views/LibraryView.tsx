import { memo, Suspense, useCallback, useDeferredValue, useMemo, useRef, useState } from "react";
import {
  BookmarkSimple,
  Broadcast,
  ChartLineUp,
  Plus,
  SquaresFour,
  Stack,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import {
  MAX_SAVED_VIEWS,
  searchLibraryItems,
  type Decision,
  type Repo,
  type SupportedLocale,
  type TriageBrief,
} from "@asterism/core";
import type { ListDensity } from "../components/ListDensityToggle";
import { TabList, tabPanelProps } from "../components/TabList";
import { useSmartCollections } from "../hooks/useSmartCollections";
import { useStableCallback } from "../hooks/useStableCallback";
import { createTranslator } from "../i18n";
import { QUICK_CAPTURE_LABEL } from "../lib/curationLabels";
import { lazyView } from "../lib/lazyView";
import { useProgressiveWindow, WINDOW_PAGE_SIZE } from "../lib/useProgressiveWindow";
import type { StarSyncResult, StarSyncStatus } from "../store/githubStarSync";
import type { CurationRun } from "../store/curationBatch";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import { ClusterView } from "./library/ClusterView";
import { ExportStudioMenu } from "./library/ExportStudioMenu";
import { ImportStarsDialog } from "./library/ImportStarsDialog";
import { LanguageSpectrumBar, MIN_SPECTRUM_REPOS } from "./library/LanguageSpectrumBar";
import { LibrarySearchBar } from "./library/LibrarySearchBar";
import {
  aggregateStarredBy,
  ALL_SCOPE,
  collectTagCounts,
  entriesInScope,
  searchEntries,
  toLibraryEntries,
  toSkippedEntries,
  withTag,
  type LibraryEntry,
  type LibraryScope,
  type LibrarySlice,
  type LibraryStarSource,
  type StarManagerActions,
} from "./library/model";
import { CLEANUP_TITLE, CURATION_TITLE } from "./library/organizeLabels";
import { ReleaseRadarPanel, type ScanReport } from "./library/ReleaseRadarPanel";
import { reuseEntries } from "./library/reuseEntries";
import { canSaveQuery, NO_VIEWS } from "./library/savedViews";
import {
  restoreLibrarySession,
  saveLibrarySession,
  type LibrarySessionIdentity,
  type LibrarySessionSnapshot,
} from "./library/librarySession";
import { SkippedPanel } from "./library/SkippedPanel";
import {
  matchSmartCollections,
  SMART_COLLECTION_LABELS,
  type SmartCollectionPanel,
} from "./library/smartCollections";
import type { LibrarySortKey } from "./library/sortStats";
import { StarsPanel as StarsPanelImpl } from "./library/StarsPanel";
import { PHONE_QUERY, useMediaQuery } from "./library/useMediaQuery";
import { listShortcutKey, useWindowKeydown } from "./library/useKeyboardList";
import "./library/library.css";
import "./library/library-mobile.css";

/** Memoized, so typing re-renders the search field and not the rows. */
const StarsPanel = memo(StarsPanelImpl);

const initialLibrarySession = (): LibrarySessionSnapshot => ({
  subTab: "saved",
  scope: ALL_SCOPE,
  queryInput: "",
  tag: null,
  skippedTag: null,
  sort: "recent",
});

const CurationRulesDialog = lazyView(() =>
  import("./library/CurationRulesDialog").then((m) => m.CurationRulesDialog),
);

const CleanupStudioDialog = lazyView(() =>
  import("./library/CleanupStudioDialog").then((m) => m.CleanupStudioDialog),
);

const BookmarkImportHost = lazyView(() =>
  import("./library/BookmarkImportHost").then((m) => m.BookmarkImportHost),
);

const StackManifestHost = lazyView(() =>
  import("./library/StackManifestHost").then((m) => m.StackManifestHost),
);

const SavedViewKitHost = lazyView(() =>
  import("./library/SavedViewKitHost").then((m) => m.SavedViewKitHost),
);

const AwesomeListImportHost = lazyView(() =>
  import("./library/AwesomeListImportHost").then((m) => m.AwesomeListImportHost),
);

const StarListsImportHost = lazyView(() =>
  import("./library/StarListsImportHost").then((m) => m.StarListsImportHost),
);

const TagTaxonomyHost = lazyView(() =>
  import("./library/TagTaxonomyHost").then((m) => m.TagTaxonomyHost),
);

const LibraryGrowthHost = lazyView(() =>
  import("./library/LibraryGrowthHost").then((m) => m.LibraryGrowthHost),
);

const SmartCollectionDialog = lazyView(() =>
  import("./library/SmartCollectionDialog").then((m) => m.SmartCollectionDialog),
);

const MATCH_STACK_LABEL: Record<SupportedLocale, string> = {
  en: "Match stack",
  "zh-TW": "比對專案技術棧",
  "zh-CN": "比对项目技术栈",
  ja: "技術スタックを照合",
  ko: "기술 스택 비교",
};

const GROWTH_LABEL: Record<SupportedLocale, string> = {
  en: "Library growth",
  "zh-TW": "清單成長",
  "zh-CN": "清单成长",
  ja: "マイリストの成長",
  ko: "내 목록의 성장",
};
const GROWTH_PANEL_ID = "library-growth-panel";
/** Their heights are in library.css, where touch screens get larger ones. */
const TOOL_STYLE = { paddingInline: 10, fontSize: 12.5 } as const;
const TAB_TOOL_STYLE = { paddingInline: 8, fontSize: 12.5, outlineOffset: -2 } as const;

type LibrarySubTab = "saved" | "releases" | "clusters" | "skipped";

const TABS = [
  { id: "saved", icon: BookmarkSimple },
  { id: "releases", icon: Broadcast },
  { id: "clusters", icon: SquaresFour },
  { id: "skipped", icon: Trash },
] as const satisfies ReadonlyArray<{ id: LibrarySubTab; icon: unknown }>;

export type { LibrarySlice, StarManagerActions } from "./library/model";

export interface LibraryViewProps {
  /** Row spacing of the list; shared with Explore. */
  density?: ListDensity;
  onDensityChange?: (density: ListDensity) => void;
  /** Opens Quick Capture; shown on phones, where the rail with its + button is hidden. */
  onQuickCapture?: () => void;
  /**
   * The store fields this view reads. Passing a slice instead of the whole state keeps
   * the memoized view stable while unrelated store writes (toasts, sync progress) happen.
   */
  slice: LibrarySlice;
  locale: SupportedLocale;
  activeSummaries: Record<string, string>;
  activeBriefs: Record<string, TriageBrief>;
  onUndoDecision: (repo: string) => void;
  onUpdateNote: (repo: string, note: string, tags: string[]) => void;
  onOpenDrawer: (repoFullName: string, starredBy: LibraryStarSource[]) => void;
  /**
   * Write actions; without them the view is read-only. Pass a memoized object, since a new
   * identity re-renders the view.
   */
  starManager?: StarManagerActions;
  /** GitHub star sync state, keyed by the repository full name. */
  starSyncStatus?: Record<string, StarSyncStatus>;
  onRetryStarSync?: (fullName: string) => void;
  /** Saves a repository that is only starred on GitHub; receives its full name. */
  onKeepStarredRepo?: (repoKey: string) => void;
  /** Replaces the drawer when a repository with known metadata is opened. */
  onOpenRepo?: (repo: Repo) => void;
  /** Runs the two-way sync with the native GitHub Star Lists. */
  onSyncGithubLists?: () => void;
  /** True while the Star Lists sync is running. */
  syncingGithubLists?: boolean;
  /** The result of the last Star Lists sync, rendered as a status line. */
  listsStatus?: string;
  /** Removes the GitHub star of one repository. A returned result tells whether it worked. */
  onUnstarFromGithub?: (fullName: string) => void | Promise<StarSyncResult>;
  /** Opens the Collection Pack studio for these repositories. */
  onOpenPack?: (fullNames: string[]) => void;
  /** Shows a toast. */
  onNotify?: (text: string) => void;
}

function LibraryViewInner({
  density,
  onDensityChange,
  onQuickCapture,
  slice,
  locale,
  activeSummaries,
  activeBriefs,
  onUndoDecision,
  onUpdateNote,
  onOpenDrawer,
  starManager,
  starSyncStatus,
  onRetryStarSync,
  onKeepStarredRepo,
  onOpenRepo,
  onSyncGithubLists,
  syncingGithubLists,
  listsStatus,
  onUnstarFromGithub,
  onOpenPack,
  onNotify,
}: LibraryViewProps) {
  const tr = useMemo(() => createTranslator(locale), [locale]);
  const { decisions, events, repos, summaries, briefs, me } = slice;
  const { decisionAnnotations, starCollections, repoUsageStatus, releaseRadar } = slice;
  const savedViews = slice.savedViews ?? NO_VIEWS;
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const phone = useMediaQuery(PHONE_QUERY);
  const listRef = useRef<HTMLUListElement>(null);
  const sessionIdentity: LibrarySessionIdentity | null = (() => {
    const config = slice.getConfig?.();
    return config?.mode === "demo" || config?.mode === "live"
      ? { me, mode: config.mode }
      : null;
  })();
  const sessionKey = sessionIdentity
    ? `${sessionIdentity.mode}\u0000${sessionIdentity.me.trim().toLocaleLowerCase("en-US")}`
    : "unknown";
  const [storedSession, setStoredSession] = useState(() => ({
    identity: sessionKey,
    snapshot: restoreLibrarySession(sessionIdentity) ?? initialLibrarySession(),
  }));
  // React may render this view with a new account or mode before it commits. Replace the
  // whole filter snapshot during render so the previous identity is never shown for a frame.
  let activeSession = storedSession;
  if (storedSession.identity !== sessionKey) {
    activeSession = {
      identity: sessionKey,
      snapshot: restoreLibrarySession(sessionIdentity) ?? initialLibrarySession(),
    };
    setStoredSession(activeSession);
  }
  const sessionRef = useRef(activeSession);
  sessionRef.current = activeSession;
  const updateSession = (patch: Partial<LibrarySessionSnapshot>) => {
    const next = { ...sessionRef.current.snapshot, ...patch };
    const nextSession = { identity: sessionKey, snapshot: next };
    sessionRef.current = nextSession;
    setStoredSession(nextSession);
    saveLibrarySession(sessionIdentity, next);
  };
  const { subTab, scope: scopeChoice, queryInput, tag: tagChoice, skippedTag: skippedTagChoice, sort } =
    activeSession.snapshot;
  const setSubTab = (value: LibrarySubTab) => updateSession({ subTab: value });
  const setScope = (value: LibraryScope) => updateSession({ scope: value });
  const setQuery = (value: string) => updateSession({ queryInput: value });
  const setTag = (value: string | null) => updateSession({ tag: value });
  const setSkippedTag = (value: string | null) => updateSession({ skippedTag: value });
  const setSort = (value: LibrarySortKey) => updateSession({ sort: value });
  // Typing stays responsive while a large library is filtered.
  const query = useDeferredValue(queryInput);
  const [importing, setImporting] = useState(false);
  const [importingBookmarks, setImportingBookmarks] = useState(false);
  const [importingAwesomeList, setImportingAwesomeList] = useState(false);
  const [importingStarLists, setImportingStarLists] = useState(false);
  const [curating, setCurating] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [matchingStack, setMatchingStack] = useState(false);
  const [pickingKits, setPickingKits] = useState(false);
  const [organizingTags, setOrganizingTags] = useState(false);
  const [showingGrowth, setShowingGrowth] = useState(false);
  const smart = useSmartCollections();
  /** The Smart Collection in the builder: its id, or "new". */
  const [buildingSmart, setBuildingSmart] = useState<string | null>(null);
  /** The last Apply; kept here, so Undo is still there when the dialog reopens. */
  const [curationRun, setCurationRun] = useState<CurationRun | null>(null);
  const [scanReport, setScanReport] = useState<ScanReport>(null);

  const lastEntries = useRef<readonly LibraryEntry[]>([]);
  const entries = useMemo(() => {
    const items = buildUnifiedStarLibrary({
      decisions,
      events,
      repos,
      decisionAnnotations,
      starCollections,
      repoUsageStatus,
      config: { me },
    });
    const sources = { summaries: activeSummaries, briefs: activeBriefs, repos };
    lastEntries.current = reuseEntries(lastEntries.current, toLibraryEntries(items, sources));
    return lastEntries.current;
  }, [
    activeBriefs,
    activeSummaries,
    decisionAnnotations,
    decisions,
    events,
    me,
    repoUsageStatus,
    repos,
    starCollections,
  ]);
  const skipped = useMemo(
    () =>
      toSkippedEntries(
        Object.values(decisions)
          .filter((decision) => decision.decision === "skip")
          .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt)),
        repos,
        { summaries: activeSummaries, briefs: activeBriefs },
      ),
    [activeBriefs, activeSummaries, decisions, repos],
  );

  /** Library names use the catalog's casing; the store looks decisions up by their own. */
  const keptByKey = useMemo(() => {
    const result = new Map<string, Decision>();
    for (const decision of Object.values(decisions)) {
      if (decision.decision === "keep") result.set(repoKey(decision.repo), decision);
    }
    return result;
  }, [decisions]);
  const decisionRepo = useCallback(
    (fullName: string) => keptByKey.get(repoKey(fullName))?.repo ?? fullName,
    [keptByKey],
  );

  // A list or tag that disappeared falls back to showing everything.
  const known = scopeChoice.kind === "rules" ? smart.collections : starCollections;
  const scope =
    scopeChoice.kind === "smart" || known?.some((c) => c.id === scopeChoice.id)
      ? scopeChoice
      : ALL_SCOPE;
  const smartMatches = useMemo(
    () => matchSmartCollections(smart.collections, entries),
    [entries, smart.collections],
  );
  /** The library, or what the rules of the open Smart Collection leave of it. */
  const candidates = useMemo(() => {
    const matches = scope.kind === "rules" ? smartMatches.get(scope.id) : undefined;
    return matches ? entries.filter((entry) => matches.has(entry)) : entries;
  }, [entries, scope, smartMatches]);
  // One step per memo: typing only repeats the search, not the list and the tag before it.
  const inScope = useMemo(() => entriesInScope(candidates, scope), [candidates, scope]);
  const tags = useMemo(() => collectTagCounts(inScope.map((entry) => entry.tags)), [inScope]);
  const tag = tags.some((item) => item.tag === tagChoice) ? tagChoice : null;
  const skippedTags = useMemo(() => collectTagCounts(skipped.map((entry) => entry.tags)), [skipped]);
  const skippedTag = skippedTags.some((item) => item.tag === skippedTagChoice)
    ? skippedTagChoice
    : null;

  const tagged = useMemo(() => withTag(inScope, tag), [inScope, tag]);
  const visible = useMemo(
    () => searchEntries(tagged, { query, sort }, repos),
    [query, repos, sort, tagged],
  );
  const visibleSkipped = useMemo(
    () =>
      searchLibraryItems(
        skipped.filter((entry) => !skippedTag || entry.tags?.includes(skippedTag)),
        query,
      ).map((result) => result.item),
    [query, skipped, skippedTag],
  );
  /** Search matches in the whole library, for the tabs that have no lists of their own. */
  const needsMatching = subTab === "releases" || subTab === "clusters";
  const matching = useMemo(
    () =>
      needsMatching && query.trim()
        ? new Set(searchLibraryItems(entries, query).map((result) => result.item.fullName))
        : null,
    [entries, needsMatching, query],
  );
  const releases = useMemo(() => {
    const items = releaseRadar?.items ?? [];
    if (!matching) return items;
    const keys = new Set(Array.from(matching, repoKey));
    return items.filter((item) => keys.has(repoKey(item.fullName)));
  }, [matching, releaseRadar]);

  const starredByByRepo = useMemo(() => aggregateStarredBy(events), [events]);
  const openRepo = useStableCallback((fullName: string) => {
    const repo = repos[fullName];
    if (onOpenRepo && repo) onOpenRepo(repo);
    else onOpenDrawer(fullName, starredByByRepo[fullName] ?? []);
  });
  const updateNote = useStableCallback((fullName: string, note: string, nextTags: string[]) =>
    onUpdateNote(decisionRepo(fullName), note, nextTags),
  );
  const removeRepo = useStableCallback((fullName: string) => onUndoDecision(decisionRepo(fullName)));

  const skippedWindow = useProgressiveWindow<HTMLDivElement>({
    total: visibleSkipped.length,
    resetKey: `${subTab}\n${skippedTag ?? ""}\n${query}`,
  });
  const mountedSkipped = useMemo(
    () => visibleSkipped.slice(0, skippedWindow.mounted),
    [skippedWindow.mounted, visibleSkipped],
  );

  const exportState = useMemo(
    () => ({ decisions, repos, events, summaries, briefs }),
    [briefs, decisions, events, repos, summaries],
  );
  const savedRepos = useMemo(
    () =>
      visible
        .filter((entry) => entry.star.fromAsterismKeep)
        .map((entry) => decisionRepo(entry.fullName)),
    [decisionRepo, visible],
  );
  const skippedRepos = useMemo(
    () => visibleSkipped.map((entry) => entry.fullName),
    [visibleSkipped],
  );
  /** Summaries shown in the UI, so exports describe repositories the same way. */
  const summaryOverrides = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const [repo, brief] of Object.entries(activeBriefs)) {
      if (brief?.oneLiner) merged[repo] = brief.oneLiner;
    }
    for (const [repo, summary] of Object.entries(activeSummaries)) {
      if (summary) merged[repo] = summary;
    }
    return merged;
  }, [activeBriefs, activeSummaries]);

  /** Saves the typed query and opens it like a new list: over the whole library, without a tag. */
  const saveView = (name: string): string | null => {
    const result = starManager?.createSavedLibraryView?.({ name, query: queryInput });
    if (!result?.created) {
      return result?.error === "limit_reached"
        ? tr("library.savedViews.limit", { count: MAX_SAVED_VIEWS })
        : tr("library.savedViews.nameInvalid");
    }
    setScope(ALL_SCOPE);
    setTag(null);
    setQuery(result.created.query);
    return null;
  };

  const scan = async () => {
    if (!starManager) return;
    setScanReport(null);
    try {
      setScanReport(await starManager.scanStarReleases());
    } catch {
      setScanReport("failed");
    }
  };

  const counts: Partial<Record<LibrarySubTab, number>> = {
    saved: entries.length,
    releases: releaseRadar?.items.length ?? 0,
    skipped: skipped.length,
  };

  const selectTab = (next: LibrarySubTab) => {
    setSubTab(next);
    rootRef.current?.closest("main")?.scrollTo({ top: 0 });
  };

  const openViewKits = useCallback(() => setPickingKits(true), []);
  const openTagStudio = useCallback(() => setOrganizingTags(true), []);
  const openRules = useCallback(() => setCurating(true), []);
  const openCleanup = useCallback(() => setCleaning(true), []);
  const openImport = useCallback(() => setImporting(true), []);

  const deleteSmart = useStableCallback((id: string) => {
    if (!smart.remove(id)) onNotify?.(SMART_COLLECTION_LABELS[locale].notStored);
  });
  const canEdit = Boolean(starManager);
  const smartPanel = useMemo<SmartCollectionPanel>(
    () => ({
      collections: smart.collections,
      matches: smartMatches,
      ...(canEdit && {
        onCreate: () => setBuildingSmart("new"),
        onEdit: setBuildingSmart,
        onDelete: deleteSmart,
      }),
    }),
    [canEdit, deleteSmart, smart.collections, smartMatches],
  );

  /** Leaves a dialog for the rows one of its findings is about. */
  const showInLibrary = (nextQuery: string) => {
    setCleaning(false);
    setScope(ALL_SCOPE);
    setTag(null);
    setQuery(nextQuery);
    selectTab("saved");
  };

  /** Beside the language legend: the header keeps its width, and the search with it. */
  const spectrumAction = useMemo(
    () => (
      <button
        type="button"
        data-testid="library-growth-toggle"
        title={GROWTH_LABEL[locale]}
        aria-label={GROWTH_LABEL[locale]}
        aria-expanded={showingGrowth}
        aria-controls={GROWTH_PANEL_ID}
        onClick={() => setShowingGrowth((shown) => !shown)}
        className="btn-ghost library-tool library-tool-xs shrink-0"
        style={{ paddingInline: 8, fontSize: 12 }}
      >
        <ChartLineUp size={14} weight="regular" />
        <span className="hidden sm:inline">{GROWTH_LABEL[locale]}</span>
      </button>
    ),
    [locale, showingGrowth],
  );

  /** Above the list on a wide screen; in the filter sheet on a phone. */
  const spectrum = (
    <LanguageSpectrumBar
      locale={locale}
      entries={entries}
      query={queryInput}
      onQueryChange={setQuery}
      action={phone ? undefined : spectrumAction}
    />
  );
  const hasGrowth = entries.length >= MIN_SPECTRUM_REPOS;
  // Folded it takes no space: its button is in the legend, or on a phone beside the tabs.
  const growth = hasGrowth && (
    <div id={GROWTH_PANEL_ID} hidden={!showingGrowth}>
      {showingGrowth && (
        <Suspense fallback={<div aria-hidden="true" className="card-surface library-panel-wait" />}>
          <LibraryGrowthHost entries={entries} locale={locale} />
        </Suspense>
      )}
    </div>
  );

  // Every tab has the search field; the other list keys belong to StarsPanel.
  useWindowKeydown((ev) => {
    if (listShortcutKey(ev) !== "/") return;
    ev.preventDefault();
    searchRef.current?.focus();
    searchRef.current?.select();
  });

  return (
    <div ref={rootRef} className="library-view min-h-full">
      <header className="page-chrome library-chrome">
        <div className="page-shell">
          <div className="page-header-row library-header-row">
            <h1 className="heading-page">{tr("library.title")}</h1>
            <div className="library-header-tools flex min-w-0 flex-1 items-center justify-end gap-2">
              <LibrarySearchBar
                tr={tr}
                locale={locale}
                items={subTab === "skipped" ? skipped : entries}
                query={queryInput}
                onChange={setQuery}
                inputRef={searchRef}
                onSave={
                  // The other tabs do not show the views.
                  subTab === "saved" &&
                  starManager?.createSavedLibraryView &&
                  canSaveQuery(savedViews, queryInput)
                    ? saveView
                    : undefined
                }
                onLeave={() => listRef.current?.focus({ preventScroll: true })}
                ariaLabel={tr(
                  subTab === "skipped" ? "library.skipped.searchAria" : "library.searchAria",
                )}
              />
              {onQuickCapture && (
                <button
                  type="button"
                  data-testid="library-quick-capture"
                  aria-haspopup="dialog"
                  aria-label={QUICK_CAPTURE_LABEL[locale]}
                  title={QUICK_CAPTURE_LABEL[locale]}
                  onClick={onQuickCapture}
                  className="btn-secondary library-tool library-tool-lg shrink-0 md:!hidden"
                  style={TOOL_STYLE}
                >
                  <Plus size={14} weight="regular" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                disabled={!starManager}
                title={tr(starManager ? "library.import.title" : "library.readOnly")}
                aria-label={tr("library.import.action")}
                aria-haspopup="dialog"
                onClick={openImport}
                className="btn-secondary library-tool library-tool-lg shrink-0"
                style={TOOL_STYLE}
              >
                <UploadSimple size={14} weight="regular" />
                <span className="hidden lg:inline">{tr("library.import.action")}</span>
              </button>
              <ExportStudioMenu
                tr={tr}
                locale={locale}
                state={exportState}
                getConfig={slice.getConfig}
                me={me}
                entries={visible}
                savedRepos={savedRepos}
                skippedRepos={skippedRepos}
                summaries={summaryOverrides}
                onOpenPack={onOpenPack}
              />
            </div>
          </div>
          <div className="page-tabs-row">
            <TabList
              ariaLabel={tr("library.tabsAria")}
              activeId={subTab}
              onSelect={selectTab}
              panelIdPrefix="library"
              items={TABS.map(({ id, icon: Icon }) => ({
                id,
                label: tr(`library.tab.${id}`),
                icon: <Icon size={14} weight="regular" />,
                badge: counts[id] !== undefined && (
                  <span className="tabular text-[11.5px] font-normal text-[var(--ink-muted)]">
                    {counts[id]}
                  </span>
                ),
              }))}
            />
            {/* In the tab row, where it takes no width from the search. Narrow screens scroll
                the tabs underneath it. */}
            <span className="library-tab-tools">
              <button
                type="button"
                data-testid="library-match-stack"
                title={MATCH_STACK_LABEL[locale]}
                aria-label={MATCH_STACK_LABEL[locale]}
                aria-haspopup="dialog"
                onClick={() => setMatchingStack(true)}
                className="btn-ghost library-tool library-tool-sm"
                // The scrolling tab row would cut off an outer focus ring.
                style={TAB_TOOL_STYLE}
              >
                <Stack size={14} weight="regular" />
                <span className="hidden lg:inline">{MATCH_STACK_LABEL[locale]}</span>
              </button>
              {/* Last in the header, so Tab goes on from it into the chart. */}
              {phone && hasGrowth && subTab === "saved" && spectrumAction}
            </span>
          </div>
        </div>
      </header>

      <div {...tabPanelProps("library", subTab)} className="page-shell pb-16 pt-5">
        {!phone && subTab === "saved" && spectrum}
        {subTab === "saved" && growth}
        {subTab === "saved" && (
          // The rail starts below the spectrum bar: shorter by its height, its footer stays in view.
          <div
            data-stale={query !== queryInput}
            className={`library-workspace ${
              entries.length >= MIN_SPECTRUM_REPOS
                ? "lg:[&>div>:first-child]:max-h-[calc(100dvh-172px)]"
                : ""
            }`}
          >
            <StarsPanel
              // Another account starts afresh: no open editor or selection carries over.
              key={sessionKey}
              draftOwner={sessionKey}
              density={density}
              onDensityChange={onDensityChange}
              tr={tr}
              locale={locale}
              slice={slice}
              entries={entries}
              visible={visible}
              listRef={listRef}
              scope={scope}
              onScopeChange={setScope}
              query={query}
              onQueryChange={setQuery}
              tags={tags}
              tag={tag}
              onTagChange={setTag}
              sort={sort}
              onSortChange={setSort}
              starManager={starManager}
              starSyncStatus={starSyncStatus}
              onRetryStarSync={onRetryStarSync}
              onKeepStarredRepo={onKeepStarredRepo}
              onOpen={openRepo}
              onUpdateNote={updateNote}
              onRemove={removeRepo}
              onSyncGithubLists={onSyncGithubLists}
              listsSyncEnabled={slice.syncListsToGithub === true}
              syncingGithubLists={syncingGithubLists}
              listsStatus={listsStatus}
              onUnstarFromGithub={onUnstarFromGithub}
              onOpenViewKits={
                entries.length > 0 && starManager?.createSavedLibraryView ? openViewKits : undefined
              }
              sheetExtra={phone ? spectrum : undefined}
              onOrganizeTags={openTagStudio}
              onOpenRules={openRules}
              onOpenCleanup={openCleanup}
              onImport={starManager ? openImport : undefined}
              smart={smartPanel}
            />
          </div>
        )}
        {subTab === "releases" && (
          <ReleaseRadarPanel
            tr={tr}
            locale={locale}
            radar={releaseRadar}
            items={releases}
            scanning={starManager?.scanningReleases ?? false}
            report={scanReport}
            onScan={starManager && scan}
            onOpen={openRepo}
          />
        )}
        {subTab === "clusters" && (
          <ClusterView
            tr={tr}
            entries={entries}
            repos={repos}
            events={events}
            getTastemakers={() => slice.getConfig?.().tastemakers ?? []}
            matching={matching}
            onOpen={openRepo}
            clearSearch={
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  // The button goes away with the search.
                  searchRef.current?.focus();
                }}
                className="btn-secondary library-tool"
                style={TOOL_STYLE}
              >
                {tr("library.search.clear")}
              </button>
            }
          />
        )}
        {subTab === "skipped" && (
          <SkippedPanel
            tr={tr}
            locale={locale}
            repos={repos}
            total={skipped.length}
            matching={visibleSkipped.length}
            visible={mountedSkipped}
            query={query}
            onQueryChange={setQuery}
            tags={skippedTags}
            tag={skippedTag}
            onTagChange={setSkippedTag}
            onRestore={onUndoDecision}
          />
        )}
        {subTab === "skipped" && visibleSkipped.length > mountedSkipped.length && (
          <div ref={skippedWindow.endRef} className="mt-3 text-center">
            <button
              type="button"
              onClick={skippedWindow.showMore}
              className="btn-secondary library-tool"
              style={TOOL_STYLE}
            >
              {tr("library.showMore", {
                count: Math.min(WINDOW_PAGE_SIZE, visibleSkipped.length - mountedSkipped.length),
              })}
            </button>
          </div>
        )}
      </div>
      {importing && starManager && (
        <ImportStarsDialog
          tr={tr}
          locale={locale}
          starManager={starManager}
          onImportBookmarks={
            starManager.importBookmarks &&
            (() => {
              setImporting(false);
              setImportingBookmarks(true);
            })
          }
          onImportAwesomeList={
            starManager.importBookmarks &&
            (() => {
              setImporting(false);
              setImportingAwesomeList(true);
            })
          }
          onImportStarLists={
            starManager.importBookmarks &&
            (() => {
              setImporting(false);
              setImportingStarLists(true);
            })
          }
          onClose={() => setImporting(false)}
        />
      )}
      {importingBookmarks && starManager?.importBookmarks && (
        <Suspense fallback={null}>
          <BookmarkImportHost
            locale={locale}
            entries={entries}
            onImport={starManager.importBookmarks}
            onNotify={onNotify}
            onClose={() => setImportingBookmarks(false)}
          />
        </Suspense>
      )}
      {matchingStack && (
        <Suspense fallback={null}>
          <StackManifestHost
            locale={locale}
            entries={entries}
            onOpen={openRepo}
            onSearch={showInLibrary}
            onClose={() => setMatchingStack(false)}
          />
        </Suspense>
      )}
      {pickingKits && starManager?.createSavedLibraryView && (
        <Suspense fallback={null}>
          <SavedViewKitHost
            tr={tr}
            locale={locale}
            entries={entries}
            views={savedViews}
            onCreate={starManager.createSavedLibraryView}
            onNotify={onNotify}
            onClose={() => setPickingKits(false)}
          />
        </Suspense>
      )}
      {organizingTags && starManager && (
        <Suspense fallback={null}>
          <TagTaxonomyHost
            locale={locale}
            entries={entries}
            onApply={starManager.applyCuration}
            onNotify={onNotify}
            onClose={() => setOrganizingTags(false)}
          />
        </Suspense>
      )}
      {importingAwesomeList && starManager?.importBookmarks && (
        <Suspense fallback={null}>
          <AwesomeListImportHost
            locale={locale}
            entries={entries}
            onImport={starManager.importBookmarks}
            onNotify={onNotify}
            onClose={() => setImportingAwesomeList(false)}
          />
        </Suspense>
      )}
      {importingStarLists && starManager?.importBookmarks && (
        <Suspense fallback={null}>
          <StarListsImportHost
            locale={locale}
            entries={entries}
            collections={starCollections}
            onImport={starManager.importBookmarks}
            onNotify={onNotify}
            onClose={() => setImportingStarLists(false)}
          />
        </Suspense>
      )}
      {buildingSmart && starManager && (
        <Suspense fallback={null}>
          <SmartCollectionDialog
            tr={tr}
            locale={locale}
            collection={smart.collections.find(({ id }) => id === buildingSmart)}
            takenNames={smart.collections
              .filter(({ id }) => id !== buildingSmart)
              .map(({ name }) => name)}
            entries={entries}
            lists={starCollections ?? []}
            onSave={(draft) => {
              const isNew = buildingSmart === "new";
              const saved = smart.save(draft, isNew ? undefined : buildingSmart);
              if (!saved) return false;
              if (isNew) {
                // Opens with exactly the repositories the preview showed.
                setScope({ kind: "rules", id: saved.id });
                setTag(null);
                setQuery("");
              }
              if (!saved.stored) onNotify?.(SMART_COLLECTION_LABELS[locale].notStored);
              setBuildingSmart(null);
              return true;
            }}
            onClose={() => setBuildingSmart(null)}
          />
        </Suspense>
      )}
      {cleaning && starManager && (
        <Suspense fallback={null}>
          <CleanupStudioDialog
            tr={tr}
            locale={locale}
            title={CLEANUP_TITLE[locale]}
            entries={entries}
            repos={repos}
            events={events}
            getTastemakers={() => slice.getConfig?.().tastemakers ?? []}
            onOpen={openRepo}
            onShowInLibrary={showInLibrary}
            starManager={starManager}
            onRemove={removeRepo}
            onUnstarFromGithub={onUnstarFromGithub}
            onClose={() => setCleaning(false)}
          />
        </Suspense>
      )}
      {curating && starManager && (
        <Suspense fallback={null}>
          <CurationRulesDialog
            tr={tr}
            locale={locale}
            title={CURATION_TITLE[locale]}
            entries={entries}
            storedRules={slice.curationRules}
            starManager={starManager}
            run={curationRun}
            onRunChange={setCurationRun}
            onClose={() => setCurating(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

/**
 * Memoized Library view.
 *
 * The props are stable slices of the store state, so an unrelated store write (a toast,
 * a sync progress tick) does not re-render the list.
 */
export const LibraryView = memo(LibraryViewInner);
