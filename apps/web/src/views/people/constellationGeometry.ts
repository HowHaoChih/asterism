/**
 * Drawing helpers for the star chart. They only shape lines and the visible window around
 * coordinates that `constellationLayout.ts` has already fixed, so they never move a star.
 */

export interface Point {
  x: number;
  y: number;
}

export interface ViewBox extends Point {
  width: number;
  height: number;
}

export interface EdgeCurve {
  /** Path data of one quadratic curve, cut back from both stars. */
  d: string;
  start: Point;
  end: Point;
  /** The point halfway along, where the shared count sits. */
  mid: Point;
}

/** Space between a star's rim and the end of its line. */
export const EDGE_GAP = 4;
/** How far the middle of a line bows out, relative to its length. */
export const EDGE_BOW = 0.08;

const ZOOM_PADDING = 56;
const ZOOM_MIN_WIDTH = 260;

const round2 = (n: number) => Math.round(n * 100) / 100;
const roundPoint = (p: Point): Point => ({ x: round2(p.x), y: round2(p.y) });

/**
 * Curve between two stars, bowed away from `center` so that chords pass around the user.
 * A line that starts at the centre has no outer side and always bows the same way.
 */
export function edgeCurve(
  from: Point & { radius: number },
  to: Point & { radius: number },
  center: Point,
): EdgeCurve {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const outward = -dy * (middle.x - center.x) + dx * (middle.y - center.y);
  const side = outward < -0.01 ? -1 : 1;
  // A quadratic curve reaches half of its control point's offset.
  const bow = 2 * EDGE_BOW * side;
  const control = { x: middle.x - dy * bow, y: middle.y + dx * bow };

  /** The curve's polar form: `at(t, t)` is a point, `at(a, b)` the control point of a cut. */
  const at = (a: number, b: number): Point => {
    const p = (1 - a) * (1 - b);
    const q = a * (1 - b) + b * (1 - a);
    const r = a * b;
    return {
      x: p * from.x + q * control.x + r * to.x,
      y: p * from.y + q * control.y + r * to.y,
    };
  };
  /** Where the curve leaves the circle around one end; `outer` lies outside that circle. */
  const cut = (star: Point & { radius: number }, inner: number, outer: number): number => {
    const reach = star.radius + EDGE_GAP;
    for (let i = 0; i < 24; i++) {
      const t = (inner + outer) / 2;
      const p = at(t, t);
      if (Math.hypot(p.x - star.x, p.y - star.y) < reach) inner = t;
      else outer = t;
    }
    return outer;
  };
  const t0 = cut(from, 0, 0.5);
  const t1 = cut(to, 1, 0.5);
  const start = roundPoint(at(t0, t0));
  const end = roundPoint(at(t1, t1));
  const bend = roundPoint(at(t0, t1));
  const half = (t0 + t1) / 2;
  return {
    d: `M${start.x} ${start.y}Q${bend.x} ${bend.y} ${end.x} ${end.y}`,
    start,
    end,
    mid: roundPoint(at(half, half)),
  };
}

/** The part of `full` that frames the given stars, in the same proportions and inside it. */
export function focusViewBox(stars: readonly Point[], full: ViewBox): ViewBox {
  if (stars.length === 0) return full;
  const xs = stars.map((s) => s.x);
  const ys = stars.map((s) => s.y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const ratio = full.width / full.height;
  const width = Math.min(
    full.width,
    Math.max(ZOOM_MIN_WIDTH, right - left + 2 * ZOOM_PADDING, (bottom - top + 2 * ZOOM_PADDING) * ratio),
  );
  const height = width / ratio;
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  return {
    x: round2(clamp((left + right - width) / 2, full.x, full.x + full.width - width)),
    y: round2(clamp((top + bottom - height) / 2, full.y, full.y + full.height - height)),
    width: round2(width),
    height: round2(height),
  };
}
