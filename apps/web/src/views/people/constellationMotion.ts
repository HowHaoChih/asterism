import { useEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "../../lib/motion";
import type { ViewBox } from "./constellationGeometry";

const ZOOM_MS = 320;
const INTRO_KEY = "asterism:star-chart-drawn";
/** Lines start within the first half and take the other half, 600 ms in total. */
const INTRO_HALF_MS = 300;
/** Mirrors `--ease-out`; WAAPI cannot resolve custom properties. */
const INTRO_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

let introPlayed = false;

/** True once per browser session. Without session storage, once per page load. */
export function claimIntro(): boolean {
  if (introPlayed) return false;
  introPlayed = true;
  try {
    if (sessionStorage.getItem(INTRO_KEY)) return false;
    sessionStorage.setItem(INTRO_KEY, "1");
  } catch {
    // Blocked storage: the module flag still limits it to one run.
  }
  return true;
}

/**
 * Draws the lines outwards from the user. Each path carries `pathLength={1}`,
 * `data-draw` (where on the way out it starts, 0 to 1) and `data-draw-reverse`
 * when its far end comes first in the path.
 */
export function playIntro(svg: SVGSVGElement): void {
  if (prefersReducedMotion()) return;
  for (const path of svg.querySelectorAll<SVGPathElement>("[data-draw]")) {
    if (typeof path.animate !== "function") return;
    const offset = path.hasAttribute("data-draw-reverse") ? -1.02 : 1.02;
    path.animate(
      [
        { strokeDasharray: "1 2", strokeDashoffset: offset },
        { strokeDasharray: "1 2", strokeDashoffset: 0 },
      ],
      {
        duration: INTRO_HALF_MS,
        delay: Number(path.dataset.draw) * INTRO_HALF_MS,
        easing: INTRO_EASING,
        fill: "backwards",
      },
    );
  }
}

/** Glides the chart to `target`. A new target continues from wherever the last one got to. */
export function useViewBox(
  svgRef: RefObject<SVGSVGElement | null>,
  full: ViewBox,
  target: ViewBox,
): void {
  const current = useRef(full);
  const { x, y, width, height } = target;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const show = (box: ViewBox) => {
      current.current = box;
      svg.setAttribute("viewBox", `${box.x} ${box.y} ${box.width} ${box.height}`);
    };
    const from = current.current;
    const to = { x, y, width, height };
    if (from.x === x && from.y === y && from.width === width) return;
    if (prefersReducedMotion()) {
      show(to);
      return;
    }
    let frame = 0;
    let startedAt: number | null = null;
    const step = (now: number) => {
      startedAt ??= now;
      const progress = Math.min(1, (now - startedAt) / ZOOM_MS);
      if (progress === 1) {
        show(to);
        return;
      }
      const eased = 1 - (1 - progress) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * eased;
      show({
        x: mix(from.x, x),
        y: mix(from.y, y),
        width: mix(from.width, width),
        height: mix(from.height, height),
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [svgRef, x, y, width, height]);
}
