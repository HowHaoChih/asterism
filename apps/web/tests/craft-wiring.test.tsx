// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, HttpRequest, HttpResponse, StarEvent } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopTrayAction } from "../src/adapters/tauri";
import type { StarSyncStatus } from "../src/store/githubStarSync";

const shell = vi.hoisted(() => ({
  theme: vi.fn(async () => {}),
  tray: vi.fn(async () => {}),
  shortcut: vi.fn(async () => ({ ok: true, shortcut: null })),
  listenTray: vi.fn(),
  unlistenTray: vi.fn(),
  drawer: vi.fn(),
  saved: [] as unknown[],
  state: null as unknown,
  request: null as unknown as (req: unknown) => Promise<unknown>,
}));

vi.mock("../src/adapters/tauri", async (original) => ({
  ...(await original<typeof import("../src/adapters/tauri")>()),
  setDesktopWindowTheme: shell.theme,
  setDesktopTraySummary: shell.tray,
  setDesktopGlobalShortcut: shell.shortcut,
  listenDesktopTrayActions: shell.listenTray,
}));

vi.mock("../src/components/TriageDrawer", async (original) => {
  const mod = await original<typeof import("../src/components/TriageDrawer")>();
  return {
    ...mod,
    TriageDrawer: (props: Parameters<typeof mod.TriageDrawer>[0]) => {
      shell.drawer(props);
      return null;
    },
  };
});

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => shell.state,
      saveState: async (state: unknown) => {
        shell.saved.push(state);
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: (req: unknown) => shell.request(req) },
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
const { StarSyncIndicator } = await import("../src/views/explore/RepoMeta");
// The views load on demand; these tests are about what happens once they are there.
await preloadLazyViews();

/** Reports dark, like the webview does before the native window leaves its startup theme. */
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  shell.listenTray.mockResolvedValue(shell.unlistenTray);
  shell.saved = [];
  shell.state = createDemoState();
  shell.request = async () => ({ status: 200, headers: {}, text: "[]" });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("dark"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

describe("native window theme", () => {
  it("sends system until the user picks a theme, then the picked one", async () => {
    await openApp();
    expect(shell.theme.mock.calls).toEqual([["system"]]);
    fireEvent.click(screen.getAllByTitle("切換深色／淺色外觀")[0]);
    expect(shell.theme.mock.calls).toEqual([["system"], ["light"]]);
  });

  it("sends the stored choice on a cold start", async () => {
    localStorage.setItem("asterism_theme", "light");
    await openApp();
    expect(shell.theme.mock.calls).toEqual([["light"]]);
  });
});

describe("global shortcut", () => {
  const withShortcut = (desktopGlobalShortcut: string | null) => {
    const demo = createDemoState();
    shell.state = { ...demo, config: { ...demo.config, desktopGlobalShortcut } };
  };
  const inDesktop = () => vi.stubGlobal("__TAURI_INTERNALS__", {});

  it("registers the stored shortcut once on a desktop start", async () => {
    inDesktop();
    withShortcut("CommandOrControl+Shift+A");
    await openApp();
    await waitFor(() =>
      expect(shell.shortcut.mock.calls).toEqual([["CommandOrControl+Shift+A"]]),
    );
  });

  it("registers nothing without a stored shortcut", async () => {
    inDesktop();
    withShortcut(null);
    await openApp();
    expect(shell.shortcut).not.toHaveBeenCalled();
  });

  it("registers nothing in the browser", async () => {
    withShortcut("CommandOrControl+Shift+A");
    await openApp();
    expect(shell.shortcut).not.toHaveBeenCalled();
  });
});

describe("tray menu actions", () => {
  const send = (action: DesktopTrayAction) =>
    act(async () => (shell.listenTray.mock.calls[0][0] as (a: DesktopTrayAction) => void)(action));

  it("opens the requested view, closes what covers it, and stops listening on unmount", async () => {
    await openApp();
    expect(shell.listenTray).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "?" });
    expect(screen.getByRole("dialog")).toBeTruthy();

    for (const [view, title] of [
      ["library", "我的清單"],
      ["people", "人物"],
      ["explore", "探索"],
    ] as const) {
      await send({ kind: "navigate", view });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.querySelector('[aria-current="page"]')?.textContent).toContain(title);
    }

    expect(shell.unlistenTray).not.toHaveBeenCalled();
    cleanup();
    expect(shell.unlistenTray).toHaveBeenCalledTimes(1);
  });

  it("starts a star sync", async () => {
    const request = vi.fn(async () => ({ status: 200, headers: {}, text: "[]" }));
    shell.request = request;
    await openApp();
    expect(request).not.toHaveBeenCalled();
    await send({ kind: "sync" });
    await waitFor(() => expect(request).toHaveBeenCalled());
  });

  it("stops a subscription that only completes after unmount", async () => {
    let subscribed = (_stop: () => void) => {};
    shell.listenTray.mockReturnValue(new Promise((resolve) => (subscribed = resolve)));
    await openApp();
    cleanup();
    await act(async () => subscribed(shell.unlistenTray));
    expect(shell.unlistenTray).toHaveBeenCalledTimes(1);
  });
});

describe("App wiring", () => {
  it("sends the unread count and language without the made-up sync time of the demo", async () => {
    const demo = createDemoState();
    shell.state = { ...demo, newSignalRepos: Object.keys(demo.repos).slice(0, 3) };
    await openApp();
    // The rows can show before the effect that updates the tray has run.
    await waitFor(() => expect(shell.tray).toHaveBeenLastCalledWith(3, undefined, "zh-TW"));
  });

  it("gives the drawer every star event", async () => {
    await openApp();
    expect(shell.drawer).not.toHaveBeenCalled();
    // The rows can show before the effect that listens for keys has run, and such an early key is
    // lost. The drawer loads on demand too. So press until it is there.
    await waitFor(
      () => {
        if (shell.drawer.mock.calls.length === 0) fireEvent.keyDown(document.body, { key: "Enter" });
        expect(shell.drawer).toHaveBeenCalled();
      },
      { timeout: 10_000 },
    );
    const { events } = shell.drawer.mock.lastCall![0] as { events: StarEvent[] };
    expect(events.length).toBeGreaterThan(0);
    expect(events).toHaveLength((shell.state as AsterismState).events.length);
  });

  it("shows Shift and X for picking a skip reason", async () => {
    await openApp();
    fireEvent.keyDown(document.body, { key: "?" });
    const label = await screen.findByText("按 Shift+X 後選擇略過原因");
    const caps = [...label.parentElement!.querySelectorAll("kbd")].map((kbd) => kbd.textContent);
    expect(caps).toEqual(["Shift", "X"]);
  });

  it("saves the star counts a sync returned, and only those", async () => {
    const demo = createDemoState();
    const [, known] = Object.values(demo.repos);
    shell.state = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "someone", tastemakers: [], lastSyncedAt: null },
      repos: { "old/known": { ...known, fullName: "old/known" } },
      events: [{ login: "someone", repo: "old/known", starredAt: "2026-01-01T00:00:00Z" }],
      decisions: {},
      suggestions: [],
    };
    shell.request = async (raw) => {
      const { url } = raw as HttpRequest;
      const body = url.includes("/users/someone/starred")
        ? [
            {
              starred_at: "2026-02-01T00:00:00Z",
              repo: { full_name: "New/Tool", stargazers_count: 321, html_url: "https://github.com/New/Tool" },
            },
          ]
        : [];
      return { status: 200, headers: {}, text: JSON.stringify(body) } satisfies HttpResponse;
    };
    render(<App />);
    const row = await screen.findByTestId("sidebar-sync", {}, { timeout: 10_000 });
    fireEvent.click(within(row).getByRole("button"));
    await waitFor(
      () => {
        const last = shell.saved.at(-1) as AsterismState | undefined;
        expect(last?.starHistory).toEqual({
          "new/tool": [{ d: new Date().toISOString().slice(0, 10), s: 321 }],
        });
      },
      { timeout: 5_000 },
    );
    await waitFor(() =>
      expect(shell.tray).toHaveBeenLastCalledWith(1, expect.stringContaining("上次同步 "), "zh-TW"),
    );
  });
});

describe("star sync confirmation", () => {
  const icon = (repo: string, status?: StarSyncStatus) => (
    <StarSyncIndicator locale="en" repo={repo} status={status} />
  );
  const pop = () => document.querySelector(".sync-pop");

  it("pops when a pending star is confirmed", () => {
    const { rerender } = render(icon("a/b"));
    rerender(icon("a/b", "pending"));
    expect(pop()).toBeNull();
    rerender(icon("a/b", "synced"));
    expect(pop()).not.toBeNull();
  });

  it("stays still for a star confirmed earlier or belonging to another repo", () => {
    const { rerender } = render(icon("a/b", "synced"));
    expect(pop()).toBeNull();
    rerender(icon("c/d", "pending"));
    rerender(icon("a/b", "synced"));
    expect(pop()).toBeNull();
  });
});
