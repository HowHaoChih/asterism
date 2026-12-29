/**
 * Names on the two star charts. A chart shrinks with the window, its names must not: these
 * helpers turn screen pixels into chart units and find each name a place of its own.
 */
import { useLayoutEffect, useState, type RefObject } from "react";
import type { Point, ViewBox } from "./constellationGeometry";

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
 * Where a name's baseline centre goes: a point of the chart, and from there `dx` and `dy` in font
 * sizes. Drawn smaller, a name stays inside the box it was given and at its star.
 */
export interface NamePlace extends Point {
  dx: number;
  dy: number;
}

/**
 * Places for the names that fit: below, above or beside their star, inside `view`, clear of each
 * other and of every star. Earlier names win. The name of `always` is placed first and never left
 * out.
 */
export function placeNames(
  names: readonly NamedStar[],
  stars: readonly { x: number; y: number; radius: number }[],
  { view, size, always }: { view: ViewBox; size: number; always?: string | null },
): Map<string, NamePlace> {
  const placed = new Map<string, NamePlace>();
  const taken: Box[] = [];
  const discs = stars.map(({ x, y, radius }): Box => ({
    left: x - radius, right: x + radius, top: y - radius, bottom: y + radius,
  }));
  const ordered = [...names].sort((a, b) => Number(b.id === always) - Number(a.id === always));
  for (const { id, name, x, y, radius } of ordered) {
    if (!holds(view, { x, y }) && id !== always) continue;
    const width = nameWidth(name) * size;
    const gap = radius + 5;
    const centred = Math.min(
      view.x + view.width - width / 2,
      Math.max(view.x + width / 2, x),
    );
    const half = width / 2 / size;
    const middle = (ASCENT - DESCENT) / 2;
    let best: { at: NamePlace; box: Box; cost: number } | undefined;
    for (const at of [
      { x: centred, y: y + gap, dx: 0, dy: ASCENT },
      { x: centred, y: y - gap, dx: 0, dy: -DESCENT },
      { x: x + gap, y, dx: half, dy: middle },
      { x: x - gap, y, dx: -half, dy: middle },
    ]) {
      const box = {
        left: at.x + (at.dx - half) * size,
        right: at.x + (at.dx + half) * size,
        top: at.y + (at.dy - ASCENT) * size,
        bottom: at.y + (at.dy + DESCENT) * size,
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

/** Both frames share this part, and so does every frame of a glide between them. */
export function sharedView(a: ViewBox, b: ViewBox): ViewBox {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
}

export const holds = (view: ViewBox, { x, y }: Point) =>
  x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;

export interface Plate {
  lines: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  /** From the star's rim to the plate, where the two are not next to each other. */
  leader: { from: Point; to: Point } | null;
}

/** Space between a plate and the star it names, and between a plate and any other star. */
const PLATE_GAP = 6;
const STAR_GAP = 2;
const PLATE_STEPS = 24;

/**
 * A plate for the whole name of `star`, inside `view`, that hides no star: next to its own where
 * there is room (above it with `lift`), or else in the nearest free spot, on more lines if that
 * is closer. The leader avoids the stars as well. Only a chart without any free spot gets the
 * least covering one.
 */
export function placePlate(
  star: NamedStar,
  others: readonly (Point & { radius: number })[],
  { view, size, lift }: { view: ViewBox; size: number; lift: boolean },
): Plate {
  const pad = size * 0.4;
  const room = view.width - 4 * pad;
  const near = others.filter(({ x, y, radius }) =>
    holds({ x: view.x - radius, y: view.y - radius, width: view.width + 2 * radius, height: view.height + 2 * radius }, { x, y }),
  );
  /** From a point to the rim of a rectangle, 0 inside of it. */
  const reach = (box: ViewBox, { x, y }: Point) =>
    Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height));
  const leaderOf = (box: ViewBox): Plate["leader"] => {
    const to = {
      x: Math.min(box.x + box.width, Math.max(box.x, star.x)),
      y: Math.min(box.y + box.height, Math.max(box.y, star.y)),
    };
    const distance = Math.hypot(to.x - star.x, to.y - star.y);
    if (distance <= star.radius + PLATE_GAP * 2) return null;
    const rim = star.radius / distance;
    return { from: { x: star.x + (to.x - star.x) * rim, y: star.y + (to.y - star.y) * rim }, to };
  };
  const crosses = ({ from, to }: NonNullable<Plate["leader"]>) => {
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const length = dx * dx + dy * dy;
    return near.some(({ x, y, radius }) => {
      const along = length > 0 ? Math.min(1, Math.max(0, ((x - from.x) * dx + (y - from.y) * dy) / length)) : 0;
      return Math.hypot(from.x + dx * along - x, from.y + dy * along - y) < radius + STAR_GAP;
    });
  };
  const whole = nameWidth(star.name) * size;
  let best: { plate: Omit<Plate, "leader">; cost: number } | undefined;
  for (const parts of [1, 2, 3]) {
    const lines = wrapName(star.name, Math.min(room, (whole / parts) * (parts > 1 ? 1.15 : 1)) / size);
    const width = Math.max(...lines.map(nameWidth)) * size + 2 * pad;
    const height = lines.length * (ASCENT + DESCENT) * size;
    const left = view.x + pad / 2;
    const right = Math.max(left, view.x + view.width - pad / 2 - width);
    const bottom = Math.max(view.y, view.y + view.height - height);
    const steps = (from: number, to: number) =>
      Array.from({ length: PLATE_STEPS + 1 }, (_, i) => from + ((to - from) * i) / PLATE_STEPS);
    const xs = [Math.min(right, Math.max(left, star.x - width / 2)), ...steps(left, right)];
    const ys = [star.y - star.radius - PLATE_GAP - height, star.y + star.radius + PLATE_GAP, ...steps(view.y, bottom)]
      .filter((y) => y >= view.y && y <= bottom);
    for (const y of ys) {
      for (const x of xs) {
        const plate = { lines, x, y, width, height };
        let cost =
          reach(plate, star) +
          Math.abs(x + width / 2 - star.x) * 0.1 +
          (lines.length - 1) * size * 0.5 +
          (y > star.y === lift ? size : 0);
        // Its own star counts like any other, with a little more space around it.
        cost += Math.max(0, star.radius + PLATE_GAP - 0.01 - reach(plate, star)) * 1e4;
        for (const other of near) {
          if (cost >= (best?.cost ?? Infinity)) break;
          cost += Math.max(0, other.radius + STAR_GAP - reach(plate, other)) * 1e4;
        }
        if (cost >= (best?.cost ?? Infinity)) continue;
        const line = leaderOf(plate);
        if (line && crosses(line)) cost += size * 6;
        if (cost < (best?.cost ?? Infinity)) best = { plate, cost };
      }
    }
  }
  const { plate } = best!;
  const line = leaderOf(plate);
  // Without a clear way the plate's place has to do: a line across a star would name that one.
  return { ...plate, leader: line && !crosses(line) ? line : null };
}
