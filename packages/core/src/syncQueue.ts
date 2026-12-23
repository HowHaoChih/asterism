/**
 * Offline outbox queue for Asterism's GitHub bidirectional sync.
 *
 * The queue is a pure, dependency-free data structure: every operation is a
 * pure function over an immutable `SyncQueueState`. Network access is
 * injected by the caller through `drainSyncQueue`'s executor, so the engine
 * can be unit tested entirely offline.
 *
 * Guarantees:
 * - operations are never lost while the user is offline or rate limited,
 * - opposing operations (star/unstar, follow/unfollow) coalesce instead of
 *   piling up,
 * - permanent failures are parked in a dead letter list instead of blocking
 *   the rest of the queue.
 */

/** Every remote mutation the sync engine can schedule. */
export const SYNC_OP_KINDS = [
  "star_repo",
  "unstar_repo",
  "follow_user",
  "unfollow_user",
  "sync_lists",
  "push_gist",
] as const;

export type SyncOpKind = (typeof SYNC_OP_KINDS)[number];

/** Lifecycle of a queued operation. */
export type SyncQueueItemStatus = "pending" | "dead_letter";

/** A single scheduled remote operation. */
export interface SyncQueueItem {
  id: string;
  kind: SyncOpKind;
  /** Normalized target: lowercase `owner/repo`, login, or `global`. */
  target: string;
  enqueuedAt: string;
  attempts: number;
  nextRetryAt?: string;
  lastError?: string;
  status: SyncQueueItemStatus;
}

/** Serializable snapshot of the whole outbox. */
export interface SyncQueueState {
  items: SyncQueueItem[];
  updatedAt: string;
}

/** Result reported by the injected remote executor. */
export type SyncExecutorOutcome =
  | { ok: true }
  | {
      ok: false;
      retryable: boolean;
      rateLimited?: boolean;
      retryAfterMs?: number;
      error: string;
    };

/** Outcome of a single drain pass. */
export interface DrainQueueResult {
  state: SyncQueueState;
  succeeded: SyncQueueItem[];
  deferred: SyncQueueItem[];
  deadLettered: SyncQueueItem[];
  stoppedByRateLimit: boolean;
}

/** Hard cap on stored items, protecting against unbounded growth. */
export const MAX_SYNC_QUEUE_ITEMS = 500;
/** Attempts (including the first) before an item is dead lettered. */
export const DEFAULT_MAX_SYNC_ATTEMPTS = 5;
/** Base of the exponential backoff. */
export const DEFAULT_SYNC_BASE_BACKOFF_MS = 15_000;
/** Upper bound of the exponential backoff (30 minutes). */
export const DEFAULT_SYNC_MAX_BACKOFF_MS = 1_800_000;
/** No retry is scheduled further ahead; a later stored date comes from a wrong clock or bad data. */
const MAX_SYNC_RETRY_DELAY_MS = 86_400_000;

const OPPOSITE_KIND: Partial<Record<SyncOpKind, SyncOpKind>> = {
  star_repo: "unstar_repo",
  unstar_repo: "star_repo",
  follow_user: "unfollow_user",
  unfollow_user: "follow_user",
};

let idCounter = 0;

export function isSyncOpKind(value: unknown): value is SyncOpKind {
  return typeof value === "string" && (SYNC_OP_KINDS as readonly string[]).includes(value);
}

function isValidTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function isoOrNull(value: unknown): string | undefined {
  return isValidTimestamp(value) ? value : undefined;
}

function toIso(now: number): string {
  return new Date(now).toISOString();
}

/**
 * Normalizes a queue target: trimmed, collapsed inner whitespace and lower
 * cased so `Owner/Repo` and `owner/repo` address the same remote resource.
 */
export function normalizeSyncTarget(target: string): string {
  if (typeof target !== "string") return "";
  return target.trim().replace(/\s+/g, " ").toLowerCase();
}

function nextItemId(now: number): string {
  idCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `sq_${now.toString(36)}_${idCounter.toString(36)}_${rand}`;
}

/** Backoff schedule: `min(base * 2^attempt, max)` with a zero-based attempt. */
export function computeSyncBackoffMs(
  attempt: number,
  baseBackoffMs: number = DEFAULT_SYNC_BASE_BACKOFF_MS,
  maxBackoffMs: number = DEFAULT_SYNC_MAX_BACKOFF_MS,
): number {
  const safeBase = Math.max(0, baseBackoffMs);
  const safeMax = Math.max(0, maxBackoffMs);
  const exponent = Math.max(0, Math.floor(attempt));
  // Cap the exponent so 2^exponent cannot overflow into Infinity.
  const capped = Math.min(exponent, 30);
  const raw = safeBase * 2 ** capped;
  return Math.min(raw, safeMax);
}

/** Creates an empty queue stamped with the given clock. */
export function createEmptySyncQueue(now: number = Date.now()): SyncQueueState {
  return { items: [], updatedAt: toIso(now) };
}

/**
 * Repairs arbitrary persisted data into a valid queue state.
 *
 * Unknown operation kinds and malformed records are dropped, timestamps and
 * repeated ids are repaired and the item count is capped at `maxItems` (500 by default),
 * keeping the newest entries.
 */
export function normalizeSyncQueueState(
  raw: unknown,
  opts: { now?: number; maxItems?: number } = {},
): SyncQueueState {
  const now = opts.now ?? Date.now();
  const maxItems = opts.maxItems ?? MAX_SYNC_QUEUE_ITEMS;
  const fallbackIso = toIso(now);

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { items: [], updatedAt: fallbackIso };
  }

  const source = raw as Partial<SyncQueueState> & { items?: unknown };
  const rawItems = Array.isArray(source.items) ? source.items : [];

  const items: SyncQueueItem[] = [];
  const ids = new Set<string>();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const candidate = entry as Partial<SyncQueueItem>;
    if (!isSyncOpKind(candidate.kind)) continue;
    if (typeof candidate.target !== "string") continue;
    const target = normalizeSyncTarget(candidate.target);
    if (!target) continue;
    const attempts =
      typeof candidate.attempts === "number" && Number.isFinite(candidate.attempts)
        ? Math.max(0, Math.floor(candidate.attempts))
        : 0;
    const status: SyncQueueItemStatus = candidate.status === "dead_letter" ? "dead_letter" : "pending";
    const nextRetryAt = isoOrNull(candidate.nextRetryAt);
    const id =
      typeof candidate.id === "string" && candidate.id && !ids.has(candidate.id) ? candidate.id : nextItemId(now);
    ids.add(id);
    const item: SyncQueueItem = {
      id,
      kind: candidate.kind,
      target,
      enqueuedAt: isoOrNull(candidate.enqueuedAt) ?? fallbackIso,
      attempts,
      status,
    };
    if (nextRetryAt && Date.parse(nextRetryAt) <= now + MAX_SYNC_RETRY_DELAY_MS) item.nextRetryAt = nextRetryAt;
    if (typeof candidate.lastError === "string" && candidate.lastError) item.lastError = candidate.lastError;
    items.push(item);
  }

  const capped = capQueueItems(items, maxItems);
  return {
    items: capped,
    updatedAt: isoOrNull(source.updatedAt) ?? fallbackIso,
  };
}

/** Drops the oldest entries until the queue fits into `maxItems`. */
function capQueueItems(items: SyncQueueItem[], maxItems: number): SyncQueueItem[] {
  if (!Number.isFinite(maxItems) || maxItems <= 0) return [];
  if (items.length <= maxItems) return items;
  const excess = items.length - maxItems;
  const dropped = new Set<number>();
  for (let i = 0; i < items.length && dropped.size < excess; i += 1) {
    if (items[i].status === "pending") dropped.add(i);
  }
  for (let i = 0; i < items.length && dropped.size < excess; i += 1) {
    if (!dropped.has(i)) dropped.add(i);
  }
  return items.filter((_, index) => !dropped.has(index));
}

/**
 * Schedules a remote operation.
 *
 * Coalescing rules:
 * - an opposing pending operation on the same target cancels out,
 * - an identical `(kind, target)` pair is de-duplicated and its entry is
 *   revived (attempts reset, dead letter cleared),
 * - the queue is capped at `maxItems` (500 by default).
 */
export function enqueueSyncOp(
  state: SyncQueueState,
  op: { kind: SyncOpKind; target: string },
  opts: { now?: number; maxItems?: number } = {},
): SyncQueueState {
  const now = opts.now ?? Date.now();
  const maxItems = opts.maxItems ?? MAX_SYNC_QUEUE_ITEMS;
  const nowIso = toIso(now);

  if (!isSyncOpKind(op?.kind)) return { items: state.items.slice(), updatedAt: state.updatedAt };
  const target = normalizeSyncTarget(op.target);
  if (!target) return { items: state.items.slice(), updatedAt: state.updatedAt };

  let items = state.items.map((item) => ({ ...item }));

  const opposite = OPPOSITE_KIND[op.kind];
  if (opposite) {
    items = items.filter(
      (item) => !(item.status === "pending" && item.kind === opposite && item.target === target),
    );
  }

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
    return { items: capQueueItems(items, maxItems), updatedAt: nowIso };
  }

  const item: SyncQueueItem = {
    id: nextItemId(now),
    kind: op.kind,
    target,
    enqueuedAt: nowIso,
    attempts: 0,
    status: "pending",
  };
  items.push(item);
  return { items: capQueueItems(items, maxItems), updatedAt: nowIso };
}

/** Counts pending, dead lettered and total items. */
export function getPendingSyncCount(state: SyncQueueState): {
  pending: number;
  deadLetter: number;
  total: number;
} {
  let pending = 0;
  let deadLetter = 0;
  for (const item of state.items) {
    if (item.status === "dead_letter") deadLetter += 1;
    else pending += 1;
  }
  return { pending, deadLetter, total: pending + deadLetter };
}

/** Revives every dead lettered item so it is attempted again from scratch. */
export function retryDeadLetters(state: SyncQueueState, now: number = Date.now()): SyncQueueState {
  const nowIso = toIso(now);
  const items = state.items.map((item) => {
    if (item.status !== "dead_letter") return { ...item };
    const revived: SyncQueueItem = { ...item, attempts: 0, status: "pending" };
    delete revived.nextRetryAt;
    return revived;
  });
  return { items, updatedAt: nowIso };
}

/** Removes a single item by id. Unknown ids are ignored. */
export function removeSyncQueueItem(state: SyncQueueState, id: string): SyncQueueState {
  return {
    items: state.items.filter((item) => item.id !== id).map((item) => ({ ...item })),
    updatedAt: state.updatedAt,
  };
}

/**
 * Executes every due pending item in FIFO order.
 *
 * - success removes the item from the queue,
 * - a rate limited outcome stops the pass immediately and schedules a retry,
 * - a retryable failure schedules an exponential backoff,
 * - a permanent failure (or an exhausted attempt budget) is moved to the
 *   dead letter list without blocking the remaining items.
 */
export async function drainSyncQueue(
  state: SyncQueueState,
  executor: (item: SyncQueueItem) => Promise<SyncExecutorOutcome>,
  opts: {
    now?: number;
    maxAttempts?: number;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<DrainQueueResult> {
  const now = opts.now ?? Date.now();
  const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_SYNC_ATTEMPTS;
  const baseBackoffMs = opts.baseBackoffMs ?? DEFAULT_SYNC_BASE_BACKOFF_MS;
  const maxBackoffMs = opts.maxBackoffMs ?? DEFAULT_SYNC_MAX_BACKOFF_MS;
  const nowIso = toIso(now);

  const items = state.items.map((item) => ({ ...item }));
  const succeeded: SyncQueueItem[] = [];
  const deadLettered: SyncQueueItem[] = [];
  let stoppedByRateLimit = false;

  let index = 0;
  while (index < items.length) {
    const item = items[index];
    if (item.status !== "pending") {
      index += 1;
      continue;
    }
    const dueAt = isoOrNull(item.nextRetryAt);
    if (dueAt && Date.parse(dueAt) > now) {
      index += 1;
      continue;
    }
    if (opts.signal?.aborted) break;

    let outcome: SyncExecutorOutcome;
    try {
      outcome = await executor({ ...item });
    } catch (error) {
      if (opts.signal?.aborted) {
        item.attempts += 1;
        item.lastError = "aborted";
        break;
      }
      outcome = {
        ok: false,
        retryable: true,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (outcome.ok) {
      items.splice(index, 1);
      succeeded.push({ ...item, attempts: item.attempts + 1 });
      continue;
    }

    item.attempts += 1;
    item.lastError = outcome.error;
    const backoff = computeSyncBackoffMs(item.attempts - 1, baseBackoffMs, maxBackoffMs);

    if (outcome.rateLimited) {
      const asked = outcome.retryAfterMs;
      const wait =
        typeof asked === "number" && Number.isFinite(asked) && asked >= 0
          ? Math.min(asked, MAX_SYNC_RETRY_DELAY_MS)
          : backoff;
      item.nextRetryAt = toIso(now + wait);
      stoppedByRateLimit = true;
      break;
    }

    if (outcome.retryable && item.attempts < maxAttempts) {
      item.nextRetryAt = toIso(now + backoff);
      index += 1;
      continue;
    }

    item.status = "dead_letter";
    delete item.nextRetryAt;
    deadLettered.push({ ...item });
    index += 1;
  }

  const finalState: SyncQueueState = { items, updatedAt: nowIso };
  const deferred = items.filter((item) => item.status === "pending").map((item) => ({ ...item }));

  return { state: finalState, succeeded, deferred, deadLettered, stoppedByRateLimit };
}
