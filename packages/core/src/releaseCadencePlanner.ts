/**
 * Release cadence planner: how often each tracked project ships, and what to do about it.
 *
 * Pure and deterministic. Every number is derived from the release history it is given, and the
 * `now` option makes a whole report reproducible. Repository names, tags and languages are
 * untrusted text: they are validated, escaped and masked before they reach the Markdown export,
 * so a brief can be shared without leaking a credential that a tag name happens to carry.
 */
import { normalizeLocale } from "./i18n.ts";
import { isoInstant, parseUtcInstant } from "./isoTime.ts";
import { parseSemverTag } from "./releaseRadar.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReleaseCadenceTier = "rapid" | "regular" | "seasonal" | "sporadic" | "stale";

export type UpgradeActionPriority =
  | "urgent_security"
  | "major_upgrade"
  | "routine_update"
  | "stale_audit";

export type ReleaseCadenceLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export interface ReleaseHistoryEntryInput {
  /** Such as v2.1.0 or 1.0.0-rc.1. */
  tagName: string;
  /** ISO timestamp. */
  publishedAt: string;
  prerelease?: boolean;
  isSecurityAdvisory?: boolean;
  isBreaking?: boolean;
}

export interface RepoReleaseSeriesInput {
  /** owner/repo */
  fullName: string;
  language?: string | null;
  archived?: boolean;
  /** The version the user already tracks or follows, when it is known. */
  currentVersionTag?: string | null;
  /**
   * The release the project itself calls the latest. Without it the newest stable one counts,
   * which can be a fix for an old version line.
   */
  latestTag?: string | null;
  releases: readonly ReleaseHistoryEntryInput[];
}

export interface RepoReleaseCadenceProfile {
  fullName: string;
  language: string | null;
  archived: boolean;
  stableReleaseCount: number;
  prereleaseCount: number;
  latestStableTag: string | null;
  latestReleaseTag: string | null;
  latestPublishedAt: string | null;
  /** Non-negative; a release dated in the future counts as zero days. */
  daysSinceLastRelease: number | null;
  /** Median gap between stable releases; null when there is fewer than two. */
  medianIntervalDays: number | null;
  /** The estimated next release of a project that still ships and has a median. Can be overdue. */
  nextExpectedReleaseIso: string | null;
  cadenceTier: ReleaseCadenceTier;
  /** The tier, in the language of the report. */
  cadenceLabel: string;
  priority: UpgradeActionPriority | null;
  majorJumpPending: boolean;
  securityFlagged: boolean;
}

export interface WeeklyUpgradeBriefReport {
  locale: ReleaseCadenceLocale;
  evaluatedAt: string;
  totalRepos: number;
  profiles: RepoReleaseCadenceProfile[];
  cadenceCounts: Record<ReleaseCadenceTier, number>;
  urgentSecurityRepos: RepoReleaseCadenceProfile[];
  majorUpgradeRepos: RepoReleaseCadenceProfile[];
  staleAuditRepos: RepoReleaseCadenceProfile[];
  summaryText: string;
}

export interface ReleaseCadenceOptions {
  /** zh-TW / zh-CN / en / ja / ko; anything else falls back to en. */
  locale?: string;
  /** For deterministic tests. Defaults to the current time. */
  now?: Date | string;
  /** A project that has not released for this long is stale. Defaults to 365 days. */
  staleAfterDays?: number;
  /** The window in which a fresh release counts as a pending update. Defaults to 30 days. */
  recentWindowDays?: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const DEFAULT_STALE_AFTER_DAYS = 365;
const DEFAULT_RECENT_WINDOW_DAYS = 30;
/** A median gap of at most this many days is a rapid project. */
const RAPID_MAX_DAYS = 14;
/** At most this many days is a regular project. */
const REGULAR_MAX_DAYS = 60;
/** At most this many days is a seasonal project; anything longer is sporadic. */
const SEASONAL_MAX_DAYS = 180;
/** A project this many times over its usual interval went quiet, even before the stale limit. */
const QUIET_INTERVALS = 4;
/** But a short break of a frequent project does not count. */
const QUIET_MIN_DAYS = 90;
const MAX_TAG_LENGTH = 200;
const MAX_LANGUAGE_LENGTH = 60;

const PRIORITY_ORDER: Record<UpgradeActionPriority, number> = {
  urgent_security: 0,
  major_upgrade: 1,
  routine_update: 2,
  stale_audit: 3,
};

// A GitHub owner and repository name, and nothing else.
const OWNER = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,38}$/;
const REPOSITORY = /^[A-Za-z0-9._-]{1,100}$/;

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

interface SummaryFacts {
  total: number;
  urgent: number;
  major: number;
  stale: number;
  rapid: number;
  regular: number;
  seasonal: number;
  sporadic: number;
}

interface CadenceCopy {
  title: string;
  cadence: Record<ReleaseCadenceTier, string>;
  priority: Record<UpgradeActionPriority, string>;
  columns: {
    repo: string;
    cadence: string;
    version: string;
    last: string;
    days: string;
    interval: string;
    next: string;
    action: string;
  };
  sections: { urgent: string; major: string; stale: string };
  daysAgo: (days: number) => string;
  summary: (facts: SummaryFacts) => string;
  generated: string;
  empty: string;
  none: string;
  overdue: string;
}

const COPY: Record<ReleaseCadenceLocale, CadenceCopy> = {
  en: {
    title: "Weekly upgrade and maintenance risk",
    // Natural words, never the machine codes: "rapid" and friends are internal names.
    cadence: {
      rapid: "Frequent",
      regular: "Steady",
      seasonal: "Periodic",
      sporadic: "Occasional",
      stale: "Dormant",
    },
    priority: {
      urgent_security: "Urgent security update",
      major_upgrade: "Major version upgrade",
      routine_update: "Routine update",
      stale_audit: "Maintenance audit",
    },
    columns: {
      repo: "Repository",
      cadence: "Cadence",
      version: "Latest release",
      last: "Last release",
      days: "Days ago",
      interval: "Median interval",
      next: "Next expected",
      action: "Action",
    },
    sections: {
      urgent: "Urgent security updates",
      major: "Major version upgrades",
      stale: "Projects to audit",
    },
    daysAgo: (days) => `${days} days ago`,
    summary: (f) =>
      `Reviewed ${f.total} repositories: ${f.urgent} need an urgent security update, ${f.major} have a major version waiting, and ${f.stale} have not shipped recently and need an audit. ` +
      `Release pace: ${f.rapid} ship every two weeks or faster, ${f.regular} every one to two months, ${f.seasonal} every two to six months, ${f.sporadic} less often than that.`,
    generated: "Generated",
    empty: "No repository has a release history to analyze yet.",
    none: "None",
    overdue: "overdue",
  },
  "zh-TW": {
    title: "每週升級與維護風險",
    cadence: {
      rapid: "高頻發布",
      regular: "規律發布",
      seasonal: "季節性發布",
      sporadic: "零星發布",
      stale: "已停更",
    },
    priority: {
      urgent_security: "立即處理安全更新",
      major_upgrade: "重大版本升級",
      routine_update: "例行更新",
      stale_audit: "停更稽核",
    },
    columns: {
      repo: "專案",
      cadence: "發布節奏",
      version: "最新版本",
      last: "上次發布",
      days: "距今天數",
      interval: "發布間隔",
      next: "下次預估",
      action: "處置建議",
    },
    sections: {
      urgent: "需要立即處理的安全更新",
      major: "重大版本升級",
      stale: "需要稽核的停更專案",
    },
    daysAgo: (days) => `${days} 天前`,
    summary: (f) =>
      `本週檢視 ${f.total} 個專案：${f.urgent} 個需要立即處理安全更新，${f.major} 個有重大版本待升級，${f.stale} 個近期沒有新版本、需要稽核。` +
      `發布節奏：${f.rapid} 個兩週內發布、${f.regular} 個一到兩個月、${f.seasonal} 個兩到六個月、${f.sporadic} 個更久才發一次。`,
    generated: "產生時間",
    empty: "目前沒有可分析的發布紀錄。",
    none: "無",
    overdue: "已逾期",
  },
  "zh-CN": {
    title: "每周升级与维护风险",
    cadence: {
      rapid: "高频发布",
      regular: "规律发布",
      seasonal: "季节性发布",
      sporadic: "零星发布",
      stale: "已停更",
    },
    priority: {
      urgent_security: "立即处理安全更新",
      major_upgrade: "重大版本升级",
      routine_update: "例行更新",
      stale_audit: "停更审计",
    },
    columns: {
      repo: "项目",
      cadence: "发布节奏",
      version: "最新版本",
      last: "上次发布",
      days: "距今天数",
      interval: "发布间隔",
      next: "下次预估",
      action: "处置建议",
    },
    sections: {
      urgent: "需要立即处理的安全更新",
      major: "重大版本升级",
      stale: "需要审计的停更项目",
    },
    daysAgo: (days) => `${days} 天前`,
    summary: (f) =>
      `本周检视 ${f.total} 个项目：${f.urgent} 个需要立即处理安全更新，${f.major} 个有重大版本待升级，${f.stale} 个近期没有新版本、需要审计。` +
      `发布节奏：${f.rapid} 个两周内发布、${f.regular} 个一到两个月、${f.seasonal} 个两到六个月、${f.sporadic} 个更久才发一次。`,
    generated: "生成时间",
    empty: "目前没有可分析的发布记录。",
    none: "无",
    overdue: "已逾期",
  },
  ja: {
    title: "毎週のアップグレードとメンテナンスリスク",
    cadence: {
      rapid: "高頻度リリース",
      regular: "規則的リリース",
      seasonal: "季節的リリース",
      sporadic: "不規則なリリース",
      stale: "リリース停止",
    },
    priority: {
      urgent_security: "緊急のセキュリティ更新",
      major_upgrade: "メジャーバージョン更新",
      routine_update: "通常の更新",
      stale_audit: "停止状態の監査",
    },
    columns: {
      repo: "リポジトリ",
      cadence: "リリース周期",
      version: "最新リリース",
      last: "最終リリース",
      days: "経過日数",
      interval: "リリース間隔",
      next: "次回予定",
      action: "対応",
    },
    sections: {
      urgent: "緊急のセキュリティ更新",
      major: "メジャーバージョン更新",
      stale: "停止状態のリポジトリ",
    },
    daysAgo: (days) => `${days} 日前`,
    summary: (f) =>
      `今週は ${f.total} 件のリポジトリを確認しました。緊急のセキュリティ更新が ${f.urgent} 件、メジャーバージョン更新が ${f.major} 件、直近のリリースがないため確認が必要なものが ${f.stale} 件です。` +
      `リリースペース：2 週間以内が ${f.rapid} 件、1〜2 か月が ${f.regular} 件、2〜6 か月が ${f.seasonal} 件、それより長い間隔が ${f.sporadic} 件。`,
    generated: "生成日時",
    empty: "分析できるリリース履歴はまだありません。",
    none: "なし",
    overdue: "予定超過",
  },
  ko: {
    title: "주간 업그레이드 및 유지보수 위험",
    cadence: {
      rapid: "빈번한 릴리스",
      regular: "정기 릴리스",
      seasonal: "계절적 릴리스",
      sporadic: "불규칙 릴리스",
      stale: "릴리스 중단",
    },
    priority: {
      urgent_security: "긴급 보안 업데이트",
      major_upgrade: "주요 버전 업그레이드",
      routine_update: "일반 업데이트",
      stale_audit: "중단 상태 점검",
    },
    columns: {
      repo: "저장소",
      cadence: "릴리스 주기",
      version: "최신 릴리스",
      last: "최근 릴리스",
      days: "경과 일수",
      interval: "릴리스 간격",
      next: "다음 예상",
      action: "조치",
    },
    sections: {
      urgent: "긴급 보안 업데이트",
      major: "주요 버전 업그레이드",
      stale: "점검이 필요한 중단 저장소",
    },
    daysAgo: (days) => `${days}일 전`,
    summary: (f) =>
      `이번 주에 ${f.total}개 저장소를 확인했습니다. 긴급 보안 업데이트 ${f.urgent}개, 주요 버전 업그레이드 ${f.major}개, 최근 릴리스가 없어 점검이 필요한 저장소 ${f.stale}개입니다. ` +
      `릴리스 주기: 2주 이내 ${f.rapid}개, 1~2개월 ${f.regular}개, 2~6개월 ${f.seasonal}개, 그보다 긴 간격 ${f.sporadic}개.`,
    generated: "생성 시각",
    empty: "분석할 수 있는 릴리스 기록이 아직 없습니다.",
    none: "없음",
    overdue: "예상일 지남",
  },
};

// ---------------------------------------------------------------------------
// Input hygiene
// ---------------------------------------------------------------------------

/** A repository name GitHub could have, and nothing else. */
function normalizeRepoName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 140) return null;
  const parts = text.split("/");
  if (parts.length !== 2) return null;
  const [owner, repository] = parts;
  if (!OWNER.test(owner) || !REPOSITORY.test(repository)) return null;
  if (repository === "." || repository === "..") return null;
  return `${owner}/${repository}`;
}

/** The milliseconds of an ISO timestamp, or null when it cannot be read. */
function parseTimestamp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  const ms = parseUtcInstant(text) ?? Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

function positiveInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

/** A fixed point in time, for reproducible reports. */
function resolveNow(value: Date | string | undefined): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return Date.now();
}

interface NormalizedRelease {
  tag: string;
  /** The version in the tag. Kept, because reading it takes longer than everything else here. */
  version: ReturnType<typeof parseSemverTag>;
  ms: number;
  prerelease: boolean;
  breaking: boolean;
}

function normalizeReleases(entries: readonly ReleaseHistoryEntryInput[] | undefined): NormalizedRelease[] {
  const out: NormalizedRelease[] = [];
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const ms = parseTimestamp(entry.publishedAt);
    // A release without a readable date cannot take part in any interval.
    if (ms === null) continue;
    const tag = typeof entry.tagName === "string" ? entry.tagName.trim().slice(0, MAX_TAG_LENGTH) : "";
    const version = parseSemverTag(tag);
    const prerelease = entry.prerelease === true || (version?.prerelease.length ?? 0) > 0;
    out.push({ tag, version, ms, prerelease, breaking: entry.isBreaking === true });
  }
  return out;
}

/** Ascending by time, and by tag when two releases share a moment. */
function sortReleases(releases: NormalizedRelease[]): NormalizedRelease[] {
  return releases
    .slice()
    .sort((a, b) => a.ms - b.ms || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
}

/** The median of the gaps between stable releases, in whole days. */
function medianIntervalDays(stable: readonly NormalizedRelease[]): number | null {
  if (stable.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < stable.length; i += 1) {
    gaps.push(Math.round((stable[i].ms - stable[i - 1].ms) / DAY_MS));
  }
  gaps.sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 1 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
  return Math.round(median);
}

function compareVersions(
  a: { major: number; minor: number; patch: number },
  b: { major: number; minor: number; patch: number },
): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

function tierOf(
  archived: boolean,
  daysSinceLastRelease: number | null,
  median: number | null,
  staleAfterDays: number,
): ReleaseCadenceTier {
  if (archived) return "stale";
  if (daysSinceLastRelease === null) return "stale";
  if (daysSinceLastRelease >= staleAfterDays) return "stale";
  if (median === null) return "sporadic";
  if (daysSinceLastRelease >= Math.max(QUIET_MIN_DAYS, median * QUIET_INTERVALS)) return "stale";
  if (median <= RAPID_MAX_DAYS) return "rapid";
  if (median <= REGULAR_MAX_DAYS) return "regular";
  if (median <= SEASONAL_MAX_DAYS) return "seasonal";
  return "sporadic";
}

function analyzeRepo(
  fullName: string,
  repo: RepoReleaseSeriesInput,
  nowMs: number,
  staleAfterDays: number,
  recentWindowDays: number,
  copy: CadenceCopy,
): RepoReleaseCadenceProfile {
  const archived = repo.archived === true;
  const language =
    typeof repo.language === "string" && repo.language.trim()
      ? repo.language.trim().slice(0, MAX_LANGUAGE_LENGTH)
      : null;

  const entries = Array.isArray(repo.releases) ? repo.releases : [];
  // A security advisory is worth reporting even when the rest of the entry is unreadable.
  const securityFlagged = entries.some(
    (entry) =>
      !!entry &&
      typeof entry === "object" &&
      (entry as ReleaseHistoryEntryInput).isSecurityAdvisory === true,
  );

  const releases = sortReleases(normalizeReleases(entries));
  const stable = releases.filter((release) => !release.prerelease);
  const latest = releases.length > 0 ? releases[releases.length - 1] : null;
  const newestStable = stable.length > 0 ? stable[stable.length - 1] : null;
  const latestStable =
    (repo.latestTag && stable.find((release) => release.tag === repo.latestTag)) || newestStable;

  const daysSinceLastRelease = latest
    ? Math.max(0, Math.floor((nowMs - latest.ms) / DAY_MS))
    : null;
  const median = medianIntervalDays(stable);

  const tier = tierOf(archived, daysSinceLastRelease, median, staleAfterDays);
  // A project that stopped shipping has no next release to wait for.
  const nextExpectedMs =
    tier !== "stale" && median !== null && newestStable ? newestStable.ms + median * DAY_MS : null;
  const nextExpectedReleaseIso =
    nextExpectedMs === null ? null : isoInstant(nextExpectedMs);

  // Two packages of a monorepo share no version line, so only the same package is compared.
  const latestParsed = latestStable ? latestStable.version : null;
  const sameLine = (version: NormalizedRelease["version"]) =>
    version && version.packageName === latestParsed?.packageName ? version : null;
  const currentTag = typeof repo.currentVersionTag === "string" ? repo.currentVersionTag.trim() : "";
  const currentParsed = sameLine(parseSemverTag(currentTag));

  // A major jump is a version number that moved across a major boundary. The highest earlier
  // version counts, so a fix for an old version line does not make the next release a jump.
  let majorJumpPending = false;
  if (latestStable && latestParsed) {
    const earlier = stable
      .slice(0, stable.indexOf(latestStable))
      .flatMap((release) => sameLine(release.version)?.major ?? []);
    // v16.5.3 after nothing but v15 fixes is no jump either: v16.0.0 is just out of the list.
    const startsMajor = latestParsed.minor === 0 && earlier.length > 0;
    const baseline = currentParsed?.major ?? (startsMajor ? Math.max(...earlier) : null);
    majorJumpPending = baseline !== null && latestParsed.major > baseline;
  }

  // An update is pending when the user is behind, when something fresh shipped, or when the
  // release the project promised did not arrive.
  let updatePending = false;
  if (currentTag && currentTag === latestStable?.tag) {
    updatePending = false;
  } else if (currentParsed && latestParsed) {
    updatePending = compareVersions(latestParsed, currentParsed) > 0;
  } else {
    if (daysSinceLastRelease !== null && daysSinceLastRelease <= recentWindowDays) updatePending = true;
    else if (nextExpectedMs !== null && nextExpectedMs <= nowMs) updatePending = true;
  }

  let priority: UpgradeActionPriority | null = null;
  if (securityFlagged) priority = "urgent_security";
  else if (!archived && (majorJumpPending || latestStable?.breaking === true)) {
    priority = "major_upgrade";
  } else if (tier === "stale") priority = "stale_audit";
  else if (!archived && updatePending) priority = "routine_update";

  return {
    fullName,
    language,
    archived,
    stableReleaseCount: stable.length,
    prereleaseCount: releases.length - stable.length,
    latestStableTag: latestStable?.tag ?? null,
    latestReleaseTag: latest?.tag ?? null,
    latestPublishedAt: latest ? isoInstant(latest.ms) : null,
    daysSinceLastRelease,
    medianIntervalDays: median,
    nextExpectedReleaseIso,
    cadenceTier: tier,
    cadenceLabel: copy.cadence[tier],
    priority,
    majorJumpPending,
    securityFlagged,
  };
}

/** Urgent work first, then the newest release, then the name. */
function compareProfiles(a: RepoReleaseCadenceProfile, b: RepoReleaseCadenceProfile): number {
  const rankA = a.priority ? PRIORITY_ORDER[a.priority] : 99;
  const rankB = b.priority ? PRIORITY_ORDER[b.priority] : 99;
  if (rankA !== rankB) return rankA - rankB;
  const daysA = a.daysSinceLastRelease ?? -1;
  const daysB = b.daysSinceLastRelease ?? -1;
  if (daysA !== daysB) return daysB - daysA;
  return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
}

export function analyzeReleaseCadence(
  repos: readonly RepoReleaseSeriesInput[],
  options?: ReleaseCadenceOptions,
): WeeklyUpgradeBriefReport {
  const locale = normalizeLocale(options?.locale, "en");
  const copy = COPY[locale];
  const nowMs = resolveNow(options?.now);
  const staleAfterDays = positiveInt(options?.staleAfterDays, DEFAULT_STALE_AFTER_DAYS);
  const recentWindowDays = positiveInt(options?.recentWindowDays, DEFAULT_RECENT_WINDOW_DAYS);

  // A Map keeps a repository called "__proto__" a plain key instead of a prototype problem.
  const seen = new Map<string, { fullName: string; repo: RepoReleaseSeriesInput }>();
  const list = Array.isArray(repos) ? repos : [];
  for (const repo of list) {
    if (!repo || typeof repo !== "object") continue;
    const fullName = normalizeRepoName(repo.fullName);
    if (!fullName) continue;
    const key = fullName.toLowerCase();
    // The same repository twice, in any spelling, is one project.
    if (seen.has(key)) continue;
    seen.set(key, { fullName, repo });
  }

  const profiles: RepoReleaseCadenceProfile[] = [];
  for (const { fullName, repo } of seen.values()) {
    profiles.push(
      analyzeRepo(fullName, repo, nowMs, staleAfterDays, recentWindowDays, copy),
    );
  }
  profiles.sort(compareProfiles);

  const cadenceCounts: Record<ReleaseCadenceTier, number> = {
    rapid: 0,
    regular: 0,
    seasonal: 0,
    sporadic: 0,
    stale: 0,
  };
  for (const profile of profiles) cadenceCounts[profile.cadenceTier] += 1;

  const urgentSecurityRepos = profiles.filter((profile) => profile.priority === "urgent_security");
  const majorUpgradeRepos = profiles.filter((profile) => profile.priority === "major_upgrade");
  const staleAuditRepos = profiles.filter((profile) => profile.priority === "stale_audit");

  const summaryText = copy.summary({
    total: profiles.length,
    urgent: urgentSecurityRepos.length,
    major: majorUpgradeRepos.length,
    stale: staleAuditRepos.length,
    rapid: cadenceCounts.rapid,
    regular: cadenceCounts.regular,
    seasonal: cadenceCounts.seasonal,
    sporadic: cadenceCounts.sporadic,
  });

  return {
    locale,
    evaluatedAt: new Date(nowMs).toISOString(),
    totalRepos: profiles.length,
    profiles,
    cadenceCounts,
    urgentSecurityRepos,
    majorUpgradeRepos,
    staleAuditRepos,
    summaryText,
  };
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/**
 * Credential shapes that must never reach a shared document. The lookbehind keeps `sk-` from
 * firing inside an ordinary word, and every pattern is long enough that a false positive costs
 * one word while a miss costs a credential.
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

/** Replaces every known credential shape with a marker. */
function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

const HTML_ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

/** No raw angle bracket can survive, so no text can start an HTML tag. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (character) => HTML_ENTITIES[character]);
}

/** Untrusted text as literal Markdown. */
function md(text: string): string {
  return escapeHtml(redactSecrets(text))
    .replace(/[\\`*_[\]|#~!]/g, "\\$&")
    // The only link this brief may contain is a repository page, so a scheme is broken up.
    .replace(/:\/\//g, "&#58;//");
}

/** One line of untrusted text, without the characters that would break a table cell. */
function mdCell(text: string): string {
  return md(text).replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
}

/** The one link shape this brief uses. */
function repoLink(fullName: string): string {
  return `[${md(fullName)}](https://github.com/${fullName})`;
}

const dateOf = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : "—");

export function formatWeeklyUpgradeBriefMarkdown(report: WeeklyUpgradeBriefReport): string {
  const locale = normalizeLocale(report?.locale, "en");
  const copy = COPY[locale];
  const profiles = Array.isArray(report?.profiles) ? report.profiles : [];

  const header = [
    `| ${[
      copy.columns.repo,
      copy.columns.cadence,
      copy.columns.version,
      copy.columns.last,
      copy.columns.days,
      copy.columns.interval,
      copy.columns.next,
      copy.columns.action,
    ].join(" | ")} |`,
    "| --- | --- | --- | --- | ---: | ---: | --- | --- |",
  ];

  const evaluatedAt = typeof report?.evaluatedAt === "string" ? report.evaluatedAt : "";
  const rows = profiles.map((profile) => {
    const next = dateOf(profile.nextExpectedReleaseIso);
    const overdue = profile.nextExpectedReleaseIso && next < evaluatedAt.slice(0, 10);
    const days = profile.daysSinceLastRelease;
    const priority = profile.priority ? copy.priority[profile.priority] : copy.none;
    const cells = [
      repoLink(profile.fullName),
      mdCell(profile.cadenceLabel),
      mdCell(profile.latestReleaseTag ?? copy.none),
      dateOf(profile.latestPublishedAt),
      days === null ? copy.none : String(days),
      profile.medianIntervalDays === null ? copy.none : String(profile.medianIntervalDays),
      overdue ? `${next} (${copy.overdue})` : next,
      mdCell(priority),
    ];
    return `| ${cells.join(" | ")} |`;
  });

  const list = (items: readonly RepoReleaseCadenceProfile[]): string[] =>
    items.length === 0
      ? []
      : items.map((profile) => {
          const days = profile.daysSinceLastRelease;
          const parts = [
            repoLink(profile.fullName),
            profile.language ? mdCell(profile.language) : "",
            mdCell(profile.cadenceLabel),
            days === null ? copy.none : copy.daysAgo(days),
          ].filter(Boolean);
          return `- ${parts.join(" · ")}`;
        });

  const section = (title: string, items: readonly RepoReleaseCadenceProfile[]): string[] =>
    items.length === 0 ? [] : [`## ${title}`, ...list(items)];

  const table = profiles.length === 0 ? copy.empty : [...header, ...rows].join("\n");

  return `${[
    `# ${copy.title}`,
    `> ${md(report?.summaryText ?? "")}`,
    table,
    ...section(copy.sections.urgent, report?.urgentSecurityRepos ?? []),
    ...section(copy.sections.major, report?.majorUpgradeRepos ?? []),
    ...section(copy.sections.stale, report?.staleAuditRepos ?? []),
    "---",
    `*${copy.generated} ${evaluatedAt.slice(0, 16).replace("T", " ")} UTC*`,
  ].join("\n\n")}\n`;
}
