/**
 * Fork, duplicate and archived-replacement auditor for a starred library.
 *
 * A reader who stars for years ends up holding the original project and a fork
 * of it, two repositories that point at the very same project website, and an
 * archived original whose work a community fork has taken over. All of them
 * look like separate bookmarks, so nothing ever gets cleaned up.
 *
 * This module answers the question the reader cannot answer by looking at the
 * list: "of these near-duplicates, which one should I keep, and which one
 * should lose its star?"
 *
 * Rules that shape every decision here:
 *
 * - Pure and deterministic. No clock, no network, no I/O, no model calls; the
 *   same library always produces the same findings in the same order.
 * - Private by default. The personal note of a repository is accepted by the
 *   input type but never read, so it cannot reach the report or the export.
 * - Local only. Nothing leaves the machine; the Markdown export carries the
 *   standard public repository links and masks credential-shaped text.
 * - Bounded. At most maxFindings findings, 200 by default, so a huge library
 *   still renders a document a person can read.
 */
import { redactForPublic } from "./awesomeExport.ts";

export type DuplicateAuditKind =
  | "fork_and_parent"
  | "shared_homepage"
  | "archived_replacement";

/** One starred repository, reduced to what the audit needs. */
export interface AuditRepoInput {
  /** "owner/repo"; the identity of the entry. */
  fullName: string;
  /** Star count; sanitized, never NaN and never negative. */
  stars?: number | null;
  /** The owner archived the repository. */
  archived?: boolean;
  /** The repository is a fork of another project. */
  isFork?: boolean;
  /** "owner/repo" of the parent project when the repository is a fork. */
  parentFullName?: string | null;
  /** The project website declared in the repository metadata. */
  homepage?: string | null;
  /** Primary language, when known. */
  language?: string | null;
  /** Repository topics. */
  topics?: readonly string[];
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /**
   * The reader's own note. It is accepted so that the caller can hand over a
   * whole repository record, and it is strictly ignored: it never reaches the
   * report, the Markdown export or any log line.
   */
  personalNote?: string | null;
}

/** One concrete "these two are the same thing" verdict. */
export interface DuplicateAuditFinding {
  /** Deterministic key: kind plus the two normalized names. */
  id: string;
  /** Which rule produced the verdict. */
  kind: DuplicateAuditKind;
  /** The repository that should keep its star. */
  keepFullName: string;
  /** The repository that may lose its star. */
  retireFullName: string;
  /** The shared signal: parent name, repository name or normalized homepage. */
  sharedSignal: string;
  /** One localized sentence explaining the verdict. */
  reasonText: string;
}

/** The audit of a whole starred library. */
export interface ForkDuplicateAuditReport {
  /** The locale every text in the report was written in. */
  locale: "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
  /** Number of distinct repositories that were scanned. */
  totalReposScanned: number;
  /** The findings, ordered by kind and then by name. */
  findings: DuplicateAuditFinding[];
  /** How many findings each rule produced. */
  countsByKind: Record<DuplicateAuditKind, number>;
  /** How many distinct repositories the findings suggest retiring. */
  retirableCount: number;
  /** One localized sentence describing the audit. */
  summaryText: string;
}

/** Options of the audit. */
export interface ForkDuplicateAuditOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko"; anything else falls back to "en". */
  locale?: string;
  /** Most findings to return; defaults to 200. */
  maxFindings?: number;
  /** Ids of findings the reader dismissed; no counter or text mentions them. */
  excludeIds?: ReadonlySet<string>;
}

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The order findings are reported in: the clearest duplicate first. The type
 * union lists shared_homepage before archived_replacement, but the reading
 * order of a clean-up list puts the sealed original before the shared site.
 */
const KIND_ORDER: readonly DuplicateAuditKind[] = [
  "fork_and_parent",
  "archived_replacement",
  "shared_homepage",
];

/** The kind shown in the report when a rule produced nothing. */
const EMPTY_COUNTS: Readonly<Record<DuplicateAuditKind, number>> = {
  fork_and_parent: 0,
  shared_homepage: 0,
  archived_replacement: 0,
};

/** Most findings a report may contain. */
export const FORK_DUPLICATE_AUDIT_MAX_FINDINGS = 200;

/**
 * Repository names that describe a slot rather than a project. Two projects
 * called "docs" or "cli" are usually unrelated, so they are never treated as
 * the same project.
 */
const GENERIC_REPO_NAMES: ReadonlySet<string> = new Set([
  "docs",
  "blog",
  "app",
  "web",
  "cli",
  "test",
  "demo",
  "examples",
  "dotfiles",
  "awesome",
]);

/** Shortest repository name that may carry a project identity. */
const MIN_REPO_NAME_LENGTH = 3;

/**
 * Hosts that host many unrelated projects. A homepage pointing at one of them
 * says nothing about which project a repository belongs to.
 */
const GENERIC_HOSTS: ReadonlySet<string> = new Set([
  "github.com",
  "gitlab.com",
  "npmjs.com",
  "pypi.org",
  "crates.io",
  "localhost",
]);

/** IPv4 literal; a bare address is never a project website. */
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

/** IPv6 literal in brackets. */
const IPV6_RE = /^\[[0-9a-f:]+]$/i;

/* -------------------------------------------------------------------------- */
/* Localized text                                                              */
/* -------------------------------------------------------------------------- */

interface AuditTexts {
  title: string;
  summary: string;
  countsTitle: string;
  findingsTitle: string;
  scannedLabel: string;
  findingsLabel: string;
  retirableLabel: string;
  countLabel: string;
  keepLabel: string;
  retireLabel: string;
  kindLabel: string;
  signalLabel: string;
  reasonLabel: string;
  kindNames: Record<DuplicateAuditKind, string>;
  /** Shown when the library holds no duplicate at all. */
  emptyText: string;
  /** Shown when the list of findings had to be cut short. */
  truncatedNote: string;
  forkDefault: string;
  forkReversed: string;
  archived: string;
  homepage: string;
}

const TEXTS: Readonly<Record<string, AuditTexts>> = {
  "zh-TW": {
    title: "星標館藏：Fork、重複與封存替代專案稽核",
    summary:
      "掃描了 {scanned} 個星標專案，找出 {findings} 組重複或同源專案，可安全取消星標 {retirable} 個。",
    countsTitle: "分類統計",
    findingsTitle: "清理建議",
    scannedLabel: "掃描專案數",
    findingsLabel: "重複組合數",
    retirableLabel: "建議取消星標數",
    countLabel: "數量",
    keepLabel: "建議保留",
    retireLabel: "建議取消星標",
    kindLabel: "類型",
    signalLabel: "共同訊號",
    reasonLabel: "理由",
    kindNames: {
      fork_and_parent: "Fork 與母專案",
      archived_replacement: "封存替代版本",
      shared_homepage: "相同官網",
    },
    emptyText: "沒有找到重複或同源的星標專案，館藏狀態良好。",
    truncatedNote: "本次稽核共找到 {total} 組，此處僅列出前 {shown} 組。",
    forkDefault:
      "「{retire}」是「{keep}」的 Fork 副本，建議保留「{keep}」，可取消星標「{retire}」。",
    forkReversed:
      "母專案「{retire}」已封存，而 Fork「{keep}」仍活躍且更新更近，建議保留「{keep}」，可取消星標「{retire}」。",
    archived:
      "「{retire}」已封存，而同名的「{keep}」（{signal}）仍在維護中，建議保留「{keep}」，可取消星標「{retire}」。",
    homepage:
      "「{retire}」與「{keep}」指向同一個專案官網（{signal}），建議保留較好的「{keep}」，可取消星標「{retire}」。",
  },
  "zh-CN": {
    title: "星标馆藏：Fork、重复与封存替代项目审计",
    summary:
      "扫描了 {scanned} 个星标项目，找出 {findings} 组重复或同源项目，可安全取消星标 {retirable} 个。",
    countsTitle: "分类统计",
    findingsTitle: "清理建议",
    scannedLabel: "扫描项目数",
    findingsLabel: "重复组合数",
    retirableLabel: "建议取消星标数",
    countLabel: "数量",
    keepLabel: "建议保留",
    retireLabel: "建议取消星标",
    kindLabel: "类型",
    signalLabel: "共同信号",
    reasonLabel: "理由",
    kindNames: {
      fork_and_parent: "Fork 与母项目",
      archived_replacement: "封存替代版本",
      shared_homepage: "相同官网",
    },
    emptyText: "没有找到重复或同源的星标项目，馆藏状态良好。",
    truncatedNote: "本次审计共找到 {total} 组，此处仅列出前 {shown} 组。",
    forkDefault:
      "「{retire}」是「{keep}」的 Fork 副本，建议保留「{keep}」，可取消星标「{retire}」。",
    forkReversed:
      "母项目「{retire}」已封存，而 Fork「{keep}」仍活跃且更新更近，建议保留「{keep}」，可取消星标「{retire}」。",
    archived:
      "「{retire}」已封存，而同名的「{keep}」（{signal}）仍在维护中，建议保留「{keep}」，可取消星标「{retire}」。",
    homepage:
      "「{retire}」与「{keep}」指向同一个项目官网（{signal}），建议保留较好的「{keep}」，可取消星标「{retire}」。",
  },
  en: {
    title: "Starred library: fork, duplicate and archived-replacement audit",
    summary:
      "Scanned {scanned} starred repositories and found {findings} duplicate or same-origin pairs. {retirable} repositories can safely lose their star.",
    countsTitle: "Breakdown by rule",
    findingsTitle: "Clean-up suggestions",
    scannedLabel: "Repositories scanned",
    findingsLabel: "Duplicate pairs",
    retirableLabel: "Repositories to unstar",
    countLabel: "Count",
    keepLabel: "Keep",
    retireLabel: "Unstar",
    kindLabel: "Rule",
    signalLabel: "Shared signal",
    reasonLabel: "Reason",
    kindNames: {
      fork_and_parent: "Fork and parent",
      archived_replacement: "Archived replacement",
      shared_homepage: "Shared homepage",
    },
    emptyText: "No duplicate or same-origin starred repository was found. The library is in good shape.",
    truncatedNote: "The audit found {total} pairs in total; only the first {shown} are listed here.",
    forkDefault:
      "\"{retire}\" is a fork of \"{keep}\". Keep \"{keep}\" and consider removing the star from \"{retire}\".",
    forkReversed:
      "The parent \"{retire}\" is archived while the fork \"{keep}\" is still active and more recent. Keep \"{keep}\" and consider removing the star from \"{retire}\".",
    archived:
      "\"{retire}\" is archived while the same-named \"{keep}\" ({signal}) is still maintained. Keep \"{keep}\" and consider removing the star from \"{retire}\".",
    homepage:
      "\"{retire}\" and \"{keep}\" point at the same project site ({signal}). Keep the better \"{keep}\" and consider removing the star from \"{retire}\".",
  },
  ja: {
    title: "スター一覧：フォーク・重複・アーカイブ後継の監査",
    summary:
      "スターした {scanned} 件を点検し、{findings} 組の重複・同系が見つかりました。{retirable} 件のスターを外せます。",
    countsTitle: "ルール別の内訳",
    findingsTitle: "整理の提案",
    scannedLabel: "点検したプロジェクト数",
    findingsLabel: "重複した組の数",
    retirableLabel: "スター解除の候補数",
    countLabel: "件数",
    keepLabel: "残す",
    retireLabel: "スターを外す",
    kindLabel: "種類",
    signalLabel: "共通の手がかり",
    reasonLabel: "理由",
    kindNames: {
      fork_and_parent: "フォークと親リポジトリ",
      archived_replacement: "アーカイブ済み後継",
      shared_homepage: "同じ公式サイト",
    },
    emptyText: "重複・同系のスターは見つかりませんでした。ライブラリは良い状態です。",
    truncatedNote: "監査全体では合計 {total} 組が見つかり、ここでは先頭 {shown} 組のみ記載しています。",
    forkDefault:
      "「{retire}」は「{keep}」のフォークです。「{keep}」を保持し、「{retire}」のスター解除を検討してください。",
    forkReversed:
      "親「{retire}」はアーカイブ済みですが、フォーク「{keep}」はまだ活発で更新も新しいままです。「{keep}」を保持し、「{retire}」のスター解除を検討してください。",
    archived:
      "「{retire}」はアーカイブ済みで、同名の「{keep}」（{signal}）が引き続きメンテナンスされています。「{keep}」を保持し、「{retire}」のスター解除を検討してください。",
    homepage:
      "「{retire}」と「{keep}」は同じ公式サイト（{signal}）を指しています。よりよい「{keep}」を保持し、「{retire}」のスター解除を検討してください。",
  },
  ko: {
    title: "스타 목록: 포크·중복·아카이브 후속작 감사",
    summary:
      "스타한 프로젝트 {scanned}개를 점검해 중복·동일 계열 {findings}건을 찾았습니다. {retirable}개는 스타를 해제해도 됩니다.",
    countsTitle: "규칙별 집계",
    findingsTitle: "정리 제안",
    scannedLabel: "점검한 프로젝트 수",
    findingsLabel: "중복 조합 수",
    retirableLabel: "스타 해제 후보 수",
    countLabel: "개수",
    keepLabel: "유지",
    retireLabel: "스타 해제",
    kindLabel: "유형",
    signalLabel: "공통 단서",
    reasonLabel: "이유",
    kindNames: {
      fork_and_parent: "포크와 원본",
      archived_replacement: "아카이브된 후속작",
      shared_homepage: "동일 홈페이지",
    },
    emptyText: "중복되거나 동일 계열인 스타를 찾지 못했습니다. 라이브러리 상태가 좋습니다.",
    truncatedNote: "감사 전체에서 총 {total}건을 찾았으며 여기에는 앞의 {shown}건만 표시합니다.",
    forkDefault:
      "「{retire}」은(는) 「{keep}」의 포크입니다. 「{keep}」를 유지하고 「{retire}」의 스타를 해제하세요.",
    forkReversed:
      "원본 「{retire}」은(는) 아카이브되었지만 포크 「{keep}」는 아직 활발하고 최근 갱신도 있습니다. 「{keep}」를 유지하고 「{retire}」의 스타를 해제하세요.",
    archived:
      "「{retire}」은(는) 아카이브되었고 같은 이름의 「{keep}」({signal})가 계속 유지되고 있습니다. 「{keep}」를 유지하고 「{retire}」의 스타를 해제하세요.",
    homepage:
      "「{retire}」와 「{keep}」는 같은 공식 홈페이지({signal})를 가리킵니다. 더 나은 「{keep}」를 유지하고 「{retire}」의 스타를 해제하세요.",
  },
};

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Code-unit comparison, so the order never depends on the machine locale. */
function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Case-insensitive comparison of two names. */
function compareName(a: string, b: string): number {
  return compare(a.toLowerCase(), b.toLowerCase()) || compare(a, b);
}

/** Fills {placeholder} slots in a template. */
function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z]+)}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : value;
  });
}

/** The five locales the audit can be written in. */
const SUPPORTED_AUDIT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/**
 * Resolves the locale.
 *
 * Only the five supported codes are accepted, in any letter case and with
 * either dash or underscore. Anything else falls back to English, exactly as
 * the contract promises, so an unknown locale never produces empty text.
 */
export function resolveForkDuplicateAuditLocale(
  locale?: string | null,
): "zh-TW" | "zh-CN" | "en" | "ja" | "ko" {
  if (typeof locale !== "string") return "en";
  const key = locale.trim().toLowerCase().replace(/_/g, "-");
  for (const supported of SUPPORTED_AUDIT_LOCALES) {
    if (supported.toLowerCase() === key) return supported;
  }
  return "en";
}

/** A star count that is safe to compare: never NaN, never infinite, never negative. */
function safeStars(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/** A push timestamp in milliseconds, or null when it cannot be read. */
function safeTimestamp(value: string | null | undefined): number | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return parsed;
}

/** The repository name without its owner. */
function shortNameOf(fullName: string): string {
  const trimmed = typeof fullName === "string" ? fullName.trim() : "";
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/**
 * Normalizes a project website to "host/path".
 *
 * Only http and https are accepted, generic hosts and bare IP addresses are
 * dropped, an empty path is dropped, a trailing slash is removed and the
 * result is lowercased so two spellings of the same site match.
 */
export function normalizeAuditHomepage(homepage?: string | null): string | null {
  if (typeof homepage !== "string") return null;
  const trimmed = homepage.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = url.hostname.trim().toLowerCase();
  if (!host) return null;
  if (GENERIC_HOSTS.has(host)) return null;
  if (IPV4_RE.test(host) || IPV6_RE.test(host)) return null;

  // The URL parser already split the query and the fragment off the path.
  const path = url.pathname.replace(/\/+$/, "");
  if (!path) return null;

  return (host + path).toLowerCase();
}

/* -------------------------------------------------------------------------- */
/* Normalized repository                                                       */
/* -------------------------------------------------------------------------- */

interface NormalizedRepo {
  /** The name as it was written, for display. */
  fullName: string;
  /** Lowercased name, the identity of the entry. */
  key: string;
  /** Lowercased repository name without the owner. */
  shortName: string;
  stars: number;
  archived: boolean;
  isFork: boolean;
  /** Lowercased parent name, when the repository is a fork. */
  parentKey: string | null;
  /** Normalized project website, when there is a usable one. */
  homepageKey: string | null;
  /** Lowercased language, when known. */
  language: string | null;
  /** Lowercased topics. */
  topics: string[];
  /** Last push in milliseconds, or null. */
  pushedAt: number | null;
}

/** Turns a caller record into the internal shape, dropping anything unusable. */
function normalizeRepo(raw: AuditRepoInput): NormalizedRepo | null {
  if (!raw || typeof raw !== "object") return null;
  const fullName = typeof raw.fullName === "string" ? raw.fullName.trim() : "";
  if (!fullName || !fullName.includes("/")) return null;

  const topics: string[] = [];
  if (Array.isArray(raw.topics)) {
    for (const topic of raw.topics) {
      if (typeof topic !== "string") continue;
      const value = topic.trim().toLowerCase();
      if (value && !topics.includes(value)) topics.push(value);
    }
  }

  const language =
    typeof raw.language === "string" && raw.language.trim()
      ? raw.language.trim().toLowerCase()
      : null;

  const parentRaw =
    typeof raw.parentFullName === "string" ? raw.parentFullName.trim() : "";
  const parentKey = parentRaw && parentRaw.includes("/") ? parentRaw.toLowerCase() : null;

  return {
    fullName,
    key: fullName.toLowerCase(),
    shortName: shortNameOf(fullName).toLowerCase(),
    stars: safeStars(raw.stars),
    archived: raw.archived === true,
    isFork: raw.isFork === true,
    parentKey,
    homepageKey: normalizeAuditHomepage(raw.homepage),
    language,
    topics,
    pushedAt: safeTimestamp(raw.pushedAt),
  };
}

/**
 * The rule for keeping the better of two repositories that point at the same
 * site: not archived first, then more stars, then the lower name.
 */
function compareByQuality(a: NormalizedRepo, b: NormalizedRepo): number {
  if (a.archived !== b.archived) return a.archived ? 1 : -1;
  if (a.stars !== b.stars) return b.stars - a.stars;
  return compareName(a.fullName, b.fullName);
}

/**
 * A fork of an archived parent is the living continuation, but only when it
 * actually looks alive: it carries stars of its own, or it was pushed after
 * the parent stopped. The comparison is relative, so no clock is read.
 */
function isLivelyFork(fork: NormalizedRepo, parent: NormalizedRepo): boolean {
  if (fork.archived) return false;
  if (fork.stars > 0) return true;
  if (fork.pushedAt === null) return false;
  const parentTime = parent.pushedAt === null ? Number.NEGATIVE_INFINITY : parent.pushedAt;
  return fork.pushedAt > parentTime;
}

/**
 * True when two repositories look like the same project: they share a
 * language, or they share at least one topic.
 */
function sharesProjectSignal(a: NormalizedRepo, b: NormalizedRepo): boolean {
  if (a.language && b.language && a.language === b.language) return true;
  if (a.topics.length === 0 || b.topics.length === 0) return false;
  for (const topic of a.topics) {
    if (b.topics.includes(topic)) return true;
  }
  return false;
}

/**
 * The active project that best carries the same identity as a sealed one.
 *
 * The bucket is indexed by language and by topic, so the lookup is a hash
 * access rather than a scan over every same-named project.
 */
function bestActiveMatch(
  sealed: NormalizedRepo,
  bestByLanguage: Map<string, NormalizedRepo>,
  bestByTopic: Map<string, NormalizedRepo>,
): NormalizedRepo | null {
  const candidates = new Map<string, NormalizedRepo>();
  if (sealed.language) {
    const match = bestByLanguage.get(sealed.language);
    if (match) candidates.set(match.key, match);
  }
  for (const topic of sealed.topics) {
    const match = bestByTopic.get(topic);
    if (match) candidates.set(match.key, match);
  }
  let best: NormalizedRepo | null = null;
  for (const candidate of candidates.values()) {
    // The index already guarantees a shared language or topic; the explicit
    // check keeps that guarantee local and readable.
    if (!sharesProjectSignal(sealed, candidate)) continue;
    if (!best || compareByQuality(candidate, best) < 0) best = candidate;
  }
  return best;
}

/** The key of a pair, independent of the order the pair was found in. */
function pairKey(a: string, b: string): string {
  return compare(a, b) <= 0 ? a + "\u0000" + b : b + "\u0000" + a;
}

/* -------------------------------------------------------------------------- */
/* The audit                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Audits a starred library for forks, duplicate project sites and archived
 * originals that a fork has taken over.
 *
 * The result is deterministic: the same input always yields the same findings
 * in the same order, whatever the order of the input array was.
 */
export function auditForkAndDuplicateStars(
  repos: readonly AuditRepoInput[],
  options?: ForkDuplicateAuditOptions,
): ForkDuplicateAuditReport {
  const locale = resolveForkDuplicateAuditLocale(options?.locale);
  const texts = TEXTS[locale];

  const maxFindings = sanitizeMaxFindings(options?.maxFindings);

  /* Index the library once. Every later pass reads these maps, never the array. */
  const byKey = new Map<string, NormalizedRepo>();
  const order: NormalizedRepo[] = [];
  const list = Array.isArray(repos) ? repos : [];
  for (const raw of list) {
    const repo = normalizeRepo(raw);
    if (!repo) continue;
    if (byKey.has(repo.key)) continue;
    byKey.set(repo.key, repo);
    order.push(repo);
  }

  const drafts: FindingDraft[] = [];
  /** Pairs already reported, so one pair is never reported twice. */
  const reportedPairs = new Set<string>();

  /* Rule 1: a fork whose parent is also starred. */
  for (const fork of order) {
    if (!fork.isFork || !fork.parentKey) continue;
    if (fork.parentKey === fork.key) continue;
    const parent = byKey.get(fork.parentKey);
    if (!parent) continue;

    const key = pairKey(fork.key, parent.key);
    if (reportedPairs.has(key)) continue;
    reportedPairs.add(key);

    const reversed = parent.archived && isLivelyFork(fork, parent);
    const keep = reversed ? fork : parent;
    const retire = reversed ? parent : fork;

    drafts.push(
      draftFinding(
        "fork_and_parent",
        keep,
        retire,
        parent.fullName,
        reversed ? texts.forkReversed : texts.forkDefault,
      ),
    );
  }

  /* Rule 2: an archived original and the same-named project that took over. */
  const byRepoName = new Map<string, NormalizedRepo[]>();
  for (const repo of order) {
    if (repo.shortName.length < MIN_REPO_NAME_LENGTH) continue;
    if (GENERIC_REPO_NAMES.has(repo.shortName)) continue;
    const bucket = byRepoName.get(repo.shortName);
    if (bucket) bucket.push(repo);
    else byRepoName.set(repo.shortName, [repo]);
  }

  for (const [repoName, bucket] of byRepoName) {
    const active = bucket.filter((repo) => !repo.archived);
    const archived = bucket.filter((repo) => repo.archived);
    if (active.length === 0 || archived.length === 0) continue;

    /*
     * The active projects are indexed by language and by topic, each entry
     * holding the best project of that group. A sealed original then finds
     * its replacement with a handful of lookups instead of a scan over the
     * whole bucket, so a bucket with thousands of same-named projects stays
     * linear.
     */
    const bestByLanguage = new Map<string, NormalizedRepo>();
    const bestByTopic = new Map<string, NormalizedRepo>();
    for (const repo of active) {
      if (repo.language) {
        const current = bestByLanguage.get(repo.language);
        if (!current || compareByQuality(repo, current) < 0) {
          bestByLanguage.set(repo.language, repo);
        }
      }
      for (const topic of repo.topics) {
        const current = bestByTopic.get(topic);
        if (!current || compareByQuality(repo, current) < 0) {
          bestByTopic.set(topic, repo);
        }
      }
    }

    for (const sealed of archived) {
      const best = bestActiveMatch(sealed, bestByLanguage, bestByTopic);
      if (!best) continue;

      const key = pairKey(best.key, sealed.key);
      if (reportedPairs.has(key)) continue;
      reportedPairs.add(key);

      drafts.push(
        draftFinding(
          "archived_replacement",
          best,
          sealed,
          repoName,
          texts.archived,
        ),
      );
    }
  }

  /* Rule 3: two repositories that point at the very same project website. */
  const byHomepage = new Map<string, NormalizedRepo[]>();
  for (const repo of order) {
    if (!repo.homepageKey) continue;
    const bucket = byHomepage.get(repo.homepageKey);
    if (bucket) bucket.push(repo);
    else byHomepage.set(repo.homepageKey, [repo]);
  }

  for (const [homepage, bucket] of byHomepage) {
    if (bucket.length < 2) continue;
    const ranked = bucket.slice().sort(compareByQuality);
    const keeper = ranked[0];
    for (const other of ranked.slice(1)) {
      const key = pairKey(keeper.key, other.key);
      if (reportedPairs.has(key)) continue;
      reportedPairs.add(key);
      drafts.push(
        draftFinding("shared_homepage", keeper, other, homepage, texts.homepage),
      );
    }
  }

  const wanted = options?.excludeIds
    ? drafts.filter(({ id }) => !options.excludeIds?.has(id))
    : drafts;
  wanted.sort(compareFindings);

  const totalFound = wanted.length;
  const limited = wanted.slice(0, maxFindings).map(writeFinding);

  /*
   * The counters describe the findings the report actually carries, so the
   * report is self-consistent: the kinds add up to the length of the list,
   * and the retirable count is the number of distinct repositories that the
   * listed suggestions would remove. The summary discloses the size of the
   * whole audit when the list had to be cut short.
   */
  const countsByKind: Record<DuplicateAuditKind, number> = {
    fork_and_parent: 0,
    shared_homepage: 0,
    archived_replacement: 0,
  };
  const retirable = new Set<string>();
  for (const finding of limited) {
    countsByKind[finding.kind] += 1;
    retirable.add(finding.retireFullName.toLowerCase());
  }

  let summaryText = fillTemplate(texts.summary, {
    scanned: String(order.length),
    findings: String(limited.length),
    retirable: String(retirable.size),
  });
  if (totalFound > limited.length) {
    summaryText +=
      " " +
      fillTemplate(texts.truncatedNote, {
        total: String(totalFound),
        shown: String(limited.length),
      });
  }

  return {
    locale,
    totalReposScanned: order.length,
    findings: limited,
    countsByKind,
    retirableCount: retirable.size,
    summaryText,
  };
}

/** The finding order: by rule, then by the name that stays, then by the name that goes. */
function compareFindings(a: FindingDraft, b: FindingDraft): number {
  const kindA = KIND_ORDER.indexOf(a.kind);
  const kindB = KIND_ORDER.indexOf(b.kind);
  if (kindA !== kindB) return kindA - kindB;
  const keep = compareName(a.keepFullName, b.keepFullName);
  if (keep !== 0) return keep;
  const retire = compareName(a.retireFullName, b.retireFullName);
  if (retire !== 0) return retire;
  return compare(a.id, b.id);
}

/** A finding before its text is written, which only happens to those that are listed. */
interface FindingDraft
  extends Pick<DuplicateAuditFinding, "id" | "kind" | "keepFullName" | "retireFullName"> {
  sharedSignal: string;
  template: string;
}

function draftFinding(
  kind: DuplicateAuditKind,
  keep: NormalizedRepo,
  retire: NormalizedRepo,
  sharedSignal: string,
  template: string,
): FindingDraft {
  return {
    id: kind + ":" + keep.key + ":" + retire.key,
    kind,
    keepFullName: keep.fullName,
    retireFullName: retire.fullName,
    sharedSignal,
    template,
  };
}

/** Completes one finding with its localized sentence. */
function writeFinding({ template, ...draft }: FindingDraft): DuplicateAuditFinding {
  /*
   * The shared signal is masked here, so a credential that ended up in a
   * homepage path never reaches the report. The two structured names stay
   * untouched: they are the identity of the pair, and the Markdown export
   * masks them again before it writes them out.
   */
  const signal = redactForPublic(draft.sharedSignal);
  const reasonText = fillTemplate(template, {
    keep: draft.keepFullName,
    retire: draft.retireFullName,
    signal,
  });
  return { ...draft, sharedSignal: signal, reasonText };
}

/** A finding budget that is always a usable number. */
function sanitizeMaxFindings(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return FORK_DUPLICATE_AUDIT_MAX_FINDINGS;
  }
  return Math.floor(value);
}

/* -------------------------------------------------------------------------- */
/* Markdown                                                                    */
/* -------------------------------------------------------------------------- */

/** Control characters that no renderer understands, plus zero-width marks. */
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** Hidden marks that can reorder a line without being visible. */
const HIDDEN_CHARS_RE = /[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Makes a value safe inside a Markdown document or table cell. */
function escapeMarkdown(value: string): string {
  if (typeof value !== "string") return "";
  let text = value.replace(CONTROL_CHARS_RE, "").replace(HIDDEN_CHARS_RE, "");
  text = text.replace(/\r\n|\r|\n/g, " ");
  text = text.replace(/<\s*\/?\s*script\b[^>]*>/gi, "");
  text = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  text = text.replace(/\\/g, "\\\\");
  text = text.replace(/\|/g, "\\|");
  return text.trim();
}

/** A repository name that may be turned into a link. */
const LINKABLE_NAME_RE = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

/**
 * Renders one repository as the standard public link, or as plain text.
 *
 * Only a name that is shaped like a repository path and that does not look
 * like a credential becomes a link, so a secret that happened to be stored in
 * a name is masked instead of being published.
 */
function renderRepository(fullName: string): string {
  const raw = typeof fullName === "string" ? fullName.trim() : "";
  const masked = redactForPublic(raw);
  if (masked !== raw || !LINKABLE_NAME_RE.test(raw)) return escapeMarkdown(masked);
  return (
    "[" +
    escapeMarkdown(raw) +
    "](https://github.com/" +
    raw +
    ")"
  );
}

/**
 * Renders the audit as a Markdown clean-up list.
 *
 * The document contains the standard public repository links, the localized
 * reason for every verdict and no private text: the personal note of a
 * repository is not part of the report in the first place.
 */
export function formatForkDuplicateAuditMarkdown(
  report: ForkDuplicateAuditReport,
): string {
  const safeReport = report ?? ({} as ForkDuplicateAuditReport);
  const locale = resolveForkDuplicateAuditLocale(safeReport.locale);
  const texts = TEXTS[locale];
  const findings = Array.isArray(safeReport.findings) ? safeReport.findings : [];
  const counts = safeReport.countsByKind ?? EMPTY_COUNTS;
  const scanned = Number.isFinite(safeReport.totalReposScanned)
    ? Math.max(0, Math.floor(safeReport.totalReposScanned))
    : 0;
  const retirable = Number.isFinite(safeReport.retirableCount)
    ? Math.max(0, Math.floor(safeReport.retirableCount))
    : 0;
  const totalPairs =
    KIND_ORDER.reduce((sum, kind) => {
      const value = counts[kind];
      return sum + (Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
    }, 0);

  const lines: string[] = [];
  lines.push("# " + escapeMarkdown(texts.title));
  lines.push("");
  lines.push(escapeMarkdown(redactForPublic(safeReport.summaryText ?? "")));
  lines.push("");
  lines.push("- **" + escapeMarkdown(texts.scannedLabel) + "**: " + String(scanned));
  lines.push("- **" + escapeMarkdown(texts.findingsLabel) + "**: " + String(totalPairs));
  lines.push("- **" + escapeMarkdown(texts.retirableLabel) + "**: " + String(retirable));
  lines.push("");

  lines.push("## " + escapeMarkdown(texts.countsTitle));
  lines.push("");
  lines.push("| " + escapeMarkdown(texts.kindLabel) + " | " + escapeMarkdown(texts.countLabel) + " |");
  lines.push("| --- | --- |");
  for (const kind of KIND_ORDER) {
    const value = Number.isFinite(counts[kind]) ? Math.max(0, Math.floor(counts[kind])) : 0;
    lines.push("| " + escapeMarkdown(texts.kindNames[kind]) + " | " + String(value) + " |");
  }
  lines.push("");

  lines.push("## " + escapeMarkdown(texts.findingsTitle));
  lines.push("");
  if (findings.length === 0) {
    lines.push("_" + escapeMarkdown(texts.emptyText) + "_");
    lines.push("");
    return lines.join("\n");
  }

  lines.push(
    "| " +
      escapeMarkdown(texts.keepLabel) +
      " | " +
      escapeMarkdown(texts.retireLabel) +
      " | " +
      escapeMarkdown(texts.kindLabel) +
      " | " +
      escapeMarkdown(texts.signalLabel) +
      " | " +
      escapeMarkdown(texts.reasonLabel) +
      " |",
  );
  lines.push("| --- | --- | --- | --- | --- |");
  for (const finding of findings) {
    lines.push(
      "| " +
        renderRepository(finding.keepFullName ?? "") +
        " | " +
        renderRepository(finding.retireFullName ?? "") +
        " | " +
        escapeMarkdown(texts.kindNames[finding.kind] ?? String(finding.kind)) +
        " | " +
        escapeMarkdown(redactForPublic(finding.sharedSignal ?? "")) +
        " | " +
        escapeMarkdown(redactForPublic(finding.reasonText ?? "")) +
        " |",
    );
  }
  lines.push("");
  return lines.join("\n");
}
