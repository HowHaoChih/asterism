import { notifyGistContentChange } from "../store/gistAutoStatus";
import {
  MAX_SMART_COLLECTIONS,
  normalizeSmartCollection,
  normalizeSmartCollections,
  type SmartCollection,
} from "@asterism/core";

/**
 * The Smart Collections, kept in this browser. Only names and rules are stored: which repositories
 * match is worked out from the library each time.
 *
 * Reading never throws: a broken payload is an empty list and a broken entry is dropped on its own.
 */
export const SMART_COLLECTIONS_STORAGE_KEY = "asterism:smart-collections";

export type SmartCollectionDraft = Pick<SmartCollection, "name" | "rules">;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readSmartCollections(
  storage: Pick<Storage, "getItem"> | null = defaultStorage(),
): SmartCollection[] {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(SMART_COLLECTIONS_STORAGE_KEY) ?? "null");
    return normalizeSmartCollections((stored as { collections?: unknown } | null)?.collections);
  } catch {
    return [];
  }
}

/** Returns false when the browser refuses to store them; they then last until the app is closed. */
export function writeSmartCollections(
  collections: readonly SmartCollection[],
  storage: Pick<Storage, "setItem"> | null = defaultStorage(),
): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SMART_COLLECTIONS_STORAGE_KEY, JSON.stringify({ version: 1, collections }));
    notifyGistContentChange();
    return true;
  } catch {
    return false;
  }
}

export function createSmartCollectionId(): string {
  return `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/*
 * Both transitions return the same array when nothing changed, so a refusal can be told with `===`.
 */

/** Replaces the collection with this id, or adds it at the end while there is room. */
export function putSmartCollection(
  collections: readonly SmartCollection[],
  id: string,
  draft: SmartCollectionDraft,
): readonly SmartCollection[] {
  const next = normalizeSmartCollection({ ...draft, id });
  if (!next) return collections;
  if (collections.some((known) => known.id === id)) {
    return collections.map((known) => (known.id === id ? next : known));
  }
  return collections.length < MAX_SMART_COLLECTIONS ? [...collections, next] : collections;
}

export function removeSmartCollection(
  collections: readonly SmartCollection[],
  id: string,
): readonly SmartCollection[] {
  return collections.some((known) => known.id === id)
    ? collections.filter((known) => known.id !== id)
    : collections;
}
