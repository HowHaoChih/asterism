/**
 * Contribution Radar: finds beginner-friendly open issues among the results of a GitHub search.
 *
 * Pure and deterministic: no DOM, no I/O, no clock and no model. The same issues always give the
 * same report, whatever their order.
 *
 * - The level and the score are heuristics over public metadata: labels, dates, the number of
 *   comments and whether somebody is assigned. Neither reads the issue text or claims to know
 *   how hard the work is, and every opportunity carries the reasons behind its place.
 * - Issue text comes from strangers. Only exact links to a GitHub issue survive, hidden characters
 *   are removed and anything shaped like a credential is replaced before it reaches a report.
 */
import { redactForPublic } from "./awesomeExport.ts";
import { isoInstant, parseUtcInstant } from "./isoTime.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";
import { evenSpaces } from "./textScan.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** What is known about a repository; `Repo` satisfies it. */
export interface ContributionRepo {
  fullName: string;
  language?: string | null;
  topics?: readonly string[] | null;
  stars?: number | null;
  archived?: boolean | null;
  openIssues?: number | null;
  pushedAt?: string | null;
  /** The reader starred it on GitHub. */
  starred?: boolean;
}

/** `starter`: labelled for newcomers. `advanced`: labelled as hard, or a very long discussion. */
export type ContributionLevel = "starter" | "moderate" | "advanced";

export const CONTRIBUTION_REASONS = [
  "goodFirst",
  "helpWanted",
  "docs",
  "mentored",
  "fresh",
  "fewComments",
  "starred",
  "taken",
  "hard",
  "busy",
  "stale",
] as const;
export type ContributionReason = (typeof CONTRIBUTION_REASONS)[number];

export interface ContributionOpportunity {
  /** Always `https://github.com/{owner}/{repo}/issues/{number}`. */
  url: string;
  fullName: string;
  number: number;
  title: string;
  labels: string[];
  /** Empty when unknown. */
  language: string;
  /** Null when the source did not say. */
  comments: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Empty when unknown. */
  author: string;
  starred: boolean;
  /** Somebody is assigned, or a label says that the work is under way. */
  taken: boolean;
  level: ContributionLevel;
  /** 0 to 100. */
  score: number;
  reasons: ContributionReason[];
}

export const CONTRIBUTION_LABEL_FILTERS = ["all", "goodFirst", "helpWanted", "docs"] as const;
export type ContributionLabelFilter = (typeof CONTRIBUTION_LABEL_FILTERS)[number];

export interface ContributionFilters {
  label?: ContributionLabelFilter;
  /** Compared without regard to case; blank for every language. */
  language?: string | null;
  /** Leaves out issues without a known update in this many days. */
  updatedWithinDays?: number | null;
  starredOnly?: boolean;
  /** Leaves out issues somebody works on already. */
  availableOnly?: boolean;
}

export interface ContributionRadarOptions {
  /** Adds the language and the star of the reader, which a search result does not contain. */
  repos?: readonly ContributionRepo[];
  filters?: ContributionFilters;
  /** The moment ages are counted from. Default: the newest date among the issues. */
  now?: Date | string | number;
  /** Most opportunities in the report, 1 to 200. Default: 30. The counts are always complete. */
  limit?: number;
}

export interface ContributionRadarReport {
  /** Null when there was neither a `now` nor a usable date. */
  asOf: string | null;
  items: ContributionOpportunity[];
  /** Opportunities that pass the filters; `items` can be shorter. */
  matchedCount: number;
  /** Repositories among them. */
  repoCount: number;
  /** All opportunities before the filters. */
  totalCount: number;
  /** The languages of all opportunities, most frequent first. */
  languages: Array<{ language: string; count: number }>;
  skipped: {
    /** No title, or no link to a GitHub issue. */
    invalid: number;
    duplicate: number;
    /** Closed or locked, or in an archived repository. */
    closed: number;
    /** No label invites contributions. */
    unlabelled: number;
  };
  /** There were more than `CONTRIBUTION_RADAR_MAX_ISSUES` entries; only the first were read. */
  truncated: boolean;
}

/* ------------------------------------------------------------------ *
 * Reading issues
 * ------------------------------------------------------------------ */

export const CONTRIBUTION_RADAR_MAX_ISSUES = 5_000;

const DAY = 86_400_000;
const MAX_TITLE = 200;
const MAX_LABEL = 50;
const MAX_LABELS = 10;
/** Longer raw text is cut before it is cleaned. */
const MAX_RAW = 1_000;

const ISSUE_URL_RE =
  /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9_-]{0,99}\/(?!\.{1,2}\/)[A-Za-z0-9._-]{1,100})\/issues\/([1-9]\d{0,9})$/;
const FULL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}(?:\[bot\])?$/;
/** Zero-width and bidi characters, which can hide or reorder text or split a token. */
const HIDDEN_CHARS = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]+/g;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** Code units rather than `localeCompare`, which depends on the machine. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type JsonRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Cuts without leaving half of a surrogate pair behind. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = /[\ud800-\udbff]/.test(text[max - 1]!) ? max - 1 : max;
  return text.slice(0, end);
}

const visibleText = (value: unknown): string =>
  typeof value === "string"
    ? evenSpaces(cut(value, MAX_RAW).replace(HIDDEN_CHARS, "").replace(CONTROL_CHARS, " ")).trim()
    : "";

function publicText(value: unknown, max: number): string {
  const clean = redactForPublic(visibleText(value));
  return clean.length > max ? `${cut(clean, max - 1).trimEnd()}…` : clean;
}

const isPublicName = (name: string): boolean => redactForPublic(name) === name;

function matchIssueUrl(raw: unknown): { url: string; fullName: string; number: number } | null {
  const match = typeof raw === "string" && raw.length <= 300 ? ISSUE_URL_RE.exec(raw.trim()) : null;
  return match && { url: match[0], fullName: match[1]!, number: Number(match[2]) };
}

/** The parts of an exact link to a GitHub issue; null for anything else. */
export function parseContributionIssueUrl(
  raw: unknown,
): { url: string; fullName: string; number: number } | null {
  const link = matchIssueUrl(raw);
  // A repository name can be shaped like a credential, too.
  return link && isPublicName(link.fullName) ? link : null;
}

function timeOf(value: unknown, latest = Infinity): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const ms = parseUtcInstant(value) ?? Date.parse(value);
  return Number.isFinite(ms) && ms > 0 && ms <= latest ? ms : null;
}

function commentsOf(raw: JsonRecord): number | null {
  const value = raw.comments ?? raw.commentsCount;
  // `gh issue list --json comments` lists them all.
  if (Array.isArray(value)) return value.length;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

type LabelKind = "goodFirst" | "helpWanted" | "docs" | "mentored" | "hard" | "taken";

/** Tested against lower-case words separated by single spaces: `E-easy` reads `e easy`. */
const LABEL_KINDS: ReadonlyArray<readonly [LabelKind, RegExp]> = [
  [
    "goodFirst",
    /\b(?:good|great|easy|nice) (?:for )?(?:first|1st)\b|\bfirst tim(?:e|ers?)\b|\b(?:beginners?|newcomers?|newbies?|easy)\b|\bstarter (?:issue|bug|task)\b|\blow hanging fruit\b|新手|初學者|初学者|初心者|입문|초보/,
  ],
  [
    "helpWanted",
    /\bhelp (?:is )?(?:wanted|needed)\b|\b(?:contributions?|prs?|pull requests?) (?:are )?(?:welcome|wanted)\b|\bup for grabs\b/,
  ],
  ["docs", /\b(?:docs?|documentation|typos?|translations?|i18n|l10n)\b|文件|文档|ドキュメント|문서/],
  ["mentored", /\bmentor(?:ed|ing|ship)?\b/],
  [
    "hard",
    /\b(?:hard|difficult|complex|expert|advanced|epic|blocked|rfc|on hold|breaking change)\b|\bneeds (?:design|decision|discussion|rfc)\b/,
  ],
  ["taken", /\b(?:in progress|claimed|taken|wip|has pr)\b/],
];

interface Label {
  name: string;
  kinds: LabelKind[];
}

function readLabel(raw: string): Label {
  const words = raw.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return {
    name: publicText(raw, MAX_LABEL),
    kinds: LABEL_KINDS.filter(([, pattern]) => pattern.test(words)).map(([kind]) => kind),
  };
}

interface Context {
  repos: ReadonlyMap<string, ContributionRepo>;
  /** Labels, projects and people repeat a lot, and looking for credentials is the slowest part. */
  labels: Map<string, Label>;
  names: Map<string, boolean>;
  latest: number;
}

/** The title may still hold a credential: only the ones that reach the report are cleaned. */
type Issue = Omit<ContributionOpportunity, "level" | "score" | "reasons"> & {
  kinds: ReadonlySet<LabelKind>;
  /** `updatedAt` as a number. */
  updated: number | null;
};

function isKnownPublicName(name: string, { names }: Context): boolean {
  let known = names.get(name);
  if (known === undefined) names.set(name, (known = isPublicName(name)));
  return known;
}

/** An issue of the GitHub API, of `gh … --json`, or with the field names of an opportunity. */
function readIssue(raw: unknown, context: Context): Issue | keyof ContributionRadarReport["skipped"] {
  if (!isRecord(raw)) return "invalid";
  const link = matchIssueUrl(raw.html_url) ?? matchIssueUrl(raw.url);
  if (!link || !isKnownPublicName(link.fullName, context)) return "invalid";
  const title = visibleText(raw.title);
  if (!title || raw.pull_request || raw.isPullRequest === true) return "invalid";
  const repo = context.repos.get(link.fullName.toLowerCase());
  const state = typeof raw.state === "string" ? raw.state.toLowerCase() : "open";
  if (state !== "open" || raw.locked === true || raw.isLocked === true || repo?.archived) return "closed";

  const names = new Set<string>();
  const kinds = new Set<LabelKind>();
  for (const entry of Array.isArray(raw.labels) ? raw.labels.slice(0, 100) : []) {
    const text = isRecord(entry) ? entry.name : entry;
    if (typeof text !== "string") continue;
    const key = cut(text, MAX_RAW);
    let label = context.labels.get(key);
    if (!label) context.labels.set(key, (label = readLabel(key)));
    if (label.name) names.add(label.name);
    for (const kind of label.kinds) kinds.add(kind);
  }
  if (!kinds.has("goodFirst") && !kinds.has("helpWanted")) return "unlabelled";

  const user = raw.user ?? raw.author;
  const login = isRecord(user) ? user.login : user;
  const author = typeof login === "string" ? login.trim() : "";
  const createdAt = timeOf(raw.created_at ?? raw.createdAt, context.latest);
  const updated = timeOf(raw.updated_at ?? raw.updatedAt, context.latest) ?? createdAt;
  return {
    ...link,
    title,
    labels: [...names].slice(0, MAX_LABELS),
    language: publicText(repo?.language, 40) || publicText(raw.language, 40),
    comments: commentsOf(raw),
    createdAt: createdAt === null ? null : isoInstant(createdAt),
    updatedAt: updated === null ? null : isoInstant(updated),
    author: LOGIN_RE.test(author) && isKnownPublicName(author, context) ? author : "",
    starred: repo?.starred === true,
    taken:
      kinds.has("taken") ||
      isRecord(raw.assignee) ||
      (Array.isArray(raw.assignees) && raw.assignees.length > 0),
    kinds,
    updated,
  };
}

/** The newer of two copies of an issue. A tie must not depend on their order either. */
function newerOf(a: Issue, b: Issue): Issue {
  const order = (a.updated ?? 0) - (b.updated ?? 0) || compare(JSON.stringify(a), JSON.stringify(b));
  return order >= 0 ? a : b;
}

/* ------------------------------------------------------------------ *
 * Ranking
 * ------------------------------------------------------------------ */

/** More comments mean that a newcomer has to read, and maybe settle, a long discussion. */
const BUSY_COMMENTS = 40;
const STARTER_COMMENTS = 15;
const FEW_COMMENTS = 5;
const FRESH_DAYS = 30;
const STALE_DAYS = 365;
/** A repository with hundreds of issues must not fill the list: its others follow later. */
const PER_REPO_ROUND = 3;

const AGE_POINTS: ReadonlyArray<readonly [days: number, points: number]> = [
  [7, 20],
  [FRESH_DAYS, 16],
  [90, 11],
  [180, 6],
  [STALE_DAYS, 3],
];
const COMMENT_POINTS: ReadonlyArray<readonly [comments: number, points: number]> = [
  // Nobody answered yet, so it is not clear that the maintainers still want it.
  [0, 9],
  [FEW_COMMENTS, 12],
  [STARTER_COMMENTS, 7],
  [BUSY_COMMENTS, 3],
];
const UNKNOWN_COMMENT_POINTS = 5;

const pointsFor = (table: ReadonlyArray<readonly [number, number]>, value: number): number =>
  table.find(([limit]) => value <= limit)?.[1] ?? 0;

function rate({ kinds, updated, ...issue }: Issue, now: number): ContributionOpportunity {
  const { comments, starred, taken } = issue;
  const age = updated === null ? null : Math.max(0, now - updated) / DAY;
  const goodFirst = kinds.has("goodFirst");
  const helpWanted = kinds.has("helpWanted");
  const hard = kinds.has("hard");
  const busy = comments !== null && comments > BUSY_COMMENTS;

  let score = goodFirst ? (helpWanted ? 48 : 42) : 22;
  if (kinds.has("docs")) score += 6;
  if (kinds.has("mentored")) score += 6;
  if (hard) score -= 20;
  if (taken) score -= 20;
  if (starred) score += 6;
  if (age !== null) score += pointsFor(AGE_POINTS, age);
  score += comments === null ? UNKNOWN_COMMENT_POINTS : pointsFor(COMMENT_POINTS, comments);

  const applies: Record<ContributionReason, boolean> = {
    goodFirst,
    helpWanted,
    docs: kinds.has("docs"),
    mentored: kinds.has("mentored"),
    fresh: age !== null && age <= FRESH_DAYS,
    fewComments: comments !== null && comments <= FEW_COMMENTS,
    starred,
    taken,
    hard,
    busy,
    stale: age !== null && age > STALE_DAYS,
  };
  return {
    ...issue,
    level:
      hard || busy ? "advanced" : goodFirst && (comments ?? 0) <= STARTER_COMMENTS ? "starter" : "moderate",
    score: Math.min(100, Math.max(0, score)),
    reasons: CONTRIBUTION_REASONS.filter((reason) => applies[reason]),
  };
}

function rank(items: readonly ContributionOpportunity[]): ContributionOpportunity[] {
  const sorted = items
    .map((item) => ({ item, key: item.fullName.toLowerCase() }))
    .sort(
      ({ item: a, key: keyA }, { item: b, key: keyB }) =>
        b.score - a.score ||
        compare(b.updatedAt ?? "", a.updatedAt ?? "") ||
        compare(keyA, keyB) ||
        a.number - b.number,
    );
  const seen = new Map<string, number>();
  return sorted
    .map(({ item, key }) => {
      const index = seen.get(key) ?? 0;
      seen.set(key, index + 1);
      return { item, round: Math.floor(index / PER_REPO_ROUND) };
    })
    .sort((a, b) => a.round - b.round)
    .map(({ item }) => item);
}

function nowOf(value: ContributionRadarOptions["now"]): number | null {
  const ms = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : value;
  return typeof ms === "number" && Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? ms : null;
}

const limitOf = (value: number | undefined, fallback: number, max: number): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(1, Math.floor(value)))
    : fallback;

/** Reads, filters and ranks issues. Never throws; what cannot be used is counted. */
export function buildContributionRadar(
  issues: readonly unknown[],
  options: ContributionRadarOptions = {},
): ContributionRadarReport {
  const list: readonly unknown[] = Array.isArray(issues) ? issues : [];
  const given = nowOf(options.now);
  const repos = new Map<string, ContributionRepo>();
  for (const repo of options.repos ?? []) {
    if (typeof repo?.fullName === "string") repos.set(repo.fullName.trim().toLowerCase(), repo);
  }
  // A clock can be a little behind GitHub; a date far ahead is a mistake.
  const context: Context = { repos, labels: new Map(), names: new Map(), latest: given === null ? Infinity : given + DAY };

  const skipped = { invalid: 0, duplicate: 0, closed: 0, unlabelled: 0 };
  const byUrl = new Map<string, Issue>();
  for (const raw of list.slice(0, CONTRIBUTION_RADAR_MAX_ISSUES)) {
    const issue = readIssue(raw, context);
    if (typeof issue === "string") {
      skipped[issue] += 1;
      continue;
    }
    const key = issue.url.toLowerCase();
    const known = byUrl.get(key);
    if (known) skipped.duplicate += 1;
    byUrl.set(key, known ? newerOf(known, issue) : issue);
  }

  const found = [...byUrl.values()];
  const newest = found.reduce((latest, { updated }) => Math.max(latest, updated ?? 0), 0);
  const now = given ?? (newest > 0 ? newest : null);
  const all = found.map((issue) => rate(issue, now ?? 0));

  const languages = new Map<string, number>();
  for (const { language } of all) if (language) languages.set(language, (languages.get(language) ?? 0) + 1);

  const { label = "all", updatedWithinDays, starredOnly, availableOnly } = options.filters ?? {};
  const language = options.filters?.language?.trim().toLowerCase() ?? "";
  const since =
    typeof updatedWithinDays === "number" && updatedWithinDays > 0 && now !== null
      ? nowOf(now - updatedWithinDays * DAY)
      : null;
  // Dates of one format sort like their text.
  const sinceText = since === null ? null : new Date(since).toISOString();
  const matched = all.filter(
    (item) =>
      (label === "all" || item.reasons.includes(label)) &&
      (!language || item.language.toLowerCase() === language) &&
      (sinceText === null || (item.updatedAt !== null && item.updatedAt >= sinceText)) &&
      (!starredOnly || item.starred) &&
      (!availableOnly || !item.taken),
  );
  return {
    asOf: now === null ? null : new Date(now).toISOString(),
    items: rank(matched)
      .slice(0, limitOf(options.limit, 30, 200))
      .map((item) => ({ ...item, title: publicText(item.title, MAX_TITLE) })),
    matchedCount: matched.length,
    repoCount: new Set(matched.map((item) => item.fullName.toLowerCase())).size,
    totalCount: all.length,
    languages: [...languages]
      .map(([name, count]) => ({ language: name, count }))
      .sort((a, b) => b.count - a.count || compare(a.language, b.language)),
    skipped,
    truncated: list.length > CONTRIBUTION_RADAR_MAX_ISSUES,
  };
}

/* ------------------------------------------------------------------ *
 * Searching GitHub
 * ------------------------------------------------------------------ */

/** A comma means "or". GitHub ignores the case, but not the hyphens. */
const LABEL_QUERY =
  'label:"good first issue","good-first-issue","help wanted","help-wanted","beginner friendly","E-easy"';

const queryText = (value: string | null | undefined, max: number): string =>
  typeof value === "string"
    ? cut(value, max).replace(CONTROL_CHARS, " ").replace(/["\\]/g, "").trim()
    : "";

/** A topic as GitHub writes it: `Machine Learning` becomes `machine-learning`. */
export function normalizeContributionTopic(raw: string | null | undefined): string {
  return queryText(raw, 100)
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/**
 * The search for open, public issues that invite contributions in these repositories; null
 * without a usable name. Names next to each other mean "or", and GitHub ignores the ones it does
 * not know as long as it knows one.
 */
export function buildContributionIssueQuery(fullNames: readonly string[]): string | null {
  const names = [...new Set(fullNames.map((name) => name.trim()))].filter((name) => FULL_NAME_RE.test(name));
  if (names.length === 0) return null;
  return ["is:issue", "state:open", "is:public", "archived:false", LABEL_QUERY]
    .concat(names.map((name) => `repo:${name}`))
    .join(" ");
}

/**
 * The search for repositories that have such issues. GitHub cannot search issues by topic, and
 * an issue does not name its language, so both are chosen here.
 */
export function buildContributionRepoQuery(scope: { language?: string | null; topic?: string | null }): string {
  const language = queryText(scope.language, 50);
  const topic = normalizeContributionTopic(scope.topic);
  const parts = ["good-first-issues:>0", "stars:>=50", "is:public", "archived:false"];
  if (language) parts.push(`language:"${language}"`);
  if (topic) parts.push(`topic:${topic}`);
  return parts.join(" ");
}

/** The repositories worth asking about, most recently active first. */
export function selectContributionRepos<T extends ContributionRepo>(
  repos: readonly T[],
  scope: { language?: string | null; topic?: string | null } = {},
): T[] {
  const language = queryText(scope.language, 50).toLowerCase();
  const topic = normalizeContributionTopic(scope.topic);
  return repos
    .filter(
      (repo) =>
        FULL_NAME_RE.test(repo.fullName) &&
        !repo.archived &&
        repo.openIssues !== 0 &&
        (!language || repo.language?.toLowerCase() === language) &&
        (!topic || (repo.topics ?? []).some((value) => normalizeContributionTopic(value) === topic)),
    )
    .map((repo) => ({ repo, active: timeOf(repo.pushedAt) ?? 0 }))
    .sort((a, b) => b.active - a.active || compare(a.repo.fullName.toLowerCase(), b.repo.fullName.toLowerCase()))
    .map(({ repo }) => repo);
}

/* ------------------------------------------------------------------ *
 * Importing issues
 * ------------------------------------------------------------------ */

/** 100 issues of the GitHub API with their texts are about 1 MB. */
export const CONTRIBUTION_RADAR_MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export type ContributionImportError = "empty" | "tooLarge" | "invalidJson" | "noIssues";

/** Finds the issues in pasted JSON: a list, or a response of the GitHub search. Never throws. */
export function parseContributionIssues(raw: unknown): { issues: unknown[]; error?: ContributionImportError } {
  const failed = (error: ContributionImportError) => ({ issues: [], error });
  const text = typeof raw === "string" ? raw.replace(/^\uFEFF/, "").trim() : "";
  if (!text) return failed("empty");
  if (text.length > CONTRIBUTION_RADAR_MAX_IMPORT_BYTES) return failed("tooLarge");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failed("invalidJson");
  }
  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed)
      ? [parsed.items, parsed.issues].find(Array.isArray)
      : undefined;
  return list && list.length > 0 ? { issues: list } : failed("noIssues");
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

export const CONTRIBUTION_SUMMARY_FORMATS = ["markdown", "text"] as const;
export type ContributionSummaryFormat = (typeof CONTRIBUTION_SUMMARY_FORMATS)[number];

export interface ContributionSummaryOptions {
  /** Unknown locales fall back to English. */
  locale?: string;
  /** Default: `markdown`. */
  format?: ContributionSummaryFormat;
  /** Most issues, 1 to 200. Default: 20. */
  maxItems?: number;
}

export interface ContributionRadarCopy {
  locale: SupportedLocale;
  title: string;
  asOf: (date: string) => string;
  found: (issues: string, repos: string) => string;
  levels: Record<ContributionLevel, string>;
  reasons: Record<ContributionReason, string>;
  comments: (count: string) => string;
  updated: (date: string) => string;
  labels: (names: string) => string;
  more: (count: string) => string;
  none: string;
  footer: string;
}

const COPY: Record<SupportedLocale, Omit<ContributionRadarCopy, "locale">> = {
  "zh-TW": {
    title: "貢獻雷達",
    asOf: (date) => `資料時間：${date}`,
    found: (issues, repos) => `${repos} 個專案中的 ${issues} 個議題`,
    levels: { starter: "適合新手", moderate: "需要一些經驗", advanced: "較有挑戰" },
    reasons: {
      goodFirst: "標示為適合首次貢獻",
      helpWanted: "維護者徵求協助",
      docs: "文件或翻譯",
      mentored: "有人指導",
      fresh: "最近 30 天有更新",
      fewComments: "討論不多",
      starred: "你的星標專案",
      taken: "可能已有人處理",
      hard: "標示為較難或受阻",
      busy: "討論很長",
      stale: "超過一年沒有更新",
    },
    comments: (count) => `${count} 則留言`,
    updated: (date) => `更新於 ${date}`,
    labels: (names) => `標籤：${names}`,
    more: (count) => `另有 ${count} 個議題`,
    none: "沒有符合條件的議題。",
    footer: "由 Asterism 依公開標籤與活動整理。動手前，請先在議題中確認是否仍需要協助。",
  },
  "zh-CN": {
    title: "贡献雷达",
    asOf: (date) => `数据时间：${date}`,
    found: (issues, repos) => `${repos} 个项目中的 ${issues} 个议题`,
    levels: { starter: "适合新手", moderate: "需要一些经验", advanced: "较有挑战" },
    reasons: {
      goodFirst: "标记为适合首次贡献",
      helpWanted: "维护者征求协助",
      docs: "文档或翻译",
      mentored: "有人指导",
      fresh: "最近 30 天有更新",
      fewComments: "讨论不多",
      starred: "你的星标项目",
      taken: "可能已有人处理",
      hard: "标记为较难或受阻",
      busy: "讨论很长",
      stale: "超过一年没有更新",
    },
    comments: (count) => `${count} 条评论`,
    updated: (date) => `更新于 ${date}`,
    labels: (names) => `标签：${names}`,
    more: (count) => `另有 ${count} 个议题`,
    none: "没有符合条件的议题。",
    footer: "由 Asterism 根据公开标签与活动整理。动手前，请先在议题中确认是否仍需要协助。",
  },
  en: {
    title: "Contribution Radar",
    asOf: (date) => `As of ${date}`,
    found: (issues, repos) => `Issues: ${issues} · Projects: ${repos}`,
    levels: { starter: "Good start", moderate: "Some experience", advanced: "Challenging" },
    reasons: {
      goodFirst: "Labelled for a first contribution",
      helpWanted: "Maintainers want help",
      docs: "Documentation or translation",
      mentored: "Mentoring offered",
      fresh: "Updated in the last 30 days",
      fewComments: "Short discussion",
      starred: "In your stars",
      taken: "Somebody may be on it",
      hard: "Labelled as hard or blocked",
      busy: "Long discussion",
      stale: "No update for over a year",
    },
    comments: (count) => `Comments: ${count}`,
    updated: (date) => `Updated ${date}`,
    labels: (names) => `Labels: ${names}`,
    more: (count) => `More issues: ${count}`,
    none: "No issue matches.",
    footer: "Sorted by Asterism from public labels and activity. Ask in the issue whether help is still wanted before you start.",
  },
  ja: {
    title: "貢献レーダー",
    asOf: (date) => `${date} 時点`,
    found: (issues, repos) => `${repos} 件のプロジェクトにある ${issues} 件の Issue`,
    levels: { starter: "はじめてに最適", moderate: "少し経験が必要", advanced: "難しめ" },
    reasons: {
      goodFirst: "初めての貢献向けのラベル付き",
      helpWanted: "メンテナーが協力者を募集中",
      docs: "ドキュメントまたは翻訳",
      mentored: "メンターのサポートあり",
      fresh: "30 日以内に更新",
      fewComments: "議論は短め",
      starred: "スター済みのプロジェクト",
      taken: "すでに担当者がいる可能性",
      hard: "難しい、または保留中のラベル付き",
      busy: "議論が長い",
      stale: "1 年以上更新なし",
    },
    comments: (count) => `コメント ${count} 件`,
    updated: (date) => `${date} 更新`,
    labels: (names) => `ラベル: ${names}`,
    more: (count) => `ほか ${count} 件の Issue`,
    none: "条件に合う Issue はありません。",
    footer: "Asterism が公開ラベルとアクティビティから整理しました。着手する前に、まだ協力が必要かを Issue で確認してください。",
  },
  ko: {
    title: "기여 레이더",
    asOf: (date) => `${date} 기준`,
    found: (issues, repos) => `프로젝트 ${repos}개의 이슈 ${issues}개`,
    levels: { starter: "첫 기여에 적합", moderate: "약간의 경험 필요", advanced: "난이도 높음" },
    reasons: {
      goodFirst: "첫 기여용으로 표시됨",
      helpWanted: "메인테이너가 도움을 요청함",
      docs: "문서 또는 번역",
      mentored: "멘토링 제공",
      fresh: "최근 30일 내 업데이트",
      fewComments: "짧은 논의",
      starred: "내가 스타한 프로젝트",
      taken: "이미 진행 중일 수 있음",
      hard: "어렵거나 보류된 이슈로 표시됨",
      busy: "긴 논의",
      stale: "1년 넘게 업데이트 없음",
    },
    comments: (count) => `댓글 ${count}개`,
    updated: (date) => `${date} 업데이트`,
    labels: (names) => `라벨: ${names}`,
    more: (count) => `외 이슈 ${count}개`,
    none: "조건에 맞는 이슈가 없습니다.",
    footer: "Asterism이 공개 라벨과 활동을 바탕으로 정리했습니다. 시작하기 전에 아직 도움이 필요한지 이슈에서 확인하세요.",
  },
};

/** Labels of the report; anything but the five languages reads English. */
export function getContributionRadarCopy(locale?: string): ContributionRadarCopy {
  const resolved = normalizeLocale(locale, "en");
  return { locale: resolved, ...COPY[resolved] };
}

/** Thousands separators, without depending on the machine. */
const formatCount = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const escapeMarkdown = (text: string): string => text.replace(/[\\`*_~[\]<>|&#]/g, "\\$&");

/** A list to share. It holds public issue data only: neither authors nor what the reader starred. */
export function renderContributionRadarSummary(
  report: ContributionRadarReport,
  options: ContributionSummaryOptions = {},
): string {
  const t = getContributionRadarCopy(options.locale);
  const markdown = options.format !== "text";
  const escape = markdown ? escapeMarkdown : (text: string) => text;
  const items = report.items.slice(0, limitOf(options.maxItems, 20, 200));

  const lines = [markdown ? `# ${t.title}` : t.title, ""];
  if (report.asOf) lines.push(t.asOf(report.asOf.slice(0, 10)), "");
  if (items.length === 0) lines.push(t.none);
  else {
    lines.push(t.found(formatCount(report.matchedCount), formatCount(report.repoCount)), "");
    items.forEach((item, index) => {
      // The text is clean already; a report from elsewhere must not bring anything new in.
      const link = parseContributionIssueUrl(item.url);
      if (!link) return;
      const title = escape(publicText(item.title, MAX_TITLE));
      const facts = [
        `${escape(link.fullName)}${markdown ? "\\#" : "#"}${link.number}`,
        t.levels[item.level],
        escape(publicText(item.language, 40)),
        item.comments === null ? "" : t.comments(formatCount(item.comments)),
        item.updatedAt ? t.updated(item.updatedAt.slice(0, 10)) : "",
      ];
      const labels = item.labels.map((label) => escape(publicText(label, MAX_LABEL))).join(", ");
      lines.push(markdown ? `${index + 1}. [${title}](${link.url})` : `${index + 1}. ${title}`);
      if (!markdown) lines.push(`   ${link.url}`);
      lines.push(`   ${markdown ? "- " : ""}${facts.filter(Boolean).join(" · ")}`);
      if (labels) lines.push(`   ${markdown ? "- " : ""}${t.labels(labels)}`);
    });
    const more = report.matchedCount - items.length;
    if (more > 0) lines.push("", t.more(formatCount(more)));
  }
  lines.push("", markdown ? `_${t.footer}_` : t.footer);
  return `${lines.join("\n")}\n`;
}
