import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** WCAG AA guard for every text colour in the design system (tokens live in styles/app.css). */
const css = readFileSync(new URL("../../styles/app.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function block(selector: string): string {
  const start = css.indexOf(selector);
  const end = css.indexOf("\n}", start);
  return css.slice(start, end);
}

function token(scope: string, name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
  if (!match) throw new Error(`token ${name} not found`);
  return match[1];
}

/** Reads a translucent `rgba(r, g, b, a)` token and flattens it onto an opaque colour. */
function wash(scope: string, name: string, bg: string): string {
  const match = new RegExp(`${name}:\\s*rgba\\((\\d+), (\\d+), (\\d+), ([\\d.]+)\\)`).exec(scope);
  if (!match) throw new Error(`rgba token ${name} not found`);
  return overlay([Number(match[1]), Number(match[2]), Number(match[3])], Number(match[4]), bg);
}

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function overlay(fg: [number, number, number], alpha: number, bg: string): string {
  const n = parseInt(bg.slice(1), 16);
  const base = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mixed = fg.map((v, i) => Math.round(v * alpha + base[i] * (1 - alpha)));
  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const AA = 4.5;
const INKS = ["--ink", "--ink-secondary", "--ink-muted", "--ink-faint"];
const STATUS = ["--status-ok", "--status-warn", "--status-danger"];
const SIGNAL = ["--starlight-ink", "--signal-accent"];
const SURFACES = [
  "--frame-bg",
  "--surface-canvas",
  "--bg-subtle",
  "--surface",
  "--surface-hover",
  "--surface-elevated",
  "--surface-subtle",
  "--field-bg",
];

const THEMES = [
  { theme: "dark", scope: block(':root,\n[data-theme="dark"]') },
  { theme: "light", scope: block('[data-theme="light"] {') },
];

/** Collects failing pairs so one run reports all of them. */
function failures(pairs: Array<[label: string, fg: string, bg: string]>): string[] {
  return pairs
    .filter(([, fg, bg]) => contrast(fg, bg) < AA)
    .map(([label, fg, bg]) => `${label}: ${contrast(fg, bg).toFixed(2)}`);
}

describe.each(THEMES)("$theme theme contrast (WCAG AA 4.5:1)", ({ theme, scope }) => {
  it("keeps ink, status, signal and accent text readable on every surface, hovered or selected", () => {
    const pairs = [...INKS, ...STATUS, ...SIGNAL, "--accent"].flatMap((name) =>
      SURFACES.flatMap((surface) => {
        const fg = token(scope, name);
        const bg = token(scope, surface);
        return [
          [`${name} on ${surface}`, fg, bg],
          [`${name} on hovered ${surface}`, fg, wash(scope, "--wash-hover", bg)],
          [`${name} on selected ${surface}`, fg, wash(scope, "--surface-active", bg)],
        ] as Array<[string, string, string]>;
      }),
    );
    expect(failures(pairs)).toEqual([]);
  });

  it("keeps tinted chips and callouts readable on every surface", () => {
    const tints: Array<[fg: string, tint: string]> = [
      ["--starlight-ink", "--starlight-soft"],
      ["--ink", "--starlight-soft"],
      ["--ink-secondary", "--starlight-soft"],
      ["--signal-accent", "--signal-accent-soft"],
      ["--status-ok", "--status-ok-soft"],
      ["--status-warn", "--status-warn-soft"],
      ["--status-danger", "--status-danger-soft"],
      ["--accent", "--accent-soft"],
      ["--ink", "--accent-soft"],
    ];
    const pairs = tints.flatMap(([fg, tint]) =>
      SURFACES.map((surface): [string, string, string] => [
        `${fg} on ${tint} over ${surface}`,
        token(scope, fg),
        wash(scope, tint, token(scope, surface)),
      ]),
    );
    expect(failures(pairs)).toEqual([]);
  });

  it("keeps .row-selected text readable where its glow is strongest", () => {
    const pairs = [...INKS, ...STATUS, ...SIGNAL].flatMap((name) =>
      ["--surface-canvas", "--surface"].map((surface): [string, string, string] => [
        `${name} on ${surface}`,
        token(scope, name),
        wash(scope, "--row-glow", wash(scope, "--surface-active", token(scope, surface))),
      ]),
    );
    expect(failures(pairs)).toEqual([]);
  });

  it("keeps primary button labels readable at rest and on hover", () => {
    const label = token(scope, "--accent-ink");
    expect(
      failures([
        ["rest", label, token(scope, "--accent")],
        ["hover", label, token(scope, "--accent-hover")],
      ]),
    ).toEqual([]);
  });

  it("keeps raw --starlight readable on the canvas and cards", () => {
    const star = token(scope, "--starlight");
    expect(
      failures([
        ["--surface-canvas", star, token(scope, "--surface-canvas")],
        ["--surface", star, token(scope, "--surface")],
      ]),
    ).toEqual([]);
  });

  it("keeps the search well readable on the frame", () => {
    const well = wash(scope, "--well-bg", token(scope, "--frame-bg"));
    expect(
      failures(["--ink", "--ink-muted"].map((name) => [name, token(scope, name), well])),
    ).toEqual([]);
  });

  it("keeps text readable through the ambient haze, which stays within 2.5% to 3.5%", () => {
    const haze = ["--ambient-near", "--ambient-far"];
    for (const name of haze) {
      const alpha = Number(new RegExp(`${name}:\\s*rgba\\([^)]*, ([\\d.]+)\\)`).exec(scope)?.[1]);
      expect(alpha).toBeGreaterThanOrEqual(0.025);
      expect(alpha).toBeLessThanOrEqual(0.035);
    }
    // The haze lies over glyphs and surface alike, so both sides take the film.
    const film = (color: string) => haze.reduce((bg, name) => wash(scope, name, bg), color);
    const pairs = [...INKS, ...STATUS, ...SIGNAL].flatMap((name) =>
      ["--surface-canvas", "--surface"].map((surface): [string, string, string] => [
        `${name} on ${surface}`,
        film(token(scope, name)),
        film(token(scope, surface)),
      ]),
    );
    expect(failures(pairs)).toEqual([]);
  });

  it("keeps the selected segment readable and distinct from its track", () => {
    const active = token(scope, "--segment-active-bg");
    expect(contrast(token(scope, "--ink"), active)).toBeGreaterThanOrEqual(AA);
    // Dark used to sit at 1.00 on the canvas. A card is lighter than the canvas, so a track
    // on --surface leaves less room and wants a --border-strong hairline around the block.
    const floors = { "--surface-canvas": theme === "dark" ? 1.15 : 1.1, "--surface": 1.08 };
    for (const [surface, floor] of Object.entries(floors)) {
      const track = wash(scope, "--surface-active", token(scope, surface));
      expect(contrast(active, track)).toBeGreaterThanOrEqual(floor);
      expect(luminance(active)).toBeGreaterThan(luminance(track));
    }
  });

  it("keeps every avatar monogram readable", () => {
    const pairs = [1, 2, 3, 4, 5, 6].map((n): [string, string, string] => [
      `avatar ${n}`,
      token(scope, `--avatar-${n}-ink`),
      token(scope, `--avatar-${n}-bg`),
    ]);
    expect(failures(pairs)).toEqual([]);
  });

  it("orders the ink tiers from strongest to faintest", () => {
    const canvas = token(scope, "--surface-canvas");
    const tiers = INKS.map((name) => contrast(token(scope, name), canvas));
    expect(tiers).toEqual([...tiers].sort((a, b) => b - a));
    expect(new Set(tiers).size).toBe(INKS.length);
  });
});
