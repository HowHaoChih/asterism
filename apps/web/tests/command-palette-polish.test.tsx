// @vitest-environment happy-dom
/** Frequent commands, groups, the empty state, announcements and focus of the command palette. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Repo, SupportedLocale } from "@asterism/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommandPalette,
  paletteActions,
  searchCommandPalette,
  type PaletteActionId,
} from "../src/components/CommandPalette";
import { PALETTE_HISTORY_STORAGE_KEY as KEY } from "../src/lib/paletteHistory";
import { PALETTE_STRINGS } from "../src/lib/paletteStrings";

const LOCALES: SupportedLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

const repo: Repo = {
  fullName: "acme/quartz",
  description: "",
  language: "Rust",
  stars: 1,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-01T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/quartz",
};

function open(locale: SupportedLocale = "en") {
  const props = {
    onClose: vi.fn(),
    onAction: vi.fn(),
    onOpenRepo: vi.fn(),
    onSelectTastemaker: vi.fn(),
  };
  render(
    <CommandPalette
      locale={locale}
      mode="live"
      repos={{ [repo.fullName]: repo }}
      events={[]}
      decisions={{}}
      tastemakers={[]}
      me=""
      {...props}
    />,
  );
  return props;
}

/** Uses of commands, the most used first. */
function remember(...ids: string[]) {
  const commands = ids.map((id, i) => ({ id, score: ids.length - i, at: Date.now() }));
  localStorage.setItem(KEY, JSON.stringify({ version: 1, commands }));
}
const input = () => screen.getByRole<HTMLInputElement>("combobox");
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const press = (key: string, extra = {}) => fireEvent.keyDown(input(), { key, ...extra });
const groups = () =>
  Object.fromEntries(
    screen.getAllByRole("group").map((group) => [
      document.getElementById(group.getAttribute("aria-labelledby")!)!.textContent,
      within(group)
        .getAllByRole("option")
        .map((option) => option.dataset.key),
    ]),
  );
const selected = () => document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')!;

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("groups", () => {
  it("lists every command once, under a labelled group", () => {
    open();
    expect(groups()).toEqual({
      Actions: ["sync", "capture", "theme", "shortcuts"],
      "Go to": ["view:explore", "view:library", "view:people", "view:settings"],
      "Read and review": ["zen", "queue", "notes", "recap", "habit-studio", "since-last-visit", "focus-reading", "weekly-review"],
      "Discover and share": ["passport", "pack", "scout", "watchlist", "starter-packs"],
      "Font size": ["larger", "smaller", "reset", "compact", "default", "comfortable", "large"].map(
        (size) => `font:${size}`,
      ),
      "Recently popular": ["repo:acme/quartz"],
    });
    expect(Object.values(groups()).flat()).toEqual(
      expect.arrayContaining(paletteActions("en").map(({ id }) => id)),
    );
  });

  it.each(LOCALES)("has every text in %s", (locale) => {
    remember("zen");
    open(locale);
    const strings = PALETTE_STRINGS[locale];
    expect(Object.values(strings).every((text) => text.trim() !== "")).toBe(true);
    expect(strings.results).toContain("{count}");
    expect(Object.keys(groups())).toEqual(expect.arrayContaining([strings.used, strings.read, strings.discover]));
    expect(screen.getByRole("button", { name: strings.clearUsed })).toBeTruthy();
    expect(document.getElementById(input().getAttribute("aria-describedby")!)!.textContent).toBe(strings.keys);
    if (locale !== "en") {
      for (const [key, text] of Object.entries(strings)) {
        expect(text).not.toBe(PALETTE_STRINGS.en[key as keyof typeof strings]);
      }
    }
  });
});

describe("frequently used commands", () => {
  it("counts a chosen command and offers it first next time, once", () => {
    const first = open();
    type("weekly review");
    press("Enter");
    expect(first.onAction).toHaveBeenCalledWith("weekly-review");
    expect(first.onClose).toHaveBeenCalledOnce();
    cleanup();

    const second = open();
    expect(groups()["Frequently used"]).toEqual(["weekly-review"]);
    expect(groups()["Read and review"]).not.toContain("weekly-review");
    press("Enter");
    expect(second.onAction).toHaveBeenCalledWith("weekly-review");
  });

  it("shows at most four and keeps all others within reach", () => {
    remember("zen", "view:library", "theme", "notes", "sync", "recap");
    open();
    expect(groups()["Frequently used"]).toEqual(["zen", "view:library", "theme", "notes"]);
    const keys = Object.values(groups()).flat();
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(paletteActions("en").length + 1);
  });

  it("does not remember repositories or searches", () => {
    const { onOpenRepo } = open();
    type("quartz");
    press("Enter");
    expect(onOpenRepo).toHaveBeenCalledOnce();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("clears on request, says so and keeps the focus", () => {
    remember("zen", "theme");
    open();
    const clear = screen.getByRole("button", { name: "Clear frequently used" });
    clear.focus();
    fireEvent.click(clear);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(groups()["Frequently used"]).toBeUndefined();
    expect(groups()["Read and review"]![0]).toBe("zen");
    expect(screen.queryByRole("button", { name: "Clear frequently used" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Frequently used commands cleared");
    expect(document.activeElement).toBe(input());
  });

  it("still opens and runs commands when storage is broken or blocked", () => {
    localStorage.setItem(KEY, '{"commands":[{"id":"<img src=x>","score":1,"at":1},');
    open();
    expect(groups()["Frequently used"]).toBeUndefined();
    cleanup();

    const refuse = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    try {
      const { onAction } = open();
      press("Enter");
      expect(onAction).toHaveBeenCalledWith("sync");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("only breaks ties while searching", () => {
    const search = (query: string, usedActionIds?: PaletteActionId[]) =>
      searchCommandPalette(query, {
        actions: paletteActions("en"),
        repos: {},
        events: [],
        decisions: {},
        tastemakers: [],
        me: "",
        usedActionIds,
      }).actions.map(({ id }) => id);
    expect(search("go to")).toEqual(["view:explore", "view:library", "view:people", "view:settings"]);
    expect(search("go to", ["view:people"])[0]).toBe("view:people");
    // A better match beats a habit.
    expect(search("reading", ["recap", "weekly-review"])[0]).toBe("queue");
    expect(search("go to", ["view:people"]).sort()).toEqual(search("go to").sort());
  });
});

describe("keyboard", () => {
  it("jumps between searched groups with Page Up and Page Down and wraps at the ends", () => {
    open();
    press("PageDown");
    expect(selected().dataset.key).toBe("sync");
    type("a");
    const firstInEachGroup = screen.getAllByRole("group").map((group) => within(group).getAllByRole("option")[0]);
    expect(firstInEachGroup.length).toBeGreaterThan(1);
    press("PageDown");
    expect(selected().id).toBe(firstInEachGroup[1].id);
    press("PageUp");
    expect(selected().id).toBe(firstInEachGroup[0].id);
    press("PageUp");
    expect(selected().id).toBe(firstInEachGroup.at(-1)?.id);
    press("PageDown");
    expect(selected().id).toBe(firstInEachGroup[0].id);
    expect(input().getAttribute("aria-activedescendant")).toBe(selected().id);
  });

  it("closes on Escape from any control, but not while an IME composes", () => {
    remember("zen");
    const { onClose } = open();
    fireEvent.keyDown(input(), { key: "Escape", keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    const clear = screen.getByRole("button", { name: "Clear frequently used" });
    clear.focus();
    fireEvent.keyDown(clear, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("hands the focus back to the input when the dialog itself gets it", () => {
    open();
    act(() => screen.getByTestId("command-palette").focus());
    expect(document.activeElement).toBe(input());
  });
});

describe("results", () => {
  it("announces the count once typing stops", () => {
    vi.useFakeTimers();
    open();
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    type("q");
    type("quartz");
    expect(status.textContent).toBe("");
    act(() => vi.advanceTimersByTime(500));
    expect(status.textContent).toBe("1 result");
    type("go to");
    act(() => vi.advanceTimersByTime(500));
    expect(status.textContent).toBe("4 results");
    type("");
    expect(status.textContent).toBe("");
  });

  it("explains an empty result and offers a way back", () => {
    open();
    type("zzzz qqqq");
    const box = screen.getByTestId("command-palette-empty");
    expect(within(box).getByText("No matching results")).toBeTruthy();
    expect(within(box).getByText(PALETTE_STRINGS.en.emptyHint)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("No matching results");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    expect(screen.queryByRole("listbox")).toBeNull();
    for (const key of ["Enter", "ArrowDown", "PageDown", "PageUp"]) press(key);

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input().value).toBe("");
    expect(document.activeElement).toBe(input());
    expect(screen.getAllByRole("option").length).toBeGreaterThan(1);
  });
});

describe("pointer", () => {
  it("closes on the backdrop, but not when a text selection ends there", () => {
    const { onClose } = open();
    const dialog = screen.getByTestId("command-palette");
    fireEvent.mouseDown(input());
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

const read = (file: string) => readFileSync(resolve(import.meta.dirname, "../src/components", file), "utf8");

it("opens with focus in the input and no animation on the dialog surface", () => {
  open();
  const surface = screen.getByTestId("command-palette").querySelector(".dialog-surface")!;
  expect(document.activeElement).toBe(input());
  expect(surface.classList.contains("modal-enter")).toBe(false);
  expect(surface.classList.contains("palette-surface")).toBe(true);
  expect(read("commandPalette.css")).toMatch(/\.dialog-surface\.palette-surface\s*\{\s*animation: none;/);
});

it("builds no HTML from text and uses design tokens for colour", () => {
  const source = read("CommandPalette.tsx") + read("commandPalette.css");
  expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
  expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i);
  expect(source).toContain("prefers-reduced-motion");
});
