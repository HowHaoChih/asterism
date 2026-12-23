/**
 * Red team suite for the offline outbox hardening.
 *
 * The queue has to survive a long offline spell without losing a wish, without sending
 * pointless writes, without one dead item blocking the rest and without a broken stored
 * payload taking the app down.
 */
import { describe, expect, it } from "vitest";
import {
  createEmptySyncQueue,
  enqueueSyncOp,
  type HttpPort,
  type HttpRequest,
  type HttpResponse,
  type SyncOpKind,
  type SyncQueueItem,
  type SyncQueueState,
} from "@asterism/core";
import {
  capOutboxState,
  clearDeadLetters,
  describeDeadLetter,
  enqueueOutboxOp,
  executeSyncQueueItem,
  getDeadLetterItems,
  isPermanentSyncFailure,
  isTransientSyncFailure,
  isValidOutboxTarget,
  MAX_OUTBOX_ATTEMPTS,
  MAX_OUTBOX_DEAD_LETTER_ITEMS,
  MAX_OUTBOX_PENDING_ITEMS,
  OUTBOX_MAX_BACKOFF_MS,
  outboxBackoffDelayMs,
  outboxCounts,
  parseOutboxState,
  removeOutboxItem,
  repairOutboxState,
  runSyncQueueDrain,
  sanitizeOutboxError,
  syncOpKindFor,
} from "../src/store/offlineSyncQueue";

const NOW = Date.parse("2026-12-24T00:00:00.000Z");

/** A port that answers every request with one status. */
function stubHttp(status: number, body = ""): HttpPort {
  return {
    request: async (): Promise<HttpResponse> => ({ status, headers: {}, text: body }),
  };
}

/** A port that answers per URL, so one item can fail while the next succeeds. */
function routedHttp(routes: Record<string, number>, log?: HttpRequest[]): HttpPort {
  return {
    request: async (req: HttpRequest): Promise<HttpResponse> => {
      log?.push(req);
      const key = Object.keys(routes).find((route) => req.url.includes(route));
      const status = key ? routes[key] : 204;
      return { status, headers: {}, text: "" };
    },
  };
}

function pendingItem(over: Partial<SyncQueueItem> = {}): SyncQueueItem {
  return {
    id: "sq_test",
    kind: "star_repo",
    target: "owner/repo",
    enqueuedAt: new Date(NOW).toISOString(),
    attempts: 0,
    status: "pending",
    ...over,
  };
}

function stateWith(items: SyncQueueItem[]): SyncQueueState {
  return { items, updatedAt: new Date(NOW).toISOString() };
}

/* ------------------------------- Coalescing ------------------------------- */

describe("opposing wishes collapse into the newest intent", () => {
  it("keeps one entry when the same wish is scheduled twice", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "star_repo", target: "owner/repo" }, { now: NOW + 1000 });
    expect(second.items).toHaveLength(1);
  });

  it("keeps the newest timestamp when the same wish is scheduled twice", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "star_repo", target: "owner/repo" }, { now: NOW + 1000 });
    expect(second.items[0].enqueuedAt).toBe(new Date(NOW + 1000).toISOString());
  });

  it("drops the star when the user undoes it before the write went out", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "unstar_repo", target: "owner/repo" }, { now: NOW + 1000 });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].kind).toBe("unstar_repo");
  });

  it("drops the unstar when the user keeps the repo again", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "unstar_repo", target: "owner/repo" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "star_repo", target: "owner/repo" }, { now: NOW + 1000 });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].kind).toBe("star_repo");
  });

  it("drops the follow when the user unfollows before the write went out", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "antfu" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "unfollow_user", target: "antfu" }, { now: NOW + 1000 });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].kind).toBe("unfollow_user");
  });

  it("drops the unfollow when the user follows again", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "unfollow_user", target: "antfu" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "follow_user", target: "antfu" }, { now: NOW + 1000 });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].kind).toBe("follow_user");
  });

  it("ends where a star, undo, star, undo burst ended", () => {
    let queue = createEmptySyncQueue(NOW);
    for (const kind of ["star_repo", "unstar_repo", "star_repo", "unstar_repo"] as SyncOpKind[]) {
      queue = enqueueOutboxOp(queue, { kind, target: "owner/repo" }, { now: NOW });
    }
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0].kind).toBe("unstar_repo");
  });

  it("removes a parked opposite wish when a newer one arrives", () => {
    const parked = stateWith([
      pendingItem({ id: "a", kind: "star_repo", target: "owner/repo", status: "dead_letter", attempts: 5 }),
    ]);
    const next = enqueueOutboxOp(parked, { kind: "unstar_repo", target: "owner/repo" }, { now: NOW });
    expect(next.items).toHaveLength(1);
    expect(next.items[0].kind).toBe("unstar_repo");
  });

  it("keeps different targets apart", () => {
    let queue = createEmptySyncQueue(NOW);
    queue = enqueueOutboxOp(queue, { kind: "star_repo", target: "owner/one" }, { now: NOW });
    queue = enqueueOutboxOp(queue, { kind: "star_repo", target: "owner/two" }, { now: NOW });
    expect(queue.items).toHaveLength(2);
  });

  it("keeps a repo and a login apart even when they share a name", () => {
    let queue = createEmptySyncQueue(NOW);
    queue = enqueueOutboxOp(queue, { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    queue = enqueueOutboxOp(queue, { kind: "follow_user", target: "owner" }, { now: NOW });
    expect(queue.items).toHaveLength(2);
  });

  it("treats another casing and padding as the same target", () => {
    const first = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "Owner/Repo" }, { now: NOW });
    const second = enqueueOutboxOp(first, { kind: "star_repo", target: " owner/repo " }, { now: NOW });
    expect(second.items).toHaveLength(1);
    expect(second.items[0].target).toBe("owner/repo");
  });

  it("revives a parked wish when the user wants it again", () => {
    const parked = stateWith([
      pendingItem({ id: "a", attempts: 5, status: "dead_letter", lastError: "missing_scope" }),
    ]);
    const next = enqueueOutboxOp(parked, { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    expect(next.items[0].status).toBe("pending");
    expect(next.items[0].attempts).toBe(0);
    expect(next.items[0].lastError).toBeUndefined();
  });

  it("refuses a target that cannot address a repo", () => {
    const queue = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "not-a-repo" }, { now: NOW });
    expect(queue.items).toHaveLength(0);
  });

  it("refuses a target that cannot address a login", () => {
    const queue = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "a b" }, { now: NOW });
    expect(queue.items).toHaveLength(0);
  });

  it("refuses a repo target that is a path traversal", () => {
    const queue = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/.." }, { now: NOW });
    expect(queue.items).toHaveLength(0);
  });

  it("accepts the global target of the lists and gist syncs", () => {
    let queue = createEmptySyncQueue(NOW);
    queue = enqueueOutboxOp(queue, { kind: "sync_lists", target: "global" }, { now: NOW });
    queue = enqueueOutboxOp(queue, { kind: "push_gist", target: "global" }, { now: NOW });
    expect(queue.items).toHaveLength(2);
  });

  it("refuses a global target for anything else", () => {
    const queue = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "global" }, { now: NOW });
    expect(queue.items).toHaveLength(0);
  });

  it("keeps the original queue untouched when a bad target arrives", () => {
    const queue = enqueueOutboxOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" }, { now: NOW });
    const next = enqueueOutboxOp(queue, { kind: "star_repo", target: "bad target" }, { now: NOW });
    expect(next.items).toHaveLength(1);
    expect(queue.items).toHaveLength(1);
  });
});

/* --------------------------- Dead letters and retries --------------------------- */

describe("permanent failures park instead of blocking", () => {
  it("parks an item GitHub no longer knows", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "ghost" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(404), token: "t" });
    expect(result.deadLettered).toHaveLength(1);
    expect(result.state.items[0].status).toBe("dead_letter");
  });

  it("parks a repo that is gone", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "unstar_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(410), token: "t" });
    expect(result.deadLettered).toHaveLength(1);
    expect(result.state.items[0].lastError).toContain("gone");
  });

  it("parks a request GitHub can never accept", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(422), token: "t" });
    expect(result.deadLettered).toHaveLength(1);
    expect(result.state.items[0].lastError).toContain("unprocessable_entity");
  });

  it("does not let a parked item block the other items", async () => {
    const log: HttpRequest[] = [];
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "ghost" });
    const withMore = enqueueSyncOp(queue, { kind: "follow_user", target: "antfu" });
    const result = await runSyncQueueDrain(withMore, {
      http: routedHttp({ ghost: 404 }, log),
      token: "t",
    });
    expect(result.succeeded).toHaveLength(1);
    expect(result.deadLettered).toHaveLength(1);
    expect(result.state.items).toHaveLength(1);
  });

  it("keeps a temporary failure pending for a later attempt", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(0), token: "t" });
    expect(result.deadLettered).toHaveLength(0);
    expect(result.deferred).toHaveLength(1);
    expect(result.state.items[0].nextRetryAt).toBeTruthy();
  });

  it("schedules the next attempt further away after every failure", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    const first = await runSyncQueueDrain(queue, { http: stubHttp(0), token: "t" });
    // The waiting time is passed, so the next attempt is due again.
    const due = {
      items: first.state.items.map((item) => ({ ...item, nextRetryAt: undefined })),
      updatedAt: first.state.updatedAt,
    };
    const second = await runSyncQueueDrain(due, { http: stubHttp(0), token: "t" });
    expect(Date.parse(second.state.items[0].nextRetryAt!)).toBeGreaterThan(
      Date.parse(first.state.items[0].nextRetryAt!),
    );
  });

  it("parks an item after the attempt budget is used up", async () => {
    let queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    let last = queue;
    for (let attempt = 0; attempt < MAX_OUTBOX_ATTEMPTS; attempt += 1) {
      last = (await runSyncQueueDrain(last, { http: stubHttp(0), token: "t" })).state;
      last = { items: last.items.map((item) => ({ ...item, nextRetryAt: undefined })), updatedAt: last.updatedAt };
    }
    expect(last.items[0].status).toBe("dead_letter");
    expect(last.items[0].attempts).toBeGreaterThanOrEqual(MAX_OUTBOX_ATTEMPTS);
  });

  it("lists the parked failures for the user", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "ghost" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(404), token: "t" });
    const parked = getDeadLetterItems(result.state);
    expect(parked).toHaveLength(1);
    expect(parked[0]).toMatchObject({ kind: "follow_user", target: "ghost" });
  });

  it("keeps no credential in the reason of a parked failure", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "ghost" });
    const result = await runSyncQueueDrain(queue, {
      http: stubHttp(404, "Authorization: Bearer ghp_secretvalue"),
      token: "ghp_secretvalue",
    });
    const parked = getDeadLetterItems(result.state);
    expect(parked[0].reason).not.toContain("ghp_secretvalue");
    expect(parked[0].reason).not.toContain("Bearer");
  });

  it("summarizes one parked failure with its reason and attempts", async () => {
    const summary = describeDeadLetter(
      pendingItem({ attempts: 5, status: "dead_letter", lastError: "missing_scope (403)" }),
    );
    expect(summary).toMatchObject({ kind: "star_repo", target: "owner/repo", attempts: 5 });
    expect(summary.reason).toContain("missing_scope");
  });

  it("clears the parked failures and keeps the pending work", async () => {
    const queue = stateWith([
      pendingItem({ id: "a", status: "dead_letter", lastError: "gone (410)" }),
      pendingItem({ id: "b", target: "owner/other" }),
    ]);
    const cleared = clearDeadLetters(queue);
    expect(cleared.items).toHaveLength(1);
    expect(cleared.items[0].id).toBe("b");
  });

  it("removes one entry by id", () => {
    const queue = stateWith([pendingItem({ id: "a" }), pendingItem({ id: "b" })]);
    expect(removeOutboxItem(queue, "a").items).toHaveLength(1);
  });

  it("counts pending and parked entries separately", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "follow_user", target: "ghost" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(404), token: "t" });
    expect(outboxCounts(result.state)).toEqual({ pending: 0, deadLetter: 1, total: 1 });
  });

  it("knows which failures can never succeed", () => {
    expect(isPermanentSyncFailure("star", "missing_scope")).toBe(true);
    expect(isPermanentSyncFailure("follow", "not_found")).toBe(true);
    expect(isPermanentSyncFailure("star", "gone")).toBe(true);
    expect(isPermanentSyncFailure("star", "network_error")).toBe(false);
    expect(isPermanentSyncFailure("star", "rate_limit")).toBe(false);
    expect(isPermanentSyncFailure("star", "network_error", 503)).toBe(false);
    expect(isPermanentSyncFailure("star", undefined, 404)).toBe(true);
    expect(isPermanentSyncFailure("star", undefined, 410)).toBe(true);
    expect(isPermanentSyncFailure("star", undefined, 422)).toBe(true);
  });

  it("keeps the transient classification of the old API untouched", () => {
    expect(isTransientSyncFailure("star", "network_error")).toBe(true);
    expect(isTransientSyncFailure("star", "rate_limit")).toBe(true);
    expect(isTransientSyncFailure("star", "missing_scope")).toBe(false);
    expect(isTransientSyncFailure("follow", "network_error")).toBe(true);
    expect(isTransientSyncFailure("lists", "rate_limit")).toBe(true);
    expect(isTransientSyncFailure("gist", "network_error")).toBe(true);
    expect(isTransientSyncFailure("star", undefined)).toBe(false);
  });
});

/* ------------------------------- Capacity and backoff ------------------------------- */

describe("the queue stays inside its limits", () => {
  it("parks at most a hundred failures", () => {
    const items: SyncQueueItem[] = Array.from({ length: 150 }, (_, index) =>
      pendingItem({ id: `d${index}`, status: "dead_letter", lastError: "gone (410)" }),
    );
    const capped = capOutboxState(stateWith(items));
    expect(capped.items).toHaveLength(MAX_OUTBOX_DEAD_LETTER_ITEMS);
  });

  it("keeps the newest parked failures", () => {
    const items: SyncQueueItem[] = Array.from({ length: 150 }, (_, index) =>
      pendingItem({ id: `d${index}`, status: "dead_letter", lastError: "gone (410)" }),
    );
    const capped = capOutboxState(stateWith(items));
    expect(capped.items.map((item) => item.id)).toContain("d149");
    expect(capped.items.map((item) => item.id)).not.toContain("d0");
  });

  it("waits for at most five hundred operations", () => {
    const items: SyncQueueItem[] = Array.from({ length: 520 }, (_, index) =>
      pendingItem({ id: `p${index}`, target: `owner/repo${index}` }),
    );
    const capped = capOutboxState(stateWith(items));
    expect(capped.items).toHaveLength(MAX_OUTBOX_PENDING_ITEMS);
  });

  it("drops the oldest waiting operation first", () => {
    const items: SyncQueueItem[] = Array.from({ length: 520 }, (_, index) =>
      pendingItem({ id: `p${index}`, target: `owner/repo${index}` }),
    );
    const capped = capOutboxState(stateWith(items));
    expect(capped.items.map((item) => item.id)).not.toContain("p0");
    expect(capped.items.map((item) => item.id)).toContain("p519");
  });

  it("keeps the pending work and the parked work apart", () => {
    const items: SyncQueueItem[] = [
      ...Array.from({ length: 120 }, (_, index) =>
        pendingItem({ id: `d${index}`, status: "dead_letter" }),
      ),
      ...Array.from({ length: 10 }, (_, index) =>
        pendingItem({ id: `p${index}`, target: `owner/repo${index}` }),
      ),
    ];
    const capped = capOutboxState(stateWith(items));
    expect(capped.items.filter((item) => item.status === "dead_letter")).toHaveLength(
      MAX_OUTBOX_DEAD_LETTER_ITEMS,
    );
    expect(capped.items.filter((item) => item.status !== "dead_letter")).toHaveLength(10);
  });

  it("backs off exponentially", () => {
    expect(outboxBackoffDelayMs(0)).toBe(15_000);
    expect(outboxBackoffDelayMs(1)).toBe(30_000);
    expect(outboxBackoffDelayMs(2)).toBe(60_000);
  });

  it("never waits longer than fifteen minutes", () => {
    expect(outboxBackoffDelayMs(20)).toBe(OUTBOX_MAX_BACKOFF_MS);
    expect(outboxBackoffDelayMs(999)).toBe(OUTBOX_MAX_BACKOFF_MS);
  });

  it("waits no more than fifteen minutes in a real drain", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    let state = queue;
    let drainAt = NOW;
    let retryAt = "";
    for (let attempt = 0; attempt < 4; attempt += 1) {
      drainAt += 1000;
      state = (await runSyncQueueDrain(state, { http: stubHttp(0), token: "t" }, { now: drainAt })).state;
      retryAt = state.items[0].nextRetryAt ?? "";
      state = { items: state.items.map((item) => ({ ...item, nextRetryAt: undefined })), updatedAt: state.updatedAt };
    }
    const wait = Date.parse(retryAt) - drainAt;
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(OUTBOX_MAX_BACKOFF_MS);
  });

  it("does not send an item that is not due yet", async () => {
    const log: HttpRequest[] = [];
    const queue = stateWith([
      pendingItem({ nextRetryAt: new Date(NOW + 60_000).toISOString() }),
    ]);
    const result = await runSyncQueueDrain(queue, { http: routedHttp({}, log), token: "t" }, { now: NOW });
    expect(log).toHaveLength(0);
    expect(result.deferred).toHaveLength(1);
  });
});

/* ------------------------------- Broken stored data ------------------------------- */

describe("broken persisted data never takes the app down", () => {
  it("reads an empty queue from nothing", () => {
    expect(parseOutboxState(null).items).toEqual([]);
    expect(parseOutboxState("").items).toEqual([]);
    expect(parseOutboxState("   ").items).toEqual([]);
  });

  it("reads an empty queue from broken JSON", () => {
    expect(parseOutboxState("{not json").items).toEqual([]);
  });

  it("reads an empty queue from a wrong type", () => {
    expect(parseOutboxState('"a string"').items).toEqual([]);
    expect(parseOutboxState("42").items).toEqual([]);
    expect(parseOutboxState("null").items).toEqual([]);
  });

  it("reads an empty queue when the items are not a list", () => {
    expect(parseOutboxState('{"items":{"a":1}}').items).toEqual([]);
  });

  it("keeps the good entries and drops the broken ones", () => {
    const raw = JSON.stringify({
      items: [
        { kind: "star_repo", target: "owner/repo" },
        { kind: "nonsense", target: "owner/repo" },
        { kind: "star_repo", target: "" },
        { kind: "star_repo" },
      ],
      updatedAt: new Date(NOW).toISOString(),
    });
    const queue = parseOutboxState(raw);
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0].target).toBe("owner/repo");
  });

  it("does not let a __proto__ payload reach the prototype chain", () => {
    const raw = '{"items":[{"kind":"star_repo","target":"owner/repo","__proto__":{"polluted":"yes"}}]}';
    const queue = parseOutboxState(raw);
    expect(queue.items).toHaveLength(1);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("ignores a constructor key", () => {
    const raw = '{"items":[{"kind":"star_repo","target":"owner/repo","constructor":{"prototype":{"x":1}}}]}';
    const queue = parseOutboxState(raw);
    expect(queue.items).toHaveLength(1);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("drops an entry whose target is far too long", () => {
    const raw = JSON.stringify({ items: [{ kind: "star_repo", target: `owner/${"x".repeat(500)}` }] });
    expect(parseOutboxState(raw).items).toHaveLength(0);
  });

  it("drops an entry whose target cannot address a repo", () => {
    const raw = JSON.stringify({ items: [{ kind: "star_repo", target: "not a repo" }] });
    expect(parseOutboxState(raw).items).toHaveLength(0);
  });

  it("drops an entry whose target cannot address a login", () => {
    const raw = JSON.stringify({ items: [{ kind: "follow_user", target: "a/b" }] });
    expect(parseOutboxState(raw).items).toHaveLength(0);
  });

  it("repairs a broken attempt counter", () => {
    const raw = JSON.stringify({ items: [{ kind: "star_repo", target: "owner/repo", attempts: "many" }] });
    expect(parseOutboxState(raw).items[0].attempts).toBe(0);
  });

  it("repairs a broken timestamp", () => {
    const raw = JSON.stringify({ items: [{ kind: "star_repo", target: "owner/repo", enqueuedAt: "yesterday" }] });
    expect(parseOutboxState(raw).items).toHaveLength(1);
    expect(Number.isNaN(Date.parse(parseOutboxState(raw).items[0].enqueuedAt))).toBe(false);
  });

  it("caps an attempt counter that is far too high", () => {
    const raw = JSON.stringify({ items: [{ kind: "star_repo", target: "owner/repo", attempts: 9999 }] });
    expect(parseOutboxState(raw).items[0].attempts).toBe(MAX_OUTBOX_ATTEMPTS);
  });

  it("shortens a stored reason that is far too long", () => {
    const raw = JSON.stringify({
      items: [{ kind: "star_repo", target: "owner/repo", lastError: "e".repeat(2000) }],
    });
    expect(parseOutboxState(raw).items[0].lastError!.length).toBeLessThanOrEqual(240);
  });

  it("never throws on a broken payload", () => {
    const broken = [undefined, null, 0, "", "[]", "{}", { items: 5 }, { items: [null, 3, "x"] }];
    for (const raw of broken) {
      expect(() => repairOutboxState(raw)).not.toThrow();
    }
  });

  it("repairs a queue that is already an object", () => {
    const queue = repairOutboxState({ items: [{ kind: "star_repo", target: "owner/repo" }] }, { now: NOW });
    expect(queue.items).toHaveLength(1);
  });

  it("stays inside the capacity limits while repairing", () => {
    const items = Array.from({ length: 700 }, (_, index) => ({
      kind: "star_repo",
      target: `owner/repo${index}`,
    }));
    const queue = repairOutboxState({ items }, { now: NOW });
    expect(queue.items.length).toBeLessThanOrEqual(MAX_OUTBOX_PENDING_ITEMS);
  });

  it("keeps a valid target alone", () => {
    expect(isValidOutboxTarget("star_repo", "owner/repo")).toBe(true);
    expect(isValidOutboxTarget("follow_user", "antfu")).toBe(true);
    expect(isValidOutboxTarget("sync_lists", "global")).toBe(true);
    expect(isValidOutboxTarget("star_repo", "owner/repo/extra")).toBe(false);
    expect(isValidOutboxTarget("follow_user", "")).toBe(false);
    expect(isValidOutboxTarget("follow_user", 42)).toBe(false);
  });

  it("removes a credential from a reason", () => {
    expect(sanitizeOutboxError("Authorization: Bearer ghp_abcdef123456")).not.toContain("ghp_abcdef123456");
    expect(sanitizeOutboxError("token=abc123def")).not.toContain("abc123def");
    expect(sanitizeOutboxError("network_error")).toBe("network_error");
    expect(sanitizeOutboxError(undefined)).toBe("");
  });

  it("keeps a reason short", () => {
    expect(sanitizeOutboxError("x".repeat(1000)).length).toBeLessThanOrEqual(240);
  });
});

/* ------------------------------- Compatibility ------------------------------- */

describe("the old contract still holds", () => {
  it("maps every action to its queue kind", () => {
    expect(syncOpKindFor("star")).toBe("star_repo");
    expect(syncOpKindFor("unstar")).toBe("unstar_repo");
    expect(syncOpKindFor("follow")).toBe("follow_user");
    expect(syncOpKindFor("unfollow")).toBe("unfollow_user");
    expect(syncOpKindFor("sync_lists")).toBe("sync_lists");
    expect(syncOpKindFor("push_gist")).toBe("push_gist");
  });

  it("reports success when GitHub accepts the write", async () => {
    const outcome = await executeSyncQueueItem(pendingItem(), { http: stubHttp(204), token: "t" });
    expect(outcome.ok).toBe(true);
  });

  it("reports a retryable failure for a network error", async () => {
    const outcome = await executeSyncQueueItem(pendingItem(), { http: stubHttp(0), token: "t" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.retryable).toBe(true);
      expect(outcome.rateLimited).toBeFalsy();
    }
  });

  it("does not retry a missing scope", async () => {
    const outcome = await executeSyncQueueItem(pendingItem(), { http: stubHttp(403), token: "t" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.retryable).toBe(false);
  });

  it("refuses a follow while the sync is switched off", async () => {
    const outcome = await executeSyncQueueItem(pendingItem({ kind: "follow_user" }), {
      http: stubHttp(204),
      token: "t",
      canSyncFollows: () => false,
    });
    expect(outcome).toMatchObject({ ok: false, retryable: false, error: "not_supported" });
  });

  it("drains a queue and reports what it did", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(204), token: "t" });
    expect(result.succeeded).toHaveLength(1);
    expect(outboxCounts(result.state).total).toBe(0);
  });

  it("keeps a failed operation pending for a later retry", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(NOW), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(0), token: "t" });
    expect(result.succeeded).toHaveLength(0);
    expect(result.deferred).toHaveLength(1);
  });
});
