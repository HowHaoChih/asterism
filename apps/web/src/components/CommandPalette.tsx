import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  ArrowsClockwise,
  Article,
  Binoculars,
  BookOpen,
  BookmarkSimple,
  CardsThree,
  ClockCounterClockwise,
  Compass,
  Footprints,
  GearSix,
  IdentificationCard,
  Keyboard,
  ListChecks,
  MagnifyingGlass,
  Moon,
  Note,
  Package,
  Plus,
  Star,
  Target,
  TextAa,
  Users,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import {
  parseLibraryQuery,
  searchLibraryItems,
  splitHighlightSegments,
  type AsterismState,
  type Decision,
  type Repo,
  type StarEvent,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { TAB_BAR_LAYOUT, useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { t } from "../i18n";
import {
  ARTICLE_SCOUT_LABEL,
  CURATION_HABIT_STUDIO_LABEL,
  NOTES_SEARCH_LABEL,
  QUICK_CAPTURE_LABEL,
  READING_QUEUE_LABEL,
  RECAP_LABEL,
  SHORTCUT_STUDIO_LABEL,
  SIGNAL_WATCHLIST_LABEL,
  STARTER_PACKS_LABEL,
  SINCE_LAST_VISIT_LABEL,
  WEEKLY_REVIEW_LABEL,
} from "../lib/curationLabels";
import { FONT_SIZE_COPY, fontScalePercent, type FontScalePreset } from "../lib/appearancePreferences";
import { formatStars, languageColor } from "../lib/format";
import { ghostExit } from "../lib/motion";
import { highlightRanges, rankByAbbreviation } from "../lib/paletteFuzzy";
import { clearPaletteHistory, readPaletteHistory, recordPaletteCommand } from "../lib/paletteHistory";
import { matchPaletteNavigationKey } from "../lib/paletteNavigationKeys";
import { PALETTE_STRINGS } from "../lib/paletteStrings";
import { isApplePlatform, viewShortcutLabel } from "../lib/platform";
import { localizeDemoNote } from "../store/demoLocale";
import { UserAvatar } from "./UserAvatar";
import "./commandPalette.css";

export type PaletteActionId =
  | "sync"
  | "capture"
  | "view:explore"
  | "view:library"
  | "view:people"
  | "view:settings"
  | "theme"
  | "shortcuts"
  | "zen"
  | "passport"
  | "pack"
  | "scout"
  | "queue"
  | "watchlist"
  | "notes"
  | "recap"
  | "habit-studio"
  | "since-last-visit"
  | "weekly-review"
  | "starter-packs"
  | "focus-reading"
  | FontActionId;

export type FontActionId = `font:${"larger" | "smaller" | "reset" | FontScalePreset}`;

export interface PaletteAction {
  id: PaletteActionId;
  label: string;
  keywords: string;
}

export interface PaletteData {
  actions: PaletteAction[];
  repos: Record<string, Repo>;
  events: StarEvent[];
  decisions: Record<string, Decision>;
  tastemakers: Tastemaker[];
  me: string;
  /** Repositories opened in the drawer this session, newest first. */
  recentRepoKeys?: readonly string[];
  /** Commands used before, the most used first. */
  usedActionIds?: readonly PaletteActionId[];
}

export type StarredBy = Array<{ login: string; starredAt: string }>;

export interface PaletteRepoResult {
  repo: Repo;
  starredBy: StarredBy;
  status: "keep" | "skip" | null;
  /** 0 to 1, on repositories found by concept instead of by their text. */
  semanticScore?: number;
}

export interface PaletteResults {
  /** "Continue reading": only filled for an empty query. */
  recent: PaletteRepoResult[];
  /** The most used commands, which then leave the lists below; only filled for an empty query. */
  used: PaletteAction[];
  actions: PaletteAction[];
  /** The studios, which follow the everyday actions; only filled for an empty query. */
  studios: PaletteAction[];
  repos: PaletteRepoResult[];
  tastemakers: Tastemaker[];
}

/** The eight everyday actions come first; an empty query also lists the studios after them. */
export const PALETTE_LIMITS = { actions: 8, recent: 3, used: 4, repos: 8, tastemakers: 5 } as const;

const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

interface RepoEntry extends PaletteRepoResult {
  name: string;
  fullName: string;
  language: string;
  topics: string[];
  logins: string[];
  haystack: string;
  /** Distinct starrers within 30 days of the newest event in the log. */
  recentStarrers: number;
  latestStar: string;
}

export interface PaletteIndex {
  repos: RepoEntry[];
  /** The same repositories in the same order; core keeps its word statistics per array. */
  library: Repo[];
}

/** Precomputes the per-repo search text so typing only filters and sorts. */
export function buildPaletteIndex(
  data: Pick<PaletteData, "repos" | "events" | "decisions" | "me">,
): PaletteIndex {
  const me = data.me.trim().toLowerCase();
  // repo -> login (lowercase) -> newest star by that login
  const byRepo = new Map<string, Map<string, { login: string; starredAt: string }>>();
  let newest = "";
  for (const ev of data.events) {
    if (ev.starredAt > newest) newest = ev.starredAt;
    const login = ev.login.toLowerCase();
    if (me && login === me) continue;
    let stars = byRepo.get(ev.repo);
    if (!stars) byRepo.set(ev.repo, (stars = new Map()));
    const seen = stars.get(login);
    if (!seen || ev.starredAt > seen.starredAt) {
      stars.set(login, { login: ev.login, starredAt: ev.starredAt });
    }
  }
  const cutoff = Date.parse(newest) - RECENT_WINDOW_MS;

  const repos = Object.values(data.repos).map((repo): RepoEntry => {
    const starredBy = Array.from(byRepo.get(repo.fullName)?.values() ?? []).sort((a, b) =>
      b.starredAt.localeCompare(a.starredAt),
    );
    const fullName = repo.fullName.toLowerCase();
    const language = (repo.language ?? "").toLowerCase();
    const topics = (repo.topics ?? []).map((topic) => topic.toLowerCase());
    const logins = starredBy.map((s) => s.login.toLowerCase());
    return {
      repo,
      starredBy,
      status: data.decisions[repo.fullName]?.decision ?? null,
      name: fullName.slice(fullName.indexOf("/") + 1),
      fullName,
      language,
      topics,
      logins,
      haystack: [
        fullName,
        (repo.description ?? "").toLowerCase(),
        language,
        ...topics,
        ...logins.map((login) => `@${login}`),
      ].join("\n"),
      recentStarrers: starredBy.filter((s) => Date.parse(s.starredAt) >= cutoff).length,
      latestStar: starredBy[0]?.starredAt ?? "",
    };
  });
  return { repos, library: repos.map((entry) => entry.repo) };
}

function splitTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function scoreRepoTerm(entry: RepoEntry, term: string): number {
  if (entry.name === term) return 100;
  if (entry.name.startsWith(term)) return 80;
  if (entry.fullName.startsWith(term)) return 70;
  if (entry.name.split(/[-_.]/).some((word) => word.startsWith(term))) return 60;
  if (entry.fullName.includes(term)) return 50;
  const login = term.startsWith("@") ? term.slice(1) : term;
  if (login && entry.logins.some((l) => l.startsWith(login))) return 40;
  if (entry.language.startsWith(term) || entry.topics.some((tp) => tp.startsWith(term))) return 30;
  return 10;
}

/** Prefix matches beat substring matches; callers have already applied the AND filter. */
function scoreText(primary: string, terms: string[]): number {
  return terms.reduce(
    (sum, term) => sum + (primary.startsWith(term) ? 80 : primary.includes(term) ? 50 : 10),
    0,
  );
}

function rank<T>(items: Array<{ item: T; score: number }>, limit: number): T[] {
  // Array.prototype.sort is stable, so equal scores keep their incoming order.
  return items
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

/**
 * Repositories about the same concept in other words, best first, to follow the literal
 * matches. Library filters such as `lang:` or `@login` need data the palette does not have.
 */
function relatedRepos(query: string, index: PaletteIndex, literal: RepoEntry[]): PaletteRepoResult[] {
  const free = PALETTE_LIMITS.repos - literal.length;
  if (free <= 0 || parseLibraryQuery(query).filters.length > 0) return [];
  const shown = new Set(literal.map((entry) => entry.repo));
  const related = new Map(
    searchLibraryItems(index.library, query, { semantic: { limit: PALETTE_LIMITS.repos } })
      .filter((result) => !shown.has(result.item))
      .slice(0, free)
      .map((result) => [result.item, result.semanticScore]),
  );
  if (related.size === 0) return [];
  const entries = new Map(index.repos.map((entry) => [entry.repo, entry]));
  return [...related].map(([repo, semanticScore]) => {
    const { starredBy, status } = entries.get(repo)!;
    return { repo, starredBy, status, semanticScore };
  });
}

/**
 * Pure search over the three palette groups. Every whitespace-separated term must
 * match (case-insensitive). Actions and repositories may also match by an abbreviation of
 * their name, and repositories by concept, always after the literal matches. Between actions that
 * match equally well, the more used one wins. An empty query lists what was read last, the most
 * used actions, the other actions, the recently popular repositories (skipped ones left out) and
 * no tastemakers.
 */
export function searchCommandPalette(
  query: string,
  data: PaletteData,
  index: PaletteIndex = buildPaletteIndex(data),
): PaletteResults {
  const terms = splitTerms(query);
  const toResult = ({ repo, starredBy, status }: RepoEntry): PaletteRepoResult => ({
    repo,
    starredBy,
    status,
  });

  const usedIds = data.usedActionIds ?? [];

  if (terms.length === 0) {
    const used = usedIds
      .flatMap((id) => data.actions.find((action) => action.id === id) ?? [])
      .slice(0, PALETTE_LIMITS.used);
    const unused = (action: PaletteAction) => !used.includes(action);
    const byName = new Map(index.repos.map((entry) => [entry.repo.fullName, entry]));
    // A sync or an import can drop a repository that was open earlier.
    const recent = [...new Set(data.recentRepoKeys)]
      .flatMap((key) => byName.get(key) ?? [])
      .slice(0, PALETTE_LIMITS.recent);
    const popular = index.repos
      .filter((entry) => entry.status !== "skip" && !recent.includes(entry))
      .sort(
        (a, b) =>
          b.recentStarrers - a.recentStarrers ||
          b.latestStar.localeCompare(a.latestStar) ||
          b.repo.stars - a.repo.stars,
      )
      .slice(0, PALETTE_LIMITS.repos)
      .map(toResult);
    return {
      recent: recent.map(toResult),
      used,
      actions: data.actions.slice(0, PALETTE_LIMITS.actions).filter(unused),
      studios: data.actions.slice(PALETTE_LIMITS.actions).filter(unused),
      repos: popular,
      tastemakers: [],
    };
  }

  const matches = (haystack: string) => terms.every((term) => haystack.includes(term));
  const whole = terms.join(" ");

  const usage = ({ id }: PaletteAction) => (usedIds.includes(id) ? usedIds.indexOf(id) : usedIds.length);
  const byUsage = [...data.actions].sort((a, b) => usage(a) - usage(b));
  const literalActions = rank(
    byUsage.flatMap((action) => {
      const label = action.label.toLowerCase();
      return matches(`${label}\n${action.keywords.toLowerCase()}`)
        ? [{ item: action, score: scoreText(label, terms) }]
        : [];
    }),
    PALETTE_LIMITS.actions,
  );
  const actions = [
    ...literalActions,
    ...rankByAbbreviation(
      byUsage.filter((action) => !literalActions.includes(action)),
      query,
      (action) => action.label,
      PALETTE_LIMITS.actions - literalActions.length,
    ),
  ];

  const literal = rank(
    index.repos
      .filter((entry) => matches(entry.haystack))
      .sort((a, b) => b.repo.stars - a.repo.stars)
      .map((entry) => ({
        item: entry,
        score:
          terms.reduce((sum, term) => sum + scoreRepoTerm(entry, term), 0) +
          (entry.name.startsWith(whole) || entry.fullName.startsWith(whole) ? 100 : 0),
      })),
    PALETTE_LIMITS.repos,
  );
  const shown = new Set(literal);
  const byText = [
    ...literal,
    ...rankByAbbreviation(
      literal.length < PALETTE_LIMITS.repos ? index.repos.filter((entry) => !shown.has(entry)) : [],
      query,
      (entry) => entry.repo.fullName,
      PALETTE_LIMITS.repos - literal.length,
    ),
  ];
  const repos = [...byText.map(toResult), ...relatedRepos(query, index, byText)];

  const tastemakers = rank(
    data.tastemakers.flatMap((tm) => {
      const login = tm.login.toLowerCase();
      return matches(`@${login}\n${(tm.note ?? "").toLowerCase()}`)
        ? [{ item: tm, score: scoreText(`@${login}`, terms.map((x) => (x.startsWith("@") ? x : `@${x}`))) }]
        : [];
    }),
    PALETTE_LIMITS.tastemakers,
  );

  return { recent: [], used: [], actions, studios: [], repos, tastemakers };
}

/** Cmd+K on Apple platforms, Ctrl+K elsewhere (so macOS keeps Ctrl+K "kill line"). */
export function isPaletteShortcut(
  ev: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  apple: boolean = isApplePlatform(),
): boolean {
  if (ev.altKey || ev.shiftKey || ev.key.toLowerCase() !== "k") return false;
  return apple ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
}

const VIEW_ACTIONS = ["view:explore", "view:library", "view:people", "view:settings"] as const;

/** Alt+1 to Alt+4 open the four views, in sidebar order. */
export function viewShortcutAction(
  ev: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): (typeof VIEW_ACTIONS)[number] | null {
  if (!ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return null;
  // `code`, not `key`: Option+1 types a symbol on macOS. Numpad digits stay free for Alt codes.
  const digit = /^Digit([1-4])$/.exec(ev.code)?.[1];
  return digit ? VIEW_ACTIONS[Number(digit) - 1] : null;
}

function actionShortcutLabel(id: PaletteActionId): string | null {
  const key = FONT_SHORTCUT_KEYS[id];
  if (key) return isApplePlatform() ? `⌥${key}` : `Alt ${key}`;
  const position = (VIEW_ACTIONS as readonly string[]).indexOf(id) + 1;
  return position === 0 ? null : viewShortcutLabel(position);
}

/** Leaves an inert fading copy of a dialog, so the real one can unmount at once. */
export function ghostDialogExit(backdrop: HTMLElement | null, surface: HTMLElement | null): void {
  ghostExit(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 100 });
  ghostExit(
    surface,
    [
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(0.985)" },
    ],
    { duration: 100 },
  );
}

type CopyKey =
  | "title"
  | "placeholder"
  | "close"
  | "actions"
  | "repos"
  | "popular"
  | "recent"
  | "views"
  | "goTo"
  | "empty"
  | "kept"
  | "skipped"
  | "move"
  | "run"
  | Exclude<PaletteActionId, `view:${string}` | FontActionId>;

const COPY: Record<SupportedLocale, Record<CopyKey, string>> = {
  en: {
    title: "Command palette",
    placeholder: "Search repositories, tastemakers or actions…",
    close: "Close command palette",
    actions: "Actions",
    repos: "Repositories",
    popular: "Recently popular",
    recent: "Continue reading",
    views: "Go to",
    goTo: "Go to {view}",
    empty: "No matching results",
    kept: "Saved",
    skipped: "Skipped",
    move: "Move",
    run: "Open",
    sync: "Sync Stars now",
    capture: QUICK_CAPTURE_LABEL.en,
    theme: "Toggle light / dark theme",
    shortcuts: "Keyboard shortcuts",
    zen: "Zen Focus Triage",
    passport: "Taste Passport",
    pack: "Collection Pack: export or import",
    scout: ARTICLE_SCOUT_LABEL.en,
    queue: READING_QUEUE_LABEL.en,
    watchlist: SIGNAL_WATCHLIST_LABEL.en,
    notes: NOTES_SEARCH_LABEL.en,
    recap: RECAP_LABEL.en,
    "habit-studio": CURATION_HABIT_STUDIO_LABEL.en,
    "since-last-visit": SINCE_LAST_VISIT_LABEL.en,
    "weekly-review": WEEKLY_REVIEW_LABEL.en,
    "starter-packs": STARTER_PACKS_LABEL.en,
    "focus-reading": "Toggle focus reading mode",
  },
  "zh-TW": {
    title: "命令面板",
    placeholder: "搜尋專案、策展人或動作…",
    close: "關閉命令面板",
    actions: "快捷動作",
    repos: "專案",
    popular: "近期熱門專案",
    recent: "繼續閱讀",
    views: "前往",
    goTo: "前往{view}",
    empty: "找不到符合的結果",
    kept: "已收錄",
    skipped: "已略過",
    move: "移動",
    run: "開啟",
    sync: "立即同步星標",
    capture: QUICK_CAPTURE_LABEL["zh-TW"],
    theme: "切換深色／淺色主題",
    shortcuts: "鍵盤快捷鍵",
    zen: "專注分診",
    passport: "品味護照",
    pack: "合集分享包",
    scout: ARTICLE_SCOUT_LABEL["zh-TW"],
    queue: READING_QUEUE_LABEL["zh-TW"],
    watchlist: SIGNAL_WATCHLIST_LABEL["zh-TW"],
    notes: NOTES_SEARCH_LABEL["zh-TW"],
    recap: RECAP_LABEL["zh-TW"],
    "habit-studio": CURATION_HABIT_STUDIO_LABEL["zh-TW"],
    "since-last-visit": SINCE_LAST_VISIT_LABEL["zh-TW"],
    "weekly-review": WEEKLY_REVIEW_LABEL["zh-TW"],
    "starter-packs": STARTER_PACKS_LABEL["zh-TW"],
    "focus-reading": "切換專注閱讀模式",
  },
  "zh-CN": {
    title: "命令面板",
    placeholder: "搜索项目、策展人或操作…",
    close: "关闭命令面板",
    actions: "快捷操作",
    repos: "项目",
    popular: "近期热门项目",
    recent: "继续阅读",
    views: "前往",
    goTo: "前往{view}",
    empty: "没有匹配的结果",
    kept: "已收录",
    skipped: "已略过",
    move: "移动",
    run: "打开",
    sync: "立即同步星标",
    capture: QUICK_CAPTURE_LABEL["zh-CN"],
    theme: "切换深色／浅色主题",
    shortcuts: "键盘快捷键",
    zen: "专注分诊",
    passport: "品味护照",
    pack: "合集分享包",
    scout: ARTICLE_SCOUT_LABEL["zh-CN"],
    queue: READING_QUEUE_LABEL["zh-CN"],
    watchlist: SIGNAL_WATCHLIST_LABEL["zh-CN"],
    notes: NOTES_SEARCH_LABEL["zh-CN"],
    recap: RECAP_LABEL["zh-CN"],
    "habit-studio": CURATION_HABIT_STUDIO_LABEL["zh-CN"],
    "since-last-visit": SINCE_LAST_VISIT_LABEL["zh-CN"],
    "weekly-review": WEEKLY_REVIEW_LABEL["zh-CN"],
    "starter-packs": STARTER_PACKS_LABEL["zh-CN"],
    "focus-reading": "切换专注阅读模式",
  },
  ja: {
    title: "コマンドパレット",
    placeholder: "リポジトリ、キュレーター、操作を検索…",
    close: "コマンドパレットを閉じる",
    actions: "操作",
    repos: "リポジトリ",
    popular: "最近人気のリポジトリ",
    recent: "続きを読む",
    views: "ページを開く",
    goTo: "「{view}」を開く",
    empty: "一致する結果がありません",
    kept: "保存済み",
    skipped: "スキップ済み",
    move: "移動",
    run: "開く",
    sync: "今すぐスターを同期",
    capture: QUICK_CAPTURE_LABEL.ja,
    theme: "ライト／ダークテーマを切り替え",
    shortcuts: "キーボードショートカット",
    zen: "集中トリアージ",
    passport: "テイストパスポート",
    pack: "コレクションパック",
    scout: ARTICLE_SCOUT_LABEL.ja,
    queue: READING_QUEUE_LABEL.ja,
    watchlist: SIGNAL_WATCHLIST_LABEL.ja,
    notes: NOTES_SEARCH_LABEL.ja,
    recap: RECAP_LABEL.ja,
    "habit-studio": CURATION_HABIT_STUDIO_LABEL.ja,
    "since-last-visit": SINCE_LAST_VISIT_LABEL.ja,
    "weekly-review": WEEKLY_REVIEW_LABEL.ja,
    "starter-packs": STARTER_PACKS_LABEL.ja,
    "focus-reading": "集中読書モードを切り替え",
  },
  ko: {
    title: "명령 팔레트",
    placeholder: "저장소, 큐레이터, 작업 검색…",
    close: "명령 팔레트 닫기",
    actions: "빠른 작업",
    repos: "저장소",
    popular: "최근 인기 저장소",
    recent: "이어서 읽기",
    views: "페이지 이동",
    goTo: "{view}(으)로 이동",
    empty: "일치하는 결과가 없습니다",
    kept: "보관됨",
    skipped: "건너뜀",
    move: "이동",
    run: "열기",
    sync: "지금 스타 동기화",
    capture: QUICK_CAPTURE_LABEL.ko,
    theme: "라이트/다크 테마 전환",
    shortcuts: "키보드 단축키",
    zen: "집중 분류",
    passport: "취향 여권",
    pack: "컬렉션 팩",
    scout: ARTICLE_SCOUT_LABEL.ko,
    queue: READING_QUEUE_LABEL.ko,
    watchlist: SIGNAL_WATCHLIST_LABEL.ko,
    notes: NOTES_SEARCH_LABEL.ko,
    recap: RECAP_LABEL.ko,
    "habit-studio": CURATION_HABIT_STUDIO_LABEL.ko,
    "since-last-visit": SINCE_LAST_VISIT_LABEL.ko,
    "weekly-review": WEEKLY_REVIEW_LABEL.ko,
    "starter-packs": STARTER_PACKS_LABEL.ko,
    "focus-reading": "집중 읽기 모드 전환",
  },
};

const ACTION_ICONS: Record<PaletteActionId, typeof Compass> = {
  sync: ArrowsClockwise,
  capture: Plus,
  "view:explore": Compass,
  "view:library": BookmarkSimple,
  "view:people": Users,
  "view:settings": GearSix,
  theme: Moon,
  shortcuts: Keyboard,
  "font:larger": TextAa,
  "font:smaller": TextAa,
  "font:reset": TextAa,
  "font:compact": TextAa,
  "font:default": TextAa,
  "font:comfortable": TextAa,
  "font:large": TextAa,
  zen: CardsThree,
  passport: IdentificationCard,
  pack: Package,
  scout: Article,
  queue: BookOpen,
  watchlist: Binoculars,
  "starter-packs": UsersThree,
  notes: Note,
  recap: ClockCounterClockwise,
  "habit-studio": Target,
  "since-last-visit": Footprints,
  "focus-reading": BookOpen,
  "weekly-review": ListChecks,
};

const ACTION_IDS = Object.keys(ACTION_ICONS) as PaletteActionId[];

function isFontAction(id: PaletteActionId): id is FontActionId {
  return id.startsWith("font:");
}

function fontActionLabel(id: FontActionId, locale: SupportedLocale): string {
  const copy = FONT_SIZE_COPY[locale] ?? FONT_SIZE_COPY.en;
  const what = id.slice("font:".length) as "larger" | "smaller" | "reset" | FontScalePreset;
  if (what === "larger" || what === "smaller" || what === "reset") return copy[what];
  return `${copy.title}: ${copy.names[what]} (${fontScalePercent(what)})`;
}

const FONT_SHORTCUT_KEYS: Partial<Record<PaletteActionId, string>> = {
  "font:larger": "=",
  "font:smaller": "-",
  "font:reset": "0",
};

function isViewAction(id: PaletteActionId): id is (typeof VIEW_ACTIONS)[number] {
  return id.startsWith("view:");
}

/** The headings of the studios without a query. Any other command stays under "Actions". */
const READ_ACTIONS: ReadonlySet<PaletteActionId> = new Set([
  "zen",
  "queue",
  "notes",
  "recap",
  "habit-studio",
  "since-last-visit",
  "weekly-review",
  "focus-reading",
]);
const DISCOVER_ACTIONS: ReadonlySet<PaletteActionId> = new Set(["passport", "pack", "scout", "watchlist", "starter-packs"]);

const CAPTURE_KEYWORDS =
  "quick capture add new repo repository github url links paste import markdown list chat ssh +";

/** Wording used by the product brief, still searchable next to the on-screen view names. */
const VIEW_ALIASES: Partial<Record<PaletteActionId, string>> = {
  "view:library": "library 收藏庫 收藏库",
  "view:people": "tastemakers 策展人",
};

/** View actions reuse the sidebar's own names; English always stays searchable. */
export function paletteActions(locale: SupportedLocale): PaletteAction[] {
  const copy = COPY[locale] ?? COPY.en;
  return ACTION_IDS.map((id) => {
    if (isFontAction(id)) {
      return {
        id,
        label: fontActionLabel(id, locale),
        keywords: `font text size zoom 字體 字体 字級 文字 글자 ${fontActionLabel(id, "en")}`,
      };
    }
    if (!isViewAction(id)) {
      return {
        id,
        label: copy[id],
        keywords:
          id === "capture"
            ? CAPTURE_KEYWORDS
            : id === "habit-studio"
              ? "curation habit weekly goals streak progress " + COPY.en[id]
              : id === "weekly-review"
                ? "weekly review plan checklist wizard " + COPY.en[id]
                : id === "since-last-visit"
                  ? "what changed new archived license release stars " + COPY.en[id]
                  : id === "focus-reading"
                    ? `focus reading mode reading progress wide drawer width zen 專注閱讀 专注阅读 阅读进度 集中読書 집중 읽기 ${COPY.en[id]}`
                    : id === "starter-packs"
                    ? `curators tastemakers 精選包 策展人 精选包 スターターパック 스타터 팩 ${COPY.en[id]}`
                  : id === "shortcuts"
                    ? `show help ${SHORTCUT_STUDIO_LABEL.en} ${SHORTCUT_STUDIO_LABEL[locale] ?? ""}`
                    : COPY.en[id],
      };
    }
    const tab = id.slice("view:".length) as "explore" | "library" | "people" | "settings";
    const view = t(locale, `nav.${tab}`);
    return {
      id,
      label: copy.goTo.replace("{view}", view),
      keywords: `go to ${tab} ${VIEW_ALIASES[id] ?? ""}`,
    };
  });
}

export interface CommandPaletteProps extends Omit<PaletteData, "actions" | "usedActionIds"> {
  locale: SupportedLocale;
  /** Demo mode shows, and searches, the built-in notes in the UI language. */
  mode: AsterismState["config"]["mode"];
  onClose: () => void;
  onAction: (id: PaletteActionId) => void;
  onOpenRepo: (repoFullName: string, starredBy: StarredBy) => void;
  onSelectTastemaker: (login: string) => void;
}

/** A name with the letters the query matched in bold. */
function Matched({ text, ranges }: { text: string; ranges: ReturnType<typeof highlightRanges> }) {
  if (ranges.length === 0) return <>{text}</>;
  return splitHighlightSegments(text, ranges).map((part, i) =>
    part.highlighted ? (
      <mark key={i} className="bg-transparent font-bold text-[var(--starlight-ink)]">
        {part.text}
      </mark>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
}

/** Every row fills the same three columns so all labels share one left edge. */
interface Option {
  key: string;
  run: () => void;
  icon: React.ReactNode;
  label: React.ReactNode;
  tail?: React.ReactNode;
}

/** What an empty search lists on a phone, so that the tools stay a short scroll away. */
const PHONE_LIMITS = { repos: 5, people: 3 } as const;

/** Long enough that a screen reader hears one count after typing, not one per letter. */
const ANNOUNCE_DELAY_MS = 400;

function KeyHint({ keys, label, className = "" }: { keys: string[]; label: string; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${className}`}>
      {keys.map((key) => (
        <kbd key={key} className="kbd-key">
          {key}
        </kbd>
      ))}
      {label}
    </span>
  );
}

/** Mounted only while open, so the query and selection reset on every opening. */
export function CommandPalette({
  locale,
  mode,
  repos,
  events,
  decisions,
  tastemakers,
  me,
  recentRepoKeys,
  onClose,
  onAction,
  onOpenRepo,
  onSelectTastemaker,
}: CommandPaletteProps) {
  const copy = COPY[locale] ?? COPY.en;
  const strings = PALETTE_STRINGS[locale] ?? PALETTE_STRINGS.en;
  const phone = useMediaQuery(TAB_BAR_LAYOUT);
  const [query, setQuery] = useState("");
  const [usedActionIds, setUsedActionIds] = useState(() => readPaletteHistory(ACTION_IDS));
  const [announcement, setAnnouncement] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const close = useStableCallback(() => {
    ghostDialogExit(backdropRef.current, surfaceRef.current);
    onClose();
  });
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose: close });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  /** The press began in the palette, e.g. to select the query, and ended on the backdrop. */
  const pressedInsideRef = useRef(false);

  // Declared after useDialogFocus: the hook has to record the opener before focus moves.
  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  // On document, so it runs before the opener on window: the chord that opened the palette
  // also closes it, with the same exit as Escape.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || !isPaletteShortcut(ev)) return;
      ev.preventDefault();
      if (!ev.repeat) close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const index = useMemo(
    () => buildPaletteIndex({ repos, events, decisions, me }),
    [repos, events, decisions, me],
  );
  const shownTastemakers = useMemo(
    () =>
      mode === "demo"
        ? tastemakers.map((tm) => ({ ...tm, note: localizeDemoNote(tm.note, locale) }))
        : tastemakers,
    [mode, tastemakers, locale],
  );
  const results = useMemo(
    () =>
      searchCommandPalette(
        query,
        {
          actions: paletteActions(locale),
          repos,
          events,
          decisions,
          tastemakers: shownTastemakers,
          me,
          recentRepoKeys,
          usedActionIds,
        },
        index,
      ),
    [query, locale, repos, events, decisions, shownTastemakers, me, recentRepoKeys, usedActionIds, index],
  );

  const choose = (run: () => void) => {
    close();
    run();
  };

  const toActionOption = (action: PaletteAction): Option => {
    const Icon = ACTION_ICONS[action.id];
    const shortcut = action.id === "shortcuts" ? "?" : actionShortcutLabel(action.id);
    return {
      key: action.id,
      run: () => {
        recordPaletteCommand(action.id, ACTION_IDS);
        choose(() => onAction(action.id));
      },
      icon: <Icon size={16} style={{ color: "var(--ink-muted)" }} />,
      label: <Matched text={action.label} ranges={highlightRanges(action.label, query)} />,
      tail: shortcut && <kbd className="kbd-key [@media(hover:none)]:hidden">{shortcut}</kbd>,
    };
  };

  const toRepoOption = (
    { repo, starredBy, status, semanticScore }: PaletteRepoResult,
    showLanguage = false,
  ): Option => {
    const slash = repo.fullName.indexOf("/") + 1;
    // Matched as one name, shown as two parts.
    const ranges = highlightRanges(repo.fullName, query);
    const nameRanges = ranges.map(([start, end]) => [Math.max(0, start - slash), end - slash] as const);
    const percent = semanticScore === undefined ? null : Math.round(semanticScore * 100);
    const similarity = percent === null ? undefined : t(locale, "drawer.similar.match", { percent });
    return {
      key: `repo:${repo.fullName}`,
      run: () => choose(() => onOpenRepo(repo.fullName, starredBy)),
      icon: (
        <span
          className="h-2 w-2 rounded-full"
          style={{
            background: repo.language ? languageColor(repo.language) : "var(--border-strong)",
          }}
        />
      ),
      label: (
        <>
          <span className="font-mono-code">
            <span style={{ color: "var(--ink-muted)" }}>
              <Matched text={repo.fullName.slice(0, slash)} ranges={ranges} />
            </span>
            <span className="font-[550]">
              <Matched text={repo.fullName.slice(slash)} ranges={nameRanges} />
            </span>
          </span>
          {repo.description && (
            <span className="palette-note ml-2.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
              {repo.description}
            </span>
          )}
        </>
      ),
      tail: (
        <>
          {percent !== null && (
            <span
              data-testid="semantic-badge"
              title={similarity}
              className="tabular rounded-[var(--radius-sm)] border px-1.5 text-[11.5px] leading-[18px]"
              style={{ borderColor: "var(--divider)" }}
            >
              <span aria-hidden="true">{percent}%</span>
              <span className="sr-only">{similarity}</span>
            </span>
          )}
          {status && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="status-dot"
                style={{ background: status === "keep" ? "var(--status-ok)" : "var(--ink-faint)" }}
              />
              <span className="max-sm:sr-only">{status === "keep" ? copy.kept : copy.skipped}</span>
            </span>
          )}
          {repo.language && (
            <span className={showLanguage ? "max-sm:sr-only" : "sr-only"}>{repo.language}</span>
          )}
          <span className="tabular inline-flex items-center gap-1">
            <Star size={13} aria-hidden="true" />
            {formatStars(repo.stars)}
          </span>
        </>
      ),
    };
  };

  const searching = query.trim() !== "";
  const people = phone && !searching ? shownTastemakers.slice(0, PHONE_LIMITS.people) : results.tastemakers;
  const peopleOptions: Option[] = people.map((tm) => ({
    key: `person:${tm.login}`,
    run: () => choose(() => onSelectTastemaker(tm.login)),
    // Public avatar link, no API quota; offline it stays a monogram.
    icon: <UserAvatar login={tm.login} size={20} />,
    label: (
      <>
        <span className="font-mono-code">@{tm.login}</span>
        {tm.note && (
          <span className="palette-note ml-2.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
            {tm.note}
          </span>
        )}
      </>
    ),
  }));

  // While searching, all actions stay one list so the best match comes first.
  const sectionOf = ({ id }: PaletteAction) =>
    searching
      ? "actions"
      : isViewAction(id)
        ? "views"
        : isFontAction(id)
          ? "font"
        : READ_ACTIONS.has(id)
          ? "read"
          : DISCOVER_ACTIONS.has(id)
            ? "discover"
            : "actions";
  const actionGroup = (id: ReturnType<typeof sectionOf>, label: string) => ({
    id,
    label,
    options: [...results.actions, ...results.studios]
      .filter((action) => sectionOf(action) === id)
      .map(toActionOption),
  });
  const recentGroup = {
    id: "recent",
    label: copy.recent,
    options: results.recent.map((result) => toRepoOption(result, true)),
  };
  const toolGroups = [
    { id: "used", label: strings.used, options: results.used.map(toActionOption) },
    actionGroup("actions", copy.actions),
    actionGroup("views", copy.views),
    actionGroup("read", strings.read),
    actionGroup("discover", strings.discover),
    actionGroup("font", (FONT_SIZE_COPY[locale] ?? FONT_SIZE_COPY.en).title),
  ];
  const repoGroup = {
    id: "repos",
    label: searching ? copy.repos : copy.popular,
    options: results.repos
      .slice(0, phone && !searching ? PHONE_LIMITS.repos : undefined)
      .map((result) => toRepoOption(result)),
  };
  const peopleGroup = { id: "people", label: t(locale, "nav.people"), options: peopleOptions };
  // Repositories that are only about the same concept do not push a tool found by its name down.
  const onlyRelated = searching && results.repos[0]?.semanticScore !== undefined;
  const groups = (
    !phone
      ? [recentGroup, ...toolGroups, repoGroup, peopleGroup]
      : onlyRelated
        ? [peopleGroup, ...toolGroups, repoGroup]
        : [recentGroup, repoGroup, peopleGroup, ...toolGroups]
  ).filter((group) => group.options.length > 0);
  const options = groups.flatMap((group) => group.options);
  // The list can shrink underneath the selection (e.g. a sync finishing while open).
  const active = Math.min(activeIndex, Math.max(0, options.length - 1));
  const activeKey = options[active]?.key;
  const empty = options.length === 0;
  const resultCount =
    options.length === 1 ? strings.oneResult : strings.results.replace("{count}", String(options.length));

  useEffect(() => {
    // The first row brings its group heading back into view with it.
    if (active === 0) {
      listRef.current?.scrollTo({ top: 0 });
      return;
    }
    const row = listRef.current?.querySelector('[aria-selected="true"]');
    // So does the first row of any other group. The row comes last: it matters most.
    if (row?.previousElementSibling?.id) row.previousElementSibling.scrollIntoView({ block: "nearest" });
    row?.scrollIntoView({ block: "nearest" });
  }, [active, activeKey]);

  useEffect(() => {
    if (!searching || empty) {
      setAnnouncement("");
      return;
    }
    const timer = setTimeout(() => setAnnouncement(resultCount), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searching, empty, resultCount]);

  const clearQuery = () => {
    setQuery("");
    setActiveIndex(0);
    inputRef.current?.focus({ preventScroll: true });
  };

  const clearUsed = () => {
    clearPaletteHistory();
    setUsedActionIds([]);
    setActiveIndex(0);
    setAnnouncement(strings.usedCleared);
    // The button goes away with the group.
    inputRef.current?.focus({ preventScroll: true });
  };

  /** The first row of the next group, or of this one and then the ones before. */
  const jumpGroup = (forward: boolean) => {
    let start = 0;
    const starts = groups.map((group) => (start += group.options.length) - group.options.length);
    if (starts.length < 2) return active;
    return forward
      ? (starts.find((first) => first > active) ?? starts[0])
      : (starts.filter((first) => first < active).at(-1) ?? starts.at(-1) ?? 0);
  };

  const onKeyDown = (ev: ReactKeyboardEvent) => {
    // Enter / arrows / Escape belong to the IME while a CJK composition is open.
    if (ev.nativeEvent.isComposing || ev.keyCode === 229) {
      if (ev.key === "Escape") ev.preventDefault();
      return;
    }
    const view = viewShortcutAction(ev.nativeEvent);
    if (view) {
      ev.preventDefault();
      if (!ev.repeat) choose(() => onAction(view));
      return;
    }
    const paletteKey = matchPaletteNavigationKey(ev.nativeEvent);
    const delta =
      ev.key === "ArrowDown" || paletteKey === "next"
        ? 1
        : ev.key === "ArrowUp" || paletteKey === "previous"
          ? -1
          : 0;
    if (delta !== 0) {
      ev.preventDefault();
      if (options.length > 0) setActiveIndex((active + delta + options.length) % options.length);
    } else if (
      (paletteKey === "nextGroup" || paletteKey === "previousGroup") &&
      query.trim() &&
      !empty
    ) {
      ev.preventDefault();
      setActiveIndex(jumpGroup(paletteKey === "nextGroup"));
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (!ev.repeat) options[active]?.run();
    }
  };

  let position = 0;

  return (
    <div
      ref={panelRef}
      className="palette-frame fixed inset-0 z-50 flex items-start justify-center sm:p-4 sm:pt-[14vh]"
      onMouseDown={(ev) => {
        pressedInsideRef.current = surfaceRef.current?.contains(ev.target as Node) ?? false;
      }}
      onClick={() => {
        if (!pressedInsideRef.current) close();
        pressedInsideRef.current = false;
      }}
      // A press on a heading moves the focus here, where typing would do nothing.
      onFocus={(ev) => {
        if (ev.target === ev.currentTarget) inputRef.current?.focus({ preventScroll: true });
      }}
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      tabIndex={-1}
      data-testid="command-palette"
    >
      {/* A sibling, not the parent: a parent backdrop-filter would hide the page from the glass blur. */}
      <div ref={backdropRef} aria-hidden="true" className="drawer-backdrop palette-backdrop absolute inset-0" />
      <div
        ref={surfaceRef}
        // `!` because .dialog-surface is unlayered. Reduced transparency falls back to the solid surface.
        className="dialog-surface palette-surface relative flex max-h-[min(520px,72dvh)] w-full max-w-[600px] flex-col overflow-hidden bg-[color-mix(in_srgb,var(--surface-elevated)_88%,transparent)]! backdrop-blur-xl backdrop-saturate-150 [@media(prefers-reduced-transparency:reduce)]:bg-[var(--surface-elevated)]! [@media(prefers-reduced-transparency:reduce)]:backdrop-filter-none"
        onClick={(ev) => {
          ev.stopPropagation();
          pressedInsideRef.current = false;
        }}
      >
        <div
          className="flex h-12 shrink-0 items-center gap-2.5 border-b pl-4 pr-2.5"
          style={{ borderColor: "var(--divider)" }}
        >
          <MagnifyingGlass size={16} className="mx-0.5 shrink-0" style={{ color: "var(--ink-muted)" }} />
          <span id="command-palette-keys" hidden>
            {strings.keys}
          </span>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={!empty}
            aria-controls="command-palette-list"
            aria-activedescendant={empty ? undefined : `command-palette-option-${active}`}
            aria-describedby="command-palette-keys"
            aria-autocomplete="list"
            aria-label={copy.placeholder}
            placeholder={phone ? strings.shortPlaceholder : copy.placeholder}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="go"
            spellCheck={false}
            value={query}
            onChange={(ev) => {
              setQuery(ev.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            // 16px on phones: iOS zooms the page into any smaller field.
            className="min-w-0 flex-1 text-ellipsis border-0 bg-transparent p-0 text-[16px] placeholder:text-[var(--ink-muted)] focus:outline-none focus-visible:outline-none sm:text-[15px]"
            style={{ color: "var(--ink)", outline: "none" }}
          />
          <button
            type="button"
            onClick={close}
            className="btn-ghost shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: "4px 6px" }}
            aria-label={copy.close}
            aria-keyshortcuts="Escape"
          >
            {/* Drawn by CSS: as text, "Esc" would be a visible label the name lacks (WCAG 2.5.3) */}
            <kbd
              aria-hidden="true"
              data-key="Esc"
              className="kbd-key after:content-[attr(data-key)] [@media(hover:none)]:hidden"
            />
            <X size={16} aria-hidden="true" className="hidden [@media(hover:none)]:block" />
          </button>
        </div>

        <div
          ref={listRef}
          id="command-palette-list"
          role="listbox"
          aria-label={copy.title}
          hidden={empty}
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain py-1.5"
          style={{ scrollPaddingBlock: 8 }}
        >
          {groups.map((group) => (
            <div
              key={group.id}
              role="group"
              aria-labelledby={`command-palette-group-${group.id}`}
              className="border-t pb-1.5 pt-1.5 first:border-t-0 first:pt-0 last:pb-0"
              style={{ borderColor: "var(--divider)" }}
            >
              <div
                id={`command-palette-group-${group.id}`}
                className="mx-1 truncate px-3 pb-1 pt-1.5 text-[11.5px] font-[550]"
                style={{ color: "var(--ink-muted)" }}
              >
                {group.label}
              </div>
              {group.options.map((option) => {
                const i = position++;
                const selected = i === active;
                return (
                  <div
                    key={option.key}
                    id={`command-palette-option-${i}`}
                    role="option"
                    aria-selected={selected}
                    data-key={option.key}
                    // The same amber axis and wash as the selected row in Explore.
                    className={`palette-option mx-1.5 grid h-9 cursor-pointer grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 text-[13px] [@media(hover:none)]:h-11 ${
                      selected ? "row-selected" : ""
                    }`}
                    style={{ borderRadius: "var(--radius-sm)", color: "var(--ink)" }}
                    // Keep focus in the input; mousemove (not enter) ignores scroll-induced hovers.
                    onMouseDown={(ev) => ev.preventDefault()}
                    onMouseMove={() => setActiveIndex(i)}
                    onClick={option.run}
                  >
                    <span className="flex items-center justify-center">{option.icon}</span>
                    <span className="truncate">{option.label}</span>
                    <span
                      className="inline-flex items-center gap-3 whitespace-nowrap text-[12px]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {option.tail}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {empty && (
          <div
            data-testid="command-palette-empty"
            className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto px-6 py-8 text-center"
          >
            <MagnifyingGlass size={20} aria-hidden="true" style={{ color: "var(--ink-faint)" }} />
            <p className="mt-2 text-[13px] font-[550]" style={{ color: "var(--ink)" }}>
              {copy.empty}
            </p>
            <p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
              {strings.emptyHint}
            </p>
            {searching && (
              <button
                type="button"
                className="btn-secondary mt-3 h-8 [@media(hover:none)]:h-11"
                style={{ fontSize: 12 }}
                onClick={clearQuery}
              >
                {strings.clearQuery}
              </button>
            )}
          </div>
        )}
        <div role="status" className="sr-only">
          {empty ? copy.empty : announcement}
        </div>

        <div
          className={`flex h-9 shrink-0 items-center gap-4 border-t pl-4 pr-2 text-[11.5px] [@media(hover:none)]:h-11 ${
            (searching && !empty) || results.used.length > 0 ? "" : "[@media(hover:none)]:hidden"
          }`}
          style={{ borderColor: "var(--divider)", color: "var(--ink-muted)" }}
        >
          {/* Screen readers get the same as one sentence, with the input. */}
          <div aria-hidden="true" className="flex shrink-0 items-center gap-4 [@media(hover:none)]:hidden">
            <KeyHint keys={["↑", "↓"]} label={copy.move} />
            <KeyHint keys={["Enter"]} label={copy.run} className="max-[374px]:hidden" />
            <KeyHint keys={["PgUp", "PgDn"]} label={strings.section} className="max-sm:hidden" />
          </div>
          {searching && !empty && (
            <span aria-hidden="true" className="tabular ml-auto shrink-0 pr-2">
              {resultCount}
            </span>
          )}
          {results.used.length > 0 && (
            <button
              type="button"
              className="btn-ghost ml-auto h-7 min-w-0 [@media(hover:none)]:h-11"
              style={{ padding: "0 8px", fontSize: 11.5 }}
              onClick={clearUsed}
            >
              <span className="truncate leading-normal">{strings.clearUsed}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
