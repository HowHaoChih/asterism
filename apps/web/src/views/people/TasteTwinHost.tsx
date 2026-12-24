import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  compareTasteTwin,
  normalizeLocale,
  type SupportedLocale,
  type TasteTwinCurator,
  type TasteTwinRepoInput,
} from "@asterism/core";
import { TasteTwinModal } from "../../components/TasteTwinModal";
import { useReadingQueue } from "../../hooks/useReadingQueue";
import { translateError } from "../../i18n/coreErrors";
import { addReadingQueueItems } from "../../lib/readingQueue";
import {
  getLibrarySource,
  subscribeLibrarySource,
  type LibrarySource,
} from "../../store/librarySource";
import { getPublicStarsReader, subscribePublicStarsReader } from "../../store/publicStars";
import { buildUnifiedStarLibrary, repoKey } from "../../store/starCollections";

/** The library without its notes and tags: a comparison must not even hold them. */
export function tasteTwinLibrary(source: LibrarySource): TasteTwinRepoInput[] {
  return buildUnifiedStarLibrary(source).map((item) => ({
    fullName: item.fullName,
    description: item.description,
    language: item.language,
    topics: item.topics,
    stars: item.stars,
    archived: item.archived,
    localOnly: !item.fromGithubStar,
  }));
}

/** Everybody but the reader whose stars are synced, most stars first. */
export function tasteTwinCurators(source: LibrarySource): TasteTwinCurator[] {
  const me = source.config.me.trim().toLowerCase();
  const people = new Map<string, { login: string; repos: Map<string, string> }>();
  for (const { login, repo } of source.events) {
    const key = login.trim().toLowerCase();
    if (!key || key === me) continue;
    let person = people.get(key);
    if (!person) people.set(key, (person = { login: login.trim(), repos: new Map() }));
    if (!person.repos.has(repoKey(repo))) person.repos.set(repoKey(repo), repo);
  }
  return [...people.values()]
    .map(({ login, repos }) => ({ login, repos: [...repos.values()] }))
    .sort((a, b) => b.repos.length - a.repos.length || a.login.localeCompare(b.login));
}

interface TasteTwinHostProps {
  locale: SupportedLocale;
  /** The reader's own login, "" when unknown. */
  me: string;
  /** People who are followed already or were removed. */
  excludedLogins: readonly string[];
  excludeCuratedLists: boolean;
  onFollow: (login: string, note: string) => boolean;
  onOpenSettings?: () => void;
  onClose: () => void;
}

/** Connects Taste Twin to the library, the synced curators and the GitHub connection. */
export function TasteTwinHost({
  locale,
  me,
  excludedLogins,
  excludeCuratedLists,
  onFollow,
  onOpenSettings,
  onClose,
}: TasteTwinHostProps) {
  const source = useSyncExternalStore(subscribeLibrarySource, getLibrarySource);
  const fetchStars = useSyncExternalStore(subscribePublicStarsReader, getPublicStarsReader);
  const mine = useMemo(() => (source ? tasteTwinLibrary(source) : []), [source]);
  const curators = useMemo(() => (source ? tasteTwinCurators(source) : []), [source]);
  const people = useMemo(
    () => curators.map(({ login, repos }) => ({ login, count: repos.length })),
    [curators],
  );
  const { items, update } = useReadingQueue();
  const queued = useMemo(() => new Set(items.map((item) => repoKey(item.fullName))), [items]);

  const getKnownStars = useCallback(
    (login: string): TasteTwinRepoInput[] => {
      const repos = source?.repos ?? {};
      return (curators.find((person) => person.login === login)?.repos ?? []).map((fullName) =>
        Object.hasOwn(repos, fullName) ? { ...repos[fullName], fullName } : { fullName },
      );
    },
    [curators, source],
  );

  return (
    <TasteTwinModal
      locale={locale}
      myLogin={me || undefined}
      libraryCount={mine.length}
      people={people}
      getKnownStars={getKnownStars}
      fetchStars={fetchStars ?? undefined}
      describeError={(error) => translateError(normalizeLocale(locale, "en"), error)}
      onCompare={(theirs, twinLogin) =>
        compareTasteTwin(
          { mine, theirs },
          {
            twinLogin: twinLogin ?? undefined,
            myLogin: me,
            excludedLogins,
            curators,
            excludeCuratedLists,
          },
        )
      }
      onFollow={(login) => onFollow(login, "Taste Twin")}
      isQueued={(fullName) => queued.has(repoKey(fullName))}
      onQueue={(fullName) => {
        const { added, existing } = addReadingQueueItems(items, [fullName]);
        if (added > 0) update((queue) => addReadingQueueItems(queue, [fullName]).items);
        return added + existing > 0;
      }}
      onOpenSettings={onOpenSettings}
      onClose={onClose}
    />
  );
}
