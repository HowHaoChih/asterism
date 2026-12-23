import { useCallback, useEffect, useRef, useState } from "react";

/**
 * In-memory cache of uncommitted draft values.
 *
 * Drafts are kept here (instead of being written to the store on every
 * keystroke) so that leaving a settings section without blurring the field does
 * not silently discard the user's typing: the draft is restored when the
 * section is mounted again.
 */
const draftCache = new Map<string, string>();

export function readCachedDraft(key: string, fallback: string): string {
  const cached = draftCache.get(key);
  return cached === undefined ? fallback : cached;
}

export function writeCachedDraft(key: string, value: string): void {
  draftCache.set(key, value);
}

export function clearCachedDraft(key: string): void {
  draftCache.delete(key);
}

export function resetDraftCache(): void {
  draftCache.clear();
}

/** A draft is dirty when it differs from the persisted value. */
export function isDraftDirty(draft: string, committed: string): boolean {
  return draft !== committed;
}

export interface DraftFieldOptions {
  /** Stable cache key for this field. */
  key: string;
  /** Currently persisted value. */
  committed: string;
  /** Called with the draft value when the user explicitly commits it. */
  onCommit: (value: string) => void;
}

export interface DraftField {
  value: string;
  setValue: (value: string) => void;
  commit: () => void;
  dirty: boolean;
}

/**
 * Local draft state for a settings field.
 *
 * The draft is committed explicitly (blur, Apply button, …) and never on every
 * keystroke. When the component unmounts with an uncommitted draft the value is
 * kept in the draft cache so it is not lost; it is *not* written to the store
 * unless the user commits it.
 */
export function useDraftField({ key, committed, onCommit }: DraftFieldOptions): DraftField {
  const [value, setValue] = useState(() => readCachedDraft(key, committed));
  const committedRef = useRef(committed);
  committedRef.current = committed;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const valueRef = useRef(value);
  valueRef.current = value;

  // An untouched field follows a value stored elsewhere (import, reset); a draft is kept.
  const lastCommittedRef = useRef(committed);
  useEffect(() => {
    const previous = lastCommittedRef.current;
    lastCommittedRef.current = committed;
    if (previous !== committed) setValue((v) => (v === previous ? committed : v));
  }, [committed]);

  useEffect(() => {
    if (isDraftDirty(value, committedRef.current)) writeCachedDraft(key, value);
    else clearCachedDraft(key);
  }, [key, value]);

  const commit = useCallback(() => {
    if (isDraftDirty(valueRef.current, committedRef.current)) {
      onCommitRef.current(valueRef.current);
    }
    clearCachedDraft(key);
  }, [key]);

  useEffect(
    () => () => {
      // Unmount with an uncommitted draft: keep it cached (restore on remount)
      // instead of silently writing it to the store.
      if (isDraftDirty(valueRef.current, committedRef.current)) {
        writeCachedDraft(key, valueRef.current);
      } else {
        clearCachedDraft(key);
      }
    },
    [key],
  );

  return { value, setValue, commit, dirty: isDraftDirty(value, committed) };
}

/**
 * Warn before the page is closed / reloaded while uncommitted drafts exist.
 * Browsers show their own generic confirmation for `beforeunload`.
 */
export function useUnsavedDraftsWarning(dirty: boolean): void {
  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
}
