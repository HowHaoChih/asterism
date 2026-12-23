/**
 * Which keyboard shortcuts belong to the Explore view only.
 *
 * The shortcut panel is global (it can be opened from the sidebar on every tab), but
 * J / K / N / F / Enter / S / X / O / Z and `/` are only handled while the Explore list is
 * mounted. The panel uses this table to list the keys that actually work right now.
 */
export const EXPLORE_ONLY_SHORTCUT_KEYS: ReadonlySet<string> = new Set([
  "J",
  "K",
  "N",
  "F",
  "V",
  "Shift+J",
  "Shift+K",
  "Enter",
  "S",
  "X",
  "O",
  "Z",
  "/",
]);

/** True when a shortcut key only works on the Explore tab. */
export function isExploreOnlyShortcut(key: string): boolean {
  return EXPLORE_ONLY_SHORTCUT_KEYS.has(key);
}

/** Filters shortcut rows down to the keys that are live on the given tab. */
export function filterShortcutsForTab<T extends { keys: string[] }>(
  items: readonly T[],
  isExplore: boolean,
): T[] {
  if (isExplore) return [...items];
  return items.filter((item) => !item.keys.some((key) => isExploreOnlyShortcut(key)));
}
