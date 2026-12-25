import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SmartCollection } from "@asterism/core";
import {
  SMART_COLLECTIONS_STORAGE_KEY,
  createSmartCollectionId,
  putSmartCollection,
  readSmartCollections,
  removeSmartCollection,
  writeSmartCollections,
  type SmartCollectionDraft,
} from "../lib/smartCollectionStorage";

export interface SmartCollections {
  collections: readonly SmartCollection[];
  /**
   * Saves a new collection, or the one with `id`. Null when it was refused. `stored` is false when
   * the browser does not keep it beyond this session.
   */
  save: (draft: SmartCollectionDraft, id?: string) => { id: string; stored: boolean } | null;
  /** Returns whether the browser stored the change. */
  remove: (id: string) => boolean;
}

/** The Smart Collections, saved in this browser on every change and kept in step with other tabs. */
export function useSmartCollections(): SmartCollections {
  const [collections, setCollections] = useState<readonly SmartCollection[]>(() =>
    readSmartCollections(),
  );
  const latest = useRef(collections);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // A null key means that the whole storage was cleared.
      if (event.key !== null && event.key !== SMART_COLLECTIONS_STORAGE_KEY) return;
      latest.current = readSmartCollections();
      setCollections(latest.current);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const commit = useCallback((next: readonly SmartCollection[]) => {
    latest.current = next;
    setCollections(next);
    return writeSmartCollections(next);
  }, []);
  const save = useCallback<SmartCollections["save"]>(
    (draft, id = createSmartCollectionId()) => {
      const next = putSmartCollection(latest.current, id, draft);
      return next === latest.current ? null : { id, stored: commit(next) };
    },
    [commit],
  );
  const remove = useCallback(
    (id: string) => commit(removeSmartCollection(latest.current, id)),
    [commit],
  );
  return useMemo(() => ({ collections, save, remove }), [collections, save, remove]);
}
