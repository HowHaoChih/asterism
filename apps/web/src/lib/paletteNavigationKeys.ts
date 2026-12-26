/** Navigation keys that are active only while the command palette has focus. */
export const PALETTE_NAVIGATION_KEYS = {
  next: { key: "n", keys: ["Ctrl", "N"], control: true },
  previous: { key: "p", keys: ["Ctrl", "P"], control: true },
  nextGroup: { key: "PageDown", keys: ["PageDown"], control: false },
  previousGroup: { key: "PageUp", keys: ["PageUp"], control: false },
} as const;

export type PaletteNavigationKey = keyof typeof PALETTE_NAVIGATION_KEYS;

/** Returns a palette navigation command only when no extra modifier is held. */
export function matchPaletteNavigationKey(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): PaletteNavigationKey | null {
  if (event.metaKey || event.altKey || event.shiftKey) return null;
  const key = event.key.toLowerCase();
  for (const [id, shortcut] of Object.entries(PALETTE_NAVIGATION_KEYS) as Array<
    [PaletteNavigationKey, (typeof PALETTE_NAVIGATION_KEYS)[PaletteNavigationKey]]
  >) {
    if (key === shortcut.key.toLowerCase() && event.ctrlKey === shortcut.control) return id;
  }
  return null;
}
