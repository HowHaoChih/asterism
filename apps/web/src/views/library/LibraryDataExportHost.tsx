import { useMemo } from "react";
import type { LibraryDataRecord, Repo, SupportedLocale } from "@asterism/core";
import { LibraryDataExportModal } from "../../components/LibraryDataExportModal";
import type { LibraryEntry } from "./model";

interface LibraryDataExportHostProps {
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  /** Adds what the star list does not carry, and tells whether a repository is synced at all. */
  repos: Record<string, Repo>;
  onClose: () => void;
}

/** Tags, lists, summaries and curators are not passed on. The dialog asks before it uses a note. */
export function LibraryDataExportHost({ locale, entries, repos, onClose }: LibraryDataExportHostProps) {
  const records = useMemo(
    () =>
      entries.map(({ fullName, star }): LibraryDataRecord => {
        const repo: Repo | undefined = repos[fullName];
        return {
          fullName,
          description: star.description,
          language: star.language,
          topics: star.topics,
          license: repo?.license,
          stars: star.stars,
          forks: repo?.forks,
          // The star list says "not archived" for a repository that is not synced yet.
          archived: repo?.archived,
          pushedAt: star.pushedAt,
          starredAt: star.starredAt,
          keptAt: star.keptAt,
          note: star.note,
        };
      }),
    [entries, repos],
  );
  return <LibraryDataExportModal open locale={locale} records={records} onClose={onClose} />;
}
