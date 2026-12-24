// @vitest-environment happy-dom
/** Spaced review inside the reading queue of the running app. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
const { READING_QUEUE_STORAGE_KEY, addReadingQueueItems, setReadingQueueStatus, writeReadingQueue } =
  await import("../src/lib/readingQueue");
const { readSpacedReviews } = await import("../src/lib/spacedReviewStorage");
await preloadLazyViews();

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

beforeEach(() => {
  localStorage.clear();
  const base = createDemoState();
  store.state = {
    ...base,
    demoSeed: false,
    config: { ...base.config, uiLanguage: "en", me: "" },
  } as unknown as AsterismState;
  let queue = addReadingQueueItems([], ["acme/one", "acme/two"], daysAgo(20)).items;
  queue = setReadingQueueStatus(queue, "acme/two", "done", daysAgo(9));
  writeReadingQueue(addReadingQueueItems(queue, ["acme/new"]).items);
});
afterEach(cleanup);

async function openQueue() {
  fireEvent.click(await screen.findByTestId("open-reading-queue", {}, { timeout: 10_000 }));
  return within(await screen.findByTestId("reading-queue-drawer", {}, { timeout: 10_000 }));
}
const cards = () => screen.queryAllByTestId("spaced-review-card").map((el) => el.dataset.fullname);

describe("spaced review in the reading queue", () => {
  it("brings back saved projects, finished ones too, and remembers the grade", async () => {
    render(<App />);
    let drawer = await openQueue();
    const before = localStorage.getItem(READING_QUEUE_STORAGE_KEY);
    expect(drawer.getByTestId("spaced-review-count").textContent).toBe("2 due · 2 overdue");
    fireEvent.click(drawer.getByTestId("spaced-review-toggle"));
    expect(cards()).toEqual(["acme/one", "acme/two"]);

    fireEvent.click(document.querySelector('[data-fullname="acme/one"] [data-grade="good"]')!);
    expect(cards()).toEqual(["acme/two"]);
    expect(readSpacedReviews()).toMatchObject([{ fullName: "acme/one", reviewCount: 1, level: 1 }]);
    // The queue itself keeps its projects, stages and order.
    expect(localStorage.getItem(READING_QUEUE_STORAGE_KEY)).toBe(before);
    expect(drawer.getAllByTestId("reading-queue-item")).toHaveLength(3);

    // Closed and opened again: folded, with the grade still there.
    fireEvent.click(drawer.getByRole("button", { name: "Close reading queue" }));
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
    drawer = await openQueue();
    expect(drawer.getByTestId("spaced-review-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(drawer.getByTestId("spaced-review-count").textContent).toBe("1 due · 1 overdue");
  });

  it("does not depend on the filter of the queue and follows its projects", async () => {
    render(<App />);
    const drawer = await openQueue();
    fireEvent.click(drawer.getByTestId("spaced-review-toggle"));
    fireEvent.click(within(drawer.getByTestId("reading-queue-filters")).getByRole("button", { name: "Reading" }));
    expect(drawer.queryByTestId("reading-queue-item")).toBeNull();
    expect(cards()).toEqual(["acme/one", "acme/two"]);
    fireEvent.click(drawer.getByTestId("reading-queue-clear-completed"));
    expect(cards()).toEqual(["acme/one"]);
  });

  it("opens the project in the app", async () => {
    // One that the app knows; any other name leads to GitHub.
    writeReadingQueue(addReadingQueueItems([], ["stablyai/orca"], daysAgo(5)).items);
    render(<App />);
    const drawer = await openQueue();
    fireEvent.click(drawer.getByTestId("spaced-review-toggle"));
    fireEvent.click(within(drawer.getByTestId("spaced-review-list")).getByRole("button", { name: "stablyai/orca" }));
    expect((await screen.findByTestId("triage-drawer", {}, { timeout: 10_000 })).textContent).toContain("stablyai/orca");
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
  });

  it("is not there while the queue is empty", async () => {
    localStorage.clear();
    render(<App />);
    const drawer = await openQueue();
    expect(drawer.getByTestId("reading-queue-empty")).toBeTruthy();
    expect(drawer.queryByTestId("spaced-review-section")).toBeNull();
  });
});
