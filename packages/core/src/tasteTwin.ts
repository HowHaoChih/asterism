/**
 * Taste Twin: compares the reader's library with the public stars of one other person.
 *
 * Pure and deterministic: no DOM, no I/O, no clock and no model. The same two lists always give
 * the same report, whatever their order. (Of a repository listed twice, the first entry wins.)
 *
 * - The star match is the cosine similarity of the two collections, the same measure as on the
 *   curator card. It is symmetric and does not reward somebody for starring everything.
 * - The topic match is the cosine similarity of the two topic distributions. It is left out,
 *   rather than counted as zero, when one list has no topics at all.
 * - The input has no field for notes or tags, so neither can end up in a report or a summary.
 */
import { redactForPublic } from "./awesomeExport.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { canonicalizeTopic, isCuratedListRepo } from "./signals.ts";
import { extractGithubRepoFromUrl, parseStarImport, STAR_IMPORT_ERROR_CODES } from "./starImporter.ts";
import { evenSpaces } from "./textScan.ts";
import type { Repo } from "./types.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** One starred repository; `Repo` satisfies it. Everything but the name may be missing. */
export interface TasteTwinRepoInput {
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[] | null;
  stars?: number | null;
  archived?: boolean | null;
  /** Kept in the app but not starred on GitHub, so nobody else can know about it. */
  localOnly?: boolean;
}

/** Somebody else whose stars the app already knows. */
export interface TasteTwinCurator {
  login: string;
  repos: readonly string[];
}

export interface TasteTwinInput {
  mine: readonly TasteTwinRepoInput[];
  theirs: readonly TasteTwinRepoInput[];
}

export interface TasteTwinOptions {
  /** The login of the other person, when it is known. */
  twinLogin?: string;
  /** The reader's own login; never suggested. */
  myLogin?: string;
  /** People the reader follows already or does not want to see; never suggested. */
  excludedLogins?: readonly string[];
  /** People the follow suggestions may be taken from. */
  curators?: readonly TasteTwinCurator[];
  /** Leaves awesome lists out on both sides. Default: true. */
  excludeCuratedLists?: boolean;
  /** Most repositories per list, 1 to 200. Default: 50. The counts are always complete. */
  maxRepos?: number;
  /** Most topics per list, 1 to 50. Default: 8. */
  maxTopics?: number;
  /** Most suggestions per kind, 1 to 50. Default: 9. */
  maxSuggestions?: number;
}

export interface TasteTwinRepo {
  fullName: string;
  description: string;
  language: string;
  topics: string[];
  /** Null when the source did not say. */
  stars: number | null;
  archived: boolean;
  localOnly: boolean;
}

export interface TasteTwinTopic {
  topic: string;
  mine: number;
  theirs: number;
  /** Share of the repositories with topics on that side, 0 to 1. */
  mineShare: number;
  theirsShare: number;
}

export type TasteTwinLevel = "twin" | "close" | "some" | "distant";

/** `familiar`: topics the reader likes. `newGround`: topics only the other one cares about. */
export type TasteTwinExploreReason = "familiar" | "newGround" | "gem";

export interface TasteTwinExploreItem extends TasteTwinRepo {
  reason: TasteTwinExploreReason;
  /** The topics behind the reason; empty for a gem. */
  because: string[];
}

export interface TasteTwinFollowItem {
  /** `maker` owns repositories in their list. It may be an organization, so it is only a link. */
  kind: "twin" | "curator" | "maker";
  login: string;
  /** How many of their repositories this person also starred, or made. */
  matches: number;
  /** Up to three of them. */
  examples: string[];
}

export interface TasteTwinReport {
  twinLogin: string | null;
  mineCount: number;
  theirsCount: number;
  sharedCount: number;
  onlyMineCount: number;
  onlyTheirsCount: number;
  /** Entries without a usable repository name, on both sides. */
  malformedCount: number;
  /** Repositories listed more than once, on both sides. */
  duplicateCount: number;
  /** Awesome lists left out, on both sides. */
  listCount: number;
  /** 0 to 100; null while one side is empty. 100 only for two equal lists. */
  score: number | null;
  starMatch: number | null;
  /** Null when one side has no topics; the score then counts shared repositories only. */
  topicMatch: number | null;
  level: TasteTwinLevel | null;
  /** One side has so few repositories that a single star moves the score a lot. */
  smallSample: boolean;
  shared: TasteTwinRepo[];
  onlyMine: TasteTwinRepo[];
  onlyTheirs: TasteTwinRepo[];
  topics: {
    shared: TasteTwinTopic[];
    mostlyMine: TasteTwinTopic[];
    mostlyTheirs: TasteTwinTopic[];
  };
  explore: TasteTwinExploreItem[];
  follow: TasteTwinFollowItem[];
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

const STAR_WEIGHT = 0.6;
const TOPIC_WEIGHT = 0.4;
const LEVELS: ReadonlyArray<readonly [number, TasteTwinLevel]> = [
  [60, "twin"],
  [40, "close"],
  [20, "some"],
  [0, "distant"],
];
const SMALL_SAMPLE = 10;
/** A topic belongs to one side when its share there is this many times the other share. */
const DOMINANCE = 3;
/** One repository says nothing about a preference. */
const MIN_TOPIC_COUNT = 2;
const MAX_TOPICS_PER_REPO = 30;
const MAX_PER_OWNER = 2;
const MAX_DESCRIPTION = 300;

const FULL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const LOGIN_RE = /^[A-Za-z0-9](?:-?[A-Za-z0-9]){0,38}$/;
const TOPIC_RE = /^[\p{L}\p{N}][\p{L}\p{N}.+#_-]{0,49}$/u;
/** Control, zero-width and bidi characters, which can hide or reorder text. */
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g;

/** Code units rather than `localeCompare`, which depends on the machine. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const ownerOf = (fullName: string): string => fullName.slice(0, fullName.indexOf("/"));

/* ------------------------------------------------------------------ *
 * Reading the two lists
 * ------------------------------------------------------------------ */

/** A GitHub login from `name`, `@name` or a profile link; null for anything else. */
export function parseTasteTwinLogin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const login = raw
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/^@/, "")
    .replace(/[/?#].*$/, "");
  return LOGIN_RE.test(login) ? login : null;
}

const textOf = (value: unknown, maxLength: number): string =>
  typeof value === "string" ? evenSpaces(value.slice(0, maxLength).replace(UNSAFE_CHARS, " ")).trim() : "";

const starsOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;

function topicsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const topics = new Set<string>();
  for (const raw of value.slice(0, MAX_TOPICS_PER_REPO)) {
    const topic = typeof raw === "string" ? canonicalizeTopic(raw, true) : null;
    if (topic && TOPIC_RE.test(topic)) topics.add(topic);
  }
  return [...topics];
}

interface Side {
  repos: Map<string, TasteTwinRepo>;
  /** The keys of awesome lists. */
  lists: Set<string>;
  malformed: number;
  duplicates: number;
}

/** Fills what `target` does not know; nothing it already has is replaced. */
function fillFrom(target: TasteTwinRepo, source: TasteTwinRepo): TasteTwinRepo {
  return {
    ...target,
    description: target.description || source.description,
    language: target.language || source.language,
    topics: target.topics.length > 0 ? target.topics : source.topics,
    stars: target.stars ?? source.stars,
    archived: target.archived || source.archived,
  };
}

function readSide(input: unknown): Side {
  const side: Side = { repos: new Map(), lists: new Set(), malformed: 0, duplicates: 0 };
  for (const raw of Array.isArray(input) ? (input as unknown[]) : []) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Partial<TasteTwinRepoInput>;
    const fullName = typeof item.fullName === "string" ? item.fullName.trim() : "";
    if (!FULL_NAME_RE.test(fullName)) {
      side.malformed += 1;
      continue;
    }
    const repo: TasteTwinRepo = {
      fullName,
      description: textOf(item.description, MAX_DESCRIPTION),
      language: textOf(item.language, 40),
      topics: topicsOf(item.topics),
      stars: starsOf(item.stars),
      archived: item.archived === true,
      localOnly: item.localOnly === true,
    };
    const key = fullName.toLowerCase();
    // The raw topics decide: the canonical ones no longer name a list.
    const topics = Array.isArray(item.topics)
      ? item.topics.filter((topic) => typeof topic === "string")
      : [];
    if (isCuratedListRepo(fullName, { description: repo.description, topics } as unknown as Repo)) {
      side.lists.add(key);
    }
    const known = side.repos.get(key);
    if (known) side.duplicates += 1;
    side.repos.set(
      key,
      known ? { ...fillFrom(known, repo), localOnly: known.localOnly && repo.localOnly } : repo,
    );
  }
  return side;
}

/* ------------------------------------------------------------------ *
 * Comparing
 * ------------------------------------------------------------------ */

const limitOf = (value: number | undefined, fallback: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(1, Math.floor(value)))
    : fallback;

/** 0 to 1; a small but established project counts most. Unknown and tiny ones rank low. */
function rarityOf({ stars, archived }: TasteTwinRepo): number {
  let rarity = 0.35;
  if (stars !== null) rarity = stars < 10 ? 0.3 : Math.max(0, 1 - Math.log10(stars) / 6);
  return archived ? rarity * 0.25 : rarity;
}

function rankBy<T extends { fullName: string }>(items: readonly T[], scoreOf: (item: T) => number): T[] {
  return items
    .map((item) => ({ item, score: scoreOf(item) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        compare(a.item.fullName.toLowerCase(), b.item.fullName.toLowerCase()),
    )
    .map(({ item }) => item);
}

/** The number of repositories per topic, and how many repositories have topics at all. */
function countTopics(repos: Iterable<TasteTwinRepo>): { counts: Map<string, number>; total: number } {
  const counts = new Map<string, number>();
  let total = 0;
  for (const { topics } of repos) {
    if (topics.length > 0) total += 1;
    for (const topic of topics) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  return { counts, total };
}

function cosine(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  // Whole numbers, so the result does not depend on the order of the topics.
  let dot = 0;
  let squareA = 0;
  let squareB = 0;
  for (const [key, count] of a) {
    dot += count * (b.get(key) ?? 0);
    squareA += count * count;
  }
  for (const count of b.values()) squareB += count * count;
  return squareA > 0 && squareB > 0 ? dot / Math.sqrt(squareA * squareB) : 0;
}

/** 100 is kept for a perfect match and 0 for none at all; rounding must not claim either. */
function percentOf(ratio: number): number {
  if (!(ratio > 0)) return 0;
  if (ratio >= 1 - 1e-9) return 100;
  return Math.min(99, Math.max(1, Math.round(ratio * 100)));
}

function exploreItems(
  repos: readonly TasteTwinRepo[],
  shareOfMine: ReadonlyMap<string, number>,
  shareOfTheirs: ReadonlyMap<string, number>,
  limit: number,
): TasteTwinExploreItem[] {
  const strongest = (topics: string[], shares: ReadonlyMap<string, number>) =>
    topics
      .filter((topic) => shares.has(topic))
      .sort((a, b) => shares.get(b)! - shares.get(a)! || compare(a, b));
  const sum = (topics: string[], shares: ReadonlyMap<string, number>) =>
    topics.reduce((total, topic) => total + shares.get(topic)!, 0);

  const queues: Record<TasteTwinExploreReason, Array<TasteTwinExploreItem & { fit: number }>> = {
    familiar: [],
    newGround: [],
    gem: [],
  };
  for (const repo of repos) {
    if (repo.archived) continue;
    const familiar = strongest(repo.topics, shareOfMine);
    const foreign = strongest(repo.topics, shareOfTheirs);
    const reason = familiar.length > 0 ? "familiar" : foreign.length > 0 ? "newGround" : "gem";
    const fit =
      reason === "familiar" ? sum(familiar, shareOfMine) : reason === "newGround" ? sum(foreign, shareOfTheirs) : 1;
    queues[reason].push({
      ...repo,
      reason,
      because: (reason === "familiar" ? familiar : foreign).slice(0, 2),
      fit: fit * (0.6 + 0.4 * rarityOf(repo)),
    });
  }

  const owners = new Map<string, number>();
  const take = (queue: Array<TasteTwinExploreItem & { fit: number }>): TasteTwinExploreItem | null => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const owner = ownerOf(next.fullName).toLowerCase();
      const used = owners.get(owner) ?? 0;
      if (used >= MAX_PER_OWNER) continue;
      owners.set(owner, used + 1);
      const { fit: _fit, ...item } = next;
      return item;
    }
    return null;
  };
  const ranked = {
    familiar: rankBy(queues.familiar, (item) => item.fit).slice(0, limit * 20),
    newGround: rankBy(queues.newGround, (item) => item.fit).slice(0, limit * 20),
    gem: rankBy(queues.gem, (item) => item.fit).slice(0, limit * 20),
  };
  // Every third suggestion leaves the comfort zone, as long as there is one.
  const out: TasteTwinExploreItem[] = [];
  while (out.length < limit) {
    const order: TasteTwinExploreReason[] =
      out.length % 3 === 2 ? ["newGround", "familiar", "gem"] : ["familiar", "newGround", "gem"];
    let found: TasteTwinExploreItem | null = null;
    for (const reason of order) if ((found ??= take(ranked[reason]))) break;
    if (!found) break;
    out.push(found);
  }
  return out;
}

function followItems(
  theirs: ReadonlyMap<string, TasteTwinRepo>,
  sharedKeys: ReadonlySet<string>,
  level: TasteTwinLevel | null,
  twinLogin: string | null,
  options: TasteTwinOptions,
  limit: number,
): TasteTwinFollowItem[] {
  const taken = new Set(
    [...(options.excludedLogins ?? []), options.myLogin ?? ""].map((login) => String(login).trim().toLowerCase()),
  );
  const items: TasteTwinFollowItem[] = [];
  const shared = [...theirs].filter(([key]) => sharedKeys.has(key)).map(([, repo]) => repo);
  if (twinLogin && !taken.has(twinLogin.toLowerCase()) && level && level !== "distant") {
    items.push({
      kind: "twin",
      login: twinLogin,
      matches: shared.length,
      examples: rankBy(shared, rarityOf).slice(0, 3).map((repo) => repo.fullName),
    });
  }
  if (twinLogin) taken.add(twinLogin.toLowerCase());

  type Person = { kind: "curator" | "maker"; login: string; keys: Set<string> };
  const people = new Map<string, Person>();
  /** Null for a login that is not suggested. */
  const personOf = (kind: "curator" | "maker", login: string): Person | null => {
    const id = login.toLowerCase();
    if (taken.has(id) || !LOGIN_RE.test(login)) return null;
    let person = people.get(`${kind}:${id}`);
    if (!person) people.set(`${kind}:${id}`, (person = { kind, login, keys: new Set() }));
    // One login in two casings: the choice must not depend on the order.
    if (login < person.login) person.login = login;
    return person;
  };
  for (const curator of options.curators ?? []) {
    if (!curator || typeof curator.login !== "string" || !Array.isArray(curator.repos)) continue;
    // Looked up at the first match, because somebody without one is not in the list.
    let person: Person | null | undefined;
    for (const name of curator.repos as readonly unknown[]) {
      const key = typeof name === "string" ? name.trim().toLowerCase() : "";
      if (!theirs.has(key)) continue;
      if (person === undefined) person = personOf("curator", curator.login.trim());
      if (person === null) break;
      person.keys.add(key);
    }
  }
  const makers = new Map<string, Person | null>();
  for (const [key, repo] of theirs) {
    const owner = ownerOf(repo.fullName);
    let person = makers.get(owner);
    if (person === undefined) makers.set(owner, (person = personOf("maker", owner)));
    person?.keys.add(key);
  }

  for (const kind of ["curator", "maker"] as const) {
    items.push(
      ...[...people.values()]
        .filter((person) => person.kind === kind && person.keys.size >= 2)
        .sort(
          (a, b) => b.keys.size - a.keys.size || compare(a.login.toLowerCase(), b.login.toLowerCase()),
        )
        .slice(0, limit)
        .map(({ login, keys }) => ({
          kind,
          login,
          matches: keys.size,
          examples: rankBy([...keys].map((key) => theirs.get(key)!), rarityOf)
            .slice(0, 3)
            .map((repo) => repo.fullName),
        })),
    );
  }
  return items;
}

/** Compares two lists. Never throws; unusable entries are counted and left out. */
export function compareTasteTwin(input: TasteTwinInput, options: TasteTwinOptions = {}): TasteTwinReport {
  const mineSide = readSide(input?.mine);
  const theirsSide = readSide(input?.theirs);
  const mine = mineSide.repos;
  const theirs = theirsSide.repos;
  let listCount = 0;
  if (options.excludeCuratedLists ?? true) {
    // What one side recognizes as a list leaves both, or it would only count against the match.
    for (const key of new Set([...mineSide.lists, ...theirsSide.lists])) {
      const inMine = mine.delete(key);
      const inTheirs = theirs.delete(key);
      if (inMine || inTheirs) listCount += 1;
    }
  }

  const maxRepos = limitOf(options.maxRepos, 50, 200);
  const maxTopics = limitOf(options.maxTopics, 8, 50);
  const maxSuggestions = limitOf(options.maxSuggestions, 9, 50);
  const twinLogin = parseTasteTwinLogin(options.twinLogin);

  const sharedKeys = new Set<string>();
  const shared: TasteTwinRepo[] = [];
  const onlyMine: TasteTwinRepo[] = [];
  for (const [key, repo] of mine) {
    const other = theirs.get(key);
    if (other) {
      sharedKeys.add(key);
      shared.push(fillFrom(repo, other));
    } else {
      onlyMine.push(repo);
    }
  }
  const onlyTheirs = [...theirs].filter(([key]) => !sharedKeys.has(key)).map(([, repo]) => repo);

  // Each side is judged by its own data: topics borrowed from the other one would always match.
  const mineTopics = countTopics(mine.values());
  const theirsTopics = countTopics(theirs.values());
  const comparable = mine.size > 0 && theirs.size > 0;
  // With only a few topics known, they say little about the whole list.
  const hasTopics =
    comparable && mineTopics.total * 5 >= mine.size && theirsTopics.total * 5 >= theirs.size;

  let score: number | null = null;
  let starMatch: number | null = null;
  let topicMatch: number | null = null;
  if (comparable) {
    const equal = shared.length === mine.size && shared.length === theirs.size;
    const starRatio = shared.length / Math.sqrt(mine.size * theirs.size);
    const topicRatio = hasTopics ? cosine(mineTopics.counts, theirsTopics.counts) : null;
    const ratio =
      topicRatio === null ? starRatio : STAR_WEIGHT * starRatio + TOPIC_WEIGHT * topicRatio;
    starMatch = percentOf(starRatio);
    topicMatch = topicRatio === null ? null : percentOf(topicRatio);
    score = equal ? 100 : Math.min(99, percentOf(ratio));
  }
  const level = score === null ? null : LEVELS.find(([least]) => score >= least)![1];

  const topics: TasteTwinTopic[] = [];
  if (hasTopics) {
    for (const topic of new Set([...mineTopics.counts.keys(), ...theirsTopics.counts.keys()])) {
      const inMine = mineTopics.counts.get(topic) ?? 0;
      const inTheirs = theirsTopics.counts.get(topic) ?? 0;
      topics.push({
        topic,
        mine: inMine,
        theirs: inTheirs,
        mineShare: inMine / mineTopics.total,
        theirsShare: inTheirs / theirsTopics.total,
      });
    }
  }
  const rankTopics = (items: TasteTwinTopic[], weightOf: (item: TasteTwinTopic) => number) =>
    items.sort((a, b) => weightOf(b) - weightOf(a) || compare(a.topic, b.topic));
  const mostlyMine = rankTopics(
    topics.filter((t) => t.mine >= MIN_TOPIC_COUNT && t.mineShare >= DOMINANCE * t.theirsShare),
    (t) => t.mineShare - t.theirsShare,
  );
  const mostlyTheirs = rankTopics(
    topics.filter((t) => t.theirs >= MIN_TOPIC_COUNT && t.theirsShare >= DOMINANCE * t.mineShare),
    (t) => t.theirsShare - t.mineShare,
  );
  const oneSided = new Set([...mostlyMine, ...mostlyTheirs]);
  const bothSides = rankTopics(
    topics.filter((t) => t.mine > 0 && t.theirs > 0 && !oneSided.has(t)),
    (t) => Math.min(t.mineShare, t.theirsShare),
  );

  const liked = new Map<string, number>();
  for (const [topic, count] of mineTopics.counts) {
    if (count >= MIN_TOPIC_COUNT) liked.set(topic, count / mineTopics.total);
  }
  const foreign = new Map(mostlyTheirs.map((t) => [t.topic, t.theirsShare]));
  for (const topic of foreign.keys()) liked.delete(topic);

  return {
    twinLogin,
    mineCount: mine.size,
    theirsCount: theirs.size,
    sharedCount: shared.length,
    onlyMineCount: onlyMine.length,
    onlyTheirsCount: onlyTheirs.length,
    malformedCount: mineSide.malformed + theirsSide.malformed,
    duplicateCount: mineSide.duplicates + theirsSide.duplicates,
    listCount,
    score,
    starMatch,
    topicMatch,
    level,
    smallSample: comparable && Math.min(mine.size, theirs.size) < SMALL_SAMPLE,
    shared: rankBy(shared, rarityOf).slice(0, maxRepos),
    onlyMine: rankBy(onlyMine, rarityOf).slice(0, maxRepos),
    onlyTheirs: rankBy(onlyTheirs, rarityOf).slice(0, maxRepos),
    topics: {
      shared: bothSides.slice(0, maxTopics),
      mostlyMine: mostlyMine.slice(0, maxTopics),
      mostlyTheirs: mostlyTheirs.slice(0, maxTopics),
    },
    explore: comparable ? exploreItems(onlyTheirs, liked, foreign, maxSuggestions) : [],
    follow: comparable ? followItems(theirs, sharedKeys, level, twinLogin, options, maxSuggestions) : [],
  };
}

/* ------------------------------------------------------------------ *
 * Importing a list
 * ------------------------------------------------------------------ */

/** A raw GitHub response with 1,000 stars is about 5 MB. */
export const TASTE_TWIN_MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const TASTE_TWIN_MAX_IMPORT_REPOS = 10_000;

export type TasteTwinImportError = "empty" | "tooLarge" | "invalidJson" | "unknownFormat" | "noRepos";

export interface TasteTwinImport {
  repos: TasteTwinRepoInput[];
  /** Entries without a GitHub repository. */
  skippedCount: number;
  /** The list was longer than the limit; only its start was read. */
  truncated: boolean;
  error?: TasteTwinImportError;
}

type JsonRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One entry of the GitHub API, of an export or just a name. Notes are never read. */
function readJsonEntry(raw: unknown): TasteTwinRepoInput | null {
  if (typeof raw === "string") {
    const fullName = extractGithubRepoFromUrl(raw);
    return fullName ? { fullName } : null;
  }
  if (!isRecord(raw)) return null;
  // `GET /users/{user}/starred` wraps the repository when it is asked for dates.
  const item = isRecord(raw.repo) ? raw.repo : raw;
  let fullName: string | null = null;
  for (const key of ["full_name", "fullName", "nameWithOwner", "repo", "repository", "html_url", "htmlUrl", "url", "link"]) {
    const value = item[key];
    if (typeof value === "string" && value.includes("/")) fullName = extractGithubRepoFromUrl(value);
    if (fullName) break;
  }
  if (!fullName) return null;
  const topics = item.topics ?? item.tags;
  return {
    fullName,
    description: typeof item.description === "string" ? item.description : "",
    language: typeof item.language === "string" ? item.language : "",
    topics: Array.isArray(topics)
      ? topics.filter((topic): topic is string => typeof topic === "string")
      : [],
    stars: starsOf(item.stargazers_count ?? item.stargazerCount ?? item.stars),
    archived: (item.archived ?? item.isArchived) === true,
  };
}

function readJsonList(parsed: unknown): readonly unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (!isRecord(parsed)) return null;
  for (const key of ["stars", "repos", "repositories", "items"]) {
    if (Array.isArray(parsed[key])) return parsed[key];
  }
  return null;
}

/**
 * Reads a pasted list of stars: JSON (of the GitHub API or an export), CSV, Markdown, bookmarks,
 * OPML, or one repository per line. Parses locally and never throws.
 */
export function parseTasteTwinStars(raw: string): TasteTwinImport {
  const failed = (error: TasteTwinImportError, skippedCount = 0): TasteTwinImport => ({
    repos: [],
    skippedCount,
    truncated: false,
    error,
  });
  const text = typeof raw === "string" ? raw.replace(/^\uFEFF/, "").trim() : "";
  if (!text) return failed("empty");
  if (
    text.length > TASTE_TWIN_MAX_IMPORT_BYTES ||
    // UTF-8 needs at most three bytes per UTF-16 unit, so most text needs no exact count.
    (text.length * 3 > TASTE_TWIN_MAX_IMPORT_BYTES &&
      new TextEncoder().encode(text).length > TASTE_TWIN_MAX_IMPORT_BYTES)
  ) {
    return failed("tooLarge");
  }

  const finish = (repos: TasteTwinRepoInput[], skippedCount: number): TasteTwinImport =>
    repos.length === 0
      ? failed("noRepos", skippedCount)
      : {
          repos: repos.slice(0, TASTE_TWIN_MAX_IMPORT_REPOS),
          skippedCount,
          truncated: repos.length > TASTE_TWIN_MAX_IMPORT_REPOS,
        };

  // A Markdown list may start with a link, so a bracket alone does not make it JSON.
  if (text[0] === "{" || (text[0] === "[" && !/^\[[^\]\n]*\]\(/.test(text))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return failed("invalidJson");
    }
    const list = readJsonList(parsed);
    if (!list) return failed("unknownFormat");
    const repos = list.map(readJsonEntry).filter((repo) => repo !== null);
    return finish(repos, list.length - repos.length);
  }

  const imported = parseStarImport(text, {
    maxBytes: TASTE_TWIN_MAX_IMPORT_BYTES,
    maxEntries: 5 * TASTE_TWIN_MAX_IMPORT_REPOS,
    // Everything that starts with a bracket would be taken for JSON.
    ...(text[0] === "[" ? { format: "awesome_markdown" as const } : {}),
  });
  if (!imported.error) {
    return finish(
      imported.entries.map(({ fullName, tags }) => ({ fullName, topics: tags })),
      imported.skippedCount,
    );
  }
  if (imported.error !== STAR_IMPORT_ERROR_CODES.unknownFormat) return failed("tooLarge");

  // One repository per line, optionally as a list and with more text behind it.
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const repos = lines.flatMap((line) => {
    const word = /^(?:[-*+]\s+|\d{1,6}[.)]\s+)?<?([^\s,;<>|]{1,300})/.exec(line)?.[1];
    const fullName = word ? extractGithubRepoFromUrl(word) : null;
    return fullName ? [{ fullName }] : [];
  });
  // "and/or" in running text looks like a name, so most of the lines have to be one.
  return repos.length * 2 >= lines.length && repos.length > 0
    ? finish(repos, lines.length - repos.length)
    : failed("unknownFormat", lines.length);
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

export const TASTE_TWIN_SUMMARY_FORMATS = ["markdown", "text"] as const;
export type TasteTwinSummaryFormat = (typeof TASTE_TWIN_SUMMARY_FORMATS)[number];

export interface TasteTwinSummaryOptions {
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Default: `markdown`. */
  format?: TasteTwinSummaryFormat;
  /** Names both people. Without it, the summary is anonymous. */
  includeLogins?: boolean;
  myLogin?: string;
  /** Names repositories that are kept in the app but not starred on GitHub. */
  includeLocalOnly?: boolean;
  /** Most repositories per section, 1 to 50. Default: 8. */
  maxRepos?: number;
}

export interface TasteTwinCopy {
  locale: SupportedLocale;
  title: string;
  me: string;
  twin: string;
  affinity: string;
  levels: Record<TasteTwinLevel, string>;
  starMatch: string;
  topicMatch: string;
  noTopics: string;
  smallSample: string;
  repos: string;
  sharedRepos: string;
  treasures: string;
  onlyOf: (who: string) => string;
  sharedTopics: string;
  topicsOf: (who: string) => string;
  explore: string;
  more: (count: string) => string;
  withheld: (count: string) => string;
  notComparable: string;
  footer: string;
}

const COPY: Record<SupportedLocale, Omit<TasteTwinCopy, "locale">> = {
  "zh-TW": {
    title: "品味雙生",
    me: "我",
    twin: "對方",
    affinity: "契合度",
    levels: { twin: "品味雙生", close: "相當接近", some: "部分重疊", distant: "各有所好" },
    starMatch: "星標相似度",
    topicMatch: "主題相似度",
    noTopics: "其中一方缺少主題資料，因此只比較共同的專案。",
    smallSample: "專案數不多，分數僅供參考。",
    repos: "專案",
    sharedRepos: "共同專案",
    treasures: "共同珍藏",
    onlyOf: (who) => `只有${who}收藏`,
    sharedTopics: "共同主題",
    topicsOf: (who) => `${who}更關注的主題`,
    explore: "值得探索",
    more: (count) => `另有 ${count} 個`,
    withheld: (count) => `已省略 ${count} 個只存在本機的專案`,
    notComparable: "其中一方沒有可比較的專案。",
    footer: "由 Asterism 在本機產生，不含私人筆記。",
  },
  "zh-CN": {
    title: "品味双生",
    me: "我",
    twin: "对方",
    affinity: "契合度",
    levels: { twin: "品味双生", close: "相当接近", some: "部分重叠", distant: "各有所好" },
    starMatch: "星标相似度",
    topicMatch: "主题相似度",
    noTopics: "其中一方缺少主题数据，因此只比较共同的项目。",
    smallSample: "项目数不多，分数仅供参考。",
    repos: "项目",
    sharedRepos: "共同项目",
    treasures: "共同珍藏",
    onlyOf: (who) => `只有${who}收藏`,
    sharedTopics: "共同主题",
    topicsOf: (who) => `${who}更关注的主题`,
    explore: "值得探索",
    more: (count) => `另有 ${count} 个`,
    withheld: (count) => `已省略 ${count} 个只存在本机的项目`,
    notComparable: "其中一方没有可比较的项目。",
    footer: "由 Asterism 在本机生成，不含私人笔记。",
  },
  en: {
    title: "Taste Twin",
    me: "Me",
    twin: "The other curator",
    affinity: "Affinity",
    levels: { twin: "Taste twins", close: "Close match", some: "Some overlap", distant: "Different tastes" },
    starMatch: "Star match",
    topicMatch: "Topic match",
    noTopics: "One side has too few topics, so only shared repositories count.",
    smallSample: "There are few repositories, so take the score as a hint.",
    repos: "Repositories",
    sharedRepos: "Shared repositories",
    treasures: "Shared treasures",
    onlyOf: (who) => `Only starred by: ${who}`,
    sharedTopics: "Shared topics",
    topicsOf: (who) => `Topics leaning to: ${who}`,
    explore: "Worth exploring",
    more: (count) => `And ${count} more`,
    withheld: (count) => `Left out because they are only kept locally: ${count}`,
    notComparable: "One side has no repositories to compare.",
    footer: "Made locally with Asterism. Private notes are never included.",
  },
  ja: {
    title: "テイストツイン",
    me: "自分",
    twin: "相手",
    affinity: "相性",
    levels: { twin: "好みが瓜二つ", close: "かなり近い", some: "一部が重なる", distant: "好みは別々" },
    starMatch: "スターの一致度",
    topicMatch: "トピックの一致度",
    noTopics: "片方のトピック情報が足りないため、共通のプロジェクトだけで比較しています。",
    smallSample: "プロジェクト数が少ないため、スコアは目安です。",
    repos: "プロジェクト",
    sharedRepos: "共通のプロジェクト",
    treasures: "共通のお気に入り",
    onlyOf: (who) => `${who}だけのスター`,
    sharedTopics: "共通のトピック",
    topicsOf: (who) => `${who}が重視するトピック`,
    explore: "見てみたいプロジェクト",
    more: (count) => `ほか ${count} 件`,
    withheld: (count) => `この端末だけに保存している ${count} 件は省略しました`,
    notComparable: "片方に比較できるプロジェクトがありません。",
    footer: "Asterism が端末内で作成しました。個人メモは含まれません。",
  },
  ko: {
    title: "취향 쌍둥이",
    me: "나",
    twin: "상대",
    affinity: "취향 일치도",
    levels: { twin: "취향 쌍둥이", close: "꽤 비슷함", some: "일부 겹침", distant: "서로 다른 취향" },
    starMatch: "스타 일치도",
    topicMatch: "토픽 일치도",
    noTopics: "한쪽의 토픽 정보가 부족해 공통 프로젝트만 비교했습니다.",
    smallSample: "프로젝트 수가 적어 점수는 참고용입니다.",
    repos: "프로젝트",
    sharedRepos: "공통 프로젝트",
    treasures: "함께 아끼는 프로젝트",
    onlyOf: (who) => `${who}만 스타한 프로젝트`,
    sharedTopics: "공통 토픽",
    topicsOf: (who) => `${who} 쪽이 더 관심 있는 토픽`,
    explore: "살펴볼 만한 프로젝트",
    more: (count) => `외 ${count}개`,
    withheld: (count) => `이 기기에만 보관한 프로젝트 ${count}개는 제외했습니다`,
    notComparable: "한쪽에 비교할 프로젝트가 없습니다.",
    footer: "Asterism이 기기에서 만들었습니다. 비공개 메모는 포함되지 않습니다.",
  },
};

/** Labels of the report; anything but the five languages reads English. */
export function getTasteTwinCopy(locale?: string): TasteTwinCopy {
  const resolved = normalizeLocale(locale, "en");
  return { locale: resolved, ...COPY[resolved] };
}

/** Thousands separators, without depending on the machine. */
const formatCount = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const escapeMarkdown = (text: string): string => text.replace(/[\\`*_[\]<>|~#]/g, "\\$&");

/** A name or topic can be shaped like a credential in a list from elsewhere. */
const isPublicText = (text: string): boolean => redactForPublic(text) === text;

/**
 * A summary to share. It names nobody and leaves out what is only kept locally, unless asked to.
 * Suggestions of people are never part of it.
 */
export function renderTasteTwinSummary(
  report: TasteTwinReport,
  options: TasteTwinSummaryOptions = {},
): string {
  const t = getTasteTwinCopy(options.locale);
  const markdown = options.format !== "text";
  const limit = limitOf(options.maxRepos, 8, 50);
  const escape = markdown ? escapeMarkdown : (text: string) => text;
  const nameOf = (login: string | null | undefined, fallback: string) => {
    const valid = options.includeLogins ? parseTasteTwinLogin(login) : null;
    return valid && isPublicText(valid) ? `@${valid}` : fallback;
  };
  const me = nameOf(options.myLogin, t.me);
  const twin = nameOf(report.twinLogin, t.twin);

  const lines: string[] = [];
  const heading = (text: string) => {
    if (lines.length > 0) lines.push("");
    lines.push(markdown ? `${lines.length > 0 ? "##" : "#"} ${text}` : text);
    if (markdown) lines.push("");
  };
  const item = (text: string) => lines.push(`- ${text}`);
  const colon = t.locale === "en" || t.locale === "ko" ? ": " : "：";
  const fact = (label: string, value: string) => item(`${label}${colon}${value}`);

  heading(t.title);
  if (report.score === null || report.level === null) {
    item(t.notComparable);
  } else {
    fact(t.affinity, `${report.score}/100 (${t.levels[report.level]})`);
    fact(t.starMatch, `${report.starMatch}%`);
    if (report.topicMatch !== null) fact(t.topicMatch, `${report.topicMatch}%`);
    else item(t.noTopics);
    if (report.smallSample) item(t.smallSample);
  }
  fact(`${t.repos} (${me})`, formatCount(report.mineCount));
  fact(`${t.repos} (${twin})`, formatCount(report.theirsCount));
  fact(t.sharedRepos, formatCount(report.sharedCount));

  const repoSection = (title: string, repos: readonly TasteTwinRepo[], total: number) => {
    if (repos.length === 0) return;
    const visible = repos.filter(
      (repo) => (options.includeLocalOnly || !repo.localOnly) && isPublicText(repo.fullName),
    );
    const withheld = options.includeLocalOnly ? 0 : repos.filter((repo) => repo.localOnly).length;
    heading(title);
    for (const { fullName, stars } of visible.slice(0, limit)) {
      const url = `https://github.com/${fullName}`;
      const link = markdown ? `[${escape(fullName)}](${url})` : `${fullName} (${url})`;
      item(stars === null ? link : `${link} · ★ ${formatCount(stars)}`);
    }
    const more = total - Math.min(visible.length, limit) - withheld;
    if (more > 0) item(t.more(formatCount(more)));
    if (withheld > 0) item(t.withheld(formatCount(withheld)));
  };
  const topicSection = (title: string, topics: readonly TasteTwinTopic[]) => {
    const names = topics.map(({ topic }) => topic).filter(isPublicText);
    if (names.length === 0) return;
    heading(title);
    item(names.map(escape).join(", "));
  };
  repoSection(t.treasures, report.shared, report.sharedCount);
  topicSection(t.sharedTopics, report.topics.shared);
  topicSection(t.topicsOf(me), report.topics.mostlyMine);
  topicSection(t.topicsOf(twin), report.topics.mostlyTheirs);
  repoSection(t.onlyOf(me), report.onlyMine, report.onlyMineCount);
  repoSection(t.onlyOf(twin), report.onlyTheirs, report.onlyTheirsCount);
  repoSection(t.explore, report.explore, report.explore.length);
  lines.push("", markdown ? `_${t.footer}_` : t.footer);
  return `${lines.join("\n")}\n`;
}
