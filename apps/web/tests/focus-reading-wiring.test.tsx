// @vitest-environment happy-dom
/** The focus reading toggle through the real app: palette command, F, and reset on close. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
await preloadLazyViews();

beforeEach(() => {
  localStorage.clear();
  const base = createDemoState();
  store.state = { ...base, config: { ...base.config, uiLanguage: "en" } };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

async function choosePaletteCommand(query: string) {
  const opener = screen.getByTestId("open-command-palette");
  opener.focus();
  fireEvent.click(opener);
  const palette = await screen.findByTestId("command-palette");
  const input = within(palette).getByRole("combobox");
  fireEvent.change(input, { target: { value: query } });
  const first = within(palette).getAllByRole("option")[0]!.dataset.key;
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(screen.queryByTestId("command-palette")).toBeNull());
  return first;
}

async function openFirstDrawer() {
  const row = screen.getAllByTestId("repo-row")[0]!;
  const opener = row.querySelector<HTMLElement>("[data-row-open]") ?? row;
  fireEvent.click(opener);
  const drawer = await screen.findByTestId("triage-drawer");
  return drawer;
}

describe("focus reading mode in the app", () => {
  it("arms focus mode from the palette and applies it to the next drawer", async () => {
    await openApp();
    expect(await choosePaletteCommand("focus reading")).toBe("focus-reading");

    const drawer = await openFirstDrawer();
    expect(drawer.getAttribute("data-reading-mode")).toBe("focus");
    const toggle = within(drawer).getByTestId("drawer-focus-reading-toggle");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    // F toggles live while the drawer is open.
    fireEvent.keyDown(drawer, { key: "F" });
    expect(drawer.getAttribute("data-reading-mode")).toBe("standard");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
  });

  it("resets to the standard width after the drawer closes and opens again", async () => {
    await openApp();
    expect(await choosePaletteCommand("focus reading")).toBe("focus-reading");
    let drawer = await openFirstDrawer();
    expect(drawer.getAttribute("data-reading-mode")).toBe("focus");

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("triage-drawer")).toBeNull());

    drawer = await openFirstDrawer();
    expect(drawer.getAttribute("data-reading-mode")).toBe("standard");
    expect(
      within(drawer).getByTestId("drawer-focus-reading-toggle").getAttribute("aria-pressed"),
    ).toBe("false");
  });
});
