/**
 * Release Radar: which starred repositories shipped something recently, and how big was it.
 *
 * Pure TypeScript on top of HttpPort / StoragePort. With auth, releases are read in GraphQL
 * batches; without it (or when GraphQL is unavailable) through REST with ETag revalidation.
 * Only GraphQL reads a short release history: over REST it would double the requests, and an
 * anonymous scan already uses half of the hourly quota.
 */
import { headerValue, parseRetryAfterMs } from "./http.ts";
import type { HttpPort, HttpResponse, StoragePort } from "./ports.ts";

const API = "https://api.github.com";
const DAY_MS = 86_400_000;
const TIMEOUT_MS = 25_000;
const MAX_TAG_LENGTH = 200;
const MAX_NOTES_SCAN = 20_000;

export const RELEASE_RADAR_BATCH_SIZE = 30;
export const RELEASE_RADAR_REST_CONCURRENCY = 3;
export const RELEASE_EXCERPT_LENGTH = 240;
/** Releases read per repository. Monorepos and nightly builds fill many of them at once. */
export const RELEASE_HISTORY_FETCH = 20;
/** Releases kept per repository, because all of them are saved with the state. */
export const RELEASE_HISTORY_LIMIT = 6;
/** Releases closer together than this are one ship: the packages of a monorepo, or a quick fix. */
const SHIP_SPACING_MS = 12 * 3_600_000;

// ---------------------------------------------------------------------------
// SemVer and impact (pure)
// ---------------------------------------------------------------------------

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  /** Dot-separated prerelease identifiers; empty for a stable version. */
  prerelease: string[];
  /** Monorepo package or tag prefix (`pkg@1.4.0` -> `pkg`), null for a bare version. */
  packageName: string | null;
}

export type ReleaseImpact = "major" | "minor" | "patch" | "prerelease" | "initial";

export interface ReleaseClassification {
  impact: ReleaseImpact;
  hasBreakingChanges: boolean;
  /** Release notes as plain text with `code` and **bold**, at most RELEASE_EXCERPT_LENGTH characters. */
  excerpt: string;
}

// A version needs either a leading "v" or at least "major.minor", so dates and ids stay unparsed.
const SEMVER_TAG =
  /^(?:(.*?)[@/_-])??(?:[vV](\d+)(?:\.(\d+))?|(\d+)\.(\d+))(?:\.(\d+))?(?:\.\d+)*(?:-([0-9A-Za-z.-]+)|\.?((?:alpha|beta|rc|dev|pre|a|b)\.?\d*))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemverTag(tag: string): ParsedSemver | null {
  const value = tag.trim().replace(/^refs\/tags\//, "");
  if (value.length > MAX_TAG_LENGTH) return null;
  const m = SEMVER_TAG.exec(value);
  if (!m) return null;
  const [, prefix, vMajor, vMinor, major, minor, patch, dashed, suffix] = m;
  const prerelease = dashed ?? suffix;
  const name = prefix?.replace(/[@/_-]+$/, "") ?? "";
  return {
    major: Number(vMajor ?? major),
    minor: Number(vMinor ?? minor ?? 0),
    patch: Number(patch ?? 0),
    prerelease: prerelease ? prerelease.split(".") : [],
    packageName: name && name.toLowerCase() !== "v" ? name : null,
  };
}

/** Removes HTML comments, which release templates often fill with boilerplate keywords. */
function stripComments(notes: string): string {
  return notes.slice(0, MAX_NOTES_SCAN).replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
}

const LINK_TARGET = String.raw`\([^()]*(?:\([^()]*\)[^()]*)*\)`;
const IMAGE = new RegExp(String.raw`!\[[^\[\]]*\](?:${LINK_TARGET}|\[[^\[\]]*\])`, "g");

// Sticky patterns for cleanReleaseNotes. Each one stops at the end of its line or at the next bracket of
// its own kind, so a construct that is never closed cannot make every later one scan the rest.
const FENCE = /(?:`{3,}|~{3,})[^`\n]*(?=\n|$)/y;
const RULE_OR_DEFINITION =
  /(?:([-*_=])(?:[ \t]*\1){2,}[ \t]*|\[[^\]\n]+\]:[ \t]+\S[^\n]*)(?=\n|$)/y;
const LINE_PREFIX = /(?:#{1,6}(?=\s|$)|>|[-*+](?=\s|$))[ \t]*/y;
const HTML_TAG = /<\/?([a-zA-Z][\w-]*)(?:(?:"[^"<]*"|'[^'<]*'|[^"'<>])*>|[^<>]*>)/y;
const INLINE_TAG =
  /^(?:a|abbr|b|code|del|em|font|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|tt|u|var)$/i;
const LINK_END = new RegExp(
  String.raw`\]${LINK_TARGET.replaceAll("[^()]", String.raw`[^()\n]`)}|\]\[[^\[\]\n]*\]`,
  "y",
);
const BARE_URL = /https?:\/\/[^\s<>()[\]`*]*/y;
// A letter is required, so that ":30:" stays; the few numeric shortcodes are listed.
const SHORTCODE = /:(?:[a-z0-9_+-]{0,40}[a-z][a-z0-9_+-]{0,40}|[+-]1|100|1234):(?!:(?![a-z0-9_+-]{1,80}:))/y;
const ESCAPED = /\\[!-)+-/:-@[-_{-~]/y;

/** Stands where something was removed, until the spaces around it are settled. */
const GAP = "\0";

/** Start of each code span mapped to its end. A span never crosses a line here. */
function findCodeSpans(text: string): Map<number, number> {
  const spans = new Map<number, number>();
  const runs = [...text.matchAll(/`+|\n/g)];
  const nextOfLength = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const { 0: run, index } = runs[i];
    if (run === "\n") {
      nextOfLength.clear();
      continue;
    }
    const closer = nextOfLength.get(run.length);
    if (closer !== undefined) spans.set(index, closer + run.length);
    nextOfLength.set(run.length, index);
  }
  return spans;
}

/**
 * Release notes as one line of prose. `code` and **bold** keep their marks for the UI to typeset;
 * comments, HTML tags, images, link targets, block markers and :shortcodes: are removed. One pass
 * from left to right, in linear time.
 */
export function cleanReleaseNotes(notes: string): string {
  const text = notes.slice(0, MAX_NOTES_SCAN).replaceAll(GAP, "").replace(/\r\n?/g, "\n");
  const codeSpans = findCodeSpans(text);
  const out: string[] = [];
  /** Brackets still open: their index in `out`, where the bracket itself is kept until it closes. */
  let brackets: Array<{ at: number; image: boolean }> = [];
  /** Nothing of the line is kept yet, and (for `untouched`) nothing was removed from it either. */
  let lineStart = true;
  let untouched = true;
  let shortcodeEnd = -1;
  let i = 0;
  const match = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = i;
    return pattern.exec(text);
  };

  while (i < text.length) {
    if (lineStart) {
      if (text[i] === " " || text[i] === "\t") {
        i++;
        continue;
      }
      const block = match(FENCE) ?? (untouched ? match(RULE_OR_DEFINITION) : null) ?? match(LINE_PREFIX);
      untouched = false;
      if (block) {
        i += block[0].length;
        continue;
      }
    }
    const char = text[i];
    let kept = char;
    let length = 1;
    let m: RegExpExecArray | null;

    if (char === "\n") {
      // A link never spans two paragraphs.
      if (text[i + 1] === "\n") brackets = [];
      lineStart = true;
      untouched = true;
    } else if (char === "`") {
      const end = codeSpans.get(i);
      if (end !== undefined) {
        length = end - i;
        kept = text.slice(i, end);
      } else {
        while (text[i + length] === "`") length++;
        kept = "";
      }
    } else if (char === "<" && text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      length = (end < 0 ? text.length : end + 3) - i;
      kept = GAP;
    } else if (char === "<" && (m = match(HTML_TAG))) {
      length = m[0].length;
      kept = INLINE_TAG.test(m[1]) ? GAP : ` ${GAP}`;
    } else if (char === "[" || (char === "!" && text[i + 1] === "[")) {
      brackets.push({ at: out.length, image: char === "!" });
      length = char === "!" ? 2 : 1;
      kept = text.slice(i, i + length);
    } else if (char === "]") {
      const open = brackets.pop();
      if (open && (m = match(LINK_END))) {
        length = m[0].length;
        if (open.image) out.length = open.at;
        else out[open.at] = "";
        kept = open.image || out.length === open.at + 1 ? GAP : "";
      }
    } else if (
      char === ":" &&
      (shortcodeEnd === i || !/[A-Za-z0-9:/]/.test(text[i - 1] ?? "")) &&
      (m = match(SHORTCODE))
    ) {
      length = m[0].length;
      kept = GAP;
      shortcodeEnd = i + length;
    } else if (char === "h" && (m = match(BARE_URL))) {
      length = m[0].length;
      kept = m[0];
    } else if (char === "\\" && (m = match(ESCAPED))) {
      length = 2;
      kept = m[0][1];
    } else if (char === "*" || char === "_" || char === "~") {
      while (text[i + length] === char) length++;
      kept = text.slice(i, i + length);
      // ***x*** is bold as well; __x__ and ~~x~~ have no place in the summary, snake__case has.
      if (char === "*" && length === 3) kept = "**";
      const insideWord = /\w/.test(text[i - 1] ?? "") && /\w/.test(text[i + length] ?? "");
      if (char !== "*" && length === 2 && !(char === "_" && insideWord)) kept = "";
    }

    out.push(kept);
    i += length;
    if (char !== "\n" && lineStart) lineStart = /^[\s\0]*$/.test(kept);
  }

  return out
    .join("")
    .replace(/[\s\0]+/g, (gap) => (/\s/.test(gap) ? " " : "") + (gap.includes(GAP) ? GAP : ""))
    // What is left of "**:rocket: Features**" must still open and close as bold.
    .replace(/(^|[\s(\0])\*\* ?\0\*\*/g, "$1")
    .replace(/(^|[\s(\0])\*\* ?\0/g, "$1**")
    .replace(/ ?\0(?=\*\*(?:$|[\s.,:;!?)\0，。、：；！？）])|[,;!?)]|\.(?:\s|$))/g, "")
    .replaceAll(GAP, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

function makeExcerpt(notes: string): string {
  const text = cleanReleaseNotes(notes);
  // Cut by code points so an emoji is never split in half.
  const chars = Array.from(text);
  if (chars.length <= RELEASE_EXCERPT_LENGTH) return text;
  let head = chars.slice(0, RELEASE_EXCERPT_LENGTH).join("");
  if (chars[RELEASE_EXCERPT_LENGTH] === "*") head = head.replace(/(?<!\*)\*$/, "");
  return dropOpenMarks(head).trimEnd();
}

/** Drops a `code` or **bold** mark whose closing half was cut off, rather than showing it. */
export function dropOpenMarks(head: string): string {
  const codeSpans = findCodeSpans(head);
  let bold = -1;
  let result = "";
  for (let i = 0; i < head.length; ) {
    const end = codeSpans.get(i);
    if (end !== undefined) {
      result += head.slice(i, end);
      i = end;
    } else if (head[i] === "`") {
      i++;
    } else if (head.startsWith("**", i)) {
      if (bold >= 0) bold = -1;
      else if (!/[\w/]/.test(head[i - 1] ?? "")) bold = result.length;
      result += "**";
      i += 2;
    } else {
      result += head[i++];
    }
  }
  if (bold >= 0) result = result.slice(0, bold) + result.slice(bold + 2);
  return result;
}

function detectBreaking(notes: string): boolean {
  const text = stripComments(notes)
    .replace(IMAGE, " ")
    .replace(/\b(?:no|without(?: any)?)\s+(?:known\s+)?breaking[\s_-]+changes?\b/gi, " ")
    .replace(/\bno\s+migration(?:\s+steps?)?(?:\s+(?:is|are))?\s+(?:needed|required|necessary)\b/gi, " ");
  return /\bbreaking[\s_-]+changes?\b|\bmigrat(?:e|es|ed|ing|ion|ions)\b/i.test(text);
}

function impactOf(current: ParsedSemver | null, previous: ParsedSemver | null): ReleaseImpact {
  if (current?.prerelease.length) return "prerelease";
  if (!current || !previous) return "initial";
  // Two different monorepo packages share no version line.
  if (current.packageName && previous.packageName && current.packageName !== previous.packageName) {
    return "initial";
  }
  const sameCore =
    current.major === previous.major &&
    current.minor === previous.minor &&
    current.patch === previous.patch;
  // 2.0.0-rc.1 -> 2.0.0 is still the 2.0.0 major release.
  if (sameCore && previous.prerelease.length) {
    if (current.patch) return "patch";
    return current.minor ? "minor" : "major";
  }
  if (current.major > previous.major) return "major";
  if (current.major === previous.major && current.minor > previous.minor) return "minor";
  return "patch";
}

/**
 * Without a comparable previous tag the impact is "initial". An unparseable current tag is
 * also "initial": there is no version to compare.
 */
export function classifyReleaseImpact(
  currentTag: string,
  previousTag?: string | null,
  releaseNotes?: string | null,
): ReleaseClassification {
  const notes = releaseNotes ?? "";
  return {
    impact: impactOf(parseSemverTag(currentTag), previousTag ? parseSemverTag(previousTag) : null),
    hasBreakingChanges: detectBreaking(notes),
    excerpt: makeExcerpt(notes),
  };
}

// ---------------------------------------------------------------------------
// Radar
// ---------------------------------------------------------------------------

/** One release of the stored history: just enough to work out a release cadence. */
export interface ReleaseRadarHistoryEntry {
  tagName: string;
  publishedAt: string;
  /** Left out for stable releases. */
  prerelease?: true;
}

/** A starred repository plus what the previous check saw (see ReleaseRadarResult.seen). */
export interface ReleaseRadarRepo {
  fullName: string;
  lastSeenTag?: string | null;
  /** The tag before lastSeenTag, so an unchanged release keeps its impact. */
  previousTag?: string | null;
  releases?: readonly ReleaseRadarHistoryEntry[];
}

export interface ReleaseRadarItem {
  fullName: string;
  tagName: string;
  name: string;
  publishedAt: string;
  url: string;
  isPrerelease: boolean;
  previousTag: string | null;
  impact: ReleaseImpact;
  /** A stable x.0.0 version (x >= 1). Usable on the first check, when impact is "initial". */
  isMajorVersion: boolean;
  hasBreakingChanges: boolean;
  excerpt: string;
  isNewSinceLastCheck: boolean;
}

export type ReleaseRadarErrorReason =
  | "invalid_name"
  | "not_found"
  | "forbidden"
  | "network"
  | "other";

export interface ReleaseRadarResult {
  /** Newest first. */
  items: ReleaseRadarItem[];
  mode: "graphql" | "rest";
  /** Set when the run stopped early; unfinished repositories are in `skipped`. */
  stopped: "rate_limit" | "auth" | null;
  /** Repositories without a published release. */
  noRelease: string[];
  errors: Array<{ fullName: string; reason: ReleaseRadarErrorReason }>;
  skipped: string[];
  /** Baselines to persist and pass back next time, including releases outside `sinceDays`. */
  seen: Record<
    string,
    { lastSeenTag: string; previousTag: string | null; releases?: ReleaseRadarHistoryEntry[] }
  >;
  requests: number;
  cacheHits: number;
}

export interface ReleaseRadarOptions {
  http: HttpPort;
  /** Enables ETag revalidation in REST mode. */
  storage?: StoragePort;
  token?: string;
  /** True when the HttpPort injects a GitHub token itself (desktop or local bridge). */
  hasInjectedAuth?: boolean;
  /** Only return releases published within the last N days. */
  sinceDays?: number;
  /** ISO time of the previous check; used for repositories without a lastSeenTag. */
  lastCheckedAt?: string;
  now?: () => number;
  signal?: AbortSignal;
}

interface RawRelease {
  tagName: string;
  name: string;
  publishedAt: string;
  url: string;
  isPrerelease: boolean;
  description: string;
}

interface Run {
  opts: ReleaseRadarOptions;
  result: ReleaseRadarResult;
  /** `history` is missing when only the latest release could be read. */
  releases: Array<{ repo: ReleaseRadarRepo; release: RawRelease; history?: ReleaseRadarHistoryEntry[] }>;
}

function isRateLimited(res: HttpResponse): boolean {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  return (
    headerValue(res.headers, "x-ratelimit-remaining") === "0" ||
    parseRetryAfterMs(res.headers) !== null ||
    /rate limit|abuse detection/i.test(res.text)
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toRelease(value: unknown): RawRelease | null {
  const r = value as Partial<Record<keyof RawRelease, unknown>> | null;
  if (!r || typeof r.tagName !== "string" || !r.tagName) return null;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    tagName: r.tagName,
    name: str(r.name),
    publishedAt: str(r.publishedAt),
    url: str(r.url),
    isPrerelease: r.isPrerelease === true,
    description: str(r.description).slice(0, MAX_NOTES_SCAN),
  };
}

async function send(
  run: Run,
  url: string,
  extra: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string },
): Promise<HttpResponse | null> {
  const { http, token, signal } = run.opts;
  signal?.throwIfAborted();
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    ...extra.headers,
  };
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  run.result.requests++;
  try {
    return await http.request({
      url,
      method: extra.method ?? "GET",
      headers,
      body: extra.body,
      timeoutMs: TIMEOUT_MS,
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  }
}

function toHistoryEntry(tagName: string, publishedAt: string, flagged: boolean): ReleaseRadarHistoryEntry {
  const prerelease = flagged || Boolean(parseSemverTag(tagName)?.prerelease.length);
  return prerelease ? { tagName, publishedAt, prerelease } : { tagName, publishedAt };
}

/** The `releases` connection as history entries; undefined when GitHub did not answer it. */
function toHistory(value: unknown): ReleaseRadarHistoryEntry[] | undefined {
  const nodes = (value as { nodes?: unknown } | null | undefined)?.nodes;
  if (!Array.isArray(nodes)) return undefined;
  return nodes.flatMap((node: Record<string, unknown> | null) =>
    node && node.isDraft !== true && typeof node.tagName === "string" && typeof node.publishedAt === "string"
      ? [toHistoryEntry(node.tagName, node.publishedAt, node.isPrerelease === true)]
      : [],
  );
}

/**
 * The part of a release list that is worth keeping, newest first: the release GitHub calls the
 * latest, the stable ships around it, and a prerelease only when it is the newest of all.
 */
function selectHistory(
  latest: ReleaseRadarHistoryEntry,
  others: readonly ReleaseRadarHistoryEntry[],
): ReleaseRadarHistoryEntry[] {
  const time = (entry: ReleaseRadarHistoryEntry) => Date.parse(entry.publishedAt);
  const newestFirst = [latest, ...others.filter((entry) => entry.tagName !== latest.tagName)]
    .filter((entry) => entry.tagName && entry.tagName.length <= MAX_TAG_LENGTH && Number.isFinite(time(entry)))
    .sort((a, b) => time(b) - time(a));
  const preview = newestFirst[0]?.prerelease ? newestFirst.slice(0, 1) : [];
  const stable = newestFirst.filter((entry) => !entry.prerelease);
  const kept = stable.filter((entry) => entry === latest);
  for (const entry of stable) {
    if (kept.length + preview.length >= RELEASE_HISTORY_LIMIT) break;
    if (kept.every((other) => Math.abs(time(other) - time(entry)) >= SHIP_SPACING_MS)) kept.push(entry);
  }
  return [...preview, ...kept.sort((a, b) => time(b) - time(a))];
}

/**
 * Without a list from GitHub, a known history gains the latest release. Two separate sightings do
 * not start one: whatever shipped between them is unknown, and would make the interval too long.
 */
function historyOf(
  repo: ReleaseRadarRepo,
  release: RawRelease,
  fetched: readonly ReleaseRadarHistoryEntry[] | undefined,
): ReleaseRadarHistoryEntry[] {
  const known = repo.releases ?? [];
  const others = fetched ?? (known.filter((entry) => !entry.prerelease).length > 1 ? known : []);
  return selectHistory(toHistoryEntry(release.tagName, release.publishedAt, release.isPrerelease), others);
}

const RELEASE_FIELDS = `latestRelease { tagName name publishedAt url isPrerelease description }
releases(first: ${RELEASE_HISTORY_FETCH}, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { tagName publishedAt isPrerelease isDraft } }`;

/** Returns the repositories that still need REST because GraphQL was unavailable. */
async function fetchGraphql(run: Run, repos: ReleaseRadarRepo[]): Promise<ReleaseRadarRepo[]> {
  const { result } = run;
  for (let start = 0; start < repos.length; start += RELEASE_RADAR_BATCH_SIZE) {
    const rest = repos.slice(start);
    if (result.stopped) {
      result.skipped.push(...rest.map((r) => r.fullName));
      break;
    }
    const batch = rest.slice(0, RELEASE_RADAR_BATCH_SIZE);
    const variables: Record<string, string> = {};
    batch.forEach((repo, i) => {
      [variables[`o${i}`], variables[`n${i}`]] = repo.fullName.split("/");
    });
    const params = batch.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(", ");
    const fields = batch
      .map((_, i) => `r${i}: repository(owner: $o${i}, name: $n${i}) { ${RELEASE_FIELDS} }`)
      .join("\n");
    const res = await send(run, `${API}/graphql`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: `query(${params}) {\n${fields}\n}`, variables }),
    });

    if (res?.status === 401) {
      result.stopped = "auth";
      result.skipped.push(...rest.map((r) => r.fullName));
      break;
    }
    const body = (res ? parseJson(res.text) : null) as {
      data?: Record<string, { latestRelease?: unknown; releases?: unknown } | null> | null;
      errors?: Array<{ type?: string; path?: unknown[] }>;
    } | null;
    const errors = body?.errors ?? [];
    const limited = (res && isRateLimited(res)) || errors.some((e) => e.type === "RATE_LIMITED");
    if (limited) result.stopped = "rate_limit";
    if (res?.status !== 200 || !body?.data) {
      if (!limited) return rest;
      result.skipped.push(...rest.map((r) => r.fullName));
      break;
    }

    batch.forEach((repo, i) => {
      const node = body.data?.[`r${i}`];
      const error = errors.find((e) => e.path?.[0] === `r${i}`);
      const release = toRelease(node?.latestRelease);
      if (release) run.releases.push({ repo, release, history: toHistory(node?.releases) });
      else if (node && !error) result.noRelease.push(repo.fullName);
      else if (error?.type === "RATE_LIMITED" || (!error && limited)) {
        result.skipped.push(repo.fullName);
      } else {
        const reason =
          error?.type === "NOT_FOUND" ? "not_found" : error?.type === "FORBIDDEN" ? "forbidden" : "other";
        result.errors.push({ fullName: repo.fullName, reason });
      }
    });
    if (headerValue(res.headers, "x-ratelimit-remaining") === "0") result.stopped = "rate_limit";
  }
  return [];
}

async function fetchRestOne(run: Run, repo: ReleaseRadarRepo): Promise<void> {
  const { result, opts } = run;
  const [owner, name] = repo.fullName.split("/");
  const url = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases/latest`;
  const cacheKey = `gh:release-latest|${url}`;
  // A broken cache only costs quota; it must not fail the check.
  const cached = await opts.storage?.getCache(cacheKey).catch(() => null);
  const cachedRelease = toRelease(cached?.body);
  const etag = cachedRelease ? cached?.etag : undefined;

  const res = await send(run, url, { headers: etag ? { "If-None-Match": etag } : {} });
  const fail = (reason: ReleaseRadarErrorReason) =>
    result.errors.push({ fullName: repo.fullName, reason });
  if (!res) return void fail("network");

  const limited = isRateLimited(res);
  if (limited || headerValue(res.headers, "x-ratelimit-remaining") === "0") {
    result.stopped ??= "rate_limit";
  }
  if (limited) return void result.skipped.push(repo.fullName);
  if (res.status === 401) {
    result.stopped = "auth";
    return void result.skipped.push(repo.fullName);
  }
  if (res.status === 304 && cachedRelease) {
    result.cacheHits++;
    return void run.releases.push({ repo, release: cachedRelease });
  }
  if (res.status === 404) return void result.noRelease.push(repo.fullName);
  if (res.status !== 200) return void fail(res.status === 403 ? "forbidden" : "other");

  const raw = parseJson(res.text) as Record<string, unknown> | null;
  const release = toRelease({
    tagName: raw?.tag_name,
    name: raw?.name,
    publishedAt: raw?.published_at,
    url: raw?.html_url,
    isPrerelease: raw?.prerelease,
    description: raw?.body,
  });
  if (!release) return void fail("other");
  run.releases.push({ repo, release });

  const newEtag = headerValue(res.headers, "etag");
  if (newEtag) {
    await opts.storage
      ?.setCache(cacheKey, { etag: newEtag, body: release, savedAt: new Date().toISOString() })
      .catch(() => undefined);
  }
}

async function fetchRest(run: Run, repos: ReleaseRadarRepo[]): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < repos.length && !run.result.stopped) {
      await fetchRestOne(run, repos[next++]);
    }
  };
  await Promise.all(Array.from({ length: RELEASE_RADAR_REST_CONCURRENCY }, worker));
  run.result.skipped.push(...repos.slice(next).map((r) => r.fullName));
}

function toItem(
  repo: ReleaseRadarRepo,
  release: RawRelease,
  lastCheckedAt: string | undefined,
): ReleaseRadarItem {
  const unchanged = repo.lastSeenTag === release.tagName;
  const previousTag = (unchanged ? repo.previousTag : repo.lastSeenTag) ?? null;
  const classification = classifyReleaseImpact(release.tagName, previousTag, release.description);
  const version = parseSemverTag(release.tagName);
  const isPrerelease = release.isPrerelease || Boolean(version?.prerelease.length);
  const since = lastCheckedAt ? Date.parse(lastCheckedAt) : NaN;
  const isNewSinceLastCheck = repo.lastSeenTag
    ? !unchanged
    : !Number.isFinite(since) || Date.parse(release.publishedAt) > since;
  return {
    fullName: repo.fullName,
    tagName: release.tagName,
    name: release.name || release.tagName,
    publishedAt: release.publishedAt,
    // The UI links to this, so only a github.com URL is passed through.
    url: release.url.startsWith("https://github.com/")
      ? release.url
      : `https://github.com/${repo.fullName}/releases/tag/${encodeURIComponent(release.tagName)}`,
    isPrerelease,
    previousTag,
    ...classification,
    impact: isPrerelease ? "prerelease" : classification.impact,
    isMajorVersion:
      !isPrerelease && !!version && version.major >= 1 && !version.minor && !version.patch,
    isNewSinceLastCheck,
  };
}

/**
 * Checks the latest release of each repository. Failures are reported per repository in the
 * result; the promise only rejects when `signal` aborts.
 */
export async function scanReleaseRadar(
  repos: readonly ReleaseRadarRepo[],
  opts: ReleaseRadarOptions,
): Promise<ReleaseRadarResult> {
  const useGraphql = Boolean(opts.token?.trim() || opts.hasInjectedAuth);
  const result: ReleaseRadarResult = {
    items: [],
    mode: useGraphql ? "graphql" : "rest",
    stopped: null,
    noRelease: [],
    errors: [],
    skipped: [],
    seen: {},
    requests: 0,
    cacheHits: 0,
  };
  const run: Run = { opts, result, releases: [] };

  const unique = new Map<string, ReleaseRadarRepo>();
  for (const repo of repos) {
    const key = repo.fullName.toLowerCase();
    if (unique.has(key)) continue;
    unique.set(key, repo);
  }
  const valid: ReleaseRadarRepo[] = [];
  for (const repo of unique.values()) {
    const ok = /^[\w.-]+\/[\w.-]+$/.test(repo.fullName) && !/(^|\/)\.\.?(\/|$)/.test(repo.fullName);
    if (ok) valid.push(repo);
    else result.errors.push({ fullName: repo.fullName, reason: "invalid_name" });
  }

  if (useGraphql) {
    const remaining = await fetchGraphql(run, valid);
    if (remaining.length) {
      result.mode = "rest";
      await fetchRest(run, remaining);
    }
  } else {
    await fetchRest(run, valid);
  }

  const cutoff =
    opts.sinceDays === undefined ? null : (opts.now ?? Date.now)() - opts.sinceDays * DAY_MS;
  for (const { repo, release, history } of run.releases) {
    const item = toItem(repo, release, opts.lastCheckedAt);
    const releases = historyOf(repo, release, history);
    result.seen[repo.fullName] = {
      lastSeenTag: item.tagName,
      previousTag: item.previousTag,
      ...(releases.length ? { releases } : {}),
    };
    if (cutoff !== null && !(Date.parse(item.publishedAt) >= cutoff)) continue;
    result.items.push(item);
  }
  const time = (item: ReleaseRadarItem) => Date.parse(item.publishedAt) || 0;
  result.items.sort((a, b) => time(b) - time(a) || a.fullName.localeCompare(b.fullName));
  return result;
}
