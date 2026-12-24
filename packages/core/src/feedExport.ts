/**
 * Open-format exports: an Obsidian / Logseq note, an Atom 1.0 feed (RFC 4287) and an
 * OPML 2.0 subscription list.
 *
 * Pure TypeScript: no DOM, no I/O and no XML or YAML dependency. Three rules hold for all:
 * - Text is stripped of control characters first, then of credentials and local paths, and
 *   only then shortened and escaped. Any other order could reassemble or cut a token.
 * - Personal notes and AI verdicts only go to the Obsidian note, which stays with the reader.
 *   Atom and OPML files are made to be hosted or shared, so they never contain either.
 * - Invalid and duplicated inputs are skipped and counted, never exported half-broken.
 */
import { redactCredentialShapes, redactForPublic } from "./awesomeExport.ts";
import { SECRET_PLACEHOLDER } from "./gistSync.ts";
import type { Tastemaker } from "./types.ts";

/** One repository; callers join repo metadata with the reader's own data. */
export interface FeedExportRepo {
  /** `owner/name`. */
  fullName: string;
  /** Repository page. Items without a valid public http(s) URL are skipped. */
  url: string;
  /** Atom entry title. Default: `fullName`. */
  title?: string;
  description?: string;
  language?: string;
  topics?: readonly string[];
  /** The reader's own tags. Obsidian only. */
  tags?: readonly string[];
  stars?: number | null;
  /** SPDX id. */
  license?: string;
  /** The reader's own note. Obsidian only. */
  note?: string;
  /** What the AI triage concluded. Obsidian only. */
  verdict?: string;
  /** ISO date the repo was starred or kept. */
  savedAt?: string | null;
}

export interface FeedExportResult {
  content: string;
  /** Distinct repositories or people written. */
  itemCount: number;
  /** Items left out as invalid or duplicated. */
  skippedCount: number;
}

interface FeedExportBaseOptions {
  title?: string;
  /** Default: now. Pass it to get the same bytes for the same input. */
  exportedAt?: string | Date;
}

/** Texts written into the note, so that callers can localize them. */
export interface ObsidianExportLabels {
  stars: string;
  language: string;
  license: string;
  tags: string;
  note: string;
  verdict: string;
}

export interface ObsidianExportOptions extends FeedExportBaseOptions {
  /** Frontmatter tags added to `asterism` and `github-stars`. */
  tags?: readonly string[];
  labels?: Partial<ObsidianExportLabels>;
}

export interface AtomExportOptions extends FeedExportBaseOptions {
  /** GitHub login of the reader; names the author and gives the feed its own id. */
  login?: string;
  subtitle?: string;
  /** Names the author when there is no `login`. Default: "Asterism". */
  authorName?: string;
  /** Tells feeds without a `login` apart, as the fragment of the feed id. Default: `stars`. */
  feedKey?: string;
}

export type OpmlExportOptions = FeedExportBaseOptions;

export const PATH_PLACEHOLDER = "[redacted-path]";

const PROJECT_URL = "https://github.com/HowHaoChih/asterism";
const MAX_LABEL_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_NOTE_LENGTH = 10_000;

const DEFAULT_LABELS: ObsidianExportLabels = {
  stars: "Stars",
  language: "Language",
  license: "License",
  tags: "Tags",
  note: "Note",
  verdict: "AI verdict",
};

/* ------------------------------------------------------------------ *
 * Redaction
 * ------------------------------------------------------------------ */

/** Paths that name a user account, a machine or a key store. */
const LOCAL_PATHS: readonly RegExp[] = [
  /\bfile:\/\/[^\s"'<>|]+/gi,
  // Windows drives. An account name may contain spaces when a separator follows it.
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?!\/)(?:Users[\\/]+[^\\/\n"'<>|]{1,64}(?=[\\/]))?[^\s"'<>|]*/gi,
  /(?<![\\\w])\\\\[\w.$-]+\\[^\s"'<>|]+/g,
  // macOS and Linux homes. The lookbehind keeps the path of a web address.
  /(?<![\w.~:/%-])(?:\/mnt\/[a-z])?\/(?:home|Users)\/[^\s"'<>|]+/g,
  /(?<![\w.~:/%-])\/root\/[^\s"'<>|]+/g,
  /(?<![\w/])~\/\.(?:ssh|aws|gnupg|kube|docker|netrc|npmrc|config)\b[^\s"'<>|]*/g,
];

function redactPrivate(text: string): string {
  let out = text;
  for (const path of LOCAL_PATHS) out = out.replace(path, PATH_PLACEHOLDER);
  return redactForPublic(out);
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

/** Everything XML 1.0 forbids, C1 controls, and marks that hide or reorder text. */
const FORBIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\ufffe\uffff]|\p{Surrogate}/gu;

/** Raw (not yet escaped) text whose only control characters are line feeds. */
function safeLines(value: unknown): string {
  if (typeof value !== "string") return "";
  let text = value.replace(FORBIDDEN, "").replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n");
  const joined = text.replace(/[\u200c\u200d]/g, "");
  // Joiners are legitimate in emoji and some scripts, unless they split a token or a path.
  if (joined !== text && redactPrivate(joined) !== joined) text = joined;
  return redactPrivate(text);
}

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

function safeLine(value: unknown, maxLength = MAX_LABEL_LENGTH): string {
  return shorten(safeLines(value).replace(/\s+/g, " ").trim(), maxLength);
}

/** Distinct lines, compared without case; the first spelling wins. */
function distinct(values: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (value && !seen.has(key)) seen.set(key, value);
  }
  return [...seen.values()];
}

type ReadLabel = (value: unknown) => string;

/** `safeLine` that remembers: thousands of repositories share few languages and topics. */
function createLabelReader(): ReadLabel {
  const known = new Map<unknown, string>();
  return (value) => {
    let label = known.get(value);
    if (label === undefined) known.set(value, (label = safeLine(value)));
    return label;
  };
}

function safeList(values: unknown, read: ReadLabel): string[] {
  return Array.isArray(values) ? distinct(values.map(read)) : [];
}

function compare(a: string, b: string): number {
  // Code units rather than localeCompare, which depends on the machine.
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Null unless both RFC 3339 and RFC 822 can express the date. */
function parseDate(value: unknown): Date | null {
  if (!(value instanceof Date) && typeof value !== "string") return null;
  const date = new Date(value);
  const year = date.getUTCFullYear();
  return year >= 1 && year <= 9999 ? date : null;
}

function resolveExportDate(value: FeedExportBaseOptions["exportedAt"]): Date {
  return parseDate(value) ?? new Date();
}

/* ------------------------------------------------------------------ *
 * Repositories
 * ------------------------------------------------------------------ */

interface Entry {
  fullName: string;
  key: string;
  url: string;
  description: string;
  language: string;
  license: string;
  stars: number | null;
  savedAt: Date | null;
  repo: FeedExportRepo;
}

function publicUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^https?:\/\/[^\s\\]+$/i.test(value.trim())) return null;
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || !/[^.]\.[^.]/.test(url.hostname)) return null;
    const decoded = decodeURIComponent(url.href);
    if (decoded.search(FORBIDDEN) !== -1 || redactCredentialShapes(decoded) !== decoded) return null;
    // The path is the public repository name; only parameters can hold opaque secrets.
    const params = decodeURIComponent(url.search + url.hash);
    return !params || redactPrivate(params) === params ? url.href : null;
  } catch {
    return null;
  }
}

function toEntry(repo: FeedExportRepo, read: ReadLabel): Entry | null {
  if (!repo || typeof repo !== "object" || typeof repo.fullName !== "string") return null;
  const fullName = repo.fullName.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName) || redactCredentialShapes(fullName) !== fullName) return null;
  const url = publicUrl(repo.url);
  if (!url) return null;
  const license = read(repo.license);
  return {
    fullName,
    key: fullName.toLowerCase(),
    url,
    description: safeLine(repo.description, MAX_DESCRIPTION_LENGTH),
    language: read(repo.language),
    license: license === "NOASSERTION" ? "" : license,
    stars:
      typeof repo.stars === "number" && Number.isFinite(repo.stars) && repo.stars >= 0
        ? Math.floor(repo.stars)
        : null,
    savedAt: parseDate(repo.savedAt),
    repo,
  };
}

/** Valid, distinct repositories by name. */
function toEntries(repos: readonly FeedExportRepo[], read: ReadLabel): Entry[] {
  const unique = new Map<string, Entry>();
  for (const repo of repos) {
    const entry = toEntry(repo, read);
    if (entry && !unique.has(entry.key)) unique.set(entry.key, entry);
  }
  return [...unique.values()].sort((a, b) => compare(a.key, b.key));
}

/* ------------------------------------------------------------------ *
 * Obsidian / Logseq
 * ------------------------------------------------------------------ */

/** A YAML double-quoted scalar. JSON escapes are a subset of the YAML ones. */
function yamlString(text: string): string {
  return JSON.stringify(text);
}

/**
 * The tag as Obsidian and Logseq read it after a `#`: letters, digits, `_`, `-` and `/`,
 * with at least one character that is not a digit. Empty when nothing is left.
 */
function toTag(label: string): string {
  const tag = label
    .replace(/^#+/, "")
    .replace(/\+\+/g, "pp")
    .replace(/#/g, "sharp")
    .replace(/[^\p{L}\p{M}\p{N}_/-]+/gu, "-")
    .replace(/\/{2,}/g, "/")
    .replace(/^[-/]+|[-/]+$/g, "");
  return /^[\d/]+$/.test(tag) ? `_${tag}` : tag;
}

/** A redacted label must not become a tag that spells the placeholder. */
function toTags(values: unknown, read: ReadLabel): string[] {
  const labels = safeList(values, read).filter(
    (label) => !label.includes(SECRET_PLACEHOLDER) && !label.includes(PATH_PLACEHOLDER),
  );
  return distinct(labels.map(toTag));
}

/** Neutralizes Markdown, HTML and the Obsidian / Logseq extensions in one line of text. */
function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*[\]<>|~$^]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "\\&")
    // An underscore inside a word is literal, and may belong to a bare URL.
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
    // Tags, comments, highlights, macros and `key:: value` properties.
    .replace(/(^|[^\p{L}\p{N}/&])#/gu, "$1\\#")
    .replace(/%%/g, "\\%\\%")
    .replace(/==/g, "\\=\\=")
    .replace(/\{\{/g, "\\{\\{")
    .replace(/::(?=\s|$)/g, ":\\:")
    // A start that would open a list or a rule.
    .replace(/^(\s*)([+=-])/, "$1\\$2")
    .replace(/^(\s*\d+)([.)])/, "$1\\$2");
}

/** Keeps the line breaks of the text, which cannot leave the quote. */
function renderQuote(label: string, value: unknown): string {
  const text = shorten(safeLines(value).trim(), MAX_NOTE_LENGTH);
  if (!text) return "";
  const lines = text
    .split("\n")
    .map((line) => (line.trim() ? `> ${escapeMarkdown(line.replace(/\s+/g, " ").trim())}` : ">"));
  return `**${escapeMarkdown(label)}**\n\n${lines.join("\n")}`;
}

/** One note with YAML frontmatter and a section per repository, sorted by name. */
export function exportObsidianMarkdown(
  repos: readonly FeedExportRepo[],
  options: ObsidianExportOptions = {},
): FeedExportResult {
  const read = createLabelReader();
  const entries = toEntries(repos, read);
  const title = safeLine(options.title) || "GitHub Stars";
  const labels = { ...DEFAULT_LABELS };
  for (const key of Object.keys(labels) as Array<keyof ObsidianExportLabels>) {
    labels[key] = safeLine(options.labels?.[key]) || labels[key];
  }
  const tags = distinct(["asterism", "github-stars", ...toTags(options.tags, read)]);

  const blocks = [
    [
      "---",
      `title: ${yamlString(title)}`,
      "type: asterism-stars",
      `exported_at: ${yamlString(resolveExportDate(options.exportedAt).toISOString())}`,
      `count: ${entries.length}`,
      "tags:",
      ...tags.map((tag) => `  - ${yamlString(tag)}`),
      "---",
    ].join("\n"),
    `# ${escapeMarkdown(title)}`,
  ];

  for (const entry of entries) {
    const { repo } = entry;
    const repoTags = distinct([...toTags(repo.tags, read), ...toTags(repo.topics, read)]);
    const facts = [`- GitHub: <${entry.url}>`];
    const fact = (label: string, value: string) => {
      if (value) facts.push(`- ${escapeMarkdown(label)}: ${value}`);
    };
    fact(labels.stars, entry.stars === null ? "" : String(entry.stars));
    fact(labels.language, escapeMarkdown(entry.language));
    fact(labels.license, escapeMarkdown(entry.license));
    fact(labels.tags, repoTags.map((tag) => `#${tag}`).join(" "));

    blocks.push(`## ${escapeMarkdown(entry.fullName)}`);
    if (entry.description) blocks.push(escapeMarkdown(entry.description));
    blocks.push(facts.join("\n"));
    for (const quote of [renderQuote(labels.note, repo.note), renderQuote(labels.verdict, repo.verdict)]) {
      if (quote) blocks.push(quote);
    }
  }
  return {
    content: `${blocks.join("\n\n")}\n`,
    itemCount: entries.length,
    skippedCount: repos.length - entries.length,
  };
}

/* ------------------------------------------------------------------ *
 * XML
 * ------------------------------------------------------------------ */

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Text for element content and attribute values alike. */
function escapeXml(text: string): string {
  return text.replace(FORBIDDEN, "").replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

/**
 * GitHub's own rule: letters, digits and hyphens, at most 39, not starting with a hyphen.
 * Nothing it accepts needs escaping in a URL or in XML.
 */
function isGithubLogin(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(value);
}

/** Atom 1.0 (RFC 4287) with one entry per repository, most recently saved first. */
export function exportStarsAtomXml(
  repos: readonly FeedExportRepo[],
  options: AtomExportOptions = {},
): FeedExportResult {
  const exportedAt = resolveExportDate(options.exportedAt);
  const read = createLabelReader();
  // The sort is stable, so equal dates stay in name order. Undated ones go last.
  const entries = toEntries(repos, read).sort(
    (a, b) => (b.savedAt?.getTime() ?? -Infinity) - (a.savedAt?.getTime() ?? -Infinity) || 0,
  );
  const login = isGithubLogin(options.login) ? options.login : null;
  const page = login ? `https://github.com/${login}?tab=stars` : PROJECT_URL;

  const feedKey = /^[a-z][a-z0-9-]{0,38}$/.test(options.feedKey ?? "") ? options.feedKey : "stars";
  const subtitle = safeLine(options.subtitle, MAX_DESCRIPTION_LENGTH);

  const lines = [
    XML_DECLARATION,
    '<feed xmlns="http://www.w3.org/2005/Atom">',
    `  <id>${escapeXml(login ? page : `${PROJECT_URL}#${feedKey}`)}</id>`,
    `  <title type="text">${escapeXml(safeLine(options.title) || "GitHub Stars")}</title>`,
    ...(subtitle ? [`  <subtitle type="text">${escapeXml(subtitle)}</subtitle>`] : []),
    `  <updated>${exportedAt.toISOString()}</updated>`,
    `  <author><name>${escapeXml(login ?? (safeLine(options.authorName) || "Asterism"))}</name></author>`,
    `  <link rel="alternate" type="text/html" href="${escapeXml(page)}"/>`,
    `  <generator uri="${PROJECT_URL}">Asterism</generator>`,
  ];
  for (const entry of entries) {
    const facts = [
      entry.stars === null ? "" : `★ ${entry.stars}`,
      entry.language,
      entry.license,
    ].filter(Boolean);
    const summary = [entry.description || entry.fullName, facts.join(" · ")].filter(Boolean);
    lines.push(
      "  <entry>",
      `    <id>${escapeXml(entry.url)}</id>`,
      `    <title type="text">${escapeXml(safeLine(entry.repo.title) || entry.fullName)}</title>`,
      `    <updated>${(entry.savedAt ?? exportedAt).toISOString()}</updated>`,
    );
    if (entry.savedAt) lines.push(`    <published>${entry.savedAt.toISOString()}</published>`);
    lines.push(`    <link rel="alternate" type="text/html" href="${escapeXml(entry.url)}"/>`);
    for (const term of distinct([entry.language, ...safeList(entry.repo.topics, read)])) {
      lines.push(`    <category term="${escapeXml(term)}"/>`);
    }
    lines.push(`    <summary type="text">${escapeXml(summary.join(" — "))}</summary>`, "  </entry>");
  }
  lines.push("</feed>");
  return {
    content: `${lines.join("\n")}\n`,
    itemCount: entries.length,
    skippedCount: repos.length - entries.length,
  };
}

/**
 * OPML 2.0 with the public GitHub activity feed of every person. The note about a person is
 * the reader's own and is left out.
 */
export function exportTastemakersOpml(
  tastemakers: readonly Pick<Tastemaker, "login" | "displayName" | "bio">[],
  options: OpmlExportOptions = {},
): FeedExportResult {
  const people = new Map<string, Pick<Tastemaker, "login" | "displayName" | "bio">>();
  for (const person of tastemakers) {
    if (!isGithubLogin(person?.login)) continue;
    const key = person.login.toLowerCase();
    if (!people.has(key)) people.set(key, person);
  }
  const title = escapeXml(safeLine(options.title) || "GitHub Tastemakers");
  const outlines = [...people]
    .sort(([a], [b]) => compare(a, b))
    .map(([, { login, displayName, bio }]) => {
      const name = safeLine(displayName);
      const text = escapeXml(name && name !== login ? `${name} (@${login})` : login);
      const about = escapeXml(safeLine(bio, MAX_DESCRIPTION_LENGTH));
      const home = `https://github.com/${login}`;
      return (
        `      <outline type="rss" text="${text}" title="${text}"` +
        `${about && ` description="${about}"`} xmlUrl="${home}.atom" htmlUrl="${home}"/>`
      );
    });
  const lines = [
    XML_DECLARATION,
    '<opml version="2.0">',
    "  <head>",
    `    <title>${title}</title>`,
    `    <dateCreated>${resolveExportDate(options.exportedAt).toUTCString()}</dateCreated>`,
    "  </head>",
    "  <body>",
    // The body needs at least one outline even without people; readers show it as a folder.
    `    <outline text="${title}" title="${title}">`,
    ...outlines,
    "    </outline>",
    "  </body>",
    "</opml>",
  ];
  return {
    content: `${lines.join("\n")}\n`,
    itemCount: people.size,
    skippedCount: tastemakers.length - people.size,
  };
}
