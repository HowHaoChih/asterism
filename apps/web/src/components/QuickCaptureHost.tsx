import { useLayoutEffect, useMemo, useState, type ComponentProps, type RefObject } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import type { SaveReadingQueue } from "../hooks/useReadingQueue";
import {
  addReadingQueueItems,
  isValidReadingQueueFullName,
  MAX_READING_QUEUE_ITEMS,
  upsertReadingQueueItem,
  type ReadingQueueEntry,
} from "../lib/readingQueue";
import type { QuickCaptureInput } from "../store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import {
  QuickCaptureModal,
  type QuickCaptureDestination,
  type QuickCaptureDraft,
  type QuickCaptureItem,
  type QuickCaptureOutcome,
} from "./QuickCaptureModal";
import { QUICK_CAPTURE_STRINGS } from "./quickCaptureStrings";

export interface QuickCaptureHostProps
  extends Pick<ComponentProps<typeof QuickCaptureModal>, "inputRef" | "otherDrafts" | "onOpenDraft"> {
  initialDraft?: QuickCaptureDraft;
  locale: SupportedLocale;
  state: AsterismState;
  queue: readonly ReadingQueueEntry[];
  onSaveQueue: SaveReadingQueue;
  /** Holds the one form that may still do something. A form enters itself when it is mounted. */
  openForm: RefObject<object | null>;
  /** Saves to the library or to Explore and reports the result. */
  onCapture: (input: QuickCaptureInput) => void;
  onNotify: (message: string) => void;
  /** See `QuickCaptureModalProps`; null after everything was added. */
  onClose: (draft: QuickCaptureDraft | null) => void;
}

const keysOf = (items: readonly ReadingQueueEntry[]) =>
  new Set(items.map(({ fullName }) => repoKey(fullName)));

/** Adds projects with their goals on top of the queue. Whatever is in it already stays as it is. */
export function addCapturedToQueue(
  queue: readonly ReadingQueueEntry[],
  items: readonly Pick<QuickCaptureItem, "fullName" | "note">[],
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

/** Connects Quick Capture to the library, Explore and the reading queue. */
export function QuickCaptureHost({
  initialDraft,
  inputRef,
  otherDrafts,
  onOpenDraft,
  locale,
  state,
  queue,
  onSaveQueue,
  openForm,
  onCapture,
  onNotify,
  onClose,
}: QuickCaptureHostProps) {
  const [form] = useState(() => ({}));
  useLayoutEffect(() => {
    openForm.current = form;
    return () => {
      if (openForm.current === form) openForm.current = null;
    };
  }, [form, openForm]);
  const isCurrent = () => openForm.current === form;

  const { repos, events, decisions, config, exploreCaptures } = state;
  const libraryKeys = useMemo(
    () =>
      new Set(
        buildUnifiedStarLibrary({ repos, events, decisions, config: { me: config.me } }).map((item) =>
          repoKey(item.fullName),
        ),
      ),
    [repos, events, decisions, config.me],
  );
  // A decision takes a project out of Explore.
  const exploreKeys = useMemo(
    () => new Set((exploreCaptures ?? []).filter((name) => !decisions[name]).map(repoKey)),
    [exploreCaptures, decisions],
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

  const addToQueue = (items: QuickCaptureItem[]): QuickCaptureOutcome => {
    const copy = QUICK_CAPTURE_STRINGS[locale];
    const format = (value: number) => new Intl.NumberFormat(locale).format(value);
    let added: string[] = [];
    let leftOut = 0;
    const saved = onSaveQueue((current) => {
      const result = addCapturedToQueue(current, items);
      ({ added, leftOut } = result);
      return result.items;
    });
    if (!saved) return "notSaved";
    onNotify(
      leftOut > 0
        ? copy.queuedPartly(format(added.length), format(leftOut))
        : copy.queued(format(added.length)),
    );
    return leftOut > 0 ? "partly" : "added";
  };

  const handleAdd = (destination: QuickCaptureDestination, items: QuickCaptureItem[]): QuickCaptureOutcome => {
    if (!isCurrent()) return "added";
    if (destination === "queue") {
      const outcome = addToQueue(items);
      if (outcome !== "added") return outcome;
    } else {
      onCapture({
        fullNames: items.map(({ fullName }) => fullName),
        destination,
        tags: [],
        note: "",
        details: new Map(items.map(({ fullName, note, tags }) => [repoKey(fullName), { note, tags }])),
      });
    }
    onClose(null);
    return "added";
  };

  return (
    <QuickCaptureModal
      initialDraft={initialDraft}
      inputRef={inputRef}
      otherDrafts={otherDrafts}
      onOpenDraft={(id) => {
        if (isCurrent()) onOpenDraft?.(id);
      }}
      locale={locale}
      libraryKeys={libraryKeys}
      exploreKeys={exploreKeys}
      skippedKeys={skippedKeys}
      queueKeys={queueKeys}
      queueRoom={Math.max(0, MAX_READING_QUEUE_ITEMS - unfinished)}
      canQueue={isValidReadingQueueFullName}
      onAdd={handleAdd}
      onClose={(draft) => {
        if (isCurrent()) onClose(draft);
      }}
    />
  );
}
