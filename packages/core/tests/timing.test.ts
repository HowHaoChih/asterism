import os from "node:os";
import { describe, expect, it, vi } from "vitest";
import { expectWithin, expectWithinAsync, expectFastest, type TimingClock } from "./timing.ts";

/** A clock that only moves when a run takes time or the helper pauses. */
function fakeClock() {
  let now = 0;
  const pauses: number[] = [];
  const restore = vi.fn();
  const prioritize = vi.fn(() => restore);
  const clock: TimingClock = {
    now: () => now,
    pause: (ms) => {
      pauses.push(ms);
      now += ms;
    },
    prioritize,
  };
  return { clock, pauses, prioritize, restore, spend: (ms: number) => void (now += ms) };
}

/** Work that takes these times one after another, then the last one again and again. */
function work(...times: number[]) {
  const { spend, ...rest } = fakeClock();
  const run = vi.fn(() => {
    spend(times[Math.min(run.mock.calls.length, times.length) - 1]!);
    return run.mock.calls.length;
  });
  return { ...rest, run };
}

describe("expectWithin", () => {
  it("runs once when the first run is within the limit", () => {
    const { run, clock, pauses, prioritize } = work(249);
    expect(expectWithin(250, run, { clock })).toEqual({ result: 1, ms: 249 });
    expect(run).toHaveBeenCalledTimes(1);
    expect(pauses).toEqual([]);
    expect(prioritize).not.toHaveBeenCalled();
  });

  it("repeats a disturbed run after a break and stops at the first one within the limit", () => {
    const { run, clock, pauses } = work(900, 400, 80, 60);
    expect(expectWithin(250, run, { clock })).toEqual({ result: 3, ms: 80 });
    expect(pauses).toHaveLength(2);
  });

  it("fails for code that is always over the limit and names every run", () => {
    const { run, clock } = work(320, 260);
    expect(() => expectWithin(250, run, { clock })).toThrow(
      /fastest of 20 run\(s\) took 260\.0 ms, over the limit of 250 ms \(all: 320\.0, 260\.0, /,
    );
    expect(run).toHaveBeenCalledTimes(20);
  });

  it("does not accept a run that takes exactly the limit", () => {
    const { run, clock } = work(250);
    expect(() => expectWithin(250, run, { clock })).toThrow("over the limit of 250 ms");
  });

  it("stops repeating very slow code before the test times out", () => {
    const { run, clock } = work(6_000);
    expect(() => expectWithin(5_000, run, { clock })).toThrow("fastest of 2 run(s)");
    const hanging = work(60_000);
    expect(() => expectWithin(5_000, hanging.run, { clock: hanging.clock })).toThrow("fastest of 1 run(s)");
  });

  it("makes a new input for each run without counting the time for it", () => {
    const { clock, spend } = fakeClock();
    const seen: object[] = [];
    const setup = () => {
      spend(1_000);
      return {};
    };
    const run = (input: object) => {
      seen.push(input);
      spend(seen.length === 3 ? 10 : 300);
    };
    expect(expectWithin(250, run, { setup, clock }).ms).toBe(10);
    expect(new Set(seen).size).toBe(3);
  });

  it("asks for priority once for the repeated runs and always gives it back", () => {
    const passes = work(900, 400, 80);
    expectWithin(250, passes.run, { clock: passes.clock });
    const fails = work(900);
    expect(() => expectWithin(250, fails.run, { clock: fails.clock })).toThrow("over the limit");
    const breaks = work(900);
    const broken = () => {
      if (breaks.run() === 2) throw new Error("broken");
    };
    expect(() => expectWithin(250, broken, { clock: breaks.clock })).toThrow("broken");
    for (const { prioritize, restore } of [passes, fails, breaks]) {
      expect(prioritize).toHaveBeenCalledTimes(1);
      expect(restore).toHaveBeenCalledTimes(1);
    }
  });

  it("leaves the priority of the process as it was", () => {
    const before = os.getPriority();
    let runs = 0;
    const slowOnce = () => {
      const until = performance.now() + (runs++ === 0 ? 30 : 0);
      while (performance.now() < until);
    };
    expectWithin(20, slowOnce);
    expect(runs).toBeGreaterThan(1);
    expect(os.getPriority()).toBe(before);
  });

  it("does not lower a priority that is already higher", () => {
    vi.spyOn(os, "getPriority").mockReturnValue(-20);
    const setPriority = vi.spyOn(os, "setPriority").mockReturnValue();
    try {
      let runs = 0;
      expectWithin(20, () => {
        const until = performance.now() + (runs++ === 0 ? 30 : 0);
        while (performance.now() < until);
      });
      expect(runs).toBeGreaterThan(1);
      expect(setPriority).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("passes on an error of the work", () => {
    const run = () => {
      throw new Error("broken");
    };
    expect(() => expectWithin(250, run)).toThrow("broken");
  });

  it("refuses to time a promise, which would always look fast", () => {
    expect(() => expectWithin(250, async () => 1)).toThrow("use expectWithinAsync");
  });

  it("measures the real time while a test uses fake timers", () => {
    vi.useFakeTimers();
    try {
      const busy = () => {
        let sum = 0;
        for (let i = 0; i < 1_000_000; i++) sum += Math.sqrt(i);
        return sum;
      };
      expect(expectWithin(5_000, busy).ms).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("expectWithinAsync", () => {
  it("waits for the work and follows the same rules", async () => {
    const slowOnce = work(300, 20);
    const run = async () => slowOnce.run();
    expect(await expectWithinAsync(250, run, { clock: slowOnce.clock })).toEqual({ result: 2, ms: 20 });
    const slow = work(300);
    await expect(expectWithinAsync(250, async () => slow.run(), { clock: slow.clock })).rejects.toThrow(
      "fastest of 20 run(s) took 300.0 ms",
    );
  });
});

describe("expectFastest", () => {
  const rounds = (...values: Array<{ small: number; large: number }>) => {
    const round = vi.fn(() => ({ ...values[Math.min(round.mock.calls.length, values.length) - 1]! }));
    return round;
  };
  const linear = ({ small, large }: { small: number; large: number }) => expect(large).toBeLessThan(small * 10);

  it("always takes the minimum number of rounds, since a slow small run hides growth", () => {
    // The first round alone looks linear: the small run was disturbed.
    const round = rounds({ small: 40, large: 160 }, { small: 10, large: 160 });
    const { clock } = fakeClock();
    expect(() => expectFastest(round, linear, { clock })).toThrow("expected 160 to be less than 100");
    expect(round).toHaveBeenCalledTimes(20);
  });

  it("adds rounds only while the comparison fails", () => {
    const { clock, pauses } = fakeClock();
    const calm = rounds({ small: 10, large: 40 });
    expect(expectFastest(calm, linear, { clock, minRounds: 3 })).toEqual({ small: 10, large: 40 });
    expect(calm).toHaveBeenCalledTimes(3);
    const busy = rounds({ small: 10, large: 170 }, { small: 11, large: 150 }, { small: 12, large: 160 }, { small: 11, large: 42 });
    expect(expectFastest(busy, linear, { clock, minRounds: 2 })).toEqual({ small: 10, large: 42 });
    expect(busy).toHaveBeenCalledTimes(4);
    expect(pauses).toHaveLength(2);
  });

  it("starts no round after its time is up", () => {
    const run = (maxTotalMs?: number) => {
      const { clock, spend } = fakeClock();
      const round = vi.fn(() => {
        spend(3_000);
        return { small: 10, large: 160 };
      });
      expect(() => expectFastest(round, linear, { clock, minRounds: 1, maxTotalMs })).toThrow("less than 100");
      return round.mock.calls.length;
    };
    expect(run()).toBe(4);
    expect(run(20_000)).toBe(7);
  });
});
