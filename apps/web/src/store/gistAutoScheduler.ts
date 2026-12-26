import type { GistAutoCache, GistAutoResult } from "./gistStudio";
import type { GistAutoStatus } from "./gistAutoStatus";

const FOREGROUND_COOLDOWN = 30_000;
const EDIT_DELAY = 8_000;
const BUSY_DELAY = 250;
const FAILURE_LIMIT = 3;

interface Attempt {
  cache?: GistAutoCache;
  push: boolean;
  isCurrent: () => boolean;
  canPush: () => boolean;
  onCheck: () => void;
  onSync: () => void;
}

interface Options {
  online: () => boolean;
  dirty: boolean;
  initialError?: GistAutoStatus["error"];
  remember: (dirty: boolean) => void;
  sync: (attempt: Attempt) => Promise<GistAutoResult>;
  publish: (status: GistAutoStatus) => void;
}

/** Coalesces checks and edits. The only timer belongs to the next eligible request. */
export function createGistAutoScheduler({ online, dirty, initialError, remember, sync, publish }: Options) {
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
  let failures = 0;

  function report(phase: GistAutoStatus["phase"], error?: GistAutoStatus["error"]) {
    status = { phase, lastCheckedAt: status.lastCheckedAt, ...(error && { error }) };
    publish(status);
  }

  function schedule() {
    clearTimeout(timer);
    if (stopped || running || status.phase === "paused_attention") return;
    if (!online()) {
      report("offline_pending");
      return;
    }
    if (retryOnWake) return;
    const due = Math.max(busyUntil, Math.min(editDue, checkDue));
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
    let result: GistAutoResult;
    try {
      result = await sync({
        cache,
        push,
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
    } else if (result.code === "gist_sync.network_error" && (!online() || ++failures < FAILURE_LIMIT)) {
      retryOnWake = true;
      report("offline_pending");
    } else {
      cache = undefined;
      report("paused_attention", result.code);
    }
    schedule();
  }

  function wake(force = false) {
    if (stopped || status.phase === "paused_attention") return;
    if (force || Date.now() - lastStarted >= FOREGROUND_COOLDOWN) {
      checkDue = Math.min(checkDue, Date.now());
      retryOnWake = false;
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
      wake(true);
    },
    stop() {
      stopped = true;
      cache = undefined;
      clearTimeout(timer);
    },
  };
}
