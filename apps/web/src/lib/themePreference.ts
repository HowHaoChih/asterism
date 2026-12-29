import { notePreferenceWrite } from "./preferenceWrites";

/**
 * The stored theme choice. The app shell reads it at start, as does the script in index.html before
 * the first paint; a change has to go through the shell to show at once.
 */
export type ThemePreference = "system" | "dark" | "light";

export const THEME_STORAGE_KEY = "asterism_theme";

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Without a choice, or with a broken one, the app follows the system. */
export function readThemePreference(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): ThemePreference {
  try {
    const saved = storage?.getItem(THEME_STORAGE_KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

const readForSync = (storage?: Pick<Storage, "getItem">) => ({ "appearance.theme": readThemePreference(storage) });

/** Best effort, like the other preferences: a blocked storage keeps the old choice. */
export function writeThemePreference(
  theme: ThemePreference,
  storage: Pick<Storage, "setItem" | "removeItem"> | null = defaultStorage(),
): void {
  try {
    if (theme === "system") storage?.removeItem(THEME_STORAGE_KEY);
    else if (theme === "light" || theme === "dark") storage?.setItem(THEME_STORAGE_KEY, theme);
    notePreferenceWrite(true, { "appearance.theme": theme }, readForSync);
  } catch {
    notePreferenceWrite(false, { "appearance.theme": theme }, readForSync);
  }
}
