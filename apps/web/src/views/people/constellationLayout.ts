/**
 * Layout engine for the constellation graph and the taste timeline.
 *
 * Pure functions without randomness: the same input always yields the same coordinates, so a
 * re-render never moves a star. Logins and repository names are matched case-insensitively.
 */
import {
  computeTasteFingerprint,
  isCuratedListRepo,
  type Decision,
  type Repo,
  type StarEvent,
  type Tastemaker,
} from "@asterism/core";
import { computeTastemakerInsights, EMPTY_INSIGHT } from "./insights";

/* ------------------------------------------------------------------ Constellation */

export const CONSTELLATION_WIDTH = 600;
export const CONSTELLATION_HEIGHT = 560;
export const MAX_CONSTELLATION_NODES = 24;
/** Orbit radii of the strongest contributor and of someone who contributed nothing. */
export const INNER_ORBIT = 86;
export const OUTER_ORBIT = 236;
/** Edge endpoint that stands for the user. "@" cannot occur in a login, so it never collides. */
export const ME_NODE_ID = "@me";

const RELAX_STEPS = 40;
const NODE_GAP = 14;
const TOP_REPO_LIMIT = 5;
const BACKBONE_PER_NODE = 2;
const LUMINARY_LIMIT = 5;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface ConstellationNode {
  login: string;
  avatarUrl: string;
  x: number;
  y: number;
  /** Star size, from the number of repositories this person starred. */
  radius: number;
  /** Contribution relative to the strongest person shown, 0 to 1. Higher sits closer to you. */
  signalScore: number;
  keptCount: number;
  consensusCount: number;
  totalStars: number;
  /** Kept repositories first, then the ones you starred too, then the widest consensus. */
  topRepos: string[];
  /** Among the strongest contributors, with at least one kept repository. */
  luminary: boolean;
}

export interface ConstellationEdge {
  id: string;
  /** `consensus` joins two people; `affinity` joins `ME_NODE_ID` to one person. */
  kind: "consensus" | "affinity";
  source: string;
  target: string;
  /** Repositories behind the line, sorted by name. */
  sharedRepos: string[];
  /** 0 to 1, relative to the strongest edge of the same kind. */
  strength: number;
  width: number;
  opacity: number;
  /** Drawn at rest. Other edges only appear once one of their ends is inspected. */
  backbone: boolean;
}

export interface ConstellationGraphData {
  width: number;
  height: number;
  center: { login: string; x: number; y: number };
  nodes: ConstellationNode[];
  edges: ConstellationEdge[];
  /** Followed people in total, including those beyond `MAX_CONSTELLATION_NODES`. */
  totalPeople: number;
}

export interface ConstellationInput {
  me?: string;
  tastemakers: readonly Tastemaker[];
  events: readonly StarEvent[];
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
}

const lower = (value: string) => value.trim().toLowerCase();
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function avatarUrlFor(login: string): string {
  return `https://github.com/${encodeURIComponent(login)}.png?size=64`;
}

function indexRepos(repos: Record<string, Repo>): Map<string, Repo> {
  return new Map(Object.entries(repos).map(([name, repo]) => [lower(name), repo]));
}

/** Signed shortest turn from angle `a` to angle `b`. */
function turn(a: number, b: number): number {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/**
 * Spreads overlapping stars along their own orbit and pulls strongly linked people together.
 * Only angles change, so the distance to the centre keeps its meaning.
 */
function relaxAngles(
  bodies: { orbit: number; radius: number; angle: number }[],
  links: { a: number; b: number; strength: number }[],
): void {
  for (let step = 0; step < RELAX_STEPS; step++) {
    // The pull stops halfway, leaving the remaining steps to resolve overlaps.
    if (step < RELAX_STEPS / 2) {
      for (const { a, b, strength } of links) {
        const pull = turn(bodies[a].angle, bodies[b].angle) * strength * (0.12 / bodies.length);
        bodies[a].angle += pull;
        bodies[b].angle -= pull;
      }
    }
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const wanted = a.radius + b.radius + NODE_GAP;
        const delta = turn(a.angle, b.angle);
        const distance = Math.sqrt(
          a.orbit ** 2 + b.orbit ** 2 - 2 * a.orbit * b.orbit * Math.cos(delta),
        );
        if (distance >= wanted) continue;
        // The angle at which these two orbits are exactly `wanted` apart.
        const cos = (a.orbit ** 2 + b.orbit ** 2 - wanted ** 2) / (2 * a.orbit * b.orbit);
        const needed = Math.acos(Math.max(-1, Math.min(1, cos)));
        const push = ((needed - Math.abs(delta)) / 2) * (delta < 0 ? -1 : 1);
        a.angle -= push;
        b.angle += push;
      }
    }
  }
}

export function buildConstellationGraph(input: ConstellationInput): ConstellationGraphData {
  const { events, decisions } = input;
  const me = (input.me ?? "").trim();
  const meKey = lower(me);
  const cx = CONSTELLATION_WIDTH / 2;
  const cy = CONSTELLATION_HEIGHT / 2;

  const people = new Map<string, Tastemaker>();
  for (const person of input.tastemakers) {
    const key = lower(person.login);
    if (key && key !== meKey && !people.has(key)) people.set(key, person);
  }

  const insights = computeTastemakerInsights([...people.values()], events, decisions);
  const repoIndex = indexRepos(input.repos);

  // Star sets per person, plus the repositories the user starred or kept.
  const starredBy = new Map<string, Set<string>>([...people.keys()].map((key) => [key, new Set()]));
  const followers = new Map<string, number>();
  const displayName = new Map<string, string>();
  const kept = new Set<string>();
  const mine = new Set<string>();
  for (const decision of Object.values(decisions)) {
    if (decision.decision !== "keep") continue;
    kept.add(lower(decision.repo));
    mine.add(lower(decision.repo));
  }
  for (const event of events) {
    const login = lower(event.login);
    const repo = lower(event.repo);
    if (!repo) continue;
    if (meKey && login === meKey) mine.add(repo);
    const starred = starredBy.get(login);
    if (!starred || starred.has(repo)) continue;
    starred.add(repo);
    followers.set(repo, (followers.get(repo) ?? 0) + 1);
    const name = repoIndex.get(repo)?.fullName ?? event.repo;
    const known = displayName.get(repo);
    if (known === undefined || compare(name, known) < 0) displayName.set(repo, name);
  }
  const nameOf = (repo: string) => displayName.get(repo) ?? repo;

  const ranked = [...people.entries()]
    .map(([key, person]) => {
      const insight = insights.get(person.login) ?? EMPTY_INSIGHT;
      const starred = starredBy.get(key) ?? new Set<string>();
      const shared = [...starred].filter((repo) => mine.has(repo)).sort(compare);
      const weight = Number.isFinite(person.weight) ? Math.max(0, person.weight) : 1;
      // Logarithms keep one prolific account from pushing everybody else to the rim.
      const raw =
        weight *
        (3 * Math.log2(1 + insight.kept) +
          1.5 * Math.log2(1 + shared.length - insight.kept) +
          Math.log2(1 + insight.consensus));
      return { key, login: person.login.trim(), insight, starred, shared, raw };
    })
    .sort((a, b) => b.raw - a.raw || b.insight.signals - a.insight.signals || compare(a.key, b.key))
    .slice(0, MAX_CONSTELLATION_NODES);

  const maxRaw = Math.max(0, ...ranked.map((p) => p.raw));
  const maxStars = Math.max(1, ...ranked.map((p) => p.insight.signals));
  // In a crowd, stars shrink and people with equal scores are staggered by rank so that all fit.
  const crowding = Math.min(1, (ranked.length - 1) / (MAX_CONSTELLATION_NODES - 1));
  const stagger = 0.8 * crowding;
  const bodies = ranked.map((person, i) => {
    const score = maxRaw > 0 ? person.raw / maxRaw : 0;
    const closeness = score * (1 - (ranked.length > 1 ? (stagger * i) / (ranked.length - 1) : 0));
    return {
      score,
      orbit: OUTER_ORBIT - (OUTER_ORBIT - INNER_ORBIT) * closeness,
      radius: (12 + 8 * Math.sqrt(person.insight.signals / maxStars)) * (1 - 0.2 * crowding),
      angle: -Math.PI / 2 + i * GOLDEN_ANGLE,
    };
  });

  // Consensus: every pair of people who starred the same repository.
  const pairs = new Map<string, { a: number; b: number; repos: string[] }>();
  const starrers = new Map<string, number[]>();
  ranked.forEach((person, i) => {
    for (const repo of person.starred) {
      const list = starrers.get(repo);
      if (list) list.push(i);
      else starrers.set(repo, [i]);
    }
  });
  for (const [repo, list] of starrers) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const id = `${list[i]}-${list[j]}`;
        const pair = pairs.get(id);
        if (pair) pair.repos.push(repo);
        else pairs.set(id, { a: list[i], b: list[j], repos: [repo] });
      }
    }
  }
  const consensus = [...pairs.values()].sort(
    (p, q) => q.repos.length - p.repos.length || p.a - q.a || p.b - q.b,
  );
  const strengthOf = (count: number, max: number) => Math.log(1 + count) / Math.log(1 + max);
  const maxShared = consensus[0]?.repos.length ?? 1;
  const maxAffinity = Math.max(1, ...ranked.map((p) => p.shared.length));

  relaxAngles(
    bodies,
    consensus.map(({ a, b, repos }) => ({ a, b, strength: strengthOf(repos.length, maxShared) })),
  );

  const edges: ConstellationEdge[] = [];
  for (const person of ranked) {
    if (person.shared.length === 0) continue;
    const strength = strengthOf(person.shared.length, maxAffinity);
    edges.push({
      id: `${ME_NODE_ID}:${person.key}`,
      kind: "affinity",
      source: ME_NODE_ID,
      target: person.login,
      sharedRepos: person.shared.map(nameOf),
      strength,
      width: round2(0.75 + 1.25 * strength),
      opacity: round2(0.12 + 0.38 * strength),
      backbone: true,
    });
  }
  const drawnPerNode = new Array<number>(ranked.length).fill(0);
  for (const { a, b, repos } of consensus) {
    const strength = strengthOf(repos.length, maxShared);
    const backbone = Math.min(drawnPerNode[a], drawnPerNode[b]) < BACKBONE_PER_NODE;
    if (backbone) {
      drawnPerNode[a]++;
      drawnPerNode[b]++;
    }
    edges.push({
      id: `${ranked[a].key}:${ranked[b].key}`,
      kind: "consensus",
      source: ranked[a].login,
      target: ranked[b].login,
      sharedRepos: repos.sort(compare).map(nameOf),
      strength,
      width: round2(0.5 + 1.25 * strength),
      opacity: round2(0.12 + 0.28 * strength),
      backbone,
    });
  }

  let luminaries = 0;
  const nodes = ranked.map((person, i): ConstellationNode => {
    const { orbit, radius, angle, score } = bodies[i];
    const luminary = person.insight.kept > 0 && luminaries < LUMINARY_LIMIT;
    if (luminary) luminaries++;
    const priority = (repo: string) => (kept.has(repo) ? 2 : mine.has(repo) ? 1 : 0);
    return {
      login: person.login,
      avatarUrl: avatarUrlFor(person.login),
      x: round2(cx + Math.cos(angle) * orbit),
      y: round2(cy + Math.sin(angle) * orbit),
      radius: round2(radius),
      signalScore: score,
      keptCount: person.insight.kept,
      consensusCount: person.insight.consensus,
      totalStars: person.insight.signals,
      topRepos: [...person.starred]
        .sort(
          (a, b) =>
            priority(b) - priority(a) ||
            (followers.get(b) ?? 0) - (followers.get(a) ?? 0) ||
            (repoIndex.get(b)?.stars ?? 0) - (repoIndex.get(a)?.stars ?? 0) ||
            compare(a, b),
        )
        .slice(0, TOP_REPO_LIMIT)
        .map(nameOf),
      luminary,
    };
  });

  return {
    width: CONSTELLATION_WIDTH,
    height: CONSTELLATION_HEIGHT,
    center: { login: me, x: cx, y: cy },
    nodes,
    edges,
    totalPeople: people.size,
  };
}

/* ----------------------------------------------------------------------- Timeline */

export const TIMELINE_MONTHS = 6;
export const TIMELINE_SERIES_LIMIT = 5;

export interface TasteSegment {
  /** Topic or language name; null collects everything outside the tracked series. */
  label: string | null;
  /** Position in the tracked series (stable across months, for colour), or -1 for the rest. */
  seriesIndex: number;
  count: number;
  /** Share of the month's repositories; the segments of a non-empty month add up to 1. */
  share: number;
}

export interface TasteMonth {
  /** `YYYY-MM`, in UTC. */
  month: string;
  /** Repositories that entered the user's library or stars this month. */
  total: number;
  topics: TasteSegment[];
  languages: TasteSegment[];
}

export interface TasteShift {
  from: string;
  to: string;
}

export interface TasteTimelineData {
  /** Oldest first, always `TIMELINE_MONTHS` long, including months without activity. */
  months: TasteMonth[];
  topicSeries: string[];
  languageSeries: string[];
  /** Change between the first and last month with a clear leader; null when there is none. */
  topicShift: TasteShift | null;
  languageShift: TasteShift | null;
  total: number;
  isEmpty: boolean;
}

export interface TasteTimelineInput {
  decisions: Record<string, Decision>;
  repos: Record<string, Repo>;
  events: readonly StarEvent[];
  me?: string;
  /** Drops awesome-lists and similar collections, as the taste fingerprint does. Default true. */
  excludeCuratedLists?: boolean;
  /** The month the window ends in. Defaults to the current time. */
  now?: Date;
}

/** Canonical topics of one repository, using the same clean-up as the taste fingerprint. */
function canonicalTopics(name: string, repo: Repo, excludeCuratedLists: boolean): string[] {
  const topics = new Set<string>();
  // The fingerprint returns at most 12 topics per call; GitHub allows 20 per repository.
  for (let i = 0; i < repo.topics.length; i += 12) {
    const part = { ...repo, topics: repo.topics.slice(i, i + 12) };
    for (const topic of computeTasteFingerprint([name], { [name]: part }, { excludeCuratedLists }).topics) {
      topics.add(topic.label);
    }
  }
  return [...topics];
}

function countLabels(labels: Iterable<string | null>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const label of labels) {
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return counts;
}

const byCount = (counts: Map<string, number>) =>
  [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || compare(a, b));

function toSegments(labels: (string | null)[], series: string[]): TasteSegment[] {
  const counts = countLabels(labels);
  const segments = series.flatMap((label, seriesIndex): TasteSegment[] => {
    const count = counts.get(label) ?? 0;
    return count > 0 ? [{ label, seriesIndex, count, share: count / labels.length }] : [];
  });
  const rest = labels.length - segments.reduce((sum, s) => sum + s.count, 0);
  if (rest > 0) segments.push({ label: null, seriesIndex: -1, count: rest, share: rest / labels.length });
  return segments;
}

/** A single repository is not a trend, so a leader needs at least this many. */
const MIN_LEADER_COUNT = 2;

function findShift(months: TasteSegment[][]): TasteShift | null {
  const leaders = months.flatMap((segments) => {
    const named = segments.filter((s) => s.label !== null && s.count >= MIN_LEADER_COUNT);
    if (named.length === 0) return [];
    return [named.reduce((best, s) => (s.count > best.count ? s : best)).label as string];
  });
  const from = leaders[0];
  const to = leaders[leaders.length - 1];
  return from !== undefined && from !== to ? { from, to } : null;
}

/**
 * Monthly make-up of what the user starred or kept. A repository counts once, in the month it
 * first caught the user's attention, under one language and one topic: the most common of its
 * topics within the window. That way every bar divides whole repositories.
 */
export function buildTasteTimeline(input: TasteTimelineInput): TasteTimelineData {
  const { decisions, events, excludeCuratedLists = true, now = new Date() } = input;
  const meKey = lower(input.me ?? "");

  const firstSeen = new Map<string, number>();
  const see = (name: string, iso: string) => {
    const key = lower(name);
    const at = Date.parse(iso);
    if (!key || !Number.isFinite(at)) return;
    const known = firstSeen.get(key);
    if (known === undefined || at < known) firstSeen.set(key, at);
  };
  for (const decision of Object.values(decisions)) {
    if (decision.decision === "keep") see(decision.repo, decision.decidedAt);
  }
  if (meKey) {
    for (const event of events) {
      if (lower(event.login) === meKey) see(event.repo, event.starredAt);
    }
  }

  const monthKeys = Array.from({ length: TIMELINE_MONTHS }, (_, i) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (TIMELINE_MONTHS - 1 - i), 1))
      .toISOString()
      .slice(0, 7),
  );

  const repoIndex = indexRepos(input.repos);
  const entries: { month: string; language: string | null; topics: string[] }[] = [];
  for (const [key, at] of firstSeen) {
    const month = new Date(at).toISOString().slice(0, 7);
    if (!monthKeys.includes(month)) continue;
    const repo = repoIndex.get(key);
    if (excludeCuratedLists && isCuratedListRepo(key, repo)) continue;
    entries.push({
      month,
      language: repo?.language || null,
      topics: repo ? canonicalTopics(key, repo, excludeCuratedLists) : [],
    });
  }

  const topicRank = new Map(
    byCount(countLabels(entries.flatMap((e) => e.topics))).map((label, i) => [label, i]),
  );
  const labelled = entries.map((entry) => ({
    ...entry,
    topic: entry.topics.reduce<string | null>(
      (best, t) => (best === null || topicRank.get(t)! < topicRank.get(best)! ? t : best),
      null,
    ),
  }));
  const topicSeries = byCount(countLabels(labelled.map((e) => e.topic))).slice(0, TIMELINE_SERIES_LIMIT);
  const languageSeries = byCount(countLabels(labelled.map((e) => e.language))).slice(
    0,
    TIMELINE_SERIES_LIMIT,
  );

  const months = monthKeys.map((month): TasteMonth => {
    const own = labelled.filter((e) => e.month === month);
    return {
      month,
      total: own.length,
      topics: toSegments(own.map((e) => e.topic), topicSeries),
      languages: toSegments(own.map((e) => e.language), languageSeries),
    };
  });

  return {
    months,
    topicSeries,
    languageSeries,
    topicShift: findShift(months.map((m) => m.topics)),
    languageShift: findShift(months.map((m) => m.languages)),
    total: labelled.length,
    isEmpty: labelled.length === 0,
  };
}
