import { GIST_RETRY_LIMIT, gistRetryDelay, isTransientGistFailure, type GistSyncTrigger } from "@asterism/core";
import type { GistAutoCache, GistAutoResult } from "./gistStudio";
import type { GistAutoStatus } from "./gistAutoStatus";

const FOREGROUND_COOLDOWN = 30_000;
const EDIT_DELAY = 8_000;
const BUSY_DELAY = 250;

interface Attempt {
  cache?: GistAutoCache;
  push: boolean;
  isCurrent: () => boolean;
  canPush: () => boolean;
  onCheck: () => void;
  onSync: () => void;
  /** What started this run, for the sync log. */
  trigger: GistSyncTrigger;
}

interface Options {
  online: () => boolean;
  dirty: boolean;
  initialError?: GistAutoStatus["error"];
  remember: (dirty: boolean) => void;
  sync: (attempt: Attempt) => Promise<GistAutoResult>;
  publish: (status: GistAutoStatus) => void;
  /** Failed retries carried over from before a restart. */
  attempts?: number;
  retrying?: (attempts: number, code: string) => void;
}

/** Coalesces checks and edits. The only timer belongs to the next eligible request. */
export function createGistAutoScheduler({
  online, dirty, initialError, remember, sync, publish, attempts = 0, retrying,
}: Options) {
  let cache: GistAutoCache | undefined;
  let status: GistAutoStatus = { phase: "idle" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastStarted = -Infinity;
  let editDue = dirty ? Date.now() + EDIT_DELAY : Infinity;
  let checkDue = Infinity;
  let busyUntil = 0;
  let revision = 0;
  let running = false;
  let stopped = false;
  let retryOnWake = false;
  let failures = Math.min(attempts, GIST_RETRY_LIMIT - 1);
  /** No request before this, while backing off. */
  let retryAt = 0;
  /** Set while the waiting work is older than this run: from before a restart, or from offline. */
  let resumed = dirty;
  let cause: GistSyncTrigger = "startup";

  function report(phase: GistAutoStatus["phase"], error?: GistAutoStatus["error"]) {
    status = { phase, lastCheckedAt: status.lastCheckedAt, ...(error && { error }) };
    publish(status);
  }

  function schedule() {
    clearTimeout(timer);
    if (stopped || running || status.phase === "paused_attention") return;
    if (!online()) {
      resumed ||= editDue !== Infinity;
      report("offline_pending");
      return;
    }
    if (retryOnWake) return;
    const due = Math.max(busyUntil, retryAt, Math.min(editDue, checkDue));
    if (Number.isFinite(due)) timer = setTimeout(() => void run(), Math.max(0, due - Date.now()));
  }

  async function run() {
    if (stopped || running || !online()) {
      schedule();
      return;
    }
    running = true;
    const priorCheck = checkDue;
    const attemptRevision = revision;
    const push = editDue <= Date.now();
    checkDue = Infinity;
    const trigger: GistSyncTrigger = retryAt > 0 || (push && resumed) ? "offline" : push ? "edit" : cause;
    retryAt = 0;
    let result: GistAutoResult;
    try {
      result = await sync({
        cache,
        push,
        trigger,
        isCurrent: () => !stopped,
        canPush: () => revision === attemptRevision && online(),
        onCheck: () => {
          lastStarted = Date.now();
          status = { ...status, lastCheckedAt: new Date(lastStarted).toISOString() };
          report("checking");
        },
        onSync: () => report("syncing"),
      });
    } catch {
      result = { ok: false, code: "unknown" };
    }
    running = false;
    if (stopped) return;
    if (result.ok) {
      cache = result.cache;
      failures = 0;
      if (result.consumedEdit && revision === attemptRevision) {
        editDue = Infinity;
        resumed = false;
        remember(false);
      }
      report("synced");
    } else if (result.code === "gist_sync.busy") {
      checkDue = Math.min(checkDue, priorCheck);
      busyUntil = Date.now() + BUSY_DELAY;
    } else if (result.code === "gist_sync.superseded") {
      // A reset or relink invalidated both the request and its validator.
      cache = undefined;
      retryOnWake = true;
      report("idle");
    } else if (isTransientGistFailure(result.code) && !online()) {
      // Not the fault of the request: it waits for the connection and costs no attempt.
      retryOnWake = true;
      resumed ||= push;
      report("offline_pending");
    } else if (isTransientGistFailure(result.code) && failures < GIST_RETRY_LIMIT) {
      failures += 1;
      retryAt = Date.now() + gistRetryDelay(failures);
      // The retry repeats what failed: a check, or the upload that is still due.
      checkDue = Math.min(checkDue, Date.now());
      retrying?.(failures, result.code);
      report("offline_pending");
    } else {
      cache = undefined;
      retrying?.(failures, result.code);
      report("paused_attention", result.code);
    }
    schedule();
  }

  /** `force` is a reconnect, a start or a button; without it this is a return to the app. */
  function wake(force = false, trigger: GistSyncTrigger = "foreground") {
    // Exhausted retries of a temporary failure get a new chance. A refusal does not.
    const exhausted = status.phase === "paused_attention" && isTransientGistFailure(status.error);
    if (stopped || (status.phase === "paused_attention" && !exhausted)) return;
    if (force || Date.now() - lastStarted >= FOREGROUND_COOLDOWN) {
      if (exhausted) {
        failures = 0;
        report("idle");
      } else if (force && trigger === "offline") {
        failures = 0;
      }
      cause = trigger;
      checkDue = Math.min(checkDue, Date.now());
      retryOnWake = false;
      retryAt = 0;
      schedule();
    }
  }

  if (initialError) report("paused_attention", initialError);
  return {
    wake,
    edit() {
      if (stopped) return;
      revision += 1;
      editDue = Date.now() + EDIT_DELAY;
      remember(true);
      schedule();
    },
    offline: schedule,
    retry() {
      if (stopped || running) return;
      cache = undefined;
      failures = 0;
      report("idle");
      wake(true, "manual");
    },
    stop() {
      stopped = true;
      cache = undefined;
      clearTimeout(timer);
    },
  };
}
