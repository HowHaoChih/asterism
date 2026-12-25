import type { SupportedLocale } from "@asterism/core";

/** Entries of the Organize menu. The dialogs they open use the same names as their titles. */
export const CLEANUP_TITLE: Record<SupportedLocale, string> = {
  en: "Cleanup Studio",
  "zh-TW": "星標清理精靈",
  "zh-CN": "星标清理向导",
  ja: "スター整理スタジオ",
  ko: "스타 정리 스튜디오",
};
export const CURATION_TITLE: Record<SupportedLocale, string> = {
  en: "Auto rules",
  "zh-TW": "自動規則",
  "zh-CN": "自动规则",
  ja: "自動ルール",
  ko: "자동 규칙",
};
export const ORGANIZE_TAGS_LABEL: Record<SupportedLocale, string> = {
  en: "Organize tags",
  "zh-TW": "整理標籤",
  "zh-CN": "整理标签",
  ja: "タグを整理",
  ko: "태그 정리",
};

/** Headings of the menu. */
export const TAGS_GROUP_LABEL: Record<SupportedLocale, string> = {
  en: "Tags",
  "zh-TW": "標籤",
  "zh-CN": "标签",
  ja: "タグ",
  ko: "태그",
};
export const CARE_GROUP_LABEL: Record<SupportedLocale, string> = {
  en: "Rules and cleanup",
  "zh-TW": "規則與清理",
  "zh-CN": "规则与清理",
  ja: "ルールと整理",
  ko: "규칙과 정리",
};
