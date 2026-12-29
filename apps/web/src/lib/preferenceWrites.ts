/**
 * What the helpers of the preferences do not tell: whether a store refused the last write of this
 * page, and whether it could be read at all. A refused preference still holds on
 * screen, where it looks the same as one that another tab has changed in the storage since.
 */
export type PreferenceStore = "language" | "theme" | "appearance" | "density" | "goals" | "checklist";

const refused = new Set<PreferenceStore>();

export function notePreferenceWrite(store: PreferenceStore, kept: boolean): void {
  if (kept) refused.delete(store);
  else refused.add(store);
}

export const wasPreferenceRefused = (store: PreferenceStore): boolean => refused.has(store);

/**
 * The browser storage for a reading helper, which answers with a default when a read fails. `onRead`
 * gets the raw value, or undefined when the browser did not let us read it.
 */
export function observedStorage(onRead: (raw: string | null | undefined) => void): Pick<Storage, "getItem" | "setItem"> {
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
