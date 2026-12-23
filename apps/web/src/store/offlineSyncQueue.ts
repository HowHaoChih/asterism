/**
 * Offline outbox runtime for the web layer.
 *
 * The queue itself lives in @asterism/core and is a pure data structure; this module only
 * connects it to the real GitHub endpoints. Every remote mutation that fails for a transient
 * reason (offline, timeout, rate limit) is scheduled here and retried later, so a dropped
 * connection never loses a keep, a follow or a list change.
 */

import {
  drainSyncQueue,
  type DrainQueueResult,
  type HttpPort,
  type SyncExecutorOutcome,
  type SyncOpKind,
  type SyncQueueItem,
  type SyncQueueState,
} from "@asterism/core";
import {
  followUserOnGithub,
  unfollowUserOnGithub,
} from "./githubFollowSync";
import {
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

/** The remote action a queued operation stands for. */
export interface SyncQueueExecutorDeps extends StarCredentials {
  http: HttpPort;
  /** Read before each follow; false refuses it, because the user switched the sync off. */
  canSyncFollows?: () => boolean;
  /** Pulls and pushes the native Star Lists; resolves true when it succeeded. */
  runListsSync?: () => Promise<{ ok: boolean; rateLimited?: boolean; error?: string }>;
  /** Pushes the private gist; resolves true when it succeeded. */
  runGistPush?: () => Promise<{ ok: boolean; rateLimited?: boolean; error?: string }>;
}

function toOutcome(
  ok: boolean,
  code: string | undefined,
  rateLimited = false,
): SyncExecutorOutcome {
  if (ok) return { ok: true };
  return {
    ok: false,
    retryable: isTransientSyncFailure("star", code),
    ...(rateLimited ? { rateLimited: true } : {}),
    error: code ?? "unknown_error",
  };
}

/**
 * Turns one queued item into the request that would have been sent.
 *
 * A permanent refusal (missing scope, invalid login) is reported as not retryable, so the
 * item is parked in the dead letter list instead of blocking the rest of the queue.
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
  switch (item.kind) {
    case "star_repo": {
      const res = await starRepoOnGithub(deps.http, item.target, creds);
      return toOutcome(res.code === "ok", res.code);
    }
    case "unstar_repo": {
      const res = await unstarRepoOnGithub(deps.http, item.target, creds);
      return toOutcome(res.code === "ok", res.code);
    }
    case "follow_user": {
      const res = await followUserOnGithub(deps.http, item.target, creds);
      return toOutcome(res.ok, res.code);
    }
    case "unfollow_user": {
      const res = await unfollowUserOnGithub(deps.http, item.target, creds);
      return toOutcome(res.ok, res.code);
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
    case "push_gist": {
      if (!deps.runGistPush) return { ok: false, retryable: false, error: "gist_unsupported" };
      const res = await deps.runGistPush();
      if (res.ok) return { ok: true };
      return {
        ok: false,
        retryable: isTransientSyncFailure("gist", res.error),
        ...(res.rateLimited ? { rateLimited: true } : {}),
        error: res.error ?? "unknown_error",
      };
    }
    default:
      return { ok: false, retryable: false, error: "unknown_kind" };
  }
}

/** Runs every due pending item and reports what happened. */
export function runSyncQueueDrain(
  state: SyncQueueState,
  deps: SyncQueueExecutorDeps,
): Promise<DrainQueueResult> {
  return drainSyncQueue(state, (item) => executeSyncQueueItem(item, deps));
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
