/**
 * GitHub Star Lists importer: turns named star lists into library entries, with the list names
 * as tags.
 *
 * It reads what GitHub's GraphQL API returns for `viewer { lists }`, JSON exports that group
 * repositories by list or name the lists of each repository, CSV and Markdown. The two-way sync
 * of lists with local collections is a different feature and lives in `githubListsSync.ts`.
 *
 * Pure and deterministic: no DOM, no I/O, no clock, and nothing here throws on bad input.
 * - Input is bounded in bytes, lists and memberships before anything is built from it.
 * - Every regex is linear, so a hostile file cannot stall the page.
 * - Only `owner/repo` on github.com survives, and links are rebuilt from the validated name.
 * - Archived, malformed and credential-shaped entries are counted, never repeated: a result
 *   holds no text of a skipped entry.
 * - Names from the input are only used as `Map` and `Set` keys, so a list called `__proto__`
 *   is a list like any other.
 */
import { redactCredentialShapes } from "./awesomeExport.ts";
import { extractGitHubRepoFromBookmarkUrl } from "./bookmarkImporter.ts";
import { mayContainSecret } from "./gistSync.ts";
import { normalizeStarListName, type GithubStarList } from "./githubListsSync.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { parseDelimitedText } from "./starImporter.ts";

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

export const STAR_LISTS_MAX_BYTES = 5 * 1024 * 1024;
/** GitHub allows 32 lists per account; exports of other tools may hold more. */
export const STAR_LISTS_MAX_LISTS = 200;
/** Repositories counted once per list they are in. */
export const STAR_LISTS_MAX_MEMBERSHIPS = 10_000;
export const STAR_LIST_MAX_NAME_LENGTH = 80;
export const STAR_LIST_MAX_TAG_LENGTH = 48;

/** Wrappers and connections nest about seven levels deep; anything deeper is not an export. */
const MAX_JSON_DEPTH = 12;
/** GitHub names stay well below this, so longer text is not worth checking. */
const MAX_REFERENCE_LENGTH = 2_048;

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export type StarListsFormat = "json" | "csv" | "markdown";

export type StarListsErrorCode =
  | "empty"
  | "too_large"
  | "invalid_json"
  /** Not a single repository was found, not even a skipped one. */
  | "no_repos"
  /** Repositories were found, but every one of them was skipped. */
  | "all_skipped";

/** One library entry, for the comparison. */
export interface StarListsLibraryEntry {
  fullName: string;
  tags?: readonly string[];
}

export interface StarListsOptions {
  /** What the library holds already. */
  library?: Iterable<StarListsLibraryEntry>;
  maxLists?: number;
  maxMemberships?: number;
}

export interface StarListsRepo {
  /** `owner/repo` with the casing of its first mention. */
  fullName: string;
  owner: string;
  repo: string;
  /** Always `https://github.com/owner/repo`. */
  url: string;
  inLibrary: boolean;
  /** Tags the library has for it. */
  libraryTags: string[];
  /** Ids of the lists it is in, in the order of `lists`. */
  listIds: string[];
}

export interface StarListsList {
  /** Stable for the same input. */
  id: string;
  /** Empty for repositories that are in no named list. */
  name: string;
  /** Proposed tag; empty when the name has no letter or digit, such as a lone emoji. */
  tag: string;
  isPrivate: boolean;
  /** The source did not hold every repository of this list. */
  incomplete: boolean;
  /** Lowercased full names, in list order. They point into `repos`. */
  repoKeys: string[];
}

export interface StarListsSkipped {
  archived: number;
  invalid: number;
  /** Repositories and list names that look like a token or a password. */
  credentials: number;
}

export interface StarListsPreview {
  ok: true;
  format: StarListsFormat | "github";
  lists: StarListsList[];
  /** Every repository once, in first-seen order. */
  repos: StarListsRepo[];
  newCount: number;
  inLibraryCount: number;
  /** Repositories in more than one list. */
  sharedCount: number;
  /** Repeated mentions inside one list. */
  duplicateCount: number;
  skipped: StarListsSkipped;
  /** The input was longer than the limits; only its start was read. */
  truncated: boolean;
}

export interface StarListsFailure {
  ok: false;
  error: StarListsErrorCode;
  skipped: StarListsSkipped;
}

export type StarListsResult = StarListsPreview | StarListsFailure;

/* ------------------------------------------------------------------ *
 * Names
 * ------------------------------------------------------------------ */

const repoKeyOf = (fullName: string): string => fullName.toLowerCase();

const looksLikeCredential = (text: string): boolean =>
  mayContainSecret(text) && redactCredentialShapes(text) !== text;

/** Never cuts through a character that takes two code units. */
function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  return chars.length <= maxLength ? text : `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

/** Hidden characters and direction overrides could make two names look the same. */
const HIDDEN_CHARS =
  /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

function cleanListName(value: string): string {
  const text = value
    .slice(0, MAX_REFERENCE_LENGTH)
    .normalize("NFC")
    .replace(HIDDEN_CHARS, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  return shorten(text, STAR_LIST_MAX_NAME_LENGTH);
}

/**
 * The tag for a list name: lower case, with dashes between words. Letters of every script stay,
 * and so do the signs that tell `C++`, `C#` and `Node.js` apart. Emoji are dropped.
 */
export function starListTag(name: string): string {
  const slug = name
    .slice(0, MAX_REFERENCE_LENGTH)
    .normalize("NFKC")
    .toLowerCase()
    // Lower case can leave a sequence behind that has a composed form.
    .normalize("NFC")
    // Joiners, emoji styles and keycaps are not part of a word.
    .replace(/[\u200c\u200d\ufe00-\ufe0f\u20e3]/g, "")
    .replace(HIDDEN_CHARS, "")
    .replace(/[^\p{L}\p{M}\p{N}.+#_]+/gu, "-");
  const words = slug
    .split("-")
    // A leading "#" only marks a tag; signs without a word say nothing.
    .map((word) => word.replace(/^#+/, ""))
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  const tag = words.join("-");
  if (tag.length <= STAR_LIST_MAX_TAG_LENGTH) return tag;
  let short = "";
  for (const char of tag) {
    if (short.length + char.length > STAR_LIST_MAX_TAG_LENGTH) break;
    short += char;
  }
  return short.replace(/-+$/, "");
}

type Reference = { fullName: string; owner: string; repo: string } | "invalid" | "credentials";

/** Reads `owner/repo` or a github.com address. Everything else is refused. */
function readReference(raw: string): Reference {
  const text = raw.trim();
  if (!text || text.length > MAX_REFERENCE_LENGTH) return "invalid";
  // `https://user:token@github.com/…` hides a password in the address.
  if (/^[a-z][a-z0-9+.-]{0,20}:\/\/[^/?#]*@/i.test(text) || looksLikeCredential(text)) {
    return "credentials";
  }
  const url = /^https?:\/\//i.test(text)
    ? text
    : /^(?:www\.)?github\.com\//i.test(text)
      ? `https://${text}`
      : /^[^/\s?#%\\:@]+\/[^/\s?#%\\:@]+$/.test(text)
        ? `https://github.com/${text}`
        : "";
  const found = url ? extractGitHubRepoFromBookmarkUrl(url) : null;
  return found ? { fullName: found.fullName, owner: found.owner, repo: found.repo } : "invalid";
}

/* ------------------------------------------------------------------ *
 * Readers: every format becomes a list of raw lists
 * ------------------------------------------------------------------ */

interface RawRepo {
  ref: string;
  archived: boolean;
}

interface RawList {
  name: string;
  isPrivate: boolean;
  incomplete: boolean;
  repos: RawRepo[];
}

/** Collects memberships by list name, for formats that name the list of each repository. */
class ListCollector {
  private readonly byName = new Map<string, RawList>();

  list(name: string): RawList {
    let list = this.byName.get(name);
    if (!list) {
      list = { name, isPrivate: false, incomplete: false, repos: [] };
      this.byName.set(name, list);
    }
    return list;
  }

  /** Lists without a repository say nothing worth importing. */
  get lists(): RawList[] {
    return [...this.byName.values()].filter((list) => list.repos.length > 0);
  }
}

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** An own property, so that a key such as `constructor` never reads the prototype. */
const own = (record: JsonRecord, key: string): unknown =>
  Object.hasOwn(record, key) ? record[key] : undefined;

const REPO_NAME_KEYS = ["nameWithOwner", "full_name", "fullName", "repo", "repository"];
const REPO_URL_KEYS = ["html_url", "htmlUrl", "url", "link"];
const MEMBER_KEYS = ["items", "repos", "repositories", "repoFullNames", "stars", "starred"];
const LIST_NAME_KEYS = ["name", "title", "list"];
const LISTS_OF_REPO_KEYS = ["lists", "list", "listNames", "list_names", "starLists", "star_lists"];
const WRAPPER_KEYS = [
  "data",
  "viewer",
  "user",
  "lists",
  "starLists",
  "star_lists",
  "userLists",
  "starCollections",
  "collections",
  "nodes",
  "edges",
  "node",
  ...MEMBER_KEYS,
];

/** The elements of an array or of a GraphQL connection; null for anything else. */
function elementsOf(value: unknown): readonly unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;
  const nodes = own(value, "nodes");
  if (Array.isArray(nodes)) return nodes;
  const edges = own(value, "edges");
  if (!Array.isArray(edges)) return null;
  return edges.map((edge) => (isRecord(edge) ? own(edge, "node") : null));
}

function membersOf(record: JsonRecord): { members: readonly unknown[]; incomplete: boolean } | null {
  for (const key of MEMBER_KEYS) {
    const value = own(record, key);
    const members = elementsOf(value);
    if (!members) continue;
    const info = isRecord(value) ? own(value, "pageInfo") : null;
    return { members, incomplete: isRecord(info) && own(info, "hasNextPage") === true };
  }
  return null;
}

function repoNameOf(record: JsonRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = own(record, key);
    if (typeof value === "string" && value.includes("/")) return value;
  }
  return "";
}

function rawRepoOf(value: unknown): RawRepo {
  if (typeof value === "string") return { ref: value, archived: false };
  if (!isRecord(value)) return { ref: "", archived: false };
  // `GET /user/starred` wraps the repository when it is asked for dates.
  const wrapped = own(value, "repo") ?? own(value, "repository") ?? own(value, "node");
  const record = isRecord(wrapped) ? wrapped : value;
  return {
    ref: repoNameOf(record, REPO_NAME_KEYS) || repoNameOf(record, REPO_URL_KEYS),
    archived: (own(record, "isArchived") ?? own(record, "archived")) === true,
  };
}

function listNamesOf(value: unknown): string[] {
  if (!isRecord(value)) return [];
  for (const key of LISTS_OF_REPO_KEYS) {
    const found = own(value, key);
    const items = typeof found === "string" ? [found] : (elementsOf(found) ?? []);
    const names = items.flatMap((item) => {
      const name = isRecord(item) ? own(item, "name") : item;
      return typeof name === "string" && name.trim() ? [name] : [];
    });
    if (names.length > 0) return names;
  }
  return [];
}

function listOf(value: unknown): RawList | null {
  if (!isRecord(value)) return null;
  const nameKey = LIST_NAME_KEYS.find((key) => typeof own(value, key) === "string");
  // A repository has a name as well. An address says nothing: lists have pages of their own.
  if (!nameKey || repoNameOf(value, REPO_NAME_KEYS)) return null;
  const found = membersOf(value);
  if (!found) return null;
  return {
    name: String(own(value, nameKey)),
    isPrivate: (own(value, "isPrivate") ?? own(value, "private")) === true,
    incomplete: found.incomplete,
    repos: found.members.map(rawRepoOf),
  };
}

const hasRepos = (lists: readonly RawList[]): boolean =>
  lists.some(({ repos }) => repos.some(({ ref }) => ref.includes("/")));

/** Finds the lists wherever an export keeps them; null when there is nothing like a list. */
function readJsonLists(value: unknown, depth = 0): RawList[] | null {
  if (depth > MAX_JSON_DEPTH) return null;
  if (Array.isArray(value)) {
    const lists: RawList[] = [];
    const loose = new ListCollector();
    for (const item of value) {
      const list = listOf(item);
      if (list) {
        lists.push(list);
        continue;
      }
      const repo = rawRepoOf(item);
      if (!repo.ref && isRecord(item)) {
        // One page of several, or an edge around a list.
        const nested = readJsonLists(item, depth + 1);
        if (nested) {
          lists.push(...nested);
          continue;
        }
      }
      const names = listNamesOf(item);
      for (const name of names.length > 0 ? names : [""]) loose.list(name).repos.push(repo);
    }
    const all = [...lists, ...loose.lists];
    return all.length > 0 ? all : null;
  }
  if (!isRecord(value)) return null;

  const single = listOf(value);
  if (single) return [single];
  let fallback: RawList[] | null = null;
  for (const key of WRAPPER_KEYS) {
    const found = readJsonLists(own(value, key), depth + 1);
    if (found && hasRepos(found)) return found;
    fallback ??= found;
  }
  // `{ "My list": ["owner/repo", …] }`
  const named = Object.entries(value).flatMap(([name, items]): RawList[] =>
    Array.isArray(items)
      ? [{ name, isPrivate: false, incomplete: false, repos: items.map(rawRepoOf) }]
      : [],
  );
  return hasRepos(named) ? named : (fallback ?? (named.length > 0 ? named : null));
}

/** Splits `{…}{…}`, which `gh api graphql --paginate` prints: one document per page. */
function splitJsonDocuments(text: string): string[] {
  const documents: string[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "{" || char === "[") depth++;
    else if ((char === "}" || char === "]") && --depth === 0) {
      documents.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (text.slice(start).trim()) documents.push(text.slice(start));
  return documents;
}

function parseJson(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    const documents = splitJsonDocuments(text);
    if (documents.length < 2) return null;
    try {
      return { value: documents.map((document): unknown => JSON.parse(document)) };
    } catch {
      return null;
    }
  }
}

const CSV_REPO_HEADERS = [
  "full_name",
  "fullname",
  "namewithowner",
  "name_with_owner",
  "repo",
  "repository",
  "html_url",
  "url",
  "link",
];
const CSV_LIST_HEADERS = [
  "list",
  "lists",
  "list_name",
  "listname",
  "star_list",
  "star_lists",
  "collection",
  "collections",
  "folder",
  "group",
  "category",
];
const CSV_ARCHIVED_HEADERS = ["archived", "is_archived", "isarchived"];

const isRepo = (text: string | undefined): boolean =>
  text !== undefined && typeof readReference(text) === "object";

/** Null when the text is not a table with a column of repositories. */
function readCsvLists(text: string): RawList[] | null {
  const firstLine = text.slice(0, 10_000).split(/\r?\n/, 1)[0];
  // Spreadsheets write semicolons where the comma is the decimal sign.
  const delimiter = ["\t", ",", ";"].find((sign) => firstLine.includes(sign));
  const headerOf = (cell: string) => cell.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!delimiter) {
    // One column: only a header tells it from Markdown.
    if (!CSV_REPO_HEADERS.includes(headerOf(firstLine.replace(/^"|"$/g, "")))) return null;
  }
  const rows = parseDelimitedText(text, delimiter ?? ",").filter((row) =>
    row.some((cell) => cell.trim() !== ""),
  );
  const header = (rows[0] ?? []).map(headerOf);
  const columnOf = (names: readonly string[]) => header.findIndex((cell) => names.includes(cell));
  let repoColumn = CSV_REPO_HEADERS.map((name) => header.indexOf(name)).find((i) => i >= 0) ?? -1;
  let listColumn = columnOf(CSV_LIST_HEADERS);
  const archivedColumn = columnOf(CSV_ARCHIVED_HEADERS);
  let body = rows.slice(1);
  if (repoColumn < 0) {
    // Without a header: the repository and its list, in either order.
    repoColumn = (rows[0] ?? []).slice(0, 2).findIndex(isRepo);
    if (repoColumn < 0) return null;
    listColumn = repoColumn === 0 ? 1 : 0;
    body = rows;
  }
  const collector = new ListCollector();
  for (const row of body) {
    const names = (row[listColumn] ?? "")
      .split(delimiter === ";" ? "|" : ";")
      .map((name) => name.trim())
      .filter(Boolean);
    const repo: RawRepo = {
      ref: row[repoColumn] ?? "",
      archived: /^(?:true|yes|1)$/i.test((row[archivedColumn] ?? "").trim()),
    };
    for (const name of names.length > 0 ? names : [""]) collector.list(name).repos.push(repo);
  }
  return collector.lists;
}

const URL_RE = /https?:\/\/[^\s<>()[\]"'`|\\]+/gi;
const BULLET_RE = /^\s{0,40}(?:[-*+]|\d{1,6}[.)])\s+(?:\[[ xX]\]\s+)?/;
/** A bare name has to stand alone: "and/or" in a sentence is not a repository. */
const BARE_NAME_RE = /^[`*_]{0,3}([A-Za-z0-9-]{1,39}\/[\w.-]{1,100}?)[`*_]{0,3}(?:$|\s*[,:|–—]|\s+-\s)/;

/** `[text](url)` and emphasis become plain text. */
const plainHeading = (text: string): string =>
  text
    .replace(/!?\[([^[\]]*)\]\([^()]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+#+\s*$/, "")
    .trim();

/** Every heading (or line in bold) starts a list; each repository linked below belongs to it. */
function readMarkdownLists(text: string): RawList[] {
  const collector = new ListCollector();
  let name = "";
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.slice(0, 100_000).trim();
    if (!trimmed) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(trimmed)?.[1] ?? /^\*\*([^*]+)\*\*:?$/.exec(trimmed)?.[1];
    if (heading !== undefined) {
      name = plainHeading(heading.slice(0, MAX_REFERENCE_LENGTH));
      continue;
    }
    const urls = (trimmed.match(URL_RE) ?? []).map((url) =>
      // Cut first: a long run of dots would be scanned again from each of them.
      url.slice(0, MAX_REFERENCE_LENGTH).replace(/[.,;:!?*_]+$/, ""),
    );
    const add = (ref: string) => collector.list(name).repos.push({ ref, archived: false });
    if (urls.length > 0) {
      const repos = urls.filter((url) => readReference(url) !== "invalid");
      // Badges and homepages next to a repository are not entries of their own.
      if (repos.length > 0) repos.forEach(add);
      else if (BULLET_RE.test(trimmed)) add(urls[0]);
      continue;
    }
    const rest = trimmed.replace(BULLET_RE, "");
    const bare = BARE_NAME_RE.exec(rest)?.[1];
    if (bare && (rest !== trimmed || rest === bare)) add(bare);
    else if (rest !== trimmed && looksLikeCredential(rest)) add(rest);
  }
  return collector.lists;
}

/* ------------------------------------------------------------------ *
 * Preview
 * ------------------------------------------------------------------ */

const NOTHING_SKIPPED: StarListsSkipped = { archived: 0, invalid: 0, credentials: 0 };

const fail = (error: StarListsErrorCode, skipped = NOTHING_SKIPPED): StarListsFailure => ({
  ok: false,
  error,
  skipped: { ...skipped },
});

const limitOf = (value: number | undefined, max: number): number =>
  value !== undefined && Number.isFinite(value) ? Math.min(max, Math.max(1, Math.floor(value))) : max;

function buildPreview(
  rawLists: readonly RawList[],
  format: StarListsPreview["format"],
  options: StarListsOptions,
): StarListsResult {
  const maxLists = limitOf(options.maxLists, STAR_LISTS_MAX_LISTS);
  let budget = limitOf(options.maxMemberships, STAR_LISTS_MAX_MEMBERSHIPS);
  const library = new Map<string, readonly string[]>();
  for (const { fullName, tags } of options.library ?? []) {
    if (typeof fullName === "string") library.set(repoKeyOf(fullName.trim()), tags ?? []);
  }

  const skipped = { ...NOTHING_SKIPPED };
  const lists = new Map<string, { list: StarListsList; keys: Set<string> }>();
  const repos = new Map<string, StarListsRepo>();
  let duplicateCount = 0;
  let truncated = false;

  for (const raw of rawLists) {
    let name = cleanListName(raw.name);
    if (name && looksLikeCredential(raw.name.slice(0, MAX_REFERENCE_LENGTH))) {
      skipped.credentials++;
      name = "";
    }
    // Two lists that only differ in case or spacing are one list.
    const listKey = normalizeStarListName(name);
    let target = lists.get(listKey);
    for (const { ref, archived } of raw.repos) {
      if (budget <= 0) {
        truncated = true;
        break;
      }
      budget--;
      const found = readReference(ref);
      if (typeof found === "string") {
        skipped[found]++;
        continue;
      }
      if (archived) {
        skipped.archived++;
        continue;
      }
      if (!target) {
        if (lists.size >= maxLists) {
          truncated = true;
          break;
        }
        target = {
          list: {
            id: `list-${lists.size + 1}`,
            name,
            tag: starListTag(name),
            isPrivate: false,
            incomplete: false,
            repoKeys: [],
          },
          keys: new Set(),
        };
        lists.set(listKey, target);
      }
      const key = repoKeyOf(found.fullName);
      if (target.keys.has(key)) {
        duplicateCount++;
        continue;
      }
      target.keys.add(key);
      target.list.repoKeys.push(key);
      const known = repos.get(key);
      if (known) known.listIds.push(target.list.id);
      else {
        repos.set(key, {
          ...found,
          url: `https://github.com/${found.fullName}`,
          inLibrary: library.has(key),
          libraryTags: [...(library.get(key) ?? [])],
          listIds: [target.list.id],
        });
      }
    }
    if (target) {
      target.list.isPrivate ||= raw.isPrivate;
      target.list.incomplete ||= raw.incomplete;
    }
  }

  if (repos.size === 0) {
    const { archived, invalid, credentials } = skipped;
    return fail(archived + invalid + credentials > 0 ? "all_skipped" : "no_repos", skipped);
  }
  const all = [...repos.values()];
  const inLibraryCount = all.filter((repo) => repo.inLibrary).length;
  return {
    ok: true,
    format,
    lists: Array.from(lists.values(), ({ list }) => list),
    repos: all,
    newCount: all.length - inLibraryCount,
    inLibraryCount,
    sharedCount: all.filter((repo) => repo.listIds.length > 1).length,
    duplicateCount,
    skipped,
    truncated,
  };
}

/** True above the limit; most text needs no exact count, as UTF-8 takes 1 to 3 bytes per unit. */
export function exceedsStarListsLimit(text: string): boolean {
  if (text.length > STAR_LISTS_MAX_BYTES) return true;
  if (text.length * 3 <= STAR_LISTS_MAX_BYTES) return false;
  return new TextEncoder().encode(text).length > STAR_LISTS_MAX_BYTES;
}

/** Reads a pasted or uploaded export. Parses locally and never throws. */
export function parseStarLists(raw: string, options: StarListsOptions = {}): StarListsResult {
  if (typeof raw !== "string") return fail("empty");
  if (exceedsStarListsLimit(raw)) return fail("too_large");
  const text = raw.replace(/^\ufeff/, "").trim();
  if (!text) return fail("empty");

  // A Markdown list may start with a link or a checkbox, so a bracket alone is not JSON.
  if (text[0] === "{" || (text[0] === "[" && !/^\[[^\]\n]*\]\(/.test(text))) {
    const parsed = parseJson(text);
    if (!parsed) return fail("invalid_json");
    return buildPreview(readJsonLists(parsed.value) ?? [], "json", options);
  }
  const table = readCsvLists(text);
  if (table) return buildPreview(table, "csv", options);
  return buildPreview(readMarkdownLists(text), "markdown", options);
}

/** The same preview for lists that `fetchGithubStarLists` read. */
export function previewGithubStarLists(
  lists: readonly GithubStarList[],
  options: StarListsOptions & {
    /** Names of lists that were not read to the end. */
    incompleteLists?: readonly string[];
  } = {},
): StarListsResult {
  const incomplete = new Set((options.incompleteLists ?? []).map(normalizeStarListName));
  return buildPreview(
    lists.map((list) => {
      const archived = new Set(list.archivedRepoFullNames ?? []);
      return {
        name: list.name,
        isPrivate: list.isPrivate,
        incomplete: incomplete.has(normalizeStarListName(list.name)),
        repos: list.repoFullNames.map((ref) => ({ ref, archived: archived.has(ref) })),
      };
    }),
    "github",
    options,
  );
}

/* ------------------------------------------------------------------ *
 * Plan
 * ------------------------------------------------------------------ */

/** List id to the lowercased names of the repositories picked in that list. */
export type StarListsSelection = ReadonlyMap<string, ReadonlySet<string>>;

export interface StarListsPlanOptions {
  /** Tags typed by the user, by list id. They are normalized; an empty one adds no tag. */
  tags?: ReadonlyMap<string, string>;
  /** False imports the repositories without tags. Default: true. */
  applyTags?: boolean;
}

export interface StarListsImportEntry {
  fullName: string;
  /** Tags to add; the library's own tags are left out. */
  tags: string[];
}

export interface StarListsPlan {
  /** Only what changes the library. */
  entries: StarListsImportEntry[];
  /** Repositories the library does not have yet. */
  newCount: number;
  /** Repositories it has and that get at least one new tag. */
  taggedCount: number;
  /** Picked, but the library has them with all these tags. */
  unchangedCount: number;
}

/** Every repository of every list. */
export function selectAllStarLists({ lists }: Pick<StarListsPreview, "lists">): StarListsSelection {
  return new Map(lists.map(({ id, repoKeys }) => [id, new Set(repoKeys)]));
}

/** Turns the ticked rows into additions. Nothing in the library is ever removed or replaced. */
export function planStarListsImport(
  preview: Pick<StarListsPreview, "lists" | "repos">,
  selection: StarListsSelection,
  options: StarListsPlanOptions = {},
): StarListsPlan {
  const tagOf = new Map(
    preview.lists.map(({ id, tag }) => {
      const typed = options.tags?.get(id);
      return [id, options.applyTags === false ? "" : typed === undefined ? tag : starListTag(typed)];
    }),
  );
  const plan: StarListsPlan = { entries: [], newCount: 0, taggedCount: 0, unchangedCount: 0 };
  for (const repo of preview.repos) {
    const key = repoKeyOf(repo.fullName);
    const picked = repo.listIds.filter((id) => selection.get(id)?.has(key));
    if (picked.length === 0) continue;
    const known = new Set(repo.libraryTags.map((tag) => tag.trim().toLowerCase()));
    const tags: string[] = [];
    for (const id of picked) {
      const tag = tagOf.get(id);
      if (!tag || known.has(tag)) continue;
      known.add(tag);
      tags.push(tag);
    }
    if (repo.inLibrary && tags.length === 0) {
      plan.unchangedCount++;
      continue;
    }
    if (repo.inLibrary) plan.taggedCount++;
    else plan.newCount++;
    plan.entries.push({ fullName: repo.fullName, tags });
  }
  return plan;
}

/** A collection the user has; a `StarCollection` satisfies this. */
export interface StarListsCollection {
  name: string;
  repoFullNames: readonly string[];
}

export interface StarListsCollectionsOptions {
  /** The collections there are, for the comparison. */
  collections?: Iterable<StarListsCollection>;
  /** Collection names typed by the user, by list id. An empty one leaves the list out. */
  names?: ReadonlyMap<string, string>;
}

/** Repositories to put into one collection, which is created when it does not exist. */
export interface StarListsCollectionAddition {
  /** An existing collection keeps its own spelling. */
  name: string;
  isNew: boolean;
  /** Never empty, and without the members the collection has. */
  repoFullNames: string[];
}

/** What happens to one list. */
export interface StarListsCollectionRow {
  /** Empty when the list becomes no collection. */
  name: string;
  isNew: boolean;
  /** Repositories of the list that the collection lacks, picked or not. */
  missingKeys: ReadonlySet<string>;
  /** Picked repositories that are added. */
  addCount: number;
  /** Picked repositories the collection has already. */
  presentCount: number;
}

export interface StarListsCollectionsPlan {
  additions: StarListsCollectionAddition[];
  /** By list id, for every list of the preview. */
  rows: ReadonlyMap<string, StarListsCollectionRow>;
}

/**
 * Turns the ticked rows into additions to collections named after the lists. A name that is in
 * use, whatever its casing or spacing, means that collection: it gets what it lacks and keeps
 * everything else. Lists with the same name share one collection.
 */
export function planStarListsCollections(
  preview: Pick<StarListsPreview, "lists" | "repos">,
  selection: StarListsSelection,
  options: StarListsCollectionsOptions = {},
): StarListsCollectionsPlan {
  const nameKeyOf = (name: string): string => normalizeStarListName(cleanListName(name));
  const existing = new Map<string, { name: string; members: Set<string> }>();
  for (const { name, repoFullNames } of options.collections ?? []) {
    const key = nameKeyOf(name);
    if (!key || existing.has(key)) continue;
    existing.set(key, {
      name,
      members: new Set(repoFullNames.map((repo) => repoKeyOf(repo.trim()))),
    });
  }
  const fullNames = new Map(preview.repos.map(({ fullName }) => [repoKeyOf(fullName), fullName]));
  const targets = new Map<string, { name: string; isNew: boolean; keys: Set<string> }>();
  const rows = new Map<string, StarListsCollectionRow>();

  for (const list of preview.lists) {
    const wanted = cleanListName(options.names?.get(list.id) ?? list.name);
    const key = nameKeyOf(wanted);
    if (!key) {
      rows.set(list.id, {
        name: "",
        isNew: false,
        missingKeys: new Set(),
        addCount: 0,
        presentCount: 0,
      });
      continue;
    }
    const known = existing.get(key);
    let target = targets.get(key);
    if (!target) {
      target = { name: known?.name ?? wanted, isNew: !known, keys: new Set() };
      targets.set(key, target);
    }
    const picked = selection.get(list.id);
    const missingKeys = new Set(list.repoKeys.filter((repo) => !known?.members.has(repo)));
    let addCount = 0;
    let presentCount = 0;
    for (const repo of list.repoKeys) {
      if (!picked?.has(repo)) continue;
      if (missingKeys.has(repo)) {
        target.keys.add(repo);
        addCount++;
      } else presentCount++;
    }
    rows.set(list.id, {
      name: target.name,
      isNew: target.isNew,
      missingKeys,
      addCount,
      presentCount,
    });
  }

  const additions = Array.from(targets.values()).flatMap(({ name, isNew, keys }) =>
    keys.size > 0
      ? [{ name, isNew, repoFullNames: Array.from(keys, (key) => fullNames.get(key) ?? key) }]
      : [],
  );
  return { additions, rows };
}

/* ------------------------------------------------------------------ *
 * Texts
 * ------------------------------------------------------------------ */

export interface StarListsCopy {
  locale: SupportedLocale;
  lists: string;
  repos: string;
  newRepos: string;
  inLibrary: string;
  /** Stands in for a list without a name. */
  unnamedList: string;
  privateList: string;
  incompleteList: string;
  truncated: string;
  skippedArchived: (count: string) => string;
  skippedInvalid: (count: string) => string;
  skippedCredentials: (count: string) => string;
  shared: (count: string) => string;
  duplicates: (count: string) => string;
  found: (repos: string, lists: string) => string;
  split: (newRepos: string, inLibrary: string) => string;
  errors: Record<StarListsErrorCode, string>;
}

const COPY: Record<SupportedLocale, Omit<StarListsCopy, "locale">> = {
  "zh-TW": {
    lists: "清單",
    repos: "專案",
    newRepos: "新專案",
    inLibrary: "已在星標庫",
    unnamedList: "未分類",
    privateList: "私人",
    incompleteList: "來源只包含這份清單的一部分。",
    truncated: "內容超過上限，只讀取了前面的部分。",
    skippedArchived: (n) => `已略過 ${n} 個封存專案`,
    skippedInvalid: (n) => `已略過 ${n} 筆不是 GitHub 專案的資料`,
    skippedCredentials: (n) => `已略過 ${n} 筆疑似金鑰的內容`,
    shared: (n) => `${n} 個專案同時在多份清單中`,
    duplicates: (n) => `已合併 ${n} 筆重複`,
    found: (repos, lists) => `在 ${lists} 份清單中找到 ${repos} 個專案`,
    split: (added, known) => `${added} 個是新專案，${known} 個已在星標庫`,
    errors: {
      empty: "內容是空的。",
      too_large: "內容超過 5 MiB 上限。",
      invalid_json: "這份 JSON 不完整或已損壞。",
      no_repos: "找不到任何 GitHub 專案。",
      all_skipped: "找到的項目都無法匯入。",
    },
  },
  "zh-CN": {
    lists: "列表",
    repos: "项目",
    newRepos: "新项目",
    inLibrary: "已在星标库",
    unnamedList: "未分类",
    privateList: "私有",
    incompleteList: "来源只包含这个列表的一部分。",
    truncated: "内容超过上限，只读取了前面的部分。",
    skippedArchived: (n) => `已跳过 ${n} 个归档项目`,
    skippedInvalid: (n) => `已跳过 ${n} 条不是 GitHub 项目的数据`,
    skippedCredentials: (n) => `已跳过 ${n} 条疑似密钥的内容`,
    shared: (n) => `${n} 个项目同时在多个列表中`,
    duplicates: (n) => `已合并 ${n} 条重复`,
    found: (repos, lists) => `在 ${lists} 个列表中找到 ${repos} 个项目`,
    split: (added, known) => `${added} 个是新项目，${known} 个已在星标库`,
    errors: {
      empty: "内容是空的。",
      too_large: "内容超过 5 MiB 上限。",
      invalid_json: "这份 JSON 不完整或已损坏。",
      no_repos: "找不到任何 GitHub 项目。",
      all_skipped: "找到的条目都无法导入。",
    },
  },
  en: {
    lists: "Lists",
    repos: "Repositories",
    newRepos: "New",
    inLibrary: "In library",
    unnamedList: "Not in a list",
    privateList: "Private",
    incompleteList: "The source holds only a part of this list.",
    truncated: "This is over the limit, so only the first part was read.",
    skippedArchived: (n) => `Archived repositories skipped: ${n}`,
    skippedInvalid: (n) => `Entries skipped that are not GitHub repositories: ${n}`,
    skippedCredentials: (n) => `Entries skipped that look like a credential: ${n}`,
    shared: (n) => `Repositories in more than one list: ${n}`,
    duplicates: (n) => `Duplicates merged: ${n}`,
    found: (repos, lists) => `Repositories found: ${repos}. Lists: ${lists}`,
    split: (added, known) => `New: ${added}. In your library already: ${known}`,
    errors: {
      empty: "There is nothing to read.",
      too_large: "This is over the 5 MiB limit.",
      invalid_json: "This JSON is incomplete or damaged.",
      no_repos: "No GitHub repositories were found.",
      all_skipped: "None of the entries found can be imported.",
    },
  },
  ja: {
    lists: "リスト",
    repos: "リポジトリ",
    newRepos: "新規",
    inLibrary: "登録済み",
    unnamedList: "リストなし",
    privateList: "非公開",
    incompleteList: "このリストは一部しか含まれていません。",
    truncated: "上限を超えたため、先頭の部分だけを読み込みました。",
    skippedArchived: (n) => `アーカイブ済みの ${n} 件をスキップしました`,
    skippedInvalid: (n) => `GitHub リポジトリではない ${n} 件をスキップしました`,
    skippedCredentials: (n) => `認証情報に見える ${n} 件をスキップしました`,
    shared: (n) => `${n} 件は複数のリストに入っています`,
    duplicates: (n) => `重複 ${n} 件をまとめました`,
    found: (repos, lists) => `${lists} 個のリストに ${repos} 件のリポジトリが見つかりました`,
    split: (added, known) => `新規 ${added} 件、登録済み ${known} 件`,
    errors: {
      empty: "内容が空です。",
      too_large: "上限の 5 MiB を超えています。",
      invalid_json: "この JSON は途中で切れているか、壊れています。",
      no_repos: "GitHub リポジトリが見つかりませんでした。",
      all_skipped: "見つかった項目はどれもインポートできません。",
    },
  },
  ko: {
    lists: "목록",
    repos: "저장소",
    newRepos: "신규",
    inLibrary: "보관됨",
    unnamedList: "목록 없음",
    privateList: "비공개",
    incompleteList: "이 목록의 일부만 들어 있습니다.",
    truncated: "제한을 넘어 앞부분만 읽었습니다.",
    skippedArchived: (n) => `보관 처리된 저장소 ${n}개를 건너뛰었습니다`,
    skippedInvalid: (n) => `GitHub 저장소가 아닌 항목 ${n}개를 건너뛰었습니다`,
    skippedCredentials: (n) => `인증 정보로 보이는 항목 ${n}개를 건너뛰었습니다`,
    shared: (n) => `저장소 ${n}개가 여러 목록에 있습니다`,
    duplicates: (n) => `중복 ${n}개를 합쳤습니다`,
    found: (repos, lists) => `목록 ${lists}개에서 저장소 ${repos}개를 찾았습니다`,
    split: (added, known) => `신규 ${added}개, 이미 보관된 저장소 ${known}개`,
    errors: {
      empty: "내용이 비어 있습니다.",
      too_large: "5 MiB 제한을 넘었습니다.",
      invalid_json: "JSON이 잘렸거나 손상되었습니다.",
      no_repos: "GitHub 저장소를 찾지 못했습니다.",
      all_skipped: "찾은 항목 중 가져올 수 있는 것이 없습니다.",
    },
  },
};

/** Labels in one of the five languages; unknown locales get English. */
export function getStarListsCopy(locale?: string): StarListsCopy {
  const lang = normalizeLocale(locale, "en");
  return { locale: lang, ...COPY[lang] };
}

/** Thousands separators without `Intl`, so that the text is the same on every machine. */
const formatCount = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** What was left out or merged, one line each. Empty when there is nothing to tell. */
export function describeStarListsNotes(
  result: StarListsResult,
  locale?: string,
): string[] {
  const copy = getStarListsCopy(locale);
  const { archived, invalid, credentials } = result.skipped;
  const line = (count: number, text: (count: string) => string) =>
    count > 0 ? [text(formatCount(count))] : [];
  return [
    ...(result.ok && result.truncated ? [copy.truncated] : []),
    ...line(archived, copy.skippedArchived),
    ...line(invalid, copy.skippedInvalid),
    ...line(credentials, copy.skippedCredentials),
    ...(result.ok ? line(result.sharedCount, copy.shared) : []),
    ...(result.ok ? line(result.duplicateCount, copy.duplicates) : []),
  ];
}

/** The result in two lines. It holds counts only: no list, repository or account is named. */
export function summarizeStarLists(result: StarListsResult, locale?: string): string {
  const copy = getStarListsCopy(locale);
  if (!result.ok) return copy.errors[result.error];
  return [
    copy.found(formatCount(result.repos.length), formatCount(result.lists.length)),
    copy.split(formatCount(result.newCount), formatCount(result.inLibraryCount)),
  ].join("\n");
}
