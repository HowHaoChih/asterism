import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPreferencesPack, readPreferencesPack } from "@asterism/core";
import { paletteActions, searchCommandPalette } from "../src/components/CommandPalette";
import {
  FONT_SCALE_ORDER,
  FONT_SCALE_VALUES,
  FONT_SIZE_COPY,
  fontScalePercent,
  fontSizeShortcut,
  stepFontScale,
} from "../src/lib/appearancePreferences";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

describe("font size steps", () => {
  it("has four ascending sizes and stops at both ends", () => {
    expect(FONT_SCALE_ORDER.map(fontScalePercent)).toEqual(["92.5%", "100%", "112.5%", "125%"]);
    expect(stepFontScale("default", 1)).toBe("comfortable");
    expect(stepFontScale("large", 1)).toBe("large");
    expect(stepFontScale("compact", -1)).toBe("compact");
  });

  it("takes Alt with =, - or 0 and leaves browser zoom alone", () => {
    const press = (code: string, extra = {}) =>
      fontSizeShortcut({ code, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });
    expect([press("Equal"), press("Minus"), press("Digit0")]).toEqual(["larger", "smaller", "reset"]);
    expect(press("Equal", { ctrlKey: true })).toBeNull();
    expect(press("Equal", { altKey: false, metaKey: true })).toBeNull();
    expect(press("Digit1")).toBeNull();
  });

  it("is applied before the first paint with the same values", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const table = /var sizes = (\{[^}]*\});/.exec(html)?.[1] ?? "";
    expect(new Function(`return (${table})`)()).toEqual(FONT_SCALE_VALUES);
  });

  it("travels in a preferences pack", () => {
    const pack = buildPreferencesPack({ "appearance.readingSize": "large" });
    const reading = readPreferencesPack(JSON.stringify(pack));
    expect(reading.ok && reading.pack.preferences).toEqual({ "appearance.readingSize": "large" });
  });
});

describe("font size commands", () => {
  it("offers all seven commands in every language, without English fallbacks", () => {
    const english = paletteActions("en").filter(({ id }) => id.startsWith("font:"));
    expect(english).toHaveLength(7);
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const labels = paletteActions(locale).filter(({ id }) => id.startsWith("font:"));
      for (const [i, { label }] of labels.entries()) expect(label).not.toBe(english[i].label);
      for (const name of Object.values(FONT_SIZE_COPY[locale].names)) {
        expect(Object.values(FONT_SIZE_COPY.en.names)).not.toContain(name);
      }
    }
  });

  it("finds them by their local name", () => {
    const data = { actions: paletteActions("zh-TW"), repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };
    expect(searchCommandPalette("放大字體", data).actions[0]?.id).toBe("font:larger");
  });
});
