import { normalizeLocale, type LlmProviderPresetId, type SupportedLocale } from "@asterism/core";
import { MESSAGES_ZH_TW } from "./locales/zh-TW";
import type { MessageDict, MessageKey } from "./types";

export type { MessageDict, MessageKey } from "./types";

/**
 * Loaded locale dictionaries. zh-TW is the canonical default and ships in the
 * main chunk; every other locale is fetched on demand so the first paint does
 * not pay for four unused dictionaries.
 */
const loadedLocales: Partial<Record<SupportedLocale, MessageDict>> = {
  "zh-TW": MESSAGES_ZH_TW,
};

const localeLoaders: Record<Exclude<SupportedLocale, "zh-TW">, () => Promise<MessageDict>> = {
  "zh-CN": () => import("./locales/zh-CN").then((mod) => mod.MESSAGES_ZH_CN),
  en: () => import("./locales/en").then((mod) => mod.MESSAGES_EN),
  ja: () => import("./locales/ja").then((mod) => mod.MESSAGES_JA),
  ko: () => import("./locales/ko").then((mod) => mod.MESSAGES_KO),
};

const pendingLocales: Partial<Record<SupportedLocale, Promise<void>>> = {};

/** The app locale for one BCP-47 tag, or null when the language is not supported. */
function matchBrowserLocale(tag: string): SupportedLocale | null {
  const [language, ...subtags] = tag.trim().toLowerCase().split(/[-_]/);
  if (language === "en" || language === "ja" || language === "ko") return language;
  if (language !== "zh") return null;
  // An explicit script beats the region: zh-Hans-HK is Simplified.
  if (subtags.includes("hans")) return "zh-CN";
  return subtags.some((part) => ["hant", "tw", "hk", "mo"].includes(part)) ? "zh-TW" : "zh-CN";
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/**
 * Picks the interface language for a first visit: the first supported entry of the browser's
 * preference list, otherwise English. The inline script in `index.html` repeats this rule to
 * set `<html lang>` before the first paint; `locale-detection.test.ts` keeps the two equal.
 */
export function detectBrowserLocale(
  languages: readonly string[] | string | null = browserLanguages(),
): SupportedLocale {
  const tags = typeof languages === "string" ? [languages] : (languages ?? []);
  for (const tag of tags) {
    const match = typeof tag === "string" ? matchBrowserLocale(tag) : null;
    if (match) return match;
  }
  return "en";
}

/** True once the requested locale dictionary is available synchronously. */
export function isLocaleLoaded(locale: SupportedLocale): boolean {
  const norm = normalizeLocale(locale, "zh-TW");
  return Boolean(loadedLocales[norm]);
}

/** Loads the dictionary for a non-default locale (no-op for zh-TW). */
export function ensureLocaleLoaded(locale: SupportedLocale): Promise<void> {
  const norm = normalizeLocale(locale, "zh-TW");
  if (loadedLocales[norm]) return Promise.resolve();
  const pending = pendingLocales[norm];
  if (pending) return pending;
  const loader = localeLoaders[norm as Exclude<SupportedLocale, "zh-TW">];
  if (!loader) return Promise.resolve();
  const promise = loader().then(
    (dict) => {
      loadedLocales[norm] = dict;
      delete pendingLocales[norm];
    },
    (err) => {
      delete pendingLocales[norm];
      throw err;
    },
  );
  pendingLocales[norm] = promise;
  return promise;
}

export function t(
  locale: SupportedLocale,
  key: MessageKey,
  params?: Record<string, string | number>,
): string {
  const norm = normalizeLocale(locale, "zh-TW");
  let template = loadedLocales[norm]?.[key] ?? MESSAGES_ZH_TW[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

export function createTranslator(locale: SupportedLocale) {
  return (key: MessageKey, params?: Record<string, string | number>) => t(locale, key, params);
}

/**
 * The provider note lives only in the web message catalogue: core
 * ships the provider id, the app renders the localized copy.
 */
export function getProviderNote(locale: SupportedLocale, presetId: LlmProviderPresetId): string {
  const key = `provider.note.${presetId}` as MessageKey;
  return t(locale, key);
}
