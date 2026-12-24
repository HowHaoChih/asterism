/**
 * Curator digest publisher.
 *
 * Turns a window of curated GitHub signals into a publishable "curator digest" in three
 * formats: an editorial Markdown issue for Substack / Ghost / Notion, a compact chat digest for
 * Slack / Discord / Teams, and a plain-text newsletter.
 *
 * The rules that make the output safe to publish:
 * - Private notes (`personalNote`) never leave the process unless the caller explicitly opts in,
 *   and even then they are sanitised and truncated.
 * - Credential-shaped text is masked before it is written anywhere, at build time and again at
 *   render time.
 * - Only `https://github.com/<owner>/<repo>` links are ever printed; a URL that was smuggled
 *   into the report is rebuilt from the validated repository name instead of being trusted.
 * - Untrusted text is escaped so that it cannot break the structure of the document it lands in.
 * - The output is deterministic: the same input always renders the same bytes.
 */
import { redactForPublic } from "./awesomeExport.ts";
import { SECRET_PLACEHOLDER } from "./gistSync.ts";
import { parseUtcInstant } from "./isoTime.ts";

export type DigestLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** The window sizes the product offers in the UI. Any positive integer is accepted as well. */
export type DigestWindowDays = 7 | 14 | 30 | 90;

export const DIGEST_WINDOW_DAYS: readonly DigestWindowDays[] = [7, 14, 30, 90];

export type DigestFormat = "editorial_markdown" | "team_chat" | "plain_text";

export const DIGEST_FORMATS: readonly DigestFormat[] = [
  "editorial_markdown",
  "team_chat",
  "plain_text",
];

export type DigestSectionId =
  | "tastemaker_picks"
  | "rising_gems"
  | "fresh_discoveries"
  | "notable_releases";

export interface DigestRepoInput {
  /** `owner/repo`. Anything that is not a safe GitHub name is dropped. */
  fullName: string;
  description?: string | null;
  language?: string | null;
  topics?: readonly string[] | null;
  stars?: number | null;
  /** ISO timestamp of the star. */
  starredAt?: string | null;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  archived?: boolean | null;
  licenseSpdx?: string | null;
  /** Logins of the curators who endorsed the repository. */
  curators?: readonly string[] | null;
  /** Private note. Never published unless explicitly opted in. */
  personalNote?: string | null;
}

export interface DigestReleaseInput {
  repoFullName: string;
  tagName: string;
  title?: string | null;
  publishedAt?: string | null;
  summary?: string | null;
  isBreaking?: boolean | null;
}

export interface CuratorDigestOptions {
  /** Any locale string. Unknown locales fall back to English. */
  locale?: string;
  /** Default 7. Illegal values fall back to 7, the hard maximum is 365. */
  windowDays?: number;
  /** The end of the window. Fixes it for deterministic tests. */
  now?: Date | string | number;
  /** Custom title. Blank titles fall back to a localized default. */
  title?: string;
  /** Signed as `@handle`. Only shown when it is a legal GitHub handle. */
  curatorHandle?: string;
  /** Default 8, clamped to 1..30, applied per section. */
  maxReposPerSection?: number;
  /** Default 6, clamped to 1..20. */
  maxReleases?: number;
  /** Default false. Private notes stay out of the report until this is turned on. */
  includePersonalNotes?: boolean;
  /** Default true: archived repositories are not curated. */
  excludeArchived?: boolean;
}

export interface DigestSectionItem {
  kind: "repo" | "release";
  /** Stable, unique inside one report. */
  id: string;
  fullName: string;
  title: string;
  /** Always `https://github.com/<owner>/<repo>`. */
  url: string;
  description: string;
  language: string;
  stars: number | null;
  topics: string[];
  curators: string[];
  /** Empty unless `includePersonalNotes` was on when the report was built. */
  personalNote: string;
  tagName: string;
  publishedAt: string;
  isBreaking: boolean;
}

export interface CuratorDigestSection {
  id: DigestSectionId;
  title: string;
  items: DigestSectionItem[];
}

export interface CuratorDigestReport {
  locale: DigestLocale;
  title: string;
  windowDays: number;
  periodStartIso: string;
  periodEndIso: string;
  /** Valid, de-duplicated repositories that entered the pipeline. */
  totalReposConsidered: number;
  /** Repositories that actually appear in a section. */
  includedRepoCount: number;
  /** Releases that actually appear in a section. */
  includedReleaseCount: number;
  topTopics: Array<{ topic: string; count: number }>;
  topLanguages: Array<{ language: string; count: number }>;
  estimatedReadMinutes: number;
  sections: CuratorDigestSection[];
  summaryLine: string;
  /** How many credential-shaped fragments were masked while building the report. */
  redactedSecretCount: number;
  /** Empty when the curator stays anonymous. */
  curatorHandle: string;
}

/* ------------------------------------------------------------------ *
 * Locale copy
 * ------------------------------------------------------------------ */

export interface DigestCopy {
  locale: DigestLocale;
  defaultTitle: (days: number) => string;
  summary: (repos: number, releases: number, days: number) => string;
  emptySummary: (days: number) => string;
  sectionTitles: Record<DigestSectionId, string>;
  labels: {
    period: string;
    days: string;
    curatedBy: string;
    anonymous: string;
    repositories: string;
    releases: string;
    readTime: string;
    minutes: string;
    topTopics: string;
    topLanguages: string;
    language: string;
    topics: string;
    curators: string;
    license: string;
    stars: string;
    breaking: string;
    published: string;
    note: string;
    none: string;
    empty: string;
    unknown: string;
  };
}

const COPY: Record<DigestLocale, DigestCopy> = {
  "zh-TW": {
    locale: "zh-TW",
    defaultTitle: (days) => `近 ${days} 天開源策展精選`,
    summary: (repos, releases, days) =>
      `近 ${days} 天精選 ${repos} 個專案、${releases} 個重要版本發布。`,
    emptySummary: (days) => `近 ${days} 天沒有新的策展項目。`,
    sectionTitles: {
      tastemaker_picks: "伯樂首選",
      rising_gems: "潛力新星",
      fresh_discoveries: "新鮮發現",
      notable_releases: "重要版本",
    },
    labels: {
      period: "區間",
      days: "天",
      curatedBy: "策展人",
      anonymous: "匿名策展人",
      repositories: "收錄專案",
      releases: "版本發布",
      readTime: "預估閱讀",
      minutes: "分鐘",
      topTopics: "熱門主題",
      topLanguages: "語言分佈",
      language: "語言",
      topics: "主題",
      curators: "推薦伯樂",
      license: "授權",
      stars: "星",
      breaking: "重大變更",
      published: "發布日期",
      note: "策展筆記",
      none: "無",
      empty: "（本區本期無項目）",
      unknown: "未知",
    },
  },
  "zh-CN": {
    locale: "zh-CN",
    defaultTitle: (days) => `近 ${days} 天开源策展精选`,
    summary: (repos, releases, days) =>
      `近 ${days} 天精选 ${repos} 个项目、${releases} 个重要版本发布。`,
    emptySummary: (days) => `近 ${days} 天没有新的策展项目。`,
    sectionTitles: {
      tastemaker_picks: "伯乐首选",
      rising_gems: "潜力新星",
      fresh_discoveries: "新鲜发现",
      notable_releases: "重要版本",
    },
    labels: {
      period: "区间",
      days: "天",
      curatedBy: "策展人",
      anonymous: "匿名策展人",
      repositories: "收录项目",
      releases: "版本发布",
      readTime: "预计阅读",
      minutes: "分钟",
      topTopics: "热门主题",
      topLanguages: "语言分布",
      language: "语言",
      topics: "主题",
      curators: "推荐伯乐",
      license: "授权",
      stars: "星",
      breaking: "重大变更",
      published: "发布日期",
      note: "策展笔记",
      none: "无",
      empty: "（本区本期无项目）",
      unknown: "未知",
    },
  },
  en: {
    locale: "en",
    defaultTitle: (days) => `Open Source Curation Digest: Last ${days} Days`,
    summary: (repos, releases, days) =>
      `${repos} curated repositories and ${releases} notable releases from the last ${days} days.`,
    emptySummary: (days) => `No new curated projects in the last ${days} days.`,
    sectionTitles: {
      tastemaker_picks: "Tastemaker picks",
      rising_gems: "Rising gems",
      fresh_discoveries: "Fresh discoveries",
      notable_releases: "Notable releases",
    },
    labels: {
      period: "Period",
      days: "days",
      curatedBy: "Curated by",
      anonymous: "anonymous curator",
      repositories: "Repositories",
      releases: "Releases",
      readTime: "Estimated read",
      minutes: "min",
      topTopics: "Top topics",
      topLanguages: "Top languages",
      language: "Language",
      topics: "Topics",
      curators: "Curators",
      license: "License",
      stars: "stars",
      breaking: "Breaking change",
      published: "Published",
      note: "Curator note",
      none: "none",
      empty: "(no items in this section)",
      unknown: "Unknown",
    },
  },
  ja: {
    locale: "ja",
    defaultTitle: (days) => `直近 ${days} 日間のオープンソース厳選`,
    summary: (repos, releases, days) =>
      `直近 ${days} 日間で ${repos} 件のプロジェクトと ${releases} 件の重要なリリースを選考しました。`,
    emptySummary: (days) => `直近 ${days} 日間に新しい厳選項目はありません。`,
    sectionTitles: {
      tastemaker_picks: "キュレーター厳選",
      rising_gems: "注目株",
      fresh_discoveries: "新着発見",
      notable_releases: "重要なリリース",
    },
    labels: {
      period: "期間",
      days: "日間",
      curatedBy: "キュレーター",
      anonymous: "匿名キュレーター",
      repositories: "掲載プロジェクト",
      releases: "リリース",
      readTime: "読了目安",
      minutes: "分",
      topTopics: "主要トピック",
      topLanguages: "言語の分布",
      language: "言語",
      topics: "トピック",
      curators: "推薦キュレーター",
      license: "ライセンス",
      stars: "スター",
      breaking: "破壊的変更",
      published: "公開日",
      note: "キュレーターノート",
      none: "なし",
      empty: "（このセクションには項目がありません）",
      unknown: "不明",
    },
  },
  ko: {
    locale: "ko",
    defaultTitle: (days) => `최근 ${days}일간의 오픈소스 큐레이션`,
    summary: (repos, releases, days) =>
      `최근 ${days}일 동안 ${repos}개 프로젝트와 ${releases}개의 중요한 릴리스를 엄선했습니다.`,
    emptySummary: (days) => `최근 ${days}일 동안 새로운 큐레이션 항목이 없습니다.`,
    sectionTitles: {
      tastemaker_picks: "큐레이터 엄선",
      rising_gems: "주목할 신작",
      fresh_discoveries: "새로운 발견",
      notable_releases: "중요한 릴리스",
    },
    labels: {
      period: "기간",
      days: "일",
      curatedBy: "큐레이터",
      anonymous: "익명 큐레이터",
      repositories: "수록 프로젝트",
      releases: "릴리스",
      readTime: "예상 읽기 시간",
      minutes: "분",
      topTopics: "인기 토픽",
      topLanguages: "언어 분포",
      language: "언어",
      topics: "토픽",
      curators: "추천 큐레이터",
      license: "라이선스",
      stars: "스타",
      breaking: "호환성 깨짐",
      published: "발행일",
      note: "큐레이터 노트",
      none: "없음",
      empty: "(이번 구간에 항목 없음)",
      unknown: "알 수 없음",
    },
  },
};

const LOCALE_ALIASES: Record<string, DigestLocale> = {
  "zh-tw": "zh-TW",
  "zh-hant": "zh-TW",
  "zh-hk": "zh-TW",
  "zh-mo": "zh-TW",
  "zh-cn": "zh-CN",
  "zh-hans": "zh-CN",
  "zh-sg": "zh-CN",
  en: "en",
  ja: "ja",
  ko: "ko",
};

/** Unknown and malformed locales fall back to English. */
function resolveLocale(input: unknown): DigestLocale {
  if (typeof input !== "string") return "en";
  const low = input.trim().toLowerCase().replace(/_/g, "-");
  if (!low) return "en";
  const exact = LOCALE_ALIASES[low];
  if (exact) return exact;
  const head = low.split("-")[0] ?? "";
  const headAlias = LOCALE_ALIASES[head];
  if (headAlias) return headAlias;
  if (low.startsWith("zh-hant") || low.startsWith("zh-tw")) return "zh-TW";
  if (low.startsWith("zh-hans") || low.startsWith("zh-cn")) return "zh-CN";
  return "en";
}

/** The complete copy table for a locale. Unknown locales fall back to English. */
export function getDigestCopy(locale?: string): DigestCopy {
  return COPY[resolveLocale(locale)];
}

/* ------------------------------------------------------------------ *
 * Redaction and text hygiene
 * ------------------------------------------------------------------ */

/** What a masked credential looks like in the output. */
export const CURATOR_DIGEST_REDACTION = "[REDACTED]";

/**
 * Credential shapes. Each pattern is replaced as a whole, so no tail of a longer token
 * survives. The shapes are written as patterns, never as literal tokens.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  // A long run that contains a digit or an upper-case letter, so "sk-queue-processing" stays readable.
  /sk-(?=[A-Za-z0-9_-]{0,80}[A-Z0-9])[A-Za-z0-9_-]{12,}/g,
  /AIza[A-Za-z0-9_-]{5,}/g,
  /AKIA[0-9A-Z]{5,}/g,
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,
  /Bearer\s+[^\s"'<>]{4,}/gi,
  /(api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']?[A-Za-z0-9_-]{16,}["']?/gi,
  /-----BEGIN (?:[A-Z ]*)PRIVATE KEY-----/g,
];

/** Markup that only makes sense in a browser, never in a digest. */
const HTML_TAG = /<\/?[a-zA-Z][^>]{0,500}>/g;
/** A link inside free text. Publishers would turn it into a live link that nobody checked. */
const FREE_TEXT_LINK = /\b(?:https?|ftps?):\/\/[\x21-\x7e]*|(?<![\w.@-])www\.[\x21-\x7e]+/gi;
/** A chat mention that notifies a whole channel. */
const MASS_MENTION = /@(?=(?:everyone|here|channel)\b)/gi;
/** A scheme-like text that would turn into a link. */
const DANGEROUS_SCHEME = /(?<![A-Za-z0-9])(?:javascript|vbscript|data|file)\s*:/gi;
/** An event handler, even without its tag. */
const EVENT_HANDLER = /(?<![A-Za-z0-9])on[a-z]{3,}\s*=/gi;
/** Zero-width and bidi controls, which can hide a token or reorder a line. */
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
/** Control characters. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const MAX_TITLE = 160;
const MAX_DESCRIPTION = 240;
const MAX_TOPIC = 48;
const MAX_LANGUAGE = 40;
const MAX_CURATOR = 39;
const MAX_LICENSE = 40;
const MAX_NOTE = 120;
const MAX_RELEASE_SUMMARY = 200;
const MAX_TAG = 80;

interface SanitizeResult {
  text: string;
  redactions: number;
}

/**
 * Replaces every known credential shape with the redaction placeholder. The rules shared by all
 * public exports run first; the shapes above add shorter and older token formats.
 */
export function redactCuratorDigestSecrets(text: string): SanitizeResult {
  if (typeof text !== "string" || !text) return { text: "", redactions: 0 };
  const parts = redactForPublic(text).split(SECRET_PLACEHOLDER);
  let out = parts.join(CURATOR_DIGEST_REDACTION);
  let redactions = parts.length - 1;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (_match: string, ...rest: unknown[]) => {
      const groups = rest.slice(0, -2);
      const head = typeof groups[0] === "string" ? groups[0] : "";
      redactions += 1;
      return head ? `${head}=${CURATOR_DIGEST_REDACTION}` : CURATOR_DIGEST_REDACTION;
    });
  }
  return { text: out, redactions };
}

/** Truncates on a word boundary when there is one, never in the middle of a grapheme. */
function truncate(text: string, maxLength: number): string {
  if (!text) return "";
  const limit = Number.isFinite(maxLength) ? Math.max(1, Math.floor(maxLength)) : MAX_DESCRIPTION;
  if (text.length <= limit) return text;
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const head = chars.slice(0, limit - 1).join("");
  const cut = head.lastIndexOf(" ");
  const body = cut > limit * 0.6 ? head.slice(0, cut) : head;
  return `${body.replace(/\s+$/, "")}…`;
}

/**
 * One safe line of public text: no markup, no credential, no control character, no dangerous
 * scheme, and not longer than `maxLength`.
 */
export function sanitizeDigestText(value: unknown, maxLength: number = MAX_DESCRIPTION): string {
  return sanitizeDigestTextWithCount(value, maxLength).text;
}

function sanitizeDigestTextWithCount(value: unknown, maxLength: number): SanitizeResult {
  if (typeof value !== "string" || !value) return { text: "", redactions: 0 };
  let text = value.replace(INVISIBLE, "");
  text = text.replace(HTML_TAG, "");
  const redacted = redactCuratorDigestSecrets(text);
  text = redacted.text;
  text = text.replace(FREE_TEXT_LINK, "");
  text = text.replace(DANGEROUS_SCHEME, CURATOR_DIGEST_REDACTION);
  text = text.replace(EVENT_HANDLER, `${CURATOR_DIGEST_REDACTION}=`);
  text = text.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return { text: truncate(text, maxLength), redactions: redacted.redactions };
}

/* ------------------------------------------------------------------ *
 * Escaping
 * ------------------------------------------------------------------ */

/** Escapes every character that could break Markdown structure. */
export function escapeDigestMarkdown(text: string): string {
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]{}()#+!|~])/g, "\\$1")
    // The redaction placeholder is a marker, not markup, so it stays readable as written.
    .replace(/\\\[REDACTED\\\]/g, CURATOR_DIGEST_REDACTION);
}

/** Escapes the characters that would break a chat message or a Markdown link. */
export function escapeDigestChat(text: string): string {
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*[\]()<>|])/g, "\\$1")
    .replace(MASS_MENTION, "@\u200b")
    // The redaction placeholder is a marker, not markup, so it stays readable as written.
    .replace(/\\\[REDACTED\\\]/g, CURATOR_DIGEST_REDACTION);
}

/** Removes Markdown syntax so that the text reads as plain text. */
export function toDigestPlainText(text: string): string {
  const marker = "\uE000REDACTED\uE000";
  const out = text
    .split(CURATOR_DIGEST_REDACTION)
    .join(marker)
    .replace(/[\\`*~|<>\[\]]/g, "")
    .replace(/(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])/g, "")
    .replace(/(^|\s)#/g, "$1")
    .replace(/!\[/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return out.split(marker).join(CURATOR_DIGEST_REDACTION);
}

/** Thousands separators, without depending on the machine locale. */
function formatNumber(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/* ------------------------------------------------------------------ *
 * Names, URLs and dates
 * ------------------------------------------------------------------ */

const FULL_NAME = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** A repository name GitHub could actually have. */
export function isValidDigestFullName(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const name = value.trim();
  if (!FULL_NAME.test(name)) return false;
  const parts = name.split("/");
  const owner = parts[0];
  const repo = parts[1];
  if (!owner || !repo) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  if (owner.startsWith(".") || owner.endsWith(".") || owner.startsWith("-") || owner.endsWith("-")) {
    return false;
  }
  if (repo.startsWith(".") || repo.endsWith(".")) return false;
  return true;
}

/** Only a legal GitHub handle may be shown as the curator signature. */
export function isValidDigestHandle(value: unknown): boolean {
  return typeof value === "string" && GITHUB_LOGIN.test(value.trim());
}

/** The only link a digest is ever allowed to print. */
export function digestRepoUrl(fullName: string): string | null {
  if (!isValidDigestFullName(fullName)) return null;
  const url = `https://github.com/${fullName}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname !== "github.com") return null;
    if (parsed.username || parsed.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Accepts a date, a timestamp or an ISO string. Unusable values become `null`. */
export function parseDigestDate(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = parseUtcInstant(trimmed) ?? Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

const DAY_MS = 86_400_000;
const DEFAULT_WINDOW_DAYS = 7;
const MAX_WINDOW_DAYS = 365;
const DEFAULT_MAX_REPOS_PER_SECTION = 8;
const MAX_REPOS_PER_SECTION = 30;
const DEFAULT_MAX_RELEASES = 6;
const MAX_RELEASES = 20;
const TASTEMAKER_MIN_CURATORS = 2;
const MIN_GEM_STARS = 50;
const MAX_GEM_STARS = 15_000;
const HIGH_SIGNAL_STARS = 1_000;
const TOP_TOPICS = 5;
const TOP_LANGUAGES = 5;
const CHAT_DESCRIPTION_LIMIT = 90;
const WORDS_PER_MINUTE = 180;

/* ------------------------------------------------------------------ *
 * Normalisation
 * ------------------------------------------------------------------ */

interface Candidate {
  fullName: string;
  key: string;
  description: string;
  language: string;
  topics: string[];
  stars: number | null;
  starredAtMs: number | null;
  pushedAtMs: number | null;
  archived: boolean;
  licenseSpdx: string;
  curators: string[];
  personalNote: string;
}

function toTopics(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const topic = raw.trim();
    if (!topic) continue;
    const key = topic.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(topic);
    if (out.length >= 12) break;
  }
  return out;
}

function toCurators(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string") continue;
    const login = raw.trim();
    if (!GITHUB_LOGIN.test(login)) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(login);
    if (out.length >= 12) break;
  }
  return out;
}

function toStars(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function toRepoCandidate(input: unknown): Candidate | null {
  if (!input || typeof input !== "object") return null;
  const record = input as DigestRepoInput;
  if (!isValidDigestFullName(record.fullName)) return null;
  const fullName = record.fullName.trim();
  return {
    fullName,
    key: fullName.toLowerCase(),
    description: typeof record.description === "string" ? record.description : "",
    language: typeof record.language === "string" ? record.language : "",
    topics: toTopics(record.topics),
    stars: toStars(record.stars),
    starredAtMs: parseDigestDate(record.starredAt),
    pushedAtMs: parseDigestDate(record.pushedAt),
    archived: record.archived === true,
    licenseSpdx: typeof record.licenseSpdx === "string" ? record.licenseSpdx : "",
    curators: toCurators(record.curators),
    personalNote: typeof record.personalNote === "string" ? record.personalNote : "",
  };
}

/** Merges two records for the same repository: the newer star wins, the bigger star count wins. */
function mergeCandidate(existing: Candidate, incoming: Candidate): Candidate {
  const incomingIsNewer =
    (incoming.starredAtMs ?? -Infinity) > (existing.starredAtMs ?? -Infinity);
  const winner = incomingIsNewer ? incoming : existing;
  const stars =
    existing.stars === null
      ? incoming.stars
      : incoming.stars === null
        ? existing.stars
        : Math.max(existing.stars, incoming.stars);

  const curators = [...existing.curators];
  const seen = new Set(curators.map((login) => login.toLowerCase()));
  for (const login of incoming.curators) {
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    curators.push(login);
  }

  return {
    ...winner,
    stars,
    curators,
  };
}

function resolveWindowDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return DEFAULT_WINDOW_DAYS;
  return Math.min(MAX_WINDOW_DAYS, Math.max(1, Math.floor(value)));
}

function resolveNow(value: unknown): number {
  const ms = parseDigestDate(value);
  if (ms !== null) return ms;
  return Date.now();
}

function resolveBoundedInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/* ------------------------------------------------------------------ *
 * Building
 * ------------------------------------------------------------------ */

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function sortCandidates(items: Candidate[], mode: "signal" | "fresh"): Candidate[] {
  return items.slice().sort((a, b) => {
    if (mode === "fresh") {
      const at = a.starredAtMs ?? -Infinity;
      const bt = b.starredAtMs ?? -Infinity;
      if (at !== bt) return bt > at ? 1 : -1;
    }
    const as = a.stars ?? -1;
    const bs = b.stars ?? -1;
    if (as !== bs) return bs - as;
    return compareStrings(a.fullName, b.fullName);
  });
}

function sortReleases(items: DigestReleaseInput[]): DigestReleaseInput[] {
  // Read once: a comparison happens many times per release.
  return items
    .map((item) => ({
      item,
      breaking: item.isBreaking === true ? 1 : 0,
      at: parseDigestDate(item.publishedAt) ?? -Infinity,
      name: item.repoFullName.toLowerCase(),
    }))
    .sort((a, b) => {
      if (a.breaking !== b.breaking) return b.breaking - a.breaking;
      if (a.at !== b.at) return b.at > a.at ? 1 : -1;
      const byName = compareStrings(a.name, b.name);
      if (byName !== 0) return byName;
      return compareStrings(a.item.tagName, b.item.tagName);
    })
    .map(({ item }) => item);
}

/** How many "words" a text is worth. Chinese and Japanese characters count one each. */
function readingUnits(text: string): number {
  if (!text) return 0;
  const cjk = text.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? [];
  const latinText = text.replace(
    /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g,
    " ",
  );
  const latin = latinText.match(/[A-Za-z0-9\uac00-\ud7a3][A-Za-z0-9\uac00-\ud7a3'._-]*/g) ?? [];
  return cjk.length + latin.length;
}

function countBy(values: readonly string[]): Array<{ key: string; display: string; count: number }> {
  const counts = new Map<string, { display: string; count: number }>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (!key) continue;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { display: value, count: 1 });
    }
  }
  return [...counts.entries()]
    .map(([key, value]) => ({ key, display: value.display, count: value.count }))
    .sort((a, b) => (a.count !== b.count ? b.count - a.count : compareStrings(a.key, b.key)));
}

/**
 * Builds the digest report.
 *
 * Repositories outside the window, archived repositories (unless they were explicitly kept) and
 * malformed names are dropped. Every repository ends up in exactly one section.
 */
export function buildCuratorDigest(
  input: { repos: readonly DigestRepoInput[]; releases?: readonly DigestReleaseInput[] },
  options?: CuratorDigestOptions,
): CuratorDigestReport {
  const opts = options ?? {};
  const locale = resolveLocale(opts.locale);
  const copy = COPY[locale];
  const windowDays = resolveWindowDays(opts.windowDays);
  const nowMs = resolveNow(opts.now);
  const windowStartMs = nowMs - windowDays * DAY_MS;
  const maxReposPerSection = resolveBoundedInt(
    opts.maxReposPerSection,
    DEFAULT_MAX_REPOS_PER_SECTION,
    1,
    MAX_REPOS_PER_SECTION,
  );
  const maxReleases = resolveBoundedInt(opts.maxReleases, DEFAULT_MAX_RELEASES, 1, MAX_RELEASES);
  const excludeArchived = opts.excludeArchived !== false;
  const includePersonalNotes = opts.includePersonalNotes === true;

  const inWindow = (ms: number | null): boolean =>
    ms !== null && ms >= windowStartMs && ms <= nowMs;

  // --- repositories: validate, de-duplicate -------------------------------------------
  const repoMap = new Map<string, Candidate>();
  const rawRepos = input && Array.isArray(input.repos) ? input.repos : [];
  for (const raw of rawRepos) {
    const candidate = toRepoCandidate(raw);
    if (!candidate) continue;
    const existing = repoMap.get(candidate.key);
    if (existing) {
      repoMap.set(candidate.key, mergeCandidate(existing, candidate));
    } else {
      repoMap.set(candidate.key, candidate);
    }
  }
  const totalReposConsidered = repoMap.size;

  const windowed: Candidate[] = [];
  for (const candidate of repoMap.values()) {
    if (excludeArchived && candidate.archived) continue;
    if (!inWindow(candidate.starredAtMs) && !inWindow(candidate.pushedAtMs)) continue;
    windowed.push(candidate);
  }

  // --- grouping: every repository belongs to exactly one section -----------------------
  const picks: Candidate[] = [];
  const gems: Candidate[] = [];
  const fresh: Candidate[] = [];
  for (const candidate of windowed) {
    if (candidate.curators.length >= TASTEMAKER_MIN_CURATORS) {
      picks.push(candidate);
      continue;
    }
    const starCount = candidate.stars;
    const inStarRange = starCount !== null && starCount >= MIN_GEM_STARS && starCount <= MAX_GEM_STARS;
    const recentlyActive = inWindow(candidate.pushedAtMs);
    const highSignal = starCount !== null && starCount >= HIGH_SIGNAL_STARS;
    if (inStarRange && (recentlyActive || highSignal)) {
      gems.push(candidate);
      continue;
    }
    fresh.push(candidate);
  }

  const selectedPicks = sortCandidates(picks, "signal").slice(0, maxReposPerSection);
  const selectedGems = sortCandidates(gems, "signal").slice(0, maxReposPerSection);
  const selectedFresh = sortCandidates(fresh, "fresh").slice(0, maxReposPerSection);

  // --- sanitise the selected repositories ---------------------------------------------
  let redactions = 0;
  const toItem = (candidate: Candidate, index: number): DigestSectionItem => {
    const description = sanitizeDigestTextWithCount(candidate.description, MAX_DESCRIPTION);
    const language = sanitizeDigestTextWithCount(candidate.language, MAX_LANGUAGE);
    const license = sanitizeDigestTextWithCount(candidate.licenseSpdx, MAX_LICENSE);
    const note = includePersonalNotes
      ? sanitizeDigestTextWithCount(candidate.personalNote, MAX_NOTE)
      : { text: "", redactions: 0 };
    redactions += description.redactions + language.redactions + license.redactions + note.redactions;

    const topics: string[] = [];
    for (const topic of candidate.topics) {
      const clean = sanitizeDigestTextWithCount(topic, MAX_TOPIC);
      redactions += clean.redactions;
      if (clean.text) topics.push(clean.text);
    }
    const curators: string[] = [];
    for (const login of candidate.curators) {
      const clean = sanitizeDigestTextWithCount(login, MAX_CURATOR);
      redactions += clean.redactions;
      if (clean.text) curators.push(clean.text);
    }

    return {
      kind: "repo",
      id: `repo:${candidate.key}:${index}`,
      fullName: candidate.fullName,
      title: candidate.fullName,
      url: `https://github.com/${candidate.fullName}`,
      description: description.text,
      language: language.text,
      stars: candidate.stars,
      topics,
      curators,
      personalNote: note.text,
      tagName: "",
      publishedAt: candidate.starredAtMs === null ? "" : new Date(candidate.starredAtMs).toISOString(),
      isBreaking: false,
    };
  };

  const pickItems = selectedPicks.map(toItem);
  const gemItems = selectedGems.map(toItem);
  const freshItems = selectedFresh.map(toItem);

  // --- releases -------------------------------------------------------------------------
  const releaseMap = new Map<string, DigestReleaseInput>();
  const rawReleases = input && Array.isArray(input.releases) ? input.releases : [];
  for (const raw of rawReleases) {
    if (!raw || typeof raw !== "object") continue;
    if (!isValidDigestFullName(raw.repoFullName)) continue;
    const tagName = typeof raw.tagName === "string" ? raw.tagName.trim() : "";
    if (!tagName) continue;
    const publishedMs = parseDigestDate(raw.publishedAt);
    if (!inWindow(publishedMs)) continue;
    const key = `${raw.repoFullName.trim().toLowerCase()}::${tagName.toLowerCase()}`;
    const existing = releaseMap.get(key);
    if (!existing) {
      releaseMap.set(key, { ...raw, repoFullName: raw.repoFullName.trim(), tagName });
      continue;
    }
    const existingMs = parseDigestDate(existing.publishedAt) ?? -Infinity;
    if ((publishedMs ?? -Infinity) > existingMs) releaseMap.set(key, { ...raw, repoFullName: raw.repoFullName.trim(), tagName });
  }
  const selectedReleases = sortReleases([...releaseMap.values()]).slice(0, maxReleases);

  const releaseItems: DigestSectionItem[] = selectedReleases.map((release, index) => {
    const summary = sanitizeDigestTextWithCount(release.summary, MAX_RELEASE_SUMMARY);
    const title = sanitizeDigestTextWithCount(release.title, MAX_RELEASE_SUMMARY);
    const tag = sanitizeDigestTextWithCount(release.tagName, MAX_TAG);
    redactions += summary.redactions + title.redactions + tag.redactions;
    const publishedMs = parseDigestDate(release.publishedAt);
    const displayTitle = title.text ? `${release.repoFullName} ${title.text}` : `${release.repoFullName} ${tag.text}`;
    return {
      kind: "release",
      id: `release:${release.repoFullName.toLowerCase()}:${tag.text.toLowerCase()}:${index}`,
      fullName: release.repoFullName,
      title: displayTitle,
      url: `https://github.com/${release.repoFullName}`,
      description: summary.text,
      language: "",
      stars: null,
      topics: [],
      curators: [],
      personalNote: "",
      tagName: tag.text,
      publishedAt: publishedMs === null ? "" : new Date(publishedMs).toISOString(),
      isBreaking: release.isBreaking === true,
    };
  });

  const sections: CuratorDigestSection[] = [
    { id: "tastemaker_picks", title: copy.sectionTitles.tastemaker_picks, items: pickItems },
    { id: "rising_gems", title: copy.sectionTitles.rising_gems, items: gemItems },
    { id: "fresh_discoveries", title: copy.sectionTitles.fresh_discoveries, items: freshItems },
    { id: "notable_releases", title: copy.sectionTitles.notable_releases, items: releaseItems },
  ];

  const repoItems = [...pickItems, ...gemItems, ...freshItems];
  const includedRepoCount = repoItems.length;
  const includedReleaseCount = releaseItems.length;

  const topTopics = countBy(
    repoItems.flatMap((item) => item.topics),
  )
    .slice(0, TOP_TOPICS)
    .map((entry) => ({ topic: entry.display, count: entry.count }));

  const topLanguages = countBy(
    repoItems.map((item) => item.language).filter((language) => language.length > 0),
  )
    .slice(0, TOP_LANGUAGES)
    .map((entry) => ({ language: entry.display, count: entry.count }));

  const titleCandidate = sanitizeDigestTextWithCount(opts.title, MAX_TITLE);
  redactions += titleCandidate.redactions;
  const title = titleCandidate.text || copy.defaultTitle(windowDays);

  const summaryLine =
    includedRepoCount === 0 && includedReleaseCount === 0
      ? copy.emptySummary(windowDays)
      : copy.summary(includedRepoCount, includedReleaseCount, windowDays);

  const units =
    readingUnits(title) +
    readingUnits(summaryLine) +
    repoItems.reduce(
      (sum, item) =>
        sum +
        readingUnits(item.description) +
        readingUnits(item.topics.join(" ")) +
        readingUnits(item.curators.join(" ")) +
        readingUnits(item.personalNote),
      0,
    ) +
    releaseItems.reduce((sum, item) => sum + readingUnits(item.description), 0);
  const estimatedReadMinutes = Math.max(1, Math.ceil(units / WORDS_PER_MINUTE));

  const handle = isValidDigestHandle(opts.curatorHandle) ? (opts.curatorHandle as string).trim() : "";

  return {
    locale,
    title,
    windowDays,
    periodStartIso: new Date(windowStartMs).toISOString(),
    periodEndIso: new Date(nowMs).toISOString(),
    totalReposConsidered,
    includedRepoCount,
    includedReleaseCount,
    topTopics,
    topLanguages,
    estimatedReadMinutes: Number.isFinite(estimatedReadMinutes)
      ? Math.max(1, Math.floor(estimatedReadMinutes))
      : 1,
    sections,
    summaryLine,
    redactedSecretCount: redactions,
    curatorHandle: handle,
  };
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

interface SafeItem {
  kind: "repo" | "release";
  fullName: string;
  title: string;
  url: string;
  description: string;
  language: string;
  stars: number | null;
  topics: string[];
  curators: string[];
  personalNote: string;
  tagName: string;
  publishedAt: string;
  isBreaking: boolean;
}

/**
 * Rebuilds an item from untrusted report data: the link is recomputed from the validated
 * repository name, and every text field is sanitised again.
 */
function toSafeItem(raw: unknown, allowNotes: boolean): SafeItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as DigestSectionItem;
  if (!isValidDigestFullName(item.fullName)) return null;
  const url = digestRepoUrl(item.fullName.trim());
  if (!url) return null;
  const kind: "repo" | "release" = item.kind === "release" ? "release" : "repo";
  const stars = toStars(item.stars);
  const topics = toTopics(item.topics).map((topic) => sanitizeDigestText(topic, MAX_TOPIC)).filter(Boolean);
  const curators = toCurators(item.curators);
  return {
    kind,
    fullName: item.fullName.trim(),
    title: sanitizeDigestText(item.title, MAX_TITLE),
    url,
    description: sanitizeDigestText(item.description, MAX_DESCRIPTION),
    language: sanitizeDigestText(item.language, MAX_LANGUAGE),
    stars,
    topics,
    curators,
    personalNote: allowNotes ? sanitizeDigestText(item.personalNote, MAX_NOTE) : "",
    tagName: sanitizeDigestText(item.tagName, MAX_TAG),
    publishedAt: typeof item.publishedAt === "string" && item.publishedAt ? item.publishedAt : "",
    isBreaking: item.isBreaking === true,
  };
}

function safeSections(report: CuratorDigestReport, allowNotes: boolean): Array<{
  id: DigestSectionId;
  title: string;
  items: SafeItem[];
}> {
  const sections = Array.isArray(report?.sections) ? report.sections : [];
  const out: Array<{ id: DigestSectionId; title: string; items: SafeItem[] }> = [];
  for (const section of sections) {
    if (!section || typeof section !== "object") continue;
    const id = (
      ["tastemaker_picks", "rising_gems", "fresh_discoveries", "notable_releases"] as DigestSectionId[]
    ).includes(section.id)
      ? section.id
      : "fresh_discoveries";
    const items: SafeItem[] = [];
    for (const raw of Array.isArray(section.items) ? section.items : []) {
      const safe = toSafeItem(raw, allowNotes);
      if (safe) items.push(safe);
    }
    out.push({ id, title: sanitizeDigestText(section.title, MAX_TITLE), items });
  }
  return out;
}

function reportMeta(report: CuratorDigestReport): {
  locale: DigestLocale;
  copy: DigestCopy;
  title: string;
  summaryLine: string;
  windowDays: number;
  /** Days only: a reader does not need the second the issue was built. */
  periodStart: string;
  periodEnd: string;
  repoCount: number;
  releaseCount: number;
  minutes: number;
  handle: string;
  topTopics: Array<{ topic: string; count: number }>;
  topLanguages: Array<{ language: string; count: number }>;
} {
  const locale = resolveLocale(report?.locale);
  const copy = COPY[locale];
  const windowDays = resolveWindowDays(report?.windowDays);
  const minutes =
    typeof report?.estimatedReadMinutes === "number" &&
    Number.isFinite(report.estimatedReadMinutes) &&
    report.estimatedReadMinutes >= 1
      ? Math.floor(report.estimatedReadMinutes)
      : 1;
  const topics = Array.isArray(report?.topTopics) ? report.topTopics : [];
  const languages = Array.isArray(report?.topLanguages) ? report.topLanguages : [];
  return {
    locale,
    copy,
    title: sanitizeDigestText(report?.title, MAX_TITLE) || copy.defaultTitle(windowDays),
    summaryLine: sanitizeDigestText(report?.summaryLine, 300),
    windowDays,
    periodStart: sanitizeDigestText(report?.periodStartIso, 40).slice(0, 10),
    periodEnd: sanitizeDigestText(report?.periodEndIso, 40).slice(0, 10),
    repoCount:
      typeof report?.includedRepoCount === "number" &&
      Number.isFinite(report.includedRepoCount) &&
      report.includedRepoCount >= 0
        ? Math.floor(report.includedRepoCount)
        : 0,
    releaseCount:
      typeof report?.includedReleaseCount === "number" &&
      Number.isFinite(report.includedReleaseCount) &&
      report.includedReleaseCount >= 0
        ? Math.floor(report.includedReleaseCount)
        : 0,
    minutes,
    handle: isValidDigestHandle(report?.curatorHandle) ? report.curatorHandle.trim() : "",
    topTopics: topics
      .filter((entry) => entry && typeof entry.topic === "string" && entry.topic.trim())
      .slice(0, TOP_TOPICS)
      .map((entry) => ({
        topic: sanitizeDigestText(entry.topic, MAX_TOPIC),
        count: toStars(entry.count) ?? 0,
      })),
    topLanguages: languages
      .filter((entry) => entry && typeof entry.language === "string" && entry.language.trim())
      .slice(0, TOP_LANGUAGES)
      .map((entry) => ({
        language: sanitizeDigestText(entry.language, MAX_LANGUAGE),
        count: toStars(entry.count) ?? 0,
      })),
  };
}

function renderEditorialMarkdown(
  meta: ReturnType<typeof reportMeta>,
  sections: ReturnType<typeof safeSections>,
): string {
  const { copy } = meta;
  const lines: string[] = [];
  lines.push(`# ${escapeDigestMarkdown(meta.title)}`);
  lines.push("");
  lines.push(escapeDigestMarkdown(meta.summaryLine));
  lines.push("");
  lines.push(
    `- **${escapeDigestMarkdown(copy.labels.period)}:** ${meta.periodStart} → ${meta.periodEnd} (${meta.windowDays} ${escapeDigestMarkdown(copy.labels.days)})`,
  );
  lines.push(
    `- **${escapeDigestMarkdown(copy.labels.curatedBy)}:** ${
      meta.handle ? `@${escapeDigestMarkdown(meta.handle)}` : escapeDigestMarkdown(copy.labels.anonymous)
    }`,
  );
  lines.push(`- **${escapeDigestMarkdown(copy.labels.repositories)}:** ${meta.repoCount}`);
  lines.push(`- **${escapeDigestMarkdown(copy.labels.releases)}:** ${meta.releaseCount}`);
  lines.push(
    `- **${escapeDigestMarkdown(copy.labels.readTime)}:** ${meta.minutes} ${escapeDigestMarkdown(copy.labels.minutes)}`,
  );
  lines.push("");

  for (const section of sections) {
    if (section.items.length === 0) continue;
    lines.push(`## ${escapeDigestMarkdown(section.title)}`);
    lines.push("");
    section.items.forEach((item, index) => {
      const starPart = item.stars === null ? "" : ` — ★ ${formatNumber(item.stars)}`;
      lines.push(`### ${index + 1}. ${escapeDigestMarkdown(item.title)}${starPart}`);
      lines.push("");
      if (item.description) {
        lines.push(escapeDigestMarkdown(item.description));
        lines.push("");
      }
      if (item.language) {
        lines.push(`- **${escapeDigestMarkdown(copy.labels.language)}:** ${escapeDigestMarkdown(item.language)}`);
      }
      if (item.topics.length > 0) {
        const topics = item.topics.map((topic) => `\`${escapeDigestMarkdown(topic)}\``).join(", ");
        lines.push(`- **${escapeDigestMarkdown(copy.labels.topics)}:** ${topics}`);
      }
      if (item.curators.length > 0) {
        const curators = item.curators.map((login) => `@${escapeDigestMarkdown(login)}`).join(", ");
        lines.push(`- **${escapeDigestMarkdown(copy.labels.curators)}:** ${curators}`);
      }
      if (item.kind === "release") {
        if (item.isBreaking) {
          lines.push(`- **${escapeDigestMarkdown(copy.labels.breaking)}:** ⚠️`);
        }
        if (item.publishedAt) {
          lines.push(
            `- **${escapeDigestMarkdown(copy.labels.published)}:** ${escapeDigestMarkdown(item.publishedAt.slice(0, 10))}`,
          );
        }
      }
      if (item.personalNote) {
        lines.push(`- **${escapeDigestMarkdown(copy.labels.note)}:** ${escapeDigestMarkdown(item.personalNote)}`);
      }
      lines.push("");
      lines.push(item.url);
      lines.push("");
    });
  }

  if (meta.topTopics.length > 0) {
    lines.push(`## ${escapeDigestMarkdown(copy.labels.topTopics)}`);
    lines.push("");
    for (const entry of meta.topTopics) {
      lines.push(`- ${escapeDigestMarkdown(entry.topic)} (${entry.count})`);
    }
    lines.push("");
  }
  if (meta.topLanguages.length > 0) {
    lines.push(`## ${escapeDigestMarkdown(copy.labels.topLanguages)}`);
    lines.push("");
    for (const entry of meta.topLanguages) {
      lines.push(`- ${escapeDigestMarkdown(entry.language)} (${entry.count})`);
    }
    lines.push("");
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

function renderTeamChat(
  meta: ReturnType<typeof reportMeta>,
  sections: ReturnType<typeof safeSections>,
): string {
  const { copy } = meta;
  const lines: string[] = [];
  lines.push(`*${escapeDigestChat(meta.title)}*`);
  lines.push(escapeDigestChat(meta.summaryLine));
  lines.push(
    `${meta.periodStart} → ${meta.periodEnd} · ${meta.windowDays} ${escapeDigestChat(copy.labels.days)} · ${meta.repoCount} ${escapeDigestChat(
      copy.labels.repositories,
    )} · ${meta.releaseCount} ${escapeDigestChat(copy.labels.releases)} · ${meta.minutes} ${escapeDigestChat(
      copy.labels.minutes,
    )}`,
  );
  if (meta.handle) lines.push(`@${escapeDigestChat(meta.handle)}`);
  lines.push("");

  for (const section of sections) {
    if (section.items.length === 0) continue;
    lines.push(`*${escapeDigestChat(section.title)}*`);
    for (const item of section.items) {
      const bits: string[] = [];
      if (item.stars !== null) bits.push(`★${formatNumber(item.stars)}`);
      if (item.language) bits.push(escapeDigestChat(item.language));
      if (item.kind === "release" && item.isBreaking) bits.push(escapeDigestChat(copy.labels.breaking));
      const suffix = bits.length > 0 ? ` — ${bits.join(" · ")}` : "";
      lines.push(`• ${escapeDigestChat(item.title)}${suffix}`);
      if (item.description) {
        lines.push(`  ${escapeDigestChat(truncate(item.description, CHAT_DESCRIPTION_LIMIT))}`);
      }
      lines.push(`  ${item.url}`);
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

function renderPlainText(
  meta: ReturnType<typeof reportMeta>,
  sections: ReturnType<typeof safeSections>,
): string {
  const { copy } = meta;
  const lines: string[] = [];
  lines.push(toDigestPlainText(meta.title));
  lines.push(toDigestPlainText(meta.summaryLine));
  lines.push("");
  lines.push(
    `${toDigestPlainText(copy.labels.period)}: ${meta.periodStart} → ${meta.periodEnd} (${meta.windowDays} ${toDigestPlainText(
      copy.labels.days,
    )})`,
  );
  lines.push(
    `${toDigestPlainText(copy.labels.curatedBy)}: ${
      meta.handle ? `@${toDigestPlainText(meta.handle)}` : toDigestPlainText(copy.labels.anonymous)
    }`,
  );
  lines.push(`${toDigestPlainText(copy.labels.repositories)}: ${meta.repoCount}`);
  lines.push(`${toDigestPlainText(copy.labels.releases)}: ${meta.releaseCount}`);
  lines.push(
    `${toDigestPlainText(copy.labels.readTime)}: ${meta.minutes} ${toDigestPlainText(copy.labels.minutes)}`,
  );
  lines.push("");

  for (const section of sections) {
    if (section.items.length === 0) continue;
    lines.push(toDigestPlainText(section.title));
    for (const item of section.items) {
      const bits: string[] = [];
      if (item.stars !== null) bits.push(`${formatNumber(item.stars)} ${toDigestPlainText(copy.labels.stars)}`);
      if (item.language) bits.push(toDigestPlainText(item.language));
      if (item.kind === "release" && item.isBreaking) bits.push(toDigestPlainText(copy.labels.breaking));
      const suffix = bits.length > 0 ? `: ${bits.join(", ")}` : "";
      lines.push(`${toDigestPlainText(item.title)}${suffix}`);
      if (item.description) {
        lines.push(`  ${toDigestPlainText(item.description)}`);
      }
      if (item.personalNote) {
        lines.push(`  ${toDigestPlainText(copy.labels.note)}: ${toDigestPlainText(item.personalNote)}`);
      }
      lines.push(`  ${item.url}`);
    }
    lines.push("");
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

/**
 * Renders a report in one of the three supported formats.
 *
 * The report is treated as untrusted input: the links are rebuilt from the repository names and
 * every text field is sanitised again, so a hand-crafted report cannot smuggle a credential or a
 * hostile link into the output.
 */
export function renderCuratorDigest(
  report: CuratorDigestReport,
  format: DigestFormat,
  options?: { includePersonalNotes?: boolean },
): string {
  const allowNotes = options?.includePersonalNotes === true;
  const meta = reportMeta(report);
  const sections = safeSections(report, allowNotes);
  const resolved: DigestFormat = DIGEST_FORMATS.includes(format) ? format : "editorial_markdown";
  if (resolved === "team_chat") return renderTeamChat(meta, sections);
  if (resolved === "plain_text") return renderPlainText(meta, sections);
  return renderEditorialMarkdown(meta, sections);
}
