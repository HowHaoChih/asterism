import { useCallback, useEffect, useRef, useState } from "react";
import {
  READING_QUEUE_STORAGE_KEY,
  readReadingQueue,
  writeReadingQueue,
  type ReadingQueueEntry,
} from "../lib/readingQueue";

export type UpdateReadingQueue = (
  change: (items: readonly ReadingQueueEntry[]) => ReadingQueueEntry[],
) => void;

/** Every mounted queue of this tab: `storage` events only reach the other tabs. */
const mountedQueues = new Set<UpdateReadingQueue>();

/** The reading queue, saved in this browser on every change and kept in step with other tabs. */
export function useReadingQueue() {
  const [items, setItems] = useState(() => readReadingQueue());
  const latest = useRef(items);

  const apply = useCallback<UpdateReadingQueue>((change) => {
    latest.current = change(latest.current);
    setItems(latest.current);
  }, []);
  const update = useCallback<UpdateReadingQueue>(
    (change) => {
      apply(change);
      writeReadingQueue(latest.current);
      const saved = latest.current;
      for (const other of mountedQueues) if (other !== apply) other(() => saved);
    },
    [apply],
  );

  useEffect(() => {
    mountedQueues.add(apply);
    return () => void mountedQueues.delete(apply);
  }, [apply]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      // A null key means that the whole storage was cleared.
      if (event.key !== null && event.key !== READING_QUEUE_STORAGE_KEY) return;
      latest.current = readReadingQueue();
      setItems(latest.current);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const pending = items.filter((item) => item.status !== "done").length;
  return { items, update, pending };
}
