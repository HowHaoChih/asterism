/** Keyboard labels that depend on the platform, shared by the rail and the command palette. */

export function isApplePlatform(): boolean {
  const phone = mobilePlatform();
  if (phone) return phone === "ios";
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
}

/**
 * The phone system this runs on, or null on a computer. A shell can state it outright with
 * `data-platform` on <html>.
 */
export function mobilePlatform(): MobilePlatform | null {
  const stated =
    typeof document === "undefined" ? undefined : document.documentElement.dataset.platform;
  if (isMobilePlatform(stated)) return stated;
  if (typeof navigator === "undefined") return null;
  if (/Android/.test(navigator.userAgent)) return "android";
  // iPadOS calls itself a Mac; no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return "ios";
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return "ios";
  return null;
}

export type MobilePlatform = "android" | "ios";

export function isMobilePlatform(platform: unknown): platform is MobilePlatform {
  return platform === "android" || platform === "ios";
}

export function paletteShortcutLabel(): string {
  return isApplePlatform() ? "⌘K" : "Ctrl K";
}

/** The keys that open the view at `position`, counted from 1 in rail order. */
export function viewShortcutLabel(position: number): string {
  return isApplePlatform() ? `⌥${position}` : `Alt ${position}`;
}
