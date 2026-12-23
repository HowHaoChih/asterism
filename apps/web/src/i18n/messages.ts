import type { SupportedLocale } from "@asterism/core";
import { MESSAGES_ZH_TW } from "./locales/zh-TW";
import { MESSAGES_ZH_CN } from "./locales/zh-CN";
import { MESSAGES_EN } from "./locales/en";
import { MESSAGES_JA } from "./locales/ja";
import { MESSAGES_KO } from "./locales/ko";
import type { MessageDict } from "./types";

export type { MessageKey, MessageDict } from "./types";
export {
  MESSAGES_ZH_TW,
  MESSAGES_ZH_CN,
  MESSAGES_EN,
  MESSAGES_JA,
  MESSAGES_KO,
};

/**
 * Complete 5-locale catalogue for tests and tooling.
 *
 * The app runtime must not import this barrel: `i18n/index.ts` keeps zh-TW in
 * the main chunk and dynamically imports the other locales on demand.
 */
export const MESSAGES: Record<SupportedLocale, MessageDict> = {
  "zh-TW": MESSAGES_ZH_TW,
  "zh-CN": MESSAGES_ZH_CN,
  en: MESSAGES_EN,
  ja: MESSAGES_JA,
  ko: MESSAGES_KO,
};
