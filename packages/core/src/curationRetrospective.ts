/**
 * Curation retrospective: the last 30, 90 or 365 days of keep / skip decisions, condensed into
 * the numbers behind the recap story cards.
 *
 * - Pure and local: no I/O, and the same events and `referenceDate` always give the same summary.
 * - A repository counts once. When it was decided more than once in the period, the newest
 *   decision wins and older ones only fill in metadata the newest one lacks.
 * - Days are UTC calendar days, so a recap does not change with the machine's time zone.
 */

import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

export type RetrospectivePeriodDays = 30 | 90 | 365;

export const RETROSPECTIVE_PERIODS: readonly RetrospectivePeriodDays[] = [30, 90, 365];

export interface RetrospectiveEventInput {
  /** `owner/repo`. Events without a valid name are dropped. */
  repoFullName: string;
  decision: "keep" | "skip";
  /** ISO 8601. A date-time without an offset is read as UTC. */
  timestamp: string;
  language?: string | null;
  topics?: readonly string[];
  stars?: number;
  curators?: readonly string[];
  hasPersonalNote?: boolean;
}

export interface RetrospectiveSummary {
  periodDays: RetrospectivePeriodDays;
  /** Distinct repositories decided in the period. */
  totalReviewed: number;
  keptCount: number;
  skippedCount: number;
  /** Kept share of the reviewed repositories, 0 to 100 with at most one decimal. */
  selectivityPercent: number;
  /** Reviewed repositories that carry a personal note. */
  annotatedCount: number;
  activeDays: number;
  /** The day with the most decisions; the most recent one on a tie. */
  busiestDay: { dateKey: string; count: number } | null;
  /** Kept repositories only. `percentage` is the share of those with a known language. */
  topLanguages: Array<{ name: string; count: number; percentage: number }>;
  /** Kept repositories only. */
  topTopics: Array<{ topic: string; count: number }>;
  /** Curators ranked by how many of the kept repositories they had starred. */
  mvpCurators: Array<{ login: string; keptCount: number }>;
  /** Kept repositories, ranked by curator resonance and then by stars. */
  standoutRepos: Array<{
    fullName: string;
    language: string | null;
    stars: number;
    curatorsCount: number;
  }>;
}

const DEFAULT_PERIOD: RetrospectivePeriodDays = 30;
const MAX_LANGUAGES = 5;
const MAX_TOPICS = 6;
const MAX_CURATORS = 3;
const MAX_STANDOUTS = 3;
const DAY_MS = 86_400_000;

const REPO_NAME = /^[a-z\d](?:[a-z\d-]{0,38})\/(?!\.{1,2}$)[\w.-]{1,100}$/i;
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/* ------------------------------------------------------------------ *
 * Input guards
 * ------------------------------------------------------------------ */

/** Epoch milliseconds of an ISO timestamp, or null. Rejects dates that do not exist. */
function parseIso(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  const match = ISO_DATE.exec(text);
  if (!match) return null;
  const [, year, month, day, zone] = match;
  // `Date` would roll February 31 over into March.
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(calendar.getTime()) || calendar.getUTCDate() !== Number(day)) return null;
  const time = Date.parse(text.length > 10 && !zone ? `${text}Z` : text);
  return Number.isFinite(time) ? time : null;
}

/** An unusable reference date falls back to the current time. */
function resolveReference(value: Date | string | undefined): number {
  const time = value instanceof Date ? value.getTime() : parseIso(value);
  return time !== null && Number.isFinite(time) ? time : Date.now();
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** Trimmed, valid values without case-insensitive repeats; the first spelling is kept. */
function uniqueTexts(values: unknown, accept: (text: string) => boolean): string[] {
  if (!Array.isArray(values)) return [];
  const byKey = new Map<string, string>();
  for (const value of values) {
    const text = cleanText(value);
    if (text && accept(text) && !byKey.has(text.toLowerCase())) byKey.set(text.toLowerCase(), text);
  }
  return [...byKey.values()];
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function compareText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

/* ------------------------------------------------------------------ *
 * Summary
 * ------------------------------------------------------------------ */

interface Review {
  fullName: string;
  kept: boolean;
  time: number;
  language: string | null;
  topics: string[];
  stars: number;
  curators: string[];
  annotated: boolean;
}

function toReview(event: RetrospectiveEventInput | null | undefined): Review | null {
  if (!event || (event.decision !== "keep" && event.decision !== "skip")) return null;
  const fullName = cleanText(event.repoFullName);
  const time = parseIso(event.timestamp);
  if (time === null || !REPO_NAME.test(fullName)) return null;
  const curators = Array.isArray(event.curators)
    ? event.curators.map((login) => cleanText(login).replace(/^@/, ""))
    : [];
  return {
    fullName,
    kept: event.decision === "keep",
    time,
    language: cleanText(event.language) || null,
    topics: uniqueTexts(event.topics, () => true),
    stars: safeCount(event.stars),
    curators: uniqueTexts(curators, (login) => LOGIN.test(login)),
    annotated: event.hasPersonalNote === true,
  };
}

function mergeReviews(newer: Review, older: Review): Review {
  return {
    ...newer,
    language: newer.language ?? older.language,
    topics: newer.topics.length > 0 ? newer.topics : older.topics,
    stars: newer.stars || older.stars,
    curators: newer.curators.length > 0 ? newer.curators : older.curators,
    annotated: newer.annotated || older.annotated,
  };
}

/** Case-insensitive tally, most frequent first and then by name. */
function rank(values: Iterable<string>): Array<{ name: string; count: number }> {
  const tally = new Map<string, { name: string; count: number }>();
  for (const name of values) {
    const row = tally.get(name.toLowerCase());
    if (row) row.count += 1;
    else tally.set(name.toLowerCase(), { name, count: 1 });
  }
  return [...tally.values()].sort((a, b) => b.count - a.count || compareText(a.name, b.name));
}

export function computeCurationRetrospective(
  events: readonly RetrospectiveEventInput[],
  options: { periodDays?: RetrospectivePeriodDays; referenceDate?: Date | string } = {},
): RetrospectiveSummary {
  const periodDays = RETROSPECTIVE_PERIODS.find((days) => days === options.periodDays) ?? DEFAULT_PERIOD;
  const end = resolveReference(options.referenceDate);
  const start = end - periodDays * DAY_MS;

  const byRepo = new Map<string, Review>();
  for (const event of Array.isArray(events) ? events : []) {
    const review = toReview(event);
    if (!review || review.time < start || review.time > end) continue;
    const key = review.fullName.toLowerCase();
    const known = byRepo.get(key);
    if (!known) byRepo.set(key, review);
    // On equal timestamps the later entry in the list is the newer decision.
    else if (review.time >= known.time) byRepo.set(key, mergeReviews(review, known));
    else byRepo.set(key, mergeReviews(known, review));
  }

  // Newest first, so tallies show the most recent spelling whatever the input order was.
  const reviews = [...byRepo.values()].sort(
    (a, b) => b.time - a.time || compareText(a.fullName, b.fullName),
  );
  const kept = reviews.filter((review) => review.kept);

  const days = new Map<string, number>();
  for (const { time } of reviews) {
    const dateKey = new Date(time).toISOString().slice(0, 10);
    days.set(dateKey, (days.get(dateKey) ?? 0) + 1);
  }
  let busiestDay: RetrospectiveSummary["busiestDay"] = null;
  // Days come newest first, so a strict comparison keeps the most recent one on a tie.
  for (const [dateKey, count] of days) {
    if (!busiestDay || count > busiestDay.count) busiestDay = { dateKey, count };
  }

  const languages = kept.flatMap((review) => (review.language ? [review.language] : []));

  return {
    periodDays,
    totalReviewed: reviews.length,
    keptCount: kept.length,
    skippedCount: reviews.length - kept.length,
    selectivityPercent: percent(kept.length, reviews.length),
    annotatedCount: reviews.filter((review) => review.annotated).length,
    activeDays: days.size,
    busiestDay,
    topLanguages: rank(languages)
      .slice(0, MAX_LANGUAGES)
      .map((row) => ({ ...row, percentage: percent(row.count, languages.length) })),
    topTopics: rank(kept.flatMap((review) => review.topics))
      .slice(0, MAX_TOPICS)
      .map(({ name, count }) => ({ topic: name, count })),
    mvpCurators: rank(kept.flatMap((review) => review.curators))
      .slice(0, MAX_CURATORS)
      .map(({ name, count }) => ({ login: name, keptCount: count })),
    standoutRepos: kept
      .map(({ fullName, language, stars, curators }) => ({
        fullName,
        language,
        stars,
        curatorsCount: curators.length,
      }))
      .sort(
        (a, b) =>
          b.curatorsCount - a.curatorsCount ||
          b.stars - a.stars ||
          compareText(a.fullName, b.fullName),
      )
      .slice(0, MAX_STANDOUTS),
  };
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

interface MarkdownCopy {
  title: (days: number) => string;
  empty: string;
  overview: string;
  reviewed: string;
  kept: string;
  skipped: string;
  selectivity: string;
  annotated: string;
  activeDays: string;
  busiestDay: string;
  languages: string;
  topics: string;
  curators: string;
  standouts: string;
  /** Between a label and its value. */
  colon: string;
  keptBy: (count: string) => string;
  decisions: (count: string) => string;
  resonance: (count: string) => string;
}

const COPY: Record<SupportedLocale, MarkdownCopy> = {
  "zh-TW": {
    title: (days) => `開源探索回顧：過去 ${days} 天`,
    empty: "這段期間還沒有策展紀錄。",
    overview: "策展總覽",
    reviewed: "審閱專案",
    kept: "收錄",
    skipped: "略過",
    selectivity: "精選率",
    annotated: "附個人筆記",
    activeDays: "活躍天數",
    busiestDay: "最高產日",
    languages: "技術光譜",
    topics: "熱門主題",
    curators: "伯樂共振 MVP",
    standouts: "慧眼精選代表作",
    colon: "：",
    keptBy: (n) => `帶來 ${n} 個收錄`,
    decisions: (n) => `${n} 個專案`,
    resonance: (n) => `${n} 位伯樂`,
  },
  "zh-CN": {
    title: (days) => `开源探索回顾：过去 ${days} 天`,
    empty: "这段时间还没有策展记录。",
    overview: "策展总览",
    reviewed: "审阅项目",
    kept: "收录",
    skipped: "略过",
    selectivity: "精选率",
    annotated: "附个人笔记",
    activeDays: "活跃天数",
    busiestDay: "最高产日",
    languages: "技术光谱",
    topics: "热门主题",
    curators: "伯乐共振 MVP",
    standouts: "慧眼精选代表作",
    colon: "：",
    keptBy: (n) => `带来 ${n} 个收录`,
    decisions: (n) => `${n} 个项目`,
    resonance: (n) => `${n} 位伯乐`,
  },
  en: {
    title: (days) => `Observatory recap: the last ${days} days`,
    empty: "No curation activity in this period yet.",
    overview: "Overview",
    reviewed: "Reviewed",
    kept: "Kept",
    skipped: "Skipped",
    selectivity: "Keep rate",
    annotated: "With personal notes",
    activeDays: "Active days",
    busiestDay: "Busiest day",
    languages: "Tech spectrum",
    topics: "Top topics",
    curators: "MVP curators",
    standouts: "Standout picks",
    colon: ": ",
    keptBy: (n) => `kept repos: ${n}`,
    decisions: (n) => `reviewed: ${n}`,
    resonance: (n) => `curators: ${n}`,
  },
  ja: {
    title: (days) => `オープンソース探索の振り返り：過去${days}日間`,
    empty: "この期間のキュレーション記録はまだありません。",
    overview: "概要",
    reviewed: "確認したリポジトリ",
    kept: "保存",
    skipped: "スキップ",
    selectivity: "保存率",
    annotated: "メモ付き",
    activeDays: "活動日数",
    busiestDay: "最も活発な日",
    languages: "技術スペクトル",
    topics: "人気トピック",
    curators: "MVP キュレーター",
    standouts: "注目の保存リポジトリ",
    colon: "：",
    keptBy: (n) => `保存につながった数 ${n}`,
    decisions: (n) => `${n}件`,
    resonance: (n) => `キュレーター ${n}人`,
  },
  ko: {
    title: (days) => `오픈소스 탐색 회고: 최근 ${days}일`,
    empty: "이 기간에는 아직 큐레이션 기록이 없습니다.",
    overview: "개요",
    reviewed: "검토한 저장소",
    kept: "보관",
    skipped: "건너뜀",
    selectivity: "보관율",
    annotated: "개인 메모 포함",
    activeDays: "활동 일수",
    busiestDay: "가장 활발한 날",
    languages: "기술 스펙트럼",
    topics: "인기 주제",
    curators: "MVP 큐레이터",
    standouts: "대표 보관 저장소",
    colon: ": ",
    keptBy: (n) => `보관으로 이어진 저장소 ${n}개`,
    decisions: (n) => `${n}개`,
    resonance: (n) => `큐레이터 ${n}명`,
  },
};

/** Escapes everything that could start markup or a new line. */
function md(text: string): string {
  return cleanText(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_[\]{}#|~]/g, "\\$&");
}

function formatCount(value: number): string {
  return String(safeCount(value)).replace(/\B(?=(\d{3})+$)/g, ",");
}

function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  return `${Math.round(safe * 10) / 10}%`;
}

/** A Markdown recap to paste anywhere. An unknown locale falls back to English. */
export function formatRetrospectiveMarkdown(summary: RetrospectiveSummary, locale?: string): string {
  const t = COPY[normalizeLocale(locale, "en")];
  const blocks = [`# ${t.title(summary.periodDays)}`];
  if (safeCount(summary.totalReviewed) === 0) return `${[...blocks, t.empty].join("\n\n")}\n`;

  const row = (label: string, value: string) => `- ${label}${t.colon}${value}`;
  const section = (title: string, lines: string[]) => {
    if (lines.length > 0) blocks.push(`## ${title}`, lines.join("\n"));
  };

  const overview = [
    row(t.reviewed, formatCount(summary.totalReviewed)),
    row(t.kept, formatCount(summary.keptCount)),
    row(t.skipped, formatCount(summary.skippedCount)),
    row(t.selectivity, formatPercent(summary.selectivityPercent)),
    row(t.annotated, formatCount(summary.annotatedCount)),
    row(t.activeDays, formatCount(summary.activeDays)),
  ];
  if (summary.busiestDay) {
    const { dateKey, count } = summary.busiestDay;
    overview.push(row(t.busiestDay, `${md(dateKey)} (${t.decisions(formatCount(count))})`));
  }
  section(t.overview, overview);
  section(
    t.languages,
    summary.topLanguages.map((lang) =>
      row(md(lang.name), `${formatCount(lang.count)} (${formatPercent(lang.percentage)})`),
    ),
  );
  section(
    t.topics,
    summary.topTopics.map(({ topic, count }) => row(md(topic), formatCount(count))),
  );
  section(
    t.curators,
    summary.mvpCurators.map(
      ({ login, keptCount }, i) => `${i + 1}. ${md(login)} (${t.keptBy(formatCount(keptCount))})`,
    ),
  );
  section(
    t.standouts,
    summary.standoutRepos.map((repo, i) => {
      const name = REPO_NAME.test(repo.fullName)
        ? `[${md(repo.fullName)}](https://github.com/${repo.fullName})`
        : md(repo.fullName);
      const meta = [`★ ${formatCount(repo.stars)}`, t.resonance(formatCount(repo.curatorsCount))];
      if (repo.language) meta.unshift(md(repo.language));
      return `${i + 1}. ${name} · ${meta.join(" · ")}`;
    }),
  );
  return `${blocks.join("\n\n")}\n`;
}
