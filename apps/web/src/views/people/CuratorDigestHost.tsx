import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import {
  buildCuratorDigest,
  type DigestReleaseInput,
  type DigestRepoInput,
  type ReleaseRadarItem,
  type SupportedLocale,
} from "@asterism/core";
import {
  CuratorDigestStudioModal,
  type DigestIssueRequest,
} from "../../components/CuratorDigestStudioModal";
import { getLibrarySource, subscribeLibrarySource } from "../../store/librarySource";
import { buildUnifiedStarLibrary, repoKey, type UnifiedStarItem } from "../../store/starCollections";
import { latestActivityDate } from "./tasteProfile";

const DAY_MS = 86_400_000;

/**
 * The repositories the reader starred or kept inside the window. A push alone is no curation:
 * without this step every active repository of an old library would enter each weekly issue.
 */
export function digestRepos(
  library: readonly UnifiedStarItem[],
  windowDays: number,
  now: number,
): DigestRepoInput[] {
  const since = now - windowDays * DAY_MS;
  return library.flatMap((item) => {
    const curatedAt = Math.max(
      ...[item.starredAt, item.keptAt].map((iso) => {
        const time = Date.parse(iso ?? "");
        return time >= since && time <= now ? time : Number.NEGATIVE_INFINITY;
      }),
    );
    if (!Number.isFinite(curatedAt)) return [];
    return [
      {
        fullName: item.fullName,
        description: item.description,
        language: item.language,
        topics: item.topics,
        stars: item.stars,
        starredAt: new Date(curatedAt).toISOString(),
        pushedAt: item.pushedAt,
        archived: item.archived,
        curators: item.curators,
        personalNote: item.note,
      },
    ];
  });
}

/** What the last Release Radar check found for repositories that are still in the library. */
export function digestReleases(
  items: readonly ReleaseRadarItem[],
  library: readonly UnifiedStarItem[],
): DigestReleaseInput[] {
  const saved = new Set(library.map((item) => repoKey(item.fullName)));
  return items
    .filter((item) => !item.isPrerelease && saved.has(repoKey(item.fullName)))
    .map(({ fullName, tagName, name, publishedAt, excerpt, hasBreakingChanges }) => ({
      repoFullName: fullName,
      tagName,
      title: name.includes(tagName) ? name : `${tagName} ${name}`.trim(),
      publishedAt,
      // The radar keeps `code` and **bold** marks for its own typesetting.
      summary: excerpt.replace(/\*\*|`/g, ""),
      isBreaking: hasBreakingChanges,
    }));
}

interface CuratorDigestHostProps {
  locale: SupportedLocale;
  isDemo: boolean;
  /** The reader's own login, "" when unknown. Only published when they tick the box. */
  me: string;
  onClose: () => void;
}

/** Connects the digest studio to the library. Everything is computed locally. */
export function CuratorDigestHost({ locale, isDemo, me, onClose }: CuratorDigestHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  // One moment per opening, so a copy always equals the preview.
  const [openedAt] = useState(() => Date.now());
  // The demo snapshot does not age, so its issues end at its newest entry.
  const now = useMemo(
    () => (isDemo && source ? (latestActivityDate(source)?.getTime() ?? openedAt) : openedAt),
    [isDemo, source, openedAt],
  );
  const library = useMemo(() => (source ? buildUnifiedStarLibrary(source) : []), [source]);
  const releases = useMemo(
    () => digestReleases(source?.releaseRadar?.items ?? [], library),
    [source, library],
  );
  const build = useCallback(
    (request: DigestIssueRequest) =>
      buildCuratorDigest(
        { repos: digestRepos(library, request.windowDays, now), releases },
        { ...request, locale, now },
      ),
    [library, releases, locale, now],
  );
  return (
    <CuratorDigestStudioModal
      locale={locale}
      handle={me || undefined}
      onBuild={build}
      onClose={onClose}
    />
  );
}
