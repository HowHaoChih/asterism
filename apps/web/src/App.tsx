import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CheckCircle, MagnifyingGlass, WarningCircle, X } from "@phosphor-icons/react";
import {
  daysAgoIso,
  type Affinity,
  type DecisionKind,
  type Repo,
  type SkipReasonCode,
  type SupportedLocale,
} from "@asterism/core";
import {
  isTauriRuntime,
  listenDesktopTrayActions,
  setDesktopGlobalShortcut,
  setDesktopTraySummary,
  setDesktopUnreadBadge,
  setDesktopWindowTheme,
  type DesktopTrayAction,
} from "./adapters/tauri";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import {
  CommandPalette,
  isPaletteShortcut,
  viewShortcutAction,
  type FontActionId,
  type PaletteActionId,
} from "./components/CommandPalette";
import {
  readListDensity,
  writeListDensity,
  type ListDensity,
} from "./components/ListDensityToggle";
import { SafetyConfirmDialog } from "./components/SafetyConfirmDialog";
import { AppShellSkeleton, PageSkeleton } from "./components/ShellSkeleton";
import { Sidebar, SkipLink, type NavTab } from "./components/Sidebar";
import { useBackHistory, useBackLayer } from "./hooks/useBackNavigation";
import { useDialogFocus } from "./hooks/useDialogFocus";
import { usePhoneLayout, useTouchUi } from "./hooks/useTouchUi";
import { useShareIngress } from "./hooks/useShareIngress";
import { useCaptureDrafts } from "./hooks/useCaptureDrafts";
import { useDesktopQuickCapture } from "./hooks/useDesktopQuickCapture";
import { useCuratorPreview } from "./hooks/useCuratorPreview";
import { useStableCallback } from "./hooks/useStableCallback";
import { useAppearance } from "./hooks/useAppearance";
import {
  FONT_SIZE_COPY,
  fontScalePercent,
  fontSizeShortcut,
  stepFontScale,
  type FontScalePreset,
} from "./lib/appearancePreferences";
import { useReadingQueue } from "./hooks/useReadingQueue";
import { useSignalWatchlist } from "./hooks/useSignalWatchlist";
import { createTranslator, t, type MessageKey } from "./i18n";
import { SHORTCUT_STUDIO_LABEL } from "./lib/curationLabels";
import { lazyView, preloadLazyViews } from "./lib/lazyView";
import { ghostExit, prefersReducedMotion } from "./lib/motion";
import { completeOnboardingStep, type OnboardingStepId } from "./lib/onboarding";
import { isApplePlatform, mobilePlatform } from "./lib/platform";
import { installVirtualKeyboardWatcher } from "./lib/virtualKeyboard";
import {
  readThemePreference,
  writeThemePreference,
  type ThemePreference,
} from "./lib/themePreference";
import { resolveTopicFilter, type TopicFilter } from "./lib/topicFilter";
import type { QuickCaptureInput } from "./store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "./store/starCollections";
import { useAsterism, type ToastMessage } from "./store/useAsterism";
import { GIST_AUTO_CHECK, hasVerifiedGistWrite } from "./store/gistAutoStatus";
import {
  isErrorToast,
  isToastPaused,
  reduceToastPause,
  toastLiveRegionProps,
  type ToastPauseState,
} from "./lib/toast";
import { ExploreView, ZEN_LABELS } from "./views/ExploreView";
import {
  analyzeBaseState,
  buildExploreWorkspace,
  computeConsensusSignal,
  computeGemSignal,
  computeTrendingSignal,
  resolveSharedRepoEventIndex,
  resolveSharedTasteProfile,
  selectNavCounts,
  type SharedRepoEventIndex,
  type SharedTasteProfile,
} from "./views/explore/derive";
import { filterShortcutsForTab } from "./views/explore/shortcutScope";
import { useTasteSignal, whenIdle } from "./views/explore/useTasteSignal";
import type {
  DrawerNavigator,
  ExploreSettings,
  ExploreSubTab,
  TrendingScope,
} from "./views/explore/types";
import { aggregateStarredBy, type StarManagerActions } from "./views/library/model";
import { useSettingsEntry } from "./views/settings/settingsLocation";
import { useLibraryViewSlice, usePeopleViewSlice } from "./views/viewSlices";

// Not needed for the first screen. The command palette and the shortcut sheet stay in the main
// chunk: keys pressed right after they open must not get lost.
const LibraryView = lazyView(() => import("./views/LibraryView").then((m) => m.LibraryView));
const PeopleView = lazyView(() => import("./views/PeopleView").then((m) => m.PeopleView));
const SettingsView = lazyView(() => import("./views/SettingsView").then((m) => m.SettingsView));
const SyncFolderRuntime = lazy(() => import("./store/SyncFolderRuntime"));
const GistAutoSyncRuntime = lazyView(() => import("./store/GistAutoSyncRuntime").then((m) => m.GistAutoSyncRuntime));
const TriageDrawer = lazyView(() =>
  import("./components/TriageDrawer").then((m) => m.TriageDrawer),
);

const CollectionPackHost = lazyView(() =>
  import("./components/CollectionPackHost").then((m) => m.CollectionPackHost),
);

const ArticleScoutHost = lazyView(() =>
  import("./components/ArticleScoutHost").then((m) => m.ArticleScoutHost),
);
const QuickCaptureHost = lazyView(() =>
  import("./components/QuickCaptureHost").then((m) => m.QuickCaptureHost),
);
const ReadingQueueHost = lazyView(() =>
  import("./components/ReadingQueueHost").then((m) => m.ReadingQueueHost),
);
const SignalWatchlistHost = lazyView(() =>
  import("./components/SignalWatchlistHost").then((m) => m.SignalWatchlistHost),
);
const NotesJournalSearchHost = lazyView(() =>
  import("./components/NotesJournalSearchHost").then((m) => m.NotesJournalSearchHost),
);
const KeyboardShortcutsStudioHost = lazyView(() =>
  import("./components/KeyboardShortcutsStudioHost").then((m) => m.KeyboardShortcutsStudioHost),
);
const CurationHabitStudioHost = lazyView(() =>
  import("./components/CurationHabitStudioHost").then((m) => m.CurationHabitStudioHost),
);
const WeeklyReviewHost = lazyView(() =>
  import("./components/WeeklyReviewHost").then((m) => m.WeeklyReviewHost),
);
const SinceLastVisitHost = lazyView(() =>
  import("./components/SinceLastVisitHost").then((m) => m.SinceLastVisitHost),
);
const StarterPacksHost = lazyView(() =>
  import("./components/StarterPacksHost").then((m) => m.StarterPacksHost),
);
const RetrospectiveHost = lazyView(() =>
  import("./components/RetrospectiveHost").then((m) => m.RetrospectiveHost),
);

type LocaleText = Record<SupportedLocale, string>;

/** Results of a capture; `{tab}` is where to find them, as the UI names it. */
const CAPTURE_TOAST: Record<"library" | "explore" | "existing", LocaleText> = {
  library: {
    "zh-TW": "已收錄 {count} 個專案到「{tab}」",
    "zh-CN": "已收录 {count} 个项目到“{tab}”",
    en: "Saved to {tab}: {count}",
    ja: "{count} 件を「{tab}」に追加しました",
    ko: "저장소 {count}개를 ‘{tab}’에 추가했습니다",
  },
  explore: {
    "zh-TW": "已將 {count} 個專案加入探索的「{tab}」，等你決定",
    "zh-CN": "已将 {count} 个项目加入探索的“{tab}”，等你决定",
    en: "Queued in Explore under “{tab}”: {count}",
    ja: "{count} 件を「{tab}」に追加しました",
    ko: "저장소 {count}개를 ‘{tab}’ 탭에 추가했습니다",
  },
  existing: {
    "zh-TW": "這些專案先前都已加入，沒有重複收錄",
    "zh-CN": "这些项目之前都已加入，没有重复收录",
    en: "Already there, so nothing was added twice",
    ja: "すべて追加済みのため、重複して登録していません",
    ko: "이미 추가된 저장소라 중복으로 등록하지 않았습니다",
  },
};

type ShortcutGroupId = "navigate" | "triage" | "library" | "people" | "drawer" | "global";

/** `keys` lists alternatives; a combination such as "Shift+J" renders as adjacent keycaps. */
interface ShortcutItem {
  keys: string[];
  desc: MessageKey | LocaleText;
}

const SHORTCUT_GROUPS: Array<{
  id: ShortcutGroupId;
  titleKey: MessageKey;
  /** The view that owns these keys; the group is only listed there. */
  tab?: NavTab;
  items: ShortcutItem[];
}> = [
  {
    id: "navigate",
    titleKey: "shortcuts.groupNavigate",
    items: [
      { keys: ["J", "K"], desc: "shortcuts.navWithArrows" },
      { keys: ["Enter"], desc: "shortcuts.openDrawer" },
      { keys: ["O"], desc: "shortcuts.openGithub" },
      { keys: ["N"], desc: "shortcuts.onlyNew" },
      { keys: ["/"], desc: "shortcuts.search" },
    ],
  },
  {
    id: "triage",
    titleKey: "shortcuts.groupTriage",
    items: [
      { keys: ["S"], desc: "shortcuts.keep" },
      { keys: ["X"], desc: "shortcuts.skip" },
      { keys: ["Z"], desc: "shortcuts.undo" },
      {
        keys: ["F"],
        desc: ZEN_LABELS,
      },
      { keys: ["V"], desc: "shortcuts.batchSelect" },
      { keys: ["Shift+J", "Shift+K"], desc: "shortcuts.batchExtend" },
    ],
  },
  {
    id: "library",
    titleKey: "nav.library",
    tab: "library",
    items: [
      { keys: ["J", "K"], desc: "shortcuts.navWithArrows" },
      { keys: ["1–4"], desc: "shortcuts.libraryStage" },
      { keys: ["L"], desc: "shortcuts.libraryLists" },
      { keys: ["N"], desc: "shortcuts.libraryNote" },
      { keys: ["V", "Space"], desc: "shortcuts.batchSelect" },
      { keys: ["Enter"], desc: "shortcuts.openDrawer" },
      { keys: ["O"], desc: "shortcuts.openGithub" },
      { keys: ["/"], desc: "shortcuts.search" },
    ],
  },
  {
    id: "people",
    titleKey: "nav.people",
    tab: "people",
    items: [
      { keys: ["J", "K"], desc: "shortcuts.navWithArrows" },
      { keys: ["O"], desc: "shortcuts.peopleProfile" },
      { keys: ["A"], desc: "shortcuts.peopleAdd" },
    ],
  },
  {
    id: "drawer",
    titleKey: "shortcuts.drawerHeading",
    items: [
      { keys: ["J", "K"], desc: "shortcuts.navWithArrows" },
      { keys: ["S", "X"], desc: "shortcuts.drawerDecide" },
      { keys: ["Shift+X"], desc: "shortcuts.drawerReason" },
      { keys: ["N", "T"], desc: "shortcuts.drawerNotes" },
      { keys: ["F"], desc: "shortcuts.drawerFocusReading" },
    ],
  },
  {
    id: "global",
    titleKey: "shortcuts.groupGlobal",
    items: [
      { keys: [isApplePlatform() ? "⌘+K" : "Ctrl+K"], desc: "shortcuts.commandPalette" },
      { keys: [isApplePlatform() ? "⌥+1–4" : "Alt+1–4"], desc: "app.switchViewShortcut" },
      { keys: [isApplePlatform() ? "⌥+= / - / 0" : "Alt+= / - / 0"], desc: "app.fontSizeShortcut" },
      { keys: ["Esc"], desc: "shortcuts.close" },
    ],
  },
];

const TOAST_DURATION_MS = 5000;
const TOAST_ACTION_DURATION_MS = 6500;
/** Without a keyboard there is no Z, so the pill is the quickest way to undo. */
const TOAST_ACTION_TOUCH_DURATION_MS = 8000;
const TOAST_ERROR_DURATION_MS = 9000;
/** Decisions of one kind made within this gap share a single toast. */
const DECISION_RUN_GAP_MS = 3000;

/** Consecutive decisions of one kind; `repos` is oldest first and has no duplicates. */
interface DecisionRun {
  id: string;
  kind: DecisionKind;
  repos: string[];
  at: number;
}

/** What the toast shows: the store's message, or the run it was folded into. */
interface ShownToast extends ToastMessage {
  /** Same key, same pill: its text changes in place and the entrance does not replay. */
  pillKey: number | string;
  run?: DecisionRun;
}

function extendDecisionRun(run: DecisionRun | null, repo: string, kind: DecisionKind): DecisionRun {
  const at = Date.now();
  if (!run || run.kind !== kind || at - run.at > DECISION_RUN_GAP_MS) {
    return { id: `run-${at}`, kind, repos: [repo], at };
  }
  return { ...run, repos: [...run.repos.filter((name) => name !== repo), repo], at };
}

const RECENT_REPO_LIMIT = 3;

/** 28px square; `.btn-ghost` is unlayered, so its padding is reset inline at each use. */
const ICON_BUTTON_CLASS =
  "btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10";

/** Shared empty array so a missing affinity list keeps a stable identity. */
const EMPTY_AFFINITIES: Affinity[] = [];


type Theme = "dark" | "light";

function systemTheme(): Theme {
  try {
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
  } catch {
    // ignore
  }
  return "dark";
}

/** The tooltip can stand for hours, so it names the time of the last sync, not its age. */
function trayStatusText(
  locale: SupportedLocale,
  syncFailed: boolean,
  lastSyncedAt: string | null | undefined,
): string | undefined {
  if (syncFailed) return t(locale, "sidebar.syncFailed");
  const at = lastSyncedAt ? new Date(lastSyncedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return undefined;
  const time = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(at);
  return `${t(locale, "sidebar.lastSync")} ${time}`;
}

function isFormField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(
    el &&
      (el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        el.isContentEditable),
  );
}

function ShortcutsDialog({
  locale,
  onClose,
  onOpenStudio,
  activeTab,
}: {
  locale: SupportedLocale;
  onClose: () => void;
  /** Leaves this sheet for the searchable list of every shortcut. */
  onOpenStudio: () => void;
  /** The panel is global, but most keys only work in one view. */
  activeTab: NavTab;
}) {
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });

  // Only list the shortcuts that are actually live on the current tab.
  const groups = SHORTCUT_GROUPS.map((group) => ({
    ...group,
    items: group.tab
      ? group.items.filter(() => group.tab === activeTab)
      : group.id === "drawer"
        ? group.items
        : filterShortcutsForTab(group.items, activeTab === "explore"),
  })).filter((group) => group.items.length > 0);

  return (
    <div
      ref={panelRef}
      className="drawer-backdrop fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-label={t(locale, "shortcuts.title")}
    >
      <div
        className="dialog-surface flex max-h-[calc(100dvh-48px)] w-full max-w-[640px] flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex h-12 shrink-0 items-center justify-between border-b pl-5 pr-3"
          style={{ borderColor: "var(--divider)" }}
        >
          <h2 className="heading-section m-0 mr-auto">{t(locale, "shortcuts.title")}</h2>
          <button
            type="button"
            onClick={onOpenStudio}
            data-testid="open-shortcut-studio"
            className={ICON_BUTTON_CLASS}
            style={{ padding: 0 }}
            aria-label={SHORTCUT_STUDIO_LABEL[locale]}
            title={SHORTCUT_STUDIO_LABEL[locale]}
          >
            <MagnifyingGlass size={15} weight="regular" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className={ICON_BUTTON_CLASS}
            style={{ padding: 0 }}
            aria-label={t(locale, "app.close")}
          >
            <X size={15} weight="regular" />
          </button>
        </div>
        <div
          // The keys are what this sheet is about, so a touch screen shows them too.
          data-keycaps="keep"
          className="grid min-h-0 flex-1 gap-x-8 gap-y-6 overflow-y-auto overscroll-contain p-5 sm:grid-cols-2"
        >
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`shortcuts-group-${group.id}`}>
              <h3
                id={`shortcuts-group-${group.id}`}
                className="m-0 pb-1 text-[12px] font-[550]"
                style={{ color: "var(--ink-muted)" }}
              >
                {t(locale, group.titleKey)}
              </h3>
              {group.items.map(({ keys, desc }) => (
                <div
                  key={keys.join()}
                  className="flex min-h-7 items-center justify-between gap-3 py-0.5 text-[13px] leading-snug"
                >
                  <span style={{ color: "var(--ink-secondary)" }}>
                    {typeof desc === "string" ? t(locale, desc) : desc[locale]}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-2">
                    {keys.map((combo) => (
                      <span key={combo} className="inline-flex items-center gap-1">
                        {combo.split("+").map((key) => (
                          <kbd key={key} className="kbd-key">
                            {key}
                          </kbd>
                        ))}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Bolds the repository name inside a localized toast sentence. */
function ToastText({ text, repo }: { text: string; repo?: string }) {
  const at = repo ? text.indexOf(repo) : -1;
  if (!repo || at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-[550]">{repo}</span>
      {text.slice(at + repo.length)}
    </>
  );
}

/** "Saved 4 repositories": only the number moves when the run grows. */
function RunToastText({ locale, run }: { locale: SupportedLocale; run: DecisionRun }) {
  const [before, after = ""] = t(
    locale,
    run.kind === "keep" ? "toast.keptCount" : "toast.skippedCount",
  ).split("{count}");
  return (
    <>
      {before}
      <span key={run.repos.length} className="count-tick tabular font-[550]">
        {run.repos.length}
      </span>
      {after}
    </>
  );
}

function ToastAction({
  label,
  shortcut,
  onClick,
}: {
  label: string;
  shortcut?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="btn-ghost h-7 shrink-0 [@media(hover:none)]:h-10"
      style={{ padding: "0 8px", color: "var(--ink)", fontWeight: 550 }}
    >
      {label}
      {shortcut && (
        <kbd className="kbd-key" aria-hidden="true">
          {shortcut}
        </kbd>
      )}
    </button>
  );
}

/**
 * Runs the effects of the view it is mounted with before that view is painted. React would leave
 * them for later, and a key pressed in between found the list on screen but nobody listening.
 * A state change made in a layout effect makes React run all waiting effects first.
 */
function EffectsBeforePaint() {
  const [, settle] = useState(false);
  useLayoutEffect(() => settle(true), []);
  return null;
}

/** The outer boundary covers the shell itself; the ones inside keep it usable. */
export function App() {
  return (
    <AppErrorBoundary>
      <AppShell />
    </AppErrorBoundary>
  );
}

function AppShell() {
  const app = useAsterism();
  const locale = app.uiLanguage;
  const [activeTab, setActiveTab] = useSettingsEntry();
  const [personTargetRequest, setPersonTargetRequest] = useState<{
    login: string;
    sequence: number;
  } | null>(null);
  const personTargetSequence = useRef(0);
  const handlePersonTargetHandled = useCallback((sequence: number) => {
    setPersonTargetRequest((request) =>
      request?.sequence === sequence ? null : request,
    );
  }, []);
  useEffect(() => {
    if (activeTab !== "people") setPersonTargetRequest(null);
  }, [activeTab]);
  // Lifted Explore controls so rows, tab counts and sidebar badges share the
  // exact same thresholds and one signal calculation.
  const [exploreSubTab, setExploreSubTab] = useState<ExploreSubTab>("consensus");
  const [exploreTrendingScope, setExploreTrendingScope] = useState<TrendingScope>("global");
  const [exploreSettingsInput, setExploreSettingsInput] = useState<
    Omit<ExploreSettings, "maxGemStars"> & { maxGemStars: number | null }
  >({
    sinceDays: 90,
    windowDays: 14,
    minTastemakers: 2,
    maxGemStars: null,
  });
  const exploreSettings = useMemo<ExploreSettings>(
    () => ({
      ...exploreSettingsInput,
      maxGemStars: exploreSettingsInput.maxGemStars ?? app.state.config.gems.maxStars,
    }),
    [exploreSettingsInput, app.state.config.gems.maxStars],
  );
  // Until the user picks a theme explicitly we follow the OS preference (and keep following it).
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => readThemePreference());
  const [osTheme, setOsTheme] = useState<Theme>(systemTheme);
  const theme: Theme = themePreference === "system" ? osTheme : themePreference;
  const changeTheme = useCallback((next: ThemePreference) => {
    setThemePreference(next);
    writeThemePreference(next);
  }, []);
  const [appearance, changeAppearance] = useAppearance(theme);
  const [drawerState, setDrawerState] = useState<{
    repoFullName: string;
    starredBy: Array<{ login: string; starredAt: string }>;
    /** Opened from the command palette: not tied to the Explore list's J/K order. */
    standalone?: boolean;
  } | null>(null);
  // Mounted on first use, then kept: its exit animation and focus return need the closed drawer.
  const [drawerMounted, setDrawerMounted] = useState(false);
  if (drawerState && !drawerMounted) setDrawerMounted(true);
  /** The drawer's wide reading layout. Toggled by its header button, F, or the palette. */
  const [focusReading, setFocusReading] = useState(false);
  // A closing drawer returns to the standard width; a palette toggle beforehand still
  // applies to the next drawer that opens.
  useEffect(() => {
    if (!drawerState) setFocusReading(false);
  }, [drawerState]);
  const [drawerNav, setDrawerNav] = useState<DrawerNavigator | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  useEffect(() => {
    if (showPalette) completeOnboardingStep("try_command_search");
  }, [showPalette]);
  /** The open Collection Pack studio; without names it exports the whole library. */
  const [pack, setPack] = useState<{ fullNames?: string[] } | null>(null);
  const [tool, setTool] = useState<
    | "capture"
    | "scout"
    | "queue"
    | "watchlist"
    | "notes"
    | "recap"
    | "shortcut-studio"
    | "habit-studio"
    | "weekly-review"
    | "since-last-visit"
    | "starter-packs"
    | null
  >(null);
  const readingQueue = useReadingQueue();
  /** A dialog that lives in a view, asked for in the palette before that view is there. */
  const [requested, setRequested] = useState<"zen" | "passport" | null>(null);
  const clearRequest = useCallback(() => setRequested(null), []);
  // One setting for both lists.
  const [density, setDensity] = useState<ListDensity>(() => readListDensity());
  const handleDensityChange = useCallback((next: ListDensity) => {
    setDensity(next);
    writeListDensity(next);
  }, []);
  // The result of the last Star Lists sync, shown above the library list.
  const [listsStatus, setListsStatus] = useState<string | undefined>(undefined);
  const mainRef = useRef<HTMLElement | null>(null);
  const touchUi = useTouchUi();
  const phoneLayout = usePhoneLayout();

  // What was read last, for "Continue reading" in the command palette. Session only.
  const [recentRepoKeys, setRecentRepoKeys] = useState<string[]>([]);
  const readingRepo = drawerState?.repoFullName;
  useEffect(() => {
    if (!readingRepo) return;
    setRecentRepoKeys((prev) =>
      [readingRepo, ...prev.filter((key) => key !== readingRepo)].slice(0, RECENT_REPO_LIMIT),
    );
  }, [readingRepo]);

  // Toast: render from a local copy so hover / focus can pause auto-dismiss.
  const [shownToast, setShownToast] = useState<ShownToast | null>(null);
  const toastPillRef = useRef<HTMLDivElement | null>(null);
  const decisionRunRef = useRef<DecisionRun | null>(null);
  // Hover and focus are tracked separately so the timer only resumes once both are released.
  const [toastPause, setToastPause] = useState<ToastPauseState>({
    hovered: false,
    focused: false,
  });
  const toastPaused = isToastPaused(toastPause);

  // Back closes overlays first (see useDialogFocus), then returns to the home view.
  useBackHistory();
  useBackLayer(activeTab !== "explore", () => setActiveTab("explore"), "view");
  useEffect(() => installVirtualKeyboardWatcher(window), []);

  // Before paint: a new view must never flash at the previous view's scroll offset.
  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    // The browser's own bar continues what lies below it, also when the theme is not the system's.
    const frame = getComputedStyle(root).getPropertyValue("--system-bar-bg").trim();
    if (!frame) return;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
      meta.setAttribute("content", frame);
    }
  }, [theme, phoneLayout]);

  // The native title bar. The window starts dark and its theme decides what the media query
  // below reports, so an unset preference must go out as "system", never as the resolved value.
  useEffect(() => {
    void setDesktopWindowTheme(themePreference);
  }, [themePreference]);

  useEffect(() => {
    if (themePreference !== "system" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setOsTheme(mq.matches ? "dark" : "light");
    // The system can have changed while a chosen theme was in use.
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [themePreference]);

  const handleToggleTheme = useCallback(
    () => changeTheme(theme === "dark" ? "light" : "dark"),
    [theme, changeTheme],
  );

  // Global '?' shortcut (Escape is owned by each dialog through useDialogFocus)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat) return;
      if (ev.key === "?" && !isFormField(ev.target)) {
        // The command palette owns the keyboard while it is open.
        if (document.querySelector('[data-testid="command-palette"]')) return;
        ev.preventDefault();
        // The sheet takes the place of the studio instead of opening behind it.
        setTool((open) => (open === "shortcut-studio" ? null : open));
        setShowShortcuts((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Global Cmd/Ctrl+K. Works from buttons and text fields alike, but never stacks the
  // palette on top of another modal (drawer, shortcut sheet, confirmation).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || !isPaletteShortcut(ev)) return;
      // Also stops the browser's own Ctrl+K (address-bar search).
      ev.preventDefault();
      if (ev.repeat) return;
      setShowPalette((open) => !open && !document.querySelector('[aria-modal="true"]'));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Font size: from the palette and from Alt with =, - or 0. The toast names the new size.
  const changeFontSize = useStableCallback((what: "larger" | "smaller" | "reset" | FontScalePreset) => {
    const fontScale =
      what === "larger" || what === "smaller"
        ? stepFontScale(appearance.fontScale, what === "larger" ? 1 : -1)
        : what === "reset"
          ? "default"
          : what;
    changeAppearance({ ...appearance, fontScale });
    const copy = FONT_SIZE_COPY[locale] ?? FONT_SIZE_COPY.en;
    app.showToast(`${copy.title}: ${copy.names[fontScale]} (${fontScalePercent(fontScale)})`);
  });
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const what = fontSizeShortcut(ev);
      if (!what || ev.defaultPrevented || ev.repeat || isFormField(ev.target)) return;
      ev.preventDefault();
      changeFontSize(what);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeFontSize]);

  // Global Alt+1–4: the four views. The open palette handles the same keys itself.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const view = viewShortcutAction(ev);
      if (!view || ev.defaultPrevented || ev.repeat || isFormField(ev.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      ev.preventDefault();
      setActiveTab(view.slice("view:".length) as NavTab);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Native window title and tray tooltip mirror the unread signal count (no-op in the browser).
  const newCount = (app.state.newSignalRepos ?? app.state.newRepoKeys ?? []).length;
  useEffect(() => {
    if (app.hydrated) void setDesktopUnreadBadge(newCount);
  }, [app.hydrated, newCount]);

  const trayStatus = trayStatusText(
    locale,
    Boolean(app.lastSyncError),
    // The demo snapshot carries a made-up sync time.
    app.state.config.mode === "live" ? app.state.config.lastSyncedAt : null,
  );
  const pendingTraySummary = useRef(Promise.resolve());
  useEffect(() => {
    if (!app.hydrated) return;
    // Keep a native write already in flight from overwriting a newer language selection.
    let current = true;
    pendingTraySummary.current = pendingTraySummary.current.then(async () => {
      if (current) await setDesktopTraySummary(newCount, trayStatus, locale);
    });
    return () => { current = false; };
  }, [app.hydrated, newCount, trayStatus, locale]);

  // Rust registers no shortcut at launch, so the stored one is set again once per start. Later
  // changes are registered where they are made.
  const storedShortcutRef = useRef(app.state.config.desktopGlobalShortcut);
  storedShortcutRef.current = app.state.config.desktopGlobalShortcut;
  useEffect(() => {
    const shortcut = storedShortcutRef.current;
    // A shortcut can arrive with a state synced or restored from a computer.
    if (!app.hydrated || !shortcut || !isTauriRuntime() || mobilePlatform()) return;
    void setDesktopGlobalShortcut(shortcut).then((result) => {
      if (!result.ok) console.warn(`[asterism] global shortcut not registered: ${result.code}`);
    });
  }, [app.hydrated]);

  // Once the first screen is up, fetch the rest so that every later view opens at once.
  useEffect(() => {
    if (app.hydrated) return whenIdle(() => void preloadLazyViews());
  }, [app.hydrated]);

  // Toast lifecycle
  useEffect(() => {
    const toast = app.toast;
    if (!toast) return;
    if (toast.undoRunId) {
      const run = decisionRunRef.current;
      const repo = run?.repos.at(-1);
      if (run?.id === toast.undoRunId && repo) {
        const text = t(locale, run.kind === "keep" ? "toast.keptRepo" : "toast.skippedRepo", { repo });
        setShownToast({ ...toast, text, undoRepo: repo, run, pillKey: run.id });
      }
      return;
    }
    // A decision, or a later update about its repository (e.g. the star reached GitHub).
    const run = toast.persist ? null : decisionRunRef.current;
    if (run && toast.undoRepo && run.repos.includes(toast.undoRepo)) {
      setShownToast({ ...toast, run, pillKey: run.id });
      return;
    }
    // Anything else, an undo included, ends the run.
    decisionRunRef.current = null;
    setShownToast({ ...toast, pillKey: toast.starRecovery ?? toast.id });
    // `locale` only words the message; switching language must not bring an old toast back.
  }, [app.toast]);

  /** The pill unmounts at once; a copy drops 8px and fades. */
  const hideToast = useCallback(() => {
    ghostExit(toastPillRef.current, [
      { opacity: 1, transform: "translateY(0)" },
      { opacity: 0, transform: "translateY(8px)" },
    ]);
    decisionRunRef.current = null;
    setShownToast(null);
  }, []);

  useEffect(() => {
    if (!shownToast) {
      setToastPause((state) => reduceToastPause(state, { type: "hover", value: false }));
      setToastPause((state) => reduceToastPause(state, { type: "focus", value: false }));
      return;
    }
    if (toastPaused) return;
    // Persistent toasts (e.g. sync failures) stay until the user dismisses them.
    if (shownToast.persist) return;
    const duration = isErrorToast(shownToast.text)
      ? TOAST_ERROR_DURATION_MS
      : shownToast.undoRepo
        ? touchUi
          ? TOAST_ACTION_TOUCH_DURATION_MS
          : TOAST_ACTION_DURATION_MS
        : TOAST_DURATION_MS;
    const id = window.setTimeout(hideToast, duration);
    return () => window.clearTimeout(id);
  }, [shownToast, toastPaused, hideToast, touchUi]);

  const { dismissToast } = app;
  const restoreStarRetryFocus = useCallback(() => {
    if (!shownToast?.starRecovery || !toastPillRef.current?.contains(document.activeElement)) return;
    for (const control of ["failed", "pending", "sync"]) {
      const target = mainRef.current?.querySelector<HTMLButtonElement>(
        `button[data-star-retry-focus="${control}"]:not(:disabled):not([aria-disabled="true"])`,
      );
      if (target) {
        target.focus({ preventScroll: true });
        break;
      }
    }
  }, [shownToast?.starRecovery]);
  const handleDismissToast = useCallback(() => {
    restoreStarRetryFocus();
    hideToast();
    dismissToast();
  }, [dismissToast, hideToast, restoreStarRetryFocus]);

  // The focus timer reports the end of a phase while the reader is elsewhere. The notice waits
  // for them, but leaves once the reading queue is open: on a phone it would cover its buttons.
  const queueOpenRef = useRef(false);
  const timerNoticeRef = useRef<string | null>(null);
  const { showToast } = app;
  const handleTimerNotice = useCallback(
    (text: string) => {
      timerNoticeRef.current = text;
      showToast(text, { persist: !queueOpenRef.current });
    },
    [showToast],
  );
  useEffect(() => {
    queueOpenRef.current = tool === "queue";
    if (tool === "queue" && shownToast && shownToast.text === timerNoticeRef.current) {
      handleDismissToast();
    }
  }, [tool]);

  // Shared Explore signals: computed once for Explore rows, People affinities
  // and the sidebar badge. Decisions are overlaid in the cheap selector below,
  // so pressing S / X never re-runs the core pipeline synchronously.
  const { events, repos, decisions } = app.state;
  const decisionsRef = useRef(decisions);
  decisionsRef.current = decisions;
  // One lazy App-level taste profile cache shared by For You/People and Trending.
  // Keyed by state version so tab switches reuse it and decisions stay a cheap
  // overlay (the profile is only rebuilt inside a signal memo when one reruns).
  const tasteProfileRef = useRef<SharedTasteProfile | null>(null);
  // One lazy App-level repo event index shared by consensus, gems and their
  // hidden-tab counts; reused while tastemaker events and excluded repos match.
  const repoEventIndexRef = useRef<SharedRepoEventIndex | null>(null);

  // Stable slices for the memoized views: an unrelated store write (a toast, a sync
  // progress tick) must not invalidate the Library / People views.
  const librarySlice = useLibraryViewSlice(app.state);
  const peopleSlice = usePeopleViewSlice(app.state);

  const analysis = useMemo(
    () => analyzeBaseState(app.state),
    [events, app.state.config.me, app.state.config.tastemakers],
  );

  const repoEventIndex = useMemo(
    () =>
      resolveSharedRepoEventIndex(repoEventIndexRef, {
        events: analysis.tastemakerEvents,
        excludeRepos: analysis.myRepos,
      }),
    [analysis],
  );

  // Anchor relative days to latest event in Demo mode so demo data stays vibrant regardless of clock date
  const anchorDate = useMemo(() => {
    if (app.state.config.mode === "demo" && analysis.latestTimestamp) {
      const parsed = new Date(analysis.latestTimestamp);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }, [analysis.latestTimestamp, app.state.config.mode]);

  const sinceIso = useMemo(
    () =>
      exploreSettings.sinceDays === null
        ? null
        : daysAgoIso(exploreSettings.sinceDays, anchorDate),
    [anchorDate, exploreSettings.sinceDays],
  );

  const getCuratorPreview = useCuratorPreview(app.state, anchorDate);

  const { releaseRadar } = app.state;
  const watchlist = useSignalWatchlist({
    ready: app.hydrated,
    syncing: app.syncProgress.phase === "running",
    locale,
    source: useMemo(
      () => ({
        starEvents: analysis.tastemakerEvents,
        myRepos: analysis.myRepos,
        repos,
        decisions,
        releaseRadar,
        now: anchorDate,
      }),
      [analysis, repos, decisions, releaseRadar, anchorDate],
    ),
  });

  const activeSubTab = activeTab === "explore" ? exploreSubTab : null;
  const consensusActive = activeSubTab === "consensus";
  const gemsActive = activeSubTab === "gems";
  const trendingActive = activeSubTab === "trending";

  const consensusSignal = useMemo(
    () =>
      computeConsensusSignal(
        {
          state: app.state,
          analysis,
          settings: exploreSettings,
          anchorDate,
          sinceIso,
          decisions: decisionsRef.current,
          index: repoEventIndex,
        },
        consensusActive,
      ),
    [
      analysis,
      repoEventIndex,
      anchorDate,
      sinceIso,
      consensusActive,
      exploreSettings.windowDays,
      exploreSettings.minTastemakers,
      app.state.repos,
      app.state.config,
    ],
  );

  const gemSignal = useMemo(
    () =>
      computeGemSignal(
        {
          state: app.state,
          analysis,
          settings: exploreSettings,
          anchorDate,
          sinceIso,
          decisions: decisionsRef.current,
          index: repoEventIndex,
        },
        gemsActive,
      ),
    [
      analysis,
      repoEventIndex,
      anchorDate,
      sinceIso,
      gemsActive,
      exploreSettings.maxGemStars,
      app.state.repos,
      app.state.config,
      app.state.userOrgs,
    ],
  );

  // Every tab reads this one result, so the For You count is the same wherever it is shown.
  const tasteDiff = useTasteSignal({
    ready: app.hydrated,
    state: app.state,
    analysis,
    settings: exploreSettings,
    anchorDate,
    sinceIso,
    decisions,
    profileCache: tasteProfileRef,
    needed: activeTab === "people" || activeSubTab === "for_you",
    forYouOpen: activeSubTab === "for_you",
  });

  const trendingSignal = useMemo(() => {
    const sharedProfile = trendingActive
      ? resolveSharedTasteProfile(tasteProfileRef, {
          state: app.state,
          analysis,
          decisions: decisionsRef.current,
        })
      : null;
    return computeTrendingSignal(
      {
        state: app.state,
        analysis,
        settings: exploreSettings,
        anchorDate,
        sinceIso,
        decisions: decisionsRef.current,
        profile: sharedProfile?.profile,
        profileVersion: sharedProfile?.version,
      },
      trendingActive,
    );
  }, [
    analysis,
    anchorDate,
    trendingActive,
    app.state.config,
    app.state.repos,
    app.state.tasteMemory,
    app.state.trending,
  ]);

  const signals = useMemo(
    () => ({
      analysis,
      ...consensusSignal,
      ...gemSignal,
      tasteDiff,
      ...trendingSignal,
    }),
    [analysis, consensusSignal, gemSignal, tasteDiff, trendingSignal],
  );

  const workspace = useMemo(
    () =>
      buildExploreWorkspace({
        signals,
        state: app.state,
        decisions,
        activeSubTab,
        trendingScope: exploreTrendingScope,
        activeSummaries: app.activeSummaries,
        activeBriefs: app.activeBriefs,
      }),
    [
      signals,
      app.state,
      decisions,
      activeSubTab,
      exploreTrendingScope,
      app.activeSummaries,
      app.activeBriefs,
    ],
  );

  // The People view only needs the taste affinities; keeping the reference stable lets the
  // memoized view bail out while unrelated store writes happen.
  const peopleAffinities = useMemo(
    () => signals.tasteDiff?.affinities ?? EMPTY_AFFINITIES,
    [signals.tasteDiff],
  );

  const navCounts = useMemo(
    () => selectNavCounts(workspace, app.state),
    [workspace, decisions, events, app.state.config.me, app.state.config.tastemakers],
  );

  const handleExploreSettingsChange = useCallback((patch: Partial<ExploreSettings>) => {
    setExploreSettingsInput((prev) => ({ ...prev, ...patch }));
  }, []);

  // Every decision goes through here. Counting calls, not toasts, also covers a batch, whose
  // decisions reach the store in one go and leave only the last toast.
  const handleDecide = useStableCallback(
    (repo: string, kind: DecisionKind, reason?: string, reasonCode?: SkipReasonCode) => {
      decisionRunRef.current = extendDecisionRun(decisionRunRef.current, repo, kind);
      app.decide(repo, kind, reason, reasonCode);
    },
  );

  const handleBatchDecide = useStableCallback((repos: readonly string[], kind: DecisionKind) => {
    for (const repo of repos) decisionRunRef.current = extendDecisionRun(decisionRunRef.current, repo, kind);
    void app.decideBatch(repos, kind);
  });

  const handleToastUndo = () => {
    const repo = shownToast?.undoRepo;
    if (!repo) return;
    const runId = decisionRunRef.current?.id;
    app.undoDecision(() => {
      const run = decisionRunRef.current;
      if (run?.id !== runId) return;
      return {
        repo: run?.repos.at(-1) ?? repo,
        onCommit: () => {
          if (decisionRunRef.current?.id !== runId) return;
          if (run && run.repos.length > 1) {
            decisionRunRef.current = { ...run, repos: run.repos.slice(0, -1) };
            return run.id;
          } else {
            handleDismissToast();
            return false;
          }
        },
      };
    });
  };

  const handleSelectTab = useStableCallback((tab: NavTab, viaPointer: boolean) => {
    // The tab of the current view leads back to its top, as in every phone app.
    if (phoneLayout && tab === activeTab) {
      mainRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
    setActiveTab(tab);
    // Left on the clicked item, focus would draw its ring as soon as a shortcut key is pressed.
    if (viaPointer) mainRef.current?.focus({ preventScroll: true });
  });

  /** The palette gives the focus back to what had it: after a tap that is the page, not the tab. */
  const handleOpenSearch = useCallback((viaPointer: boolean) => {
    if (viaPointer) mainRef.current?.focus({ preventScroll: true });
    setShowPalette(true);
  }, []);

  const { runTriage } = app;
  const handleOpenDrawer = useStableCallback(
    (repoFullName: string, starredBy: Array<{ login: string; starredAt: string }>) => {
      setDrawerState({ repoFullName, starredBy });
      void runTriage(repoFullName, false);
    },
  );

  /** Opens a known repo from outside a list, with everyone whose star brought it in. */
  const handleOpenRepo = useStableCallback((fullName: string) => {
    const key = repos[fullName]
      ? fullName
      : Object.keys(repos).find((name) => name.toLowerCase() === fullName.toLowerCase());
    if (!key) {
      window.open(`https://github.com/${fullName}`, "_blank", "noopener,noreferrer");
      return;
    }
    const me = app.state.config.me.toLowerCase();
    const starredBy = (aggregateStarredBy(events)[key] ?? []).filter(
      ({ login }) => login.toLowerCase() !== me,
    );
    // A similar tool keeps the origin of the open drawer, so J / K still walk its list.
    setDrawerState((prev) => ({ repoFullName: key, starredBy, standalone: prev?.standalone }));
    void runTriage(key, false);
  });
  const handleOpenSimilarRepo = useCallback(
    (repo: Repo) => handleOpenRepo(repo.fullName),
    [handleOpenRepo],
  );

  const registerDrawerNavigator = useCallback(
    (navigator: DrawerNavigator | null) => setDrawerNav(navigator),
    [],
  );

  const handleCloseDrawer = useCallback(() => setDrawerState(null), []);
  const [curatorRequest, setCuratorRequest] = useState<string | null>(null);
  const clearCuratorRequest = useCallback(() => setCuratorRequest(null), []);
  const [topicRequest, setTopicRequest] = useState<TopicFilter | null>(null);
  const clearTopicRequest = useCallback(() => setTopicRequest(null), []);
  /** From the topic trends: shows the signals of one topic or language. */
  const handleSelectTopic = useStableCallback((topic: string) => {
    // Trending comes from the search, not from curators.
    if (exploreSubTab === "trending") setExploreSubTab("consensus");
    setActiveTab("explore");
    setTopicRequest(resolveTopicFilter(topic, repos));
  });
  /** From the drawer: shows what one curator recommends, wherever the drawer was opened. */
  const handleFilterByCurator = (login: string) => {
    setDrawerState(null);
    // Trending comes from the search, not from curators.
    if (exploreSubTab === "trending") setExploreSubTab("consensus");
    setActiveTab("explore");
    setCuratorRequest(login);
  };
  /** After a failed drawer: also unmounts the boundary, which would keep showing the error. */
  const handleDiscardDrawer = useCallback(() => {
    setDrawerState(null);
    setDrawerMounted(false);
  }, []);
  const handleCloseShortcuts = useCallback(() => setShowShortcuts(false), []);
  const handleOpenShortcutStudio = useCallback(() => {
    setShowShortcuts(false);
    setTool("shortcut-studio");
  }, []);
  const handleClosePalette = useCallback(() => setShowPalette(false), []);
  const { me: captureLogin, mode: captureMode } = app.state.config;
  const capture = useCaptureDrafts(
    app.credentialSession,
    app.hydrated ? `${captureMode}\n${captureLogin.trim().toLowerCase()}` : null,
  );
  const handleOpenCapture = useCallback(() => setTool("capture"), []);
  useShareIngress((text) => {
    if (!capture.share(text)) return;
    setShowPalette(false);
    setShowShortcuts(false);
    setTool("capture");
  });
  const handleOpenPack = useCallback((fullNames: string[]) => setPack({ fullNames }), []);
  const handleClosePack = useCallback(() => setPack(null), []);
  const handleOpenScout = useCallback(() => setTool("scout"), []);
  const handleOpenQueue = useCallback(() => setTool("queue"), []);
  const handleOpenWatchlist = useCallback(() => setTool("watchlist"), []);
  const handleOpenRecap = useCallback(() => setTool("recap"), []);
  const handleOpenStarterPacks = useCallback(() => setTool("starter-packs"), []);
  const handleCloseTool = useCallback(() => setTool(null), []);
  const captureRepos = (input: QuickCaptureInput) => {
    const { destination } = input;
    const { added } = app.quickCapture(input);
    setPack(null);
    app.showToast(
      CAPTURE_TOAST[added.length > 0 ? destination : "existing"][locale]
        .replace("{count}", String(added.length))
        .replace("{tab}", t(locale, destination === "library" ? "nav.library" : "explore.tab.trending")),
    );
    return added.length;
  };

  const handlePaletteOpenRepo = (
    repoFullName: string,
    starredBy: Array<{ login: string; starredAt: string }>,
  ) => {
    setDrawerState({ repoFullName, starredBy, standalone: true });
    void runTriage(repoFullName, false);
  };

  const handlePaletteAction = (id: PaletteActionId) => {
    if (id === "sync") void app.syncStars();
    else if (id === "theme") handleToggleTheme();
    else if (id === "focus-reading") setFocusReading((open) => !open);
    else if (id.startsWith("font:")) changeFontSize((id as FontActionId).slice(5) as FontScalePreset);
    else if (id === "shortcuts") setShowShortcuts(true);
    else if (id === "pack") setPack({});
    else if (id === "scout" || id === "queue" || id === "watchlist" || id === "recap") setTool(id);
    else if (id === "capture" || id === "notes" || id === "habit-studio") setTool(id);
    else if (id === "weekly-review" || id === "since-last-visit" || id === "starter-packs") setTool(id);
    else if (id === "zen" || id === "passport") {
      setActiveTab(id === "zen" ? "explore" : "people");
      setRequested(id);
    }
    else setActiveTab(id.slice("view:".length) as NavTab);
  };

  const handleOnboardingStep = (step: OnboardingStepId) => {
    if (step === "connect_github") setActiveTab("settings");
    else if (step === "follow_curators") setActiveTab("people");
    else if (step === "try_command_search") setShowPalette(true);
    else if (step === "create_passport_or_backup") handlePaletteAction("passport");
  };

  const handleTrayAction = useStableCallback((action: DesktopTrayAction) => {
    if (action.kind === "sync") {
      // Until the saved state is read, a sync would run against the placeholder one.
      if (app.hydrated) void app.syncStars();
      return;
    }
    // The tray can be used while an overlay is open; it must not cover the requested view.
    setDrawerState(null);
    setShowShortcuts(false);
    setShowPalette(false);
    setPack(null);
    setTool(null);
    setActiveTab(action.view);
  });
  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenDesktopTrayActions((action) => {
      if (active) handleTrayAction(action);
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [handleTrayAction]);
  useDesktopQuickCapture(() => {
    // The hotkey and the tray work while the palette or the ? sheet is open.
    setShowPalette(false);
    setShowShortcuts(false);
    handleOpenCapture();
  });

  // Stable wrappers: the memoized views must not be invalidated by a new callback
  // identity on every App render.
  const stableUndoDecision = useStableCallback(app.undoDecision);
  const stableUpdateDecisionNote = useStableCallback(app.updateDecisionNote);
  const stableEditDecisionNote = useStableCallback(app.editDecisionNote);
  const stableAddTastemaker = useStableCallback(app.addTastemaker);
  const stableRemoveTastemaker = useStableCallback(app.removeTastemaker);
  const stableUpdateTastemakerWeight = useStableCallback(app.updateTastemakerWeight);
  const stableRefreshSuggestions = useStableCallback(() => {
    void app.refreshSuggestions();
  });
  const stableFollowSuggestion = useStableCallback(app.followSuggestion);
  const stableDismissSuggestion = useStableCallback(app.dismissSuggestion);
  const stableRestoreExcludedPerson = useStableCallback(app.restoreExcludedPerson);
  const stableRefreshTasteMemory = useStableCallback(() => {
    void app.refreshTasteMemory();
  });
  const stableTogglePreference = useStableCallback(app.togglePreference);
  const stableAddPreference = useStableCallback(app.addPreference);
  const stableRemovePreference = useStableCallback(app.removePreference);
  const stableRetryStarSync = useStableCallback(app.retryStarSync);
  const stableRetryFollowSync = useStableCallback(app.retryFollowSync);
  const stableSyncAllFollowingToGithub = useStableCallback(() =>
    app.syncAllFollowingToGithub(),
  );
  const stableSyncGithubStarLists = useStableCallback(() => app.syncGithubStarLists());
  const stableUnstarFromGithub = useStableCallback((fullName: string) =>
    app.unstarFromGithub(fullName),
  );
  const stableDrainSyncQueue = useStableCallback(() => app.drainSyncQueueNow());

  /** Runs the Star Lists sync and reports what it changed, in the active language. */
  const handleSyncGithubLists = useStableCallback(async () => {
    const result = await app.syncGithubStarLists();
    if (result.cancelled) return;
    const tr = createTranslator(locale);
    if (!result.ok && result.error?.code === "missing_scope") {
      setListsStatus(tr("library.lists.missingScope"));
      return;
    }
    if (!result.ok) {
      setListsStatus(tr("library.lists.failed"));
      return;
    }
    setListsStatus(
      tr("library.lists.result", {
        imported: result.summary.importedLists,
        created: result.summary.createdRemoteLists,
        updated: result.summary.updatedRepos,
      }),
    );
  });
  const stableKeepStarredRepo = useStableCallback((repo: string) => handleDecide(repo, "keep"));
  // Keeps its identity until the store writes a new record.
  const { starSyncStatus } = app;
  // Only the actions the Library calls: passing `app` would re-render it on every store write.
  const {
    createStarCollection,
    renameStarCollection,
    deleteStarCollection,
    toggleRepoCollection,
    bulkAssignStarCollection,
    setRepoUsageStatus,
    autoTagReposInstant,
    autoTagReposWithAi,
    cancelAutoTag,
    autoTagProgress,
    scanStarReleases,
    scanningReleases,
    previewExternalStars,
    importExternalStars,
    importBookmarks,
    createSavedLibraryView,
    updateSavedLibraryView,
    deleteSavedLibraryView,
    setCurationRules,
    applyCuration,
    undoCuration,
  } = app;
  const starManager = useMemo<StarManagerActions>(
    () => ({
      createStarCollection,
      renameStarCollection,
      deleteStarCollection,
      toggleRepoCollection,
      bulkAssignStarCollection,
      setRepoUsageStatus,
      autoTagReposInstant,
      autoTagReposWithAi,
      cancelAutoTag,
      autoTagProgress,
      scanStarReleases,
      scanningReleases,
      previewExternalStars,
      importExternalStars,
      importBookmarks,
      createSavedLibraryView,
      updateSavedLibraryView,
      deleteSavedLibraryView,
      setCurationRules,
      applyCuration,
      undoCuration,
    }),
    [
      createStarCollection,
      renameStarCollection,
      deleteStarCollection,
      toggleRepoCollection,
      bulkAssignStarCollection,
      setRepoUsageStatus,
      autoTagReposInstant,
      autoTagReposWithAi,
      cancelAutoTag,
      autoTagProgress,
      scanStarReleases,
      scanningReleases,
      previewExternalStars,
      importExternalStars,
      importBookmarks,
      createSavedLibraryView,
      updateSavedLibraryView,
      deleteSavedLibraryView,
      setCurationRules,
      applyCuration,
      undoCuration,
    ],
  );
  const stableGoToSettings = useStableCallback(() => setActiveTab("settings"));

  const listNav = drawerState?.standalone ? null : drawerNav;

  const handleDrawerDecide = (kind: DecisionKind, reason?: string, reasonCode?: SkipReasonCode) => {
    if (!drawerState) return;
    const repoName = drawerState.repoFullName;
    handleDecide(repoName, kind, reason, reasonCode);
    // Opened from the Explore list: jump to the next undecided repo, or close at the end.
    if (listNav && !listNav.advanceFrom(repoName)) {
      setDrawerState(null);
    }
  };

  const githubConnected = Boolean(
    app.githubToken.trim() || (app.localBridge.available && app.localBridge.hasGithubToken),
  );

  const drawerRepo = drawerState ? app.state.repos[drawerState.repoFullName] ?? null : null;
  const drawerBrief = drawerState ? app.activeBriefs[drawerState.repoFullName] ?? null : null;
  const drawerDecision = drawerState ? app.state.decisions[drawerState.repoFullName] : undefined;
  const drawerOpen = drawerRepo !== null;
  const { me } = app.state.config;
  /** Starred or kept repos, for the drawer's similar tools; only built while it is open. */
  const drawerLibraryRepos = useMemo(
    () =>
      drawerOpen
        ? new Set(
            buildUnifiedStarLibrary({ repos, events, decisions, config: { me } }).map((item) =>
              repoKey(item.fullName),
            ),
          )
        : undefined,
    [drawerOpen, repos, events, decisions, me],
  );

  if (!app.hydrated) {
    return <AppShellSkeleton label={t(locale, "app.title")} />;
  }

  const toastLive = shownToast?.starRecovery
    ? { role: "status" as const, ariaLive: "polite" as const }
    : toastLiveRegionProps(shownToast?.text ?? "", shownToast?.kind === "error");
  const toastIsError = shownToast?.kind === "error" || toastLive.role === "alert";
  const ToastIcon = toastIsError ? WarningCircle : CheckCircle;
  const toastHasPageAction = Boolean(shownToast?.exportUnsaved || shownToast?.reload || shownToast?.keepAgain);
  const { autoGistSync, gistSync } = app.state.config;
  const hasGistAuth = Boolean(app.githubToken.trim()) || (app.localBridge.available && app.localBridge.hasGithubToken);
  // Z is only handled by the Explore list, and not while the drawer covers it.
  const undoKeyLive = activeTab === "explore" && !drawerState;

  return (
    <div className="app-frame flex flex-col md:flex-row">
      {autoGistSync && gistSync?.gistId && hasVerifiedGistWrite(gistSync) && hasGistAuth && (
          <Suspense fallback={null}>
            <GistAutoSyncRuntime
              gistId={gistSync.gistId}
              state={app.state}
              locale={locale}
              appearance={appearance}
              display={{
                theme: themePreference,
                density,
                onThemeChange: changeTheme,
                onDensityChange: handleDensityChange,
              }}
              onAppearanceChange={changeAppearance}
              onSetUiLanguage={(lang) => app.setUiLanguage(lang, { quiet: true })}
            />
          </Suspense>
        )}
      {isTauriRuntime() && !mobilePlatform() && (
        <Suspense fallback={null}>
          <SyncFolderRuntime
            state={app.state}
            locale={locale}
            appearance={appearance}
            display={{ theme: themePreference, density, onThemeChange: changeTheme, onDensityChange: handleDensityChange }}
            onAppearanceChange={changeAppearance}
            onSetUiLanguage={(lang) => app.setUiLanguage(lang, { quiet: true })}
          />
        </Suspense>
      )}
      <SkipLink locale={locale} target={mainRef} />
      <Sidebar
        active={activeTab}
        onSelect={handleSelectTab}
        mode={app.state.config.mode}
        me={app.state.config.me}
        counts={navCounts}
        lastSyncedAt={app.state.config.lastSyncedAt}
        syncProgress={app.syncProgress}
        syncError={app.lastSyncError}
        onSync={() => void app.syncStars()}
        onCancelSync={app.cancelSync}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenSearch={handleOpenSearch}
        searchOpen={showPalette}
        onQuickCapture={handleOpenCapture}
        onOpenReadingQueue={handleOpenQueue}
        readingQueueCount={readingQueue.pending}
        onOpenWatchlist={handleOpenWatchlist}
        unreadAlertCount={watchlist.alerts.length}
        locale={locale}
        onSetUiLanguage={(lang) => app.setUiLanguage(lang)}
      />

      <div className="workspace-canvas min-h-0 min-w-0 flex-1 md:my-2 md:mr-2">
        <main
          ref={mainRef}
          id="main"
          data-app-chrome
          data-dialog-return-fallback
          tabIndex={-1}
          className="workspace-scroll"
        >
          <AppErrorBoundary locale={locale} resetKey={activeTab}>
            <Suspense
              fallback={
                <div aria-hidden="true">
                  <PageSkeleton />
                </div>
              }
            >
              <EffectsBeforePaint key={activeTab} />
              {activeTab === "explore" && (
                <ExploreView
                  state={app.state}
                  locale={locale}
                  anchorDate={anchorDate}
                  zenRequested={requested === "zen"}
                  onZenOpened={clearRequest}
                  llm={app.llmClient}
                  llmEnabled={app.llmEnabled}
                  summarizing={app.summarizing}
                  onDecide={handleDecide}
                  onBatchDecide={handleBatchDecide}
                  onUpdateNote={stableUpdateDecisionNote}
                  density={density}
                  onDensityChange={handleDensityChange}
                  onUndoLast={app.undoLastDecision}
                  onOpenDrawer={handleOpenDrawer}
                  onSummarizeVisible={(names) => void app.summarizeRepos(names)}
                  refreshingTrending={app.refreshingTrending}
                  onRefreshTrending={() => void app.refreshTrending()}
                  onGoSettings={() => setActiveTab("settings")}
                  onSync={() => void app.syncStars()}
                  onPullRefresh={async () => {
                    await app.syncStars();
                    window.dispatchEvent(new Event(GIST_AUTO_CHECK));
                  }}
                  hasGithubToken={githubConnected}
                  syncError={app.lastSyncError}
                  syncErrorRateLimited={app.lastSyncErrorRateLimited}
                  syncErrorRetryAt={app.lastSyncRetryAt}
                  syncErrorTitle={app.lastSyncErrorTitle}
                  syncRetrying={app.syncProgress.phase === "running"}
                  onDismissSyncError={app.dismissSyncError}
                  starSyncStatus={starSyncStatus}
                  onRetryStarSync={stableRetryStarSync}
                  getCuratorPreview={getCuratorPreview}
                  curatorRequest={curatorRequest}
                  onCuratorRequestHandled={clearCuratorRequest}
                  topicRequest={topicRequest}
                  onTopicRequestHandled={clearTopicRequest}
                  onOnboardingStep={handleOnboardingStep}
                  drawerOpen={Boolean(drawerState)}
                  drawerRepoName={drawerState?.repoFullName ?? null}
                  registerDrawerNavigator={registerDrawerNavigator}
                  workspace={workspace}
                  settings={exploreSettings}
                  subTab={exploreSubTab}
                  trendingScope={exploreTrendingScope}
                  onSubTabChange={setExploreSubTab}
                  onTrendingScopeChange={setExploreTrendingScope}
                  onSettingsChange={handleExploreSettingsChange}
                />
              )}
              {activeTab === "library" && (
                <LibraryView
                  density={density}
                  onDensityChange={handleDensityChange}
                  onQuickCapture={handleOpenCapture}
                  slice={librarySlice}
                  locale={locale}
                  activeSummaries={app.activeSummaries}
                  activeBriefs={app.activeBriefs}
                  onUndoDecision={stableUndoDecision}
                  onUpdateNote={stableEditDecisionNote}
                  onOpenDrawer={handleOpenDrawer}
                  starManager={starManager}
                  starSyncStatus={starSyncStatus}
                  onRetryStarSync={stableRetryStarSync}
                  onKeepStarredRepo={stableKeepStarredRepo}
                  onSyncGithubLists={handleSyncGithubLists}
                  syncingGithubLists={app.syncingStarLists}
                  listsStatus={listsStatus}
                  onUnstarFromGithub={stableUnstarFromGithub}
                  onOpenPack={handleOpenPack}
                  onNotify={app.showToast}
                />
              )}
              {activeTab === "people" && (
                <PeopleView
                  slice={peopleSlice}
                  locale={locale}
                  affinities={peopleAffinities}
                  passportRequested={requested === "passport"}
                  onPassportOpened={clearRequest}
                  personTargetRequest={personTargetRequest}
                  onPersonTargetHandled={handlePersonTargetHandled}
                  onOpenScout={handleOpenScout}
                  onOpenRecap={handleOpenRecap}
                  onOpenStarterPacks={handleOpenStarterPacks}
                  onSelectTopic={handleSelectTopic}
                  onNotify={app.showToast}
                  reflecting={app.reflecting}
                  discoveryProgress={app.discoveryProgress}
                  onAddTastemaker={stableAddTastemaker}
                  onRemoveTastemaker={stableRemoveTastemaker}
                  onUpdateWeight={stableUpdateTastemakerWeight}
                  onRefreshSuggestions={stableRefreshSuggestions}
                  onFollowSuggestion={stableFollowSuggestion}
                  onDismissSuggestion={stableDismissSuggestion}
                  onRestoreExcluded={stableRestoreExcludedPerson}
                  onRefreshTasteMemory={stableRefreshTasteMemory}
                  onTogglePreference={stableTogglePreference}
                  onAddPreference={stableAddPreference}
                  onRemovePreference={stableRemovePreference}
                  onGoSettings={stableGoToSettings}
                  onOpenRepo={handleOpenRepo}
                  followSyncStatus={app.followSyncStatus}
                  onRetryFollowSync={stableRetryFollowSync}
                  onSyncAllFollowingToGithub={stableSyncAllFollowingToGithub}
                />
              )}
              {activeTab === "settings" && (
                <SettingsView
                  state={app.state}
                  locale={locale}
                  theme={theme}
                  appearance={appearance}
                  onAppearanceChange={changeAppearance}
                  display={{
                    theme: themePreference,
                    onThemeChange: changeTheme,
                    density,
                    onDensityChange: handleDensityChange,
                  }}
                  githubToken={app.githubToken}
                  llmApiKey={app.llmApiKey}
                  llmEnabled={app.llmEnabled}
                  llmUsingLocalEnv={app.llmUsingLocalEnv}
                  localBridge={app.localBridge}
                  onSetUiLanguage={(lang: SupportedLocale) => app.setUiLanguage(lang)}
                  onSetGithubToken={app.setGithubToken}
                  githubDeviceLogin={app.githubDeviceLogin}
                  onSetLlmApiKey={app.setLlmApiKey}
                  onUpdateConfig={app.updateConfig}
                  onVerifyGitHub={app.verifyGitHub}
                  onTestLlm={app.testLlm}
                  onSync={() => void app.syncStars()}
                  syncingGithubStars={app.syncProgress.phase === "running"}
                  recoveryBackups={app.recoveryBackups}
                  onExportRecoveryBackup={app.exportRecoveryBackup}
                  onDiscardRecoveryBackup={app.discardRecoveryBackup}
                  onImportJson={app.importJsonConfig}
                  canRestorePreImport={app.canRestorePreImport}
                  onRestorePreImport={app.restorePreImportSnapshot}
                  onApplyLocalFollowConfig={app.applyLocalFollowConfig}
                  onApplyLocalLlmProfile={app.applyLocalLlmProfile}
                  onRefreshLocalBridge={app.refreshLocalBridge}
                  onResetDemo={app.resetToDemo}
                  onNotify={(msg) => app.showToast(msg)}
                  onPushGistSync={app.pushGistSync}
                  onPullGistSync={app.pullGistSync}
                  gistSyncing={app.gistSyncing}
                  onSyncStarLists={stableSyncGithubStarLists}
                  syncingStarLists={app.syncingStarLists}
                  pendingSyncCount={app.pendingSyncCount}
                  onDrainSyncQueue={stableDrainSyncQueue}
                  drainingSyncQueue={app.drainingSyncQueue}
                  onRetryDeadLetterSyncOps={app.retryDeadLetterSyncOps}
                  onReviewUncertainLists={app.reviewUncertainLists}
                  onAbandonUncertainLists={app.abandonUncertainLists}
                />
              )}
            </Suspense>
          </AppErrorBoundary>
        </main>
        <div aria-hidden="true" className="celestial-ambient" />
      </div>

      {/* Slide-over Deep Triage Drawer */}
      {drawerMounted && (
        <AppErrorBoundary locale={locale} onClose={handleDiscardDrawer}>
          <Suspense fallback={null}>
            <TriageDrawer
              repo={drawerRepo}
              brief={drawerBrief}
              starredBy={drawerState?.starredBy ?? []}
              decision={drawerDecision}
              loading={Boolean(drawerState && app.triagingRepo === drawerState.repoFullName)}
              llmEnabled={app.llmEnabled}
              locale={locale}
              onClose={handleCloseDrawer}
              onRefresh={() => {
                if (drawerState) void app.runTriage(drawerState.repoFullName, true);
              }}
              onDecide={handleDrawerDecide}
              onUndo={() => {
                if (drawerState) app.undoDecision(drawerState.repoFullName);
              }}
              onNavigate={listNav ? (delta) => listNav.navigate(delta) : undefined}
              focusReading={focusReading}
              onFocusReadingChange={setFocusReading}
              onUpdateNote={app.editDecisionNote}
              starSyncStatus={starSyncStatus}
              onRetryStarSync={stableRetryStarSync}
              repos={app.state.repos}
              libraryRepos={drawerLibraryRepos}
              summaries={app.activeSummaries}
              tastemakers={app.state.config.tastemakers}
              getCuratorPreview={getCuratorPreview}
              onFilterByCurator={handleFilterByCurator}
              events={app.state.events}
              starHistory={app.state.starHistory}
              onOpenRepo={handleOpenSimilarRepo}
              // Demo mode and an unconnected app never send this request.
              onLoadReadme={
                githubConnected && app.state.config.mode === "live" ? app.fetchReadme : undefined
              }
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showShortcuts && (
        <ShortcutsDialog
          locale={locale}
          onClose={handleCloseShortcuts}
          onOpenStudio={handleOpenShortcutStudio}
          activeTab={activeTab}
        />
      )}

      {showPalette && (
        <CommandPalette
          locale={locale}
          mode={app.state.config.mode}
          repos={app.state.repos}
          events={app.state.events}
          decisions={app.state.decisions}
          tastemakers={app.state.config.tastemakers}
          me={app.state.config.me}
          recentRepoKeys={recentRepoKeys}
          onClose={handleClosePalette}
          onAction={handlePaletteAction}
          onOpenRepo={handlePaletteOpenRepo}
          onSelectTastemaker={(login) => {
            personTargetSequence.current += 1;
            setPersonTargetRequest({ login, sequence: personTargetSequence.current });
            setActiveTab("people");
          }}
        />
      )}

      {pack && (
        <AppErrorBoundary locale={locale} onClose={handleClosePack}>
          <Suspense fallback={null}>
            <CollectionPackHost
              locale={locale}
              state={app.state}
              fullNames={pack.fullNames}
              curatorHandle={app.state.config.mode === "live" ? app.state.config.me : undefined}
              onCapture={captureRepos}
              onClose={handleClosePack}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {tool && (
        <AppErrorBoundary locale={locale} onClose={handleCloseTool}>
          <Suspense fallback={null}>
            {tool === "scout" ? (
              <ArticleScoutHost
                locale={locale}
                onCapture={captureRepos}
                onFollow={app.addTastemaker}
                onNotify={app.showToast}
                onClose={handleCloseTool}
              />
            ) : tool === "watchlist" ? (
              <SignalWatchlistHost
                locale={locale}
                watchlist={watchlist}
                onOpenRepo={(fullName) => {
                  setTool(null);
                  handleOpenRepo(fullName);
                }}
                onClose={handleCloseTool}
              />
            ) : tool === "notes" ? (
              <NotesJournalSearchHost
                locale={locale}
                queue={readingQueue.items}
                onOpenRepo={(fullName) => {
                  setTool(null);
                  handleOpenRepo(fullName);
                }}
                onClose={handleCloseTool}
              />
            ) : tool === "shortcut-studio" ? (
              <KeyboardShortcutsStudioHost locale={locale} onClose={handleCloseTool} />
            ) : tool === "capture" ? (
              <QuickCaptureHost
                key={capture.key}
                initialDraft={capture.initialDraft}
                inputRef={capture.input}
                otherDrafts={capture.others}
                onOpenDraft={capture.open}
                openForm={capture.openForm}
                locale={locale}
                state={app.state}
                queue={readingQueue.items}
                onSaveQueue={readingQueue.save}
                onCapture={captureRepos}
                onNotify={app.showToast}
                onClose={(draft) => {
                  capture.close(draft);
                  handleCloseTool();
                }}
              />
            ) : tool === "habit-studio" ? (
              <CurationHabitStudioHost
                locale={locale}
                queue={readingQueue.items}
                mode={app.state.config.mode}
                onClose={handleCloseTool}
              />
            ) : tool === "weekly-review" ? (
              <WeeklyReviewHost
                locale={locale}
                queue={readingQueue.items}
                mode={app.state.config.mode}
                onOpenRepo={(fullName) => {
                  setTool(null);
                  handleOpenRepo(fullName);
                }}
                onClose={handleCloseTool}
              />
            ) : tool === "since-last-visit" ? (
              <SinceLastVisitHost
                locale={locale}
                mode={app.state.config.mode}
                onOpenRepo={(fullName) => {
                  setTool(null);
                  handleOpenRepo(fullName);
                }}
                onClose={handleCloseTool}
              />
            ) : tool === "starter-packs" ? (
              <StarterPacksHost locale={locale} state={app.state} onClose={handleCloseTool} />
            ) : tool === "recap" ? (
              <RetrospectiveHost locale={locale} state={app.state} onClose={handleCloseTool} />
            ) : (
              <ReadingQueueHost
                locale={locale}
                items={readingQueue.items}
                onUpdate={readingQueue.update}
                repos={repos}
                recentRepoKeys={recentRepoKeys}
                onOpenRepo={(fullName) => {
                  setTool(null);
                  handleOpenRepo(fullName);
                }}
                onNotify={handleTimerNotice}
                onClose={handleCloseTool}
              />
            )}
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Destructive-action confirmation host (restore demo, demo→live activation) */}
      <SafetyConfirmDialog locale={locale} />

      {/* Toast live region (alert for failures, status otherwise; pauses on hover / focus) */}
      <div
        data-dialog-allow
        role={toastLive.role}
        aria-live={toastLive.ariaLive}
        aria-atomic="true"
        // Centred on the content column (232px rail less the 8px frame, halved), clear of the batch bar.
        // Positioning lives here so the pill's own entrance transform cannot fight it.
        // With the drawer open it stays above the drawer's footer and, where there is room,
        // beside the 560px panel.
        data-testid="toast-region"
        className={`pointer-events-none fixed left-1/2 z-[60] w-max max-w-[min(480px,calc(100vw-32px))] -translate-x-1/2 ${
          drawerRepo
            ? "lg:left-[calc(50%-280px)] lg:max-w-[min(480px,calc(100vw-592px))]"
            : "md:left-[calc(50%+112px)]"
        }`}
        style={{
          bottom: drawerRepo
            ? "calc(16px + var(--drawer-footer-height, 60px))"
            : "calc(24px + var(--shell-bottom, 0px) + var(--batch-bar-offset, 0px))",
        }}
      >
        {shownToast && (
          <div
            ref={toastPillRef}
            key={shownToast.pillKey}
            className="toast-pill pointer-events-auto flex min-h-10 items-center gap-x-2.5 py-1 pl-3.5 pr-1.5 text-[13px] leading-snug"
            onMouseEnter={() =>
              setToastPause((state) => reduceToastPause(state, { type: "hover", value: true }))
            }
            onMouseLeave={() =>
              setToastPause((state) => reduceToastPause(state, { type: "hover", value: false }))
            }
            onFocus={() =>
              setToastPause((state) => reduceToastPause(state, { type: "focus", value: true }))
            }
            onBlur={(ev) => {
              if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) {
                setToastPause((state) => reduceToastPause(state, { type: "focus", value: false }));
              }
            }}
          >
            {!shownToast.starRecovery && (
              <ToastIcon
                size={15}
                weight="fill"
                aria-hidden="true"
                className="shrink-0"
                style={{ color: toastIsError ? "var(--status-danger)" : "var(--status-ok)" }}
              />
            )}
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]" style={{ color: "var(--ink)" }}>
              {shownToast.run && shownToast.run.repos.length > 1 ? (
                <RunToastText locale={locale} run={shownToast.run} />
              ) : (
                <ToastText text={shownToast.text} repo={shownToast.undoRepo} />
              )}
            </span>
            <span
              className={`flex shrink-0 items-center gap-0.5 ${
                toastHasPageAction ? "max-sm:flex-col max-sm:items-end" : ""
              }`}
            >
              {(shownToast.undoRepo || toastHasPageAction) && (
                <span
                  aria-hidden="true"
                  className={`mr-1 h-4 w-px ${toastHasPageAction ? "max-sm:hidden" : ""}`}
                  style={{ background: "var(--border-strong)" }}
                />
              )}
              {shownToast.undoRepo && (
                <ToastAction
                  label={t(locale, "app.undo")}
                  shortcut={undoKeyLive ? "Z" : undefined}
                  onClick={handleToastUndo}
                />
              )}
              {shownToast.exportUnsaved && (
                <ToastAction
                  label={t(locale, "app.exportUnsaved")}
                  onClick={() => app.exportUnsavedState()}
                />
              )}
              {shownToast.reload && (
                <ToastAction
                  label={t(locale, "app.reloadPage")}
                  onClick={() => window.location.reload()}
                />
              )}
              {shownToast.keepAgain && (
                <ToastAction
                  label={t(locale, "settings.github.keepAgainAction")}
                  onClick={() => {
                    restoreStarRetryFocus();
                    if (!shownToast.keepAgain?.()) handleDismissToast();
                  }}
                />
              )}
              <button
                type="button"
                onClick={handleDismissToast}
                className="btn-ghost h-6 w-6 shrink-0 [@media(hover:none)]:h-10 [@media(hover:none)]:w-10"
                style={{ padding: 0 }}
                aria-label={t(locale, "app.dismissNotification")}
              >
                <X size={13} weight="regular" />
              </button>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
