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

  it("backs off transient failures, then pauses until an explicit retry", async () => {
    const { scheduler, sync, publish } = harness();
    sync.mockImplementation(async (attempt) => {
      attempt.onCheck();
      return { ok: false, code: "gist_sync.network_error" };
    });
    scheduler.wake(true);
    await advance(60_000);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "offline_pending" }));
    for (let attempt = 0; attempt < 2; attempt++) {
      scheduler.wake();
      await advance(30_001);
    }
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({
      phase: "paused_attention", error: "gist_sync.network_error",
    }));
    scheduler.wake(true);
    scheduler.edit();
    await advance(60_000);
    expect(sync).toHaveBeenCalledTimes(3);
    sync.mockImplementation(async (attempt) => success(attempt));
    scheduler.retry();
    await advance(1);
    expect(sync).toHaveBeenCalledTimes(4);
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: "synced" }));
  });
});
