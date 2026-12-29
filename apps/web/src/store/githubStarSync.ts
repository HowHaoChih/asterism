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
  onIntent?: (repo: string, action: "star" | "unstar", onlyObsoleteStar?: boolean, current?: () => boolean) => void;
  rememberStarClaim?: (repo: string, stillCurrent: () => boolean) => Promise<string | undefined>;
  readStarClaim?: (repo: string) => string | undefined;
  captureStarRemoval?: (repo: string) => () => Promise<void>;
  hasPendingUnstar?: (repo: string) => boolean;
  /** Read again before every request, so a switch to demo mode stops queued writes. */
  getContext: () => StarSyncContext;
  /** `null` clears the record. */
  onStatus: (repo: string, status: StarSyncStatus | null) => void;
  /** Called when a requested star settled and the Keep was not undone meanwhile. */
  onKeepSettled?: (repo: string, code: StarSyncCode) => void;
  settleKeep?: (repo: string, code: StarSyncCode, current: () => boolean) => Promise<void>;
  /**
   * Called when a write failed. The action says which direction was meant, so the caller
   * can schedule the same change again when the failure was only temporary.
   *
   */
  onFailure?: (repo: string, action: "star" | "unstar", code: StarSyncCode) => void;
}

export interface StarSyncController {
  keep: (repo: string, reconcile?: boolean, version?: string, authorized?: () => boolean) => Promise<StarSyncCode | void>;
  /** Removes the star only when this session created it with the current credentials. */
  undoKeep: (repo: string, reconcile?: boolean, version?: string, authorized?: () => boolean) => Promise<void>;
  /** Restores an earlier local Keep without sending a new request. */
  restoreKeep: (repo: string, from: string, to: string, current: () => boolean) => void;
  /** Removes the star on explicit request, even one from before this session. */
  unstarExplicitly: (repo: string, reconcile?: boolean, authorized?: () => boolean) => Promise<StarSyncResult>;
  /** Records a confirmed PUT after an absent-star probe for a queued Keep. */
  confirmAddedStar: (repo: string, version?: string, stillCurrent?: () => boolean) => Promise<void>;
  captureStarRemoval: (repo: string) => () => Promise<void>;
}

export function isConfirmedStarRemoval(req: HttpRequest, response: HttpResponse): boolean {
  return (req.method === "DELETE" && response.status === 204) || (req.method === "GET" && response.status === 404);
}

export function createStarSyncController(options: StarSyncControllerOptions): StarSyncController {
  const { http, getContext, onStatus, onKeepSettled, onFailure } = options;
  interface KeepWish {
    version?: string;
    current: () => boolean;
    adopted?: KeepWish;
  }
  /** Latest wish per repo; queued work that no longer matches it is dropped. */
  const wanted = new Map<string, KeepWish>();
  const activeKeeps = new Map<string, Set<KeepWish>>();
  const pendingUndo = new Map<string, { version?: string; current: () => boolean }>();
  /** Stars created by this session, with the credentials that created them. */
  const ours = new Map<string, { identity: string; version?: string; claim?: string }>();
  // One queue for all repos: GitHub asks for serial mutations, and it keeps a fast
  // keep -> undo -> keep in order.
  let queue: Promise<unknown> = Promise.resolve();

  const keyOf = (repo: string) => repo.trim().toLowerCase();
  const identityOf = (ctx: StarSyncContext) => (ctx.token?.trim() ? `pat:${ctx.token.trim()}` : "env");
  const canWrite = (ctx: StarSyncContext) => ctx.enabled && hasCredentials(ctx);

  /** Reports a finished write that is still wanted; see `onFailure`. */
  const settle = (repo: string, action: "star" | "unstar", code: StarSyncCode) => {
    if (code !== "ok") onFailure?.(repo, action, code);
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next;
    return next;
  };
  const runTarget = <T>(repo: string, method: "PUT" | "DELETE", task: (reconcile: boolean) => Promise<T>) =>
    http.sequence ? http.sequence(repo, method, task) : enqueue(() => task(false));

  const confirmAddedStar: StarSyncController["confirmAddedStar"] = async (repo, version, stillCurrent = () => true) => {
    const context = getContext();
    if (!canWrite(context) || !stillCurrent()) return;
    const claim = await options.rememberStarClaim?.(repo, stillCurrent);
    if (options.rememberStarClaim && !claim) return;
    if (identityOf(getContext()) === identityOf(context) && stillCurrent()) {
      ours.set(keyOf(repo), { identity: identityOf(context), version, claim });
    }
  };

  const captureStarRemoval: StarSyncController["captureStarRemoval"] = (repo) => {
    const key = keyOf(repo);
    const local = ours.get(key);
    const removeShared = options.captureStarRemoval?.(repo);
    return async () => {
      if (ours.get(key) === local) ours.delete(key);
      await removeShared?.();
    };
  };

  const keep: StarSyncController["keep"] = (repo, reconcile = false, version, authorized) => {
    const key = keyOf(repo);
    if (!canWrite(getContext())) return Promise.resolve();
    const current = authorized ?? options.intentGuard?.(repo, "star") ?? (() => true);
    if (!current()) return Promise.resolve();
    options.onIntent?.(repo, "star", undefined, current);
    const keepAction = { version, current };
    wanted.set(key, keepAction);
    const active = activeKeeps.get(key) ?? new Set<KeepWish>();
    active.add(keepAction);
    activeKeeps.set(key, active);
    pendingUndo.delete(key);
    onStatus(repo, "pending");
    const currentWish = () => {
      const wish = wanted.get(key);
      if (wish?.current() && (wish === keepAction || wish.adopted === keepAction)) return wish;
    };
    // A restored decision can continue its own transport. An intervening Keep
    // can settle a response it already obtained, but cannot start a new PUT for it.
    const canSend = () => {
      const wish = currentWish();
      return !!wish && wish.version === version;
    };
    return runTarget(repo, "PUT", async (mustReconcile) => {
      if (!canSend()) return;
      let ctx = getContext();
      if (!canWrite(ctx)) return onStatus(repo, null);
      const retireClaim = captureStarRemoval(repo);
      let rateLimited = false;
      const before = await isRepoStarredOnGithub(guardWriteIntent(http, canSend, (_req, response) => {
        rateLimited = isRateLimited(response);
      }), repo, ctx);
      if (before === false) await retireClaim();

      const identity = identityOf(ctx);
      ctx = getContext();
      // Credentials or mode changed while probing: the probe no longer says anything.
      if (!canWrite(ctx) || identityOf(ctx) !== identity) return onStatus(repo, null);

      if (!currentWish()) return;
      const { code } = before === true ? { code: "ok" as const }
        : !canSend() || (before === "unknown" && (reconcile || mustReconcile || http.sequence))
          ? { code: rateLimited ? "rate_limit" as const : "network_error" as const }
        : await starRepoOnGithub(guardWriteIntent(http, canSend), repo, ctx);
      if (before === false && code === "ok") {
        // A newer decision on this page may adopt our confirmed PUT. A decision
        // from another page invalidates its guard, even when the star exists.
        const operation = wanted.get(key) ?? pendingUndo.get(key);
        if (operation) await confirmAddedStar(repo, operation.version, () =>
          identityOf(getContext()) === identity &&
            (wanted.get(key) ?? pendingUndo.get(key)) === operation && operation.current());
      } else if (before === true && current()) {
        const owned = ours.get(key);
        if (owned?.identity === identity && (!options.readStarClaim || owned.claim === options.readStarClaim(repo))) {
          ours.set(key, { ...owned, version });
        }
      }
      const wish = currentWish();
      const stillCurrent = () => !!wish && currentWish() === wish && canWrite(getContext());
      if (!stillCurrent()) return;
      const result = code === "aborted" && wish?.adopted === keepAction ? "network_error" : code;
      if (result === "aborted") return onStatus(repo, null);
      if (options.settleKeep) await options.settleKeep(repo, result, stillCurrent);
      else settle(repo, "star", result);
      if (!stillCurrent()) return;
      onStatus(repo, result === "ok" ? "synced" : result);
      onKeepSettled?.(repo, result);
      return result;
    }).finally(() => {
      active.delete(keepAction);
      if (!active.size) activeKeeps.delete(key);
    });
  };

  const undoKeep: StarSyncController["undoKeep"] = (repo, reconcile = false, version, authorized) => {
    const key = keyOf(repo);
    wanted.delete(key);
    onStatus(repo, null);
    if (!authorized) options.onIntent?.(repo, "unstar", true);
    const current = authorized ?? options.intentGuard?.(repo, "unstar") ?? (() => true);
    pendingUndo.set(key, { version, current });
    return runTarget(repo, "DELETE", async (mustReconcile) => {
      if (wanted.get(key) || !current()) return;
      const ctx = getContext();
      if (!canWrite(ctx)) return;
      const owned = ours.get(key);
      if (!owned || owned.identity !== identityOf(ctx) || owned.version !== version) return;
      if (options.readStarClaim && owned.claim !== options.readStarClaim(repo)) return;
      if (options.hasPendingUnstar?.(repo)) return;
      const removed = captureStarRemoval(repo);
      let confirmed = false;
      const stillOwned = () => !wanted.get(key) && current() && ours.get(key) === owned &&
        (!options.readStarClaim || options.readStarClaim(repo) === owned.claim);
      const { code } = await unstarRepoExplicitly(guardWriteIntent(http, stillOwned, (req, response) => {
        confirmed ||= isConfirmedStarRemoval(req, response);
      }), repo, ctx, reconcile || mustReconcile);
      if (confirmed || code === "ok") await removed();
      if (wanted.get(key) || !current()) return;
      if (code !== "ok") onStatus(repo, "unstar_failed");
      settle(repo, "unstar", code);
    });
  };

  const restoreKeep: StarSyncController["restoreKeep"] = (repo, from, to, current) => {
    const ctx = getContext();
    if (!canWrite(ctx) || !current()) return;
    const key = keyOf(repo);
    const replaced = wanted.get(key);
    const active = activeKeeps.get(key);
    const original = active && [...active].find((wish) => wish.version === to);
    wanted.set(key, { version: to, current, adopted: original ?? (replaced?.version === from ? replaced.adopted ?? replaced : undefined) });
    pendingUndo.delete(key);
    const owned = ours.get(key);
    if (owned?.identity === identityOf(ctx) && (owned.version === from || owned.version === to) &&
        (!options.readStarClaim || owned.claim === options.readStarClaim(repo))) {
      ours.set(key, { ...owned, version: to });
    }
  };

  const unstarExplicitly: StarSyncController["unstarExplicitly"] = async (repo, reconcile = false, authorized) => {
    const key = keyOf(repo);
    if (!starEndpoint(repo)) return { code: "invalid_repo", status: 0 };
    const allowed = (ctx: StarSyncContext) => Boolean(ctx.live) && hasCredentials(ctx);
    if (!allowed(getContext())) return { code: "no_token", status: 0 };
    const current = authorized ?? options.intentGuard?.(repo, "unstar") ?? (() => true);
    if (!current()) return { code: "aborted", status: 0 };
    options.onIntent?.(repo, "unstar", undefined, current);
    wanted.delete(key);
    pendingUndo.delete(key);
    onStatus(repo, "pending");
    let result: StarSyncResult = { code: "aborted", status: 0 };
    await runTarget(repo, "DELETE", async (mustReconcile) => {
      const ctx = getContext();
      if (!current()) { result = { code: "aborted", status: 0 }; return; }
      const removed = captureStarRemoval(repo);
      let confirmed = false;
      if (allowed(ctx)) result = await unstarRepoExplicitly(guardWriteIntent(http, current, (req, response) => {
        confirmed ||= isConfirmedStarRemoval(req, response);
      }), repo, ctx, reconcile || mustReconcile);
      if (confirmed || result.code === "ok") await removed();
      if (!current()) { result = { code: "aborted", status: 0 }; return; }
      // Kept again meanwhile: the queued keep reports from here.
      if (wanted.get(key)) return;
      const failed = result.code !== "ok" && result.code !== "no_token";
      if (result.code !== "no_token") settle(repo, "unstar", result.code);
      onStatus(repo, failed ? "unstar_failed" : null);
    });
    return result;
  };

  return {
    keep,
    undoKeep,
    restoreKeep,
    unstarExplicitly,
    confirmAddedStar,
    captureStarRemoval,
  };
}

export function guardWriteIntent(http: GithubWriteHttp, current: () => boolean, observed?: (req: HttpRequest, response: HttpResponse) => void): HttpPort {
  return {
    request: async (req) => {
      if (!current()) throw new DOMException("GitHub write intent changed", "AbortError");
      return http.request(req, current, undefined, (response) => observed?.(req, response));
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
