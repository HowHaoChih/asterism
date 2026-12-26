import { useDeferredValue, useMemo, useState, useSyncExternalStore } from "react";
import {
  searchPersonalNotesJournal,
  type Decision,
  type NoteJournalEntryInput,
  type SupportedLocale,
} from "@asterism/core";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import { legacySkipReasonCode } from "../lib/skipReasons";
import { getLibrarySource, subscribeLibrarySource, type LibrarySource } from "../store/librarySource";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import { NotesJournalSearchModal, type NotesJournalSearchQuery } from "./NotesJournalSearchModal";

/** More matches than this are counted, and the summary line says how many are shown. */
const RESULT_LIMIT = 100;

const NO_FILTERS: NotesJournalSearchQuery = {
  query: "",
  language: null,
  tag: null,
  onlyWithOpenTodos: false,
};

/** What the user typed when deciding; a preset reason is a label of the app, not a note. */
function writtenRemark(decision: Decision | undefined): string {
  if (!decision || decision.reasonCode || legacySkipReasonCode(decision.reason)) return "";
  return decision.reason?.trim() ?? "";
}

/**
 * Everything the user wrote about the projects in their library: notes, the remarks of their
 * decisions and the goals in the reading queue. Projects without any text are left out, and the
 * order stays that of the library, newest first.
 */
export function buildNoteEntries(
  source: LibrarySource,
  queue: readonly ReadingQueueEntry[],
): NoteJournalEntryInput[] {
  const goals = new Map(queue.map((item) => [repoKey(item.fullName), item.goalNote]));
  const decisions = new Map<string, Decision>();
  for (const decision of Object.values(source.decisions)) {
    const known = decisions.get(repoKey(decision.repo));
    if (!known || decision.decidedAt > known.decidedAt) {
      decisions.set(repoKey(decision.repo), decision);
    }
  }
  return buildUnifiedStarLibrary(source).flatMap((item) => {
    const key = repoKey(item.fullName);
    const note = [item.note, writtenRemark(decisions.get(key))].filter(Boolean).join("\n");
    const readingGoal = goals.get(key) ?? "";
    if (!note && !readingGoal) return [];
    return {
      fullName: item.fullName,
      note,
      readingGoal,
      language: item.language || null,
      tags: item.tags,
      // Notes carry no date of their own; this one only orders equally good matches.
      updatedAt: item.keptAt ?? item.starredAt,
    };
  });
}

/** Distinct names in alphabetical order; case does not make a new one. */
function filterOptions(names: ReadonlyArray<string | null | undefined>, locale: string): string[] {
  const byKey = new Map<string, string>();
  for (const name of names) {
    if (name && !byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name);
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, locale));
}

export interface NotesJournalSearchHostProps {
  locale: SupportedLocale;
  queue: readonly ReadingQueueEntry[];
  onOpenRepo: (fullName: string) => void;
  onClose: () => void;
}

/** Connects the notes search to the library and the reading queue. Nothing leaves the device. */
export function NotesJournalSearchHost({
  locale,
  queue,
  onOpenRepo,
  onClose,
}: NotesJournalSearchHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const entries = useMemo(() => (source ? buildNoteEntries(source, queue) : []), [source, queue]);
  const entryByRepo = useMemo(() => new Map(entries.map((entry) => [repoKey(entry.fullName), entry])), [entries]);
  const languages = useMemo(
    () => filterOptions(entries.map((entry) => entry.language), locale),
    [entries, locale],
  );
  const tags = useMemo(
    () => filterOptions(entries.flatMap((entry) => entry.tags ?? []), locale),
    [entries, locale],
  );

  const [filters, setFilters] = useState(NO_FILTERS);
  // Typing stays smooth in a large library: the results may follow a moment later.
  const searched = useDeferredValue(filters);
  const result = useMemo(() => {
    const report = searchPersonalNotesJournal(entries, { ...searched, locale, limit: RESULT_LIMIT });
    return {
      ...report,
      hits: report.hits.map((hit) => ({
        ...hit,
        note: entryByRepo.get(repoKey(hit.fullName))?.note ?? "",
        readingGoal: entryByRepo.get(repoKey(hit.fullName))?.readingGoal ?? "",
        // Without words every note scores the same.
        score: report.query ? hit.score : null,
        updatedAt: null,
      })),
      // The counters say the same, unless some matches are not shown.
      summaryText: report.totalHits > report.hits.length ? report.summaryText : undefined,
    };
  }, [entries, entryByRepo, searched, locale]);

  return (
    <NotesJournalSearchModal
      open
      locale={locale}
      availableLanguages={languages}
      availableTags={tags}
      entryByRepo={entryByRepo}
      // The engine trims the query, which would take the space away while a second word is typed.
      report={{ ...result, query: filters.query }}
      onQueryChange={setFilters}
      onOpenRepo={onOpenRepo}
      onClose={onClose}
    />
  );
}
