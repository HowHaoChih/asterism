import type { MESSAGES_ZH_TW } from "./locales/zh-TW";

/** Every UI copy key, derived from the canonical zh-TW dictionary. */
export type MessageKey = keyof typeof MESSAGES_ZH_TW;

/** One locale dictionary, forced by the compiler to cover every MessageKey. */
export type MessageDict = Record<MessageKey, string>;
