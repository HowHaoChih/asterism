import { describe, expect, it } from "vitest";
import { scaleFontSizes } from "./fontScale";

describe("scaleFontSizes", () => {
  it("scales pixel sizes, minified or not", () => {
    expect(scaleFontSizes("a{font-size:13px}")).toBe("a{font-size: calc(13px * var(--font-scale, 1))}");
    expect(scaleFontSizes("a { font-size: 14.5px; color: red; }")).toBe(
      "a { font-size: calc(14.5px * var(--font-scale, 1)); color: red; }",
    );
    expect(scaleFontSizes("a{font-size:12px !important}")).toContain("var(--font-scale, 1)) !important");
  });

  it("leaves relative sizes, other properties and its own output alone", () => {
    const css = "a{font-size:.875em;line-height:20px;--x-font-size:13px;width:13px}";
    expect(scaleFontSizes(css)).toBe(css);
    const once = scaleFontSizes("a{font-size:13px}");
    expect(scaleFontSizes(once)).toBe(once);
  });
});
