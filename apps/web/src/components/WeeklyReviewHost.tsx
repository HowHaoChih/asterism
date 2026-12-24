import { useMemo, useState, useSyncExternalStore } from "react";
import {
  getWeeklyReviewWeek,
  parseCurationHabitTimestamp,
  type AsterismState,
  type ReleaseRadarItem,
  type Repo,
  type SupportedLocale,
  type WeeklyReviewSnapshot,
} from "@asterism/core";
import type { ReadingQueueEntry } from "../lib/readingQueue";
import { legacySkipReasonCode } from "../lib/skipReasons";
import { getLibrarySource, subscribeLibrarySource, type LibrarySource } from "../store/librarySource";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import { WeeklyReviewModal } from "./WeeklyReviewModal";

/**
 * The library and the reading queue in the shape the planner reads. Of a note only its presence
 * is passed on, and of a decision only that there is one. A reason in the reader's own words
 * counts as a note: it already says why the project was kept.
 */
export function buildWeeklyReviewSnapshot(
  source: LibrarySource | null,
  queue: readonly ReadingQueueEntry[],
): WeeklyReviewSnapshot {
  const entries = queue.map(({ fullName, status, addedAt, updatedAt }) => ({
    fullName,
    status,
    addedAt,
    updatedAt,
  }));
  if (!source) return { projects: [], queue: entries };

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
  const releases = new Map<string, ReleaseRadarItem[]>();
  for (const item of source.releaseRadar?.items ?? []) {
    const known = releases.get(repoKey(item.fullName));
    if (known) known.push(item);
    else releases.set(repoKey(item.fullName), [item]);
  }

  const projects = buildUnifiedStarLibrary(source).map((item) => {
    const key = repoKey(item.fullName);
    const repo = catalog.get(key);
    return {
      fullName: item.fullName,
      starredAt: item.starredAt,
      keptAt: item.keptAt,
      hasNote: item.note.trim().length > 0 || explained.has(key),
      hasDecision: decided.has(key),
      usageStatus: item.usageStatus,
      archived: item.archived,
      pushedAt: item.pushedAt,
      createdAt: repo?.createdAt,
      description: item.description,
      topics: item.topics,
      license: repo?.license,
      homepage: repo?.homepage,
      stars: item.stars,
      forks: repo?.forks,
      openIssues: repo?.openIssues,
      releases: releases.get(key),
    };
  });
  return { projects, queue: entries };
}

/**
 * The newest star of the demo snapshot. Demo data does not age, so its week is the one it was
 * recorded in; what the visitor does in the demo must not move it.
 */
function demoReferenceMs(source: LibrarySource | null): number | null {
  let latest: number | null = null;
  for (const { starredAt } of source?.events ?? []) {
    const ms = parseCurationHabitTimestamp(starredAt);
    if (ms !== null && ms > (latest ?? 0)) latest = ms;
  }
  return latest;
}

export interface WeeklyReviewHostProps {
  locale: SupportedLocale;
  queue: readonly ReadingQueueEntry[];
  mode: AsterismState["config"]["mode"];
  onOpenRepo: (fullName: string) => void;
  onClose: () => void;
}

/** Connects the weekly review to the saved library and the reading queue. */
export function WeeklyReviewHost({ locale, queue, mode, onOpenRepo, onClose }: WeeklyReviewHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const snapshot = useMemo(() => buildWeeklyReviewSnapshot(source, queue), [source, queue]);
  const [openedAt] = useState(() => Date.now());
  const now = useMemo(
    () => (mode === "demo" ? demoReferenceMs(source) : null) ?? openedAt,
    [mode, source, openedAt],
  );
  const scope = mode === "demo" ? "demo" : `live-${source?.config.me.trim() ?? ""}`;

  return (
    <WeeklyReviewModal
      // Another library or week has its own check marks, which are read when the dialog mounts.
      key={`${scope}:${getWeeklyReviewWeek(now).weekKey}`}
      open
      locale={locale}
      snapshot={snapshot}
      referenceDate={now}
      scope={scope}
      onOpenRepo={onOpenRepo}
      onClose={onClose}
    />
  );
}
