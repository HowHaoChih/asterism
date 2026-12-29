/**
 * What the helpers of the preferences do not tell: which values the browser refused to store, and
 * whether it could be read at all. A refused value still holds on this page, where it looks the same
 * as an old one that another tab has replaced in the storage since.
 */
import { PREFERENCE_KEYS, type PreferenceKey, type PreferenceSnapshot } from "@asterism/core";

type Reader = Pick<Storage, "getItem" | "setItem">;
/** Reads the preferences of one store, from the browser or from the given storage. */
type ReadStore = (storage?: Reader) => PreferenceSnapshot;

interface Refusal {
  value: unknown;
  /** What the storage held at that moment. Anything else in it was chosen later, in another tab. */
  before?: unknown;
  /** The storage could not be read at that moment either, so `before` is not known. */
  unread?: boolean;
  /** Missing for a value that a sync brought. */
  read?: ReadStore;
}

const refusals = new Map<PreferenceKey, Refusal>();

/**
 * The preferences the reader has chosen and the storage took since the last sync, by name. Kept
 * apart from the main state: all tabs share it, and only the one that syncs has to save.
 */
export const PREFERENCE_CHOICES_KEY = "asterism:preference-choices";
/** Those that did not fit into the storage. */
const unsavedChoices = new Set<PreferenceKey>();
let onChoice: () => void = () => {};
let syncing = false;

export function readPreferenceChoiceState(): { keys: PreferenceKey[]; unread: boolean } {
  let stored: unknown;
  let unread = false;
  try {
    stored = JSON.parse(localStorage.getItem(PREFERENCE_CHOICES_KEY) ?? "[]");
  } catch {
    unread = true;
  }
  const keys = PREFERENCE_KEYS.filter((key) => unsavedChoices.has(key) || (Array.isArray(stored) && stored.includes(key)));
  return { keys, unread };
}

export const readPreferenceChoices = (): PreferenceKey[] => readPreferenceChoiceState().keys;

/** A sync has taken them into account. */
export function clearPreferenceChoices(): void {
  unsavedChoices.clear();
  try {
    localStorage.removeItem(PREFERENCE_CHOICES_KEY);
  } catch {
    // Blocked: nothing was stored there either.
  }
}

/** Called after a choice, also one of another tab. */
export function listenForPreferenceChoices(listener: () => void): void {
  onChoice = listener;
}

function notePreferenceChoices(keys: readonly PreferenceKey[]): void {
  if (syncing || keys.length === 0) return;
  const known = readPreferenceChoices();
  const all = PREFERENCE_KEYS.filter((key) => known.includes(key) || keys.includes(key));
  if (all.length > known.length) {
    try {
      localStorage.setItem(PREFERENCE_CHOICES_KEY, JSON.stringify(all));
    } catch {
      keys.forEach((key) => unsavedChoices.add(key));
    }
  }
  onChoice();
}

/** What a sync writes is not a choice of the reader. */
export function writeAsSync<T>(write: () => T): T {
  syncing = true;
  try {
    return write();
  } finally {
    syncing = false;
  }
}

/**
 * Called after each write. `wanted` is everything the write contained; `previous`, for a store with
 * several preferences, is what this page had before, so that only the changed ones count as edits.
 */
export function notePreferenceWrite(
  kept: boolean, wanted: PreferenceSnapshot, read: ReadStore, previous?: PreferenceSnapshot,
): void {
  let unread = false;
  const stored = kept ? wanted : read(observedStorage((raw) => { unread ||= raw === undefined; }));
  const keys = Object.keys(wanted) as PreferenceKey[];
  const chosen = keys.filter((key) => (previous ? previous[key] !== wanted[key] : keys.length === 1));
  for (const key of keys) {
    if (!unread && wanted[key] === stored[key]) refusals.delete(key);
    else if (!previous || previous[key] !== wanted[key]) {
      refusals.set(key, { value: wanted[key], read, ...(unread ? { unread } : { before: stored[key] }) });
    }
  }
  if (!unread) notePreferenceChoices(chosen.filter((key) => wanted[key] === stored[key]));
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
  // Nobody has changed the storage since, or its event would have been here.
  if (refusal.unread) refusals.set(key, { ...refusal, before: stored, unread: undefined });
  else if (refusal.read && refusal.before !== stored) {
    refusals.delete(key);
    return null;
  }
  if (shown === stored) {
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
    if (event.key === PREFERENCE_CHOICES_KEY && event.newValue) onChoice();
    for (const [key, { before, read, unread }] of refusals) {
      let concerned = false;
      const now = read?.({
        getItem: (name) => {
          concerned ||= name === event.key;
          return name === event.key ? event.newValue : null;
        },
        setItem() {},
      });
      if (concerned && (unread || now?.[key] !== before)) refusals.delete(key);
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
