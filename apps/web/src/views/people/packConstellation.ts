/**
 * A small constellation for each Starter Pack, derived from its id alone: the same id always
 * gives the same stars, on every device and in every session.
 */

export const MINI_SIZE = 72;
const MARGIN = 9;
const MIN_STARS = 6;
const STAR_SPREAD = 3;
/** Places tried per star; the one farthest from its neighbours wins. */
const CANDIDATES = 7;

export interface MiniStar {
  x: number;
  y: number;
  r: number;
}

export interface MiniConstellationData {
  /** Six to eight stars. The first one is the amber lead star. */
  stars: MiniStar[];
  /** Pairs of star indexes that join every star without a loop. */
  lines: [number, number][];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** FNV-1a hash of the seed feeding a mulberry32 sequence of numbers in [0, 1). */
function sequence(seed: string): () => number {
  let state = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193) >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const distance = (a: MiniStar, b: MiniStar) => Math.hypot(a.x - b.x, a.y - b.y);

export function buildMiniConstellation(seed: string): MiniConstellationData {
  const next = sequence(seed);
  const count = MIN_STARS + Math.floor(next() * STAR_SPREAD);
  const place = () => MARGIN + next() * (MINI_SIZE - 2 * MARGIN);

  const stars: MiniStar[] = [];
  while (stars.length < count) {
    let best: MiniStar | null = null;
    let bestGap = -1;
    for (let i = 0; i < CANDIDATES; i++) {
      const star = { x: round1(place()), y: round1(place()), r: 0 };
      const gap = Math.min(MINI_SIZE, ...stars.map((other) => distance(star, other)));
      if (gap > bestGap) [best, bestGap] = [star, gap];
    }
    stars.push({ ...best!, r: stars.length === 0 ? 3 : round1(1.4 + next() * 1.2) });
  }

  // Joining the nearest star each time gives a minimum spanning tree, whose lines never cross.
  const lines: [number, number][] = [];
  const joined = [0];
  while (joined.length < stars.length) {
    let link: [number, number] = [0, 0];
    let shortest = Infinity;
    for (const from of joined) {
      for (let to = 0; to < stars.length; to++) {
        if (joined.includes(to)) continue;
        const length = distance(stars[from], stars[to]);
        if (length < shortest) [link, shortest] = [[from, to], length];
      }
    }
    lines.push(link);
    joined.push(link[1]);
  }
  return { stars, lines };
}
