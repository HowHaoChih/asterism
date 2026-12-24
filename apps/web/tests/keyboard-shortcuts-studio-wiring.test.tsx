// @vitest-environment happy-dom
/** The shortcut studio: its palette command, the way in from the `?` sheet, and the keys it lists. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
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
const { SHORTCUT_STUDIO_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions, searchCommandPalette } = await import("../src/components/CommandPalette");
const { KeyboardShortcutsStudioHost } = await import(
  "../src/components/KeyboardShortcutsStudioHost"
);
const { ASTERISM_KEYBOARD_SHORTCUTS } = await import(
  "../src/components/KeyboardShortcutsStudioModal"
);
await preloadLazyViews();

const ID = "keyboard-shortcuts-studio";
const studio = () => screen.queryByTestId(`${ID}-modal`);
const field = () => screen.getByTestId(`${ID}-search`) as HTMLInputElement;
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });

function withLocale(uiLanguage: SupportedLocale) {
  const base = createDemoState();
  return { ...base, config: { ...base.config, uiLanguage } };
}

beforeEach(() => {
  localStorage.clear();
  store.state = withLocale("en");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

/** Opens the palette from its button and runs the first match. */
async function runCommand(query: string) {
  const trigger = screen.getByTestId("open-command-palette");
  trigger.focus();
  fireEvent.click(trigger);
  const palette = await screen.findByTestId("command-palette");
  const input = within(palette).getByRole("combobox");
  fireEvent.change(input, { target: { value: query } });
  const first = within(palette).getAllByRole("option")[0]!.dataset.key;
  fireEvent.keyDown(input, { key: "Enter" });
  return { trigger, first };
}

describe("the palette command", () => {
  it.each(SUPPORTED_LOCALES)("has a name in %s and stays searchable in English", (locale) => {
    expect(paletteActions(locale).find(({ id }) => id === "shortcut-studio")).toMatchObject({
      label: SHORTCUT_STUDIO_LABEL[locale],
      keywords: SHORTCUT_STUDIO_LABEL.en,
    });
    expect(SHORTCUT_STUDIO_LABEL[locale]).toBeTruthy();
  });

  it.each(SUPPORTED_LOCALES)("leaves the ? sheet first for its usual words in %s", (locale) => {
    const data = { repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };
    const found = (query: string) =>
      searchCommandPalette(query, { ...data, actions: paletteActions(locale) }).actions.map(
        ({ id }) => id,
      );
    expect(found("shortcuts").slice(0, 2)).toEqual(["shortcuts", "shortcut-studio"]);
    expect(found(SHORTCUT_STUDIO_LABEL[locale])[0]).toBe("shortcut-studio");
  });
});

describe("the studio in the app", () => {
  it("opens from the palette, focuses the search, and Escape returns to the opener", async () => {
    await openApp();
    const { trigger, first } = await runCommand("search keyboard shortcuts");
    expect(first).toBe("shortcut-studio");
    expect(await screen.findByTestId(`${ID}-modal`)).toBeTruthy();
    expect(screen.queryByTestId("command-palette")).toBeNull();
    expect(document.activeElement).toBe(field());
    press("Escape");
    expect(studio()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens from the ? sheet, takes its place, and returns to where the sheet was opened", async () => {
    await openApp();
    const opener = screen.getByTestId("open-command-palette");
    opener.focus();
    press("?");
    const button = within(screen.getByRole("dialog")).getByRole("button", {
      name: SHORTCUT_STUDIO_LABEL.en,
    });
    button.focus();
    fireEvent.click(button);
    expect(await screen.findByTestId(`${ID}-modal`)).toBeTruthy();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(document.activeElement).toBe(field());
    press("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("keeps ? and the palette shortcut for the app", async () => {
    await openApp();
    await runCommand("search keyboard shortcuts");
    // In the search field it is a character to look for.
    press("?");
    expect(studio()).toBeTruthy();
    // The palette never opens on top of another dialog.
    fireEvent.keyDown(field(), { key: "k", ctrlKey: true });
    expect(screen.queryByTestId("command-palette")).toBeNull();
    // Anywhere else ? shows the sheet, in place of the studio and not behind it.
    screen.getByTestId(`${ID}-close`).focus();
    press("?");
    expect(studio()).toBeNull();
    expect(screen.getByRole("dialog", { name: "Keyboard Shortcuts" })).toBeTruthy();
    press("?");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the focus in the search when the pressed button goes away", async () => {
    await openApp();
    await runCommand("search keyboard shortcuts");
    fireEvent.change(field(), { target: { value: "no such key" } });
    fireEvent.click(screen.getByTestId(`${ID}-reset-filters`));
    expect(document.activeElement).toBe(field());
    fireEvent.click(screen.getByTestId(`${ID}-filter-triage`));
    fireEvent.click(screen.getByTestId(`${ID}-reset-filters-inline`));
    expect(document.activeElement).toBe(field());
  });

  it("speaks the language of the app", async () => {
    store.state = withLocale("ja");
    await openApp();
    await runCommand(SHORTCUT_STUDIO_LABEL.ja);
    expect(screen.getByTestId(`${ID}-title`).textContent).toBe("キーボードショートカットスタジオ");
  });

  it("lists every key of the ? sheet, whatever view is open", async () => {
    const listed = new Set(
      ASTERISM_KEYBOARD_SHORTCUTS.en.map(({ keysOther }) => keysOther.join("+")),
    );
    await openApp();
    const missing = new Set<string>();
    for (const tab of ["explore", "library", "people", "settings"]) {
      fireEvent.click(screen.getByTestId(`nav-${tab}`));
      fireEvent.keyDown(document.body, { key: "?" });
      const combos = new Set(
        [...screen.getByRole("dialog").querySelectorAll("kbd")].map((kbd) => kbd.parentElement!),
      );
      expect(combos.size).toBeGreaterThan(0);
      for (const combo of combos) {
        const keys = [...combo.querySelectorAll("kbd")].map((kbd) => kbd.textContent).join("+");
        if (!listed.has(keys)) missing.add(keys);
      }
      fireEvent.keyDown(document.body, { key: "?" });
    }
    expect([...missing]).toEqual([]);
  });
});

describe("the host", () => {
  const renderHost = () => render(<KeyboardShortcutsStudioHost locale="en" onClose={() => {}} />);
  const palette = () =>
    [...screen.getByTestId(`${ID}-keys-studio-command-palette`).querySelectorAll("kbd")].map(
      (kbd) => kbd.textContent,
    );

  it.each([
    ["MacIntel", ["⌘", "K"]],
    ["Win32", ["Ctrl", "K"]],
    ["Linux x86_64", ["Ctrl", "K"]],
  ])("starts with the keys of %s", (platform, keys) => {
    vi.stubGlobal("navigator", { platform, userAgent: "" });
    renderHost();
    expect(palette()).toEqual(keys);
  });

  it("copies the visible shortcuts and says so", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { platform: "Win32", userAgent: "", clipboard: { writeText } });
    renderHost();
    fireEvent.click(screen.getByTestId(`${ID}-filter-accessibility`));
    fireEvent.click(screen.getByTestId(`${ID}-copy`));
    await waitFor(() =>
      expect(screen.getByTestId(`${ID}-copy-status`).textContent).toBe("Cheatsheet copied"),
    );
    const sheet = writeText.mock.calls[0]![0];
    expect(sheet).toContain("## Accessibility");
    expect(sheet).toContain("`↑/↓`");
    expect(sheet).not.toContain("## Triage");
  });

  it("reports a failure where there is no clipboard", async () => {
    vi.stubGlobal("navigator", { platform: "Win32", userAgent: "" });
    renderHost();
    await act(async () => {
      fireEvent.click(screen.getByTestId(`${ID}-copy`));
    });
    expect(screen.getByTestId(`${ID}-copy-status`).textContent).toBe("Copy failed, try again");
  });
});
