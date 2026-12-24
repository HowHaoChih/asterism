/** Keyboard labels that depend on the platform, shared by the rail and the command palette. */

export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

export function paletteShortcutLabel(): string {
  return isApplePlatform() ? "⌘K" : "Ctrl K";
}

/** The keys that open the view at `position`, counted from 1 in rail order. */
export function viewShortcutLabel(position: number): string {
  return isApplePlatform() ? `⌥${position}` : `Alt ${position}`;
}
