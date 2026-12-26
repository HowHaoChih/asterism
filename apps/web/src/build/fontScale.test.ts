import { describe, expect, it } from "vitest";
import { scaleFontSizes, scaleInlineFontSizes } from "./fontScale";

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

describe("sizes outside the pixel declarations", () => {
  it("scales the Tailwind text utilities", () => {
    expect(scaleFontSizes(".text-xl{font-size:var(--text-xl)}")).toBe(
      ".text-xl{font-size: calc(var(--text-xl) * var(--font-scale, 1))}",
    );
  });

  it("scales literal inline sizes and leaves computed ones and SVG attributes alone", () => {
    const scaled = 'fontSize: "calc(12.5px * var(--font-scale, 1))"';
    expect(scaleInlineFontSizes("style={{ fontSize: 12.5 }}")).toBe(`style={{ ${scaled} }}`);
    expect(scaleInlineFontSizes("{ fontSize: 12.5, gap: 4 }")).toBe(`{ ${scaled}, gap: 4 }`);
    const untouched = "<text fontSize={11} />; ({ fontSize: size * 2, x: fontSize, maxFontSize: 3 })";
    expect(scaleInlineFontSizes(untouched)).toBe(untouched);
  });
});
