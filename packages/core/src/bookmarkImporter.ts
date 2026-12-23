/**
 * Browser bookmark import engine (Chrome / Edge / Arc / Firefox / Safari).
 *
 * Reads a Netscape Bookmark HTML export (`NETSCAPE-Bookmark-file-1`) and turns
 * every GitHub repository link inside it into a star candidate, together with
 * the folder path the bookmark was filed under, turned into suggested tags and
 * a suggested collection name.
 *
 * The parser is deliberately dependency-free and defensive:
 * - no DOM, no `innerHTML`, no `eval`: the document is walked with a linear
 *   scanner that only understands the handful of tags a bookmark file uses;
 * - every regex is linear-time, so a hostile file cannot cause ReDoS;
 * - the payload is bounded in bytes and in repository count before it is
 *   walked, so a hostile file cannot exhaust memory;
 * - the entry point never throws: every failure comes back as a result object.
 *
 * Folder semantics
 * ----------------
 * The first level of `folderPath` is the browser shelf that owns the file
 * ("Bookmarks bar", "書籤列", ...). It is never a tag. Every folder below it
 * contributes a slug, and the first of those folders names the collection:
 *
 *   Dev / Rust / CLI  ->  tags: ["rust", "cli"], collection: "Rust"
 */

export const MAX_BOOKMARK_HTML_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORTED_REPOS = 2_000;
export const MAX_BOOKMARK_SUGGESTED_TAGS = 6;
export const MAX_BOOKMARK_TAG_LENGTH = 48;

/** One GitHub repository found in a browser bookmark export. */
export interface ImportedBookmarkRepo {
  /** Canonical owner/repo. */
  fullName: string;
  /** Repository owner. */
  owner: string;
  /** Repository name without the .git suffix. */
  repo: string;
  /** Canonical, case-folded repository URL. */
  normalizedUrl: string;
  /** Bookmark title, when the export carried one. */
  bookmarkTitle?: string;
  /** Folder path the bookmark was filed under, outermost first. */
  folderPath: string[];
  /** Lower-case slugs derived from the folder path, at most six. */
  suggestedTags: string[];
  /** Collection name derived from the folder path. */
  suggestedCollection?: string;
  /** ISO timestamp derived from the ADD_DATE attribute. */
  addedAt?: string;
}

export interface BookmarkImportSuccess {
  ok: true;
  /** Distinct repositories, in first-seen order. */
  repos: ImportedBookmarkRepo[];
  stats: {
    /** Anchor elements read before the import stopped. */
    totalLinksScanned: number;
    /** Distinct GitHub repositories resolved. */
    githubReposFound: number;
    /** Repositories that are not in the library yet. */
    newCount: number;
    /** Repositories that the library already owns. */
    alreadyOwnedCount: number;
    /** Links that were merged into an already seen repository. */
    duplicateLinksMerged: number;
    /** Links that did not resolve to a GitHub repository. */
    nonGitHubLinksSkipped: number;
    /** True when the repository budget cut the import short. */
    truncated: boolean;
  };
  /** Bookmarks per folder, most numerous first. */
  folderGroups: Array<{ folder: string; count: number }>;
}

export interface BookmarkImportFailure {
  ok: false;
  code: "too_large" | "empty_input" | "no_github_repos";
  message: string;
}

export type BookmarkImportResult = BookmarkImportSuccess | BookmarkImportFailure;

export interface BookmarkImportOptions {
  /** owner/repo values (or URLs) the library already owns. */
  existingFullNames?: ReadonlySet<string> | readonly string[];
  /** Maximum number of repositories to import. */
  maxRepos?: number;
}

/** A repository reference resolved out of a bookmark URL. */
export interface BookmarkGitHubRepoRef {
  fullName: string;
  owner: string;
  repo: string;
  normalizedUrl: string;
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/** Decodes the entities a bookmark file may carry inside a title or URL. */
function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, "&");
}

/** Drops control characters that must never reach the UI. */
function stripControlCharacters(value: string): string {
  return value.replace(CONTROL_CHARACTERS, "");
}

/** Removes markup; bookmark titles are plain text. */
function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, "");
}

/** Normalizes text that came out of the document into a safe, plain string. */
function cleanText(value: string): string {
  return stripControlCharacters(decodeEntities(stripTags(value))).trim();
}

/** Counts UTF-8 bytes without allocating an encoded copy of the payload. */
function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Folder helpers
// ---------------------------------------------------------------------------

/**
 * Browser containers that only hold the user's own folders. They never become
 * a tag and never become a collection.
 */
const SYSTEM_FOLDER_KEYS: ReadonlySet<string> = new Set([
  // English
  "bookmarksbar",
  "bookmarkstoolbar",
  "bookmarksmenu",
  "otherbookmarks",
  "mobilebookmarks",
  "recentlybookmarked",
  "imported",
  "bookmarks",
  "favorites",
  "readinglist",
  "frequentlyvisited",
  "menubar",
  // Traditional Chinese
  "書籤列",
  "書籤工具列",
  "其他書籤",
  "行動裝置書籤",
  "我的最愛",
  // Simplified Chinese
  "书签栏",
  "书签工具栏",
  "其他书签",
  "移动设备书签",
  "我的最爱",
  "收藏夹栏",
  "收藏夹工具栏",
  "收藏夹",
  // Japanese
  "ブックマークバー",
  "ブックマークツールバー",
  "その他のブックマーク",
  "モバイルブックマーク",
  "お気に入り",
  "よく見る項目",
  // Korean
  "즐겨찾기바",
  "기타즐겨찾기",
]);

/** Compares folder names the way the system folder list is written. */
function folderKey(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

/** True when the folder is a browser container rather than a user folder. */
function isSystemFolder(value: string): boolean {
  const key = folderKey(value);
  return key.length > 0 && SYSTEM_FOLDER_KEYS.has(key);
}

/**
 * Turns a folder name into a lower-case slug. Letters of any script are kept,
 * so Chinese and Japanese folders stay readable ("AI 工具" -> "ai-工具").
 */
function slugifyFolderName(value: string): string {
  const normalized = value.normalize("NFKC").toLowerCase().trim();
  if (!normalized) return "";
  const slug = normalized
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) return "";
  return slug.length > MAX_BOOKMARK_TAG_LENGTH
    ? slug.slice(0, MAX_BOOKMARK_TAG_LENGTH).replace(/-+$/g, "")
    : slug;
}

/**
 * The folders that may carry meaning: everything below the browser shelf.
 *
 * A file with a single level keeps that level, otherwise the outermost folder
 * is the shelf that owns the file and is skipped.
 */
function meaningfulFolders(folderPath: readonly string[]): string[] {
  return folderPath.length > 1 ? folderPath.slice(1) : [...folderPath];
}

/** Suggested tags for a folder path, deduplicated and capped. */
function suggestedTagsFromFolderPath(folderPath: readonly string[]): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  for (const folder of meaningfulFolders(folderPath)) {
    if (!folder || isSystemFolder(folder)) continue;
    const slug = slugifyFolderName(folder);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    tags.push(slug);
    if (tags.length >= MAX_BOOKMARK_SUGGESTED_TAGS) break;
  }
  return tags;
}

/** The collection a bookmark should be filed under, when there is one. */
function suggestedCollectionFromFolderPath(folderPath: readonly string[]): string | undefined {
  for (const folder of meaningfulFolders(folderPath)) {
    if (!folder || isSystemFolder(folder)) continue;
    return folder;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

const GITHUB_HOSTS: ReadonlySet<string> = new Set(["github.com", "www.github.com"]);

/** GitHub site paths that are never a repository owner. */
const RESERVED_OWNERS: ReadonlySet<string> = new Set([
  "about",
  "account",
  "apps",
  "blog",
  "codespaces",
  "collections",
  "contact",
  "customer-stories",
  "dashboard",
  "developer",
  "discussions",
  "education",
  "enterprise",
  "events",
  "explore",
  "features",
  "gist",
  "home",
  "issues",
  "join",
  "login",
  "logout",
  "marketplace",
  "new",
  "notifications",
  "organizations",
  "orgs",
  "premium",
  "pricing",
  "professional",
  "pulls",
  "readme",
  "search",
  "security",
  "settings",
  "site",
  "sponsors",
  "stars",
  "team",
  "topics",
  "trending",
  "users",
  "watching",
]);

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;

/** Percent-decodes one path segment, or reports that it is malformed. */
function decodeSegment(value: string): string | null {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** Removes a trailing .git suffix. */
function stripGitSuffix(value: string): string {
  return value.toLowerCase().endsWith(".git") ? value.slice(0, -4) : value;
}

/**
 * Resolves a bookmark URL into a GitHub repository.
 *
 * Only http(s) URLs on github.com (or www.github.com) that point at an
 * owner/repo pair are accepted. Look-alike hosts, other schemes, reserved
 * site paths and path traversal are rejected.
 */
export function extractGitHubRepoFromBookmarkUrl(raw: string): BookmarkGitHubRepoRef | null {
  if (typeof raw !== "string") return null;
  const url = raw.trim();
  if (!url) return null;

  // A bookmark URL is percent-encoded; raw whitespace or control characters are
  // a smuggling attempt, not a link.
  for (let index = 0; index < url.length; index += 1) {
    const code = url.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return null;
  }

  const schemeEnd = url.indexOf(":");
  if (schemeEnd <= 0) return null;
  const scheme = url.slice(0, schemeEnd).toLowerCase();
  if (scheme !== "http" && scheme !== "https") return null;
  if (!url.startsWith("//", schemeEnd + 1)) return null;

  const authorityStart = schemeEnd + 3;
  let authorityEnd = authorityStart;
  while (authorityEnd < url.length) {
    const char = url[authorityEnd];
    if (char === "/" || char === "?" || char === "#") break;
    authorityEnd += 1;
  }

  const authority = url.slice(authorityStart, authorityEnd);
  // Credentials in the authority are never expected and hide the real host.
  if (!authority || authority.includes("@")) return null;

  let host = authority.toLowerCase();
  const portStart = host.lastIndexOf(":");
  if (portStart >= 0) {
    const port = host.slice(portStart + 1);
    if (port !== "" && port !== "80" && port !== "443") return null;
    host = host.slice(0, portStart);
  }
  if (!GITHUB_HOSTS.has(host)) return null;

  let pathEnd = authorityEnd;
  while (pathEnd < url.length) {
    const char = url[pathEnd];
    if (char === "?" || char === "#") break;
    pathEnd += 1;
  }
  const path = url.slice(authorityEnd, pathEnd);
  if (!path.startsWith("/")) return null;

  const rawSegments = path.split("/").filter((segment) => segment.length > 0);
  if (rawSegments.length < 2) return null;

  const segments: string[] = [];
  for (const rawSegment of rawSegments) {
    const decoded = decodeSegment(rawSegment);
    if (decoded === null) return null;
    // Rejects ".", ".." and anything that decodes into a separator.
    if (decoded === "." || decoded === "..") return null;
    if (decoded.includes("/") || decoded.includes("\\")) return null;
    segments.push(decoded);
  }

  const owner = segments[0] ?? "";
  const repo = stripGitSuffix(segments[1] ?? "");
  if (!owner || !repo) return null;
  if (RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (!OWNER_PATTERN.test(owner)) return null;
  if (!REPO_PATTERN.test(repo)) return null;

  return {
    fullName: owner + "/" + repo,
    owner,
    repo,
    normalizedUrl: "https://github.com/" + owner.toLowerCase() + "/" + repo.toLowerCase(),
  };
}

// ---------------------------------------------------------------------------
// Document scanner
// ---------------------------------------------------------------------------

/** Longest anchor or folder text that is read; longer text is garbage. */
const MAX_TAG_TEXT_LENGTH = 4096;

/** Longest script or style body that is skipped in one go. */
const MAX_RAW_TEXT_LENGTH = 1024 * 1024;

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isTagNameChar(code: number): boolean {
  return isAsciiLetter(code) || isDigit(code) || code === 45 || code === 95 || code === 58;
}

function isAttributeNameChar(code: number): boolean {
  return isTagNameChar(code) || code === 46;
}

function isSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

/**
 * Reads one attribute value out of a tag's attribute text.
 *
 * The scan always moves forward, so a malformed attribute list cannot loop.
 */
function readAttributeValue(attributes: string, name: string): string {
  let index = 0;
  while (index < attributes.length) {
    let cursor = index;
    while (cursor < attributes.length && !isAttributeNameChar(attributes.charCodeAt(cursor))) cursor += 1;
    if (cursor >= attributes.length) break;
    const nameStart = cursor;
    while (cursor < attributes.length && isAttributeNameChar(attributes.charCodeAt(cursor))) cursor += 1;
    const attributeName = attributes.slice(nameStart, cursor).toLowerCase();

    let valueCursor = cursor;
    while (valueCursor < attributes.length && isSpace(attributes.charCodeAt(valueCursor))) valueCursor += 1;
    if (attributes[valueCursor] !== "=") {
      index = cursor > index ? cursor : index + 1;
      continue;
    }
    valueCursor += 1;
    while (valueCursor < attributes.length && isSpace(attributes.charCodeAt(valueCursor))) valueCursor += 1;

    let value = "";
    const quote = attributes[valueCursor];
    if (quote === '"' || quote === "'") {
      const valueStart = valueCursor + 1;
      const valueEnd = attributes.indexOf(quote, valueStart);
      if (valueEnd < 0) {
        value = attributes.slice(valueStart);
        index = attributes.length;
      } else {
        value = attributes.slice(valueStart, valueEnd);
        index = valueEnd + 1;
      }
    } else {
      const valueStart = valueCursor;
      while (
        valueCursor < attributes.length &&
        !isSpace(attributes.charCodeAt(valueCursor)) &&
        attributes[valueCursor] !== ">"
      ) {
        valueCursor += 1;
      }
      value = attributes.slice(valueStart, valueCursor);
      index = valueCursor > index ? valueCursor : index + 1;
    }

    if (attributeName === name) return value;
  }
  return "";
}

/**
 * Finds the next closing tag with the given name.
 *
 * The search is bounded, so an unclosed tag cannot turn the scan quadratic.
 */
function findClosingTag(raw: string, name: string, from: number, maxDistance = MAX_TAG_TEXT_LENGTH): number {
  const limit = Math.min(raw.length, from + maxDistance);
  let index = from;
  while (index < limit) {
    const found = raw.indexOf("</", index);
    if (found < 0 || found >= limit) return -1;
    const after = found + 2;
    let cursor = after;
    while (cursor < limit && isTagNameChar(raw.charCodeAt(cursor))) cursor += 1;
    if (raw.slice(after, cursor).toLowerCase() === name) return found;
    index = found + 2;
  }
  return -1;
}

/** One anchor found in the document. */
interface BookmarkLinkHit {
  href: string;
  addDate: string;
  title: string;
  folderPath: string[];
}

/**
 * Walks a Netscape bookmark document and reports every anchor.
 *
 * The visitor returns false to stop the scan early.
 */
function scanBookmarkDocument(raw: string, visit: (hit: BookmarkLinkHit) => boolean): void {
  // One frame per <DL>; a frame holds the name of the folder it belongs to.
  const frames: Array<string | null> = [];
  let pendingFolder: string | null = null;
  let position = 0;

  while (position < raw.length) {
    const open = raw.indexOf("<", position);
    if (open < 0) break;

    // Comments, doctype and processing instructions hold no bookmark data.
    if (raw.startsWith("<!--", open)) {
      const end = raw.indexOf("-->", open + 4);
      position = end < 0 ? raw.length : end + 3;
      continue;
    }
    if (raw.startsWith("<!", open) || raw.startsWith("<?", open)) {
      const end = raw.indexOf(">", open + 2);
      position = end < 0 ? raw.length : end + 1;
      continue;
    }
    if (raw.startsWith("</", open)) {
      const end = raw.indexOf(">", open + 2);
      if (end < 0) break;
      if (raw.slice(open + 2, end).trim().toLowerCase() === "dl") frames.pop();
      position = end + 1;
      continue;
    }

    // Opening tag: read the name, then the attribute text.
    let cursor = open + 1;
    while (cursor < raw.length && isTagNameChar(raw.charCodeAt(cursor))) cursor += 1;
    const tagName = raw.slice(open + 1, cursor).toLowerCase();

    const attributeStart = cursor;
    let quote = "";
    while (cursor < raw.length) {
      const char = raw[cursor] ?? "";
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        break;
      }
      cursor += 1;
    }
    if (cursor >= raw.length) break;
    const attributes = raw.slice(attributeStart, cursor);
    const afterTag = cursor + 1;

    if (tagName === "dl") {
      // A folder is named by the <H3> that precedes its list.
      frames.push(pendingFolder);
      pendingFolder = null;
      position = afterTag;
      continue;
    }
    if (tagName === "h3") {
      const close = findClosingTag(raw, "h3", afterTag);
      const text = close < 0 ? raw.slice(afterTag, afterTag + MAX_TAG_TEXT_LENGTH) : raw.slice(afterTag, close);
      const name = cleanText(text);
      pendingFolder = name.length > 0 ? name : null;
      position = close < 0 ? afterTag : close + 5;
      continue;
    }
    if (tagName === "script" || tagName === "style") {
      // Raw text elements may hold markup that is not a bookmark.
      const close = findClosingTag(raw, tagName, afterTag, MAX_RAW_TEXT_LENGTH);
      position = close < 0 ? afterTag : close + tagName.length + 3;
      continue;
    }
    if (tagName === "a") {
      const close = findClosingTag(raw, "a", afterTag);
      const text = close < 0 ? raw.slice(afterTag, afterTag + MAX_TAG_TEXT_LENGTH) : raw.slice(afterTag, close);
      const hit: BookmarkLinkHit = {
        href: cleanText(readAttributeValue(attributes, "href")),
        addDate: cleanText(readAttributeValue(attributes, "add_date")),
        title: cleanText(text),
        folderPath: frames.filter((frame): frame is string => frame !== null),
      };
      if (!visit(hit)) return;
      position = close < 0 ? afterTag : close + 4;
      continue;
    }

    position = afterTag;
  }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/** Converts an ADD_DATE value (Unix seconds) into an ISO timestamp. */
function toIsoTimestamp(value: string): string | undefined {
  if (!/^\d{1,15}$/.test(value)) return undefined;
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return undefined;
  const milliseconds = seconds * 1000;
  if (milliseconds > 4102444800000) return undefined;
  const date = new Date(milliseconds);
  const time = date.getTime();
  if (!Number.isFinite(time)) return undefined;
  return date.toISOString();
}

function normalizeMaxRepos(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return MAX_IMPORTED_REPOS;
  return Math.floor(value);
}

/** Normalizes the library's existing repository names for case-insensitive lookups. */
function normalizeExistingFullNames(value: unknown): Set<string> {
  const names = new Set<string>();
  if (!value) return names;
  const items: Iterable<unknown> =
    value instanceof Set ? (value as Set<unknown>) : Array.isArray(value) ? (value as unknown[]) : [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const reference = extractGitHubRepoFromBookmarkUrl(trimmed);
    names.add(reference ? reference.fullName.toLowerCase() : trimmed.toLowerCase());
  }
  return names;
}

/**
 * Parses a browser bookmark export and collects every GitHub repository in it.
 *
 * Never throws: an oversized, empty or unusable payload comes back as a
 * failure result with a machine-readable code.
 */
export function parseBrowserBookmarksHtml(
  rawHtml: string,
  options?: { existingFullNames?: ReadonlySet<string> | readonly string[]; maxRepos?: number },
): BookmarkImportResult {
  const failure = (code: BookmarkImportFailure["code"], message: string): BookmarkImportFailure => ({
    ok: false,
    code,
    message,
  });

  if (typeof rawHtml !== "string") {
    return failure("empty_input", "No bookmark file was provided.");
  }

  const payload = rawHtml.replace(/^\uFEFF/, "");
  if (payload.trim().length === 0) {
    return failure("empty_input", "The bookmark file is empty.");
  }
  // Every code unit is at least one byte, so this rejects the oversized files
  // without encoding them first.
  if (payload.length > MAX_BOOKMARK_HTML_BYTES || utf8ByteLength(payload) > MAX_BOOKMARK_HTML_BYTES) {
    return failure(
      "too_large",
      "The bookmark file is larger than the " + MAX_BOOKMARK_HTML_BYTES + " byte budget.",
    );
  }

  const maxRepos = normalizeMaxRepos(options?.maxRepos);
  const existing = normalizeExistingFullNames(options?.existingFullNames);

  const collected = new Map<string, { repo: ImportedBookmarkRepo; tags: Set<string> }>();
  let totalLinksScanned = 0;
  let nonGitHubLinksSkipped = 0;
  let duplicateLinksMerged = 0;
  let truncated = false;

  try {
    scanBookmarkDocument(payload, (hit) => {
      totalLinksScanned += 1;

      const reference = extractGitHubRepoFromBookmarkUrl(hit.href);
      if (!reference) {
        nonGitHubLinksSkipped += 1;
        return true;
      }

      const key = reference.fullName.toLowerCase();
      const existingRepo = collected.get(key);
      if (existingRepo) {
        duplicateLinksMerged += 1;
        for (const tag of hit.folderPath.length > 0 ? suggestedTagsFromFolderPath(hit.folderPath) : []) {
          if (existingRepo.tags.size >= MAX_BOOKMARK_SUGGESTED_TAGS) break;
          existingRepo.tags.add(tag);
        }
        return true;
      }

      if (collected.size >= maxRepos) {
        truncated = true;
        return false;
      }

      const tags = suggestedTagsFromFolderPath(hit.folderPath);
      const collection = suggestedCollectionFromFolderPath(hit.folderPath);
      const addedAt = toIsoTimestamp(hit.addDate);
      const repo: ImportedBookmarkRepo = {
        fullName: reference.fullName,
        owner: reference.owner,
        repo: reference.repo,
        normalizedUrl: reference.normalizedUrl,
        ...(hit.title ? { bookmarkTitle: hit.title } : {}),
        folderPath: [...hit.folderPath],
        suggestedTags: tags,
        ...(collection ? { suggestedCollection: collection } : {}),
        ...(addedAt ? { addedAt } : {}),
      };
      collected.set(key, { repo, tags: new Set(tags) });
      return true;
    });
  } catch {
    return failure("empty_input", "The bookmark file could not be parsed.");
  }

  const repos: ImportedBookmarkRepo[] = [];
  for (const entry of collected.values()) {
    entry.repo.suggestedTags = [...entry.tags].slice(0, MAX_BOOKMARK_SUGGESTED_TAGS);
    repos.push(entry.repo);
  }

  if (repos.length === 0) {
    return failure("no_github_repos", "No GitHub repositories were found in the bookmark file.");
  }

  let newCount = 0;
  let alreadyOwnedCount = 0;
  for (const repo of repos) {
    if (existing.has(repo.fullName.toLowerCase())) alreadyOwnedCount += 1;
    else newCount += 1;
  }

  const folderCounts = new Map<string, number>();
  for (const repo of repos) {
    const folder = repo.folderPath.length > 0 ? (repo.folderPath[repo.folderPath.length - 1] ?? "") : "";
    folderCounts.set(folder, (folderCounts.get(folder) ?? 0) + 1);
  }
  const folderGroups = [...folderCounts.entries()]
    .map(([folder, count]) => ({ folder, count }))
    .sort((left, right) => {
      if (right.count !== left.count) return right.count - left.count;
      if (left.folder === right.folder) return 0;
      return left.folder < right.folder ? -1 : 1;
    });

  return {
    ok: true,
    repos,
    stats: {
      totalLinksScanned,
      githubReposFound: repos.length,
      newCount,
      alreadyOwnedCount,
      duplicateLinksMerged,
      nonGitHubLinksSkipped,
      truncated,
    },
    folderGroups,
  };
}
