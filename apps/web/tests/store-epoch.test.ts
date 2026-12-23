import { describe, expect, it } from "vitest";
import { runEpochGuardedTask } from "../src/store/useAsterism";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("epoch-guarded async sync", () => {
  it("blocks double-click re-entry with the synchronous in-flight lock", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 0 };
    const d = deferred<string>();
    let taskCalls = 0;
    const results: string[] = [];
    const errors: unknown[] = [];

    const run = () =>
      runEpochGuardedTask({
        lockRef,
        generationRef,
        task: () => {
          taskCalls++;
          return d.promise;
        },
        onResult: (value) => results.push(value),
        onError: (err) => errors.push(err),
      });

    const first = run();
    const second = run();
    expect(taskCalls).toBe(1);
    expect(lockRef.current).toBe(true);
    d.resolve("ok");
    await Promise.all([first, second]);
    expect(results).toEqual(["ok"]);
    expect(errors).toEqual([]);
    expect(lockRef.current).toBe(false);

    // Lock is released, so a later run can execute again.
    await runEpochGuardedTask({
      lockRef,
      generationRef,
      task: async () => "again",
      onResult: (value) => results.push(value),
      onError: (err) => errors.push(err),
    });
    expect(taskCalls).toBe(1); // previous task isn't re-run; new inline task ran
    expect(results).toEqual(["ok", "again"]);
  });

  it("discards a slow sync result if reset/import bumps the epoch while it is in flight", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 3 };
    const d = deferred<string>();
    let resultCalled = false;
    let errorCalled = false;

    const run = runEpochGuardedTask({
      lockRef,
      generationRef,
      task: () => d.promise,
      onResult: () => {
        resultCalled = true;
      },
      onError: () => {
        errorCalled = true;
      },
    });
    expect(lockRef.current).toBe(true);

    // Simulate import/reset bumpGeneration(): increments epoch and releases lock.
    generationRef.current += 1;
    lockRef.current = false;

    d.resolve("stale-data");
    await run;
    expect(resultCalled).toBe(false);
    expect(errorCalled).toBe(false);
    expect(lockRef.current).toBe(false);
  });

  it("releases the lock when the epoch changes while the task is still in flight", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 0 };
    const d = deferred<string>();
    const run = runEpochGuardedTask({
      lockRef,
      generationRef,
      task: () => d.promise,
      onResult: () => undefined,
      onError: () => undefined,
    });
    expect(lockRef.current).toBe(true);
    // Simulate a reset/import bumping the epoch without manually releasing the lock.
    generationRef.current += 1;
    expect(lockRef.current).toBe(true);
    d.resolve("stale");
    await run;
    expect(lockRef.current).toBe(false);
  });

  it("does not release a newer run's lock when an older stale run settles", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 0 };
    const first = deferred<string>();
    const second = deferred<string>();
    let call = 0;
    const oldRun = runEpochGuardedTask({
      lockRef,
      generationRef,
      task: () => {
        call++;
        return first.promise;
      },
      onResult: () => undefined,
      onError: () => undefined,
    });
    generationRef.current += 1;
    lockRef.current = false;
    const newRun = runEpochGuardedTask({
      lockRef,
      generationRef,
      task: () => {
        call++;
        return second.promise;
      },
      onResult: () => undefined,
      onError: () => undefined,
    });
    expect(call).toBe(2);
    first.resolve("old");
    await oldRun;
    expect(lockRef.current).toBe(true);
    second.resolve("new");
    await newRun;
    expect(lockRef.current).toBe(false);
  });

  it("routes current-epoch errors to onError and releases the lock", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 0 };
    const errors: string[] = [];
    await runEpochGuardedTask({
      lockRef,
      generationRef,
      task: async () => {
        throw new Error("rate limited");
      },
      onResult: () => undefined,
      onError: (err) => errors.push(err instanceof Error ? err.message : String(err)),
    });
    expect(errors).toEqual(["rate limited"]);
    expect(lockRef.current).toBe(false);
  });

  it("discards current task errors if a reset happened in the meantime", async () => {
    const lockRef = { current: false };
    const generationRef = { current: 0 };
    const d = deferred<string>();
    let errorCalled = false;
    const run = runEpochGuardedTask({
      lockRef,
      generationRef,
      task: () => d.promise,
      onResult: () => undefined,
      onError: () => {
        errorCalled = true;
      },
    });
    generationRef.current += 1;
    lockRef.current = false;
    d.reject(new Error("network"));
    await run;
    expect(errorCalled).toBe(false);
  });
});
