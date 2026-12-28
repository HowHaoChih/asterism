import { useSyncExternalStore } from "react";

/** The widths with the bottom tab bar instead of the rail. */
export const PHONE_QUERY = "(max-width: 47.99rem)";

const query = () =>
  typeof window === "undefined" ? undefined : window.matchMedia?.(PHONE_QUERY);

function subscribe(onChange: () => void): () => void {
  const media = query();
  media?.addEventListener?.("change", onChange);
  return () => media?.removeEventListener?.("change", onChange);
}

/** True while Explore is laid out for a phone. */
export function usePhoneLayout(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
}
