import { describe, expect, it } from "vitest";
import {
  FOCUS_TIMER_MAX_MINUTES,
  advanceFocusTimer,
  createFocusTimer,
  currentFocusTimerPhase,
  finishFocusTimer,
  focusTimerAnnouncement,
  focusTimerCheckpointMinutes,
  focusTimerFocusMs,
  focusTimerLabels,
  focusTimerPhaseLabel,
  focusTimerProgress,
  focusTimerRemainingMs,
  formatFocusTimerClock,
  pauseFocusTimer,
  resetFocusTimerPhase,
  resumeFocusTimer,
  skipFocusTimerPhase,
  startFocusTimer,
  suggestFocusTimerPhases,
  summarizeFocusTimer,
  type FocusTimerState,
} from "../src/index.ts";

const MIN = 60_000;
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const shape = (minutes: number) =>
  suggestFocusTimerPhases(minutes).map(({ kind, durationMs }) => `${kind}:${durationMs / MIN}`);
/** Two blocks of 23 and 22 minutes with a short break between them. */
const timer = () => createFocusTimer(suggestFocusTimerPhases(45));
const running = () => startFocusTimer(timer());
/** Runs the current phase to its end. */
const complete = (state: FocusTimerState) => advanceFocusTimer(startFocusTimer(state), 500 * MIN);

describe("suggested cadence", () => {
  it("keeps a short plan in one block without a break", () => {
    expect(shape(10)).toEqual(["focus:10"]);
    expect(shape(35)).toEqual(["focus:35"]);
  });

  it("splits a longer plan evenly with short breaks between the blocks", () => {
    expect(shape(45)).toEqual(["focus:23", "short_break:5", "focus:22"]);
    expect(shape(60)).toEqual(["focus:30", "short_break:5", "focus:30"]);
  });

  it("gives a long break after every fourth block, and never ends on a break", () => {
    const kinds = suggestFocusTimerPhases(240).map((phase) => phase.kind);
    expect(kinds.filter((kind) => kind !== "focus")).toEqual([
      "short_break", "short_break", "short_break", "long_break",
      "short_break", "short_break", "short_break", "long_break",
      "short_break",
    ]);
    expect(kinds.at(-1)).toBe("focus");
  });

  it("adds up to the planned minutes for every plan length", () => {
    for (let minutes = 1; minutes <= FOCUS_TIMER_MAX_MINUTES; minutes += 1) {
      const blocks = suggestFocusTimerPhases(minutes).filter((phase) => phase.kind === "focus");
      expect(blocks.reduce((sum, phase) => sum + phase.durationMs, 0)).toBe(minutes * MIN);
      for (const { durationMs } of blocks) expect(durationMs).toBeLessThanOrEqual(38 * MIN);
    }
  });

  it("has nothing to time without a usable plan, and caps an endless one", () => {
    for (const bad of [0, -5, 0.2, Number.NaN, Number.POSITIVE_INFINITY]) expect(shape(bad)).toEqual([]);
    expect(suggestFocusTimerPhases(1e9)).toEqual(suggestFocusTimerPhases(FOCUS_TIMER_MAX_MINUTES));
  });
});

describe("state machine", () => {
  it("runs focus, break and focus, and waits for the reader before each phase", () => {
    let state = timer();
    const seen: string[] = [];
    while (state.status !== "finished") {
      expect(state.status).toBe("ready");
      seen.push(currentFocusTimerPhase(state)!.kind);
      state = complete(state);
    }
    expect(seen).toEqual(["focus", "short_break", "focus"]);
    expect(currentFocusTimerPhase(state)).toBeNull();
    expect(focusTimerRemainingMs(state)).toBe(0);
    expect(focusTimerProgress(state)).toBe(1);
  });

  it("only moves while it is running", () => {
    expect(advanceFocusTimer(timer(), MIN).elapsedMs).toBe(0);
    const paused = pauseFocusTimer(advanceFocusTimer(running(), MIN));
    expect(advanceFocusTimer(paused, MIN)).toBe(paused);
    expect(advanceFocusTimer(resumeFocusTimer(paused), MIN).elapsedMs).toBe(2 * MIN);
  });

  it("gives the same result for one large step and many small ones", () => {
    let small = running();
    for (let i = 0; i < 1000; i += 1) small = advanceFocusTimer(small, 997);
    expect(small).toEqual(advanceFocusTimer(running(), 997_000));
  });

  it("drops the time past the end of a phase", () => {
    const state = advanceFocusTimer(running(), 9 * 60 * MIN);
    expect(state).toMatchObject({ status: "ready", elapsedMs: 0 });
    expect(state.history).toEqual([
      { kind: "focus", durationMs: 23 * MIN, spentMs: 23 * MIN, outcome: "completed" },
    ]);
  });

  it("ignores time that cannot be right", () => {
    const state = advanceFocusTimer(running(), MIN);
    for (const bad of [0, -MIN, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(advanceFocusTimer(state, bad)).toBe(state);
    }
  });

  it("resets the current phase and keeps the ones that are over", () => {
    const second = advanceFocusTimer(startFocusTimer(complete(timer())), 2 * MIN);
    const reset = resetFocusTimerPhase(second);
    expect(reset).toMatchObject({ status: "ready", elapsedMs: 0 });
    expect(reset.history).toBe(second.history);
    expect(resetFocusTimerPhase(reset)).toBe(reset);
  });

  it("skips to the next phase from any state and counts the time already spent", () => {
    const state = skipFocusTimerPhase(advanceFocusTimer(running(), 4 * MIN));
    expect(state.status).toBe("ready");
    expect(state.history[0]).toMatchObject({ outcome: "skipped", spentMs: 4 * MIN });
    const last = skipFocusTimerPhase(skipFocusTimerPhase(state));
    expect(last.status).toBe("finished");
    expect(skipFocusTimerPhase(last)).toBe(last);
  });

  it("finishes early and keeps the partial block", () => {
    const state = finishFocusTimer(pauseFocusTimer(advanceFocusTimer(running(), 4 * MIN)));
    expect(state.status).toBe("finished");
    expect(state.history).toEqual([
      { kind: "focus", durationMs: 23 * MIN, spentMs: 4 * MIN, outcome: "stopped" },
    ]);
    expect(finishFocusTimer(state)).toBe(state);
    expect(finishFocusTimer(timer()).history).toEqual([]);
  });

  it("ignores a step that does not fit the state", () => {
    const ready = timer();
    expect(pauseFocusTimer(ready)).toBe(ready);
    expect(resumeFocusTimer(ready)).toBe(ready);
    const active = startFocusTimer(ready);
    expect(startFocusTimer(active)).toBe(active);
    expect(resumeFocusTimer(active)).toBe(active);
    const over = finishFocusTimer(active);
    for (const step of [startFocusTimer, pauseFocusTimer, resumeFocusTimer, resetFocusTimerPhase]) {
      expect(step(over)).toBe(over);
    }
  });

  it("never changes the state it is given", () => {
    const freeze = (state: FocusTimerState) => {
      Object.freeze(state.history);
      Object.freeze(state.phases);
      return Object.freeze(state);
    };
    const state = freeze(advanceFocusTimer(freeze(startFocusTimer(freeze(timer()))), MIN));
    expect(() => {
      for (const step of [pauseFocusTimer, resetFocusTimerPhase, skipFocusTimerPhase, finishFocusTimer]) step(state);
      advanceFocusTimer(state, 60 * MIN);
    }).not.toThrow();
  });

  it("leaves out phases without a usable length", () => {
    const phase = (durationMs: number) => ({ kind: "focus" as const, durationMs });
    expect(createFocusTimer([phase(Number.NaN), phase(-1), phase(0), phase(MIN)]).phases).toHaveLength(1);
    expect(createFocusTimer([phase(Number.POSITIVE_INFINITY)]).status).toBe("finished");
  });
});

describe("readings", () => {
  it("keeps progress and remaining time in range", () => {
    const half = advanceFocusTimer(running(), 11.5 * MIN);
    expect(focusTimerProgress(half)).toBe(0.5);
    expect(focusTimerRemainingMs(half)).toBe(11.5 * MIN);
    const broken = { ...half, elapsedMs: 99 * MIN };
    expect(focusTimerProgress(broken)).toBe(1);
    expect(focusTimerRemainingMs(broken)).toBe(0);
    expect(focusTimerProgress({ ...half, elapsedMs: -MIN })).toBe(0);
  });

  it("changes the checkpoint every five minutes and for the last minute", () => {
    const seen: number[] = [];
    let state = running();
    while (state.history.length === 0) {
      const value = focusTimerCheckpointMinutes(state);
      if (seen.at(-1) !== value) seen.push(value);
      // The spoken value is never less than what is left.
      expect(value * MIN).toBeGreaterThanOrEqual(focusTimerRemainingMs(state));
      state = advanceFocusTimer(state, 1000);
    }
    expect(seen).toEqual([23, 20, 15, 10, 5, 1]);
  });

  it("formats the clock and rounds a started second up", () => {
    expect([0, 1, 59_001, 7000, 25 * MIN, 75 * MIN].map(formatFocusTimerClock)).toEqual([
      "0:00", "0:01", "1:00", "0:07", "25:00", "75:00",
    ]);
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(formatFocusTimerClock(bad)).toBe("0:00");
  });

  it("sums up reading and breaks, also for the phase that is still running", () => {
    let state = complete(timer());
    state = skipFocusTimerPhase(advanceFocusTimer(startFocusTimer(state), 2 * MIN));
    state = advanceFocusTimer(startFocusTimer(state), 10 * MIN);
    expect(focusTimerFocusMs(state)).toBe(33 * MIN);
    const summary = {
      focusMs: 33 * MIN,
      plannedFocusMs: 45 * MIN,
      breakMs: 2 * MIN,
      completedBlocks: 1,
      plannedBlocks: 2,
      focusPercent: 73,
    };
    expect(summarizeFocusTimer(state)).toEqual(summary);
    expect(summarizeFocusTimer(finishFocusTimer(state))).toEqual(summary);
    expect(summarizeFocusTimer(complete(complete(complete(timer())))).focusPercent).toBe(100);
    expect(summarizeFocusTimer(createFocusTimer([])).focusPercent).toBe(0);
  });
});

describe("copy", () => {
  it("fills every label in five languages, and only English repeats English", () => {
    const flat = (locale: string) =>
      Object.entries(focusTimerLabels(locale)).flatMap(([key, value]): [string, string][] => {
        if (typeof value === "string") return [[key, value]];
        if (typeof value === "function") return [[key, (value as (...args: unknown[]) => string)(2, 3, 5)]];
        return Object.entries(value).map(([sub, item]) => [
          `${key}.${sub}`,
          typeof item === "function" ? (item as (...args: unknown[]) => string)(2, 3) : String(item),
        ]);
      });
    const english = new Map(flat("en"));
    for (const locale of LOCALES) {
      const labels = flat(locale);
      expect(labels.map(([key]) => key)).toEqual([...english.keys()]);
      for (const [key, text] of labels) {
        expect(text.trim(), `${locale} ${key}`).not.toBe("");
        expect(text).not.toMatch(/undefined|\[object/);
        if (locale !== "en") expect(text, `${locale} ${key}`).not.toBe(english.get(key));
      }
    }
  });

  it("falls back to English and accepts other spellings of a locale", () => {
    for (const locale of [undefined, null, "", "fr", "__proto__"]) {
      expect(focusTimerLabels(locale)).toBe(focusTimerLabels("en"));
    }
    expect(focusTimerLabels("zh_Hant_TW")).toBe(focusTimerLabels("zh-TW"));
    expect(focusTimerLabels("ja-JP")).toBe(focusTimerLabels("ja"));
  });

  it("numbers the focus blocks and names the breaks", () => {
    const { phases } = timer();
    expect([0, 1, 2, 3].map((index) => focusTimerPhaseLabel(phases, index, "en"))).toEqual([
      "Focus block 1 of 2", "Short break", "Focus block 2 of 2", "",
    ]);
  });

  it("announces what happened and what comes next", () => {
    const say = (state: FocusTimerState) => focusTimerAnnouncement(state, "en");
    expect(say(timer())).toBe("Focus block 1 of 2, 23 min, ready to start.");
    const started = advanceFocusTimer(running(), 10 * MIN);
    expect(say(started)).toBe("Focus block 1 of 2: up to 15 min left.");
    expect(say(pauseFocusTimer(started))).toBe("Focus block 1 of 2 paused: up to 15 min left.");
    const rest = complete(timer());
    expect(say(rest)).toBe("Focus block 1 of 2 is over. Short break, 5 min, ready to start.");
    expect(say(skipFocusTimerPhase(rest))).toBe(
      "Short break skipped. Focus block 2 of 2, 22 min, ready to start.",
    );
    expect(say(finishFocusTimer(rest))).toBe("Focus timer finished.");
    expect(focusTimerAnnouncement(rest, "zh-TW")).toBe(
      "第 1 / 2 個專注時段結束。短休息，5 分鐘，準備開始。",
    );
  });
});
