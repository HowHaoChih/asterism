import { useCallback, useSyncExternalStore } from "react";

/** Below Tailwind's `md`: the tab bar replaces the rail, and dialogs become sheets (mobile.css). */
export const PHONE_LAYOUT_QUERY = "(max-width: 47.99rem)";
/** A finger is the only pointer. A laptop with a touch screen, or a tablet with a mouse, is not. */
export const TOUCH_UI_QUERY = "(hover: none) and (pointer: coarse)";

const read = (query: string) =>
  typeof window === "undefined" ? false : (window.matchMedia?.(query)?.matches ?? false);

function useMatches(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.("change", onChange);
      return () => list?.removeEventListener?.("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => read(query), () => false);
}

/**
 * True where there is no hover and no fine pointer. Only for behaviour (timers, focus, gestures):
 * what merely looks different belongs in CSS, where `.touch-only` and `.pointer-only` do the same.
 */
export function useTouchUi(): boolean {
  return useMatches(TOUCH_UI_QUERY);
}

/** True while the phone shell is up, whatever the pointer is. */
export function usePhoneLayout(): boolean {
  return useMatches(PHONE_LAYOUT_QUERY);
}
