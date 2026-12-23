/**
 * Topic co-occurrence galaxy: which topics and languages of a starred library
 * appear together, how they group, and which ones connect the groups.
 *
 * Pure and deterministic. Every list is put into a canonical order before any
 * floating point sum depends on it, so shuffling the input changes nothing.
 */

export interface TopicGraphRepoInput {
  fullName: string;
  language?: string | null;
  topics?: readonly string[];
}

export interface TopicGalaxyNode {
  /** Normalized lowercase topic. */
  id: string;
  /** The language's own spelling when the node is a language, otherwise the id. */
  label: string;
  repoCount: number;
  /** Number of edges kept in the graph. */
  degree: number;
  /** 0..4. Groups beyond the fourth largest share index 4. */
  clusterIndex: number;
  /** Has neighbours in two or more groups; see `BRIDGE_MIN_OUTSIDE_SHARE`. */
  isBridge: boolean;
  x: number;
  y: number;
  radius: number;
  /** Up to three repositories, those covering the most topics of the galaxy first. */
  sampleRepos: string[];
}

export interface TopicGalaxyEdge {
  /** `source` sorts before `target`. */
  source: string;
  target: string;
  /** Repositories that carry both topics. */
  weight: number;
  /** 0..1, three decimals. */
  jaccard: number;
}

export interface TopicGalaxyGraph {
  nodes: TopicGalaxyNode[];
  edges: TopicGalaxyEdge[];
  bridgeTopics: string[];
  /** Distinct repositories read, including those without any topic. */
  totalReposAnalyzed: number;
}

export interface TopicGalaxyOptions {
  maxNodes?: number;
  minEdgeWeight?: number;
  maxEdges?: number;
}

const DEFAULT_MAX_NODES = 28;
const DEFAULT_MIN_EDGE_WEIGHT = 2;
const DEFAULT_MAX_EDGES = 60;
/** Below this many repositories a single shared one already counts as a link. */
const SMALL_LIBRARY = 15;
/** Grouping and layout are cubic and quadratic in the nodes, so a caller cannot ask for more. */
const NODE_CEILING = 120;
const CLUSTER_COUNT = 5;
const MAX_SAMPLES = 3;
/**
 * A single stray link to another group does not make a bridge: at least this share
 * of the node's link weight has to leave its own group.
 */
const BRIDGE_MIN_OUTSIDE_SHARE = 0.4;

const MIN_X = 60;
const MAX_X = 940;
const MIN_Y = 50;
const MAX_Y = 570;
const CENTER_X = (MIN_X + MAX_X) / 2;
const CENTER_Y = (MIN_Y + MAX_Y) / 2;
const MIN_RADIUS = 10;
const MAX_RADIUS = 28;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const FORCE_STEPS = 260;
const SEPARATION_STEPS = 400;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function countOption(value: number | undefined, fallback: number, min: number, max: number) {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return clamp(Math.floor(value), min, max);
}

/**
 * The node id of a topic or language. GitHub writes topics with hyphens, so
 * "Jupyter Notebook" meets "jupyter-notebook".
 */
export function topicGalaxyId(value: string): string {
  return value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, "-");
}

interface RepoTopics {
  name: string;
  topics: Set<string>;
}

function collect(repos: readonly TopicGraphRepoInput[]) {
  const byName = new Map<string, RepoTopics>();
  const labels = new Map<string, string>();
  // The same few hundred spellings repeat across thousands of repositories.
  const cache = new Map<string, string>();
  const normalize = (raw: unknown): string => {
    if (typeof raw !== "string") return "";
    let id = cache.get(raw);
    if (id === undefined) {
      id = topicGalaxyId(raw);
      cache.set(raw, id);
    }
    return id;
  };

  for (const repo of Array.isArray(repos) ? (repos as readonly TopicGraphRepoInput[]) : []) {
    const name = typeof repo?.fullName === "string" ? repo.fullName.trim() : "";
    if (!name) continue;
    const key = name.toLowerCase();
    let entry = byName.get(key);
    if (!entry) {
      entry = { name, topics: new Set() };
      byName.set(key, entry);
    } else if (compare(name, entry.name) < 0) {
      entry.name = name;
    }
    for (const topic of Array.isArray(repo.topics) ? repo.topics : []) {
      const id = normalize(topic);
      if (id) entry.topics.add(id);
    }
    const language = normalize(repo.language);
    if (language) {
      entry.topics.add(language);
      const spelling = repo.language!.trim();
      const known = labels.get(language);
      if (known === undefined || compare(spelling, known) < 0) labels.set(language, spelling);
    }
  }
  return { repos: [...byName.values()], labels };
}

/**
 * Greedy modularity: starts with every node alone and keeps merging the pair of
 * groups that gains the most, until no merge helps. Returns a group per node.
 */
function findCommunities(size: number, strength: Float64Array): number[] {
  const group = Array.from({ length: size }, (_, i) => i);
  const between = Float64Array.from(strength);
  const total = new Float64Array(size);
  let sum = 0;
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) total[i] += between[i * size + j];
    sum += total[i];
  }
  if (sum === 0) return group;

  const alive = group.slice();
  for (;;) {
    let best = 1e-12;
    let into = -1;
    let from = -1;
    for (let p = 0; p < alive.length; p++) {
      const a = alive[p];
      for (let q = p + 1; q < alive.length; q++) {
        const b = alive[q];
        const shared = between[a * size + b];
        if (shared === 0) continue;
        const gain = shared / sum - (total[a] * total[b]) / (sum * sum);
        // The margin keeps rounding noise from deciding between equal merges.
        if (gain > best + 1e-12) {
          best = gain;
          into = a;
          from = b;
        }
      }
    }
    if (into < 0) return group;
    for (const c of alive) {
      if (c === into || c === from) continue;
      between[into * size + c] += between[from * size + c];
      between[c * size + into] = between[into * size + c];
    }
    total[into] += total[from];
    alive.splice(alive.indexOf(from), 1);
    for (let i = 0; i < size; i++) if (group[i] === from) group[i] = into;
  }
}

/** Groups by size, largest first, folded into the five palette slots. */
function clusterIndices(group: readonly number[]): number[] {
  const sizes = new Map<number, number>();
  // Nodes arrive most used first, so equally large groups keep that order.
  for (const g of group) sizes.set(g, (sizes.get(g) ?? 0) + 1);
  const ranked = [...sizes].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const slot = new Map(ranked.map((g, rank) => [g, Math.min(rank, CLUSTER_COUNT - 1)]));
  return group.map((g) => slot.get(g)!);
}

interface Body {
  x: number;
  y: number;
  /** Half of the room the star and its label need. */
  halfWidth: number;
  halfHeight: number;
  cluster: number;
}

/** Spreads the bodies over the whole chart, keeping their arrangement. */
function fitToChart(bodies: Body[]) {
  const fit = (axis: "x" | "y", min: number, max: number) => {
    const low = Math.min(...bodies.map((body) => body[axis]));
    const high = Math.max(...bodies.map((body) => body[axis]));
    const span = high - low;
    for (const body of bodies) {
      body[axis] = span < 1e-6 ? (min + max) / 2 : min + ((body[axis] - low) / span) * (max - min);
    }
  };
  fit("x", MIN_X, MAX_X);
  fit("y", MIN_Y, MAX_Y);
}

/** Pushes overlapping stars and labels apart along the axis that needs the smaller move. */
function separate(bodies: Body[]) {
  for (let step = 0; step < SEPARATION_STEPS; step++) {
    let moved = false;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = a.halfWidth + b.halfWidth - Math.abs(dx);
        const overlapY = a.halfHeight + b.halfHeight - Math.abs(dy);
        if (overlapX <= 0.01 || overlapY <= 0.01) continue;
        moved = true;
        if (overlapX < overlapY) {
          const push = (dx < 0 ? -overlapX : overlapX) / 2;
          a.x = clamp(a.x - push, MIN_X, MAX_X);
          b.x = clamp(b.x + push, MIN_X, MAX_X);
        } else {
          const push = (dy < 0 ? -overlapY : overlapY) / 2;
          a.y = clamp(a.y - push, MIN_Y, MAX_Y);
          b.y = clamp(b.y + push, MIN_Y, MAX_Y);
        }
      }
    }
    if (!moved) return;
  }
}

/** A golden-angle spiral, relaxed by a fixed number of force steps. */
function layOut(bodies: Body[], links: { a: number; b: number; pull: number }[]) {
  const count = bodies.length;
  if (count === 0) return;
  bodies.forEach((body, i) => {
    const distance = Math.sqrt((i + 0.5) / count);
    body.x = CENTER_X + Math.cos(i * GOLDEN_ANGLE) * distance * (CENTER_X - MIN_X);
    body.y = CENTER_Y + Math.sin(i * GOLDEN_ANGLE) * distance * (CENTER_Y - MIN_Y);
  });

  const ideal = 0.75 * Math.sqrt(((MAX_X - MIN_X) * (MAX_Y - MIN_Y)) / count);
  // Strong enough to hold an unlinked topic on the chart against everybody's push.
  const gravityX = (count * ideal * ideal) / 330 ** 2;
  const gravityY = (count * ideal * ideal) / 200 ** 2;
  const moveX = new Float64Array(count);
  const moveY = new Float64Array(count);
  for (let step = 0; step < FORCE_STEPS; step++) {
    moveX.fill(0);
    moveY.fill(0);
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = bodies[i].x - bodies[j].x;
        const dy = bodies[i].y - bodies[j].y;
        const squared = Math.max(dx * dx + dy * dy, 1);
        // Different groups keep more distance, which leaves dark sky between them.
        const spread = bodies[i].cluster === bodies[j].cluster ? 1 : 1.8;
        const force = (spread * ideal * ideal) / squared;
        moveX[i] += dx * force;
        moveY[i] += dy * force;
        moveX[j] -= dx * force;
        moveY[j] -= dy * force;
      }
    }
    for (const { a, b, pull } of links) {
      const dx = bodies[a].x - bodies[b].x;
      const dy = bodies[a].y - bodies[b].y;
      const force = (Math.sqrt(dx * dx + dy * dy) / ideal) * pull;
      moveX[a] -= dx * force;
      moveY[a] -= dy * force;
      moveX[b] += dx * force;
      moveY[b] += dy * force;
    }
    const limit = 80 * (1 - step / FORCE_STEPS) + 0.5;
    for (let i = 0; i < count; i++) {
      const body = bodies[i];
      moveX[i] += (CENTER_X - body.x) * gravityX;
      moveY[i] += (CENTER_Y - body.y) * gravityY;
      const length = Math.sqrt(moveX[i] * moveX[i] + moveY[i] * moveY[i]);
      const scale = length > limit ? limit / length : 1;
      body.x = clamp(body.x + moveX[i] * scale, MIN_X, MAX_X);
      body.y = clamp(body.y + moveY[i] * scale, MIN_Y, MAX_Y);
    }
  }
  fitToChart(bodies);
  separate(bodies);
}

/**
 * Builds the galaxy of a library.
 *
 * - The most used topics and languages become nodes; ties break alphabetically.
 * - Without an explicit `minEdgeWeight`, libraries under 15 repositories link topics
 *   that meet once; larger ones ask for two.
 * - `maxNodes` is capped at 120.
 */
export function buildTopicGalaxyGraph(
  repos: readonly TopicGraphRepoInput[],
  options: TopicGalaxyOptions = {},
): TopicGalaxyGraph {
  const { repos: library, labels } = collect(repos);
  const maxNodes = countOption(options.maxNodes, DEFAULT_MAX_NODES, 0, NODE_CEILING);
  const maxEdges = countOption(options.maxEdges, DEFAULT_MAX_EDGES, 0, Infinity);
  const minEdgeWeight = countOption(
    options.minEdgeWeight,
    library.length < SMALL_LIBRARY ? 1 : DEFAULT_MIN_EDGE_WEIGHT,
    1,
    Infinity,
  );

  const counts = new Map<string, number>();
  for (const repo of library) {
    for (const topic of repo.topics) counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  const chosen = [...counts]
    .sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))
    .slice(0, maxNodes);
  const size = chosen.length;
  if (size === 0) {
    return { nodes: [], edges: [], bridgeTopics: [], totalReposAnalyzed: library.length };
  }

  const indexOf = new Map(chosen.map(([id], i) => [id, i]));
  const together = new Uint32Array(size * size);
  const samples: { name: string; covers: number }[][] = chosen.map(() => []);
  for (const repo of library) {
    const present: number[] = [];
    for (const topic of repo.topics) {
      const index = indexOf.get(topic);
      if (index !== undefined) present.push(index);
    }
    for (const a of present) {
      for (const b of present) together[a * size + b]++;
      const best = samples[a];
      const at = best.findIndex(
        (other) =>
          present.length > other.covers ||
          (present.length === other.covers && compare(repo.name, other.name) < 0),
      );
      if (at >= 0) best.splice(at, 0, { name: repo.name, covers: present.length });
      else if (best.length < MAX_SAMPLES) best.push({ name: repo.name, covers: present.length });
      if (best.length > MAX_SAMPLES) best.pop();
    }
  }

  const links: { a: number; b: number; weight: number; overlap: number }[] = [];
  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      const weight = together[i * size + j];
      if (weight < minEdgeWeight) continue;
      const [a, b] = compare(chosen[i][0], chosen[j][0]) < 0 ? [i, j] : [j, i];
      links.push({ a, b, weight, overlap: weight / (chosen[i][1] + chosen[j][1] - weight) });
    }
  }
  links.sort(
    (p, q) =>
      q.weight - p.weight ||
      q.overlap - p.overlap ||
      compare(chosen[p.a][0], chosen[q.a][0]) ||
      compare(chosen[p.b][0], chosen[q.b][0]),
  );
  if (links.length > maxEdges) links.length = maxEdges;

  // The overlap, not the raw count: otherwise one huge language swallows every group.
  const strength = new Float64Array(size * size);
  for (const { a, b, overlap } of links) {
    strength[a * size + b] = overlap;
    strength[b * size + a] = overlap;
  }
  const clusters = clusterIndices(findCommunities(size, strength));

  const degree = new Array<number>(size).fill(0);
  const reached = chosen.map(() => new Set<number>());
  const inside = new Float64Array(size);
  const outside = new Float64Array(size);
  for (const { a, b, weight } of links) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      degree[from]++;
      reached[from].add(clusters[to]);
      (clusters[from] === clusters[to] ? inside : outside)[from] += weight;
    }
  }

  const largest = chosen[0][1];
  const radii = chosen.map(([, count]) =>
    clamp(
      Math.round((MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * Math.sqrt(count / largest)) * 10) / 10,
      MIN_RADIUS,
      MAX_RADIUS,
    ),
  );
  const labelOf = (id: string) => labels.get(id) ?? id;
  const bodies: Body[] = chosen.map(([id], i) => ({
    x: CENTER_X,
    y: CENTER_Y,
    halfWidth: Math.max(radii[i] + 10, Math.min(labelOf(id).length, 18) * 4.2 + 4),
    halfHeight: radii[i] + 20,
    cluster: clusters[i],
  }));
  layOut(
    bodies,
    links.map(({ a, b, overlap }) => ({ a, b, pull: 0.35 + overlap })),
  );

  const nodes = chosen.map(([id, repoCount], i): TopicGalaxyNode => ({
    id,
    label: labelOf(id),
    repoCount,
    degree: degree[i],
    clusterIndex: clusters[i],
    isBridge:
      reached[i].size >= 2 &&
      outside[i] / (inside[i] + outside[i]) >= BRIDGE_MIN_OUTSIDE_SHARE,
    x: Math.round(bodies[i].x * 10) / 10,
    y: Math.round(bodies[i].y * 10) / 10,
    radius: radii[i],
    sampleRepos: samples[i].map((sample) => sample.name),
  }));

  return {
    nodes,
    edges: links.map(({ a, b, weight, overlap }) => ({
      source: chosen[a][0],
      target: chosen[b][0],
      weight,
      jaccard: Math.round(overlap * 1000) / 1000,
    })),
    bridgeTopics: nodes.filter((node) => node.isBridge).map((node) => node.id),
    totalReposAnalyzed: library.length,
  };
}
