/**
 * Signal Watchlist Engine: which new signals deserve an active alert.
 *
 * Pure, local and dependency-free. A watch rule is a structured filter (event kind, language,
 * topic, star range, curator count, license, keywords); an incoming event is checked against
 * every enabled rule and the matches become prioritized, deduplicated, rate-limited desktop
 * alerts in one of five locales.
 *
 * Two invariants shape every string that leaves this module:
 *
 *   - `personalNote` is never read. It is private to the user and must not reach a notification,
 *     a digest or any other surface outside their own screen.
 *   - Output text is sanitized: HTML tags and control characters are removed and credential
 *     shapes are masked.
 *
 * Keywords are matched with a plain lowercased `includes`, never with a regex built from user
 * input, so a rule can never cost more than a linear scan. Every map is a `Map` or a `Set`,
 * so an id of `__proto__` is just another string.
 */

export type AlertPriority = "high" | "medium" | "low";

export type SignalEventKind =
  | "curator_star"
  | "release_published"
  | "security_advisory"
  | "repo_milestone";

export interface SignalWatchRule {
  id: string;
  name: string;
  enabled: boolean;
  /** Empty or missing accepts every event kind. */
  eventKinds?: readonly SignalEventKind[];
  languages?: readonly string[];
  topics?: readonly string[];
  /** Substring match, case insensitive. */
  keywords?: readonly string[];
  excludeKeywords?: readonly string[];
  minStars?: number | null;
  maxStars?: number | null;
  minCurators?: number | null;
  permissiveLicenseOnly?: boolean;
  /** Defaults to true. */
  excludeArchived?: boolean;
  /** Defaults to "medium"; a security advisory is always raised to "high". */
  priority?: AlertPriority;
  /** Per rule, per run. Defaults to 10. */
  maxAlertsPerRun?: number;
}

export interface IncomingSignalEvent {
  /** Unique de-duplication key. */
  eventId: string;
  kind: SignalEventKind;
  /** `owner/repo`. */
  repoFullName: string;
  title?: string | null;
  summary?: string | null;
  language?: string | null;
  topics?: readonly string[];
  stars?: number | null;
  curatorCount?: number | null;
  licenseSpdx?: string | null;
  archived?: boolean;
  /** ISO timestamp. */
  occurredAt?: string | null;
  /** Strictly ignored. Never reaches a notification, a digest or any other output. */
  personalNote?: string | null;
}

export interface TriggeredSignalAlert {
  /** `${watchId}::${eventId}`. */
  alertKey: string;
  watchId: string;
  watchName: string;
  eventId: string;
  kind: SignalEventKind;
  repoFullName: string;
  priority: AlertPriority;
  /** Localized, sanitized, at most 120 characters. */
  headline: string;
  /** Localized, sanitized, at most 220 characters. */
  body: string;
  /** Machine readable summary of the conditions that matched. */
  matchedReasons: string[];
  occurredAt: string | null;
}

export interface SignalWatchEvaluationReport {
  locale: "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
  evaluatedAt: string;
  activeWatchCount: number;
  scannedEventCount: number;
  skippedSeenCount: number;
  /** Priority high to low, then newest first, then alert key. */
  alerts: TriggeredSignalAlert[];
  countsByPriority: Record<AlertPriority, number>;
  /** One localized line summarizing the run. */
  digestText: string;
}

export interface SignalWatchEvalOptions {
  /** zh-TW / zh-CN / en / ja / ko. Anything else falls back to en. */
  locale?: string;
  now?: Date | string;
  /** Exact, case sensitive keys of alerts that were already delivered. */
  seenAlertKeys?: Iterable<string>;
  /** Global cap. Defaults to 50. */
  maxTotalAlerts?: number;
}

/** The locales this engine can render in. */
export const SIGNAL_WATCH_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

const DEFAULT_MAX_ALERTS_PER_RUN = 10;
const DEFAULT_MAX_TOTAL_ALERTS = 50;

const MAX_HEADLINE_LENGTH = 120;
const MAX_BODY_LENGTH = 220;
const MAX_TITLE_LENGTH = 80;
const MAX_NAME_LENGTH = 60;
const MAX_TOKEN_LENGTH = 40;
const MAX_LICENSE_LENGTH = 40;
const MAX_REPO_NAME_LENGTH = 200;

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Credential shapes that must never reach a notification. Every pattern needs a long body, so
 * a false positive costs one word while a miss costs a key.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
];

const REDACTED = "[redacted]";

function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

/* ------------------------------------------------------------------ *
 * Text sanitation
 * ------------------------------------------------------------------ */

/** Control characters that would break a single line notification. */
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
/** Zero width and bidi characters: they hide a token or reorder a line. */
const INVISIBLE_CHARS =
  /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
/** An HTML tag, open or closed. */
const HTML_TAG = /<\/?[a-zA-Z][^<>]*>/g;

/** At most `max` characters, ellipsis included. */
function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  // The cheap check first: splitting a string into characters is only worth it near the cap.
  if (text.length <= max) return text;
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…`;
}

/**
 * Any value as safe single line text: credential shapes masked, invisibles dropped, HTML tags
 * removed, whitespace folded, length capped.
 */
function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  let text = redactSecrets(value);
  const visible = text.replace(INVISIBLE_CHARS, "");
  if (visible !== text) {
    // Redact again: dropping a zero width character can glue two halves of a key together.
    text = redactSecrets(visible);
  } else {
    text = visible;
  }
  text = text.replace(CONTROL_CHARS, " ");
  text = text.replace(HTML_TAG, " ");
  text = text.replace(/[<>]/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  return truncate(text, maxLength);
}

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

type WatchLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

const LOCALE_ALIASES: Readonly<Record<string, WatchLocale>> = {
  "zh-tw": "zh-TW",
  "zh-hant": "zh-TW",
  "zh-hant-tw": "zh-TW",
  "zh-hk": "zh-TW",
  "zh-mo": "zh-TW",
  "zh-cn": "zh-CN",
  "zh-hans": "zh-CN",
  "zh-hans-cn": "zh-CN",
  "zh-sg": "zh-CN",
  zh: "zh-CN",
  en: "en",
  ja: "ja",
  ko: "ko",
};

/** The locale to render in. Anything unknown falls back to en. */
function resolveLocale(input?: string | null): WatchLocale {
  if (typeof input !== "string") return "en";
  const key = input.trim().toLowerCase().replace(/_/g, "-");
  if (!key) return "en";
  const direct = LOCALE_ALIASES[key];
  if (direct) return direct;
  if (key.startsWith("zh-hant")) return "zh-TW";
  if (key.startsWith("zh-hans")) return "zh-CN";
  const base = key.split("-")[0];
  return LOCALE_ALIASES[base] ?? "en";
}

interface WatchCopy {
  priority: Readonly<Record<AlertPriority, string>>;
  kind: Readonly<Record<SignalEventKind, string>>;
  labels: Readonly<{
    kind: string;
    lang: string;
    topic: string;
    keyword: string;
    starsMin: string;
    starsMax: string;
    curators: string;
    license: string;
    archived: string;
  }>;
  /** Joins the matched conditions inside the alert body. */
  reasonSeparator: string;
  /** Renders `repo` and the watch name. */
  watchFormat: (repo: string, name: string) => string;
  /** The whole line used when nothing matched. */
  digestEmpty: string;
  /** One line overview of a finished run. */
  digest: (counts: Readonly<Record<AlertPriority, number>>, total: number) => string;
}

const COPY: Readonly<Record<WatchLocale, WatchCopy>> = {
  "zh-TW": {
    priority: { high: "高優先警示", medium: "中優先提醒", low: "低優先提示" },
    kind: {
      curator_star: "策展加星",
      release_published: "版本發布",
      security_advisory: "安全公告",
      repo_milestone: "儲存庫里程碑",
    },
    labels: {
      kind: "類型",
      lang: "語言",
      topic: "主題",
      keyword: "關鍵字",
      starsMin: "星數 ≥",
      starsMax: "星數 ≤",
      curators: "獨立策展者 ≥",
      license: "寬鬆授權",
      archived: "已封存",
    },
    reasonSeparator: "・",
    watchFormat: (repo, name) => `${repo}（${name}）`,
    digestEmpty: "訊號守望：目前沒有符合條件的訊號",
    digest: (counts, total) =>
      `訊號守望：${counts.high} 則高優先、${counts.medium} 則中優先、${counts.low} 則低優先（共 ${total} 則）`,
  },
  "zh-CN": {
    priority: { high: "高优先级警报", medium: "中优先级提醒", low: "低优先级提示" },
    kind: {
      curator_star: "策展加星",
      release_published: "版本发布",
      security_advisory: "安全公告",
      repo_milestone: "仓库里程碑",
    },
    labels: {
      kind: "类型",
      lang: "语言",
      topic: "主题",
      keyword: "关键词",
      starsMin: "星数 ≥",
      starsMax: "星数 ≤",
      curators: "独立策展者 ≥",
      license: "宽松授权",
      archived: "已归档",
    },
    reasonSeparator: "・",
    watchFormat: (repo, name) => `${repo}（${name}）`,
    digestEmpty: "信号守望：目前没有符合条件的信号",
    digest: (counts, total) =>
      `信号守望：${counts.high} 则高优先级、${counts.medium} 则中优先级、${counts.low} 则低优先级（共 ${total} 则）`,
  },
  en: {
    priority: { high: "High priority alert", medium: "Medium priority", low: "Low priority" },
    kind: {
      curator_star: "Curator star",
      release_published: "Release published",
      security_advisory: "Security advisory",
      repo_milestone: "Repository milestone",
    },
    labels: {
      kind: "kind",
      lang: "language",
      topic: "topic",
      keyword: "keyword",
      starsMin: "stars ≥",
      starsMax: "stars ≤",
      curators: "independent curators ≥",
      license: "permissive license",
      archived: "archived",
    },
    reasonSeparator: ", ",
    watchFormat: (repo, name) => `${repo} — ${name}`,
    digestEmpty: "Signal watchlist: no signals matched",
    digest: (counts, total) =>
      `Signal watchlist: ${counts.high} high, ${counts.medium} medium, ${counts.low} low (${total} total)`,
  },
  ja: {
    priority: { high: "優先度の高い通知", medium: "優先度中", low: "優先度低" },
    kind: {
      curator_star: "キュレーターのスター",
      release_published: "リリース公開",
      security_advisory: "セキュリティ通知",
      repo_milestone: "リポジトリの節目",
    },
    labels: {
      kind: "種類",
      lang: "言語",
      topic: "トピック",
      keyword: "キーワード",
      starsMin: "スター数 ≥",
      starsMax: "スター数 ≤",
      curators: "独立キュレーター数 ≥",
      license: "寛容なライセンス",
      archived: "アーカイブ済み",
    },
    reasonSeparator: "・",
    watchFormat: (repo, name) => `${repo}（${name}）`,
    digestEmpty: "シグナル監視：条件に合うシグナルはありません",
    digest: (counts, total) =>
      `シグナル監視：優先度高 ${counts.high} 件、優先度中 ${counts.medium} 件、優先度低 ${counts.low} 件（合計 ${total} 件）`,
  },
  ko: {
    priority: { high: "높은 우선순위 알림", medium: "중간 우선순위", low: "낮은 우선순위" },
    kind: {
      curator_star: "큐레이터 스타",
      release_published: "릴리스 공개",
      security_advisory: "보안 권고",
      repo_milestone: "저장소 이정표",
    },
    labels: {
      kind: "유형",
      lang: "언어",
      topic: "주제",
      keyword: "키워드",
      starsMin: "스타 수 ≥",
      starsMax: "스타 수 ≤",
      curators: "독립 큐레이터 수 ≥",
      license: "허용 라이선스",
      archived: "보관됨",
    },
    reasonSeparator: "・",
    watchFormat: (repo, name) => `${repo}（${name}）`,
    digestEmpty: "시그널 워치리스트: 조건에 맞는 시그널이 없습니다",
    digest: (counts, total) =>
      `시그널 워치리스트: 우선순위 높음 ${counts.high}건, 중간 ${counts.medium}건, 낮음 ${counts.low}건 (총 ${total}건)`,
  },
};

/* ------------------------------------------------------------------ *
 * Matching
 * ------------------------------------------------------------------ */

const EVENT_KINDS: ReadonlySet<string> = new Set([
  "curator_star",
  "release_published",
  "security_advisory",
  "repo_milestone",
]);

/** Licenses that carry no obligation for a commercial adopter. */
const PERMISSIVE_LICENSES: ReadonlySet<string> = new Set([
  "mit",
  "apache-2.0",
  "bsd-2-clause",
  "bsd-3-clause",
  "isc",
  "unlicense",
  "0bsd",
  "cc0-1.0",
  "zlib",
  "bsl-1.0",
]);

/** `owner/repo`, GitHub shaped. */
const REPO_FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*$/;

function isValidRepoFullName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value.length > MAX_REPO_NAME_LENGTH) return false;
  if (!REPO_FULL_NAME.test(value)) return false;
  // A doubled dot hides a path segment; no repository name carries one.
  return !value.includes("..");
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

/** A finite, non negative integer, or null. */
function asCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.floor(value);
}

/** A bound that is not a usable number means "no bound". */
function asBound(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.floor(value);
}

function asLimit(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value <= 0) return 0;
  return Math.floor(value);
}

type ReasonCode =
  | "kind"
  | "lang"
  | "topic"
  | "keyword"
  | "starsMin"
  | "starsMax"
  | "curators"
  | "license"
  | "archived";

interface ReasonRecord {
  code: ReasonCode;
  /** Display value, already sanitized. */
  value?: string;
}

interface PreparedEvent {
  eventId: string;
  kind: SignalEventKind;
  repoFullName: string;
  /** Sanitized title, may be empty. */
  title: string;
  /** Lowercased haystack for keyword matching. */
  searchText: string;
  language: string | null;
  languageLower: string | null;
  topicsLower: Set<string>;
  stars: number | null;
  curators: number | null;
  licenseSpdx: string | null;
  /** The lowercased license key, ready for the permissive lookup. */
  licenseKey: string | null;
  archived: boolean;
  occurredAt: string | null;
  /** Epoch milliseconds, or negative infinity when unknown. */
  ts: number;
}

interface CompiledRule {
  rule: SignalWatchRule;
  name: string;
  kinds: Set<string> | null;
  languages: Set<string> | null;
  topics: Set<string> | null;
  keywords: string[] | null;
  excludeKeywords: string[] | null;
  minStars: number | null;
  maxStars: number | null;
  minCurators: number | null;
  permissiveOnly: boolean;
  excludeArchived: boolean;
  priority: AlertPriority;
  maxAlerts: number;
}

/** Prepares an event once, so 50 rules can share the same sanitized text. */
function prepareEvent(raw: unknown): PreparedEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as IncomingSignalEvent;
  if (typeof event.eventId !== "string" || event.eventId.trim() === "") return null;
  if (typeof event.kind !== "string" || !EVENT_KINDS.has(event.kind)) return null;
  if (!isValidRepoFullName(event.repoFullName)) return null;

  const title = sanitizeText(event.title, MAX_TITLE_LENGTH);
  const summary = sanitizeText(event.summary, MAX_BODY_LENGTH);
  const topics = asStringArray(event.topics);
  const topicsLower = new Set<string>();
  for (const topic of topics) topicsLower.add(topic.toLowerCase());

  const language =
    typeof event.language === "string" && event.language.trim() ? event.language.trim() : null;
  const licenseSpdx =
    typeof event.licenseSpdx === "string" && event.licenseSpdx.trim()
      ? sanitizeText(event.licenseSpdx, MAX_LICENSE_LENGTH)
      : null;

  let occurredAt: string | null = null;
  let ts = Number.NEGATIVE_INFINITY;
  if (typeof event.occurredAt === "string" && event.occurredAt.trim()) {
    const parsed = Date.parse(event.occurredAt.trim());
    if (Number.isFinite(parsed)) {
      ts = parsed;
      occurredAt = new Date(parsed).toISOString();
    }
  }

  // The private note is never read, so it can never reach the haystack either.
  const haystack = `${title} ${summary} ${topics.join(" ")}`.toLowerCase();

  return {
    eventId: event.eventId,
    kind: event.kind,
    repoFullName: event.repoFullName,
    title,
    searchText: haystack,
    language,
    languageLower: language ? language.toLowerCase() : null,
    topicsLower,
    stars: asCount(event.stars),
    curators: asCount(event.curatorCount),
    licenseSpdx,
    licenseKey: licenseSpdx ? licenseSpdx.toLowerCase() : null,
    archived: event.archived === true,
    occurredAt,
    ts,
  };
}

function compileRule(rule: SignalWatchRule): CompiledRule {
  const kinds = asStringArray(rule.eventKinds);
  const languages = asStringArray(rule.languages);
  const topics = asStringArray(rule.topics);
  const keywords = asStringArray(rule.keywords).map((k) => k.toLowerCase());
  const excludeKeywords = asStringArray(rule.excludeKeywords).map((k) => k.toLowerCase());

  return {
    rule,
    name: sanitizeText(rule.name, MAX_NAME_LENGTH),
    kinds: kinds.length ? new Set(kinds.map((k) => k.toLowerCase())) : null,
    languages: languages.length ? new Set(languages.map((l) => l.toLowerCase())) : null,
    topics: topics.length ? new Set(topics.map((t) => t.toLowerCase())) : null,
    keywords: keywords.length ? keywords : null,
    excludeKeywords: excludeKeywords.length ? excludeKeywords : null,
    minStars: asBound(rule.minStars),
    maxStars: asBound(rule.maxStars),
    minCurators: asBound(rule.minCurators),
    permissiveOnly: rule.permissiveLicenseOnly === true,
    excludeArchived: rule.excludeArchived !== false,
    priority:
      rule.priority === "high" || rule.priority === "medium" || rule.priority === "low"
        ? rule.priority
        : "medium",
    maxAlerts: asLimit(rule.maxAlertsPerRun, DEFAULT_MAX_ALERTS_PER_RUN),
  };
}

/**
 * The conditions an event satisfies for a rule, or null when it does not match. A rule that
 * specifies no condition at all matches every valid event.
 *
 * With `collect` false the function only answers the yes or the no and allocates nothing, so a
 * sweep of 50 rules over 5,000 events stays cheap. The matched conditions are rebuilt for the
 * few candidates that survive the per rule cap.
 */
function matchRule(
  compiled: CompiledRule,
  event: PreparedEvent,
  collect: boolean,
): ReasonRecord[] | null {
  const reasons: ReasonRecord[] | null = collect ? [] : null;

  if (compiled.kinds) {
    if (!compiled.kinds.has(event.kind)) return null;
    if (reasons) reasons.push({ code: "kind", value: event.kind });
  }

  if (compiled.languages) {
    if (!event.languageLower || !compiled.languages.has(event.languageLower)) return null;
    if (reasons) {
      reasons.push({ code: "lang", value: sanitizeText(event.language, MAX_TOKEN_LENGTH) });
    }
  }

  if (compiled.topics) {
    let matchedTopic: string | null = null;
    for (const topic of event.topicsLower) {
      if (compiled.topics.has(topic)) {
        matchedTopic = topic;
        break;
      }
    }
    if (matchedTopic === null) return null;
    if (reasons) {
      reasons.push({ code: "topic", value: sanitizeText(matchedTopic, MAX_TOKEN_LENGTH) });
    }
  }

  if (compiled.excludeKeywords) {
    for (const keyword of compiled.excludeKeywords) {
      if (event.searchText.includes(keyword)) return null;
    }
  }

  if (compiled.keywords) {
    let matchedKeyword: string | null = null;
    for (const keyword of compiled.keywords) {
      if (event.searchText.includes(keyword)) {
        matchedKeyword = keyword;
        break;
      }
    }
    if (matchedKeyword === null) return null;
    if (reasons) {
      reasons.push({ code: "keyword", value: sanitizeText(matchedKeyword, MAX_TOKEN_LENGTH) });
    }
  }

  if (compiled.minStars !== null) {
    if (event.stars === null || event.stars < compiled.minStars) return null;
    if (reasons) reasons.push({ code: "starsMin", value: String(compiled.minStars) });
  }

  if (compiled.maxStars !== null) {
    if (event.stars === null || event.stars > compiled.maxStars) return null;
    if (reasons) reasons.push({ code: "starsMax", value: String(compiled.maxStars) });
  }

  if (compiled.minCurators !== null) {
    if (event.curators === null || event.curators < compiled.minCurators) return null;
    if (reasons) reasons.push({ code: "curators", value: String(compiled.minCurators) });
  }

  if (compiled.permissiveOnly) {
    if (!event.licenseKey || !PERMISSIVE_LICENSES.has(event.licenseKey)) return null;
    if (reasons) reasons.push({ code: "license", value: event.licenseSpdx ?? "" });
  }

  if (compiled.excludeArchived) {
    if (event.archived) return null;
  } else if (event.archived) {
    if (reasons) reasons.push({ code: "archived" });
  }

  return reasons ?? [];
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

function reasonToken(reason: ReasonRecord): string {
  switch (reason.code) {
    case "kind":
      return `kind:${reason.value ?? ""}`;
    case "lang":
      return `lang:${reason.value ?? ""}`;
    case "topic":
      return `topic:${reason.value ?? ""}`;
    case "keyword":
      return `keyword:${reason.value ?? ""}`;
    case "starsMin":
      return `stars>=${reason.value ?? ""}`;
    case "starsMax":
      return `stars<=${reason.value ?? ""}`;
    case "curators":
      return `curators>=${reason.value ?? ""}`;
    case "license":
      return `license:${reason.value ?? ""}`;
    case "archived":
      return "archived";
  }
}

function localizeReasons(copy: WatchCopy, reasons: ReasonRecord[]): string {
  const parts: string[] = [];
  for (const reason of reasons) {
    switch (reason.code) {
      case "kind": {
        const kind = reason.value;
        parts.push(
          kind && EVENT_KINDS.has(kind)
            ? `${copy.labels.kind} ${copy.kind[kind as SignalEventKind]}`
            : copy.labels.kind,
        );
        break;
      }
      case "lang":
        parts.push(`${copy.labels.lang} ${reason.value ?? ""}`);
        break;
      case "topic":
        parts.push(`${copy.labels.topic} ${reason.value ?? ""}`);
        break;
      case "keyword":
        parts.push(`${copy.labels.keyword} ${reason.value ?? ""}`);
        break;
      case "starsMin":
        parts.push(`${copy.labels.starsMin} ${reason.value ?? ""}`);
        break;
      case "starsMax":
        parts.push(`${copy.labels.starsMax} ${reason.value ?? ""}`);
        break;
      case "curators":
        parts.push(`${copy.labels.curators} ${reason.value ?? ""}`);
        break;
      case "license":
        parts.push(`${copy.labels.license} ${reason.value ?? ""}`);
        break;
      case "archived":
        parts.push(copy.labels.archived);
        break;
    }
  }
  return parts.join(copy.reasonSeparator);
}

/** The effective priority of one match. A security advisory is always worth interrupting for. */
function effectivePriority(rulePriority: AlertPriority, kind: SignalEventKind): AlertPriority {
  return kind === "security_advisory" ? "high" : rulePriority;
}

interface Candidate {
  alert: TriggeredSignalAlert;
  ts: number;
}

function buildCandidate(
  compiled: CompiledRule,
  event: PreparedEvent,
  reasons: ReasonRecord[],
  copy: WatchCopy,
): Candidate {
  const priority = effectivePriority(compiled.priority, event.kind);
  const matchedReasons = reasons.map(reasonToken);
  const reasonPhrase = localizeReasons(copy, reasons);

  const headline = truncate(
    `${copy.priority[priority]} · ${copy.kind[event.kind]} · ${event.repoFullName}`,
    MAX_HEADLINE_LENGTH,
  );

  const bodyParts: string[] = [];
  if (event.title) bodyParts.push(event.title);
  bodyParts.push(compiled.name ? copy.watchFormat(event.repoFullName, compiled.name) : event.repoFullName);
  if (reasonPhrase) bodyParts.push(reasonPhrase);
  const body = truncate(bodyParts.join(" — "), MAX_BODY_LENGTH);

  return {
    ts: event.ts,
    alert: {
      alertKey: `${compiled.rule.id}::${event.eventId}`,
      watchId: compiled.rule.id,
      watchName: compiled.name,
      eventId: event.eventId,
      kind: event.kind,
      repoFullName: event.repoFullName,
      priority,
      headline,
      body,
      matchedReasons,
      occurredAt: event.occurredAt,
    },
  };
}

const PRIORITY_ORDER: Readonly<Record<AlertPriority, number>> = { high: 0, medium: 1, low: 2 };

/**
 * The cheapest possible description of a match: enough to rank it, but not enough to render
 * it. A rule keeps only the best few, so the expensive rendering happens a handful of times
 * instead of once per event.
 */
interface Pick {
  /** Priority rank, lower is more important. */
  p: number;
  /** Epoch milliseconds of the event. */
  ts: number;
  event: PreparedEvent;
}

/** Best first: priority, then newest, then the event id so the order never wobbles. */
function comparePick(a: Pick, b: Pick): number {
  if (a.p !== b.p) return a.p - b.p;
  if (a.ts !== b.ts) return b.ts - a.ts;
  if (a.event.eventId < b.event.eventId) return -1;
  if (a.event.eventId > b.event.eventId) return 1;
  return 0;
}

/** Keeps the best `limit` picks, sorted from best to worst. */
function insertPick(kept: Pick[], pick: Pick, limit: number): void {
  if (limit <= 0) return;
  let index = kept.length;
  while (index > 0 && comparePick(pick, kept[index - 1]) < 0) index -= 1;
  if (index >= limit) return;
  kept.splice(index, 0, pick);
  if (kept.length > limit) kept.length = limit;
}

/** Priority first, then newest first, then the alert key so the order never wobbles. */
function compareCandidates(a: Candidate, b: Candidate): number {
  const byPriority = PRIORITY_ORDER[a.alert.priority] - PRIORITY_ORDER[b.alert.priority];
  if (byPriority !== 0) return byPriority;
  if (a.ts !== b.ts) return b.ts - a.ts;
  if (a.alert.alertKey < b.alert.alertKey) return -1;
  if (a.alert.alertKey > b.alert.alertKey) return 1;
  return 0;
}

function resolveEvaluatedAt(now: Date | string | undefined): string {
  if (now instanceof Date) {
    const ms = now.getTime();
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  } else if (typeof now === "string") {
    const parsed = Date.parse(now);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

/* ------------------------------------------------------------------ *
 * Evaluation
 * ------------------------------------------------------------------ */

/**
 * Scores every incoming event against every enabled watch rule and returns the alerts that
 * deserve to be shown, most important and newest first.
 */
export function evaluateSignalWatches(
  watches: readonly SignalWatchRule[],
  events: readonly IncomingSignalEvent[],
  options?: SignalWatchEvalOptions,
): SignalWatchEvaluationReport {
  const locale = resolveLocale(options?.locale);
  const copy = COPY[locale];
  const evaluatedAt = resolveEvaluatedAt(options?.now);
  const maxTotal = asLimit(options?.maxTotalAlerts, DEFAULT_MAX_TOTAL_ALERTS);

  const seen = new Set<string>();
  if (options?.seenAlertKeys) {
    for (const key of options.seenAlertKeys) {
      if (typeof key === "string") seen.add(key);
    }
  }

  const activeWatches: SignalWatchRule[] = [];
  for (const rule of watches ?? []) {
    if (!rule || typeof rule !== "object") continue;
    if (rule.enabled === false) continue;
    if (typeof rule.id !== "string" || rule.id.trim() === "") continue;
    activeWatches.push(rule);
  }

  const prepared: PreparedEvent[] = [];
  for (const raw of events ?? []) {
    const event = prepareEvent(raw);
    if (event) prepared.push(event);
  }

  const candidates: Candidate[] = [];
  let skippedSeenCount = 0;

  for (const rule of activeWatches) {
    const compiled = compileRule(rule);
    const kept: Pick[] = [];
    for (const event of prepared) {
      if (!matchRule(compiled, event, false)) continue;
      const alertKey = `${rule.id}::${event.eventId}`;
      if (seen.has(alertKey)) {
        skippedSeenCount += 1;
        continue;
      }
      insertPick(
        kept,
        {
          p: PRIORITY_ORDER[effectivePriority(compiled.priority, event.kind)],
          ts: event.ts,
          event,
        },
        compiled.maxAlerts,
      );
    }
    for (const pick of kept) {
      const reasons = matchRule(compiled, pick.event, true) ?? [];
      candidates.push(buildCandidate(compiled, pick.event, reasons, copy));
    }
  }

  candidates.sort(compareCandidates);
  const alerts = candidates.slice(0, maxTotal).map((candidate) => candidate.alert);

  const countsByPriority: Record<AlertPriority, number> = { high: 0, medium: 0, low: 0 };
  for (const alert of alerts) countsByPriority[alert.priority] += 1;

  return {
    locale,
    evaluatedAt,
    activeWatchCount: activeWatches.length,
    scannedEventCount: prepared.length,
    skippedSeenCount,
    alerts,
    countsByPriority,
    digestText:
      alerts.length === 0 ? copy.digestEmpty : copy.digest(countsByPriority, alerts.length),
  };
}