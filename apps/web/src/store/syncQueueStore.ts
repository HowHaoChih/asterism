/**
 * Offline outbox helpers for the persisted state.
 *
 * The queue lives inside `AsterismState.syncQueue`, so it is saved with everything else and
 * survives a reload. Only the operations themselves are stored: no token, no payload.
 */

import {
  createEmptySyncQueue,
  enqueueSyncOp,
  getPendingSyncCount,
  retryDeadLetters,
  type AsterismState,
  type SyncOpKind,
  type SyncQueueState,
} from "@asterism/core";

/** The queue of the state, or an empty one when nothing was queued yet. */
export function currentSyncQueue(state: AsterismState): SyncQueueState {
  return state.syncQueue ?? createEmptySyncQueue();
}

/** Writes a queue back into the state. */
export function applySyncQueue(state: AsterismState, queue: SyncQueueState): AsterismState {
  return { ...state, syncQueue: queue };
}

/**
 * Schedules one remote mutation.
 *
 * The queue coalesces on its own: a star that is undone before it is delivered cancels out,
 * and the same operation twice is stored once.
 */
export function enqueueSyncOpInState(
  state: AsterismState,
  kind: SyncOpKind,
  target: string,
): AsterismState {
  const queue = currentSyncQueue(state);
  const next = enqueueSyncOp(queue, { kind, target });
  if (next === queue) return state;
  return applySyncQueue(state, next);
}

/** How many operations are waiting, and how many gave up. */
export function pendingSyncCounts(state: AsterismState): {
  pending: number;
  deadLetter: number;
  total: number;
} {
  return getPendingSyncCount(currentSyncQueue(state));
}

/** Moves every dead lettered operation back into the pending list. */
export function reviveDeadLetters(state: AsterismState): AsterismState {
  return applySyncQueue(state, retryDeadLetters(currentSyncQueue(state)));
}
