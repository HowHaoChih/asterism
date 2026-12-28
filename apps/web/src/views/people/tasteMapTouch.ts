import { TASTE_MAP_HEIGHT, TASTE_MAP_WIDTH, type TasteMapNode } from "./tasteConstellationLayout";

/** Half of a 44px touch target, in CSS pixels. */
export const HIT_RADIUS = 22;
export const ZOOM_LEVELS = [1, 1.6, 2.5] as const;

export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/** The part of the map a zoom level shows: centred on `focus`, never past the edges. */
export function zoomViewBox(zoom: number, focus?: { x: number; y: number }): ViewBox {
  const width = TASTE_MAP_WIDTH / zoom;
  const height = TASTE_MAP_HEIGHT / zoom;
  return {
    x: clamp((focus?.x ?? TASTE_MAP_WIDTH / 2) - width / 2, TASTE_MAP_WIDTH - width),
    y: clamp((focus?.y ?? TASTE_MAP_HEIGHT / 2) - height / 2, TASTE_MAP_HEIGHT - height),
    width,
    height,
  };
}

/**
 * Every star a finger at `point` may have meant, nearest first. The distance is measured on
 * screen (the SVG's `xMidYMid meet` scaling), so the target stays 44px at every width.
 */
export function starsNear(
  nodes: readonly TasteMapNode[],
  point: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  box: ViewBox,
): TasteMapNode[] {
  const scale = Math.min(rect.width / box.width, rect.height / box.height);
  if (!(scale > 0)) return [];
  const originX = rect.left + (rect.width - box.width * scale) / 2;
  const originY = rect.top + (rect.height - box.height * scale) / 2;
  return nodes
    .map((node) => ({
      node,
      distance: Math.hypot(
        originX + (node.x - box.x) * scale - point.x,
        originY + (node.y - box.y) * scale - point.y,
      ),
    }))
    .filter(({ node, distance }) => distance <= Math.max(HIT_RADIUS, node.radius * scale))
    .sort((a, b) => a.distance - b.distance)
    .map(({ node }) => node);
}
