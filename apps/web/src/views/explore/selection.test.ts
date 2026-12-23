import { describe, expect, it } from "vitest";
import { clampSelectedIndex, nextSelectedIndex } from "./helpers";

describe("explore selection index", () => {
  it("clamps an index that is past the mounted page back into range", () => {
    expect(clampSelectedIndex(150, 80)).toBe(79);
    expect(clampSelectedIndex(5, 80)).toBe(5);
    expect(clampSelectedIndex(-3, 80)).toBe(0);
  });

  it("keeps 0 for an empty list", () => {
    expect(clampSelectedIndex(12, 0)).toBe(0);
    expect(clampSelectedIndex(-1, 0)).toBe(0);
  });

  it("never moves the selection on an empty list", () => {
    expect(nextSelectedIndex(0, 0, 1)).toBe(0);
    expect(nextSelectedIndex(0, 0, -1)).toBe(0);
  });

  it("moves within bounds and stops at the edges", () => {
    expect(nextSelectedIndex(0, 3, 1)).toBe(1);
    expect(nextSelectedIndex(2, 3, 1)).toBe(2);
    expect(nextSelectedIndex(1, 3, -1)).toBe(0);
    expect(nextSelectedIndex(0, 3, -1)).toBe(0);
  });
});
