/**
 * Time limits for tests that share the machine with other work.
 *
 * Test files run in parallel, so one slow run may only mean that other processes had the CPU. A
 * limit is about the cost of the code, and the fastest run is the one that was disturbed least. So
 * a run over the limit is repeated, and the test fails when no run is fast enough. Code that needs
 * more than its limit on an idle machine cannot pass, however often it runs.
 *
 * While the machine stays overloaded, every run is disturbed. Repeated runs therefore ask the system
 * for a little more priority. The limit stays the same; the work only waits less for the CPU.
 *
 * All times are elapsed times. The CPU time of the process would leave out the other processes, but
 * Windows counts it in ticks and can report far too little, which would loosen every limit.
 */
import os from "node:os";
import { expect } from "vitest";

/** Most runs of one measurement. */
const MAX_RUNS = 20;
/** No new run starts after this time, so that slow code fails here and not in the test timeout. */
const MAX_TOTAL_MS = 10_000;
/** Break before a repeated run, so that a short burst of other work can pass. */
const PAUSE_MS = 20;

/** Replaceable, so that the tests of this file do not depend on the machine. */
export interface TimingClock {
  now(): number;
  pause(ms: number): void;
  /** Asks for more CPU priority and returns how to give it back. */
  prioritize(): () => void;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
/** Read when the module loads, so that fake timers of a test do not change it. */
const REAL_CLOCK: TimingClock = {
  now: performance.now.bind(performance),
  pause: (ms) => void Atomics.wait(sleeper, 0, 0, ms),
  prioritize: () => {
    try {
      const before = os.getPriority();
      const raised = os.constants.priority.PRIORITY_ABOVE_NORMAL;
      // A lower number is a higher priority. A process that has more already must not lose it: the
      // system may not give it back.
      if (before <= raised) return () => {};
      os.setPriority(raised);
      return () => os.setPriority(before);
    } catch {
      // Linux and macOS only let an administrator raise it. The runs are then repeated as they are.
      return () => {};
    }
  },
};

export interface TimingOptions<I> {
  /**
   * Makes the input of each run and is not timed. Needed when the code caches by object identity:
   * on the same input, a repeated run would only measure the cache.
   */
  setup?: () => I;
  clock?: TimingClock;
}

export interface Timing<T> {
  /** What the last run returned. */
  result: T;
  /** The fastest run. */
  ms: number;
}

/** The runs of one limit: when to repeat, and what to say when none was fast enough. */
class Runs {
  private readonly times: number[] = [];
  private readonly startedAt: number;
  private restorePriority?: () => void;

  constructor(
    private readonly limitMs: number,
    private readonly clock: TimingClock,
  ) {
    this.startedAt = clock.now();
  }

  /** Adds a run and says whether another one is needed and allowed. */
  add(ms: number): boolean {
    this.times.push(ms);
    if (ms < this.limitMs || !mayRepeat(this.times.length, this.startedAt, this.clock)) return false;
    this.restorePriority ??= this.clock.prioritize();
    this.clock.pause(PAUSE_MS);
    return true;
  }

  /** Must follow the last run, also when the work has thrown. */
  end(): void {
    this.restorePriority?.();
  }

  /** The fastest run, which must be within the limit. */
  check(): number {
    const fastest = Math.min(...this.times);
    const all = this.times.map((ms) => ms.toFixed(1)).join(", ");
    expect(
      fastest,
      `the fastest of ${this.times.length} run(s) took ${fastest.toFixed(1)} ms, over the limit of ${this.limitMs} ms (all: ${all})`,
    ).toBeLessThan(this.limitMs);
    return fastest;
  }
}

const mayRepeat = (runs: number, startedAt: number, clock: TimingClock, maxTotalMs = MAX_TOTAL_MS) =>
  runs < MAX_RUNS && clock.now() - startedAt < maxTotalMs;

/**
 * Asserts that `run` can finish in less than `limitMs`. The first run is also the warm-up: it
 * counts if it is fast enough, and is repeated if it is not.
 */
export function expectWithin<T, I = void>(
  limitMs: number,
  run: (input: I) => T,
  { setup, clock = REAL_CLOCK }: TimingOptions<I> = {},
): Timing<T> {
  const runs = new Runs(limitMs, clock);
  let result: T;
  let ms: number;
  try {
    do {
      const input = setup?.() as I;
      const start = clock.now();
      result = run(input);
      ms = clock.now() - start;
      if (result instanceof Promise) throw new TypeError("expectWithin cannot time a promise, use expectWithinAsync");
    } while (runs.add(ms));
  } finally {
    runs.end();
  }
  return { result, ms: runs.check() };
}

/** `expectWithin` for asynchronous work. */
export async function expectWithinAsync<T, I = void>(
  limitMs: number,
  run: (input: I) => Promise<T>,
  { setup, clock = REAL_CLOCK }: TimingOptions<I> = {},
): Promise<Timing<T>> {
  const runs = new Runs(limitMs, clock);
  let result: T;
  let ms: number;
  try {
    do {
      const input = setup?.() as I;
      const start = clock.now();
      result = await run(input);
      ms = clock.now() - start;
    } while (runs.add(ms));
  } finally {
    runs.end();
  }
  return { result, ms: runs.check() };
}

/** Times one run, for use with `expectFastest`. */
export function timeOnce(run: () => unknown): number {
  const start = REAL_CLOCK.now();
  run();
  return REAL_CLOCK.now() - start;
}

/**
 * Compares the fastest times of several measurements with each other. Every round takes all of
 * them, so that they see the same load, and `check` asserts on the fastest time of each.
 *
 * A disturbed run can make a comparison look better as well as worse, so at least `minRounds` are
 * always taken. More follow only while `check` fails, and none starts after `maxTotalMs`. Rounds of
 * several seconds need more time than the default, with a longer test timeout.
 */
export function expectFastest<K extends string>(
  round: () => Record<K, number>,
  check: (fastest: Record<K, number>) => void,
  {
    minRounds = 5,
    maxTotalMs = MAX_TOTAL_MS,
    clock = REAL_CLOCK,
  }: { minRounds?: number; maxTotalMs?: number; clock?: TimingClock } = {},
): Record<K, number> {
  const startedAt = clock.now();
  const fastest = round();
  let restorePriority: (() => void) | undefined;
  try {
    for (let rounds = 1; ; rounds++) {
      if (rounds >= minRounds) {
        try {
          check(fastest);
          return fastest;
        } catch (error) {
          if (!mayRepeat(rounds, startedAt, clock, maxTotalMs)) throw error;
          restorePriority ??= clock.prioritize();
          clock.pause(PAUSE_MS);
        }
      }
      const next = round();
      for (const key in fastest) fastest[key] = Math.min(fastest[key], next[key]);
    }
  } finally {
    restorePriority?.();
  }
}
