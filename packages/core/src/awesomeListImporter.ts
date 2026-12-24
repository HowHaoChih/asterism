/**
 * Awesome List / Markdown section importer.
 *
 * Users paste a public "awesome" README (or a team Markdown checklist) and get
 * back a structured preview: every GitHub project found, the section it was
 * listed under, a normalized tag proposal per section, and a count of what is
 * new versus already starred.
 *
 * The parser is deliberately dependency-free and defensive:
 * - no DOM, no I/O, no clock, no dynamic evaluation;
 * - only linear-time scanning: one pass over the lines, no nested quantifiers
 *   and no unbounded run that is rescanned from each of its characters, so it
 *   is ReDoS safe;
 * - every input is bounded by maxBytes / maxEntries before it is walked;
 * - only `https://github.com/owner/repo` survives; every other host, scheme
 *   or shape is rejected before it can become an entry;
 * - section names and tags live in Map / Set, so a heading called
 *   `__proto__` cannot poison an object prototype.
 */

export const MAX_AWESOME_MARKDOWN_BYTES = 512 * 1024;
export const MAX_AWESOME_IMPORT_ENTRIES = 1000;

/** Hard ceiling on the tags one entry may carry. */
export const MAX_AWESOME_SUGGESTED_TAGS = 6;

/** Hard ceiling on the length of a stored description. */
export const MAX_AWESOME_DESCRIPTION_LENGTH = 240;

/** Hard ceiling on the length of a stored display title. */
export const MAX_AWESOME_DISPLAY_TITLE_LENGTH = 200;

/** The locales the summary can be written in. */
export type AwesomeImportLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** One repository found in the pasted Markdown. */
export interface AwesomeImportEntry {
  /** `owner/repo`, keeping the casing of the first valid mention. */
  fullName: string;
  /** Normalized to `https://github.com/owner/repo`. */
  url: string;
  /** Link text, with Markdown and HTML removed. */
  displayTitle: string;
  /** Plain text after the link, masked and shortened. */
  description: string;
  /** Section paths this repository was listed under. */
  sections: string[];
  /** Lowercase tag proposals derived from the section path. */
  suggestedTags: string[];
  /** Whether the reader already starred this repository. */
  alreadyStarred: boolean;
}

/** One section of the source document and the projects listed in it. */
export interface AwesomeSectionGroup {
  /** e.g. `Databases / Embedded`, or the localized `General` group. */
  sectionPath: string;
  /** Tag proposal for the group. */
  suggestedTag: string;
  /** Number of distinct repositories in the group. */
  count: number;
  /** The repositories, in first-seen order. */
  repoFullNames: string[];
}

/** Everything the caller needs to render an import preview. */
export interface AwesomeListImportPreview {
  /** Resolved locale of `summaryText`. */
  locale: AwesomeImportLocale;
  /** The first H1 of the document, when there is one. */
  listTitle: string | null;
  /** Deduplicated entries, in first-seen order. */
  entries: AwesomeImportEntry[];
  /** Section groups, in first-seen order. */
  sectionGroups: AwesomeSectionGroup[];
  /** Link syntaxes that were looked at, valid or not. */
  totalLinksScanned: number;
  /** Distinct valid repositories. */
  validCount: number;
  /** Entries that are not starred yet. */
  newCount: number;
  /** Entries that are already starred. */
  alreadyStarredCount: number;
  /** Repeated mentions of a repository that were merged. */
  duplicateMergedCount: number;
  /** Links that were rejected (bad URL, badge, image, noise section). */
  skippedCount: number;
  /** Whether a budget cut the document or the result. */
  truncated: boolean;
  /** Which budget was hit. */
  truncatedReason: "bytes" | "entries" | null;
  /** Localized one-line summary. */
  summaryText: string;
}

export interface AwesomeListImportOptions {
  /** `zh-TW` / `zh-CN` / `en` / `ja` / `ko`; unknown values fall back to `en`. */
  locale?: string;
  /** Repositories the reader already starred; compared case-insensitively. */
  existingFullNames?: Iterable<string>;
  /** Byte budget for the payload. Defaults to `MAX_AWESOME_MARKDOWN_BYTES`. */
  maxBytes?: number;
  /** Entry budget for the result. Defaults to `MAX_AWESOME_IMPORT_ENTRIES`. */
  maxEntries?: number;
}

/** Placeholder written over anything that looks like a credential. */
export const AWESOME_REDACTED_PLACEHOLDER = "[REDACTED]";

/* ------------------------------------------------------------------ *
 * Locale
 * ------------------------------------------------------------------ */

const SUPPORTED_LOCALES: readonly AwesomeImportLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

interface LocaleCopy {
  /** Name of the group that holds repositories listed outside any section. */
  generalGroup: string;
  /** One-line summary of the import. */
  summary: (valid: number, groups: number, added: number, starred: number) => string;
  /** Appended when the payload or the result was cut. */
  truncated: string;
}

const LOCALE_COPY: Record<AwesomeImportLocale, LocaleCopy> = {
  en: {
    generalGroup: "General",
    summary: (valid, groups, added, starred) =>
      `Found ${valid} repositories in ${groups} section${groups === 1 ? "" : "s"} (${added} new, ${starred} already starred).`,
    truncated: " Input was truncated.",
  },
  "zh-TW": {
    generalGroup: "未分類",
    summary: (valid, groups, added, starred) =>
      `在 ${groups} 個章節中找到 ${valid} 個專案（新增 ${added} 個、已星標 ${starred} 個）。`,
    truncated: "（輸入內容已截斷）",
  },
  "zh-CN": {
    generalGroup: "未分类",
    summary: (valid, groups, added, starred) =>
      `在 ${groups} 个章节中找到 ${valid} 个项目（新增 ${added} 个、已星标 ${starred} 个）。`,
    truncated: "（输入内容已截断）",
  },
  ja: {
    generalGroup: "一般",
    summary: (valid, groups, added, starred) =>
      `${groups} 個のセクションで ${valid} 件のリポジトリを発見しました（新規 ${added} 件、スター済み ${starred} 件）。`,
    truncated: "（入力は途中で省略されました）",
  },
  ko: {
    generalGroup: "일반",
    summary: (valid, groups, added, starred) =>
      `${groups}개 섹션에서 ${valid}개의 저장소를 찾았습니다 (신규 ${added}개, 이미 즐겨찾기 ${starred}개).`,
    truncated: " (입력이 잘렸습니다).",
  },
};

/** Resolves the requested locale; anything unknown falls back to English. */
export function resolveAwesomeImportLocale(input?: string | null): AwesomeImportLocale {
  if (typeof input !== "string") return "en";
  const value = input.trim().replace(/_/g, "-").toLowerCase();
  if (!value) return "en";
  for (const locale of SUPPORTED_LOCALES) {
    if (locale.toLowerCase() === value) return locale;
  }
  if (value === "zh-hant" || value.startsWith("zh-hant-")) return "zh-TW";
  if (value === "zh-hans" || value.startsWith("zh-hans-")) return "zh-CN";
  return "en";
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

/** A character that could start Markdown or HTML decoration. */
const DECORATION_RE = /[<\[*_`~&]/;

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HTML_TAG_RE = /<\/?[A-Za-z][^<>]*>/g;
const EMOJI_RE = /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u{FE0F}\u{200D}\u{20E3}]/gu;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  times: "×",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  deg: "°",
  laquo: "«",
  raquo: "»",
};

/** Credential shapes that must never reach the library. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,60}\d)[A-Za-z0-9_-]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
];

/** One cheap scan that tells whether the expensive patterns can match at all. */
const SECRET_CANDIDATE_RE = /gh[pousr]_|github_pat_|sk-|AIza|AKIA|[Bb]earer\s/;

/** Replaces every credential-shaped run with a placeholder. */
export function maskAwesomeSecrets(text: string): string {
  if (!SECRET_CANDIDATE_RE.test(text)) return text;
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match) =>
      /^bearer/i.test(match) ? `Bearer ${AWESOME_REDACTED_PLACEHOLDER}` : AWESOME_REDACTED_PLACEHOLDER,
    );
  }
  return out;
}

/** Decodes the HTML entities that show up in README text. */
export function decodeAwesomeEntities(text: string): string {
  return text.replace(/&(#[Xx]?[0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);/g, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const hex = entity[1] === "x" || entity[1] === "X";
      const code = Number.parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named ?? match;
  });
}

/** Removes HTML comments and tags. */
function stripHtml(text: string): string {
  return text.replace(HTML_COMMENT_RE, " ").replace(HTML_TAG_RE, " ");
}

/**
 * Removes Markdown and HTML decoration while keeping the words.
 * Entities are decoded first and the tags are stripped again afterwards, so
 * `&lt;script&gt;` cannot come back as a live tag.
 */
function cleanInlineText(raw: string): string {
  // Most descriptions hold no decoration at all; the fast path keeps the
  // common case to a single pass.
  if (!DECORATION_RE.test(raw)) return raw.replace(/\s+/g, " ").trim();
  let text = stripHtml(raw);
  text = decodeAwesomeEntities(text);
  text = stripHtml(text);
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/`+/g, "");
  text = text.replace(/\*\*|__|~~/g, "").replace(/\*/g, "");
  text = text.replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "");
  text = text.replace(/\s+/g, " ").trim();
  return text;
}

/** Shortens without splitting a surrogate pair. */
function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength - 1).join("").trimEnd()}…`;
}

/**
 * Turns a heading into a tag: lowercase, punctuation removed, spaces joined
 * with a dash. Non-latin scripts are kept, because they are useful as-is.
 */
export function slugifyAwesomeTag(raw: string): string {
  let text = raw.replace(EMOJI_RE, "").replace(/<[^>]*>/g, " ").trim().toLowerCase();
  text = text.replace(/[^\p{L}\p{N}\s._-]+/gu, " ");
  text = text.replace(/[\s._-]+/g, "-");
  text = text.replace(/^-+|-+$/g, "");
  return text;
}

/* ------------------------------------------------------------------ *
 * Sections
 * ------------------------------------------------------------------ */

/** Sections that only hold furniture: they never contribute an entry. */
const NOISE_SECTIONS: ReadonlySet<string> = new Set([
  "contents",
  "tableofcontents",
  "table-of-contents",
  "toc",
  "index",
  "contributing",
  "contribution",
  "contributions",
  "howtocontribute",
  "license",
  "licence",
  "licenses",
  "licences",
  "footnotes",
  "footnote",
  "relatedlists",
  "related",
  "resources",
  "acknowledgements",
  "acknowledgments",
  "credits",
  "contributors",
  "maintainers",
  "authors",
  "sponsors",
  "sponsorships",
  "faq",
  "copyright",
  "disclaimer",
  "legal",
  "notice",
  "starhistory",
]);

/** Key used to compare section names regardless of case, spacing or symbols. */
function sectionKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replace(/[-\s]+/g, "");
}

/* ------------------------------------------------------------------ *
 * URLs
 * ------------------------------------------------------------------ */

/** GitHub paths that are site features, never repositories. */
const RESERVED_OWNERS: ReadonlySet<string> = new Set([
  "features",
  "topics",
  "explore",
  "sponsors",
  "settings",
  "marketplace",
  "pricing",
  "login",
  "signup",
  "about",
  "orgs",
  "pulls",
  "issues",
  "notifications",
  "trending",
  "collections",
  "events",
  "site",
  "security",
  "contact",
  "enterprise",
  "customer-stories",
  "readme",
]);

/** Hosts that only ever serve badges. */
const BADGE_HOSTS: ReadonlySet<string> = new Set([
  "shields.io",
  "img.shields.io",
  "awesome.re",
  "badgen.net",
  "badge.fury.io",
  "travis-ci.org",
  "travis-ci.com",
  "codecov.io",
  "circleci.com",
  "coveralls.io",
  "appveyor.com",
  "gitpod.io",
  "codeclimate.com",
  "herokucdn.com",
  "img.ionic.io",
  "repology.org",
]);

const NON_ASCII_RE = /[^\x00-\x7f]/;

const OWNER_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const REPO_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export interface AwesomeRepoRef {
  owner: string;
  repo: string;
  fullName: string;
}

/**
 * Accepts only `http(s)://github.com/owner/repo` and returns its canonical
 * form. Credentials, ports, look-alike hosts, traversal and reserved GitHub
 * routes are rejected.
 */
export function parseAwesomeGithubUrl(raw: string): AwesomeRepoRef | null {
  const scan = scanAwesomeUrl(raw);
  return scan.kind === "repo" ? scan.ref : null;
}

/** The outcome of reading one href. */
type AwesomeUrlScan =
  | { kind: "repo"; ref: AwesomeRepoRef }
  | { kind: "badge" }
  | { kind: "invalid" };

/**
 * Reads one href in a single pass. Only `http(s)://github.com/owner/repo`
 * survives; badge hosts are reported apart so the caller can count them.
 */
function scanAwesomeUrl(raw: string): AwesomeUrlScan {
  if (typeof raw !== "string") return { kind: "invalid" };
  const value = raw.trim();
  if (!value) return { kind: "invalid" };
  if (!/^https?:\/\//i.test(value)) return { kind: "invalid" };

  let rest = value.replace(/^https?:\/\//i, "");
  const cut = rest.search(/[?#]/);
  if (cut >= 0) rest = rest.slice(0, cut);
  if (!rest) return { kind: "invalid" };

  const slash = rest.indexOf("/");
  const rawHost = slash < 0 ? rest : rest.slice(0, slash);
  // Credentials or a port never belong to a project link.
  if (rawHost.includes("@") || rawHost.includes(":")) return { kind: "invalid" };
  const host = rawHost.toLowerCase();
  if (BADGE_HOSTS.has(host)) return { kind: "badge" };
  if (host !== "github.com" && host !== "www.github.com") return { kind: "invalid" };
  if (slash < 0) return { kind: "invalid" };

  const path = rest.slice(slash + 1);
  if (!path) return { kind: "invalid" };
  const rawSegments = path.split("/").filter((segment) => segment.length > 0);
  if (rawSegments.length < 2) return { kind: "invalid" };

  let owner = rawSegments[0] ?? "";
  let repo = rawSegments[1] ?? "";
  if (path.includes("%")) {
    // A percent-encoded path may hide a traversal, so every segment is
    // decoded and checked.
    const decoded: string[] = [];
    for (const segment of rawSegments) {
      let value: string;
      try {
        value = decodeURIComponent(segment);
      } catch {
        return { kind: "invalid" };
      }
      if (value.includes("..") || value.includes("/") || value.includes("\\")) {
        return { kind: "invalid" };
      }
      decoded.push(value);
    }
    owner = decoded[0] ?? "";
    repo = decoded[1] ?? "";
  } else if (path.includes("..")) {
    // No traversal, in any spelling.
    return { kind: "invalid" };
  }
  if (!owner || !repo) return { kind: "invalid" };
  if (repo.toLowerCase().endsWith(".git")) repo = repo.slice(0, -4);
  if (!repo) return { kind: "invalid" };
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) return { kind: "invalid" };
  if (RESERVED_OWNERS.has(owner.toLowerCase())) return { kind: "invalid" };

  return { kind: "repo", ref: { owner, repo, fullName: `${owner}/${repo}` } };
}

/* ------------------------------------------------------------------ *
 * Markdown scanning
 * ------------------------------------------------------------------ */

interface RawLink {
  /** Index of the opening bracket (or angle bracket). */
  start: number;
  /** Index just after the closing parenthesis. */
  end: number;
  /** Index of the first character of the link text. */
  textStart: number;
  /** Index of the closing bracket of the link text. */
  textEnd: number;
  /** The raw href. */
  href: string;
  /** Whether the link was an image. */
  isImage: boolean;
}

/**
 * One pass over a line, collecting inline links, images and autolinks.
 * A single pass keeps the cost linear even for hostile lines: an unmatched
 * bracket is consumed, never rescanned.
 */
function scanLinks(line: string): RawLink[] {
  const links: RawLink[] = [];
  const length = line.length;
  let index = 0;
  let bracketDepth = 0;
  let textStart = -1;

  // Character codes, not characters: the scan must stay cheap on long lines.
  while (index < length) {
    const code = line.charCodeAt(index);
    if (code === CODE_BACKSLASH) {
      index += 2;
      continue;
    }
    if (code === CODE_BRACKET_OPEN) {
      if (bracketDepth === 0) textStart = index + 1;
      bracketDepth += 1;
      index += 1;
      continue;
    }
    if (code === CODE_BRACKET_CLOSE) {
      if (bracketDepth === 0) {
        index += 1;
        continue;
      }
      bracketDepth -= 1;
      const textEnd = index;
      index += 1;
      if (bracketDepth > 0) continue;
      const start = textStart - 1;
      if (line.charCodeAt(index) !== CODE_PAREN_OPEN) continue;

      let cursor = index + 1;
      let depth = 1;
      while (cursor < length) {
        const inner = line.charCodeAt(cursor);
        if (inner === CODE_BACKSLASH) {
          cursor += 2;
          continue;
        }
        if (inner === CODE_PAREN_OPEN) depth += 1;
        else if (inner === CODE_PAREN_CLOSE) {
          depth -= 1;
          if (depth === 0) break;
        }
        cursor += 1;
      }
      if (depth !== 0) {
        index = cursor;
        continue;
      }

      links.push({
        start,
        end: cursor + 1,
        textStart,
        textEnd,
        href: extractAwesomeHref(line.slice(index + 1, cursor)),
        isImage: start > 0 && line.charCodeAt(start - 1) === CODE_BANG,
      });
      index = cursor + 1;
      continue;
    }
    if (code === CODE_LESS_THAN) {
      const close = line.indexOf(">", index + 1);
      if (close > index + 1) {
        const inner = line.slice(index + 1, close);
        if (/^https?:\/\/\S+$/i.test(inner)) {
          links.push({
            start: index,
            end: close + 1,
            textStart: index + 1,
            textEnd: close,
            href: inner,
            isImage: false,
          });
          index = close + 1;
          continue;
        }
      }
      index += 1;
      continue;
    }
    index += 1;
  }

  return links;
}

/** Reads the href out of the parentheses of a Markdown link. */
function extractAwesomeHref(inner: string): string {
  const value = inner.trim();
  if (!value) return "";
  if (value.startsWith("<")) {
    const close = value.indexOf(">");
    return close > 0 ? value.slice(1, close).trim() : "";
  }
  const space = value.search(/\s/);
  return space < 0 ? value : value.slice(0, space);
}

const CODE_BRACKET_OPEN = 91;
const CODE_BRACKET_CLOSE = 93;
const CODE_PAREN_OPEN = 40;
const CODE_PAREN_CLOSE = 41;
const CODE_BACKSLASH = 92;
const CODE_LESS_THAN = 60;
const CODE_BANG = 33;
const CODE_PIPE = 124;

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*)$/;

/** Removes the optional closing hashes of a heading and its decoration. */
function cleanHeadingText(raw: string): string {
  const withoutHashes = raw.replace(/\s*#+\s*$/, "");
  return cleanInlineText(withoutHashes).replace(EMOJI_RE, "").trim();
}

/* ------------------------------------------------------------------ *
 * Internals
 * ------------------------------------------------------------------ */

interface InternalEntry {
  fullName: string;
  key: string;
  url: string;
  displayTitle: string;
  description: string;
  sections: string[];
  tags: string[];
}

interface InternalGroup {
  sectionPath: string;
  suggestedTag: string;
  repoFullNames: string[];
  seen: Set<string>;
}

/** Clamps a caller-supplied budget to the built-in ceiling. */
function clampBudget(value: number | undefined, ceiling: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return ceiling;
  if (value < 0) return 0;
  return Math.min(Math.floor(value), ceiling);
}

/** Cuts the string so that it fits into the byte budget. */
function cutToBytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  // Pure ASCII costs one byte per character, which is the common case.
  if (!NON_ASCII_RE.test(text)) {
    return text.length <= maxBytes ? text : text.slice(0, maxBytes);
  }
  let bytes = 0;
  let index = 0;
  while (index < text.length) {
    const point = text.codePointAt(index) ?? 0;
    const size = point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (bytes + size > maxBytes) break;
    bytes += size;
    index += point > 0xffff ? 2 : 1;
  }
  return text.slice(0, index);
}

/** Section paths of a heading stack, e.g. `Databases / Embedded`. */
function sectionPathOf(stack: readonly { level: number; text: string }[]): string {
  if (stack.length === 0) return "";
  const parts: string[] = [];
  for (const item of stack) {
    if (item.text) parts.push(item.text);
  }
  return parts.join(" / ");
}

/** Tag proposals for a section path: every level, leaf last. */
function sectionTagsOf(path: string): string[] {
  const tags: string[] = [];
  if (!path) return tags;
  for (const part of path.split(" / ")) {
    const tag = slugifyAwesomeTag(part);
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

/** True when the section is furniture rather than a list of projects. */
function isNoiseSection(stack: readonly { level: number; text: string }[]): boolean {
  for (const item of stack) {
    if (NOISE_SECTIONS.has(sectionKey(item.text))) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * Parser
 * ------------------------------------------------------------------ */

/**
 * Parses a pasted Awesome List or Markdown checklist into an import preview.
 *
 * The function never throws: malformed input yields a preview with fewer
 * entries and a non-zero `skippedCount`.
 */
export function parseAwesomeListMarkdown(
  markdown: string,
  options?: AwesomeListImportOptions,
): AwesomeListImportPreview {
  const locale = resolveAwesomeImportLocale(options?.locale);
  const copy = LOCALE_COPY[locale];
  const maxBytes = clampBudget(options?.maxBytes, MAX_AWESOME_MARKDOWN_BYTES);
  const maxEntries = clampBudget(options?.maxEntries, MAX_AWESOME_IMPORT_ENTRIES);

  const starred = new Set<string>();
  if (options?.existingFullNames) {
    try {
      for (const name of options.existingFullNames) {
        if (typeof name === "string" && name.trim()) starred.add(name.trim().toLowerCase());
      }
    } catch {
      // A broken iterable must not fail the whole import.
    }
  }

  const source = typeof markdown === "string" ? markdown : "";
  const budget = cutToBytes(source, maxBytes);
  const byteTruncated = budget.length !== source.length;

  const generalGroup = copy.generalGroup;
  const generalTag = slugifyAwesomeTag(generalGroup);

  const entriesByKey = new Map<string, InternalEntry>();
  const entryOrder: InternalEntry[] = [];
  const groups = new Map<string, InternalGroup>();

  const stack: { level: number; text: string }[] = [];
  let fence: { char: string; length: number } | null = null;
  let listTitle: string | null = null;
  let totalLinksScanned = 0;
  let skippedCount = 0;
  let duplicateMergedCount = 0;
  let entryCapped = false;
  // The section state only changes on a heading, so it is refreshed there and
  // not once per line.
  let sectionPath = "";
  let sectionTags: string[] = [];
  let sectionNoise = false;

  const lines = budget.split("\n");

  for (const rawLine of lines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;

    const fenceMatch = FENCE_RE.exec(line);
    if (fence) {
      const marker = fenceMatch?.[1] ?? "";
      const rest = fenceMatch?.[2] ?? "";
      if (marker && marker[0] === fence.char && marker.length >= fence.length && rest.trim() === "") {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "";
      fence = { char: marker[0], length: marker.length };
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = (heading[1] ?? "").length;
      const text = cleanHeadingText(heading[2] ?? "");
      if (level === 1) {
        if (listTitle === null && text) listTitle = text;
      } else if (level >= 2 && level <= 4 && text) {
        while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
        stack.push({ level, text });
        sectionPath = sectionPathOf(stack);
        sectionTags = sectionTagsOf(sectionPath);
        sectionNoise = isNoiseSection(stack);
      }
      continue;
    }

    const links = scanLinks(line);
    if (links.length === 0) continue;

    const tableRow = line.charCodeAt(0) === CODE_PIPE || /^\s*\|/.test(line);
    const endsWithPipe = tableRow && /\|\s*$/.test(line);

    for (let index = 0; index < links.length; index += 1) {
      const link = links[index]!;
      totalLinksScanned += 1;

      if (link.isImage) {
        skippedCount += 1;
        continue;
      }
      const href = link.href.trim();
      if (!href || href.startsWith("#")) {
        skippedCount += 1;
        continue;
      }
      if (sectionNoise) {
        skippedCount += 1;
        continue;
      }
      const scan = scanAwesomeUrl(href);
      if (scan.kind !== "repo") {
        skippedCount += 1;
        continue;
      }
      const ref = scan.ref;

      const key = ref.fullName.toLowerCase();
      let entry = entriesByKey.get(key);
      if (!entry) {
        if (entryOrder.length >= maxEntries) {
          entryCapped = true;
          continue;
        }
        const displayTitle = truncateText(
          maskAwesomeSecrets(cleanInlineText(line.slice(link.textStart, link.textEnd))),
          MAX_AWESOME_DISPLAY_TITLE_LENGTH,
        );
        entry = {
          fullName: ref.fullName,
          key,
          url: `https://github.com/${ref.fullName}`,
          displayTitle: displayTitle || ref.repo,
          description: "",
          sections: [],
          tags: [],
        };
        entriesByKey.set(key, entry);
        entryOrder.push(entry);
      } else {
        duplicateMergedCount += 1;
      }

      const tailEnd = index + 1 < links.length ? links[index + 1]!.start : line.length;
      const tail = line.slice(link.end, tailEnd);
      if (!entry.description) {
        const candidate = endsWithPipe ? firstCell(tail) : tail;
        const description = cleanAwesomeDescription(candidate);
        if (description) entry.description = description;
      }

      const sectionName = sectionPath || generalGroup;
      if (!entry.sections.includes(sectionName)) entry.sections.push(sectionName);
      for (const tag of sectionTags.length > 0 ? sectionTags : generalTag ? [generalTag] : []) {
        if (entry.tags.length >= MAX_AWESOME_SUGGESTED_TAGS) break;
        if (!entry.tags.includes(tag)) entry.tags.push(tag);
      }

      let group = groups.get(sectionName);
      if (!group) {
        group = {
          sectionPath: sectionName,
          suggestedTag: slugifyAwesomeTag(leafOf(sectionPath) || generalGroup),
          repoFullNames: [],
          seen: new Set<string>(),
        };
        groups.set(sectionName, group);
      }
      if (!group.seen.has(key)) {
        group.seen.add(key);
        group.repoFullNames.push(ref.fullName);
      }
    }
  }

  const entries: AwesomeImportEntry[] = [];
  let newCount = 0;
  for (const entry of entryOrder) {
    const alreadyStarred = starred.has(entry.key);
    if (!alreadyStarred) newCount += 1;
    entries.push({
      fullName: entry.fullName,
      url: entry.url,
      displayTitle: entry.displayTitle,
      description: entry.description,
      sections: entry.sections,
      suggestedTags: entry.tags,
      alreadyStarred,
    });
  }

  const sectionGroups: AwesomeSectionGroup[] = [];
  for (const group of groups.values()) {
    sectionGroups.push({
      sectionPath: group.sectionPath,
      suggestedTag: group.suggestedTag,
      count: group.repoFullNames.length,
      repoFullNames: group.repoFullNames,
    });
  }

  const truncated = byteTruncated || entryCapped;
  const truncatedReason: "bytes" | "entries" | null = byteTruncated ? "bytes" : entryCapped ? "entries" : null;
  const summaryText =
    copy.summary(entries.length, sectionGroups.length, newCount, entries.length - newCount) +
    (truncated ? copy.truncated : "");

  return {
    locale,
    listTitle,
    entries,
    sectionGroups,
    totalLinksScanned,
    validCount: entries.length,
    newCount,
    alreadyStarredCount: entries.length - newCount,
    duplicateMergedCount,
    skippedCount,
    truncated,
    truncatedReason,
    summaryText,
  };
}

/* ------------------------------------------------------------------ *
 * Helpers used by the parser
 * ------------------------------------------------------------------ */

/** The first non-empty cell of a table row tail. */
function firstCell(tail: string): string {
  for (const cell of tail.split("|")) {
    const value = cell.trim();
    if (value) return value;
  }
  return "";
}

/** The leaf of a section path, e.g. `Embedded` of `Databases / Embedded`. */
function leafOf(path: string): string {
  if (!path) return "";
  const parts = path.split(" / ");
  return parts[parts.length - 1] ?? "";
}

/** Cleans the text after a link into a short, safe description. */
function cleanAwesomeDescription(raw: string): string {
  let text = cleanInlineText(raw);
  text = text.replace(/^[\s\-–—:：|>*+•]+/, "").trim();
  text = maskAwesomeSecrets(text);
  return truncateText(text, MAX_AWESOME_DESCRIPTION_LENGTH);
}
