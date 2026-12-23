/**
 * The star chart as a standalone SVG poster.
 *
 * Pure: the same graph always gives the same file. Only positions, public logins and line kinds
 * are read from the graph; repository names, avatar URLs and the user's own login never reach it.
 * Colours are literal because a saved file cannot resolve the app's custom properties.
 */
import { edgeCurve } from "./constellationGeometry";
import {
  CONSTELLATION_HEIGHT,
  INNER_ORBIT,
  ME_NODE_ID,
  OUTER_ORBIT,
  type ConstellationEdge,
  type ConstellationGraphData,
  type ConstellationNode,
} from "./constellationLayout";

export const POSTER_FILENAME = "asterism-constellation.svg";
export const POSTER_TITLE = "Asterism · Tastemaker Constellation";

/** Radius of the user's own disc, on screen and on the poster. */
export const ME_RADIUS = 24;
export const ORBITS = [0, 1, 2, 3].map((i) => INNER_ORBIT + ((OUTER_ORBIT - INNER_ORBIT) * i) / 3);

/** Faint fixed background stars, spread on a sunflower spiral around the outer rim. */
export const BACKDROP = Array.from({ length: 64 }, (_, i) => {
  const angle = i * 2.39996 * 1.7;
  const distance = 60 + 330 * Math.sqrt((i + 0.5) / 64);
  return {
    x: Math.round(300 + Math.cos(angle) * distance),
    y: Math.round(280 + Math.sin(angle) * distance),
    r: i % 7 === 0 ? 1.2 : 0.7,
    opacity: 0.14 + (i % 4) * 0.06,
  };
});

export type PosterTheme = "dark" | "light";

export interface PosterLabels {
  /** Name of the user's disc. Never a login. */
  you: string;
  /** How many people are shown. */
  shown: string;
  legendConsensus: string;
  legendAffinity: string;
  legendRing: string;
  legendDistance: string;
  legendSize: string;
}

export interface ConstellationPosterOptions {
  graph: Pick<ConstellationGraphData, "center" | "nodes" | "edges">;
  theme: PosterTheme;
  labels: PosterLabels;
}

/** Opaque counterparts of the app's tokens in both themes. */
const PALETTES = {
  dark: {
    canvas: "#111319",
    disc: "#262932",
    line: "#ffffff",
    ink: "#f2f1ec",
    inkSecondary: "#b8b5ac",
    inkMuted: "#a5a299",
    accent: "#f4f3ee",
    accentInk: "#111216",
    starlight: "#f5b041",
  },
  light: {
    canvas: "#fcfbf9",
    disc: "#f0eee9",
    line: "#18181b",
    ink: "#161614",
    inkSecondary: "#47453f",
    inkMuted: "#5e5b53",
    accent: "#18181b",
    accentInk: "#fafaf9",
    starlight: "#b45309",
  },
} as const;

const FONT_STACK =
  "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang TC', 'Microsoft JhengHei', " +
  "'Hiragino Sans', 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK TC', sans-serif";

const WIDTH = 720;
const HEIGHT = 800;
const CHART_X = 60;
const CHART_Y = 112;
const LEGEND_Y = CHART_Y + CONSTELLATION_HEIGHT + 48;
const LEGEND_COLUMNS = [60, 270, 480];
const MAX_NAME = 16;

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Escapes text for XML content and attributes, and drops what XML 1.0 cannot contain at all. */
export function escapeXml(text: string): string {
  return Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0)!;
      if (code < 0x20) return code === 0x09 || code === 0x0a || code === 0x0d;
      // Iterating by code point leaves only unpaired surrogates in this range.
      return !(code >= 0xd800 && code <= 0xdfff) && code !== 0xfffe && code !== 0xffff;
    })
    .join("")
    .replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/** A login as the chart prints it, cut to a length that fits below a star. */
export function starName(login: string): string {
  const chars = Array.from(login);
  return chars.length > MAX_NAME ? `${chars.slice(0, MAX_NAME - 1).join("")}…` : login;
}

export function initialOf(login: string): string {
  return (Array.from(login.trim())[0] ?? "?").toUpperCase();
}

/** Serializes the whole chart at rest, without filters, zoom or selection. */
export function buildConstellationPosterSvg({
  graph,
  theme,
  labels,
}: ConstellationPosterOptions): string {
  const colors = PALETTES[theme];
  const { center, nodes, edges } = graph;
  const stars = new Map<string, { x: number; y: number; radius: number }>(
    nodes.map((node) => [node.login, node]),
  );
  stars.set(ME_NODE_ID, { x: center.x, y: center.y, radius: ME_RADIUS });

  const line = (edge: ConstellationEdge): string => {
    const from = stars.get(edge.source);
    const to = stars.get(edge.target);
    if (!edge.backbone || !from || !to) return "";
    const color = edge.kind === "affinity" ? colors.starlight : colors.inkSecondary;
    return `<path d="${edgeCurve(from, to, center).d}" stroke="${color}" stroke-width="${edge.width}" opacity="${edge.opacity}"/>`;
  };

  const star = ({ login, x, y, radius, luminary }: ConstellationNode): string =>
    [
      `<circle cx="${x}" cy="${y}" r="${radius}" fill="${colors.disc}" stroke="${colors.line}" stroke-opacity="0.2"/>`,
      luminary
        ? `<circle cx="${x}" cy="${y}" r="${radius + 3}" fill="none" stroke="${colors.starlight}" stroke-width="1.25"/>`
        : "",
      `<text x="${x}" y="${y}" dy="0.35em" font-size="${(radius * 0.85).toFixed(2)}" style="font-weight:500" fill="${colors.inkSecondary}">${escapeXml(initialOf(login))}</text>`,
    ].join("");

  const name = ({ login, x, y, radius }: ConstellationNode): string =>
    `<text x="${x}" y="${(y + radius + 14).toFixed(2)}">${escapeXml(starName(login))}</text>`;

  const legendLine = (x: number, color: string, label: string) =>
    `<path d="M${x} ${LEGEND_Y}h18" stroke="${color}" stroke-width="1.75" stroke-linecap="round"/>` +
    `<text x="${x + 26}" y="${LEGEND_Y}" dy="0.35em">${escapeXml(label)}</text>`;

  // Kept clear of the title and the legend.
  const backdrop = BACKDROP.filter(
    (s) => s.x > 12 - CHART_X && s.x < WIDTH - CHART_X - 12 && s.y > 0 && s.y < CONSTELLATION_HEIGHT,
  );
  const [first, second, third] = LEGEND_COLUMNS;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * 2}" height="${HEIGHT * 2}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" font-family="${escapeXml(FONT_STACK)}">`,
    `<title>${escapeXml(POSTER_TITLE)}</title>`,
    `<rect width="${WIDTH}" height="${HEIGHT}" fill="${colors.canvas}"/>`,
    `<text x="60" y="64" font-size="22" style="font-weight:600" fill="${colors.ink}">${escapeXml(POSTER_TITLE)}</text>`,
    `<text x="60" y="88" font-size="13" fill="${colors.inkMuted}">${escapeXml(labels.shown)}</text>`,
    `<g transform="translate(${CHART_X} ${CHART_Y})">`,
    `<g fill="${colors.ink}">`,
    ...backdrop.map((s) => `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" opacity="${s.opacity.toFixed(2)}"/>`),
    `</g>`,
    `<g fill="none" stroke="${colors.line}" stroke-opacity="0.18">`,
    ...ORBITS.map(
      (r) => `<circle cx="${center.x}" cy="${center.y}" r="${r}" stroke-width="0.75" stroke-dasharray="1.5 5"/>`,
    ),
    `<circle cx="${center.x}" cy="${center.y}" r="${OUTER_ORBIT + 32}" stroke-width="5" pathLength="720" stroke-dasharray="0.35 9.65"/>`,
    `</g>`,
    `<g fill="none" stroke-linecap="round">`,
    ...edges.map(line).filter(Boolean),
    `</g>`,
    `<g text-anchor="middle">`,
    `<circle cx="${center.x}" cy="${center.y}" r="34" fill="${colors.starlight}" opacity="0.12"/>`,
    `<circle cx="${center.x}" cy="${center.y}" r="${ME_RADIUS}" fill="${colors.accent}"/>`,
    `<text x="${center.x}" y="${center.y}" dy="0.35em" font-size="${labels.you.length > 2 ? 11 : 13}" style="font-weight:600" fill="${colors.accentInk}">${escapeXml(labels.you)}</text>`,
    ...nodes.map(star),
    `</g>`,
    // Names go last so that no star covers them.
    `<g text-anchor="middle" font-size="10.5" style="font-weight:500" fill="${colors.ink}" stroke="${colors.canvas}" stroke-width="4" stroke-linejoin="round" paint-order="stroke">`,
    ...nodes.map(name),
    `</g>`,
    `</g>`,
    `<g font-size="12" fill="${colors.inkSecondary}">`,
    legendLine(first, colors.inkSecondary, labels.legendConsensus),
    legendLine(second, colors.starlight, labels.legendAffinity),
    `<circle cx="${third + 6}" cy="${LEGEND_Y}" r="5" fill="none" stroke="${colors.starlight}" stroke-width="1.5"/>`,
    `<text x="${third + 20}" y="${LEGEND_Y}" dy="0.35em">${escapeXml(labels.legendRing)}</text>`,
    `<text x="${first}" y="${LEGEND_Y + 30}" fill="${colors.inkMuted}">${escapeXml(`${labels.legendDistance} · ${labels.legendSize}`)}</text>`,
    `</g>`,
    `</svg>`,
  ].join("\n");
}
