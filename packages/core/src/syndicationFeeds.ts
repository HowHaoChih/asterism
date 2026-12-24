/**
 * Open-format subscription feeds: JSON Feed 1.1 (`https://jsonfeed.org/version/1.1`) and
 * RSS 2.0 (`<rss version="2.0">`).
 *
 * Pure TypeScript: no DOM, no I/O and no XML dependency. The rules that hold for both formats:
 * - The reader's private note never reaches a feed. It stays inside the app.
 * - Every text field is stripped of control characters first, then of credential shapes, then
 *   shortened and escaped. Any other order could reassemble or cut a token.
 * - Links must be `https`. Anything else (including `javascript:`, `data:` and `file:`)
 *   falls back to the repository page.
 * - Duplicates are removed without case, and the order never depends on the input order.
 */
/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** One repository of a curated stream. */
export interface SyndicationItemInput {
  /** `owner/repo`. */
  fullName: string;
  /** Repository page. Only https is used; anything else falls back to the repository page. */
  url?: string;
  title?: string | null;
  description?: string | null;
  /** Why the repository is trending. */
  whyTrending?: string | null;
  language?: string | null;
  stars?: number;
  topics?: readonly string[];
  /** The people who kept the repository. */
  curators?: readonly string[];
  /** ISO date the repository was published. */
  publishedAt?: string | null;
  /** The reader's own note. Never part of a feed. */
  personalNote?: string | null;
}

/** How the feed is written. */
export interface SyndicationFeedOptions {
  feedTitle: string;
  feedDescription?: string;
  /** Only https is used; anything else is left out. */
  homePageUrl?: string;
  /** Only https is used; anything else is left out. */
  feedUrl?: string;
  authorName?: string;
  /** Off by default, so that a shared feed does not name the reader. */
  includeAuthor?: boolean;
  /** A language tag such as `en`, `zh-TW` or `ja`. */
  language?: string;
  /** A fixed date, so that the same input gives the same bytes. */
  generatedAt?: string;
  /** How many items the feed may hold. 100 by default. */
  maxItems?: number;
}

/** One entry of a JSON Feed 1.1 `items` array. */
export interface JsonFeed11Item {
  /** Unique inside the feed. The item URL, with a suffix when it repeats. */
  id: string;
  url: string;
  title: string;
  content_text: string;
  summary?: string;
  date_published?: string;
  tags?: string[];
}

/** A JSON Feed 1.1 document. */
export interface JsonFeed11Document {
  version: "https://jsonfeed.org/version/1.1";
  title: string;
  home_page_url?: string;
  feed_url?: string;
  description?: string;
  language?: string;
  authors?: Array<{ name: string }>;
  items: JsonFeed11Item[];
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

const PROJECT_URL = "https://github.com/HowHaoChih/asterism";

/** What a detected credential is replaced with. */
export const REDACTED = "[REDACTED]";

const DEFAULT_MAX_ITEMS = 100;
const MAX_TITLE_LENGTH = 300;
const MAX_SUMMARY_LENGTH = 300;
const MAX_CONTENT_LENGTH = 4000;
const MAX_TAG_LENGTH = 60;

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';
const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

/** Everything XML 1.0 forbids, plus the code points that cannot be encoded at all. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** A surrogate that stands alone. A pair is left alone, so emoji survive. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Credential shapes that must never reach a feed. The patterns are deliberately generous:
 * a false positive costs a word, a miss leaks a key.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  // GitHub personal access, OAuth, app, user and refresh tokens.
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  // GitHub fine-grained personal access tokens.
  /github_pat_[A-Za-z0-9_]{8,}/g,
  // OpenAI-style keys. A digit is required, so that slugs like `sk-learn-kit` survive.
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{24,}/g,
  // Anthropic keys.
  /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{16,}/g,
  // Google API keys.
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{10,}/g,
  // AWS access key ids.
  /(?<![A-Za-z0-9])AKIA[0-9A-Za-z]{8,}/g,
  /(?<![A-Za-z0-9])ASIA[0-9A-Za-z]{8,}/g,
  // Slack, Hugging Face, Gemini, xAI and PyPI.
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /hf_[A-Za-z0-9]{16,}/g,
  /gsk_[A-Za-z0-9]{16,}/g,
  /xai-[A-Za-z0-9]{16,}/g,
  // An authorization header: the word and the token go together.
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
];

function stripControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, "").replace(LONE_SURROGATE, "");
}

/** Replaces every known credential shape with the placeholder. */
function maskSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

/** Text of one line: control characters, credentials and repeated spaces are gone. */
function safeLine(value: unknown, maxLength = MAX_TITLE_LENGTH): string {
  if (typeof value !== "string") return "";
  const text = maskSecrets(stripControlChars(value)).replace(/\s+/g, " ").trim();
  return shorten(maskSecrets(text), maxLength);
}

/** Text of a block: line breaks stay, everything else is removed. */
function safeText(value: unknown, maxLength = MAX_CONTENT_LENGTH): string {
  if (typeof value !== "string") return "";
  const text = maskSecrets(stripControlChars(value)).trim();
  return shorten(maskSecrets(text), maxLength);
}

/** Text for an XML element or attribute. */
function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

/** Code units rather than `localeCompare`, which depends on the machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Distinct values, compared without case; the first spelling wins. */
function distinct(values: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (value && !seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

/* ------------------------------------------------------------------ *
 * URLs
 * ------------------------------------------------------------------ */

/** A public https URL, or nothing. Credentials, odd schemes and odd hosts are refused. */
function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!/^https:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (!/[^.]\.[^.]/.test(url.hostname)) return null;
    if (stripControlChars(url.href) !== url.href) return null;
    if (maskSecrets(url.href) !== url.href) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The item link: the given one when it is a public https URL, the repository page otherwise. */
function itemUrl(value: unknown, fullName: string): string {
  return httpsUrl(value) ?? `https://github.com/${fullName}`;
}

/* ------------------------------------------------------------------ *
 * Dates
 * ------------------------------------------------------------------ */

/** A date the formats can express, or nothing. */
function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date : null;
}

/** RFC 2822 / RFC 822 in UTC, the only form `pubDate` may use. */
function toRfc2822(date: Date): string {
  return date.toUTCString();
}

/* ------------------------------------------------------------------ *
 * Items
 * ------------------------------------------------------------------ */

interface PreparedItem {
  fullName: string;
  /** The name in lower case, the identity of a repository. */
  key: string;
  url: string;
  title: string;
  contentText: string;
  summary: string | null;
  tags: string[];
  date: Date | null;
}

function toTags(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const labels = values
    .map((value) => safeLine(value, MAX_TAG_LENGTH))
    .filter((value) => value.length > 0)
    .map((value) => shorten(value, MAX_TAG_LENGTH));
  return distinct(labels);
}

function prepareItem(raw: SyndicationItemInput): PreparedItem | null {
  if (!raw || typeof raw !== "object") return null;
  const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) return null;
  if (maskSecrets(fullName) !== fullName) return null;

  const title = safeLine(raw.title) || fullName;
  const description = safeText(raw.description);
  const reason = safeLine(raw.whyTrending);
  const language = safeLine(raw.language, MAX_TAG_LENGTH);
  const topics = toTags(raw.topics);
  const curators = toTags(raw.curators);
  const stars =
    typeof raw.stars === "number" && Number.isFinite(raw.stars) && raw.stars >= 0
      ? Math.floor(raw.stars)
      : null;

  const facts: string[] = [];
  if (stars !== null) facts.push(`★ ${stars}`);
  if (language) facts.push(language);
  if (topics.length) facts.push(`Topics: ${topics.join(", ")}`);
  if (curators.length) facts.push(`Curated by: ${curators.join(", ")}`);

  const parts: string[] = [];
  if (description) parts.push(description);
  if (reason) parts.push(`Why trending: ${reason}`);
  if (facts.length) parts.push(facts.join(" · "));

  const summary = description ? shorten(description.replace(/\s+/g, " ").trim(), MAX_SUMMARY_LENGTH) : null;

  return {
    fullName,
    key: fullName.toLowerCase(),
    url: itemUrl(raw.url, fullName),
    title,
    contentText: parts.join("\n\n") || title,
    summary: summary || null,
    tags: distinct([...topics, ...curators]),
    date: parseDate(raw.publishedAt),
  };
}

/** The better of two entries of the same repository, so the input order cannot matter. */
function betterDuplicate(a: PreparedItem, b: PreparedItem): PreparedItem {
  if (a.date && !b.date) return a;
  if (!a.date && b.date) return b;
  if (a.contentText.length !== b.contentText.length) {
    return a.contentText.length > b.contentText.length ? a : b;
  }
  return a;
}

function resolveMaxItems(value: number | undefined): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.floor(value);
  return DEFAULT_MAX_ITEMS;
}

/** Newest first. Entries without a date come last, ordered by name. */
function comparePrepared(a: PreparedItem, b: PreparedItem): number {
  const left = a.date ? a.date.getTime() : Number.NEGATIVE_INFINITY;
  const right = b.date ? b.date.getTime() : Number.NEGATIVE_INFINITY;
  if (left !== right) return right - left;
  return compare(a.key, b.key);
}

function prepareItems(
  items: readonly SyndicationItemInput[],
  options: SyndicationFeedOptions,
): PreparedItem[] {
  const unique = new Map<string, PreparedItem>();
  for (const raw of items ?? []) {
    const prepared = prepareItem(raw);
    if (!prepared) continue;
    const seen = unique.get(prepared.key);
    if (!seen) unique.set(prepared.key, prepared);
    else unique.set(prepared.key, betterDuplicate(seen, prepared));
  }
  const sorted = [...unique.values()].sort(comparePrepared);
  return sorted.slice(0, resolveMaxItems(options?.maxItems));
}

/* ------------------------------------------------------------------ *
 * Feed level
 * ------------------------------------------------------------------ */

/** A BCP 47 language tag, or nothing. */
function languageTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim();
  return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(tag) ? tag : null;
}

function feedTitle(options: SyndicationFeedOptions): string {
  return safeLine(options?.feedTitle) || "Asterism";
}

function feedDescription(options: SyndicationFeedOptions): string {
  return safeText(options?.feedDescription, MAX_SUMMARY_LENGTH);
}

/** The author of the feed, but only when the reader asked for it. */
function feedAuthor(options: SyndicationFeedOptions): string | null {
  if (options?.includeAuthor !== true) return null;
  const name = safeLine(options.authorName, MAX_TAG_LENGTH * 4);
  return name || null;
}

/* ------------------------------------------------------------------ *
 * JSON Feed 1.1
 * ------------------------------------------------------------------ */

/**
 * The feed as a JSON Feed 1.1 document.
 *
 * The private note of an item is not part of the result: a feed is meant to be shared.
 */
export function buildJsonFeed11(
  items: readonly SyndicationItemInput[],
  options: SyndicationFeedOptions,
): JsonFeed11Document {
  const prepared = prepareItems(items, options);
  const document: JsonFeed11Document = {
    version: "https://jsonfeed.org/version/1.1",
    title: feedTitle(options),
    items: [],
  };

  const homePageUrl = httpsUrl(options?.homePageUrl);
  if (homePageUrl) document.home_page_url = homePageUrl;
  const feedUrl = httpsUrl(options?.feedUrl);
  if (feedUrl) document.feed_url = feedUrl;
  const description = feedDescription(options);
  if (description) document.description = description;
  const language = languageTag(options?.language);
  if (language) document.language = language;
  const author = feedAuthor(options);
  if (author) document.authors = [{ name: author }];

  const usedIds = new Set<string>();
  for (const item of prepared) {
    let id = item.url;
    for (let suffix = 2; usedIds.has(id); suffix += 1) id = `${item.url}#${suffix}`;
    usedIds.add(id);
    const entry: JsonFeed11Item = {
      id,
      url: item.url,
      title: item.title,
      content_text: item.contentText,
    };
    if (item.summary) entry.summary = item.summary;
    if (item.date) entry.date_published = item.date.toISOString();
    if (item.tags.length) entry.tags = item.tags;
    document.items.push(entry);
  }
  return document;
}

/** The feed as JSON text. */
export function serializeJsonFeed11(
  items: readonly SyndicationItemInput[],
  options: SyndicationFeedOptions,
): string {
  return `${JSON.stringify(buildJsonFeed11(items, options), null, 2)}\n`;
}

/* ------------------------------------------------------------------ *
 * RSS 2.0
 * ------------------------------------------------------------------ */

/**
 * The feed as RSS 2.0.
 *
 * Every text and every attribute is escaped, and the control characters XML 1.0 forbids are
 * removed, so that a reader never sees a broken document.
 */
export function serializeRss20(
  items: readonly SyndicationItemInput[],
  options: SyndicationFeedOptions,
): string {
  const prepared = prepareItems(items, options);
  const title = escapeXml(feedTitle(options));
  const description = escapeXml(feedDescription(options) || feedTitle(options));
  const homePageUrl = httpsUrl(options?.homePageUrl) ?? PROJECT_URL;
  const feedUrl = httpsUrl(options?.feedUrl);
  const language = languageTag(options?.language);
  const author = feedAuthor(options);
  const generatedAt = parseDate(options?.generatedAt) ?? new Date();

  const lines: string[] = [XML_DECLARATION, '<rss version="2.0">', "  <channel>"];
  lines.push(`    <title>${title}</title>`);
  lines.push(`    <link>${escapeXml(homePageUrl)}</link>`);
  lines.push(`    <description>${description}</description>`);
  if (language) lines.push(`    <language>${escapeXml(language)}</language>`);
  if (author) lines.push(`    <managingEditor>${escapeXml(author)}</managingEditor>`);
  lines.push(`    <lastBuildDate>${toRfc2822(generatedAt)}</lastBuildDate>`);
  lines.push("    <generator>Asterism</generator>");
  if (feedUrl) {
    lines.push(
      `    <atom:link xmlns:atom="http://www.w3.org/2005/Atom" rel="self" type="application/rss+xml" href="${escapeXml(feedUrl)}"/>`,
    );
  }

  for (const item of prepared) {
    lines.push("    <item>");
    lines.push(`      <title>${escapeXml(item.title)}</title>`);
    lines.push(`      <link>${escapeXml(item.url)}</link>`);
    lines.push(`      <guid isPermaLink="false">${escapeXml(item.url)}</guid>`);
    lines.push(`      <description>${escapeXml(item.contentText)}</description>`);
    if (item.date) lines.push(`      <pubDate>${toRfc2822(item.date)}</pubDate>`);
    for (const tag of item.tags) lines.push(`      <category>${escapeXml(tag)}</category>`);
    lines.push("    </item>");
  }

  lines.push("  </channel>", "</rss>");
  return `${lines.join("\n")}\n`;
}
