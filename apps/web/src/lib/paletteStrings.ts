import type { SupportedLocale } from "@asterism/core";

interface PaletteStrings {
  /** Fits the search field of a phone. */
  shortPlaceholder: string;
  /** Group headings, next to the ones in the palette itself. */
  used: string;
  read: string;
  discover: string;
  clearUsed: string;
  usedCleared: string;
  /** "{count}" is the number of results. */
  results: string;
  oneResult: string;
  emptyHint: string;
  clearQuery: string;
  section: string;
  /** The key legend as one sentence, for screen readers. */
  keys: string;
}

export const PALETTE_STRINGS: Record<SupportedLocale, PaletteStrings> = {
  en: {
    shortPlaceholder: "Repositories, people, tools",
    used: "Frequently used",
    read: "Read and review",
    discover: "Discover and share",
    clearUsed: "Clear frequently used",
    usedCleared: "Frequently used commands cleared",
    results: "{count} results",
    oneResult: "1 result",
    emptyHint: "Try a shorter word, owner/name or @login.",
    clearQuery: "Clear search",
    section: "Section",
    keys: "Up and down arrows move, Page Up and Page Down switch sections, Enter opens, Escape closes.",
  },
  "zh-TW": {
    shortPlaceholder: "搜尋專案、人物或工具",
    used: "常用動作",
    read: "閱讀與回顧",
    discover: "探索與分享",
    clearUsed: "清除常用動作",
    usedCleared: "已清除常用動作",
    results: "{count} 筆結果",
    oneResult: "1 筆結果",
    emptyHint: "試試更短的字詞、owner/name 或 @帳號。",
    clearQuery: "清除搜尋",
    section: "區段",
    keys: "上下方向鍵移動，Page Up 與 Page Down 切換區段，Enter 開啟，Escape 關閉。",
  },
  "zh-CN": {
    shortPlaceholder: "搜索项目、人物或工具",
    used: "常用操作",
    read: "阅读与回顾",
    discover: "探索与分享",
    clearUsed: "清除常用操作",
    usedCleared: "已清除常用操作",
    results: "{count} 条结果",
    oneResult: "1 条结果",
    emptyHint: "试试更短的词、owner/name 或 @账号。",
    clearQuery: "清除搜索",
    section: "分组",
    keys: "上下方向键移动，Page Up 和 Page Down 切换分组，Enter 打开，Escape 关闭。",
  },
  ja: {
    shortPlaceholder: "リポジトリ、人、ツールを検索",
    used: "よく使う操作",
    read: "読む・振り返る",
    discover: "探す・共有する",
    clearUsed: "よく使う操作を消去",
    usedCleared: "よく使う操作を消去しました",
    results: "{count} 件の結果",
    oneResult: "1 件の結果",
    emptyHint: "短い語、owner/name、@ユーザー名でお試しください。",
    clearQuery: "検索をクリア",
    section: "グループ",
    keys: "上下の矢印キーで移動、Page Up と Page Down でグループを切り替え、Enter で開き、Escape で閉じます。",
  },
  ko: {
    shortPlaceholder: "저장소, 사람, 도구 검색",
    used: "자주 쓰는 작업",
    read: "읽기 및 돌아보기",
    discover: "탐색 및 공유",
    clearUsed: "자주 쓰는 작업 지우기",
    usedCleared: "자주 쓰는 작업을 지웠습니다",
    results: "결과 {count}개",
    oneResult: "결과 1개",
    emptyHint: "더 짧은 단어, owner/name 또는 @계정으로 찾아보세요.",
    clearQuery: "검색 지우기",
    section: "그룹",
    keys: "위아래 화살표로 이동, Page Up과 Page Down으로 그룹 전환, Enter로 열기, Escape로 닫기.",
  },
};
