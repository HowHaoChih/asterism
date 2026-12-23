import { useMemo } from "react";
import {
  computeLibraryHealthReport,
  formatLibraryHealthMarkdown,
  type LibraryHealthActionId,
  type LibraryHealthReport,
  type SupportedLocale,
} from "@asterism/core";
import { LibraryHealthDashboardCard } from "../../components/LibraryHealthDashboardCard";
import { langToken } from "./LanguageSpectrumBar";
import type { LibraryEntry } from "./model";

const ACTION_QUERIES: Record<Exclude<LibraryHealthActionId, "diversify-languages">, string> = {
  "review-archived": "is:archived",
  "review-stale": "is:stale",
  // What is left without the other three: 181 to 365 days, or no known push.
  "review-aging": "-is:active -is:stale -is:archived",
  "add-tags": "is:untagged",
  "add-notes": "-has:note",
  "assign-collections": "-has:list",
  "check-licenses": "-has:license",
};

/** The search that lists the repositories an action is about; null for an unknown action. */
export function healthActionQuery(
  actionId: string,
  topLanguages: LibraryHealthReport["topLanguages"],
): string | null {
  if (actionId === "diversify-languages") {
    return topLanguages[0] ? langToken(topLanguages[0].name) : null;
  }
  return Object.hasOwn(ACTION_QUERIES, actionId)
    ? ACTION_QUERIES[actionId as keyof typeof ACTION_QUERIES]
    : null;
}

export function libraryHealthReport(
  entries: readonly LibraryEntry[],
  locale: SupportedLocale,
  referenceDate?: Date,
): LibraryHealthReport {
  return computeLibraryHealthReport(
    entries.map(({ fullName, license, star }) => ({
      fullName,
      language: star.language,
      archived: star.archived,
      pushedAt: star.pushedAt,
      stars: star.stars ?? 0,
      hasPersonalNote: Boolean(star.note.trim()),
      tagsCount: star.tags.length,
      inCollection: star.collections.length > 0,
      license,
    })),
    { locale, referenceDate },
  );
}

/** The health report of the whole library; its actions open the repositories they are about. */
export function LibraryHealthTab({
  entries,
  locale,
  onRunAction,
}: {
  entries: readonly LibraryEntry[];
  locale: SupportedLocale;
  onRunAction: (actionId: string, query: string) => void;
}) {
  const report = useMemo(() => libraryHealthReport(entries, locale), [entries, locale]);
  const markdown = useMemo(() => formatLibraryHealthMarkdown(report, locale), [report, locale]);
  return (
    <LibraryHealthDashboardCard
      report={report}
      markdownReport={markdown}
      locale={locale}
      onRunAction={(actionId) => {
        const query = healthActionQuery(actionId, report.topLanguages);
        if (query) onRunAction(actionId, query);
      }}
    />
  );
}
