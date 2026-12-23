/** Joins library entries with repository metadata for the public Awesome List formatter. */
import type {
  AwesomeExportGroupBy,
  AwesomeExportItem,
  AwesomeExportOptions,
  Repo,
} from "@asterism/core";
import type { LibraryEntry, Translate } from "./model";

/** A profile README only has room for the highlights. */
export const PROFILE_ITEMS = 12;

/** Notes are not even passed on, so no option can publish them. */
export function toAwesomeItems(
  entries: readonly LibraryEntry[],
  repos: Record<string, Repo>,
): AwesomeExportItem[] {
  return entries.map(({ fullName, star }) => ({
    fullName,
    url: star.htmlUrl,
    description: star.description,
    language: star.language,
    topics: star.topics,
    stars: star.stars,
    license: repos[fullName]?.license,
    collections: star.collections.map((collection) => collection.name),
    stage: star.usageStatus,
  }));
}

/** The reader's own lists when there are any; otherwise all would land in one section. */
export function defaultGroupBy(items: readonly AwesomeExportItem[]): AwesomeExportGroupBy {
  return items.some((item) => item.collections?.length) ? "collection" : "language";
}

export function awesomeLabels(tr: Translate): NonNullable<AwesomeExportOptions["labels"]> {
  return {
    contents: tr("library.awesome.contents"),
    other: tr("library.awesome.other"),
    stages: {
      using: tr("library.stage.using"),
      "want-to-try": tr("library.stage.want-to-try"),
      reference: tr("library.stage.reference"),
      inbox: tr("library.stage.inbox"),
    },
  };
}
