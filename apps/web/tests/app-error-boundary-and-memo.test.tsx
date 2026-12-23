// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createDemoState } from "@asterism/core/demo";
import { Suspense, createElement, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "../src/components/AppErrorBoundary";
import { lazyView } from "../src/lib/lazyView";

const shell = vi.hoisted(() => ({
  /** Makes the next People render / drawer render throw. */
  crash: { people: false, drawer: false, palette: false, digest: false },
}));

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

vi.mock("../src/views/PeopleView", () => ({
  PeopleView: () => {
    if (shell.crash.people) throw new Error("people crashed");
    return <p>people ok</p>;
  },
}));

vi.mock("../src/components/TriageDrawer", () => ({
  TriageDrawer: ({ repo }: { repo: { fullName: string } | null }) => {
    if (shell.crash.drawer) throw new Error("drawer crashed");
    return repo ? <p data-testid="triage-drawer">{repo.fullName}</p> : null;
  },
}));

vi.mock("../src/components/WeeklyDigestModal", () => ({
  WeeklyDigestModal: () => {
    if (shell.crash.digest) throw new Error("digest crashed");
    return <p data-testid="weekly-digest">digest ok</p>;
  },
}));

vi.mock("../src/components/CommandPalette", async (original) => ({
  ...(await original<typeof import("../src/components/CommandPalette")>()),
  CommandPalette: () => {
    if (shell.crash.palette) throw new Error("palette crashed");
    return null;
  },
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { LibraryView } = await import("../src/views/LibraryView");

beforeEach(() => {
  localStorage.clear();
  shell.crash = { people: false, drawer: false, palette: false, digest: false };
  // React reports every caught error; here they are all on purpose.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const recovery = () => screen.queryByTestId("app-error-recovery");
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init });

async function openApp() {
  await preloadLazyViews();
  const view = render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
  view.rerender(<App />);
}

describe("lazyView", () => {
  const inSuspense = (node: ReactNode) => <Suspense fallback={<p>loading</p>}>{node}</Suspense>;

  it("shows the fallback only while the module is on its way, and loads it once", async () => {
    const load = vi.fn(async () => ({ name }: { name: string }) => <p>hello {name}</p>);
    const View = lazyView(load);
    render(inSuspense(<View name="a" />));
    expect(screen.getByText("loading")).toBeTruthy();
    expect(await screen.findByText("hello a")).toBeTruthy();
    cleanup();

    render(inSuspense(<View name="b" />));
    expect(screen.queryByText("loading")).toBeNull();
    expect(screen.getByText("hello b")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps the state of a view that was opened before its preload finished", async () => {
    function Counter() {
      const [count, setCount] = useState(0);
      return <button onClick={() => setCount(count + 1)}>count {count}</button>;
    }
    const View = lazyView(async () => Counter);
    const { rerender } = render(inSuspense(<View />));
    fireEvent.click(await screen.findByText("count 0"));
    rerender(inSuspense(<View />));
    expect(screen.getByText("count 1")).toBeTruthy();
  });

  it("tries again on opening after a failed preload", async () => {
    const load = vi
      .fn<() => Promise<() => ReactNode>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(() => <p>here</p>);
    const View = lazyView(load);
    await expect(View.preload()).rejects.toThrow("offline");
    render(inSuspense(<View />));
    expect(await screen.findByText("here")).toBeTruthy();
  });
});

describe("weekly brief that cannot be shown", () => {
  it("offers a way out in a dialog over Explore, and opens again once it works", async () => {
    await openApp();
    shell.crash.digest = true;
    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    expect(recovery()?.getAttribute("role")).toBe("alertdialog");
    expect(screen.getAllByTestId("repo-row").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(recovery()).toBeNull();
    expect(screen.getAllByTestId("repo-row").length).toBeGreaterThan(0);

    shell.crash.digest = false;
    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    expect(screen.getByTestId("weekly-digest")).toBeTruthy();
    expect(recovery()).toBeNull();
  });
});

describe("AppErrorBoundary", () => {
  it("offers a reload when a chunk is gone", async () => {
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    const Gone = lazyView<object>(async () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    render(
      <AppErrorBoundary locale="en">
        <Suspense fallback={null}>
          <Gone />
        </Suspense>
      </AppErrorBoundary>,
    );
    expect((await screen.findByRole("alert")).textContent).toContain("This view could not be shown");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps the shell usable when a view crashes and recovers on leaving it", async () => {
    await openApp();
    shell.crash.people = true;
    fireEvent.click(screen.getByTestId("nav-people"));
    expect(recovery()!.textContent).toContain("重新載入");
    expect(recovery()!.closest("main")).toBeTruthy();

    fireEvent.click(screen.getByTestId("nav-explore"));
    expect(recovery()).toBeNull();
    expect(screen.getAllByTestId("repo-row").length).toBeGreaterThan(0);

    shell.crash.people = false;
    fireEvent.click(screen.getByTestId("nav-people"));
    expect(screen.getByText("people ok")).toBeTruthy();
  });

  it("turns a crashed drawer into a dialog that closes, and opens the next one", async () => {
    await openApp();
    shell.crash.drawer = true;
    press("Enter");
    expect(recovery()!.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement).toBe(recovery());
    expect(screen.getAllByTestId("repo-row").length).toBeGreaterThan(0);
    press("Escape");
    expect(recovery()).toBeNull();

    shell.crash.drawer = false;
    press("Enter");
    expect(screen.getByTestId("triage-drawer")).toBeTruthy();
  });

  it("catches a crash of the shell itself, in the language of the page", async () => {
    await openApp();
    shell.crash.palette = true;
    press("k", { ctrlKey: true });
    expect(document.querySelector("main")).toBeNull();
    expect(recovery()!.textContent).toContain("這個畫面無法顯示");
  });
});

describe("LibraryView in the real App", () => {
  it("does not render again when the theme changes five times", async () => {
    // A memo bailout never calls the inner component, so counting its calls counts renders.
    const memo = LibraryView as unknown as { type: (props: object) => ReactNode };
    const original = memo.type;
    let renders = 0;
    memo.type = (props) => {
      renders += 1;
      return createElement(original, props);
    };
    try {
      await openApp();
      fireEvent.click(screen.getByTestId("nav-library"));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(renders).toBeGreaterThan(0);

      const before = renders;
      const themes: Array<string | null> = [];
      for (let i = 0; i < 5; i += 1) {
        fireEvent.click(screen.getAllByTitle("切換深色／淺色外觀")[0]);
        themes.push(document.documentElement.getAttribute("data-theme"));
      }
      expect(new Set(themes).size).toBe(2);
      expect(renders - before).toBe(0);
    } finally {
      memo.type = original;
    }
  });
});
