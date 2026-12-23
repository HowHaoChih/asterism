import { describe, expect, it } from "vitest";
import {
  createEmptySyncQueue,
  enqueueSyncOp,
  getPendingSyncCount,
  normalizeSyncQueueState,
  type AsterismState,
  type HttpPort,
  type HttpResponse,
} from "@asterism/core";
import {
  currentSyncQueue,
  enqueueSyncOpInState,
  pendingSyncCounts,
  reviveDeadLetters,
} from "../src/store/syncQueueStore";
import {
  executeSyncQueueItem,
  isTransientSyncFailure,
  runSyncQueueDrain,
  syncOpKindFor,
} from "../src/store/offlineSyncQueue";

function makeState(overrides: Partial<AsterismState> = {}): AsterismState {
  return {
    version: 2,
    config: {
      mode: "live",
      me: "me",
      language: "zh-TW",
      tastemakers: [],
      excludedPeople: {},
      gems: { minStars: 10, maxStars: 1000, excludeOwnOrgs: true, excludePersonal: true, excludeCuratedLists: true, excludeImpractical: true, personalPatterns: null, excludeOwners: [] },
      llm: { providerPreset: "openrouter", baseUrl: "https://openrouter.ai/api/v1", model: "x", maxTokens: 100, tokenParam: "max_tokens", extraJson: "" },
      agentBudget: { maxSteps: 5, maxToolCalls: 5, timeoutMs: 60000 },
      lastSyncedAt: null,
    },
    repos: {},
    events: [],
    userOrgs: {},
    summaries: {},
    briefs: {},
    decisions: {},
    suggestions: [],
    tasteMemory: { summary: "", preferences: [], updatedAt: "", source: "heuristic" },
    ...overrides,
  } as AsterismState;
}

/** A port that answers every request with one status. */
function stubHttp(status: number, body = ""): HttpPort {
  return {
    request: async (): Promise<HttpResponse> => ({
      status,
      headers: {},
      text: body,
    }),
  };
}

describe("offline sync queue state", () => {
  it("keeps an empty queue when nothing was scheduled", () => {
    const state = makeState();
    expect(currentSyncQueue(state).items).toEqual([]);
    expect(pendingSyncCounts(state)).toEqual({ pending: 0, deadLetter: 0, total: 0 });
  });

  it("counts scheduled operations", () => {
    const state = enqueueSyncOpInState(makeState(), "star_repo", "owner/repo");
    expect(pendingSyncCounts(state)).toEqual({ pending: 1, deadLetter: 0, total: 1 });
  });

  it("coalesces an opposing operation on the same target into the latest intent", () => {
    let state = enqueueSyncOpInState(makeState(), "star_repo", "owner/repo");
    state = enqueueSyncOpInState(state, "unstar_repo", "owner/repo");
    // The pair collapses: the star never leaves, only the newer intent is left.
    expect(pendingSyncCounts(state).total).toBe(1);
    expect(currentSyncQueue(state).items[0].kind).toBe("unstar_repo");
  });

  it("keeps operations on different targets apart", () => {
    let state = enqueueSyncOpInState(makeState(), "star_repo", "owner/one");
    state = enqueueSyncOpInState(state, "star_repo", "owner/two");
    expect(pendingSyncCounts(state).total).toBe(2);
  });

  it("revives dead lettered operations", () => {
    const queue = {
      items: [
        {
          id: "a",
          kind: "star_repo" as const,
          target: "owner/repo",
          enqueuedAt: new Date().toISOString(),
          attempts: 5,
          status: "dead_letter" as const,
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    const state = reviveDeadLetters(makeState({ syncQueue: queue }));
    expect(pendingSyncCounts(state)).toEqual({ pending: 1, deadLetter: 0, total: 1 });
  });

  it("drops malformed entries when the persisted queue is repaired", () => {
    const queue = normalizeSyncQueueState({
      items: [
        { kind: "nonsense", target: "owner/repo" },
        { kind: "star_repo", target: "" },
        { kind: "star_repo", target: "owner/repo", attempts: "x" },
      ],
    });
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0].attempts).toBe(0);
  });
});

describe("transient failure classification", () => {
  it("retries only network and rate limit failures", () => {
    expect(isTransientSyncFailure("star", "network_error")).toBe(true);
    expect(isTransientSyncFailure("star", "rate_limit")).toBe(true);
    expect(isTransientSyncFailure("star", "missing_scope")).toBe(false);
    expect(isTransientSyncFailure("follow", "network_error")).toBe(true);
    expect(isTransientSyncFailure("lists", "rate_limit")).toBe(true);
    expect(isTransientSyncFailure("gist", "network_error")).toBe(true);
    expect(isTransientSyncFailure("star", undefined)).toBe(false);
  });

  it("maps every action to its queue kind", () => {
    expect(syncOpKindFor("star")).toBe("star_repo");
    expect(syncOpKindFor("unstar")).toBe("unstar_repo");
    expect(syncOpKindFor("follow")).toBe("follow_user");
    expect(syncOpKindFor("unfollow")).toBe("unfollow_user");
    expect(syncOpKindFor("sync_lists")).toBe("sync_lists");
    expect(syncOpKindFor("push_gist")).toBe("push_gist");
  });
});

describe("queued operations against GitHub", () => {
  const item = {
    id: "sq_1",
    kind: "star_repo" as const,
    target: "owner/repo",
    enqueuedAt: new Date().toISOString(),
    attempts: 0,
    status: "pending" as const,
  };

  it("reports success when GitHub accepts the star", async () => {
    const outcome = await executeSyncQueueItem(item, {
      http: stubHttp(204),
      token: "t",
    });
    expect(outcome.ok).toBe(true);
  });

  it("reports a retryable failure for a network error", async () => {
    const outcome = await executeSyncQueueItem(item, {
      http: stubHttp(0),
      token: "t",
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.retryable).toBe(true);
      expect(outcome.rateLimited).toBeFalsy();
    }
  });

  it("does not retry a missing scope", async () => {
    const outcome = await executeSyncQueueItem(item, {
      http: stubHttp(403),
      token: "t",
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.retryable).toBe(false);
  });

  it("drains a queue and reports what it did", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(204), token: "t" });
    expect(result.succeeded).toHaveLength(1);
    expect(getPendingSyncCount(result.state).total).toBe(0);
  });

  it("keeps a failed operation pending for a later retry", async () => {
    const queue = enqueueSyncOp(createEmptySyncQueue(), { kind: "star_repo", target: "owner/repo" });
    const result = await runSyncQueueDrain(queue, { http: stubHttp(0), token: "t" });
    expect(result.succeeded).toHaveLength(0);
    expect(result.deferred).toHaveLength(1);
  });
});
