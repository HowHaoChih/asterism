import type { SupportedLocale } from "./i18n.ts";

const MS_PER_DAY = 86_400_000;

/** Where a repository stands in the user's own workflow. */
export const REPO_USAGE_STATUSES = ["inbox", "want-to-try", "using", "reference"] as const;

export type RepoUsageStatus = (typeof REPO_USAGE_STATUSES)[number];

/** Status of a repository the user has not staged yet. */
export const DEFAULT_REPO_USAGE_STATUS: RepoUsageStatus = "inbox";

export function isRepoUsageStatus(value: unknown): value is RepoUsageStatus {
  return typeof value === "string" && (REPO_USAGE_STATUSES as readonly string[]).includes(value);
}

/** A user-made group of repositories. */
export interface StarCollection {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  createdAt: string;
  /** Last rename or membership change; decides which device wins a sync. */
  updatedAt?: string;
  /** Unique ignoring case; the casing of the first assignment is kept. */
  repoFullNames: string[];
}

export type SmartListSource = "asterism-kept" | "github-starred" | "any";

/**
 * Serializable filter. Every field that is set must match (AND); a list field
 * matches when any of its values does (OR). Omitted fields, empty lists, blank
 * text and non-finite numbers do not constrain the result.
 */
export interface SmartListRule {
  languages?: string[];
  tagsAny?: string[];
  tagsNone?: string[];
  /** Inclusive bounds. A repository with unknown stars never matches them. */
  minStars?: number;
  maxStars?: number;
  /** Last push at most this many days ago. Unknown push dates never match. */
  pushedWithinDays?: number;
  /** Last push more than this many days ago. Unknown push dates never match. */
  staleOverDays?: number;
  isArchived?: boolean;
  hasNote?: boolean;
  isUntagged?: boolean;
  usageStatus?: RepoUsageStatus[];
  /** "any" requires at least one of the two sources. */
  source?: SmartListSource;
  /** Case-insensitive substring of the name, description, language, topics, note or tags. */
  textIncludes?: string;
}

export interface SmartListDefinition {
  id: string;
  /** Built-in lists carry one name per locale; user lists carry the typed name. */
  name: string | Record<SupportedLocale, string>;
  icon?: string;
  rule: SmartListRule;
  /** Alternatives: besides `rule`, at least one of these must match when non-empty. */
  anyOf?: SmartListRule[];
  builtin?: boolean;
}

/** The repository facts a smart list can filter on. */
export interface SmartListItem {
  fullName: string;
  description: string;
  language: string;
  /** Null when the repository metadata has not been synced. */
  stars: number | null;
  topics: string[];
  /** Empty when unknown. */
  pushedAt: string;
  archived: boolean;
  note: string;
  tags: string[];
  usageStatus: RepoUsageStatus;
  fromGithubStar: boolean;
  fromAsterismKeep: boolean;
}

export const BUILTIN_SMART_LISTS: readonly SmartListDefinition[] = [
  {
    id: "untagged",
    name: {
      en: "Untagged",
      "zh-TW": "未分類待整理",
      "zh-CN": "未分类待整理",
      ja: "未分類",
      ko: "미분류",
    },
    rule: { isUntagged: true, source: "any" },
    builtin: true,
  },
  {
    id: "recently-active",
    name: {
      en: "Recently active",
      "zh-TW": "近期活躍",
      "zh-CN": "近期活跃",
      ja: "最近アクティブ",
      ko: "최근 활동",
    },
    rule: { pushedWithinDays: 30 },
    builtin: true,
  },
  {
    id: "using-stack",
    name: {
      en: "My toolbox",
      "zh-TW": "現役工具箱",
      "zh-CN": "现役工具箱",
      ja: "使用中のツール",
      ko: "사용 중인 도구",
    },
    rule: { usageStatus: ["using"] },
    builtin: true,
  },
  {
    id: "want-to-try",
    name: {
      en: "Want to try",
      "zh-TW": "待試用清單",
      "zh-CN": "待试用清单",
      ja: "試したいもの",
      ko: "써보고 싶은 것",
    },
    rule: { usageStatus: ["want-to-try"] },
    builtin: true,
  },
  {
    id: "annotated",
    name: {
      en: "With notes",
      "zh-TW": "有個人筆記",
      "zh-CN": "有个人笔记",
      ja: "メモあり",
      ko: "메모 있음",
    },
    rule: { hasNote: true },
    builtin: true,
  },
  {
    id: "needs-cleanup",
    name: {
      en: "Needs cleanup",
      "zh-TW": "待清理健檢",
      "zh-CN": "待清理检查",
      ja: "要整理",
      ko: "정리 필요",
    },
    rule: {},
    anyOf: [{ isArchived: true }, { staleOverDays: 365 }],
    builtin: true,
  },
];

export function smartListName(list: SmartListDefinition, locale: SupportedLocale): string {
  return typeof list.name === "string" ? list.name : list.name[locale];
}

type Predicate = (item: SmartListItem) => boolean;

function fold(value: string): string {
  return value.trim().toLowerCase();
}

function foldedSet(values: readonly string[] | undefined): Set<string> | null {
  const folded = (values ?? []).map(fold).filter(Boolean);
  return folded.length > 0 ? new Set(folded) : null;
}

function isBound(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Resolves sets and thresholds once so that matching an item stays cheap. */
function compileRule(rule: SmartListRule, nowMs: number): Predicate {
  const checks: Predicate[] = [];

  const languages = foldedSet(rule.languages);
  if (languages) checks.push((item) => languages.has(fold(item.language)));
  const tagsAny = foldedSet(rule.tagsAny);
  if (tagsAny) checks.push((item) => item.tags.some((tag) => tagsAny.has(fold(tag))));
  const tagsNone = foldedSet(rule.tagsNone);
  if (tagsNone) checks.push((item) => !item.tags.some((tag) => tagsNone.has(fold(tag))));

  const { minStars, maxStars, pushedWithinDays, staleOverDays } = rule;
  if (isBound(minStars)) checks.push((item) => item.stars !== null && item.stars >= minStars);
  if (isBound(maxStars)) checks.push((item) => item.stars !== null && item.stars <= maxStars);
  // Date.parse yields NaN for an unknown date, which fails both comparisons.
  if (isBound(pushedWithinDays)) {
    const since = nowMs - pushedWithinDays * MS_PER_DAY;
    checks.push((item) => Date.parse(item.pushedAt) >= since);
  }
  if (isBound(staleOverDays)) {
    const before = nowMs - staleOverDays * MS_PER_DAY;
    checks.push((item) => Date.parse(item.pushedAt) < before);
  }

  const { isArchived, hasNote, isUntagged } = rule;
  if (typeof isArchived === "boolean") checks.push((item) => item.archived === isArchived);
  if (typeof hasNote === "boolean") {
    checks.push((item) => Boolean(item.note.trim()) === hasNote);
  }
  if (typeof isUntagged === "boolean") {
    checks.push((item) => !item.tags.some((tag) => tag.trim()) === isUntagged);
  }

  if (rule.usageStatus && rule.usageStatus.length > 0) {
    const statuses = new Set(rule.usageStatus);
    checks.push((item) => statuses.has(item.usageStatus));
  }
  if (rule.source === "asterism-kept") checks.push((item) => item.fromAsterismKeep);
  else if (rule.source === "github-starred") checks.push((item) => item.fromGithubStar);
  else if (rule.source === "any") {
    checks.push((item) => item.fromAsterismKeep || item.fromGithubStar);
  }

  const text = fold(rule.textIncludes ?? "");
  if (text) {
    checks.push((item) =>
      [item.fullName, item.description, item.language, item.note, ...item.topics, ...item.tags].some(
        (field) => field.toLowerCase().includes(text),
      ),
    );
  }

  return (item) => checks.every((check) => check(item));
}

function compileSmartList(list: SmartListDefinition, now: Date): Predicate {
  const nowMs = now.getTime();
  const base = compileRule(list.rule, nowMs);
  if (!list.anyOf || list.anyOf.length === 0) return base;
  const alternatives = list.anyOf.map((rule) => compileRule(rule, nowMs));
  return (item) => base(item) && alternatives.some((matches) => matches(item));
}

/** Items matching the list, in their original order. */
export function evaluateSmartList<T extends SmartListItem>(
  list: SmartListDefinition,
  items: readonly T[],
  now: Date = new Date(),
): T[] {
  return items.filter(compileSmartList(list, now));
}

/** Match count per list id, computed in a single pass over the items. */
export function countSmartLists(
  lists: readonly SmartListDefinition[],
  items: readonly SmartListItem[],
  now: Date = new Date(),
): Record<string, number> {
  const matchers = lists.map((list) => compileSmartList(list, now));
  const counts = lists.map(() => 0);
  for (const item of items) {
    matchers.forEach((matches, index) => {
      if (matches(item)) counts[index]++;
    });
  }
  return Object.fromEntries(lists.map((list, index) => [list.id, counts[index]]));
}
