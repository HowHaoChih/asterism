/**
 * Local auto-curation rules: declarative "if a starred repository looks like
 * this, suggest that" filters.
 *
 * The engine only suggests; applying a suggestion is up to the caller. Pure
 * TypeScript: no DOM, no I/O, and no function mutates its input. Text typed by
 * the user is only ever compared with set lookups and substring search, never
 * compiled into a regular expression.
 *
 * Two rules keep a damaged or half-understood rule from hitting too much:
 * - A malformed or unknown condition discards its whole rule. Dropping just the
 *   condition would widen what the rule matches.
 * - A condition on a fact that is not known (stars, push date, curator count)
 *   is undecided, and an undecided rule never matches, negated or not.
 */
import type { SupportedLocale } from "./i18n.ts";
import { isCuratedListRepo } from "./signals.ts";
import type { Repo } from "./types.ts";

const MS_PER_DAY = 86_400_000;

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/**
 * Serializable filter. Every field that is set must match (AND). Text is
 * compared ignoring case. A rule without any condition matches nothing.
 */
export interface CurationRuleCondition {
  languages?: string[];
  /** Inclusive bounds. */
  minStars?: number;
  maxStars?: number;
  /** At least one of these topics. */
  topicsAny?: string[];
  /** Every one of these topics. */
  topicsAll?: string[];
  /** Any of these as a substring of the full name, description, language or a topic. */
  keywordsAny?: string[];
  /** SPDX ids. */
  licenses?: string[];
  /** Needs `curatorCounts` in the context. */
  minCurators?: number;
  /** Last push at most / at least this many days ago, inclusive. */
  maxDaysSincePush?: number;
  minDaysSincePush?: number;
  archived?: boolean;
  /** When true, awesome-style lists never match. Not affected by `negate`. */
  excludeCuratedLists?: boolean;
  /** Matches when the conditions above, taken together, do not. */
  negate?: boolean;
}

export interface CurationRuleAction {
  addTags?: string[];
  /** Collection names. */
  addCollections?: string[];
  /** Exploration priority change, -30 to +30. */
  priorityDelta?: number;
  /** Marks the repository as a cleanup candidate. */
  flagCleanup?: boolean;
}

export interface CurationRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Later rules are skipped for a repository this rule matched. */
  stopOnMatch?: boolean;
  conditions: CurationRuleCondition;
  actions: CurationRuleAction;
}

/** A ready-made rule. `name` is English; `names` has one name per locale. */
export interface CurationRuleTemplate extends CurationRule {
  names: Record<SupportedLocale, string>;
}

/** The facts rules look at; every `Repo` qualifies. */
export type CurationRuleRepo = Pick<
  Repo,
  "fullName" | "description" | "language" | "topics" | "pushedAt" | "archived" | "license"
> & {
  /** Null when the repository metadata has not been synced. */
  stars: number | null;
};

export interface CurationRuleContext {
  /** Reference time of the push conditions. Default: the current time. Pass it for reproducible results. */
  now?: Date | number;
  /**
   * Number of followed curators who starred a repository, keyed by full name
   * (as spelled by the repository, or lowercase). A repository that is not
   * listed has none; without this field `minCurators` cannot be decided.
   */
  curatorCounts?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
}

export interface CurationRuleMatchResult {
  /** In rule order. */
  matchedRuleIds: string[];
  /** Unique ignoring case, sorted. */
  addTags: string[];
  addCollections: string[];
  /** Sum over the matched rules, limited to -30..+30. */
  priorityDelta: number;
  flagCleanup: boolean;
}

export interface CurationRulePreview {
  ruleId: string;
  ruleName: string;
  enabled: boolean;
  /** Repositories the rule matched; one stopped by an earlier rule is not counted. */
  matchCount: number;
  /** Full names of the first few matches, in library order. */
  sampleRepos: string[];
}

export interface CurationDistributionEntry {
  name: string;
  /** Repositories it is suggested for. */
  count: number;
}

export interface CurationBatchPreview {
  totalRepos: number;
  /** Matched by at least one rule. */
  matchedRepos: number;
  /** Would get at least one suggestion; a rule without actions affects nothing. */
  affectedRepos: number;
  cleanupRepos: number;
  /** Repositories whose total priority change is positive / negative. */
  boostedRepos: number;
  demotedRepos: number;
  /** One entry per valid rule, in rule order, disabled ones included. */
  rules: CurationRulePreview[];
  /** Most frequent first. */
  tags: CurationDistributionEntry[];
  collections: CurationDistributionEntry[];
}

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

export const MAX_CURATION_RULES = 100;
export const MAX_CURATION_PRIORITY_DELTA = 30;
/** Values per condition list. A longer list discards the rule. */
export const MAX_CURATION_CONDITION_VALUES = 100;
/** Tags or collections per rule. Further ones are dropped. */
export const MAX_CURATION_ACTION_VALUES = 20;
export const CURATION_PREVIEW_SAMPLE_SIZE = 5;

/** Raw entries looked at while searching for valid ones. */
const MAX_SCANNED_ENTRIES = 1_000;
const MAX_VALUE_LENGTH = 100;
const MAX_NAME_LENGTH = 80;
/** GitHub caps descriptions far below this; it bounds the search in imported data. */
const MAX_DESCRIPTION_LENGTH = 2_000;

const UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/* ------------------------------------------------------------------ *
 * Normalizing
 * ------------------------------------------------------------------ */

type UnknownRecord = Record<string, unknown>;

const LIST_CONDITIONS = ["languages", "topicsAny", "topicsAll", "keywordsAny", "licenses"] as const;
const NUMBER_CONDITIONS = [
  "minStars",
  "maxStars",
  "minCurators",
  "maxDaysSincePush",
  "minDaysSincePush",
] as const;
const BOOLEAN_CONDITIONS = ["archived", "excludeCuratedLists", "negate"] as const;
const CONDITION_KEYS: ReadonlySet<string> = new Set([
  ...LIST_CONDITIONS,
  ...NUMBER_CONDITIONS,
  ...BOOLEAN_CONDITIONS,
]);

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Own properties only, so a polluted prototype cannot supply values. */
function own(record: UnknownRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function fold(value: string): string {
  return value.toLowerCase();
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Null when malformed. Blank values are ignored, repeated ones merged. */
function readConditionList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_CURATION_CONDITION_VALUES) return null;
  const values = new Map<string, string>();
  for (const entry of raw as unknown[]) {
    if (typeof entry !== "string" || entry.length > MAX_VALUE_LENGTH) return null;
    const text = cleanText(entry);
    if (text && !values.has(fold(text))) values.set(fold(text), text);
  }
  return [...values.values()];
}

/** Null when any condition is malformed, unknown or contradicts another one. */
function normalizeConditions(raw: unknown): CurationRuleCondition | null {
  if (!isRecord(raw)) return null;
  if (Object.keys(raw).some((key) => !CONDITION_KEYS.has(key))) return null;
  const out: CurationRuleCondition = {};
  for (const key of LIST_CONDITIONS) {
    const value = own(raw, key);
    if (value === undefined) continue;
    const list = readConditionList(value);
    if (!list) return null;
    if (list.length > 0) out[key] = list;
  }
  for (const key of NUMBER_CONDITIONS) {
    const value = own(raw, key);
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
    out[key] = value;
  }
  for (const key of BOOLEAN_CONDITIONS) {
    const value = own(raw, key);
    if (value === undefined) continue;
    if (typeof value !== "boolean") return null;
    out[key] = value;
  }
  // An empty range matches nothing, but would match everything once negated.
  if ((out.minStars ?? 0) > (out.maxStars ?? Infinity)) return null;
  if ((out.minDaysSincePush ?? 0) > (out.maxDaysSincePush ?? Infinity)) return null;
  return out;
}

/** Unlike a condition, an unusable label can be dropped: the rule then only does less. */
function readActionLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const labels = new Map<string, string>();
  for (const entry of raw.slice(0, MAX_SCANNED_ENTRIES) as unknown[]) {
    if (labels.size >= MAX_CURATION_ACTION_VALUES) break;
    if (typeof entry !== "string" || entry.length > MAX_VALUE_LENGTH) continue;
    const text = cleanText(entry);
    const key = fold(text);
    if (text && !UNSAFE_KEYS.has(key) && !labels.has(key)) labels.set(key, text);
  }
  return [...labels.values()];
}

function clampPriority(value: number): number {
  return Math.max(-MAX_CURATION_PRIORITY_DELTA, Math.min(MAX_CURATION_PRIORITY_DELTA, value));
}

function normalizeActions(raw: unknown): CurationRuleAction | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const addTags = readActionLabels(own(raw, "addTags"));
  const addCollections = readActionLabels(own(raw, "addCollections"));
  const delta = own(raw, "priorityDelta");
  return {
    ...(addTags.length > 0 && { addTags }),
    ...(addCollections.length > 0 && { addCollections }),
    ...(typeof delta === "number" &&
      Number.isFinite(delta) &&
      delta !== 0 && { priorityDelta: clampPriority(delta) }),
    ...(own(raw, "flagCleanup") === true && { flagCleanup: true }),
  };
}

function normalizeRule(raw: unknown): CurationRule | null {
  try {
    if (!isRecord(raw)) return null;
    const id = own(raw, "id");
    if (typeof id !== "string" || !/^[\w:.-]{1,64}$/.test(id) || UNSAFE_KEYS.has(id)) return null;
    const conditions = normalizeConditions(own(raw, "conditions"));
    const actions = normalizeActions(own(raw, "actions"));
    if (!conditions || !actions) return null;
    const rawName = own(raw, "name");
    const name =
      typeof rawName === "string"
        ? Array.from(cleanText(rawName.slice(0, MAX_SCANNED_ENTRIES)))
            .slice(0, MAX_NAME_LENGTH)
            .join("")
            .trim()
        : "";
    return {
      id,
      name: name || id,
      enabled: own(raw, "enabled") === true,
      ...(own(raw, "stopOnMatch") === true && { stopOnMatch: true }),
      conditions,
      actions,
    };
  } catch {
    // A throwing getter or proxy must not take the other rules down.
    return null;
  }
}

/**
 * Reads rules from storage, an import or a sync payload. Invalid rules are
 * dropped one by one, unknown fields outside `conditions` are ignored, and of
 * several rules with the same id the first one wins.
 */
export function normalizeCurationRules(input: unknown): CurationRule[] {
  if (!Array.isArray(input)) return [];
  const rules = new Map<string, CurationRule>();
  for (const entry of input.slice(0, MAX_SCANNED_ENTRIES) as unknown[]) {
    if (rules.size >= MAX_CURATION_RULES) break;
    const rule = normalizeRule(entry);
    if (rule && !rules.has(rule.id)) rules.set(rule.id, rule);
  }
  return [...rules.values()];
}

/* ------------------------------------------------------------------ *
 * Matching
 * ------------------------------------------------------------------ */

/** Undefined: the repository fact is not known. */
type Verdict = boolean | undefined;

const PAIR_SLOTS = 4_096;

function pairSlot(text: string, index: number): number {
  return (text.charCodeAt(index) * 31 + text.charCodeAt(index + 1)) & (PAIR_SLOTS - 1);
}

/**
 * Remembers which character pairs occur in the current text. A keyword with a
 * pair that does not occur cannot be a substring, which spares most searches.
 * Slots may collide, so a positive answer still needs the real search.
 */
class PairFilter {
  private readonly slots = new Uint32Array(PAIR_SLOTS);
  private generation = 0;

  load(text: string): void {
    this.generation++;
    for (let i = 0; i < text.length - 1; i++) this.slots[pairSlot(text, i)] = this.generation;
  }

  mayContain(keywordSlots: readonly number[]): boolean {
    for (const slot of keywordSlots) {
      if (this.slots[slot] !== this.generation) return false;
    }
    return true;
  }
}

interface Keyword {
  text: string;
  slots: number[];
}

function compileKeyword(value: string): Keyword {
  const text = fold(value);
  return { text, slots: Array.from({ length: text.length - 1 }, (_, i) => pairSlot(text, i)) };
}

interface ResolvedContext {
  nowMs: number;
  /** Shared by the repositories of one call; holds the one being evaluated. */
  pairs: PairFilter;
  curatorsOf: (fullName: string) => number | undefined;
}

function resolveContext(context: CurationRuleContext | undefined): ResolvedContext {
  const now = context?.now ?? Date.now();
  const counts = context?.curatorCounts;
  const lookup = (key: string): number | undefined => {
    if (counts instanceof Map) return counts.get(key) as number | undefined;
    const record = counts as Readonly<Record<string, number>>;
    return Object.hasOwn(record, key) ? record[key] : undefined;
  };
  return {
    nowMs: typeof now === "number" ? now : now.getTime(),
    pairs: new PairFilter(),
    curatorsOf: (fullName) => {
      if (!counts) return undefined;
      const count = lookup(fullName) ?? lookup(fold(fullName)) ?? 0;
      return Number.isFinite(count) ? count : undefined;
    },
  };
}

function foldedText(value: unknown): string {
  return typeof value === "string" ? fold(value.trim()) : "";
}

/** Facts of one repository, folded once and shared by all rules. The costly ones are lazy. */
class RepoFacts {
  readonly language: string;
  readonly license: string;
  readonly topics: readonly string[];
  readonly stars: number | undefined;
  readonly archived: Verdict;
  readonly daysSincePush: number | undefined;
  private haystackCache: string | undefined;
  private curatedCache: boolean | undefined;
  private readonly repo: CurationRuleRepo;
  private readonly context: ResolvedContext;

  constructor(repo: CurationRuleRepo, context: ResolvedContext) {
    this.repo = repo;
    this.context = context;
    this.language = foldedText(repo.language);
    this.license = foldedText(repo.license);
    this.topics = Array.isArray(repo.topics) ? repo.topics.map(foldedText) : [];
    this.stars =
      typeof repo.stars === "number" && Number.isFinite(repo.stars) ? repo.stars : undefined;
    this.archived = typeof repo.archived === "boolean" ? repo.archived : undefined;
    const days = (context.nowMs - Date.parse(repo.pushedAt)) / MS_PER_DAY;
    // A push "in the future" is clock skew.
    this.daysSincePush = Number.isFinite(days) ? Math.max(0, days) : undefined;
  }

  get curators(): number | undefined {
    return this.context.curatorsOf(this.repo.fullName);
  }

  /** Whether any keyword occurs in the name, description, language or topics. */
  mentions(keywords: readonly Keyword[]): boolean {
    const { pairs } = this.context;
    if (this.haystackCache === undefined) {
      // Keywords contain no line breaks, so none can match across two fields.
      this.haystackCache = [
        fold(this.repo.fullName),
        foldedText(this.repo.description).slice(0, MAX_DESCRIPTION_LENGTH),
        this.language,
        ...this.topics,
      ].join("\n");
      pairs.load(this.haystackCache);
    }
    for (const { text, slots } of keywords) {
      if (pairs.mayContain(slots) && this.haystackCache.includes(text)) return true;
    }
    return false;
  }

  get isCuratedList(): boolean {
    if (this.curatedCache === undefined) {
      const { fullName, description } = this.repo;
      this.curatedCache = isCuratedListRepo(fullName, {
        topics: this.topics,
        description:
          typeof description === "string" ? description.slice(0, MAX_DESCRIPTION_LENGTH) : "",
      } as Repo);
    }
    return this.curatedCache;
  }
}

type Check = (facts: RepoFacts) => Verdict;

function atLeast(value: number | undefined, bound: number): Verdict {
  return value === undefined ? undefined : value >= bound;
}

function atMost(value: number | undefined, bound: number): Verdict {
  return value === undefined ? undefined : value <= bound;
}

/** Expects normalized conditions. Cheap checks come first, text search last. */
function compileConditions(conditions: CurationRuleCondition): (facts: RepoFacts) => boolean {
  const checks: Check[] = [];
  const { minStars, maxStars, minCurators, maxDaysSincePush, minDaysSincePush, archived } =
    conditions;
  if (archived !== undefined) {
    checks.push((f) => (f.archived === undefined ? undefined : f.archived === archived));
  }
  if (minStars !== undefined) checks.push((f) => atLeast(f.stars, minStars));
  if (maxStars !== undefined) checks.push((f) => atMost(f.stars, maxStars));
  if (minDaysSincePush !== undefined) {
    checks.push((f) => atLeast(f.daysSincePush, minDaysSincePush));
  }
  if (maxDaysSincePush !== undefined) {
    checks.push((f) => atMost(f.daysSincePush, maxDaysSincePush));
  }
  if (conditions.languages) {
    const languages = new Set(conditions.languages.map(fold));
    checks.push((f) => languages.has(f.language));
  }
  if (conditions.licenses) {
    const licenses = new Set(conditions.licenses.map(fold));
    checks.push((f) => licenses.has(f.license));
  }
  if (minCurators !== undefined) checks.push((f) => atLeast(f.curators, minCurators));
  if (conditions.topicsAny) {
    const topics = new Set(conditions.topicsAny.map(fold));
    checks.push((f) => f.topics.some((topic) => topics.has(topic)));
  }
  if (conditions.topicsAll) {
    const topics = conditions.topicsAll.map(fold);
    checks.push((f) => topics.every((topic) => f.topics.includes(topic)));
  }
  if (conditions.keywordsAny) {
    const keywords = conditions.keywordsAny.map(compileKeyword);
    checks.push((f) => f.mentions(keywords));
  }

  const excludeCuratedLists = conditions.excludeCuratedLists === true;
  const negate = conditions.negate === true;
  if (checks.length === 0) {
    return (facts) => excludeCuratedLists && !negate && !facts.isCuratedList;
  }
  return (facts) => {
    let verdict: Verdict = true;
    for (const check of checks) {
      const result = check(facts);
      if (result === false) {
        verdict = false;
        break;
      }
      if (result === undefined) verdict = undefined;
    }
    if (verdict !== !negate) return false;
    return !(excludeCuratedLists && facts.isCuratedList);
  };
}

interface CompiledRule {
  rule: CurationRule;
  matches: (facts: RepoFacts) => boolean;
  /** Indices into the label lists of the rule set. */
  tags: number[];
  collections: number[];
}

/** Labels of all enabled rules, unique ignoring case; the first spelling is kept. */
class LabelTable {
  readonly names: string[] = [];
  private readonly indices = new Map<string, number>();

  add(name: string): number {
    const key = fold(name);
    let index = this.indices.get(key);
    if (index === undefined) {
      index = this.names.length;
      this.names.push(name);
      this.indices.set(key, index);
    }
    return index;
  }
}

interface CompiledRuleSet {
  /** Enabled rules only. */
  active: CompiledRule[];
  tagNames: string[];
  collectionNames: string[];
}

function compileRules(rules: readonly CurationRule[]): CompiledRuleSet {
  const tags = new LabelTable();
  const collections = new LabelTable();
  const active = rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({
      rule,
      matches: compileConditions(rule.conditions),
      tags: (rule.actions.addTags ?? []).map((name) => tags.add(name)),
      collections: (rule.actions.addCollections ?? []).map((name) => collections.add(name)),
    }));
  return { active, tagNames: tags.names, collectionNames: collections.names };
}

function matchingRules(facts: RepoFacts, active: readonly CompiledRule[]): CompiledRule[] {
  const matched: CompiledRule[] = [];
  for (const compiled of active) {
    if (!compiled.matches(facts)) continue;
    matched.push(compiled);
    if (compiled.rule.stopOnMatch) break;
  }
  return matched;
}

function totalPriority(matched: readonly CompiledRule[]): number {
  let sum = 0;
  for (const { rule } of matched) sum += rule.actions.priorityDelta ?? 0;
  return clampPriority(sum);
}

/** Independent of the runtime locale. */
function compareText(a: string, b: string): number {
  const x = fold(a);
  const y = fold(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function isUsableRepo(repo: unknown): repo is CurationRuleRepo {
  return isRecord(repo) && typeof repo.fullName === "string" && repo.fullName.trim() !== "";
}

/** False for a disabled or invalid rule. */
export function matchesCurationRule(
  repo: CurationRuleRepo,
  rule: CurationRule,
  context?: CurationRuleContext,
): boolean {
  const normalized = normalizeRule(rule);
  if (!normalized?.enabled || !isUsableRepo(repo)) return false;
  return compileConditions(normalized.conditions)(new RepoFacts(repo, resolveContext(context)));
}

/**
 * Applies the rules in order to one repository. For a whole library use
 * `previewCurationRulesBatch`, which prepares the rules only once.
 */
export function evaluateCurationRulesForRepo(
  repo: CurationRuleRepo,
  rules: readonly CurationRule[],
  context?: CurationRuleContext,
): CurationRuleMatchResult {
  const { active, tagNames, collectionNames } = compileRules(normalizeCurationRules(rules));
  const matched = isUsableRepo(repo)
    ? matchingRules(new RepoFacts(repo, resolveContext(context)), active)
    : [];
  const labels = (indices: number[], names: string[]) =>
    [...new Set(indices)].map((index) => names[index]!).sort(compareText);
  return {
    matchedRuleIds: matched.map(({ rule }) => rule.id),
    addTags: labels(matched.flatMap((m) => m.tags), tagNames),
    addCollections: labels(matched.flatMap((m) => m.collections), collectionNames),
    priorityDelta: totalPriority(matched),
    flagCleanup: matched.some(({ rule }) => rule.actions.flagCleanup === true),
  };
}

/** Counts each label at most once per repository. */
class LabelCounter {
  private readonly counts: number[];
  private readonly lastRepo: number[];
  private readonly names: readonly string[];

  constructor(names: readonly string[]) {
    this.names = names;
    this.counts = names.map(() => 0);
    this.lastRepo = names.map(() => -1);
  }

  add(indices: readonly number[], repoIndex: number): void {
    for (const index of indices) {
      if (this.lastRepo[index] === repoIndex) continue;
      this.lastRepo[index] = repoIndex;
      this.counts[index]!++;
    }
  }

  distribution(): CurationDistributionEntry[] {
    return this.names
      .map((name, index) => ({ name, count: this.counts[index]! }))
      .filter(({ count }) => count > 0)
      .sort((a, b) => b.count - a.count || compareText(a.name, b.name));
  }
}

/** Evaluates the rules over a whole library and summarizes what would change. */
export function previewCurationRulesBatch(
  repos: readonly CurationRuleRepo[],
  rules: readonly CurationRule[],
  context?: CurationRuleContext,
): CurationBatchPreview {
  const normalized = normalizeCurationRules(rules);
  const { active, tagNames, collectionNames } = compileRules(normalized);
  const resolved = resolveContext(context);
  const previews = new Map<string, CurationRulePreview>(
    normalized.map(({ id, name, enabled }) => [
      id,
      { ruleId: id, ruleName: name, enabled, matchCount: 0, sampleRepos: [] },
    ]),
  );
  const tags = new LabelCounter(tagNames);
  const collections = new LabelCounter(collectionNames);
  let totalRepos = 0;
  let matchedRepos = 0;
  let affectedRepos = 0;
  let cleanupRepos = 0;
  let boostedRepos = 0;
  let demotedRepos = 0;

  for (const repo of Array.isArray(repos) ? (repos as readonly CurationRuleRepo[]) : []) {
    if (!isUsableRepo(repo)) continue;
    const repoIndex = totalRepos++;
    const matched = matchingRules(new RepoFacts(repo, resolved), active);
    if (matched.length === 0) continue;
    matchedRepos++;

    let hasLabels = false;
    let cleanup = false;
    for (const hit of matched) {
      const preview = previews.get(hit.rule.id)!;
      preview.matchCount++;
      if (preview.sampleRepos.length < CURATION_PREVIEW_SAMPLE_SIZE) {
        preview.sampleRepos.push(repo.fullName);
      }
      tags.add(hit.tags, repoIndex);
      collections.add(hit.collections, repoIndex);
      if (hit.tags.length + hit.collections.length > 0) hasLabels = true;
      if (hit.rule.actions.flagCleanup) cleanup = true;
    }
    const priority = totalPriority(matched);
    if (cleanup) cleanupRepos++;
    if (priority > 0) boostedRepos++;
    else if (priority < 0) demotedRepos++;
    if (hasLabels || cleanup || priority !== 0) affectedRepos++;
  }

  return {
    totalRepos,
    matchedRepos,
    affectedRepos,
    cleanupRepos,
    boostedRepos,
    demotedRepos,
    rules: [...previews.values()],
    tags: tags.distribution(),
    collections: collections.distribution(),
  };
}

/* ------------------------------------------------------------------ *
 * Templates
 * ------------------------------------------------------------------ */

/** Starting points for the user's own rules. Copy one with `normalizeCurationRules`. */
export const BUILTIN_CURATION_RULE_TEMPLATES: readonly CurationRuleTemplate[] = [
  {
    id: "builtin-rising-consensus",
    name: "Rising projects with curator consensus",
    names: {
      en: "Rising projects with curator consensus",
      "zh-TW": "高共識新銳專案",
      "zh-CN": "高共识新锐项目",
      ja: "注目度の高い新鋭プロジェクト",
      ko: "큐레이터가 주목하는 신예 프로젝트",
    },
    enabled: true,
    conditions: {
      minCurators: 3,
      maxStars: 10_000,
      maxDaysSincePush: 90,
      archived: false,
      excludeCuratedLists: true,
    },
    actions: { addTags: ["rising"], priorityDelta: 20 },
  },
  {
    id: "builtin-stale-cleanup",
    name: "Archived or inactive for a year",
    names: {
      en: "Archived or inactive for a year",
      "zh-TW": "停更封存待清理",
      "zh-CN": "停更归档待清理",
      ja: "アーカイブ済み・更新停止の整理",
      ko: "보관되었거나 1년간 업데이트 없음",
    },
    enabled: true,
    // Not (unarchived and pushed within a year) = archived or older than a year.
    conditions: { archived: false, maxDaysSincePush: 365, negate: true },
    actions: { priorityDelta: -20, flagCleanup: true },
  },
  {
    id: "builtin-ai-agents",
    name: "AI and agent frameworks",
    names: {
      en: "AI and agent frameworks",
      "zh-TW": "AI / Agent 框架自動歸類",
      "zh-CN": "AI / Agent 框架自动归类",
      ja: "AI・エージェントフレームワーク",
      ko: "AI·에이전트 프레임워크",
    },
    enabled: true,
    conditions: {
      topicsAny: [
        "ai-agent",
        "ai-agents",
        "agentic-ai",
        "agent-framework",
        "autonomous-agents",
        "llm-agent",
        "llm-agents",
        "multi-agent",
        "multi-agent-systems",
        "mcp",
        "mcp-server",
        "model-context-protocol",
        "langchain",
        "llm-framework",
      ],
      excludeCuratedLists: true,
    },
    actions: { addTags: ["ai-agents"], addCollections: ["AI Agents"], priorityDelta: 10 },
  },
  {
    id: "builtin-rust-systems",
    name: "Rust and systems programming",
    names: {
      en: "Rust and systems programming",
      "zh-TW": "Rust / Systems 生態",
      "zh-CN": "Rust / Systems 生态",
      ja: "Rust・システムプログラミング",
      ko: "Rust·시스템 프로그래밍",
    },
    enabled: true,
    conditions: { languages: ["Rust", "Zig", "C", "C++"], excludeCuratedLists: true },
    actions: { addTags: ["systems"], addCollections: ["Systems"] },
  },
  {
    id: "builtin-learning-resources",
    name: "Documentation and learning resources",
    names: {
      en: "Documentation and learning resources",
      "zh-TW": "文件與學習資源",
      "zh-CN": "文档与学习资源",
      ja: "ドキュメント・学習リソース",
      ko: "문서 및 학습 자료",
    },
    enabled: true,
    conditions: {
      topicsAny: [
        "awesome",
        "awesome-list",
        "book",
        "books",
        "cheatsheet",
        "course",
        "documentation",
        "education",
        "guide",
        "handbook",
        "learning",
        "roadmap",
        "tutorial",
        "tutorials",
      ],
    },
    actions: { addTags: ["learning"], addCollections: ["Learning Resources"] },
  },
];
