import { useMemo } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import type { UpdateReadingQueue } from "../hooks/useReadingQueue";
import {
  addReadingQueueItems,
  isValidReadingQueueFullName,
  MAX_READING_QUEUE_ITEMS,
  readReadingQueue,
  upsertReadingQueueItem,
  type ReadingQueueEntry,
} from "../lib/readingQueue";
import type { QuickCaptureInput } from "../store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import {
  QuickCaptureModal,
  type QuickCaptureStudioDestination,
  type QuickCaptureStudioItem,
} from "./QuickCaptureModal";
import { QUICK_CAPTURE_STUDIO_STRINGS } from "./quickCaptureStudioStrings";

export interface QuickCaptureHostProps {
  locale: SupportedLocale;
  state: AsterismState;
  queue: readonly ReadingQueueEntry[];
  onUpdateQueue: UpdateReadingQueue;
  /** Saves to the library and reports the result. */
  onCapture: (input: QuickCaptureInput) => void;
  onNotify: (message: string) => void;
  onClose: () => void;
}

const keysOf = (items: readonly ReadingQueueEntry[]) =>
  new Set(items.map(({ fullName }) => repoKey(fullName)));

/** Adds projects with their goals on top of the queue. Whatever is in it already stays as it is. */
export function addCapturedToQueue(
  queue: readonly ReadingQueueEntry[],
  items: readonly Pick<QuickCaptureStudioItem, "fullName" | "note">[],
  now?: string,
): { items: ReadingQueueEntry[]; added: string[]; leftOut: number } {
  const before = keysOf(queue);
  const result = addReadingQueueItems(queue, items.map(({ fullName }) => fullName), now);
  const after = keysOf(result.items);
  const added = items.filter(({ fullName }) => {
    const key = repoKey(fullName);
    return after.has(key) && !before.has(key);
  });
  const next = added.reduce(
    (list, { fullName, note }) =>
      note ? upsertReadingQueueItem(list, { fullName, goalNote: note, now }) : list,
    result.items,
  );
  return { items: next, added: added.map(({ fullName }) => fullName), leftOut: result.leftOut };
}

/** Connects the Quick Capture studio to the library and the reading queue. */
export function QuickCaptureHost({
  locale,
  state,
  queue,
  onUpdateQueue,
  onCapture,
  onNotify,
  onClose,
}: QuickCaptureHostProps) {
  const { repos, events, decisions, config } = state;
  const libraryKeys = useMemo(
    () =>
      new Set(
        buildUnifiedStarLibrary({ repos, events, decisions, config: { me: config.me } }).map((item) =>
          repoKey(item.fullName),
        ),
      ),
    [repos, events, decisions, config.me],
  );
  const skippedKeys = useMemo(
    () =>
      new Set(
        Object.values(decisions)
          .filter(({ decision }) => decision === "skip")
          .map(({ repo }) => repoKey(repo))
          .filter((key) => !libraryKeys.has(key)),
      ),
    [decisions, libraryKeys],
  );
  const queueKeys = useMemo(() => keysOf(queue), [queue]);
  // Finished projects make room for new ones.
  const unfinished = queue.filter(({ status }) => status !== "done").length;

  const addToQueue = (items: QuickCaptureStudioItem[]) => {
    const copy = QUICK_CAPTURE_STUDIO_STRINGS[locale];
    const format = (value: number) => new Intl.NumberFormat(locale).format(value);
    let added: string[] = [];
    let leftOut = 0;
    onUpdateQueue((current) => {
      const result = addCapturedToQueue(current, items);
      ({ added, leftOut } = result);
      return result.items;
    });
    // The queue ignores a full or blocked storage; the user should still hear about it.
    const saved = keysOf(readReadingQueue());
    onNotify(
      added.some((name) => !saved.has(repoKey(name)))
        ? copy.queueNotSaved
        : leftOut > 0
          ? copy.queuedPartly(format(added.length), format(leftOut))
          : copy.queued(format(added.length)),
    );
  };

  const handleAdd = (destination: QuickCaptureStudioDestination, items: QuickCaptureStudioItem[]) => {
    if (destination === "queue") addToQueue(items);
    else {
      onCapture({
        fullNames: items.map(({ fullName }) => fullName),
        destination: "library",
        tags: [],
        note: "",
        details: new Map(items.map(({ fullName, note, tags }) => [repoKey(fullName), { note, tags }])),
      });
    }
    onClose();
  };

  return (
    <QuickCaptureModal
      locale={locale}
      libraryKeys={libraryKeys}
      skippedKeys={skippedKeys}
      queueKeys={queueKeys}
      queueRoom={Math.max(0, MAX_READING_QUEUE_ITEMS - unfinished)}
      canQueue={isValidReadingQueueFullName}
      onAdd={handleAdd}
      onClose={onClose}
    />
  );
}
