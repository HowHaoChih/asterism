import { describe, expect, it } from "vitest";
import { matchPaletteNavigationKey, PALETTE_NAVIGATION_KEYS } from "../src/lib/paletteNavigationKeys";

describe("command palette navigation keys", () => {
  it("shares the visible Control and page key labels", () => {
    expect(PALETTE_NAVIGATION_KEYS.next.keys).toEqual(["Ctrl", "N"]);
    expect(PALETTE_NAVIGATION_KEYS.previous.keys).toEqual(["Ctrl", "P"]);
    expect(PALETTE_NAVIGATION_KEYS.nextGroup.keys).toEqual(["PageDown"]);
    expect(PALETTE_NAVIGATION_KEYS.previousGroup.keys).toEqual(["PageUp"]);
  });

  it.each([
    [{ key: "n", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, "next"],
    [{ key: "P", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, "previous"],
    [{ key: "PageDown", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "nextGroup"],
    [{ key: "PageUp", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, "previousGroup"],
  ] as const)("matches %o", (event, expected) => {
    expect(matchPaletteNavigationKey(event)).toBe(expected);
  });

  it.each([
    { key: "n", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true },
    { key: "n", ctrlKey: true, metaKey: true, altKey: false, shiftKey: false },
    { key: "n", ctrlKey: true, metaKey: false, altKey: true, shiftKey: false },
    { key: "n", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false },
    { key: "PageDown", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
    { key: "PageUp", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true },
  ])("does not claim modified key %o", (event) => {
    expect(matchPaletteNavigationKey(event)).toBeNull();
  });
});
