import {
  useCallback,
  Fragment,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CardsThree, Newspaper } from "@phosphor-icons/react";
import { type DecisionKind, type LlmPort, type SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../components/AppErrorBoundary";
import { ListDensityToggle } from "../components/ListDensityToggle";
import { tabPanelProps } from "../components/TabList";
import { t } from "../i18n";
import { lazyView } from "../lib/lazyView";
import { captureFlipRects, ghostExit, playFlip } from "../lib/motion";
import {
  completeOnboardingStep,
  createDefaultOnboardingState,
  getOnboardingSnapshot,
  subscribeOnboarding,
  type OnboardingStepId,
} from "../lib/onboarding";
import { useBackLayer } from "../hooks/useBackNavigation";
import { TOUCH_INPUT, useMediaQuery } from "../hooks/useMediaQuery";
import type { TopicFilter } from "../lib/topicFilter";
import { useProgressiveWindow } from "../lib/useProgressiveWindow";
import { BatchActionBar } from "./explore/BatchActionBar";
import {
  EMPTY_SELECTION,
  addSelected,
  pruneSelection,
  runBatchDecision,
  toggleSelected,
  type Selection,
} from "./explore/batchSelection";
import { ContributionRadarTrigger } from "./explore/ContributionRadarTrigger";
import { CrossCommunityGemsStrip } from "./explore/CrossCommunityGemsStrip";
import { DailyBriefStrip } from "./explore/DailyBriefStrip";
import { ExploreDemoBanner } from "./explore/ExploreDemoBanner";
import { ExploreEmptyState } from "./explore/ExploreEmptyState";
import { ExploreFilterBar } from "./explore/ExploreFilterBar";
import { ExploreFilterPresets, type ExploreFilters } from "./explore/ExploreFilterPresets";
import { ExploreMobileBar } from "./explore/ExploreMobileBar";
import { ExploreHeader } from "./explore/ExploreHeader";
import { ExploreSyncBanner } from "./explore/ExploreSyncBanner";
import { ExploreThresholds } from "./explore/ExploreThresholds";
import { PullRefreshIndicator } from "./explore/PullRefreshIndicator";
import { RepoRow } from "./explore/RepoRow";
import {
  ROW_PAGE_SIZE,
  buildNewRepoKeySet,
  clampSelectedIndex,
  collectAvailableLanguages,
  collectAvatarUrls,
  collectMissingSummaryRepos,
  filterVisibleRows,
  isInteractiveTarget,
  isTextEntryTarget,
  nextSelectedIndex,
  resolveFocusedRepo,
  shouldCaptureArrowKeys,
} from "./explore/helpers";
import { EXPLORE_MOBILE_COPY } from "./explore/mobileCopy";
import { DEFAULT_EXPLORE_FILTERS } from "./explore/thresholds";
import { usePhoneLayout } from "./explore/usePhoneLayout";
import { trackDays } from "./explore/ResonanceTrack";
import { TAB_LABEL_KEYS, findNextSignals, isEveryTabDone } from "./explore/nextSignals";
import { rateShare, useSignalScope } from "./explore/signalScope";
import { localizeDemoBoost } from "../store/demoLocale";
import { aggregateStarredBy } from "./library/model";
import "./explore/explore.css";
import type { SheetFilters } from "./explore/ExploreFilterSheet";
import type {
  DrawerNavigator,
  ExploreSettings,
  ExploreSubTab,
  ExploreViewProps,
  TrendingScope,
} from "./explore/types";

const WeeklyDigestModal = lazyView(() =>
  import("../components/WeeklyDigestModal").then((m) => m.WeeklyDigestModal),
);
const OnboardingPanel = lazyView(() =>
  import("./explore/OnboardingPanel").then((m) => m.OnboardingPanel),
);
const ZenTriageModal = lazyView(() =>
  import("./explore/ZenTriageModal").then((m) => m.ZenTriageModal),
);

const ExploreFilterSheet = lazyView(() =>
  import("./explore/ExploreFilterSheet").then((m) => m.ExploreFilterSheet),
);
const ExploreMoreSheet = lazyView(() =>
  import("./explore/ExploreMoreSheet").then((m) => m.ExploreMoreSheet),
);

/** The rest of the copy lives in the lazy modal; the button has to be there before it. */
/** Also names the F key in the shortcut sheet. */
export const ZEN_LABELS: Record<SupportedLocale, string> = {
  "zh-TW": "專注分診",
  "zh-CN": "专注分诊",
  en: "Focus",
  ja: "集中トリアージ",
  ko: "집중 분류",
};

export type { DrawerNavigator, ExploreSubTab, TrendingScope } from "./explore/types";

/** Keys that drive the list; after one of them a resting cursor no longer counts as hovering. */
const LIST_KEYS = new Set(["j", "k", "s", "x", "z", "v", "arrowdown", "arrowup"]);

/** Followed people the checklist asks for. */
const ONBOARDING_CURATORS = 3;

/** Decisions from here on count as this session's (the page load, not each visit of the tab). */
const SESSION_STARTED_AT = Date.now();

export function ExploreView({
  state,
  locale,
  llmEnabled,
  summarizing,
  refreshingTrending,
  onDecide,
  onBatchDecide,
  onUpdateNote,
  density,
  onDensityChange,
  onUndoLast,
  onOpenDrawer,
  onSummarizeVisible,
  onRefreshTrending,
  onGoSettings,
  onSync,
  onPullRefresh = onSync,
  hasGithubToken = true,
  syncError = null,
  syncErrorRateLimited = false,
  syncErrorRetryAt = null,
  syncErrorTitle = null,
  syncRetrying = false,
  onDismissSyncError,
  starSyncStatus,
  onRetryStarSync,
  getCuratorPreview,
  curatorRequest,
  onCuratorRequestHandled,
  topicRequest,
  onTopicRequestHandled,
  onOnboardingStep,
  drawerOpen,
  drawerRepoName = null,
  registerDrawerNavigator,
  workspace,
  settings,
  subTab,
  trendingScope,
  onSubTabChange,
  onTrendingScopeChange,
  onSettingsChange,
  llm,
  anchorDate,
  zenRequested,
  onZenOpened,
}: ExploreViewProps & {
  /** Set by the command palette: opens focus triage once, then reports back. */
  zenRequested?: boolean;
  onZenOpened?: () => void;
  /** Client for the optional AI edit of the weekly brief; without it the brief stays local. */
  llm?: LlmPort | null;
  /** The moment the list counts its days from; in demo mode, the newest event of the snapshot. */
  anchorDate?: Date;
}) {
  const { sinceDays, windowDays, minTastemakers, maxGemStars } = settings;
  const { myRepos, keptRepos } = workspace;
  const [language, setLanguage] = useState<string>("");
  const [query, setQuery] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  /** Login of the one curator whose signals are shown; empty for everybody. */
  const [curator, setCurator] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const phone = usePhoneLayout();
  const touch = useMediaQuery(TOUCH_INPUT);
  /** The bottom sheet of the phone layout. */
  const [sheet, setSheet] = useState<"filters" | "more" | null>(null);
  /** Phone: the cards show their check boxes, also before the first one is ticked. */
  const [selecting, setSelecting] = useState(false);
  // A phone turned on its side may get the wide page, which has neither.
  useEffect(() => {
    if (phone) return;
    setSheet(null);
    setSelecting(false);
  }, [phone]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [scrollTick, setScrollTick] = useState(0);
  /** Repos picked for a batch Keep / Skip. */
  const [checked, setChecked] = useState<Selection>(EMPTY_SELECTION);
  const [dismissedBanner, setDismissedBanner] = useState(false);
  const [digestOpen, setDigestOpen] = useState(false);
  const [zenOpen, setZenOpen] = useState(false);
  const [zenNoteDrafts] = useState(() => new Map<string, string>());
  /** Screen-reader announcement for the current keyboard selection. */
  const [liveMessage, setLiveMessage] = useState("");
  /** Transient shortcut feedback (e.g. "N" with no new signals). */
  const [shortcutNotice, setShortcutNotice] = useState("");

  const rootRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Array<HTMLLIElement | null>>([]);
  const listRef = useRef<HTMLUListElement | null>(null);
  const selectedIndexRef = useRef(0);
  const lastPointerRef = useRef({ x: -1, y: -1 });
  /** The topic asked for from the trends, until a tab with its repositories is found. */
  const topicSearchRef = useRef<(TopicFilter & { from: ExploreSubTab; retried: boolean }) | null>(
    null,
  );
  /** Pointer events are ignored until this timestamp after a keyboard-driven move. */
  const keyboardNavUntilRef = useRef(0);

  // Rows scroll to just below the sticky header and toolbar, whatever their current height is
  // (thresholds open, wrapped toolbar). A CSS variable avoids re-rendering the rows.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const header = root?.querySelector<HTMLElement>(":scope > header");
    const toolbar = toolbarRef.current;
    if (!root || !header || !toolbar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      root.style.setProperty(
        "--explore-sticky-height",
        `${header.offsetHeight + toolbar.offsetHeight}px`,
      );
    });
    observer.observe(header);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, []);

  // Search typing stays responsive: filtering runs against the deferred value.
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    rootRef.current?.closest("main")?.scrollTo({ top: 0 });
  }, [subTab, curator]);

  // Shared signals + active-tab rows are computed once in App (same memo the
  // sidebar badge and People view read), so Explore only filters/mounts rows.
  const isDemo = state.config.mode === "demo";
  const demoRules = state.tasteMemory?.preferences;
  const activeRawRows = useMemo(
    () =>
      isDemo && demoRules
        ? workspace.activeRows.map((row) =>
            row.memoryBoost && typeof row.memoryBoost !== "string"
              ? { ...row, memoryBoost: localizeDemoBoost(row.memoryBoost, demoRules, locale) }
              : row,
          )
        : workspace.activeRows,
    [workspace.activeRows, isDemo, demoRules, locale],
  );

  const availableLanguages = useMemo(
    () => collectAvailableLanguages(activeRawRows),
    [activeRawRows],
  );

  const tastemakers = state.config.tastemakers;
  const avatarUrls = useMemo(() => collectAvatarUrls(tastemakers), [tastemakers]);

  const newRepoKeys = useMemo(
    () => state.newSignalRepos ?? state.newRepoKeys ?? [],
    [state.newSignalRepos, state.newRepoKeys],
  );
  const newSignalCount = newRepoKeys.length;
  const newRepoKeySet = useMemo(() => buildNewRepoKeySet(newRepoKeys), [newRepoKeys]);

  // A new sync with zero additions clears the filter so the disabled toggle is never stuck on.
  useEffect(() => {
    if (newSignalCount === 0 && onlyNew) setOnlyNew(false);
  }, [newSignalCount, onlyNew]);

  const visibleRows = useMemo(
    () =>
      filterVisibleRows(
        activeRawRows,
        language,
        deferredQuery,
        onlyNew && newSignalCount > 0 ? newRepoKeySet : null,
        curator,
      ),
    [activeRawRows, language, deferredQuery, onlyNew, newSignalCount, newRepoKeySet, curator],
  );

  // Headlines, badge density and the trending scale are captured when the list is entered or
  // refiltered (or fresh data arrives), never while deciding: see `SignalScope`.
  const scopeKey = JSON.stringify([
    subTab,
    trendingScope,
    language,
    deferredQuery,
    sinceDays,
    windowDays,
    minTastemakers,
    maxGemStars,
    onlyNew,
    curator,
  ]);
  const dataKey = `${state.config.lastSyncedAt ?? ""}|${state.trending?.updatedAt ?? ""}`;
  const scope = useSignalScope(`${scopeKey}|${dataKey}`, visibleRows, subTab, newRepoKeySet);

  // A list that had rows and lost them all to decisions is finished, not empty.
  const filledScopesRef = useRef(new Set<string>());
  useEffect(() => {
    if (visibleRows.length > 0) filledScopesRef.current.add(scopeKey);
  }, [scopeKey, visibleRows.length]);
  let triaged: { kept: number; skipped: number } | null = null;
  if (visibleRows.length === 0 && filledScopesRef.current.has(scopeKey)) {
    const session = Object.values(state.decisions).filter(
      (decision) => Date.parse(decision.decidedAt) >= SESSION_STARTED_AT,
    );
    const kept = session.filter((decision) => decision.decision === "keep").length;
    if (session.length > 0) triaged = { kept, skipped: session.length - kept };
  }
  const triageDone = triaged !== null && !language && !deferredQuery && !onlyNew && !curator;
  const nextSignals = triageDone
    ? findNextSignals(workspace.counts, subTab, trendingScope)
    : null;

  const missingSummaryRepos = useMemo(
    () => collectMissingSummaryRepos(visibleRows),
    [visibleRows],
  );

  // Only the first pages are mounted; scrolling and J / K add more (5,000-row lists stay snappy).
  const { mounted, showMore, ensureIndex, endRef } = useProgressiveWindow<HTMLDivElement>({
    total: visibleRows.length,
    resetKey: scopeKey,
    pageSize: ROW_PAGE_SIZE,
  });
  const displayedRows = useMemo(
    () => (visibleRows.length > mounted ? visibleRows.slice(0, mounted) : visibleRows),
    [visibleRows, mounted],
  );
  const remainingRows = visibleRows.length - displayedRows.length;

  // Switching tab / scope / filters starts a fresh selection.
  useEffect(() => {
    selectedIndexRef.current = 0;
    setSelectedIndex(0);
    setChecked(EMPTY_SELECTION);
  }, [subTab, trendingScope, language, deferredQuery, sinceDays, windowDays, minTastemakers, maxGemStars, onlyNew, curator]);

  // Latest values for stable callbacks / the drawer navigator (no re-subscribing per render).
  selectedIndexRef.current = selectedIndex;
  const rowsRef = useRef(visibleRows);
  rowsRef.current = visibleRows;
  const decisionsRef = useRef(state.decisions);
  decisionsRef.current = state.decisions;
  const drawerRepoRef = useRef(drawerRepoName);
  drawerRepoRef.current = drawerRepoName;
  const onOpenDrawerRef = useRef(onOpenDrawer);
  onOpenDrawerRef.current = onOpenDrawer;
  const onDecideRef = useRef(onDecide);
  onDecideRef.current = onDecide;
  const onRetryStarSyncRef = useRef(onRetryStarSync);
  onRetryStarSyncRef.current = onRetryStarSync;
  /** Set while a finished list offers the next one. */
  const continueRef = useRef<(() => void) | null>(null);
  const onUndoLastRef = useRef(onUndoLast);
  onUndoLastRef.current = onUndoLast;

  // A batch covers the whole filtered list, mounted or not, but never a row the filter hides.
  const visibleNames = useMemo(() => visibleRows.map((row) => row.repoFullName), [visibleRows]);
  const visibleNamesRef = useRef(visibleNames);
  visibleNamesRef.current = visibleNames;
  const checkedRef = useRef(checked);
  checkedRef.current = checked;
  useEffect(() => {
    setChecked((prev) => pruneSelection(prev, visibleNames));
  }, [visibleNames]);

  const handleToggleChecked = useCallback((repo: string) => {
    setChecked((prev) => toggleSelected(prev, repo));
  }, []);

  const clearChecked = useCallback(() => {
    setChecked(EMPTY_SELECTION);
    setSelecting(false);
  }, []);
  const showBatch = checked.size > 0 || (phone && selecting);
  const showBatchRef = useRef(showBatch);
  showBatchRef.current = showBatch;
  useBackLayer(phone && showBatch, clearChecked);

  const openZen = useCallback(() => {
    // Nothing left to triage; the empty state already says so.
    if (rowsRef.current.every((row) => decisionsRef.current[row.repoFullName])) return;
    clearChecked();
    setZenOpen(true);
    completeOnboardingStep("try_zen_triage");
  }, [clearChecked]);

  useEffect(() => {
    if (!zenRequested) return;
    openZen();
    onZenOpened?.();
  }, [zenRequested, onZenOpened, openZen]);

  const handleBatchDecide = (kind: DecisionKind) => {
    runBatchDecision(checkedRef.current, visibleNamesRef.current, kind, onDecideRef.current, onBatchDecide);
    clearChecked();
    // The bar unmounts with the selection; keep keyboard users in the list.
    listRef.current?.focus({ preventScroll: true });
  };

  // Clamp selection index into the mounted page (filters can shrink the list below it).
  useEffect(() => {
    const clamped = clampSelectedIndex(selectedIndex, displayedRows.length);
    if (clamped !== selectedIndex) {
      selectedIndexRef.current = clamped;
      setSelectedIndex(clamped);
    }
  }, [selectedIndex, displayedRows.length]);

  /** Straight to the DOM: a state would re-render every row on each key press. */
  const markKeyboardInput = useCallback(() => {
    if (listRef.current) listRef.current.dataset.input = "keyboard";
  }, []);

  /** Focus follows J / K without a ring around the whole list: the selected row shows the place. */
  const focusListQuietly = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    list.dataset.quietFocus = "true";
    list.focus({ preventScroll: true });
  }, []);

  const filterByCurator = useCallback(
    (login: string) => {
      setCurator(login);
      focusListQuietly();
    },
    [focusListQuietly],
  );
  /**
   * External navigations (a trend or a person chosen in the drawer) state the whole filter at
   * once: an old query, language or only-new filter must not hide what was asked for. Any
   * pending topic retry belongs to the previous request and is dropped; the list keeps focus
   * without a ring.
   */
  const applyNavigationFilters = useCallback(
    (next: { language: string; query: string; onlyNew: boolean; curator: string }) => {
      setLanguage(next.language);
      setQuery(next.query);
      setOnlyNew(next.onlyNew);
      setCurator(next.curator);
      topicSearchRef.current = null;
      focusListQuietly();
    },
    [focusListQuietly],
  );
  useEffect(() => {
    if (!curatorRequest) return;
    applyNavigationFilters({ language: "", query: "", onlyNew: false, curator: curatorRequest });
    onCuratorRequestHandled?.();
  }, [curatorRequest, applyNavigationFilters, onCuratorRequestHandled]);
  useEffect(() => {
    if (!topicRequest) return;
    // Any other filter would hide part of what the trend counted.
    applyNavigationFilters({
      language: topicRequest.language,
      query: topicRequest.query,
      onlyNew: false,
      curator: "",
    });
    topicSearchRef.current = { ...topicRequest, from: subTab, retried: false };
    onTopicRequestHandled?.();
  }, [topicRequest, subTab, applyNavigationFilters, onTopicRequestHandled]);

  // A trend counts every curator, so its repositories may all be on the other curator tab: look
  // there before showing an empty list, and come back when both are empty.
  useLayoutEffect(() => {
    const search = topicSearchRef.current;
    if (!search || language !== search.language || deferredQuery !== search.query) return;
    if (visibleRows.length === 0 && !search.retried) {
      search.retried = true;
      onSubTabChange(search.from === "gems" ? "consensus" : "gems");
      return;
    }
    topicSearchRef.current = null;
    if (visibleRows.length === 0) onSubTabChange(search.from);
  }, [visibleRows, language, deferredQuery, onSubTabChange]);

  /** Keyboard-driven selection: scroll into view, mount the page it lives on, shield from hover. */
  const moveSelection = useCallback((next: number) => {
    markKeyboardInput();
    selectedIndexRef.current = next;
    keyboardNavUntilRef.current = performance.now() + 250;
    setSelectedIndex(next);
    ensureIndex(next);
    setScrollTick((tick) => tick + 1);
  }, [ensureIndex, markKeyboardInput]);

  // Keep keyboard-selected row visible without any animation lag. Layout effect runs after
  // the newly mounted page commits but before paint, so J/K past the page never flashes.
  useLayoutEffect(() => {
    if (scrollTick === 0) return;
    rowRefs.current[selectedIndexRef.current]?.scrollIntoView({
      block: "nearest",
      behavior: "instant",
    });
    // Keep the DOM focus in sync with the keyboard selection. Otherwise the focus would
    // stay on a button of the previous row and S / X / O would target the wrong repo.
    const list = listRef.current;
    const active = document.activeElement;
    if (list && active instanceof HTMLElement && active !== list && list.contains(active)) {
      focusListQuietly();
    }
  }, [focusListQuietly, scrollTick]);

  const handleOpenDrawer = useCallback(
    (repoFullName: string, starredBy: Array<{ login: string; starredAt: string }>) => {
      onOpenDrawerRef.current(repoFullName, starredBy);
    },
    [],
  );

  // Pointer decisions show where the row went; the keyboard never waits for an animation.
  const pendingFlipRef = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const handleDecide = useCallback((repo: string, kind: DecisionKind, byPointer: boolean) => {
    if (byPointer) {
      const items = Array.from(listRef.current?.children ?? []) as HTMLElement[];
      const index = items.findIndex((item) => item.dataset.repo === repo);
      if (index >= 0) {
        pendingFlipRef.current = captureFlipRects(items.slice(index + 1));
        if (kind === "keep") {
          ghostExit(
            items[index],
            [
              { opacity: 1, transform: "translateX(0)" },
              { opacity: 0, transform: "translateX(24px)" },
            ],
            { duration: 180 },
          );
        } else {
          ghostExit(items[index], [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
        }
      }
    }
    onDecideRef.current(repo, kind);
  }, []);

  // Consumed by the very next commit, so a later keyboard decision can never replay it.
  useLayoutEffect(() => {
    const before = pendingFlipRef.current;
    pendingFlipRef.current = null;
    if (before) playFlip(before);
  });

  const handleRetryStarSync = useCallback((repo: string) => {
    onRetryStarSyncRef.current?.(repo);
  }, []);

  // A new selection supersedes any pending shortcut notice; a refresh of the same row does not.
  const selectedRepo = displayedRows[selectedIndex]?.repoFullName;
  useEffect(() => setShortcutNotice(""), [selectedRepo]);

  // Screen readers announce the keyboard selection (position + total) through this region.
  useEffect(() => {
    const row = displayedRows[selectedIndex];
    if (!row) {
      setLiveMessage("");
      return;
    }
    setLiveMessage(
      t(locale, "explore.selectionStatus", {
        index: selectedIndex + 1,
        total: visibleRows.length,
        repo: row.repoFullName,
      }),
    );
  }, [displayedRows, locale, selectedIndex, visibleRows.length]);

  const handleRowPointerMove = useCallback((index: number, x: number, y: number) => {
    const last = lastPointerRef.current;
    // Scrolling under a still cursor re-dispatches mousemove with identical coordinates.
    if (Math.abs(last.x - x) < 1 && Math.abs(last.y - y) < 1) return;
    last.x = x;
    last.y = y;
    delete listRef.current?.dataset.input;
    if (performance.now() < keyboardNavUntilRef.current) return;
    if (index !== selectedIndexRef.current) {
      selectedIndexRef.current = index;
      setSelectedIndex(index);
    }
  }, []);

  const registerRow = useCallback((index: number, el: HTMLLIElement | null) => {
    rowRefs.current[index] = el;
  }, []);

  // Drawer prev/next + "advance to the next undecided repo" over the live list context.
  const drawerNavigator = useMemo<DrawerNavigator>(
    () => ({
      navigate(delta) {
        const rows = rowsRef.current;
        const current = rows.findIndex((r) => r.repoFullName === drawerRepoRef.current);
        const base = current >= 0 ? current : selectedIndexRef.current;
        const target = base + delta;
        if (target < 0 || target >= rows.length) return;
        const row = rows[target];
        moveSelection(target);
        onOpenDrawerRef.current(row.repoFullName, row.starredBy);
      },
      advanceFrom(repoFullName) {
        const rows = rowsRef.current;
        const index = rows.findIndex((r) => r.repoFullName === repoFullName);
        if (index < 0) return false;
        for (let i = index + 1; i < rows.length; i += 1) {
          const row = rows[i];
          if (decisionsRef.current[row.repoFullName]) continue;
          // The decided row is about to leave the list, so the next one slides into i - 1.
          moveSelection(i - 1);
          onOpenDrawerRef.current(row.repoFullName, row.starredBy);
          return true;
        }
        return false;
      },
    }),
    [moveSelection],
  );

  useEffect(() => {
    if (!registerDrawerNavigator) return;
    registerDrawerNavigator(drawerNavigator);
    return () => registerDrawerNavigator(null);
  }, [drawerNavigator, registerDrawerNavigator]);

  // Keyboard triage navigation (instant, zero animation delay)
  useEffect(() => {
    /** J / K / arrows: the list takes over from a button or tab, so Enter opens the selected repo. */
    const moveByKey = (next: number) => {
      const list = listRef.current;
      const active = document.activeElement as HTMLElement | null;
      if (list && !list.contains(active) && isInteractiveTarget(active) && !isTextEntryTarget(active)) {
        focusListQuietly();
      }
      moveSelection(next);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented) return;
      // Never hijack browser / OS chords such as Ctrl+S, Ctrl+O or Cmd+Z.
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // Dialogs (shortcut sheet, triage drawer…) own the keyboard while open.
      // Focus triage owns it from the key press on, even while its chunk is still loading.
      if (drawerOpen || zenOpen || document.querySelector('[aria-modal="true"]')) return;

      const target = ev.target as HTMLElement | null;
      if (isTextEntryTarget(target)) return;

      const key = ev.key;
      const isNavKey = key === "j" || key === "k" || key === "ArrowDown" || key === "ArrowUp";
      // Holding a decision key must not chain-decide the whole list.
      if (ev.repeat && !isNavKey) return;

      if (LIST_KEYS.has(key.toLowerCase())) markKeyboardInput();

      const rows = rowsRef.current;
      const current = rows[selectedIndexRef.current];
      // S / X / O must act on the row the user is actually looking at: when the focus
      // sits inside a row, that row wins over the keyboard-selected one.
      const focusedRepo = resolveFocusedRepo(target, rows);
      const focusedRow = focusedRepo ? rows.find((row) => row.repoFullName === focusedRepo) : undefined;
      const actionRow = focusedRow ?? current;

      if (key === "/") {
        ev.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (ev.shiftKey && (key === "J" || key === "j" || key === "K" || key === "k")) {
        ev.preventDefault();
        if (!current) return;
        const next = nextSelectedIndex(
          selectedIndexRef.current,
          rows.length,
          key.toLowerCase() === "j" ? 1 : -1,
        );
        const range = [current.repoFullName, rows[next].repoFullName];
        setChecked((prev) => addSelected(prev, range));
        moveByKey(next);
      } else if ((key === "v" || key === "V") && actionRow) {
        ev.preventDefault();
        setChecked((prev) => toggleSelected(prev, actionRow.repoFullName));
      } else if (key === "Escape" && showBatchRef.current) {
        // Also before the first tick: the check boxes of a phone go as well.
        ev.preventDefault();
        clearChecked();
      } else if (key === "j" || (key === "ArrowDown" && shouldCaptureArrowKeys(target))) {
        ev.preventDefault();
        // An empty list has nothing to move to: the selection must not become -1.
        if (rows.length === 0) return;
        moveByKey(nextSelectedIndex(selectedIndexRef.current, rows.length, 1));
      } else if (key === "k" || (key === "ArrowUp" && shouldCaptureArrowKeys(target))) {
        ev.preventDefault();
        if (rows.length === 0) return;
        moveByKey(nextSelectedIndex(selectedIndexRef.current, rows.length, -1));
      } else if (key === "Enter" && !current && continueRef.current) {
        // Focus often still sits on the finished tab, where Enter would only reopen it.
        const onFinishedTab = target?.closest?.('[role="tab"][aria-selected="true"]');
        if (isInteractiveTarget(target) && !onFinishedTab) return;
        ev.preventDefault();
        continueRef.current();
      } else if (key === "Enter" && actionRow) {
        // Enter on a button / link / tab keeps its native meaning.
        if (isInteractiveTarget(target)) return;
        ev.preventDefault();
        onOpenDrawerRef.current(actionRow.repoFullName, actionRow.starredBy);
      } else if ((key === "s" || key === "S") && actionRow) {
        ev.preventDefault();
        onDecideRef.current(actionRow.repoFullName, "keep");
      } else if ((key === "x" || key === "X") && actionRow) {
        ev.preventDefault();
        onDecideRef.current(actionRow.repoFullName, "skip");
      } else if ((key === "o" || key === "O") && actionRow) {
        ev.preventDefault();
        window.open(actionRow.repo.htmlUrl, "_blank", "noopener,noreferrer");
      } else if (key === "f" || key === "F") {
        ev.preventDefault();
        openZen();
      } else if (key === "z" || key === "Z") {
        if (onUndoLastRef.current()) ev.preventDefault();
      } else if (key === "n" || key === "N") {
        // The "New only" filter is disabled when there is nothing new: say so instead of
        // failing silently, so the shortcut and the disabled toggle behave the same way.
        ev.preventDefault();
        if (newSignalCount > 0) {
          setShortcutNotice("");
          setOnlyNew((prev) => !prev);
        } else {
          setShortcutNotice(t(locale, "explore.onlyNewEmptyNotice"));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearChecked, drawerOpen, focusListQuietly, locale, markKeyboardInput, moveSelection, newSignalCount, openZen, zenOpen]);

  const leadsShown = displayedRows.filter((row) => scope.leads.has(row.repoFullName)).length;
  const restCount = visibleRows.length - leadsShown;
  // Kept even when every headline is decided, so the list below never jumps up.
  const showRest = scope.leads.size > 0 && restCount > 0;
  const restDivider = (
    <li
      data-lead-divider
      data-testid="lead-divider"
      className="tabular flex h-7 items-center gap-3 text-[12px]"
      style={{ color: "var(--ink-muted)" }}
    >
      {t(locale, "explore.leadRest", { count: restCount })}
      <span aria-hidden="true" className="h-px flex-1 bg-[var(--divider)]" />
    </li>
  );

  const handleSelectSubTab = (tab: ExploreSubTab) => {
    onSubTabChange(tab);
    setLanguage("");
    selectedIndexRef.current = 0;
    setSelectedIndex(0);
  };

  const handleSelectTrendingScope = (scope: TrendingScope) => {
    onTrendingScopeChange(scope);
    setLanguage("");
    selectedIndexRef.current = 0;
    setSelectedIndex(0);
  };

  /** Goes on to the next unread list, with the keyboard in it. */
  const focusListRef = useRef(false);
  const handleContinue = () => {
    if (!nextSignals) return;
    focusListRef.current = true;
    // The offered number is the global one.
    if (nextSignals.subTab === "trending") handleSelectTrendingScope("global");
    if (nextSignals.subTab !== subTab) handleSelectSubTab(nextSignals.subTab);
  };
  continueRef.current = nextSignals ? handleContinue : null;
  useLayoutEffect(() => {
    if (!focusListRef.current || !listRef.current) return;
    focusListRef.current = false;
    listRef.current.focus({ preventScroll: true });
  });

  const handleQueryChange = (next: string) => {
    setQuery(next);
    selectedIndexRef.current = 0;
    setSelectedIndex(0);
  };

  const applyFilters = (next: ExploreFilters) => {
    setLanguage(next.language);
    handleQueryChange(next.query);
    setOnlyNew(next.onlyNew);
    setCurator(next.curator);
    if (next.minTastemakers !== minTastemakers) {
      onSettingsChange({ minTastemakers: next.minTastemakers });
    }
  };

  /** The whole draft of the filter sheet at once; only what changed goes back to the app. */
  const applySheet = (next: SheetFilters) => {
    setSheet(null);
    if (next.trendingScope !== trendingScope) handleSelectTrendingScope(next.trendingScope);
    setLanguage(next.language);
    setOnlyNew(next.onlyNew);
    const patch: Partial<ExploreSettings> = {};
    if (next.sinceDays !== sinceDays) patch.sinceDays = next.sinceDays;
    if (next.windowDays !== windowDays) patch.windowDays = next.windowDays;
    if (next.minTastemakers !== minTastemakers) patch.minTastemakers = next.minTastemakers;
    if (next.maxGemStars !== maxGemStars) patch.maxGemStars = next.maxGemStars;
    if (Object.keys(patch).length > 0) onSettingsChange(patch);
  };

  /** The brief and the gems also name repos outside the current list, so the stars come from the events. */
  const openKnownRepo = (repoFullName: string) => {
    const me = state.config.me.toLowerCase();
    const starredBy = (aggregateStarredBy(state.events)[repoFullName] ?? []).filter(
      ({ login }) => login.toLowerCase() !== me,
    );
    onOpenDrawer(repoFullName, starredBy);
  };
  const handleOpenDigestRepo = (repoFullName: string) => {
    setDigestOpen(false);
    openKnownRepo(repoFullName);
  };

  const savedOnboarding = useSyncExternalStore(subscribeOnboarding, getOnboardingSnapshot);
  const followsEnough = state.config.mode === "live" && tastemakers.length >= ONBOARDING_CURATORS;
  // Somebody who already follows curators and never touched the checklist does not need it.
  const showOnboarding =
    onOnboardingStep !== undefined &&
    (savedOnboarding ? !savedOnboarding.dismissed : !followsEnough);
  const onboardingCollapsed = savedOnboarding?.collapsed ?? true;
  const recordedSteps = (savedOnboarding ?? createDefaultOnboardingState()).completedSteps;
  const handleOnboardingStep = (step: OnboardingStepId) => {
    if (step !== "try_zen_triage") onOnboardingStep?.(step);
    else if (visibleRows.length > 0) openZen();
    // Without a list there is nothing to triage yet; curators fill it.
    else onOnboardingStep?.("follow_curators");
  };

  const handleShowAll = () => {
    onSettingsChange({ sinceDays: null });
    setLanguage("");
    setQuery("");
    setOnlyNew(false);
    setCurator("");
  };

  const mobileCopy = EXPLORE_MOBILE_COPY[locale];
  const trending = subTab === "trending";
  const defaultMaxGemStars = state.config.gems?.maxStars ?? maxGemStars;
  const filterCount = [
    language !== "",
    onlyNew,
    ...(trending
      ? [trendingScope !== "global"]
      : [
          sinceDays !== DEFAULT_EXPLORE_FILTERS.sinceDays,
          windowDays !== DEFAULT_EXPLORE_FILTERS.windowDays,
          minTastemakers !== DEFAULT_EXPLORE_FILTERS.minTastemakers,
          maxGemStars !== defaultMaxGemStars,
        ]),
  ].filter(Boolean).length;
  /** A step that leads out of the sheet takes the sheet along. */
  const leaving =
    <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      setSheet(null);
      action(...args);
    };
  const presets = (
    <ExploreFilterPresets
      locale={locale}
      filters={{ language, query, minTastemakers, onlyNew, curator }}
      hasNewSignals={newSignalCount > 0}
      onApply={leaving(applyFilters)}
    />
  );
  // Above the list on a wide page; behind "more" on a phone, where the first card comes first.
  const tools = (showOnboarding || state.events.length > 0) && (
    <div className={phone ? "explore-tools" : "page-shell explore-tools"} data-testid="explore-tools">
      {showOnboarding && (
        <div className="explore-tools-checklist" data-collapsed={onboardingCollapsed}>
          <AppErrorBoundary locale={locale}>
            <Suspense
              fallback={onboardingCollapsed ? <div aria-hidden="true" className="h-8 [@media(hover:none)]:h-11" /> : null}
            >
              <OnboardingPanel
                locale={locale}
                collapsed={onboardingCollapsed}
                completed={{
                  ...recordedSteps,
                  connect_github: hasGithubToken,
                  follow_curators: followsEnough,
                }}
                onActionStep={leaving(handleOnboardingStep)}
              />
            </Suspense>
          </AppErrorBoundary>
        </div>
      )}
      {/* What changes every day comes first */}
      <DailyBriefStrip
        locale={locale}
        scope={isDemo ? "demo" : `live-${state.config.me.trim()}`}
        // The demo snapshot does not age: its facts are as old as its last star.
        recordedAt={isDemo ? anchorDate : undefined}
        onOpenRepo={leaving(openKnownRepo)}
      />
      {state.events.length > 0 && (
        <CrossCommunityGemsStrip
          locale={locale}
          state={state}
          now={anchorDate}
          onInspectRepo={leaving(openKnownRepo)}
          onSelectCurator={leaving(filterByCurator)}
        />
      )}
      <ContributionRadarTrigger
        locale={locale}
        demo={state.config.mode === "demo"}
        onOpenSettings={leaving(onGoSettings)}
      />
    </div>
  );
  const demoBanner = state.config.mode === "demo" && !dismissedBanner && (
    <ExploreDemoBanner
      locale={locale}
      onGoSettings={onGoSettings}
      onDismiss={() => setDismissedBanner(true)}
    />
  );

  return (
    <div ref={rootRef} className="explore-gesture-root relative min-h-full">
      <ExploreHeader
        locale={locale}
        subTab={subTab}
        onSelectSubTab={handleSelectSubTab}
        tabCounts={workspace.counts}
        summaryAction={{
          missingSummaryRepos: phone ? [] : missingSummaryRepos,
          summarizing,
          llmEnabled,
          onSummarizeVisible,
        }}
        note={phone && isDemo && <span className="explore-demo-note">{mobileCopy.demo}</span>}
        actions={
          <>
            {!phone && density && onDensityChange && (
              // The narrowest phones only fit the title and three actions; Library has the same switch.
              <span className="contents max-[359px]:hidden">
                <ListDensityToggle iconOnly value={density} onChange={onDensityChange} locale={locale} />
              </span>
            )}
            <button
              type="button"
              data-testid="open-zen-triage"
              aria-haspopup="dialog"
              aria-keyshortcuts="F"
              aria-label={ZEN_LABELS[locale]}
              title={`${ZEN_LABELS[locale]} (F)`}
              disabled={visibleRows.length === 0}
              onClick={openZen}
              className="btn-secondary h-[30px] shrink-0 !px-1.5 sm:!px-2 lg:!px-2.5"
              style={{ fontSize: 12.5 }}
            >
              <CardsThree size={15} weight="regular" aria-hidden="true" />
              {/* A tablet has no room for the labels next to the summary action. */}
              <span className="hidden lg:inline">{ZEN_LABELS[locale]}</span>
            </button>
            <button
              type="button"
              data-testid="open-weekly-digest"
              aria-haspopup="dialog"
              aria-label={t(locale, "digest.open")}
              title={t(locale, "digest.open")}
              onClick={() => setDigestOpen(true)}
              className="btn-secondary h-[30px] shrink-0 !px-1.5 sm:!px-2 lg:!px-2.5"
              style={{ fontSize: 12.5 }}
            >
              <Newspaper size={15} weight="regular" aria-hidden="true" />
              <span className="hidden lg:inline">{t(locale, "digest.open")}</span>
            </button>
          </>
        }
      />
      {digestOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setDigestOpen(false)}>
          <Suspense fallback={null}>
            <WeeklyDigestModal
              locale={locale}
              state={state}
              llm={llm}
              onClose={() => setDigestOpen(false)}
              onOpenRepo={handleOpenDigestRepo}
              // The demo snapshot does not age: its week ends where the list's days do.
              now={state.config.mode === "demo" ? anchorDate : undefined}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {zenOpen && (
        <AppErrorBoundary locale={locale} onClose={() => setZenOpen(false)}>
          <Suspense fallback={null}>
            <ZenTriageModal
              locale={locale}
              rows={visibleRows}
              state={state}
              noteDrafts={zenNoteDrafts}
              onDecide={onDecide}
              onUpdateNote={onUpdateNote}
              onUndoLast={onUndoLast}
              onClose={() => setZenOpen(false)}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Persistent sync failure / GitHub rate-limit banner (never auto-dismissed) */}
      {syncError && (
        <ExploreSyncBanner
          locale={locale}
          message={syncError}
          rateLimited={syncErrorRateLimited}
          retryAt={syncErrorRetryAt}
          retrying={syncRetrying}
          onRetry={onSync}
          onDismiss={() => onDismissSyncError?.()}
          title={syncErrorTitle}
        />
      )}

      <PullRefreshIndicator
        rootRef={rootRef}
        blocked={Boolean(drawerOpen || digestOpen || zenOpen || sheet || syncRetrying || refreshingTrending)}
        locale={locale}
        onRefresh={onPullRefresh}
      />

      {/* Both scroll away below the sticky header. The tools always share one row, so the list
          starts at the same height in every language. The checklist joins them on a wide page
          while it is folded. */}
      {!phone && demoBanner}
      {!phone && tools}

      {/* Filters stay in reach: they stick right under the 96px page header */}
      <div
        ref={toolbarRef}
        data-testid="explore-toolbar"
        className="explore-toolbar sticky-chrome sticky top-24 z-[19]"
        style={{ boxShadow: "inset 0 -1px 0 var(--divider)" }}
      >
        {phone ? (
          <ExploreMobileBar
            locale={locale}
            query={query}
            onQueryChange={handleQueryChange}
            searchInputRef={searchInputRef}
            filterCount={filterCount}
            openSheet={sheet}
            onOpenFilters={() => setSheet("filters")}
            onOpenMore={() => setSheet("more")}
          />
        ) : (
          <div className="page-shell">
            <ExploreFilterBar
              locale={locale}
              subTab={subTab}
              trendingScope={trendingScope}
              onSelectTrendingScope={handleSelectTrendingScope}
              trendingGlobalCount={workspace.counts.trending}
              trendingTailoredCount={workspace.counts.trendingTailored}
              sinceDays={sinceDays}
              onSelectSinceDays={(days) => onSettingsChange({ sinceDays: days })}
              onlyNew={onlyNew}
              newSignalCount={newSignalCount}
              onToggleOnlyNew={() => setOnlyNew((prev) => !prev)}
              availableLanguages={availableLanguages}
              language={language}
              onLanguageChange={setLanguage}
              query={query}
              onQueryChange={handleQueryChange}
              searchInputRef={searchInputRef}
              showAdvanced={showAdvanced}
              onToggleAdvanced={() => setShowAdvanced((v) => !v)}
              refreshingTrending={refreshingTrending}
              onRefreshTrending={onRefreshTrending}
            />
            {showAdvanced && subTab !== "trending" && (
              <ExploreThresholds
                locale={locale}
                windowDays={windowDays}
                onWindowDaysChange={(days) => onSettingsChange({ windowDays: days })}
                minTastemakers={minTastemakers}
                onMinTastemakersChange={(count) => onSettingsChange({ minTastemakers: count })}
                maxGemStars={maxGemStars}
                onMaxGemStarsChange={(stars) => onSettingsChange({ maxGemStars: stars })}
              />
            )}
          </div>
        )}
      </div>

      {/* Open Architectural Hairline Ledger directly on --bg */}
      <div
        {...tabPanelProps("explore", subTab)}
        className={`page-shell ${showBatch ? "pb-24" : "pb-16"}`}
      >
        {/* A phone keeps them in the filter sheet; only one person's signals must show for itself */}
        {(!phone || curator) && presets}
        {visibleRows.length === 0 ? (
          <ExploreEmptyState
            locale={locale}
            subTab={subTab}
            trendingScope={trendingScope}
            language={language}
            query={deferredQuery || curator}
            eventsCount={state.events.length}
            liveMode={state.config.mode === "live"}
            hasGithubToken={hasGithubToken}
            onGoSettings={onGoSettings}
            myReposCount={myRepos.size}
            keptReposCount={keptRepos.size}
            sinceDays={sinceDays}
            onlyNew={onlyNew && newSignalCount > 0}
            trendingGlobalCount={workspace.counts.trending}
            trendingTailoredCount={workspace.counts.trendingTailored}
            refreshingTrending={refreshingTrending}
            onRefreshTrending={onRefreshTrending}
            onShowGlobal={() => handleSelectTrendingScope("global")}
            onSync={onSync}
            onShowAll={handleShowAll}
            triaged={triaged}
            next={nextSignals}
            onContinue={handleContinue}
            allDone={isEveryTabDone(workspace.counts)}
          />
        ) : (
          <>
            {/* Screen-reader status: the current keyboard selection */}
            <p className="sr-only" role="status">
              {liveMessage}
            </p>
            {/* Visible feedback for shortcuts that cannot be applied right now */}
            {shortcutNotice && (
              <p
                data-testid="explore-shortcut-notice"
                role="status"
                className="m-0 py-2 text-[12px]"
                style={{ color: "var(--ink-muted)" }}
              >
                {shortcutNotice}
              </p>
            )}
            <p id="explore-list-hint" className="sr-only">
              {t(locale, "explore.listHint")}
            </p>
            <ul
              ref={listRef}
              tabIndex={0}
              role="list"
              data-density={density}
              data-batch={showBatch ? "true" : "false"}
              onBlur={(ev) => delete ev.currentTarget.dataset.quietFocus}
              className="group/list m-0 list-none p-0 data-[quiet-focus]:!outline-none"
              aria-label={`${t(locale, "explore.title")} · ${t(locale, TAB_LABEL_KEYS[subTab])}`}
              aria-describedby="explore-list-hint"
            >
              {displayedRows.map((row, idx) => (
                <Fragment key={row.repoFullName}>
                  {showRest && idx === leadsShown && restDivider}
                  <RepoRow
                    locale={locale}
                    row={row}
                    index={idx}
                    totalCount={visibleRows.length}
                    isSelected={idx === selectedIndex}
                    isNew={newRepoKeySet.has(row.repoFullName.toLowerCase())}
                    isLead={scope.leads.has(row.repoFullName)}
                    quietNew={scope.quietNew}
                    days={trackDays(sinceDays)}
                    rateShare={rateShare(row.starsPerDay ?? 0, scope.maxRate)}
                    isHot={scope.hot.has(row.repoFullName)}
                    onPointerMove={handleRowPointerMove}
                    registerRow={registerRow}
                    onOpenDrawer={handleOpenDrawer}
                    onDecide={handleDecide}
                    isChecked={checked.has(row.repoFullName)}
                    onToggleChecked={!phone || showBatch ? handleToggleChecked : undefined}
                    phone={phone}
                    touch={touch}
                    avatarUrls={avatarUrls}
                    getCuratorPreview={getCuratorPreview}
                    onFilterByCurator={filterByCurator}
                    starSync={
                      state.decisions[row.repoFullName]?.decision === "keep"
                        ? starSyncStatus?.[row.repoFullName]
                        : undefined
                    }
                    onRetryStarSync={onRetryStarSync ? handleRetryStarSync : undefined}
                  />
                </Fragment>
              ))}
            </ul>

            {remainingRows > 0 && (
              <div ref={endRef} className="flex flex-col items-center gap-2 pt-6">
                <button
                  type="button"
                  onClick={showMore}
                  className="btn-secondary px-4 py-2 text-[12.5px]"
                >
                  {t(locale, "explore.pager.more", { count: Math.min(ROW_PAGE_SIZE, remainingRows) })}
                </button>
                <span
                  className="tabular text-[11.5px]"
                  style={{ color: "var(--ink-muted)" }}
                  aria-live="polite"
                >
                  {t(locale, "explore.pager.shown", {
                    shown: displayedRows.length,
                    total: visibleRows.length,
                  })}
                </span>
              </div>
            )}

            {showBatch && (
              <BatchActionBar
                locale={locale}
                count={checked.size}
                onKeep={() => handleBatchDecide("keep")}
                onSkip={() => handleBatchDecide("skip")}
                onSelectAll={() => setChecked((prev) => addSelected(prev, visibleNames))}
                onClear={clearChecked}
              />
            )}
          </>
        )}
      </div>
      {phone && demoBanner}

      {phone && sheet && (
        <AppErrorBoundary locale={locale} onClose={() => setSheet(null)}>
          <Suspense fallback={null}>
            {sheet === "filters" ? (
              <ExploreFilterSheet
                locale={locale}
                value={{ ...settings, trendingScope, onlyNew, language }}
                trending={trending}
                defaultMaxGemStars={defaultMaxGemStars}
                newSignalCount={newSignalCount}
                availableLanguages={availableLanguages}
                presets={!curator && presets}
                onApply={applySheet}
                onClose={() => setSheet(null)}
              />
            ) : (
              <ExploreMoreSheet
                locale={locale}
                onClose={() => setSheet(null)}
                onUndo={onUndoLast}
                onSelect={visibleRows.length > 0 ? leaving(() => setSelecting(true)) : undefined}
                summary={
                  missingSummaryRepos.length > 0
                    ? {
                        label: summarizing.active
                          ? t(locale, "explore.summarizingProgress", {
                              done: summarizing.done,
                              total: summarizing.total,
                            })
                          : t(locale, "explore.fillSummaries", { count: missingSummaryRepos.length }),
                        disabled: summarizing.active,
                        onStart: () => onSummarizeVisible(missingSummaryRepos.slice(0, 20)),
                      }
                    : undefined
                }
                refresh={
                  trending ? { busy: refreshingTrending, onStart: onRefreshTrending } : undefined
                }
                density={density}
                onDensityChange={onDensityChange}
                tools={tools}
              />
            )}
          </Suspense>
        </AppErrorBoundary>
      )}
    </div>
  );
}
