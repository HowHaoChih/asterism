import {
  GITHUB_ERROR_CODES,
  SYNC_PROGRESS_CODES,
  type ErrorParams,
  type GithubErrorCode,
} from "./errorCodes.ts";
import type { CacheEntry, HttpPort, HttpResponse, StoragePort } from "./ports.ts";
import {
  applyRepoFreshness,
  hydrateLibraryMetadata,
  normalizeSpdxId,
  type GraphqlResponse,
  type LibraryHydration,
} from "./graphql.ts";
import { headerValue, parseRetryAfterMs } from "./http.ts";
import { daysAgoIso } from "./signals.ts";
import type { Repo, StarEvent, SyncProgress, Tastemaker } from "./types.ts";

interface RawGitHubRepo {
  full_name?: string;
  description?: string | null;
  language?: string | null;
  stargazers_count?: number;
  topics?: string[];
  created_at?: string;
  pushed_at?: string;
  archived?: boolean;
  html_url?: string;
  license?: { spdx_id?: string | null } | null;
  homepage?: string | null;
  forks_count?: number;
  open_issues_count?: number;
  fork?: boolean;
}

function mapRawGitHubRepo(r: RawGitHubRepo): Repo | null {
  if (!r?.full_name) return null;
  const license = normalizeSpdxId(r.license?.spdx_id);
  return {
    fullName: r.full_name,
    description: r.description ?? "",
    language: r.language ?? "",
    stars: Number(r.stargazers_count ?? 0),
    topics: Array.isArray(r.topics) ? r.topics : [],
    createdAt: r.created_at ?? "",
    pushedAt: r.pushed_at ?? "",
    archived: Boolean(r.archived),
    htmlUrl: r.html_url ?? `https://github.com/${r.full_name}`,
    ...(license ? { license } : {}),
    // Missing in pages cached by an older version: then nothing is claimed.
    ...(r.homepage !== undefined ? { homepage: r.homepage?.trim() ?? "" } : {}),
    ...(typeof r.forks_count === "number" ? { forks: r.forks_count } : {}),
    ...(typeof r.open_issues_count === "number" ? { openIssues: r.open_issues_count } : {}),
    ...(typeof r.fork === "boolean" ? { isFork: r.fork } : {}),
  };
}

/** Cache projection: keeps only the starred-list fields that `fetchStarred` reads. */
function projectStarredPage(data: unknown): unknown {
  if (!Array.isArray(data)) return data;
  return data.map((item: { starred_at?: string; repo?: RawGitHubRepo } | null) => {
    const r = item?.repo;
    return {
      starred_at: item?.starred_at,
      repo: r && {
        full_name: r.full_name,
        description: r.description,
        language: r.language,
        stargazers_count: r.stargazers_count,
        topics: r.topics,
        created_at: r.created_at,
        pushed_at: r.pushed_at,
        archived: r.archived,
        html_url: r.html_url,
        license: r.license ? { spdx_id: r.license.spdx_id } : null,
        homepage: r.homepage,
        forks_count: r.forks_count,
        open_issues_count: r.open_issues_count,
        fork: r.fork,
      },
    };
  });
}

const API = "https://api.github.com";
const STAR_MEDIA = "application/vnd.github.star+json";

/** Maximum number of GitHub API requests allowed in flight at the same time. */
export const DEFAULT_GITHUB_MAX_CONCURRENCY = 4;
/** Maximum number of tastemaker logins synced in parallel by `syncAllStars`. */
export const DEFAULT_SYNC_CONCURRENCY = 4;
/** Maximum retries for secondary rate limits and transient failures (primary limits are never retried). */
export const DEFAULT_GITHUB_MAX_RETRIES = 2;
/** Cached GitHub responses older than this are ignored (no conditional request). */
export const GITHUB_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** Cached bodies larger than this (bytes, approximated by JSON length) are not persisted. */
export const GITHUB_MAX_CACHED_BYTES = 256 * 1024;
/** Maximum number of items kept for a cached list response (GitHub pages are 100 items). */
export const GITHUB_MAX_CACHED_ITEMS = 100;
/** Entry cap of the in-memory cache used when no StoragePort is supplied. */
export const GITHUB_MEMORY_CACHE_MAX_ENTRIES = 200;
/** Total size cap (JSON characters) of the in-memory cache. */
export const GITHUB_MEMORY_CACHE_MAX_BYTES = 8 * 1024 * 1024;
/** Hard page limit for one paginated listing, whatever the caller asks for. */
export const GITHUB_MAX_PAGES = 100;
/** Consecutive accounts lost to network errors before a sync assumes it is offline. */
export const SYNC_MAX_CONSECUTIVE_NETWORK_FAILURES = 3;

/** A 304 re-saves the entry (extending its TTL) at most this often, to avoid a write per hit. */
const CACHE_REVALIDATE_WRITE_MS = 60 * 60 * 1000;
const MAX_BACKOFF_MS = 10_000;
const MAX_LINK_HEADER_LENGTH = 8 * 1024;
const MAX_LINK_PAGE = 10_000;
const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const QUOTA_HEADERS = ["x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset"];

/**
 * LRU response cache bounded by entry count and total size. Entries are stored serialized, so
 * callers can never mutate a cached payload.
 */
export class GitHubMemoryCache implements Pick<StoragePort, "getCache" | "setCache"> {
  private entries = new Map<string, string>();
  private bytes = 0;
  private maxEntries: number;
  private maxBytes: number;

  constructor(
    maxEntries = GITHUB_MEMORY_CACHE_MAX_ENTRIES,
    maxBytes = GITHUB_MEMORY_CACHE_MAX_BYTES,
  ) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  get size(): number {
    return this.entries.size;
  }

  get totalBytes(): number {
    return this.bytes;
  }

  private remove(key: string): void {
    const raw = this.entries.get(key);
    if (raw === undefined) return;
    this.entries.delete(key);
    this.bytes -= raw.length;
  }

  async getCache(key: string): Promise<CacheEntry | null> {
    const raw = this.entries.get(key);
    if (raw === undefined) return null;
    // Map keeps insertion order: re-inserting marks the key as most recently used.
    this.entries.delete(key);
    this.entries.set(key, raw);
    return JSON.parse(raw) as CacheEntry;
  }

  async setCache(key: string, entry: CacheEntry): Promise<void> {
    this.remove(key);
    const raw = JSON.stringify(entry);
    if (raw.length > this.maxBytes) return;
    this.entries.set(key, raw);
    this.bytes += raw.length;
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries && this.bytes <= this.maxBytes) break;
      this.remove(oldest);
    }
  }
}

/** Reads a numeric header; blank or malformed values count as absent instead of zero. */
function numericHeader(
  headers: Record<string, string> | undefined,
  name: string,
): number | null {
  const raw = headerValue(headers, name);
  if (raw === undefined || !String(raw).trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function backoffMs(baseMs: number, attempt: number): number {
  return Math.min(MAX_BACKOFF_MS, baseMs * Math.pow(2, attempt));
}

/** Server-requested delay, or exponential backoff when it is absent or already elapsed. */
function retryDelayMs(requested: number | null, baseMs: number, attempt: number): number {
  return requested !== null && requested > 0 ? requested : backoffMs(baseMs, attempt);
}

function abortError(): GitHubApiError {
  const detail = "Request aborted.";
  return new GitHubApiError(
    `Could not reach GitHub (${detail}).`,
    0,
    "network",
    GITHUB_ERROR_CODES.networkUnreachable,
    { detail },
  );
}

/** Settles with `promise`, or rejects as soon as `signal` aborts. Leaves no listener behind. */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Detects GitHub's *secondary* rate limit (abuse detection), which is different from the
 * primary hourly quota: the hourly budget is still intact, so the request may be retried
 * after a short backoff instead of aborting the whole sync.
 */
function detectSecondaryRateLimit(res: {
  status: number;
  headers: Record<string, string>;
  text: string;
}): { delayMs: number | null } | null {
  if (res.status !== 403 && res.status !== 429) return null;
  const remaining = numericHeader(res.headers, "x-ratelimit-remaining");
  if (remaining !== null && remaining <= 0) return null;
  const retryAfterMs = parseRetryAfterMs(res.headers);
  const body = (res.text ?? "").toLowerCase();
  // Secondary limits often omit the quota headers, so the body (or a 429) decides then.
  const looksSecondary =
    (remaining !== null && retryAfterMs !== null) ||
    res.status === 429 ||
    body.includes("secondary rate limit") ||
    body.includes("abuse detection") ||
    body.includes("please wait a few minutes before you try again");
  if (!looksSecondary) return null;
  return { delayMs: retryAfterMs };
}

/**
 * Keeps cached payloads small: list responses are truncated to one GitHub page and
 * oversized bodies are not persisted at all.
 */
function slimCacheBody(
  body: unknown,
): { body: unknown; bytes: number; truncated: boolean } | null {
  if (body === null || body === undefined) return null;
  const truncated = Array.isArray(body) && body.length > GITHUB_MAX_CACHED_ITEMS;
  const slim = truncated ? body.slice(0, GITHUB_MAX_CACHED_ITEMS) : body;
  let bytes: number;
  try {
    bytes = JSON.stringify(slim)?.length ?? 0;
  } catch {
    return null;
  }
  if (bytes > GITHUB_MAX_CACHED_BYTES) return null;
  return { body: slim, bytes, truncated };
}

export class GitHubApiError extends Error {
  readonly status: number;
  readonly kind: "auth" | "rate_limit" | "forbidden" | "not_found" | "network" | "other";
  /**
   * Stable, locale-independent error code. The web layer translates it per
   * locale; `message` stays as the developer-facing fallback.
   */
  readonly code: GithubErrorCode;
  /** Interpolation params for `code`. */
  readonly params: ErrorParams;

  constructor(
    message: string,
    status: number,
    kind: "auth" | "rate_limit" | "forbidden" | "not_found" | "network" | "other",
    code: GithubErrorCode = GITHUB_ERROR_CODES.unknownError,
    params: ErrorParams = {},
  ) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
    this.kind = kind;
    this.code = code;
    this.params = params;
  }
}

/**
 * Returns `raw` as a normalized GitHub API URL, or null when it points anywhere else. Requests
 * carry the user's token, so a server-provided URL must never leave this origin.
 */
function trustedApiUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // `origin` covers scheme, host and port; credentials in the URL are never legitimate.
  if (url.origin !== API || url.username || url.password) return null;
  url.hash = "";
  return url;
}

function nextLink(linkHeader: string | undefined): string | null {
  if (typeof linkHeader !== "string" || linkHeader.length > MAX_LINK_HEADER_LENGTH) return null;
  // Matching up to the next "<" instead of splitting on "," keeps commas inside URLs intact.
  for (const [, target, params] of linkHeader.matchAll(/<([^<>]*)>([^<]*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,"]+))/i.exec(params);
    const rels = (rel?.[1] ?? rel?.[2] ?? "").toLowerCase().split(/\s+/);
    if (!rels.includes("next")) continue;
    const url = trustedApiUrl(target);
    if (!url) return null;
    const page = url.searchParams.get("page");
    if (page !== null && (!/^\d+$/.test(page) || Number(page) < 1 || Number(page) > MAX_LINK_PAGE)) {
      return null;
    }
    return url.href;
  }
  return null;
}

/**
 * Cache key with the case-insensitive parts of the URL folded (host, account and repository
 * names), so "@Alice" and "@alice" share one entry. File paths and queries stay untouched.
 */
function cacheKeyFor(accept: string, rawUrl: string): string {
  const url = trustedApiUrl(rawUrl);
  if (!url) return `gh:${accept}|${rawUrl}`;
  const path = url.pathname.replace(/^\/(?:users\/[^/]+|repos\/[^/]+\/[^/]+)/i, (m) =>
    m.toLowerCase(),
  );
  return `gh:${accept}|${url.origin}${path}${url.search}`;
}

/** Validates an untrusted cache entry; anything unusable is treated as a cache miss. */
function usableCacheEntry(
  entry: unknown,
  isValid?: (data: unknown) => boolean,
): (CacheEntry & { etag: string }) | null {
  if (typeof entry !== "object" || entry === null) return null;
  const { etag, body, headers, savedAt } = entry as Partial<CacheEntry>;
  // Printable ASCII only: a control character would make fetch reject the whole request.
  if (typeof etag !== "string" || !/^[\x21-\x7e]{1,512}$/.test(etag)) return null;
  if (typeof savedAt !== "string") return null;
  const age = Date.now() - Date.parse(savedAt);
  // A timestamp from the future would otherwise never expire.
  if (!(age < GITHUB_CACHE_TTL_MS && age > -CACHE_REVALIDATE_WRITE_MS)) return null;
  if (body === null || body === undefined || (isValid && !isValid(body))) return null;
  const link = typeof headers === "object" && headers !== null ? headers.link : undefined;
  return { etag, body, savedAt, headers: typeof link === "string" ? { link } : {} };
}

function parseApiMessage(text: string): string {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.message === "string") return parsed.message.slice(0, 160);
  } catch {
    // ignore
  }
  return text.slice(0, 160) || "Unknown error";
}

function decodeBase64Utf8(b64: string): string {
  const cleaned = b64.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

export interface GitHubUserSummary {
  login: string;
  type: string;
  avatarUrl?: string;
  htmlUrl?: string;
}

export interface GitHubUserProfile extends GitHubUserSummary {
  name?: string;
  bio?: string;
  followers?: number;
  following?: number;
  publicRepos?: number;
}

interface RawGitHubUser {
  login?: string;
  type?: string;
  avatar_url?: string;
  html_url?: string;
  name?: string | null;
  bio?: string | null;
  followers?: number;
  following?: number;
  public_repos?: number;
}

function encodeRepoPath(repoFullName: string): string {
  const parts = repoFullName.split("/");
  if (parts.length === 2) {
    return `${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
  }
  return repoFullName;
}

export interface GitHubClientOptions {
  http: HttpPort;
  storage?: StoragePort;
  token?: string;
  /** Maximum number of in-flight GitHub requests. Defaults to DEFAULT_GITHUB_MAX_CONCURRENCY. */
  maxConcurrency?: number;
  /** Maximum retries for secondary rate limits. Defaults to DEFAULT_GITHUB_MAX_RETRIES. */
  maxRetries?: number;
  /**
   * Injectable sleep used for backoff (tests pass a synchronous stub). `signal` aborts once
   * nobody is waiting for the sleep any more, so its timer can be released.
   */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Per-request options of `GitHubClient.getJson`. */
export interface GitHubRequestOptions {
  /** Cancels the request, including any time spent queued or backing off. */
  signal?: AbortSignal;
  /**
   * Also retry requests that never got a response. Off by default because interactive callers
   * should report being offline right away; HTTP 502/503/504 are always retried.
   */
  retryNetwork?: boolean;
  /** Shape check for the body: a cached mismatch is refetched, a live one is an error. */
  validate?: (data: unknown) => boolean;
  /** Reduces the body to the fields the caller reads before it is cached. */
  cacheProjection?: (data: unknown) => unknown;
}

interface GitHubPaginationGuard {
  canFetchPage: () => boolean;
  onIncomplete?: () => void;
}

export class GitHubClient {
  private http: HttpPort;
  private cache: Pick<StoragePort, "getCache" | "setCache">;
  private token: string;
  private maxConcurrency: number;
  private maxRetries: number;
  private sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private active = 0;
  private queue: Array<() => void> = [];
  /** Fatal auth failure (401) shared by every queued and future request. */
  private authFailure: GitHubApiError | null = null;
  /** Timestamp (ms) until which the whole request queue is paused for rate limiting. */
  private pausedUntil = 0;
  private pausePromise: Promise<void> | null = null;
  private pauseAbort: AbortController | null = null;
  private pauseWaiters = 0;
  private clockSkew = 0;
  /** GraphQL has its own hourly budget; exhausting it must never block REST calls. */
  private graphqlBlockedUntil = 0;
  remaining: number | null = null;
  resetAt = "";
  requests = 0;
  cacheHits = 0;

  constructor(opts: GitHubClientOptions) {
    this.http = opts.http;
    this.cache = opts.storage ?? new GitHubMemoryCache();
    this.token = (opts.token ?? "").trim();
    this.maxConcurrency = Math.max(1, opts.maxConcurrency ?? DEFAULT_GITHUB_MAX_CONCURRENCY);
    this.maxRetries = Math.max(0, opts.maxRetries ?? DEFAULT_GITHUB_MAX_RETRIES);
    this.sleep = opts.sleep ?? defaultSleep;
  }

  get hasToken(): boolean {
    return Boolean(this.token);
  }

  /** Number of GitHub requests currently in flight. */
  get inFlight(): number {
    return this.active;
  }

  /** Runs fn while never exceeding the configured concurrency budget. */
  private async withConcurrency<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw abortError();
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve, reject) => {
        const enter = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          this.queue = this.queue.filter((queued) => queued !== enter);
          reject(abortError());
        };
        this.queue.push(enter);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    } else {
      this.active++;
    }
    try {
      if (signal?.aborted) throw abortError();
      return await fn();
    } finally {
      // A waiting request inherits the slot directly. Freeing it first would let a new caller
      // take it before the waiter resumes, exceeding the budget.
      const next = this.queue.shift();
      if (next) next();
      else this.active--;
    }
  }

  private trackQuota(headers: Record<string, string>): void {
    // Search has its own per-minute budget; running out of it must not block core requests.
    const resource = headerValue(headers, "x-ratelimit-resource");
    if (resource && resource.toLowerCase() !== "core") return;
    const remaining = numericHeader(headers, "x-ratelimit-remaining");
    if (remaining !== null) this.remaining = remaining;
    const reset = headerValue(headers, "x-ratelimit-reset");
    if (reset) this.resetAt = reset;
  }

  /** True while the hourly quota is used up; clears itself once the reset time has passed. */
  private quotaExhausted(): boolean {
    if (this.remaining !== 0) return false;
    const resetMs = Number(this.resetAt) * 1000;
    if (resetMs > 0 && resetMs <= Date.now()) {
      this.remaining = null;
      return false;
    }
    return true;
  }

  private makeRateLimitExhaustedError(): GitHubApiError {
    return new GitHubApiError(
      this.token
        ? "GitHub API rate limit exhausted. Try again later."
        : "GitHub API rate limit exhausted. Try again later, or add a token to raise the limit to 5,000 requests/hour.",
      403,
      "rate_limit",
      this.token
        ? GITHUB_ERROR_CODES.rateLimitExhausted
        : GITHUB_ERROR_CODES.rateLimitExhaustedNoToken,
    );
  }

  private makeAuthError(): GitHubApiError {
    return new GitHubApiError(
      "GitHub token is invalid or expired (HTTP 401). Generate a new read-only token or clear the token to use the unauthenticated mode.",
      401,
      "auth",
      GITHUB_ERROR_CODES.invalidToken,
      { status: 401 },
    );
  }

  /** Pause clock: wall time plus time a (possibly stubbed) sleep claimed to cover without really taking it. */
  private pauseNow(): number {
    return Date.now() + this.clockSkew;
  }

  /** Extends the pause deadline; the deadline only ever moves later. */
  private pauseQueueFor(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.pausedUntil = Math.max(this.pausedUntil, this.pauseNow() + ms);
  }

  /**
   * Starts (or joins) a shared pause for the whole queue, using the injected sleep.
   * The pause waits for a deadline, not a duration: a longer retry-after that
   * arrives mid-sleep extends the deadline, and the loop keeps sleeping until the
   * latest deadline has passed.
   */
  private startPause(ms: number): Promise<void> {
    this.pauseQueueFor(ms);
    if (this.pausePromise) return this.pausePromise;
    const firstMs = Math.max(0, ms, this.pausedUntil - this.pauseNow());
    // An empty pause would finish before it is stored below and then mask every later one.
    if (!(firstMs > 0)) return Promise.resolve();
    const abort = new AbortController();
    const pause = (async () => {
      let nextMs = firstMs;
      while (nextMs > 0) {
        const before = Date.now();
        try {
          await this.sleep(nextMs, abort.signal);
        } catch {
          // A failed sleep is treated as elapsed so the queue is never stuck.
        }
        // Every waiter gave up. The deadline stays in force for later requests, so the
        // unslept time must not be credited below.
        if (abort.signal.aborted) return;
        // A stubbed sleep may return instantly; credit the requested time so the
        // deadline check below converges instead of spinning on the real clock.
        const real = Date.now() - before;
        if (real < nextMs) this.clockSkew += nextMs - real;
        nextMs = this.pausedUntil - this.pauseNow();
      }
      // Clear only after the deadline has actually passed.
      if (this.pausedUntil <= this.pauseNow()) this.pausedUntil = 0;
      this.pausePromise = null;
      this.pauseAbort = null;
    })();
    this.pausePromise = pause;
    this.pauseAbort = abort;
    return pause;
  }

  /** Waits for a shared pause; the last waiter to abort also releases the pause's timer. */
  private async awaitPause(pause: Promise<void>, signal?: AbortSignal): Promise<void> {
    this.pauseWaiters++;
    try {
      await raceAbort(pause, signal);
    } finally {
      this.pauseWaiters--;
      if (signal?.aborted && this.pauseWaiters === 0 && this.pauseAbort) {
        this.pauseAbort.abort();
        this.pauseAbort = null;
        this.pausePromise = null;
      }
    }
  }

  /** Backs off a single request without holding back the rest of the queue. */
  private async backOff(ms: number, signal?: AbortSignal): Promise<void> {
    await raceAbort(this.sleep(ms, signal), signal);
  }

  /** Waits for any active rate-limit pause before a request may be dispatched. */
  private async waitForResume(signal?: AbortSignal): Promise<void> {
    if (this.pausePromise) return this.awaitPause(this.pausePromise, signal);
    const remainingMs = this.pausedUntil - this.pauseNow();
    if (remainingMs <= 0) {
      this.pausedUntil = 0;
      return;
    }
    return this.awaitPause(this.startPause(remainingMs), signal);
  }

  /** Cache failures only cost a full download, never the request itself. */
  private async readCache(
    key: string,
    isValid?: (data: unknown) => boolean,
  ): Promise<(CacheEntry & { etag: string }) | null> {
    try {
      return usableCacheEntry(await this.cache.getCache(key), isValid);
    } catch {
      return null;
    }
  }

  private async writeCache(key: string, entry: CacheEntry): Promise<void> {
    try {
      await this.cache.setCache(key, entry);
    } catch {
      // e.g. storage quota exceeded: the response is still good
    }
  }

  async getJson<T = unknown>(
    url: string,
    accept = "application/vnd.github+json",
    opts: GitHubRequestOptions = {},
  ): Promise<{ data: T; headers: Record<string, string> }> {
    const { signal } = opts;
    const rateLimitError = () => this.makeRateLimitExhaustedError();
    if (this.authFailure) {
      throw this.authFailure;
    }
    if (this.quotaExhausted()) {
      throw rateLimitError();
    }

    const headers: Record<string, string> = {
      Accept: accept,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    // The token is only ever sent to the GitHub API itself.
    if (this.token && trustedApiUrl(url)) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const cacheKey = cacheKeyFor(accept, url);
    const fresh = await this.readCache(cacheKey, opts.validate);
    if (fresh) {
      headers["If-None-Match"] = fresh.etag;
    }

    let unconditionalRetry = false;
    for (let attempt = 0; ; attempt++) {
      let res: HttpResponse;
      let retryPause: Promise<void> | null = null;
      try {
        const outcome = await this.withConcurrency(async () => {
          // A queued request must observe auth failures, exhausted quota and
          // rate-limit pauses triggered by whatever ran before it.
          if (this.authFailure) throw this.authFailure;
          if (this.quotaExhausted()) throw rateLimitError();
          await this.waitForResume(signal);
          if (this.authFailure) throw this.authFailure;
          if (this.quotaExhausted()) throw rateLimitError();
          const response = await raceAbort(
            this.http.request({
              url,
              method: "GET",
              headers,
              timeoutMs: 25_000,
              ...(signal ? { signal } : {}),
            }),
            signal,
          );
          // Track quota/auth/pause state before releasing the concurrency slot so
          // the next queued request observes it immediately.
          this.trackQuota(response.headers);
          if (response.status === 401 && !this.authFailure) {
            this.authFailure = this.makeAuthError();
          }
          let pause: Promise<void> | null = null;
          if (response.status === 403 || response.status === 429) {
            const secondary = detectSecondaryRateLimit(response);
            if (secondary) {
              const delayMs = retryDelayMs(secondary.delayMs, 1000, attempt);
              if (attempt < this.maxRetries) {
                pause = this.startPause(delayMs);
              } else {
                this.pauseQueueFor(delayMs);
              }
            } else {
              const retryAfterMs = parseRetryAfterMs(response.headers);
              if (retryAfterMs !== null) this.pauseQueueFor(retryAfterMs);
            }
          }
          return { response, pause };
        }, signal);
        res = outcome.response;
        retryPause = outcome.pause;
      } catch (err) {
        if (err instanceof GitHubApiError) throw err;
        if (signal?.aborted) throw abortError();
        if (opts.retryNetwork && attempt < this.maxRetries) {
          await this.backOff(backoffMs(500, attempt), signal);
          continue;
        }
        const detail = err instanceof Error ? err.message : "network error";
        throw new GitHubApiError(
          `Could not reach GitHub (${detail}).`,
          0,
          "network",
          GITHUB_ERROR_CODES.networkUnreachable,
          { detail },
        );
      }

      this.requests++;

      if (res.status === 304) {
        if (fresh) {
          this.cacheHits++;
          // The server just confirmed the body, so its TTL starts over.
          if (Date.now() - Date.parse(fresh.savedAt) > CACHE_REVALIDATE_WRITE_MS) {
            await this.writeCache(cacheKey, { ...fresh, savedAt: new Date().toISOString() });
          }
          return {
            data: fresh.body as T,
            headers: { ...fresh.headers, ...this.quotaHeaders(res.headers) },
          };
        }
        // Stale/absent cache entry: retry once without the conditional header.
        delete headers["If-None-Match"];
        // Retry once without the conditional header, then fail loudly instead of
        // returning an empty body for a 304 that has no cache to revalidate.
        if (!unconditionalRetry) {
          unconditionalRetry = true;
          attempt--; // not a failure, so it must not use up a retry
          continue;
        }
        throw new GitHubApiError(
          "GitHub responded 304 (not modified) but no cached body is available locally.",
          304,
          "other",
          GITHUB_ERROR_CODES.notModifiedNoCache,
        );
      }

      const secondary = detectSecondaryRateLimit(res);
      if (secondary) {
        if (attempt < this.maxRetries) {
          if (retryPause) await this.awaitPause(retryPause, signal);
          continue;
        }
        throw new GitHubApiError(
          `GitHub API rate limit reached (HTTP ${res.status}). Already fetched data is kept, so the sync can resume later.`,
          res.status,
          "rate_limit",
          GITHUB_ERROR_CODES.rateLimited,
          { status: res.status },
        );
      }

      if (
        (res.status === 403 || res.status === 429) &&
        ((numericHeader(res.headers, "x-ratelimit-remaining") ?? this.remaining) === 0 ||
          parseRetryAfterMs(res.headers) !== null)
      ) {
        // The pause was already recorded before the slot was released. Extending it again
        // here would restart retry-after from a later clock reading, so a request already
        // sleeping on the original deadline would have to sleep a second time.
        throw new GitHubApiError(
          `GitHub API rate limit reached (HTTP ${res.status}). Already fetched data is kept, so the sync can resume later.`,
          res.status,
          "rate_limit",
          GITHUB_ERROR_CODES.rateLimited,
          { status: res.status },
        );
      }
      if (res.status === 401) {
        if (!this.authFailure) this.authFailure = this.makeAuthError();
        throw this.authFailure;
      }
      if (res.status === 403) {
        const detail = parseApiMessage(res.text);
        throw new GitHubApiError(
          `GitHub denied access (HTTP 403): ${detail}`,
          403,
          "forbidden",
          GITHUB_ERROR_CODES.forbidden,
          { status: 403, detail },
        );
      }
      if (res.status === 404) {
        throw new GitHubApiError(
          "The requested account or repository was not found (HTTP 404).",
          404,
          "not_found",
          GITHUB_ERROR_CODES.notFound,
          { status: 404 },
        );
      }
      if (TRANSIENT_STATUSES.has(res.status) && attempt < this.maxRetries) {
        await this.backOff(retryDelayMs(parseRetryAfterMs(res.headers), 500, attempt), signal);
        continue;
      }
      // A redirect the HttpPort did not follow carries no usable data either.
      if (res.status >= 300) {
        const detail = parseApiMessage(res.text);
        throw new GitHubApiError(
          `GitHub API error (HTTP ${res.status}): ${detail}`,
          res.status,
          "other",
          GITHUB_ERROR_CODES.apiError,
          { status: res.status, detail },
        );
      }

      let data: T;
      try {
        data = (res.text ? JSON.parse(res.text) : null) as T;
        if (data !== null && opts.validate && !opts.validate(data)) {
          throw new Error("unexpected response shape");
        }
      } catch {
        // A malformed body is a real upstream failure: never hand back a silently empty result.
        throw new GitHubApiError(
          `GitHub response could not be parsed (HTTP ${res.status}).`,
          res.status,
          "other",
          GITHUB_ERROR_CODES.invalidResponse,
          { status: res.status },
        );
      }
      const keepHeaders: Record<string, string> = {};
      const link = headerValue(res.headers, "link");
      if (link) keepHeaders.link = link;

      const etag = headerValue(res.headers, "etag");
      if (etag) {
        const slim = slimCacheBody(opts.cacheProjection ? opts.cacheProjection(data) : data);
        if (slim) {
          await this.writeCache(cacheKey, {
            // Without an etag a truncated list can never be replayed as if it were complete.
            ...(slim.truncated ? {} : { etag }),
            headers: keepHeaders,
            body: slim.body,
            savedAt: new Date().toISOString(),
          });
        }
      }
      return { data, headers: { ...keepHeaders, ...this.quotaHeaders(res.headers) } };
    }
  }

  /** Current quota headers of a response, passed through to callers but never cached. */
  private quotaHeaders(headers: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const name of QUOTA_HEADERS) {
      const value = headerValue(headers, name);
      if (value !== undefined) out[name] = value;
    }
    return out;
  }

  /** Follows `Link: rel="next"` safely: bounded, loop-free and only within the GitHub API. */
  private async *paginate<T>(
    firstUrl: string,
    maxPages: number,
    accept?: string,
    opts: GitHubRequestOptions = {},
    guard?: GitHubPaginationGuard,
  ): AsyncGenerator<T[]> {
    const limit = Number.isNaN(maxPages) ? 1 : Math.min(maxPages, GITHUB_MAX_PAGES);
    const visited = new Set<string>();
    let url: string | null = firstUrl;
    for (let page = 0; url && page < limit; page++) {
      if (guard && !guard.canFetchPage()) break;
      visited.add(new URL(url).href);
      const { data, headers }: { data: T[] | null; headers: Record<string, string> } =
        await this.getJson<T[] | null>(url, accept, { validate: Array.isArray, ...opts });
      yield data ?? [];
      const next = nextLink(headers.link);
      url = next && !visited.has(next) ? next : null;
    }
    if (url) guard?.onIncomplete?.();
  }

  /**
   * Sends one GraphQL query. Unlike `getJson` it never retries: any throttling is thrown right
   * away so batch callers can stop. Field-level `errors` are returned next to partial `data`.
   */
  async graphql(
    query: string,
    variables: Record<string, unknown> = {},
    opts: { signal?: AbortSignal } = {},
  ): Promise<GraphqlResponse> {
    const rateLimited = (status: number) =>
      new GitHubApiError(
        "GitHub GraphQL rate limit reached. Try again later.",
        status,
        "rate_limit",
        GITHUB_ERROR_CODES.rateLimited,
        { status },
      );
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    let res;
    try {
      res = await this.withConcurrency(async () => {
        await this.waitForResume(opts.signal);
        if (this.authFailure) throw this.authFailure;
        if (Date.now() < this.graphqlBlockedUntil) throw rateLimited(403);
        const response = await this.http.request({
          url: `${API}/graphql`,
          method: "POST",
          headers,
          body: JSON.stringify({ query, variables }),
          timeoutMs: 25_000,
          signal: opts.signal,
        });
        this.requests++;
        if (headerValue(response.headers, "x-ratelimit-remaining") === "0") {
          const resetMs = Number(headerValue(response.headers, "x-ratelimit-reset")) * 1000;
          this.graphqlBlockedUntil = resetMs > 0 ? resetMs : Date.now() + 60_000;
        }
        // Secondary limits are shared with REST, so the whole queue backs off.
        const secondary = detectSecondaryRateLimit(response);
        if (secondary) this.pauseQueueFor(retryDelayMs(secondary.delayMs, 1000, 0));
        // Without an own token a 401 says nothing about anonymous REST access.
        if (response.status === 401 && this.token) this.authFailure = this.makeAuthError();
        return response;
      }, opts.signal);
    } catch (err) {
      if (err instanceof GitHubApiError) throw err;
      const detail = err instanceof Error ? err.message : "network error";
      throw new GitHubApiError(
        `Could not reach GitHub (${detail}).`,
        0,
        "network",
        GITHUB_ERROR_CODES.networkUnreachable,
        { detail },
      );
    }

    const { status } = res;
    if (status === 401) throw this.authFailure ?? this.makeAuthError();
    if (status === 403 || status === 429) {
      const throttled =
        status === 429 ||
        headerValue(res.headers, "x-ratelimit-remaining") === "0" ||
        parseRetryAfterMs(res.headers) !== null ||
        /rate limit|abuse detection/i.test(res.text ?? "");
      if (throttled) throw rateLimited(status);
      const detail = parseApiMessage(res.text);
      throw new GitHubApiError(
        `GitHub denied access (HTTP 403): ${detail}`,
        403,
        "forbidden",
        GITHUB_ERROR_CODES.forbidden,
        { status, detail },
      );
    }
    if (status < 200 || status >= 300) {
      const detail = parseApiMessage(res.text);
      throw new GitHubApiError(
        `GitHub API error (HTTP ${status}): ${detail}`,
        status,
        "other",
        GITHUB_ERROR_CODES.apiError,
        { status, detail },
      );
    }
    try {
      const parsed: unknown = JSON.parse(res.text);
      if (typeof parsed === "object" && parsed !== null) return parsed as GraphqlResponse;
    } catch {
      // reported below
    }
    throw new GitHubApiError(
      `GitHub response could not be parsed (HTTP ${status}).`,
      status,
      "other",
      GITHUB_ERROR_CODES.invalidResponse,
      { status },
    );
  }

  async verifyToken(): Promise<{ login: string | null; remaining: number | null; limit: number | null }> {
    const { data, headers } = await this.getJson<{
      resources?: { core?: { remaining?: number; limit?: number } };
    }>(`${API}/rate_limit`);
    const core = data?.resources?.core;
    let login: string | null = null;
    if (this.token) {
      try {
        const userRes = await this.getJson<{ login?: string }>(`${API}/user`);
        login = userRes.data?.login ?? null;
      } catch {
        // fine-grained PAT with only public repo read-only may not expose /user
      }
    }
    return {
      login,
      remaining: core?.remaining ?? this.remaining,
      limit: core?.limit ?? (headers["x-ratelimit-limit"] ? Number(headers["x-ratelimit-limit"]) : null),
    };
  }

  async fetchStarred(
    login: string,
    opts: {
      since?: string | null;
      maxPages?: number;
      signal?: AbortSignal;
      /** See `GitHubRequestOptions.retryNetwork`. */
      retryNetwork?: boolean;
    } = {},
  ): Promise<Array<{ event: StarEvent; repo: Repo }>> {
    const pages = this.paginate<{ starred_at?: string; repo?: RawGitHubRepo } | null>(
      `${API}/users/${encodeURIComponent(login)}/starred?per_page=100&sort=created&direction=desc`,
      opts.maxPages ?? 3,
      STAR_MEDIA,
      {
        signal: opts.signal,
        retryNetwork: opts.retryNetwork,
        // A full page is about 550 KB raw, far over GITHUB_MAX_CACHED_BYTES.
        cacheProjection: projectStarredPage,
      },
    );
    const out: Array<{ event: StarEvent; repo: Repo }> = [];
    for await (const items of pages) {
      for (const item of items) {
        const starredAt = item?.starred_at ?? "";
        if (opts.since && starredAt && starredAt <= opts.since) {
          return out;
        }
        const repo = item?.repo ? mapRawGitHubRepo(item.repo) : null;
        if (!repo) continue;
        out.push({
          event: {
            login,
            repo: repo.fullName,
            starredAt,
            starsWhenSeen: repo.stars,
          },
          repo,
        });
      }
    }
    return out;
  }

  async fetchOrgs(login: string, opts: { signal?: AbortSignal } = {}): Promise<string[]> {
    const { data } = await this.getJson<Array<{ login?: string }>>(
      `${API}/users/${encodeURIComponent(login)}/orgs?per_page=100`,
      undefined,
      { signal: opts.signal },
    );
    return Array.isArray(data) ? data.map((o) => o.login ?? "").filter(Boolean) : [];
  }

  async fetchFollowing(login: string, maxPages = 2): Promise<string[]> {
    const users = await this.fetchFollowingUsers(login, maxPages);
    return users
      .filter((u) => (u.type || "User") === "User")
      .map((u) => u.login);
  }

  async fetchFollowingUsers(
    login: string,
    maxPages = 1,
    guard?: GitHubPaginationGuard,
  ): Promise<GitHubUserSummary[]> {
    return this.collectUsers(
      `${API}/users/${encodeURIComponent(login)}/following?per_page=100`,
      maxPages,
      guard,
    );
  }

  async fetchRepoStargazers(
    repoFullName: string,
    opts: { perPage?: number; maxPages?: number } = {},
  ): Promise<GitHubUserSummary[]> {
    const perPage = Math.max(1, Math.min(100, opts.perPage ?? 50));
    const maxPages = Math.max(1, Math.min(5, opts.maxPages ?? 1));
    return this.collectUsers(
      `${API}/repos/${encodeRepoPath(repoFullName)}/stargazers?per_page=${perPage}`,
      maxPages,
    );
  }

  private async collectUsers(
    url: string,
    maxPages: number,
    guard?: GitHubPaginationGuard,
  ): Promise<GitHubUserSummary[]> {
    const out: GitHubUserSummary[] = [];
    for await (const users of this.paginate<RawGitHubUser | null>(url, maxPages, undefined, {}, guard)) {
      for (const u of users) {
        if (!u?.login) continue;
        out.push({
          login: u.login,
          type: u.type ?? "User",
          avatarUrl: u.avatar_url || undefined,
          htmlUrl: u.html_url || `https://github.com/${u.login}`,
        });
      }
    }
    return out;
  }

  async fetchUserProfile(login: string): Promise<GitHubUserProfile | null> {
    try {
      const { data } = await this.getJson<RawGitHubUser>(
        `${API}/users/${encodeURIComponent(login)}`,
      );
      if (!data?.login) return null;
      return {
        login: data.login,
        type: data.type ?? "User",
        avatarUrl: data.avatar_url || undefined,
        htmlUrl: data.html_url || `https://github.com/${data.login}`,
        name: data.name?.trim() || undefined,
        bio: data.bio?.trim() || undefined,
        followers: typeof data.followers === "number" ? data.followers : undefined,
        following: typeof data.following === "number" ? data.following : undefined,
        publicRepos: typeof data.public_repos === "number" ? data.public_repos : undefined,
      };
    } catch (err) {
      if (err instanceof GitHubApiError && err.kind === "not_found") {
        return null;
      }
      throw err;
    }
  }

  async fetchReadme(repoFullName: string, maxChars = 4200): Promise<string | null> {
    try {
      const { data } = await this.getJson<{ content?: string; encoding?: string }>(
        `${API}/repos/${repoFullName}/readme`,
      );
      if (data?.content && data.encoding === "base64") {
        return decodeBase64Utf8(data.content).slice(0, maxChars);
      }
    } catch {
      return null;
    }
    return null;
  }

  async fetchRootContents(
    repoFullName: string,
  ): Promise<Array<{ name: string; type: string; size: number }>> {
    try {
      const { data } = await this.getJson<Array<{ name?: string; type?: string; size?: number }>>(
        `${API}/repos/${repoFullName}/contents`,
      );
      if (!Array.isArray(data)) return [];
      return data
        .filter((x) => Boolean(x.name))
        .slice(0, 40)
        .map((x) => ({ name: x.name!, type: x.type ?? "file", size: x.size ?? 0 }));
    } catch {
      return [];
    }
  }

  async fetchFileText(repoFullName: string, filePath: string, maxChars = 3000): Promise<string | null> {
    try {
      const { data } = await this.getJson<{ content?: string; encoding?: string }>(
        `${API}/repos/${repoFullName}/contents/${filePath}`,
      );
      if (data?.content && data.encoding === "base64") {
        return decodeBase64Utf8(data.content).slice(0, maxChars);
      }
    } catch {
      return null;
    }
    return null;
  }

  async fetchRecentCommits(
    repoFullName: string,
    limit = 6,
  ): Promise<Array<{ sha: string; date: string; message: string; author: string }>> {
    try {
      const { data } = await this.getJson<
        Array<{
          sha?: string;
          commit?: { message?: string; author?: { date?: string; name?: string } };
        }>
      >(`${API}/repos/${repoFullName}/commits?per_page=${limit}`);
      if (!Array.isArray(data)) return [];
      return data.map((c) => ({
        sha: (c.sha ?? "").slice(0, 7),
        date: c.commit?.author?.date ?? "",
        message: (c.commit?.message ?? "").split("\n")[0].slice(0, 120),
        author: c.commit?.author?.name ?? "",
      }));
    } catch {
      return [];
    }
  }

  async searchTrendingRepos(opts: {
    daysWindow?: number;
    minStars?: number;
    language?: string;
    topic?: string;
    perPage?: number;
  } = {}): Promise<Repo[]> {
    const daysWindow = Math.max(1, Math.min(365, opts.daysWindow ?? 90));
    const minStars = Math.max(1, opts.minStars ?? 150);
    const perPage = Math.max(1, Math.min(100, opts.perPage ?? 30));
    const createdAfter = daysAgoIso(daysWindow).slice(0, 10);

    const queryParts = [`created:>${createdAfter}`, `stars:>${minStars}`, "archived:false"];
    const lang = opts.language?.trim();
    if (lang) {
      const safeLang = /\s/.test(lang) ? `"${lang.replace(/"/g, "")}"` : lang;
      queryParts.push(`language:${safeLang}`);
    }
    const topic = opts.topic?.trim().toLowerCase().replace(/[^a-z0-9-]/g, "");
    if (topic) {
      queryParts.push(`topic:${topic}`);
    }

    const q = encodeURIComponent(queryParts.join(" "));
    const url = `${API}/search/repositories?q=${q}&sort=stars&order=desc&per_page=${perPage}`;
    const { data } = await this.getJson<{ items?: RawGitHubRepo[] }>(url);
    const out: Repo[] = [];
    for (const raw of data?.items ?? []) {
      const repo = mapRawGitHubRepo(raw);
      if (repo) out.push(repo);
    }
    return out;
  }
}

export async function fetchTrendingDiscovery(opts: {
  client: GitHubClient;
  userTopLanguages: string[];
  userTopTopics: string[];
  daysWindow?: number;
  minStars?: number;
}): Promise<{ repos: Record<string, Repo>; repoNames: string[] }> {
  const daysWindow = opts.daysWindow ?? 90;
  const minStars = opts.minStars ?? 150;

  const repos: Record<string, Repo> = {};
  const repoNames: string[] = [];
  const seen = new Set<string>();

  const ingest = (list: Repo[]) => {
    for (const r of list) {
      repos[r.fullName] = r;
      if (!seen.has(r.fullName)) {
        seen.add(r.fullName);
        repoNames.push(r.fullName);
      }
    }
  };

  // 1. Global rising repositories across GitHub
  const globalRising = await opts.client.searchTrendingRepos({
    daysWindow,
    minStars,
    perPage: 30,
  });
  ingest(globalRising);

  // 2. Up to 2 personalized queries anchored on the user's top topics and languages
  const personalizedQueries: Array<{ language?: string; topic?: string }> = [];
  const cleanTopics = opts.userTopTopics
    .map((t) => t.trim().toLowerCase())
    .filter((t) => Boolean(t) && !/^awesome(?:-lists?)?$/.test(t));
  const cleanLangs = opts.userTopLanguages.map((l) => l.trim()).filter(Boolean);

  if (cleanTopics[0]) {
    personalizedQueries.push({ topic: cleanTopics[0] });
  }
  if (cleanLangs[0]) {
    personalizedQueries.push({ language: cleanLangs[0] });
  }
  if (personalizedQueries.length < 2 && cleanTopics[1]) {
    personalizedQueries.push({ topic: cleanTopics[1] });
  }
  if (personalizedQueries.length < 2 && cleanLangs[1]) {
    personalizedQueries.push({ language: cleanLangs[1] });
  }

  const tailoredMinStars = Math.min(minStars, 80);
  for (const q of personalizedQueries.slice(0, 2)) {
    try {
      const found = await opts.client.searchTrendingRepos({
        daysWindow,
        minStars: tailoredMinStars,
        language: q.language,
        topic: q.topic,
        perPage: 20,
      });
      ingest(found);
    } catch (err) {
      // Auth/network errors should surface; transient secondary search throttling keeps global results
      if (err instanceof GitHubApiError && (err.kind === "auth" || err.kind === "network")) {
        throw err;
      }
    }
  }

  return { repos, repoNames };
}

/** Pages of the user's own stars an authenticated sync reads (100 stars each). */
export const ME_SYNC_MAX_PAGES = 10;

/** A single login whose sync failed for a non-fatal reason (403/5xx/parse error). */
export interface SyncFailure {
  login: string;
  /** Developer-facing fallback reason (English); the UI prefers `code`. */
  reason: string;
  /** GitHubApiError kind when available ("forbidden" | "other" | ...). */
  kind: string;
  /** Stable error code for the UI to translate. */
  code?: string;
  /** Interpolation params for `code`. */
  params?: ErrorParams;
}

/** Opt-in GraphQL hydration that runs after a completed star sync. */
export interface SyncHydrateOptions {
  /** Repos already in the library, in refresh priority order. */
  existingRepos?: Record<string, Repo>;
  /** Set when the HttpPort injects the token (local bridge / desktop keychain). */
  authenticated?: boolean;
  maxRepos?: number;
  signal?: AbortSignal;
}

export async function syncAllStars(opts: {
  client: GitHubClient;
  me: string;
  tastemakers: Tastemaker[];
  existingEvents: StarEvent[];
  maxPagesPerUser?: number;
  /**
   * Page cap for `me`. When set, a stored library smaller than the cap is read in full again
   * instead of stopping at the newest known star, so stars missed by an earlier lower cap
   * are filled in.
   */
  maxPagesForMe?: number;
  /** Maximum number of tastemaker logins synced in parallel. Defaults to DEFAULT_SYNC_CONCURRENCY. */
  concurrency?: number;
  /**
   * When set, tastemaker profiles and stored repos missing from this sync are refreshed through
   * GraphQL, and the synced repos get their security policy. Refreshed repos are added to
   * `updatedRepos`; failures never fail the sync.
   */
  hydrate?: SyncHydrateOptions;
  /** Cancels the sync; stars fetched so far are still returned, with progress phase "error". */
  signal?: AbortSignal;
  onProgress?: (p: SyncProgress) => void;
}): Promise<{
  newEvents: StarEvent[];
  updatedRepos: Record<string, Repo>;
  userOrgs: Record<string, string[]>;
  progress: SyncProgress;
  /** Logins that failed without aborting the whole sync. */
  failures: SyncFailure[];
  /** Number of failed logins (same as failures.length). */
  failedCount: number;
  /** Present when `hydrate` was requested and the star sync completed. */
  hydration?: LibraryHydration;
}> {
  // "me" is synced first so a limited GitHub quota still captures the user's own
  // library before requests are spent on tastemakers.
  const me = (opts.me ?? "").trim();
  // GitHub logins are case-insensitive, so "Alice" and "alice" are one account.
  const seenLogins = new Set(me ? [me.toLowerCase()] : []);
  const tastemakerLogins = opts.tastemakers
    .map((t) => t.login)
    .filter((l) => {
      if (!l || seenLogins.has(l.toLowerCase())) return false;
      seenLogins.add(l.toLowerCase());
      return true;
    });
  const logins = me ? [me, ...tastemakerLogins] : tastemakerLogins;
  const requestedConcurrency = opts.concurrency ?? DEFAULT_SYNC_CONCURRENCY;
  const concurrency = Number.isFinite(requestedConcurrency)
    ? Math.max(1, Math.floor(requestedConcurrency))
    : DEFAULT_SYNC_CONCURRENCY;

  const latestByLogin = new Map<string, string>();
  const existingKey = new Set<string>();
  let myStoredStars = 0;
  for (const ev of opts.existingEvents) {
    if (me && ev.login.toLowerCase() === me.toLowerCase()) myStoredStars++;
    const loginKey = ev.login.toLowerCase();
    existingKey.add(`${loginKey}|${ev.repo.toLowerCase()}`);
    const prev = latestByLogin.get(loginKey);
    if (!prev || ev.starredAt > prev) latestByLogin.set(loginKey, ev.starredAt);
  }

  const newEvents: StarEvent[] = [];
  const updatedRepos: Record<string, Repo> = {};
  const userOrgs: Record<string, string[]> = {};
  const failures: SyncFailure[] = [];

  const emit = (partial: Partial<SyncProgress>): SyncProgress => {
    const p: SyncProgress = {
      phase: partial.phase ?? "running",
      currentLogin: partial.currentLogin,
      completed: partial.completed ?? 0,
      total: logins.length,
      newEvents: newEvents.length,
      requests: opts.client.requests,
      cacheHits: opts.client.cacheHits,
      remaining: opts.client.remaining,
      message: partial.message ?? "",
      messageCode: partial.messageCode,
      messageParams: partial.messageParams,
      failedCount: failures.length,
      failedLogins: failures.map((f) => f.login),
    };
    opts.onProgress?.(p);
    return p;
  };

  let completed = 0;
  let aborted: { login: string; error: GitHubApiError } | null = null;
  // One unreachable account is skipped; several in a row mean the connection itself is down.
  let networkStreak = 0;
  let reachedGitHub = false;

  const syncOne = async (login: string): Promise<void> => {
    if (aborted) return;
    if (opts.signal?.aborted) {
      aborted = { login, error: abortError() };
      return;
    }
    emit({
      currentLogin: login,
      completed,
      message: `Syncing @${login}'s stars…`,
      messageCode: SYNC_PROGRESS_CODES.running,
      messageParams: { login },
    });
    try {
      const meCap =
        login.toLowerCase() === me.toLowerCase() ? opts.maxPagesForMe : undefined;
      const backfill = meCap !== undefined && myStoredStars < meCap * 100;
      const items = await opts.client.fetchStarred(login, {
        since: backfill ? null : (latestByLogin.get(login.toLowerCase()) ?? null),
        maxPages: meCap ?? opts.maxPagesPerUser ?? 2,
        signal: opts.signal,
        retryNetwork: true,
      });
      networkStreak = 0;
      reachedGitHub = true;
      for (const { event, repo } of items) {
        updatedRepos[repo.fullName] = repo;
        const key = `${event.login}|${event.repo}`.toLowerCase();
        if (!existingKey.has(key)) {
          existingKey.add(key);
          newEvents.push(event);
        }
      }
      if (login.toLowerCase() !== opts.me.toLowerCase()) {
        try {
          userOrgs[login] = await opts.client.fetchOrgs(login, { signal: opts.signal });
        } catch {
          // non-fatal
        }
      }
      completed++;
    } catch (err) {
      const isNetwork = err instanceof GitHubApiError && err.kind === "network";
      networkStreak = isNetwork ? networkStreak + 1 : 0;
      if (!isNetwork) reachedGitHub = true;
      const offline =
        isNetwork &&
        (login === me ||
          Boolean(opts.signal?.aborted) ||
          networkStreak >= SYNC_MAX_CONSECUTIVE_NETWORK_FAILURES ||
          (!reachedGitHub && failures.length + 1 >= logins.length));
      if (
        err instanceof GitHubApiError &&
        (err.kind === "auth" || err.kind === "rate_limit" || offline)
      ) {
        failures.push({
          login,
          reason: err.message,
          kind: err.kind,
          code: err.code,
          params: err.params,
        });
        if (!aborted) aborted = { login, error: err };
        return;
      }
      // Per-login failures (403 forbidden, 404 missing/renamed account, 5xx,
      // malformed JSON, ...) must not be swallowed: record them so the UI can
      // report exactly who was skipped.
      failures.push({
        login,
        reason: err instanceof Error ? err.message : String(err),
        kind: err instanceof GitHubApiError ? err.kind : "unknown",
        code: err instanceof GitHubApiError ? err.code : undefined,
        params: err instanceof GitHubApiError ? err.params : undefined,
      });
      completed++;
    }
  };

  const emitAbort = (fatal: { login: string; error: GitHubApiError }): SyncProgress =>
    emit({
      phase: "error",
      currentLogin: fatal.login,
      completed,
      message: fatal.error.message,
      messageCode: fatal.error.code,
      messageParams: fatal.error.params,
      failedCount: failures.length,
      failedLogins: failures.map((f) => f.login),
    });

  // The user's own library always runs alone first so a fatal quota/auth error
  // on "me" never spends requests on tastemakers.
  if (me) {
    await syncOne(me);
    if (aborted) {
      const finalProgress = emitAbort(aborted);
      return {
        newEvents,
        updatedRepos,
        userOrgs,
        progress: finalProgress,
        failures,
        failedCount: failures.length,
      };
    }
  }

  // Bounded worker pool over tastemakers. A fatal error stops new logins from
  // being dispatched; already in-flight requests are allowed to settle so
  // their fetched data is kept and no promise is left unhandled.
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (!aborted) {
      const index = nextIndex++;
      if (index >= tastemakerLogins.length) return;
      await syncOne(tastemakerLogins[index]);
    }
  };
  const workerCount = Math.min(concurrency, tastemakerLogins.length);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }
  // Cancelling during the last account's optional organization lookup leaves no other trace.
  if (!aborted && opts.signal?.aborted) {
    aborted = { login: logins[logins.length - 1] ?? me, error: abortError() };
  }

  if (aborted) {
    const finalProgress = emitAbort(aborted);
    return {
      newEvents,
      updatedRepos,
      userOrgs,
      progress: finalProgress,
      failures,
      failedCount: failures.length,
    };
  }

  let hydration: LibraryHydration | undefined;
  if (opts.hydrate) {
    const { existingRepos = {}, ...hydrateOpts } = opts.hydrate;
    // Repos returned by this sync are already fresh, except for the security policy.
    const synced = Object.keys(updatedRepos);
    const syncedLower = new Set(synced.map((name) => name.toLowerCase()));
    const policyKnown = new Set(
      Object.entries(existingRepos)
        .filter(([, repo]) => typeof repo.hasSecurityPolicy === "boolean")
        .map(([name]) => name.toLowerCase()),
    );
    const isKnown = (name: string) => policyKnown.has(name.toLowerCase());
    const stale = Object.fromEntries(
      Object.entries(existingRepos).filter(([name]) => !syncedLower.has(name.toLowerCase())),
    );
    hydration = await hydrateLibraryMetadata(opts.client, {
      signal: opts.signal,
      ...hydrateOpts,
      logins: tastemakerLogins,
      repos: stale,
      // Known answers are asked for again, but only after the missing ones.
      policyRepos: [...synced.filter((name) => !isKnown(name)), ...synced.filter(isKnown)],
    });
    const refreshed = applyRepoFreshness(stale, hydration.repos.patches);
    for (const name of Object.keys(hydration.repos.patches)) updatedRepos[name] = refreshed[name];
    for (const [name, hasSecurityPolicy] of Object.entries(hydration.security.policies)) {
      updatedRepos[name] = { ...updatedRepos[name], hasSecurityPolicy };
    }
  }

  const failedText =
    failures.length > 0
      ? ` Failed accounts: ${failures.map((f) => `@${f.login}`).join(", ")}.`
      : "";
  const done = emit({
    phase: "done",
    completed,
    message: `Sync complete: ${newEvents.length} new stars (${opts.client.requests} API requests, ${opts.client.cacheHits} cache hits).${failedText}`,
    messageCode: SYNC_PROGRESS_CODES.completed,
    messageParams: {
      newEvents: newEvents.length,
      requests: opts.client.requests,
      cacheHits: opts.client.cacheHits,
      failedCount: failures.length,
      failedLogins: failures.map((f) => f.login).join(", "),
    },
  });
  return {
    newEvents,
    updatedRepos,
    userOrgs,
    progress: done,
    failures,
    failedCount: failures.length,
    ...(hydration ? { hydration } : {}),
  };
}
