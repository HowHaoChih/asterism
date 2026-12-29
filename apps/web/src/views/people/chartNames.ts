/**
 * Names on the two star charts. A chart shrinks with the window, its names must not: these
 * helpers turn screen pixels into chart units and find each name a place of its own.
 */
import { useLayoutEffect, useState, type RefObject } from "react";
import type { ViewBox } from "./constellationGeometry";

export interface ChartSize {
  width: number;
  height: number;
  /** The reader's font size preference. */
  fontScale: number;
}

/** The drawn size of a chart in CSS pixels; null while it is hidden or not measured. */
export function useChartSize(ref: RefObject<SVGSVGElement | null>, enabled: boolean): ChartSize | null {
  const [size, setSize] = useState<ChartSize | null>(null);
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!enabled || !svg || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry!.contentRect;
      if (!(width > 0 && height > 0)) return;
      const scale = getComputedStyle(document.documentElement).getPropertyValue("--font-scale");
      setSize({ width, height, fontScale: Number.parseFloat(scale) || 1 });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [ref, enabled]);
  return size;
}

/** CSS pixels per chart unit under the default `xMidYMid meet`. */
export const chartScale = (size: ChartSize, view: ViewBox) =>
  Math.min(size.width / view.width, size.height / view.height);

const advance = (char: string) => {
  if (/[ijlI.,'|:;!]/.test(char)) return 0.34;
  if (/[frt\-() ]/.test(char)) return 0.46;
  if (/[mwMW@%]/.test(char)) return 0.98;
  if (/[A-Z]/.test(char)) return 0.76;
  return char.charCodeAt(0) < 0x2000 ? 0.64 : 1.02;
};

/** A name's width at font size 1, slightly generous so that a real name never exceeds it. */
export const nameWidth = (name: string) =>
  Array.from(name).reduce((sum, char) => sum + advance(char), 0);

/** The name on one line, or on as few lines as `width` (at font size 1) needs. Nothing is cut. */
export function wrapName(name: string, width: number): string[] {
  const lines: string[] = [];
  let rest = Array.from(name);
  while (nameWidth(rest.join("")) > width && rest.length > 1) {
    let end = 1;
    while (end < rest.length && nameWidth(rest.slice(0, end + 1).join("")) <= width) end++;
    // After a hyphen or a space where there is one in the second half of the line.
    const gap = Math.max(rest.lastIndexOf("-", end - 1), rest.lastIndexOf(" ", end - 1)) + 1;
    if (gap > end / 2) end = gap;
    lines.push(rest.slice(0, end).join("").trim());
    rest = rest.slice(end);
  }
  return [...lines, rest.join("")];
}

/** How far a line of text reaches above and below its baseline, at font size 1. */
export const ASCENT = 0.98;
export const DESCENT = 0.3;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

export interface NamedStar {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
}

/**
 * Baseline centres for the names that fit: below, above or beside their star, inside `view`,
 * clear of each other and of every star. Earlier names win. The name of `always` is placed first
 * and never left out.
 */
export function placeNames(
  names: readonly NamedStar[],
  stars: readonly { x: number; y: number; radius: number }[],
  { view, size, always }: { view: ViewBox; size: number; always?: string | null },
): Map<string, { x: number; y: number }> {
  const placed = new Map<string, { x: number; y: number }>();
  const taken: Box[] = [];
  const discs = stars.map(({ x, y, radius }): Box => ({
    left: x - radius, right: x + radius, top: y - radius, bottom: y + radius,
  }));
  const ordered = [...names].sort((a, b) => Number(b.id === always) - Number(a.id === always));
  for (const { id, name, x, y, radius } of ordered) {
    const inside = x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;
    if (!inside && id !== always) continue;
    const width = nameWidth(name) * size;
    const gap = radius + 5;
    const centred = Math.min(
      view.x + view.width - width / 2,
      Math.max(view.x + width / 2, x),
    );
    const middle = y + ((ASCENT - DESCENT) / 2) * size;
    let best: { at: { x: number; y: number }; box: Box; cost: number } | undefined;
    for (const at of [
      { x: centred, y: y + gap + ASCENT * size },
      { x: centred, y: y - gap - DESCENT * size },
      { x: x + gap + width / 2, y: middle },
      { x: x - gap - width / 2, y: middle },
    ]) {
      const box = {
        left: at.x - width / 2,
        right: at.x + width / 2,
        top: at.y - ASCENT * size,
        bottom: at.y + DESCENT * size,
      };
      const cut =
        box.left < view.x - 0.01 ||
        box.right > view.x + view.width + 0.01 ||
        box.top < view.y ||
        box.bottom > view.y + view.height;
      const cost =
        (cut ? 1e6 : 0) + [...taken, ...discs].reduce((sum, other) => sum + overlap(box, other), 0);
      if (!best || cost < best.cost) best = { at, box, cost };
    }
    if (!best || (best.cost > 0 && id !== always)) continue;
    placed.set(id, best.at);
    taken.push(best.box);
  }
  return placed;
}
