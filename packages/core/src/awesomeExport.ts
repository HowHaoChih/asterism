/**
 * Public Awesome List and GitHub profile README generator.
 *
 * Pure TypeScript: no DOM, no I/O, no clock. The output is meant to be committed
 * to a public repository, which drives two rules:
 * - The same library always renders to the same bytes, whatever the input order
 *   or machine locale, and no timestamp is written. Volatile facts (stars) are
 *   opt-in, so a re-export only touches the lines that really changed.
 * - Every piece of text is stripped of credential-shaped content before it is
 *   shortened or escaped, and personal notes are only exported on request.
 */
import { mayContainSecret, redactSecrets, SECRET_PLACEHOLDER } from "./gistSync.ts";
import {
  DEFAULT_REPO_USAGE_STATUS,
  isRepoUsageStatus,
  REPO_USAGE_STATUSES,
  type RepoUsageStatus,
} from "./smartLists.ts";
import { mayContainToken, needsFolding } from "./textScan.ts";

export type AwesomeExportGroupBy = "collection" | "language" | "topic" | "stage";

/** Ties, and unknown stars or dates, always fall back to the lowercased full name. */
export type AwesomeExportSort = "stars" | "name" | "recent";

/** One repository; callers join repo metadata with the reader's own data. */
export interface AwesomeExportItem {
  /** `owner/name`. */
  fullName: string;
  /** Repository page. Items without a valid public http(s) URL are skipped. */
  url: string;
  description?: string;
  language?: string;
  topics?: readonly string[];
  stars?: number | null;
  /** SPDX id. */
  license?: string;
  /** Names of the reader's collections containing this repo. */
  collections?: readonly string[];
  /** A missing stage counts as `inbox`. */
  stage?: RepoUsageStatus;
  /** The reader's own note. */
  note?: string;
  /** ISO date the repo was starred or kept; drives the `recent` sort. */
  savedAt?: string;
}

/** Texts written into the document, so that callers can localize them. */
export interface AwesomeExportLabels {
  contents: string;
  /** Section of the repositories that belong to no group. Always last. */
  other: string;
  stages: Record<RepoUsageStatus, string>;
}

export interface AwesomeExportOptions {
  /** Default: `collection`. */
  groupBy?: AwesomeExportGroupBy;
  /** Default: `name`, the most diff-friendly; `stars` for a profile snippet. */
  sort?: AwesomeExportSort;
  title?: string;
  /** Introduction below the title. */
  description?: string;
  /** Default: true. A profile snippet never has a table of contents. */
  includeToc?: boolean;
  /** Default: false, because star counts change on every export. */
  includeStars?: boolean;
  /** Default: false. */
  includeLicense?: boolean;
  /** Default: false, because notes are private until the reader says otherwise. */
  includeNotes?: boolean;
  /** Keeps the first repositories in sort order. Default: all, or 12 for a snippet. */
  maxItems?: number;
  /** Renders a compact block to embed in a GitHub profile README. */
  profileSnippet?: boolean;
  labels?: Partial<Omit<AwesomeExportLabels, "stages">> & {
    stages?: Partial<AwesomeExportLabels["stages"]>;
  };
}

export interface AwesomeExportResult {
  markdown: string;
  /** Distinct repositories written; one may be listed in several collections. */
  repoCount: number;
  sectionCount: number;
  /** Items left out as invalid or duplicated. Those over `maxItems` do not count. */
  skippedCount: number;
}

export const AWESOME_SNIPPET_START = "<!-- ASTERISM:START -->";
export const AWESOME_SNIPPET_END = "<!-- ASTERISM:END -->";

const DEFAULT_SNIPPET_ITEMS = 12;
const MAX_LABEL_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 240;
const MAX_NOTE_LENGTH = 400;
/** A topic needs this many repositories to deserve its own section. */
const MIN_TOPIC_SIZE = 2;

const DEFAULT_LABELS: AwesomeExportLabels = {
  contents: "Contents",
  other: "Other",
  stages: {
    using: "Using",
    "want-to-try": "Want to try",
    reference: "Reference",
    inbox: "Inbox",
  },
};

/** Most useful to a visitor first. */
const STAGE_ORDER: readonly RepoUsageStatus[] = ["using", "want-to-try", "reference", "inbox"];

/** Topics that say nothing about what a repository does. */
export const GENERIC_TOPICS: ReadonlySet<string> = new Set(["hacktoberfest", "open-source", "opensource", "awesome", "github"]);

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Token formats missing from, or only partly consumed by, SECRET_PATTERNS. They
 * run first, so that no tail of a longer token survives. Each of them needs a
 * marker in `textScan.ts`.
 */
const TOKEN_SHAPES: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9_.-]{16,}/g,
  // The digit keeps slugs such as `sk-learn-extension-toolkit`.
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9])(?:npm|hf|gsk|dop_v1|r8|lin_api|ntn)_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])(?:xai|pypi|tvly|pplx)-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])ASIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])xapp-[A-Za-z0-9-]{10,}/g,
  // JSON Web Tokens. The bound keeps a long run of `-eyJ` from being rescanned at every one.
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /hooks\.slack\.com\/services\/[^\s)>\]]+/gi,
  /discord(?:app)?\.com\/api\/webhooks\/[^\s)>\]]+/gi,
];

const INVISIBLE = /[\u200c\u200d]/g;

/** Replaces every known token format with a placeholder. */
export function redactCredentialShapes(text: string): string {
  let out = text;
  if (mayContainToken(text)) {
    for (const shape of TOKEN_SHAPES) out = out.replace(shape, SECRET_PLACEHOLDER);
  } else if (!needsFolding(text)) return text;
  return redactSecrets(out).text;
}

/** The words that the labelled rules below start with; both rules need one. */
const SECRET_LABEL = /passw|passphrase|pwd|secret|token|(?:api|access|private|auth)[_-]?key|密碼|密码|金鑰|密钥|パスワード|비밀번호|bearer|basic/i;
/** A run as long as the opaque strings below. The lookbehind saves a new attempt at every letter. */
const OPAQUE_RUN = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{32}/;

/**
 * Stricter pass for text that becomes public: it also drops values introduced as
 * a secret and long opaque strings. A false positive costs a word; a miss leaks.
 * Shared by every public export, so that their rules cannot drift apart.
 */
export function redactForPublic(text: string): string {
  if (!mayContainSecret(text)) return text;
  let out = redactCredentialShapes(text);
  // Each rule only runs when its text has what the rule needs, which is rare.
  if (out.includes("@")) out = out.replace(/:\/\/[^\s/@]{1,256}@/g, `://${SECRET_PLACEHOLDER}@`);
  if (SECRET_LABEL.test(out)) {
    out = out
      .replace(
        /((?:passw(?:or)?d|passphrase|pwd|secret|token|(?:api|access|private|auth)[_-]?key|密碼|密码|金鑰|密钥|パスワード|비밀번호)[\w-]{0,40}["']?\s{0,4}[:=：＝]\s{0,4})(?:"[^"]+"|'[^']+'|[^\s"']{4,})/gi,
        `$1${SECRET_PLACEHOLDER}`,
      )
      .replace(/\b(bearer|basic)\s+(?=\S*[\d=])[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${SECRET_PLACEHOLDER}`);
  }
  if (OPAQUE_RUN.test(out)) {
    out = out
      .replace(/(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])/g, (run) =>
        /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run) ? SECRET_PLACEHOLDER : run,
      )
      .replace(/(?<![A-Za-z0-9])[A-Za-z0-9]{32,}/g, (run) =>
        /[A-Za-z]/.test(run) && /\d/.test(run) ? SECRET_PLACEHOLDER : run,
      );
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

function compare(a: string, b: string): number {
  // Code units rather than localeCompare, which depends on the machine.
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Any whitespace that is not already one plain space between two words. */
const UNEVEN_SPACE = /[^\S ]|[\u0000-\u001f\u007f-\u009f]| {2}/;

/** One line of raw (not yet escaped) text of any length, without credentials or hidden characters. */
export function publicLine(value: unknown): string {
  if (typeof value !== "string") return "";
  // Zero-width characters and bidi controls can hide a token or reorder the line.
  let text = value.replace(/[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g, "");
  const joined = text.replace(INVISIBLE, "");
  // Joiners are legitimate in emoji and some scripts, unless they split a token.
  if (joined !== text && redactForPublic(joined) !== joined) text = joined;
  const line = redactForPublic(text);
  return (UNEVEN_SPACE.test(line) ? line.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ") : line).trim();
}

/** Never cuts through a character that takes two code units. */
export function shortenPublicLine(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

/** One safe line of raw text. Redaction precedes shortening. */
function publicText(value: unknown, maxLength: number): string {
  return shortenPublicLine(publicLine(value), maxLength);
}

/** Escapes only what GitHub would interpret, to keep the source readable. */
function escapeInline(text: string): string {
  let out = text.replace(/[\\`*[\]<>|~$]/g, "\\$&");
  if (out.includes("&")) out = out.replace(/&(?=#?\w+;)/g, "\\&");
  // An underscore inside a word is literal, and may belong to a bare URL.
  return out.includes("_") ? out.replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_") : out;
}

/** Also neutralizes a start that would open a heading, list or rule. */
function escapeBlock(text: string): string {
  return escapeInline(text)
    .replace(/^[#+=-]/, "\\$&")
    .replace(/^(\d+)([.)])/, "$1\\$2");
}

/** Also keeps a trailing ` #` from being read as a closing sequence. */
function escapeHeading(text: string): string {
  return escapeInline(text).replace(/(^| )#/g, "$1\\#");
}

function asSentence(text: string): string {
  if (!text || /[.!?…。！？]$/.test(text)) return text;
  return text + (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text) ? "。" : ".");
}

// Shared with the README generator, so that both exports escape in the same way.
export {
  asSentence as asAwesomeSentence,
  escapeInline as escapeAwesomeInline,
  formatStars as formatAwesomeStars,
};

/**
 * The anchor GitHub gives to a heading with this rendered text, before it
 * numbers repeated ones.
 */
export function githubHeadingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** Numbers repeated anchors like GitHub: `c`, `c-1`, `c-2` for C, C++ and C#. */
export function createGithubSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = githubHeadingSlug(text);
    let slug = base;
    while (seen.has(slug)) {
      const next = seen.get(base)! + 1;
      seen.set(base, next);
      slug = `${base}-${next}`;
    }
    seen.set(slug, 0);
    return slug;
  };
}

/* ------------------------------------------------------------------ *
 * Items
 * ------------------------------------------------------------------ */

interface Entry {
  fullName: string;
  key: string;
  url: string;
  stars: number | null;
  savedAt: number;
  item: AwesomeExportItem;
}

function publicUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!/^https?:\/\/[^\s\\]+$/i.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !/[^.]\.[^.]/.test(url.hostname)) return null;
    const decoded = decodeURIComponent(url.href);
    if (redactCredentialShapes(decoded) !== decoded) return null;
    // The path is the public repository name; only parameters can hold opaque secrets.
    const params = decodeURIComponent(url.search + url.hash);
    if (redactForPublic(params) !== params) return null;
    return url.href.replace(
      /[()<>[\]|*`]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  } catch {
    return null;
  }
}

function toEntry(item: AwesomeExportItem): Entry | null {
  if (!item || typeof item !== "object" || typeof item.fullName !== "string") return null;
  const fullName = item.fullName.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName) || redactCredentialShapes(fullName) !== fullName) return null;
  const url = publicUrl(item.url);
  if (!url) return null;
  const savedAt = Date.parse(item.savedAt ?? "");
  return {
    fullName,
    key: fullName.toLowerCase(),
    url,
    stars:
      typeof item.stars === "number" && Number.isFinite(item.stars) && item.stars >= 0
        ? Math.floor(item.stars)
        : null,
    savedAt: Number.isNaN(savedAt) ? -Infinity : savedAt,
    item,
  };
}

function comparator(sort: AwesomeExportSort): (a: Entry, b: Entry) => number {
  // Keys are unique once duplicates are gone, so the order is total.
  const byName = (a: Entry, b: Entry) => compare(a.key, b.key);
  switch (sort) {
    case "stars":
      return (a, b) => (b.stars ?? -1) - (a.stars ?? -1) || byName(a, b);
    case "recent":
      return (a, b) => compareNumbersDesc(a.savedAt, b.savedAt) || byName(a, b);
    default:
      return byName;
  }
}

/** Unlike a subtraction, it holds for two infinite values. */
function compareNumbersDesc(a: number, b: number): number {
  return a === b ? 0 : a < b ? 1 : -1;
}

/* ------------------------------------------------------------------ *
 * Sections
 * ------------------------------------------------------------------ */

interface Section {
  label: string;
  entries: Entry[];
}

function cleanLabels(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.map((value) => publicText(value, MAX_LABEL_LENGTH)).filter(Boolean);
}

/** One topic per repository: the one it shares with the most others. */
function primaryTopics(entries: readonly Entry[]): (entry: Entry) => string[] {
  const topicsOf = new Map<Entry, string[]>();
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const topics = new Set(cleanLabels(entry.item.topics).map((topic) => topic.toLowerCase()));
    const useful = [...topics].filter((topic) => !GENERIC_TOPICS.has(topic));
    topicsOf.set(entry, useful);
    for (const topic of useful) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  const primary = new Map<Entry, string>();
  const sizes = new Map<string, number>();
  for (const [entry, topics] of topicsOf) {
    const [best] = topics.sort((a, b) => counts.get(b)! - counts.get(a)! || compare(a, b));
    if (best === undefined) continue;
    primary.set(entry, best);
    sizes.set(best, (sizes.get(best) ?? 0) + 1);
  }
  return (entry) => {
    const topic = primary.get(entry);
    return topic !== undefined && sizes.get(topic)! >= MIN_TOPIC_SIZE ? [topic] : [];
  };
}

function groupEntries(
  entries: readonly Entry[],
  groupBy: AwesomeExportGroupBy,
  labels: AwesomeExportLabels,
): Section[] {
  if (groupBy === "stage") {
    const stageOf = ({ item }: Entry) =>
      isRepoUsageStatus(item.stage) ? item.stage : DEFAULT_REPO_USAGE_STATUS;
    return STAGE_ORDER.map((stage) => ({
      label: labels.stages[stage],
      entries: entries.filter((entry) => stageOf(entry) === stage),
    })).filter((section) => section.entries.length > 0);
  }

  const labelsOf =
    groupBy === "topic"
      ? primaryTopics(entries)
      : groupBy === "language"
        ? ({ item }: Entry) => cleanLabels([item.language])
        : ({ item }: Entry) => cleanLabels(item.collections);

  // Names differing only by case are one section, spelled the same way every time.
  const sections = new Map<string, Section>();
  const add = (label: string, entry: Entry) => {
    const key = label.toLowerCase();
    const section = sections.get(key);
    if (!section) {
      sections.set(key, { label, entries: [entry] });
      return;
    }
    if (compare(label, section.label) < 0) section.label = label;
    if (section.entries.at(-1) !== entry) section.entries.push(entry);
  };
  for (const entry of entries) {
    const names = labelsOf(entry);
    if (names.length === 0) add(labels.other, entry);
    for (const name of names) add(name, entry);
  }
  const otherKey = labels.other.toLowerCase();
  return [...sections]
    .sort(([a], [b]) => Number(a === otherKey) - Number(b === otherKey) || compare(a, b))
    .map(([, section]) => section);
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

/** Rounds down, so that `999950` is `999.9k` and small changes rarely show. */
function formatStars(stars: number): string {
  if (stars < 1000) return String(stars);
  const [unit, suffix] = stars < 1_000_000 ? [1000, "k"] : [1_000_000, "M"];
  return `${Math.floor((stars * 10) / Number(unit)) / 10}${suffix}`;
}

function renderEntry(entry: Entry, opts: AwesomeExportOptions): string {
  const { item } = entry;
  let line = `- [${escapeInline(entry.fullName)}](${entry.url})`;
  const description = asSentence(publicText(item.description, MAX_DESCRIPTION_LENGTH));
  if (description) line += ` - ${escapeInline(description)}`;
  if (opts.includeStars && entry.stars !== null) line += ` ★ ${formatStars(entry.stars)}`;
  if (opts.includeLicense) {
    const license = publicText(item.license, 60).replace(/`/g, "");
    if (license && license !== "NOASSERTION") line += ` \`${license}\``;
  }
  if (opts.includeNotes) {
    const note = publicText(item.note, MAX_NOTE_LENGTH);
    if (note) line += `\n  > ${escapeBlock(note)}`;
  }
  return line;
}

function resolveLabels(custom: AwesomeExportOptions["labels"]): AwesomeExportLabels {
  const pick = (value: unknown, fallback: string) =>
    publicText(value, MAX_LABEL_LENGTH) || fallback;
  const stages = { ...DEFAULT_LABELS.stages };
  for (const stage of REPO_USAGE_STATUSES) {
    stages[stage] = pick(custom?.stages?.[stage], stages[stage]);
  }
  return {
    contents: pick(custom?.contents, DEFAULT_LABELS.contents),
    other: pick(custom?.other, DEFAULT_LABELS.other),
    stages,
  };
}

export function formatAwesomeMarkdown(
  items: readonly AwesomeExportItem[],
  opts: AwesomeExportOptions = {},
): AwesomeExportResult {
  const snippet = opts.profileSnippet === true;
  const labels = resolveLabels(opts.labels);

  const unique = new Map<string, Entry>();
  for (const item of items) {
    const entry = toEntry(item);
    if (entry && !unique.has(entry.key)) unique.set(entry.key, entry);
  }
  const skippedCount = items.length - unique.size;

  const requested = opts.maxItems ?? (snippet ? DEFAULT_SNIPPET_ITEMS : Infinity);
  const limit = Number.isNaN(requested) ? Infinity : Math.max(0, Math.floor(requested));
  const entries = [...unique.values()]
    .sort(comparator(opts.sort ?? (snippet ? "stars" : "name")))
    .slice(0, limit);
  const sections = groupEntries(entries, opts.groupBy ?? "collection", labels);
  const renderList = (section: Section) =>
    section.entries.map((entry) => renderEntry(entry, opts)).join("\n");

  const title =
    publicText(opts.title, MAX_LABEL_LENGTH) || (snippet ? "Featured toolbox" : "Awesome Stars");
  const intro = escapeBlock(publicText(opts.description, 1000));
  const counts = { repoCount: entries.length, sectionCount: sections.length, skippedCount };

  if (snippet) {
    const blocks = [AWESOME_SNIPPET_START];
    if (sections.length > 0) {
      blocks.push(`### ${escapeHeading(title)}`);
      if (intro) blocks.push(intro);
      for (const section of sections) {
        // A lone catch-all section needs no caption.
        if (sections.length > 1 || section.label !== labels.other) {
          blocks.push(`**${escapeInline(section.label)}**`);
        }
        blocks.push(renderList(section));
      }
    }
    blocks.push(AWESOME_SNIPPET_END);
    return { markdown: `${blocks.join("\n\n")}\n`, ...counts };
  }

  const blocks = [`# ${escapeHeading(title)}`];
  if (intro) blocks.push(intro);
  // Every heading takes part in the numbering, in document order.
  const slug = createGithubSlugger();
  slug(title);
  if (opts.includeToc !== false && sections.length > 0) {
    slug(labels.contents);
    const links = sections.map(({ label }) => {
      const anchor = slug(label);
      // A label made only of emoji has no anchor to link to.
      return anchor ? `- [${escapeInline(label)}](#${anchor})` : `- ${escapeBlock(label)}`;
    });
    blocks.push(`## ${escapeHeading(labels.contents)}`, links.join("\n"));
  }
  for (const section of sections) {
    blocks.push(`## ${escapeHeading(section.label)}`, renderList(section));
  }
  return { markdown: `${blocks.join("\n\n")}\n`, ...counts };
}
