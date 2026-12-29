import type { AppConfig, HttpPort, HttpRequest, HttpResponse } from "@asterism/core";
import { guardWriteIntent, hasCredentials, isRateLimited, type StarCredentials } from "./githubStarSync";
import type { GithubWriteHttp } from "./githubWriteAuthorization";

/**
 * GitHub follow sync: mirrors the tracked people to the user's GitHub following.
 *
 * Pure TypeScript on top of HttpPort, like githubStarSync. The local list is always the
 * source of truth: nothing in here can fail in a way that changes it.
 */

export type FollowSyncAction = "follow" | "unfollow";

export type FollowSyncCode =
  | "ok"
  /** Demo mode, a disabled setting or no GitHub credentials: nothing was sent. */
  | "not_authenticated"
  /** GitHub rejected the token (401). */
  | "unauthorized"
  /** The token may not change the following list (403). */
  | "missing_scope"
  | "not_found"
  | "rate_limit"
  | "network_error"
  | "invalid_login"
  /** Dropped: a newer action, a reset or an abort came first. */
  | "aborted";

export type FollowSyncStatus = "idle" | "syncing" | "synced" | "failed";

/** Last known sync of one person. "idle" means queued work was stopped before it was sent. */
export interface FollowSyncEntry {
  login: string;
  action: FollowSyncAction;
  status: FollowSyncStatus;
  /** Why the sync failed or was stopped. */
  code?: Exclude<FollowSyncCode, "ok">;
  updatedAt: string;
}

/** Keyed by the lowercased login; see `followSyncKey`. */
export type FollowSyncState = Record<string, FollowSyncEntry>;

export interface FollowSyncResult {
  ok: boolean;
  login: string;
  code: FollowSyncCode;
  /** HTTP status, or 0 when no response was received. */
  status: number;
}

export interface FollowBatchSyncResult {
  /** True when every login is followed on GitHub now. */
  ok: boolean;
  total: number;
  /** Followed by this run. */
  synced: string[];
  /** Already followed on GitHub, so nothing was sent. */
  alreadyFollowing: string[];
  /** Attempted, but refused or failed. */
  failed: FollowSyncResult[];
  /** Never attempted because the batch stopped early. */
  remaining: string[];
  /** Why the batch stopped early, or null when it ran to the end. */
  stopped: Exclude<FollowSyncCode, "ok"> | null;
}

export interface FollowSyncOptions extends StarCredentials {
  signal?: AbortSignal;
}

export interface FollowBatchSyncOptions extends FollowSyncOptions {
  /** Requests in flight at once. */
  concurrency?: number;
  /** Pause between two waves; GitHub asks for a second between writes. */
  delayMs?: number;
  /** Read before every wave; false stops the batch. */
  canContinue?: () => boolean;
  /** Read before every request; false drops this login silently. */
  shouldSync?: (login: string) => boolean;
  onResult?: (result: FollowSyncResult) => void;
  reconcile?: boolean;
}

const FOLLOWING_API = "https://api.github.com/user/following";
const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REQUEST_TIMEOUT_MS = 20_000;
const FOLLOWING_PAGE_SIZE = 100;
const MAX_FOLLOWING_PAGES = 50;
export const FOLLOW_BATCH_CONCURRENCY = 2;
export const FOLLOW_BATCH_DELAY_MS = 1_000;

/** On unless the user explicitly switched it off. */
export function isSyncFollowToGithubEnabled(config: AppConfig): boolean {
  return config.syncFollowToGithub !== false;
}

export function followSyncKey(login: string): string {
  return login.trim().toLowerCase();
}

/** The follow endpoint for an account, or null when the login is not a valid GitHub username. */
export function followEndpoint(login: string): string | null {
  const name = login.trim();
  return GITHUB_LOGIN_RE.test(name) ? `${FOLLOWING_API}/${encodeURIComponent(name)}` : null;
}

function buildRequest(url: string, method: "GET" | "PUT" | "DELETE", credentials: StarCredentials): HttpRequest {
  const token = credentials.token?.trim();
  return {
    url,
    method,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    timeoutMs: REQUEST_TIMEOUT_MS,
    auth: { kind: "github" },
  };
}

function classifyFailure(res: HttpResponse): Exclude<FollowSyncCode, "ok"> {
  if (res.status === 401) return "unauthorized";
  if (isRateLimited(res)) return "rate_limit";
  if (res.status === 403) return "missing_scope";
  if (res.status === 404) return "not_found";
  return "network_error";
}

async function callFollowEndpoint(
  http: HttpPort,
  action: FollowSyncAction,
  rawLogin: string,
  opts: FollowSyncOptions,
  reconcile?: () => boolean,
): Promise<FollowSyncResult> {
  const login = rawLogin.trim();
  const result = (code: FollowSyncCode, status = 0): FollowSyncResult => ({
    ok: code === "ok",
    login,
    code,
    status,
  });
  const url = followEndpoint(login);
  if (!url) return result("invalid_login");
  if (!hasCredentials(opts)) return result("not_authenticated");
  if (opts.signal?.aborted) return result("aborted");
  try {
    if (reconcile) {
      const observed = await http.request(buildRequest(url, "GET", opts));
      if (!reconcile()) return result("aborted");
      if (observed.status !== 204 && observed.status !== 404) return result(classifyFailure(observed), observed.status);
      if ((observed.status === 204) === (action === "follow")) return result("ok", observed.status);
    }
    const res = await http.request(buildRequest(url, action === "follow" ? "PUT" : "DELETE", opts));
    const done =
      res.status === 204 || (action === "follow" ? res.status === 200 : res.status === 404);
    return result(done ? "ok" : classifyFailure(res), res.status);
  } catch (error) {
    return result(error instanceof Error && error.name === "AbortError" ? "aborted" : "network_error");
  }
}

export function followUserOnGithub(
  http: HttpPort,
  login: string,
  opts: FollowSyncOptions,
): Promise<FollowSyncResult> {
  return callFollowEndpoint(http, "follow", login, opts);
}

/** A 404 counts as done: the account is not followed (any more). */
export function unfollowUserOnGithub(
  http: HttpPort,
  login: string,
  opts: FollowSyncOptions,
): Promise<FollowSyncResult> {
  return callFollowEndpoint(http, "unfollow", login, opts);
}

/** Lowercased logins the token's own account follows on GitHub. */
export async function fetchOwnFollowing(
  http: HttpPort,
  opts: FollowSyncOptions,
): Promise<{ ok: true; logins: Set<string> } | { ok: false; code: Exclude<FollowSyncCode, "ok"> }> {
  if (!hasCredentials(opts)) return { ok: false, code: "not_authenticated" };
  const logins = new Set<string>();
  try {
    // Beyond the page cap a login only looks missing; following it again is harmless.
    for (let page = 1; page <= MAX_FOLLOWING_PAGES; page++) {
      if (opts.signal?.aborted) return { ok: false, code: "aborted" };
      const url = `${FOLLOWING_API}?per_page=${FOLLOWING_PAGE_SIZE}&page=${page}`;
      const res = await http.request(buildRequest(url, "GET", opts));
      if (opts.signal?.aborted) return { ok: false, code: "aborted" };
      if (res.status !== 200) return { ok: false, code: classifyFailure(res) };
      const users: unknown = JSON.parse(res.text);
      if (!Array.isArray(users)) return { ok: false, code: "network_error" };
      for (const user of users) {
        if (typeof user?.login === "string") logins.add(followSyncKey(user.login));
      }
      if (users.length < FOLLOWING_PAGE_SIZE) break;
    }
    return { ok: true, logins };
  } catch {
    return { ok: false, code: opts.signal?.aborted ? "aborted" : "network_error" };
  }
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

function uniqueLogins(logins: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const raw of logins) {
    const key = followSyncKey(raw);
    if (key && !byKey.has(key)) byKey.set(key, raw.trim());
  }
  return [...byKey.values()];
}

/**
 * Follows many accounts in small, spaced waves. Stops at the first answer that would repeat
 * for every other login (rate limit, bad token, no connection) and reports what is left.
 */
export async function syncFollowBatchToGithub(
  http: GithubWriteHttp,
  logins: readonly string[],
  opts: FollowBatchSyncOptions,
): Promise<FollowBatchSyncResult> {
  const { signal, canContinue, shouldSync, onResult } = opts;
  const queue = uniqueLogins(logins);
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? FOLLOW_BATCH_CONCURRENCY));
  const delayMs = opts.delayMs ?? FOLLOW_BATCH_DELAY_MS;
  const total = queue.length;
  const synced: string[] = [];
  const alreadyFollowing: string[] = [];
  const failed: FollowSyncResult[] = [];
  let stopped: FollowBatchSyncResult["stopped"] = hasCredentials(opts) ? null : "not_authenticated";
  let dropped = 0;

  for (let first = true; !stopped && queue.length > 0; first = false) {
    if (!first) await pause(delayMs, signal);
    if (signal?.aborted || canContinue?.() === false) {
      stopped = "aborted";
      break;
    }
    const wave: string[] = [];
    while (wave.length < concurrency && queue.length > 0) {
      const login = queue.shift()!;
      if (shouldSync?.(login) === false) dropped++;
      else wave.push(login);
    }
    const results = await Promise.all(wave.map(async (login) => {
      const current = () => !signal?.aborted && canContinue?.() !== false && shouldSync?.(login) !== false;
      let already = false;
      const run = (mustReconcile: boolean) => callFollowEndpoint(guardWriteIntent(http, current, (req, response) => {
        if (req.method === "GET") already = response.status === 204;
      }), "follow", login, opts, opts.reconcile || mustReconcile ? current : undefined);
      const result = http.sequence ? await http.sequence(login, "PUT", run) : await run(false);
      return { res: result ?? { ok: false, login, code: "aborted" as const, status: 0 }, already };
    }));
    for (const { res, already } of results) {
      if (res.ok) (already ? alreadyFollowing : synced).push(res.login);
      else failed.push(res);
      onResult?.(res);
    }
    for (const { code, status } of failed.slice(-results.length)) {
      const systemic =
        code === "rate_limit" ||
        code === "unauthorized" ||
        code === "aborted" ||
        (code === "network_error" && status === 0) ||
        // Once one follow went through the scope is fine, so a 403 is about that account.
        (code === "missing_scope" && synced.length === 0);
      if (systemic) stopped = code;
    }
  }

  return {
    ok: !stopped && failed.length === 0 && dropped === 0,
    total,
    synced,
    alreadyFollowing,
    failed,
    remaining: queue,
    stopped,
  };
}

export interface FollowSyncContext extends StarCredentials {
  /** True only for a live session. */
  live: boolean;
  /** The "sync follows to GitHub" setting; nothing is written while it is off. */
  syncEnabled: boolean;
}

export interface FollowSyncControllerOptions {
  http: GithubWriteHttp;
  intentGuard?: (login: string, action: FollowSyncAction) => () => boolean;
  onIntent?: (login: string, action: FollowSyncAction) => void;
  /** Read again before every write, so a switch to demo mode stops queued work. */
  getContext: () => FollowSyncContext;
  /** `null` clears the record. The key is `followSyncKey(login)`. */
  onEntry: (key: string, entry: FollowSyncEntry | null) => void;
  /**
   * Called when a write failed, so a temporary error can be scheduled again instead of
   * being lost. Never called for work a newer wish or a cancel has replaced.
   *
   */
  onFailure?: (login: string, action: FollowSyncAction, code: Exclude<FollowSyncCode, "ok">) => void;
  batchDelayMs?: number;
}

export interface FollowSyncController {
  request: (login: string, action: FollowSyncAction, reconcile?: boolean) => Promise<FollowSyncResult>;
  /** Follows a list. `onlyMissing` first reads who is already followed on GitHub. */
  followAll: (logins: readonly string[], opts?: { onlyMissing?: boolean }) => Promise<FollowBatchSyncResult>;
  /** Drops queued work; for when the local data is replaced. */
  cancel: () => void;
}

export function createFollowSyncController(options: FollowSyncControllerOptions): FollowSyncController {
  const { http, getContext, onEntry, onFailure, batchDelayMs } = options;
  /** Latest wish per login; queued work that no longer owns it is dropped. */
  const wanted = new Map<string, symbol>();
  let abort = new AbortController();
  // One queue, so a fast follow -> unfollow -> follow stays in order.
  let queue: Promise<unknown> = Promise.resolve();

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };
  const identityOf = (ctx: FollowSyncContext) => ctx.token?.trim() || "env";
  const canWrite = (ctx: FollowSyncContext) => ctx.live && ctx.syncEnabled && hasCredentials(ctx);
  const record = (
    login: string,
    action: FollowSyncAction,
    status: FollowSyncStatus,
    code?: FollowSyncCode,
  ) =>
    onEntry(followSyncKey(login), {
      login,
      action,
      status,
      ...(code && code !== "ok" ? { code } : {}),
      updatedAt: new Date().toISOString(),
    });

  /** Reports a finished write that is still wanted; see `onFailure`. */
  const settle = (login: string, action: FollowSyncAction, code: FollowSyncCode) => {
    if (code === "aborted" || code === "not_authenticated" || code === "invalid_login") return;
    if (code !== "ok") onFailure?.(login, action, code);
  };

  const request: FollowSyncController["request"] = async (rawLogin, action, reconcile = false) => {
    const login = rawLogin.trim();
    const key = followSyncKey(login);
    const notSent = (code: FollowSyncCode) => ({ ok: false, login, code, status: 0 });
    if (!followEndpoint(login)) return notSent("invalid_login");
    const current = options.intentGuard?.(login, action) ?? (() => true);
    const wish = Symbol(action);
    wanted.set(key, wish);
    if (!canWrite(getContext())) {
      onEntry(key, null);
      return notSent("not_authenticated");
    }
    options.onIntent?.(login, action);
    record(login, action, "syncing");
    const run = async (mustReconcile: boolean) => {
      if (wanted.get(key) !== wish || !current()) return notSent("aborted");
      const ctx = getContext();
      if (!canWrite(ctx)) {
        onEntry(key, null);
        return notSent("not_authenticated");
      }
      const stillWanted = () => current() && wanted.get(key) === wish && canWrite(getContext());
      const res = await callFollowEndpoint(guardWriteIntent(http, stillWanted), action, login, ctx,
        reconcile || mustReconcile ? stillWanted : undefined);
      // Undone, repeated or reset while in flight: that newer work reports from here.
      if (wanted.get(key) === wish && current()) {
        record(login, action, res.ok ? "synced" : "failed", res.code);
        settle(login, action, res.code);
      }
      return current() ? res : notSent("aborted");
    };
    return http.sequence ? (await http.sequence(login, action === "follow" ? "PUT" : "DELETE", run)) ?? notSent("aborted") : enqueue(() => run(false));
  };

  const followAll: FollowSyncController["followAll"] = async (rawLogins, { onlyMissing } = {}) => {
    const logins = uniqueLogins(rawLogins);
    const stop = (code: Exclude<FollowSyncCode, "ok">): FollowBatchSyncResult => ({
      ok: false,
      total: logins.length,
      synced: [],
      alreadyFollowing: [],
      failed: [],
      remaining: logins,
      stopped: code,
    });
    if (!canWrite(getContext())) return stop("not_authenticated");
    const { signal } = abort;
    const wish = Symbol("batch");
    const guards = new Map(logins.map((login) => [followSyncKey(login), options.intentGuard?.(login, "follow")]));
    const isWanted = (login: string) => {
      const key = followSyncKey(login);
      return wanted.get(key) === wish && (guards.get(key)?.() ?? true);
    };
    for (const login of logins) {
      options.onIntent?.(login, "follow");
      wanted.set(followSyncKey(login), wish);
      record(login, "follow", "syncing");
    }

    return enqueue(async () => {
      const ctx = getContext();
      const identity = identityOf(ctx);
      const canContinue = () => canWrite(getContext()) && identityOf(getContext()) === identity;
      const run = async (): Promise<FollowBatchSyncResult> => {
        if (signal.aborted || !canContinue()) return stop("aborted");
        let missing = logins;
        if (onlyMissing && !http.sequence) {
          const following = await fetchOwnFollowing(http, { ...ctx, signal });
          if (!following.ok) return stop(following.code);
          // Another account or a switched off sync: the list says nothing about now.
          if (signal.aborted || !canContinue()) return stop("aborted");
          missing = logins.filter((login) => !following.logins.has(followSyncKey(login)));
        }
        const missingSet = new Set(missing);
        const alreadyFollowing = logins.filter((login) => !missingSet.has(login));
        for (const login of alreadyFollowing) {
          if (!isWanted(login)) continue;
          record(login, "follow", "synced");
          settle(login, "follow", "ok");
        }
        const res = await syncFollowBatchToGithub(http, missing, {
          ...ctx,
          signal,
          ...(batchDelayMs !== undefined ? { delayMs: batchDelayMs } : {}),
          canContinue,
          shouldSync: isWanted,
          reconcile: !!http.sequence && onlyMissing,
          onResult: (item) => {
            if (!isWanted(item.login)) return;
            record(item.login, "follow", item.ok ? "synced" : "failed", item.code);
            settle(item.login, "follow", item.code);
          },
        });
        return { ...res, total: logins.length, alreadyFollowing: [...alreadyFollowing, ...res.alreadyFollowing] };
      };
      const res = await run();
      for (const login of res.remaining) {
        if (isWanted(login)) record(login, "follow", "idle", res.stopped ?? undefined);
      }
      return res;
    });
  };

  const cancel = () => {
    abort.abort();
    abort = new AbortController();
    wanted.clear();
  };

  return { request, followAll, cancel };
}
