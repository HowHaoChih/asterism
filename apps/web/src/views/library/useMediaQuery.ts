import { useCallback, useSyncExternalStore } from "react";

/** Narrow screens: one-line header, sheets instead of side panels and small menus. */
export const PHONE_QUERY = "(max-width: 639px)";
/** Where rows are picked in an explicit selection mode instead of with hover checkboxes. */
export const SELECT_MODE_QUERY = "(hover: none), (max-width: 639px)";

/** Follows a media query; false where there is no `matchMedia`, such as in unit tests. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false);
}
