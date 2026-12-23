// @vitest-environment happy-dom
/** The query field: exact completions, removable chips, and a keyboard that never traps. */
import { readFileSync } from "node:fs";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import {
  SEARCH_BAR_COPY,
  SEARCH_BAR_LOCALES,
  SearchQueryBar,
  applySearchSuggestion,
  formatSearchChip,
  resolveSearchBarLocale,
  type SearchBarChip,
  type SearchBarSuggestion,
  type SearchQueryBarProps,
} from "../src/components/SearchQueryBar";

afterEach(cleanup);

const RUST: SearchBarChip = { id: "c1", kind: "lang", value: "rust", negated: false };
const STARS: SearchBarChip = { id: "c2", kind: "stars", value: ">1000", negated: false };
const NOT_GO: SearchBarChip = { id: "c3", kind: "lang", value: "go", negated: true };

function suggest(
  insertText: string,
  replaceStart: number,
  replaceEnd: number,
  category: SearchBarSuggestion["category"] = "value",
): SearchBarSuggestion {
  return {
    insertText,
    displayLabel: insertText,
    description: `about ${insertText}`,
    category,
    replaceStart,
    replaceEnd,
  };
}

/** Completions for `lang:r`, replacing the whole token. */
const LANGS = [suggest("lang:rust", 0, 6), suggest("lang:ruby", 0, 6), suggest("lang:r", 0, 6)];

const input = () => screen.getByRole("combobox") as HTMLInputElement;
const options = () => screen.queryAllByRole("option");
const selected = () =>
  options().filter((option) => option.getAttribute("aria-selected") === "true");

function type(value: string, caret = value.length) {
  const field = input();
  field.focus();
  fireEvent.change(field, { target: { value, selectionStart: caret, selectionEnd: caret } });
}

/** Presses a key in the field and reports whether the browser default was cancelled. */
function press(key: string, init: Record<string, unknown> = {}): boolean {
  const event = createEvent.keyDown(input(), { key, ...init });
  fireEvent(input(), event);
  return event.defaultPrevented;
}

/** A parent that keeps the value, as a real view does. */
function setup(props: Partial<SearchQueryBarProps> = {}) {
  const onChange = vi.fn<(value: string, cursor: number) => void>();
  const onRemoveChip = vi.fn<(id: string) => void>();
  function Parent() {
    const [value, setValue] = useState(props.value ?? "");
    const [chips, setChips] = useState(props.chips ?? []);
    return (
      <>
        <SearchQueryBar
          {...props}
          value={value}
          chips={chips}
          onChange={(next, cursor) => {
            onChange(next, cursor);
            setValue(next);
          }}
          onRemoveChip={(id) => {
            onRemoveChip(id);
            setChips((all) => all.filter((chip) => chip.id !== id));
          }}
        />
        <button type="button">outside</button>
      </>
    );
  }
  return { onChange, onRemoveChip, ...render(<Parent />) };
}

describe("pure helpers", () => {
  it("replaces exactly the given range and puts the caret after the insertion", () => {
    expect(applySearchSuggestion("foo la bar", suggest("lang:", 4, 6))).toEqual({
      value: "foo lang: bar",
      cursor: 9,
    });
  });

  it("inserts without removing anything when the range is empty", () => {
    expect(applySearchSuggestion("lang:", suggest("rust", 5, 5))).toEqual({
      value: "lang:rust",
      cursor: 9,
    });
  });

  it.each([
    [-5, 2, "Xc"],
    [1, 99, "aX"],
    [2, 1, "abXc"],
    [50, 60, "abcX"],
  ])("clamps an out-of-range replacement %i..%i", (start, end, expected) => {
    expect(applySearchSuggestion("abc", suggest("X", start, end)).value).toBe(expected);
  });

  it("formats chips in query syntax", () => {
    expect([RUST, STARS, NOT_GO].map(formatSearchChip)).toEqual([
      "lang:rust",
      "stars:>1000",
      "-lang:go",
    ]);
  });
});

describe("typing", () => {
  it("reports the new value with the caret at its end", () => {
    const { onChange } = setup();
    type("lang:rust");
    expect(onChange).toHaveBeenCalledWith("lang:rust", 9);
  });

  it("reports a caret in the middle of the value", () => {
    const { onChange } = setup({ value: "lag:rust" });
    type("lang:rust", 3);
    expect(onChange).toHaveBeenLastCalledWith("lang:rust", 3);
  });

  it("reports a caret that moves without an edit, once", () => {
    const { onChange } = setup({ value: "lang:rust stars:>1" });
    input().focus();
    input().setSelectionRange(4, 4);
    fireEvent.keyUp(input(), { key: "ArrowLeft" });
    fireEvent.keyUp(input(), { key: "ArrowLeft" });
    expect(onChange.mock.calls.filter(([, cursor]) => cursor === 4)).toEqual([
      ["lang:rust stars:>1", 4],
    ]);
  });

  it("does not report a selected range as a caret", () => {
    const { onChange } = setup({ value: "lang:rust" });
    input().focus();
    onChange.mockClear();
    input().setSelectionRange(0, 4);
    fireEvent.keyUp(input(), { key: "ArrowLeft" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays controlled when the parent ignores an edit", () => {
    render(<SearchQueryBar value="kept" chips={[]} onChange={() => {}} onRemoveChip={() => {}} />);
    type("changed");
    expect(input().value).toBe("kept");
  });
});

describe("chips", () => {
  it("renders every chip in a named list", () => {
    setup({ chips: [RUST, STARS, NOT_GO] });
    const list = screen.getByRole("list", { name: "Applied filters" });
    expect(within(list).getAllByRole("listitem").map((chip) => chip.textContent)).toEqual([
      "lang:rust",
      "stars:>1000",
      "Exclude-lang:go",
    ]);
  });

  it("renders no list without chips", () => {
    setup();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("removes the chip that was clicked", () => {
    const { onRemoveChip } = setup({ chips: [RUST, STARS] });
    fireEvent.click(screen.getByRole("button", { name: "Remove stars:>1000" }));
    expect(onRemoveChip.mock.calls).toEqual([["c2"]]);
    expect(screen.getAllByTestId("search-chip")).toHaveLength(1);
  });

  it("marks a negated chip with a minus, a word and a dashed edge", () => {
    setup({ chips: [RUST, NOT_GO] });
    const [plain, negated] = screen.getAllByTestId("search-chip");
    expect(negated!.textContent).toContain("Exclude");
    expect(negated!.textContent).toContain("-lang:go");
    expect(negated!.className).toContain("border-dashed");
    expect(plain!.textContent).toBe("lang:rust");
    expect(plain!.className).not.toContain("border-dashed");
    expect(screen.getByRole("button", { name: "Remove exclusion -lang:go" })).toBeTruthy();
  });

  it("moves focus to the next chip, then the previous one, then the field", () => {
    setup({ chips: [RUST, STARS, NOT_GO] });
    fireEvent.click(screen.getByRole("button", { name: "Remove stars:>1000" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove exclusion -lang:go");
    fireEvent.click(document.activeElement!);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove lang:rust");
    fireEvent.click(document.activeElement!);
    expect(document.activeElement).toBe(input());
  });

  it("uses plain buttons, so a surrounding form is never submitted", () => {
    setup({ value: "x", chips: [RUST, NOT_GO] });
    const bar = screen.getByTestId("search-query-bar");
    const types = within(bar).getAllByRole("button").map((button) => button.getAttribute("type"));
    expect(types).toEqual(["button", "button", "button"]);
  });
});

describe("suggestion list", () => {
  it("stays closed on focus and opens on typing", () => {
    setup({ suggestions: LANGS });
    input().focus();
    expect(options()).toHaveLength(0);
    type("lang:r");
    expect(options()).toHaveLength(3);
    expect(options()[0]!.textContent).toBe("lang:rust about lang:rust");
  });

  it("opens on click without highlighting anything", () => {
    setup({ value: "lang:r", suggestions: LANGS });
    fireEvent.click(input());
    expect(options()).toHaveLength(3);
    expect(selected()).toHaveLength(0);
  });

  it("highlights the first completion of a typed prefix", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    expect(selected()).toEqual([options()[0]]);
  });

  it("ArrowDown cycles forward and wraps", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    const seen = [1, 2, 3].map(() => {
      expect(press("ArrowDown")).toBe(true);
      return options().indexOf(selected()[0]!);
    });
    expect(seen).toEqual([1, 2, 0]);
  });

  it("ArrowUp cycles backward and wraps", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    press("ArrowUp");
    expect(selected()).toEqual([options()[2]]);
    press("ArrowUp");
    expect(selected()).toEqual([options()[1]]);
  });

  it.each([
    ["ArrowDown", 0],
    ["ArrowUp", 2],
  ])("%s opens a closed list at row %i", (key, row) => {
    setup({ value: "lang:r", suggestions: LANGS });
    input().focus();
    press(key);
    expect(selected()).toEqual([options()[row]]);
  });

  it("leaves the arrows alone when there is nothing to suggest", () => {
    setup({ value: "abc" });
    expect(press("ArrowDown")).toBe(false);
    expect(press("ArrowUp")).toBe(false);
  });

  it.each(["Enter", "Tab"])("%s applies the highlighted row over its exact range", (key) => {
    const { onChange } = setup({
      value: "cli lang:r stars:>10",
      suggestions: [suggest("lang:rust", 4, 10), suggest("lang:ruby", 4, 10)],
    });
    input().focus();
    press("ArrowDown");
    press("ArrowDown");
    expect(press(key)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith("cli lang:ruby stars:>10", 13);
    expect(input().value).toBe("cli lang:ruby stars:>10");
    expect(input().selectionStart).toBe(13);
    expect(input().selectionEnd).toBe(13);
    expect(options()).toHaveLength(0);
  });

  it("applies a clicked row and keeps focus in the field", () => {
    const { onChange } = setup({ suggestions: LANGS });
    type("lang:r");
    const down = createEvent.mouseDown(options()[1]!);
    fireEvent(options()[1]!, down);
    expect(down.defaultPrevented).toBe(true);
    // React holds back select events until the button is released.
    fireEvent.mouseUp(options()[1]!);
    fireEvent.click(options()[1]!);
    expect(onChange).toHaveBeenLastCalledWith("lang:ruby", 9);
    expect(document.activeElement).toBe(input());
  });

  it("highlights the row under a moving pointer", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    fireEvent.mouseMove(options()[2]!);
    expect(selected()).toEqual([options()[2]]);
  });

  it("stays open after an operator, which still needs a value", () => {
    const { onChange } = setup({ suggestions: [suggest("lang:", 0, 2, "operator")] });
    type("la");
    press("Enter");
    // React raises select from this same key press; the old text must not come back.
    expect(onChange.mock.calls.slice(1)).toEqual([["lang:", 5]]);
    expect(input().value).toBe("lang:");
    expect(options()).toHaveLength(1);
  });

  it("drops the highlight when the caret moves, so Tab leaves the field again", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    expect(selected()).toHaveLength(1);
    input().setSelectionRange(2, 2);
    fireEvent.keyUp(input(), { key: "ArrowLeft" });
    expect(options()).toHaveLength(3);
    expect(selected()).toHaveLength(0);
    expect(press("Tab")).toBe(false);
  });

  it("keeps the highlight in range when the list shrinks", () => {
    const props = { value: "lang:r", chips: [], onChange: () => {}, onRemoveChip: () => {} };
    const { rerender } = render(<SearchQueryBar {...props} suggestions={LANGS} />);
    press("ArrowUp");
    rerender(<SearchQueryBar {...props} suggestions={LANGS.slice(0, 1)} />);
    expect(selected()).toEqual([options()[0]]);
  });
});

describe("keys that belong to someone else", () => {
  it.each(["Enter", "Tab"])("%s passes through while nothing is highlighted", (key) => {
    const { onChange } = setup({ value: "lang:r", suggestions: LANGS });
    fireEvent.click(input());
    onChange.mockClear();
    expect(press(key)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not highlight operators offered at an empty position", () => {
    setup({ suggestions: [suggest("lang:", 4, 4, "operator")] });
    type("cli ");
    expect(options()).toHaveLength(1);
    expect(press("Enter")).toBe(false);
    expect(press("Tab")).toBe(false);
  });

  it("does not highlight a completion that is already typed in full", () => {
    setup({ suggestions: [suggest("lang:rust", 0, 9)] });
    type("lang:rust");
    expect(selected()).toHaveLength(0);
    expect(press("Enter")).toBe(false);
  });

  it("Shift+Tab leaves the field instead of completing", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    expect(press("Tab", { shiftKey: true })).toBe(false);
    expect(input().value).toBe("lang:r");
  });

  it.each(["Enter", "ArrowDown", "Escape"])("leaves %s to an open IME composition", (key) => {
    setup({ suggestions: LANGS });
    type("lang:r");
    expect(press(key, { isComposing: true })).toBe(false);
    expect(press(key, { keyCode: 229 })).toBe(false);
    expect(input().value).toBe("lang:r");
    expect(selected()).toEqual([options()[0]]);
  });
});

describe("closing", () => {
  it("Escape closes the list first and reaches the page on the second press", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    try {
      setup({ suggestions: LANGS });
      type("lang:r");
      expect(press("Escape")).toBe(true);
      expect(options()).toHaveLength(0);
      expect(outer).not.toHaveBeenCalled();
      expect(press("Escape")).toBe(false);
      expect(outer).toHaveBeenCalledTimes(1);
      expect(input().value).toBe("lang:r");
    } finally {
      document.removeEventListener("keydown", outer);
    }
  });

  it("reopens on typing after Escape", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    press("Escape");
    type("lang:ru");
    expect(options()).toHaveLength(3);
  });

  it("closes when the pointer goes down outside, not inside", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    fireEvent.pointerDown(options()[0]!);
    expect(options()).toHaveLength(3);
    fireEvent.pointerDown(screen.getByText("outside"));
    expect(options()).toHaveLength(0);
  });

  it("closes when focus leaves the field", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    fireEvent.blur(input());
    expect(options()).toHaveLength(0);
  });
});

describe("clear button", () => {
  const clearButton = () => screen.queryByRole("button", { name: "Clear search and filters" });

  it("shows only when there is a value or a chip", () => {
    const props = { onChange: () => {}, onRemoveChip: () => {} };
    const { rerender } = render(<SearchQueryBar {...props} value="" chips={[]} />);
    expect(clearButton()).toBeNull();
    rerender(<SearchQueryBar {...props} value=" " chips={[]} />);
    expect(clearButton()).not.toBeNull();
    rerender(<SearchQueryBar {...props} value="" chips={[RUST]} />);
    expect(clearButton()).not.toBeNull();
  });

  it("calls onClearAll alone and returns focus to the field", () => {
    const onClearAll = vi.fn();
    const { onChange } = setup({ value: "abc", onClearAll });
    fireEvent.click(clearButton()!);
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalledWith("", 0);
    expect(document.activeElement).toBe(input());
  });

  it("empties the value itself without onClearAll", () => {
    const { onChange } = setup({ value: "abc" });
    fireEvent.click(clearButton()!);
    expect(onChange).toHaveBeenLastCalledWith("", 0);
    expect(input().value).toBe("");
  });
});

describe("combobox semantics", () => {
  it("describes a closed list", () => {
    setup({ suggestions: LANGS });
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().getAttribute("aria-autocomplete")).toBe("list");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("points at the list and the highlighted row when open", () => {
    setup({ suggestions: LANGS });
    type("lang:r");
    const list = screen.getByRole("listbox", { name: "Search suggestions" });
    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().getAttribute("aria-controls")).toBe(list.id);
    press("ArrowDown");
    expect(input().getAttribute("aria-activedescendant")).toBe(options()[1]!.id);
    expect(document.getElementById(options()[1]!.id)).toBe(options()[1]);
  });

  it("is not expanded without suggestions", () => {
    setup();
    type("abc");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps ids apart when two bars share a page", () => {
    setup();
    setup();
    const [a, b] = screen.getAllByRole("combobox");
    expect(a!.getAttribute("aria-controls")).not.toBe(b!.getAttribute("aria-controls"));
  });

  it("announces how many suggestions there are", () => {
    setup({ suggestions: LANGS });
    expect(screen.getByRole("status").textContent).toBe("");
    type("lang:r");
    expect(screen.getByRole("status").textContent).toBe("3 suggestions");
  });

  it("takes its name from ariaLabel, then the placeholder", () => {
    const props = { value: "", chips: [], onChange: () => {}, onRemoveChip: () => {} };
    const { rerender } = render(<SearchQueryBar {...props} placeholder="Find" />);
    expect(input().getAttribute("aria-label")).toBe("Find");
    rerender(<SearchQueryBar {...props} placeholder="Find" ariaLabel="Find repositories" />);
    expect(input().getAttribute("aria-label")).toBe("Find repositories");
    expect(input().placeholder).toBe("Find");
  });
});

describe("languages", () => {
  it.each(SEARCH_BAR_LOCALES)("%s: visible words are part of every name (WCAG 2.5.3)", (locale) => {
    const copy = SEARCH_BAR_COPY[locale];
    setup({ locale, chips: [RUST, NOT_GO] });
    const [clear, plain, negated] = within(screen.getByTestId("search-query-bar")).getAllByRole(
      "button",
    );
    expect(clear!.textContent).toBe(copy.clear);
    expect(clear!.getAttribute("aria-label")).toContain(copy.clear);
    expect(plain!.getAttribute("aria-label")).toContain("lang:rust");
    expect(negated!.getAttribute("aria-label")).toContain("-lang:go");
    expect(negated!.getAttribute("aria-label")).not.toBe(copy.remove("-lang:go", false));
    expect(screen.getAllByTestId("search-chip")[1]!.textContent).toContain(copy.excluded);
    expect(input().placeholder).toBe(copy.placeholder);
  });

  it("names the remove button as specified in Traditional Chinese", () => {
    setup({ locale: "zh-TW", chips: [RUST, NOT_GO] });
    expect(screen.getByRole("button", { name: "移除 lang:rust" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "移除排除條件 -lang:go" })).toBeTruthy();
  });

  it.each(["fr", "", "toString", null, undefined])("falls back to English for %s", (locale) => {
    expect(resolveSearchBarLocale(locale)).toBe("en");
  });

  it("counts one suggestion in the singular", () => {
    expect(SEARCH_BAR_COPY.en.count(1)).toBe("1 suggestion");
  });
});

describe("safety", () => {
  const HOSTILE = '<img src=x onerror="alert(1)">';

  it("shows hostile text as text everywhere", () => {
    const { container } = setup({
      value: HOSTILE,
      placeholder: HOSTILE,
      chips: [{ ...RUST, value: HOSTILE }],
      suggestions: [{ ...suggest(HOSTILE, 0, 0), description: HOSTILE }],
    });
    fireEvent.click(input());
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByTestId("search-chip").textContent).toBe(`lang:${HOSTILE}`);
    expect(options()[0]!.textContent).toBe(`${HOSTILE} ${HOSTILE}`);
  });

  it("never sets raw HTML and imports nothing from core", () => {
    const source = readFileSync("src/components/SearchQueryBar.tsx", "utf8");
    expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
    expect(source).not.toContain("@asterism/core");
  });
});
