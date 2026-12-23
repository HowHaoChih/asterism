/**
 * Cross-platform star / list import engine.
 *
 * Users migrate their starred repositories from other tools (Astral, awesome
 * lists, browser bookmarks, CSV exports, RSS/OPML readers) into Asterism.
 *
 * The parser is deliberately dependency-free and defensive:
 * - no dynamic evaluation, no eval, no Function constructor;
 * - only linear-time regexes: no nested quantifiers, and no unbounded run that is
 *   scanned again from each of its characters, so it is ReDoS safe;
 * - every input is bounded by maxBytes / maxEntries before it is walked.
 */

export type StarImportFormat =
  | "astral_json"
  | "awesome_markdown"
  | "bookmarks_html"
  | "csv"
  | "opml"
  | "unknown";

/** Machine-readable failure codes; the UI localizes them. */
export const STAR_IMPORT_ERROR_CODES = {
  /** The payload is larger than the configured byte budget. */
  tooLarge: "starImport.tooLarge",
  /** The payload holds more entries than the configured entry budget. */
  tooManyEntries: "starImport.tooManyEntries",
  /** The payload claims to be JSON but does not parse. */
  invalidJson: "starImport.invalidJson",
  /** The payload shape is not supported. */
  unknownFormat: "starImport.unknownFormat",
} as const;

export type StarImportErrorCode = (typeof STAR_IMPORT_ERROR_CODES)[keyof typeof STAR_IMPORT_ERROR_CODES];

/** One imported repository. */
export interface ImportedStarEntry {
  /** Canonical owner/repo. */
  fullName: string;
  /** Normalized tags, deduplicated. */
  tags: string[];
  /** Collection / list names this repo belongs to. */
  collections: string[];
  /** Free-text note, empty when the source had none. */
  note: string;
}

export interface StarImportResult {
  /** Format the payload was read as. */
  format: StarImportFormat;
  /** Deduplicated entries, in first-seen order. */
  entries: ImportedStarEntry[];
  /** Every collection name found, in first-seen order. */
  collections: string[];
  /** Human-readable notes about skipped or suspicious input. */
  warnings: string[];
  /** Number of source rows that could not be imported. */
  skippedCount: number;
  /** Failure code; absent when the import succeeded. */
  error?: string;
}

export interface StarImportOptions {
  /** Force a format instead of detecting it. */
  format?: StarImportFormat;
  /** Maximum payload size in bytes. Defaults to 5 MiB. */
  maxBytes?: number;
  /** Maximum number of imported entries. Defaults to 10000. */
  maxEntries?: number;
}

export interface StarImportPreview {
  /** Repositories that are not in the library yet. */
  newReposCount: number;
  /** Repositories already in the library that the import would update. */
  existingUpdatedCount: number;
  /** Collection names that do not exist yet. */
  newCollections: string[];
  /** Distinct tags carried by the import. */
  totalTags: number;
}

export const DEFAULT_STAR_IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const DEFAULT_STAR_IMPORT_MAX_ENTRIES = 10_000;

/** GitHub paths that are site features, never repositories. */
const RESERVED_OWNERS: ReadonlySet<string> = new Set([
  "settings",
  "topics",
  "explore",
  "features",
  "marketplace",
  "sponsors",
  "orgs",
  "login",
  "notifications",
]);

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const BARE_REPO_RE = /^\/*([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/*$/;
/** Web, git and ssh URLs (port optional), then scheme-less and `git@github.com:` forms. */
const GITHUB_URL_RE =
  /^(?:(?:(?:git\+)?(?:https?|ssh|git):)?\/\/(?:[^\s/@?#\\]+@)?(?:www\.)?github\.com(?::\d*)?(?=\/)|(?:[^\s/@?#:\\]+@)?(?:www\.)?github\.com(?=[:/]))/i;
/** Text read after a link for its description and tags; one line can hold any number of links. */
const MAX_LINK_TAIL_LENGTH = 4096;
const MAX_LINK_TAGS = 100;

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/gi, "&");
}

/** One malformed escape in a file must not fail the whole import. */
function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return "";
  }
}

/** Strips a .git suffix. */
function cleanRepoName(value: string): string {
  const name = value.trim();
  return name.toLowerCase().endsWith(".git") ? name.slice(0, -4) : name;
}

/**
 * Extracts a canonical owner/repo from a GitHub URL (or a bare owner/repo).
 *
 * Returns null for anything that is not a GitHub repository: other hosts,
 * GitHub site paths (/settings, /topics/...), single-segment paths and
 * malformed names.
 */
export function extractGithubRepoFromUrl(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const prefix = GITHUB_URL_RE.exec(trimmed);
  // Look-alike hosts, subdomains (gist, api) and links that only mention github.com.
  if (!prefix && /github\.com/i.test(trimmed)) return null;
  if (prefix) {
    let rest = trimmed.slice(prefix[0].length);
    rest = rest.replace(/^[:/]+/, "");
    rest = rest.split("#")[0] ?? "";
    rest = rest.split("?")[0] ?? "";
    const segments = rest.split("/").filter((segment) => segment.length > 0);
    if (segments.length < 2) return null;
    const owner = decodeSegment(segments[0] ?? "");
    const repo = cleanRepoName(decodeSegment(segments[1] ?? ""));
    if (!owner || !repo) return null;
    if (RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
    return owner + "/" + repo;
  }

  // No host: accept a bare owner/repo pair only.
  const bare = BARE_REPO_RE.exec(trimmed);
  if (!bare) return null;
  const owner = (bare[1] ?? "").trim();
  const repo = cleanRepoName((bare[2] ?? "").trim());
  if (!owner || !repo) return null;
  if (RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return null;
  return owner + "/" + repo;
}

function normalizeTag(raw: string): string {
  const tag = raw.trim().replace(/^#+/, "").trim();
  if (!tag) return "";
  return tag.replace(/\s+/g, "-").toLowerCase();
}

function splitTagList(raw: string): string[] {
  return raw
    .split(/[;,]/)
    .map((part) => normalizeTag(part))
    .filter((tag) => tag.length > 0);
}

/** Collection names keep their casing; only semicolons separate them. */
function splitCollectionList(raw: string): string[] {
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function byteLength(raw: string): number {
  return new TextEncoder().encode(raw).length;
}

// ---------------------------------------------------------------------------
// Format detection
// ---------------------------------------------------------------------------

const CSV_HEADER_KEYS = new Set([
  "full_name",
  "fullname",
  "repo",
  "repository",
  "url",
  "html_url",
  "link",
  "tags",
  "labels",
  "topics",
  "collection",
  "collections",
  "list",
  "lists",
  "folder",
  "group",
  "note",
  "notes",
  "description",
]);

/** Header cells that identify the repository column on their own. */
const CSV_REPO_HEADERS: ReadonlySet<string> = new Set([
  "full_name",
  "fullname",
  "repo",
  "repository",
  "url",
  "html_url",
  "link",
]);

/** True when the object looks like one Astral-style star record. */
function looksLikeAstralRecord(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["full_name"] === "string" ||
    typeof record["repo"] === "string" ||
    typeof record["url"] === "string" ||
    typeof record["html_url"] === "string"
  );
}

/**
 * Guesses the payload format from its shape. Never throws.
 */
export function detectStarImportFormat(raw: string): StarImportFormat {
  if (typeof raw !== "string") return "unknown";
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return "unknown";

  if (/<opml[\s>]/i.test(trimmed)) return "opml";
  if (/NETSCAPE-Bookmark-file|<DT>|<H3[\s>]/i.test(trimmed)) return "bookmarks_html";

  const first = trimmed[0];
  if (first === "{" || first === "[") {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) return "astral_json";
        return parsed.some(looksLikeAstralRecord) ? "astral_json" : "unknown";
      }
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        const list = record["stars"] ?? record["repos"] ?? record["repositories"] ?? record["items"];
        if (Array.isArray(list)) return "astral_json";
      }
      return "unknown";
    } catch {
      return "unknown";
    }
  }

  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? "";
  const cells = firstLine.split(/[,\t]/).map((cell) => cell.trim().toLowerCase().replace(/^"|"$/g, ""));
  const hasHeaderCell = cells.some((cell) => CSV_HEADER_KEYS.has(cell));
  if (hasHeaderCell && (cells.length > 1 || CSV_REPO_HEADERS.has(cells[0] ?? ""))) return "csv";

  if (/^(?:#{1,6}|[ \t]*[-*+])\s+\S/m.test(trimmed) && /\[[^[\]]*\]\(/.test(trimmed)) return "awesome_markdown";

  return "unknown";
}

// ---------------------------------------------------------------------------
// Shared collector
// ---------------------------------------------------------------------------

/** Sets, because one repository can be repeated with a new tag on every row of a file. */
interface CollectedEntry {
  fullName: string;
  tags: Set<string>;
  collections: Set<string>;
  note: string;
}

class EntryCollector {
  private readonly byKey = new Map<string, CollectedEntry>();
  private readonly collectionNames = new Set<string>();
  skippedCount = 0;
  exceeded = false;
  readonly warnings: string[] = [];

  constructor(private readonly maxEntries: number) {}

  add(candidate: {
    fullName: string;
    tags?: readonly string[];
    collections?: readonly string[];
    note?: string;
  }): boolean {
    const fullName = candidate.fullName.trim();
    if (!fullName) {
      this.skippedCount += 1;
      return false;
    }
    const key = fullName.toLowerCase();
    const tags = (candidate.tags ?? []).map(normalizeTag).filter((tag) => tag.length > 0);
    const collections = (candidate.collections ?? []).map((name) => name.trim()).filter((name) => name.length > 0);
    const note = (candidate.note ?? "").trim();

    let entry = this.byKey.get(key);
    if (!entry) {
      if (this.byKey.size >= this.maxEntries) {
        this.exceeded = true;
        this.skippedCount += 1;
        return false;
      }
      entry = { fullName, tags: new Set(), collections: new Set(), note };
      this.byKey.set(key, entry);
    }

    for (const tag of tags) entry.tags.add(tag);
    for (const name of collections) {
      entry.collections.add(name);
      this.collectionNames.add(name);
    }
    if (!entry.note) entry.note = note;
    return true;
  }

  get collections(): string[] {
    return [...this.collectionNames];
  }

  get entries(): ImportedStarEntry[] {
    return [...this.byKey.values()].map((entry) => ({
      fullName: entry.fullName,
      tags: [...entry.tags],
      collections: [...entry.collections],
      note: entry.note,
    }));
  }
}

// ---------------------------------------------------------------------------
// Astral JSON
// ---------------------------------------------------------------------------

function readStringField(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function readTagsField(record: Record<string, unknown>): string[] {
  const value = record["tags"] ?? record["labels"] ?? record["topics"];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string").map(normalizeTag).filter(Boolean);
  }
  if (typeof value === "string") return splitTagList(value);
  return [];
}

function parseAstralJson(raw: string, collector: EntryCollector): void {
  const parsed: unknown = JSON.parse(raw);
  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const list = record["stars"] ?? record["repos"] ?? record["repositories"] ?? record["items"];
    items = Array.isArray(list) ? list : [];
  } else {
    items = [];
  }

  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      collector.skippedCount += 1;
      continue;
    }
    const record = item as Record<string, unknown>;
    const direct = readStringField(record, ["full_name", "fullName", "repo", "repository"]);
    const url = readStringField(record, ["url", "html_url", "htmlUrl", "link"]);
    const fullName = extractGithubRepoFromUrl(direct.includes("/") ? direct : url);
    if (!fullName) {
      collector.skippedCount += 1;
      collector.warnings.push("Skipped a record without a resolvable GitHub repository: " + (url || direct || "(empty)"));
      continue;
    }
    const collections = splitCollectionList(readStringField(record, ["collection", "collections", "list", "lists", "folder", "group"]));
    const note = readStringField(record, ["note", "notes", "memo", "description"]);
    collector.add({ fullName, tags: readTagsField(record), collections, note });
  }
}

// ---------------------------------------------------------------------------
// Awesome list Markdown
// ---------------------------------------------------------------------------

/** Drops the optional closing `##` of a heading. */
function headingText(raw: string): string {
  const text = raw.trimEnd();
  let end = text.length;
  while (text[end - 1] === "#") end -= 1;
  return text.slice(0, end).trim();
}

function parseAwesomeMarkdown(raw: string, collector: EntryCollector): void {
  let collection = "";
  const linkRe = /\[([^[\]]*)\]\(([^)[\s]+)\)/g;

  for (const line of raw.split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*)$/s.exec(line);
    if (heading) {
      const level = (heading[1] ?? "").length;
      if (level === 2 || level === 3) {
        collection = decodeEntities(headingText(heading[2] ?? ""));
      }
      continue;
    }

    linkRe.lastIndex = 0;
    let match: RegExpExecArray | null = linkRe.exec(line);
    while (match !== null) {
      const title = decodeEntities((match[1] ?? "").trim());
      const href = (match[2] ?? "").trim();
      const fullName = extractGithubRepoFromUrl(href);
      if (!fullName) {
        collector.skippedCount += 1;
        match = linkRe.exec(line);
        continue;
      }
      const tailStart = match.index + match[0].length;
      const rest = line.slice(tailStart, tailStart + MAX_LINK_TAIL_LENGTH);
      const hash = rest.indexOf("#");
      const tags = (hash < 0 ? "" : rest.slice(hash + 1))
        .split(/\s+/, MAX_LINK_TAGS)
        .map(normalizeTag)
        .filter((tag) => tag.length > 0 && /^[a-z0-9._-]+$/i.test(tag));
      const description = (hash < 0 ? rest : rest.slice(0, hash)).replace(/^\s*[-–—]\s*/, "").trim();
      collector.add({
        fullName,
        tags,
        collections: collection ? [collection] : [],
        note: description || title,
      });
      match = linkRe.exec(line);
    }
  }
}

// ---------------------------------------------------------------------------
// Netscape bookmark HTML
// ---------------------------------------------------------------------------

interface BookmarkToken {
  kind: "h3" | "dl" | "dlEnd" | "a" | "dd";
  value: string;
  /** Link text, for anchor tokens. */
  text: string;
}

function tokenizeBookmarks(raw: string): BookmarkToken[] {
  const tokens: BookmarkToken[] = [];
  let index = 0;
  // Each position is searched again only once it is passed; restarting every search per
  // token would rescan the rest of the file each time.
  const upcoming = new Map<string, number>();
  const find = (needle: string): number => {
    const known = upcoming.get(needle);
    if (known !== undefined && (known < 0 || known >= index)) return known;
    const found = raw.indexOf(needle, index);
    upcoming.set(needle, found);
    return found;
  };
  while (index < raw.length) {
    const h3 = find("<H3");
    const dl = find("<DL");
    const dlEnd = find("</DL>");
    const a = find("<A ");
    const dd = find("<DD");
    const positions = [h3, dl, dlEnd, a, dd].filter((position) => position >= 0);
    if (positions.length === 0) break;
    const next = Math.min(...positions);
    if (h3 === next) {
      const open = raw.indexOf(">", next);
      const close = raw.indexOf("</H3>", open);
      if (open < 0 || close < 0) break;
      tokens.push({ kind: "h3", value: raw.slice(open + 1, close), text: "" });
      index = close + 5;
    } else if (dl === next) {
      tokens.push({ kind: "dl", value: "", text: "" });
      index = next + 3;
    } else if (dlEnd === next) {
      tokens.push({ kind: "dlEnd", value: "", text: "" });
      index = next + 5;
    } else if (a === next) {
      const open = raw.indexOf(">", next);
      const close = raw.indexOf("</A>", open);
      if (open < 0 || close < 0) break;
      const attrs = raw.slice(next, open);
      const hrefMatch = /HREF\s*=\s*"([^"]*)"/i.exec(attrs) ?? /HREF\s*=\s*'([^']*)'/i.exec(attrs);
      tokens.push({ kind: "a", value: hrefMatch ? (hrefMatch[1] ?? "") : "", text: raw.slice(open + 1, close) });
      index = close + 4;
    } else {
      const open = raw.indexOf(">", next);
      if (open < 0) break;
      // Netscape DD blocks are usually unclosed, so stop at the next tag.
      const stop = raw.indexOf("<", open + 1);
      const text = stop < 0 ? "" : raw.slice(open + 1, stop);
      tokens.push({ kind: "dd", value: text, text: "" });
      index = stop < 0 ? raw.length : stop;
    }
  }
  return tokens;
}

function plainText(html: string): string {
  return decodeEntities(html.replace(/<[^<>]*>/g, "").trim());
}

function parseBookmarksHtml(raw: string, collector: EntryCollector): void {
  // Folder stack: the innermost folder names the collection.
  const folders: string[] = [];
  let pendingFolder: string | null = null;
  let pendingHref: string | null = null;
  let pendingTitle = "";

  const flush = (note: string): void => {
    if (pendingHref === null) return;
    const fullName = extractGithubRepoFromUrl(pendingHref);
    if (!fullName) {
      collector.skippedCount += 1;
    } else {
      collector.add({
        fullName,
        collections: folders.length > 0 ? [folders[folders.length - 1] ?? ""] : [],
        note: note.trim(),
      });
    }
    pendingHref = null;
    pendingTitle = "";
  };

  for (const token of tokenizeBookmarks(raw)) {
    if (token.kind === "h3") {
      flush("");
      pendingFolder = plainText(token.value);
    } else if (token.kind === "dl") {
      if (pendingFolder !== null) {
        folders.push(pendingFolder);
        pendingFolder = null;
      }
    } else if (token.kind === "dlEnd") {
      flush("");
      folders.pop();
    } else if (token.kind === "a") {
      flush("");
      pendingHref = token.value;
      pendingTitle = plainText(token.text);
    } else if (token.kind === "dd") {
      const note = plainText(token.value);
      flush(note || pendingTitle);
    }
  }
  flush("");
}

// ---------------------------------------------------------------------------
// CSV / TSV
// ---------------------------------------------------------------------------

/** Splits CSV/TSV text into rows, honouring quoted fields and escaped quotes. */
export function parseDelimitedText(raw: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index] ?? "";
    if (quoted) {
      if (char === '"') {
        if (raw[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    if (char === "\r") continue;
    field += char;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function headerIndex(header: readonly string[], names: readonly string[]): number {
  for (const name of names) {
    const index = header.findIndex((cell) => cell === name);
    if (index >= 0) return index;
  }
  return -1;
}

function parseCsv(raw: string, collector: EntryCollector): void {
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";
  const rows = parseDelimitedText(raw, delimiter).filter((row) => row.some((cell) => cell.trim().length > 0));
  if (rows.length === 0) return;

  const firstCells = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase().replace(/^"|"$/g, ""));
  const hasHeader = firstCells.some((cell) => CSV_HEADER_KEYS.has(cell));
  const header = hasHeader ? firstCells : [];
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const repoColumn = hasHeader ? headerIndex(header, ["full_name", "fullname", "repo", "repository", "url", "html_url", "link"]) : 0;
  const tagsColumn = hasHeader ? headerIndex(header, ["tags", "labels", "topics", "keywords"]) : -1;
  const collectionColumn = hasHeader ? headerIndex(header, ["collection", "collections", "list", "lists", "folder", "group"]) : -1;
  const noteColumn = hasHeader ? headerIndex(header, ["note", "notes", "memo", "description"]) : -1;

  for (const row of dataRows) {
    const repoCell = repoColumn >= 0 ? (row[repoColumn] ?? "").trim() : "";
    if (!repoCell) {
      collector.skippedCount += 1;
      continue;
    }
    const fullName = extractGithubRepoFromUrl(repoCell);
    if (!fullName) {
      collector.skippedCount += 1;
      collector.warnings.push("Skipped a CSV row whose repository is not a GitHub repo: " + repoCell);
      continue;
    }
    const tags = tagsColumn >= 0 ? splitTagList(row[tagsColumn] ?? "") : [];
    const collections = collectionColumn >= 0 ? splitCollectionList(row[collectionColumn] ?? "") : [];
    const note = noteColumn >= 0 ? (row[noteColumn] ?? "").trim() : "";
    collector.add({ fullName, tags, collections, note });
  }
}

// ---------------------------------------------------------------------------
// OPML 2.0
// ---------------------------------------------------------------------------

const OPML_ATTR_RE = /(?<![-A-Za-z0-9_:.])([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*"([^"]*)"/g;

function parseOpmlAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  OPML_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null = OPML_ATTR_RE.exec(tag);
  while (match !== null) {
    const key = (match[1] ?? "").toLowerCase();
    attrs[key] = decodeEntities(match[2] ?? "");
    match = OPML_ATTR_RE.exec(tag);
  }
  return attrs;
}

function parseOpml(raw: string, collector: EntryCollector): void {
  // Stack of enclosing group labels; the innermost one names the collection.
  const stack: string[] = [];
  const tokenRe = /<outline\b([^<>]*?)(\/?)>|<\/outline\s*>/gi;
  let match: RegExpExecArray | null = tokenRe.exec(raw);
  while (match !== null) {
    const closing = match[0].startsWith("</");
    if (closing) {
      stack.pop();
      match = tokenRe.exec(raw);
      continue;
    }
    const attrs = parseOpmlAttributes(match[1] ?? "");
    const selfClosing = (match[2] ?? "") === "/";
    const label = (attrs["text"] ?? attrs["title"] ?? "").trim();
    const url = attrs["htmlurl"] ?? attrs["xmlurl"] ?? attrs["url"] ?? "";

    if (url) {
      const fullName = extractGithubRepoFromUrl(url);
      if (!fullName) {
        collector.skippedCount += 1;
      } else {
        collector.add({
          fullName,
          collections: stack.length > 0 ? [stack[stack.length - 1] ?? ""] : [],
          note: label,
        });
      }
    }

    if (!selfClosing) stack.push(label);
    match = tokenRe.exec(raw);
  }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/** Text that opens like JSON but does not parse: a cut-off or damaged export. */
function isDamagedJson(payload: string): boolean {
  const trimmed = payload.trim();
  if (trimmed[0] !== "{" && trimmed[0] !== "[") return false;
  try {
    JSON.parse(trimmed);
    return false;
  } catch {
    return true;
  }
}

/**
 * Parses a star import payload.
 *
 * Never throws: a malformed or oversized payload comes back as a result with
 * an error code and empty entries.
 */
export function parseStarImport(raw: string, opts: StarImportOptions = {}): StarImportResult {
  const maxBytes = typeof opts.maxBytes === "number" && Number.isFinite(opts.maxBytes) && opts.maxBytes >= 0
    ? Math.floor(opts.maxBytes)
    : DEFAULT_STAR_IMPORT_MAX_BYTES;
  const maxEntries = typeof opts.maxEntries === "number" && Number.isFinite(opts.maxEntries) && opts.maxEntries >= 0
    ? Math.floor(opts.maxEntries)
    : DEFAULT_STAR_IMPORT_MAX_ENTRIES;

  const empty = (format: StarImportFormat, error?: string): StarImportResult => ({
    format,
    entries: [],
    collections: [],
    warnings: [],
    skippedCount: 0,
    ...(error ? { error } : {}),
  });

  if (typeof raw !== "string" || raw.trim().length === 0) {
    return empty("unknown", STAR_IMPORT_ERROR_CODES.unknownFormat);
  }

  const payload = raw.replace(/^\uFEFF/, "");
  if (byteLength(payload) > maxBytes) {
    const result = empty("unknown", STAR_IMPORT_ERROR_CODES.tooLarge);
    result.warnings.push("Payload exceeds the " + maxBytes + " byte budget.");
    return result;
  }

  const format = opts.format && opts.format !== "unknown" ? opts.format : detectStarImportFormat(payload);
  if (format === "unknown") {
    if (isDamagedJson(payload)) {
      const result = empty("unknown", STAR_IMPORT_ERROR_CODES.invalidJson);
      result.warnings.push("The payload starts like JSON but could not be parsed.");
      return result;
    }
    const result = empty("unknown", STAR_IMPORT_ERROR_CODES.unknownFormat);
    result.warnings.push("Could not detect a supported star import format.");
    return result;
  }

  const collector = new EntryCollector(maxEntries);
  try {
    switch (format) {
      case "astral_json":
        parseAstralJson(payload, collector);
        break;
      case "awesome_markdown":
        parseAwesomeMarkdown(payload, collector);
        break;
      case "bookmarks_html":
        parseBookmarksHtml(payload, collector);
        break;
      case "csv":
        parseCsv(payload, collector);
        break;
      case "opml":
        parseOpml(payload, collector);
        break;
      default:
        return empty(format, STAR_IMPORT_ERROR_CODES.unknownFormat);
    }
  } catch {
    const code = format === "astral_json" ? STAR_IMPORT_ERROR_CODES.invalidJson : STAR_IMPORT_ERROR_CODES.unknownFormat;
    const result = empty(format, code);
    result.warnings.push("The payload could not be parsed.");
    return result;
  }

  if (collector.exceeded) {
    const result = empty(format, STAR_IMPORT_ERROR_CODES.tooManyEntries);
    result.warnings.push("Payload exceeds the " + maxEntries + " entry budget.");
    return result;
  }

  return {
    format,
    entries: collector.entries,
    collections: collector.collections,
    warnings: collector.warnings,
    skippedCount: collector.skippedCount,
  };
}

/**
 * Summarizes what an import would change in the library.
 *
 * existingRepoKeys holds owner/repo keys (case-insensitive);
 * existingCollectionNames holds the collection names already present.
 */
export function buildStarImportPreview(
  result: StarImportResult,
  existingRepoKeys: ReadonlySet<string>,
  existingCollectionNames: ReadonlySet<string>,
): StarImportPreview {
  const existing = new Set<string>();
  for (const key of existingRepoKeys) {
    const normalized = (extractGithubRepoFromUrl(key) ?? key.trim()).toLowerCase();
    if (normalized) existing.add(normalized);
  }
  const existingCollections = new Set<string>();
  for (const name of existingCollectionNames) {
    const trimmed = name.trim();
    if (trimmed) existingCollections.add(trimmed.toLowerCase());
  }

  let newReposCount = 0;
  let existingUpdatedCount = 0;
  const tags = new Set<string>();
  for (const entry of result.entries) {
    const key = entry.fullName.toLowerCase();
    const hasUpdate = entry.tags.length > 0 || entry.collections.length > 0 || entry.note.length > 0;
    if (existing.has(key)) {
      if (hasUpdate) existingUpdatedCount += 1;
    } else {
      newReposCount += 1;
    }
    for (const tag of entry.tags) tags.add(tag.toLowerCase());
  }

  const newCollections = result.collections.filter((name) => !existingCollections.has(name.toLowerCase()));

  return {
    newReposCount,
    existingUpdatedCount,
    newCollections,
    totalTags: tags.size,
  };
}
