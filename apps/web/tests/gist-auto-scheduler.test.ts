import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildGistSyncPayload } from "@asterism/core";
import { createGistAutoScheduler } from "../src/store/gistAutoScheduler";
import type { GistAutoResult } from "../src/store/gistStudio";

type Options = Parameters<typeof createGistAutoScheduler>[0];
type Attempt = Parameters<Options["sync"]>[0];
const cache = { payload: buildGistSyncPayload({}), etag: 'W/"one"' };
const success = (attempt: Attempt): GistAutoResult => {
  attempt.onCheck();
  return { ok: true, cache, consumedEdit: attempt.push, pushed: attempt.push };
};

function harness(startOnline = true, dirty = false) {
  let online = startOnline;
  const sync = vi.fn<Options["sync"]>(async (attempt) => success(attempt));
  const publish = vi.fn<Options["publish"]>();
  const remember = vi.fn<Options["remember"]>();
  const scheduler = createGistAutoScheduler({ sync, publish, remember, online: () => online, dirty });
  return { scheduler, sync, publish, remember, setOnline: (value: boolean) => { online = value; } };
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("automatic Gist scheduling", () => {
  it("coalesces foreground events and reuses the accepted ETag after a 30-second cooldown", async () => {
    const { scheduler, sync } = harness();
    scheduler.wake(true);
    scheduler.wake();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(1);
    await advance(29_998);
    scheduler.wake();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(1);
    scheduler.wake();
    scheduler.wake();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[1][0]).toMatchObject({ cache, push: false });
  });

  it("waits eight seconds from the last edit and queues edits during an upload", async () => {
    const { scheduler, sync, remember } = harness();
    let finish!: (result: GistAutoResult) => void;
    sync.mockImplementationOnce((attempt) => {
      attempt.onCheck();
      return new Promise((resolve) => { finish = resolve; });
    });
    scheduler.edit();
    await advance(6_000);
    scheduler.edit();
    await advance(7_999);
    expect(sync).not.toHaveBeenCalled();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0][0].push).toBe(true);
    scheduler.edit();
    scheduler.wake(true);
    await advance(10_000);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0][0].canPush()).toBe(false);
    finish({ ok: true, cache, pushed: true, consumedEdit: true });
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[1][0].push).toBe(true);
    expect(remember.mock.calls.map(([dirty]) => dirty)).toEqual([true, true, true, false]);
  });

  it("keeps an offline edit and resumes once on reconnect", async () => {
    const { scheduler, sync, publish, setOnline } = harness(false);
    scheduler.wake(true);
    scheduler.edit();
    await advance(9_000);
    expect(sync).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "offline_pending" }));
    setOnline(true);
    scheduler.wake(true);
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0][0].push).toBe(true);
  });

  it("returns a busy request to the queue and drops its timer and cache on stop", async () => {
    const { scheduler, sync } = harness();
    sync.mockResolvedValueOnce({ ok: false, code: "gist_sync.busy" });
    scheduler.wake(true);
    await advance(250);
    expect(sync).toHaveBeenCalledTimes(2);
    scheduler.edit();
    scheduler.stop();
    await advance(60_000);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls[1][0].isCurrent()).toBe(false);
  });

  it("backs off transient failures on a timer, then pauses until it is woken or retried", async () => {
    const { scheduler, sync, publish } = harness();
    sync.mockImplementation(async (attempt) => {
      attempt.onCheck();
      return { ok: false, code: "gist_sync.network_error" };
    });
    scheduler.wake(true);
    await advance(1);
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "offline_pending" }));
    // 30 s, 1 min, 2 min, 4 min, 8 min and 15 min, each no earlier than that.
    for (const [index, delay] of [30_000, 60_000, 120_000, 240_000, 480_000, 900_000].entries()) {
      await advance(delay - 10);
      expect(sync).toHaveBeenCalledTimes(index + 1);
      await advance(10);
      expect(sync).toHaveBeenCalledTimes(index + 2);
      expect(sync.mock.calls[index + 1][0].trigger).toBe("offline");
    }
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "paused_attention", error: "gist_sync.network_error",
    }));
    scheduler.edit();
    await advance(3_600_000);
    expect(sync).toHaveBeenCalledTimes(7);
    sync.mockImplementation(async (attempt) => success(attempt));
    scheduler.wake(true, "offline");
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(8);
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "synced" }));
  });

  it.each(["gist_sync.unauthorized", "gist_sync.missing_scope", "gist_sync.public_gist"] as const)(
    "never retries %s by itself, on reconnect or on return",
    async (code) => {
      const { scheduler, sync } = harness(true, true);
      sync.mockImplementation(async (attempt) => {
        attempt.onCheck();
        return { ok: false, code };
      });
      scheduler.wake(true, "startup");
      await advance(1);
      await advance(3_600_000);
      scheduler.wake(true, "offline");
      scheduler.wake();
      await advance(3_600_000);
      expect(sync).toHaveBeenCalledTimes(1);
    },
  );

  it("replays work left from before a restart, and reports each failed retry", async () => {
    const retrying = vi.fn();
    const sync = vi.fn<Options["sync"]>(async (attempt) => success(attempt));
    sync.mockImplementationOnce(async () => ({ ok: false, code: "gist_sync.network_error" }));
    const remember = vi.fn<Options["remember"]>();
    const scheduler = createGistAutoScheduler({
      sync, remember, retrying, publish: () => {}, online: () => true, dirty: true, attempts: 2,
    });
    scheduler.wake(true, "startup");
    await advance(8_001);
    expect(retrying).toHaveBeenCalledWith(3, "gist_sync.network_error");
    await advance(120_000);
    expect(sync.mock.calls.at(-1)![0]).toMatchObject({ push: true, trigger: "offline" });
    expect(remember).toHaveBeenLastCalledWith(false);
    scheduler.stop();
  });
});
