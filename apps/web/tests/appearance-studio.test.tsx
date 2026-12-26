// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  APPEARANCE_STUDIO_COPY,
  AppearanceStudioPanel,
  type AppearanceStudioPanelProps,
} from "../src/components/AppearanceStudioPanel";
import {
  ACCENT_PALETTES,
  ACCENT_PALETTE_ORDER,
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE_PREFERENCES,
  FONT_SCALE_ORDER,
  FONT_SCALE_VALUES,
  MOTION_ORDER,
  applyAppearancePreferences,
  computeContrastRatio,
  readAppearancePreferences,
  writeAppearancePreferences,
  type AppearancePreferences,
} from "../src/lib/appearancePreferences";

const AA = 4.5;
const THEMES = ["dark", "light"] as const;
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const EN = APPEARANCE_STUDIO_COPY.en;
const CUSTOM: AppearancePreferences = { accent: "rose", fontScale: "comfortable", motion: "reduce" };

/** The reference backgrounds of the spec. */
const BACKGROUND = { dark: "#0c0f16", light: "#faf8f5" };

const css = readFileSync(resolve(__dirname, "../src/styles/app.css"), "utf8");

/** Surfaces the accent really sits on, read from app.css so a token change is caught here. */
function appSurfaces(theme: "dark" | "light"): string[] {
  const start = css.indexOf(`[data-theme="${theme}"] {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return ["--frame-bg", "--surface-canvas", "--bg-subtle", "--surface", "--surface-hover", "--surface-elevated", "--surface-subtle"].map(
    (name) => {
      const hex = new RegExp(`${name}: (#[0-9a-f]{6});`).exec(block)?.[1];
      if (!hex) throw new Error(`${name} not found for ${theme}`);
      return hex;
    },
  );
}

/** `rgba(r, g, b, a)` painted over an opaque hex. */
function composite(rgba: string, under: string): string {
  const [r, g, b, a] = rgba.match(/[\d.]+/g)!.map(Number);
  return `#${[r, g, b]
    .map((c, i) => {
      const base = Number.parseInt(under.slice(1 + i * 2, 3 + i * 2), 16);
      return Math.round(c * a + base * (1 - a)).toString(16).padStart(2, "0");
    })
    .join("")}`;
}

const storageWith = (raw: string | null) => ({ getItem: () => raw });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("computeContrastRatio", () => {
  it("gives the WCAG reference values", () => {
    expect(computeContrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(computeContrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(computeContrastRatio("#abcdef", "#abcdef")).toBe(1);
  });

  it("ignores order, case and shorthand", () => {
    expect(computeContrastRatio("#FFF", "#944208")).toBe(computeContrastRatio("#944208", "#ffffff"));
  });

  it("fails closed on anything that is not an opaque hex", () => {
    for (const bad of ["", "red", "#12", "#12345678", "rgba(0, 0, 0, 1)"]) {
      expect(computeContrastRatio(bad, "#ffffff")).toBeNaN();
    }
  });
});

describe("accent palettes meet WCAG AA", () => {
  const cases = ACCENT_PALETTE_ORDER.flatMap((id) => THEMES.map((theme) => ({ id, theme })));

  it.each(cases)("$id / $theme: accent on the background", ({ id, theme }) => {
    expect(computeContrastRatio(ACCENT_PALETTES[id][theme].accent, BACKGROUND[theme])).toBeGreaterThanOrEqual(AA);
  });

  it.each(cases)("$id / $theme: label on the accent button", ({ id, theme }) => {
    const { accent, onAccent } = ACCENT_PALETTES[id][theme];
    expect(computeContrastRatio(onAccent, accent)).toBeGreaterThanOrEqual(AA);
  });

  it.each(cases)("$id / $theme: hover, and the button gloss of app.css", ({ id, theme }) => {
    const { accent, accentHover, onAccent } = ACCENT_PALETTES[id][theme];
    expect(computeContrastRatio(onAccent, accentHover)).toBeGreaterThanOrEqual(AA);
    expect(computeContrastRatio(accentHover, BACKGROUND[theme])).toBeGreaterThanOrEqual(AA);
    const start = css.indexOf(`[data-theme="${theme}"] {`);
    const gloss = /--accent-gloss: linear-gradient\(180deg, (rgba\(.*?\)), (rgba\(.*?\))\);/.exec(css.slice(start))!;
    for (const stop of [gloss[1], gloss[2]]) {
      for (const fill of [accent, accentHover]) {
        expect(computeContrastRatio(onAccent, composite(stop, fill))).toBeGreaterThanOrEqual(AA);
      }
    }
  });

  it.each(cases)("$id / $theme: accent on every app surface, bare and tinted", ({ id, theme }) => {
    const { accent, accentSoft } = ACCENT_PALETTES[id][theme];
    for (const surface of appSurfaces(theme)) {
      expect(computeContrastRatio(accent, surface), surface).toBeGreaterThanOrEqual(AA);
      expect(computeContrastRatio(accent, composite(accentSoft, surface)), `tinted ${surface}`).toBeGreaterThanOrEqual(AA);
    }
  });

  it("derives every soft tint from its own accent", () => {
    for (const { id, theme } of cases) {
      const { accent, accentSoft } = ACCENT_PALETTES[id][theme];
      expect(composite(accentSoft.replace(/[\d.]+\)$/, "1)"), "#000000")).toBe(accent);
    }
  });
});

describe("readAppearancePreferences / writeAppearancePreferences", () => {
  it("round-trips every combination", () => {
    for (const accent of ACCENT_PALETTE_ORDER) {
      for (const fontScale of FONT_SCALE_ORDER) {
        for (const motion of MOTION_ORDER) {
          writeAppearancePreferences({ accent, fontScale, motion });
          expect(readAppearancePreferences()).toEqual({ accent, fontScale, motion });
        }
      }
    }
  });

  it("uses the injected storage and the documented key", () => {
    const setItem = vi.fn();
    writeAppearancePreferences(CUSTOM, { setItem });
    expect(setItem).toHaveBeenCalledExactlyOnceWith("asterism:appearance-preferences", JSON.stringify(CUSTOM));
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEY)).toBeNull();
  });

  it.each([null, "", "{", "null", "42", '"rose"', "[]", '["rose"]', "{}"])("falls back to defaults for %j", (raw) => {
    expect(readAppearancePreferences(storageWith(raw))).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
  });

  it("ignores __proto__ payloads and does not pollute Object.prototype", () => {
    const raw = '{"__proto__":{"accent":"rose","motion":"reduce"},"constructor":{"prototype":{"accent":"rose"}}}';
    const prefs = readAppearancePreferences(storageWith(raw));
    expect(prefs).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(Object.getPrototypeOf(prefs)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).accent).toBeUndefined();
  });

  it.each(["__proto__", "constructor", "toString", "AMBER", "", 1, null, ["rose"]])(
    "rejects the unknown value %j in every field",
    (bad) => {
      const raw = JSON.stringify({ accent: bad, fontScale: bad, motion: bad });
      expect(readAppearancePreferences(storageWith(raw))).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    },
  );

  it("keeps the valid fields next to an unknown one and drops extra keys", () => {
    const raw = JSON.stringify({ ...CUSTOM, accent: "neon", extra: "<script>" });
    expect(readAppearancePreferences(storageWith(raw))).toEqual({ ...CUSTOM, accent: "ink" });
  });

  it("survives storage that throws or is missing", () => {
    const fail = () => {
      throw new DOMException("denied", "SecurityError");
    };
    expect(readAppearancePreferences({ getItem: fail })).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(readAppearancePreferences(null)).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(() => writeAppearancePreferences(CUSTOM, { setItem: fail })).not.toThrow();
    expect(() => writeAppearancePreferences(CUSTOM, null)).not.toThrow();
  });

  it("survives a localStorage getter that throws", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    try {
      expect(readAppearancePreferences()).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
      expect(() => writeAppearancePreferences(CUSTOM)).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("hands out a fresh object, so callers cannot edit the defaults", () => {
    readAppearancePreferences(storageWith("{")).accent = "rose";
    expect(DEFAULT_APPEARANCE_PREFERENCES.accent).toBe("ink");
  });
});

describe("applyAppearancePreferences", () => {
  it.each(THEMES)("writes attributes and the %s accent variables", (theme) => {
    const root = document.createElement("div");
    applyAppearancePreferences(CUSTOM, root, theme);
    expect(root.dataset).toMatchObject({ accent: "rose", fontSize: "comfortable", motion: "reduce" });
    const tokens = ACCENT_PALETTES.rose[theme];
    const read = (name: string) => root.style.getPropertyValue(name);
    expect(read("--accent")).toBe(tokens.accent);
    expect(read("--accent-solid")).toBe(tokens.accent);
    expect(read("--accent-hover")).toBe(tokens.accentHover);
    expect(read("--accent-soft")).toBe(tokens.accentSoft);
    expect(read("--accent-ink")).toBe(tokens.onAccent);
    expect(read("--on-accent")).toBe(tokens.onAccent);
    expect(read("--font-scale")).toBe(String(FONT_SCALE_VALUES.comfortable));
  });

  it("defaults to <html> and its data-theme", () => {
    const html = document.documentElement;
    html.setAttribute("data-theme", "light");
    try {
      applyAppearancePreferences(CUSTOM);
      expect(html.getAttribute("data-accent")).toBe("rose");
      expect(html.style.getPropertyValue("--accent")).toBe(ACCENT_PALETTES.rose.light.accent);
    } finally {
      for (const name of ["data-theme", "data-accent", "data-font-size", "data-motion", "style"]) {
        html.removeAttribute(name);
      }
    }
  });

  it("adds no inline style for the defaults, and takes back what another choice set", () => {
    const root = document.createElement("div");
    applyAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, root, "dark");
    expect(root.style).toHaveLength(0);
    applyAppearancePreferences(CUSTOM, root, "dark");
    expect(root.style.length).toBeGreaterThan(0);
    applyAppearancePreferences(DEFAULT_APPEARANCE_PREFERENCES, root, "dark");
    expect(root.style).toHaveLength(0);
  });

  it.each(THEMES)("repeats the %s action colours of app.css for ink", (theme) => {
    const start = css.indexOf(`[data-theme="${theme}"] {`);
    const block = css.slice(start, css.indexOf("\n}", start));
    const { accent, accentHover, accentSoft, onAccent } = ACCENT_PALETTES.ink[theme];
    for (const line of [
      `--accent: ${accent};`,
      `--accent-hover: ${accentHover};`,
      `--accent-soft: ${accentSoft};`,
      `--accent-ink: ${onAccent};`,
    ]) {
      expect(block).toContain(line);
    }
  });

  it("shortens the app's durations for reduced motion and gives them back", () => {
    const root = document.createElement("div");
    const names = [...new Set(css.match(/--dur-[a-z]+(?=:)/g))];
    expect(names.length).toBeGreaterThan(0);
    applyAppearancePreferences({ ...CUSTOM, motion: "reduce" }, root);
    for (const name of names) expect(root.style.getPropertyValue(name), name).toBe("0.01ms");
    applyAppearancePreferences({ ...CUSTOM, motion: "system" }, root);
    for (const name of names) expect(root.style.getPropertyValue(name), name).toBe("");
  });

  it("never writes an unknown value to the DOM", () => {
    const root = document.createElement("div");
    const hostile = { accent: "__proto__", fontScale: "9;color:red", motion: "x" };
    applyAppearancePreferences(hostile as unknown as AppearancePreferences, root, "dark");
    expect(root.dataset).toMatchObject({ accent: "ink", fontSize: "default", motion: "system" });
    expect(root.style.getPropertyValue("--accent")).toBe("");
  });

  it("does nothing for a null root", () => {
    const before = document.documentElement.outerHTML;
    expect(() => applyAppearancePreferences(CUSTOM, null)).not.toThrow();
    expect(document.documentElement.outerHTML).toBe(before);
  });
});

function setup(props: Partial<AppearanceStudioPanelProps> = {}) {
  const onChange = vi.fn<(next: AppearancePreferences) => void>();
  function Host() {
    const [value, setValue] = useState(props.value ?? DEFAULT_APPEARANCE_PREFERENCES);
    return (
      <AppearanceStudioPanel
        locale="en"
        {...props}
        value={value}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    );
  }
  return { onChange, ...render(<Host />) };
}

const radio = (name: string) => screen.getByRole("radio", { name });

describe("AppearanceStudioPanel", () => {
  it("has three named groups, each with one checked radio and one tab stop", () => {
    setup();
    for (const [name, count] of [[EN.accent, 5], [EN.fontScale, 4], [EN.motion, 2]] as const) {
      const radios = within(screen.getByRole("radiogroup", { name })).getAllByRole("radio");
      expect(radios).toHaveLength(count);
      expect(radios.filter((el) => el.getAttribute("aria-checked") === "true")).toHaveLength(1);
      expect(radios.filter((el) => el.tabIndex === 0)).toHaveLength(1);
    }
  });

  it("fills the accent and four size grids at their wide breakpoints", () => {
    setup();
    const accents = screen.getByRole("radiogroup", { name: EN.accent });
    expect(accents.className).toContain("lg:grid-cols-6");
    expect(accents.className).toContain("min-[1680px]:!grid-cols-5");
    const accentOptions = within(accents).getAllByRole("radio");
    expect(accentOptions.slice(0, 3).every((option) => option.className.includes("lg:col-span-2"))).toBe(true);
    expect(accentOptions.slice(3).every((option) => option.className.includes("lg:col-span-3"))).toBe(true);
    expect(accentOptions.every((option) => option.className.includes("min-[1680px]:!col-span-1"))).toBe(true);

    const sizes = screen.getByRole("radiogroup", { name: EN.fontScale });
    expect(within(sizes).getAllByRole("radio")).toHaveLength(4);
    expect(sizes.className).toContain("lg:grid-cols-4");
  });

  it("changes only the clicked preference", () => {
    const { onChange } = setup();
    fireEvent.click(radio(EN.accents.cobalt));
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_APPEARANCE_PREFERENCES, accent: "cobalt" });
    fireEvent.click(radio(EN.fontScales.comfortable));
    expect(onChange).toHaveBeenLastCalledWith({ accent: "cobalt", fontScale: "comfortable", motion: "system" });
    fireEvent.click(radio(EN.motions.reduce));
    expect(onChange).toHaveBeenLastCalledWith({ accent: "cobalt", fontScale: "comfortable", motion: "reduce" });
  });

  it("stays quiet when the current choice is clicked again", () => {
    const { onChange } = setup();
    fireEvent.click(radio(EN.accents.ink));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves selection and focus through the accents with the arrow keys, wrapping", () => {
    const { onChange } = setup();
    radio(EN.accents.ink).focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press("ArrowRight");
    expect(document.activeElement).toBe(radio(EN.accents.amber));
    press("ArrowLeft");
    press("ArrowLeft");
    expect(document.activeElement).toBe(radio(EN.accents.rose));
    press("ArrowRight");
    expect(document.activeElement).toBe(radio(EN.accents.ink));
    expect(onChange.mock.calls.map(([next]) => next.accent)).toEqual(["amber", "ink", "rose", "ink"]);
  });

  it("supports vertical arrows, Home and End in the reading size group", () => {
    const { onChange } = setup();
    radio(EN.fontScales.default).focus();
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      fireEvent.keyDown(document.activeElement!, { key });
    }
    expect(onChange.mock.calls.map(([next]) => next.fontScale)).toEqual([
      "comfortable",
      "default",
      "compact",
      "large",
    ]);
  });

  it("switches motion with the arrow keys", () => {
    const { onChange } = setup();
    fireEvent.keyDown(radio(EN.motions.system), { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_APPEARANCE_PREFERENCES, motion: "reduce" });
    expect(document.activeElement).toBe(radio(EN.motions.reduce));
  });

  it("leaves other keys and browser shortcuts alone", () => {
    const { onChange } = setup();
    const ink = radio(EN.accents.ink);
    expect(fireEvent.keyDown(ink, { key: "j" })).toBe(true);
    expect(fireEvent.keyDown(ink, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(fireEvent.keyDown(ink, { key: "ArrowRight" })).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("shows a check mark and a text name, not colour alone", () => {
    setup({ value: CUSTOM });
    const rose = radio(EN.accents.rose);
    expect(rose.textContent).toBe(EN.accents.rose);
    expect(within(rose).getByTestId("appearance-check")).toBeTruthy();
    expect(within(radio(EN.accents.amber)).queryByTestId("appearance-check")).toBeNull();
    expect(screen.getAllByTestId("appearance-check")).toHaveLength(3);
  });

  it("previews both themes with the chosen accent and reading size", () => {
    setup();
    fireEvent.click(radio(EN.accents.emerald));
    fireEvent.click(radio(EN.fontScales.comfortable));
    for (const theme of THEMES) {
      const card = screen.getByTestId(`appearance-preview-${theme}`);
      expect(card.getAttribute("data-theme")).toBe(theme);
      expect(card.style.getPropertyValue("--accent-solid")).toBe(ACCENT_PALETTES.emerald[theme].accent);
      expect(screen.getByTestId(`appearance-preview-body-${theme}`).style.fontSize).toBe("15.75px");
      expect(within(card).queryAllByRole("button")).toHaveLength(0);
    }
  });

  it("stops the preview's transitions under reduced motion", () => {
    setup();
    const action = screen.getByTestId("appearance-preview-action-dark");
    expect(action.style.transition).toBe("");
    fireEvent.click(radio(EN.motions.reduce));
    expect(action.style.transition).toContain("none");
  });

  it("marks the preview of the theme in use", () => {
    setup({ resolvedTheme: "light" });
    expect(within(screen.getByTestId("appearance-preview-light")).getByText(EN.inUse)).toBeTruthy();
    expect(within(screen.getByTestId("appearance-preview-dark")).queryByText(EN.inUse)).toBeNull();
  });

  it("calls onReset, and only that", () => {
    const onReset = vi.fn();
    const { onChange } = setup({ value: CUSTOM, onReset });
    fireEvent.click(screen.getByRole("button", { name: EN.reset }));
    expect(onReset).toHaveBeenCalledExactlyOnceWith();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("resets through onChange when there is no onReset", () => {
    const { onChange } = setup({ value: CUSTOM });
    fireEvent.click(screen.getByRole("button", { name: EN.reset }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(DEFAULT_APPEARANCE_PREFERENCES);
    expect(radio(EN.accents.ink).getAttribute("aria-checked")).toBe("true");
  });

  it("is controlled: it neither stores nor applies anything itself", () => {
    const html = document.documentElement.getAttributeNames();
    const onChange = vi.fn();
    render(<AppearanceStudioPanel locale="en" value={DEFAULT_APPEARANCE_PREFERENCES} onChange={onChange} />);
    fireEvent.click(radio(EN.accents.rose));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(radio(EN.accents.rose).getAttribute("aria-checked")).toBe("false");
    expect(localStorage.length).toBe(0);
    expect(document.documentElement.getAttributeNames()).toEqual(html);
  });

  it("keeps a tab stop in every group when the value is unknown", () => {
    setup({ value: { accent: "neon" } as unknown as AppearancePreferences });
    expect(screen.getAllByRole("radio", { checked: true })).toHaveLength(3);
  });

  it.each(LOCALES)("renders %s, with accessible names that are the visible text", (locale) => {
    setup({ locale, className: "extra" });
    const copy = APPEARANCE_STUDIO_COPY[locale];
    const panel = screen.getByRole("region", { name: copy.title });
    expect(panel.lang).toBe(locale);
    expect(panel.classList.contains("extra")).toBe(true);
    for (const labels of [copy.accents, copy.fontScales, copy.motions]) {
      for (const name of Object.values(labels)) {
        expect(radio(name).textContent).toBe(name);
        expect(radio(name).hasAttribute("aria-label")).toBe(false);
      }
    }
    expect(screen.getByRole("button", { name: copy.reset }).textContent).toBe(copy.reset);
  });

  it.each([
    [undefined, "en"],
    ["", "en"],
    ["fr-FR", "en"],
    ["__proto__", "en"],
    ["zh-Hant-HK", "zh-TW"],
    ["zh-Hans", "zh-CN"],
    ["ja-JP", "ja"],
  ] as const)("resolves the locale %j to %s", (locale, expected) => {
    setup({ locale });
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe(APPEARANCE_STUDIO_COPY[expected].title);
  });

  it("has complete copy in every locale", () => {
    const leaves = (value: object, path = ""): string[] =>
      Object.entries(value).flatMap(([key, entry]) => {
        if (typeof entry === "object") return leaves(entry, `${path}${key}.`);
        expect(entry.trim(), path + key).not.toBe("");
        return [path + key];
      });
    for (const locale of LOCALES) {
      expect(leaves(APPEARANCE_STUDIO_COPY[locale])).toEqual(leaves(EN));
    }
  });

  it("never injects HTML", () => {
    for (const file of ["components/AppearanceStudioPanel.tsx", "lib/appearancePreferences.ts"]) {
      const source = readFileSync(resolve(__dirname, "../src", file), "utf8");
      expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|insertAdjacentHTML/);
    }
  });
});
