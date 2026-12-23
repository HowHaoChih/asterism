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
 * - Pairing walks an inverted index held in flat typed arrays, one repository at a
 *   time, so memory stays linear in the library however many pairs a popular topic
 *   opens. Tokens carried by more than a quarter of the library are treated as
 *   noise and never open a pair.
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
/**
 * Up to this many members, a cluster must also hold together on average over all its
 * pairs. A larger one is held together by its edges, which all pass the threshold.
 */
const FULL_PAIRWISE_LIMIT = 32;

/** The nudge two projects of the same language get; far below the cluster threshold. */
const LANGUAGE_BONUS = 0.04;

/**
 * Field weights in fifths (a topic counts 3, a description word 1). Whole numbers
 * keep every dot product exact, so a score never depends on the summation order.
 */
const TOPIC_WEIGHT = 15;
const TOPIC_PART_WEIGHT = 8;
const TAG_WEIGHT = 11;
const TAG_PART_WEIGHT = 6;
const NAME_WEIGHT = 8;
const DESCRIPTION_WEIGHT = 5;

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
  /** Euclidean length of the token weights. */
  norm: number;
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

  const features: RepoFeatures = { tokens, topicTokens, language, norm: normOf(tokens) };
  featureCache.set(repo as unknown as object, features);
  return features;
}

function normOf(tokens: ReadonlyMap<string, number>): number {
  let sum = 0;
  for (const weight of tokens.values()) sum += weight * weight;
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

/** Weighted cosine from its parts, with the language as a weak extra nudge. */
function cosineScore(dot: number, normA: number, normB: number, sameLanguage: boolean): number {
  const cosine = normA > 0 && normB > 0 ? dot / (normA * normB) : 0;
  return clamp(sameLanguage ? cosine + LANGUAGE_BONUS : cosine, 0, 1);
}

/** The similarity of two token bags, without naming what they share. */
function similarityOf(a: RepoFeatures, b: RepoFeatures): number {
  const [small, large] =
    a.tokens.size <= b.tokens.size ? [a.tokens, b.tokens] : [b.tokens, a.tokens];
  let dot = 0;
  for (const [token, weight] of small) {
    const other = large.get(token);
    if (other !== undefined) dot += weight * other;
  }
  return cosineScore(dot, a.norm, b.norm, a.language !== "" && a.language === b.language);
}

/** The tokens two bags share, heaviest first. */
function sharedTokensOf(a: RepoFeatures, b: RepoFeatures): string[] {
  const shared: { token: string; weight: number }[] = [];
  for (const [token, weight] of a.tokens) {
    const other = b.tokens.get(token);
    if (other !== undefined) shared.push({ token, weight: weight * other });
  }
  shared.sort((x, y) =>
    y.weight === x.weight ? compareTokens(x.token, y.token) : y.weight - x.weight,
  );
  return shared.map((entry) => entry.token);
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
  const featuresA = extractFeatures(a);
  const featuresB = extractFeatures(b);
  return {
    score: roundTo(similarityOf(featuresA, featuresB), 4),
    sharedConcepts: sharedTokensOf(featuresA, featuresB).slice(0, MAX_PAIR_CONCEPTS),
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

/** Mean similarity over every pair of the given repositories. */
function meanSimilarityOf(features: readonly RepoFeatures[]): number {
  let sum = 0;
  let pairs = 0;
  for (let x = 0; x < features.length; x++) {
    for (let y = x + 1; y < features.length; y++) {
      sum += similarityOf(features[x]!, features[y]!);
      pairs += 1;
    }
  }
  return pairs === 0 ? 0 : sum / pairs;
}

interface TokenIndex {
  /** Repository i owns the entries from offsets[i] up to offsets[i + 1]. */
  offsets: Int32Array;
  tokenIds: Int32Array;
  weights: Int32Array;
  /** 1 when the entry came from a topic. */
  fromTopic: Uint8Array;
  /** How many repositories carry each token. */
  frequency: Int32Array;
}

/** Gives every token a number and lays all token bags out in flat arrays. */
function indexTokens(features: readonly RepoFeatures[]): TokenIndex {
  const offsets = new Int32Array(features.length + 1);
  features.forEach((feature, i) => {
    offsets[i + 1] = offsets[i]! + feature.tokens.size;
  });
  const total = offsets[features.length]!;
  const tokenIds = new Int32Array(total);
  const weights = new Int32Array(total);
  const fromTopic = new Uint8Array(total);
  const frequency = new Int32Array(total);
  const ids = new Map<string, number>();
  let entry = 0;
  for (const feature of features) {
    for (const [token, weight] of feature.tokens) {
      let id = ids.get(token);
      if (id === undefined) {
        id = ids.size;
        ids.set(token, id);
      }
      tokenIds[entry] = id;
      weights[entry] = weight;
      fromTopic[entry] = feature.topicTokens.has(token) ? 1 : 0;
      frequency[id] = frequency[id]! + 1;
      entry += 1;
    }
  }
  return { offsets, tokenIds, weights, fromTopic, frequency: frequency.slice(0, ids.size) };
}

/**
 * The groups of two or more repositories linked by overlap, as ascending indexes.
 *
 * Repositories are taken one at a time. Walking the postings of its tokens adds up
 * the evidence and the dot product against every later repository in reusable
 * arrays, so no pair is ever stored. Generic tokens never open a pair but still
 * count in its score; they are added only when they could lift it over the bar.
 */
function connectedComponents(
  features: readonly RepoFeatures[],
  minSimilarity: number,
): number[][] {
  const count = features.length;
  const { offsets, tokenIds, weights, fromTopic, frequency } = indexTokens(features);

  // Tokens carried by more than a quarter of the library describe no group.
  const genericSlot = new Int32Array(frequency.length).fill(-1);
  let genericCount = 0;
  for (let id = 0; id < frequency.length; id++) {
    const carriers = frequency[id]!;
    if (carriers / count > GENERIC_TOKEN_RATIO && carriers >= GENERIC_MIN_REPOS) {
      genericSlot[id] = genericCount;
      genericCount += 1;
    }
  }

  // Postings: for every token, the repositories carrying it in ascending order.
  const postingStart = new Int32Array(frequency.length + 1);
  for (let id = 0; id < frequency.length; id++) {
    postingStart[id + 1] = postingStart[id]! + frequency[id]!;
  }
  const cursor = postingStart.slice(0, frequency.length);
  const postingRepo = new Int32Array(tokenIds.length);
  const postingWeight = new Int32Array(tokenIds.length);
  const postingTopic = new Uint8Array(tokenIds.length);
  // One row of generic token weights per repository, and the length of that row.
  const genericWeights = new Uint8Array(count * genericCount);
  const genericNorm = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let genericSquares = 0;
    for (let entry = offsets[i]!; entry < offsets[i + 1]!; entry++) {
      const id = tokenIds[entry]!;
      const weight = weights[entry]!;
      const at = cursor[id]!;
      cursor[id] = at + 1;
      postingRepo[at] = i;
      postingWeight[at] = weight;
      postingTopic[at] = fromTopic[entry]!;
      const slot = genericSlot[id]!;
      if (slot >= 0) {
        genericWeights[i * genericCount + slot] = weight;
        genericSquares += weight * weight;
      }
    }
    genericNorm[i] = Math.sqrt(genericSquares);
  }

  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  const find = (x: number): number => {
    let node = x;
    while (parent[node] !== node) {
      parent[node] = parent[parent[node]!]!;
      node = parent[node]!;
    }
    return node;
  };

  const languageIds = new Map<string, number>([["", 0]]);
  const language = Int32Array.from(features, (feature) => {
    const known = languageIds.get(feature.language);
    if (known !== undefined) return known;
    const id = languageIds.size;
    languageIds.set(feature.language, id);
    return id;
  });
  const norm = Float64Array.from(features, (feature) => feature.norm);

  // Rewound cursors: each repository steps past itself, leaving only later ones.
  cursor.set(postingStart.subarray(0, frequency.length));
  // One shared word is noise (1 point); two words or one shared topic (2) are a signal.
  const evidence = new Int32Array(count);
  const dots = new Int32Array(count);
  const touched = new Int32Array(count);

  for (let i = 0; i < count; i++) {
    let touchedCount = 0;
    for (let entry = offsets[i]!; entry < offsets[i + 1]!; entry++) {
      const id = tokenIds[entry]!;
      if (genericSlot[id]! >= 0) continue;
      const from = cursor[id]! + 1;
      cursor[id] = from;
      const to = postingStart[id + 1]!;
      const weight = weights[entry]!;
      const topic = fromTopic[entry]!;
      for (let at = from; at < to; at++) {
        const j = postingRepo[at]!;
        const seen = evidence[j]!;
        if (seen === 0) {
          touched[touchedCount] = j;
          touchedCount += 1;
        }
        evidence[j] = seen + 1 + (topic & postingTopic[at]!);
        dots[j] = dots[j]! + weight * postingWeight[at]!;
      }
    }

    const normI = norm[i]!;
    const genericNormI = genericNorm[i]!;
    const languageI = language[i]!;
    const row = i * genericCount;
    let rootI = find(i);
    for (let k = 0; k < touchedCount; k++) {
      const j = touched[k]!;
      const points = evidence[j]!;
      let dot = dots[j]!;
      evidence[j] = 0;
      dots[j] = 0;
      if (points < 2) continue;
      const sameLanguage = languageI !== 0 && languageI === language[j];
      const normJ = norm[j]!;
      // Cauchy-Schwarz: the generic part can never exceed the product of its lengths.
      const ceiling = dot + genericNormI * genericNorm[j]! + 1e-6;
      if (cosineScore(ceiling, normI, normJ, sameLanguage) < minSimilarity) continue;
      const rootJ = find(j);
      if (rootI === rootJ) continue;
      const other = j * genericCount;
      for (let slot = 0; slot < genericCount; slot++) {
        dot += genericWeights[row + slot]! * genericWeights[other + slot]!;
      }
      if (cosineScore(dot, normI, normJ, sameLanguage) < minSimilarity) continue;
      const root = Math.min(rootI, rootJ);
      parent[Math.max(rootI, rootJ)] = root;
      rootI = root;
    }
  }

  const components = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const root = find(i);
    const list = components.get(root);
    if (list) list.push(i);
    else components.set(root, [i]);
  }
  return [...components.values()].filter((members) => members.length >= 2);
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
    .filter((state): state is RepoState => state !== null)
    // Name order, so equal ids are numbered the same whatever order the library is in.
    .sort((a, b) => compareTokens(a.key, b.key));
  if (states.length < 2) return [];

  const components = connectedComponents(states.map((state) => state.features), minSimilarity);

  const clusters: OverlapCluster[] = [];
  const usedIds = new Set<string>();

  for (const members of components) {
    // A chain of weak links must not pass as a group.
    if (members.length <= FULL_PAIRWISE_LIMIT) {
      const average = meanSimilarityOf(members.map((index) => states[index]!.features));
      if (average < minSimilarity) continue;
    }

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
    const averageSimilarity = meanSimilarityOf(kept.map((draft) => draft.state.features));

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
