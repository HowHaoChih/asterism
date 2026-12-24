import { useCallback, useMemo } from "react";
import { generateAwesomeReadme, type Repo, type SupportedLocale } from "@asterism/core";
import {
  AwesomeReadmeStudioModal,
  type AwesomeReadmeStudioOptions,
  type AwesomeReadmeStudioRepo,
} from "../../components/AwesomeReadmeStudioModal";
import type { LibraryEntry } from "./model";

interface AwesomeReadmeHostProps {
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  onClose: () => void;
}

/** Builds a public README from the current view. Tags and briefs are not even passed on. */
export function AwesomeReadmeHost({ locale, entries, repos, onClose }: AwesomeReadmeHostProps) {
  const items = useMemo(
    () =>
      entries.map(
        ({ fullName, star }): AwesomeReadmeStudioRepo => ({
          fullName,
          description: star.description,
          language: star.language,
          stars: star.stars,
          topics: star.topics,
          license: repos[fullName]?.license,
          archived: star.archived,
          pushedAt: star.pushedAt,
          collections: star.collections.map((collection) => collection.name),
        }),
      ),
    [entries, repos],
  );
  const build = useCallback(
    (options: AwesomeReadmeStudioOptions) =>
      generateAwesomeReadme(
        // Notes only join the public facts once the reader ticks the box.
        options.includePersonalNotes
          ? items.map((item, index) => ({ ...item, personalNote: entries[index]!.note }))
          : items,
        options,
      ),
    [entries, items],
  );
  return (
    <AwesomeReadmeStudioModal
      open
      locale={locale}
      repos={items}
      onBuildReadme={build}
      onClose={onClose}
    />
  );
}
