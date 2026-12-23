// @vitest-environment happy-dom
/** The license tier badge: words first, colour second, readable in both themes. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  LICENSE_BADGE_COPY,
  LICENSE_BADGE_LOCALES,
  LICENSE_TIERS,
  LICENSE_TIER_TONES,
  LicenseBadge,
  resolveLicenseBadgeLocale,
  resolveLicenseTier,
} from "../src/components/LicenseBadge";

afterEach(cleanup);

const badge = () => screen.getByTestId("license-badge");

/* -------------------------------------------------------------------------- */
/* Contrast, computed from the real theme tokens                              */
/* -------------------------------------------------------------------------- */

const CSS = readFileSync("src/styles/app.css", "utf8");

type Rgba = [number, number, number, number];

function themeBlock(theme: "light" | "dark"): string {
  const start = CSS.indexOf(`[data-theme="${theme}"] {`);
  if (start < 0) throw new Error("missing theme " + theme);
  return CSS.slice(start, CSS.indexOf("\n}", start));
}

function token(theme: "light" | "dark", name: string): Rgba {
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(themeBlock(theme))?.[1]?.trim() ?? "";
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)).concat(1) as Rgba;
  }
  const parts = /^rgba\(([^)]+)\)$/.exec(value)?.[1]?.split(",").map(Number);
  if (parts?.length !== 4) throw new Error(`unreadable token ${name}: ${value}`);
  return parts as Rgba;
}

function over(top: Rgba, base: Rgba): Rgba {
  const mix = (at: 0 | 1 | 2) => top[at] * top[3] + base[at] * (1 - top[3]);
  return [mix(0), mix(1), mix(2), 1];
}

function luminance([r, g, b]: Rgba): number {
  const linear = [r, g, b].map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(a: Rgba, b: Rgba): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe("LicenseBadge — contrast", () => {
  const surfaces = ["--surface-canvas", "--surface", "--surface-elevated", "--surface-subtle"];
  it.each(
    (["light", "dark"] as const).flatMap((theme) => LICENSE_TIERS.map((tier) => [theme, tier] as const)),
  )("meets WCAG AA in the %s theme for %s", (theme, tier) => {
    const tone = LICENSE_TIER_TONES[tier];
    for (const surface of surfaces) {
      const background = over(token(theme, tone.background), token(theme, surface));
      expect(contrast(token(theme, tone.ink), background), surface).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("paints with the tokens the contrast was computed from", () => {
    render(<LicenseBadge tier="weak_copyleft" locale="en" />);
    expect(badge().getAttribute("style")).toContain("var(--signal-accent)");
    expect(badge().getAttribute("style")).toContain("var(--signal-accent-soft)");
  });
});

describe("LicenseBadge — meaning without colour", () => {
  it.each(LICENSE_TIERS)("spells the %s tier out", (tier) => {
    render(<LicenseBadge tier={tier} locale="en" />);
    expect(badge().textContent).toBe(LICENSE_BADGE_COPY.en[tier].label);
    expect(badge().dataset.tier).toBe(tier);
  });

  it("draws a different glyph for every tier, hidden from assistive technology", () => {
    const shapes = LICENSE_TIERS.map((tier) => {
      const { container, unmount } = render(<LicenseBadge tier={tier} />);
      const glyph = container.querySelector("svg")!;
      expect(glyph.getAttribute("aria-hidden")).toBe("true");
      const shape = glyph.innerHTML;
      unmount();
      return shape;
    });
    expect(new Set(shapes).size).toBe(LICENSE_TIERS.length);
  });

  it("gives every tier its own colours", () => {
    expect(new Set(LICENSE_TIERS.map((tier) => LICENSE_TIER_TONES[tier].ink)).size).toBe(5);
  });
});

describe("LicenseBadge — license id", () => {
  it("shows the SPDX id before the tier", () => {
    render(<LicenseBadge tier="permissive" license="MIT" locale="en" />);
    expect(badge().textContent).toBe("MIT·Permissive");
    expect(badge().title).toMatch(/^MIT · Permissive\n/);
  });

  it.each(["NOASSERTION", "none", "Other", "  ", "", null, undefined])(
    "leaves the placeholder id %j out",
    (license) => {
      render(<LicenseBadge tier="unknown" license={license} locale="en" />);
      expect(badge().textContent).toBe("Unknown license");
    },
  );

  it("truncates a long expression but keeps the tier and the full tooltip", () => {
    const license = "(MIT OR Apache-2.0) AND BSD-3-Clause AND LicenseRef-Something-Long";
    render(<LicenseBadge tier="permissive" license={license} locale="en" />);
    expect(screen.getByText(license).className).toContain("truncate");
    expect(screen.getByText("Permissive").className).toContain("shrink-0");
    expect(badge().title).toContain(license);
  });

  it("renders a hostile id as text, never as markup", () => {
    const license = "<img src=x onerror=alert(1)>";
    render(<LicenseBadge tier="unknown" license={license} />);
    expect(badge().querySelector("img")).toBeNull();
    expect(badge().textContent).toContain(license);
  });
});

describe("LicenseBadge — locales", () => {
  it.each(LICENSE_BADGE_LOCALES)("labels and explains every tier in %s", (locale) => {
    for (const tier of LICENSE_TIERS) {
      const { label, hint } = LICENSE_BADGE_COPY[locale][tier];
      const { unmount } = render(<LicenseBadge tier={tier} locale={locale} />);
      expect(badge().textContent).toBe(label);
      expect(badge().title).toBe(`${label}\n${hint}`);
      unmount();
    }
  });

  it.each(LICENSE_BADGE_LOCALES)("keeps the five labels apart in %s", (locale) => {
    const labels = LICENSE_TIERS.map((tier) => LICENSE_BADGE_COPY[locale][tier].label);
    expect(new Set(labels).size).toBe(LICENSE_TIERS.length);
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveLicenseBadgeLocale("fr-FR")).toBe("en");
    expect(resolveLicenseBadgeLocale(undefined)).toBe("en");
    expect(resolveLicenseBadgeLocale("ja")).toBe("ja");
  });
});

describe("LicenseBadge — defensive edges", () => {
  it.each(["copyleft", "constructor", "", null, undefined])("treats the tier %j as unknown", (tier) => {
    expect(resolveLicenseTier(tier)).toBe("unknown");
    render(<LicenseBadge tier={tier} locale="en" />);
    expect(badge().dataset.tier).toBe("unknown");
  });

  it("appends the caller's class name", () => {
    render(<LicenseBadge tier="permissive" className="ml-2" />);
    expect(badge().className.split(" ")).toContain("ml-2");
  });
});
