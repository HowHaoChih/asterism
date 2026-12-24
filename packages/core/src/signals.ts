import type {
  Affinity,
  ConsensusItem,
  GemItem,
  HealthIssue,
  MemoryBoost,
  Repo,
  StarEvent,
  SuggestedPerson,
  TasteItem,
  TasteMemory,
  TastePreference,
  Tastemaker,
  TrendingItem,
} from "./types.ts";

const EXPLICIT_PERSONAL_NAME_RE = /^(?:dotfiles?|my-.+|.*\.github\.io)$/i;
const EXPLICIT_PERSONAL_TOKEN_RE = /^dotfiles?$/i;

const PERSONAL_FULL_NAME_RE =
  /^(?:dotfiles?|vimrc|zshrc|notes?|blog|homepage|website|portfolio|resume|cv|sandbox|playground|scratch|backup|study|leetcode|\.github)$/i;
const PERSONAL_PREFIX_SUFFIX_RE = /^(?:my-.+|.*\.github\.io)$/i;
const PERSONAL_NARROW_TOKEN_RE = /^(?:dotfiles?|leetcode|vimrc|zshrc)$/i;

const MS_PER_DAY = 86_400_000;

export function daysAgoIso(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() - days * MS_PER_DAY).toISOString();
}

// ---------------------------------------------------------------------------
// Guards for persisted or remote data that does not match its declared type
// ---------------------------------------------------------------------------

/** Own entry of a name-keyed record, so "constructor" or "__proto__" never reads an inherited member. */
function ownEntry<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  return record[key] ?? undefined;
}

function stringsOf(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.every((v) => typeof v === "string")
    ? values
    : values.filter((v): v is string => typeof v === "string");
}

function topicsOf(repo: Repo | null | undefined): string[] {
  return stringsOf(repo?.topics);
}

function isUsableStarCount(stars: number | null | undefined): stars is number {
  return typeof stars === "number" && Number.isFinite(stars) && stars >= 0;
}

/** Star count for scoring; unusable counts (NaN, infinite, negative) count as 0. */
function starsOf(repo: Repo): number {
  return isUsableStarCount(repo.stars) ? repo.stars : 0;
}

const MAX_WEIGHT = 1_000_000;

/** Non-finite weights fall back to 1; the bound keeps weighted sums finite. */
function safeWeight(weight: number | undefined): number {
  return typeof weight === "number" && Number.isFinite(weight)
    ? clamp(weight, -MAX_WEIGHT, MAX_WEIGHT)
    : 1.0;
}

function hasEventKeys(ev: StarEvent | null | undefined): ev is StarEvent {
  return typeof ev?.login === "string" && typeof ev.repo === "string";
}

function isParsableTimestamp(iso: string): boolean {
  return typeof iso === "string" && Number.isFinite(Date.parse(iso));
}

/** The later of two timestamps. An unparsable `next` never wins; "" means no usable date. */
function laterTimestamp(prev: string | undefined, next: string): string {
  if (prev && !(next > prev)) return prev;
  return isParsableTimestamp(next) ? next : (prev ?? "");
}

const CURATED_LIST_TOPICS = new Set([
  "awesome",
  "awesome-list",
  "awesome-lists",
  "curated-list",
  "curated-lists",
  "awesome-resources",
]);

const AWESOME_TOKEN_RE = /^awesome(?:[-_.]|$)|[-_.]awesome$/i;

const CURATED_NAME_RE =
  /^(?:free-programming-books|public-apis|developer-roadmap|build-your-own-x|system-design-primer|coding-interview-university|the-book-of-secret-knowledge|best-websites-a-programmer-should-visit|hellogithub|papers-we-love|awesome-.*)$|(?:^|[-_.])(?:curated-lists?|awesome-lists?)(?:$|[-_.])/i;

const CURATED_DESC_RES = [
  /\b(?:a\s+)?curated\s+list\s+of\b/i,
  /\bcollection\s+of\s+(?:various\s+)?awesome\s+lists\b/i,
  /\bawesome\s+lists?\s+(?:about|for|of)\b/i,
];

/** Every CURATED_DESC_RES pattern needs one of these words, so most descriptions skip them all. */
const CURATED_DESC_PREFILTER_RE = /curated|awesome/i;

export function isCuratedListRepo(repoFullName: string, repo?: Repo | null): boolean {
  const name = (repoFullName.split("/", 2)[1] ?? repoFullName).trim();
  if (name && (AWESOME_TOKEN_RE.test(name) || CURATED_NAME_RE.test(name))) {
    return true;
  }
  if (topicsOf(repo).some((t) => CURATED_LIST_TOPICS.has(t.toLowerCase()))) {
    return true;
  }
  const desc = repo?.description ?? "";
  if (desc && CURATED_DESC_PREFILTER_RE.test(desc) && CURATED_DESC_RES.some((rx) => rx.test(desc))) {
    return true;
  }
  return false;
}

const STALE_DEMOTION_DAYS = 540;
const STALE_DEMOTION_FACTOR = 0.55;

function computeStalePenalty(repo: Repo | null | undefined, now: Date): number {
  if (!repo?.pushedAt) return 1.0;
  const pushedMs = Date.parse(repo.pushedAt);
  if (!Number.isFinite(pushedMs)) return 1.0;
  const daysSincePush = (now.getTime() - pushedMs) / MS_PER_DAY;
  return daysSincePush > STALE_DEMOTION_DAYS ? STALE_DEMOTION_FACTOR : 1.0;
}

const IMPRACTICAL_TOPICS = new Set([
  "keystroke-inference",
  "accelerometer",
  "gyroscope",
  "side-channel",
  "side-channel-attack",
  "weight-space-learning",
  "weight-space-programming",
  "honeypot",
  "honeypots",
  "bcm2712",
  "bootrom",
  "firmware-exploit",
  "exploit",
  "exploits",
  "rootkit",
  "malware",
  "ransomware",
  "jailbreak",
  "paper-implementation",
  "research-code",
  "proof-of-concept",
  "poc",
]);

const IMPRACTICAL_DESC_RES: RegExp[] = [
  /\bmacos\b.*\braspberry\s*pi(?:\s*\d+)?\b/i,
  /\braspberry\s*pi(?:\s*\d+)?\b.*\bmacos\b/i,
  /\b(?:keystroke[- ]?inference|side[- ]?channel(?:\s+attack)?|reads?\s+keystrokes?\s+from\b|motion\s+sensors?\b.*\bkeystrokes?)/i,
  /\bfoundation\s+model\s+of\s+neural\s+networks\b/i,
  /\bpre[- ]?training\s+(?:a\s+)?(?:foundation|frontier|billion[- ]parameter)\s+model\b/i,
  /\bhoneypots?\b/i,
  /\b(?:shrink|compress)\s+\d+\s*[gm]b\s+of\s+wikipedia\b/i,
  /\b(?:official\s+(?:code|implementation)\s+(?:for|of)\s+(?:the\s+)?paper|paper\s+implementation|research\s+code|reproduce\s+(?:the\s+)?(?:results|experiments)\s+(?:in|from)\s+(?:our|the)\s+paper)\b/i,
  /\bproof[- ]of[- ]concept\b/i,
];

/** Every IMPRACTICAL_DESC_RES pattern needs one of these words; keep in sync when adding rules. */
const IMPRACTICAL_DESC_PREFILTER_RE =
  /raspberry|keystroke|channel|neural|training|honeypot|wikipedia|paper|research|concept/i;

/**
 * Classifies repositories that an individual developer cannot realistically adopt
 * or reproduce in day-to-day workflows (archived repos, hardware-locked hacks,
 * side-channel/exploit/honeypot PoCs, or pure academic paper reproduction artifacts).
 * Long-stale (> 540d) repos are soft-demoted during ranking rather than hard-deleted.
 */
export function isImpracticalRepo(
  repoFullName: string,
  repo?: Repo | null,
  _now: Date = new Date(),
): boolean {
  if (!repo) return false;
  if (repo.archived) return true;

  if (topicsOf(repo).some((t) => IMPRACTICAL_TOPICS.has(t.trim().toLowerCase()))) {
    return true;
  }

  const text = `${repoFullName} ${repo.description ?? ""}`;
  if (IMPRACTICAL_DESC_PREFILTER_RE.test(text) && IMPRACTICAL_DESC_RES.some((rx) => rx.test(text))) {
    return true;
  }

  return false;
}

const REGEX_CACHE_LIMIT = 512;

/** Compiles through a bounded cache; `null` marks a source that is not a valid pattern. */
function cachedRegex(cache: Map<string, RegExp | null>, key: string, source: string): RegExp | null {
  let rx = cache.get(key);
  if (rx === undefined) {
    try {
      rx = new RegExp(source, "i");
    } catch {
      rx = null;
    }
    if (cache.size >= REGEX_CACHE_LIMIT) cache.clear();
    cache.set(key, rx);
  }
  return rx;
}

const personalPatternCache = new Map<string, RegExp | null>();
const keywordRegexCache = new Map<string, RegExp | null>();

export function isPersonalRepo(
  repoFullName: string,
  patterns?: string[] | null,
  repo?: Repo | null,
): boolean {
  const name = (repoFullName.split("/", 2)[1] ?? repoFullName).trim().toLowerCase();
  if (!name) return false;
  const tokens = name.split(/[-_.]/).filter(Boolean);
  const isExplicitPersonal =
    EXPLICIT_PERSONAL_NAME_RE.test(name) || tokens.some((t) => EXPLICIT_PERSONAL_TOKEN_RE.test(t));

  if (patterns === undefined || patterns === null) {
    const matched =
      PERSONAL_FULL_NAME_RE.test(name) ||
      PERSONAL_PREFIX_SUFFIX_RE.test(name) ||
      tokens.some((t) => PERSONAL_NARROW_TOKEN_RE.test(t));
    if (!matched) return false;
    if (repo && repo.stars >= 300 && !isExplicitPersonal) return false;
    return true;
  }

  if (patterns.length === 0) return false;
  let matched = false;
  for (const pat of patterns) {
    const rx = cachedRegex(personalPatternCache, pat, `^(?:${pat})$`);
    if (rx && (rx.test(name) || tokens.some((t) => rx.test(t)))) {
      matched = true;
      break;
    }
  }
  if (!matched) return false;
  if (repo && repo.stars >= 300 && !isExplicitPersonal) return false;
  return true;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildWeightLookup(weights?: Record<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  if (!weights) return map;
  for (const [k, v] of Object.entries(weights)) {
    map.set(k.toLowerCase(), v);
  }
  return map;
}

function lookupWeight(
  weights: Record<string, number> | undefined,
  lowerLookup: Map<string, number>,
  login: string,
): number {
  if (weights && Object.prototype.hasOwnProperty.call(weights, login)) {
    return safeWeight(weights[login]);
  }
  return safeWeight(lowerLookup.get(login.toLowerCase()));
}

function lookupUserOrgs(
  userOrgs: Record<string, string[]> | undefined,
  login: string,
): string[] {
  if (!userOrgs) return [];
  if (Object.prototype.hasOwnProperty.call(userOrgs, login)) {
    return userOrgs[login] ?? [];
  }
  const low = login.toLowerCase();
  for (const [k, v] of Object.entries(userOrgs)) {
    if (k.toLowerCase() === low) return v ?? [];
  }
  return [];
}

/**
 * Same order as `a.localeCompare(b)`. Timestamps of one shape differ only in digits, where
 * collation equals character order; anything else falls back to the real collation.
 */
function compareIsoStrings(a: string, b: string): number {
  if (a === b) return 0;
  const length = a.length;
  if (length !== b.length) return a.localeCompare(b);
  let order = 0;
  for (let i = 0; i < length; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    if (ca > 127) return a.localeCompare(b);
    if (ca === cb) continue;
    if (ca < 48 || ca > 57 || cb < 48 || cb > 57) return a.localeCompare(b);
    if (order === 0) order = ca - cb;
  }
  return order;
}

export interface RepoEventEntry {
  ev: StarEvent;
  timeMs: number;
}

export interface RepoEventGroup {
  /** Events sorted by parsed timestamp, then ISO string (same order as consensus). */
  events: RepoEventEntry[];
  /** Last event in `starredAt` locale order (the representative gems inspects). */
  lastByStarredAt: RepoEventEntry;
  /** Number of distinct lowercased logins starring this repo. */
  distinctLogins: number;
}

export interface RepoEventIndex {
  /** Non-excluded, non-self-starred events grouped by repo in first-seen order. */
  groups: Map<string, RepoEventGroup>;
  /** Count of events with a finite parsed timestamp, before repo filtering. */
  validEventCount: number;
  /** Maximum finite parsed timestamp across all events, or -Infinity when none. */
  maxEventMs: number;
}

/**
 * Builds the shared grouped/sorted repo event index used by computeConsensus,
 * computeGems and lightweight eligibility helpers. Callers that run several of
 * those over the same event list can build it once (while events and
 * excludeRepos are unchanged) and pass it via the optional `index` option.
 */
export function buildRepoEventIndex(
  events: StarEvent[],
  excludeRepos: Set<string> = new Set<string>(),
): RepoEventIndex {
  const rawGroups = new Map<string, RepoEventEntry[]>();
  let maxEventMs = -Infinity;
  let validEventCount = 0;
  // A few dozen logins star thousands of repos, so lowercase each spelling once.
  const loginKeys = new Map<string, string>();
  const loginKeyOf = (login: string): string => {
    let key = loginKeys.get(login);
    if (key === undefined) {
      key = login.toLowerCase();
      loginKeys.set(login, key);
    }
    return key;
  };

  for (const ev of events) {
    if (!hasEventKeys(ev) || typeof ev.starredAt !== "string") continue;
    const timeMs = Date.parse(ev.starredAt);
    if (!Number.isFinite(timeMs)) continue;
    validEventCount++;
    if (timeMs > maxEventMs) maxEventMs = timeMs;
    if (excludeRepos.has(ev.repo)) continue;
    const slash = ev.repo.indexOf("/");
    const owner = slash < 0 ? ev.repo : ev.repo.slice(0, slash);
    if (owner.toLowerCase() === loginKeyOf(ev.login)) continue;
    const entry: RepoEventEntry = { ev, timeMs };
    const list = rawGroups.get(ev.repo);
    if (list) list.push(entry);
    else rawGroups.set(ev.repo, [entry]);
  }

  const groups = new Map<string, RepoEventGroup>();
  for (const [repo, entries] of rawGroups) {
    let last = entries[0];
    const logins = new Set<string>();
    for (const entry of entries) {
      logins.add(loginKeyOf(entry.ev.login));
      // Stable last-in-order on equal timestamps, matching a stable sort by starredAt.
      if (compareIsoStrings(entry.ev.starredAt, last.ev.starredAt) >= 0) last = entry;
    }
    entries.sort(
      (a, b) => a.timeMs - b.timeMs || compareIsoStrings(a.ev.starredAt, b.ev.starredAt),
    );
    groups.set(repo, {
      events: entries,
      lastByStarredAt: last,
      distinctLogins: logins.size,
    });
  }

  return { groups, validEventCount, maxEventMs };
}

/**
 * Reference time for recency when the caller passes no `now`: the newest event. Events dated
 * more than a day ahead of the clock are skipped, or one of them would decay all others to zero.
 */
function newestEventMs(events: StarEvent[], index: RepoEventIndex): number {
  const cutoffMs = Date.now() + MS_PER_DAY;
  if (index.maxEventMs <= cutoffMs) return index.maxEventMs;
  let newest = -Infinity;
  for (const ev of events) {
    const timeMs = Date.parse(ev?.starredAt);
    if (timeMs <= cutoffMs && timeMs > newest) newest = timeMs;
  }
  return newest === -Infinity ? index.maxEventMs : newest;
}

export interface ConsensusOptions {
  windowDays?: number;
  minTastemakers?: number;
  weights?: Record<string, number>;
  excludeRepos?: Set<string>;
  sinceIso?: string | null;
  repos?: Record<string, Repo>;
  excludeCuratedLists?: boolean;
  excludeImpractical?: boolean;
  now?: Date;
  /** Prebuilt index from buildRepoEventIndex(events, excludeRepos); reused as-is. */
  index?: RepoEventIndex;
}

export function computeConsensus(events: StarEvent[], opts: ConsensusOptions = {}): ConsensusItem[] {
  const windowMs = (opts.windowDays ?? 14) * MS_PER_DAY;
  const minTastemakers = opts.minTastemakers ?? 2;
  const weights = opts.weights ?? {};
  const weightLookup = buildWeightLookup(weights);
  const exclude = opts.excludeRepos ?? new Set<string>();
  const sinceIso = opts.sinceIso ?? null;
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const excludeImpractical = opts.excludeImpractical ?? true;

  const index = opts.index ?? buildRepoEventIndex(events, exclude);
  if (index.validEventCount === 0) return [];

  const starsPerLogin = new Map<string, Set<string>>();
  for (const [repo, group] of index.groups) {
    for (const entry of group.events) {
      const ev = entry.ev;
      if (sinceIso && ev.starredAt < sinceIso) continue;
      const loginKey = ev.login.toLowerCase();
      let set = starsPerLogin.get(loginKey);
      if (!set) {
        set = new Set<string>();
        starsPerLogin.set(loginKey, set);
      }
      set.add(repo);
    }
  }

  const anchorMs = opts.now ? opts.now.getTime() : newestEventMs(events, index);
  const anchorDate = opts.now ?? new Date(anchorMs);

  // Compute inverse user frequency (IUF) activity debiasing per tastemaker
  const activityCounts = Array.from(starsPerLogin.values())
    .map((s) => s.size)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  let medianStars = 1;
  if (activityCounts.length > 0) {
    const mid = Math.floor(activityCounts.length / 2);
    medianStars =
      activityCounts.length % 2 === 1
        ? activityCounts[mid]
        : (activityCounts[mid - 1] + activityCounts[mid]) / 2;
  }
  const iufByLogin = new Map<string, number>();
  for (const [loginKey, repoSet] of starsPerLogin) {
    const ratio = Math.max(1, repoSet.size) / Math.max(1, medianStars);
    iufByLogin.set(loginKey, clamp(1 / Math.sqrt(ratio), 0.5, 1.35));
  }

  // Logins are resolved to dense ids once, so the window scan below neither lowercases nor
  // allocates per event. Ids are per lowercased login; weights are per exact spelling.
  const loginIds = new Map<string, number>();
  const loginInfo = new Map<string, { id: number; weight: number }>();
  const resolveLogin = (login: string): { id: number; weight: number } => {
    let info = loginInfo.get(login);
    if (!info) {
      const loginKey = login.toLowerCase();
      let id = loginIds.get(loginKey);
      if (id === undefined) {
        id = loginIds.size;
        loginIds.set(loginKey, id);
      }
      info = {
        id,
        weight: lookupWeight(weights, weightLookup, login) * (iufByLogin.get(loginKey) ?? 1.0),
      };
      loginInfo.set(login, info);
    }
    return info;
  };
  /** Last window (by stamp) in which each login id was seen. */
  const seenStamp: number[] = [];
  let stamp = 0;

  const items: ConsensusItem[] = [];
  for (const [repo, group] of index.groups) {
    const evs = group.events;
    if (evs.length < minTastemakers) continue;
    const repoObj = ownEntry(opts.repos, repo);
    if (excludeCuratedLists && isCuratedListRepo(repo, repoObj)) continue;
    if (excludeImpractical && isImpracticalRepo(repo, repoObj, anchorDate)) continue;

    const stalePenalty = computeStalePenalty(repoObj, anchorDate);
    const logins = evs.map((entry) => resolveLogin(entry.ev.login));
    let best: { score: number; lastAt: string; chosen: RepoEventEntry[] } | null = null;

    for (let i = 0; i < evs.length; i++) {
      const firstMs = evs[i].timeMs;
      stamp++;
      let distinct = 0;
      let baseWeight = 0;
      let lastEntry = evs[i];
      // evs is sorted by time then starredAt, so first occurrences per login stay sorted.
      for (let j = i; j < evs.length; j++) {
        if (evs[j].timeMs - firstMs > windowMs) break;
        const { id, weight } = logins[j];
        if (seenStamp[id] === stamp) continue;
        seenStamp[id] = stamp;
        distinct++;
        baseWeight += weight;
        lastEntry = evs[j];
      }
      if (distinct === 0 || distinct < minTastemakers) continue;
      const lastMs = lastEntry.timeMs;
      const daysSinceLast = Math.max(0, (anchorMs - lastMs) / MS_PER_DAY);
      const recencyFactor = Math.pow(0.5, daysSinceLast / 21);
      const spanDays = Math.max(0, (lastMs - firstMs) / MS_PER_DAY);
      const burstFactor = 1 + 0.25 * Math.exp(-spanDays / 3);
      const score = baseWeight * recencyFactor * burstFactor * stalePenalty;
      const lastAt = lastEntry.ev.starredAt;
      if (
        !best ||
        score > best.score ||
        (score === best.score && lastAt > best.lastAt)
      ) {
        // Only a new best materializes its members.
        const chosen: RepoEventEntry[] = [];
        stamp++;
        for (let j = i; chosen.length < distinct; j++) {
          const { id } = logins[j];
          if (seenStamp[id] === stamp) continue;
          seenStamp[id] = stamp;
          chosen.push(evs[j]);
        }
        best = { score, lastAt, chosen };
      }
    }

    if (!best) continue;
    if (sinceIso && best.lastAt < sinceIso) continue;

    items.push({
      repo,
      logins: best.chosen.map((entry) => entry.ev.login),
      starred: best.chosen.map((entry) => ({
        login: entry.ev.login,
        starredAt: entry.ev.starredAt,
      })),
      firstAt: best.chosen[0].ev.starredAt,
      lastAt: best.lastAt,
      score: Math.round(best.score * 1000) / 1000,
    });
  }

  items.sort((a, b) => (b.score - a.score) || compareIsoStrings(b.lastAt, a.lastAt));
  return items;
}

export interface GemOptions {
  minStars?: number;
  maxStars?: number;
  weights?: Record<string, number>;
  maxPerTastemaker?: number;
  topDiversityLimit?: number;
  excludeRepos?: Set<string>;
  sinceIso?: string | null;
  excludePersonal?: boolean;
  excludeCuratedLists?: boolean;
  excludeImpractical?: boolean;
  personalPatterns?: string[] | null;
  excludeOwners?: string[];
  userOrgs?: Record<string, string[]>;
  excludeOwnOrgs?: boolean;
  repos?: Record<string, Repo>;
  now?: Date;
  /** Prebuilt index from buildRepoEventIndex(events, excludeRepos); reused as-is. */
  index?: RepoEventIndex;
}

export function computeGems(events: StarEvent[], opts: GemOptions = {}): GemItem[] {
  const minStars = opts.minStars ?? 10;
  const maxStars = opts.maxStars ?? 1000;
  const weights = opts.weights ?? {};
  const weightLookup = buildWeightLookup(weights);
  const maxPerTastemaker = opts.maxPerTastemaker ?? 3;
  const topDiversityLimit = opts.topDiversityLimit ?? 20;
  const exclude = opts.excludeRepos ?? new Set<string>();
  const sinceIso = opts.sinceIso ?? null;
  const skipOwners = new Set((opts.excludeOwners ?? []).map((o) => o.toLowerCase()));
  const excludeOwnOrgs = opts.excludeOwnOrgs ?? true;
  const excludePersonal = opts.excludePersonal ?? true;
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const excludeImpractical = opts.excludeImpractical ?? true;

  const index = opts.index ?? buildRepoEventIndex(events, exclude);
  if (index.validEventCount === 0) return [];

  const anchorMs = opts.now ? opts.now.getTime() : newestEventMs(events, index);
  const anchorDate = opts.now ?? new Date(anchorMs);

  const scored: Array<{ item: GemItem; score: number }> = [];
  for (const [repo, group] of index.groups) {
    if (group.distinctLogins !== 1) continue;
    const repoObj = ownEntry(opts.repos, repo);
    if (excludeCuratedLists && isCuratedListRepo(repo, repoObj)) continue;
    if (excludeImpractical && isImpracticalRepo(repo, repoObj, anchorDate)) continue;
    const owner = repo.split("/", 2)[0]?.toLowerCase() ?? "";
    if (skipOwners.has(owner)) continue;

    const lastEntry = group.lastByStarredAt;
    const ev = lastEntry.ev;
    if (excludeOwnOrgs && opts.userOrgs) {
      const orgs = lookupUserOrgs(opts.userOrgs, ev.login).map((o) => o.toLowerCase());
      if (orgs.includes(owner)) continue;
    }

    // Use latest repo stars when available so breakout hits graduate out of Gems
    const currentStars = [repoObj?.stars, ev.starsWhenSeen].find(isUsableStarCount);
    if (currentStars === undefined || currentStars < minStars || currentStars > maxStars) continue;
    if (excludePersonal && isPersonalRepo(repo, opts.personalPatterns, repoObj)) continue;
    if (sinceIso && ev.starredAt < sinceIso) continue;

    const weight = lookupWeight(weights, weightLookup, ev.login);
    const starredMs = lastEntry.timeMs;
    const daysSinceStar = Math.max(0, (anchorMs - starredMs) / MS_PER_DAY);
    const recencyFactor = Math.pow(0.5, daysSinceStar / 21);
    const logStars = Math.log10(Math.max(10, currentStars));
    const sweetSpotFactor = 0.65 + 0.55 * Math.exp(-Math.pow(logStars - 2.25, 2) / 0.55);
    const stalePenalty = computeStalePenalty(repoObj, anchorDate);
    const score = weight * recencyFactor * sweetSpotFactor * stalePenalty;

    scored.push({
      score,
      item: {
        repo,
        login: ev.login,
        starredAt: ev.starredAt,
        starsWhenSeen: isUsableStarCount(ev.starsWhenSeen) ? ev.starsWhenSeen : currentStars,
      },
    });
  }

  scored.sort(
    (a, b) =>
      (b.score - a.score) ||
      compareIsoStrings(b.item.starredAt, a.item.starredAt) ||
      a.item.repo.localeCompare(b.item.repo),
  );

  // Enforce per-tastemaker cap in top window to prevent high-volume accounts from flooding Gems
  if (maxPerTastemaker > 0) {
    const topSelected: typeof scored = [];
    const overflow: typeof scored = [];
    const perLoginCount = new Map<string, number>();

    for (const entry of scored) {
      const loginKey = entry.item.login.toLowerCase();
      const count = perLoginCount.get(loginKey) ?? 0;
      if (topSelected.length < topDiversityLimit && count < maxPerTastemaker) {
        topSelected.push(entry);
        perLoginCount.set(loginKey, count + 1);
      } else {
        overflow.push(entry);
      }
    }

    return [...topSelected, ...overflow].map((e) => e.item);
  }

  return scored.map((e) => e.item);
}

// ---------------------------------------------------------------------------
// User Interest Profile & Content Matching (shared by TasteDiff v2 & Trending)
// ---------------------------------------------------------------------------

const TOPIC_ALIASES = new Map<string, string>(
  Object.entries({
    "ai-agent": "ai-agents",
    agent: "ai-agents",
    agents: "ai-agents",
    "agent-skill": "agent-skills",
    "claude-skill": "claude-skills",
    "dev-tools": "devtools",
    "dev-tool": "devtools",
    "developer-tools": "devtools",
    "mcp-server": "mcp",
    "mcp-servers": "mcp",
    mcps: "mcp",
    llms: "llm",
    selfhosted: "self-hosted",
    golang: "go",
    nodejs: "node",
    nextjs: "next.js",
    vuejs: "vue",
    webassembly: "wasm",
    "web-assembly": "wasm",
  }),
);

const GENERIC_NOISE_TOPICS = new Set([
  "github",
  "open-source",
  "opensource",
  "hacktoberfest",
  "tool",
  "tools",
  "app",
  "apps",
  "project",
  "library",
  "framework",
  "software",
  "free",
  "code",
  "dev",
  "development",
  "programming",
  "utility",
  "utilities",
  "application",
  "applications",
  "list",
  "lists",
  "resources",
  "collection",
  "unicorns",
  "repo",
  "macos",
  "mac",
  "windows",
  "linux",
  "apple",
  "ios",
  "android",
  "cross-platform",
  "desktop",
  "mobile",
  "design",
  "art",
  "learning",
  "extension",
  "extensions",
  "editor",
  "similarity",
]);

const SHORT_TECH_TERMS = new Set([
  "ai",
  "ui",
  "ux",
  "db",
  "ci",
  "cd",
  "vm",
  "ml",
  "dl",
  "3d",
  "2d",
  "ar",
  "vr",
  "qa",
  "p2p",
]);

const LANGUAGE_TERM_EXCLUSIONS = new Set([
  "typescript",
  "javascript",
  "python",
  "rust",
  "go",
  "golang",
  "java",
  "swift",
  "cpp",
  "c++",
  "csharp",
  "c#",
  "php",
  "ruby",
  "kotlin",
  "zig",
  "lua",
  "shell",
  "bash",
  "css",
  "html",
  "sass",
  "scss",
  "lean",
  "coffeescript",
  "objective-c",
  "dart",
  "elixir",
  "haskell",
  "scala",
  "perl",
  "r",
]);

const TERM_NORMALIZATION = new Map<string, string>(
  Object.entries({
    agents: "agent",
    skills: "skill",
    pdfs: "pdf",
    llms: "llm",
    mcps: "mcp",
    containers: "container",
    sandboxes: "sandbox",
    browsers: "browser",
    editors: "editor",
    compilers: "compiler",
    shaders: "shader",
    databases: "database",
    workflows: "workflow",
    plugins: "plugin",
    webassembly: "wasm",
    pentester: "pentest",
    pentesting: "pentest",
    penetration: "pentest",
    audits: "audit",
    auditing: "audit",
    monitoring: "monitor",
    monitors: "monitor",
    components: "component",
    microservices: "microservice",
    prompts: "prompt",
    terminals: "terminal",
    snapshots: "snapshot",
    deployments: "deployment",
    frameworks: "framework",
    libraries: "library",
  }),
);

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "your",
  "you",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "not",
  "but",
  "all",
  "any",
  "can",
  "will",
  "just",
  "more",
  "most",
  "into",
  "over",
  "out",
  "use",
  "using",
  "used",
  "make",
  "makes",
  "made",
  "build",
  "built",
  "building",
  "create",
  "creating",
  "run",
  "running",
  "fast",
  "simple",
  "easy",
  "modern",
  "lightweight",
  "minimal",
  "small",
  "open",
  "source",
  "opensource",
  "open-source",
  "project",
  "projects",
  "repo",
  "repository",
  "library",
  "libraries",
  "framework",
  "frameworks",
  "tool",
  "tools",
  "toolkit",
  "toolkits",
  "toolbelt",
  "app",
  "apps",
  "application",
  "applications",
  "software",
  "system",
  "systems",
  "platform",
  "service",
  "services",
  "solution",
  "based",
  "powered",
  "written",
  "supports",
  "support",
  "free",
  "best",
  "new",
  "better",
  "next",
  "generation",
  "web",
  "code",
  "dev",
  "developer",
  "developers",
  "work",
  "works",
  "working",
  "help",
  "helps",
  "lets",
  "let",
  "like",
  "than",
  "then",
  "also",
  "only",
  "very",
  "much",
  "many",
  "every",
  "each",
  "other",
  "another",
  "way",
  "ways",
  "get",
  "set",
  "one",
  "two",
  "via",
  "without",
  "across",
  "around",
  "through",
  "about",
  "bring",
  "brings",
  "turn",
  "turns",
  "give",
  "gives",
  "own",
  "real",
  "full",
  "high",
  "low",
  "native",
  "local",
  "remote",
  "cross",
  "cross-platform",
  "multi",
  "auto",
  "super",
  "smart",
  "clean",
  "fancy",
  "tiny",
  "great",
  "good",
  "awesome",
  "curated",
  "list",
  "lists",
  "collection",
  "github",
  "stars",
  "version",
  "wip",
  "alternative",
  "drop",
  "drop-in",
  "seamless",
  "universal",
  "anywhere",
  "everything",
  "anything",
  "everyone",
  "someone",
  "people",
  "users",
  "user",
  "data",
  "file",
  "files",
  "text",
  "time",
  "line",
  "lines",
  "page",
  "pages",
  "site",
  "sites",
  "world",
  "life",
  "still",
  "part",
  "force",
  "state",
  "states",
  "federal",
  "client",
  "server",
  "engine",
  "manager",
  "runner",
  "designed",
  "compatible",
  "interactive",
  "dynamic",
  "customizable",
  "completely",
  "currently",
  "test",
  "realtime",
  "real-time",
  "automation",
  "api",
  "apis",
  "core",
  "sdk",
  "kit",
  "studio",
  "hub",
  "box",
  "lab",
  "labs",
  "pro",
  "plus",
  "lite",
  "mini",
  "micro",
  "zero",
  "config",
  "single",
  "multiple",
  "various",
  "different",
  "custom",
  "default",
  "defaults",
  "rich",
  "direct",
  "directly",
  "first",
  "second",
  "third",
  "less",
  "onto",
  "what",
  "when",
  "where",
  "which",
  "while",
  "their",
  "there",
  "these",
  "those",
  "some",
  "such",
  "same",
  "both",
  "between",
  "under",
  "after",
  "before",
  "during",
  "within",
  "along",
  "back",
  "down",
  "here",
  "them",
  "they",
  "our",
  "how",
  "why",
  "who",
  "does",
  "did",
  "doing",
  "done",
  "been",
  "being",
  "need",
  "needs",
  "want",
  "wants",
  "even",
  "well",
  "able",
  "true",
  "false",
  "none",
  "null",
  "mac",
  "macos",
  "windows",
  "linux",
  "apple",
  "ios",
  "android",
  "desktop",
  "mobile",
  "device",
  "devices",
  "machine",
  "computer",
  "computers",
  "self",
  "hosted",
  "hosting",
  "design",
  "art",
  "learning",
  "similarity",
  "extension",
  "extensions",
]);

export interface RepoFeatureVector {
  language: string;
  topics: Set<string>;
  terms: Set<string>;
}

export interface UserInterestProfile {
  repoCount: number;
  languages: Map<string, number>;
  topics: Map<string, number>;
  terms: Map<string, number>;
  preferRules: TastePreference[];
  avoidRules: TastePreference[];
  repoFeatures: Map<string, RepoFeatureVector>;
  /** Inverted indexes (topic/term -> user-library repo names) for sub-quadratic content matching. */
  reposByTopic: Map<string, string[]>;
  reposByTerm: Map<string, string[]>;
  /** Library weight per repo before time decay (starred 1.0, kept 1.25). */
  repoBaseWeights?: Map<string, number>;
  /** Present only once time decay has been applied: freshest decay weight per repo/topic/term. */
  recency?: ProfileRecency;
}

export interface ProfileRecency {
  repos: Map<string, number>;
  topics: Map<string, number>;
  terms: Map<string, number>;
}

// ---------------------------------------------------------------------------
// Dual-timescale interest decay
// ---------------------------------------------------------------------------

const SHORT_HALF_LIFE_DAYS = 30;
const LONG_HALF_LIFE_DAYS = 180;
const SHORT_TERM_SHARE = 0.6;
/** Long-held core interests never decay to zero. */
const MIN_TIME_WEIGHT = 0.15;
/** Weight for library entries without a usable timestamp. */
const UNDATED_TIME_WEIGHT = 0.6;

/**
 * Short-term exploration (30d half-life) blended with the long-term stack
 * (180d half-life), bounded to [0.15, 1]. A non-finite age yields 0.6.
 */
export function dualTimescaleWeight(ageDays: number): number {
  if (!Number.isFinite(ageDays)) return UNDATED_TIME_WEIGHT;
  const age = Math.max(0, ageDays);
  const blended =
    SHORT_TERM_SHARE * Math.pow(0.5, age / SHORT_HALF_LIFE_DAYS) +
    (1 - SHORT_TERM_SHARE) * Math.pow(0.5, age / LONG_HALF_LIFE_DAYS);
  return clamp(blended, MIN_TIME_WEIGHT, 1);
}

/** dualTimescaleWeight of an ISO timestamp relative to `now`. */
export function timestampWeight(iso: string | undefined, now: Date): number {
  const ms = iso ? Date.parse(iso) : NaN;
  return dualTimescaleWeight((now.getTime() - ms) / MS_PER_DAY);
}

/** Scales match evidence by how fresh the library signal behind it is. */
function recencyScale(weight: number | undefined): number {
  return weight === undefined ? 1 : 0.6 + 0.4 * weight;
}

function raiseTo(map: Map<string, number>, key: string, value: number): void {
  if (value > (map.get(key) ?? 0)) map.set(key, value);
}

function aggregateInterestWeights(
  repoFeatures: Map<string, RepoFeatureVector>,
  baseWeights: Map<string, number>,
  timeWeight?: (name: string) => number,
): Pick<UserInterestProfile, "languages" | "topics" | "terms" | "recency"> {
  const languages = new Map<string, number>();
  const topics = new Map<string, number>();
  const terms = new Map<string, number>();
  const recency: ProfileRecency | undefined = timeWeight
    ? { repos: new Map(), topics: new Map(), terms: new Map() }
    : undefined;

  for (const [name, feat] of repoFeatures) {
    const decay = timeWeight ? timeWeight(name) : 1;
    const weight = (baseWeights.get(name) ?? 1) * decay;
    recency?.repos.set(name, decay);
    if (feat.language) {
      languages.set(feat.language, (languages.get(feat.language) ?? 0) + weight);
    }
    for (const t of feat.topics) {
      topics.set(t, (topics.get(t) ?? 0) + weight);
      if (recency) raiseTo(recency.topics, t, decay);
    }
    for (const term of feat.terms) {
      terms.set(term, (terms.get(term) ?? 0) + weight);
      if (recency) raiseTo(recency.terms, term, decay);
    }
  }

  return { languages, topics, terms, recency };
}

/**
 * Re-weights an existing profile by signal age without re-extracting features,
 * so cached/prebuilt profiles decay too. Already-decayed profiles are returned as-is.
 */
export function applyProfileTimeDecay(
  profile: UserInterestProfile,
  signalTimestamps: Record<string, string>,
  now: Date = new Date(),
): UserInterestProfile {
  if (profile.recency || !profile.repoBaseWeights) return profile;
  return {
    ...profile,
    ...aggregateInterestWeights(profile.repoFeatures, profile.repoBaseWeights, (name) =>
      timestampWeight(ownEntry(signalTimestamps, name), now),
    ),
  };
}

// ---------------------------------------------------------------------------
// Corpus IDF
// ---------------------------------------------------------------------------

/** term/topic -> specificity weight. Absent terms weigh 1.0. */
export type CorpusIdf = ReadonlyMap<string, number>;

const IDF_MIN_CORPUS = 5;
const IDF_MIN_WEIGHT = 0.5;
const IDF_MAX_WEIGHT = 2.2;

/**
 * Smoothed IDF `ln(1 + N / (1 + df))` over every local repo, mapped linearly to
 * [0.5, 2.2] (df = N -> 0.5, df = 1 -> 2.2). Corpora under 5 repos return an
 * empty table so small-sample noise is not amplified. O(total tokens).
 */
export function buildCorpusIdf(
  repos: Record<string, Repo>,
  opts: { stripCuratedNoise?: boolean } = {},
): CorpusIdf {
  return buildCorpusTables(repos, opts.stripCuratedNoise ?? true).idf;
}

/** buildCorpusIdf plus the per-repo features it extracted, so ranking does not extract them again. */
function buildCorpusTables(
  repos: Record<string, Repo>,
  stripCuratedNoise: boolean,
): { idf: CorpusIdf; features: ReadonlyMap<string, RepoFeatureVector> } {
  const names = Object.keys(repos);
  const total = names.length;
  const idf = new Map<string, number>();
  const features = new Map<string, RepoFeatureVector>();
  if (total < IDF_MIN_CORPUS) return { idf, features };

  const df = new Map<string, number>();
  for (const name of names) {
    const repo = repos[name];
    if (!repo) continue;
    const feat = extractRepoFeatures(name, repo, stripCuratedNoise);
    features.set(name, feat);
    for (const topic of feat.topics) df.set(topic, (df.get(topic) ?? 0) + 1);
    for (const term of feat.terms) {
      if (!feat.topics.has(term)) df.set(term, (df.get(term) ?? 0) + 1);
    }
  }

  const raw = (count: number) => Math.log(1 + total / (1 + count));
  const low = raw(total);
  const span = raw(1) - low;
  for (const [term, count] of df) {
    const unit = clamp((raw(count) - low) / span, 0, 1);
    idf.set(term, IDF_MIN_WEIGHT + unit * (IDF_MAX_WEIGHT - IDF_MIN_WEIGHT));
  }
  return { idf, features };
}

export interface ContentMatchResult {
  contentScore: number;
  matchedTopics: string[];
  because: string[];
  matchKind: "topic" | "similar_repo" | "memory";
  memoryBoost?: MemoryBoost;
  memoryFactor: number;
}

export function canonicalizeTopic(raw: string, stripCuratedNoise: boolean): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (GENERIC_NOISE_TOPICS.has(cleaned)) return null;
  if (stripCuratedNoise && CURATED_LIST_TOPICS.has(cleaned)) return null;
  const mapped = TOPIC_ALIASES.get(cleaned) ?? cleaned;
  if (GENERIC_NOISE_TOPICS.has(mapped)) return null;
  if (stripCuratedNoise && CURATED_LIST_TOPICS.has(mapped)) return null;
  return mapped;
}

const EDGE_PUNCTUATION_RE = /^[._-]|[._-]$/;
const EDGE_PUNCTUATION_TRIM_RE = /^[._-]+|[._-]+$/g;
const DIGITS_ONLY_RE = /^\d+$/;

function normalizeDomainTerm(raw: string): string | null {
  let token = raw.trim().toLowerCase();
  if (EDGE_PUNCTUATION_RE.test(token)) token = token.replace(EDGE_PUNCTUATION_TRIM_RE, "");
  if (!token) return null;
  if (DIGITS_ONLY_RE.test(token)) return null;
  if (token.length < 3 && !SHORT_TECH_TERMS.has(token)) return null;
  if (STOPWORDS.has(token) || LANGUAGE_TERM_EXCLUSIONS.has(token)) return null;
  token = TERM_NORMALIZATION.get(token) ?? token;
  if (STOPWORDS.has(token) || LANGUAGE_TERM_EXCLUSIONS.has(token)) return null;
  return token;
}

export function extractRepoFeatures(
  repoFullName: string,
  repo: Repo,
  stripCuratedNoise: boolean,
): RepoFeatureVector {
  const language = (repo.language ?? "").trim().toLowerCase();
  const topics = new Set<string>();
  const terms = new Set<string>();

  for (const rawTopic of topicsOf(repo)) {
    const canon = canonicalizeTopic(rawTopic, stripCuratedNoise);
    if (!canon) continue;
    topics.add(canon);
    // Also add meaningful sub-tokens from hyphenated topics into terms
    for (const part of canon.split(/[-_./]+/)) {
      const norm = normalizeDomainTerm(part);
      if (norm) terms.add(norm);
    }
  }

  const repoShortName = repoFullName.split("/", 2)[1] ?? repoFullName;
  const rawText = `${repoShortName} ${repo.description ?? ""}`;
  const rawTokens = rawText.split(/[^a-zA-Z0-9+#._-]+/).filter(Boolean);

  for (const rawTok of rawTokens) {
    const lower = rawTok.toLowerCase();
    // Preserve meaningful compound terms (e.g. "self-hosted", "local-first", "ai-agent", "claude-code")
    if (lower.includes("-")) {
      const canonCompound = TOPIC_ALIASES.get(lower) ?? lower;
      if (
        canonCompound.length >= 4 &&
        !STOPWORDS.has(canonCompound) &&
        !LANGUAGE_TERM_EXCLUSIONS.has(canonCompound)
      ) {
        terms.add(canonCompound);
      }
      for (const sub of lower.split("-")) {
        const normSub = normalizeDomainTerm(sub);
        if (normSub) terms.add(normSub);
      }
    } else {
      const norm = normalizeDomainTerm(lower);
      if (norm) terms.add(norm);
    }
  }

  return { language, topics, terms };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Lowercased text of one repo, prepared once and matched against every preference keyword. */
interface PreferenceHaystack {
  language: string;
  topics: string[];
  text: string;
}

function preferenceHaystack(repo: Repo): PreferenceHaystack {
  const topics = topicsOf(repo);
  return {
    language: repo.language ? repo.language.trim().toLowerCase() : "",
    topics: topics.map((t) => t.trim().toLowerCase()),
    text: `${repo.fullName} ${repo.description ?? ""} ${topics.join(" ")}`.toLowerCase(),
  };
}

function matchesPreferenceKeyword(haystack: PreferenceHaystack, rawKeyword: string): boolean {
  const kw = rawKeyword.trim().toLowerCase();
  if (!kw) return false;

  if (haystack.language === kw || haystack.topics.includes(kw)) return true;

  // Substring match is all non-ASCII keywords (CJK etc.) need, and a precondition for the rest.
  if (!haystack.text.includes(kw)) return false;
  if (/[^\x20-\x7e]/.test(kw)) return true;
  const rx = cachedRegex(
    keywordRegexCache,
    kw,
    `(?:^|[^a-z0-9])${escapeRegex(kw)}(?:[^a-z0-9]|$)`,
  );
  return rx !== null && rx.test(haystack.text);
}

export interface UserInterestProfileOptions {
  signalRepos: Iterable<string>;
  keptRepos?: Iterable<string>;
  repos: Record<string, Repo>;
  tasteMemory?: TasteMemory;
  excludeCuratedLists?: boolean;
  /** Optional caller-supplied version; changing it invalidates the cached profile. */
  version?: string | number;
  /**
   * Repo -> ISO time it was starred/kept. When supplied, weights follow
   * dualTimescaleWeight (undated repos weigh 0.6); when omitted, no decay.
   */
  signalTimestamps?: Record<string, string>;
  now?: Date;
}

function addRepoToIndex(index: Map<string, string[]>, key: string, repoName: string): void {
  const list = index.get(key);
  if (list) list.push(repoName);
  else index.set(key, [repoName]);
}

export function buildUserInterestProfile(opts: UserInterestProfileOptions): UserInterestProfile {
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const repoFeatures = new Map<string, RepoFeatureVector>();

  const repoWeights = new Map<string, number>();
  for (const name of opts.signalRepos) {
    const r = ownEntry(opts.repos, name);
    if (!r) continue;
    if (excludeCuratedLists && isCuratedListRepo(name, r)) continue;
    repoWeights.set(name, 1.0);
  }
  if (opts.keptRepos) {
    for (const name of opts.keptRepos) {
      const r = ownEntry(opts.repos, name);
      if (!r) continue;
      if (excludeCuratedLists && isCuratedListRepo(name, r)) continue;
      repoWeights.set(name, Math.max(repoWeights.get(name) ?? 0, 1.25));
    }
  }

  for (const name of repoWeights.keys()) {
    repoFeatures.set(name, extractRepoFeatures(name, opts.repos[name], excludeCuratedLists));
  }

  // Build inverted indexes once per profile so candidate matching only visits
  // library repos that actually share a topic/term (no library-wide scan).
  const reposByTopic = new Map<string, string[]>();
  const reposByTerm = new Map<string, string[]>();
  for (const [name, feat] of repoFeatures) {
    for (const t of feat.topics) {
      addRepoToIndex(reposByTopic, t, name);
    }
    const termsForRepo = new Set<string>(feat.terms);
    for (const t of feat.topics) termsForRepo.add(t);
    for (const term of termsForRepo) {
      addRepoToIndex(reposByTerm, term, name);
    }
  }

  const activePrefs = (opts.tasteMemory?.preferences ?? []).filter((p) => p?.enabled);
  const preferRules = activePrefs.filter((p) => p.kind === "prefer");
  const avoidRules = activePrefs.filter((p) => p.kind === "avoid");

  const profile: UserInterestProfile = {
    repoCount: repoFeatures.size,
    ...aggregateInterestWeights(repoFeatures, repoWeights),
    preferRules,
    avoidRules,
    repoFeatures,
    reposByTopic,
    reposByTerm,
    repoBaseWeights: repoWeights,
  };
  return opts.signalTimestamps
    ? applyProfileTimeDecay(profile, opts.signalTimestamps, opts.now)
    : profile;
}

function iterableSnapshot(values: Iterable<string> | undefined): string[] | undefined {
  if (values === undefined) return undefined;
  return Array.from(values);
}

function snapshotsEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function tasteMemoryVersion(memory: TasteMemory | undefined): string {
  if (!memory) return "";
  const prefs = memory.preferences ?? [];
  let version = memory.updatedAt ?? "";
  for (const p of prefs) {
    if (!p?.enabled) continue;
    version += `|${p.id}\u0001${p.kind}\u0001${p.label}\u0001${stringsOf(p.keywords).join("\u0002")}`;
  }
  return version;
}

interface CachedInterestProfile {
  excludeCuratedLists: boolean;
  tasteMemoryVersion: string;
  version: string | number | undefined;
  signalRepos: string[];
  keptRepos: string[] | undefined;
  profile: UserInterestProfile;
}

const interestProfileCache = new WeakMap<Record<string, Repo>, CachedInterestProfile>();

/**
 * Builds the interest profile or reuses the cached one when the repo catalog
 * reference, library membership, preferences, and optional version are unchanged.
 * Cached per `repos` object so stale catalogs are garbage-collected naturally.
 */
export function getCachedUserInterestProfile(opts: UserInterestProfileOptions): UserInterestProfile {
  // Only the undecayed profile is cached: decay depends on `now` and is cheap to re-apply.
  const decayed = (profile: UserInterestProfile) =>
    opts.signalTimestamps
      ? applyProfileTimeDecay(profile, opts.signalTimestamps, opts.now)
      : profile;
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const signalRepos = iterableSnapshot(opts.signalRepos) ?? [];
  const keptRepos = iterableSnapshot(opts.keptRepos);
  const memoryVersion = tasteMemoryVersion(opts.tasteMemory);
  const cached = interestProfileCache.get(opts.repos);
  if (
    cached &&
    cached.excludeCuratedLists === excludeCuratedLists &&
    cached.tasteMemoryVersion === memoryVersion &&
    cached.version === opts.version &&
    snapshotsEqual(cached.signalRepos, signalRepos) &&
    snapshotsEqual(cached.keptRepos, keptRepos)
  ) {
    return decayed(cached.profile);
  }

  const profile = buildUserInterestProfile({
    signalRepos,
    keptRepos,
    repos: opts.repos,
    tasteMemory: opts.tasteMemory,
    excludeCuratedLists,
  });
  interestProfileCache.set(opts.repos, {
    excludeCuratedLists,
    tasteMemoryVersion: memoryVersion,
    version: opts.version,
    signalRepos,
    keptRepos,
    profile,
  });
  return decayed(profile);
}

/** Packs shared topic and term counts into one integer: topics * SHARED_TOPIC_UNIT + terms. */
const SHARED_TOPIC_UNIT = 0x10000;

interface SimilarRepo {
  repo: string;
  score: number;
}

/**
 * The inverted indexes of a profile with dense integer ids instead of names. A large library
 * shares some word with nearly every candidate, so the counting below runs millions of times.
 */
interface SimilarityIndex {
  names: string[];
  languages: string[];
  /** Position of each name in `localeCompare` order; equal names share one. */
  ranks: Int32Array;
  byTopic: Map<string, Int32Array>;
  byTerm: Map<string, Int32Array>;
  /** `byTerm` without the repos that have the term as a topic; filled on demand. */
  byTermOnly: Map<string, Int32Array>;
  /** Scratch counters, all zero between two calls. */
  shared: Int32Array;
}

/** Keyed by the feature map, which re-weighted copies of a profile share. */
const similarityIndexCache = new WeakMap<UserInterestProfile["repoFeatures"], SimilarityIndex>();

function similarityIndexOf(profile: UserInterestProfile): SimilarityIndex {
  const cached = similarityIndexCache.get(profile.repoFeatures);
  if (cached) return cached;

  const names = Array.from(profile.repoFeatures.keys());
  const idByName = new Map(names.map((name, id) => [name, id]));
  const toIds = (postings: Map<string, string[]>) => {
    const result = new Map<string, Int32Array>();
    for (const [key, repos] of postings) {
      const ids: number[] = [];
      for (const name of repos) {
        const id = idByName.get(name);
        if (id !== undefined) ids.push(id);
      }
      result.set(key, Int32Array.from(ids));
    }
    return result;
  };
  const ranks = new Int32Array(names.length);
  const order = names.map((_, id) => id).sort((a, b) => names[a].localeCompare(names[b]));
  for (let i = 1; i < order.length; i++) {
    const same = names[order[i]].localeCompare(names[order[i - 1]]) === 0;
    ranks[order[i]] = ranks[order[i - 1]] + (same ? 0 : 1);
  }
  const index: SimilarityIndex = {
    names,
    languages: Array.from(profile.repoFeatures.values(), (feat) => feat.language),
    ranks,
    byTopic: toIds(profile.reposByTopic),
    byTerm: toIds(profile.reposByTerm),
    byTermOnly: new Map(),
    shared: new Int32Array(names.length),
  };
  similarityIndexCache.set(profile.repoFeatures, index);
  return index;
}

/** Score of a library repo that the top curator starred as well. */
const SOCIAL_TIE_BREAKER = 0.15;

/**
 * Calls `visit` with every library repo sharing a topic/term with the candidate, unordered.
 * The score does not include the social tie-breaker.
 */
function forEachSimilarLibraryRepo(
  cand: RepoFeatureVector,
  profile: UserInterestProfile,
  index: SimilarityIndex,
  visit: (id: number, score: number) => void,
): void {
  const { shared, languages } = index;
  const touched: number[] = [];
  for (const t of cand.topics) {
    const ids = index.byTopic.get(t);
    if (!ids) continue;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (shared[id] === 0) touched.push(id);
      shared[id] += SHARED_TOPIC_UNIT;
    }
  }
  for (const term of cand.terms) {
    let ids = index.byTerm.get(term);
    if (!ids) continue;
    // A term that already counted as a shared topic must not count twice.
    if (cand.topics.has(term)) {
      let termOnly = index.byTermOnly.get(term);
      if (!termOnly) {
        termOnly = ids.filter((id) => !profile.repoFeatures.get(index.names[id])?.topics.has(term));
        index.byTermOnly.set(term, termOnly);
      }
      ids = termOnly;
    }
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (shared[id] === 0) touched.push(id);
      shared[id] += 1;
    }
  }

  for (let i = 0; i < touched.length; i++) {
    const id = touched[i];
    const packed = shared[id];
    shared[id] = 0;
    const sharedTerms = packed % SHARED_TOPIC_UNIT;
    const sharedTopics = (packed - sharedTerms) / SHARED_TOPIC_UNIT;
    const sameLang = Boolean(cand.language && cand.language === languages[id]);
    visit(id, sharedTopics * 3 + sharedTerms * 1.5 + (sameLang ? 1 : 0));
  }
}

/**
 * Ranks user-library repos similar to a candidate. Uses the profile's inverted
 * topic/term indexes so cost scales with actual overlaps, not library size.
 */
export function findSimilarLibraryRepos(
  cand: RepoFeatureVector,
  profile: UserInterestProfile,
  tastemakerSharedRepos?: Set<string>,
): SimilarRepo[] {
  const similar: SimilarRepo[] = [];
  const index = similarityIndexOf(profile);
  forEachSimilarLibraryRepo(cand, profile, index, (id, score) => {
    const repo = index.names[id];
    similar.push({ repo, score: score + (tastemakerSharedRepos?.has(repo) ? SOCIAL_TIE_BREAKER : 0) });
  });
  similar.sort((a, b) => b.score - a.score || a.repo.localeCompare(b.repo));
  return similar;
}

/** First two entries of findSimilarLibraryRepos, without sorting the whole overlap. */
function topSimilarLibraryRepos(
  cand: RepoFeatureVector,
  profile: UserInterestProfile,
  tastemakerSharedRepos?: Set<string>,
): SimilarRepo[] {
  const index = similarityIndexOf(profile);
  const { names, ranks } = index;
  let first = -1;
  let firstScore = -1;
  let second = -1;
  let secondScore = -1;
  forEachSimilarLibraryRepo(cand, profile, index, (id, base) => {
    // Most of the overlap is out of reach, so it never needs the set lookup.
    if (base + SOCIAL_TIE_BREAKER < secondScore) return;
    const score = base + (tastemakerSharedRepos?.has(names[id]) ? SOCIAL_TIE_BREAKER : 0);
    if (score < secondScore) return;
    if (score > firstScore || (score === firstScore && ranks[id] < ranks[first])) {
      second = first;
      secondScore = firstScore;
      first = id;
      firstScore = score;
    } else if (score > secondScore || ranks[id] < ranks[second]) {
      second = id;
      secondScore = score;
    }
  });
  const top: SimilarRepo[] = [];
  if (first >= 0) top.push({ repo: names[first], score: firstScore });
  if (second >= 0) top.push({ repo: names[second], score: secondScore });
  return top;
}

export function evaluateContentMatch(
  repoFullName: string,
  repo: Repo,
  profile: UserInterestProfile,
  opts: {
    stripCuratedNoise: boolean;
    tastemakerSharedRepos?: Set<string>;
    /** From buildCorpusIdf; omitted terms weigh 1.0. */
    corpusIdf?: CorpusIdf;
    /** Already extracted features of this repo (same stripCuratedNoise); extracted here when omitted. */
    features?: RepoFeatureVector;
  },
): ContentMatchResult {
  const cand =
    opts.features ?? extractRepoFeatures(repoFullName, repo, opts.stripCuratedNoise);

  // 1. Best two repos in the user's library for THIS candidate repo
  const similarLibraryRepos = topSimilarLibraryRepos(cand, profile, opts.tastemakerSharedRepos);

  // 2. Evaluate TasteMemory prefer / avoid rules
  let memoryFactor = 1.0;
  let memoryBoost: MemoryBoost | undefined;
  let languageOnlyBoost: MemoryBoost | undefined;
  let matchedSubstantivePreferHits = 0;
  let matchedLanguageOnlyPreferHits = 0;
  const matchedPreferKeywords: string[] = [];

  const haystack =
    profile.preferRules.length > 0 || profile.avoidRules.length > 0
      ? preferenceHaystack(repo)
      : null;
  for (const pref of haystack ? profile.preferRules : []) {
    const matchedKws = stringsOf(pref.keywords)
      .map((kw) => kw.trim().toLowerCase())
      .filter((kw) => kw.length > 0 && matchesPreferenceKeyword(haystack!, kw));
    if (matchedKws.length === 0) continue;

    const substantiveKws = matchedKws.filter((kw) => !LANGUAGE_TERM_EXCLUSIONS.has(kw));
    if (substantiveKws.length > 0) {
      matchedSubstantivePreferHits++;
      matchedPreferKeywords.push(...substantiveKws);
      if (!memoryBoost) {
        memoryBoost = { kind: "prefer", labels: [pref.label] };
      }
    } else {
      // Language-only prefer rule match: mild boost only, NEVER breaches the relevance gate
      matchedLanguageOnlyPreferHits++;
      if (!languageOnlyBoost) {
        languageOnlyBoost = { kind: "prefer", labels: [pref.label] };
      }
    }
  }
  if (matchedSubstantivePreferHits > 0) {
    memoryFactor *= matchedSubstantivePreferHits >= 2 ? 1.35 : 1.25;
  }
  if (matchedLanguageOnlyPreferHits > 0) {
    memoryFactor *= 1.08;
  }

  const avoidedLabels: string[] = [];
  let avoidFactor = 1.0;
  for (const pref of haystack ? profile.avoidRules : []) {
    const hit = stringsOf(pref.keywords).some((kw) => matchesPreferenceKeyword(haystack!, kw));
    if (!hit) continue;
    avoidFactor *= 0.55;
    avoidedLabels.push(pref.label);
  }
  if (avoidedLabels.length > 0) {
    memoryFactor *= Math.max(0.25, avoidFactor);
    memoryBoost = { kind: "avoid", labels: avoidedLabels };
  }

  // 3. Collect matchedTopics (ranked by strength) & compute contentScore
  const matchedTopicScores = new Map<string, number>();
  let topicOverlapScore = 0;
  const idfOf = (term: string) => opts.corpusIdf?.get(term) ?? 1;
  const viaTopic = (term: string) => idfOf(term) * recencyScale(profile.recency?.topics.get(term));
  const viaTerm = (term: string) => idfOf(term) * recencyScale(profile.recency?.terms.get(term));
  for (const t of cand.topics) {
    const freq = profile.topics.get(t) ?? 0;
    if (freq > 0) {
      const contribution = Math.min(1.5, 0.55 + 0.2 * Math.log2(1 + freq)) * viaTopic(t);
      topicOverlapScore += contribution;
      matchedTopicScores.set(t, (matchedTopicScores.get(t) ?? 0) + contribution + 2);
    } else if (profile.terms.has(t)) {
      const freqTerm = profile.terms.get(t) ?? 0;
      const contribution = Math.min(0.9, 0.35 + 0.12 * Math.log2(1 + freqTerm)) * viaTerm(t);
      topicOverlapScore += contribution;
      matchedTopicScores.set(t, (matchedTopicScores.get(t) ?? 0) + contribution + 1);
    }
  }
  topicOverlapScore = Math.min(2.4, topicOverlapScore);

  let termOverlapScore = 0;
  for (const term of cand.terms) {
    if (matchedTopicScores.has(term)) continue;
    const topicFreq = profile.topics.get(term) ?? 0;
    const termFreq = profile.terms.get(term) ?? 0;
    if (topicFreq > 0) {
      const contribution = Math.min(0.9, 0.38 + 0.14 * Math.log2(1 + topicFreq)) * viaTopic(term);
      termOverlapScore += contribution;
      matchedTopicScores.set(term, contribution + 1.2);
    } else if (termFreq > 0) {
      const contribution = Math.min(0.65, 0.24 + 0.1 * Math.log2(1 + termFreq)) * viaTerm(term);
      termOverlapScore += contribution;
      matchedTopicScores.set(term, contribution);
    }
  }
  termOverlapScore = Math.min(1.3, termOverlapScore);

  for (const kw of matchedPreferKeywords) {
    const canon = canonicalizeTopic(kw, opts.stripCuratedNoise) ?? kw;
    if (canon && !matchedTopicScores.has(canon)) {
      matchedTopicScores.set(canon, 0.9);
    }
  }

  // Drop redundant sub-token if a compound topic containing it is already listed (e.g. "self-hosted" -> drop "hosted")
  const compoundParts = new Set<string>();
  for (const label of matchedTopicScores.keys()) {
    if (!label.includes("-")) continue;
    for (const part of label.split("-")) compoundParts.add(part);
  }
  const matchedTopics = Array.from(matchedTopicScores.entries())
    .filter(([label]) => !compoundParts.has(label))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([label]) => label);

  const simRepoScore =
    similarLibraryRepos.length > 0
      ? Math.min(1.2, similarLibraryRepos[0].score * 0.18) *
        recencyScale(profile.recency?.repos.get(similarLibraryRepos[0].repo))
      : 0;
  const preferRuleScore = matchedSubstantivePreferHits > 0 ? 0.65 : 0;

  const hasSubstantiveMatch =
    topicOverlapScore > 0 || termOverlapScore > 0 || simRepoScore > 0 || preferRuleScore > 0;

  if (!memoryBoost && hasSubstantiveMatch && languageOnlyBoost) {
    memoryBoost = languageOnlyBoost;
  }

  const langWeight = cand.language ? (profile.languages.get(cand.language) ?? 0) : 0;
  const langBonus =
    hasSubstantiveMatch && langWeight > 0 ? 0.25 * Math.min(1, langWeight / 3) : 0;

  const contentScore = hasSubstantiveMatch
    ? topicOverlapScore + termOverlapScore + simRepoScore + preferRuleScore + langBonus
    : 0;

  let matchKind: "topic" | "similar_repo" | "memory" = "topic";
  if (matchedSubstantivePreferHits > 0 && similarLibraryRepos.length === 0 && topicOverlapScore === 0) {
    matchKind = "memory";
  } else if (similarLibraryRepos.length > 0 && (similarLibraryRepos[0].score >= 3 || topicOverlapScore === 0)) {
    matchKind = "similar_repo";
  } else if (matchedTopics.length > 0) {
    matchKind = "topic";
  } else if (similarLibraryRepos.length > 0) {
    matchKind = "similar_repo";
  } else {
    matchKind = "memory";
  }

  return {
    contentScore,
    matchedTopics,
    because: similarLibraryRepos.map((x) => x.repo),
    matchKind,
    memoryBoost,
    memoryFactor,
  };
}

function computeFreshnessFactor(pushedAt: string, latestStarredAt: string, now: Date): number {
  const nowMs = now.getTime();
  let factor = 1.0;

  if (pushedAt) {
    const pushedMs = Date.parse(pushedAt);
    if (Number.isFinite(pushedMs)) {
      const daysSincePush = Math.max(0, (nowMs - pushedMs) / MS_PER_DAY);
      if (daysSincePush > STALE_DEMOTION_DAYS) factor = STALE_DEMOTION_FACTOR;
      else if (daysSincePush <= 30) factor = 1.15;
      else if (daysSincePush <= 90) factor = 1.05;
      else if (daysSincePush <= 180) factor = 0.95;
      else if (daysSincePush <= 365) factor = 0.85;
      else factor = 0.72;
    }
  }

  if (latestStarredAt) {
    const starredMs = Date.parse(latestStarredAt);
    if (Number.isFinite(starredMs)) {
      const daysSinceStar = Math.max(0, (nowMs - starredMs) / MS_PER_DAY);
      if (daysSinceStar <= 14) factor *= 1.08;
      else if (daysSinceStar <= 45) factor *= 1.03;
    }
  }

  return factor;
}

function computeNoveltyFactor(repo: Repo, now: Date): number {
  const stars = starsOf(repo);
  const createdMs = repo.createdAt ? Date.parse(repo.createdAt) : NaN;
  const ageYears = Number.isFinite(createdMs)
    ? Math.max(0, (now.getTime() - createdMs) / (MS_PER_DAY * 365))
    : 2;

  // Gently dampen mega-famous legacy staples so modern, discoverable tools rise
  if (stars > 80_000 && ageYears > 3) return 0.45;
  if (stars > 35_000 && ageYears > 5) return 0.58;
  if (ageYears > 8 && stars > 10_000) return 0.62;
  if (ageYears <= 1.0) return 1.18;
  if (ageYears <= 2.0) return 1.08;
  return 1.0;
}

export interface TasteDiffOptions {
  excludeRepos?: Set<string>;
  sinceIso?: string | null;
  personalPatterns?: string[] | null;
  excludePersonal?: boolean;
  excludeCuratedLists?: boolean;
  excludeImpractical?: boolean;
  minShared?: number;
  repos?: Record<string, Repo>;
  tasteMemory?: TasteMemory;
  keptRepos?: Set<string>;
  /** Prebuilt/cached interest profile; when supplied it replaces the profile build stage. */
  profile?: UserInterestProfile;
  /** Optional version for the internal profile cache (invalidate when catalog/library version changes). */
  profileVersion?: string | number;
  /** Repo -> ISO keep/star time, merged with `me` star events (latest wins). */
  signalTimestamps?: Record<string, string>;
  now?: Date;
}

interface DiversityItem {
  repo: string;
  score: number;
}

interface DiversityCandidate<T extends DiversityItem> {
  item: T;
  topic: string;
  owner: string;
  baseScore: number;
  score: number;
  pos: number;
}

interface DiversitySegmentNode<T extends DiversityItem> {
  /** Best candidate in this segment. */
  first: DiversityCandidate<T> | null;
  /** Best candidate whose primary topic differs from `first.topic`. */
  second: DiversityCandidate<T> | null;
  /** Pending uniform owner-factor applied to all leaves of this segment. */
  lazyFactor: number | null;
}

function scaleDiversityCandidate<T extends DiversityItem>(
  cand: DiversityCandidate<T> | null,
  factor: number,
): DiversityCandidate<T> | null {
  if (!cand) return null;
  return { ...cand, score: cand.baseScore * factor };
}

/**
 * Reorders a ranked list so that consecutive entries from the same owner, or the
 * same primary topic, are progressively demoted. The first two items of an owner
 * keep their original score; the third and beyond are multiplied by 0.65^(n-1).
 * A 4th+ consecutive item sharing the previous primary topic is multiplied by 0.8.
 *
 * Implemented with a segment tree (O(n log n)) instead of rescanning/splicing the
 * remaining list on every pick. Each node tracks the best candidate under the
 * current owner penalties plus the best candidate from a different primary topic,
 * which is all that is needed to apply the single-topic penalty at selection time.
 */
export function rerankByOwnerTopicDiversity<T extends DiversityItem>(
  items: T[],
  getPrimaryTopic: (item: T) => string,
  round: (n: number) => number,
  tieBreak?: (a: T, b: T) => number,
): T[] {
  if (items.length <= 2) return items;

  const tieCompare = tieBreak ?? ((a: T, b: T) => a.repo.localeCompare(b.repo));
  const isBetter = (a: DiversityCandidate<T>, b: DiversityCandidate<T>): boolean =>
    a.score !== b.score ? a.score > b.score : tieCompare(a.item, b.item) < 0;

  const cloned = items.map((item) => ({ ...item })) as T[];
  const n = cloned.length;
  const topics: string[] = new Array(n);
  const owners: string[] = new Array(n);
  for (let i = 0; i < n; i++) {
    topics[i] = getPrimaryTopic(cloned[i]);
    owners[i] = (cloned[i].repo.split("/", 2)[0] ?? "").toLowerCase();
  }

  // Lay out leaves grouped by owner so an owner's penalty is one contiguous range update.
  const ownerItems = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const list = ownerItems.get(owners[i]);
    if (list) list.push(i);
    else ownerItems.set(owners[i], [i]);
  }
  const orderedIndices: number[] = [];
  const ownerRange = new Map<string, [number, number]>();
  for (const [owner, list] of ownerItems) {
    const start = orderedIndices.length;
    for (const idx of list) orderedIndices.push(idx);
    ownerRange.set(owner, [start, orderedIndices.length]);
  }

  let size = 1;
  while (size < n) size <<= 1;
  const tree: Array<DiversitySegmentNode<T>> = new Array(2 * size);
  for (let i = 0; i < 2 * size; i++) {
    tree[i] = { first: null, second: null, lazyFactor: null };
  }
  for (let pos = 0; pos < n; pos++) {
    const originalIdx = orderedIndices[pos];
    const item = cloned[originalIdx];
    const baseScore = item.score;
    tree[size + pos] = {
      first: {
        item,
        topic: topics[originalIdx],
        owner: owners[originalIdx],
        baseScore,
        score: baseScore,
        pos,
      },
      second: null,
      lazyFactor: null,
    };
  }

  const betterOffTopic = (
    best: DiversityCandidate<T> | null,
    cand: DiversityCandidate<T> | null,
    topic: string,
  ): DiversityCandidate<T> | null =>
    cand && cand.topic !== topic && (!best || isBetter(cand, best)) ? cand : best;

  const combine = (index: number): void => {
    const left = tree[index * 2];
    const right = tree[index * 2 + 1];
    // Candidates are never mutated (scaling copies them), so nodes can share them.
    let first = left.first;
    if (right.first && (!first || isBetter(right.first, first))) first = right.first;
    let second: DiversityCandidate<T> | null = null;
    if (first) {
      const topic = first.topic;
      second = betterOffTopic(second, left.first, topic);
      second = betterOffTopic(second, left.second, topic);
      second = betterOffTopic(second, right.first, topic);
      second = betterOffTopic(second, right.second, topic);
    }
    const node = tree[index];
    node.first = first;
    node.second = second;
    node.lazyFactor = null;
  };

  for (let index = size - 1; index >= 1; index--) combine(index);

  const applyFactor = (index: number, factor: number): void => {
    const node = tree[index];
    node.lazyFactor = factor;
    node.first = scaleDiversityCandidate(node.first, factor);
    node.second = scaleDiversityCandidate(node.second, factor);
  };

  const push = (index: number): void => {
    const node = tree[index];
    if (node.lazyFactor === null) return;
    applyFactor(index * 2, node.lazyFactor);
    applyFactor(index * 2 + 1, node.lazyFactor);
    node.lazyFactor = null;
  };

  const applyRange = (
    index: number,
    nl: number,
    nr: number,
    ql: number,
    qr: number,
    factor: number,
  ): void => {
    if (qr <= nl || nr <= ql) return;
    if (ql <= nl && nr <= qr) {
      applyFactor(index, factor);
      return;
    }
    push(index);
    const mid = (nl + nr) >> 1;
    applyRange(index * 2, nl, mid, ql, qr, factor);
    applyRange(index * 2 + 1, mid, nr, ql, qr, factor);
    combine(index);
  };

  const deactivate = (index: number, nl: number, nr: number, pos: number): void => {
    if (nr - nl === 1) {
      tree[index] = { first: null, second: null, lazyFactor: null };
      return;
    }
    push(index);
    const mid = (nl + nr) >> 1;
    if (pos < mid) deactivate(index * 2, nl, mid, pos);
    else deactivate(index * 2 + 1, mid, nr, pos);
    combine(index);
  };

  const selected: T[] = [];
  const ownerCounts = new Map<string, number>();
  let lastPrimaryTopic = "";
  let consecutiveTopicRun = 0;

  for (let step = 0; step < n; step++) {
    const root = tree[1];
    const first = root.first;
    if (!first) break;

    let chosenCand = first;
    let bestEffectiveScore = first.score;
    if (first.topic && first.topic === lastPrimaryTopic && consecutiveTopicRun >= 3) {
      const penalizedScore = first.score * 0.8;
      const alt = root.second;
      if (
        alt &&
        (alt.score > penalizedScore ||
          (alt.score === penalizedScore && tieCompare(alt.item, first.item) < 0))
      ) {
        chosenCand = alt;
        bestEffectiveScore = alt.score;
      } else {
        chosenCand = first;
        bestEffectiveScore = penalizedScore;
      }
    }

    const chosen = chosenCand.item;
    chosen.score = round(bestEffectiveScore);
    selected.push(chosen);
    deactivate(1, 0, size, chosenCand.pos);

    const nextCount = (ownerCounts.get(chosenCand.owner) ?? 0) + 1;
    ownerCounts.set(chosenCand.owner, nextCount);
    const nextPenalty = nextCount >= 2 ? Math.pow(0.65, nextCount - 1) : 1.0;
    const range = ownerRange.get(chosenCand.owner);
    if (range) applyRange(1, 0, size, range[0], range[1], nextPenalty);

    const chosenTopic = chosenCand.topic;
    if (chosenTopic && chosenTopic === lastPrimaryTopic) {
      consecutiveTopicRun++;
    } else {
      lastPrimaryTopic = chosenTopic;
      consecutiveTopicRun = chosenTopic ? 1 : 0;
    }
  }

  return selected;
}

function rerankTasteItemsForDiversity(
  items: TasteItem[],
  repos?: Record<string, Repo>,
): TasteItem[] {
  if (items.length <= 2) return items;

  const getPrimaryTopic = (item: TasteItem): string => {
    if (item.matchedTopics.length > 0) return item.matchedTopics[0].toLowerCase();
    const raw = topicsOf(ownEntry(repos, item.repo))[0];
    return raw ? raw.trim().toLowerCase() : "";
  };

  return rerankByOwnerTopicDiversity(
    items,
    getPrimaryTopic,
    (n) => Math.round(n * 10000) / 10000,
    (a, b) =>
      a.logins.length === b.logins.length
        ? a.repo.localeCompare(b.repo)
        : b.logins.length - a.logins.length,
  );
}

export function computeTasteDiff(
  events: StarEvent[],
  me: string,
  tastemakers: Tastemaker[],
  opts: TasteDiffOptions = {},
): { items: TasteItem[]; affinities: Affinity[]; myRepos: Set<string>; mySignalRepos: Set<string> } {
  const myRepos = new Set<string>();
  const mySignalRepos = new Set<string>();
  const starsByLogin = new Map<string, Set<string>>();
  const latestEventByRepo = new Map<string, string>();
  // No prototype, so a repo named "__proto__" is stored like any other.
  const signalTimestamps: Record<string, string> = Object.assign(
    Object.create(null),
    opts.signalTimestamps,
  );
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const excludeImpractical = opts.excludeImpractical ?? true;
  const now = opts.now ?? new Date();
  const curatedByRepo = new Map<string, boolean>();
  const isSkippedCurated = (repo: string): boolean => {
    if (!excludeCuratedLists) return false;
    let curated = curatedByRepo.get(repo);
    if (curated === undefined) {
      curated = isCuratedListRepo(repo, ownEntry(opts.repos, repo));
      curatedByRepo.set(repo, curated);
    }
    return curated;
  };
  const meKey = me.toLowerCase();

  const tastemakerByLower = new Map<string, Tastemaker>();
  for (const t of tastemakers) {
    if (me && t.login.toLowerCase() === meKey) continue;
    tastemakerByLower.set(t.login.toLowerCase(), t);
  }
  const weights = new Map(Array.from(tastemakerByLower.values()).map((t) => [t.login, safeWeight(t.weight)]));

  for (const ev of events) {
    if (!hasEventKeys(ev)) continue;
    const loginKey = ev.login.toLowerCase();
    if (me && loginKey === meKey) {
      myRepos.add(ev.repo);
      const seenAt = signalTimestamps[ev.repo];
      signalTimestamps[ev.repo] = laterTimestamp(
        isParsableTimestamp(seenAt) ? seenAt : undefined,
        ev.starredAt,
      );
      if (!isSkippedCurated(ev.repo)) {
        mySignalRepos.add(ev.repo);
      }
      continue;
    }
    const tm = tastemakerByLower.get(loginKey);
    if (!tm) continue;
    if (isSkippedCurated(ev.repo)) continue;
    let set = starsByLogin.get(tm.login);
    if (!set) {
      set = new Set<string>();
      starsByLogin.set(tm.login, set);
    }
    set.add(ev.repo);
    latestEventByRepo.set(ev.repo, laterTimestamp(latestEventByRepo.get(ev.repo), ev.starredAt));
  }

  // Merge user-kept repos into signal set so explicit keep feedback informs affinity & cold-start
  if (opts.keptRepos) {
    for (const repo of opts.keptRepos) {
      if (!isSkippedCurated(repo)) {
        mySignalRepos.add(repo);
      }
    }
  }

  const affinities: Affinity[] = [];
  if (mySignalRepos.size > 0) {
    const mySize = mySignalRepos.size;
    for (const [login, repos] of starsByLogin) {
      if (repos.size === 0) continue;
      let shared = 0;
      for (const r of repos) {
        if (mySignalRepos.has(r)) shared++;
      }
      if (shared < (opts.minShared ?? 1)) continue;
      // Bayesian shrinkage prevents tiny 1/2 overlaps from outranking substantive 10/300 overlaps
      const tmSize = repos.size;
      const shrunk =
        (shared / Math.sqrt((mySize + 5) * (tmSize + 10))) * (shared / (shared + 2));
      affinities.push({
        login,
        shared,
        total: tmSize,
        score: shrunk * (weights.get(login) ?? 1.0),
      });
    }
    affinities.sort((a, b) => b.score - a.score);
  }

  const hasRepoCatalog = Boolean(opts.repos && Object.keys(opts.repos).length > 0);
  const baseProfile = hasRepoCatalog
    ? (opts.profile ??
      getCachedUserInterestProfile({
        signalRepos: mySignalRepos,
        keptRepos: opts.keptRepos,
        repos: opts.repos!,
        tasteMemory: opts.tasteMemory,
        excludeCuratedLists,
        version: opts.profileVersion,
      }))
    : null;
  // With no timestamp at all there is nothing to rank by age, so weights stay flat.
  const profile =
    baseProfile && Object.keys(signalTimestamps).length > 0
      ? applyProfileTimeDecay(baseProfile, signalTimestamps, now)
      : baseProfile;

  const hasColdStartIntent =
    Boolean(opts.keptRepos && opts.keptRepos.size > 0) ||
    Boolean(profile && profile.preferRules.length > 0) ||
    mySignalRepos.size > 0;

  const socialScoreByLogin = new Map<string, number>();
  const sourceLogins: string[] = [];

  if (affinities.length > 0) {
    for (const a of affinities) {
      socialScoreByLogin.set(a.login, a.score);
      sourceLogins.push(a.login);
    }
  } else if (hasRepoCatalog && hasColdStartIntent) {
    // Cold-start fallback: use base social prior (0.15 * weight) and rely on content matching
    for (const [login, repos] of starsByLogin) {
      if (repos.size === 0) continue;
      socialScoreByLogin.set(login, 0.15 * (weights.get(login) ?? 1.0));
      sourceLogins.push(login);
    }
  }

  const exclude = opts.excludeRepos ?? new Set<string>();
  const cand = new Map<string, string[]>();

  for (const login of sourceLogins) {
    const repos = starsByLogin.get(login);
    if (!repos) continue;
    const loginKey = login.toLowerCase();
    for (const repo of repos) {
      if (myRepos.has(repo) || opts.keptRepos?.has(repo) || exclude.has(repo) || isSkippedCurated(repo)) continue;
      if ((repo.split("/", 2)[0] ?? "").toLowerCase() === loginKey) continue;
      const latestAt = latestEventByRepo.get(repo) ?? "";
      if (opts.sinceIso && latestAt < opts.sinceIso) continue;
      const list = cand.get(repo);
      if (list) list.push(login);
      else cand.set(repo, [login]);
    }
  }

  const corpus = profile ? buildCorpusTables(opts.repos!, excludeCuratedLists) : undefined;

  const items: TasteItem[] = [];
  for (const [repo, logins] of cand) {
    const repoObj = ownEntry(opts.repos, repo);
    if ((opts.excludePersonal ?? true) && isPersonalRepo(repo, opts.personalPatterns, repoObj)) continue;
    if (excludeImpractical && isImpracticalRepo(repo, repoObj, now)) continue;

    logins.sort((a, b) => (socialScoreByLogin.get(b) ?? 0) - (socialScoreByLogin.get(a) ?? 0));
    const topSet = starsByLogin.get(logins[0]) ?? new Set<string>();
    const socialScore = logins.reduce((acc, l) => acc + (socialScoreByLogin.get(l) ?? 0), 0);
    const latestStarredAt = latestEventByRepo.get(repo) ?? "";

    if (repoObj && profile) {
      const contentMatch = evaluateContentMatch(repo, repoObj, profile, {
        stripCuratedNoise: excludeCuratedLists,
        tastemakerSharedRepos: topSet,
        corpusIdf: corpus?.idf,
        features: corpus?.features.get(repo),
      });

      // Strict Relevance Gate: never recommend an unrelated domain on social overlap alone
      if (contentMatch.contentScore <= 0) continue;

      const freshnessFactor = computeFreshnessFactor(repoObj.pushedAt, latestStarredAt, now);
      const noveltyFactor = computeNoveltyFactor(repoObj, now);
      const finalScore =
        socialScore *
        (0.4 + contentMatch.contentScore) *
        freshnessFactor *
        noveltyFactor *
        contentMatch.memoryFactor;

      items.push({
        repo,
        score: Math.round(finalScore * 10000) / 10000,
        logins,
        because: contentMatch.because,
        matchedTopics: contentMatch.matchedTopics,
        matchKind: contentMatch.matchKind,
        latestStarredAt,
        memoryBoost: contentMatch.memoryBoost,
      });
    } else if (!hasRepoCatalog) {
      // Fallback when caller omits repo metadata completely
      const sharedWithTop: string[] = [];
      for (const r of mySignalRepos) {
        if (topSet.has(r)) sharedWithTop.push(r);
      }
      sharedWithTop.sort();
      items.push({
        repo,
        score: Math.round(socialScore * 10000) / 10000,
        logins,
        because: sharedWithTop.slice(0, 2),
        matchedTopics: [],
        matchKind: "similar_repo",
        latestStarredAt,
      });
    }
  }

  items.sort((a, b) => (b.score - a.score) || (b.logins.length - a.logins.length) || a.repo.localeCompare(b.repo));
  const reranked = rerankTasteItemsForDiversity(items, opts.repos);
  return { items: reranked, affinities, myRepos, mySignalRepos };
}

export interface TrendingOptions {
  myRepos?: Set<string>;
  excludeRepos?: Set<string>;
  excludeCuratedLists?: boolean;
  excludeImpractical?: boolean;
  excludePersonal?: boolean;
  personalPatterns?: string[] | null;
  tasteMemory?: TasteMemory;
  keptRepos?: Set<string>;
  /** Prebuilt/cached interest profile; when supplied it replaces the profile build stage. */
  profile?: UserInterestProfile;
  /** Optional version for the internal profile cache (invalidate when catalog/library version changes). */
  profileVersion?: string | number;
  /** Repo -> ISO keep/star time for dual-timescale decay of the Tailored profile. */
  signalTimestamps?: Record<string, string>;
  now?: Date;
}

/**
 * Computes Global (full-network velocity) and Tailored (interest-aligned velocity)
 * rankings over a pool of rising/trending repository names.
 */
export function computeTrending(
  trendingRepoNames: Iterable<string>,
  repos: Record<string, Repo>,
  opts: TrendingOptions = {},
): { global: TrendingItem[]; tailored: TrendingItem[] } {
  const myRepos = opts.myRepos ?? new Set<string>();
  const excludeRepos = opts.excludeRepos ?? new Set<string>();
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  const excludeImpractical = opts.excludeImpractical ?? true;
  const excludePersonal = opts.excludePersonal ?? true;
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();

  const baseProfile =
    opts.profile ??
    getCachedUserInterestProfile({
      signalRepos: myRepos,
      keptRepos: opts.keptRepos,
      repos,
      tasteMemory: opts.tasteMemory,
      excludeCuratedLists,
      version: opts.profileVersion,
    });
  const profile = opts.signalTimestamps
    ? applyProfileTimeDecay(baseProfile, opts.signalTimestamps, now)
    : baseProfile;
  const corpus = buildCorpusTables(repos, excludeCuratedLists);

  const seen = new Set<string>();
  const global: TrendingItem[] = [];
  const tailored: TrendingItem[] = [];

  for (const repoName of trendingRepoNames) {
    if (seen.has(repoName)) continue;
    seen.add(repoName);

    if (myRepos.has(repoName) || excludeRepos.has(repoName)) continue;
    const repo = ownEntry(repos, repoName);
    if (!repo) continue;
    if (excludeCuratedLists && isCuratedListRepo(repoName, repo)) continue;
    if (excludePersonal && isPersonalRepo(repoName, opts.personalPatterns, repo)) continue;
    if (excludeImpractical && isImpracticalRepo(repoName, repo, now)) continue;

    const createdMs = repo.createdAt ? Date.parse(repo.createdAt) : NaN;
    const ageDays = Number.isFinite(createdMs)
      ? Math.max(1, Math.floor((nowMs - createdMs) / MS_PER_DAY))
      : 90;
    const stars = starsOf(repo);
    const rawVelocity = stars / (ageDays + 5);
    const starsPerDay = Math.round(rawVelocity * 10) / 10;

    const pushedMs = repo.pushedAt ? Date.parse(repo.pushedAt) : NaN;
    const daysSincePush = Number.isFinite(pushedMs)
      ? Math.max(0, (nowMs - pushedMs) / MS_PER_DAY)
      : 30;
    const momentumQuality =
      daysSincePush > STALE_DEMOTION_DAYS
        ? STALE_DEMOTION_FACTOR
        : daysSincePush <= 14
          ? 1.12
          : daysSincePush <= 45
            ? 1.04
            : daysSincePush <= 90
              ? 1.0
              : 0.85;

    const credibilityFactor = 0.65 + 0.15 * Math.log10(Math.max(10, stars));
    const globalScore = rawVelocity * momentumQuality * credibilityFactor;

    const contentMatch = evaluateContentMatch(repoName, repo, profile, {
      stripCuratedNoise: excludeCuratedLists,
      corpusIdf: corpus.idf,
      features: corpus.features.get(repoName),
    });

    // Global ranking is deliberately source-separated from the tailored feed:
    // it carries no user-interest signals, only network-wide velocity.
    global.push({
      repo: repoName,
      scope: "global",
      starsPerDay,
      ageDays,
      matchedTopics: [],
      because: [],
      score: Math.round(globalScore * 100) / 100,
    });

    if (contentMatch.contentScore > 0) {
      const tailoredScore =
        Math.pow(Math.max(1, rawVelocity), 0.65) *
        (0.3 + contentMatch.contentScore) *
        momentumQuality *
        contentMatch.memoryFactor;

      tailored.push({
        repo: repoName,
        scope: "tailored",
        starsPerDay,
        ageDays,
        matchedTopics: contentMatch.matchedTopics,
        because: contentMatch.because,
        memoryBoost: contentMatch.memoryBoost,
        score: Math.round(tailoredScore * 100) / 100,
      });
    }
  }

  global.sort(
    (a, b) => (b.score - a.score) || (b.starsPerDay - a.starsPerDay) || a.repo.localeCompare(b.repo),
  );
  tailored.sort(
    (a, b) => (b.score - a.score) || (b.starsPerDay - a.starsPerDay) || a.repo.localeCompare(b.repo),
  );

  // Diversity demotion runs per-list so Global and Tailored stay independently ordered.
  const globalReranked = rerankByOwnerTopicDiversity(
    global,
    (item) => {
      const raw = topicsOf(ownEntry(repos, item.repo))[0];
      return raw ? raw.trim().toLowerCase() : "";
    },
    (n) => Math.round(n * 100) / 100,
  );
  const tailoredReranked = rerankByOwnerTopicDiversity(
    tailored,
    (item) => item.matchedTopics[0]?.toLowerCase() ?? "",
    (n) => Math.round(n * 100) / 100,
  );

  return { global: globalReranked, tailored: tailoredReranked };
}

export function filterSuggestedPeople(
  suggestions: SuggestedPerson[],
  repos: Record<string, Repo> = {},
  excludeCuratedLists = true,
): SuggestedPerson[] {
  if (!excludeCuratedLists) return suggestions;
  return suggestions.map((person) => {
    const filteredShared = person.shared.filter(
      (repoName) => !isCuratedListRepo(repoName, ownEntry(repos, repoName)),
    );
    if (filteredShared.length === person.shared.length) return person;
    const removed = person.shared.length - filteredShared.length;
    return {
      ...person,
      shared: filteredShared,
      overlap: Math.max(0, person.overlap - removed),
    };
  });
}

export function computeLibraryHealth(
  myRepoNames: Iterable<string>,
  repos: Record<string, Repo>,
  staleDays = 365,
  now: Date = new Date(),
): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const nowMs = now.getTime();
  for (const name of myRepoNames) {
    const r = ownEntry(repos, name);
    if (!r) continue;
    const pushedMs = r.pushedAt ? Date.parse(r.pushedAt) : NaN;
    const daysSincePush = Number.isFinite(pushedMs) ? Math.max(0, Math.floor((nowMs - pushedMs) / MS_PER_DAY)) : 0;
    if (r.archived) {
      issues.push({ repo: name, kind: "archived", pushedAt: r.pushedAt, daysSincePush });
    } else if (Number.isFinite(pushedMs) && daysSincePush >= staleDays) {
      issues.push({ repo: name, kind: "stale", pushedAt: r.pushedAt, daysSincePush });
    }
  }
  issues.sort((a, b) => (a.kind === b.kind ? b.daysSincePush - a.daysSincePush : a.kind === "archived" ? -1 : 1));
  return issues;
}

export interface DistributionEntry {
  label: string;
  count: number;
  ratio: number;
}

export interface TasteFingerprintOptions {
  excludeCuratedLists?: boolean;
}

export function computeTasteFingerprint(
  repoNames: Iterable<string>,
  repos: Record<string, Repo>,
  opts: TasteFingerprintOptions = {},
): { languages: DistributionEntry[]; topics: DistributionEntry[]; total: number } {
  const langCount = new Map<string, number>();
  const topicCount = new Map<string, number>();
  const excludeCuratedLists = opts.excludeCuratedLists ?? true;
  let total = 0;

  for (const name of repoNames) {
    const r = ownEntry(repos, name);
    if (!r) continue;
    if (excludeCuratedLists && isCuratedListRepo(name, r)) continue;
    total++;
    if (r.language) {
      langCount.set(r.language, (langCount.get(r.language) ?? 0) + 1);
    }
    const seenTopics = new Set<string>();
    for (const t of topicsOf(r)) {
      const canon = canonicalizeTopic(t, excludeCuratedLists);
      if (!canon || seenTopics.has(canon)) continue;
      seenTopics.add(canon);
      topicCount.set(canon, (topicCount.get(canon) ?? 0) + 1);
    }
  }

  const toList = (m: Map<string, number>, limit: number): DistributionEntry[] =>
    Array.from(m.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit)
      .map(([label, count]) => ({
        label,
        count,
        ratio: total > 0 ? count / total : 0,
      }));

  return {
    languages: toList(langCount, 8),
    topics: toList(topicCount, 12),
    total,
  };
}
