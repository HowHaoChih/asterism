// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDemoState } from "@asterism/core/demo";
import type { SyncProgress } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: { loadState: async () => createDemoState(), saveState: async () => {} },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {} },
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
const { Sidebar } = await import("../src/components/Sidebar");
const { SafetyConfirmDialog } = await import("../src/components/SafetyConfirmDialog");
const { requestSafetyConfirm } = await import("../src/store/safetyDialog");
// The views load on demand; these tests are about what happens once they are there.
await preloadLazyViews();

const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
let played: Array<{ keyframes: Keyframe[]; options: KeyframeAnimationOptions }> = [];
let reducedMotion = false;
let clock = 0;

beforeEach(() => {
  localStorage.clear();
  played = [];
  reducedMotion = false;
  clock = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reducedMotion && query.includes("reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      played.push({ keyframes, options });
      return { onfinish: null, oncancel: null, cancel: () => {} };
    },
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
  else delete (Element.prototype as { animate?: unknown }).animate;
});

const ghosts = () => [...document.body.querySelectorAll<HTMLElement>(":scope > [inert]")];
/** The live pill; exit copies sit directly in <body> and are inert. */
const pill = () => document.querySelector<HTMLElement>(".toast-pill:not([inert])");
const rowNames = () => screen.getAllByTestId("repo-row").map((row) => row.getAttribute("data-repo")!);

/** Presses a key after `gap` ms, so consecutive toasts never share a timestamp. */
function press(key: string, init: KeyboardEventInit = {}, gap = 200) {
  clock += gap;
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });
}

async function openApp() {
  const view = render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  // The rows can be in the DOM before React runs the effect that attaches the key listener.
  // Rendering again flushes pending effects, so the first key press is never lost.
  view.rerender(<App />);
}

describe("decision toast", () => {
  it("counts consecutive saves in one pill and lets Z restore them one by one", async () => {
    await openApp();
    const [a, b, c] = rowNames();

    press("s");
    expect(pill()!.textContent).toContain(`已收錄 ${a}`);
    const first = pill();

    press("s");
    press("s");
    expect(pill()).toBe(first);
    expect(document.querySelectorAll(".toast-pill")).toHaveLength(1);
    expect(pill()!.textContent).toContain("已收錄 3 個專案");
    expect(pill()!.querySelector(".count-tick")!.textContent).toBe("3");
    expect(pill()!.textContent).toContain("Z");

    press("z");
    expect(pill()!.textContent).toContain(`已復原 ${c}`);
    press("z");
    expect(pill()!.textContent).toContain(`已復原 ${b}`);
    press("z");
    expect(rowNames().slice(0, 3)).toEqual([a, b, c]);
  });

  it("starts over for the other decision, after three seconds and after an undo", async () => {
    await openApp();
    const [a, b, c, d] = rowNames();
    press("s");
    press("x");
    expect(pill()!.textContent).toContain(`已略過 ${b}`);
    press("x");
    expect(pill()!.textContent).toContain("已略過 2 個專案");
    press("x", {}, 3001);
    expect(pill()!.textContent).toContain(`已略過 ${d}`);
    press("z");
    press("x");
    expect(pill()!.textContent).toMatch(/已略過 \S+\/\S+/);
    expect([a, c]).not.toContain(rowNames()[0]);
  });

  it("steps back through the run from its own button, in the same pill", async () => {
    await openApp();
    const [a, b, c] = rowNames();
    press("s");
    press("s");
    press("s");
    const merged = pill();
    const undo = () => fireEvent.click(within(pill()!).getByRole("button", { name: /復原/ }));

    undo();
    expect(pill()).toBe(merged);
    expect(pill()!.textContent).toContain("已收錄 2 個專案");
    expect(rowNames()[0]).toBe(c);
    undo();
    expect(pill()).toBe(merged);
    expect(pill()!.textContent).toContain(`已收錄 ${a}`);
    undo();
    expect(pill()).toBeNull();
    expect(rowNames().slice(0, 3)).toEqual([a, b, c]);
  });

  it("keeps the decision pill accurate while two undo clicks wait for a lock", async () => {
    await openApp();
    const [a, b, c] = rowNames();
    press("s");
    press("s");
    press("s");
    const merged = pill();
    const key = `asterism:github-write-intent:star:${c.toLowerCase()}`;
    localStorage.setItem(key, "");
    let unlock!: () => void;
    await new Promise<void>((held) => {
      void navigator.locks.request(key, () => new Promise<void>((resolve) => { unlock = resolve; held(); }));
    });
    try {
      const button = within(pill()!).getByRole("button", { name: /復原/ });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(pill()!.textContent).toContain("已收錄 3 個專案");
      expect(rowNames()).not.toContain(c);
    } finally {
      await act(async () => { unlock(); });
    }
    await waitFor(() => expect(pill()!.textContent).toContain(`已收錄 ${a}`));
    expect(pill()).toBe(merged);
    expect(rowNames().slice(0, 2)).toEqual([b, c]);
    expect(rowNames()).not.toContain(a);
  });

  it("counts every repository of a batch decision", async () => {
    await openApp();
    press("v");
    press("J", { shiftKey: true });
    fireEvent.click(within(screen.getByTestId("batch-action-bar")).getByRole("button", { name: "收錄" }));
    expect(pill()!.textContent).toContain("已收錄 2 個專案");
  });

  it("drops 8px and fades when dismissed, and stays still under reduced motion", async () => {
    await openApp();
    press("s");
    const dismiss = () => fireEvent.click(within(pill()!).getByRole("button", { name: "關閉通知" }));
    dismiss();
    expect(pill()).toBeNull();
    expect(ghosts()).toHaveLength(1);
    expect(played.at(-1)!.keyframes.at(-1)).toEqual({ opacity: 0, transform: "translateY(8px)" });
    expect(played.at(-1)!.options.duration).toBe(140);
    await waitFor(() => expect(ghosts()).toHaveLength(0));

    reducedMotion = true;
    press("s");
    dismiss();
    expect(pill()).toBeNull();
    expect(ghosts()).toHaveLength(0);
  });
});

describe("switching views", () => {
  it("moves focus to main for a mouse click and leaves it for the keyboard", async () => {
    await openApp();
    const library = screen.getByTestId("nav-library");
    library.focus();
    fireEvent.click(library, { detail: 1 });
    expect(library.getAttribute("aria-current")).toBe("page");
    expect(document.activeElement).toBe(document.querySelector("main"));

    const people = screen.getByTestId("nav-people");
    people.focus();
    fireEvent.click(people, { detail: 0 });
    expect(people.getAttribute("aria-current")).toBe("page");
    expect(document.activeElement).toBe(people);
  });

  it("opens the views with Alt+1 to Alt+4, but not from a text field", async () => {
    await openApp();
    press("2", { altKey: true, code: "Digit2" });
    expect(screen.getByTestId("nav-library").getAttribute("aria-current")).toBe("page");
    press("1", { altKey: true, code: "Numpad1" });
    expect(screen.getByTestId("nav-library").getAttribute("aria-current")).toBe("page");
    document.querySelector<HTMLInputElement>("main input")!.focus();
    press("1", { altKey: true, code: "Digit1" });
    expect(screen.getByTestId("nav-library").getAttribute("aria-current")).toBe("page");
  });
});

describe("command palette in the shell", () => {
  const options = () => [
    ...document.querySelectorAll<HTMLElement>('[data-testid="command-palette"] [role="option"]'),
  ];

  it("offers the last three repositories read and reopens one", async () => {
    await openApp();
    const names = rowNames().slice(0, 4);
    for (const name of [...names, names[2]]) {
      const row = screen.getAllByTestId("repo-row").find((el) => el.getAttribute("data-repo") === name)!;
      fireEvent.click(row);
      if (!screen.queryByTestId("triage-drawer")) fireEvent.click(within(row).getAllByRole("button")[0]);
      expect(screen.getByTestId("triage-drawer").getAttribute("data-repo")).toBe(name);
      press("Escape");
      expect(screen.queryByTestId("triage-drawer")).toBeNull();
    }

    press("k", { ctrlKey: true });
    expect(options().slice(0, 3).map((o) => o.dataset.key)).toEqual(
      [names[2], names[3], names[1]].map((name) => `repo:${name}`),
    );
    expect(options()[0].classList.contains("row-selected")).toBe(true);
    press("Enter");
    expect(screen.getByTestId("triage-drawer").getAttribute("data-repo")).toBe(names[2]);
  });

  it.each([
    ["Escape", { key: "Escape" }],
    ["the opening chord", { key: "k", ctrlKey: true }],
  ])("unmounts at once on %s, returns focus and leaves no copy behind", async (_name, init) => {
    await openApp();
    const opener = screen.getByTestId("open-command-palette");
    opener.focus();
    press("k", { ctrlKey: true });
    expect(screen.getByTestId("command-palette")).toBeTruthy();

    const { key, ...rest } = init;
    press(key, rest);
    expect(screen.queryByTestId("command-palette")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(ghosts()).toHaveLength(2);
    expect(played.at(-1)!.keyframes.at(-1)).toEqual({ opacity: 0, transform: "scale(0.985)" });
    expect(played.at(-1)!.options.duration).toBe(100);
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(ghosts()).toHaveLength(0);
  });
});

describe("SafetyConfirmDialog exit", () => {
  it("answers and unmounts at once while a copy fades", async () => {
    render(<SafetyConfirmDialog locale="zh-TW" />);
    let answer!: Promise<boolean>;
    act(() => {
      answer = requestSafetyConfirm({ title: "t", body: "b", confirmLabel: "ok", cancelLabel: "no" });
    });
    fireEvent.click(screen.getByTestId("safety-confirm-ok"));
    expect(screen.queryByTestId("safety-confirm-dialog")).toBeNull();
    await expect(answer).resolves.toBe(true);
    expect(ghosts()).toHaveLength(2);
    await waitFor(() => expect(ghosts()).toHaveLength(0));
  });
});

describe("Sidebar", () => {
  const idle: SyncProgress = {
    phase: "idle",
    completed: 0,
    total: 0,
    newEvents: 0,
    requests: 0,
    cacheHits: 0,
    remaining: null,
    message: "",
  };
  const sidebar = (saved: number, syncProgress = idle, explore = 5) => (
    <Sidebar
      active="explore"
      onSelect={() => {}}
      mode="demo"
      me=""
      counts={{ explore, saved, people: 3 }}
      lastSyncedAt={null}
      syncProgress={syncProgress}
      syncError={null}
      onSync={() => {}}
      theme="dark"
      onToggleTheme={() => {}}
      onOpenShortcuts={() => {}}
      onOpenSearch={() => {}}
      locale="zh-TW"
      onSetUiLanguage={() => {}}
    />
  );

  it("fills the orbit with progress and drifts while the total is unknown", () => {
    const running = { ...idle, phase: "running" as const };
    const { rerender } = render(sidebar(1));
    expect(screen.queryByTestId("sync-orbit")).toBeNull();

    rerender(sidebar(1, running));
    expect(screen.getByTestId("sync-orbit").dataset.indeterminate).toBe("true");
    expect(screen.getByTestId("sidebar-sync").textContent).not.toContain("0/0");

    rerender(sidebar(1, { ...running, completed: 3, total: 4 }));
    const ring = screen.getByTestId("sync-orbit");
    expect(ring.dataset.indeterminate).toBe("false");
    expect(ring.getAttribute("width")).toBe("14");
    expect(ring.querySelector(".orbit-ring-arc")!.getAttribute("stroke-dashoffset")).toBe("25");
    expect(screen.getByTestId("sidebar-sync").textContent).toContain("3/4");
  });

  it("flashes the library counter only when it goes up", () => {
    const flash = () => document.querySelector(".count-flash");
    const { rerender } = render(sidebar(0));
    expect(flash()).toBeNull();
    rerender(sidebar(1));
    const first = flash();
    expect(first!.textContent).toBe("1");
    rerender(sidebar(2));
    const second = flash();
    expect(second).not.toBe(first);
    rerender(sidebar(1));
    expect(flash()).toBe(second);
    rerender(sidebar(1, idle, 9));
    expect(screen.getByTestId("nav-explore").querySelector(".count-flash")).toBeNull();
  });
});

describe("app.css reduced motion", () => {
  it("covers every animation and transition of the shell", () => {
    const css = readFileSync(resolve("src/styles/app.css"), "utf8").replace(/\r\n/g, "\n");
    const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
    const block = css.slice(start, css.indexOf("\n}\n", start));
    for (const selector of [
      ".count-flash",
      ".count-tick",
      ".sync-pop",
      ".orbit-ring[data-indeterminate",
      ".orbit-ring-arc",
      '.page-tabs-row [role="tablist"]::after',
    ]) {
      expect(block).toContain(selector);
    }
  });
});
