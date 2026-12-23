import type { SupportedLocale } from "@asterism/core";

/** Names of the curation tools, shared by the sidebar, the People header and the command palette. */
export const READING_QUEUE_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "研讀清單",
  "zh-CN": "研读清单",
  en: "Reading queue",
  ja: "読書キュー",
  ko: "독서 큐",
};

export const ARTICLE_SCOUT_LABEL: Record<SupportedLocale, string> = {
  "zh-TW": "從文章探索",
  "zh-CN": "从文章探索",
  en: "Scout from article",
  ja: "記事から探す",
  ko: "아티클에서 찾기",
};
