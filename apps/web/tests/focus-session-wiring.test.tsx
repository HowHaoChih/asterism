// @vitest-environment happy-dom
/** The focus session planner inside the reading queue. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, ReleaseRadarItem, Repo } from "@asterism/core";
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
const { addReadingQueueItems, setReadingQueueStatus, upsertReadingQueueItem, writeReadingQueue } =
  await import("../src/lib/readingQueue");
const { blankRepo } = await import("../src/store/quickCapture");
const { focusCandidates } = await import("../src/components/FocusSessionHost");
const { clearFocusTimer } = await import("../src/store/focusTimer");
const { READING_QUEUE_LOCALES, READING_QUEUE_STRINGS, ReadingQueueDrawer } = await import(
  "../src/components/ReadingQueueDrawer"
);
await preloadLazyViews();

const PRIVATE_GOAL = "do not tell anyone about this one";
const NOW = Date.now();
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const repo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  createdAt: "2020-01-01T00:00:00Z",
  pushedAt: daysAgo(2),
  stars: 10,
  ...patch,
});
const release = (fullName: string, patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem => ({
  fullName,
  tagName: "v1.2.1",
  name: "v1.2.1",
  publishedAt: daysAgo(3),
  url: `https://github.com/${fullName}/releases/tag/v1.2.1`,
  isPrerelease: false,
  previousTag: "v1.2.0",
  impact: "patch",
  isMajorVersion: false,
  hasBreakingChanges: false,
  excerpt: "Small fixes.",
  isNewSinceLastCheck: true,
  ...patch,
});

// Reading times: script 10, fresh 20, engine 45, giant 50 minutes.
const REPOS = [
  repo("acme/script", { language: "Shell" }),
  repo("acme/fresh", { language: "TypeScript" }),
  repo("acme/engine", { language: "Rust", stars: 30_000 }),
  repo("acme/giant", { language: "C++", stars: 30_000 }),
  repo("acme/finished", { language: "Go" }),
  repo("acme/retired", { language: "Go", archived: true }),
];

let written: string[];
let files: { name: string; blob: Blob }[];

beforeEach(() => {
  localStorage.clear();
  written = [];
  files = [];
  vi.spyOn(navigator, "clipboard", "get").mockReturnValue({
    writeText: async (text: string) => void written.push(text),
  } as unknown as Clipboard);
  let last: Blob;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    last = blob as Blob;
    return "blob:test";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    files.push({ name: this.download, blob: last });
  });

  const base = createDemoState();
  store.state = {
    ...base,
    demoSeed: false,
    config: { ...base.config, uiLanguage: "en", me: "" },
    repos: { ...base.repos, ...Object.fromEntries(REPOS.map((item) => [item.fullName, item])) },
    releaseRadar: { items: [release("acme/fresh")], seen: {}, lastCheckedAt: daysAgo(0) },
  } as unknown as AsterismState;
  let queue = addReadingQueueItems([], REPOS.map((item) => item.fullName)).items;
  queue = setReadingQueueStatus(queue, "acme/finished", "done");
  queue = upsertReadingQueueItem(queue, { fullName: "acme/engine", goalNote: PRIVATE_GOAL });
  writeReadingQueue(queue);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  clearFocusTimer();
  vi.restoreAllMocks();
});

async function openPlanner() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  fireEvent.click(screen.getByTestId("open-reading-queue"));
  fireEvent.click(await screen.findByTestId("reading-queue-focus-session"));
  // The planner is a lazy chunk; a loaded machine needs more than the default second.
  return within(await screen.findByTestId("focus-session-planner-modal", {}, { timeout: 10_000 }));
}
type Planner = Awaited<ReturnType<typeof openPlanner>>;
const agenda = () => screen.queryAllByTestId("focus-session-item").map((el) => el.dataset.fullname);
const stat = (planner: Planner, key: string) =>
  planner.getByTestId(`focus-session-stat-${key}`).querySelector("dd")!.textContent;
const pickBudget = (planner: Planner, minutes: number) =>
  fireEvent.click(planner.getByRole("button", { name: `${minutes} min` }));
const pickMode = (planner: Planner, name: string) => fireEvent.click(planner.getByRole("button", { name }));

describe("focus session in the reading queue", () => {
  it("plans the queue again for every budget and never runs over it", async () => {
    const planner = await openPlanner();
    expect(planner.getByRole("button", { name: "45 min" }).getAttribute("aria-pressed")).toBe("true");
    expect(stat(planner, "candidates")).toBe("4");
    expect(stat(planner, "skippedDone")).toBe("1");
    expect(stat(planner, "skippedArchived")).toBe("1");
    const counts = [15, 30, 45, 60, 90, 120].map((minutes) => {
      pickBudget(planner, minutes);
      expect(planner.getByRole("button", { name: `${minutes} min` }).getAttribute("aria-pressed")).toBe("true");
      expect(Number(stat(planner, "planned")) + Number(stat(planner, "remaining"))).toBe(minutes);
      return agenda().length;
    });
    expect(counts[0]).toBe(1);
    expect(counts.at(-1)).toBeGreaterThan(1);
    pickBudget(planner, 15);
    expect(agenda()).toEqual(["acme/script"]);
  });

  it("orders the agenda by the chosen mode", async () => {
    const planner = await openPlanner();
    pickBudget(planner, 120);
    const first = ["Balanced", "Quick wins", "Deep dive", "Fresh releases"].map((mode) => {
      pickMode(planner, mode);
      return agenda()[0];
    });
    expect(first[1]).toBe("acme/script");
    expect(first[2]).toBe("acme/engine");
    // The radar saw a new version of this one.
    expect(first[3]).toBe("acme/fresh");
  });

  it("opens the first project and closes the planner and the queue", async () => {
    const planner = await openPlanner();
    pickMode(planner, "Quick wins");
    fireEvent.click(planner.getByTestId("focus-session-start-first"));
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/script");
    expect(screen.queryByTestId("focus-session-planner-modal")).toBeNull();
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
  });

  it("opens any project of the agenda", async () => {
    const planner = await openPlanner();
    pickMode(planner, "Fresh releases");
    fireEvent.click(planner.getByRole("button", { name: "acme/fresh" }));
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/fresh");
  });

  it("copies and downloads the plan without the research goal", async () => {
    const planner = await openPlanner();
    pickBudget(planner, 120);
    pickMode(planner, "Deep dive");
    fireEvent.click(planner.getByTestId("focus-session-copy"));
    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toMatch(/^# Focus session plan\n/);
    expect(written[0]).toContain("https://github.com/acme/engine");
    expect(written[0]).not.toContain(PRIVATE_GOAL);
    fireEvent.click(planner.getByTestId("focus-session-download"));
    expect(files[0]!.name).toBe("asterism-focus-deep_dive-120m.md");
    expect(await files[0]!.blob.text()).toBe(written[0]);
  });

  it("closes on Escape and leaves the queue open", async () => {
    await openPlanner();
    fireEvent.keyDown(screen.getByTestId("focus-session-planner-modal"), { key: "Escape" });
    expect(screen.queryByTestId("focus-session-planner-modal")).toBeNull();
    expect(screen.getByTestId("reading-queue-drawer")).toBeTruthy();
  });

  it("has nothing to plan in an empty queue, and a name in all five languages", () => {
    const noop = () => {};
    render(<ReadingQueueDrawer open items={[]} onSetStatus={noop} onReorder={noop} onRemove={noop} onClose={noop} />);
    expect(screen.queryByTestId("reading-queue-focus-session")).toBeNull();
    for (const locale of READING_QUEUE_LOCALES) {
      expect(READING_QUEUE_STRINGS[locale].focusSession).toBeTruthy();
    }
  });
});

describe("focus timer in the planner", () => {
  const MIN = 60_000;
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("runs on while a project is open, tells the reader, and is there again later", async () => {
    const planner = await openPlanner();
    pickBudget(planner, 60);
    const minutes = Number(stat(planner, "planned"));
    const names = agenda();
    expect(planner.getByTestId("focus-timer-phase").textContent).toContain(`${minutes} min reading`);
    vi.useFakeTimers();
    fireEvent.click(planner.getByTestId("focus-timer-primary"));
    expect(planner.getByTestId("focus-timer-current").textContent).toBe(names[0]);
    // A new plan does not touch the session that runs.
    const before = planner.getByTestId("focus-timer-clock").textContent;
    pickBudget(planner, 15);
    expect(planner.getByTestId("focus-timer-clock").textContent).toBe(before);

    fireEvent.click(planner.getByTestId("focus-timer-current"));
    expect(screen.queryByTestId("reading-queue-drawer")).toBeNull();
    pass(45 * MIN);
    pass(MIN);
    expect(screen.getByTestId("toast-region").textContent).toContain(
      "Focus block 1 of 2 is over. Short break, 5 min, ready to start.",
    );
    vi.useRealTimers();

    // The notice waits for the reader and leaves when they come back to the queue.
    fireEvent.click(screen.getByTestId("open-reading-queue"));
    expect(screen.getByTestId("toast-region").textContent).toBe("");
    const button = await screen.findByTestId("reading-queue-focus-session");
    expect(button.textContent).toBe("Focus session5:00");
    fireEvent.click(button);
    expect((await screen.findByTestId("focus-timer")).dataset.phase).toBe("short_break");
  });

  it("keeps a way back to the timer when the queue is emptied", async () => {
    const planner = await openPlanner();
    fireEvent.click(planner.getByTestId("focus-timer-primary"));
    fireEvent.keyDown(screen.getByTestId("focus-session-planner-modal"), { key: "Escape" });
    for (const { fullName } of REPOS) {
      fireEvent.click(screen.getByRole("button", { name: `Remove ${fullName} from the reading queue` }));
    }
    expect(screen.getByTestId("reading-queue-empty")).toBeTruthy();
    fireEvent.click(screen.getByTestId("reading-queue-focus-session"));
    fireEvent.click(await screen.findByTestId("focus-timer-finish"));
    expect(screen.getByTestId("focus-timer-summary")).toBeTruthy();
    // Without a plan there is nothing to start again.
    fireEvent.click(screen.getByTestId("focus-timer-primary"));
    expect(screen.queryByTestId("focus-timer")).toBeNull();
  });
});

describe("what the planner learns about a queued project", () => {
  const item = (fullName: string) => addReadingQueueItems([], [fullName]).items;
  const sourceWith = (items: ReleaseRadarItem[]) =>
    ({ ...(store.state as AsterismState), releaseRadar: { items, seen: {} } }) as AsterismState;

  it("matches names in any case and reads the public facts", () => {
    const [candidate] = focusCandidates(item("ACME/Retired"), sourceWith([]), NOW);
    expect(candidate).toMatchObject({ language: "Go", stars: 10, archived: true, priority: "normal" });
  });

  it("puts a started project first and never passes the goal on", () => {
    const queue = setReadingQueueStatus(item("acme/engine"), "acme/engine", "reading");
    const goal = upsertReadingQueueItem(queue, { fullName: "acme/engine", goalNote: PRIVATE_GOAL });
    const candidates = focusCandidates(goal, sourceWith([]), NOW);
    expect(candidates[0]!.priority).toBe("high");
    expect(JSON.stringify(candidates)).not.toContain(PRIVATE_GOAL);
  });

  it("tells a recent release and a security fix from old news", () => {
    const facts = (patch: Partial<ReleaseRadarItem>) => {
      const [c] = focusCandidates(item("acme/fresh"), sourceWith([release("Acme/Fresh", patch)]), NOW);
      return [c!.hasRecentRelease, c!.hasSecurityNote];
    };
    const security = "## Security\n- Fixes CVE-2026-12345";
    expect(facts({})).toEqual([true, false]);
    expect(facts({ excerpt: security })).toEqual([true, true]);
    expect(facts({ excerpt: security, publishedAt: daysAgo(45) })).toEqual([false, false]);
  });

  it("still plans a project the library does not know", () => {
    expect(focusCandidates(item("else/where"), null, NOW)[0]).toMatchObject({
      fullName: "else/where",
      done: false,
      hasRecentRelease: false,
    });
  });
});
