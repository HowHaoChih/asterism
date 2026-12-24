import { useEffect, useId, useRef, useState, type RefObject } from "react";
import {
  ArrowsClockwise,
  Binoculars,
  BookOpen,
  BookmarkSimple,
  CaretUpDown,
  CircleNotch,
  Compass,
  GearSix,
  Globe,
  Keyboard,
  MagnifyingGlass,
  Moon,
  Plus,
  Sun,
  Users,
  X,
} from "@phosphor-icons/react";
import {
  LOCALE_OPTIONS,
  normalizeLocale,
  type SupportedLocale,
  type SyncProgress,
} from "@asterism/core";
import { t, type MessageKey } from "../i18n";
import { READING_QUEUE_LABEL, SIGNAL_WATCHLIST_LABEL } from "../lib/curationLabels";
import { formatRelativeTime } from "../lib/format";
import { isApplePlatform, paletteShortcutLabel, viewShortcutLabel } from "../lib/platform";
import { AsterismLogo } from "./AsterismLogo";
import "./shell.css";

const SEARCH_LABEL: Record<SupportedLocale, string> = {
  en: "Search",
  "zh-TW": "搜尋",
  "zh-CN": "搜索",
  ja: "検索",
  ko: "검색",
};

/** Also the label of the same button in the Library header. */
export const QUICK_CAPTURE_LABEL: Record<SupportedLocale, string> = {
  en: "Quick capture",
  "zh-TW": "快速收錄",
  "zh-CN": "快速收录",
  ja: "クイック追加",
  ko: "빠른 추가",
};

const CANCEL_SYNC_LABEL: Record<SupportedLocale, string> = {
  en: "Cancel sync",
  "zh-TW": "取消同步",
  "zh-CN": "取消同步",
  ja: "同期をキャンセル",
  ko: "동기화 취소",
};

/** Heading of the rail entries that open a panel instead of a view. */
const FOLLOW_UP_LABEL: Record<SupportedLocale, string> = {
  en: "Keep up",
  "zh-TW": "持續關注",
  "zh-CN": "持续关注",
  ja: "継続チェック",
  ko: "계속 살펴보기",
};

const SKIP_LABEL: Record<SupportedLocale, string> = {
  en: "Skip to main content",
  "zh-TW": "跳到主要內容",
  "zh-CN": "跳到主要内容",
  ja: "メインコンテンツへ移動",
  ko: "본문으로 바로가기",
};

export type NavTab = "explore" | "library" | "people" | "settings";

interface SidebarProps {
  active: NavTab;
  /** `viaPointer` is false for Enter / Space, so keyboard users keep their place in the rail. */
  onSelect: (tab: NavTab, viaPointer: boolean) => void;
  mode: "demo" | "live";
  me: string;
  counts: { explore: number; saved: number; people: number };
  lastSyncedAt: string | null;
  syncProgress: SyncProgress;
  /** Message of the last failed sync; null once a sync succeeds or it is dismissed. */
  syncError: string | null;
  onSync: () => void;
  /** Stops the running sync. Without it, no cancel button is shown. */
  onCancelSync?: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onOpenShortcuts: () => void;
  onOpenSearch: () => void;
  /** Opens Quick Capture. Without it the + button is left out. */
  onQuickCapture?: () => void;
  /** Opens the reading queue. Without it the entry is left out. */
  onOpenReadingQueue?: () => void;
  /** Projects in the reading queue that are not finished yet. */
  readingQueueCount?: number;
  /** Opens the signal watchlist. Without it the entry is left out. */
  onOpenWatchlist?: () => void;
  /** Alerts of the watch rules that are not marked as read yet. */
  unreadAlertCount?: number;
  locale: SupportedLocale;
  onSetUiLanguage: (lang: SupportedLocale) => void;
}

const NAV_ITEMS: Array<{ id: NavTab; labelKey: MessageKey; icon: typeof Compass }> = [
  { id: "explore", labelKey: "nav.explore", icon: Compass },
  { id: "library", labelKey: "nav.library", icon: BookmarkSimple },
  { id: "people", labelKey: "nav.people", icon: Users },
  { id: "settings", labelKey: "nav.settings", icon: GearSix },
];

/** `.btn-ghost` is unlayered, so its padding is reset inline (NO_PADDING) at each use. */
const RAIL_ICON_BUTTON =
  "btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11";
/** Four of these, the mark and the wordmark fit a 320px screen. */
const TOPBAR_ICON_BUTTON = "btn-ghost h-11 w-11 shrink-0";
const RAIL_ITEM =
  "btn-press nav-item flex h-8 w-full cursor-pointer items-center gap-2.5 px-2.5 text-left text-[13px] [@media(hover:none)]:h-11";
const NO_PADDING = { padding: 0 } as const;

/** A nav counter; with `flashOnIncrease` it turns amber for a moment whenever it goes up. */
function NavCount({
  value,
  max = Infinity,
  flashOnIncrease,
  signal = false,
}: {
  value: number;
  /** Larger values show as "99+". */
  max?: number;
  flashOnIncrease: boolean;
  /** Something new is waiting, so the number is drawn in the signal colour. */
  signal?: boolean;
}) {
  const [seen, setSeen] = useState({ value, flashes: 0 });
  if (seen.value !== value) {
    const rose = flashOnIncrease && value > seen.value;
    setSeen({ value, flashes: seen.flashes + (rose ? 1 : 0) });
  }
  if (value <= 0) return null;
  return (
    <span
      // A new key restarts the flash when several repositories are saved in a row.
      key={seen.flashes}
      className={`tabular text-[11.5px] font-[450] ${seen.flashes > 0 ? "count-flash" : ""}`}
      style={{ color: signal ? "var(--starlight-ink)" : "var(--ink-muted)" }}
    >
      {value > max ? `${max}+` : value}
    </span>
  );
}

const RING_SIZE = 14;
const RING_STROKE = 1.5;

/** Sync progress as an orbit: fills clockwise from the top, or drifts while no total is known. */
function OrbitRing({ completed, total }: { completed: number; total: number }) {
  const indeterminate = total <= 0;
  const filled = indeterminate ? 0.28 : Math.min(1, Math.max(0, completed / total));
  const circle = {
    cx: RING_SIZE / 2,
    cy: RING_SIZE / 2,
    r: (RING_SIZE - RING_STROKE) / 2,
    fill: "none",
    strokeWidth: RING_STROKE,
  };
  return (
    <svg
      width={RING_SIZE}
      height={RING_SIZE}
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      aria-hidden="true"
      data-testid="sync-orbit"
      data-indeterminate={indeterminate}
      className="orbit-ring"
    >
      <circle {...circle} stroke="var(--border-strong)" />
      <circle
        {...circle}
        className="orbit-ring-arc"
        stroke="var(--accent)"
        pathLength={100}
        strokeDasharray={100}
        strokeDashoffset={100 - filled * 100}
        transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
      />
    </svg>
  );
}

/** First stop of the Tab key: goes past the navigation, into the page. */
export function SkipLink({
  locale,
  target,
}: {
  locale: SupportedLocale;
  target: RefObject<HTMLElement | null>;
}) {
  return (
    <a
      href="#main"
      data-app-chrome
      data-testid="skip-to-main"
      className="skip-link"
      onClick={(ev) => {
        // The app has no URL state, so the fragment stays out of the address and the history.
        ev.preventDefault();
        target.current?.focus({ preventScroll: true });
      }}
    >
      {SKIP_LABEL[locale]}
    </a>
  );
}

/** A rail entry that opens a panel over the current view. */
function RailTool({
  testId,
  icon: Icon,
  label,
  onOpen,
  ...count
}: {
  testId: string;
  icon: typeof Compass;
  label: string;
  onOpen: () => void;
  value: number;
  max?: number;
  signal?: boolean;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-haspopup="dialog"
      onClick={onOpen}
      className={`${RAIL_ITEM} row-interactive`}
    >
      <Icon
        size={17}
        weight="regular"
        aria-hidden="true"
        className="shrink-0"
        style={{ color: "var(--ink-muted)" }}
      />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <NavCount {...count} flashOnIncrease />
    </button>
  );
}

export function Sidebar({
  active,
  onSelect,
  mode,
  me,
  counts,
  lastSyncedAt,
  syncProgress,
  syncError,
  onSync,
  onCancelSync,
  theme,
  onToggleTheme,
  onOpenShortcuts,
  onOpenSearch,
  onQuickCapture,
  onOpenReadingQueue,
  readingQueueCount = 0,
  onOpenWatchlist,
  unreadAlertCount = 0,
  locale,
  onSetUiLanguage,
}: SidebarProps) {
  const followUpId = useId();
  const isSyncing = syncProgress.phase === "running";
  const hasSyncError = Boolean(syncError) && !isSyncing;
  const relativeSync = formatRelativeTime(lastSyncedAt, locale);
  const syncText = hasSyncError
    ? t(locale, "sidebar.syncFailed")
    : lastSyncedAt
      ? t(locale, "sidebar.syncedAgo", { time: relativeSync })
      : relativeSync;
  const syncButtonLabel = t(locale, isSyncing ? "sidebar.syncingButton" : "sidebar.syncButton");
  const cancelLabel = CANCEL_SYNC_LABEL[locale] ?? CANCEL_SYNC_LABEL.en;
  const syncRef = useRef<HTMLButtonElement>(null);
  const mobileSyncRef = useRef<HTMLButtonElement>(null);
  /** The sync button that takes the focus over from a cancel button about to disappear. */
  const returnFocusRef = useRef<typeof syncRef | null>(null);
  useEffect(() => {
    if (!isSyncing) returnFocusRef.current?.current?.focus();
    returnFocusRef.current = null;
  }, [isSyncing]);
  const cancelFrom = (button: typeof syncRef) => () => {
    returnFocusRef.current = button;
    onCancelSync?.();
  };
  const themeLabel = t(locale, theme === "dark" ? "sidebar.lightTheme" : "sidebar.darkTheme");
  const modeLabel =
    mode === "demo"
      ? t(locale, "sidebar.demoMode")
      : me
        ? `@${me}`
        : t(locale, "sidebar.liveMode");
  const modeTitle = mode === "demo" ? t(locale, "sidebar.demoModeTitle") : modeLabel;

  const searchLabel = SEARCH_LABEL[locale] ?? SEARCH_LABEL.en;
  const searchKeys = isApplePlatform() ? "Meta+K" : "Control+K";

  return (
    <>
      {/* Desktop rail (232px): part of the frame, so no edge of its own */}
      <aside
        data-app-chrome
        aria-label="Asterism"
        className="shell-rail hidden md:flex md:w-[232px] md:shrink-0 md:flex-col md:justify-between"
      >
        <div className="min-h-0 overflow-y-auto px-2.5 py-3">
          <div className="mb-2.5 flex h-11 items-center gap-2 pl-2 pr-1" style={{ color: "var(--ink)" }}>
            <AsterismLogo size={24} />
            <span className="text-[14.5px] font-semibold leading-none tracking-[-0.022em]">
              Asterism
            </span>
            <span className="mode-capsule ml-auto" title={modeTitle}>
              <span
                className="status-dot"
                style={
                  mode === "live"
                    ? {
                        background: "var(--status-ok)",
                        boxShadow: "0 0 0 2.5px var(--status-ok-soft)",
                      }
                    : {
                        background: "var(--starlight)",
                        boxShadow: "0 0 0 2.5px var(--starlight-soft)",
                      }
                }
              />
              <span className={`truncate py-0.5 ${mode === "live" && me ? "font-mono-code" : ""}`}>
                {modeLabel}
              </span>
            </span>
          </div>

          <div className="mb-4 flex items-center gap-1.5">
            <button
              type="button"
              data-testid="open-command-palette"
              onClick={onOpenSearch}
              aria-keyshortcuts={searchKeys}
              className="btn-press search-well flex h-[34px] [@media(hover:none)]:h-11 min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-sm)] pl-2.5 pr-1.5 text-[12.5px]"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <MagnifyingGlass size={14} weight="regular" className="mx-px shrink-0" />
                <span className="truncate">{searchLabel}</span>
              </span>
              <kbd className="kbd-chip" aria-hidden="true">
                {paletteShortcutLabel()}
              </kbd>
            </button>
            {onQuickCapture && (
              <button
                type="button"
                data-testid="open-quick-capture"
                onClick={onQuickCapture}
                aria-haspopup="dialog"
                aria-label={QUICK_CAPTURE_LABEL[locale]}
                title={QUICK_CAPTURE_LABEL[locale]}
                className="btn-ghost h-[34px] w-[34px] shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
                style={NO_PADDING}
              >
                <Plus size={15} weight="regular" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Primary 4 Views */}
          <nav className="shell-nav space-y-0.5" aria-label={t(locale, "nav.mainAria")}>
            {NAV_ITEMS.map((item, position) => {
              const Icon = item.icon;
              const isActive = active === item.id;
              const badge =
                item.id === "explore"
                  ? counts.explore
                  : item.id === "library"
                    ? counts.saved
                    : item.id === "people"
                      ? counts.people
                      : 0;

              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  onClick={(ev) => onSelect(item.id, ev.detail > 0)}
                  aria-current={isActive ? "page" : undefined}
                  aria-keyshortcuts={`Alt+${position + 1}`}
                  title={`${t(locale, item.labelKey)} (${viewShortcutLabel(position + 1)})`}
                  className={`${RAIL_ITEM} ${isActive ? "" : "row-interactive"}`}
                >
                  <Icon
                    size={17}
                    weight={isActive ? "fill" : "regular"}
                    aria-hidden="true"
                    className="shrink-0"
                    style={{ color: isActive ? "currentColor" : "var(--ink-muted)" }}
                  />
                  <span className="min-w-0 flex-1 truncate">{t(locale, item.labelKey)}</span>
                  <NavCount value={badge} flashOnIncrease={item.id === "library"} />
                </button>
              );
            })}
          </nav>

          {(onOpenReadingQueue || onOpenWatchlist) && (
            <div role="group" aria-labelledby={followUpId} className="mt-5 space-y-0.5">
              <p id={followUpId} className="rail-group-label">
                {FOLLOW_UP_LABEL[locale]}
              </p>
              {onOpenReadingQueue && (
                <RailTool
                  testId="open-reading-queue"
                  icon={BookOpen}
                  label={READING_QUEUE_LABEL[locale]}
                  onOpen={onOpenReadingQueue}
                  value={readingQueueCount}
                />
              )}
              {onOpenWatchlist && (
                <RailTool
                  testId="open-signal-watchlist"
                  icon={Binoculars}
                  label={SIGNAL_WATCHLIST_LABEL[locale]}
                  onOpen={onOpenWatchlist}
                  value={unreadAlertCount}
                  max={99}
                  signal
                />
              )}
            </div>
          )}
        </div>

        {/* Sync and tools: two 32px rows under a single hairline, 80px at most */}
        <div
          data-testid="sidebar-utilities"
          className="shrink-0 border-t px-2.5 pb-2 pt-1.5"
          style={{ borderColor: "var(--divider)" }}
        >
          <div
            data-testid="sidebar-sync"
            className="flex min-h-8 items-center gap-2 pl-2 text-[12px]"
            style={{ color: hasSyncError ? "var(--status-danger)" : "var(--ink-muted)" }}
          >
            {/* One 14px slot for ring and dot, so the text beside it never moves. */}
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
              {isSyncing ? (
                <OrbitRing completed={syncProgress.completed} total={syncProgress.total} />
              ) : (
                <span
                  className="status-dot"
                  style={{
                    background: hasSyncError
                      ? "var(--status-danger)"
                      : lastSyncedAt
                        ? "var(--status-ok)"
                        : "var(--ink-faint)",
                  }}
                />
              )}
            </span>
            {isSyncing ? (
              <>
                <span
                  className={`min-w-0 flex-1 truncate ${syncProgress.currentLogin ? "font-mono-code" : ""}`}
                >
                  {syncProgress.currentLogin
                    ? `@${syncProgress.currentLogin}`
                    : t(locale, "sidebar.syncing")}
                </span>
                {syncProgress.total > 0 && (
                  <span className="tabular shrink-0">
                    {syncProgress.completed}/{syncProgress.total}
                  </span>
                )}
              </>
            ) : (
              <span
                className="tabular min-w-0 flex-1 truncate"
                title={syncError ?? `${t(locale, "sidebar.lastSync")} · ${relativeSync}`}
              >
                {syncText}
              </span>
            )}
            {isSyncing && onCancelSync && (
              <button
                type="button"
                data-testid="cancel-sync"
                onClick={cancelFrom(syncRef)}
                className={RAIL_ICON_BUTTON}
                style={NO_PADDING}
                aria-label={cancelLabel}
                title={cancelLabel}
              >
                <X size={14} weight="regular" />
              </button>
            )}
            <button
              ref={syncRef}
              type="button"
              disabled={isSyncing}
              onClick={onSync}
              className={RAIL_ICON_BUTTON}
              style={hasSyncError ? { ...NO_PADDING, color: "inherit" } : NO_PADDING}
              aria-label={syncButtonLabel}
              title={syncButtonLabel}
            >
              <ArrowsClockwise
                size={15}
                weight="regular"
                className={isSyncing ? "motion-safe:animate-spin" : ""}
              />
            </button>
          </div>

          <div className="flex min-h-8 items-center gap-0.5">
            <span
              className="relative flex min-w-0 flex-1 items-center text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              title={t(locale, "sidebar.uiLanguageAria")}
            >
              <Globe
                size={15}
                weight="regular"
                aria-hidden="true"
                className="pointer-events-none absolute left-2"
              />
              <select
                aria-label={t(locale, "sidebar.uiLanguageAria")}
                value={locale}
                onChange={(e) => onSetUiLanguage(normalizeLocale(e.target.value, locale))}
                className="h-7 w-full cursor-pointer appearance-none rounded-[var(--radius-sm)] border-0 bg-transparent pl-[30px] pr-6 text-[12px] font-medium hover:bg-[var(--surface-active)] [@media(hover:none)]:h-11"
                style={{ color: "inherit" }}
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <option
                    key={opt.code}
                    value={opt.code}
                    style={{
                      background: "var(--surface-elevated)",
                      color: "var(--ink)",
                    }}
                  >
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
              <CaretUpDown
                size={12}
                aria-hidden="true"
                className="pointer-events-none absolute right-2"
              />
            </span>
            <button
              type="button"
              onClick={onToggleTheme}
              className={RAIL_ICON_BUTTON}
              style={NO_PADDING}
              aria-label={themeLabel}
              title={t(locale, "sidebar.toggleThemeTitle")}
            >
              {theme === "dark" ? (
                <Sun size={15} weight="regular" />
              ) : (
                <Moon size={15} weight="regular" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenShortcuts}
              className={RAIL_ICON_BUTTON}
              style={NO_PADDING}
              title={t(locale, "sidebar.shortcutsTitle")}
              aria-label={t(locale, "sidebar.shortcutsAria")}
              aria-keyshortcuts="?"
            >
              <Keyboard size={15} weight="regular" />
            </button>
          </div>
        </div>
      </aside>

      {/* Below 768px: a top bar with the tools and a tab bar with the views, one banner for both */}
      <header data-app-chrome className="contents md:hidden">
        <div className="shell-topbar" data-testid="shell-topbar">
          <AsterismLogo size={20} />
          <span className="mr-auto text-[14.5px] font-semibold leading-none tracking-[-0.022em]">
            Asterism
          </span>
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              data-testid="open-command-palette-mobile"
              onClick={onOpenSearch}
              className={TOPBAR_ICON_BUTTON}
              style={NO_PADDING}
              aria-label={searchLabel}
              aria-keyshortcuts={searchKeys}
              title={`${searchLabel} (${paletteShortcutLabel()})`}
            >
              <MagnifyingGlass size={18} weight="regular" />
            </button>
            {/* The native select lies, invisible, over its icon */}
            <span
              className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--ink-secondary)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]"
              title={t(locale, "sidebar.uiLanguageAria")}
            >
              <Globe size={18} weight="regular" aria-hidden="true" />
              <select
                aria-label={t(locale, "sidebar.uiLanguageAria")}
                value={locale}
                onChange={(e) => onSetUiLanguage(normalizeLocale(e.target.value, locale))}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <option
                    key={opt.code}
                    value={opt.code}
                    style={{
                      background: "var(--surface-elevated)",
                      color: "var(--ink)",
                    }}
                  >
                    {opt.nativeLabel}
                  </option>
                ))}
              </select>
            </span>
            {/* Cancel takes the place of sync, so the bar keeps its four controls. */}
            {isSyncing && onCancelSync ? (
              <button
                key="cancel-sync"
                type="button"
                data-testid="cancel-sync-mobile"
                onClick={cancelFrom(mobileSyncRef)}
                className={`${TOPBAR_ICON_BUTTON} relative`}
                style={NO_PADDING}
                aria-label={cancelLabel}
                title={cancelLabel}
              >
                <CircleNotch
                  size={22}
                  weight="regular"
                  aria-hidden="true"
                  className="absolute motion-safe:animate-spin"
                />
                <X size={11} weight="bold" aria-hidden="true" />
              </button>
            ) : (
              <button
                key="sync"
                ref={mobileSyncRef}
                type="button"
                disabled={isSyncing}
                onClick={onSync}
                className={TOPBAR_ICON_BUTTON}
                style={hasSyncError ? { ...NO_PADDING, color: "var(--status-danger)" } : NO_PADDING}
                aria-label={syncButtonLabel}
                title={hasSyncError ? syncText : syncButtonLabel}
              >
                <ArrowsClockwise
                  size={18}
                  weight="regular"
                  className={isSyncing ? "motion-safe:animate-spin" : ""}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleTheme}
              className={TOPBAR_ICON_BUTTON}
              style={NO_PADDING}
              aria-label={t(locale, "sidebar.toggleThemeAria")}
            >
              {theme === "dark" ? (
                <Sun size={18} weight="regular" />
              ) : (
                <Moon size={18} weight="regular" />
              )}
            </button>
          </div>
        </div>
        <nav
          data-testid="shell-tabbar"
          className="shell-nav shell-tabbar"
          aria-label={t(locale, "nav.mainAria")}
        >
          {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
            const isActive = active === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`nav-${id}-mobile`}
                onClick={(ev) => onSelect(id, ev.detail > 0)}
                aria-current={isActive ? "page" : undefined}
                className="btn-press shell-tab"
              >
                <Icon size={20} weight={isActive ? "fill" : "regular"} aria-hidden="true" />
                <span className="shell-tab-label">{t(locale, labelKey)}</span>
              </button>
            );
          })}
        </nav>
      </header>
    </>
  );
}
