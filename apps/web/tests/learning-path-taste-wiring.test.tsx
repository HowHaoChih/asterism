// @vitest-environment happy-dom
/** Learning paths opened from the taste profile, on the state of the library. */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import type { AsterismState, Repo, SupportedLocale } from "@asterism/core";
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
const { useReadingQueue } = await import("../src/hooks/useReadingQueue");
const { ensureLocaleLoaded } = await import("../src/i18n");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { addReadingQueueItems, readReadingQueue, writeReadingQueue } = await import(
  "../src/lib/readingQueue"
);
const { publishLibrarySource } = await import("../src/store/librarySource");
const { blankRepo } = await import("../src/store/quickCapture");
const { PeopleView } = await import("../src/views/PeopleView");
const { LearningPathHost } = await import("../src/views/people/LearningPathHost");
const { usePeopleViewSlice } = await import("../src/views/viewSlices");
await preloadLazyViews();

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const noop = () => undefined;
const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  createdAt: "2020-01-01T00:00:00Z",
  pushedAt: daysAgo(2),
  license: "MIT",
  stars: 10,
  ...patch,
});

const LIBRARY = [
  repo("acme/engine", { language: "Rust", topics: ["inference", "gpu"], stars: 30_000 }),
  repo("acme/runtime", { language: "Rust", topics: ["inference"], stars: 20_000 }),
  repo("acme/seedling", { language: "Python", topics: ["inference"], stars: 40 }),
  repo("acme/database", { language: "Go", topics: ["storage"], stars: 9000 }),
];

function liveState(mine: Repo[] = LIBRARY, uiLanguage: SupportedLocale = "en"): AsterismState {
  const base = createDemoState();
  // Somebody else's star must not end up in the reader's path.
  const all = [...mine, repo("acme/not-mine", { topics: ["inference"], stars: 50_000 })];
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "", uiLanguage },
    repos: Object.fromEntries(all.map((item) => [item.fullName, item])),
    decisions: Object.fromEntries(
      mine.map(({ fullName }) => [
        fullName,
        { repo: fullName, decision: "keep", decidedAt: daysAgo(1) },
      ]),
    ),
  } as unknown as AsterismState;
}

function People({ state, locale = "en" }: { state: AsterismState; locale?: SupportedLocale }) {
  return (
    <PeopleView
      slice={usePeopleViewSlice(state)}
      locale={locale}
      affinities={[]}
      reflecting={false}
      onAddTastemaker={() => true}
      onRemoveTastemaker={noop}
      onUpdateWeight={noop}
      onDismissSuggestion={noop}
      onRestoreExcluded={noop}
      onRefreshTasteMemory={noop}
      onTogglePreference={noop}
      onAddPreference={noop}
      onRemovePreference={noop}
    />
  );
}

function showTaste(state: AsterismState, locale?: SupportedLocale) {
  publishLibrarySource(state);
  render(<People state={state} locale={locale} />);
  fireEvent.click(screen.getAllByRole("tab")[2]!);
}

async function openPath() {
  const opener = screen.getByTestId("open-learning-path");
  opener.focus();
  fireEvent.click(opener);
  return within(await screen.findByTestId("learning-path-dialog"));
}

async function openPathInApp() {
  store.state = liveState();
  render(<App />);
  fireEvent.click(await screen.findByTestId("nav-people", {}, { timeout: 10_000 }));
  fireEvent.click(await screen.findByRole("tab", { name: /taste/i }));
  return openPath();
}

const steps = () =>
  screen.getAllByTestId("learning-path-step").map((step) => /acme\/[a-z-]+/.exec(step.textContent!)![0]);
const topic = () => screen.getByTestId("learning-path-topic").textContent;
const queue = () => readReadingQueue().map((item) => item.fullName);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("learning path in the taste tab", () => {
  it("opens on the strongest topic and still offers the whole library", async () => {
    showTaste(liveState());
    const dialog = await openPath();
    expect(topic()).toBe("inference");
    expect(steps().sort()).toEqual(["acme/engine", "acme/runtime", "acme/seedling"]);
    fireEvent.change(dialog.getByRole("combobox", { name: "Build from" }), {
      target: { value: "library" },
    });
    expect(steps()).toContain("acme/database");
    expect(steps()).not.toContain("acme/not-mine");
  });

  it("skips a topic that only has archived projects", async () => {
    const retired = ["a", "b", "c", "d"].map((name) =>
      repo(`acme/old-${name}`, { topics: ["abandoned"], archived: true }),
    );
    showTaste(liveState([...retired, ...LIBRARY]));
    await openPath();
    expect(topic()).toBe("inference");
  });

  it("falls back to the library when no topic has two projects", async () => {
    showTaste(liveState([LIBRARY[0]!, LIBRARY[3]!]));
    await openPath();
    expect(topic()).toBe("My starred library");
    expect(steps().sort()).toEqual(["acme/database", "acme/engine"]);
  });

  it("offers no path without topics, and none outside the taste tab", () => {
    showTaste(liveState([]));
    expect(screen.queryByTestId("open-learning-path")).toBeNull();
    cleanup();
    showTaste(liveState());
    fireEvent.click(screen.getAllByRole("tab")[0]!);
    expect(screen.queryByTestId("open-learning-path")).toBeNull();
  });

  it("returns the focus to its button", async () => {
    showTaste(liveState());
    await openPath();
    fireEvent.keyDown(screen.getByTestId("learning-path-dialog"), { key: "Escape" });
    expect(screen.queryByTestId("learning-path-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-learning-path"));
  });

  it.each([
    ["zh-TW", "產生學習路徑", "學習路徑工作室"],
    ["zh-CN", "生成学习路径", "学习路径工作室"],
    ["en", "Build a learning path", "Learning path studio"],
    ["ja", "学習パスを作成", "学習パススタジオ"],
    ["ko", "학습 경로 만들기", "학습 경로 스튜디오"],
  ] as const)("speaks %s", async (locale, label, title) => {
    await ensureLocaleLoaded(locale);
    showTaste(liveState(), locale);
    expect(screen.getByTestId("open-learning-path").textContent).toBe(label);
    await openPath();
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
  });
});

describe("learning path host", () => {
  it("speaks English for any other language", async () => {
    publishLibrarySource(liveState());
    render(<LearningPathHost locale={"fr" as SupportedLocale} tasteTopics={[]} onClose={noop} />);
    expect(screen.getByRole("dialog", { name: "Learning path studio" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Build from" })).toBeTruthy();
  });
});

describe("learning path in the running app", () => {
  it("adds a stage to the queue the app already shows, and loses nothing later", async () => {
    writeReadingQueue(addReadingQueueItems([], ["acme/runtime"]).items);
    const dialog = await openPathInApp();
    fireEvent.click(dialog.getByTestId("learning-path-queue-core"));
    expect(dialog.getByTestId("learning-path-queued").textContent).toBe(
      "Added: 1. Already in the queue: 1.",
    );
    expect(queue()).toEqual(["acme/engine", "acme/runtime"]);

    fireEvent.keyDown(screen.getByTestId("learning-path-dialog"), { key: "Escape" });
    fireEvent.click(screen.getByTestId("open-reading-queue"));
    const drawer = within(await screen.findByTestId("reading-queue-drawer"));
    expect(drawer.getAllByTestId("reading-queue-item")).toHaveLength(2);
    // A change by the drawer builds on the new project instead of overwriting it.
    fireEvent.click(drawer.getAllByRole("button", { name: /remove/i })[1]!);
    expect(queue()).toEqual(["acme/engine"]);
  });

  it("closes the path and opens the chosen project", async () => {
    const dialog = await openPathInApp();
    fireEvent.click(dialog.getByRole("button", { name: /acme\/engine/ }));
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/engine");
    expect(screen.queryByTestId("learning-path-dialog")).toBeNull();
  });
});

describe("two mounted reading queues", () => {
  it("stay in step, also after one of them is gone", () => {
    const first = renderHook(() => useReadingQueue());
    const second = renderHook(() => useReadingQueue());
    const add = (name: string) => (items: Parameters<typeof addReadingQueueItems>[0]) =>
      addReadingQueueItems(items, [name]).items;
    act(() => second.result.current.update(add("acme/one")));
    act(() => first.result.current.update(add("acme/two")));
    expect(second.result.current.items.map((item) => item.fullName)).toEqual(["acme/two", "acme/one"]);
    second.unmount();
    act(() => first.result.current.update(add("acme/three")));
    expect(queue()).toEqual(["acme/three", "acme/two", "acme/one"]);
  });
});
