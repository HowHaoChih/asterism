import { describe, expect, it } from "vitest";
import { filterShortcutsForTab, isExploreOnlyShortcut } from "./shortcutScope";

describe("explore shortcut scope", () => {
  it("marks the Explore-only keys", () => {
    for (const key of ["J", "K", "N", "F", "Enter", "S", "X", "O", "Z", "/"]) {
      expect(isExploreOnlyShortcut(key)).toBe(true);
    }
    expect(isExploreOnlyShortcut("Esc")).toBe(false);
  });

  it("keeps every shortcut on the Explore tab", () => {
    const items = [
      { keys: ["J", "K"] },
      { keys: ["Esc"] },
    ];
    expect(filterShortcutsForTab(items, true)).toHaveLength(2);
  });

  it("drops the Explore-only shortcuts on other tabs", () => {
    const items = [
      { keys: ["J", "K"] },
      { keys: ["Esc"] },
    ];
    const filtered = filterShortcutsForTab(items, false);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].keys).toEqual(["Esc"]);
  });
});
