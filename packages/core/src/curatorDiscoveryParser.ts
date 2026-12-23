/**
 * Local GitHub signal discovery for arbitrary articles, Markdown, HTML snippets
 * and link lists.
 *
 * The parser is deliberately dependency-free and side-effect free: it reads a
 * string and returns plain data. No network call, no DOM, no filesystem.
 *
 * Safety model:
 * - Input is capped at {@link MAX_DISCOVERY_INPUT_CHARS}; longer input is
 *   truncated and flagged through `truncated: true`.
 * - Only the exact hosts `github.com` and `www.github.com` are accepted.
 *   Look-alikes such as `evilgithub.com`, `github.com.attacker.com` or
 *   `raw.githubusercontent.com` are rejected.
 * - Only `http:` and `https:` are accepted schemes. `javascript:`,
 *   `data:`, `file:` and friends are rejected, and so is any link that
 *   lives inside such a payload.
 * - GitHub's own reserved top-level paths (`settings`, `topics`,
 *   `trending`, ...) never become a repository or a curator.
 * - Path traversal (`..`) is rejected.
 *
 * Complexity: the scanner walks the text once with a bounded look-around, so
 * runtime is linear in the input size. No regular expression is built from
 * user input and no backtracking-prone pattern is used.
 */

export const MAX_DISCOVERY_INPUT_CHARS = 250_000;

/** Default cap on returned repositories. */
const DEFAULT_MAX_REPOS = 100;

/** Default cap on returned curator candidates. */
const DEFAULT_MAX_CURATORS = 50;

/** Upper bound for a single URL path segment; longer segments are invalid. */
const MAX_SEGMENT_CHARS = 160;

/**
 * GitHub top-level paths that are product surfaces rather than users or
 * repositories.
 */
const RESERVED_GITHUB_PATHS: ReadonlySet<string> = new Set([
  "about",
  "apps",
  "blog",
  "collections",
  "contact",
  "enterprise",
  "events",
  "explore",
  "features",
  "issues",
  "login",
  "logout",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "pricing",
  "pulls",
  "search",
  "security",
  "settings",
  "signup",
  "site",
  "sponsors",
  "topics",
  "trending",
]);

/** Schemes that may never introduce a GitHub link. */
const ALLOWED_SCHEMES: ReadonlySet<string> = new Set(["http", "https"]);

/**
 * Schemes whose payload is poisoned: a GitHub link inside such a payload is
 * never extracted, because the surrounding text is not a link at all.
 */
const DANGEROUS_SCHEMES: ReadonlySet<string> = new Set([
  "javascript",
  "data",
  "file",
  "vbscript",
]);

/** GitHub user / organisation names: alphanumeric plus inner hyphens, <= 39. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** GitHub repository names: alphanumeric plus `-`, `_` and `.`. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/** Characters that terminate a URL path segment. */
const SEGMENT_TERMINATORS: ReadonlySet<string> = new Set([
  "/",
  "?",
  "#",
  "<",
  ">",
  '"',
  "'",
  "`",
  ")",
  "}",
  ",",
  " ",
  "\t",
  "\n",
  "\r",
  "\f",
  "\v",
]);

/**
 * Punctuation that must never be swallowed into a repository name.
 *
 * The set covers the punctuation that commonly trails a link inside prose
 * (`.`, `,`, `;`, `:`, `)`, `]`, `>`, quotes) plus a few extras that
 * show up in Markdown lists.
 */
const TRAILING_PUNCTUATION: ReadonlySet<string> = new Set([
  ".",
  ",",
  ";",
  ":",
  ")",
  "]",
  ">",
  '"',
  "'",
  "!",
  "*",
]);

export interface ExtractedRepoSignal {
  /** `owner/repo` using the first-seen casing. */
  fullName: string;
  owner: string;
  repo: string;
  /** Canonical `https://github.com/owner/repo` URL. */
  normalizedUrl: string;
  /** How many times the repository was mentioned in the text. */
  mentionCount: number;
}

export interface ExtractedCuratorSignal {
  /** GitHub login using the first-seen casing. */
  login: string;
  /** Canonical `https://github.com/login` profile URL. */
  profileUrl: string;
  /**
   * How often the account was mentioned: once per owned repository mention
   * plus once per explicit profile link.
   */
  mentionCount: number;
  /** Repositories of this account that the text mentions, alphabetically. */
  mentionedRepos: string[];
}

export interface DiscoveryExtractionResult {
  /** Repositories, most mentioned first, then alphabetically by full name. */
  repos: ExtractedRepoSignal[];
  /** Curator candidates, most mentioned first, then alphabetically by login. */
  curators: ExtractedCuratorSignal[];
  /** True when the input was longer than {@link MAX_DISCOVERY_INPUT_CHARS}. */
  truncated: boolean;
  stats: {
    /** Sum of the mention counts of the returned repositories. */
    totalRepoMentions: number;
    /** Number of returned repositories. */
    uniqueRepos: number;
    /** Number of returned curator candidates. */
    uniqueCurators: number;
    /**
     * GitHub-like occurrences that were rejected (look-alike hosts, dangerous
     * schemes, reserved paths, invalid names, path traversal) or filtered
     * out because they are already known.
     */
    ignoredCount: number;
  };
}

export interface CuratorDiscoveryOptions {
  /** Already collected repositories (`owner/repo`), filtered case-insensitively. */
  existingRepos?: ReadonlySet<string> | readonly string[];
  /** Already tracked curator logins, filtered case-insensitively. */
  existingCurators?: ReadonlySet<string> | readonly string[];
  /** Maximum number of returned repositories. Default 100. */
  maxRepos?: number;
  /** Maximum number of returned curator candidates. Default 50. */
  maxCurators?: number;
}

interface RepoEntry {
  fullName: string;
  owner: string;
  repo: string;
  mentionCount: number;
}

interface CuratorEntry {
  login: string;
  mentionCount: number;
  mentionedRepos: Set<string>;
}

type Occurrence =
  | { kind: "repo"; owner: string; repo: string; fullName: string }
  | { kind: "profile"; owner: string }
  | { kind: "reject" }
  | { kind: "skip" };

/** Code-unit comparison; locale independent and therefore deterministic. */
function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function isHostChar(ch: string): boolean {
  if (ch === "") return false;
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    (ch >= "0" && ch <= "9") ||
    ch === "-" ||
    ch === "."
  );
}

function stripTrailingPunctuation(value: string): string {
  let out = value;
  while (out.length > 0 && TRAILING_PUNCTUATION.has(out.charAt(out.length - 1))) {
    out = out.slice(0, out.length - 1);
  }
  return out;
}

/** Normalises a repository segment: trailing punctuation, then a `.git` suffix. */
function normalizeRepoSegment(raw: string): string {
  let value = stripTrailingPunctuation(raw);
  if (value.length > 4 && value.slice(-4).toLowerCase() === ".git") {
    value = value.slice(0, value.length - 4);
  }
  return stripTrailingPunctuation(value);
}

/** Reads one URL path segment, bounded by {@link MAX_SEGMENT_CHARS}. */
function readSegment(text: string, start: number): { value: string; end: number } {
  const limit = Math.min(text.length, start + MAX_SEGMENT_CHARS);
  let index = start;
  while (index < limit && !SEGMENT_TERMINATORS.has(text.charAt(index))) {
    index += 1;
  }
  return { value: text.slice(start, index), end: index };
}

/**
 * Normalises a user supplied "already known" key so that `Owner/Repo`,
 * `owner/repo.git` and `https://github.com/owner/repo` all collapse to the
 * same comparison key.
 */
function normalizeKnownKey(raw: string): string {
  let value = raw.trim().toLowerCase();
  if (value.startsWith("https://")) value = value.slice("https://".length);
  if (value.startsWith("http://")) value = value.slice("http://".length);
  if (value.startsWith("www.github.com/")) value = value.slice("www.github.com/".length);
  if (value.startsWith("github.com/")) value = value.slice("github.com/".length);
  if (value.startsWith("@")) value = value.slice(1);
  while (value.endsWith("/")) value = value.slice(0, value.length - 1);
  if (value.length > 4 && value.slice(-4) === ".git") value = value.slice(0, value.length - 4);
  return value;
}

function toKnownSet(
  input: ReadonlySet<string> | readonly string[] | undefined,
): ReadonlySet<string> {
  if (!input) return new Set<string>();
  const source: Iterable<string> =
    typeof (input as ReadonlySet<string>).has === "function"
      ? (input as ReadonlySet<string>)
      : (input as readonly string[]);
  const out = new Set<string>();
  for (const entry of source) {
    if (typeof entry !== "string") continue;
    const key = normalizeKnownKey(entry);
    if (key) out.add(key);
  }
  return out;
}

/**
 * Finds the spans occupied by dangerous payloads such as `javascript:...`
 * or `data:text/html,...`. A GitHub link inside such a span is never
 * treated as a link.
 */
function findDangerousRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const alternatives = [...DANGEROUS_SCHEMES].join("|");
  // The scheme must not be the tail of a longer word ("metadata:" is not a
  // "data:" URL), hence the leading non-word character requirement.
  const pattern = new RegExp(`(?:^|[^A-Za-z0-9])(${alternatives}):`, "gi");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const scheme = match[1].toLowerCase();
    const start = match.index + match[0].length - match[1].length - 1;
    let end = match.index + match[0].length;
    // A "data:" payload is a document: it may contain spaces, so the span
    // only ends at a tag boundary. Script style payloads end at whitespace.
    const documentPayload = scheme === "data";
    let sawMarkup = false;
    while (end < text.length) {
      const ch = text.charAt(end);
      if (ch === "\n" || ch === "\r") break;
      if (ch === ">") break;
      if (ch === " " || ch === "\t") {
        if (!documentPayload) break;
        if (!sawMarkup) {
          // Only treat it as a document when the payload actually embeds
          // markup; otherwise stop at the first space like a script.
          const segment = text.slice(match.index + match[0].length, end);
          if (!segment.includes("<")) break;
        }
      }
      if (ch === "<") sawMarkup = true;
      end += 1;
    }
    ranges.push([start, end]);
    pattern.lastIndex = end > start ? end : start + 1;
  }
  return ranges;
}

function isInsideRange(ranges: Array<[number, number]>, index: number): boolean {
  for (const [start, end] of ranges) {
    if (index >= start && index < end) return true;
    if (start > index) break;
  }
  return false;
}

/**
 * Classifies the text right before a host. Only `http:`/`https:` (or a
 * protocol relative `//`) may introduce a GitHub link; every other scheme,
 * including `javascript:` and `data:`, is rejected.
 */
function isAllowedHostPrefix(text: string, hostStart: number): boolean {
  const from = Math.max(0, hostStart - 24);
  const prefix = text.slice(from, hostStart);
  const schemeMatch = prefix.match(/([A-Za-z][A-Za-z0-9+.-]*):(\/\/)?$/);
  if (!schemeMatch) return true;
  const scheme = schemeMatch[1].toLowerCase();
  if (!ALLOWED_SCHEMES.has(scheme)) return false;
  return true;
}

/**
 * Parses the GitHub occurrence that starts at `index` (the offset of the
 * literal `github` inside the host).
 */
function parseOccurrence(
  text: string,
  lower: string,
  index: number,
  dangerRanges: Array<[number, number]>,
): Occurrence {
  if (isInsideRange(dangerRanges, index)) return { kind: "reject" };

  const previous = index > 0 ? text.charAt(index - 1) : "";
  let hostStart = index;
  if (previous !== "" && isHostChar(previous)) {
    // The token continues a longer host name. Only the exact "www." prefix
    // may precede "github.com"; anything else is a look-alike host.
    const isWww = index >= 4 && lower.slice(index - 4, index) === "www.";
    if (!isWww) return { kind: "reject" };
    const beforeWww = index >= 5 ? text.charAt(index - 5) : "";
    if (beforeWww !== "" && isHostChar(beforeWww)) return { kind: "reject" };
    hostStart = index - 4;
  }

  if (lower.slice(index + 6, index + 10) !== ".com") return { kind: "reject" };
  const hostEnd = index + 10;

  const afterHost = hostEnd < text.length ? text.charAt(hostEnd) : "";
  if (afterHost !== "" && afterHost !== "/" && isHostChar(afterHost)) {
    // e.g. "github.com.attacker.com" or "github.company"
    return { kind: "reject" };
  }

  if (!isAllowedHostPrefix(text, hostStart)) return { kind: "reject" };

  if (afterHost !== "/") {
    // A bare host without a path carries no signal.
    return { kind: "skip" };
  }

  const first = readSegment(text, hostEnd + 1);
  const owner = stripTrailingPunctuation(first.value);
  if (owner === "" || owner.includes("..")) return { kind: "reject" };
  if (RESERVED_GITHUB_PATHS.has(owner.toLowerCase())) return { kind: "reject" };
  if (!OWNER_PATTERN.test(owner)) return { kind: "reject" };

  const hasSecondSegment = first.end < text.length && text.charAt(first.end) === "/";
  if (!hasSecondSegment) {
    return { kind: "profile", owner };
  }

  const second = readSegment(text, first.end + 1);
  const repo = normalizeRepoSegment(second.value);
  if (repo === "") {
    // "https://github.com/owner/" is a profile link with a trailing slash.
    return { kind: "profile", owner };
  }
  if (repo.includes("..")) return { kind: "reject" };
  if (!REPO_PATTERN.test(repo)) return { kind: "reject" };
  return { kind: "repo", owner, repo, fullName: `${owner}/${repo}` };
}

function compareRepoSignals(a: RepoEntry, b: RepoEntry): number {
  if (a.mentionCount !== b.mentionCount) return b.mentionCount - a.mentionCount;
  return compareCodeUnits(a.fullName, b.fullName);
}

function compareCuratorSignals(a: CuratorEntry, b: CuratorEntry): number {
  if (a.mentionCount !== b.mentionCount) return b.mentionCount - a.mentionCount;
  return compareCodeUnits(a.login, b.login);
}

function resolveLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Extracts every legitimate GitHub repository and curator candidate from a
 * blob of arbitrary text.
 *
 * @param rawText Markdown, HTML, plain prose or a list of links.
 * @param options Existing items to filter out and output caps.
 */
export function extractGitHubSignalsFromText(
  rawText: string,
  options: CuratorDiscoveryOptions = {},
): DiscoveryExtractionResult {
  const text = typeof rawText === "string" ? rawText : "";
  const truncated = text.length > MAX_DISCOVERY_INPUT_CHARS;
  const source = truncated ? text.slice(0, MAX_DISCOVERY_INPUT_CHARS) : text;

  const knownRepos = toKnownSet(options.existingRepos);
  const knownCurators = toKnownSet(options.existingCurators);
  const maxRepos = resolveLimit(options.maxRepos, DEFAULT_MAX_REPOS);
  const maxCurators = resolveLimit(options.maxCurators, DEFAULT_MAX_CURATORS);

  const reposByKey = new Map<string, RepoEntry>();
  const curatorsByKey = new Map<string, CuratorEntry>();
  let ignoredCount = 0;

  const lower = source.toLowerCase();
  const dangerRanges = findDangerousRanges(source);

  const touchCurator = (login: string): CuratorEntry => {
    const key = login.toLowerCase();
    let entry = curatorsByKey.get(key);
    if (!entry) {
      entry = { login, mentionCount: 0, mentionedRepos: new Set<string>() };
      curatorsByKey.set(key, entry);
    }
    return entry;
  };

  let cursor = 0;
  for (;;) {
    const index = lower.indexOf("github", cursor);
    if (index < 0) break;
    cursor = index + 6;

    const occurrence = parseOccurrence(source, lower, index, dangerRanges);
    if (occurrence.kind === "reject") {
      ignoredCount += 1;
      continue;
    }
    if (occurrence.kind === "skip") continue;

    if (occurrence.kind === "profile") {
      const key = occurrence.owner.toLowerCase();
      if (knownCurators.has(key)) {
        ignoredCount += 1;
        continue;
      }
      touchCurator(occurrence.owner).mentionCount += 1;
      continue;
    }

    const repoKey = occurrence.fullName.toLowerCase();
    if (knownRepos.has(repoKey)) {
      ignoredCount += 1;
      continue;
    }
    let repoEntry = reposByKey.get(repoKey);
    if (!repoEntry) {
      repoEntry = {
        fullName: occurrence.fullName,
        owner: occurrence.owner,
        repo: occurrence.repo,
        mentionCount: 0,
      };
      reposByKey.set(repoKey, repoEntry);
    }
    repoEntry.mentionCount += 1;

    const curator = touchCurator(occurrence.owner);
    curator.mentionCount += 1;
    curator.mentionedRepos.add(occurrence.fullName);
  }

  const allRepos = [...reposByKey.values()].sort(compareRepoSignals);
  const allCurators = [...curatorsByKey.values()].sort(compareCuratorSignals);

  const keptCurators = allCurators.filter(
    (entry) => !knownCurators.has(entry.login.toLowerCase()),
  );

  const repos: ExtractedRepoSignal[] = allRepos.slice(0, maxRepos).map((entry) => ({
    fullName: entry.fullName,
    owner: entry.owner,
    repo: entry.repo,
    normalizedUrl: `https://github.com/${entry.fullName}`,
    mentionCount: entry.mentionCount,
  }));

  const curators: ExtractedCuratorSignal[] = keptCurators
    .slice(0, maxCurators)
    .map((entry) => ({
      login: entry.login,
      profileUrl: `https://github.com/${entry.login}`,
      mentionCount: entry.mentionCount,
      mentionedRepos: [...entry.mentionedRepos].sort(compareCodeUnits),
    }));

  return {
    repos,
    curators,
    truncated,
    stats: {
      totalRepoMentions: repos.reduce((sum, entry) => sum + entry.mentionCount, 0),
      uniqueRepos: repos.length,
      uniqueCurators: curators.length,
      ignoredCount,
    },
  };
}
