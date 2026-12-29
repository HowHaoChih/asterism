/**
 * What the helpers of the preferences do not tell: which values the browser refused to store, and
 * whether it could be read at all. A refused value still holds on this page, where it looks the same
 * as an old one that another tab has replaced in the storage since.
 */
import type { PreferenceKey, PreferenceSnapshot } from "@asterism/core";

type Reader = Pick<Storage, "getItem" | "setItem">;
/** Reads the preferences of one store, from the browser or from the given storage. */
type ReadStore = (storage?: Reader) => PreferenceSnapshot;

interface Refusal {
  value: unknown;
  /** What the storage held at that moment. Anything else in it was chosen later, in another tab. */
  before?: unknown;
  /** Missing for a value that a sync brought. */
  read?: ReadStore;
}

const refusals = new Map<PreferenceKey, Refusal>();

/**
 * Called after each write. `wanted` is everything the write contained; `previous`, for a store with
 * several preferences, is what this page had before, so that only the changed ones count as edits.
 */
export function notePreferenceWrite(
  kept: boolean, wanted: PreferenceSnapshot, read: ReadStore, previous?: PreferenceSnapshot,
): void {
  const stored = kept ? {} : read();
  for (const key of Object.keys(wanted) as PreferenceKey[]) {
    if (kept || wanted[key] === stored[key]) refusals.delete(key);
    else if (!previous || previous[key] !== wanted[key]) {
      refusals.set(key, { value: wanted[key], before: stored[key], read });
    }
  }
}

/** A value that a sync brought and the browser refused, or null once it is stored. */
export function noteSyncedPreference(key: PreferenceKey, refused: { value: unknown } | null): void {
  if (refused) refusals.set(key, { value: refused.value });
  else refusals.delete(key);
}

/**
 * Why the page shows something else than the storage holds: an `edit` that was refused, a value of a
 * `sync` that was, or null when the storage is simply newer.
 */
export function refusedPreference(key: PreferenceKey, shown: unknown, stored: unknown): "edit" | "sync" | null {
  const refusal = refusals.get(key);
  if (!refusal) return null;
  if (shown === stored || (refusal.read && refusal.before !== stored)) {
    refusals.delete(key);
    return null;
  }
  if (refusal.value !== shown) return null;
  return refusal.read ? "edit" : "sync";
}

if (typeof window !== "undefined") {
  // Another tab may end where it began, which the storage alone would not show.
  window.addEventListener("storage", (event) => {
    if (event.key === null) return;
    for (const [key, { before, read }] of refusals) {
      let concerned = false;
      const now = read?.({
        getItem: (name) => {
          concerned ||= name === event.key;
          return name === event.key ? event.newValue : null;
        },
        setItem() {},
      });
      if (concerned && now?.[key] !== before) refusals.delete(key);
    }
  });
}

/**
 * The browser storage for a reading helper, which answers with a default when a read fails. `onRead`
 * gets the raw value, or undefined when the browser did not let us read it.
 */
export function observedStorage(onRead: (raw: string | null | undefined) => void): Reader {
  return {
    getItem(key) {
      try {
        const raw = localStorage.getItem(key);
        onRead(raw);
        return raw;
      } catch (error) {
        onRead(undefined);
        throw error;
      }
    },
    setItem() {},
  };
}
