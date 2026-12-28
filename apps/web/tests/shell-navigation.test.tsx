// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDemoState } from "@asterism/core/demo";
import { LOCALE_OPTIONS, type SupportedLocale, type SyncProgress } from "@asterism/core";
import type { ComponentProps } from "react";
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
const { Sidebar } = await import("../src/components/Sidebar");
const { AppShellSkeleton } = await import("../src/components/ShellSkeleton");
const { preloadLazyViews } = await import("../src/lib/lazyView");
await preloadLazyViews();

const LOCALES = LOCALE_OPTIONS.map((option) => option.code);
const VIEWS = ["explore", "library", "people", "settings"] as const;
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

function renderSidebar(props: Partial<ComponentProps<typeof Sidebar>> = {}) {
  const onSelect = vi.fn();
  render(
    <Sidebar
      active="library"
      onSelect={onSelect}
      mode="demo"
      me=""
      counts={{ explore: 5, saved: 2, people: 3 }}
      lastSyncedAt={null}
      syncProgress={idle}
      syncError={null}
      onSync={() => {}}
      theme="dark"
      onToggleTheme={() => {}}
      onOpenShortcuts={() => {}}
      onOpenSearch={() => {}}
      onOpenReadingQueue={() => {}}
      onOpenWatchlist={() => {}}
      locale="en"
      onSetUiLanguage={() => {}}
      {...props}
    />,
  );
  return { onSelect };
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("navigation", () => {
  it.each(LOCALES)("names and marks the views the same way in the rail and the tab bar (%s)", (locale) => {
    renderSidebar({ locale });
    const tabbar = screen.getByTestId("shell-tabbar");
    expect(tabbar.tagName).toBe("NAV");
    expect(tabbar.getAttribute("aria-label")).toBeTruthy();
    const tabs = within(tabbar).getAllByRole("button");
    expect(tabs.map((tab) => tab.dataset.testid)).toEqual([
      "nav-explore-mobile",
      "nav-library-mobile",
      "open-command-palette-mobile",
      "nav-people-mobile",
      "nav-settings-mobile",
    ]);
    // Search opens over the view, so it never looks like the current one.
    expect(tabs[2].textContent!.trim()).not.toBe("");
    expect(tabs[2].getAttribute("aria-haspopup")).toBe("dialog");
    expect(tabs[2].hasAttribute("aria-current")).toBe(false);
    for (const view of VIEWS) {
      const rail = screen.getByTestId(`nav-${view}`);
      const tab = screen.getByTestId(`nav-${view}-mobile`);
      const label = tab.textContent!;
      expect(label.trim()).not.toBe("");
      expect(rail.textContent).toContain(label);
      const current = view === "library" ? "page" : null;
      expect(rail.getAttribute("aria-current")).toBe(current);
      expect(tab.getAttribute("aria-current")).toBe(current);
    }
  });

  it("shows the keys of each view in its tooltip", () => {
    renderSidebar();
    VIEWS.forEach((view, index) => {
      const item = screen.getByTestId(`nav-${view}`);
      expect(item.getAttribute("aria-keyshortcuts")).toBe(`Alt+${index + 1}`);
      expect(item.title).toMatch(new RegExp(`\\((Alt |⌥)${index + 1}\\)$`));
    });
  });

  it("opens a view from the tab bar and tells a tap from the keyboard", () => {
    const { onSelect } = renderSidebar();
    fireEvent.click(screen.getByTestId("nav-people-mobile"), { detail: 1 });
    expect(onSelect).toHaveBeenLastCalledWith("people", true);
    fireEvent.click(screen.getByTestId("nav-settings-mobile"), { detail: 0 });
    expect(onSelect).toHaveBeenLastCalledWith("settings", false);
  });

  it.each(LOCALES)("groups the entries that open a panel under a heading (%s)", (locale) => {
    renderSidebar({ locale });
    const group = screen.getByRole("group");
    const heading = document.getElementById(group.getAttribute("aria-labelledby")!)!;
    expect(group.contains(heading)).toBe(true);
    expect(heading.textContent!.trim()).not.toBe("");
    for (const id of ["open-reading-queue", "open-signal-watchlist"]) {
      const entry = within(group).getByTestId(id);
      expect(entry.getAttribute("aria-haspopup")).toBe("dialog");
      // They open over the current view, so they never look like one.
      expect(entry.hasAttribute("aria-current")).toBe(false);
    }
  });

  it("leaves the group out when it would be empty", () => {
    renderSidebar({ onOpenReadingQueue: undefined, onOpenWatchlist: undefined });
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("draws unread alerts, and only those, in the signal colour", () => {
    renderSidebar({ unreadAlertCount: 120, readingQueueCount: 4 });
    const count = (id: string) => screen.getByTestId(id).querySelector<HTMLElement>(".tabular")!;
    expect(count("open-signal-watchlist").textContent).toBe("99+");
    expect(count("open-signal-watchlist").style.color).toBe("var(--starlight-ink)");
    expect(count("open-reading-queue").style.color).toBe("var(--ink-muted)");
    expect(count("nav-explore").style.color).toBe("var(--ink-muted)");
  });

  it("tells search whether a finger or the keyboard opened it, and shows that it is open", () => {
    const onOpenSearch = vi.fn();
    renderSidebar({ onOpenSearch, searchOpen: true });
    const search = screen.getByTestId("open-command-palette-mobile");
    expect(search.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(search, { detail: 1 });
    expect(onOpenSearch).toHaveBeenLastCalledWith(true);
    fireEvent.click(search, { detail: 0 });
    expect(onOpenSearch).toHaveBeenLastCalledWith(false);
  });

  it("marks a failed sync on the Settings tab, in words too", () => {
    renderSidebar({ syncError: "boom" });
    const settings = screen.getByTestId("nav-settings-mobile");
    expect(within(settings).getByTestId("sync-failed-dot")).toBeTruthy();
    expect(document.getElementById(settings.getAttribute("aria-describedby")!)!.textContent).toBe("Sync failed");
    expect(screen.getAllByTestId("sync-failed-dot")).toHaveLength(1);
    expect(screen.queryByTestId("shell-sync-strip")).toBeNull();
  });

  it("shows a running sync above the tabs, and only then", () => {
    renderSidebar({
      syncProgress: { phase: "running", completed: 3, total: 12, currentLogin: "octocat" } as never,
    });
    const strip = screen.getByTestId("shell-sync-strip");
    expect(strip.textContent).toContain("@octocat");
    expect(strip.textContent).toContain("3/12");
    expect(screen.queryByTestId("sync-failed-dot")).toBeNull();
  });
});

describe("skip link", () => {
  const texts: Record<SupportedLocale, string> = {
    en: "Skip to main content",
    "zh-TW": "跳到主要內容",
    "zh-CN": "跳到主要内容",
    ja: "メインコンテンツへ移動",
    ko: "본문으로 바로가기",
  };

  it.each(LOCALES)("comes first and moves the focus into the page (%s)", async (locale) => {
    localStorage.setItem("asterism_ui_language", locale);
    render(<App />);
    const link = await screen.findByTestId("skip-to-main", {}, { timeout: 10_000 });
    await waitFor(() => expect(link.textContent).toBe(texts[locale]));
    expect(document.querySelector("a[href], button, select, input")).toBe(link);

    const main = document.querySelector("main")!;
    expect(link.getAttribute("href")).toBe(`#${main.id}`);
    const before = window.location.href;
    link.focus();
    fireEvent.click(link);
    expect(document.activeElement).toBe(main);
    expect(window.location.href).toBe(before);
  });

  it("is out of reach while a dialog is open", async () => {
    render(<App />);
    const link = await screen.findByTestId("skip-to-main", {}, { timeout: 10_000 });
    fireEvent.click(screen.getByTestId("open-command-palette"));
    expect(screen.getByTestId("command-palette")).toBeTruthy();
    expect(link.inert).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(link.inert).toBe(false);
  });
});

describe("loading state", () => {
  it("has the bars of the real shell and one announcement", () => {
    render(<AppShellSkeleton label="Asterism" />);
    const status = screen.getByRole("status", { name: "Asterism" });
    expect(status.getAttribute("aria-busy")).toBe("true");
    for (const selector of [".shell-rail", ".shell-tabbar", ".workspace-scroll"]) {
      expect(status.querySelector(selector), selector).not.toBeNull();
    }
    expect(status.querySelectorAll(".shell-tab")).toHaveLength(VIEWS.length + 1);
    expect(status.querySelector("button, a, main")).toBeNull();
  });
});

describe("index.html theme", () => {
  const html = readFileSync(resolve("index.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1])
    .find((code) => code.includes("asterism_theme"))!;
  const boot = (systemDark: boolean) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: systemDark && query.includes("dark") }));
    document.documentElement.setAttribute("data-theme", "dark");
    new Function(script)();
    return document.documentElement.getAttribute("data-theme");
  };

  it("follows the system until a theme is chosen, before anything is painted", () => {
    expect(boot(false)).toBe("light");
    expect(boot(true)).toBe("dark");
    localStorage.setItem("asterism_theme", "light");
    expect(boot(true)).toBe("light");
    localStorage.setItem("asterism_theme", "dark");
    expect(boot(false)).toBe("dark");
    localStorage.setItem("asterism_theme", "sepia");
    expect(boot(false)).toBe("light");
  });
});

describe("shell.css", () => {
  const css = readFileSync(resolve("src/components/shell.css"), "utf8").replace(/\r\n/g, "\n");

  it("takes every colour from a token", () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch)a?\(/i);
  });

  it("switches its transitions off under reduced motion", () => {
    const block = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    for (const selector of [".skip-link", ".shell-nav::after"]) expect(block).toContain(selector);
    expect(block).toContain("transition: none");
  });
});
