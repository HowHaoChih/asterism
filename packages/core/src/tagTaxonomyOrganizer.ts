/**
 * Star-library tag taxonomy organizer.
 *
 * A starred library that is a few months old has a messy vocabulary: `react`,
 * `reactjs` and `react.js` live side by side, `ai-agent` and `ai-agents` split
 * the same idea, `dev-tools` and `devtools` are the same tool twice, and a
 * long tail of tags is used exactly once and never again.
 *
 * This module turns that pile into a small, deterministic cleanup plan:
 *
 * - Four detection layers group duplicate tags: case/punctuation identity,
 *   singular/plural variants, a curated developer synonym table and
 *   single-edit typos.
 * - Every group gets one canonical tag, chosen by how often it is used, then by
 *   how short and simple it is, then alphabetically.
 * - Orphans (tags used exactly once and not part of any merge) and recurring
 *   topics that are not tagged yet are surfaced as well.
 * - `applyTagMergePlan` previews the resulting library without touching the
 *   input.
 *
 * Rules that shape every decision here:
 *
 * - Pure and deterministic. No clock, no network, no randomness; the same input
 *   always produces the same bytes.
 * - Local only. Nothing leaves the machine.
 * - Zero false merges by design. Every layer is deliberately narrow: only
 *   identical spellings, only English plural suffixes, only a hand-picked
 *   synonym table and only single-edit typos between long, similar words.
 * - Defensive. Every lookup goes through `Map`/`Set`, so a tag named
 *   `__proto__` or `constructor` stays an ordinary string and can never touch
 *   `Object.prototype`.
 */

import { normalizeLocale } from "./i18n.ts";

/** Why two tags were grouped together. */
export type TagMergeReason = "case_or_punctuation" | "plural_variant" | "known_synonym" | "likely_typo";

/** The five locales this module can render its report in. */
export type TagTaxonomyLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** One starred repository, reduced to what the taxonomy engine needs. */
export interface TaxonomyRepoInput {
  /** "owner/repo"; used as the identity of the entry. */
  fullName: string;
  /** User tags. Unknown or malformed entries are ignored. */
  tags?: readonly string[];
  /** GitHub topics. Used to detect topics that deserve a tag. */
  topics?: readonly string[];
}

/** One group of duplicate tags plus the tag that should survive. */
export interface TagMergeSuggestion {
  /** Deterministic key, stable for the same input. */
  id: string;
  /** The tag that should be kept. */
  canonicalTag: string;
  /** The duplicate tags that should be folded into the canonical one. */
  aliasTags: string[];
  /** Why the tags are considered the same. */
  reason: TagMergeReason;
  /** How many distinct repositories the merge touches. */
  affectedRepoCount: number;
  /** Localized explanation of the reason. */
  reasonText: string;
}

/** A tag that is used exactly once and is not part of any merge. */
export interface OrphanTagItem {
  /** The tag itself. */
  tag: string;
  /** The single repository that uses it. */
  repoFullName: string;
}

/** A topic that shows up often but has no tag yet. */
export interface TopicPromotionSuggestion {
  /** The topic, in the spelling used most often. */
  topic: string;
  /** How many distinct repositories carry the topic. */
  repoCount: number;
  /** At most five example repositories. */
  sampleRepos: string[];
}

/** The full taxonomy report of a starred library. */
export interface TagTaxonomyReport {
  /** The locale the report was rendered in. */
  locale: TagTaxonomyLocale;
  /** Number of valid repositories in the audited library. */
  totalRepos: number;
  /** Number of distinct tags in the library. */
  distinctTagCount: number;
  /** How many tags remain after every suggested merge is applied. */
  projectedTagCountAfterMerges: number;
  /** Overall taxonomy health, an integer between 0 and 100. */
  taxonomyHealthScore: number;
  /** Duplicate groups, most affected repositories first. */
  mergeSuggestions: TagMergeSuggestion[];
  /** Tags used exactly once, alphabetically. */
  orphanTags: OrphanTagItem[];
  /** Frequent topics without a tag, most used first. */
  topicPromotions: TopicPromotionSuggestion[];
  /** One localized paragraph describing the report. */
  summaryText: string;
}

/** Options of the taxonomy analysis. */
export interface TagTaxonomyOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko". Anything unknown falls back to "en". */
  locale?: string;
  /** How many repositories a topic needs before it is promoted; defaults to 3. */
  minTopicPromotionCount?: number;
  /** How many orphan tags are listed; defaults to 50. */
  maxOrphanTags?: number;
}

/** One merge the caller wants to apply. */
export interface TagMergeOperation {
  /** The tag that survives. */
  canonicalTag: string;
  /** The tags that are folded into the canonical one. */
  aliasTags: readonly string[];
}

/** The result of previewing a merge plan. */
export interface TagMergePlanPreview {
  /** Only the repositories whose tag list actually changed. */
  updatedRepos: Array<{ fullName: string; tags: string[] }>;
  /** How many repositories changed. */
  modifiedRepoCount: number;
  /**
   * How many duplicate tag entries the plan retires. A tag entry that is
   * replaced by its canonical tag counts once; entries that only collapse
   * into an identical neighbour are not counted.
   */
  tagsRemovedCount: number;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/** Default minimum number of repositories before a topic is promoted. */
export const DEFAULT_MIN_TOPIC_PROMOTION_COUNT = 3;

/** Default maximum number of orphan tags listed in a report. */
export const DEFAULT_MAX_ORPHAN_TAGS = 50;

/** Maximum number of topic promotions in a report. */
export const MAX_TOPIC_PROMOTIONS = 12;

/** How many example repositories a topic promotion shows. */
export const MAX_TOPIC_SAMPLE_REPOS = 5;

/** Minimum length of a tag before it may be paired with a typo candidate. */
export const MIN_TYPO_TAG_LENGTH = 6;

/** Minimum length of a singular stem before it may be paired with a plural. */
export const MIN_PLURAL_STEM_LENGTH = 4;

/** Weight of duplicate tags in the health score. */
const DUPLICATE_PENALTY_WEIGHT = 40;

/** Weight of orphan tags in the health score. */
const ORPHAN_PENALTY_WEIGHT = 35;

/** Weight of untagged repositories in the health score. */
const UNTAGGED_PENALTY_WEIGHT = 15;

/**
 * Curated developer synonyms. Deliberately small: every entry is a pair of
 * names that mean the same thing in every project, so folding them together
 * can never lose meaning. The entries are normalized before use, so `TypeScript`
 * matches `typescript` and `machine-learning` matches `machinelearning`.
 */
const KNOWN_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["ts", "typescript"],
  ["js", "javascript"],
  ["py", "python"],
  ["golang", "go"],
  ["k8s", "kubernetes"],
  ["postgres", "postgresql"],
  ["reactjs", "react"],
  ["nextjs", "next"],
  ["nodejs", "node"],
  ["llms", "llm"],
  ["a11y", "accessibility"],
  ["i18n", "internationalization"],
  ["ml", "machine-learning"],
];

/* -------------------------------------------------------------------------- */
/* Locale copy                                                                 */
/* -------------------------------------------------------------------------- */

interface ReasonLabels {
  case_or_punctuation: string;
  plural_variant: string;
  known_synonym: string;
  likely_typo: string;
}

const REASON_TEXT: Readonly<Record<TagTaxonomyLocale, ReasonLabels>> = {
  "zh-TW": {
    case_or_punctuation: "同一個標籤，只是大小寫或標點寫法不同。",
    plural_variant: "同一個標籤的單數與複數寫法不同。",
    known_synonym: "兩個不同的名稱其實指同一個概念。",
    likely_typo: "看起來是同一個標籤的拼字誤植。",
  },
  "zh-CN": {
    case_or_punctuation: "同一个标签，只是大小写或标点写法不同。",
    plural_variant: "同一个标签的单数与复数写法不同。",
    known_synonym: "两个不同的名称其实指同一个概念。",
    likely_typo: "看起来是同一个标签的拼写错误。",
  },
  en: {
    case_or_punctuation: "The same tag written with different capitalization or punctuation.",
    plural_variant: "The same tag written in singular and plural form.",
    known_synonym: "Two different names for the same concept.",
    likely_typo: "Looks like a typo of the same tag.",
  },
  ja: {
    case_or_punctuation: "同じタグですが、大文字・小文字や記号の書き方が違います。",
    plural_variant: "同じタグの単数形と複数形の書き方が違います。",
    known_synonym: "同じ概念を指す別の名前です。",
    likely_typo: "同じタグのつづりの誤りのようです。",
  },
  ko: {
    case_or_punctuation: "같은 태그이지만 대소문자나 문장부호 표기가 다릅니다.",
    plural_variant: "같은 태그의 단수형과 복수형 표기가 다릅니다.",
    known_synonym: "서로 다른 이름이지만 같은 개념을 가리킵니다.",
    likely_typo: "같은 태그의 철자 오타로 보입니다.",
  },
};

interface SummaryInput {
  totalRepos: number;
  distinctTagCount: number;
  mergeCount: number;
  aliasCount: number;
  canonicalCount: number;
  orphanCount: number;
  promotionCount: number;
  score: number;
}

const SUMMARY_TEXT: Readonly<Record<TagTaxonomyLocale, (input: SummaryInput) => string>> = {
  "zh-TW": (i) =>
    `檢視了 ${i.totalRepos} 個專案與 ${i.distinctTagCount} 種標籤。${i.mergeCount} 項合併建議可把 ${i.aliasCount} 個重複標籤收斂為 ${i.canonicalCount} 個主標籤；另有 ${i.orphanCount} 個只出現過一次的孤兒標籤，以及 ${i.promotionCount} 個尚未建立標籤的高頻主題。標籤體系健康分數：${i.score}/100。`,
  "zh-CN": (i) =>
    `检视了 ${i.totalRepos} 个仓库与 ${i.distinctTagCount} 种标签。${i.mergeCount} 项合并建议可把 ${i.aliasCount} 个重复标签收敛为 ${i.canonicalCount} 个主标签；另有 ${i.orphanCount} 个只出现一次的孤儿标签，以及 ${i.promotionCount} 个尚未建立标签的高频主题。标签体系健康分数：${i.score}/100。`,
  en: (i) =>
    `Reviewed ${i.totalRepos} repositories and ${i.distinctTagCount} distinct tags. ${i.mergeCount} merge suggestions would fold ${i.aliasCount} duplicate tags into ${i.canonicalCount} canonical tags, ${i.orphanCount} tags are used exactly once, and ${i.promotionCount} recurring topics are not tagged yet. Taxonomy health score: ${i.score}/100.`,
  ja: (i) =>
    `リポジトリ${i.totalRepos}件、異なるタグ${i.distinctTagCount}種を確認しました。${i.mergeCount}件の統合提案で重複タグ${i.aliasCount}個を${i.canonicalCount}個の代表タグにまとめられます。一度しか使われていない孤児タグは${i.orphanCount}個、まだタグ付けされていない頻出トピックは${i.promotionCount}個です。タグ体系の健康スコア：${i.score}/100。`,
  ko: (i) =>
    `저장소 ${i.totalRepos}개, 서로 다른 태그 ${i.distinctTagCount}개를 확인했습니다. ${i.mergeCount}개의 병합 제안으로 중복 태그 ${i.aliasCount}개를 대표 태그 ${i.canonicalCount}개로 정리할 수 있습니다. 한 번만 사용된 고아 태그는 ${i.orphanCount}개, 아직 태그가 없는 반복 주제는 ${i.promotionCount}개입니다. 태그 체계 건강 점수: ${i.score}/100.`,
};

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** A repository full name is "owner/repo" with no whitespace and one slash. */
const REPO_FULL_NAME_PATTERN = /^[^/\s]+\/[^/\s]+$/;

/** True when the value is a usable "owner/repo" identity. */
function isValidRepoFullName(value: string): boolean {
  return value.length > 0 && REPO_FULL_NAME_PATTERN.test(value);
}

/** Trims a tag and drops it when nothing usable is left. */
function cleanTag(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

/**
 * Normalized identity of a tag: lower case without hyphen, underscore, dot or
 * whitespace. `dev-tools`, `Dev_Tools` and `devtools` all become `devtools`.
 */
export function tagTaxonomyKey(tag: string): string {
  return tag.toLowerCase().replace(/[-_.\s]+/g, "");
}

/** Compares two strings by code unit, independent of any locale. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** How "plain" a tag looks: fewest non-alphanumeric characters wins. */
function simplicityOf(tag: string): number {
  let penalty = 0;
  for (let i = 0; i < tag.length; i++) {
    const code = tag.charCodeAt(i);
    const isLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isDigit = code >= 48 && code <= 57;
    if (!isLetter && !isDigit) penalty++;
  }
  const first = tag.charCodeAt(0);
  const startsUpper = first >= 65 && first <= 90;
  return penalty * 2 + (startsUpper ? 1 : 0);
}

/** Resolves the report locale; anything unknown falls back to English. */
export function resolveTagTaxonomyLocale(locale?: string | null): TagTaxonomyLocale {
  return normalizeLocale(locale, "en");
}

/** Reads a positive integer option, falling back when it is unusable. */
function resolvePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return floored >= 1 ? floored : fallback;
}

/** Reads a non-negative integer option, falling back when it is unusable. */
function resolveNonNegativeInt(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const floored = Math.floor(value);
  return floored >= 0 ? floored : fallback;
}

/**
 * Counts the set bits of a 32 bit word. Used to turn the repository bitmask
 * of a merge group into the number of repositories it touches.
 */
function popcount32(value: number): number {
  let bits = value - ((value >>> 1) & 0x55555555);
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  bits = (bits + (bits >>> 4)) & 0x0f0f0f0f;
  return (Math.imul(bits, 0x01010101) >>> 24);
}

/** Clamps a score into the inclusive 0..100 integer range. */
function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 0) return 0;
  if (rounded > 100) return 100;
  return rounded;
}

/**
 * Levenshtein distance, cut off as soon as the distance is known to be larger
 * than one. Returns 0, 1 or 2 (2 means "more than one"), which is all the
 * typo detector needs.
 */
export function tagEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  const width = b.length + 1;
  let previous = new Array<number>(width);
  let current = new Array<number>(width);
  for (let j = 0; j < width; j++) previous[j] = j;
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    let best = current[0];
    const left = a.charCodeAt(i - 1);
    for (let j = 1; j < width; j++) {
      const cost = left === b.charCodeAt(j - 1) ? 0 : 1;
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      current[j] = value;
      if (value < best) best = value;
    }
    if (best > 1) return 2;
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[b.length];
}

/* -------------------------------------------------------------------------- */
/* Grouping                                                                    */
/* -------------------------------------------------------------------------- */

/** The reason that wins when several reasons apply to the same pair. */
const REASON_PRIORITY: Readonly<Record<TagMergeReason, number>> = {
  case_or_punctuation: 0,
  known_synonym: 1,
  plural_variant: 2,
  likely_typo: 3,
};

/** A disjoint set over normalized tag keys. */
class DisjointSet {
  private readonly parent = new Map<string, string>();

  find(key: string): string {
    const known = this.parent.get(key);
    if (known === undefined) {
      this.parent.set(key, key);
      return key;
    }
    if (known === key) return key;
    const root = this.find(known);
    this.parent.set(key, root);
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    // The smaller key always wins, so the structure is reproducible.
    if (rootA < rootB) this.parent.set(rootB, rootA);
    else this.parent.set(rootA, rootB);
  }
}

/** One edge between two normalized tag keys. */
interface KeyEdge {
  from: string;
  to: string;
  reason: TagMergeReason;
}

/** Builds the deterministic key of an unordered key pair. */
function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

/**
 * Singular stems of an English-looking plural key. Only plain `s` and `es`
 * endings are considered, and a stem has to be long enough to be meaningful.
 */
function pluralStemsOf(key: string): string[] {
  if (!key.endsWith("s") || key.endsWith("ss")) return [];
  const stems: string[] = [key.slice(0, -1)];
  if (key.endsWith("es")) stems.push(key.slice(0, -2));
  return stems.filter((stem) => stem.length >= MIN_PLURAL_STEM_LENGTH);
}

/**
 * Finds every pair of keys that differ by exactly one edit.
 *
 * Instead of comparing all pairs, every key is indexed by the strings that
 * result from deleting one character. Two keys that share such a deletion
 * differ by at most one substitution, and a key whose deletion equals another
 * key differs by one insertion. Only the resulting candidates are checked
 * with the real edit distance.
 */
function findTypoPairs(keys: readonly string[]): Array<[string, string]> {
  const eligible = keys.filter((key) => key.length >= MIN_TYPO_TAG_LENGTH && !/\d/.test(key));
  const eligibleSet = new Set(eligible);
  const deletionIndex = new Map<string, string[]>();
  for (const key of eligible) {
    for (let i = 0; i < key.length; i++) {
      const variant = key.slice(0, i) + key.slice(i + 1);
      const bucket = deletionIndex.get(variant);
      if (bucket) bucket.push(key);
      else deletionIndex.set(variant, [key]);
    }
  }

  const pairs = new Map<string, [string, string]>();
  for (const key of eligible) {
    for (let i = 0; i < key.length; i++) {
      const variant = key.slice(0, i) + key.slice(i + 1);
      // One insertion or deletion.
      if (eligibleSet.has(variant)) {
        pairs.set(pairKey(key, variant), [key, variant]);
      }
      // One substitution.
      const bucket = deletionIndex.get(variant);
      if (!bucket) continue;
      for (const other of bucket) {
        if (other === key) continue;
        pairs.set(pairKey(key, other), [key, other]);
      }
    }
  }

  const confirmed: Array<[string, string]> = [];
  for (const pair of pairs.values()) {
    const [a, b] = pair;
    if (a === b) continue;
    if (a.charAt(0) !== b.charAt(0)) continue;
    if (Math.abs(a.length - b.length) > 1) continue;
    if (tagEditDistance(a, b) !== 1) continue;
    confirmed.push(pair);
  }
  return confirmed;
}

/* -------------------------------------------------------------------------- */
/* Analysis                                                                    */
/* -------------------------------------------------------------------------- */

/** Everything the analyzer knows about one raw tag. */
interface TagRecord {
  /** The tag exactly as the reader wrote it. */
  tag: string;
  /** Normalized identity of the tag. */
  key: string;
  /** How many distinct repositories use the tag. */
  repoCount: number;
  /** The first repository that used the tag. */
  firstRepo: string;
  /**
   * One bit per repository, set when the repository uses the tag. Counting
   * with a bitmask keeps the memory flat and turns "how many repositories use
   * this group of tags" into a few bitwise operations instead of a set union
   * over thousands of names.
   */
  mask: Uint32Array;
}

/** Everything the analyzer knows about one topic key. */
interface TopicInfo {
  key: string;
  forms: Map<string, number>;
  repos: string[];
  /** The repository that used the topic last, used to skip duplicates. */
  lastRepo: string;
}

/**
 * Analyzes the tag vocabulary of a starred library.
 *
 * @param repos The repositories to audit. Entries without a valid
 *   "owner/repo" name are ignored.
 * @param options Locale and thresholds of the report.
 */
export function analyzeTagTaxonomy(
  repos: readonly TaxonomyRepoInput[],
  options?: TagTaxonomyOptions,
): TagTaxonomyReport {
  const locale = resolveTagTaxonomyLocale(options?.locale);
  const minTopicPromotionCount = resolvePositiveInt(
    options?.minTopicPromotionCount,
    DEFAULT_MIN_TOPIC_PROMOTION_COUNT,
  );
  const maxOrphanTags = resolveNonNegativeInt(options?.maxOrphanTags, DEFAULT_MAX_ORPHAN_TAGS);

  // The valid repositories are collected first, so every repository has a
  // stable index that the tag bitmasks can point at.
  const validRepos: Array<{ fullName: string; tags: readonly string[]; topics: readonly string[] }> = [];
  for (const repo of repos ?? []) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
    if (!isValidRepoFullName(fullName)) continue;
    validRepos.push({
      fullName,
      tags: Array.isArray(repo.tags) ? repo.tags : [],
      topics: Array.isArray(repo.topics) ? repo.topics : [],
    });
  }
  const totalRepos = validRepos.length;
  const maskWords = totalRepos > 0 ? Math.ceil(totalRepos / 32) : 0;

  // Tag records are cached by their raw spelling: a library of 5,000
  // repositories rarely uses more than a few hundred different tags, so the
  // normalization work happens once per distinct tag instead of once per use.
  const tagRecords = new Map<string, TagRecord>();
  // The same spelling is looked up on every use, so a trimmed tag is also
  // cached under its raw spelling. That keeps the hot loop free of trimming
  // and normalization work.
  const recordsByRaw = new Map<string, TagRecord>();
  const topicInfos = new Map<string, TopicInfo>();
  const topicKeys = new Map<string, string>();
  let untaggedRepos = 0;

  for (let index = 0; index < validRepos.length; index++) {
    const entry = validRepos[index];
    const fullName = entry.fullName;
    const word = index >>> 5;
    const bit = 1 << (index & 31);

    let hasTag = false;
    const tags = entry.tags;
    for (let tagIndex = 0; tagIndex < tags.length; tagIndex++) {
      const rawTag = tags[tagIndex];
      if (typeof rawTag !== "string") continue;
      let record = recordsByRaw.get(rawTag);
      if (!record) {
        const tag = rawTag.trim();
        if (!tag) continue;
        record = tagRecords.get(tag);
        if (!record) {
          const key = tagTaxonomyKey(tag);
          if (!key) continue;
          record = { tag, key, repoCount: 0, firstRepo: "", mask: new Uint32Array(maskWords) };
          tagRecords.set(tag, record);
        }
        recordsByRaw.set(rawTag, record);
      }
      hasTag = true;
      // A tag counts once per repository, even when a repository lists it
      // twice or shows up twice in the input.
      const current = record.mask[word];
      if ((current & bit) !== 0) continue;
      record.mask[word] = current | bit;
      record.repoCount++;
      if (record.repoCount === 1) record.firstRepo = fullName;
    }
    if (!hasTag) untaggedRepos++;

    const seenTopics = new Set<string>();
    for (const rawTopic of entry.topics) {
      if (typeof rawTopic !== "string") continue;
      const topic = rawTopic.trim();
      if (!topic) continue;
      let key = topicKeys.get(topic);
      if (key === undefined) {
        key = tagTaxonomyKey(topic);
        if (!key) continue;
        topicKeys.set(topic, key);
      }
      if (seenTopics.has(key)) continue;
      seenTopics.add(key);
      let info = topicInfos.get(key);
      if (!info) {
        info = { key, forms: new Map<string, number>(), repos: [], lastRepo: "" };
        topicInfos.set(key, info);
      }
      if (info.lastRepo === fullName) continue;
      info.lastRepo = fullName;
      info.forms.set(topic, (info.forms.get(topic) ?? 0) + 1);
      info.repos.push(fullName);
    }
  }

  // --- tags ----------------------------------------------------------------
  const keyTags = new Map<string, string[]>();
  for (const record of tagRecords.values()) {
    const bucket = keyTags.get(record.key);
    if (bucket) bucket.push(record.tag);
    else keyTags.set(record.key, [record.tag]);
  }

  const keys = Array.from(keyTags.keys()).sort(compareStrings);

  // --- edges ---------------------------------------------------------------
  const edges = new Map<string, KeyEdge>();
  const addEdge = (from: string, to: string, reason: TagMergeReason): void => {
    if (from === to) return;
    const id = pairKey(from, to);
    const existing = edges.get(id);
    if (!existing) {
      edges.set(id, { from, to, reason });
      return;
    }
    if (REASON_PRIORITY[reason] < REASON_PRIORITY[existing.reason]) {
      edges.set(id, { from, to, reason });
    }
  };

  // Layer 2: singular / plural variants.
  for (const key of keys) {
    for (const stem of pluralStemsOf(key)) {
      if (keyTags.has(stem)) addEdge(key, stem, "plural_variant");
    }
  }

  // Layer 3: curated synonyms.
  for (const group of KNOWN_SYNONYM_GROUPS) {
    const present = group.map((entry) => tagTaxonomyKey(entry)).filter((key) => keyTags.has(key));
    for (let i = 1; i < present.length; i++) addEdge(present[0], present[i], "known_synonym");
  }

  // Layer 4: single-edit typos.
  for (const [a, b] of findTypoPairs(keys)) addEdge(a, b, "likely_typo");

  // --- components ----------------------------------------------------------
  const disjointSet = new DisjointSet();
  for (const key of keys) disjointSet.find(key);
  for (const edge of edges.values()) disjointSet.union(edge.from, edge.to);

  const components = new Map<string, string[]>();
  for (const key of keys) {
    const root = disjointSet.find(key);
    const bucket = components.get(root);
    if (bucket) bucket.push(key);
    else components.set(root, [key]);
  }

  const edgesByKey = new Map<string, KeyEdge[]>();
  for (const edge of edges.values()) {
    const fromBucket = edgesByKey.get(edge.from);
    if (fromBucket) fromBucket.push(edge);
    else edgesByKey.set(edge.from, [edge]);
    const toBucket = edgesByKey.get(edge.to);
    if (toBucket) toBucket.push(edge);
    else edgesByKey.set(edge.to, [edge]);
  }

  const mergeSuggestions: TagMergeSuggestion[] = [];
  const mergedTags = new Set<string>();

  for (const componentKeys of components.values()) {
    const componentTags: TagRecord[] = [];
    for (const key of componentKeys) {
      for (const tag of keyTags.get(key) ?? []) {
        const record = tagRecords.get(tag);
        if (record) componentTags.push(record);
      }
    }
    if (componentTags.length < 2) continue;

    componentTags.sort((a, b) => {
      if (b.repoCount !== a.repoCount) return b.repoCount - a.repoCount;
      if (a.tag.length !== b.tag.length) return a.tag.length - b.tag.length;
      const simplicity = simplicityOf(a.tag) - simplicityOf(b.tag);
      if (simplicity !== 0) return simplicity;
      return compareStrings(a.tag, b.tag);
    });
    const canonical = componentTags[0];
    const aliasTags = componentTags
      .slice(1)
      .map((record) => record.tag)
      .sort(compareStrings);

    const reason = pickReason(canonical.key, componentKeys, edgesByKey, keyTags);
    const groupMask = new Uint32Array(maskWords);
    for (const record of componentTags) {
      for (let word = 0; word < maskWords; word++) groupMask[word] |= record.mask[word];
    }
    let affectedRepoCount = 0;
    for (let word = 0; word < maskWords; word++) affectedRepoCount += popcount32(groupMask[word]);

    for (const alias of aliasTags) mergedTags.add(alias);
    mergedTags.add(canonical.tag);

    mergeSuggestions.push({
      id: `merge:${canonical.tag}`,
      canonicalTag: canonical.tag,
      aliasTags,
      reason,
      affectedRepoCount,
      reasonText: REASON_TEXT[locale][reason],
    });
  }

  mergeSuggestions.sort((a, b) => {
    if (b.affectedRepoCount !== a.affectedRepoCount) return b.affectedRepoCount - a.affectedRepoCount;
    return compareStrings(a.canonicalTag, b.canonicalTag);
  });

  // --- orphans -------------------------------------------------------------
  const orphanCandidates: OrphanTagItem[] = [];
  for (const record of tagRecords.values()) {
    if (record.repoCount !== 1) continue;
    if (mergedTags.has(record.tag)) continue;
    if (!record.firstRepo) continue;
    orphanCandidates.push({ tag: record.tag, repoFullName: record.firstRepo });
  }
  orphanCandidates.sort((a, b) => compareStrings(a.tag, b.tag));
  const orphanTags = orphanCandidates.slice(0, maxOrphanTags);

  // --- topic promotions ----------------------------------------------------
  const existingTagKeys = new Set<string>(keyTags.keys());
  const promotions: TopicPromotionSuggestion[] = [];
  for (const info of topicInfos.values()) {
    if (info.repos.length < minTopicPromotionCount) continue;
    if (existingTagKeys.has(info.key)) continue;
    let bestForm = "";
    let bestCount = -1;
    for (const [form, count] of info.forms) {
      if (count > bestCount || (count === bestCount && compareStrings(form, bestForm) < 0)) {
        bestForm = form;
        bestCount = count;
      }
    }
    if (!bestForm) continue;
    promotions.push({
      topic: bestForm,
      repoCount: info.repos.length,
      sampleRepos: info.repos.slice(0, MAX_TOPIC_SAMPLE_REPOS).sort(compareStrings),
    });
  }
  promotions.sort((a, b) => {
    if (b.repoCount !== a.repoCount) return b.repoCount - a.repoCount;
    return compareStrings(a.topic, b.topic);
  });
  const topicPromotions = promotions.slice(0, MAX_TOPIC_PROMOTIONS);

  // --- score ---------------------------------------------------------------
  const distinctTagCount = tagRecords.size;
  let aliasCount = 0;
  for (const suggestion of mergeSuggestions) aliasCount += suggestion.aliasTags.length;
  const projectedTagCountAfterMerges = Math.max(0, distinctTagCount - aliasCount);

  const aliasShare = distinctTagCount > 0 ? aliasCount / distinctTagCount : 0;
  const orphanShare = distinctTagCount > 0 ? orphanCandidates.length / distinctTagCount : 0;
  const untaggedShare = totalRepos > 0 ? untaggedRepos / totalRepos : 0;
  const taxonomyHealthScore = clampScore(
    100 -
      DUPLICATE_PENALTY_WEIGHT * aliasShare -
      ORPHAN_PENALTY_WEIGHT * orphanShare -
      UNTAGGED_PENALTY_WEIGHT * untaggedShare,
  );

  const summaryText = SUMMARY_TEXT[locale]({
    totalRepos,
    distinctTagCount,
    mergeCount: mergeSuggestions.length,
    aliasCount,
    canonicalCount: mergeSuggestions.length,
    orphanCount: orphanCandidates.length,
    promotionCount: topicPromotions.length,
    score: taxonomyHealthScore,
  });

  return {
    locale,
    totalRepos,
    distinctTagCount,
    projectedTagCountAfterMerges,
    taxonomyHealthScore,
    mergeSuggestions,
    orphanTags,
    topicPromotions,
    summaryText,
  };
}

/**
 * Picks the reason of a merge group: the strongest edge that touches the
 * canonical tag. A group that only exists because of different spellings
 * falls back to the spelling reason.
 */
function pickReason(
  canonicalKey: string,
  componentKeys: readonly string[],
  edgesByKey: ReadonlyMap<string, KeyEdge[]>,
  keyTags: ReadonlyMap<string, string[]>,
): TagMergeReason {
  let best: TagMergeReason | null = null;
  for (const edge of edgesByKey.get(canonicalKey) ?? []) {
    if (!componentKeys.includes(edge.from) || !componentKeys.includes(edge.to)) continue;
    if (best === null || REASON_PRIORITY[edge.reason] < REASON_PRIORITY[best]) best = edge.reason;
  }
  if (best !== null) return best;
  if ((keyTags.get(canonicalKey) ?? []).length > 1) return "case_or_punctuation";
  return componentKeys.length > 1 ? "known_synonym" : "case_or_punctuation";
}

/* -------------------------------------------------------------------------- */
/* Merge plan                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Previews the result of applying merge operations to a library.
 *
 * The input is never modified: every returned tag list is a fresh array and
 * every tag string is immutable. Only repositories whose tag list actually
 * changes are returned.
 *
 * @param repos The repositories to rewrite.
 * @param merges The merges to apply. The first operation that claims a tag
 *   wins; later operations for the same alias are ignored.
 */
export function applyTagMergePlan(
  repos: readonly TaxonomyRepoInput[],
  merges: readonly TagMergeOperation[],
): TagMergePlanPreview {
  const aliasToCanonical = new Map<string, string>();
  for (const merge of merges ?? []) {
    if (!merge || typeof merge !== "object") continue;
    const canonical = cleanTag(merge.canonicalTag);
    if (!canonical) continue;
    const aliases = Array.isArray(merge.aliasTags) ? merge.aliasTags : [];
    for (const rawAlias of aliases) {
      const alias = cleanTag(rawAlias);
      if (!alias || alias === canonical) continue;
      if (aliasToCanonical.has(alias)) continue;
      aliasToCanonical.set(alias, canonical);
    }
  }

  const updatedRepos: Array<{ fullName: string; tags: string[] }> = [];
  let modifiedRepoCount = 0;
  let tagsRemovedCount = 0;

  for (const repo of repos ?? []) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = typeof repo.fullName === "string" ? repo.fullName.trim() : "";
    if (!isValidRepoFullName(fullName)) continue;
    const rawTags = Array.isArray(repo.tags) ? repo.tags : [];

    const cleaned: string[] = [];
    for (const rawTag of rawTags) {
      const tag = cleanTag(rawTag);
      if (!tag) continue;
      cleaned.push(tag);
    }

    const merged: string[] = [];
    const seen = new Set<string>();
    let removedHere = 0;
    for (const tag of cleaned) {
      const canonical = aliasToCanonical.get(tag);
      if (canonical !== undefined) {
        removedHere++;
        if (!seen.has(canonical)) {
          seen.add(canonical);
          merged.push(canonical);
        }
        continue;
      }
      if (!seen.has(tag)) {
        seen.add(tag);
        merged.push(tag);
      }
    }

    const changed = merged.length !== cleaned.length || merged.some((tag, i) => tag !== cleaned[i]);
    if (!changed) continue;
    modifiedRepoCount++;
    tagsRemovedCount += removedHere;
    updatedRepos.push({ fullName, tags: merged });
  }

  return { updatedRepos, modifiedRepoCount, tagsRemovedCount };
}