// @vitest-environment happy-dom
/** The focus timer panel and the store that keeps it running, on a fake clock. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { focusTimerLabels, pauseFocusTimer, skipFocusTimerPhase } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FocusTimerClock } from "../src/components/FocusTimerClock";
import { FocusTimerPanel, type FocusTimerPanelProps } from "../src/components/FocusTimerPanel";
import {
  beginFocusTimer,
  clearFocusTimer,
  focusTimerAgendaItem,
  getFocusTimerSession,
  setFocusTimerNotice,
  subscribeFocusTimer,
  updateFocusTimer,
} from "../src/store/focusTimer";

const MIN = 60_000;
/** Blocks of 23 and 22 minutes with a short break of 5. */
const PLAN = {
  plannedMinutes: 45,
  agenda: [
    { fullName: "acme/one", endOffsetMinutes: 20 },
    { fullName: "acme/two", endOffsetMinutes: 45 },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-05T09:00:00Z") });
});
afterEach(() => {
  cleanup();
  clearFocusTimer();
  setFocusTimerNotice(null);
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const show = (props: Partial<FocusTimerPanelProps> = {}) =>
  render(<FocusTimerPanel locale="en" plan={PLAN} {...props} />);
const press = (id: string) => fireEvent.click(screen.getByTestId(`focus-timer-${id}`));
const text = (id: string) => screen.getByTestId(`focus-timer-${id}`).textContent;
const status = () => screen.getByTestId("focus-timer").dataset.status;

describe("focus timer panel", () => {
  it("offers the plan before the start and says nothing yet", () => {
    show();
    expect(status()).toBe("idle");
    expect(text("phase")).toBe("2 focus blocks · 45 min reading · 5 min breaks");
    expect(text("clock")).toBe("23:00");
    expect(text("status")).toBe("");
    expect(screen.queryByTestId("focus-timer-skip")).toBeNull();
  });

  it("stays away when the plan is empty", () => {
    const { container } = show({ plan: { plannedMinutes: 0, agenda: [] } });
    expect(container.innerHTML).toBe("");
  });

  it("runs through focus, break and focus to a summary", () => {
    show();
    press("primary");
    pass(MIN + 1000);
    expect(text("clock")).toBe("21:59");
    pass(22 * MIN);
    expect(status()).toBe("ready");
    expect(text("phase")).toBe("Short break");
    expect(text("primary")).toBe("Start break");
    expect(text("status")).toBe("Focus block 1 of 2 is over. Short break, 5 min, ready to start.");
    pass(30 * MIN);
    expect(text("clock")).toBe("5:00");
    press("primary");
    pass(5 * MIN);
    press("primary");
    pass(22 * MIN);
    expect(status()).toBe("finished");
    expect(screen.getByTestId("focus-timer-summary").textContent).toBe(
      "Reading45:00Breaks5:00Blocks completed2 of 2Of the plan100%",
    );
    expect(text("status")).toBe("Focus timer finished.");
    press("primary");
    expect(status()).toBe("idle");
  });

  it("pauses, resumes, resets and skips", () => {
    show();
    press("primary");
    pass(3 * MIN);
    press("primary");
    expect(text("primary")).toBe("Resume");
    pass(60 * MIN);
    expect(text("clock")).toBe("20:00");
    press("primary");
    pass(MIN);
    expect(text("clock")).toBe("19:00");
    press("reset");
    expect(text("clock")).toBe("23:00");
    expect(status()).toBe("ready");
    press("skip");
    expect(text("phase")).toBe("Short break");
    expect(text("skip")).toBe("Skip break");
    press("skip");
    expect(text("phase")).toBe("Focus block 2 of 2");
  });

  it("finishes early with the time that was read", () => {
    show();
    press("primary");
    pass(4 * MIN + 30_000);
    press("finish");
    expect(screen.getByTestId("focus-timer-summary").textContent).toContain("Reading4:30");
    expect(screen.getByTestId("focus-timer-summary").textContent).toContain("0 of 2");
  });

  it("changes the spoken text only every five minutes", () => {
    show();
    press("primary");
    const spoken = new Set<string | null>();
    const progress = new Set<string | null>();
    for (let second = 0; second < 22 * 60; second += 1) {
      pass(1000);
      spoken.add(text("status"));
      progress.add(screen.getByTestId("focus-timer-progress").getAttribute("aria-valuenow"));
    }
    expect([...spoken].map((line) => Number(/(\d+) min/.exec(line!)![1]))).toEqual([23, 20, 15, 10, 5, 1]);
    expect(progress.size).toBeLessThanOrEqual(20);
    // The countdown itself is a timer, which screen readers do not read out on every change.
    expect(screen.getByRole("timer").getAttribute("aria-live")).toBeNull();
  });

  it("keeps the keyboard focus on a button through every change", () => {
    show();
    const primary = screen.getByTestId("focus-timer-primary");
    primary.focus();
    press("primary");
    press("primary");
    expect(document.activeElement).toBe(primary);
    screen.getByTestId("focus-timer-finish").focus();
    press("finish");
    expect(document.activeElement).toBe(primary);
    expect(primary.textContent).toBe("New timer");
  });

  it("does not take the focus from elsewhere when the time runs out", () => {
    render(
      <>
        <input data-testid="other" />
        <FocusTimerPanel locale="en" plan={{ plannedMinutes: 10, agenda: [] }} />
      </>,
    );
    press("primary");
    screen.getByTestId("other").focus();
    pass(10 * MIN);
    expect(status()).toBe("finished");
    expect(document.activeElement).toBe(screen.getByTestId("other"));
  });

  it("names the project of the plan for the reading time so far", () => {
    const opened: string[] = [];
    show({ onOpenRepo: (name) => opened.push(name) });
    expect(screen.queryByTestId("focus-timer-current")).toBeNull();
    press("primary");
    expect(text("current")).toBe("acme/one");
    pass(20 * MIN);
    expect(text("current")).toBe("acme/two");
    press("current");
    expect(opened).toEqual(["acme/two"]);
    press("skip");
    expect(screen.queryByTestId("focus-timer-current")).toBeNull();
  });

  it("keeps its own plan when the reader changes the budget", () => {
    const { rerender } = show();
    press("primary");
    rerender(<FocusTimerPanel locale="en" plan={{ plannedMinutes: 15, agenda: [] }} />);
    expect(text("clock")).toBe("23:00");
    expect(text("current")).toBe("acme/one");
  });

  it.each(["zh-TW", "zh-CN", "en", "ja", "ko", "fr"])("speaks %s", (locale) => {
    const labels = focusTimerLabels(locale);
    show({ locale });
    expect(screen.getByRole("region", { name: labels.title })).toBeTruthy();
    press("primary");
    for (const name of [labels.pause, labels.reset, labels.skip.focus, labels.finish]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    expect(text("status")).toContain(labels.phase.focus(1, 2));
  });
});

describe("the timer behind the panel", () => {
  it("keeps running without a panel and notifies through the last one", () => {
    const notes: string[] = [];
    const { unmount } = render(
      <StrictMode>
        <FocusTimerPanel locale="en" plan={PLAN} onNotify={(note) => notes.push(note)} />
      </StrictMode>,
    );
    press("primary");
    pass(10 * MIN);
    unmount();
    pass(13 * MIN);
    expect(notes).toEqual(["Focus block 1 of 2 is over. Short break, 5 min, ready to start."]);
    show({ onNotify: (note) => notes.push(note) });
    expect(text("phase")).toBe("Short break");
    press("primary");
    pass(5 * MIN);
    // The panel is back, so its live region speaks and no notice is needed.
    expect(notes).toHaveLength(1);
    expect(text("status")).toContain("Short break is over.");
  });

  it("does not notify about a step the reader takes", () => {
    const notice = vi.fn();
    beginFocusTimer(PLAN);
    setFocusTimerNotice(notice);
    updateFocusTimer(skipFocusTimerPhase);
    expect(notice).not.toHaveBeenCalled();
  });

  it("does not drift when ticks come late", () => {
    beginFocusTimer(PLAN);
    // A throttled tab: the clock moves on, the timers do not fire.
    vi.setSystemTime(Date.now() + 90_500);
    updateFocusTimer(pauseFocusTimer);
    expect(getFocusTimerSession()!.timer.elapsedMs).toBe(90_500);
  });

  it("drops a step for a phase that ended just before it", () => {
    beginFocusTimer(PLAN);
    vi.setSystemTime(Date.now() + 23 * MIN);
    updateFocusTimer(skipFocusTimerPhase);
    const { history, status: now } = getFocusTimerSession()!.timer;
    expect(history.map((record) => record.outcome)).toEqual(["completed"]);
    expect(now).toBe("ready");
  });

  it("survives a clock that is set back", () => {
    beginFocusTimer(PLAN);
    act(() => void vi.advanceTimersByTime(MIN));
    vi.setSystemTime(Date.now() - 60 * MIN);
    act(() => void vi.advanceTimersByTime(MIN));
    const { elapsedMs } = getFocusTimerSession()!.timer;
    expect(elapsedMs).toBeGreaterThanOrEqual(2 * MIN - 1000);
    expect(elapsedMs).toBeLessThanOrEqual(2 * MIN);
  });

  it("stops waking up when nothing runs", () => {
    beginFocusTimer(PLAN);
    expect(vi.getTimerCount()).toBe(1);
    updateFocusTimer(pauseFocusTimer);
    expect(vi.getTimerCount()).toBe(0);
    beginFocusTimer(PLAN);
    clearFocusTimer();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start without anything to read", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFocusTimer(listener);
    beginFocusTimer({ plannedMinutes: Number.NaN, agenda: [] });
    unsubscribe();
    expect(getFocusTimerSession()).toBeNull();
    expect(listener).not.toHaveBeenCalled();
  });

  it("stays on the last project once the plan is read, and has none without an agenda", () => {
    beginFocusTimer({ plannedMinutes: 30, agenda: [{ fullName: "acme/one", endOffsetMinutes: 10 }] });
    act(() => void vi.advanceTimersByTime(20 * MIN));
    expect(focusTimerAgendaItem(getFocusTimerSession()!)?.fullName).toBe("acme/one");
    expect(focusTimerAgendaItem({ ...getFocusTimerSession()!, agenda: [] })).toBeUndefined();
  });

  it("shows the time left beside the planner button until the session is over", () => {
    const { container } = render(<FocusTimerClock />);
    expect(container.textContent).toBe("");
    act(() => beginFocusTimer({ plannedMinutes: 10, agenda: [] }));
    pass(MIN);
    expect(container.textContent).toBe("9:00");
    pass(9 * MIN);
    expect(container.textContent).toBe("");
  });
});

describe("source rules", () => {
  it.each(["components/FocusTimerPanel.tsx", "components/FocusTimerClock.tsx", "store/focusTimer.ts"])(
    "%s has no raw HTML, fixed colour, sound or stored data",
    (file) => {
      const source = readFileSync(resolve(import.meta.dirname, "../src", file), "utf8");
      expect(source).not.toMatch(/dangerouslySetInnerHTML|#[0-9a-fA-F]{3,8}\b|rgba?\(/);
      expect(source).not.toMatch(/Audio|localStorage|sessionStorage|indexedDB/);
    },
  );
});
