// @vitest-environment happy-dom
/**
 * The keyboard shortcuts studio: search, category filters, platform glyphs and the Markdown
 * cheat sheet, in five languages.
 *
 * The studio is a pure view over a table of shortcuts, so the tests drive it the way the host
 * does: plain data in, plain callbacks out.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  ASTERISM_KEYBOARD_SHORTCUTS,
  KEYBOARD_SHORTCUT_CATEGORIES,
  KEYBOARD_SHORTCUT_FILTERS,
  KEYBOARD_SHORTCUTS_LOCALES,
  KeyboardShortcutsStudioModal,
  buildKeyboardCheatsheetMarkdown,
  detectKeyboardShortcutPlatform,
  keyboardShortcutMatchesQuery,
  resolveKeyboardShortcutsLocale,
  shortcutKeys,
  type KeyboardShortcutEntry,
  type KeyboardShortcutsStudioModalProps,
} from "../src/components/KeyboardShortcutsStudioModal";

afterEach(() => {
  cleanup();
});

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                   */
/* -------------------------------------------------------------------------- */

/** The backtick that opens a Markdown code span. */
const BT = "`";

const CUSTOM: readonly KeyboardShortcutEntry[] = [
  {
    id: "custom-one",
    category: "navigation",
    keysMac: ["⌘", "P"],
    keysOther: ["Ctrl", "P"],
    label: "開啟面板",
    description: "自訂的快捷鍵說明",
  },
  {
    id: "custom-two",
    category: "triage",
    keysMac: ["G"],
    keysOther: ["G"],
    label: "標記星號",
  },
];

function renderStudio(over: Partial<KeyboardShortcutsStudioModalProps> = {}) {
  const props: KeyboardShortcutsStudioModalProps = {
    open: true,
    locale: "zh-TW",
    onClose: vi.fn(),
    ...over,
  };
  const utils = render(<KeyboardShortcutsStudioModal {...props} />);
  return { ...utils, props };
}

const search = (value: string) => {
  const input = screen.getByTestId("keyboard-shortcuts-studio-search") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
};

const itemIds = (): string[] =>
  Array.from(
    document.querySelectorAll<HTMLElement>("[data-testid^='keyboard-shortcuts-studio-item-']"),
  ).map((element) => (element.dataset.testid ?? "").replace("keyboard-shortcuts-studio-item-", ""));

const keysOf = (id: string): string[] =>
  Array.from(
    screen.getByTestId("keyboard-shortcuts-studio-keys-" + id).querySelectorAll("kbd"),
  ).map((element) => element.textContent ?? "");

const SOURCE = readFileSync(
  resolve(__dirname, "../src/components/KeyboardShortcutsStudioModal.tsx"),
  "utf8",
);

/* -------------------------------------------------------------------------- */
/* Tests                                                                      */
/* -------------------------------------------------------------------------- */

describe("KeyboardShortcutsStudioModal", () => {
  describe("shell", () => {
    it("renders nothing while it is closed", () => {
      const { container } = renderStudio({ open: false });
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("renders a modal dialog", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      expect(dialog.getAttribute("tabindex")).toBe("-1");
    });

    it("names the dialog with its own heading", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      const labelledBy = dialog.getAttribute("aria-labelledby") ?? "";
      expect(labelledBy.length).toBeGreaterThan(0);
      const heading = document.getElementById(labelledBy);
      expect(heading?.textContent).toBe("鍵盤快捷鍵總覽");
    });

    it("shows the localized title", () => {
      renderStudio();
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe("鍵盤快捷鍵總覽");
    });

    it("shows the subtitle", () => {
      renderStudio();
      expect(screen.getByRole("dialog").textContent).toContain("Asterism 全部鍵盤工作流");
    });

    it("gives the close button an accessible name", () => {
      renderStudio();
      expect(screen.getByTestId("keyboard-shortcuts-studio-close").getAttribute("aria-label")).toBe(
        "關閉鍵盤快捷鍵總覽",
      );
    });

    it("renders the dialog into the document body", () => {
      renderStudio();
      expect(document.body.contains(screen.getByRole("dialog"))).toBe(true);
    });

    it("exposes a search field with an accessible name", () => {
      renderStudio();
      const input = screen.getByTestId("keyboard-shortcuts-studio-search");
      expect(input.getAttribute("aria-label")).toBe("搜尋快捷鍵");
      expect(input.getAttribute("type")).toBe("search");
    });

    it("tells how many shortcuts are on screen", () => {
      renderStudio();
      expect(screen.getByTestId("keyboard-shortcuts-studio-result-count").textContent).toBe(
        ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length + " 個快捷鍵",
      );
    });
  });

  describe("the built-in Asterism table", () => {
    it("shows searchable palette navigation in every language with Control on both platforms", () => {
      for (const locale of KEYBOARD_SHORTCUTS_LOCALES) {
        const entries = ASTERISM_KEYBOARD_SHORTCUTS[locale];
        const next = entries.find((entry) => entry.id === "studio-palette-next-previous");
        const groups = entries.find((entry) => entry.id === "studio-palette-group-jump");
        expect(next).toBeDefined();
        expect(next?.keysMac).toEqual(["Ctrl", "N"]);
        expect(next?.keysOther).toEqual(["Ctrl", "N"]);
        expect(groups?.keysMac).toEqual(["PageDown"]);
        expect(groups?.keysOther).toEqual(["PageDown"]);
        expect(keyboardShortcutMatchesQuery(next!, "Ctrl+P")).toBe(true);
        expect(keyboardShortcutMatchesQuery(groups!, "PageUp")).toBe(true);
        expect(next?.description).toMatch(/command palette|命令面板|コマンドパレット|명령 팔레트/i);
      }
    });

    it("ships at least sixteen real shortcuts", () => {
      expect(ASTERISM_KEYBOARD_SHORTCUTS.en.length).toBeGreaterThanOrEqual(16);
    });

    it("renders every built-in shortcut", () => {
      renderStudio();
      expect(itemIds()).toHaveLength(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length);
    });

    it("gives every shortcut a stable id", () => {
      const ids = ASTERISM_KEYBOARD_SHORTCUTS.en.map((entry) => entry.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("covers all five categories", () => {
      renderStudio();
      for (const category of KEYBOARD_SHORTCUT_CATEGORIES) {
        const inCategory = ASTERISM_KEYBOARD_SHORTCUTS.en.filter(
          (entry) => entry.category === category,
        );
        expect(inCategory.length).toBeGreaterThan(0);
      }
      const rendered = new Set(
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-category]"),
        ).map((element) => element.dataset.category ?? ""),
      );
      for (const category of KEYBOARD_SHORTCUT_CATEGORIES) {
        expect(rendered.has(category)).toBe(true);
      }
    });

    it("shows the label of a shortcut", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-item-triage-keep").textContent,
      ).toContain("收錄");
    });

    it("shows the description of a shortcut", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-item-triage-keep").textContent,
      ).toContain("把目前項目收錄到我的清單");
    });

    it("shows the category of a shortcut", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-category-triage-keep").textContent,
      ).toBe("分流");
    });

    it("keeps the table the same size in every locale", () => {
      const sizes = KEYBOARD_SHORTCUTS_LOCALES.map(
        (locale) => ASTERISM_KEYBOARD_SHORTCUTS[locale].length,
      );
      expect(new Set(sizes).size).toBe(1);
    });
  });

  describe("keycap semantics", () => {
    it("renders every key inside a kbd element", () => {
      renderStudio();
      const kbd = Array.from(document.querySelectorAll("kbd"));
      expect(kbd.length).toBeGreaterThanOrEqual(31);
      for (const element of kbd) {
        expect(element.tagName).toBe("KBD");
        expect(element.className).toContain("kbd-key");
      }
    });

    it("renders one kbd per key of a chord", () => {
      renderStudio();
      expect(keysOf("studio-command-palette")).toHaveLength(2);
    });

    it("does not put key glyphs in plain text", () => {
      renderStudio();
      const item = screen.getByTestId("keyboard-shortcuts-studio-item-triage-zen");
      const kbd = item.querySelector("kbd");
      expect(kbd?.textContent).toBe("F");
    });

    it("keeps the keycaps out of the search field", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-search").querySelector("kbd"),
      ).toBeNull();
    });
  });

  describe("platform glyphs", () => {
    it("shows the macOS glyphs when the platform is mac", () => {
      renderStudio({ platform: "mac" });
      expect(keysOf("studio-command-palette")).toEqual(["⌘", "K"]);
    });

    it("shows the Windows / Linux glyphs when the platform is other", () => {
      renderStudio({ platform: "other" });
      expect(keysOf("studio-command-palette")).toEqual(["Ctrl", "K"]);
    });

    it("switches to the macOS glyphs at runtime", () => {
      renderStudio({ platform: "other" });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-platform-mac"));
      expect(keysOf("studio-command-palette")).toEqual(["⌘", "K"]);
    });

    it("switches back to the Windows / Linux glyphs at runtime", () => {
      renderStudio({ platform: "mac" });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-platform-other"));
      expect(keysOf("studio-command-palette")).toEqual(["Ctrl", "K"]);
    });

    it("marks the active platform button as pressed", () => {
      renderStudio({ platform: "mac" });
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-platform-mac").getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-platform-other").getAttribute("aria-pressed"),
      ).toBe("false");
    });

    it("keeps a single platform button pressed", () => {
      renderStudio({ platform: "other" });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-platform-mac"));
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-platform-mac").getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-platform-other").getAttribute("aria-pressed"),
      ).toBe("false");
    });

    it("detects the Windows / Linux platform in a non-mac environment", () => {
      expect(detectKeyboardShortcutPlatform()).toBe("other");
    });

    it("lets an explicit platform win over the detection", () => {
      renderStudio({ platform: "mac" });
      expect(keysOf("studio-command-palette")).toEqual(["⌘", "K"]);
    });
  });

  describe("category capsules", () => {
    it("shows the six category capsules", () => {
      renderStudio();
      for (const filter of KEYBOARD_SHORTCUT_FILTERS) {
        expect(screen.getByTestId("keyboard-shortcuts-studio-filter-" + filter)).toBeTruthy();
      }
      expect(KEYBOARD_SHORTCUT_FILTERS).toHaveLength(6);
    });

    it("marks the all capsule as pressed by default", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-all").getAttribute("aria-pressed"),
      ).toBe("true");
    });

    it("filters by navigation", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-navigation"));
      const rendered = itemIds();
      expect(rendered).toContain("nav-next");
      expect(rendered).not.toContain("triage-keep");
    });

    it("filters by triage", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      const rendered = itemIds();
      expect(rendered).toContain("triage-keep");
      expect(rendered).not.toContain("nav-next");
    });

    it("filters by library", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-library"));
      const rendered = itemIds();
      expect(rendered).toContain("library-note");
      expect(rendered).not.toContain("nav-next");
    });

    it("filters by studios", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-studios"));
      const rendered = itemIds();
      expect(rendered).toContain("studio-command-palette");
      expect(rendered).not.toContain("nav-next");
    });

    it("filters by accessibility", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-accessibility"));
      const rendered = itemIds();
      expect(rendered).toContain("a11y-close");
      expect(rendered).not.toContain("nav-next");
    });

    it("keeps the pressed state on the active capsule only", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-triage").getAttribute("aria-pressed"),
      ).toBe("true");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-all").getAttribute("aria-pressed"),
      ).toBe("false");
    });

    it("counts the shortcuts per category", () => {
      renderStudio();
      const triage = ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].filter(
        (entry) => entry.category === "triage",
      ).length;
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-triage").textContent,
      ).toContain(String(triage));
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-all").textContent,
      ).toContain(String(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length));
    });

    it("shows every shortcut again when all is selected", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-all"));
      expect(itemIds()).toHaveLength(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length);
    });

    it("combines a category filter with the keyword", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      search("復原");
      expect(itemIds()).toEqual(["triage-undo"]);
    });
  });

  describe("live search", () => {
    it("finds a shortcut by its label", () => {
      renderStudio();
      search("收錄");
      expect(itemIds()).toContain("triage-keep");
    });

    it("finds a shortcut by its description", () => {
      renderStudio();
      search("批次選取往下一項");
      expect(itemIds()).toContain("triage-batch-down");
    });

    it("finds a shortcut by its key glyph", () => {
      renderStudio();
      search("⌘");
      expect(itemIds()).toContain("studio-command-palette");
      expect(itemIds()).not.toContain("triage-zen");
    });

    it("ignores the case of the keyword", () => {
      renderStudio({ locale: "en" });
      search("GLOBAL PALETTE");
      expect(itemIds()).toEqual(["studio-command-palette"]);
    });

    it("trims the keyword", () => {
      renderStudio();
      search("   收錄   ");
      expect(itemIds()).toContain("triage-keep");
    });

    it("updates the result count while typing", () => {
      renderStudio();
      search("禪意");
      expect(screen.getByTestId("keyboard-shortcuts-studio-result-count").textContent).toBe(
        "1 個快捷鍵",
      );
    });

    it("shows the empty search state when nothing matches", () => {
      renderStudio();
      search("zzzz-nothing");
      expect(screen.getByTestId("keyboard-shortcuts-studio-no-match")).toBeTruthy();
      expect(screen.getByTestId("keyboard-shortcuts-studio-no-match").textContent).toContain(
        "找不到相符快捷鍵",
      );
    });

    it("empties the search with the clear button", () => {
      renderStudio();
      search("收錄");
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-clear-search"));
      expect(
        (screen.getByTestId("keyboard-shortcuts-studio-search") as HTMLInputElement).value,
      ).toBe("");
      expect(itemIds()).toHaveLength(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length);
    });

    it("resets the filters from the empty state", () => {
      renderStudio();
      search("zzzz-nothing");
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-reset-filters"));
      expect(itemIds()).toHaveLength(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length);
      expect(
        (screen.getByTestId("keyboard-shortcuts-studio-search") as HTMLInputElement).value,
      ).toBe("");
    });

    it("keeps the clear action available while a filter is active", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      expect(screen.getByTestId("keyboard-shortcuts-studio-reset-filters-inline")).toBeTruthy();
    });

    it("resets a category filter from the inline action", () => {
      renderStudio();
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-reset-filters-inline"));
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-all").getAttribute("aria-pressed"),
      ).toBe("true");
      expect(itemIds()).toHaveLength(ASTERISM_KEYBOARD_SHORTCUTS["zh-TW"].length);
    });
  });

  describe("a custom shortcut list", () => {
    it("uses the custom list instead of the built-in one", () => {
      renderStudio({ shortcuts: CUSTOM });
      expect(itemIds()).toEqual(["custom-one", "custom-two"]);
    });

    it("renders the custom categories", () => {
      renderStudio({ shortcuts: CUSTOM });
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-category-custom-one").textContent,
      ).toBe("導覽");
    });

    it("counts the custom list per category", () => {
      renderStudio({ shortcuts: CUSTOM });
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-all").textContent,
      ).toContain("2");
    });

    it("searches the custom list", () => {
      renderStudio({ shortcuts: CUSTOM });
      search("星號");
      expect(itemIds()).toEqual(["custom-two"]);
    });

    it("switches the custom glyphs with the platform", () => {
      renderStudio({ shortcuts: CUSTOM, platform: "other" });
      expect(keysOf("custom-one")).toEqual(["Ctrl", "P"]);
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-platform-mac"));
      expect(keysOf("custom-one")).toEqual(["⌘", "P"]);
    });

    it("shows the empty state for an empty custom list", () => {
      renderStudio({ shortcuts: [] });
      expect(screen.getByTestId("keyboard-shortcuts-studio-empty").textContent).toContain(
        "目前沒有可顯示的快捷鍵",
      );
      expect(screen.queryByTestId("keyboard-shortcuts-studio-list")).toBeNull();
    });
  });

  describe("the Markdown cheat sheet", () => {
    it("calls the host with the Markdown", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      expect(onCopyCheatsheet).toHaveBeenCalledTimes(1);
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(typeof markdown).toBe("string");
      expect(markdown.length).toBeGreaterThan(100);
    });

    it("starts the sheet with a title heading", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(markdown.split("\n")[0]).toBe("# 鍵盤快捷鍵總覽");
    });

    it("gives the sheet a section per category", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      for (const heading of ["## 導覽", "## 分流", "## 館藏", "## 工作室", "## 無障礙"]) {
        expect(markdown).toContain(heading);
      }
    });

    it("puts every key into a Markdown code span", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(markdown).toContain("- " + BT + "Ctrl + K" + BT);
    });

    it("uses the macOS glyphs in the sheet on mac", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet, platform: "mac" });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(markdown).toContain("- " + BT + "⌘ + K" + BT);
    });

    it("names the platform in the sheet", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet, platform: "mac" });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(markdown).toContain("按鍵符號：macOS");
    });

    it("copies the shortcuts that are on screen", async () => {
      const onCopyCheatsheet = vi.fn();
      renderStudio({ onCopyCheatsheet });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-filter-triage"));
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      const markdown = onCopyCheatsheet.mock.calls[0][0] as string;
      expect(markdown).toContain("## 分流");
      expect(markdown).not.toContain("## 導覽");
    });

    it("confirms the copy", async () => {
      renderStudio({ onCopyCheatsheet: vi.fn() });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      await waitFor(() =>
        expect(screen.getByTestId("keyboard-shortcuts-studio-copy").textContent).toContain(
          "已複製速查表",
        ),
      );
    });

    it("reports a failed copy", async () => {
      const onCopyCheatsheet = vi.fn(() => {
        throw new Error("no clipboard");
      });
      renderStudio({ onCopyCheatsheet });
      await act(async () => {
        fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      });
      await waitFor(() =>
        expect(screen.getByTestId("keyboard-shortcuts-studio-copy").textContent).toContain(
          "複製失敗",
        ),
      );
    });

    it("awaits an async host before it confirms", async () => {
      let done = false;
      const onCopyCheatsheet = vi.fn(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        done = true;
      });
      renderStudio({ onCopyCheatsheet });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-copy"));
      await waitFor(() => expect(done).toBe(true));
      expect(screen.getByTestId("keyboard-shortcuts-studio-copy").textContent).toContain(
        "已複製速查表",
      );
    });
  });

  describe("closing", () => {
    it("closes on Escape", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the close button is pressed", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      fireEvent.click(screen.getByTestId("keyboard-shortcuts-studio-close"));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("closes when the backdrop is clicked", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      const backdrop = document.querySelector<HTMLElement>(".drawer-backdrop");
      expect(backdrop).toBeTruthy();
      fireEvent.click(backdrop as HTMLElement);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("stays open for other keys", () => {
      const onClose = vi.fn();
      renderStudio({ onClose });
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "a" });
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe("five languages", () => {
    it("renders the Traditional Chinese copy", () => {
      renderStudio({ locale: "zh-TW" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe("鍵盤快捷鍵總覽");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-library").textContent,
      ).toContain("館藏");
    });

    it("renders the Simplified Chinese copy", () => {
      renderStudio({ locale: "zh-CN" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe("键盘快捷键总览");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-library").textContent,
      ).toContain("收藏");
    });

    it("renders the English copy", () => {
      renderStudio({ locale: "en" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe(
        "Keyboard shortcut studio",
      );
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-studios").textContent,
      ).toContain("Studios");
    });

    it("renders the Japanese copy", () => {
      renderStudio({ locale: "ja" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe(
        "キーボードショートカットスタジオ",
      );
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-triage").textContent,
      ).toContain("仕分け");
    });

    it("renders the Korean copy", () => {
      renderStudio({ locale: "ko" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe(
        "키보드 단축키 스튜디오",
      );
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filter-accessibility").textContent,
      ).toContain("접근성");
    });

    it("falls back to English for an unknown locale", () => {
      renderStudio({ locale: "fr-FR" });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe(
        "Keyboard shortcut studio",
      );
    });

    it("falls back to English when no locale is given", () => {
      renderStudio({ locale: undefined });
      expect(screen.getByTestId("keyboard-shortcuts-studio-title").textContent).toBe(
        "Keyboard shortcut studio",
      );
    });

    it("keeps every locale complete", () => {
      for (const locale of KEYBOARD_SHORTCUTS_LOCALES) {
        cleanup();
        renderStudio({ locale });
        expect(
          screen.getByTestId("keyboard-shortcuts-studio-title").textContent?.length ?? 0,
        ).toBeGreaterThan(0);
        for (const filter of KEYBOARD_SHORTCUT_FILTERS) {
          const capsule = screen.getByTestId("keyboard-shortcuts-studio-filter-" + filter);
          expect(capsule.textContent?.trim().length ?? 0).toBeGreaterThan(0);
        }
        expect(
          screen.getByTestId("keyboard-shortcuts-studio-search").getAttribute("aria-label"),
        ).toBeTruthy();
        expect(itemIds().length).toBe(ASTERISM_KEYBOARD_SHORTCUTS[locale].length);
      }
    });

    it("resolves locales to the five shipped catalogues", () => {
      expect(resolveKeyboardShortcutsLocale("zh-TW")).toBe("zh-TW");
      expect(resolveKeyboardShortcutsLocale("zh-CN")).toBe("zh-CN");
      expect(resolveKeyboardShortcutsLocale("en")).toBe("en");
      expect(resolveKeyboardShortcutsLocale("ja")).toBe("ja");
      expect(resolveKeyboardShortcutsLocale("ko")).toBe("ko");
      expect(resolveKeyboardShortcutsLocale("en-US")).toBe("en");
      expect(resolveKeyboardShortcutsLocale("zh")).toBe("zh-TW");
      expect(resolveKeyboardShortcutsLocale("de")).toBe("en");
      expect(resolveKeyboardShortcutsLocale(undefined)).toBe("en");
    });
  });

  describe("accessibility and safety", () => {
    it("keeps every accessible name inside its visible text", () => {
      renderStudio();
      const dialog = screen.getByRole("dialog");
      const labelled = Array.from(
        dialog.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label], input[aria-label]"),
      );
      expect(labelled.length).toBeGreaterThan(0);
      for (const element of labelled) {
        const visible = (element.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!visible) continue;
        expect(element.getAttribute("aria-label") ?? "").toContain(visible);
      }
    });

    it("keeps the accessible name inside the visible text in every locale", () => {
      for (const locale of KEYBOARD_SHORTCUTS_LOCALES) {
        cleanup();
        renderStudio({ locale });
        const dialog = screen.getByRole("dialog");
        const labelled = Array.from(
          dialog.querySelectorAll<HTMLElement>("button[aria-label], a[aria-label]"),
        );
        for (const element of labelled) {
          const visible = (element.textContent ?? "").replace(/\s+/g, " ").trim();
          if (!visible) continue;
          expect(element.getAttribute("aria-label") ?? "").toContain(visible);
        }
      }
    });

    it("exposes the pressed state of every capsule", () => {
      renderStudio();
      for (const filter of KEYBOARD_SHORTCUT_FILTERS) {
        const capsule = screen.getByTestId("keyboard-shortcuts-studio-filter-" + filter);
        expect(capsule.getAttribute("aria-pressed")).toMatch(/true|false/);
      }
    });

    it("names the filter row and the platform switch", () => {
      renderStudio();
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-filters").getAttribute("aria-label"),
      ).toBe("快捷鍵分類");
      expect(
        screen.getByTestId("keyboard-shortcuts-studio-platform").getAttribute("aria-label"),
      ).toBe("按鍵符號");
    });

    it("never uses an HTML escape hatch", () => {
      expect(SOURCE).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML/);
    });

    it("never hardcodes a colour", () => {
      expect(SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(SOURCE).not.toMatch(/\brgba?\(/);
      expect(SOURCE).not.toMatch(/\bhsla?\(/);
    });

    it("stays independent from the core engine", () => {
      expect(SOURCE).not.toMatch(/import[^;]*@asterism\/core/);
      expect(SOURCE).not.toMatch(/import[^;]*i18n/);
    });

    it("keeps the dialog inside a 390px viewport", () => {
      Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
      renderStudio();
      const dialog = screen.getByRole("dialog");
      expect(dialog.className.match(/\b(max-)?w-\S+/g)).toEqual(["w-full", "max-w-[720px]"]);
      expect(dialog.className).toContain("overflow-hidden");
      const wide = Array.from(dialog.querySelectorAll<HTMLElement>("[style]")).filter((element) =>
        /width:\s*\d+px/.test(element.getAttribute("style") ?? ""),
      );
      expect(wide).toHaveLength(0);
    });

    it("lets long text wrap instead of overflowing", () => {
      renderStudio();
      expect(SOURCE).toContain("overflow-x-hidden");
      expect(SOURCE).toContain("[overflow-wrap:anywhere]");
      expect(SOURCE).toContain("max-w-full");
    });
  });

  describe("helpers", () => {
    it("returns the glyphs of a platform", () => {
      const entry = CUSTOM[0];
      expect(shortcutKeys(entry, "mac")).toEqual(["⌘", "P"]);
      expect(shortcutKeys(entry, "other")).toEqual(["Ctrl", "P"]);
    });

    it("falls back to the other platform when a list is empty", () => {
      const entry: KeyboardShortcutEntry = {
        id: "one-side",
        category: "navigation",
        keysMac: [],
        keysOther: ["Ctrl", "Q"],
        label: "只有 Windows 的快捷鍵",
      };
      expect(shortcutKeys(entry, "mac")).toEqual(["Ctrl", "Q"]);
      expect(shortcutKeys(entry, "other")).toEqual(["Ctrl", "Q"]);
    });

    it("matches a shortcut by label, description and keys", () => {
      const entry = CUSTOM[0];
      expect(keyboardShortcutMatchesQuery(entry, "")).toBe(true);
      expect(keyboardShortcutMatchesQuery(entry, "面板")).toBe(true);
      expect(keyboardShortcutMatchesQuery(entry, "自訂")).toBe(true);
      expect(keyboardShortcutMatchesQuery(entry, "ctrl")).toBe(true);
      expect(keyboardShortcutMatchesQuery(entry, "nothing")).toBe(false);
    });

    it("builds a Markdown sheet with a heading per category", () => {
      const markdown = buildKeyboardCheatsheetMarkdown({
        entries: CUSTOM,
        locale: "en",
        platform: "other",
        title: "My sheet",
      });
      expect(markdown.split("\n")[0]).toBe("# My sheet");
      expect(markdown).toContain("## Navigation");
      expect(markdown).toContain("## Triage");
      expect(markdown).toContain("- " + BT + "Ctrl + P" + BT + " — 開啟面板");
      expect(markdown).toContain("- " + BT + "G" + BT + " — 標記星號");
    });

    it("leaves out the categories that have no shortcut", () => {
      const markdown = buildKeyboardCheatsheetMarkdown({
        entries: [CUSTOM[1]],
        locale: "en",
        platform: "other",
      });
      expect(markdown).toContain("## Triage");
      expect(markdown).not.toContain("## Navigation");
    });

    it("keeps the built-in table complete in every locale", () => {
      for (const locale of KEYBOARD_SHORTCUTS_LOCALES) {
        const entries = ASTERISM_KEYBOARD_SHORTCUTS[locale];
        expect(entries.length).toBeGreaterThanOrEqual(16);
        for (const entry of entries) {
          expect(entry.label.length).toBeGreaterThan(0);
          expect((entry.description ?? "").length).toBeGreaterThan(0);
          expect(entry.keysMac.length).toBeGreaterThan(0);
          expect(entry.keysOther.length).toBeGreaterThan(0);
        }
      }
    });
  });
});

