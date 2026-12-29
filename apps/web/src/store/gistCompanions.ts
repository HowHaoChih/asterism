/**
 * The reading queue and the smart collections as sync rows, and back. Both live in `localStorage`
 * beside the main state and hold a limited number of entries, so a merge can bring more than fits.
 */
import {
  MAX_SMART_COLLECTIONS,
  normalizeSmartCollection,
  type GistSyncCompanions,
  type GistSyncReadingItem,
  type PreferenceSnapshot,
  type SmartCollection,
} from "@asterism/core";
import {
  isValidReadingQueueFullName,
  MAX_READING_QUEUE_ITEMS,
  READING_QUEUE_STORAGE_KEY,
  readReadingQueue,
  writeReadingQueue,
  type ReadingQueueEntry,
} from "../lib/readingQueue";
import {
  readSmartCollections,
  SMART_COLLECTIONS_STORAGE_KEY,
  writeSmartCollections,
} from "../lib/smartCollectionStorage";

export interface LocalLists {
  queue: readonly ReadingQueueEntry[];
  smartCollections: readonly SmartCollection[];
}

export const readLocalLists = (): LocalLists => ({
  queue: readReadingQueue(),
  smartCollections: readSmartCollections(),
});

/** Rows for the payload builder, which drops and redacts what must not leave the device. */
export function companionRows(
  { queue, smartCollections }: LocalLists,
  preferences: PreferenceSnapshot | undefined,
): GistSyncCompanions {
  return {
    readingQueue: queue.map(({ fullName, ...row }) => ({ repo: fullName, ...row })),
    smartCollections: [...smartCollections],
    ...(preferences && { preferences }),
  };
}

const keyOf = (name: string) => name.toLowerCase();

/**
 * The local queue after a merge. `sent` is what this device would have uploaded: an entry missing
 * from it was too private to leave, and an unchanged goal keeps the local text, not a redacted one.
 * Entries that are here never make room for new ones.
 */
function fitQueue(
  queue: readonly ReadingQueueEntry[],
  sent: readonly GistSyncReadingItem[],
  merged: readonly GistSyncReadingItem[],
): { queue: ReadingQueueEntry[]; leftOut: string[] } {
  const sentRows = new Map(sent.map((row) => [keyOf(row.repo), row]));
  const rows = new Map(merged.map((row) => [keyOf(row.repo), row]));
  const kept = queue.flatMap((own): ReadingQueueEntry[] => {
    const before = sentRows.get(keyOf(own.fullName));
    const row = rows.get(keyOf(own.fullName));
    rows.delete(keyOf(own.fullName));
    if (!before) return [own];
    if (!row) return []; // removed on another device
    const { repo: _repo, goalNote, ...rest } = row;
    return [{ ...own, ...rest, goalNote: goalNote === before.goalNote ? own.goalNote : goalNote }];
  });
  const fresh = [...rows.values()].filter((row) => isValidReadingQueueFullName(row.repo));
  // Open projects first: a finished one is the least useful to bring along.
  const wanted = [...fresh.filter((r) => r.status !== "done"), ...fresh.filter((r) => r.status === "done")];
  const room = Math.max(0, MAX_READING_QUEUE_ITEMS - kept.length);
  const accepted = new Set(wanted.slice(0, room));
  return {
    queue: [
      ...kept,
      ...fresh.filter((row) => accepted.has(row)).map(({ repo, ...row }) => ({ fullName: repo, ...row })),
    ],
    leftOut: [...rows.keys()].filter((key) => ![...accepted].some((row) => keyOf(row.repo) === key)),
  };
}

function fitSmartCollections(
  local: readonly SmartCollection[],
  sent: readonly SmartCollection[],
  merged: readonly SmartCollection[],
): { smartCollections: SmartCollection[]; leftOut: string[] } {
  const version = ({ name, rules }: SmartCollection) => JSON.stringify([name, rules]);
  const sentRows = new Map(sent.map((row) => [row.id, version(row)]));
  const rows = new Map(merged.map((row) => [row.id, row]));
  const kept = local.flatMap((own) => {
    const row = rows.get(own.id);
    rows.delete(own.id);
    const before = sentRows.get(own.id);
    if (before === undefined) return [own];
    if (!row) return []; // removed on another device
    return [version(row) === before ? own : (normalizeSmartCollection(row) ?? own)];
  });
  // A rule that does not pass the full check stays in the gist as well.
  const fresh = [...rows.values()].flatMap((row) => normalizeSmartCollection(row) ?? []);
  const accepted = fresh.slice(0, Math.max(0, MAX_SMART_COLLECTIONS - kept.length));
  const taken = new Set(accepted.map((row) => row.id));
  return {
    smartCollections: [...kept, ...accepted],
    leftOut: [...rows.keys()].filter((id) => !taken.has(id)),
  };
}

export interface FittedLists extends LocalLists {
  /** Rows without room here. They stay in the gist and are offered again at the next sync. */
  leftOut: { queue: string[]; smartCollections: string[] };
}

/** What the browser would store after the merge. */
export function fitMergedLists(
  local: LocalLists,
  sent: GistSyncCompanions,
  merged: GistSyncCompanions,
): FittedLists {
  const queue = fitQueue(local.queue, sent.readingQueue ?? [], merged.readingQueue ?? []);
  const smart = fitSmartCollections(
    local.smartCollections,
    sent.smartCollections ?? [],
    merged.smartCollections ?? [],
  );
  return {
    queue: queue.queue,
    smartCollections: smart.smartCollections,
    leftOut: { queue: queue.leftOut, smartCollections: smart.leftOut },
  };
}

export type StoredLists = Partial<Record<keyof LocalLists, boolean>>;

/**
 * Stores both lists and tells the views that already show them: they listen to the event another
 * tab would cause. For each list that had to change: whether the browser kept it.
 */
export function storeLocalLists({ queue, smartCollections }: LocalLists): StoredLists {
  const before = readLocalLists();
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const stored: StoredLists = {};
  if (!same(before.queue, queue)) {
    writeReadingQueue(queue);
    // The queue does not report a full or blocked storage, so it is read back.
    stored.queue = same(
      readReadingQueue().map((row) => [row.fullName, row.status, row.goalNote]),
      queue.map((row) => [row.fullName, row.status, row.goalNote]),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: READING_QUEUE_STORAGE_KEY }));
  }
  if (!same(before.smartCollections, smartCollections)) {
    stored.smartCollections = writeSmartCollections(smartCollections);
    window.dispatchEvent(new StorageEvent("storage", { key: SMART_COLLECTIONS_STORAGE_KEY }));
  }
  return stored;
}

/** False when the browser did not keep one of the lists. */
export const writeLocalLists = (lists: LocalLists): boolean => Object.values(storeLocalLists(lists)).every(Boolean);

/** The rows of the gist this device now has as well: the common base of the next merge. */
export function commonRows(
  reference: GistSyncCompanions,
  { leftOut }: FittedLists,
): GistSyncCompanions {
  const { readingQueue, smartCollections, preferences } = reference;
  const without = new Set(leftOut.queue);
  return {
    ...(readingQueue && {
      readingQueue: readingQueue.filter((row) => !without.has(keyOf(row.repo))),
    }),
    ...(smartCollections && {
      smartCollections: smartCollections.filter((row) => !leftOut.smartCollections.includes(row.id)),
    }),
    ...(preferences && { preferences }),
  };
}
