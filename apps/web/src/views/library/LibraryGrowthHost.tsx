import { useMemo } from "react";
import type { LibraryGrowthRepoInput, SupportedLocale } from "@asterism/core";
import { LibraryGrowthChart } from "../../components/LibraryGrowthChart";
import type { LibraryEntry } from "./model";

/** The library as timeline records. A project joins it when it is starred or kept, whichever is first. */
export function growthRecords(entries: readonly LibraryEntry[]): LibraryGrowthRepoInput[] {
  // Two records of one name: the engine counts them once and picks the earliest date it can use.
  return entries.flatMap(({ fullName, star }) =>
    [star.starredAt, star.keptAt].map((starredAt) => ({
      fullName,
      starredAt,
      language: star.language,
      topics: star.topics,
      archived: star.archived,
    })),
  );
}

/** The growth of the whole library, whatever the list below it is filtered by. */
export function LibraryGrowthHost({
  entries,
  locale,
}: {
  entries: readonly LibraryEntry[];
  locale: SupportedLocale;
}) {
  const repos = useMemo(() => growthRecords(entries), [entries]);
  return <LibraryGrowthChart repos={repos} locale={locale} className="mb-4" />;
}
