/** Pure data model of the star library: entries, lists, query chips and release filters. */
import {
  auditStarLibraryHealth,
  BUILTIN_SMART_LISTS,
  countSmartLists,
  evaluateSmartList,
  parseLibraryQuery,
  searchLibraryItems,
  smartListName,
  type Decision,
  type LibrarySearchItem,
  type ReleaseRadarItem,
  type Repo,
  type SavedLibraryView,
  type SmartListDefinition,
  type StarHealthSummary,
  type StarEvent,
  type SupportedLocale,
  type TriageBrief,
} from "@asterism/core";
import type { createTranslator, MessageKey } from "../../i18n";
import type { UnifiedStarItem } from "../../store/starCollections";
import type { useStarManager } from "../../store/useStarManager";
import type { LibraryViewSlice } from "../viewSlices";
import { sortLibrary, type LibrarySortKey } from "./sortStats";

export type Translate = ReturnType<typeof createTranslator>;

export type LibrarySlice = LibraryViewSlice & {
  /** Named searches of the rail; a slice without them shows none. */
  savedViews?: SavedLibraryView[];
};

type StarManager = ReturnType<typeof useStarManager>;

/** The part of `useStarManager` this view calls. Without the optional actions, saved views are read-only and bookmarks have no import of their own. */
export type StarManagerActions = Pick<
  StarManager,
  | "createStarCollection"
  | "renameStarCollection"
  | "deleteStarCollection"
  | "toggleRepoCollection"
  | "bulkAssignStarCollection"
  | "setRepoUsageStatus"
  | "autoTagReposInstant"
  | "autoTagReposWithAi"
  | "cancelAutoTag"
  | "autoTagProgress"
  | "scanStarReleases"
  | "scanningReleases"
  | "previewExternalStars"
  | "importExternalStars"
  | "setCurationRules"
  | "applyCuration"
  | "undoCuration"
> &
  Partial<
    Pick<
      StarManager,
      | "importBookmarks"
      | "createSavedLibraryView"
      | "updateSavedLibraryView"
      | "deleteSavedLibraryView"
    >
  >;

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

/** One searchable library row. Search indexes entries by identity, so never mutate one. */
export interface LibraryEntry extends LibrarySearchItem {
  star: UnifiedStarItem;
}

export interface SkippedEntry extends LibrarySearchItem {
  decision: Decision;
}

interface SummarySources {
  summaries: Record<string, string>;
  briefs: Record<string, TriageBrief>;
  /** Adds what the star list does not carry: the license. */
  repos?: Record<string, Repo | undefined>;
}

export function toLibraryEntries(
  items: readonly UnifiedStarItem[],
  { summaries, briefs, repos }: SummarySources,
): LibraryEntry[] {
  return items.map((star) => ({
    star,
    fullName: star.fullName,
    description: star.description,
    language: star.language,
    stars: star.stars ?? undefined,
    topics: star.topics,
    pushedAt: star.pushedAt,
    archived: star.archived,
    license: repos?.[star.fullName]?.license,
    note: star.note,
    tags: star.tags,
    lists: star.collections.map((collection) => collection.name),
    curators: star.curators,
    summary: summaries[star.fullName],
    brief: briefs[star.fullName],
    status: star.usageStatus,
    kept: star.fromAsterismKeep,
    starred: star.fromGithubStar,
  }));
}

export function toSkippedEntries(
  decisions: readonly Decision[],
  repos: Record<string, Repo | undefined>,
  { summaries, briefs }: SummarySources,
): SkippedEntry[] {
  return decisions.map((decision) => {
    const repo = repos[decision.repo];
    return {
      decision,
      fullName: decision.repo,
      description: repo?.description,
      language: repo?.language,
      stars: repo?.stars,
      topics: repo?.topics,
      pushedAt: repo?.pushedAt,
      archived: repo?.archived,
      license: repo?.license,
      note: decision.note,
      tags: decision.tags,
      summary: summaries[decision.repo],
      brief: briefs[decision.repo],
    };
  });
}

export interface LibraryTagCount {
  tag: string;
  count: number;
}

/** Tag occurrences, each tag counted once per repository, most used first. */
export function collectTagCounts(
  tagLists: ReadonlyArray<readonly string[] | undefined>,
): LibraryTagCount[] {
  const counts = new Map<string, number>();
  for (const list of tagLists) {
    for (const tag of new Set((list ?? []).map((raw) => raw.trim()))) {
      if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts, ([tag, count]) => ({ tag, count })).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
  );
}

export interface LibraryStarSource {
  login: string;
  starredAt: string;
}

/** Everyone who starred each repository, once per login, newest star first. */
export function aggregateStarredBy(
  events: readonly StarEvent[],
): Record<string, LibraryStarSource[]> {
  const byRepo = new Map<string, Map<string, LibraryStarSource>>();
  for (const { repo, login, starredAt } of events) {
    if (!repo || !login) continue;
    let sources = byRepo.get(repo);
    if (!sources) byRepo.set(repo, (sources = new Map()));
    const known = sources.get(login);
    if (!known || starredAt > known.starredAt) sources.set(login, { login, starredAt });
  }
  return Object.fromEntries(
    Array.from(byRepo, ([repo, sources]) => [
      repo,
      Array.from(sources.values()).sort(
        (a, b) => b.starredAt.localeCompare(a.starredAt) || a.login.localeCompare(b.login),
      ),
    ]),
  );
}

/** Health of the whole library. Repositories without synced metadata only count as unorganized. */
export function auditLibrary(
  entries: readonly LibraryEntry[],
  repos: Record<string, Repo>,
  now: Date = new Date(),
): StarHealthSummary {
  return auditStarLibraryHealth(
    entries.map(({ fullName, star }) => ({
      repo: repos[fullName] ?? {
        fullName,
        description: star.description,
        language: star.language,
        stars: star.stars ?? 0,
        topics: star.topics,
        createdAt: "",
        pushedAt: star.pushedAt,
        archived: star.archived,
        htmlUrl: star.htmlUrl,
      },
      tags: star.tags,
      collectionIds: star.collections.map((collection) => collection.id),
    })),
    { now: now.getTime() },
  );
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/**
 * `smart` is a list of the rail, `collection` one filled by hand. `rules` is a Smart Collection: its
 * entries are picked by `matchSmartCollections`, and here it lets every entry through.
 */
export type LibraryScope = { kind: "smart" | "collection" | "rules"; id: string };

export const ALL_SCOPE: LibraryScope = { kind: "smart", id: "all" };

/** A smart list of the rail. `keptWithinDays` is the one condition core rules cannot express. */
interface RailList extends SmartListDefinition {
  nameKey?: MessageKey;
  keptWithinDays?: number;
}

function builtin(id: string): RailList {
  const list = BUILTIN_SMART_LISTS.find((candidate) => candidate.id === id);
  if (!list) throw new Error(`Unknown smart list: ${id}`);
  return list;
}

function viewList(
  id: string,
  nameKey: MessageKey,
  rule: SmartListDefinition["rule"],
  keptWithinDays?: number,
): RailList {
  return { id, name: id, nameKey, rule, keptWithinDays };
}

const WORKFLOW_LISTS: readonly RailList[] = [
  viewList("inbox", "library.list.inbox", { usageStatus: ["inbox"] }),
  builtin("want-to-try"),
  builtin("using-stack"),
  viewList("reference", "library.list.reference", { usageStatus: ["reference"] }),
];

const TIDY_LISTS: readonly RailList[] = [
  viewList("recently-kept", "library.list.recentlyKept", { source: "asterism-kept" }, 30),
  // Every other built-in list, so one added to core shows up here as well.
  ...BUILTIN_SMART_LISTS.filter((list) => !WORKFLOW_LISTS.includes(list)),
  viewList("stale", "library.list.stale", { isArchived: false, staleOverDays: 365 }),
  viewList("archived", "library.list.archived", { isArchived: true }),
];

export const RAIL_GROUPS: ReadonlyArray<{ titleKey: MessageKey | null; lists: readonly RailList[] }> = [
  { titleKey: null, lists: [viewList("all", "library.list.all", {})] },
  { titleKey: "library.rail.workflow", lists: WORKFLOW_LISTS },
  { titleKey: "library.rail.tidy", lists: TIDY_LISTS },
];

const RAIL_LISTS = RAIL_GROUPS.flatMap((group) => group.lists);

export function railListName(list: RailList, tr: Translate, locale: SupportedLocale): string {
  return list.nameKey ? tr(list.nameKey) : smartListName(list, locale);
}

export function findRailList(id: string): RailList {
  return RAIL_LISTS.find((list) => list.id === id) ?? RAIL_LISTS[0];
}

function keptWithin(star: UnifiedStarItem, days: number, now: Date): boolean {
  return Date.parse(star.keptAt ?? "") >= now.getTime() - days * MS_PER_DAY;
}

export function countRailLists(
  items: readonly UnifiedStarItem[],
  now: Date = new Date(),
): Record<string, number> {
  const counts = countSmartLists(RAIL_LISTS, items, now);
  for (const list of RAIL_LISTS) {
    const days = list.keptWithinDays;
    if (days !== undefined) counts[list.id] = items.filter((i) => keptWithin(i, days, now)).length;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

export interface LibraryFilter {
  scope: LibraryScope;
  query: string;
  tag: string | null;
  sort: LibrarySortKey;
}

export function entriesInScope(
  entries: readonly LibraryEntry[],
  scope: LibraryScope,
  now: Date = new Date(),
): readonly LibraryEntry[] {
  if (scope.kind === "collection") {
    return entries.filter((entry) => entry.star.collections.some((c) => c.id === scope.id));
  }
  if (scope.kind === "rules") return entries;
  const list = findRailList(scope.id);
  const days = list.keptWithinDays;
  const matching = new Set(
    evaluateSmartList(
      list,
      entries.map((entry) => entry.star),
      now,
    ),
  );
  return entries.filter(
    (entry) => matching.has(entry.star) && (days === undefined || keptWithin(entry.star, days, now)),
  );
}

function latestDate({ starredAt, keptAt }: UnifiedStarItem): string {
  return Date.parse(keptAt ?? "") > (Date.parse(starredAt ?? "") || 0)
    ? (keptAt ?? "")
    : (starredAt ?? "");
}

/** The entries that carry the tag, or all of them without one. */
export function withTag(
  entries: readonly LibraryEntry[],
  tag: string | null,
): readonly LibraryEntry[] {
  return tag ? entries.filter((entry) => entry.star.tags.includes(tag)) : entries;
}

/**
 * Entries of a list that match the search and the tag. Free-text results are ranked by
 * relevance unless the user picked a sort order other than the default.
 */
export function filterLibrary(
  entries: readonly LibraryEntry[],
  { scope, query, tag, sort }: LibraryFilter,
  repos: Record<string, Repo>,
  now: Date = new Date(),
): LibraryEntry[] {
  return searchEntries(withTag(entriesInScope(entries, scope, now), tag), { query, sort }, repos, now);
}

/** The last step of `filterLibrary`, and the only one that typing repeats. */
export function searchEntries(
  entries: readonly LibraryEntry[],
  { query, sort }: Pick<LibraryFilter, "query" | "sort">,
  repos: Record<string, Repo>,
  now: Date = new Date(),
): LibraryEntry[] {
  const found = searchLibraryItems(entries, query, { now }).map((result) => result.item);
  // The library arrives newest first and the search keeps that order for equal scores.
  if (sort === "recent") return found;
  const byName = new Map(found.map((entry) => [entry.fullName, entry]));
  return sortLibrary(
    found.map(({ fullName, star }) => ({
      repo: fullName,
      decision: "keep",
      decidedAt: latestDate(star),
    })),
    repos,
    sort,
  ).flatMap(({ repo }) => byName.get(repo) ?? []);
}

// ---------------------------------------------------------------------------
// Query chips
// ---------------------------------------------------------------------------

/** The token boundaries of `parseLibraryQuery`, without its capture groups. */
const QUERY_TOKEN =
  /[-\uff0d]?(?:["\u201c\uff02][^"\u201d\uff02]*(?:["\u201d\uff02]|$)|(?:[^\s:\uff1a"\u201c\uff02]+[:\uff1a]|[#\uff03@\uff20])["\u201c\uff02][^"\u201d\uff02]*(?:["\u201d\uff02]|$)|\S+)/g;

export interface QueryChip {
  /** The filter as typed. */
  label: string;
  /** The query without this filter. */
  rest: string;
}

/** The structured filters of a query, in typing order. Plain words have no chip. */
export function queryChips(query: string): QueryChip[] {
  return Array.from(query.matchAll(QUERY_TOKEN))
    .filter(([token]) => parseLibraryQuery(token).filters.length > 0)
    .map(({ 0: label, index }) => ({
      label,
      rest: [query.slice(0, index).trim(), query.slice(index + label.length).trim()]
        .filter(Boolean)
        .join(" "),
    }));
}

export function appendToQuery(query: string, snippet: string): string {
  const current = query.trim();
  return current ? `${current} ${snippet}` : snippet;
}

// ---------------------------------------------------------------------------
// Release radar
// ---------------------------------------------------------------------------

export type ReleaseFilter = "all" | "major" | "recent";

export const RELEASE_FILTERS: readonly ReleaseFilter[] = ["all", "major", "recent"];

export const RECENT_RELEASE_DAYS = 14;

export type ReleaseTier = "breaking" | ReleaseRadarItem["impact"];

const TIER_ORDER: readonly ReleaseTier[] = [
  "breaking",
  "major",
  "minor",
  "patch",
  "initial",
  "prerelease",
];

/** The most important thing to say about a release. */
export function releaseTier(item: ReleaseRadarItem): ReleaseTier {
  if (item.hasBreakingChanges) return "breaking";
  return item.isMajorVersion ? "major" : item.impact;
}

/** Newest day first; releases of the same day are ordered by impact. */
export function filterReleases(
  items: readonly ReleaseRadarItem[],
  filter: ReleaseFilter,
  now: Date = new Date(),
): ReleaseRadarItem[] {
  const since = now.getTime() - RECENT_RELEASE_DAYS * MS_PER_DAY;
  const rank = (item: ReleaseRadarItem) => TIER_ORDER.indexOf(releaseTier(item));
  return items
    .filter((item) => {
      if (filter === "recent") return Date.parse(item.publishedAt) >= since;
      return filter === "all" || rank(item) <= TIER_ORDER.indexOf("major");
    })
    .sort(
      (a, b) =>
        b.publishedAt.slice(0, 10).localeCompare(a.publishedAt.slice(0, 10)) ||
        rank(a) - rank(b) ||
        b.publishedAt.localeCompare(a.publishedAt),
    );
}

// ---------------------------------------------------------------------------
// Freshness
// ---------------------------------------------------------------------------

/** Same rule as the `is:stale` search filter: archived repositories are not also stale. */
export function isStale(
  repo: { archived: boolean; pushedAt: string },
  now: Date = new Date(),
): boolean {
  return !repo.archived && Date.parse(repo.pushedAt) <= now.getTime() - 365 * MS_PER_DAY;
}
