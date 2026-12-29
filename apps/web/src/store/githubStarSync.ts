import {
  headerValue,
  type AppConfig,
  type AsterismState,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type SupportedLocale,
} from "@asterism/core";
import type { GithubWriteHttp } from "./githubWriteAuthorization";

/**
 * GitHub star sync: mirrors a local Keep to the user's GitHub stars.
 *
 * Pure TypeScript on top of HttpPort (no DOM, no React) so it can move into
 * @asterism/core later. The local decision is always the source of truth: nothing
 * in here can fail in a way that rolls a Keep back.
 */

export type StarSyncCode =
  | "ok"
  | "aborted"
  | "no_token"
  | "invalid_token"
  | "missing_scope"
  | "rate_limit"
  | "network_error"
  | "invalid_repo";

/** Per-repo sync record. Every value other than "pending" and "synced" can be retried. */
export type StarSyncStatus = "pending" | "synced" | "unstar_failed" | Exclude<StarSyncCode, "ok" | "aborted">;

export const STAR_SYNC_STATUSES: readonly StarSyncStatus[] = [
  "pending",
  "synced",
  "unstar_failed",
  "no_token",
  "invalid_token",
  "missing_scope",
  "rate_limit",
  "network_error",
  "invalid_repo",
];

/** Optional fields kept outside @asterism/core's types for now. */
export type StarSyncConfig = AppConfig & { syncKeepToGithub?: boolean };
export type StarSyncState = AsterismState & { starSyncStatus?: Record<string, StarSyncStatus> };

/** On unless the user explicitly switched it off. */
export function isSyncKeepToGithubEnabled(config: AppConfig): boolean {
  return (config as StarSyncConfig).syncKeepToGithub !== false;
}

/** Shared, so the records keep one identity until the first one is written. */
const NO_STAR_SYNC_STATUS: Record<string, StarSyncStatus> = {};

export function getStarSyncStatus(state: AsterismState): Record<string, StarSyncStatus> {
  return (state as StarSyncState).starSyncStatus ?? NO_STAR_SYNC_STATUS;
}

export interface StarCredentials {
  /** Manual PAT. Takes precedence over the environment token. */
  token?: string;
  /** True when the local bridge / desktop shell can inject GITHUB_TOKEN itself. */
  hasEnvToken?: boolean;
}

export interface StarSyncResult {
  code: StarSyncCode;
  /** HTTP status, or 0 when no response was received. */
  status: number;
}

const STARRED_API = "https://api.github.com/user/starred";
const REPO_FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REQUEST_TIMEOUT_MS = 20_000;

/** The star endpoint for a repo, or null when the name cannot be addressed safely. */
export function starEndpoint(repoFullName: string): string | null {
  const name = repoFullName.trim();
  if (!REPO_FULL_NAME_RE.test(name)) return null;
  // "." and ".." match the charset but would be resolved as path traversal.
  if (name.split("/").some((part) => part === "." || part === "..")) return null;
  return `${STARRED_API}/${name}`;
}

export function hasCredentials(credentials: StarCredentials): boolean {
  return Boolean(credentials.token?.trim() || credentials.hasEnvToken);
}

/** Primary or secondary rate limit; GitHub answers both with 429 or a marked 403. */
export function isRateLimited(res: HttpResponse): boolean {
  if (res.status === 429) return true;
  return (
    res.status === 403 &&
    (headerValue(res.headers, "x-ratelimit-remaining")?.trim() === "0" ||
      headerValue(res.headers, "retry-after") !== undefined ||
      /rate limit|abuse detection/i.test(res.text))
  );
}

function classifyFailure(res: HttpResponse): StarSyncCode {
  if (res.status === 401) return "invalid_token";
  if (isRateLimited(res)) return "rate_limit";
  if (res.status === 403 || res.status === 404) return "missing_scope";
  return "network_error";
}

async function callStarEndpoint(
  http: HttpPort,
  method: "GET" | "PUT" | "DELETE",
  repoFullName: string,
  credentials: StarCredentials,
): Promise<StarSyncResult> {
  const url = starEndpoint(repoFullName);
  if (!url) return { code: "invalid_repo", status: 0 };
  if (!hasCredentials(credentials)) return { code: "no_token", status: 0 };
  const token = credentials.token?.trim();
  const req: HttpRequest = {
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
  try {
    const res = await http.request(req);
    return { code: res.status === 204 ? "ok" : classifyFailure(res), status: res.status };
  } catch {
    return { code: "network_error", status: 0 };
  }
}

export function starRepoOnGithub(
  http: HttpPort,
  repoFullName: string,
  credentials: StarCredentials,
): Promise<StarSyncResult> {
  return callStarEndpoint(http, "PUT", repoFullName, credentials);
}

export function unstarRepoOnGithub(
  http: HttpPort,
  repoFullName: string,
  credentials: StarCredentials,
): Promise<StarSyncResult> {
  return callStarEndpoint(http, "DELETE", repoFullName, credentials);
}

/**
 * Whether the user already stars the repo. PUT answers 204 either way, so this is the
 * only way to tell a star we created from one the user had all along.
 */
export async function isRepoStarredOnGithub(
  http: HttpPort,
  repoFullName: string,
  credentials: StarCredentials,
): Promise<boolean | "unknown"> {
  const res = await callStarEndpoint(http, "GET", repoFullName, credentials);
  if (res.code === "ok") return true;
  return res.status === 404 ? false : "unknown";
}

/**
 * Removes a star because the user asked for exactly that, whoever created it. Undoing a Keep
 * must go through `undoKeep` instead, which only removes stars of this session.
 */
export async function unstarRepoExplicitly(
  http: HttpPort,
  fullName: string,
  opts: StarCredentials,
  reconcile = false,
): Promise<StarSyncResult> {
  if (reconcile) {
    const observed = await callStarEndpoint(http, "GET", fullName, opts);
    if (observed.status === 404) return { code: "ok", status: 404 };
    if (observed.status !== 204) return observed;
  }
  const res = await unstarRepoOnGithub(http, fullName, opts);
  if (res.status !== 404) return res;
  // 404 is either a token without the scope or a deleted repository: only the former
  // still lists the star.
  const starred = await isRepoStarredOnGithub(http, fullName, opts);
  return starred === false ? { code: "ok", status: 404 } : res;
}

export interface StarSyncContext extends StarCredentials {
  /** True only for a live session with the sync setting on. */
  enabled: boolean;
  /** True for a live session, whatever the setting says; explicit actions need only this. */
  live?: boolean;
}

export interface StarSyncControllerOptions {
  http: GithubWriteHttp;
  intentGuard?: (repo: string, action: "star" | "unstar") => () => boolean;
  /** Read again before every request, so a switch to demo mode stops queued writes. */
  getContext: () => StarSyncContext;
  /** `null` clears the record. */
  onStatus: (repo: string, status: StarSyncStatus | null) => void;
  /** Called when a requested star settled and the Keep was not undone meanwhile. */
  onKeepSettled?: (repo: string, code: StarSyncCode) => void;
  /**
   * Called when a write failed. The action says which direction was meant, so the caller
   * can schedule the same change again when the failure was only temporary.
   *
   * Also called with "network_error" once a wish settled whose opposite was reported before:
   * scheduling it replaces that opposite, which would otherwise undo the newer wish later.
   */
  onFailure?: (repo: string, action: "star" | "unstar", code: StarSyncCode) => void;
}

export interface StarSyncController {
  keep: (repo: string, reconcile?: boolean) => Promise<void>;
  /** Removes the star only when this session created it with the current credentials. */
  undoKeep: (repo: string, reconcile?: boolean) => Promise<void>;
  /** Removes the star on explicit request, even one from before this session. */
  unstarExplicitly: (repo: string, reconcile?: boolean) => Promise<StarSyncResult>;
  /** True when the last explicit unstar failed, so a retry must repeat that. */
  needsUnstarRetry: (repo: string) => boolean;
}

export function createStarSyncController(options: StarSyncControllerOptions): StarSyncController {
  const { http, getContext, onStatus, onKeepSettled, onFailure } = options;
  /** Latest wish per repo; queued work that no longer matches it is dropped. */
  const wanted = new Map<string, boolean>();
  /** Stars created by this session, with the credentials that created them. */
  const ours = new Map<string, string>();
  const failedUnstars = new Set<string>();
  /** Direction last reported as temporarily failed, so probably waiting to be sent again. */
  const deferred = new Map<string, "star" | "unstar">();
  // One queue for all repos: GitHub asks for serial mutations, and it keeps a fast
  // keep -> undo -> keep in order.
  let queue: Promise<void> = Promise.resolve();

  const keyOf = (repo: string) => repo.trim().toLowerCase();
  const identityOf = (ctx: StarSyncContext) => (ctx.token?.trim() ? `pat:${ctx.token.trim()}` : "env");
  const canWrite = (ctx: StarSyncContext) => ctx.enabled && hasCredentials(ctx);

  const isTransient = (code: StarSyncCode) => code === "network_error" || code === "rate_limit";
  /** Reports a finished write that is still wanted; see `onFailure`. */
  const settle = (repo: string, action: "star" | "unstar", code: StarSyncCode) => {
    const key = keyOf(repo);
    const reported = deferred.get(key);
    const outdated = reported !== undefined && reported !== action;
    if (isTransient(code) || outdated) deferred.set(key, action);
    if (outdated && !isTransient(code)) onFailure?.(repo, action, "network_error");
    else if (code !== "ok") onFailure?.(repo, action, code);
  };

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    queue = queue.then(task, task);
    return queue;
  };

  const keep = (repo: string, reconcile = false): Promise<void> => {
    const key = keyOf(repo);
    failedUnstars.delete(key);
    if (!canWrite(getContext())) return Promise.resolve();
    const current = options.intentGuard?.(repo, "star") ?? (() => true);
    wanted.set(key, true);
    onStatus(repo, "pending");
    return enqueue(async () => {
      if (!wanted.get(key) || !current()) return;
      let ctx = getContext();
      if (!canWrite(ctx)) return onStatus(repo, null);
      const before = await isRepoStarredOnGithub(http, repo, ctx);

      if (!wanted.get(key) || !current()) return;
      const identity = identityOf(ctx);
      ctx = getContext();
      // Credentials or mode changed while probing: the probe no longer says anything.
      if (!canWrite(ctx) || identityOf(ctx) !== identity) return onStatus(repo, null);

      const { code } = before === true ? { code: "ok" as const }
        : before === "unknown" && reconcile ? { code: "network_error" as const }
        : await starRepoOnGithub(guardWriteIntent(http, () => wanted.get(key) === true && current()), repo, ctx);
      // A timed out PUT may have arrived, and a failed one is sent again later. Either way the
      // star was not there before, so an undo may remove it.
      if (before === false && (code === "ok" || isTransient(code))) ours.set(key, identity);
      // Undone while the PUT was in flight: the queued undo takes over from here.
      if (!wanted.get(key) || !current() || code === "aborted") return;
      onStatus(repo, code === "ok" ? "synced" : code);
      settle(repo, "star", code);
      onKeepSettled?.(repo, code);
    });
  };

  const undoKeep = (repo: string, reconcile = false): Promise<void> => {
    const key = keyOf(repo);
    failedUnstars.delete(key);
    wanted.set(key, false);
    onStatus(repo, null);
    const current = options.intentGuard?.(repo, "unstar") ?? (() => true);
    return enqueue(async () => {
      if (wanted.get(key) || !current()) return;
      const ctx = getContext();
      if (!canWrite(ctx)) return;
      if (ours.get(key) !== identityOf(ctx)) {
        // The star was reported for a later retry without knowing whether the user had it
        // already. Only when it is absent now can that retry be replaced safely.
        if (deferred.get(key) !== "star") return;
        const starred = await isRepoStarredOnGithub(http, repo, ctx);
        if (starred === false && !wanted.get(key) && current()) settle(repo, "unstar", "ok");
        return;
      }
      const { code } = await unstarRepoExplicitly(guardWriteIntent(http, current), repo, ctx, reconcile);
      if (code === "ok") ours.delete(key);
      if (wanted.get(key) || !current()) return;
      if (code !== "ok") onStatus(repo, "unstar_failed");
      settle(repo, "unstar", code);
    });
  };

  const unstarExplicitly = async (repo: string, reconcile = false): Promise<StarSyncResult> => {
    const key = keyOf(repo);
    if (!starEndpoint(repo)) return { code: "invalid_repo", status: 0 };
    const allowed = (ctx: StarSyncContext) => Boolean(ctx.live) && hasCredentials(ctx);
    if (!allowed(getContext())) return { code: "no_token", status: 0 };
    failedUnstars.delete(key);
    wanted.set(key, false);
    onStatus(repo, "pending");
    const current = options.intentGuard?.(repo, "unstar") ?? (() => true);
    let result: StarSyncResult = { code: "no_token", status: 0 };
    await enqueue(async () => {
      const ctx = getContext();
      if (!current()) { result = { code: "aborted", status: 0 }; return; }
      if (allowed(ctx)) result = await unstarRepoExplicitly(guardWriteIntent(http, current), repo, ctx, reconcile);
      if (result.code === "ok") ours.delete(key);
      if (!current()) { result = { code: "aborted", status: 0 }; return; }
      // Kept again meanwhile: the queued keep reports from here.
      if (wanted.get(key)) return;
      const failed = result.code !== "ok" && result.code !== "no_token";
      if (failed) failedUnstars.add(key);
      if (result.code !== "no_token") settle(repo, "unstar", result.code);
      onStatus(repo, failed ? "unstar_failed" : null);
    });
    return result;
  };

  return {
    keep,
    undoKeep,
    unstarExplicitly,
    needsUnstarRetry: (repo) => failedUnstars.has(keyOf(repo)),
  };
}

export function guardWriteIntent(http: GithubWriteHttp, current: () => boolean): HttpPort {
  return {
    request: async (req) => {
      if (!current()) throw new DOMException("GitHub write intent changed", "AbortError");
      return http.request(req, current);
    },
  };
}

const KEPT_AND_SYNCED: Record<SupportedLocale, string> = {
  "zh-TW": "已收錄 {repo}，並同步按星至 GitHub",
  "zh-CN": "已收录 {repo}，并同步加星到 GitHub",
  en: "Saved {repo} and starred it on GitHub",
  ja: "{repo} を保存し、GitHub でもスターを付けました",
  ko: "{repo} 보관 완료, GitHub 스타도 동기화했습니다",
};

const MISSING_SCOPE: Record<SupportedLocale, string> = {
  "zh-TW": "本地已收錄；若要同步按星至 GitHub，請在 PAT 開啟 Starring (Read & write) 權限",
  "zh-CN": "本地已收录；若要同步加星到 GitHub，请在 PAT 开启 Starring (Read & write) 权限",
  en: "Saved locally. To also star it on GitHub, give your PAT the Starring (Read & write) permission",
  ja: "ローカルに保存しました。GitHub にもスターを付けるには、PAT で Starring (Read & write) 権限を有効にしてください",
  ko: "로컬에 보관했습니다. GitHub 스타도 동기화하려면 PAT에서 Starring (Read & write) 권한을 켜세요",
};

export function formatKeptAndSynced(locale: SupportedLocale, repo: string): string {
  return KEPT_AND_SYNCED[locale].replace("{repo}", () => repo);
}

export function formatStarScopeHint(locale: SupportedLocale): string {
  return MISSING_SCOPE[locale];
}
