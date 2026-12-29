import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
import { notePreferenceWrite } from "../lib/preferenceWrites";

/**
 * the UI language is also written synchronously to
 * localStorage so an immediate reload never loses the choice while the lazy
 * dictionary chunk or the 500ms debounced state save is still pending.
 *
 * Hydration overrides `config.uiLanguage` with this value in memory without
 * marking the state dirty, keeping the 10D "hydration alone never writes" rule.
 */
export const UI_LANGUAGE_STORAGE_KEY = "asterism_ui_language";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function isSupportedLocale(value: string): value is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/** Reads the synchronously stored UI language, or null when absent/invalid. */
export function readStoredUiLanguage(storage: StorageLike | null = defaultStorage()): SupportedLocale | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(UI_LANGUAGE_STORAGE_KEY);
    if (!raw) return null;
    const cleaned = raw.trim();
    return isSupportedLocale(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

const readForSync = (storage?: StorageLike) => ({ "general.language": readStoredUiLanguage(storage) ?? undefined });

/** Persists the UI language immediately (best effort, never throws). */
export function writeStoredUiLanguage(
  locale: SupportedLocale,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(UI_LANGUAGE_STORAGE_KEY, locale);
    notePreferenceWrite(true, { "general.language": locale }, readForSync);
  } catch {
    notePreferenceWrite(false, { "general.language": locale }, readForSync);
    // storage may be unavailable or full; the state save still persists it later
  }
}
