import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAX_SYNC_ATTEMPTS,
  DEFAULT_SYNC_BASE_BACKOFF_MS,
  DEFAULT_SYNC_MAX_BACKOFF_MS,
  MAX_SYNC_QUEUE_ITEMS,
  computeSyncBackoffMs,
  createEmptySyncQueue,
  drainSyncQueue,
  enqueueSyncOp,
  getPendingSyncCount,
  normalizeSyncQueueState,
  normalizeSyncTarget,
  removeSyncQueueItem,
  retryDeadLetters,
  type SyncExecutorOutcome,
  type SyncQueueItem,
  type SyncQueueState,
} from "../src/syncQueue.ts";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");

function enqueue(
  state: SyncQueueState,
  kind: SyncQueueItem["kind"],
  target: string,
  now: number = NOW,
): SyncQueueState {
  return enqueueSyncOp(state, { kind, target }, { now });
}

function item(overrides: Partial<SyncQueueItem> = {}): SyncQueueItem {
  return {
    id: "sq_test",
    kind: "star_repo",
    target: "owner/repo",
    enqueuedAt: new Date(NOW).toISOString(),
    attempts: 0,
    status: "pending",
    ...overrides,
  };
}

describe("createEmptySyncQueue", () => {
  it("returns an empty item list", () => {
    expect(createEmptySyncQueue(NOW).items).toEqual([]);
  });

  it("stamps updatedAt from the injected clock", () => {
    expect(createEmptySyncQueue(NOW).updatedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("defaults to the current time when no clock is given", () => {
    const before = Date.now();
    const state = createEmptySyncQueue();
    const stamp = Date.parse(state.updatedAt);
    expect(stamp).toBeGreaterThanOrEqual(before - 1000);
    expect(stamp).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("normalizeSyncTarget", () => {
  it("lower cases repo full names", () => {
    expect(normalizeSyncTarget("Owner/Repo")).toBe("owner/repo");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeSyncTarget("  owner/repo  ")).toBe("owner/repo");
  });

  it("collapses inner whitespace", () => {
    expect(normalizeSyncTarget("Some  User")).toBe("some user");
  });

  it("returns an empty string for non string input", () => {
    expect(normalizeSyncTarget(undefined as unknown as string)).toBe("");
  });
});

describe("enqueueSyncOp", () => {
  it("adds a pending item", () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    expect(state.items).toHaveLength(1);
    expect(state.items[0].status).toBe("pending");
  });

  it("starts attempts at zero", () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    expect(state.items[0].attempts).toBe(0);
  });

  it("normalizes the target", () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "Owner/Repo");
    expect(state.items[0].target).toBe("owner/repo");
  });

  it("records the enqueue timestamp", () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    expect(state.items[0].enqueuedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("updates updatedAt", () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    expect(state.updatedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("gives every item a unique id", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    expect(state.items[0].id).not.toBe(state.items[1].id);
  });

  it("does not mutate the input state", () => {
    const base = createEmptySyncQueue(NOW);
    enqueue(base, "star_repo", "owner/repo");
    expect(base.items).toHaveLength(0);
  });

  it("ignores an unknown operation kind", () => {
    const state = enqueueSyncOp(
      createEmptySyncQueue(NOW),
      { kind: "delete_repo" as never, target: "owner/repo" },
      { now: NOW },
    );
    expect(state.items).toHaveLength(0);
  });

  it("ignores an empty target", () => {
    const state = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "  " }, { now: NOW });
    expect(state.items).toHaveLength(0);
  });

  it("keeps unrelated targets apart", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    expect(state.items).toHaveLength(2);
  });

  it("keeps different kinds on the same target apart", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = enqueue(state, "push_gist", "owner/repo");
    expect(state.items).toHaveLength(2);
  });
});

describe("enqueueSyncOp coalescing", () => {
  it("cancels a pending star with a later unstar", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = enqueue(state, "unstar_repo", "owner/repo");
    expect(state.items.map((i) => i.kind)).toEqual(["unstar_repo"]);
  });

  it("cancels a pending unstar with a later star", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "unstar_repo", "owner/repo");
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items.map((i) => i.kind)).toEqual(["star_repo"]);
  });

  it("cancels a pending follow with a later unfollow", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "follow_user", "octocat");
    state = enqueue(state, "unfollow_user", "octocat");
    expect(state.items.map((i) => i.kind)).toEqual(["unfollow_user"]);
  });

  it("cancels a pending unfollow with a later follow", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "unfollow_user", "octocat");
    state = enqueue(state, "follow_user", "octocat");
    expect(state.items.map((i) => i.kind)).toEqual(["follow_user"]);
  });

  it("does not cancel across different targets", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "unstar_repo", "a/two");
    expect(state.items).toHaveLength(2);
  });

  it("does not cancel a follow against a repo operation", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = enqueue(state, "unfollow_user", "owner/repo");
    expect(state.items).toHaveLength(2);
  });

  it("keeps a dead lettered opposite item and appends the new one", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = { ...state, items: [{ ...state.items[0], status: "dead_letter" }] };
    state = enqueue(state, "unstar_repo", "owner/repo");
    expect(state.items).toHaveLength(2);
    expect(state.items[0].status).toBe("dead_letter");
  });

  it("de-duplicates a repeated star_repo", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items).toHaveLength(1);
  });

  it("de-duplicates a repeated sync_lists", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "sync_lists", "global");
    state = enqueue(state, "sync_lists", "global");
    expect(state.items).toHaveLength(1);
  });

  it("de-duplicates a repeated push_gist", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "push_gist", "gist-1");
    state = enqueue(state, "push_gist", "gist-1");
    expect(state.items).toHaveLength(1);
  });

  it("refreshes the enqueue timestamp on de-duplication", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = enqueue(state, "star_repo", "owner/repo", NOW + 5_000);
    expect(state.items[0].enqueuedAt).toBe(new Date(NOW + 5_000).toISOString());
  });

  it("revives a dead lettered duplicate", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = { ...state, items: [{ ...state.items[0], status: "dead_letter" }] };
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items[0].status).toBe("pending");
  });

  it("resets attempts on a revived duplicate", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = { ...state, items: [{ ...state.items[0], attempts: 4, status: "dead_letter" }] };
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items[0].attempts).toBe(0);
  });

  it("clears a stale nextRetryAt on a revived duplicate", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    state = {
      ...state,
      items: [{ ...state.items[0], status: "dead_letter", nextRetryAt: new Date(NOW + 1000).toISOString() }],
    };
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items[0].nextRetryAt).toBeUndefined();
  });

  it("keeps the original id when de-duplicating", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "owner/repo");
    const originalId = state.items[0].id;
    state = enqueue(state, "star_repo", "owner/repo");
    expect(state.items[0].id).toBe(originalId);
  });

  it("caps the queue at maxItems by dropping the oldest entry", () => {
    let state = createEmptySyncQueue(NOW);
    state = enqueueSyncOp(state, { kind: "star_repo", target: "a/one" }, { now: NOW, maxItems: 2 });
    state = enqueueSyncOp(state, { kind: "star_repo", target: "a/two" }, { now: NOW, maxItems: 2 });
    state = enqueueSyncOp(state, { kind: "star_repo", target: "a/three" }, { now: NOW, maxItems: 2 });
    expect(state.items).toHaveLength(2);
    expect(state.items.map((i) => i.target)).toEqual(["a/two", "a/three"]);
  });
});

describe("getPendingSyncCount", () => {
  it("counts pending items", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    expect(getPendingSyncCount(state).pending).toBe(2);
  });

  it("counts dead lettered items separately", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], status: "dead_letter" }] };
    expect(getPendingSyncCount(state).deadLetter).toBe(1);
    expect(getPendingSyncCount(state).pending).toBe(0);
  });

  it("reports the total", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    expect(getPendingSyncCount(state).total).toBe(2);
  });

  it("returns zeroes for an empty queue", () => {
    expect(getPendingSyncCount(createEmptySyncQueue(NOW))).toEqual({ pending: 0, deadLetter: 0, total: 0 });
  });
});

describe("retryDeadLetters", () => {
  it("revives dead lettered items", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], status: "dead_letter" }] };
    expect(retryDeadLetters(state, NOW).items[0].status).toBe("pending");
  });

  it("resets attempts", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: 5, status: "dead_letter" }] };
    expect(retryDeadLetters(state, NOW).items[0].attempts).toBe(0);
  });

  it("clears nextRetryAt", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = {
      ...state,
      items: [{ ...state.items[0], status: "dead_letter", nextRetryAt: new Date(NOW).toISOString() }],
    };
    expect(retryDeadLetters(state, NOW).items[0].nextRetryAt).toBeUndefined();
  });

  it("leaves pending items untouched", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: 2 }] };
    expect(retryDeadLetters(state, NOW).items[0].attempts).toBe(2);
  });

  it("updates updatedAt", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    expect(retryDeadLetters(state, NOW + 1000).updatedAt).toBe(new Date(NOW + 1000).toISOString());
  });
});

describe("removeSyncQueueItem", () => {
  it("removes the matching item", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const id = state.items[0].id;
    expect(removeSyncQueueItem(state, id).items).toHaveLength(0);
  });

  it("ignores an unknown id", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    expect(removeSyncQueueItem(state, "nope").items).toHaveLength(1);
  });

  it("removes only the targeted item", () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const id = state.items[0].id;
    const next = removeSyncQueueItem(state, id);
    expect(next.items).toHaveLength(1);
    expect(next.items[0].target).toBe("a/two");
  });
});

describe("computeSyncBackoffMs", () => {
  it("returns the base delay for the first attempt", () => {
    expect(computeSyncBackoffMs(0)).toBe(DEFAULT_SYNC_BASE_BACKOFF_MS);
  });

  it("doubles the delay for every further attempt", () => {
    expect(computeSyncBackoffMs(1)).toBe(DEFAULT_SYNC_BASE_BACKOFF_MS * 2);
    expect(computeSyncBackoffMs(2)).toBe(DEFAULT_SYNC_BASE_BACKOFF_MS * 4);
  });

  it("caps the delay at maxBackoffMs", () => {
    expect(computeSyncBackoffMs(40)).toBe(DEFAULT_SYNC_MAX_BACKOFF_MS);
  });

  it("honours a custom base", () => {
    expect(computeSyncBackoffMs(1, 1000, 60_000)).toBe(2000);
  });

  it("never exceeds a small custom ceiling", () => {
    expect(computeSyncBackoffMs(5, 1000, 4000)).toBe(4000);
  });
});

describe("drainSyncQueue", () => {
  it("executes pending items in FIFO order", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const seen: string[] = [];
    await drainSyncQueue(state, async (i) => {
      seen.push(i.target);
      return { ok: true };
    }, { now: NOW });
    expect(seen).toEqual(["a/one", "a/two"]);
  });

  it("removes successful items from the queue", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(state, async () => ({ ok: true }), { now: NOW });
    expect(result.state.items).toHaveLength(0);
  });

  it("reports succeeded items", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(state, async () => ({ ok: true }), { now: NOW });
    expect(result.succeeded).toHaveLength(1);
    expect(result.succeeded[0].target).toBe("a/one");
  });

  it("does not report stoppedByRateLimit on success", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(state, async () => ({ ok: true }), { now: NOW });
    expect(result.stoppedByRateLimit).toBe(false);
  });

  it("skips items whose nextRetryAt is in the future", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], nextRetryAt: new Date(NOW + 60_000).toISOString() }] };
    const executor = vi.fn(async () => ({ ok: true }) as SyncExecutorOutcome);
    const result = await drainSyncQueue(state, executor, { now: NOW });
    expect(executor).not.toHaveBeenCalled();
    expect(result.deferred).toHaveLength(1);
  });

  it("runs items whose nextRetryAt is due", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], nextRetryAt: new Date(NOW - 1).toISOString() }] };
    const result = await drainSyncQueue(state, async () => ({ ok: true }), { now: NOW });
    expect(result.succeeded).toHaveLength(1);
  });

  it("stops immediately on a rate limited outcome", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const seen: string[] = [];
    const result = await drainSyncQueue(
      state,
      async (i) => {
        seen.push(i.target);
        return { ok: false, retryable: true, rateLimited: true, error: "rate limited" };
      },
      { now: NOW },
    );
    expect(seen).toEqual(["a/one"]);
    expect(result.stoppedByRateLimit).toBe(true);
  });

  it("keeps the rate limited item in the queue", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, rateLimited: true, error: "rate limited" }),
      { now: NOW },
    );
    expect(result.state.items).toHaveLength(1);
    expect(result.state.items[0].status).toBe("pending");
  });

  it("schedules the retry using retryAfterMs", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, rateLimited: true, retryAfterMs: 42_000, error: "slow down" }),
      { now: NOW },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + 42_000).toISOString());
  });

  it("falls back to the backoff schedule when retryAfterMs is missing", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, rateLimited: true, error: "slow down" }),
      { now: NOW },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + DEFAULT_SYNC_BASE_BACKOFF_MS).toISOString());
  });

  it("keeps the remaining items when the pass stops on a rate limit", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, rateLimited: true, error: "rate limited" }),
      { now: NOW },
    );
    expect(result.state.items).toHaveLength(2);
  });

  it("schedules an exponential backoff for a retryable failure", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + DEFAULT_SYNC_BASE_BACKOFF_MS).toISOString());
  });

  it("increments the attempt counter on failure", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.state.items[0].attempts).toBe(1);
  });

  it("records the last error", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.state.items[0].lastError).toBe("network");
  });

  it("doubles the backoff on the second attempt", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: 1 }] };
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + DEFAULT_SYNC_BASE_BACKOFF_MS * 2).toISOString());
  });

  it("honours a custom base backoff", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW, baseBackoffMs: 1000 },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + 1000).toISOString());
  });

  it("caps the backoff at maxBackoffMs", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: 9 }] };
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW, baseBackoffMs: 1000, maxBackoffMs: 5000, maxAttempts: 20 },
    );
    expect(result.state.items[0].nextRetryAt).toBe(new Date(NOW + 5000).toISOString());
  });

  it("dead letters a non retryable error", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: false, error: "missing_scope" }),
      { now: NOW },
    );
    expect(result.state.items[0].status).toBe("dead_letter");
  });

  it("reports dead lettered items", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: false, error: "unauthorized" }),
      { now: NOW },
    );
    expect(result.deadLettered).toHaveLength(1);
    expect(result.deadLettered[0].lastError).toBe("unauthorized");
  });

  it("does not let a dead lettered item block the following items", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const seen: string[] = [];
    const result = await drainSyncQueue(
      state,
      async (i) => {
        seen.push(i.target);
        return { ok: false, retryable: false, error: "not_found" };
      },
      { now: NOW },
    );
    expect(seen).toEqual(["a/one", "a/two"]);
    expect(result.deadLettered).toHaveLength(2);
  });

  it("clears nextRetryAt when dead lettering", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], nextRetryAt: new Date(NOW).toISOString() }] };
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: false, error: "not_found" }),
      { now: NOW },
    );
    expect(result.state.items[0].nextRetryAt).toBeUndefined();
  });

  it("dead letters an item once the attempt budget is exhausted", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: DEFAULT_MAX_SYNC_ATTEMPTS - 1 }] };
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.state.items[0].status).toBe("dead_letter");
  });

  it("honours a custom maxAttempts", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], attempts: 1 }] };
    const result = await drainSyncQueue(
      state,
      async () => ({ ok: false, retryable: true, error: "network" }),
      { now: NOW, maxAttempts: 2 },
    );
    expect(result.state.items[0].status).toBe("dead_letter");
  });

  it("skips items that are already dead lettered", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = { ...state, items: [{ ...state.items[0], status: "dead_letter" }] };
    const executor = vi.fn(async () => ({ ok: true }) as SyncExecutorOutcome);
    const result = await drainSyncQueue(state, executor, { now: NOW });
    expect(executor).not.toHaveBeenCalled();
    expect(result.deferred).toHaveLength(0);
  });

  it("treats a thrown executor error as retryable", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(
      state,
      async () => {
        throw new Error("boom");
      },
      { now: NOW },
    );
    expect(result.state.items[0].status).toBe("pending");
    expect(result.state.items[0].lastError).toBe("boom");
  });

  it("does not execute anything when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const executor = vi.fn(async () => ({ ok: true }) as SyncExecutorOutcome);
    const result = await drainSyncQueue(state, executor, { now: NOW, signal: controller.signal });
    expect(executor).not.toHaveBeenCalled();
    expect(result.state.items).toHaveLength(1);
  });

  it("preserves the remaining queue when aborted mid-flight", async () => {
    const controller = new AbortController();
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const result = await drainSyncQueue(
      state,
      async () => {
        controller.abort();
        throw new Error("aborted");
      },
      { now: NOW, signal: controller.signal },
    );
    expect(result.state.items).toHaveLength(2);
  });

  it("reports deferred items that were not executed", async () => {
    let state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    state = enqueue(state, "star_repo", "a/two");
    const result = await drainSyncQueue(
      state,
      async (i) => (i.target === "a/one" ? { ok: true } : { ok: false, retryable: true, error: "network" }),
      { now: NOW },
    );
    expect(result.deferred).toHaveLength(1);
    expect(result.deferred[0].target).toBe("a/two");
  });

  it("updates updatedAt of the returned state", async () => {
    const state = enqueue(createEmptySyncQueue(NOW), "star_repo", "a/one");
    const result = await drainSyncQueue(state, async () => ({ ok: true }), { now: NOW + 1000 });
    expect(result.state.updatedAt).toBe(new Date(NOW + 1000).toISOString());
  });
});

describe("normalizeSyncQueueState", () => {
  it("returns an empty queue for a non object input", () => {
    expect(normalizeSyncQueueState(null, { now: NOW }).items).toEqual([]);
  });

  it("returns an empty queue for an array input", () => {
    expect(normalizeSyncQueueState([], { now: NOW }).items).toEqual([]);
  });

  it("keeps well formed items", () => {
    const state = normalizeSyncQueueState({ items: [item()], updatedAt: "2026-06-01T00:00:00.000Z" }, { now: NOW });
    expect(state.items).toHaveLength(1);
    expect(state.items[0].target).toBe("owner/repo");
  });

  it("drops items with an unknown kind", () => {
    const state = normalizeSyncQueueState({ items: [item({ kind: "explode_repo" as never })] }, { now: NOW });
    expect(state.items).toHaveLength(0);
  });

  it("drops items without a target", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), target: 42 }] }, { now: NOW });
    expect(state.items).toHaveLength(0);
  });

  it("drops items with a blank target", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), target: "   " }] }, { now: NOW });
    expect(state.items).toHaveLength(0);
  });

  it("drops non object entries", () => {
    const state = normalizeSyncQueueState({ items: [null, 5, "x"] }, { now: NOW });
    expect(state.items).toHaveLength(0);
  });

  it("normalizes the target of kept items", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), target: "Owner/Repo" }] }, { now: NOW });
    expect(state.items[0].target).toBe("owner/repo");
  });

  it("defaults an invalid status to pending", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), status: "weird" as never }] }, { now: NOW });
    expect(state.items[0].status).toBe("pending");
  });

  it("repairs an invalid enqueuedAt", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), enqueuedAt: "nope" }] }, { now: NOW });
    expect(state.items[0].enqueuedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("repairs an invalid nextRetryAt", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), nextRetryAt: "nope" }] }, { now: NOW });
    expect(state.items[0].nextRetryAt).toBeUndefined();
  });

  it("repairs a negative attempt counter", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), attempts: -3 }] }, { now: NOW });
    expect(state.items[0].attempts).toBe(0);
  });

  it("repairs a non numeric attempt counter", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), attempts: "x" as never }] }, { now: NOW });
    expect(state.items[0].attempts).toBe(0);
  });

  it("repairs an invalid updatedAt", () => {
    const state = normalizeSyncQueueState({ items: [], updatedAt: "nope" }, { now: NOW });
    expect(state.updatedAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("keeps a valid updatedAt", () => {
    const state = normalizeSyncQueueState(
      { items: [], updatedAt: "2026-05-01T00:00:00.000Z" },
      { now: NOW },
    );
    expect(state.updatedAt).toBe("2026-05-01T00:00:00.000Z");
  });

  it("caps the queue at 500 items", () => {
    const items = Array.from({ length: 600 }, (_, i) => item({ id: `sq_${i}`, target: `owner/repo-${i}` }));
    const state = normalizeSyncQueueState({ items }, { now: NOW });
    expect(state.items).toHaveLength(MAX_SYNC_QUEUE_ITEMS);
  });

  it("keeps the newest entries when capping", () => {
    const items = Array.from({ length: 600 }, (_, i) => item({ id: `sq_${i}`, target: `owner/repo-${i}` }));
    const state = normalizeSyncQueueState({ items }, { now: NOW });
    expect(state.items[0].target).toBe("owner/repo-100");
  });

  it("honours a custom cap", () => {
    const items = Array.from({ length: 10 }, (_, i) => item({ id: `sq_${i}`, target: `owner/repo-${i}` }));
    const state = normalizeSyncQueueState({ items }, { now: NOW, maxItems: 3 });
    expect(state.items).toHaveLength(3);
  });

  it("generates an id when it is missing", () => {
    const state = normalizeSyncQueueState({ items: [{ ...item(), id: undefined as never }] }, { now: NOW });
    expect(state.items[0].id).toBeTruthy();
  });
});
