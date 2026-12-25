/**
 * The theme choice as the app shell keeps it. The shell reads it once at start (as does the script in
 * index.html, before the first paint), so a change from here shows after a reload.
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

/** Best effort, like the other preferences: a blocked storage keeps the old choice. */
export function writeThemePreference(
  theme: ThemePreference,
  storage: Pick<Storage, "setItem" | "removeItem"> | null = defaultStorage(),
): void {
  try {
    if (theme === "system") storage?.removeItem(THEME_STORAGE_KEY);
    else if (theme === "light" || theme === "dark") storage?.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Intentionally ignored.
  }
}
