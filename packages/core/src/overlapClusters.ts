/**
 * Deterministic detection of functionally overlapping repositories in a starred library.
 *
 * The engine answers one question: "which of my starred projects are actually the
 * same thing, and which one of them should I keep?" It is pure TypeScript: no DOM,
 * no I/O, no model calls, no localized text. Every judgement is a structured label
 * plus the raw values it came from, so the presentation layer can localize.
 *
 * Design notes:
 * - Feature vectors are weighted token bags built from topics (heaviest), personal
 *   tags, the repository name and the description. The language is a weak separate
 *   signal: it nudges the score but never clusters two unrelated projects.
 * - Pairing is pruned with an inverted index, so a library of a few thousand
 *   starred projects never costs an O(N^2) sweep. Tokens carried by more than a
 *   quarter of the library are treated as noise and never open a pair.
 * - Clustering is greedy and order independent: the same input always produces the
 *   same clusters, the same members and the same primary pick.
 */
import type { Repo } from "./types.ts";

/** The repository fields the engine needs; Repo satisfies it structurally. */
export interface OverlapCandidateRepo {
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[];
  stars?: number;
  archived?: boolean;
  pushedAt?: string | null;
  hasPersonalNote?: boolean;
  customTags?: readonly string[];
}

/** Why a repository keeps its place in the library. */
export type OverlapReason =
  | "active"
  | "most_starred"
  | "annotated"
  | "archived_penalty"
  | "stale_penalty";

export interface OverlapClusterMember {
  fullName: string;
  /** 0..100; higher means "keep this one". */
  keepScore: number;
  isRecommendedPrimary: boolean;
  reasons: readonly OverlapReason[];
}

export interface OverlapCluster {
  /** Deterministic slug, unique inside one result set. */
  id: string;
  /** At most four topics or keywords shared by the members. */
  sharedConcepts: string[];
  /** Mean pairwise similarity of the members, 0..1, rounded to three decimals. */
  averageSimilarity: number;
  /** Ordered by keepScore, descending. */
  members: OverlapClusterMember[];
  /** The member to keep; always members[0].fullName. */
  recommendedPrimary: string;
}

export interface DetectOverlapClustersOptions {
  /** Lowest similarity that may hold two projects together; defaults to 0.34. */
  minSimilarity?: number;
  /** Most clusters to return; defaults to 20. */
  maxClusters?: number;
  /** Most members kept per cluster; defaults to 6. */
  maxMembersPerCluster?: number;
  /** The "now" used for staleness; defaults to the current time. */
  referenceDate?: Date | string;
}

const MS_PER_DAY = 86_400_000;

/** A push within this many days counts as active. */
const ACTIVE_MAX_DAYS = 90;
/** A push older than this many days counts as stale. */
const STALE_MAX_DAYS = 365;

const DEFAULT_MIN_SIMILARITY = 0.34;
const DEFAULT_MAX_CLUSTERS = 20;
const DEFAULT_MAX_MEMBERS = 6;

/** Descriptions are truncated before tokenizing; a long README must not slow us down. */
const MAX_DESCRIPTION_CHARS = 2000;
/** Concepts reported for one pair. */
const MAX_PAIR_CONCEPTS = 8;
/** Concepts reported for one cluster. */
const MAX_CLUSTER_CONCEPTS = 4;

/** A token carried by more than this share of the library is noise, not a signal. */
const GENERIC_TOKEN_RATIO = 0.25;
/**
 * The share only counts once the library is big enough for it to mean something.
 * In a library of ten projects every token would look "generic", which would leave
 * a small library without a single cluster.
 */
const GENERIC_MIN_REPOS = 20;
/** Beyond this many members a cluster is scored on its edges instead of all pairs. */
const FULL_PAIRWISE_LIMIT = 32;

/** The nudge two projects of the same language get; far below the cluster threshold. */
const LANGUAGE_BONUS = 0.04;

const TOPIC_WEIGHT = 3;
const TOPIC_PART_WEIGHT = 1.6;
const TAG_WEIGHT = 2.2;
const TAG_PART_WEIGHT = 1.2;
const NAME_WEIGHT = 1.6;
const DESCRIPTION_WEIGHT = 1;

/** Stars are log scaled, so the ceiling is reached far beyond a realistic library. */
const STAR_CEILING = 100_000;
const STAR_POINTS = 25;

const BASE_KEEP_SCORE = 50;
const ACTIVE_POINTS = 30;
const RECENT_POINTS = 12;
const NOTE_POINTS = 15;
const TAG_POINTS = 8;
const ARCHIVED_PENALTY = 45;
const STALE_PENALTY = 30;

/**
 * Words that describe a project instead of naming what it does. Language names
 * live here too: a shared language must never be mistaken for a shared purpose.
 */
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "tool", "tools", "library", "libraries", "awesome",
  "github", "open", "source", "sources", "a", "an", "of", "to", "in", "is", "it",
  "that", "this", "use", "used", "using", "simple", "easy", "fast", "modern",
  "lightweight", "powerful", "build", "building", "built", "make", "making", "made",
  "best", "good", "great", "new", "more", "most", "all", "any", "can", "will",
  "you", "your", "we", "our", "but", "not", "or", "if", "then", "so", "such",
  "than", "too", "very", "just", "also", "into", "out", "up", "down", "over",
  "under", "per", "via", "etc", "repo", "repos", "repository", "repositories",
  "project", "projects", "code", "coding", "dev", "developer", "developers",
  "software", "program", "application", "apps", "package", "packages", "one",
  "two", "get", "got", "has", "have", "was", "were", "are", "be", "been", "being",
  "from", "at", "by", "as", "on", "us", "they", "them", "their", "what", "when",
  "where", "which", "who", "how", "why", "does", "do", "did", "done", "each",
  "other", "another", "some", "few", "many", "much", "own", "same", "only",
  "while", "both", "during", "before", "after", "again", "further", "once",
  "here", "there", "should", "now", "plus", "provide", "provides", "support",
  "supports", "based", "first", "second", "third", "still", "back",
  "javascript", "typescript", "python", "java", "rust", "ruby", "php", "kotlin",
  "swift", "scala", "elixir", "haskell", "dart", "lua", "perl", "matlab", "julia",
  "clojure", "objective", "shell", "bash", "zsh", "powershell", "html", "css",
  "sass", "less", "sql", "nosql",
]);

/** Sorted without the runtime locale, so the tie-break never depends on it. */
function compareTokens(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function isStopWord(token: string): boolean {
  return STOP_WORDS.has(token);
}

/** A token is worth keeping when it is not a stop word and long enough to matter. */
function isUsefulToken(token: string): boolean {
  if (!token || isStopWord(token)) return false;
  if (token.length > 1) return true;
  return /\d/.test(token);
}

/** Lowercase compound of a topic or tag: spaces and dots become dashes. */
function compoundOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const compact = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9+#-]/g, "");
  if (!compact || compact.length < 2) return null;
  if (!/\d/.test(compact) && !/[a-z]/.test(compact)) return null;
  return compact;
}

/** The words inside a compound: "vector-database" gives "vector" and "database". */
function partsOf(compound: string): string[] {
  const out: string[] = [];
  for (const part of compound.split(/[-_+.]+/)) {
    if (!isUsefulToken(part)) continue;
    out.push(part);
  }
  return out;
}

/** Free words of a description. */
function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const match of text.toLowerCase().matchAll(/[a-z0-9][a-z0-9+#]*/g)) {
    const word = match[0];
    if (word.length > 1 || /\d/.test(word)) out.push(word);
  }
  return out;
}

/** The repository name without its owner. */
function shortNameOf(fullName: string): string {
  const trimmed = typeof fullName === "string" ? fullName.trim() : "";
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

interface RepoFeatures {
  /** Token weights; the strongest field wins when a token appears twice. */
  tokens: Map<string, number>;
  /** The tokens that came from a topic, used to open a pair on their own. */
  topicTokens: Set<string>;
  language: string;
}

const featureCache = new WeakMap<object, RepoFeatures>();

function addFeature(tokens: Map<string, number>, token: string, weight: number): void {
  if (!isUsefulToken(token)) return;
  const current = tokens.get(token);
  if (current === undefined || weight > current) tokens.set(token, weight);
}

/** Builds the weighted token bag of one repository. */
function extractFeatures(repo: OverlapCandidateRepo): RepoFeatures {
  const cached = featureCache.get(repo as unknown as object);
  if (cached) return cached;

  const tokens = new Map<string, number>();
  const topicTokens = new Set<string>();

  const topics = Array.isArray(repo?.topics) ? repo.topics : [];
  for (const topic of topics) {
    const compound = compoundOf(topic);
    if (!compound) continue;
    addFeature(tokens, compound, TOPIC_WEIGHT);
    topicTokens.add(compound);
    for (const part of partsOf(compound)) addFeature(tokens, part, TOPIC_PART_WEIGHT);
  }

  const tags = Array.isArray(repo?.customTags) ? repo.customTags : [];
  for (const tag of tags) {
    const compound = compoundOf(tag);
    if (!compound) continue;
    addFeature(tokens, compound, TAG_WEIGHT);
    for (const part of partsOf(compound)) addFeature(tokens, part, TAG_PART_WEIGHT);
  }

  const nameParts = partsOf(shortNameOf(repo?.fullName ?? "").replace(/[-_.]+/g, "-"));
  for (const part of nameParts) addFeature(tokens, part, NAME_WEIGHT);

  const description =
    typeof repo?.description === "string" ? repo.description.slice(0, MAX_DESCRIPTION_CHARS) : "";
  for (const word of wordsOf(description)) addFeature(tokens, word, DESCRIPTION_WEIGHT);

  const language = typeof repo?.language === "string" ? repo.language.trim().toLowerCase() : "";

  const features: RepoFeatures = { tokens, topicTokens, language };
  featureCache.set(repo as unknown as object, features);
  return features;
}

function normOf(features: RepoFeatures): number {
  let sum = 0;
  for (const weight of features.tokens.values()) sum += weight * weight;
  return Math.sqrt(sum);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

interface PairScore {
  score: number;
  sharedConcepts: string[];
}

/** Weighted cosine of two token bags, with the language as a weak extra nudge. */
function scoreFeatures(a: RepoFeatures, b: RepoFeatures): PairScore {
  const [small, large] =
    a.tokens.size <= b.tokens.size ? [a.tokens, b.tokens] : [b.tokens, a.tokens];
  let dot = 0;
  const shared: { token: string; weight: number }[] = [];
  for (const [token, weight] of small) {
    const other = large.get(token);
    if (other === undefined) continue;
    dot += weight * other;
    shared.push({ token, weight: weight * other });
  }
  const normA = normOf(a);
  const normB = normOf(b);
  let score = normA > 0 && normB > 0 ? dot / (normA * normB) : 0;
  if (a.language && a.language === b.language) score += LANGUAGE_BONUS;
  score = clamp(score, 0, 1);
  shared.sort((x, y) =>
    y.weight === x.weight ? compareTokens(x.token, y.token) : y.weight - x.weight,
  );
  return { score, sharedConcepts: shared.map((entry) => entry.token) };
}

/**
 * How much two projects overlap, and which concepts they share.
 *
 * The score is 0..1. Two projects of the same language that share no topic and no
 * vocabulary stay far below the cluster threshold, so the language never invents a
 * cluster on its own.
 */
export function computeRepoOverlapSimilarity(
  a: OverlapCandidateRepo,
  b: OverlapCandidateRepo,
): { score: number; sharedConcepts: string[] } {
  const result = scoreFeatures(extractFeatures(a), extractFeatures(b));
  return {
    score: roundTo(result.score, 4),
    sharedConcepts: result.sharedConcepts.slice(0, MAX_PAIR_CONCEPTS),
  };
}

function safeStars(stars: unknown): number {
  if (typeof stars !== "number" || !Number.isFinite(stars) || stars <= 0) return 0;
  return Math.floor(stars);
}

function parseMs(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function referenceMsOf(options: DetectOverlapClustersOptions): number {
  const parsed = parseMs(options?.referenceDate);
  return parsed === null ? Date.now() : parsed;
}

/** A whole number option; a fractional or broken value falls back to the default. */
function optionNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clamp(Math.floor(value), min, max);
}

/** A ratio option: it keeps its decimals, so a threshold of 0.34 stays 0.34. */
function optionRatio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clamp(value, 0, 1);
}

interface RepoState {
  repo: OverlapCandidateRepo;
  features: RepoFeatures;
  key: string;
  stars: number;
  archived: boolean;
  daysSincePush: number | null;
  stale: boolean;
}

function prepare(repo: OverlapCandidateRepo, nowMs: number): RepoState | null {
  const key = typeof repo?.fullName === "string" ? repo.fullName.trim().toLowerCase() : "";
  if (!key) return null;
  const pushedMs = parseMs(repo.pushedAt);
  let daysSincePush: number | null = null;
  if (pushedMs !== null) {
    daysSincePush = Math.floor((nowMs - pushedMs) / MS_PER_DAY);
    if (daysSincePush < 0) daysSincePush = 0;
  }
  const archived = repo.archived === true;
  const stale = daysSincePush === null ? true : daysSincePush > STALE_MAX_DAYS;
  return {
    repo,
    features: extractFeatures(repo),
    key,
    stars: safeStars(repo.stars),
    archived,
    daysSincePush,
    stale,
  };
}

/** Keeps the first repository of every name, ignoring case. */
function dedupe(repos: readonly OverlapCandidateRepo[]): OverlapCandidateRepo[] {
  const seen = new Set<string>();
  const out: OverlapCandidateRepo[] = [];
  for (const repo of Array.isArray(repos) ? repos : []) {
    if (!repo || typeof repo !== "object") continue;
    const key = typeof repo.fullName === "string" ? repo.fullName.trim().toLowerCase() : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(repo);
  }
  return out;
}

interface MemberDraft {
  state: RepoState;
  score: number;
  reasons: OverlapReason[];
}

function computeKeepScore(state: RepoState): { score: number; reasons: OverlapReason[] } {
  let score = BASE_KEEP_SCORE;
  const reasons: OverlapReason[] = [];

  if (state.daysSincePush !== null && state.daysSincePush <= ACTIVE_MAX_DAYS) {
    score += ACTIVE_POINTS;
    reasons.push("active");
  } else if (state.daysSincePush !== null && state.daysSincePush <= STALE_MAX_DAYS) {
    score += RECENT_POINTS;
  }

  const starRatio = Math.log10(1 + state.stars) / Math.log10(1 + STAR_CEILING);
  score += STAR_POINTS * clamp(starRatio, 0, 1);

  const hasNote = state.repo.hasPersonalNote === true;
  const hasTags = (Array.isArray(state.repo.customTags) ? state.repo.customTags : []).some(
    (tag) => typeof tag === "string" && tag.trim().length > 0,
  );
  if (hasNote || hasTags) {
    reasons.push("annotated");
    if (hasNote) score += NOTE_POINTS;
    if (hasTags) score += TAG_POINTS;
  }

  if (state.archived) {
    score -= ARCHIVED_PENALTY;
    reasons.push("archived_penalty");
  } else if (state.stale) {
    score -= STALE_PENALTY;
    reasons.push("stale_penalty");
  }

  return { score: clamp(Math.round(score), 0, 100), reasons };
}

const REASON_ORDER: readonly OverlapReason[] = [
  "active",
  "most_starred",
  "annotated",
  "archived_penalty",
  "stale_penalty",
];

function orderReasons(reasons: readonly OverlapReason[]): OverlapReason[] {
  const present = new Set(reasons);
  return REASON_ORDER.filter((reason) => present.has(reason));
}

function slugOf(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "cluster";
}

/**
 * Finds the groups of starred projects that are functionally the same thing, and
 * names the one project to keep in each group.
 *
 * The result is deterministic: the same library always yields the same clusters,
 * the same member order and the same primary pick, whatever order the library is
 * handed in.
 */
export function detectOverlapClusters(
  repos: readonly OverlapCandidateRepo[],
  options: DetectOverlapClustersOptions = {},
): OverlapCluster[] {
  const minSimilarity = optionRatio(options?.minSimilarity, DEFAULT_MIN_SIMILARITY);
  const maxClusters = optionNumber(options?.maxClusters, DEFAULT_MAX_CLUSTERS, 1, 1000);
  const maxMembers = optionNumber(options?.maxMembersPerCluster, DEFAULT_MAX_MEMBERS, 2, 100);
  const nowMs = referenceMsOf(options ?? {});

  const unique = dedupe(Array.isArray(repos) ? repos : []);
  if (unique.length < 2) return [];

  const states = unique
    .map((repo) => prepare(repo, nowMs))
    .filter((state): state is RepoState => state !== null);
  if (states.length < 2) return [];

  const count = states.length;

  // Inverted index: token to the repositories carrying it.
  const postings = new Map<string, number[]>();
  for (let i = 0; i < count; i++) {
    for (const token of states[i]!.features.tokens.keys()) {
      const list = postings.get(token);
      if (list) list.push(i);
      else postings.set(token, [i]);
    }
  }

  // Tokens carried by more than a quarter of the library describe no group.
  const generic = new Set<string>();
  for (const [token, list] of postings) {
    if (list.length / count > GENERIC_TOKEN_RATIO && list.length >= GENERIC_MIN_REPOS) {
      generic.add(token);
    }
  }

  // Candidate pairs, gathered from the index instead of an O(N^2) sweep.
  const candidates = new Map<number, { shared: number; topic: boolean }>();
  for (const [token, list] of postings) {
    if (generic.has(token) || list.length < 2) continue;
    for (let x = 0; x < list.length; x++) {
      const i = list[x]!;
      for (let y = x + 1; y < list.length; y++) {
        const j = list[y]!;
        const key = i * count + j;
        let entry = candidates.get(key);
        if (!entry) {
          entry = { shared: 0, topic: false };
          candidates.set(key, entry);
        }
        entry.shared += 1;
        if (
          !entry.topic &&
          states[i]!.features.topicTokens.has(token) &&
          states[j]!.features.topicTokens.has(token)
        ) {
          entry.topic = true;
        }
      }
    }
  }

  const scores = new Map<number, number>();
  const edges = new Map<number, number[]>();
  for (const [key, entry] of candidates) {
    // One shared word is noise; one shared topic is a signal.
    if (entry.shared < 2 && !entry.topic) continue;
    const i = Math.floor(key / count);
    const j = key % count;
    const score = scoreFeatures(states[i]!.features, states[j]!.features).score;
    if (score < minSimilarity) continue;
    scores.set(key, score);
    const list = edges.get(i);
    if (list) list.push(j);
    else edges.set(i, [j]);
  }

  // Connected components of the overlap graph.
  const parent: number[] = [];
  for (let i = 0; i < count; i++) parent.push(i);
  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root]!;
    let walk = x;
    while (parent[walk] !== root) {
      const next = parent[walk]!;
      parent[walk] = root;
      walk = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB);
  };
  for (const key of scores.keys()) {
    union(Math.floor(key / count), key % count);
  }

  const components = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const root = find(i);
    const list = components.get(root);
    if (list) list.push(i);
    else components.set(root, [i]);
  }

  const clusters: OverlapCluster[] = [];
  const usedIds = new Set<string>();

  for (const members of components.values()) {
    if (members.length < 2) continue;

    // Average similarity over the whole component; a chain of weak links must not
    // pass as a group.
    let sum = 0;
    let pairs = 0;
    if (members.length <= FULL_PAIRWISE_LIMIT) {
      for (let x = 0; x < members.length; x++) {
        for (let y = x + 1; y < members.length; y++) {
          const cached = scores.get(members[x]! * count + members[y]!);
          sum +=
            cached ??
            scoreFeatures(states[members[x]!]!.features, states[members[y]!]!.features).score;
          pairs += 1;
        }
      }
    } else {
      for (const member of members) {
        for (const other of edges.get(member) ?? []) {
          if (other > member) {
            const cached = scores.get(member * count + other);
            if (cached !== undefined) {
              sum += cached;
              pairs += 1;
            }
          }
        }
      }
    }
    if (pairs === 0) continue;
    const componentAverage = sum / pairs;
    if (componentAverage < minSimilarity) continue;

    const drafts: MemberDraft[] = members.map((index) => {
      const state = states[index]!;
      const { score, reasons } = computeKeepScore(state);
      return { state, score, reasons };
    });
    drafts.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return compareTokens(a.state.key, b.state.key);
    });

    const kept = drafts.slice(0, maxMembers);
    const maxStars = kept.reduce((max, draft) => Math.max(max, draft.state.stars), 0);

    // Reported similarity: the mean pairwise similarity of the kept members.
    let memberSum = 0;
    let memberPairs = 0;
    for (let x = 0; x < kept.length; x++) {
      for (let y = x + 1; y < kept.length; y++) {
        memberSum += scoreFeatures(kept[x]!.state.features, kept[y]!.state.features).score;
        memberPairs += 1;
      }
    }
    const averageSimilarity = memberPairs === 0 ? componentAverage : memberSum / memberPairs;

    const membersOut: OverlapClusterMember[] = kept.map((draft, index) => {
      const reasons = [...draft.reasons];
      if (maxStars > 0 && draft.state.stars === maxStars) reasons.push("most_starred");
      return {
        fullName: draft.state.repo.fullName,
        keepScore: draft.score,
        isRecommendedPrimary: index === 0,
        reasons: orderReasons(reasons),
      };
    });

    const sharedConcepts = sharedConceptsOf(kept.map((draft) => draft.state.features));
    const base = slugOf(sharedConcepts.join("-")) || slugOf(shortNameOf(membersOut[0]!.fullName));
    let id = base;
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(base + "-" + suffix)) suffix += 1;
      id = base + "-" + suffix;
    }
    usedIds.add(id);

    clusters.push({
      id,
      sharedConcepts,
      averageSimilarity: roundTo(averageSimilarity, 3),
      members: membersOut,
      recommendedPrimary: membersOut[0]!.fullName,
    });
  }

  clusters.sort((a, b) => {
    const rankA = a.members.length * a.averageSimilarity;
    const rankB = b.members.length * b.averageSimilarity;
    if (rankA !== rankB) return rankB - rankA;
    return compareTokens(a.id, b.id);
  });

  return clusters.slice(0, maxClusters);
}

/** The tokens at least two members of a cluster carry, best first. */
function sharedConceptsOf(features: readonly RepoFeatures[]): string[] {
  const counts = new Map<string, { members: number; weight: number }>();
  for (const feature of features) {
    for (const [token, weight] of feature.tokens) {
      const entry = counts.get(token);
      if (entry) {
        entry.members += 1;
        entry.weight += weight;
      } else {
        counts.set(token, { members: 1, weight });
      }
    }
  }
  const shared = [...counts.entries()]
    .filter(([, entry]) => entry.members >= 2)
    .sort((a, b) => {
      if (a[1].members !== b[1].members) return b[1].members - a[1].members;
      if (a[1].weight !== b[1].weight) return b[1].weight - a[1].weight;
      return compareTokens(a[0], b[0]);
    })
    .map(([token]) => token);
  return shared.slice(0, MAX_CLUSTER_CONCEPTS);
}

/** Repo structurally satisfies OverlapCandidateRepo. */
export type RepoOverlapCandidate = Repo & OverlapCandidateRepo;
