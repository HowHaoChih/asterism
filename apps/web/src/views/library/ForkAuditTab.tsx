import { useMemo } from "react";
import {
  auditForkAndDuplicateStars,
  formatForkDuplicateAuditMarkdown,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { ForkDuplicateAuditPanel } from "../../components/ForkDuplicateAuditPanel";
import type { LibraryEntry } from "./model";

interface ForkAuditTabProps {
  entries: readonly LibraryEntry[];
  repos: Record<string, Repo>;
  locale: SupportedLocale;
  /** Ids of the findings to leave out. */
  dismissed: ReadonlySet<string>;
  onInspect: (fullName: string) => void;
  /** Without it no star can be removed from here. */
  onRetire?: (fullName: string) => void;
  onDismiss: (findingId: string, pair: string) => void;
}

/** Runs the audit over the library on screen. The personal notes are not passed on. */
export function ForkAuditTab({
  entries,
  repos,
  locale,
  dismissed,
  onInspect,
  onRetire,
  onDismiss,
}: ForkAuditTabProps) {
  const report = useMemo(
    () =>
      auditForkAndDuplicateStars(
        entries.map(({ fullName, star }) => {
          const { isFork, parentFullName, homepage } = repos[fullName] ?? {};
          return {
            fullName,
            stars: star.stars,
            archived: star.archived,
            language: star.language,
            topics: star.topics,
            pushedAt: star.pushedAt,
            isFork,
            parentFullName,
            homepage,
          };
        }),
        { locale, excludeIds: dismissed },
      ),
    [dismissed, entries, locale, repos],
  );
  return (
    <ForkDuplicateAuditPanel
      report={report}
      locale={locale}
      onFormatMarkdown={() => formatForkDuplicateAuditMarkdown(report)}
      onInspectRepo={onInspect}
      onRetireRepo={onRetire}
      onDismissFinding={(id) => {
        const finding = report.findings.find((item) => item.id === id);
        if (finding) onDismiss(id, `${finding.keepFullName} + ${finding.retireFullName}`);
      }}
    />
  );
}
