import type { SupportedLocale } from "@asterism/core";

interface ExploreMobileCopy {
  demo: string;
  filters: string;
  /** Name of the filter button while filters are on. */
  filtersOn: string;
  time: string;
  scope: string;
  language: string;
  noNew: string;
  range: string;
  reset: string;
  apply: string;
  cancel: string;
  close: string;
  more: string;
  undo: string;
  nothingToUndo: string;
  select: string;
  tools: string;
}

/** Copy of the phone layout only; kept here so that it loads with the view. */
export const EXPLORE_MOBILE_COPY: Record<SupportedLocale, ExploreMobileCopy> = {
  "zh-TW": {
    demo: "示範資料",
    filters: "篩選",
    filtersOn: "篩選，已套用 {count} 項",
    time: "時間",
    scope: "範圍",
    language: "程式語言",
    noNew: "目前沒有新訊號",
    range: "請輸入 {min}–{max}",
    reset: "重設",
    apply: "套用",
    cancel: "取消",
    close: "關閉",
    more: "更多",
    undo: "復原上一步",
    nothingToUndo: "沒有可復原的操作",
    select: "選取多個",
    tools: "探索工具",
  },
  "zh-CN": {
    demo: "示范数据",
    filters: "筛选",
    filtersOn: "筛选，已应用 {count} 项",
    time: "时间",
    scope: "范围",
    language: "编程语言",
    noNew: "目前没有新信号",
    range: "请输入 {min}–{max}",
    reset: "重置",
    apply: "应用",
    cancel: "取消",
    close: "关闭",
    more: "更多",
    undo: "撤销上一步",
    nothingToUndo: "没有可撤销的操作",
    select: "选择多个",
    tools: "探索工具",
  },
  en: {
    demo: "Demo",
    filters: "Filters",
    filtersOn: "Filters, {count} applied",
    time: "Time",
    scope: "Scope",
    language: "Language",
    noNew: "No new signals",
    range: "Enter {min}–{max}",
    reset: "Reset",
    apply: "Apply",
    cancel: "Cancel",
    close: "Close",
    more: "More",
    undo: "Undo last decision",
    nothingToUndo: "Nothing to undo",
    select: "Select several",
    tools: "Tools",
  },
  ja: {
    demo: "デモ",
    filters: "絞り込み",
    filtersOn: "絞り込み、{count} 件適用中",
    time: "期間",
    scope: "範囲",
    language: "言語",
    noNew: "新着シグナルはありません",
    range: "{min}〜{max} で入力",
    reset: "リセット",
    apply: "適用",
    cancel: "キャンセル",
    close: "閉じる",
    more: "その他",
    undo: "直前の操作を取り消す",
    nothingToUndo: "取り消せる操作はありません",
    select: "複数選択",
    tools: "ツール",
  },
  ko: {
    demo: "데모",
    filters: "필터",
    filtersOn: "필터, {count}개 적용됨",
    time: "기간",
    scope: "범위",
    language: "언어",
    noNew: "새 시그널이 없습니다",
    range: "{min}–{max} 입력",
    reset: "초기화",
    apply: "적용",
    cancel: "취소",
    close: "닫기",
    more: "더보기",
    undo: "마지막 작업 되돌리기",
    nothingToUndo: "되돌릴 작업이 없습니다",
    select: "여러 개 선택",
    tools: "도구",
  },
};
