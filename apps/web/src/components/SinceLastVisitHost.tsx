import { useMemo, useState, useSyncExternalStore } from "react";
import {
  parseCurationHabitTimestamp,
  scoreRepoVitality,
  type AsterismState,
  type LastVisitRelease,
  type LastVisitRepo,
  type ReleaseRadarItem,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { getLibrarySource, subscribeLibrarySource, type LibrarySource } from "../store/librarySource";
import { isBlankRepo } from "../store/quickCapture";
import { buildUnifiedStarLibrary, repoKey } from "../store/starCollections";
import { SinceLastVisitModal } from "./SinceLastVisitModal";

/** The newest stable release of each project; a prerelease only counts while there is no other. */
function latestReleases(items: readonly ReleaseRadarItem[]): Map<string, LastVisitRelease> {
  const latest = new Map<string, { item: ReleaseRadarItem; ms: number }>();
  for (const item of items) {
    const ms = parseCurationHabitTimestamp(item.publishedAt);
    if (ms === null) continue;
    const known = latest.get(repoKey(item.fullName));
    const better =
      !known ||
      (known.item.isPrerelease === item.isPrerelease ? ms > known.ms : known.item.isPrerelease);
    if (better) latest.set(repoKey(item.fullName), { item, ms });
  }
  return new Map(
    [...latest].map(([key, { item }]) => [
      key,
      {
        tagName: item.tagName,
        publishedAt: item.publishedAt,
        isMajor:
          !item.isPrerelease && (item.impact === "major" || item.isMajorVersion || item.hasBreakingChanges),
      },
    ]),
  );
}

/**
 * The library in the shape the recap compares, newest first. What GitHub has not reported stays
 * unknown, so that it does not look like a change once it arrives. Notes, tags and decisions are
 * not passed on.
 */
export function buildLastVisitRepos(source: LibrarySource | null, nowMs: number): LastVisitRepo[] {
  if (!source) return [];
  const now = new Date(nowMs);
  const releases = latestReleases(source.releaseRadar?.items ?? []);
  const catalog = new Map<string, Repo>();
  for (const [name, repo] of Object.entries(source.repos)) {
    if (!catalog.has(repoKey(name))) catalog.set(repoKey(name), repo);
  }
  return buildUnifiedStarLibrary(source).map((item): LastVisitRepo => {
    const key = repoKey(item.fullName);
    const savedAt = item.starredAt ?? item.keptAt;
    const repo = catalog.get(key);
    // Only a name so far; the details come with the next sync.
    if (!repo || isBlankRepo(repo)) return { fullName: item.fullName, savedAt };
    return {
      fullName: item.fullName,
      savedAt,
      archived: repo.archived,
      stars: repo.stars,
      // Reported together with the homepage: without that, a missing license is merely unknown.
      license: repo.license ?? (repo.homepage === undefined ? null : ""),
      pushedAt: repo.pushedAt,
      latestRelease: releases.get(key),
      vitality:
        parseCurationHabitTimestamp(repo.pushedAt) === null
          ? null
          : scoreRepoVitality({ ...repo, licenseSpdx: repo.license }, { locale: "en", now }).score,
    };
  });
}

export interface SinceLastVisitHostProps {
  locale: SupportedLocale;
  mode: AsterismState["config"]["mode"];
  onOpenRepo: (fullName: string) => void;
  onClose: () => void;
}

/** Connects the recap to the saved library. */
export function SinceLastVisitHost({ locale, mode, onOpenRepo, onClose }: SinceLastVisitHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const [openedAt] = useState(() => Date.now());
  const repos = useMemo(() => buildLastVisitRepos(source, openedAt), [source, openedAt]);
  const scope = mode === "demo" ? "demo" : `live-${source?.config.me.trim() ?? ""}`;

  return (
    <SinceLastVisitModal
      // Another library has its own last visit, which is read when the dialog mounts.
      key={scope}
      open
      locale={locale}
      repos={repos}
      referenceDate={openedAt}
      scope={scope}
      onOpenRepo={onOpenRepo}
      onClose={onClose}
    />
  );
}
