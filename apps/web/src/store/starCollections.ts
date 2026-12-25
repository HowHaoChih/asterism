import {
  DEFAULT_REPO_USAGE_STATUS,
  isRepoUsageStatus,
  type AppConfig,
  type AsterismState,
  type Decision,
  type DecisionAnnotation,
  type Repo,
  type RepoUsageStatus,
  type SmartListItem,
  type StarCollection,
} from "@asterism/core";

export type { RepoUsageStatus, StarCollection };

/** Usage status keyed by the lowercased `owner/name`; read it with `getRepoUsageStatus`. */
export type RepoUsageStatusMap = Record<string, RepoUsageStatus>;

export interface CreateCollectionInput {
  name: string;
  icon?: string;
  color?: string;
  repoFullNames?: readonly string[];
  /** Generated when omitted. */
  id?: string;
  /** Defaults to the current time. */
  createdAt?: string;
}

export const REPO_FULL_NAME_RE = /^[^\s/]+\/[^\s/]+$/;

export function repoKey(repo: string): string {
  return repo.trim().toLowerCase();
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function isNameTaken(
  collections: readonly StarCollection[],
  name: string,
  exceptId?: string,
): boolean {
  const key = name.toLowerCase();
  return collections.some((c) => c.id !== exceptId && cleanName(c.name).toLowerCase() === key);
}

/** Trims, drops malformed names and removes case-insensitive duplicates. */
export function cleanRepoNames(repos: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const repo of repos) {
    const name = repo.trim();
    if (REPO_FULL_NAME_RE.test(name) && !byKey.has(repoKey(name))) byKey.set(repoKey(name), name);
  }
  return Array.from(byKey.values());
}

let collectionSequence = 0;

export function createCollectionId(): string {
  collectionSequence += 1;
  return `col-${Date.now().toString(36)}-${collectionSequence.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/*
 * Every collection transition returns the same array reference when nothing
 * changed (blank or duplicate name, unknown id, malformed repo), so callers can
 * detect a rejected action with `===`.
 */

export function createCollection(
  collections: StarCollection[],
  input: CreateCollectionInput,
): StarCollection[] {
  const name = cleanName(input.name);
  const id = input.id?.trim() || createCollectionId();
  if (!name || isNameTaken(collections, name) || collections.some((c) => c.id === id)) {
    return collections;
  }
  const icon = input.icon?.trim();
  const color = input.color?.trim();
  return [
    ...collections,
    {
      id,
      name,
      ...(icon ? { icon } : {}),
      ...(color ? { color } : {}),
      createdAt: input.createdAt ?? new Date().toISOString(),
      repoFullNames: cleanRepoNames(input.repoFullNames ?? []),
    },
  ];
}

export function renameCollection(
  collections: StarCollection[],
  id: string,
  rawName: string,
): StarCollection[] {
  const name = cleanName(rawName);
  const target = collections.find((c) => c.id === id);
  if (!target || !name || target.name === name || isNameTaken(collections, name, id)) {
    return collections;
  }
  return collections.map((c) => (c.id === id ? { ...c, name } : c));
}

export function deleteCollection(collections: StarCollection[], id: string): StarCollection[] {
  return collections.some((c) => c.id === id) ? collections.filter((c) => c.id !== id) : collections;
}

/** Adds the repo to the collection, or removes it when already present. */
export function toggleRepoInCollection(
  collections: StarCollection[],
  id: string,
  repo: string,
): StarCollection[] {
  const present = collections
    .find((c) => c.id === id)
    ?.repoFullNames.some((name) => repoKey(name) === repoKey(repo));
  return bulkAssignCollection(collections, id, [repo], present ? "remove" : "add");
}

/** Adds (default) or removes many repos at once. */
export function bulkAssignCollection(
  collections: StarCollection[],
  id: string,
  repos: readonly string[],
  mode: "add" | "remove" = "add",
): StarCollection[] {
  const target = collections.find((c) => c.id === id);
  if (!target) return collections;
  let repoFullNames: string[];
  if (mode === "add") {
    repoFullNames = cleanRepoNames([...target.repoFullNames, ...repos]);
  } else {
    const removed = new Set(repos.map(repoKey));
    repoFullNames = target.repoFullNames.filter((name) => !removed.has(repoKey(name)));
  }
  if (repoFullNames.length === target.repoFullNames.length) return collections;
  return collections.map((c) => (c.id === id ? { ...c, repoFullNames } : c));
}

/** Sets the usage status of a repo; `null` clears it back to the default. */
export function setRepoUsageStatus(
  map: RepoUsageStatusMap,
  repo: string,
  status: RepoUsageStatus | null,
): RepoUsageStatusMap {
  const key = repoKey(repo);
  if (!REPO_FULL_NAME_RE.test(key)) return map;
  if (status === null) {
    if (!(key in map)) return map;
    const next = { ...map };
    delete next[key];
    return next;
  }
  if (!isRepoUsageStatus(status) || map[key] === status) return map;
  return { ...map, [key]: status };
}

export function getRepoUsageStatus(map: RepoUsageStatusMap, repo: string): RepoUsageStatus {
  const status = map[repoKey(repo)];
  return isRepoUsageStatus(status) ? status : DEFAULT_REPO_USAGE_STATUS;
}

/** One repository of the user's library, whichever source it came from. */
export interface UnifiedStarItem extends SmartListItem {
  htmlUrl: string;
  /** When the user starred it on GitHub; null when they did not or the date is unknown. */
  starredAt: string | null;
  /** When the user kept it in Asterism; null when they did not or the date is unknown. */
  keptAt: string | null;
  /** Collections containing the repo, in collection order. */
  collections: Array<Pick<StarCollection, "id" | "name" | "icon" | "color">>;
  /** Other people who starred the repo, most recent first. */
  curators: string[];
}

/** An `AsterismState` satisfies this. */
export interface UnifiedStarLibraryState
  extends Pick<
    AsterismState,
    | "repos"
    | "events"
    | "decisions"
    | "decisionAnnotations"
    | "starCollections"
    | "repoUsageStatus"
  > {
  config: Pick<AppConfig, "me">;
}

function timeOf(iso: string | null | undefined): number {
  const ms = Date.parse(iso ?? "");
  return Number.isFinite(ms) ? ms : 0;
}

function validDate(iso: string): string | null {
  return timeOf(iso) > 0 ? iso : null;
}

/** The newest decision per repo key. */
function latestDecisions(all: AsterismState["decisions"]): Map<string, Decision> {
  const decisions = new Map<string, Decision>();
  for (const decision of Object.values(all)) {
    const key = repoKey(decision.repo);
    const known = decisions.get(key);
    if (key && (!known || timeOf(decision.decidedAt) > timeOf(known.decidedAt))) {
      decisions.set(key, decision);
    }
  }
  return decisions;
}

/** The length of `buildUnifiedStarLibrary(state)`, without building the items. */
export function countUnifiedStarLibrary(
  state: Pick<UnifiedStarLibraryState, "events" | "decisions" | "config">,
): number {
  const me = state.config.me.trim().toLowerCase();
  const keys = new Set<string>();
  for (const { login, repo } of state.events) {
    if (me && login.trim().toLowerCase() === me && repoKey(repo)) keys.add(repoKey(repo));
  }
  for (const [key, decision] of latestDecisions(state.decisions)) {
    if (decision.decision === "keep") keys.add(key);
  }
  return keys.size;
}

/**
 * Merges the user's own GitHub stars with the repos kept in Asterism.
 *
 * Names are matched case-insensitively, so a repo from both sources is one item.
 * A skipped repo is listed only while it is still starred on GitHub. Notes and
 * tags survive an undone decision through `decisionAnnotations`. Items are sorted
 * by the latest of star / keep time, newest first.
 */
export function buildUnifiedStarLibrary(state: UnifiedStarLibraryState): UnifiedStarItem[] {
  const me = state.config.me.trim().toLowerCase();

  // Latest star per repo and login. `name` is the casing used by the source.
  const myStars = new Map<string, { name: string; starredAt: string }>();
  const curatorsByRepo = new Map<string, Map<string, { login: string; starredAt: string }>>();
  for (const event of state.events) {
    const key = repoKey(event.repo);
    const login = event.login.trim();
    if (!key || !login) continue;
    if (login.toLowerCase() === me) {
      const known = myStars.get(key);
      if (!known || timeOf(event.starredAt) > timeOf(known.starredAt)) {
        myStars.set(key, { name: event.repo.trim(), starredAt: event.starredAt });
      }
      continue;
    }
    let curators = curatorsByRepo.get(key);
    if (!curators) curatorsByRepo.set(key, (curators = new Map()));
    const known = curators.get(login.toLowerCase());
    if (!known || timeOf(event.starredAt) > timeOf(known.starredAt)) {
      curators.set(login.toLowerCase(), { login, starredAt: event.starredAt });
    }
  }

  const decisions = latestDecisions(state.decisions);

  const annotations = new Map<string, DecisionAnnotation>();
  for (const [repo, annotation] of Object.entries(state.decisionAnnotations ?? {})) {
    annotations.set(repoKey(repo), annotation);
  }

  const catalog = new Map<string, { name: string; repo: Repo }>();
  for (const [name, repo] of Object.entries(state.repos)) {
    if (!catalog.has(repoKey(name))) catalog.set(repoKey(name), { name, repo });
  }

  const collectionsByRepo = new Map<string, UnifiedStarItem["collections"]>();
  for (const { id, name, icon, color, repoFullNames } of state.starCollections ?? []) {
    for (const key of new Set(repoFullNames.map(repoKey))) {
      const entry = { id, name, ...(icon ? { icon } : {}), ...(color ? { color } : {}) };
      const list = collectionsByRepo.get(key);
      if (list) list.push(entry);
      else collectionsByRepo.set(key, [entry]);
    }
  }

  const keys = new Set(myStars.keys());
  for (const [key, decision] of decisions) {
    if (decision.decision === "keep") keys.add(key);
  }

  const items = Array.from(keys, (key): UnifiedStarItem => {
    const star = myStars.get(key);
    const decision = decisions.get(key);
    const kept = decision?.decision === "keep";
    const annotation = annotations.get(key);
    const known = catalog.get(key);
    const repo = known?.repo;
    const fullName = known?.name.trim() ?? decision?.repo.trim() ?? star?.name ?? key;
    const tags = (decision?.tags ?? annotation?.tags ?? []).map((tag) => tag.trim());
    return {
      fullName,
      description: repo?.description ?? "",
      language: repo?.language ?? "",
      stars: repo?.stars ?? null,
      topics: repo?.topics ?? [],
      pushedAt: repo?.pushedAt ?? "",
      archived: repo?.archived ?? false,
      htmlUrl: repo?.htmlUrl || `https://github.com/${fullName}`,
      note: (decision?.note ?? annotation?.note ?? "").trim(),
      tags: Array.from(new Set(tags)).filter(Boolean),
      usageStatus: getRepoUsageStatus(state.repoUsageStatus ?? {}, key),
      fromGithubStar: star !== undefined,
      fromAsterismKeep: kept,
      starredAt: star ? validDate(star.starredAt) : null,
      keptAt: kept ? validDate(decision.decidedAt) : null,
      collections: collectionsByRepo.get(key) ?? [],
      curators: Array.from(curatorsByRepo.get(key)?.values() ?? [])
        .sort((a, b) => timeOf(b.starredAt) - timeOf(a.starredAt) || a.login.localeCompare(b.login))
        .map((curator) => curator.login),
    };
  });

  // Parsed once per item, not in every comparison.
  return items
    .map((item) => ({ item, latest: Math.max(timeOf(item.starredAt), timeOf(item.keptAt)) }))
    .sort((a, b) => b.latest - a.latest || a.item.fullName.localeCompare(b.item.fullName))
    .map(({ item }) => item);
}
