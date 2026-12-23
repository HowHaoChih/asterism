export const SUPPORTED_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface LocaleOption {
  code: SupportedLocale;
  nativeLabel: string;
  shortLabel: string;
  label: string;
}

export const LOCALE_OPTIONS: LocaleOption[] = [
  { code: "zh-TW", nativeLabel: "繁體中文", shortLabel: "繁中", label: "繁體中文 (zh-TW)" },
  { code: "zh-CN", nativeLabel: "简体中文", shortLabel: "简中", label: "简体中文 (zh-CN)" },
  { code: "en", nativeLabel: "English", shortLabel: "EN", label: "English (en)" },
  { code: "ja", nativeLabel: "日本語", shortLabel: "日本語", label: "日本語 (ja)" },
  { code: "ko", nativeLabel: "한국어", shortLabel: "한국어", label: "한국어 (ko)" },
];

export function normalizeLocale(
  input?: string | null,
  fallback: SupportedLocale = "zh-TW",
): SupportedLocale {
  if (!input || typeof input !== "string") return fallback;
  const cleaned = input.trim().replace(/_/g, "-");
  if (!cleaned) return fallback;
  const low = cleaned.toLowerCase();

  if (low === "zh-tw" || low === "zh-hant" || low.startsWith("zh-hant-") || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low.startsWith("zh-hans-") || low === "zh-sg" || low === "zh") {
    return "zh-CN";
  }
  if (low === "en" || low.startsWith("en-")) {
    return "en";
  }
  if (low === "ja" || low.startsWith("ja-")) {
    return "ja";
  }
  if (low === "ko" || low.startsWith("ko-")) {
    return "ko";
  }
  return fallback;
}

export function getLocaleOption(locale: SupportedLocale): LocaleOption {
  return LOCALE_OPTIONS.find((o) => o.code === locale) ?? LOCALE_OPTIONS[0];
}
