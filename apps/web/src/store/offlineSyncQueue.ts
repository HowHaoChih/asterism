/**
 * Offline outbox runtime for the web layer.
 *
 * The queue itself lives in @asterism/core and is a pure data structure; this module only
 * connects it to the real GitHub endpoints. Every remote mutation that fails for a transient
 * reason (offline, timeout, rate limit) is scheduled here and retried later, so a dropped
 * connection never loses a keep, a follow or a list change.
 *
 * Hardening layer: on top of the pure queue this module owns the practical edges an
 * offline session runs into:
 * - opposing wishes on the same target collapse into the newest intent,
 * - permanent refusals (404 / 410 / 422, or an exhausted attempt budget) are parked in a
 *   dead letter list that can be listed and cleared instead of blocking the queue,
 * - the queue is capped (500 pending + 100 dead letters) and transient failures back off
 *   exponentially, at most 15 minutes,
 * - broken persisted data is repaired entry by entry; a bad row never takes the queue down
 *   and a `__proto__` payload never reaches the prototype chain.
 */

import {
  computeSyncBackoffMs,
  createEmptySyncQueue,
  drainSyncQueue,
  getPendingSyncCount,
  isSyncOpKind,
  normalizeSyncTarget,
  normalizeSyncQueueState,
  type DrainQueueResult,
  type HttpPort,
  type SyncExecutorOutcome,
  type SyncOpKind,
  type SyncQueueItem,
  type SyncQueueState,
} from "@asterism/core";
import {
  followEndpoint,
  followUserOnGithub,
  unfollowUserOnGithub,
} from "./githubFollowSync";
import {
  isRateLimited,
  starEndpoint,
  starRepoOnGithub,
  unstarRepoOnGithub,
  type StarCredentials,
} from "./githubStarSync";

/** Failure codes worth retrying: the network hiccuped or GitHub asked us to slow down. */
const TRANSIENT_STAR_CODES = new Set(["network_error", "rate_limit"]);
const TRANSIENT_FOLLOW_CODES = new Set(["network_error", "rate_limit"]);

/** True when a failed mutation should be scheduled again instead of being dropped. */
export function isTransientSyncFailure(
  kind: "star" | "follow" | "lists" | "gist",
  code: string | undefined | null,
): boolean {
  if (!code) return false;
  if (kind === "star") return TRANSIENT_STAR_CODES.has(code);
  if (kind === "follow") return TRANSIENT_FOLLOW_CODES.has(code);
  return code === "network_error" || code === "rate_limit";
}

/* ------------------------------- Hardening limits ------------------------------- */

/** How many operations may wait for delivery. */
export const MAX_OUTBOX_PENDING_ITEMS = 500;
/** How many permanently failed operations are kept for inspection. */
export const MAX_OUTBOX_DEAD_LETTER_ITEMS = 100;
/** Attempts (including the first) before an item is dead lettered. */
export const MAX_OUTBOX_ATTEMPTS = 5;
/** Base of the exponential backoff between two attempts. */
export const OUTBOX_BASE_BACKOFF_MS = 15_000;
/** Upper bound of the backoff: 15 minutes, so a long offline spell still retries. */
export const OUTBOX_MAX_BACKOFF_MS = 900_000;
/** Longest accepted target (a repo name or a login). */
export const MAX_OUTBOX_TARGET_LENGTH = 200;
/** Longest stored failure reason. */
export const MAX_OUTBOX_ERROR_LENGTH = 240;

/**
 * Codes that will never succeed on a retry: the resource is gone, the token may not do
 * this, or the request itself is wrong. Such an item is parked instead of retried.
 */
const PERMANENT_SYNC_CODES = new Set([
  "missing_scope",
  "invalid_token",
  "no_token",
  "not_authenticated",
  "unauthorized",
  "not_found",
  "gone",
  "unprocessable_entity",
  "invalid_repo",
  "invalid_login",
  "not_supported",
  "lists_unsupported",
  "gist_unsupported",
  "unknown_kind",
]);

/** HTTP statuses that mean the target itself is gone or the request can never apply. */
const PERMANENT_HTTP_STATUSES = new Set([404, 410, 422]);

/**
 * True when the failure is final: retrying cannot change the outcome, so the item must
 * leave the pending list and wait for the user instead of blocking the queue.
 */
export function isPermanentSyncFailure(
  kind: "star" | "follow" | "lists" | "gist",
  code: string | undefined | null,
  status?: number | null,
): boolean {
  if (typeof status === "number" && PERMANENT_HTTP_STATUSES.has(status)) return true;
  if (!code) return false;
  if (PERMANENT_SYNC_CODES.has(code)) return true;
  return !isTransientSyncFailure(kind, code);
}

/** The remote action a queued operation stands for. */
export interface SyncQueueExecutorDeps extends StarCredentials {
  http: HttpPort;
  /** Read current membership before replaying a possibly delivered write. */
  reconcile?: boolean;
  /** Read before each follow; false refuses it, because the user switched the sync off. */
  canSyncFollows?: () => boolean;
  /** Pulls and pushes the native Star Lists; resolves true when it succeeded. */
  runListsSync?: () => Promise<{ ok: boolean; rateLimited?: boolean; error?: string }>;
}

function toOutcome(
  ok: boolean,
  code: string | undefined,
  rateLimited = false,
  status?: number,
  kind: "star" | "follow" | "lists" | "gist" = "star",
): SyncExecutorOutcome {
  if (ok) return { ok: true };
  const permanentStatus =
    typeof status === "number" && PERMANENT_HTTP_STATUSES.has(status) ? status : undefined;
  // A gone or unusable target keeps its own code, so the reason stays readable.
  const error =
    permanentStatus === 410
      ? "gone"
      : permanentStatus === 422
        ? "unprocessable_entity"
        : (code ?? "unknown_error");
  const limited = rateLimited || code === "rate_limit";
  return {
    ok: false,
    retryable: !permanentStatus && isTransientSyncFailure(kind, code),
    ...(limited ? { rateLimited: true } : {}),
    error:
      permanentStatus && error !== code ? `${error} (${permanentStatus})` : error,
  };
}

/**
 * Turns one queued item into the request that would have been sent.
 *
 * A permanent refusal (missing scope, invalid login, a repo that is gone) is reported as
 * not retryable, so the item is parked in the dead letter list instead of blocking the rest
 * of the queue.
 */
export async function executeSyncQueueItem(
  item: SyncQueueItem,
  deps: SyncQueueExecutorDeps,
): Promise<SyncExecutorOutcome> {
  const creds: StarCredentials = {
    token: deps.token,
    hasEnvToken: deps.hasEnvToken,
  };
  if (
    (item.kind === "follow_user" || item.kind === "unfollow_user") &&
    deps.canSyncFollows?.() === false
  ) {
    return { ok: false, retryable: false, error: "not_supported" };
  }
  if (deps.reconcile && item.kind !== "sync_lists" && item.kind !== "push_gist") {
    const star = item.kind === "star_repo" || item.kind === "unstar_repo";
    const url = star ? starEndpoint(item.target) : followEndpoint(item.target);
    if (!url) return { ok: false, retryable: false, error: "invalid_target" };
    const answer = await deps.http.request({
      url, method: "GET", timeoutMs: 20_000,
      headers: { Accept: "application/vnd.github+json" },
    });
    if (answer.status !== 204 && answer.status !== 404) {
      const code = isRateLimited(answer) ? "rate_limit"
        : answer.status === 401 ? "unauthorized" : answer.status === 403 ? "missing_scope" : "network_error";
      return toOutcome(false, code, false, answer.status, star ? "star" : "follow");
    }
    const wanted = item.kind === "star_repo" || item.kind === "follow_user";
    if ((answer.status === 204) === wanted) return { ok: true };
  }
  switch (item.kind) {
    case "star_repo": {
      const res = await starRepoOnGithub(deps.http, item.target, creds);
      return toOutcome(res.code === "ok", res.code, false, res.status, "star");
    }
    case "unstar_repo": {
      const res = await unstarRepoOnGithub(deps.http, item.target, creds);
      return toOutcome(res.code === "ok", res.code, false, res.status, "star");
    }
    case "follow_user": {
      const res = await followUserOnGithub(deps.http, item.target, creds);
      return toOutcome(res.ok, res.code, false, res.status, "follow");
    }
    case "unfollow_user": {
      const res = await unfollowUserOnGithub(deps.http, item.target, creds);
      return toOutcome(res.ok, res.code, false, res.status, "follow");
    }
    case "sync_lists": {
      if (!deps.runListsSync) return { ok: false, retryable: false, error: "lists_unsupported" };
      const res = await deps.runListsSync();
      if (res.ok) return { ok: true };
      return {
        ok: false,
        retryable: isTransientSyncFailure("lists", res.error),
        ...(res.rateLimited ? { rateLimited: true } : {}),
        error: res.error ?? "unknown_error",
      };
    }
    case "push_gist":
      // Global entries contain no GitHub account, Gist ID or consent to write under this session.
      return { ok: false, retryable: false, error: "gist_sync.review_required" };
    default:
      return { ok: false, retryable: false, error: "unknown_kind" };
  }
}

/**
 * Runs every due pending item and reports what happened.
 *
 * The pass uses the hardened limits: at most `MAX_OUTBOX_ATTEMPTS` attempts per item, an
 * exponential backoff that never waits longer than 15 minutes, dead letters that keep their
 * (sanitized) reason and never block the other items, and a queue that stays inside its
 * capacity limits.
 */
export function runSyncQueueDrain(
  state: SyncQueueState,
  deps: SyncQueueExecutorDeps,
  opts: { now?: number; maxAttempts?: number; signal?: AbortSignal } = {},
): Promise<DrainQueueResult> {
  const executor = async (item: SyncQueueItem): Promise<SyncExecutorOutcome> => {
    try {
      const outcome = await executeSyncQueueItem(item, deps);
      if (outcome.ok) return outcome;
      return { ...outcome, error: sanitizeOutboxError(outcome.error) || "unknown_error" };
    } catch (error) {
      // An abort must reach the queue, so it can stop the pass instead of being retried.
      if (opts.signal?.aborted) throw error;
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, retryable: true, error: sanitizeOutboxError(message) || "unknown_error" };
    }
  };
  return drainSyncQueue(state, executor, {
    now: opts.now,
    maxAttempts: opts.maxAttempts ?? MAX_OUTBOX_ATTEMPTS,
    baseBackoffMs: OUTBOX_BASE_BACKOFF_MS,
    maxBackoffMs: OUTBOX_MAX_BACKOFF_MS,
    signal: opts.signal,
  }).then((result) => ({ ...result, state: capOutboxState(result.state) }));
}

/** The kind a failed GitHub mutation should be scheduled as. */
export function syncOpKindFor(
  action: "star" | "unstar" | "follow" | "unfollow" | "sync_lists" | "push_gist",
): SyncOpKind {
  switch (action) {
    case "star":
      return "star_repo";
    case "unstar":
      return "unstar_repo";
    case "follow":
      return "follow_user";
    case "unfollow":
      return "unfollow_user";
    case "sync_lists":
      return "sync_lists";
    case "push_gist":
      return "push_gist";
  }
}

/* --------------------------- Hardening: safe failure reasons --------------------------- */

/** Patterns that must never end up in a stored reason. */
const SECRET_PATTERNS: readonly [RegExp, string][] = [
  [/authorization\s*[:=]\s*[^\s,;]+/gi, "authorization=[redacted]"],
  [/bearer\s+[A-Za-z0-9._~+/=-]+/gi, "bearer [redacted]"],
  [/\bgh[pousr]_[A-Za-z0-9]{6,}/g, "[redacted-token]"],
  [/\btoken\s*[:=]\s*[^\s,;]+/gi, "token=[redacted]"],
];

/**
 * Makes a failure reason safe to store and to show: no credentials, no control characters,
 * and short enough for a list entry.
 */
export function sanitizeOutboxError(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  const text = String(raw).replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!text) return "";
  let safe = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) safe = safe.replace(pattern, replacement);
  if (safe.length > MAX_OUTBOX_ERROR_LENGTH) {
    safe = `${safe.slice(0, MAX_OUTBOX_ERROR_LENGTH - 1).trimEnd()}\u2026`;
  }
  return safe;
}

/* --------------------------- Hardening: coalescing and capacity --------------------------- */

/** The opposite of a wish; both together mean "nothing to do". */
const OPPOSITE_OUTBOX_KIND: Partial<Record<SyncOpKind, SyncOpKind>> = {
  star_repo: "unstar_repo",
  unstar_repo: "star_repo",
  follow_user: "unfollow_user",
  unfollow_user: "follow_user",
};

const REPO_TARGET_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const LOGIN_TARGET_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** True when a target can address a real remote resource. */
export function isValidOutboxTarget(kind: SyncOpKind, target: unknown): boolean {
  if (typeof target !== "string") return false;
  const value = target.trim();
  if (!value || value.length > MAX_OUTBOX_TARGET_LENGTH) return false;
  switch (kind) {
    case "star_repo":
    case "unstar_repo": {
      if (!REPO_TARGET_RE.test(value)) return false;
      // "." and ".." match the charset but would be a path traversal.
      return !value.split("/").some((part) => part === "." || part === "..");
    }
    case "follow_user":
    case "unfollow_user":
      return LOGIN_TARGET_RE.test(value);
    case "sync_lists":
    case "push_gist":
      return value === "global";
    default:
      return false;
  }
}

let outboxIdCounter = 0;

function nextOutboxItemId(now: number): string {
  outboxIdCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `ob_${now.toString(36)}_${outboxIdCounter.toString(36)}_${rand}`;
}

/** The operation a queue entry stands for. */
export interface OutboxOp {
  kind: SyncOpKind;
  target: string;
}

/**
 * Schedules a remote mutation, keeping only the newest intent per target.
 *
 * - the same wish twice is one entry, with the newest timestamp,
 * - the opposite wish replaces the older one, so the remote state ends where the user left it,
 * - an invalid target is refused instead of being stored.
 */
export function enqueueOutboxOp(
  state: SyncQueueState,
  op: OutboxOp,
  opts: { now?: number; preserve?: ReadonlySet<string> } = {},
): SyncQueueState {
  const now = opts.now ?? Date.now();
  const unchanged = { items: state.items.map((item) => ({ ...item })), updatedAt: state.updatedAt };
  if (!op || !isSyncOpKind(op.kind)) return unchanged;
  if (!isValidOutboxTarget(op.kind, op.target)) return unchanged;
  const target = normalizeSyncTarget(op.target);
  const nowIso = new Date(now).toISOString();

  const opposite = OPPOSITE_OUTBOX_KIND[op.kind];
  const items = state.items
    .map((item) => ({ ...item }))
    // An older wish for the same target is pointless: the newest one decides.
    .filter((item) => !(opposite && item.kind === opposite && item.target === target));

  const existingIndex = items.findIndex((item) => item.kind === op.kind && item.target === target);
  if (existingIndex >= 0) {
    const revived: SyncQueueItem = {
      ...items[existingIndex],
      enqueuedAt: nowIso,
      attempts: 0,
      status: "pending",
    };
    delete revived.nextRetryAt;
    delete revived.lastError;
    items[existingIndex] = revived;
  } else {
    items.push({
      id: nextOutboxItemId(now),
      kind: op.kind,
      target,
      enqueuedAt: nowIso,
      attempts: 0,
      status: "pending",
    });
  }
  return capOutboxState({ items, updatedAt: nowIso }, opts.preserve);
}

/**
 * Keeps the queue inside its capacity limits: at most `MAX_OUTBOX_PENDING_ITEMS` waiting
 * operations and `MAX_OUTBOX_DEAD_LETTER_ITEMS` parked failures. Submitted entries reserve
 * their existing slots. The oldest unprotected entries go first.
 */
export function capOutboxState(state: SyncQueueState, preserve?: ReadonlySet<string>): SyncQueueState {
  const items = state.items ?? [];
  const keep = new Set<number>();
  const limits = { pending: MAX_OUTBOX_PENDING_ITEMS, dead_letter: MAX_OUTBOX_DEAD_LETTER_ITEMS };
  for (const [index, item] of items.entries()) {
    if (!preserve?.has(item.id)) continue;
    keep.add(index);
    limits[item.status === "dead_letter" ? "dead_letter" : "pending"]--;
  }
  for (let index = items.length - 1; index >= 0; index--) {
    const status = items[index].status === "dead_letter" ? "dead_letter" : "pending";
    if (keep.has(index) || limits[status] <= 0) continue;
    keep.add(index);
    limits[status]--;
  }
  return {
    items: items.filter((_, index) => keep.has(index)).map((item) => ({ ...item })),
    updatedAt: state.updatedAt,
  };
}

/** How many operations wait, and how many gave up. */
export function outboxCounts(state: SyncQueueState): {
  pending: number;
  deadLetter: number;
  total: number;
} {
  return getPendingSyncCount(state);
}

/** The backoff before the next attempt: exponential, at most 15 minutes. */
export function outboxBackoffDelayMs(attempt: number): number {
  return computeSyncBackoffMs(
    Math.max(0, Math.floor(attempt)),
    OUTBOX_BASE_BACKOFF_MS,
    OUTBOX_MAX_BACKOFF_MS,
  );
}

/* --------------------------- Hardening: dead letter list --------------------------- */

/** A parked failure, ready to be shown to the user. */
export interface DeadLetterSummary {
  id: string;
  kind: SyncOpKind;
  target: string;
  /** Why it gave up. Never contains a credential. */
  reason: string;
  attempts: number;
  failedAt: string;
}

/** Summarizes one parked failure without leaking anything sensitive. */
export function describeDeadLetter(item: SyncQueueItem): DeadLetterSummary {
  return {
    id: item.id,
    kind: item.kind,
    target: item.target,
    reason: sanitizeOutboxError(item.lastError) || "unknown_error",
    attempts: item.attempts,
    failedAt: item.enqueuedAt,
  };
}

/** Every parked failure, newest first. */
export function getDeadLetterItems(state: SyncQueueState): DeadLetterSummary[] {
  return state.items
    .filter((item) => item.status === "dead_letter")
    .map(describeDeadLetter)
    .reverse();
}

/** Removes every parked failure; the pending work is untouched. */
export function clearDeadLetters(state: SyncQueueState): SyncQueueState {
  return {
    items: state.items.filter((item) => item.status !== "dead_letter").map((item) => ({ ...item })),
    updatedAt: state.updatedAt,
  };
}

/** Removes one entry by id. Unknown ids are ignored. */
export function removeOutboxItem(state: SyncQueueState, id: string): SyncQueueState {
  return {
    items: state.items.filter((item) => item.id !== id).map((item) => ({ ...item })),
    updatedAt: state.updatedAt,
  };
}

/* --------------------------- Hardening: broken persisted data --------------------------- */

/** Drops the keys that would reach the prototype chain. */
function safeJsonReviver(key: string, value: unknown): unknown {
  if (key === "__proto__" || key === "constructor" || key === "prototype") return undefined;
  return value;
}

/**
 * Repairs persisted outbox data into a usable queue.
 *
 * A broken payload never throws: bad entries are dropped one by one, the rest survives, and
 * the queue stays inside its capacity limits.
 */
export function repairOutboxState(
  raw: unknown,
  opts: { now?: number; preserve?: ReadonlySet<string> } = {},
): SyncQueueState {
  const now = opts.now ?? Date.now();
  try {
    const parsed = typeof raw === "string" ? parseJsonSafely(raw) : raw;
    const normalized = normalizeSyncQueueState(parsed, {
      now,
      maxItems: opts.preserve ? Number.MAX_SAFE_INTEGER : MAX_OUTBOX_PENDING_ITEMS + MAX_OUTBOX_DEAD_LETTER_ITEMS,
    });
    const items = normalized.items
      .filter((item) => isValidOutboxTarget(item.kind, item.target))
      .map((item) => {
        const next: SyncQueueItem = { ...item };
        if (next.lastError) next.lastError = sanitizeOutboxError(next.lastError);
        if (next.attempts > MAX_OUTBOX_ATTEMPTS) next.attempts = MAX_OUTBOX_ATTEMPTS;
        return next;
      });
    return capOutboxState({ items, updatedAt: normalized.updatedAt }, opts.preserve);
  } catch {
    return createEmptySyncQueue(now);
  }
}

/**
 * Parses persisted outbox JSON without ever throwing.
 *
 * Broken JSON, a wrong type or a `__proto__` payload all end up as an empty (but usable)
 * queue instead of a crash on startup.
 */
export function parseOutboxState(
  text: string | null | undefined,
  opts: { now?: number } = {},
): SyncQueueState {
  const now = opts.now ?? Date.now();
  if (typeof text !== "string" || !text.trim()) return createEmptySyncQueue(now);
  try {
    return repairOutboxState(parseJsonSafely(text), opts);
  } catch {
    return createEmptySyncQueue(now);
  }
}

/** JSON.parse that cannot touch the prototype chain. */
function parseJsonSafely(text: string): unknown {
  return JSON.parse(text, safeJsonReviver) as unknown;
}
