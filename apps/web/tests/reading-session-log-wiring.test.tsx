// @vitest-environment happy-dom
/** The reading log inside the reading queue of the running app. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown }));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async () => ({ status: 500, headers: {}, text: "" }),
    },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { READING_QUEUE_STORAGE_KEY, addReadingQueueItems, writeReadingQueue } = await import("../src/lib/readingQueue");
const { clearFocusTimer } = await import("../src/store/focusTimer");
const { READING_SESSION_STORAGE_KEY, getReadingSessionLog } = await import("../src/store/readingSessionLog");
await preloadLazyViews();

const MIN = 60_000;

beforeEach(() => {
  localStorage.clear();
  const base = createDemoState();
  store.state = {
    ...base,
    demoSeed: false,
    config: { ...base.config, uiLanguage: "en", me: "" },
  } as unknown as AsterismState;
  writeReadingQueue(addReadingQueueItems([], ["stablyai/orca", "slavingia/mote", "acme/one"]).items);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  clearFocusTimer();
});

async function openQueue() {
  fireEvent.click(await screen.findByTestId("open-reading-queue", {}, { timeout: 10_000 }));
  return within(await screen.findByTestId("reading-queue-drawer", {}, { timeout: 10_000 }));
}

describe("the reading log in the reading queue", () => {
  it("gets the block that the focus timer finishes and has it after the drawer was closed", async () => {
    render(<App />);
    let drawer = await openQueue();
    const queue = localStorage.getItem(READING_QUEUE_STORAGE_KEY);
    expect(drawer.getByTestId("reading-log-brief").textContent).toBe("Nothing logged yet");
    fireEvent.click(drawer.getByTestId("reading-queue-focus-session"));
    const primary = await screen.findByTestId("focus-timer-primary", {}, { timeout: 10_000 });
    const planned = screen.getAllByTestId("focus-session-item").map((el) => el.dataset.fullname);

    // An hour ago, so that the block is over when the real clock is back.
    vi.useFakeTimers({ now: Date.now() - 60 * MIN });
    fireEvent.click(primary);
    act(() => void vi.advanceTimersByTime(60 * MIN));
    vi.useRealTimers();
    const [logged] = getReadingSessionLog().sessions;
    expect(logged).toMatchObject({ mode: "focus" });
    expect(logged!.activeMinutes).toBe(logged!.plannedMinutes);
    expect(planned).toEqual(expect.arrayContaining(logged!.repos));
    expect(logged!.repos.length).toBeGreaterThan(0);

    // The drawer under the planner has heard of it, and the queue itself did not change.
    expect(drawer.getByTestId("reading-log-brief").textContent).toBe(`Last 7 days · ${logged!.activeMinutes} min`);
    expect(localStorage.getItem(READING_QUEUE_STORAGE_KEY)).toBe(queue);

    fireEvent.keyDown(screen.getByTestId("focus-session-planner-modal"), { key: "Escape" });
    fireEvent.click(drawer.getByRole("button", { name: "Close reading queue" }));
    drawer = await openQueue();
    expect(drawer.getByTestId("reading-log-toggle").getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(drawer.getByTestId("reading-log-toggle"));
    expect(drawer.getAllByTestId("reading-log-session")).toHaveLength(1);
  });

  it("is still there when the queue is empty", async () => {
    localStorage.clear();
    const startedAt = new Date(Date.now() - 30 * MIN).toISOString();
    const endedAt = new Date(Date.now() - 5 * MIN).toISOString();
    localStorage.setItem(
      READING_SESSION_STORAGE_KEY,
      JSON.stringify({ version: 1, sessions: [{ startedAt, endedAt, mode: "focus" }] }),
    );
    render(<App />);
    const drawer = await openQueue();
    expect(drawer.getByTestId("reading-queue-empty")).toBeTruthy();
    expect(drawer.getByTestId("reading-log-brief").textContent).toBe("Last 7 days · 25 min");
  });
});
