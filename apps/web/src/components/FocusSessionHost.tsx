import { useMemo, useState, useSyncExternalStore } from "react";
import {
  FOCUS_SESSION_DEFAULT_BUDGET_MINUTES,
  formatFocusSessionMarkdown,
  planFocusSession,
  type FocusCandidateRepoInput,
  type FocusSessionMode,
  type SupportedLocale,
} from "@asterism/core";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import {
  getLibrarySource,
  subscribeLibrarySource,
  type LibrarySource,
} from "../store/librarySource";
import { repoKey } from "../store/starCollections";
import { releaseReport } from "../views/library/releaseReport";
import { FocusSessionPlannerModal } from "./FocusSessionPlannerModal";
import { FocusTimerPanel } from "./FocusTimerPanel";

/** A release older than this is no longer news. */
const RECENT_RELEASE_DAYS = 30;

/**
 * The queue with what the library knows about each project. A project the reader has already
 * started counts as high priority. The research goal is private and stays out.
 */
export function focusCandidates(
  items: readonly ReadingQueueEntry[],
  source: LibrarySource | null,
  now: number,
): FocusCandidateRepoInput[] {
  const repos = new Map(
    Object.values(source?.repos ?? {}).map((repo) => [repoKey(repo.fullName), repo]),
  );
  const since = now - RECENT_RELEASE_DAYS * 86_400_000;
  const releases = new Map(
    (source?.releaseRadar?.items ?? [])
      .filter((item) => Date.parse(item.publishedAt) >= since)
      .map((item) => [repoKey(item.fullName), item]),
  );
  return items.map(({ fullName, status }) => {
    const repo = repos.get(repoKey(fullName));
    const release = releases.get(repoKey(fullName));
    return {
      fullName,
      description: repo?.description,
      language: repo?.language,
      stars: repo?.stars,
      topics: repo?.topics,
      archived: repo?.archived,
      done: status === "done",
      priority: status === "reading" ? "high" : "normal",
      hasRecentRelease: release !== undefined,
      hasSecurityNote:
        release !== undefined && releaseReport(release).impactLevel === "critical_security",
    };
  });
}

export interface FocusSessionHostProps {
  locale: SupportedLocale;
  items: readonly ReadingQueueEntry[];
  onOpenRepo?: (fullName: string) => void;
  /** Shows a notice in the app; the timer uses it once the planner is closed. */
  onNotify?: (text: string) => void;
  onClose: () => void;
}

/** Plans the reading queue into the minutes the reader has right now. */
export function FocusSessionHost({
  locale,
  items,
  onOpenRepo,
  onNotify,
  onClose,
}: FocusSessionHostProps) {
  const [now] = useState(() => Date.now());
  const [budgetMinutes, setBudgetMinutes] = useState(FOCUS_SESSION_DEFAULT_BUDGET_MINUTES);
  const [mode, setMode] = useState<FocusSessionMode>("balanced");
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);

  const candidates = useMemo(() => focusCandidates(items, source, now), [items, source, now]);
  const report = useMemo(
    () => planFocusSession(candidates, { locale, budgetMinutes, mode }),
    [candidates, locale, budgetMinutes, mode],
  );

  const openRepo =
    onOpenRepo &&
    ((fullName: string) => {
      onClose();
      onOpenRepo(fullName);
    });

  return (
    <FocusSessionPlannerModal
      open
      locale={locale}
      budgetMinutes={budgetMinutes}
      mode={mode}
      report={report}
      onBudgetChange={setBudgetMinutes}
      onModeChange={setMode}
      onOpenRepo={openRepo}
      onFormatMarkdown={() => formatFocusSessionMarkdown(report)}
      timer={
        <FocusTimerPanel
          locale={locale}
          plan={{ plannedMinutes: report.plannedMinutes, agenda: report.picks }}
          onOpenRepo={openRepo}
          onNotify={onNotify}
        />
      }
      onClose={onClose}
    />
  );
}
