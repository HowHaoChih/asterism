import { useCallback, useSyncExternalStore } from "react";

/** Below Tailwind's `sm`: reading and capturing take the whole screen. */
export const PHONE_LAYOUT = "(max-width: 639.98px)";
/** Below `md` the shell has its tab bar instead of the rail, and search is a page of it. */
export const TAB_BAR_LAYOUT = "(max-width: 767.98px)";
/** A finger is the main pointer, so putting the focus in a field raises a keyboard. */
export const TOUCH_INPUT = "(pointer: coarse)";

/** Follows a media query. False where the browser cannot tell. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.("change", onChange);
      return () => list?.removeEventListener?.("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query)?.matches ?? false,
    () => false,
  );
}
