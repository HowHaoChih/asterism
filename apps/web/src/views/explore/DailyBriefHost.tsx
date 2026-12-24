import { useDeferredValue, useMemo, useSyncExternalStore } from "react";
import {
  buildDailyBrief,
  parseCurationHabitTimestamp,
  scoreRepoVitality,
  type DailyBriefRepoInput,
  type DailyBriefSnapshot,
  type ReleaseRadarItem,
  type Repo,
  type SpacedReviewState,
  type SupportedLocale,
} from "@asterism/core";
import { DailyBriefCard } from "../../components/DailyBriefCard";
import type { DailyBriefDone } from "../../hooks/useDailyBriefDone";
import { useReadingQueue } from "../../hooks/useReadingQueue";
import type { ReadingQueueEntry } from "../../lib/readingQueue";
import { legacySkipReasonCode } from "../../lib/skipReasons";
import { SPACED_REVIEW_STORAGE_KEY, readSpacedReviews } from "../../lib/spacedReviewStorage";
import { getLibrarySource, subscribeLibrarySource, type LibrarySource } from "../../store/librarySource";
import { isBlankRepo } from "../../store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "../../store/starCollections";

/** When each project last shipped a major version or breaking changes; a prerelease can wait. */
function latestMajorReleases(items: readonly ReleaseRadarItem[]): Map<string, string> {
  const latest = new Map<string, { publishedAt: string; ms: number }>();
  for (const { fullName, publishedAt, isPrerelease, impact, isMajorVersion, hasBreakingChanges } of items) {
    if (isPrerelease || !(impact === "major" || isMajorVersion || hasBreakingChanges)) continue;
    const ms = parseCurationHabitTimestamp(publishedAt);
    const known = latest.get(repoKey(fullName));
    if (ms !== null && (!known || ms > known.ms)) latest.set(repoKey(fullName), { publishedAt, ms });
  }
  return new Map([...latest].map(([key, { publishedAt }]) => [key, publishedAt]));
}

/**
 * The library, the reading queue and its reviews in the shape the engine reads. Of a note, a
 * reason or a goal only its presence is passed on. What GitHub has not reported stays unknown.
 */
export function buildDailyBriefSnapshot(
  source: LibrarySource | null,
  queue: readonly ReadingQueueEntry[],
  reviews: readonly SpacedReviewState[],
  recordedAt: Date,
): DailyBriefSnapshot {
  const states = new Map(reviews.map((review) => [repoKey(review.fullName), review]));
  const reading = {
    queue: queue.map(({ fullName, status, addedAt, updatedAt }) => ({ fullName, status, addedAt, updatedAt })),
    // Everything in the queue takes part in spaced review, as the queue itself shows it.
    reviews: queue.map(({ fullName, addedAt, goalNote }) => ({
      ...states.get(repoKey(fullName)),
      fullName,
      keptAt: addedAt,
      hasNotes: goalNote.trim() !== "",
    })),
  };
  if (!source) return { repos: [], ...reading };

  const decided = new Set<string>();
  const explained = new Set<string>();
  for (const { repo, reason, reasonCode } of Object.values(source.decisions)) {
    decided.add(repoKey(repo));
    if (reason?.trim() && !reasonCode && !legacySkipReasonCode(reason)) explained.add(repoKey(repo));
  }
  const catalog = new Map<string, Repo>();
  for (const [name, repo] of Object.entries(source.repos)) {
    if (!catalog.has(repoKey(name))) catalog.set(repoKey(name), repo);
  }
  const majors = latestMajorReleases(source.releaseRadar?.items ?? []);

  const repos = buildUnifiedStarLibrary(source).map((item): DailyBriefRepoInput => {
    const key = repoKey(item.fullName);
    const repo = catalog.get(key);
    const base: DailyBriefRepoInput = {
      fullName: item.fullName,
      starredAt: item.starredAt,
      keptAt: item.keptAt,
      usageStatus: item.usageStatus,
      hasNote: item.note.trim() !== "" || explained.has(key),
      // Only stars and kept projects are listed, so any other decision was to skip it.
      decision: item.fromAsterismKeep ? "keep" : decided.has(key) ? "skip" : null,
      latestRelease: { publishedAt: majors.get(key), isMajor: majors.has(key) },
    };
    // Only a name so far; the details come with the next sync.
    if (!repo || isBlankRepo(repo)) return base;
    const matters = item.usageStatus === "using" || item.usageStatus === "want-to-try";
    return {
      ...base,
      archived: repo.archived,
      pushedAt: repo.pushedAt,
      // Reported together with the homepage: without that, a missing license is merely unknown.
      license: repo.license ?? (repo.homepage === undefined ? null : ""),
      vitalityScore:
        matters && parseCurationHabitTimestamp(repo.pushedAt) !== null
          ? scoreRepoVitality({ ...repo, licenseSpdx: repo.license }, { locale: "en", now: recordedAt }).score
          : null,
    };
  });
  return { repos, ...reading };
}

/** The reading queue saves its grades in this window, and gives the focus back when it closes. */
function subscribeReviews(notify: () => void): () => void {
  const events = ["storage", "focusin", "focus"] as const;
  for (const event of events) window.addEventListener(event, notify);
  return () => {
    for (const event of events) window.removeEventListener(event, notify);
  };
}
function getReviewsText(): string | null {
  try {
    return localStorage.getItem(SPACED_REVIEW_STORAGE_KEY);
  } catch {
    return null;
  }
}

export interface DailyBriefHostProps extends DailyBriefDone {
  locale: SupportedLocale;
  /** The local calendar day. */
  day: string;
  /** When the library was recorded, in demo mode. Its facts do not age. */
  recordedAt?: Date;
  onOpenRepo: (fullName: string) => void;
}

/** Connects the brief to the saved library, the reading queue and its reviews. */
export function DailyBriefHost({ locale, day, recordedAt, done, saved, setDone, onOpenRepo }: DailyBriefHostProps) {
  // Triage in the list below must not wait for the brief.
  const source = useDeferredValue(useSyncExternalStore(subscribeLibrarySource, getLibrarySource));
  const { items: queue } = useReadingQueue();
  const reviewsText = useSyncExternalStore(subscribeReviews, getReviewsText);
  const brief = useMemo(() => {
    const now = new Date();
    return buildDailyBrief(buildDailyBriefSnapshot(source, queue, readSpacedReviews(), recordedAt ?? now), {
      referenceDate: now,
      // The reading queue counts days on the local calendar, too.
      utcOffsetMinutes: -now.getTimezoneOffset(),
      recordedAt,
    });
    // `day` and `reviewsText` stand for the clock and the storage, which are read above.
  }, [source, queue, reviewsText, recordedAt, day]);

  /** The drawer only knows the library. A project that is merely queued opens on GitHub instead. */
  const openRepo = (fullName: string) => {
    const known = Object.keys(source?.repos ?? {}).find((name) => repoKey(name) === repoKey(fullName));
    if (known) onOpenRepo(known);
    else window.open(`https://github.com/${fullName}`, "_blank", "noopener,noreferrer");
  };

  return (
    <DailyBriefCard
      brief={brief}
      locale={locale}
      done={done}
      saved={saved}
      onDoneChange={setDone}
      onOpenRepo={openRepo}
    />
  );
}
