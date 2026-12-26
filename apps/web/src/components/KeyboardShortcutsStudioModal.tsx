/**
 * Keyboard shortcuts studio: the searchable, cross-platform cheat sheet.
 *
 * Asterism is driven by the keyboard, but the shortcut sheet that ships inside the app is a
 * static sheet: it is bound to one platform's glyphs and it cannot be searched. This modal is
 * the studio version of it. It lists the real Asterism workflows, lets the reader filter them
 * by category, search them by name, description or key glyph, flip between the macOS and the
 * Windows / Linux notation, and hand the whole list over as a Markdown cheat sheet.
 *
 * It is a pure view. The five-locale copy and the shortcut table live here so the shared
 * message catalogue stays untouched, and the host decides what happens with the Markdown.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, MagnifyingGlass, X } from "@phosphor-icons/react";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { PALETTE_NAVIGATION_KEYS } from "../lib/paletteNavigationKeys";

/* -------------------------------------------------------------------------- */
/* View shapes                                                                */
/* -------------------------------------------------------------------------- */

/** What a shortcut belongs to. The five groups the cheat sheet is split into. */
export type ShortcutCategory = "navigation" | "triage" | "library" | "studios" | "accessibility";

/** Which glyph set a shortcut is shown with. */
export type ShortcutPlatform = "mac" | "other";

/** One shortcut, ready to be rendered. */
export interface KeyboardShortcutEntry {
  id: string;
  category: ShortcutCategory;
  /** The macOS glyphs, for example ["⌘", "K"] or ["F"]. */
  keysMac: readonly string[];
  /** The Windows / Linux glyphs, for example ["Ctrl", "K"] or ["F"]. */
  keysOther: readonly string[];
  label: string;
  description?: string;
}

export interface KeyboardShortcutsStudioModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The platform the glyphs are shown with. Detected safely when it is not given. */
  platform?: ShortcutPlatform;
  /** A custom list. The built-in Asterism table is used when it is not given. */
  shortcuts?: readonly KeyboardShortcutEntry[];
  /** Called with the Markdown cheat sheet when the reader asks for it. */
  onCopyCheatsheet?: (markdown: string) => void | Promise<void>;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* Locales and copy                                                           */
/* -------------------------------------------------------------------------- */

/** Every locale the studio speaks, in the order the product ships them. */
export const KEYBOARD_SHORTCUTS_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
export type KeyboardShortcutsLocale = (typeof KEYBOARD_SHORTCUTS_LOCALES)[number];

/** The five groups, in the order they are shown. */
export const KEYBOARD_SHORTCUT_CATEGORIES = [
  "navigation",
  "triage",
  "library",
  "studios",
  "accessibility",
] as const;

/** The capsule that means "no filter". */
export type ShortcutCategoryFilter = "all" | ShortcutCategory;

/** The capsules, in display order. */
export const KEYBOARD_SHORTCUT_FILTERS: readonly ShortcutCategoryFilter[] = [
  "all",
  ...KEYBOARD_SHORTCUT_CATEGORIES,
];

export interface KeyboardShortcutsCopy {
  title: string;
  subtitle: string;
  /** Accessible name of the close button. */
  close: string;
  /** Accessible name of the search field. */
  search: string;
  searchPlaceholder: string;
  /** The button that empties the search field. */
  clearSearch: string;
  /** Accessible name of the category row. */
  filters: string;
  /** Visible label of the "no filter" capsule. */
  all: string;
  /** Accessible name of the "no filter" capsule. */
  allCategories: string;
  categories: Record<ShortcutCategory, string>;
  /** Accessible name of the platform switch. */
  platform: string;
  platformMac: string;
  platformOther: string;
  copyCheatsheet: string;
  copied: string;
  copyFailed: string;
  /** How many shortcuts are on screen. */
  resultCount: (count: number) => string;
  noMatch: string;
  resetFilters: string;
  /** The custom list is empty, so there is nothing to show at all. */
  empty: string;
  /** The platform line of the Markdown cheat sheet. */
  cheatsheetPlatform: (label: string) => string;
}

const COPY: Record<KeyboardShortcutsLocale, KeyboardShortcutsCopy> = {
  "zh-TW": {
    title: "鍵盤快捷鍵總覽",
    subtitle: "Asterism 全部鍵盤工作流：即時搜尋、依分類篩選，並一鍵複製 Markdown 速查表。",
    close: "關閉鍵盤快捷鍵總覽",
    search: "搜尋快捷鍵",
    searchPlaceholder: "依名稱、說明或按鍵搜尋",
    clearSearch: "清空搜尋",
    filters: "快捷鍵分類",
    all: "全部",
    allCategories: "全部分類",
    categories: {
      navigation: "導覽",
      triage: "分流",
      library: "館藏",
      studios: "工作室",
      accessibility: "無障礙",
    },
    platform: "按鍵符號",
    platformMac: "macOS",
    platformOther: "Windows / Linux",
    copyCheatsheet: "複製 Markdown 速查表",
    copied: "已複製速查表",
    copyFailed: "複製失敗，請再試一次",
    resultCount: (count) => count + " 個快捷鍵",
    noMatch: "找不到相符快捷鍵，換個關鍵字或重設篩選試試。",
    resetFilters: "重設篩選",
    empty: "目前沒有可顯示的快捷鍵。",
    cheatsheetPlatform: (label) => "按鍵符號：" + label,
  },
  "zh-CN": {
    title: "键盘快捷键总览",
    subtitle: "Asterism 全部键盘工作流：实时搜索、按分类筛选，并一键复制 Markdown 速查表。",
    close: "关闭键盘快捷键总览",
    search: "搜索快捷键",
    searchPlaceholder: "按名称、说明或按键搜索",
    clearSearch: "清空搜索",
    filters: "快捷键分类",
    all: "全部",
    allCategories: "全部分类",
    categories: {
      navigation: "导航",
      triage: "分流",
      library: "收藏",
      studios: "工作室",
      accessibility: "无障碍",
    },
    platform: "按键符号",
    platformMac: "macOS",
    platformOther: "Windows / Linux",
    copyCheatsheet: "复制 Markdown 速查表",
    copied: "已复制速查表",
    copyFailed: "复制失败，请再试一次",
    resultCount: (count) => count + " 个快捷键",
    noMatch: "找不到相符快捷键，换个关键字或重设筛选试试。",
    resetFilters: "重设筛选",
    empty: "目前没有可显示的快捷键。",
    cheatsheetPlatform: (label) => "按键符号：" + label,
  },
  en: {
    title: "Keyboard shortcut studio",
    subtitle:
      "Every Asterism keyboard workflow: search it live, filter it by category, copy a Markdown cheat sheet in one click.",
    close: "Close the keyboard shortcut studio",
    search: "Search shortcuts",
    searchPlaceholder: "Search by name, description or key",
    clearSearch: "Clear search",
    filters: "Shortcut categories",
    all: "All",
    allCategories: "All categories",
    categories: {
      navigation: "Navigation",
      triage: "Triage",
      library: "Library",
      studios: "Studios",
      accessibility: "Accessibility",
    },
    platform: "Key symbols",
    platformMac: "macOS",
    platformOther: "Windows / Linux",
    copyCheatsheet: "Copy Markdown cheatsheet",
    copied: "Cheatsheet copied",
    copyFailed: "Copy failed, try again",
    resultCount: (count) => count + (count === 1 ? " shortcut" : " shortcuts"),
    noMatch: "No shortcut matches that search. Try another keyword or reset the filters.",
    resetFilters: "Reset filters",
    empty: "There are no shortcuts to show.",
    cheatsheetPlatform: (label) => "Key symbols: " + label,
  },
  ja: {
    title: "キーボードショートカットスタジオ",
    subtitle:
      "Asterism のキーボード操作をひとまとめ。リアルタイム検索、カテゴリ絞り込み、Markdown 早見表のワンクリックコピー。",
    close: "キーボードショートカットスタジオを閉じる",
    search: "ショートカットを検索",
    searchPlaceholder: "名前・説明・キーで検索",
    clearSearch: "検索をクリア",
    filters: "ショートカットのカテゴリ",
    all: "すべて",
    allCategories: "すべてのカテゴリ",
    categories: {
      navigation: "ナビゲーション",
      triage: "仕分け",
      library: "ライブラリ",
      studios: "スタジオ",
      accessibility: "アクセシビリティ",
    },
    platform: "キー表示",
    platformMac: "macOS",
    platformOther: "Windows / Linux",
    copyCheatsheet: "Markdown 早見表をコピー",
    copied: "早見表をコピーしました",
    copyFailed: "コピーに失敗しました。もう一度お試しください",
    resultCount: (count) => "ショートカット " + count + " 件",
    noMatch: "一致するショートカットがありません。別のキーワードを試すか、絞り込みを解除してください。",
    resetFilters: "絞り込みを解除",
    empty: "表示できるショートカットがありません。",
    cheatsheetPlatform: (label) => "キー表示：" + label,
  },
  ko: {
    title: "키보드 단축키 스튜디오",
    subtitle:
      "Asterism의 모든 키보드 작업을 한곳에서. 실시간 검색, 분류 필터, Markdown 요약표 한 번에 복사.",
    close: "키보드 단축키 스튜디오 닫기",
    search: "단축키 검색",
    searchPlaceholder: "이름, 설명 또는 키로 검색",
    clearSearch: "검색 지우기",
    filters: "단축키 분류",
    all: "전체",
    allCategories: "전체 분류",
    categories: {
      navigation: "탐색",
      triage: "분류",
      library: "라이브러리",
      studios: "스튜디오",
      accessibility: "접근성",
    },
    platform: "키 표기",
    platformMac: "macOS",
    platformOther: "Windows / Linux",
    copyCheatsheet: "Markdown 요약표 복사",
    copied: "요약표를 복사했습니다",
    copyFailed: "복사하지 못했습니다. 다시 시도해 주세요",
    resultCount: (count) => "단축키 " + count + "개",
    noMatch: "일치하는 단축키가 없습니다. 다른 키워드를 쓰거나 필터를 초기화하세요.",
    resetFilters: "필터 초기화",
    empty: "표시할 단축키가 없습니다.",
    cheatsheetPlatform: (label) => "키 표기: " + label,
  },
};

/**
 * Resolves a locale to one of the five shipped catalogues.
 *
 * An exact match wins, a regional variant falls back to its base language, and anything
 * unknown falls back to English.
 */
export function resolveKeyboardShortcutsLocale(locale?: string): KeyboardShortcutsLocale {
  if (!locale) return "en";
  const exact = KEYBOARD_SHORTCUTS_LOCALES.find((entry) => entry === locale);
  if (exact) return exact;
  const base = locale.toLowerCase().split(/[-_]/)[0];
  const byBase = KEYBOARD_SHORTCUTS_LOCALES.find(
    (entry) => entry.toLowerCase().split("-")[0] === base,
  );
  return byBase ?? "en";
}

/* -------------------------------------------------------------------------- */
/* The built-in Asterism shortcut table                                       */
/* -------------------------------------------------------------------------- */

/** A shortcut before it is turned into a locale specific entry. */
interface ShortcutSeed {
  id: string;
  category: ShortcutCategory;
  keysMac: readonly string[];
  keysOther: readonly string[];
  copy: Record<KeyboardShortcutsLocale, { label: string; description: string }>;
}

/**
 * The real Asterism workflows, grouped the way the app itself groups them.
 *
 * The glyphs are the ones the app binds today: single keys are shared by every platform,
 * while the command chords differ between macOS (⌘ / ⌥) and Windows / Linux (Ctrl / Alt).
 */
const SEEDS: readonly ShortcutSeed[] = [
  {
    id: "nav-next",
    category: "navigation",
    keysMac: ["J"],
    keysOther: ["J"],
    copy: {
      "zh-TW": { label: "下一筆", description: "移到清單中的下一個項目（方向鍵 ↓ 也可以）" },
      "zh-CN": { label: "下一条", description: "移到列表中的下一个项目（方向键 ↓ 也可以）" },
      en: { label: "Next item", description: "Move to the next item in the list (or press ↓)" },
      ja: { label: "次の項目", description: "リストの次の項目へ移動（↓ キーでも可）" },
      ko: { label: "다음 항목", description: "목록의 다음 항목으로 이동 (↓ 키도 가능)" },
    },
  },
  {
    id: "nav-previous",
    category: "navigation",
    keysMac: ["K"],
    keysOther: ["K"],
    copy: {
      "zh-TW": { label: "上一筆", description: "移到清單中的上一個項目（方向鍵 ↑ 也可以）" },
      "zh-CN": { label: "上一条", description: "移到列表中的上一个项目（方向键 ↑ 也可以）" },
      en: { label: "Previous item", description: "Move to the previous item in the list (or press ↑)" },
      ja: { label: "前の項目", description: "リストの前の項目へ移動（↑ キーでも可）" },
      ko: { label: "이전 항목", description: "목록의 이전 항목으로 이동 (↑ 키도 가능)" },
    },
  },
  {
    id: "nav-open-drawer",
    category: "navigation",
    keysMac: ["Enter"],
    keysOther: ["Enter"],
    copy: {
      "zh-TW": { label: "開啟深度解讀抽屜", description: "打開目前項目的右側深度解讀抽屜" },
      "zh-CN": { label: "打开深度解读抽屉", description: "打开当前项目的右侧深度解读抽屉" },
      en: {
        label: "Open the deep brief drawer",
        description: "Open the deep brief drawer for the current item",
      },
      ja: { label: "詳細ブリーフを開く", description: "現在の項目の詳細ブリーフを右から開く" },
      ko: { label: "심층 브리프 열기", description: "현재 항목의 심층 브리프를 오른쪽에서 열기" },
    },
  },
  {
    id: "nav-open-github",
    category: "navigation",
    keysMac: ["O"],
    keysOther: ["O"],
    copy: {
      "zh-TW": { label: "在 GitHub 開啟", description: "在新分頁開啟目前項目的 GitHub 頁面" },
      "zh-CN": { label: "在 GitHub 打开", description: "在新标签页打开当前项目的 GitHub 页面" },
      en: { label: "Open on GitHub", description: "Open the GitHub page of the current item in a new tab" },
      ja: { label: "GitHub で開く", description: "現在の項目を GitHub で新しいタブに開く" },
      ko: { label: "GitHub에서 열기", description: "현재 항목을 GitHub 새 탭에서 열기" },
    },
  },
  {
    id: "nav-focus-search",
    category: "navigation",
    keysMac: ["/"],
    keysOther: ["/"],
    copy: {
      "zh-TW": { label: "聚焦搜尋框", description: "把焦點移進搜尋框（Esc 清空並離開）" },
      "zh-CN": { label: "聚焦搜索框", description: "把焦点移进搜索框（Esc 清空并离开）" },
      en: {
        label: "Focus search",
        description: "Move the focus into the search field (Esc clears and leaves)",
      },
      ja: { label: "検索にフォーカス", description: "検索ボックスにフォーカスを移す（Esc でクリアして戻る）" },
      ko: { label: "검색창으로 이동", description: "검색창에 포커스를 옮김 (Esc로 비우고 나가기)" },
    },
  },
  {
    id: "nav-only-new",
    category: "navigation",
    keysMac: ["N"],
    keysOther: ["N"],
    copy: {
      "zh-TW": { label: "只看新訊號", description: "在探索中切換「只看新訊號」篩選" },
      "zh-CN": { label: "只看新信号", description: "在探索中切换“只看新信号”筛选" },
      en: { label: "New only", description: "Toggle the “New only” filter in Explore" },
      ja: { label: "新着のみ", description: "探索で「新着のみ」フィルターを切り替え" },
      ko: { label: "새 신호만", description: "탐색에서 ‘새 신호만’ 필터 전환" },
    },
  },
  {
    id: "nav-add-person",
    category: "navigation",
    keysMac: ["A"],
    keysOther: ["A"],
    copy: {
      "zh-TW": { label: "加入追蹤", description: "在人物頁加入要追蹤的策展人" },
      "zh-CN": { label: "加入追踪", description: "在人物页加入要追踪的策展人" },
      en: { label: "Track a new person", description: "Add a tastemaker to follow in People" },
      ja: { label: "追跡に追加", description: "人物ページで追跡する人を追加" },
      ko: { label: "추적 추가", description: "사람 화면에서 추적할 큐레이터 추가" },
    },
  },
  {
    id: "nav-switch-view",
    category: "navigation",
    keysMac: ["⌥", "1–4"],
    keysOther: ["Alt", "1–4"],
    copy: {
      "zh-TW": { label: "切換主頁面", description: "在探索、館藏、人物與設定之間切換" },
      "zh-CN": { label: "切换主页面", description: "在探索、收藏、人物与设置之间切换" },
      en: { label: "Switch view", description: "Jump between Explore, Library, People and Settings" },
      ja: { label: "ビューを切り替え", description: "探索・ライブラリ・人物・設定を行き来する" },
      ko: { label: "화면 전환", description: "탐색, 라이브러리, 사람, 설정 사이를 오감" },
    },
  },
  {
    id: "a11y-font-size",
    category: "accessibility",
    keysMac: ["⌥", "= / - / 0"],
    keysOther: ["Alt", "= / - / 0"],
    copy: {
      "zh-TW": { label: "調整字體大小", description: "放大、縮小或重設全站字體大小" },
      "zh-CN": { label: "调整字体大小", description: "放大、缩小或重置全站字体大小" },
      en: { label: "Font size", description: "Make text larger or smaller, or reset it" },
      ja: { label: "文字サイズ", description: "文字を大きく・小さくする、またはリセット" },
      ko: { label: "글자 크기", description: "글자를 키우거나 줄이거나 초기화" },
    },
  },
  {
    id: "triage-keep",
    category: "triage",
    keysMac: ["S"],
    keysOther: ["S"],
    copy: {
      "zh-TW": { label: "收錄", description: "把目前項目收錄到我的清單" },
      "zh-CN": { label: "收录", description: "把当前项目收录到我的清单" },
      en: { label: "Save to library", description: "Add the current item to your library" },
      ja: { label: "マイリストに保存", description: "現在の項目をマイリストに追加" },
      ko: { label: "내 목록에 보관", description: "현재 항목을 내 목록에 추가" },
    },
  },
  {
    id: "triage-skip",
    category: "triage",
    keysMac: ["X"],
    keysOther: ["X"],
    copy: {
      "zh-TW": { label: "略過", description: "略過目前項目並繼續下一筆" },
      "zh-CN": { label: "略过", description: "略过当前项目并继续下一条" },
      en: { label: "Skip", description: "Skip the current item and move on" },
      ja: { label: "スキップ", description: "現在の項目をスキップして次へ" },
      ko: { label: "건너뛰기", description: "현재 항목을 건너뛰고 다음으로" },
    },
  },
  {
    id: "triage-skip-reason",
    category: "triage",
    keysMac: ["Shift", "X"],
    keysOther: ["Shift", "X"],
    copy: {
      "zh-TW": { label: "附上原因略過", description: "在深度解讀抽屜中選擇略過原因，再按數字鍵決定" },
      "zh-CN": { label: "附上原因略过", description: "在深度解读抽屉中选择略过原因，再按数字键决定" },
      en: { label: "Skip with a reason", description: "List the skip reasons in the brief drawer, then press a number" },
      ja: { label: "理由を付けてスキップ", description: "詳細ブリーフでスキップ理由を表示し、数字キーで選択" },
      ko: { label: "사유와 함께 건너뛰기", description: "심층 브리프에서 건너뛰기 사유를 열고 숫자 키로 선택" },
    },
  },
  {
    id: "triage-undo",
    category: "triage",
    keysMac: ["Z"],
    keysOther: ["Z"],
    copy: {
      "zh-TW": { label: "復原", description: "復原剛才的收錄或略過（可連續多步）" },
      "zh-CN": { label: "撤销", description: "撤销刚才的收录或略过（可连续多步）" },
      en: { label: "Undo", description: "Undo the last save or skip (repeatable)" },
      ja: { label: "元に戻す", description: "直前の保存・スキップを取り消す（連続で可能）" },
      ko: { label: "취소", description: "방금 한 보관 또는 건너뛰기 취소 (연속 가능)" },
    },
  },
  {
    id: "triage-zen",
    category: "triage",
    keysMac: ["F"],
    keysOther: ["F"],
    copy: {
      "zh-TW": { label: "禪意專注分流", description: "進入逐筆專注的禪意分流模式" },
      "zh-CN": { label: "禅意专注分流", description: "进入逐条专注的禅意分流模式" },
      en: { label: "Zen focus triage", description: "Switch to the one-card-at-a-time zen triage mode" },
      ja: { label: "集中仕分け", description: "一枚ずつ集中する禅モードに切り替え" },
      ko: { label: "집중 분류", description: "한 건씩 집중하는 집중 분류 모드로 전환" },
    },
  },
  {
    id: "drawer-focus-reading",
    category: "triage",
    keysMac: ["F"],
    keysOther: ["F"],
    copy: {
      "zh-TW": { label: "專注閱讀模式", description: "在深度解讀抽屜中展開寬版置中的閱讀版面" },
      "zh-CN": { label: "专注阅读模式", description: "在深度解读抽屉中展开宽版居中的阅读版面" },
      en: { label: "Focus reading mode", description: "Expand the brief drawer into a centred wide reading column" },
      ja: { label: "集中読書モード", description: "詳細ドロワーを中央揃えのワイドな読書欄に展開" },
      ko: { label: "집중 읽기 모드", description: "심층 브리프 서랍을 가운데 정렬된 넓은 읽기 단으로 펼치기" },
    },
  },
  {
    id: "triage-batch-select",
    category: "triage",
    keysMac: ["V"],
    keysOther: ["V"],
    copy: {
      "zh-TW": { label: "批次選取", description: "選取或取消選取目前項目（批次）" },
      "zh-CN": { label: "批量选择", description: "选择或取消选择当前项目（批量）" },
      en: { label: "Batch select", description: "Select or deselect the current item for a batch action" },
      ja: { label: "一括選択", description: "現在の項目を一括選択／解除" },
      ko: { label: "일괄 선택", description: "현재 항목을 일괄 선택/해제" },
    },
  },
  {
    id: "triage-batch-down",
    category: "triage",
    keysMac: ["Shift", "J"],
    keysOther: ["Shift", "J"],
    copy: {
      "zh-TW": { label: "向下延伸批次", description: "把批次選取往下一項延伸" },
      "zh-CN": { label: "向下扩展批量", description: "把批量选择往下扩展一项" },
      en: { label: "Extend batch down", description: "Extend the batch selection to the next item" },
      ja: { label: "一括選択を下へ", description: "一括選択を次の項目まで広げる" },
      ko: { label: "일괄 선택 아래로", description: "일괄 선택을 다음 항목까지 확장" },
    },
  },
  {
    id: "triage-batch-up",
    category: "triage",
    keysMac: ["Shift", "K"],
    keysOther: ["Shift", "K"],
    copy: {
      "zh-TW": { label: "向上延伸批次", description: "把批次選取往上一項延伸" },
      "zh-CN": { label: "向上扩展批量", description: "把批量选择往上扩展一项" },
      en: { label: "Extend batch up", description: "Extend the batch selection to the previous item" },
      ja: { label: "一括選択を上へ", description: "一括選択を前の項目まで広げる" },
      ko: { label: "일괄 선택 위로", description: "일괄 선택을 이전 항목까지 확장" },
    },
  },
  {
    id: "library-stage",
    category: "library",
    keysMac: ["1–4"],
    keysOther: ["1–4"],
    copy: {
      "zh-TW": { label: "切換階段", description: "收件匣／想試用／使用中／參考備查" },
      "zh-CN": { label: "切换阶段", description: "收件箱／想试用／使用中／参考备查" },
      en: { label: "Set stage", description: "Inbox / Want to try / Using / Reference" },
      ja: { label: "段階を変更", description: "受信箱／試したい／使用中／参考用" },
      ko: { label: "단계 변경", description: "받은 편지함／써보고 싶음／사용 중／참고용" },
    },
  },
  {
    id: "library-lists",
    category: "library",
    keysMac: ["L"],
    keysOther: ["L"],
    copy: {
      "zh-TW": { label: "加入自訂清單", description: "把目前項目加進你自訂的清單" },
      "zh-CN": { label: "加入自定义清单", description: "把当前项目加进你自定义的清单" },
      en: { label: "Add to a list", description: "Add the current item to one of your lists" },
      ja: { label: "リストに追加", description: "現在の項目をリストに追加" },
      ko: { label: "목록에 추가", description: "현재 항목을 목록에 추가" },
    },
  },
  {
    id: "library-note",
    category: "library",
    keysMac: ["N"],
    keysOther: ["N"],
    copy: {
      "zh-TW": { label: "編輯筆記與標籤", description: "編輯目前項目的筆記與標籤" },
      "zh-CN": { label: "编辑笔记与标签", description: "编辑当前项目的笔记与标签" },
      en: { label: "Edit note and tags", description: "Write a note and tag the current item" },
      ja: { label: "メモとタグを編集", description: "現在の項目のメモとタグを編集" },
      ko: { label: "메모와 태그 편집", description: "현재 항목의 메모와 태그를 편집" },
    },
  },
  {
    id: "library-drawer-tags",
    category: "library",
    keysMac: ["T"],
    keysOther: ["T"],
    copy: {
      "zh-TW": { label: "聚焦標籤", description: "在深度解讀抽屜中移到標籤欄位（N 移到筆記）" },
      "zh-CN": { label: "聚焦标签", description: "在深度解读抽屉中移到标签栏（N 移到笔记）" },
      en: { label: "Focus the tags", description: "Move to the tags in the brief drawer (N moves to the note)" },
      ja: { label: "タグにフォーカス", description: "詳細ブリーフでタグ欄へ移動（N でメモ欄へ）" },
      ko: { label: "태그로 이동", description: "심층 브리프에서 태그 입력란으로 이동 (N은 메모로)" },
    },
  },
  {
    id: "library-select",
    category: "library",
    keysMac: ["Space"],
    keysOther: ["Space"],
    copy: {
      "zh-TW": { label: "選取目前項目", description: "用空白鍵選取或取消選取目前項目（批次）" },
      "zh-CN": { label: "选中当前项目", description: "用空格键选中或取消选中当前项目（批量）" },
      en: { label: "Select item", description: "Select or deselect the current item with the space bar" },
      ja: { label: "現在の項目を選択", description: "スペースキーで現在の項目を選択／解除" },
      ko: { label: "현재 항목 선택", description: "스페이스바로 현재 항목 선택/해제" },
    },
  },
  {
    id: "studio-command-palette",
    category: "studios",
    keysMac: ["⌘", "K"],
    keysOther: ["Ctrl", "K"],
    copy: {
      "zh-TW": { label: "開啟命令面板", description: "用全站指令面板找到任何動作" },
      "zh-CN": { label: "打开命令面板", description: "用全局指令面板找到任何动作" },
      en: { label: "Open the command palette", description: "Reach every action through the global palette" },
      ja: { label: "コマンドパレットを開く", description: "グローバルのパレットですべての操作へ" },
      ko: { label: "명령 팔레트 열기", description: "전역 팔레트로 모든 작업에 접근" },
    },
  },
  {
    id: "studio-quick-capture",
    category: "studios",
    keysMac: ["⌘", "Enter"],
    keysOther: ["Ctrl", "Enter"],
    copy: {
      "zh-TW": { label: "快速收錄", description: "在快速收錄裡加入勾選的專案" },
      "zh-CN": { label: "快速收录", description: "在快速收录里加入勾选的项目" },
      en: {
        label: "Quick capture",
        description: "Add the ticked projects in Quick capture",
      },
      ja: { label: "クイック追加", description: "クイック追加でチェックしたプロジェクトを追加" },
      ko: { label: "빠른 추가", description: "빠른 추가에서 선택한 저장소를 추가" },
    },
  },
  {
    id: "studio-palette-next-previous",
    category: "studios",
    keysMac: PALETTE_NAVIGATION_KEYS.next.keys,
    keysOther: PALETTE_NAVIGATION_KEYS.next.keys,
    copy: {
      "zh-TW": {
        label: "命令面板前後項",
        description: "只在命令面板內有效：Ctrl+N 前往下一項，Ctrl+P 回到上一項；Mac 也使用 Control。",
      },
      "zh-CN": {
        label: "命令面板前后项",
        description: "只在命令面板内有效：Ctrl+N 前往下一项，Ctrl+P 返回上一项；Mac 也使用 Control。",
      },
      en: {
        label: "Next or previous palette item",
        description: "Only in the command palette: Ctrl+N moves forward and Ctrl+P moves back. Mac also uses Control.",
      },
      ja: {
        label: "パレット項目を前後に移動",
        description: "コマンドパレット内のみ有効：Ctrl+N で次へ、Ctrl+P で前へ。Mac でも Control を使います。",
      },
      ko: {
        label: "명령 팔레트 항목 앞뒤로 이동",
        description: "명령 팔레트 안에서만 사용: Ctrl+N은 다음 항목, Ctrl+P는 이전 항목입니다. Mac에서도 Control을 사용합니다.",
      },
    },
  },
  {
    id: "studio-palette-group-jump",
    category: "studios",
    keysMac: PALETTE_NAVIGATION_KEYS.nextGroup.keys,
    keysOther: PALETTE_NAVIGATION_KEYS.nextGroup.keys,
    copy: {
      "zh-TW": {
        label: "命令面板上下跳組",
        description: "只在命令面板內且搜尋有結果時有效：PageDown 跳到下一組，PageUp 跳回上一組。",
      },
      "zh-CN": {
        label: "命令面板上下跳组",
        description: "只在命令面板内且搜索有结果时有效：PageDown 跳到下一组，PageUp 跳回上一组。",
      },
      en: {
        label: "Jump between palette groups",
        description: "Only in the command palette with search results: PageDown jumps to the next group and PageUp to the previous group.",
      },
      ja: {
        label: "パレットのグループ間を移動",
        description: "検索結果があるコマンドパレット内のみ有効：PageDown で次のグループ、PageUp で前のグループへ。",
      },
      ko: {
        label: "명령 팔레트 그룹 이동",
        description: "검색 결과가 있는 명령 팔레트 안에서만 사용: PageDown은 다음 그룹, PageUp은 이전 그룹으로 이동합니다.",
      },
    },
  },
  {
    id: "studio-shortcut-sheet",
    category: "studios",
    keysMac: ["?"],
    keysOther: ["?"],
    copy: {
      "zh-TW": { label: "開啟快捷鍵說明", description: "用 ? 隨時叫出目前頁面可用的按鍵" },
      "zh-CN": { label: "打开快捷键说明", description: "用 ? 随时叫出当前页面可用的按键" },
      en: { label: "Open the shortcut sheet", description: "Press ? anywhere for the keys of the current view" },
      ja: { label: "ショートカット一覧を開く", description: "? キーで現在の画面のキーをいつでも表示" },
      ko: { label: "단축키 안내 열기", description: "? 키로 현재 화면의 키를 언제든지 표시" },
    },
  },
  {
    id: "a11y-close",
    category: "accessibility",
    keysMac: ["Esc"],
    keysOther: ["Esc"],
    copy: {
      "zh-TW": { label: "關閉", description: "關閉抽屜或目前開著的對話框" },
      "zh-CN": { label: "关闭", description: "关闭抽屉或当前打开的对话框" },
      en: { label: "Close", description: "Close the drawer or the open dialog" },
      ja: { label: "閉じる", description: "ドロワーや開いているダイアログを閉じる" },
      ko: { label: "닫기", description: "드로어나 열려 있는 대화상자를 닫기" },
    },
  },
  {
    id: "a11y-move-focus",
    category: "accessibility",
    keysMac: ["Tab"],
    keysOther: ["Tab"],
    copy: {
      "zh-TW": { label: "移動焦點", description: "用 Tab 在控制項之間移動，Shift+Tab 往回走" },
      "zh-CN": { label: "移动焦点", description: "用 Tab 在控件之间移动，Shift+Tab 往回走" },
      en: { label: "Move focus", description: "Tab walks the controls, Shift+Tab walks back" },
      ja: { label: "フォーカスを移動", description: "Tab で次の操作へ、Shift+Tab で前の操作へ" },
      ko: { label: "포커스 이동", description: "Tab으로 다음 항목으로, Shift+Tab으로 이전 항목으로" },
    },
  },
  {
    id: "a11y-lists",
    category: "accessibility",
    keysMac: ["↑/↓"],
    keysOther: ["↑/↓"],
    copy: {
      "zh-TW": { label: "列表與選項", description: "在列表中上下移動，或用 Home／End 跳到頭尾" },
      "zh-CN": { label: "列表与选项", description: "在列表中上下移动，或用 Home／End 跳到首尾" },
      en: {
        label: "Lists and options",
        description: "Move up and down a list, or jump to the first or last with Home / End",
      },
      ja: { label: "リストと選択肢", description: "リストを上下に移動、Home／End で先頭・末尾へ" },
      ko: { label: "목록과 선택지", description: "목록을 위아래로 이동하거나 Home/End로 처음·마지막으로" },
    },
  },
];

/** The built-in table, one ready-to-render list per locale. */
export const ASTERISM_KEYBOARD_SHORTCUTS: Record<
  KeyboardShortcutsLocale,
  readonly KeyboardShortcutEntry[]
> = KEYBOARD_SHORTCUTS_LOCALES.reduce(
  (table, locale) => {
    table[locale] = SEEDS.map((seed) => ({
      id: seed.id,
      category: seed.category,
      keysMac: seed.keysMac,
      keysOther: seed.keysOther,
      label: seed.copy[locale].label,
      description: seed.copy[locale].description,
    }));
    return table;
  },
  {} as Record<KeyboardShortcutsLocale, readonly KeyboardShortcutEntry[]>,
);

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

/** The Markdown code span around a key combination. */
const CODE = "`";

/** The line break of the Markdown cheat sheet. */
const NEWLINE = "\n";

/**
 * The glyphs of a shortcut for a platform.
 *
 * An entry that has no glyphs for a platform falls back to the other one, so a half filled
 * custom list never renders an empty keycap row.
 */
export function shortcutKeys(
  entry: KeyboardShortcutEntry,
  platform: ShortcutPlatform,
): readonly string[] {
  const keys = platform === "mac" ? entry?.keysMac : entry?.keysOther;
  if (Array.isArray(keys) && keys.length > 0) return keys;
  const other = platform === "mac" ? entry?.keysOther : entry?.keysMac;
  return Array.isArray(other) ? other : [];
}

/**
 * Detects the platform the glyphs should be shown with.
 *
 * The detection is deliberately conservative: without a browser (server rendering, a test
 * runner) it answers "other", so the same markup comes out everywhere.
 */
export function detectKeyboardShortcutPlatform(): ShortcutPlatform {
  if (typeof navigator === "undefined") return "other";
  const platform = typeof navigator.platform === "string" ? navigator.platform : "";
  if (/^(Mac|iPhone|iPad|iPod)/i.test(platform)) return "mac";
  return "other";
}

/**
 * Whether a shortcut matches what the reader typed.
 *
 * The name, the description and the key glyphs are all searched, case-insensitively. Both
 * platform notations are searched, so flipping the switch never empties the list.
 */
export function keyboardShortcutMatchesQuery(
  entry: KeyboardShortcutEntry,
  needle: string,
): boolean {
  const text = String(needle ?? "").trim().toLowerCase();
  if (!text) return true;
  if (!entry) return false;
  const haystack = [
    entry.label,
    entry.description ?? "",
    ...(Array.isArray(entry.keysMac) ? entry.keysMac : []),
    ...(Array.isArray(entry.keysOther) ? entry.keysOther : []),
  ]
    .map((part) => String(part ?? ""))
    .join(" ")
    .toLowerCase();
  return haystack.includes(text);
}

export interface KeyboardCheatsheetOptions {
  entries: readonly KeyboardShortcutEntry[];
  locale: KeyboardShortcutsLocale;
  platform: ShortcutPlatform;
  title?: string;
}

/**
 * Builds the Markdown cheat sheet.
 *
 * The sheet keeps the group order of the studio and lists every shortcut on its own line, so
 * it can be pasted straight into a document or a README.
 */
export function buildKeyboardCheatsheetMarkdown({
  entries,
  locale,
  platform,
  title,
}: KeyboardCheatsheetOptions): string {
  const t = COPY[locale];
  const platformLabel = platform === "mac" ? t.platformMac : t.platformOther;
  const lines: string[] = ["# " + (title ?? t.title), "", t.cheatsheetPlatform(platformLabel), ""];

  for (const category of KEYBOARD_SHORTCUT_CATEGORIES) {
    const inCategory = entries.filter((entry) => entry?.category === category);
    if (inCategory.length === 0) continue;
    lines.push("## " + t.categories[category], "");
    for (const entry of inCategory) {
      const keys = shortcutKeys(entry, platform).join(" + ");
      const description = entry.description ? " — " + entry.description : "";
      lines.push("- " + CODE + keys + CODE + " — " + entry.label + description);
    }
    lines.push("");
  }

  return lines.join(NEWLINE);
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function KeyboardShortcutsStudioModal({
  open,
  locale,
  platform,
  shortcuts,
  onCopyCheatsheet,
  onClose,
}: KeyboardShortcutsStudioModalProps) {
  if (!open) return null;
  return (
    <KeyboardShortcutsStudioPanel
      locale={locale}
      platform={platform}
      shortcuts={shortcuts}
      onCopyCheatsheet={onCopyCheatsheet}
      onClose={onClose}
    />
  );
}

function KeyboardShortcutsStudioPanel({
  locale,
  platform,
  shortcuts,
  onCopyCheatsheet,
  onClose,
}: Omit<KeyboardShortcutsStudioModalProps, "open">) {
  const activeLocale = resolveKeyboardShortcutsLocale(locale);
  const t = COPY[activeLocale];
  const id = useId();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ShortcutCategoryFilter>("all");
  const [activePlatform, setActivePlatform] = useState<ShortcutPlatform>(
    () => platform ?? detectKeyboardShortcutPlatform(),
  );
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const searchRef = useRef<HTMLInputElement | null>(null);
  const focusSearch = () => searchRef.current?.focus({ preventScroll: true });

  // Declared after useDialogFocus: the hook has to record the opener before focus moves.
  useEffect(focusSearch, []);

  // The host may change the platform while the studio is open.
  useEffect(() => {
    if (platform) setActivePlatform(platform);
  }, [platform]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const entries: readonly KeyboardShortcutEntry[] = Array.isArray(shortcuts)
    ? (shortcuts as readonly KeyboardShortcutEntry[])
    : ASTERISM_KEYBOARD_SHORTCUTS[activeLocale];

  const visible = useMemo(
    () =>
      entries.filter((entry) => {
        if (category !== "all" && entry?.category !== category) return false;
        return keyboardShortcutMatchesQuery(entry, query);
      }),
    [entries, category, query],
  );

  const countFor = (filter: ShortcutCategoryFilter): number => {
    if (filter === "all") return entries.length;
    return entries.filter((entry) => entry?.category === filter).length;
  };

  const filtersActive = category !== "all" || query.trim().length > 0;

  const resetFilters = () => {
    setCategory("all");
    setQuery("");
    // The pressed button disappears together with the filters.
    focusSearch();
  };

  const copyCheatsheet = async () => {
    const markdown = buildKeyboardCheatsheetMarkdown({
      entries: visible,
      locale: activeLocale,
      platform: activePlatform,
    });
    let ok = true;
    try {
      if (onCopyCheatsheet) {
        await onCopyCheatsheet(markdown);
      } else {
        // Without a clipboard this throws, which is reported as a failed copy.
        await navigator.clipboard.writeText(markdown);
      }
    } catch {
      ok = false;
    }
    setCopyState(ok ? "copied" : "failed");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState("idle"), 2400);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      lang={activeLocale}
    >
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id + "-title"}
        data-testid="keyboard-shortcuts-studio-modal"
        tabIndex={-1}
        className="dialog-surface relative flex max-h-full w-full max-w-[720px] flex-col overflow-hidden"
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={id + "-title"}
            data-testid="keyboard-shortcuts-studio-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {t.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            data-testid="keyboard-shortcuts-studio-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={t.close}
            title={t.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-secondary)]">{t.subtitle}</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={t.platform}
              data-testid="keyboard-shortcuts-studio-platform"
              className="inline-flex shrink-0 items-center gap-1"
            >
              <button
                type="button"
                onClick={() => setActivePlatform("mac")}
                aria-pressed={activePlatform === "mac"}
                aria-label={t.platformMac}
                data-testid="keyboard-shortcuts-studio-platform-mac"
                className="btn-ghost h-7 [@media(hover:none)]:h-11"
                style={{
                  padding: "0 10px",
                  fontSize: 12,
                  borderColor: activePlatform === "mac" ? "var(--accent)" : "var(--border-strong)",
                  ...(activePlatform === "mac"
                    ? { background: "var(--accent-soft)", color: "var(--ink)" }
                    : null),
                }}
              >
                {t.platformMac}
              </button>
              <button
                type="button"
                onClick={() => setActivePlatform("other")}
                aria-pressed={activePlatform === "other"}
                aria-label={t.platformOther}
                data-testid="keyboard-shortcuts-studio-platform-other"
                className="btn-ghost h-7 [@media(hover:none)]:h-11"
                style={{
                  padding: "0 10px",
                  fontSize: 12,
                  borderColor:
                    activePlatform === "other" ? "var(--accent)" : "var(--border-strong)",
                  ...(activePlatform === "other"
                    ? { background: "var(--accent-soft)", color: "var(--ink)" }
                    : null),
                }}
              >
                {t.platformOther}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void copyCheatsheet()}
              data-testid="keyboard-shortcuts-studio-copy"
              className="btn-primary h-7 [@media(hover:none)]:h-11"
              style={{ padding: "0 10px", fontSize: 12 }}
            >
              <CheckCircle size={14} aria-hidden="true" />
              {copyState === "copied"
                ? t.copied
                : copyState === "failed"
                  ? t.copyFailed
                  : t.copyCheatsheet}
            </button>
            <span role="status" data-testid="keyboard-shortcuts-studio-copy-status" className="sr-only">
              {copyState === "copied" ? t.copied : copyState === "failed" ? t.copyFailed : ""}
            </span>
          </div>

          <div
            role="group"
            aria-label={t.filters}
            data-testid="keyboard-shortcuts-studio-filters"
            className="mt-3 flex flex-wrap gap-1.5"
          >
            {KEYBOARD_SHORTCUT_FILTERS.map((filter) => {
              const active = filter === category;
              return (
                <button
                  key={filter}
                  type="button"
                  data-testid={"keyboard-shortcuts-studio-filter-" + filter}
                  aria-pressed={active}
                  onClick={() => setCategory(filter)}
                  className="btn-ghost h-7 [@media(hover:none)]:h-11"
                  style={{
                    padding: "0 10px",
                    fontSize: 12,
                    borderColor: active ? "var(--accent)" : "var(--border-strong)",
                    ...(active ? { background: "var(--accent-soft)", color: "var(--ink)" } : null),
                  }}
                >
                  <span>{filter === "all" ? t.all : t.categories[filter]}</span>{" "}
                  <span className="tabular">{countFor(filter)}</span>
                </button>
              );
            })}
          </div>

          <label htmlFor={id + "-search"} className="sr-only">
            {t.search}
          </label>
          <div className="mt-2 flex min-w-0 items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <MagnifyingGlass
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
              />
              <input
                ref={searchRef}
                id={id + "-search"}
                data-testid="keyboard-shortcuts-studio-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={t.search}
                className="field-input w-full max-w-full pl-8"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                focusSearch();
              }}
              data-testid="keyboard-shortcuts-studio-clear-search"
              aria-label={t.clearSearch}
              className="btn-secondary h-8 shrink-0 [@media(hover:none)]:h-11"
              style={{ padding: "0 10px", fontSize: 12 }}
            >
              {t.clearSearch}
            </button>
          </div>

          <p
            role="status"
            data-testid="keyboard-shortcuts-studio-result-count"
            className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
          >
            {t.resultCount(visible.length)}
          </p>

          {entries.length === 0 ? (
            <p
              data-testid="keyboard-shortcuts-studio-empty"
              className="m-0 mt-4 text-[13px] leading-[1.6] text-[var(--ink-muted)]"
            >
              {t.empty}
            </p>
          ) : visible.length === 0 ? (
            <div data-testid="keyboard-shortcuts-studio-no-match" className="mt-4">
              <p className="m-0 text-[13px] leading-[1.6] text-[var(--ink-muted)]">{t.noMatch}</p>
              <button
                type="button"
                onClick={resetFilters}
                data-testid="keyboard-shortcuts-studio-reset-filters"
                className="btn-secondary mt-2 h-8 [@media(hover:none)]:h-11"
              >
                {t.resetFilters}
              </button>
            </div>
          ) : (
            <ul
              data-testid="keyboard-shortcuts-studio-list"
              className="m-0 mt-3 flex list-none flex-col gap-2 p-0"
            >
              {visible.map((entry) => (
                <li
                  key={entry.id}
                  data-testid={"keyboard-shortcuts-studio-item-" + entry.id}
                  data-category={entry.category}
                  className="card-surface flex min-w-0 flex-col gap-1.5 p-3"
                >
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                    <h3 className="m-0 min-w-0 text-[13.5px] font-semibold leading-[1.5] text-[var(--ink)] [overflow-wrap:anywhere]">
                      {entry.label}
                    </h3>
                    <span
                      data-testid={"keyboard-shortcuts-studio-category-" + entry.id}
                      className="badge-subtle shrink-0"
                    >
                      {t.categories[entry.category]}
                    </span>
                  </div>
                  {entry.description ? (
                    <p className="m-0 min-w-0 text-[12.5px] leading-[1.6] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
                      {entry.description}
                    </p>
                  ) : null}
                  <div
                    data-testid={"keyboard-shortcuts-studio-keys-" + entry.id}
                    className="flex min-w-0 flex-wrap items-center gap-1"
                  >
                    {shortcutKeys(entry, activePlatform).map((key) => (
                      <kbd key={key} className="kbd-key">
                        {key}
                      </kbd>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {filtersActive && entries.length > 0 && visible.length > 0 ? (
            <button
              type="button"
              onClick={resetFilters}
              data-testid="keyboard-shortcuts-studio-reset-filters-inline"
              className="btn-ghost mt-3 h-7 [@media(hover:none)]:h-11"
            >
              {t.resetFilters}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
