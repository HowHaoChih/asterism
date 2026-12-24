/**
 * Awesome List README generator: a starred library as one publishable `README.md`.
 *
 * Pure TypeScript: no DOM, no I/O, no clock. The document is meant for a public repository, which
 * drives four rules:
 * - The same repositories and options always render to the same bytes. Order comes from code units,
 *   never from the locale of the machine.
 * - The only links are `https://github.com/<owner>/<repo>`, built from a validated pair, and the
 *   anchors of the document itself. A link the caller passes is never used, and GitHub gets no bare
 *   address to turn into a link.
 * - Personal notes are not even read unless the caller asks for them.
 * - Text that looks like a credential is replaced before it is shortened or escaped. The rules are
 *   those of every other public export.
 */
import {
  asAwesomeSentence,
  createGithubSlugger,
  escapeAwesomeInline,
  formatAwesomeStars,
  GENERIC_TOPICS,
  publicLine,
  redactCredentialShapes,
  shortenPublicLine,
} from "./awesomeExport.ts";
import { SECRET_PLACEHOLDER } from "./gistSync.ts";
import { wellFormed } from "./textScan.ts";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

/** `list` puts a repository in the section of every list it belongs to. */
export type AwesomeReadmeGrouping = "topic" | "language" | "list" | "flat";

/** Ties, and unknown stars or dates, fall back to the lowercased full name. */
export type AwesomeReadmeOrder = "stars_desc" | "name_asc" | "recent_push";

export type AwesomeReadmeLanguage = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** One repository; callers join repository metadata with the reader's own data. */
export interface AwesomeReadmeRepo {
  /** `owner/name`. Anything else is skipped. */
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[];
  stars?: number | null;
  /** SPDX id. */
  license?: string | null;
  archived?: boolean;
  /** ISO date of the last push; drives `recent_push`. */
  pushedAt?: string | null;
  /** Names of the reader's lists containing this repository. */
  collections?: readonly string[];
  /** The reader's own note. Only read with `includePersonalNotes`. */
  personalNote?: string | null;
}

export interface AwesomeReadmeOptions {
  /** Default: a title in the language of the document. */
  title?: string;
  /** One paragraph below the title. */
  subtitle?: string;
  /** Default: `topic`. */
  groupBy?: AwesomeReadmeGrouping;
  /** Default: `stars_desc`. */
  sort?: AwesomeReadmeOrder;
  /** Default: true. */
  includeToc?: boolean;
  /** Default: true. */
  includeStarsAndLicense?: boolean;
  /** Default: true. */
  excludeArchived?: boolean;
  /** Default: false, because notes are private until the reader says otherwise. */
  includePersonalNotes?: boolean;
  /** Language of the headings the generator writes itself. Unknown tags become English. */
  locale?: string | null;
}

export interface AwesomeReadmeSection {
  /** The heading as a reader sees it, not escaped. */
  label: string;
  /** Anchor GitHub gives to the heading; empty when the heading holds no letter or digit. */
  anchor: string;
  count: number;
}

export interface AwesomeReadmeResult {
  markdown: string;
  /** In document order, without the table of contents. */
  sections: AwesomeReadmeSection[];
  /** Distinct repositories written; one may be listed in several sections. */
  repoCount: number;
  sectionCount: number;
  /** Distinct repositories left out because they are archived. */
  excludedArchivedCount: number;
  /** Repositories left out as invalid or duplicated. */
  skippedCount: number;
  /** Suspected credentials replaced or dropped. */
  maskedSecretCount: number;
  /** Size of `markdown` in UTF-8 bytes. */
  byteLength: number;
}

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

export interface AwesomeReadmeLabels {
  title: string;
  contents: string;
  /** Section of the repositories that belong to no group. Always last. */
  other: string;
  /** The only section of an ungrouped document. */
  all: string;
}

const LABELS: Readonly<Record<AwesomeReadmeLanguage, AwesomeReadmeLabels>> = {
  "zh-TW": { title: "Awesome 收藏專案", contents: "目錄", other: "其他", all: "全部專案" },
  "zh-CN": { title: "Awesome 收藏项目", contents: "目录", other: "其他", all: "全部项目" },
  en: { title: "Awesome starred projects", contents: "Contents", other: "Other", all: "All projects" },
  ja: { title: "Awesome スター一覧", contents: "目次", other: "その他", all: "すべてのリポジトリ" },
  ko: { title: "Awesome 스타 목록", contents: "목차", other: "기타", all: "전체 저장소" },
};

/** Maps a BCP 47 tag to a supported language. An English document is still correct. */
export function resolveAwesomeReadmeLanguage(locale?: string | null): AwesomeReadmeLanguage {
  if (typeof locale !== "string") return "en";
  const [language, ...subtags] = locale.trim().toLowerCase().split(/[-_]/);
  if (language === "ja" || language === "ko") return language;
  if (language !== "zh") return "en";
  if (subtags.includes("hans")) return "zh-CN";
  return subtags.some((tag) => ["hant", "tw", "hk", "mo"].includes(tag)) ? "zh-TW" : "zh-CN";
}

/** The headings the generator writes itself, in one language. */
export function awesomeReadmeLabels(locale?: string | null): AwesomeReadmeLabels {
  return LABELS[resolveAwesomeReadmeLanguage(locale)];
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

const MAX_TITLE_LENGTH = 120;
const MAX_SUBTITLE_LENGTH = 240;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_NOTE_LENGTH = 400;
const MAX_LABEL_LENGTH = 60;
const MAX_LICENSE_LENGTH = 60;
/** A topic needs this many repositories to deserve its own section. */
const MIN_TOPIC_SIZE = 2;

/** Code units rather than `localeCompare`, which depends on the machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Unlike a subtraction, it holds for two infinite values. */
function compareNumbersDesc(a: number, b: number): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

function countPlaceholders(text: string): number {
  return text.split(SECRET_PLACEHOLDER).length - 1;
}

/** Cleans the text of one document and counts what it had to mask. */
class TextCleaner {
  masked = 0;
  /** Topics, languages, lists and licenses repeat a lot; each is only scanned once. */
  private readonly names = new Map<string, string>();

  /** A safe line, not yet escaped. */
  line(value: unknown, maxLength: number): string {
    if (typeof value !== "string" || value === "") return "";
    const text = shortenPublicLine(publicLine(wellFormed(value)), maxLength);
    // What the shortening cut off is not in the document, so it is not worth a warning.
    if (text.includes(SECRET_PLACEHOLDER)) {
      this.masked += Math.max(0, countPlaceholders(text) - countPlaceholders(value));
    }
    return text;
  }

  /** A short name, or an empty text when it held a credential: a masked name says nothing. */
  name(value: unknown, maxLength: number): string {
    if (typeof value !== "string") return "";
    const known = this.names.get(value);
    if (known !== undefined) return known;
    const line = this.line(value, Infinity);
    const name = line.includes(SECRET_PLACEHOLDER) ? "" : shortenPublicLine(line, maxLength);
    this.names.set(value, name);
    return name;
  }
}

/**
 * What GitHub turns into a link although it is not written as one: web and mail addresses. In a
 * README, unlike in a comment, a backslash does not prevent that; a code span does.
 */
const AUTOLINK =
  /(?:(?:https?|ftp):\/\/|www\.|(?:mailto|xmpp):)[!-[\]-_a-~]*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+[!-[\]-_a-~]*/gi;

/** A cheap test that every address above implies. */
const MAY_AUTOLINK = /[:@]|www/i;

/** Escapes a line of text. It then renders as it was typed, without markup and without links. */
function inline(text: string): string {
  if (!MAY_AUTOLINK.test(text)) return escapeAwesomeInline(text);
  let out = "";
  let end = 0;
  for (const match of text.matchAll(AUTOLINK)) {
    // Punctuation at the end belongs to the sentence.
    const address = match[0].replace(/[.,;:!?'")\]}>*_~]+$/, "");
    if (!address) continue;
    out += `${escapeAwesomeInline(text.slice(end, match.index))}\`${address}\``;
    end = match.index + address.length;
  }
  return out + escapeAwesomeInline(text.slice(end));
}

/** Also neutralizes a start that would open a heading, list or rule. */
function block(text: string): string {
  return inline(text)
    .replace(/^[#+=-]/, "\\$&")
    .replace(/^(\d+)([.)])/, "$1\\$2");
}

/** Also keeps a trailing ` #` from being read as a closing sequence. */
function heading(text: string): string {
  return inline(text).replace(/(^| )#/g, "$1\\#");
}

/* ------------------------------------------------------------------ *
 * Repositories
 * ------------------------------------------------------------------ */

const OWNER_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * The page of a repository, or null unless the name is a plain `owner/repo` pair as GitHub allows
 * it. A URL, a path, a traversal or a name that looks like a credential is refused.
 */
export function awesomeReadmeRepoUrl(fullName: unknown): string | null {
  if (typeof fullName !== "string") return null;
  const [owner, repo, ...rest] = fullName.split("/");
  if (rest.length > 0 || !OWNER_RE.test(owner!) || !REPO_RE.test(repo ?? "")) return null;
  if (repo === "." || repo === ".." || /\.git$/i.test(repo!)) return null;
  if (redactCredentialShapes(fullName) !== fullName) return null;
  return `https://github.com/${fullName}`;
}

interface Entry {
  repo: AwesomeReadmeRepo;
  fullName: string;
  key: string;
  url: string;
  stars: number | null;
  pushedAt: number;
}

function toEntry(repo: AwesomeReadmeRepo): Entry | null {
  if (!repo || typeof repo !== "object" || typeof repo.fullName !== "string") return null;
  const fullName = repo.fullName.trim();
  const url = awesomeReadmeRepoUrl(fullName);
  if (!url) return null;
  const pushedAt = typeof repo.pushedAt === "string" ? Date.parse(repo.pushedAt) : NaN;
  return {
    repo,
    fullName,
    key: fullName.toLowerCase(),
    url,
    stars:
      typeof repo.stars === "number" && Number.isFinite(repo.stars) && repo.stars >= 0
        ? Math.floor(repo.stars)
        : null,
    pushedAt: Number.isNaN(pushedAt) ? -Infinity : pushedAt,
  };
}

function comparator(sort: AwesomeReadmeOrder): (a: Entry, b: Entry) => number {
  // Keys are unique once duplicates are gone, so the order is total.
  const byName = (a: Entry, b: Entry) => compare(a.key, b.key);
  switch (sort) {
    case "name_asc":
      return byName;
    case "recent_push":
      return (a, b) => compareNumbersDesc(a.pushedAt, b.pushedAt) || byName(a, b);
    default:
      return (a, b) => (b.stars ?? -1) - (a.stars ?? -1) || byName(a, b);
  }
}

/* ------------------------------------------------------------------ *
 * Sections
 * ------------------------------------------------------------------ */

interface Group {
  label: string;
  entries: Entry[];
}

function cleanNames(values: unknown, cleaner: TextCleaner): string[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => cleaner.name(value, MAX_LABEL_LENGTH)).filter(Boolean);
}

/**
 * One topic per repository: the one it shares with the most others. Its first topic would leave
 * most sections with a single entry.
 */
function sharedTopics(
  entries: readonly Entry[],
  cleaner: TextCleaner,
): (entry: Entry) => string[] {
  const topicsOf = new Map<Entry, Set<string>>();
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const topics = new Set<string>();
    for (const name of cleanNames(entry.repo.topics, cleaner)) {
      const topic = name.toLowerCase();
      if (GENERIC_TOPICS.has(topic) || topics.has(topic)) continue;
      topics.add(topic);
      counts.set(topic, (counts.get(topic) ?? 0) + 1);
    }
    topicsOf.set(entry, topics);
  }
  const primary = new Map<Entry, string>();
  const sizes = new Map<string, number>();
  for (const [entry, topics] of topicsOf) {
    let best: string | undefined;
    for (const topic of topics) {
      if (best === undefined || (counts.get(best)! - counts.get(topic)! || compare(topic, best)) < 0) {
        best = topic;
      }
    }
    if (best === undefined) continue;
    primary.set(entry, best);
    sizes.set(best, (sizes.get(best) ?? 0) + 1);
  }
  return (entry) => {
    const topic = primary.get(entry);
    return topic !== undefined && sizes.get(topic)! >= MIN_TOPIC_SIZE ? [topic] : [];
  };
}

/** Keeps the order of the entries inside each section. */
function groupEntries(
  entries: readonly Entry[],
  groupBy: AwesomeReadmeGrouping,
  labels: AwesomeReadmeLabels,
  cleaner: TextCleaner,
): Group[] {
  if (entries.length === 0) return [];
  if (groupBy === "flat") return [{ label: labels.all, entries: [...entries] }];

  const labelsOf =
    groupBy === "language"
      ? ({ repo }: Entry) => cleanNames([repo.language], cleaner)
      : groupBy === "list"
        ? ({ repo }: Entry) => cleanNames(repo.collections, cleaner)
        : sharedTopics(entries, cleaner);

  // Names differing only by case are one section, spelled the same way every time. A Map keeps a
  // list called "__proto__" an ordinary one.
  const groups = new Map<string, Group>();
  const add = (label: string, entry: Entry) => {
    const key = label.toLowerCase();
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { label, entries: [entry] });
      return;
    }
    if (compare(label, group.label) < 0) group.label = label;
    if (group.entries.at(-1) !== entry) group.entries.push(entry);
  };
  for (const entry of entries) {
    const names = labelsOf(entry);
    if (names.length === 0) add(labels.other, entry);
    for (const name of names) add(name, entry);
  }
  const otherKey = labels.other.toLowerCase();
  return [...groups]
    .sort(([a], [b]) => Number(a === otherKey) - Number(b === otherKey) || compare(a, b))
    .map(([, group]) => group);
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

function renderEntry(entry: Entry, options: AwesomeReadmeOptions, cleaner: TextCleaner): string {
  const { repo } = entry;
  let line = `- [${escapeAwesomeInline(entry.fullName)}](${entry.url})`;
  const description = asAwesomeSentence(cleaner.line(repo.description, MAX_DESCRIPTION_LENGTH));
  if (description) line += ` - ${inline(description)}`;
  if (options.includeStarsAndLicense !== false) {
    if (entry.stars !== null) line += ` ★ ${formatAwesomeStars(entry.stars)}`;
    const license = cleaner.name(repo.license, MAX_LICENSE_LENGTH).replace(/`/g, "").trim();
    if (license && license !== "NOASSERTION") line += ` \`${license}\``;
  }
  if (options.includePersonalNotes === true) {
    const note = cleaner.line(repo.personalNote, MAX_NOTE_LENGTH);
    if (note) line += `\n  > ${block(note)}`;
  }
  return line;
}

/** Builds the document. Never throws on malformed repositories; it skips and counts them. */
export function generateAwesomeReadme(
  repos: readonly AwesomeReadmeRepo[],
  options: AwesomeReadmeOptions = {},
): AwesomeReadmeResult {
  const labels = awesomeReadmeLabels(options.locale);
  const cleaner = new TextCleaner();
  const source = Array.isArray(repos) ? repos : [];

  const unique = new Map<string, Entry>();
  for (const repo of source) {
    const entry = toEntry(repo);
    if (entry && !unique.has(entry.key)) unique.set(entry.key, entry);
  }
  const entries = [...unique.values()]
    .filter(({ repo }) => options.excludeArchived === false || repo.archived !== true)
    .sort(comparator(options.sort ?? "stars_desc"));
  const groups = groupEntries(entries, options.groupBy ?? "topic", labels, cleaner);

  const title = cleaner.line(options.title, MAX_TITLE_LENGTH) || labels.title;
  const subtitle = cleaner.line(options.subtitle, MAX_SUBTITLE_LENGTH);
  const blocks = [`# ${heading(title)}`];
  if (subtitle) blocks.push(block(subtitle));

  // Every heading takes part in the numbering of repeated anchors, in document order.
  const slug = createGithubSlugger();
  slug(title);
  const withToc = options.includeToc !== false && groups.length > 0;
  if (withToc) slug(labels.contents);
  const sections = groups.map(
    ({ label, entries: { length: count } }): AwesomeReadmeSection => ({
      label,
      anchor: slug(label),
      count,
    }),
  );
  if (withToc) {
    const links = sections.map(({ label, anchor }) =>
      // A label made only of emoji has no anchor to link to.
      anchor ? `- [${inline(label)}](#${anchor})` : `- ${block(label)}`,
    );
    blocks.push(`## ${heading(labels.contents)}`, links.join("\n"));
  }
  // A repository in several lists is rendered, and its secrets are counted, once.
  const lines = new Map<Entry, string>();
  const lineOf = (entry: Entry) => {
    let line = lines.get(entry);
    if (line === undefined) lines.set(entry, (line = renderEntry(entry, options, cleaner)));
    return line;
  };
  for (const { label, entries: members } of groups) {
    blocks.push(`## ${heading(label)}`, members.map(lineOf).join("\n"));
  }

  const markdown = `${blocks.join("\n\n")}\n`;
  return {
    markdown,
    sections,
    repoCount: entries.length,
    sectionCount: sections.length,
    excludedArchivedCount: unique.size - entries.length,
    skippedCount: source.length - unique.size,
    maskedSecretCount: cleaner.masked,
    byteLength: new TextEncoder().encode(markdown).length,
  };
}
