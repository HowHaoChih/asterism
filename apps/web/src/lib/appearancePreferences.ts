/**
 * Appearance preferences: accent palette, reading size and motion.
 *
 * Pure data and functions with no React. `applyAppearancePreferences` writes inline custom
 * properties, which win over the `[data-theme]` blocks in app.css. The accent differs per theme,
 * so call it again whenever the theme changes, not only when a preference does.
 */

import type { SupportedLocale } from "@asterism/core";
import { notePreferenceWrite } from "./preferenceWrites";

export type AccentPaletteId = "ink" | "amber" | "cobalt" | "emerald" | "rose";
export type FontScalePreset = "compact" | "default" | "comfortable" | "large";
export type MotionPreference = "system" | "reduce";
export type AppearanceTheme = "dark" | "light";

export interface AppearancePreferences {
  accent: AccentPaletteId;
  fontScale: FontScalePreset;
  motion: MotionPreference;
}

export const APPEARANCE_STORAGE_KEY = "asterism:appearance-preferences";

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  accent: "ink",
  fontScale: "default",
  motion: "system",
};

export const ACCENT_PALETTE_ORDER: readonly AccentPaletteId[] = [
  "ink",
  "amber",
  "cobalt",
  "emerald",
  "rose",
];
export const FONT_SCALE_ORDER: readonly FontScalePreset[] = [
  "compact",
  "default",
  "comfortable",
  "large",
];
export const MOTION_ORDER: readonly MotionPreference[] = ["system", "reduce"];

/** Multiplier for text, published as `--font-scale` and used by build/fontScale.ts. */
export const FONT_SCALE_VALUES: Record<FontScalePreset, number> = {
  compact: 0.925,
  default: 1,
  comfortable: 1.125,
  large: 1.25,
};

/** The size one step up (`1`) or down (`-1`); the two ends stay where they are. */
export function stepFontScale(current: FontScalePreset, step: 1 | -1): FontScalePreset {
  const at = FONT_SCALE_ORDER.indexOf(current) + step;
  return FONT_SCALE_ORDER[Math.min(FONT_SCALE_ORDER.length - 1, Math.max(0, at))];
}

/** Named here, not in the lazy settings panel: the command palette and the toast need them too. */
export const FONT_SIZE_COPY: Record<
  SupportedLocale,
  { title: string; names: Record<FontScalePreset, string>; larger: string; smaller: string; reset: string }
> = {
  "zh-TW": {
    title: "字體大小",
    names: { compact: "緊湊", default: "標準", comfortable: "舒適", large: "大字" },
    larger: "放大字體",
    smaller: "縮小字體",
    reset: "重設字體大小",
  },
  "zh-CN": {
    title: "字体大小",
    names: { compact: "紧凑", default: "标准", comfortable: "舒适", large: "大字" },
    larger: "放大字体",
    smaller: "缩小字体",
    reset: "重置字体大小",
  },
  en: {
    title: "Font size",
    names: { compact: "Compact", default: "Default", comfortable: "Comfortable", large: "Large" },
    larger: "Increase font size",
    smaller: "Decrease font size",
    reset: "Reset font size",
  },
  ja: {
    title: "文字サイズ",
    names: { compact: "小さめ", default: "標準", comfortable: "大きめ", large: "特大" },
    larger: "文字を大きくする",
    smaller: "文字を小さくする",
    reset: "文字サイズをリセット",
  },
  ko: {
    title: "글자 크기",
    names: { compact: "작게", default: "기본", comfortable: "크게", large: "아주 크게" },
    larger: "글자 크게",
    smaller: "글자 작게",
    reset: "글자 크기 초기화",
  },
};

export const fontScalePercent = (preset: FontScalePreset): string =>
  `${Math.round(FONT_SCALE_VALUES[preset] * 1000) / 10}%`;

/** Alt with `=`, `-` or `0`. Ctrl and Cmd with these keys stay the browser's own zoom. */
export function fontSizeShortcut(
  ev: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): "larger" | "smaller" | "reset" | null {
  if (!ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return null;
  // `code`, not `key`: Option types a symbol on macOS.
  if (ev.code === "Equal") return "larger";
  if (ev.code === "Minus") return "smaller";
  return ev.code === "Digit0" ? "reset" : null;
}

export interface AccentTokens {
  accent: string;
  accentHover: string;
  /** Translucent tint of `accent`, for chips and focus halos. */
  accentSoft: string;
  /** Text and icons on top of `accent` and `accentHover`. */
  onAccent: string;
}

export interface AccentPaletteTokens {
  id: AccentPaletteId;
  dark: AccentTokens;
  light: AccentTokens;
}

/** Every pairing is held to WCAG AA by tests/appearance-studio.test.tsx. */
export const ACCENT_PALETTES: Record<AccentPaletteId, AccentPaletteTokens> = {
  /** The design system's own accent. These repeat app.css, for the swatch and the preview. */
  ink: {
    id: "ink",
    dark: {
      accent: "#f4f3ee",
      accentHover: "#ffffff",
      accentSoft: "rgba(244, 243, 238, 0.1)",
      onAccent: "#111216",
    },
    light: {
      accent: "#18181b",
      accentHover: "#2b2b30",
      accentSoft: "rgba(24, 24, 27, 0.07)",
      onAccent: "#fafaf9",
    },
  },
  amber: {
    id: "amber",
    dark: {
      accent: "#f5b041",
      accentHover: "#ffc768",
      accentSoft: "rgba(245, 176, 65, 0.12)",
      onAccent: "#1a1206",
    },
    light: {
      accent: "#944208",
      accentHover: "#7a3606",
      accentSoft: "rgba(148, 66, 8, 0.09)",
      onAccent: "#ffffff",
    },
  },
  cobalt: {
    id: "cobalt",
    dark: {
      accent: "#82a9ff",
      accentHover: "#a5c1ff",
      accentSoft: "rgba(130, 169, 255, 0.12)",
      onAccent: "#0a1226",
    },
    light: {
      accent: "#2b51b0",
      accentHover: "#21408e",
      accentSoft: "rgba(43, 81, 176, 0.09)",
      onAccent: "#ffffff",
    },
  },
  emerald: {
    id: "emerald",
    dark: {
      accent: "#4fcf95",
      accentHover: "#78e2b1",
      accentSoft: "rgba(79, 207, 149, 0.12)",
      onAccent: "#06170f",
    },
    light: {
      accent: "#14663d",
      accentHover: "#0f5030",
      accentSoft: "rgba(20, 102, 61, 0.09)",
      onAccent: "#ffffff",
    },
  },
  rose: {
    id: "rose",
    dark: {
      accent: "#f58ba0",
      accentHover: "#ffabba",
      accentSoft: "rgba(245, 139, 160, 0.12)",
      onAccent: "#21090f",
    },
    light: {
      accent: "#ad1f48",
      accentHover: "#8c1739",
      accentSoft: "rgba(173, 31, 72, 0.09)",
      onAccent: "#ffffff",
    },
  },
};

/* -------------------------------------------------------------------------- */
/* Contrast                                                                    */
/* -------------------------------------------------------------------------- */

function relativeLuminance(hex: string): number {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return Number.NaN;
  const digits = match[1].length === 3 ? match[1].replace(/./g, "$&$&") : match[1];
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(digits.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 contrast ratio (1 to 21) of two opaque `#rgb` or `#rrggbb` colours, in any order.
 * Anything else gives NaN, which fails every `>=` check.
 */
export function computeContrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                 */
/* -------------------------------------------------------------------------- */

function defaultStorage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    // Reading the property itself throws SecurityError when storage is blocked.
    return null;
  }
}

/**
 * Keeps each known value and replaces the rest with its default. Only own properties count,
 * so nothing arrives through a prototype.
 */
export function normalizeAppearancePreferences(input: unknown): AppearancePreferences {
  const source = typeof input === "object" && input !== null && !Array.isArray(input) ? input : {};
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    const value: unknown = Object.getOwnPropertyDescriptor(source, key)?.value;
    return allowed.find((option) => option === value) ?? fallback;
  };
  return {
    accent: pick("accent", ACCENT_PALETTE_ORDER, DEFAULT_APPEARANCE_PREFERENCES.accent),
    fontScale: pick("fontScale", FONT_SCALE_ORDER, DEFAULT_APPEARANCE_PREFERENCES.fontScale),
    motion: pick("motion", MOTION_ORDER, DEFAULT_APPEARANCE_PREFERENCES.motion),
  };
}

/** Never throws. `undefined` means localStorage; `null` means no storage at all. */
export function readAppearancePreferences(
  storage?: Pick<Storage, "getItem"> | null,
): AppearancePreferences {
  const target = storage === undefined ? defaultStorage() : storage;
  try {
    return normalizeAppearancePreferences(JSON.parse(target?.getItem(APPEARANCE_STORAGE_KEY) ?? "null"));
  } catch {
    return { ...DEFAULT_APPEARANCE_PREFERENCES };
  }
}

const forSync = ({ accent, fontScale, motion }: AppearancePreferences) => ({
  "appearance.accent": accent, "appearance.readingSize": fontScale, "appearance.motion": motion,
});
const readForSync = (storage?: Pick<Storage, "getItem">) => forSync(readAppearancePreferences(storage));

/**
 * Best effort: a full or blocked storage keeps the preference for this session only. `previous` is
 * what the page had before this change.
 */
export function writeAppearancePreferences(
  prefs: AppearancePreferences,
  storage?: Pick<Storage, "setItem"> | null,
  previous?: AppearancePreferences,
): void {
  const target = storage === undefined ? defaultStorage() : storage;
  const wanted = normalizeAppearancePreferences(prefs);
  const note = (kept: boolean) => notePreferenceWrite(kept, forSync(wanted), readForSync, previous && forSync(previous));
  try {
    target?.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(wanted));
    note(true);
  } catch {
    note(false);
  }
}

/* -------------------------------------------------------------------------- */
/* Applying                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The custom properties of one accent. `--accent-solid` is repeated because app.css resolves
 * that alias on the root, so a nested scope would otherwise inherit the outer theme's colour.
 */
export function accentCssVariables(
  accent: AccentPaletteId,
  theme: AppearanceTheme,
): Record<`--${string}`, string> {
  const tokens = ACCENT_PALETTES[accent][theme];
  return {
    "--accent": tokens.accent,
    "--accent-solid": tokens.accent,
    "--accent-hover": tokens.accentHover,
    "--accent-soft": tokens.accentSoft,
    "--accent-ink": tokens.onAccent,
    "--on-accent": tokens.onAccent,
  };
}

/** The duration tokens of app.css. Near zero rather than zero, so `transitionend` still fires. */
const DURATION_VARIABLES = ["--dur-press", "--dur-ui", "--dur-overlay", "--dur-drawer", "--dur-exit"];
const REDUCED_DURATION = "0.01ms";

/**
 * Writes the preferences to `root` (`<html>` by default). Without `resolvedTheme` the theme comes
 * from the root's `data-theme`, and is dark when that is missing. Does nothing without a DOM.
 */
export function applyAppearancePreferences(
  prefs: AppearancePreferences,
  root?: HTMLElement | null,
  resolvedTheme?: AppearanceTheme,
): void {
  const target =
    root === undefined ? (typeof document === "undefined" ? null : document.documentElement) : root;
  if (!target) return;

  const { accent, fontScale, motion } = normalizeAppearancePreferences(prefs);
  const theme = (resolvedTheme ?? target.getAttribute("data-theme")) === "light" ? "light" : "dark";

  target.setAttribute("data-accent", accent);
  target.setAttribute("data-font-size", fontScale);
  target.setAttribute("data-motion", motion);

  for (const [name, value] of Object.entries(accentCssVariables(accent, theme))) {
    // Ink is what app.css already says, so the stylesheet stays in charge.
    if (accent === "ink") target.style.removeProperty(name);
    else target.style.setProperty(name, value);
  }
  if (fontScale === "default") target.style.removeProperty("--font-scale");
  else target.style.setProperty("--font-scale", String(FONT_SCALE_VALUES[fontScale]));
  for (const name of DURATION_VARIABLES) {
    if (motion === "reduce") target.style.setProperty(name, REDUCED_DURATION);
    else target.style.removeProperty(name);
  }
}
