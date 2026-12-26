import { useEffect, useRef } from "react";
import { isTauriRuntime } from "../adapters/tauri";
import { mobilePlatform } from "../lib/platform";

/** Event emitted by the desktop shell (tray menu or default global shortcut) to open Quick Capture. */
export const DESKTOP_QUICK_CAPTURE_EVENT = "asterism://open-quick-capture";

/**
 * Subscribes to native Quick Capture wake events in the Tauri desktop shell.
 * Outside Tauri this returns immediately with zero dynamic imports or side effects.
 * Never rejects: any subscription failure is logged as a warning.
 */
export async function listenDesktopQuickCapture(handler: () => void): Promise<() => void> {
  if (!isTauriRuntime() || mobilePlatform()) return () => undefined;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen<unknown>(DESKTOP_QUICK_CAPTURE_EVENT, () => {
      handler();
    });
    return unlisten;
  } catch (err) {
    if (typeof console !== "undefined") {
      const detail = err instanceof Error ? err.message : String(err);
      console.warn(`[asterism:desktop] ${DESKTOP_QUICK_CAPTURE_EVENT} listener failed: ${detail}`);
    }
    return () => undefined;
  }
}

/**
 * Bridges desktop tray / global-shortcut Quick Capture events to a React callback.
 * Strictly a no-op in plain web browsers.
 */
export function useDesktopQuickCapture(onOpen: () => void): void {
  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    onOpenRef.current = onOpen;
  }, [onOpen]);

  useEffect(() => {
    if (!isTauriRuntime() || mobilePlatform()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listenDesktopQuickCapture(() => {
      if (active) onOpenRef.current();
    }).then((stop) => {
      if (active) unlisten = stop;
      else stop();
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);
}
