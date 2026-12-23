/**
 * Curator trust signals: how original, broad and active each followed curator is, and which
 * curators mostly repeat each other.
 *
 * Pure, local and deterministic. An inverted index from repository to curators finds the pairs
 * that share something, so curators without common stars are never compared. Unusable dates,
 * star counts and names are dropped instead of throwing; scores stay within 0..100 and overlaps
 * within 0..1. User text only ever becomes a Map or Set key, never an object key.
 */

export type CuratorCadence = "active" | "steady" | "quiet" | "dormant";

export type CuratorSignalArchetype =
  | "pioneer"
  | "specialist"
  | "broadcaster"
  | "quiet"
  | "echo_heavy";

export type CuratorSignalLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/**
 * One star event.
 *
 * Logins and repository names are matched case-insensitively and the first
 * legal spelling is the one shown. The same curator starring the same
 * repository again counts once; the earliest usable moment of the two is the
 * one kept for the comparison of who found a project first.
 */
export interface CuratorStarEventInput {
  curatorLogin: string;
  /** owner/repo */
  repoFullName: string;
  starredAt?: string | null;
  repoStars?: number | null;
  language?: string | null;
  topics?: readonly string[];
}

export interface CuratorOverlapPeer {
  peerLogin: string;
  sharedRepos: number;
  /** 0..1 */
  jaccard: number;
  /** At most five, in ascending name order. */
  sampleSharedRepos: string[];
}

export interface CuratorSignalProfile {
  login: string;
  totalStars: number;
  /** Projects only this curator starred, or that this curator starred first. */
  uniqueDiscoveries: number;
  /** Discoveries whose repository had no more than earlyStarThreshold stars. */
  earlyGemHits: number;
  /** 0..100 */
  originalityScore: number;
  /** 0..100, normalized Shannon entropy over the curator's topics. */
  topicBreadthScore: number;
  cadence: CuratorCadence;
  archetype: CuratorSignalArchetype;
  archetypeLabel: string;
  topLanguages: string[];
  topTopics: string[];
  overlapPeers: CuratorOverlapPeer[];
  /** The newest usable star moment of this curator; null without one. */
  lastStarredAt: string | null;
}

export interface EchoChamberPair {
  curatorA: string;
  curatorB: string;
  sharedRepos: number;
  /** 0..1 */
  jaccard: number;
  sampleSharedRepos: string[];
}

export interface ObservatorySignalNetworkReport {
  locale: CuratorSignalLocale;
  evaluatedAt: string;
  curatorCount: number;
  uniqueRepoCount: number;
  /** 0..100 */
  networkDiversityScore: number;
  /** By originalityScore descending, then login ascending. */
  profiles: CuratorSignalProfile[];
  /** Only pairs at or above the echo threshold that share enough repositories. */
  echoChamberPairs: EchoChamberPair[];
  /** Curators whose cadence is quiet or dormant. */
  quietCurators: string[];
  /** One line, in the report locale. */
  summaryText: string;
}

export interface CuratorTrustSignalsOptions {
  /** zh-TW / zh-CN / en / ja / ko; anything else falls back to en. */
  locale?: string;
  /** The reference time; an unusable value falls back to the current time. */
  now?: Date | string;
  /** Repositories at or below this star count count as early gems. Defaults to 1500. */
  earlyStarThreshold?: number;
  /** Jaccard at or above which a pair is an echo chamber. Defaults to 0.45. */
  echoThreshold?: number;
  /** Jaccard at or above which a peer is listed. Defaults to 0.25. */
  peerOverlapThreshold?: number;
  /** Shared repositories a pair needs before it may be an echo chamber. Defaults to 3. */
  minSharedForEcho?: number;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

const MS_PER_DAY = 86_400_000;

/** GitHub opened in 2008; an earlier star date is corrupt, not merely old. */
const EARLIEST_STAR_MS = Date.UTC(2008, 0, 1);

/** Dates this far ahead of "now" are corrupt rather than clock skew. */
const MAX_CLOCK_SKEW_MS = MS_PER_DAY;

const ACTIVE_MAX_DAYS = 14;
const STEADY_MAX_DAYS = 45;
const QUIET_MAX_DAYS = 120;

const DEFAULT_EARLY_STAR_THRESHOLD = 1500;
const DEFAULT_ECHO_THRESHOLD = 0.45;
const DEFAULT_PEER_OVERLAP_THRESHOLD = 0.25;
const DEFAULT_MIN_SHARED_FOR_ECHO = 3;

/** Shared repositories shown per peer or pair. */
const MAX_SAMPLE_SHARED_REPOS = 5;

/** Most languages shown per curator. */
const MAX_TOP_LANGUAGES = 3;

/** Most topics shown per curator. */
const MAX_TOP_TOPICS = 5;

/** Weights of the originality score. */
const WEIGHT_DISCOVERY = 0.45;
const WEIGHT_EARLY_GEM = 0.3;
const WEIGHT_ANTI_ECHO = 0.25;

/** A curator with few stars cannot claim a perfect originality score. */
const CONFIDENCE_BASE = 0.6;
const CONFIDENCE_FULL_STARS = 10;

/** A pioneer needs this many stars before the label means anything. */
const PIONEER_MIN_STARS = 3;
const PIONEER_MIN_DISCOVERY_RATE = 0.5;
const PIONEER_MIN_EARLY_RATE = 0.4;

/** A curator is a broadcaster when its topics are this spread out. */
const BROADCASTER_MIN_BREADTH = 60;

/** Weights of the network diversity score. */
const WEIGHT_NETWORK_DISCOVERY = 0.45;
const WEIGHT_NETWORK_ECHO = 0.3;
const WEIGHT_NETWORK_ACTIVE = 0.25;

const SUPPORTED_LOCALES: readonly CuratorSignalLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

const ARCHETYPE_LABELS: Record<CuratorSignalLocale, Record<CuratorSignalArchetype, string>> = {
  "zh-TW": {
    pioneer: "先驅挖掘者",
    specialist: "深度專家",
    broadcaster: "廣域探索者",
    quiet: "訊號沉寂",
    echo_heavy: "同溫層重複",
  },
  "zh-CN": {
    pioneer: "先行挖掘者",
    specialist: "垂直专家",
    broadcaster: "泛领域探索者",
    quiet: "信号沉寂",
    echo_heavy: "回音室倾向",
  },
  en: {
    pioneer: "Trailblazer",
    specialist: "Niche Expert",
    broadcaster: "Broad Explorer",
    quiet: "Silent Signal",
    echo_heavy: "Echo Chamber",
  },
  ja: {
    pioneer: "先駆発掘者",
    specialist: "領域専門家",
    broadcaster: "広域探索者",
    quiet: "静かなシグナル",
    echo_heavy: "エコーチェンバー",
  },
  ko: {
    pioneer: "선도 탐구자",
    specialist: "전문 분야 전문가",
    broadcaster: "광범위 탐색자",
    quiet: "조용한 신호",
    echo_heavy: "에코 챔버",
  },
};

interface SummaryFacts {
  curatorCount: number;
  uniqueRepoCount: number;
  networkDiversityScore: number;
  echoPairCount: number;
  quietCuratorCount: number;
}

function summaryTextOf(locale: CuratorSignalLocale, facts: SummaryFacts): string {
  switch (locale) {
    case "zh-TW":
      return (
        "追蹤網共 " +
        facts.curatorCount +
        " 位策展人、" +
        facts.uniqueRepoCount +
        " 個專案，多元健康度 " +
        facts.networkDiversityScore +
        " 分；偵測到 " +
        facts.echoPairCount +
        " 組同溫層高重疊，" +
        facts.quietCuratorCount +
        " 位策展人訊號沉寂。"
      );
    case "zh-CN":
      return (
        "追踪网络共 " +
        facts.curatorCount +
        " 位策展人、" +
        facts.uniqueRepoCount +
        " 个项目，多元健康度 " +
        facts.networkDiversityScore +
        " 分；检测到 " +
        facts.echoPairCount +
        " 组同温层高重叠，" +
        facts.quietCuratorCount +
        " 位策展人信号沉寂。"
      );
    case "en":
      return (
        facts.curatorCount +
        " curators across " +
        facts.uniqueRepoCount +
        " repos, network diversity " +
        facts.networkDiversityScore +
        "; " +
        facts.echoPairCount +
        " echo-chamber pairs detected, " +
        facts.quietCuratorCount +
        " curators have gone silent."
      );
    case "ja":
      return (
        facts.curatorCount +
        " 人のキュレーターが " +
        facts.uniqueRepoCount +
        " リポジトリを追跡中、ネットワーク多様性スコアは " +
        facts.networkDiversityScore +
        "。エコーチェンバー " +
        facts.echoPairCount +
        " 組、信号が静かなキュレーター " +
        facts.quietCuratorCount +
        " 人。"
      );
    case "ko":
      return (
        "큐레이터 " +
        facts.curatorCount +
        "명이 " +
        facts.uniqueRepoCount +
        "개 저장소를 추적 중이며 네트워크 다양성 점수는 " +
        facts.networkDiversityScore +
        "점입니다. 에코 챔버 " +
        facts.echoPairCount +
        "쌍, 신호가 잠든 큐레이터 " +
        facts.quietCuratorCount +
        "명을 감지했습니다."
      );
  }
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Code-unit order, so the tie-break never depends on the machine locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function clampScore(value: number): number {
  return Math.round(clamp(value, 0, 100));
}

/** True when the text holds a space, a control character or a DEL. */
function hasUnsafeCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code <= 32 || code === 127) return true;
  }
  return false;
}

/** The login key: trimmed, lowercased, and never empty. */
function normalizeLogin(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  // A login never holds whitespace; anything else is not a login at all.
  if (hasUnsafeCharacter(trimmed)) return "";
  return trimmed.toLowerCase();
}

/**
 * The repository key and its display spelling.
 *
 * A usable name is exactly owner/repo, with both parts non-empty, free of
 * whitespace, and neither part being a relative path segment.
 */
function parseRepoFullName(value: unknown): { key: string; display: string } | null {
  if (typeof value !== "string") return null;
  const display = value.trim();
  if (!display) return null;
  const parts = display.split("/");
  if (parts.length !== 2) return null;
  const owner = parts[0]!;
  const name = parts[1]!;
  if (!owner || !name) return null;
  if (owner === "." || owner === ".." || name === "." || name === "..") return null;
  // Neither part may hold whitespace or a control character.
  if (hasUnsafeCharacter(display)) return null;
  return { key: display.toLowerCase(), display };
}

/** A usable star count: a finite, non-negative number. */
function readStars(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/**
 * The moment a star happened.
 *
 * Anything that is not a parseable date, is older than GitHub, or sits more than
 * a day ahead of "now" is corrupt and falls back to no date at all.
 */
function parseStarMs(value: unknown, nowMs: number): number | null {
  let ms: number | null = null;
  if (value instanceof Date) {
    const time = value.getTime();
    ms = Number.isFinite(time) ? time : null;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const time = Date.parse(trimmed);
      ms = Number.isFinite(time) ? time : null;
    }
  }
  if (ms === null) return null;
  if (ms < EARLIEST_STAR_MS) return null;
  if (ms > nowMs + MAX_CLOCK_SKEW_MS) return null;
  return ms;
}

/** The reference time of the report. */
function resolveNowMs(value: unknown): number {
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isFinite(time)) return time;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      const time = Date.parse(trimmed);
      if (Number.isFinite(time)) return time;
    }
  }
  return Date.now();
}

/** The report locale; an unknown language falls back to English. */
function resolveLocale(value: unknown): CuratorSignalLocale {
  if (typeof value !== "string") return "en";
  const cleaned = value.trim().replace(/_/g, "-").toLowerCase();
  if (!cleaned) return "en";
  for (const locale of SUPPORTED_LOCALES) {
    if (locale.toLowerCase() === cleaned) return locale;
  }
  return "en";
}

/** A whole number option that falls back to the default. */
function optionCount(value: unknown, fallback: number, min: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

/** A ratio option that keeps its decimals and stays inside [0, 1]. */
function optionRatio(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clamp(value, 0, 1);
}

/** Keeps a sorted list of at most limit names, so the sample stays deterministic. */
function insertBounded(list: string[], value: string, limit: number): void {
  if (list.length >= limit && compareText(value, list[list.length - 1]!) >= 0) return;
  let at = 0;
  while (at < list.length && compareText(list[at]!, value) < 0) at += 1;
  list.splice(at, 0, value);
  if (list.length > limit) list.length = limit;
}

/* -------------------------------------------------------------------------- */
/* Index                                                                       */
/* -------------------------------------------------------------------------- */

interface RepoRecord {
  id: number;
  key: string;
  display: string;
  /** The highest star count seen for this repository; null when unknown. */
  maxStars: number | null;
  languageDisplay: string | null;
  /** Topic key to its first legal spelling. */
  topicDisplays: Map<string, string>;
  /** One entry per curator that starred this repository. */
  starEntries: StarEntry[];
}

interface StarEntry {
  curatorId: number;
  /** The earliest valid star date, or null when the curator never had one. */
  ms: number | null;
}

interface CuratorRecord {
  id: number;
  key: string;
  display: string;
  repoIds: number[];
  /** Parallel to repoIds: the earliest valid date of that repository. */
  repoEarliestMs: (number | null)[];
  repoIndex: Map<number, number>;
  lastStarMs: number | null;
  /** Repositories this curator is credited with discovering. */
  discoveryRepoIds: Set<number>;
}

interface Index {
  curators: CuratorRecord[];
  repos: RepoRecord[];
}

function buildIndex(
  events: readonly CuratorStarEventInput[],
  nowMs: number,
): Index {
  const curators: CuratorRecord[] = [];
  const curatorByKey = new Map<string, number>();
  const repos: RepoRecord[] = [];
  const repoByKey = new Map<string, number>();

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== "object") continue;

    const curatorKey = normalizeLogin(event.curatorLogin);
    if (!curatorKey) continue;
    const repoName = parseRepoFullName(event.repoFullName);
    if (!repoName) continue;

    let curatorId = curatorByKey.get(curatorKey);
    if (curatorId === undefined) {
      curatorId = curators.length;
      curatorByKey.set(curatorKey, curatorId);
      curators.push({
        id: curatorId,
        key: curatorKey,
        display: (event.curatorLogin as string).trim(),
        repoIds: [],
        repoEarliestMs: [],
        repoIndex: new Map(),
        lastStarMs: null,
        discoveryRepoIds: new Set(),
      });
    }

    let repoId = repoByKey.get(repoName.key);
    if (repoId === undefined) {
      repoId = repos.length;
      repoByKey.set(repoName.key, repoId);
      repos.push({
        id: repoId,
        key: repoName.key,
        display: repoName.display,
        maxStars: null,
        languageDisplay: null,
        topicDisplays: new Map(),
        starEntries: [],
      });
    }
    const repo = repos[repoId]!;

    const stars = readStars(event.repoStars);
    if (stars !== null) {
      repo.maxStars = repo.maxStars === null ? stars : Math.max(repo.maxStars, stars);
    }

    if (repo.languageDisplay === null && typeof event.language === "string") {
      const language = event.language.trim();
      if (language) repo.languageDisplay = language;
    }

    if (Array.isArray(event.topics)) {
      for (const raw of event.topics) {
        if (typeof raw !== "string") continue;
        const topic = raw.trim();
        if (!topic) continue;
        const key = topic.toLowerCase();
        if (!repo.topicDisplays.has(key)) repo.topicDisplays.set(key, topic);
      }
    }

    const curator = curators[curatorId]!;
    let position = curator.repoIndex.get(repoId);
    if (position === undefined) {
      position = curator.repoIds.length;
      curator.repoIndex.set(repoId, position);
      curator.repoIds.push(repoId);
      curator.repoEarliestMs.push(null);
    }

    const ms = parseStarMs(event.starredAt, nowMs);
    if (ms === null) continue;
    const current = curator.repoEarliestMs[position]!;
    if (current === null || ms < current) curator.repoEarliestMs[position] = ms;
    if (curator.lastStarMs === null || ms > curator.lastStarMs) curator.lastStarMs = ms;
  }

  // The repository side of the index, ordered by login so it never depends on
  // the order the events arrived in.
  const order = [...curators].sort((a, b) => compareText(a.key, b.key));
  for (const curator of order) {
    curator.repoIds.forEach((repoId, position) => {
      const repo = repos[repoId]!;
      repo.starEntries.push({ curatorId: curator.id, ms: curator.repoEarliestMs[position]! });
    });
  }
  for (const repo of repos) {
    repo.starEntries.sort((a, b) => compareText(curators[a.curatorId]!.key, curators[b.curatorId]!.key));
  }

  return { curators, repos };
}

/* -------------------------------------------------------------------------- */
/* Discovery credit                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Credits the repositories a curator found first.
 *
 * A repository only one curator starred is that curator's alone. When several
 * curators starred it, the ones whose earliest star comes first share the
 * credit; curators without a usable date share nothing.
 */
function creditDiscoveries(index: Index): void {
  for (const repo of index.repos) {
    const entries = repo.starEntries;
    if (entries.length === 0) continue;
    if (entries.length === 1) {
      index.curators[entries[0]!.curatorId]!.discoveryRepoIds.add(repo.id);
      continue;
    }
    let earliest: number | null = null;
    for (const entry of entries) {
      if (entry.ms === null) continue;
      if (earliest === null || entry.ms < earliest) earliest = entry.ms;
    }
    if (earliest === null) continue;
    for (const entry of entries) {
      if (entry.ms === earliest) {
        index.curators[entry.curatorId]!.discoveryRepoIds.add(repo.id);
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Overlap                                                                     */
/* -------------------------------------------------------------------------- */

interface PairInfo {
  a: number;
  b: number;
  sharedRepos: number;
  jaccard: number;
  sampleSharedRepos: string[];
}

/**
 * The curator pairs that share repositories.
 *
 * The inverted index walks one repository at a time and adds its contribution
 * to each pair of its starrers, so only pairs that really share a repository
 * are ever touched.
 */
function findPairs(index: Index): PairInfo[] {
  const size = index.curators.length;
  if (size < 2) return [];
  const shared = new Map<number, number>();
  const samples = new Map<number, string[]>();

  for (const repo of index.repos) {
    const entries = repo.starEntries;
    if (entries.length < 2) continue;
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i]!.curatorId;
        const b = entries[j]!.curatorId;
        const key = a < b ? a * size + b : b * size + a;
        shared.set(key, (shared.get(key) ?? 0) + 1);
        let list = samples.get(key);
        if (!list) {
          list = [];
          samples.set(key, list);
        }
        insertBounded(list, repo.display, MAX_SAMPLE_SHARED_REPOS);
      }
    }
  }

  const pairs: PairInfo[] = [];
  for (const [key, count] of shared) {
    const b = key % size;
    const a = Math.floor(key / size);
    const sizeA = index.curators[a]!.repoIds.length;
    const sizeB = index.curators[b]!.repoIds.length;
    const union = sizeA + sizeB - count;
    const jaccard = union > 0 ? clamp(count / union, 0, 1) : 0;
    pairs.push({ a, b, sharedRepos: count, jaccard, sampleSharedRepos: samples.get(key) ?? [] });
  }

  return pairs.sort((x, y) => {
    const keyX = index.curators[x.a]!.key;
    const keyY = index.curators[y.a]!.key;
    return compareText(keyX, keyY) || compareText(index.curators[x.b]!.key, index.curators[y.b]!.key);
  });
}

/* -------------------------------------------------------------------------- */
/* Scores                                                                      */
/* -------------------------------------------------------------------------- */

/** Shannon entropy over the curator's topics, divided by its maximum. */
function topicBreadthOf(topics: ReadonlyMap<string, { display: string; count: number }>): number {
  const kinds = topics.size;
  if (kinds < 2) return 0;
  let total = 0;
  for (const entry of topics.values()) total += entry.count;
  if (total <= 0) return 0;
  let entropy = 0;
  for (const entry of topics.values()) {
    const share = entry.count / total;
    if (share > 0) entropy -= share * Math.log(share);
  }
  const maximum = Math.log(kinds);
  if (!(maximum > 0)) return 0;
  return clampScore((entropy / maximum) * 100);
}

/** The activity of a curator, relative to the reference time. */
function cadenceOf(lastStarMs: number | null, nowMs: number): CuratorCadence {
  if (lastStarMs === null) return "dormant";
  const days = Math.floor((nowMs - lastStarMs) / MS_PER_DAY);
  if (days <= ACTIVE_MAX_DAYS) return "active";
  if (days <= STEADY_MAX_DAYS) return "steady";
  if (days <= QUIET_MAX_DAYS) return "quiet";
  return "dormant";
}

/**
 * The character of a curator's signal.
 *
 * A silent curator is quiet first, an echo chamber comes next, and only a
 * curator with a real track record can be a pioneer.
 */
function archetypeOf(input: {
  cadence: CuratorCadence;
  discoveryRate: number;
  earlyRate: number;
  breadth: number;
  totalStars: number;
  maxPeerJaccard: number;
  echoThreshold: number;
}): CuratorSignalArchetype {
  if (input.cadence === "quiet" || input.cadence === "dormant") return "quiet";
  if (input.maxPeerJaccard >= input.echoThreshold) return "echo_heavy";
  if (
    input.totalStars >= PIONEER_MIN_STARS &&
    input.discoveryRate >= PIONEER_MIN_DISCOVERY_RATE &&
    input.earlyRate >= PIONEER_MIN_EARLY_RATE
  ) {
    return "pioneer";
  }
  if (input.breadth >= BROADCASTER_MIN_BREADTH) return "broadcaster";
  return "specialist";
}

/** The originality score of one curator. */
function originalityOf(input: {
  totalStars: number;
  discoveryRate: number;
  earlyRate: number;
  maxPeerJaccard: number;
}): number {
  const weighted =
    WEIGHT_DISCOVERY * input.discoveryRate +
    WEIGHT_EARLY_GEM * input.earlyRate +
    WEIGHT_ANTI_ECHO * (1 - clamp(input.maxPeerJaccard, 0, 1));
  const confidence =
    CONFIDENCE_BASE +
    (1 - CONFIDENCE_BASE) * Math.min(1, input.totalStars / CONFIDENCE_FULL_STARS);
  return clampScore(weighted * confidence * 100);
}

/* -------------------------------------------------------------------------- */
/* Report                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Measures the tracked curators: how original their finds are, how broad their
 * topics are, how often they repeat each other, and how healthy the whole
 * network is.
 */
export function analyzeCuratorTrustSignals(
  events: readonly CuratorStarEventInput[],
  options: CuratorTrustSignalsOptions = {},
): ObservatorySignalNetworkReport {
  const locale = resolveLocale(options?.locale);
  const nowMs = resolveNowMs(options?.now);
  const earlyStarThreshold = optionCount(
    options?.earlyStarThreshold,
    DEFAULT_EARLY_STAR_THRESHOLD,
    0,
  );
  const echoThreshold = optionRatio(options?.echoThreshold, DEFAULT_ECHO_THRESHOLD);
  const peerOverlapThreshold = optionRatio(
    options?.peerOverlapThreshold,
    DEFAULT_PEER_OVERLAP_THRESHOLD,
  );
  const minSharedForEcho = optionCount(
    options?.minSharedForEcho,
    DEFAULT_MIN_SHARED_FOR_ECHO,
    0,
  );

  const index = buildIndex(events, nowMs);
  creditDiscoveries(index);
  const pairs = findPairs(index);

  // The heaviest overlap every curator carries.
  const maxPeerJaccard = new Array<number>(index.curators.length).fill(0);
  for (const pair of pairs) {
    if (pair.jaccard > maxPeerJaccard[pair.a]!) maxPeerJaccard[pair.a] = pair.jaccard;
    if (pair.jaccard > maxPeerJaccard[pair.b]!) maxPeerJaccard[pair.b] = pair.jaccard;
  }

  // The peers of every curator, heaviest overlap first.
  const peersByCurator: CuratorOverlapPeer[][] = index.curators.map(() => []);
  for (const pair of pairs) {
    if (pair.jaccard < peerOverlapThreshold) continue;
    const loginA = index.curators[pair.a]!.display;
    const loginB = index.curators[pair.b]!.display;
    peersByCurator[pair.a]!.push({
      peerLogin: loginB,
      sharedRepos: pair.sharedRepos,
      jaccard: pair.jaccard,
      sampleSharedRepos: [...pair.sampleSharedRepos],
    });
    peersByCurator[pair.b]!.push({
      peerLogin: loginA,
      sharedRepos: pair.sharedRepos,
      jaccard: pair.jaccard,
      sampleSharedRepos: [...pair.sampleSharedRepos],
    });
  }
  for (const peers of peersByCurator) {
    peers.sort(
      (x, y) =>
        y.jaccard - x.jaccard ||
        y.sharedRepos - x.sharedRepos ||
        compareText(x.peerLogin.toLowerCase(), y.peerLogin.toLowerCase()),
    );
  }

  const profiles: CuratorSignalProfile[] = index.curators.map((curator) => {
    const totalStars = curator.repoIds.length;

    // Language and topic histograms, counted over distinct repositories.
    const languageCounts = new Map<string, { display: string; count: number }>();
    const topicCounts = new Map<string, { display: string; count: number }>();
    for (const repoId of curator.repoIds) {
      const repo = index.repos[repoId]!;
      if (repo.languageDisplay !== null) {
        const key = repo.languageDisplay.toLowerCase();
        const entry = languageCounts.get(key);
        if (entry) entry.count += 1;
        else languageCounts.set(key, { display: repo.languageDisplay, count: 1 });
      }
      for (const [key, display] of repo.topicDisplays) {
        const entry = topicCounts.get(key);
        if (entry) entry.count += 1;
        else topicCounts.set(key, { display, count: 1 });
      }
    }
    const uniqueDiscoveries = curator.discoveryRepoIds.size;
    let earlyGemHits = 0;
    for (const repoId of curator.discoveryRepoIds) {
      const stars = index.repos[repoId]!.maxStars;
      if (stars !== null && stars <= earlyStarThreshold) earlyGemHits += 1;
    }

    const discoveryRate = totalStars > 0 ? uniqueDiscoveries / totalStars : 0;
    const earlyRate = uniqueDiscoveries > 0 ? earlyGemHits / uniqueDiscoveries : 0;
    const breadth = topicBreadthOf(topicCounts);
    const echo = maxPeerJaccard[curator.id]!;
    const cadence = cadenceOf(curator.lastStarMs, nowMs);
    const archetype = archetypeOf({
      cadence,
      discoveryRate,
      earlyRate,
      breadth,
      totalStars,
      maxPeerJaccard: echo,
      echoThreshold,
    });

    return {
      login: curator.display,
      totalStars,
      uniqueDiscoveries,
      earlyGemHits,
      originalityScore: originalityOf({
        totalStars,
        discoveryRate,
        earlyRate,
        maxPeerJaccard: echo,
      }),
      topicBreadthScore: breadth,
      cadence,
      archetype,
      archetypeLabel: ARCHETYPE_LABELS[locale][archetype],
      topLanguages: topOf(languageCounts, MAX_TOP_LANGUAGES),
      topTopics: topOf(topicCounts, MAX_TOP_TOPICS),
      overlapPeers: peersByCurator[curator.id]!,
      lastStarredAt: curator.lastStarMs === null ? null : new Date(curator.lastStarMs).toISOString(),
    };
  });

  profiles.sort(
    (a, b) =>
      b.originalityScore - a.originalityScore ||
      compareText(a.login.toLowerCase(), b.login.toLowerCase()),
  );

  const echoChamberPairs: EchoChamberPair[] = [];
  const echoCurators = new Set<number>();
  for (const pair of pairs) {
    if (pair.jaccard < echoThreshold) continue;
    if (pair.sharedRepos < minSharedForEcho) continue;
    const first = index.curators[pair.a]!;
    const second = index.curators[pair.b]!;
    const firstLeads = compareText(first.key, second.key) <= 0;
    echoChamberPairs.push({
      curatorA: firstLeads ? first.display : second.display,
      curatorB: firstLeads ? second.display : first.display,
      sharedRepos: pair.sharedRepos,
      jaccard: pair.jaccard,
      sampleSharedRepos: [...pair.sampleSharedRepos],
    });
    echoCurators.add(pair.a);
    echoCurators.add(pair.b);
  }
  echoChamberPairs.sort(
    (x, y) =>
      y.jaccard - x.jaccard ||
      y.sharedRepos - x.sharedRepos ||
      compareText(x.curatorA.toLowerCase(), y.curatorA.toLowerCase()) ||
      compareText(x.curatorB.toLowerCase(), y.curatorB.toLowerCase()),
  );

  const curatorCount = index.curators.length;
  const uniqueRepoCount = index.repos.length;
  // How little of the catalogue is duplicated: every star of every curator
  // against the number of distinct projects the network covers.
  let totalLinks = 0;
  for (const curator of index.curators) totalLinks += curator.repoIds.length;
  const coverageShare = totalLinks > 0 ? uniqueRepoCount / totalLinks : 0;
  const echoShare = curatorCount > 0 ? echoCurators.size / curatorCount : 0;
  const activeCount = profiles.filter(
    (profile) => profile.cadence === "active" || profile.cadence === "steady",
  ).length;
  const activeShare = curatorCount > 0 ? activeCount / curatorCount : 0;
  // An empty network has no diversity to report at all.
  const networkDiversityScore =
    curatorCount === 0
      ? 0
      : clampScore(
          100 *
            (WEIGHT_NETWORK_DISCOVERY * coverageShare +
              WEIGHT_NETWORK_ECHO * (1 - echoShare) +
              WEIGHT_NETWORK_ACTIVE * activeShare),
        );

  const quietCurators = profiles
    .filter((profile) => profile.cadence === "quiet" || profile.cadence === "dormant")
    .map((profile) => profile.login)
    .sort((a, b) => compareText(a.toLowerCase(), b.toLowerCase()));

  const summaryText = summaryTextOf(locale, {
    curatorCount,
    uniqueRepoCount,
    networkDiversityScore,
    echoPairCount: echoChamberPairs.length,
    quietCuratorCount: quietCurators.length,
  });

  return {
    locale,
    evaluatedAt: new Date(nowMs).toISOString(),
    curatorCount,
    uniqueRepoCount,
    networkDiversityScore,
    profiles,
    echoChamberPairs,
    quietCurators,
    summaryText,
  };
}

/** The most used names of a histogram, heaviest first, ties broken by name. */
function topOf(
  counts: ReadonlyMap<string, { display: string; count: number }>,
  limit: number,
): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count || compareText(a[0], b[0]))
    .slice(0, limit)
    .map((entry) => entry[1].display);
}
