/**
 * Smart Collections: a collection that holds rules instead of repositories.
 *
 * Membership is worked out again from the library every time, so a collection never goes out of
 * date and never touches the lists the user fills by hand. Pure and deterministic: the same rules,
 * records and `now` give the same result, whatever the order of the records.
 *
 * Every condition that is set must hold (AND). A list condition holds when one of its values does,
 * except `topicsAll`, which needs all of them. Text is compared without regard to case or width.
 *
 * Rules can come from a damaged or newer store. A rule with a part this version cannot read is
 * refused as a whole: dropping the part would silently make the collection larger.
 */
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { parseUtcInstant } from "./isoTime.ts";
import { assessLicense } from "./licenseAdvisor.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** `unknown` also takes in licenses that restrict use, such as BUSL: they need a look as well. */
export const SMART_COLLECTION_LICENSE_GROUPS = ["permissive", "copyleft", "unknown"] as const;
export type SmartCollectionLicenseGroup = (typeof SMART_COLLECTION_LICENSE_GROUPS)[number];

/** In the order in which a rule is described and its misses are listed. */
export const SMART_COLLECTION_CONDITIONS = [
  "topicsAny",
  "topicsAll",
  "languagesIn",
  "languagesExclude",
  "licenseGroups",
  "archived",
  "minStars",
  "maxStars",
  "pushedWithinDays",
  "hasNote",
  "kept",
  "tagsAny",
  "listsAny",
] as const;
export type SmartCollectionCondition = (typeof SMART_COLLECTION_CONDITIONS)[number];

export interface SmartCollectionRules {
  topicsAny?: string[];
  topicsAll?: string[];
  languagesIn?: string[];
  /** A repository without a known language is never excluded. */
  languagesExclude?: string[];
  licenseGroups?: SmartCollectionLicenseGroup[];
  archived?: boolean;
  /** Inclusive bounds. A repository with an unknown star count never matches them. */
  minStars?: number;
  maxStars?: number;
  /** An unknown push date never matches. */
  pushedWithinDays?: number;
  /** Whether the user wrote a note. */
  hasNote?: boolean;
  /** Whether the user decided to keep it, or only starred it on GitHub. */
  kept?: boolean;
  /** The user's own tags and lists, by their full name. */
  tagsAny?: string[];
  listsAny?: string[];
}

export interface SmartCollection {
  id: string;
  name: string;
  rules: SmartCollectionRules;
}

/** The facts a rule can look at. A `LibrarySearchItem` is one. Anything may be missing. */
export interface SmartCollectionRecord {
  fullName: string;
  language?: string | null;
  stars?: number | null;
  topics?: readonly string[] | null;
  pushedAt?: string | null;
  archived?: boolean | null;
  license?: string | null;
  note?: string | null;
  tags?: readonly string[] | null;
  lists?: readonly string[] | null;
  kept?: boolean | null;
}

export type SmartCollectionIssueCode =
  /** Not an object of conditions. */
  | "malformed"
  /** A condition of another version or a typo. */
  | "unknown_condition"
  /** The value has the wrong type. */
  | "invalid_value"
  /** Not a whole number in the allowed range. */
  | "invalid_number"
  | "too_many_values"
  | "value_too_long"
  /** The minimum is above the maximum. */
  | "stars_reversed"
  /** A language is both wanted and excluded. */
  | "language_conflict"
  /** Without a condition everything would match. */
  | "no_conditions";

export interface SmartCollectionIssue {
  code: SmartCollectionIssueCode;
  /** Missing when the issue is about the rules as a whole. */
  condition?: SmartCollectionCondition;
}

export type SmartCollectionValidation =
  | { ok: true; rules: SmartCollectionRules; issues: [] }
  | { ok: false; rules: null; issues: SmartCollectionIssue[] };

/** Why repositories are left out. One repository can miss several conditions. */
export interface SmartCollectionReason {
  condition: SmartCollectionCondition;
  /** Repositories that do not meet the condition. */
  missed: number;
  /** Those among them that miss nothing else: they would join without this condition. */
  onlyMiss: number;
  /** Those among them whose value is not known. */
  noData: number;
}

export interface SmartCollectionResult<T extends SmartCollectionRecord = SmartCollectionRecord> {
  /** Null when the rules were refused; then nothing matches. */
  rules: SmartCollectionRules | null;
  issues: SmartCollectionIssue[];
  /** Most stars first, unknown counts last, then by name. */
  matched: T[];
  matchCount: number;
  /** The start of `matched`. */
  preview: T[];
  /** Repositories looked at, each counted once. */
  totalCount: number;
  /** Conditions that leave something out, the most common one first. */
  reasons: SmartCollectionReason[];
}

export interface SmartCollectionOptions {
  /** Reference time of `pushedWithinDays`. Default: the current time. */
  now?: Date | number;
  /** Default: `SMART_COLLECTION_PREVIEW_SIZE`. */
  previewSize?: number;
}

export const MAX_SMART_COLLECTIONS = 50;
export const MAX_SMART_COLLECTION_NAME = 60;
/** Per condition. */
export const MAX_SMART_COLLECTION_VALUES = 30;
export const MAX_SMART_COLLECTION_VALUE_LENGTH = 100;
export const MAX_SMART_COLLECTION_STARS = 1_000_000_000;
export const MAX_SMART_COLLECTION_DAYS = 36_500;
export const SMART_COLLECTION_PREVIEW_SIZE = 8;

const MS_PER_DAY = 86_400_000;
const MAX_LICENSE_LENGTH = 200;

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const ASCII = /^[\x20-\x7e]*$/;

function cleanText(value: string): string {
  const visible = ASCII.test(value) ? value : value.replace(/[\p{Cc}\p{Cf}\p{Cs}]+/gu, " ");
  return visible.replace(/\s+/g, " ").trim();
}

/** What two spellings of the same value have in common. */
function fold(value: string): string {
  return (ASCII.test(value) ? value : value.normalize("NFKC")).trim().toLowerCase();
}

/** Code units rather than `localeCompare`, which depends on the machine. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

type TextCondition =
  | "topicsAny"
  | "topicsAll"
  | "languagesIn"
  | "languagesExclude"
  | "tagsAny"
  | "listsAny";

const HASHED: ReadonlySet<SmartCollectionCondition> = new Set(["topicsAny", "topicsAll", "tagsAny"]);

function readValues(condition: TextCondition, value: unknown): string[] | SmartCollectionIssueCode {
  if (!Array.isArray(value)) return "invalid_value";
  const byKey = new Map<string, string>();
  for (const entry of value as unknown[]) {
    if (typeof entry !== "string") return "invalid_value";
    // Topics and tags are often written the way they are shown: #cli.
    const text = cleanText(HASHED.has(condition) ? entry.replace(/^[\s#＃]+/, "") : entry);
    if (text.length > MAX_SMART_COLLECTION_VALUE_LENGTH) return "value_too_long";
    if (text && !byKey.has(fold(text))) byKey.set(fold(text), text);
  }
  if (byKey.size > MAX_SMART_COLLECTION_VALUES) return "too_many_values";
  return [...byKey]
    .sort(([a], [b]) => compareText(a, b))
    // GitHub has no topic with a capital letter.
    .map(([key, text]) => (condition === "topicsAny" || condition === "topicsAll" ? key : text));
}

function readGroups(value: unknown): SmartCollectionLicenseGroup[] | SmartCollectionIssueCode {
  if (!Array.isArray(value)) return "invalid_value";
  const known: readonly unknown[] = SMART_COLLECTION_LICENSE_GROUPS;
  if (!(value as unknown[]).every((entry) => known.includes(entry))) return "invalid_value";
  return SMART_COLLECTION_LICENSE_GROUPS.filter((group) => (value as unknown[]).includes(group));
}

function readNumber(value: unknown, min: number, max: number): number | SmartCollectionIssueCode {
  if (typeof value !== "number") return "invalid_value";
  return Number.isInteger(value) && value >= min && value <= max ? value : "invalid_number";
}

function readCondition(
  condition: SmartCollectionCondition,
  value: unknown,
): SmartCollectionRules[SmartCollectionCondition] | SmartCollectionIssueCode {
  switch (condition) {
    case "licenseGroups":
      return readGroups(value);
    case "archived":
    case "hasNote":
    case "kept":
      return typeof value === "boolean" ? value : "invalid_value";
    case "minStars":
    case "maxStars":
      return readNumber(value, 0, MAX_SMART_COLLECTION_STARS);
    case "pushedWithinDays":
      return readNumber(value, 1, MAX_SMART_COLLECTION_DAYS);
    default:
      return readValues(condition, value);
  }
}

/**
 * Checks rules from any source and brings them into one form: values trimmed, listed once and
 * sorted, empty lists left out. Equal rules therefore serialize to the same text. Never throws.
 */
export function validateSmartCollectionRules(input: unknown): SmartCollectionValidation {
  const refuse = (issues: SmartCollectionIssue[]): SmartCollectionValidation => ({
    ok: false,
    rules: null,
    issues,
  });
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return refuse([{ code: "malformed" }]);
  }
  const record = input as Record<string, unknown>;
  const issues: SmartCollectionIssue[] = [];
  const known: readonly string[] = SMART_COLLECTION_CONDITIONS;
  if (Object.keys(record).some((key) => !known.includes(key) && record[key] !== undefined)) {
    issues.push({ code: "unknown_condition" });
  }

  const rules: SmartCollectionRules = {};
  for (const condition of SMART_COLLECTION_CONDITIONS) {
    const value = Object.hasOwn(record, condition) ? record[condition] : undefined;
    if (value === undefined) continue;
    const read = readCondition(condition, value);
    if (typeof read === "string") {
      issues.push({ code: read as SmartCollectionIssueCode, condition });
    } else if (!Array.isArray(read) || read.length > 0) {
      Object.assign(rules, { [condition]: read });
    }
  }

  const { minStars, maxStars, languagesIn, languagesExclude } = rules;
  if (minStars !== undefined && maxStars !== undefined && minStars > maxStars) {
    issues.push({ code: "stars_reversed", condition: "maxStars" });
  }
  const excluded = new Set(languagesExclude?.map(fold));
  if (languagesIn?.some((language) => excluded.has(fold(language)))) {
    issues.push({ code: "language_conflict", condition: "languagesExclude" });
  }
  if (issues.length === 0 && Object.keys(rules).length === 0) issues.push({ code: "no_conditions" });
  return issues.length > 0 ? refuse(issues) : { ok: true, rules, issues: [] };
}

/** The name as it is stored, or an empty string when nothing usable is left. */
export function cleanSmartCollectionName(name: unknown): string {
  if (typeof name !== "string") return "";
  return Array.from(cleanText(name)).slice(0, MAX_SMART_COLLECTION_NAME).join("").trimEnd();
}

/** One collection from any source, or null when a part of it cannot be used. */
export function normalizeSmartCollection(input: unknown): SmartCollection | null {
  if (!input || typeof input !== "object") return null;
  const { id, name: rawName, rules } = input as Record<string, unknown>;
  const name = cleanSmartCollectionName(rawName);
  if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || !name) return null;
  const checked = validateSmartCollectionRules(rules);
  return checked.ok ? { id, name, rules: checked.rules } : null;
}

/** The usable collections of a stored list, in their order. Broken ones do not affect the rest. */
export function normalizeSmartCollections(input: unknown): SmartCollection[] {
  if (!Array.isArray(input)) return [];
  const byId = new Map<string, SmartCollection>();
  for (const entry of input as unknown[]) {
    if (byId.size === MAX_SMART_COLLECTIONS) break;
    const collection = normalizeSmartCollection(entry);
    if (collection && !byId.has(collection.id)) byId.set(collection.id, collection);
  }
  return [...byId.values()];
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/** `null` means that the record does not say, which never counts as a match. */
type Verdict = boolean | null;
type Check = (record: SmartCollectionRecord) => Verdict;

const foldAll = (values: readonly string[] | null | undefined): string[] =>
  Array.isArray(values)
    ? (values as unknown[]).flatMap((value) => (typeof value === "string" ? [fold(value)] : []))
    : [];

function starsOf({ stars }: SmartCollectionRecord): number | null {
  return typeof stars === "number" && Number.isFinite(stars) && stars >= 0 ? stars : null;
}

function pushedMs({ pushedAt }: SmartCollectionRecord): number | null {
  if (typeof pushedAt !== "string" || !pushedAt) return null;
  const ms = parseUtcInstant(pushedAt) ?? Date.parse(pushedAt);
  return Number.isFinite(ms) ? ms : null;
}

/** The group of an SPDX id or expression, by the same rules as the license badge. */
export function smartCollectionLicenseGroup(license: unknown): SmartCollectionLicenseGroup {
  if (typeof license !== "string" || license.length > MAX_LICENSE_LENGTH) return "unknown";
  const { tier } = assessLicense(license, "en");
  if (tier === "permissive") return "permissive";
  return tier === "weak_copyleft" || tier === "strong_copyleft" ? "copyleft" : "unknown";
}

/** Prepares sets and thresholds once, so that looking at a record stays cheap. */
function compile(rules: SmartCollectionRules, now: number): Array<[SmartCollectionCondition, Check]> {
  const checks: Array<[SmartCollectionCondition, Check]> = [];
  const add = <K extends SmartCollectionCondition>(
    condition: K,
    build: (value: NonNullable<SmartCollectionRules[K]>) => Check,
  ) => {
    const value = rules[condition];
    if (value !== undefined) checks.push([condition, build(value as NonNullable<typeof value>)]);
  };
  const anyOf =
    (field: "topics" | "tags" | "lists") =>
    (values: string[]): Check => {
      const wanted = new Set(values.map(fold));
      return (record) => foldAll(record[field]).some((value) => wanted.has(value));
    };

  add("topicsAny", anyOf("topics"));
  add("topicsAll", (values) => {
    const wanted = values.map(fold);
    return (record) => {
      const own = new Set(foldAll(record.topics));
      return wanted.every((topic) => own.has(topic));
    };
  });
  const languageOf = ({ language }: SmartCollectionRecord) =>
    typeof language === "string" ? fold(language) : "";
  add("languagesIn", (values) => {
    const wanted = new Set(values.map(fold));
    return (record) => {
      const language = languageOf(record);
      return language ? wanted.has(language) : null;
    };
  });
  add("languagesExclude", (values) => {
    const unwanted = new Set(values.map(fold));
    return (record) => !unwanted.has(languageOf(record));
  });
  add("licenseGroups", (groups) => {
    // A library of thousands of repositories has a few dozen licenses.
    const known = new Map<unknown, boolean>();
    return ({ license }) => {
      let matches = known.get(license);
      if (matches === undefined) {
        matches = groups.includes(smartCollectionLicenseGroup(license));
        known.set(license, matches);
      }
      return matches;
    };
  });
  add("archived", (wanted) => (record) => (record.archived === true) === wanted);
  add("minStars", (min) => (record) => {
    const stars = starsOf(record);
    return stars === null ? null : stars >= min;
  });
  add("maxStars", (max) => (record) => {
    const stars = starsOf(record);
    return stars === null ? null : stars <= max;
  });
  add("pushedWithinDays", (days) => {
    const since = now - days * MS_PER_DAY;
    return (record) => {
      const ms = pushedMs(record);
      return ms === null ? null : ms >= since;
    };
  });
  add("hasNote", (wanted) => ({ note }) =>
    (typeof note === "string" && note.trim() !== "") === wanted);
  add("kept", (wanted) => (record) => (record.kept === true) === wanted);
  add("tagsAny", anyOf("tags"));
  add("listsAny", anyOf("lists"));
  return checks;
}

/** Each repository once, by the first record with its name. Records without a name are left out. */
function uniqueRecords<T extends SmartCollectionRecord>(records: readonly T[]): Map<string, T> {
  const byName = new Map<string, T>();
  if (!Array.isArray(records)) return byName;
  for (const record of records as readonly T[]) {
    if (typeof record?.fullName !== "string") continue;
    const key = fold(record.fullName);
    if (key && !byName.has(key)) byName.set(key, record);
  }
  return byName;
}

/**
 * The repositories of a library that match the rules, and what keeps the others out. Rules that do
 * not pass `validateSmartCollectionRules` match nothing.
 */
export function evaluateSmartCollection<T extends SmartCollectionRecord>(
  input: unknown,
  records: readonly T[],
  { now = Date.now(), previewSize = SMART_COLLECTION_PREVIEW_SIZE }: SmartCollectionOptions = {},
): SmartCollectionResult<T> {
  const { rules, issues } = validateSmartCollectionRules(input);
  const library = uniqueRecords(records);
  const matches: Array<{ key: string; stars: number; record: T }> = [];
  const reasons = new Map<SmartCollectionCondition, SmartCollectionReason>();

  if (rules) {
    const checks = compile(rules, Number(now));
    for (const [key, record] of library) {
      let misses = 0;
      let last: SmartCollectionReason | undefined;
      for (const [condition, check] of checks) {
        const verdict = check(record);
        if (verdict === true) continue;
        misses += 1;
        last = reasons.get(condition);
        if (!last) reasons.set(condition, (last = { condition, missed: 0, onlyMiss: 0, noData: 0 }));
        last.missed += 1;
        if (verdict === null) last.noData += 1;
      }
      if (misses === 0) matches.push({ key, stars: starsOf(record) ?? -1, record });
      else if (misses === 1) last!.onlyMiss += 1;
    }
  }

  matches.sort((a, b) => b.stars - a.stars || compareText(a.key, b.key));
  const matched = matches.map(({ record }) => record);
  const order = (reason: SmartCollectionReason) =>
    SMART_COLLECTION_CONDITIONS.indexOf(reason.condition);
  return {
    rules,
    issues,
    matched,
    matchCount: matched.length,
    preview: matched.slice(0, Math.max(0, Math.floor(previewSize) || 0)),
    totalCount: library.size,
    reasons: [...reasons.values()].sort((a, b) => b.missed - a.missed || order(a) - order(b)),
  };
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export interface SmartCollectionCopy {
  /** Names of the conditions, usable as field labels. */
  condition: Record<SmartCollectionCondition, string>;
  licenseGroup: Record<SmartCollectionLicenseGroup, string>;
  issue: Record<SmartCollectionIssueCode, string>;
  archived: string;
  notArchived: string;
  withNote: string;
  withoutNote: string;
  kept: string;
  notKept: string;
  pushedWithin: (days: string) => string;
  /** Between the values of one condition. */
  listSeparator: string;
  colon: string;
  matched: (count: string, total: string) => string;
}

const COPY: Record<SupportedLocale, SmartCollectionCopy> = {
  "zh-TW": {
    condition: {
      topicsAny: "主題（任一）",
      topicsAll: "主題（全部）",
      languagesIn: "語言",
      languagesExclude: "排除語言",
      licenseGroups: "授權",
      archived: "封存狀態",
      minStars: "最低星數",
      maxStars: "最高星數",
      pushedWithinDays: "最近更新（天內）",
      hasNote: "個人筆記",
      kept: "收錄狀態",
      tagsAny: "標籤（任一）",
      listsAny: "自訂清單（任一）",
    },
    licenseGroup: { permissive: "寬鬆授權", copyleft: "Copyleft", unknown: "不明或受限" },
    issue: {
      malformed: "無法讀取這組規則。",
      unknown_condition: "規則含有這個版本不支援的條件。",
      invalid_value: "這個條件的值無效。",
      invalid_number: "請輸入範圍內的整數。",
      too_many_values: `每個條件最多 ${MAX_SMART_COLLECTION_VALUES} 個值。`,
      value_too_long: "有一個值太長了。",
      stars_reversed: "最高星數不能低於最低星數。",
      language_conflict: "同一個語言不能既包含又排除。",
      no_conditions: "請至少設定一個條件。",
    },
    archived: "已封存",
    notArchived: "未封存",
    withNote: "有個人筆記",
    withoutNote: "沒有個人筆記",
    kept: "已收錄",
    notKept: "只在 GitHub 加星",
    pushedWithin: (days) => `${days} 天內有更新`,
    listSeparator: "、",
    colon: "：",
    matched: (count, total) => `${total} 個專案中有 ${count} 個符合`,
  },
  "zh-CN": {
    condition: {
      topicsAny: "主题（任一）",
      topicsAll: "主题（全部）",
      languagesIn: "语言",
      languagesExclude: "排除语言",
      licenseGroups: "许可证",
      archived: "归档状态",
      minStars: "最低星数",
      maxStars: "最高星数",
      pushedWithinDays: "最近更新（天内）",
      hasNote: "个人笔记",
      kept: "收录状态",
      tagsAny: "标签（任一）",
      listsAny: "自定义清单（任一）",
    },
    licenseGroup: { permissive: "宽松许可", copyleft: "Copyleft", unknown: "不明或受限" },
    issue: {
      malformed: "无法读取这组规则。",
      unknown_condition: "规则含有此版本不支持的条件。",
      invalid_value: "这个条件的值无效。",
      invalid_number: "请输入范围内的整数。",
      too_many_values: `每个条件最多 ${MAX_SMART_COLLECTION_VALUES} 个值。`,
      value_too_long: "有一个值太长了。",
      stars_reversed: "最高星数不能低于最低星数。",
      language_conflict: "同一种语言不能既包含又排除。",
      no_conditions: "请至少设置一个条件。",
    },
    archived: "已归档",
    notArchived: "未归档",
    withNote: "有个人笔记",
    withoutNote: "没有个人笔记",
    kept: "已收录",
    notKept: "仅在 GitHub 加星",
    pushedWithin: (days) => `${days} 天内有更新`,
    listSeparator: "、",
    colon: "：",
    matched: (count, total) => `${total} 个项目中有 ${count} 个符合`,
  },
  en: {
    condition: {
      topicsAny: "Topics (any)",
      topicsAll: "Topics (all)",
      languagesIn: "Languages",
      languagesExclude: "Exclude languages",
      licenseGroups: "License",
      archived: "Archive status",
      minStars: "Minimum stars",
      maxStars: "Maximum stars",
      pushedWithinDays: "Updated within (days)",
      hasNote: "Personal note",
      kept: "Saved status",
      tagsAny: "Tags (any)",
      listsAny: "My lists (any)",
    },
    licenseGroup: { permissive: "Permissive", copyleft: "Copyleft", unknown: "Unknown or restricted" },
    issue: {
      malformed: "These rules cannot be read.",
      unknown_condition: "The rules use a condition this version does not support.",
      invalid_value: "The value of this condition is not valid.",
      invalid_number: "Enter a whole number within range.",
      too_many_values: `Use at most ${MAX_SMART_COLLECTION_VALUES} values per condition.`,
      value_too_long: "One of the values is too long.",
      stars_reversed: "The maximum cannot be below the minimum.",
      language_conflict: "A language cannot be both included and excluded.",
      no_conditions: "Set at least one condition.",
    },
    archived: "Archived",
    notArchived: "Not archived",
    withNote: "With a personal note",
    withoutNote: "Without a personal note",
    kept: "Saved",
    notKept: "Only starred on GitHub",
    pushedWithin: (days) => `Updated within ${days} ${days === "1" ? "day" : "days"}`,
    listSeparator: ", ",
    colon: ": ",
    matched: (count, total) => `${count} of ${total} repositories match`,
  },
  ja: {
    condition: {
      topicsAny: "トピック（いずれか）",
      topicsAll: "トピック（すべて）",
      languagesIn: "言語",
      languagesExclude: "除外する言語",
      licenseGroups: "ライセンス",
      archived: "アーカイブ状態",
      minStars: "最小スター数",
      maxStars: "最大スター数",
      pushedWithinDays: "最近の更新（日以内）",
      hasNote: "個人メモ",
      kept: "保存状態",
      tagsAny: "タグ（いずれか）",
      listsAny: "リスト（いずれか）",
    },
    licenseGroup: { permissive: "寛容型", copyleft: "コピーレフト", unknown: "不明または制限あり" },
    issue: {
      malformed: "このルールは読み取れません。",
      unknown_condition: "このバージョンが対応していない条件が含まれています。",
      invalid_value: "この条件の値が正しくありません。",
      invalid_number: "範囲内の整数を入力してください。",
      too_many_values: `1 つの条件に使える値は ${MAX_SMART_COLLECTION_VALUES} 個までです。`,
      value_too_long: "長すぎる値があります。",
      stars_reversed: "最大スター数は最小スター数以上にしてください。",
      language_conflict: "同じ言語を対象と除外の両方には指定できません。",
      no_conditions: "条件を 1 つ以上設定してください。",
    },
    archived: "アーカイブ済み",
    notArchived: "未アーカイブ",
    withNote: "個人メモあり",
    withoutNote: "個人メモなし",
    kept: "保存済み",
    notKept: "GitHub のスターのみ",
    pushedWithin: (days) => `${days} 日以内に更新`,
    listSeparator: "、",
    colon: "：",
    matched: (count, total) => `${total} 件中 ${count} 件が一致`,
  },
  ko: {
    condition: {
      topicsAny: "토픽(하나 이상)",
      topicsAll: "토픽(모두)",
      languagesIn: "언어",
      languagesExclude: "제외할 언어",
      licenseGroups: "라이선스",
      archived: "보관 상태",
      minStars: "최소 스타 수",
      maxStars: "최대 스타 수",
      pushedWithinDays: "최근 업데이트(일 이내)",
      hasNote: "개인 메모",
      kept: "저장 상태",
      tagsAny: "태그(하나 이상)",
      listsAny: "내 목록(하나 이상)",
    },
    licenseGroup: { permissive: "퍼미시브", copyleft: "카피레프트", unknown: "알 수 없음 또는 제한적" },
    issue: {
      malformed: "이 규칙을 읽을 수 없습니다.",
      unknown_condition: "이 버전에서 지원하지 않는 조건이 있습니다.",
      invalid_value: "이 조건의 값이 올바르지 않습니다.",
      invalid_number: "범위 안의 정수를 입력하세요.",
      too_many_values: `조건마다 값은 ${MAX_SMART_COLLECTION_VALUES}개까지 쓸 수 있습니다.`,
      value_too_long: "너무 긴 값이 있습니다.",
      stars_reversed: "최대 스타 수는 최소 스타 수보다 작을 수 없습니다.",
      language_conflict: "같은 언어를 포함하면서 제외할 수 없습니다.",
      no_conditions: "조건을 하나 이상 설정하세요.",
    },
    archived: "보관됨",
    notArchived: "보관되지 않음",
    withNote: "개인 메모 있음",
    withoutNote: "개인 메모 없음",
    kept: "저장됨",
    notKept: "GitHub 스타만 있음",
    pushedWithin: (days) => `${days}일 이내 업데이트`,
    listSeparator: ", ",
    colon: ": ",
    matched: (count, total) => `저장소 ${total}개 중 ${count}개 일치`,
  },
};

/** The texts of a locale; English for anything unknown. */
export function getSmartCollectionCopy(locale?: string | null): SmartCollectionCopy {
  return COPY[normalizeLocale(locale, "en")];
}

/** All five locales group digits like this. */
const formatCount = (value: number) => String(value).replace(/\B(?=(\d{3})+$)/g, ",");

/** The rules in words, one phrase per condition. Empty for rules that are not valid. */
export function describeSmartCollectionRules(input: unknown, locale?: string | null): string[] {
  const { rules } = validateSmartCollectionRules(input);
  if (!rules) return [];
  const copy = getSmartCollectionCopy(locale);
  return SMART_COLLECTION_CONDITIONS.flatMap((condition) => {
    const value = rules[condition];
    if (value === undefined) return [];
    switch (condition) {
      case "archived":
        return value ? copy.archived : copy.notArchived;
      case "hasNote":
        return value ? copy.withNote : copy.withoutNote;
      case "kept":
        return value ? copy.kept : copy.notKept;
      case "pushedWithinDays":
        return copy.pushedWithin(formatCount(value as number));
      default: {
        const text = Array.isArray(value)
          ? value
              .map((entry) =>
                condition === "licenseGroups"
                  ? copy.licenseGroup[entry as SmartCollectionLicenseGroup]
                  : entry,
              )
              .join(copy.listSeparator)
          : formatCount(value as number);
        return `${copy.condition[condition]}${copy.colon}${text}`;
      }
    }
  });
}

/** One line about a result, such as "12 of 340 repositories match". */
export function describeSmartCollectionMatch(
  { matchCount, totalCount }: Pick<SmartCollectionResult, "matchCount" | "totalCount">,
  locale?: string | null,
): string {
  return getSmartCollectionCopy(locale).matched(formatCount(matchCount), formatCount(totalCount));
}
