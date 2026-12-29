/**
 * Pure state transitions behind the Star Manager store actions: collections, usage stage,
 * auto-tagging, Release Radar and private gist sync. No I/O and no React; the hook in
 * `useStarManager.ts` wires them to the network.
 */
import {
  buildGistSyncPayload,
  buildStarImportPreview,
  DEFAULT_REPO_USAGE_STATUS,
  isRepoUsageStatus,
  isSkipReasonCode,
  mergeGistSyncPayload,
  normalizeCurationRules,
  normalizeSavedViews,
  parseStarImport,
  type AsterismState,
  type CurationRule,
  type Decision,
  type DecisionAnnotation,
  type GistSyncDiff,
  type GistSyncPayload,
  type ReleaseRadarItem,
  type ReleaseRadarRepo,
  type ReleaseRadarResult,
  type ReleaseRadarSeen,
  type Repo,
  type RepoUsageStatus,
  type SavedLibraryView,
  type StarCollection,
  type StarImportPreview,
  type StarImportResult,
  type Tastemaker,
  type TastePreference,
} from "@asterism/core";
import {
  bulkAssignCollection,
  buildUnifiedStarLibrary,
  cleanName,
  cleanRepoNames,
  createCollection,
  REPO_FULL_NAME_RE,
  repoKey,
  setRepoUsageStatus as setUsageStatusInMap,
} from "./starCollections";
import { isDemoSession } from "./demoCleanup";
import {
  decisionChangedAt,
  getGistSyncMeta,
  isLastSeen,
  laterThan,
  recordRemovedMembers,
  rememberGistContent,
  rowVersion,
  settleReturned,
  tagKey,
  wasSeen,
  withGistSyncMeta,
  type GistSyncMeta,
} from "./gistSyncMeta";
import { replaceStarHistory } from "./starHistory";
import {
  activationClearsDemo,
  clearDemoDataForLive,
  clearDemoDataIfSeeded,
  isValidGithubLogin,
} from "./stateTransitions";

// ---------------------------------------------------------------------------
// Collections and usage stage
// ---------------------------------------------------------------------------

/**
 * Runs a collection transition, stamps the collections it touched and records the repositories
 * it took out, so sync knows which device changed them last. Returns the same state when nothing changed.
 */
export function updateStarCollections(
  state: AsterismState,
  transition: (collections: StarCollection[]) => StarCollection[],
  now: string,
): AsterismState {
  const before = state.starCollections ?? [];
  const after = transition(before);
  if (after === before) return state;
  const known = new Map(before.map((c) => [c.id, c]));
  const starCollections = after.map((c) => {
    const old = known.get(c.id);
    if (c === old) return c;
    // Never earlier than the last change, which a device with a fast clock may have made.
    const changedAt = old?.updatedAt ?? old?.createdAt ?? "";
    return { ...c, updatedAt: Date.parse(changedAt) > Date.parse(now) ? changedAt : now };
  });
  return settleReturned(recordRemovedMembers({ ...state, starCollections }, before, now), now);
}

/** `null` clears the status back to the default. */
export function applyRepoUsageStatus(
  state: AsterismState,
  repo: string,
  status: RepoUsageStatus | null,
  now: string,
): AsterismState {
  const before = state.repoUsageStatus ?? {};
  const after = setUsageStatusInMap(before, repo, status);
  if (after === before) return state;
  return {
    ...state,
    repoUsageStatus: after,
    repoUsageStatusUpdatedAt: { ...state.repoUsageStatusUpdatedAt, [repoKey(repo)]: now },
  };
}

// ---------------------------------------------------------------------------
// Auto-tagging
// ---------------------------------------------------------------------------

function hasTags(tags: readonly string[] | undefined): boolean {
  return (tags ?? []).some((tag) => tag.trim());
}

/** Every tag in use, most used first. */
export function collectTagVocabulary(state: AsterismState): string[] {
  const counts = new Map<string, number>();
  const rows = [...Object.values(state.decisions), ...Object.values(state.decisionAnnotations ?? {})];
  for (const { tags } of rows) {
    for (const tag of new Set((tags ?? []).map((value) => value.trim()))) {
      if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);
}

/**
 * Repositories to tag: the requested ones, or every untagged repository of the unified
 * library. Repositories without synced metadata carry no signal and are left out.
 */
export function selectAutoTagRepos(state: AsterismState, repoKeys?: readonly string[]): Repo[] {
  const wanted = repoKeys
    ? new Set(repoKeys.map(repoKey))
    : new Set(
        buildUnifiedStarLibrary(state)
          .filter((item) => !hasTags(item.tags))
          .map((item) => repoKey(item.fullName)),
      );
  return Object.values(state.repos).filter((repo) => wanted.has(repoKey(repo.fullName)));
}

/** Union that keeps the user's own spelling and order; null when nothing is new. */
export function addTags(current: readonly string[] | undefined, incoming: readonly string[]): string[] | null {
  const known = new Set((current ?? []).map((tag) => tag.trim().toLowerCase()));
  const added: string[] = [];
  for (const raw of incoming) {
    const tag = raw.trim();
    if (!tag || known.has(tag.toLowerCase())) continue;
    known.add(tag.toLowerCase());
    added.push(tag);
  }
  return added.length > 0 ? [...(current ?? []), ...added] : null;
}

export interface AutoTagApplyResult {
  state: AsterismState;
  /** Repositories that received at least one new tag. */
  taggedRepos: number;
  /** New tags over all repositories. */
  addedTags: number;
}

/** Adds tags to the decision, or to the annotation of an undecided repo. Never removes any. */
export function applyAutoTags(
  state: AsterismState,
  tagsByRepo: Record<string, string[]>,
  now: string = new Date().toISOString(),
): AutoTagApplyResult {
  const decisions = { ...state.decisions };
  const annotations = { ...state.decisionAnnotations };
  const decisionKeys = new Map(Object.keys(decisions).map((key) => [repoKey(key), key]));
  const annotationKeys = new Map(Object.keys(annotations).map((key) => [repoKey(key), key]));
  let taggedRepos = 0;
  let addedTags = 0;
  for (const [repo, incoming] of Object.entries(tagsByRepo)) {
    const decided = decisionKeys.get(repoKey(repo));
    const target: Record<string, Decision | DecisionAnnotation> = decided ? decisions : annotations;
    const key = decided ?? annotationKeys.get(repoKey(repo)) ?? repo;
    const current = target[key]?.tags;
    const tags = addTags(current, incoming);
    if (!tags) continue;
    target[key] = { ...target[key], tags };
    taggedRepos++;
    addedTags += tags.length - (current?.length ?? 0);
  }
  if (taggedRepos === 0) return { state, taggedRepos, addedTags };
  const next = {
    ...state,
    decisions,
    ...(Object.keys(annotations).length > 0 ? { decisionAnnotations: annotations } : {}),
  };
  return {
    state: settleReturned(next, now),
    taggedRepos,
    addedTags,
  };
}

// ---------------------------------------------------------------------------
// Import from other tools
// ---------------------------------------------------------------------------

export interface StarImportPlan {
  result: StarImportResult;
  preview: StarImportPreview;
}

export interface StarImportStats {
  /** Repositories saved to the library by this import. */
  addedRepos: number;
  /** Known repositories that received a tag or a note. */
  updatedRepos: number;
  newCollections: number;
  /** New tags over all repositories. */
  addedTags: number;
  /** Source rows without a usable GitHub repository. */
  skippedRows: number;
}

/**
 * Lowercased names an import must not save again: the user's stars and every decided repo,
 * so a skipped one stays skipped. The stars of the demo account are not the user's.
 */
function knownRepoKeys(state: AsterismState): Set<string> {
  const me = isDemoSession(state) ? "" : repoKey(state.config.me);
  const keys = new Set(Object.values(state.decisions).map((decision) => repoKey(decision.repo)));
  for (const { login, repo } of state.events) if (me && repoKey(login) === me) keys.add(repoKey(repo));
  return keys;
}

export function planStarImport(state: AsterismState, raw: string): StarImportPlan {
  const result = parseStarImport(raw);
  const names = new Set((state.starCollections ?? []).map((collection) => cleanName(collection.name)));
  return { result, preview: buildStarImportPreview(result, knownRepoKeys(state), names) };
}

/**
 * Merges a parsed import. New repositories are saved as kept, because that is the only local
 * way into the library; no star event is invented. Existing notes, tags, lists and decisions
 * are never replaced. Unknown metadata stays absent until the next sync fetches it.
 *
 * `collectionIds` pairs with `result.collections` and keeps the transition repeatable.
 */
export function applyStarImport(
  state: AsterismState,
  result: StarImportResult,
  now: string,
  collectionIds: readonly string[],
): { state: AsterismState; stats: StarImportStats } {
  const known = knownRepoKeys(state);
  const decisions = { ...state.decisions };
  const annotations = { ...state.decisionAnnotations };
  const spelling = new Map(Object.keys(state.repos).map((name) => [repoKey(name), name]));
  const decisionKeys = new Map(Object.keys(decisions).map((key) => [repoKey(key), key]));
  const annotationKeys = new Map(Object.keys(annotations).map((key) => [repoKey(key), key]));
  const stats: StarImportStats = {
    addedRepos: 0,
    updatedRepos: 0,
    newCollections: 0,
    addedTags: 0,
    skippedRows: result.skippedCount,
  };

  const members = new Map<string, string[]>();
  for (const entry of result.entries) {
    const key = repoKey(entry.fullName);
    const name = spelling.get(key) ?? entry.fullName;
    for (const collection of entry.collections) {
      const list = members.get(collection);
      if (list) list.push(name);
      else members.set(collection, [name]);
    }

    const decided = decisionKeys.get(key);
    const annotated = annotationKeys.get(key);
    const own: DecisionAnnotation | undefined = decided
      ? decisions[decided]
      : annotated
        ? annotations[annotated]
        : undefined;
    const tags = addTags(own?.tags, entry.tags);
    const note = own?.note?.trim() ? undefined : entry.note || undefined;
    stats.addedTags += tags ? tags.length - (own?.tags?.length ?? 0) : 0;
    const patch = { ...(tags ? { tags } : {}), ...(note ? { note } : {}) };

    if (!known.has(key)) {
      // A note or tags left over from an undone decision move back onto the new one.
      decisions[name] = { ...own, ...patch, repo: name, decision: "keep", decidedAt: now };
      if (annotated) delete annotations[annotated];
      stats.addedRepos++;
    } else if (tags || note) {
      if (decided) decisions[decided] = { ...decisions[decided], ...patch };
      else annotations[annotated ?? name] = { ...own, ...patch };
      stats.updatedRepos++;
    }
  }

  const next = updateStarCollections(
    {
      ...state,
      decisions,
      ...(Object.keys(annotations).length > 0 || state.decisionAnnotations
        ? { decisionAnnotations: annotations }
        : {}),
    },
    (before) =>
      result.collections.reduce((list, name, index) => {
        const repos = members.get(name) ?? [];
        const existing = list.find(
          (c) => cleanName(c.name).toLowerCase() === cleanName(name).toLowerCase(),
        );
        if (existing) return bulkAssignCollection(list, existing.id, repos);
        return createCollection(list, {
          name,
          id: collectionIds[index],
          createdAt: now,
          repoFullNames: repos,
        });
      }, before),
    now,
  );
  stats.newCollections = (next.starCollections?.length ?? 0) - (state.starCollections?.length ?? 0);
  return { state: settleReturned(next, now), stats };
}

/**
 * Stored repos plus blank rows for kept repos nobody fetched yet (imported or pulled from a
 * gist). Only for the sync request, which fills them in; blank rows are never stored.
 */
export function reposToHydrate(state: AsterismState): Record<string, Repo> {
  const known = new Set(Object.keys(state.repos).map(repoKey));
  const missing: Record<string, Repo> = {};
  for (const { repo, decision } of Object.values(state.decisions)) {
    if (decision !== "keep" || known.has(repoKey(repo)) || !REPO_FULL_NAME_RE.test(repo)) continue;
    known.add(repoKey(repo));
    missing[repo] = {
      fullName: repo,
      description: "",
      language: "",
      stars: 0,
      topics: [],
      createdAt: "",
      pushedAt: "",
      archived: false,
      htmlUrl: `https://github.com/${repo}`,
    };
  }
  return { ...missing, ...state.repos };
}

// ---------------------------------------------------------------------------
// Release Radar
// ---------------------------------------------------------------------------

export const RELEASE_RADAR_WINDOW_DAYS = 90;
/** Repositories per scan. Anonymous REST allows 60 requests an hour, so it checks fewer. */
export const RELEASE_SCAN_LIMIT = { authenticated: 1000, anonymous: 30 } as const;

/** Library repositories, never checked first, then the ones checked longest ago. */
export function planReleaseScan(state: AsterismState, limit: number): ReleaseRadarRepo[] {
  const seen = state.releaseRadar?.seen ?? {};
  return buildUnifiedStarLibrary(state)
    .map((item) => ({ fullName: item.fullName, last: seen[repoKey(item.fullName)] }))
    .sort((a, b) => (Date.parse(a.last?.checkedAt ?? "") || 0) - (Date.parse(b.last?.checkedAt ?? "") || 0))
    .slice(0, limit)
    .map(({ fullName, last }) => ({
      fullName,
      lastSeenTag: last?.lastSeenTag,
      previousTag: last?.previousTag,
      releases: last?.releases,
    }));
}

/**
 * Merges a scan into the stored radar. Repositories the scan did not reach keep what is
 * known about them; those that left the library or the time window are dropped.
 */
export function applyReleaseScan(
  state: AsterismState,
  result: ReleaseRadarResult,
  now: string,
): AsterismState {
  const failed = result.errors.map((error) => error.fullName);
  const answered = [...Object.keys(result.seen), ...result.noRelease];
  if (answered.length === 0 && failed.length === 0) return state;

  const library = new Set(buildUnifiedStarLibrary(state).map((item) => repoKey(item.fullName)));
  const previous = state.releaseRadar;
  const seen: Record<string, ReleaseRadarSeen> = {};
  for (const [key, entry] of Object.entries(previous?.seen ?? {})) {
    if (library.has(key)) seen[key] = entry;
  }
  for (const [name, entry] of Object.entries(result.seen)) {
    seen[repoKey(name)] = { ...entry, checkedAt: now, fullName: name };
  }
  // Failures count as checked: a deleted repo must not stay at the front of the queue.
  for (const name of [...result.noRelease, ...failed]) {
    const key = repoKey(name);
    seen[key] = { ...(seen[key] ?? { lastSeenTag: null, previousTag: null }), checkedAt: now, fullName: name };
  }

  const replaced = new Set(answered.map(repoKey));
  const cutoff = Date.parse(now) - RELEASE_RADAR_WINDOW_DAYS * 86_400_000;
  const items = [
    ...result.items,
    ...(previous?.items ?? []).filter((item) => !replaced.has(repoKey(item.fullName))),
  ]
    .filter((item) => library.has(repoKey(item.fullName)) && Date.parse(item.publishedAt) >= cutoff)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  return {
    ...state,
    releaseRadar: {
      items,
      seen,
      lastCheckedAt: answered.length > 0 ? now : previous?.lastCheckedAt,
    },
  };
}

/** New releases worth interrupting the user for. */
export function selectNotableReleases(items: readonly ReleaseRadarItem[]): ReleaseRadarItem[] {
  return items.filter(
    (item) =>
      item.isNewSinceLastCheck &&
      (item.impact === "major" || item.isMajorVersion || item.hasBreakingChanges),
  );
}

// ---------------------------------------------------------------------------
// Private gist sync
// ---------------------------------------------------------------------------

/** For local rows without a change time: any dated copy on the other device is newer. */
const UNKNOWN_TIME = new Date(0).toISOString();

/** The curated part of the state as a sync payload. Demo rows never leave the device. */
export function buildLocalGistPayload(rawState: AsterismState, now: string): GistSyncPayload {
  const state = settleReturned(clearDemoDataIfSeeded(rawState));
  const status = state.repoUsageStatus ?? {};
  const statusTimes = state.repoUsageStatusUpdatedAt ?? {};
  const meta = getGistSyncMeta(state);
  const { removedCollections, removedSavedViews, removedTastemakers } = meta;
  const removedAt = new Map(removedTastemakers?.map((t) => [t.login.toLowerCase(), t.removedAt]));
  return buildGistSyncPayload(
    {
      config: {
        ...state.config,
        // A removal takes the person off the list at once, so anyone listed was added after it.
        tastemakers: state.config.tastemakers.map((tm) => {
          const at = removedAt.get(tm.login.toLowerCase());
          return at ? { ...tm, addedAt: laterThan(at, at) } : tm;
        }),
      },
      decisions: Object.fromEntries(
        Object.entries(state.decisions).map(([key, d]) => [
          key,
          { ...d, decidedAt: decisionChangedAt(meta, d) },
        ]),
      ),
      decisionAnnotations: state.decisionAnnotations,
      tasteMemory: state.tasteMemory,
      collections: (state.starCollections ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        repos: c.repoFullNames,
        updatedAt: c.updatedAt ?? c.createdAt,
      })),
      // A cleared status is sent as the default, otherwise the other device would restore it.
      usageStatus: Array.from(
        new Set([...Object.keys(status), ...Object.keys(statusTimes)]),
        (repo) => ({
          repo,
          status: status[repo] ?? DEFAULT_REPO_USAGE_STATUS,
          updatedAt: statusTimes[repo] ?? UNKNOWN_TIME,
        }),
      ),
      savedViews: state.savedViews,
      starHistory: state.starHistory,
      removedCollections,
      removedSavedViews,
      removedTastemakers,
      decisionRemovedAt: meta.decisionRemovedAt,
      tagRemovedAt: meta.tagRemovedAt,
      collectionMemberRemovedAt: meta.collectionMemberRemovedAt,
      curationRules: state.curationRules,
    },
    { now },
  );
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
}

/** Rebuilds a downloaded payload from its valid rows only, with names in the local spelling. */
function cleanRemotePayload(local: GistSyncPayload, remote: GistSyncPayload): GistSyncPayload {
  const speller = (names: string[]) => {
    const known = new Map(names.map((name) => [name.toLowerCase(), name]));
    return (name: string) => known.get(name.toLowerCase()) ?? name;
  };
  const decisionName = speller(local.decisions.map((d) => d.repo));
  // An undone decision leaves its annotation under the name the decision had.
  const annotationName = speller(
    [...local.decisions, ...local.decisionAnnotations].map((row) => row.repo),
  );
  const loginName = speller(local.tastemakers.map((t) => t.login));

  const byRepo = (value: unknown, spell: (name: string) => string) =>
    Object.fromEntries(
      asRecords(value)
        .filter((row) => typeof row.repo === "string" && REPO_FULL_NAME_RE.test(row.repo.trim()))
        .map((row) => [spell((row.repo as string).trim()), row]),
    );
  const memory = asRecords([remote.tasteMemory])[0] ?? {};
  // Gists written before a field existed lack it, which must not read as "empty".
  const optional = <T>(rows: T[] | undefined) => (Array.isArray(rows) ? rows : undefined);
  return buildGistSyncPayload(
    {
      config: {
        tastemakers: asRecords(remote.tastemakers).map((row) => ({
          ...row,
          login: loginName(String(row.login ?? "").trim()),
        })),
        excludedTastemakers: Array.isArray(remote.excludedTastemakers)
          ? remote.excludedTastemakers
          : [],
      },
      decisions: byRepo(remote.decisions, decisionName),
      decisionAnnotations: byRepo(remote.decisionAnnotations, annotationName),
      tasteMemory: { ...memory, preferences: asRecords(memory.preferences) },
      collections: asRecords(remote.collections),
      usageStatus: asRecords(remote.usageStatus)
        .filter((row) => isRepoUsageStatus(row.status))
        .map((row) => ({ ...row, repo: repoKey(String(row.repo ?? "")) })),
      smartLists: asRecords(remote.smartLists),
      savedViews: optional(remote.savedViews),
      starHistory: Array.isArray(remote.starHistory)
        ? Object.fromEntries(asRecords(remote.starHistory).map((row) => [String(row.repo), row.points]))
        : undefined,
      removedTastemakers: asRecords(remote.removedTastemakers),
      removedCollections: optional(remote.removedCollections),
      removedSavedViews: optional(remote.removedSavedViews),
      decisionRemovedAt: optional(remote.decisionRemovedAt),
      tagRemovedAt: optional(remote.tagRemovedAt),
      collectionMemberRemovedAt: optional(remote.collectionMemberRemovedAt),
      curationRules: optional(remote.curationRules),
    },
    { now: remote.updatedAt },
  );
}

/**
 * Leaves out the remote rows this device has seen before. Merging them again would bring back
 * what was undone, untagged or removed from a list here since the last sync.
 */
function withoutSeenRows(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  meta: GistSyncMeta,
): GistSyncPayload {
  const news = <T>(mine: readonly T[], theirs: T[], version: (row: T) => [string, string]): T[] =>
    // A whole section gone at once looks like damaged storage; the gist is then the backup.
    mine.length === 0 && theirs.length > 1
      ? theirs
      : theirs.filter((row) => !wasSeen(meta, version(row)));
  return {
    ...remote,
    decisions: news(local.decisions, remote.decisions, rowVersion.decision),
    decisionAnnotations: news(
      local.decisionAnnotations,
      remote.decisionAnnotations,
      rowVersion.annotation,
    ),
    collections: news(local.collections, remote.collections, rowVersion.collection),
    tasteMemory: {
      ...remote.tasteMemory,
      preferences: news(
        local.tasteMemory.preferences,
        remote.tasteMemory.preferences,
        rowVersion.preference,
      ),
    },
    // An empty list of rules is stored as such when the user deletes the last one.
    ...(remote.curationRules && local.curationRules
      ? {
          curationRules: remote.curationRules.filter(
            (rule) => !wasSeen(meta, rowVersion.curationRule(rule)),
          ),
        }
      : {}),
  };
}

/**
 * Takes the tags the `other` side removed out of the annotations. They have no date, so the core
 * merge cannot tell a removed tag from a new one. One that is still the version last seen in the
 * gist has no new tags: only the other side changed since.
 */
function dropRemovedAnnotationTags(
  payload: GistSyncPayload,
  other: GistSyncPayload,
  meta: GistSyncMeta,
): GistSyncPayload {
  const removed = new Set(other.tagRemovedAt?.map((tomb) => tagKey(tomb.repo, tomb.tag)));
  if (removed.size === 0) return payload;
  const current = new Set(
    other.decisionAnnotations.flatMap((a) => a.tags.map((tag) => tagKey(a.repo, tag))),
  );
  return {
    ...payload,
    decisionAnnotations: payload.decisionAnnotations.map((a) => {
      if (!isLastSeen(meta, rowVersion.annotation(a))) return a;
      const isGone = (tag: string) =>
        removed.has(tagKey(a.repo, tag)) && !current.has(tagKey(a.repo, tag));
      return a.tags.some(isGone) ? { ...a, tags: a.tags.filter((tag) => !isGone(tag)) } : a;
    }),
  };
}

/**
 * Annotations and curation rules carry no date, so the core merge always prefers the local one.
 * One that is still the version last seen in the gist was not edited here: a different remote
 * one is newer.
 */
function yieldUneditedRows(
  local: GistSyncPayload,
  remote: GistSyncPayload,
  meta: GistSyncMeta,
): GistSyncPayload {
  const edited = new Set(
    remote.decisionAnnotations
      .filter((a) => a.note && !wasSeen(meta, rowVersion.annotation(a)))
      .map((a) => repoKey(a.repo)),
  );
  const remoteRules = new Map(
    remote.curationRules
      ?.filter((rule) => !wasSeen(meta, rowVersion.curationRule(rule)))
      .map((rule) => [rule.id, rule]),
  );
  return {
    ...local,
    decisionAnnotations: local.decisionAnnotations.map((a) =>
      edited.has(repoKey(a.repo)) && isLastSeen(meta, rowVersion.annotation(a))
        ? { ...a, note: "" }
        : a,
    ),
    ...(local.curationRules
      ? {
          curationRules: local.curationRules.map((rule) => {
            const theirs = remoteRules.get(rule.id);
            return theirs && isLastSeen(meta, rowVersion.curationRule(rule)) ? theirs : rule;
          }),
        }
      : {}),
  };
}

/** Matches lists created on both devices and settles what the core merge cannot decide. */
function alignRemotePayload(local: GistSyncPayload, clean: GistSyncPayload): GistSyncPayload {
  const localIds = new Set(local.collections.map((c) => c.id));
  const removedAt = new Map<string, number>();
  for (const { id, removedAt: at } of [
    ...(local.removedCollections ?? []),
    ...(clean.removedCollections ?? []),
  ]) {
    removedAt.set(id, Math.max(removedAt.get(id) ?? 0, Date.parse(at)));
  }
  const localIdByName = new Map(local.collections.map((c) => [c.name.toLowerCase(), c.id]));
  // Both devices may have created the same list on their own; treat it as one.
  // A removed one keeps its id, so that it cannot come back inside a new list of the same name.
  const collections = clean.collections.map((c) =>
    localIds.has(c.id) || (removedAt.get(c.id) ?? -1) >= Date.parse(c.updatedAt) ? c : { ...c, id: localIdByName.get(c.name.toLowerCase()) ?? c.id },
  );
  // What was taken out of the remote list was taken out of the local one it becomes.
  const localIdOf = new Map(clean.collections.map((c, i) => [c.id, collections[i].id]));
  const collectionMemberRemovedAt = clean.collectionMemberRemovedAt?.map((tomb) => ({
    ...tomb,
    collectionId: localIdOf.get(tomb.collectionId) ?? tomb.collectionId,
  }));

  // Annotations carry no timestamp, so a note written here is never replaced.
  const localNotes = new Set(local.decisionAnnotations.filter((a) => a.note).map((a) => a.repo));
  const decisionAnnotations = clean.decisionAnnotations.map((a) =>
    localNotes.has(a.repo) ? { ...a, note: "" } : a,
  );

  // The core merge always takes the remote switches; only a newer memory may change them.
  let { tasteMemory } = clean;
  const localIsNewer = !(
    Date.parse(tasteMemory.updatedAt) > (Date.parse(local.tasteMemory.updatedAt) || 0)
  );
  if (localIsNewer) {
    const mine = new Map(local.tasteMemory.preferences.map((p) => [p.id, p]));
    tasteMemory = {
      ...tasteMemory,
      preferences: tasteMemory.preferences.map((p) => {
        const own = mine.get(p.id);
        return own ? { ...p, label: own.label, enabled: own.enabled, kind: own.kind } : p;
      }),
    };
  }
  return {
    ...clean,
    collections,
    decisionAnnotations,
    tasteMemory,
    ...(collectionMemberRemovedAt ? { collectionMemberRemovedAt } : {}),
  };
}

/** Older than any date in a payload, also than the one of rows that never had a date. */
const BEFORE_ALL = new Date(-1).toISOString();

/**
 * The local payload as if every row the gist also has were the older one, and as if nothing the
 * gist has had been removed here. The merge then takes the version of the gist, with its real date.
 */
function yieldToGist(local: GistSyncPayload, remote: GistSyncPayload): GistSyncPayload {
  const keys = <T>(rows: readonly T[] | undefined, keyOf: (row: T) => string) =>
    new Set((rows ?? []).map(keyOf));
  const byRepo = (row: { repo: string }) => repoKey(row.repo);
  const byLogin = (row: { login: string }) => row.login.toLowerCase();
  const byId = (row: { id: string }) => row.id;
  const decided = keys(remote.decisions, byRepo);
  const noted = keys(remote.decisionAnnotations.filter((a) => a.note), byRepo);
  const people = keys(remote.tastemakers, byLogin);
  const lists = keys(remote.collections, byId);
  const listNames = keys(remote.collections, (c) => c.name.toLowerCase());
  const stages = keys(remote.usageStatus, byRepo);
  const views = keys(remote.savedViews, byId);
  const rules = new Map(remote.curationRules?.map((rule) => [rule.id, rule]));
  const tags = new Set(
    [...remote.decisions, ...remote.decisionAnnotations].flatMap((row) =>
      row.tags.map((tag) => tagKey(row.repo, tag)),
    ),
  );
  const members = new Set(
    remote.collections.flatMap((c) => c.repos.map((repo) => `${c.id}\n${repoKey(repo)}`)),
  );
  return {
    ...local,
    decisions: local.decisions.map((d) => (decided.has(byRepo(d)) ? { ...d, decidedAt: BEFORE_ALL } : d)),
    decisionAnnotations: local.decisionAnnotations.map((a) =>
      noted.has(byRepo(a)) ? { ...a, note: "" } : a,
    ),
    tastemakers: local.tastemakers.map((t) => (people.has(byLogin(t)) ? { ...t, addedAt: BEFORE_ALL } : t)),
    tasteMemory: { ...local.tasteMemory, updatedAt: BEFORE_ALL },
    collections: local.collections.map((c) =>
      lists.has(c.id) || listNames.has(c.name.toLowerCase()) ? { ...c, updatedAt: BEFORE_ALL } : c,
    ),
    usageStatus: local.usageStatus.map((s) => (stages.has(byRepo(s)) ? { ...s, updatedAt: BEFORE_ALL } : s)),
    savedViews: local.savedViews?.map((v) => (views.has(v.id) ? { ...v, updatedAt: BEFORE_ALL } : v)),
    curationRules: local.curationRules?.map((rule) => rules.get(rule.id) ?? rule),
    removedTastemakers: local.removedTastemakers.filter((tomb) => !people.has(byLogin(tomb))),
    removedCollections: local.removedCollections?.filter((tomb) => !lists.has(tomb.id)),
    removedSavedViews: local.removedSavedViews?.filter((tomb) => !views.has(tomb.id)),
    decisionRemovedAt: local.decisionRemovedAt?.filter((tomb) => !decided.has(byRepo(tomb))),
    tagRemovedAt: local.tagRemovedAt?.filter((tomb) => !tags.has(tagKey(tomb.repo, tomb.tag))),
    collectionMemberRemovedAt: local.collectionMemberRemovedAt?.filter(
      (tomb) => !members.has(`${tomb.collectionId}\n${repoKey(tomb.repo)}`),
    ),
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** The local list with the additions and removals the merge made to the version that was sent. */
function mergeNames(
  own: readonly string[],
  sent: readonly string[],
  merged: readonly string[],
): string[] {
  const kept = new Set(merged.map(repoKey));
  const known = new Set(sent.map(repoKey));
  const rest = own.filter((name) => !known.has(repoKey(name)) || kept.has(repoKey(name)));
  return addTags(rest, merged.filter((name) => !known.has(repoKey(name)))) ?? rest;
}

/** Local rules in their order, then new ones. A rule too private to upload stays as it is. */
function mergeCurationRules(
  state: AsterismState,
  local: GistSyncPayload,
  merged: GistSyncPayload,
): CurationRule[] | undefined {
  if (!merged.curationRules?.length) return state.curationRules;
  const rows = new Map(merged.curationRules.map((rule) => [rule.id, rule]));
  const sent = new Set(local.curationRules?.map((rule) => rule.id));
  const own = (state.curationRules ?? []).map((rule) =>
    sent.has(rule.id) ? (rows.get(rule.id) ?? rule) : rule,
  );
  // Keeps the first rule of each id and applies the limit.
  return normalizeCurationRules([...own, ...merged.curationRules]);
}

/** Views in local order, then new ones. A local row is replaced only when the merge changed it. */
function mergeSavedViews(
  state: AsterismState,
  local: GistSyncPayload,
  merged: GistSyncPayload,
): SavedLibraryView[] | undefined {
  if (!merged.savedViews) return state.savedViews;
  const rows = new Map(merged.savedViews.map((view) => [view.id, view]));
  const sentRows = new Map(local.savedViews?.map((view) => [view.id, view]));
  const views: SavedLibraryView[] = [];
  for (const own of state.savedViews ?? []) {
    const row = rows.get(own.id);
    const sent = sentRows.get(own.id);
    rows.delete(own.id);
    if (!sent) views.push(own);
    else if (row) {
      const changed = row.updatedAt !== sent.updatedAt || row.name !== sent.name;
      views.push(changed ? (normalizeSavedViews([row])[0] ?? own) : own);
    }
  }
  for (const row of rows.values()) views.push(...normalizeSavedViews([row]));
  return views;
}

export interface GistPullOptions {
  /**
   * Set when the result is uploaded right away: what was removed here since the last sync stays
   * removed. A plain pull restores what has no tombstone, because that is what a backup is for.
   */
  keepLocalRemovals?: boolean;
  /**
   * Takes the version of the gist wherever both have a row, whichever is newer. What only this
   * device has stays, and an empty note in the gist never erases one written here.
   */
  preferGist?: boolean;
}

export interface GistPullApplyResult {
  state: AsterismState;
  diff: GistSyncDiff;
}

/**
 * Merges a downloaded payload into the state without losing local content.
 *
 * The payload is a reduced and redacted copy of the state, so a local value is replaced only
 * where the merge result differs from what this device would have uploaded itself.
 */
export function applyGistPull(
  rawState: AsterismState,
  remotePayload: GistSyncPayload,
  now: string,
  options: GistPullOptions = {},
): GistPullApplyResult {
  const state = settleReturned(
    activationClearsDemo(rawState) ? clearDemoDataForLive(rawState) : rawState,
  );
  const meta = getGistSyncMeta(state);
  const local = buildLocalGistPayload(state, now);
  const remote = cleanRemotePayload(local, remotePayload);
  const unseen = options.keepLocalRemovals ? withoutSeenRows(local, remote, meta) : remote;
  const { preferGist = false } = options;
  const ours = preferGist ? yieldToGist(local, remote) : local;
  const news = dropRemovedAnnotationTags(unseen, ours, meta);
  const mine = yieldUneditedRows(dropRemovedAnnotationTags(ours, remote, meta), news, meta);
  const { payload: merged, diff } = mergeGistSyncPayload(mine, alignRemotePayload(mine, news));
  const removedTags = new Set(merged.tagRemovedAt?.map((tomb) => tagKey(tomb.repo, tomb.tag)));

  // Decisions
  const sentDecisions = new Map(local.decisions.map((d) => [d.repo, d]));
  const decisions: Record<string, Decision> = { ...state.decisions };
  const noteEditedAt = { ...meta.noteEditedAt };
  for (const d of merged.decisions) {
    const own = state.decisions[d.repo];
    const sent = sentDecisions.get(d.repo);
    const reasonCode = isSkipReasonCode(d.reasonCode) ? { reasonCode: d.reasonCode } : {};
    if (!own || !sent) {
      decisions[d.repo] = {
        repo: d.repo,
        decision: d.status,
        decidedAt: d.decidedAt,
        ...reasonCode,
        ...(d.note ? { note: d.note } : {}),
        ...(d.tags.length > 0 ? { tags: d.tags } : {}),
      };
      continue;
    }
    const next: Decision = { ...own };
    if (d.note !== sent.note) next.note = d.note;
    if (!sameList(d.tags, sent.tags)) next.tags = mergeNames(own.tags ?? [], sent.tags, d.tags);
    if (d.status !== sent.status) {
      // The other device decided again: its reason replaces ours, and undo no longer applies.
      delete next.reason;
      delete next.reasonCode;
      delete next.actionId;
      next.decision = d.status;
      Object.assign(next, reasonCode);
    }
    if (d.decidedAt !== sent.decidedAt) {
      // With the same status only the note or tags are newer, which does not reorder the library.
      if (d.status !== sent.status) next.decidedAt = d.decidedAt;
      else {
        noteEditedAt[repoKey(d.repo)] = d.decidedAt;
        // An older version was chosen on purpose; its date must not stay behind the local one.
        if (preferGist && d.decidedAt < own.decidedAt) next.decidedAt = d.decidedAt;
      }
    }
    decisions[d.repo] = next;
  }

  const annotations = { ...state.decisionAnnotations };
  // Undone on the other device. The note and tags stay, as after an undo on this one. For a row
  // not edited since the last sync, what the other device kept of them is newer.
  const remoteAnnotations = new Map(remote.decisionAnnotations.map((a) => [a.repo, a]));
  const mergedKeys = new Set(merged.decisions.map((d) => repoKey(d.repo)));
  for (const sent of local.decisions) {
    if (mergedKeys.has(repoKey(sent.repo))) continue;
    const own = decisions[sent.repo];
    delete decisions[sent.repo];
    const left = isLastSeen(meta, rowVersion.decision(sent)) ? remoteAnnotations.get(sent.repo) : own;
    const tags = (left?.tags ?? []).filter((tag) => !removedTags.has(tagKey(sent.repo, tag)));
    if (!left?.note?.trim() && tags.length === 0) continue;
    annotations[sent.repo] = {
      ...(left?.note?.trim() ? { note: left.note } : {}),
      ...(tags.length > 0 ? { tags } : {}),
    };
  }

  // Annotations of repos that are decided by now move onto the decision.
  const sentAnnotations = new Map(local.decisionAnnotations.map((a) => [a.repo, a]));
  const decidedKeys = new Map(Object.keys(decisions).map((key) => [repoKey(key), key]));
  const decidedInGist = new Set(remote.decisions.map((d) => repoKey(d.repo)));
  for (const a of merged.decisionAnnotations) {
    const own = annotations[a.repo];
    const sent = sentAnnotations.get(a.repo);
    // One without a sent copy was a decision until now; its note was edited here.
    const note = own?.note && (!sent || a.note === sent.note) ? own.note : a.note;
    const names = mergeNames(own?.tags ?? [], sent?.tags ?? [], a.tags);
    const tags = names.length > 0 ? names : undefined;
    const decided = decidedKeys.get(repoKey(a.repo));
    if (decided) {
      delete annotations[a.repo];
      const decision = decisions[decided];
      const theirs =
        preferGist && !decidedInGist.has(repoKey(a.repo)) && remoteAnnotations.get(a.repo)?.note;
      decisions[decided] = {
        ...decision,
        ...(theirs ? { note: theirs } : decision.note?.trim() || !note ? {} : { note }),
        tags:
          addTags(
            decision.tags,
            names.filter((tag) => !removedTags.has(tagKey(a.repo, tag))),
          ) ?? decision.tags,
      };
    } else if (note || tags) {
      annotations[a.repo] = { ...(note ? { note } : {}), ...(tags ? { tags } : {}) };
    } else {
      delete annotations[a.repo];
    }
  }

  // Tastemakers: removed only by a dated removal on the other device, not by its exclusion list,
  // and never added when the user removed or dismissed them here.
  const excluded = new Set(
    [
      state.config.me,
      ...(state.config.excludedTastemakers ?? []),
      ...Object.keys(state.config.excludedPeople),
    ].map((login) => login.trim().toLowerCase()),
  );
  const listed = new Set(merged.tastemakers.map((t) => t.login.toLowerCase()));
  const sentAddedAt = new Map(local.tastemakers.map((t) => [t.login.toLowerCase(), t.addedAt]));
  const removedLogins = new Set(
    merged.removedTastemakers
      .map(({ login, removedAt }) => ({ key: login.toLowerCase(), removedAt }))
      .filter(({ key, removedAt }) => !listed.has(key) && removedAt >= (sentAddedAt.get(key) ?? ""))
      .map(({ key }) => key),
  );
  const chosen = new Map(
    preferGist ? remote.tastemakers.map((t) => [t.login.toLowerCase(), t]) : [],
  );
  const tastemakers: Tastemaker[] = state.config.tastemakers
    .filter((t) => !removedLogins.has(t.login.toLowerCase()))
    .map((t) => {
      const theirs = chosen.get(t.login.toLowerCase());
      if (!theirs) return t;
      return { ...t, note: theirs.note || t.note, weight: theirs.weight > 0 ? theirs.weight : t.weight };
    });
  const tracked = new Set(tastemakers.map((t) => t.login.toLowerCase()));
  for (const { login, note, weight } of merged.tastemakers) {
    const key = login.toLowerCase();
    if (tracked.has(key) || excluded.has(key) || !isValidGithubLogin(login)) continue;
    tracked.add(key);
    tastemakers.push({ login, note, weight: weight > 0 ? weight : 1 });
  }
  const excludedTastemakers = Array.from(
    new Set(merged.excludedTastemakers.map((login) => login.toLowerCase())),
  ).filter((login) => !tracked.has(login));

  // Taste memory
  const sentPreferences = new Map(local.tasteMemory.preferences.map((p) => [p.id, p]));
  const ownPreferences = new Map(state.tasteMemory.preferences.map((p) => [p.id, p]));
  const preferences = [...state.tasteMemory.preferences];
  for (const p of merged.tasteMemory.preferences) {
    const own = ownPreferences.get(p.id);
    const sent = sentPreferences.get(p.id);
    if (!own || !sent) {
      if (!p.id || !p.label) continue;
      const origin = p.origin === "manual" ? "manual" : "agent";
      preferences.push({ ...p, origin });
      continue;
    }
    const next: TastePreference = { ...own, enabled: p.enabled, kind: p.kind };
    if (p.label !== sent.label) next.label = p.label;
    if (!sameList(p.keywords, sent.keywords)) {
      next.keywords = addTags(own.keywords, p.keywords) ?? own.keywords;
    }
    preferences[preferences.indexOf(own)] = next;
  }
  const memoryChanged = merged.tasteMemory.updatedAt !== local.tasteMemory.updatedAt;
  const tasteMemory = {
    ...state.tasteMemory,
    preferences,
    ...(merged.tasteMemory.summary !== local.tasteMemory.summary
      ? { summary: merged.tasteMemory.summary }
      : {}),
    ...(memoryChanged ? { updatedAt: merged.tasteMemory.updatedAt } : {}),
  };

  // Collections keep their local order, icon and color; new ones go last.
  const mergedCollections = new Map(merged.collections.map((c) => [c.id, c]));
  const sentCollections = new Map(local.collections.map((c) => [c.id, c]));
  const starCollections = (state.starCollections ?? []).flatMap((own): StarCollection[] => {
    const c = mergedCollections.get(own.id);
    const sent = sentCollections.get(own.id);
    mergedCollections.delete(own.id);
    if (!sent) return [own];
    if (!c) return []; // removed on the other device
    const renamed = c.name !== sent.name;
    // A newer date alone matters too: it says which removals the list has outlived.
    if (!renamed && c.updatedAt === sent.updatedAt && sameList(c.repos, sent.repos)) return [own];
    const repoFullNames = cleanRepoNames(mergeNames(own.repoFullNames, sent.repos, c.repos));
    return [{ ...own, repoFullNames, updatedAt: c.updatedAt, ...(renamed ? { name: c.name } : {}) }];
  });
  for (const c of mergedCollections.values()) {
    const name = cleanName(c.name);
    if (!name) continue;
    starCollections.push({
      id: c.id,
      name,
      createdAt: c.updatedAt,
      updatedAt: c.updatedAt,
      repoFullNames: cleanRepoNames(c.repos),
    });
  }

  // Usage status
  const repoUsageStatus = { ...state.repoUsageStatus };
  const repoUsageStatusUpdatedAt = { ...state.repoUsageStatusUpdatedAt };
  for (const { repo, status, updatedAt } of merged.usageStatus) {
    if (!REPO_FULL_NAME_RE.test(repo) || !isRepoUsageStatus(status)) continue;
    if (status !== DEFAULT_REPO_USAGE_STATUS || repo in repoUsageStatus) repoUsageStatus[repo] = status;
    if (updatedAt !== UNKNOWN_TIME) repoUsageStatusUpdatedAt[repo] = updatedAt;
  }

  const savedViews = mergeSavedViews(state, local, merged);
  const curationRules = mergeCurationRules(state, local, merged);
  let next: AsterismState = {
    ...state,
    config: { ...state.config, tastemakers, excludedTastemakers },
    decisions,
    decisionAnnotations: annotations,
    tasteMemory,
    starCollections,
    repoUsageStatus,
    repoUsageStatusUpdatedAt,
    ...(savedViews ? { savedViews } : {}),
    ...(curationRules ? { curationRules } : {}),
  };
  if (merged.starHistory?.length) {
    next = replaceStarHistory(
      next,
      Object.fromEntries(merged.starHistory.map(({ repo, points }) => [repo, points])),
    );
  }
  next = withGistSyncMeta(next, {
    ...(Object.keys(noteEditedAt).length > 0 ? { noteEditedAt } : {}),
    ...(merged.removedCollections ? { removedCollections: merged.removedCollections } : {}),
    ...(merged.removedSavedViews ? { removedSavedViews: merged.removedSavedViews } : {}),
    ...(merged.decisionRemovedAt ? { decisionRemovedAt: merged.decisionRemovedAt } : {}),
    ...(merged.tagRemovedAt ? { tagRemovedAt: merged.tagRemovedAt } : {}),
    ...(merged.collectionMemberRemovedAt
      ? { collectionMemberRemovedAt: merged.collectionMemberRemovedAt }
      : {}),
    ...(merged.removedTastemakers.length > 0
      ? { removedTastemakers: merged.removedTastemakers }
      : {}),
  });
  return { state: rememberGistContent(next, remote), diff };
}

/** What to upload after `remote` was merged into `state`. */
export function buildGistPushPayload(
  state: AsterismState,
  remote: GistSyncPayload | null,
  now: string,
): GistSyncPayload {
  const payload = buildLocalGistPayload(state, now);
  if (!remote) return payload;
  // What this state does not hold must survive the upload: the web app has no smart lists, and the
  // reading queue, smart collections and preferences change only in the sync studio, after a preview.
  const { smartLists, readingQueue, smartCollections, preferences } = remote;
  return {
    ...payload,
    smartLists,
    ...(readingQueue && { readingQueue }),
    ...(smartCollections && { smartCollections }),
    ...(preferences && { preferences }),
  };
}

export function recordGistSync(
  state: AsterismState,
  gistId: string,
  direction: "push" | "pull",
  now: string,
  etag?: string,
  ownerId?: number,
  credentialRevision?: string | null,
): AsterismState {
  const previousLink = state.config.gistSync?.gistId === gistId ? state.config.gistSync : undefined;
  const approvedRevision = direction === "push" ? credentialRevision : previousLink?.credentialRevision;
  return {
    ...state,
    config: {
      ...state.config,
      ...(state.config.gistSync?.gistId !== gistId && { autoGistSync: false }),
      gistSync: {
        gistId,
        ...(ownerId !== undefined && { ownerId }),
        ...(approvedRevision && { credentialRevision: approvedRevision }),
        lastSyncedAt: now,
        lastDirection: direction,
        ...(etag && { etag }),
        ...(direction === "push"
          ? { writeVerified: true }
          : previousLink
            ? {
              writeVerified: previousLink.writeVerified ?? previousLink.lastDirection === "push",
              ...(previousLink.reviewRequired && { reviewRequired: true }),
            }
            : {}),
      },
    },
  };
}
