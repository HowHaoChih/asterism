// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, HttpRequest } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExploreCounts } from "../src/views/explore/types";

const shell = vi.hoisted(() => ({
  state: null as unknown,
  apiKey: "",
  requests: [] as string[],
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => shell.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async (key: string) => key === "llm_api_key" ? shell.apiKey : "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        shell.requests.push(req.url);
        // Refused, not failed: a retry would outlive its test.
        return { status: 401, headers: {}, text: "{}" };
      },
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
const { findNextSignals, isEveryTabDone } = await import("../src/views/explore/nextSignals");
// The views load on demand; these tests are about what happens once they are there.
await preloadLazyViews();

const idleTasks = new Map<number, () => void>();
let nextIdleId = 1;
const runIdle = () =>
  act(() => {
    const due = [...idleTasks.values()];
    idleTasks.clear();
    due.forEach((task) => task());
  });

beforeEach(() => {
  localStorage.clear();
  shell.state = createDemoState();
  shell.apiKey = "";
  shell.requests = [];
  idleTasks.clear();
  vi.stubGlobal("requestIdleCallback", (task: () => void) => {
    idleTasks.set(nextIdleId, task);
    return nextIdleId++;
  });
  vi.stubGlobal("cancelIdleCallback", (id: number) => {
    idleTasks.delete(id);
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

async function openApp() {
  const view = render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  view.rerender(<App />);
}

const tab = (index: number) => screen.getAllByRole("tab")[index];
const counts = () =>
  screen.getAllByRole("tab").map((el) => el.querySelector(":scope > .tabular")!.textContent);
const rows = () => screen.queryAllByTestId("repo-row");
const press = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key });
const list = () => rows()[0].parentElement!;

describe("For You count", () => {
  it("shows nothing until the relevance check ran, then the same number on every tab", async () => {
    await openApp();
    expect(counts()[2]).toBe("");
    runIdle();
    const settled = counts();
    expect(Number(settled[2])).toBeGreaterThan(0);

    for (const index of [2, 0, 1, 3, 2, 0]) {
      fireEvent.click(tab(index));
      expect(counts()).toEqual(settled);
      expect(rows()).toHaveLength(Number(settled[index]));
    }
  });

  it("is exact at once when the tab opens before the first idle moment", async () => {
    await openApp();
    fireEvent.click(tab(2));
    expect(rows()).toHaveLength(Number(counts()[2]));
    const settled = counts();
    runIdle();
    fireEvent.click(tab(0));
    expect(counts()).toEqual(settled);
  });

  it("does not move on leaving the tab after saving there", async () => {
    await openApp();
    fireEvent.click(tab(2));
    // Only the preload of the other views is still waiting.
    expect(idleTasks.size).toBe(1);
    press("s");
    const settled = counts();
    fireEvent.click(tab(0));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(idleTasks.size).toBe(1);
    expect(counts()).toEqual(settled);
  });
});

describe("keyboard triage with a resting cursor", () => {
  it("marks the list on J / K / S / X and clears the mark once the pointer really moves", async () => {
    await openApp();
    fireEvent.mouseMove(rows()[3], { clientX: 400, clientY: 300 });
    for (const key of ["j", "k", "s", "x"]) {
      delete list().dataset.input;
      press(key);
      expect(list().dataset.input).toBe("keyboard");
    }
    // Rows sliding under a still cursor report the same coordinates.
    fireEvent.mouseMove(rows()[3], { clientX: 400, clientY: 300 });
    expect(list().dataset.input).toBe("keyboard");
    fireEvent.mouseMove(rows()[3], { clientX: 401, clientY: 300 });
    expect(list().dataset.input).toBeUndefined();
  });
});

describe("labels of the row actions", () => {
  it("keeps the visible text of the selected row's buttons inside their names", async () => {
    await openApp();
    const selected = rows()[0];
    expect(selected.dataset.selected).toBe("true");
    const keycaps = [...selected.querySelectorAll<HTMLElement>("button kbd")];
    expect(keycaps.map((kbd) => kbd.dataset.key)).toEqual(["X", "S"]);
    for (const kbd of keycaps) {
      expect(kbd.getAttribute("aria-hidden")).toBe("true");
      // Text here would count as visible label: "X略過" is not part of "略過: owner/repo".
      expect(kbd.textContent).toBe("");
      const button = kbd.closest("button")!;
      expect(button.textContent).not.toBe("");
      expect(button.getAttribute("aria-label")).toContain(button.textContent);
    }
  });
});

describe("a finished list", () => {
  const finish = () => {
    for (let left = rows().length; left > 0; left -= 1) press("x");
  };
  const chart = () => document.querySelector("[data-star-chart]")!.getAttribute("data-star-chart");

  it("offers the next tab, also on Enter from the finished tab, until all four are done", async () => {
    await openApp();
    runIdle();
    fireEvent.click(tab(0));
    finish();
    expect(screen.getByText("共識訊號看完了")).toBeTruthy();
    expect(chart()).not.toBe("triage-complete");
    const next = screen.getByRole("button", { name: `繼續看獨家寶藏 · ${counts()[1]}` });
    tab(0).focus();
    press("Enter", tab(0));
    expect(next.isConnected).toBe(false);
    expect(tab(1).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(list());

    for (let guard = 0; guard < 4 && rows().length > 0; guard += 1) {
      finish();
      const button = screen.queryByRole("button", { name: /^繼續看/ });
      if (button) fireEvent.click(button);
    }
    expect(counts()).toEqual(["0", "0", "0", "0"]);
    expect(chart()).toBe("triage-complete");
    expect(screen.getByText("目前的訊號都看完了")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^繼續看/ })).toBeNull();
  }, 15_000);

  it("starts over after the last tab, skips empty ones and never trusts an unknown count", () => {
    const left = (patch: Partial<ExploreCounts>): ExploreCounts => ({
      consensus: 0,
      gems: 0,
      forYou: 0,
      trending: 0,
      trendingTailored: 0,
      ...patch,
    });
    expect(findNextSignals(left({ gems: 4 }), "trending", "global")).toMatchObject({
      subTab: "gems",
      count: 4,
    });
    expect(findNextSignals(left({ trending: 9 }), "trending", "tailored")).toMatchObject({
      subTab: "trending",
      labelKey: "explore.trending.global",
    });
    expect(findNextSignals(left({}), "gems", "global")).toBeNull();
    expect(isEveryTabDone(left({}))).toBe(true);
    expect(isEveryTabDone(left({ forYou: null }))).toBe(false);
  });
});

describe("opening the drawer with a model configured", () => {
  const openUnread = async (mode: "demo" | "live") => {
    const demo = createDemoState();
    shell.apiKey = "test-key";
    shell.state = {
      ...demo,
      ...(mode === "live" && { demoSeed: false }),
      config: { ...demo.config, mode },
      briefs: {},
      briefsByLang: {},
    } satisfies AsterismState;
    await openApp();
    press("Enter");
    return within(await screen.findByTestId("triage-drawer"));
  };
  const modelCalls = () => shell.requests.filter((url) => !url.includes("api.github.com"));

  it("shows a local brief in demo mode and calls the model only on request", async () => {
    const drawer = await openUnread("demo");
    const analyse = await drawer.findByRole("button", { name: "深度閱讀分析" });
    expect(drawer.queryByText("尚未產生解讀")).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(shell.requests).toEqual([]);

    fireEvent.click(analyse);
    await waitFor(() => expect(modelCalls().length).toBeGreaterThan(0));
  });

  it("still analyses by itself in live mode", async () => {
    await openUnread("live");
    await waitFor(() => expect(modelCalls().length).toBeGreaterThan(0));
  });
});

describe("Enter after J / K", () => {
  const enter = () => {
    const target = document.activeElement!;
    // A real Enter also clicks the focused button unless the key was handled.
    if (press("Enter", target) && target instanceof HTMLButtonElement) fireEvent.click(target);
  };
  const openRepo = () => screen.queryByTestId("triage-drawer")?.dataset.repo;

  it("opens the selected repo, not the weekly brief that was just closed", async () => {
    await openApp();
    const button = screen.getByTestId("open-weekly-digest");
    button.focus();
    enter();
    expect(screen.getByTestId("weekly-digest")).toBeTruthy();
    press("Escape", document.activeElement!);
    expect(document.activeElement).toBe(button);

    press("j", button);
    expect(document.activeElement).toBe(list());
    const selected = rows()[1].dataset.repo;
    enter();
    expect(screen.queryByTestId("weekly-digest")).toBeNull();
    expect(openRepo()).toBe(selected);
  });

  it("opens the selected repo after a tab was clicked", async () => {
    await openApp();
    tab(1).focus();
    fireEvent.click(tab(1));
    press("j", tab(1));
    press("k", document.activeElement!);
    const selected = rows()[0].dataset.repo;
    enter();
    expect(openRepo()).toBe(selected);
  });
});

describe("toast beside an open drawer", () => {
  it("moves above the drawer's footer and back once it closes", async () => {
    await openApp();
    const region = screen.getByTestId("toast-region");
    expect(region.style.bottom).toContain("--batch-bar-offset");
    press("Enter");
    await screen.findByTestId("triage-drawer");
    press("s", document.activeElement!);
    expect(region.querySelector(".toast-pill")).not.toBeNull();
    expect(region.style.bottom).toBe("calc(16px + var(--drawer-footer-height, 60px))");
    expect(region.className).toContain("lg:left-[calc(50%-280px)]");
    press("Escape", document.activeElement!);
    expect(region.style.bottom).toContain("--batch-bar-offset");
  });
});

describe("App wiring", () => {
  it("keeps the demo brief full half a year later", async () => {
    vi.useFakeTimers({ now: Date.now() + 183 * 86_400_000, toFake: ["Date"] });
    try {
      await openApp();
      fireEvent.click(screen.getByTestId("open-weekly-digest"));
      const digest = within(await screen.findByTestId("weekly-digest"));
      expect(digest.getByText("潛力寶藏")).toBeTruthy();
      const signals = digest.getByText("總訊號").nextElementSibling!.textContent;
      expect(Number(signals)).toBeGreaterThan(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes the recorded stars to the drawer and the model client to the weekly brief", async () => {
    shell.apiKey = "test-key";
    const demo = createDemoState();
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    shell.state = {
      ...demo,
      starHistory: Object.fromEntries(
        Object.keys(demo.repos).map((name) => [
          name.toLowerCase(),
          [3, 2, 1, 0].map((ago) => ({ d: day(ago), s: 100 - ago })),
        ]),
      ),
    } satisfies AsterismState;
    await openApp();
    press("Enter");
    expect(
      (await screen.findByTestId("triage-drawer")).querySelector("svg polyline"),
    ).not.toBeNull();
    press("Escape");

    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    const digest = await screen.findByTestId("weekly-digest");
    expect(within(digest).getByRole("button", { name: /潤飾/ })).toBeTruthy();
    expect(shell.requests).toEqual([]);
  });
});
