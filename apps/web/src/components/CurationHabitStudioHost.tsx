import { useMemo, useSyncExternalStore } from "react";
import {
  parseCurationHabitTimestamp,
  type AsterismState,
  type CurationHabitActivity,
  type SupportedLocale,
} from "@asterism/core";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import {
  getLibrarySource,
  subscribeLibrarySource,
  type LibrarySource,
} from "../store/librarySource";
import { buildUnifiedStarLibrary } from "../store/starCollections";
import { CurationHabitStudioModal } from "./CurationHabitStudioModal";

export interface CurationHabitStudioHostProps {
  locale: SupportedLocale;
  queue: readonly ReadingQueueEntry[];
  /** Demo data does not age, so its report ends at the newest recorded activity. */
  mode?: AsterismState["config"]["mode"];
  onClose: () => void;
}

/**
 * Turns the real library and reading queue into the engine's activity shape.
 *
 * Stars count each unified library item once, dated by its GitHub star or, when it was only
 * kept in Asterism, by its keep date. A note counts when the item carries non-blank note text,
 * dated by when it was kept (or starred when no keep date exists). Only the note presence is
 * passed on, never its text. Queue entries are passed through with their real status and dates.
 */
export function buildCurationHabitActivity(
  source: LibrarySource | null,
  queue: readonly ReadingQueueEntry[],
): { activity: CurationHabitActivity; latestActivityMs: number | null } {
  const library = source ? buildUnifiedStarLibrary(source) : [];
  let latest = 0;
  const consider = (value: string | null | undefined): void => {
    const ms = parseCurationHabitTimestamp(value);
    if (ms !== null && ms > latest) latest = ms;
  };

  const stars = library.map((item) => {
    consider(item.starredAt);
    consider(item.keptAt);
    return {
      fullName: item.fullName,
      starredAt: item.starredAt ?? item.keptAt,
    };
  });

  const notes = library.flatMap((item) => {
    if (!item.note || item.note.trim().length === 0) return [];
    return [
      {
        fullName: item.fullName,
        hasNote: true,
        writtenAt: item.keptAt ?? item.starredAt,
      },
    ];
  });

  if (source) {
    for (const decision of Object.values(source.decisions)) consider(decision.decidedAt);
  }

  const queueEntries = queue.map((item) => {
    consider(item.addedAt);
    consider(item.updatedAt);
    return {
      fullName: item.fullName,
      status: item.status,
      addedAt: item.addedAt,
      updatedAt: item.updatedAt,
    };
  });

  return {
    activity: { stars, notes, queue: queueEntries },
    latestActivityMs: latest > 0 ? latest : null,
  };
}

/** Connects the curation habit studio to the saved library and reading queue. */
export function CurationHabitStudioHost({
  locale,
  queue,
  mode,
  onClose,
}: CurationHabitStudioHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const data = useMemo(() => buildCurationHabitActivity(source, queue), [source, queue]);
  const referenceDate = useMemo(
    () =>
      mode === "demo" && data.latestActivityMs !== null
        ? new Date(data.latestActivityMs)
        : undefined,
    [mode, data.latestActivityMs],
  );

  return (
    <CurationHabitStudioModal
      open
      locale={locale}
      activity={data.activity}
      referenceDate={referenceDate}
      onClose={onClose}
    />
  );
}
