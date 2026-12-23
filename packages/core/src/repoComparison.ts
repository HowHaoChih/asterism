import type { Decision, Repo, StarEvent, Tastemaker } from "./types.ts";

/**
 * Deterministic side-by-side comparison matrix for sibling open-source projects.
 *
 * The engine answers one question: "among these same-kind projects, which one
 * wins on which axis, and why?" It never calls a model and never emits
 * localized text: every judgement is a structured label plus the raw values it
 * was derived from, so the presentation layer can localize per locale.
 */

/** How a license constrains reuse, from most to least permissive. */
export type LicenseCategory =
  | "permissive"
  | "weak_copyleft"
  | "copyleft"
  | "source_available"
  | "unknown";

/** How recently a repository was worked on. */
export type FreshnessTier = "active" | "maintained" | "slowing" | "stale" | "archived";

/** Objective caution markers attached to a repository. */
export type RiskFlag =
  | "archived"
  | "stale"
  | "no_license"
  | "copyleft_license"
  | "very_new";

/** Structured highlight labels; the UI localizes them. */
export type Differentiator =
  | "highest_stars"
  | "most_recent_push"
  | "top_tastemaker_pick"
  | "permissive_license";

export interface RepoComparisonOptions {
  /** Star events used to detect which tastemakers endorsed a repository. */
  events?: readonly StarEvent[];
  /** Tastemakers the user follows; their weight drives endorsement strength. */
  tastemakers?: readonly Tastemaker[];
  /** User decisions; repositories the user skipped are left out. */
  decisions?: Record<string, Decision>;
  /** Evaluation time in epoch milliseconds; defaults to `Date.now()`. */
  now?: number;
  /** Maximum number of repositories compared; defaults to 6. */
  maxRepos?: number;
  /** Pre-computed stars-per-day keyed by repository full name. */
  starsVelocityMap?: Record<string, number>;
}

export interface RepoComparisonRow {
  fullName: string;
  stars: number;
  /** Stars gained per day; measured externally or estimated from age. */
  starsVelocityPerDay: number;
  /** Days since the last push; `-1` when the timestamp is unknown. */
  daysSinceLastPush: number;
  freshnessTier: FreshnessTier;
  /** SPDX license id when known. */
  license?: string;
  licenseCategory: LicenseCategory;
  language: string;
  topics: string[];
  /** Topics also present on at least one other repository of the group. */
  sharedTopics: string[];
  /** Topics only this repository carries inside the group. */
  uniqueTopics: string[];
  /** Logins of followed tastemakers who starred this repository. */
  endorsedBy: string[];
  /** Sum of the endorsing tastemakers' weights. */
  endorsementWeight: number;
  riskFlags: RiskFlag[];
  differentiators: Differentiator[];
}

export interface RepoComparisonWinners {
  /** Most recently pushed repository that is not archived. */
  mostActive: string | null;
  /** Repository with the most stars. */
  mostStarred: string | null;
  /** Repository with the highest weighted tastemaker endorsement. */
  mostEndorsed: string | null;
  /** Most permissive licensed repository that is still active. */
  mostPermissiveActive: string | null;
}

export interface RepoComparisonMatrix {
  rows: RepoComparisonRow[];
  winners: RepoComparisonWinners;
  /** Topics present on every compared repository. */
  commonTopics: string[];
  /** Languages present on every compared repository. */
  commonLanguages: string[];
}

const MS_PER_DAY = 86_400_000;
const DEFAULT_MAX_REPOS = 6;

/** Freshness boundaries in days since the last push. */
const ACTIVE_MAX_DAYS = 30;
const MAINTAINED_MAX_DAYS = 180;
const SLOWING_MAX_DAYS = 540;

/** A repository younger than this is flagged as possibly unproven. */
const VERY_NEW_MAX_DAYS = 30;

/** Days reported when a timestamp cannot be parsed. */
const UNKNOWN_DAYS = -1;

const PERMISSIVE_LICENSES = new Set([
  "mit",
  "mit-0",
  "apache-2.0",
  "apache-1.1",
  "apache-1.0",
  "bsd-2-clause",
  "bsd-3-clause",
  "bsd-3-clause-clear",
  "bsd-4-clause",
  "isc",
  "unlicense",
  "0bsd",
  "wtfpl",
  "cc0-1.0",
  "zlib",
  "zlib-acknowledgement",
  "python-2.0",
  "blueoak-1.0.0",
  "artistic-2.0",
  // SPDX "BSL-1.0" is the Boost license; the Business Source License is "BUSL-1.1".
  "bsl-1.0",
  "fair",
]);

const WEAK_COPYLEFT_LICENSES = new Set([
  "mpl-2.0",
  "mpl-1.1",
  "mpl-1.0",
  "lgpl-2.1",
  "lgpl-3.0",
  "lgpl-2.0",
  "lgpl-2.0-or-later",
  "lgpl-3.0-or-later",
  "epl-2.0",
  "epl-1.0",
  "cddl-1.0",
  "cddl-1.1",
  "ms-rl",
]);

const COPYLEFT_LICENSES = new Set([
  "gpl-2.0",
  "gpl-3.0",
  "agpl-3.0",
  "agpl-1.0",
  "osl-3.0",
  "gpl-2.0-only",
  "gpl-3.0-only",
  "gpl-2.0-or-later",
  "gpl-3.0-or-later",
  "agpl-3.0-only",
  "agpl-3.0-or-later",
]);

const SOURCE_AVAILABLE_LICENSES = new Set([
  "sspl-1.0",
  "elastic-license-2.0",
  "elastic-2.0",
  "cc-by-nc-4.0",
  "cc-by-nc-sa-4.0",
  "proprietary",
  "busl-1.1",
]);

function normalizeLicenseId(license: string): string {
  return license.trim().toLowerCase();
}

/**
 * Classifies an SPDX license id into a reuse category.
 *
 * Unknown or absent licenses map to `"unknown"` instead of guessing, so the
 * comparison never overstates how freely a project may be reused.
 */
export function classifyLicense(license?: string | null): LicenseCategory {
  if (typeof license !== "string") return "unknown";
  const id = normalizeLicenseId(license);
  if (!id) return "unknown";
  if (PERMISSIVE_LICENSES.has(id)) return "permissive";
  if (WEAK_COPYLEFT_LICENSES.has(id)) return "weak_copyleft";
  if (COPYLEFT_LICENSES.has(id)) return "copyleft";
  if (SOURCE_AVAILABLE_LICENSES.has(id)) return "source_available";
  if (id.startsWith("agpl-") || id.startsWith("gpl-")) return "copyleft";
  if (id.startsWith("mpl-") || id.startsWith("lgpl-") || id.startsWith("epl-")) {
    return "weak_copyleft";
  }
  if (id.startsWith("sspl-") || id.startsWith("busl-")) {
    return "source_available";
  }
  return "unknown";
}

function parseMs(value: string | undefined | null): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Untrusted counts and weights: never NaN, negative, or large enough to overflow a sum. */
function count(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, 0), Number.MAX_SAFE_INTEGER);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function daysBetween(nowMs: number, thenMs: number | null): number {
  if (thenMs === null) return UNKNOWN_DAYS;
  const days = Math.floor((nowMs - thenMs) / MS_PER_DAY);
  return days < 0 ? 0 : days;
}

function freshnessTier(repo: Repo, daysSinceLastPush: number): FreshnessTier {
  if (repo.archived) return "archived";
  if (daysSinceLastPush === UNKNOWN_DAYS) return "stale";
  if (daysSinceLastPush <= ACTIVE_MAX_DAYS) return "active";
  if (daysSinceLastPush <= MAINTAINED_MAX_DAYS) return "maintained";
  if (daysSinceLastPush <= SLOWING_MAX_DAYS) return "slowing";
  return "stale";
}

function repoKey(fullName: unknown): string {
  return text(fullName).toLowerCase();
}

function buildTopicCounts(repos: readonly Repo[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    for (const topic of normalizedTopics(repo)) {
      const key = topic.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function normalizedTopics(repo: Repo): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const topic of Array.isArray(repo.topics) ? repo.topics : []) {
    const trimmed = text(topic);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function buildEndorsementIndex(
  events: readonly StarEvent[] | undefined,
  tastemakers: readonly Tastemaker[] | undefined,
): Map<string, Map<string, number>> {
  const weightByLogin = new Map<string, number>();
  for (const t of tastemakers ?? []) {
    const key = repoKey(t?.login);
    if (key) weightByLogin.set(key, count(t.weight, 1));
  }
  const index = new Map<string, Map<string, number>>();
  for (const ev of events ?? []) {
    const loginKey = repoKey(ev?.login);
    if (!weightByLogin.has(loginKey)) continue;
    const repoKeyValue = repoKey(ev.repo);
    let byLogin = index.get(repoKeyValue);
    if (!byLogin) {
      byLogin = new Map<string, number>();
      index.set(repoKeyValue, byLogin);
    }
    if (!byLogin.has(loginKey)) {
      byLogin.set(loginKey, weightByLogin.get(loginKey) ?? 1);
    }
  }
  return index;
}

function buildDecisionIndex(
  decisions: Record<string, Decision> | undefined,
): Map<string, Decision> {
  const index = new Map<string, Decision>();
  for (const [key, decision] of Object.entries(decisions ?? {})) {
    index.set(repoKey(key), decision);
    if (decision?.repo) index.set(repoKey(decision.repo), decision);
  }
  return index;
}

function isSkipped(repo: Repo, decisions: Map<string, Decision>): boolean {
  const decision = decisions.get(repoKey(repo.fullName));
  return decision?.decision === "skip";
}

function estimateVelocity(
  repo: Repo,
  nowMs: number,
  velocityMap: Record<string, number> | undefined,
): number {
  if (velocityMap) {
    if (Object.prototype.hasOwnProperty.call(velocityMap, repo.fullName)) {
      const measured = velocityMap[repo.fullName];
      if (Number.isFinite(measured)) return measured;
    }
    const key = repoKey(repo.fullName);
    for (const [name, value] of Object.entries(velocityMap)) {
      if (repoKey(name) === key && Number.isFinite(value)) return value;
    }
  }
  const createdMs = parseMs(repo.createdAt);
  if (createdMs === null) return 0;
  const ageDays = (nowMs - createdMs) / MS_PER_DAY;
  if (!Number.isFinite(ageDays) || ageDays <= 0) return 0;
  return Math.round((count(repo.stars) / ageDays) * 100) / 100;
}

/** The highest score; ties go to the first name, so the input order never decides. */
function pickWinner(
  rows: readonly RepoComparisonRow[],
  score: (row: RepoComparisonRow) => number,
): string | null {
  let best: RepoComparisonRow | null = null;
  for (const row of rows) {
    const lead = best ? score(row) - score(best) : 1;
    if (!best || lead > 0 || (!(lead < 0) && repoKey(row.fullName) < repoKey(best.fullName))) {
      best = row;
    }
  }
  return best?.fullName ?? null;
}

function compareRepos(
  repos: readonly Repo[],
  opts: RepoComparisonOptions = {},
): RepoComparisonMatrix {
  const nowMs = typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now();
  const maxRepos =
    typeof opts.maxRepos === "number" && Number.isFinite(opts.maxRepos) && opts.maxRepos >= 1
      ? Math.floor(opts.maxRepos)
      : DEFAULT_MAX_REPOS;

  const decisions = buildDecisionIndex(opts.decisions);
  const seen = new Set<string>();
  const selected = repos
    .filter((repo) => {
      const key = repoKey(repo?.fullName);
      // A repeated repository would tie with itself and "share" its own topics.
      if (!key || seen.has(key) || isSkipped(repo, decisions)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, maxRepos);

  if (selected.length === 0) {
    return {
      rows: [],
      winners: {
        mostActive: null,
        mostStarred: null,
        mostEndorsed: null,
        mostPermissiveActive: null,
      },
      commonTopics: [],
      commonLanguages: [],
    };
  }

  const endorsements = buildEndorsementIndex(opts.events, opts.tastemakers);
  const topicCounts = buildTopicCounts(selected);
  const totalRepos = selected.length;

  const commonTopics: string[] = [];
  for (const [topic, count] of topicCounts) {
    if (count === totalRepos) commonTopics.push(topic);
  }
  commonTopics.sort();

  const commonLanguages: string[] = [];
  {
    const languages = selected.map((repo) => text(repo.language).toLowerCase());
    const first = languages[0] ?? "";
    if (first && languages.every((lang) => lang === first)) commonLanguages.push(first);
  }

  /** Exact last push per row, never later than now; -Infinity when unknown. */
  const lastPush = new Map<RepoComparisonRow, number>();
  const rows: RepoComparisonRow[] = selected.map((repo) => {
    const pushedMs = parseMs(repo.pushedAt) ?? parseMs(repo.createdAt);
    const daysSinceLastPush = daysBetween(nowMs, pushedMs);
    const tier = freshnessTier(repo, daysSinceLastPush);
    const license = typeof repo.license === "string" && repo.license.trim() ? repo.license.trim() : undefined;
    const licenseCategory = classifyLicense(repo.license ?? null);

    const topics = normalizedTopics(repo);
    const sharedTopics: string[] = [];
    const uniqueTopics: string[] = [];
    for (const topic of topics) {
      const count = topicCounts.get(topic.toLowerCase()) ?? 0;
      if (count >= 2) sharedTopics.push(topic);
      else uniqueTopics.push(topic);
    }

    const endorsed = endorsements.get(repoKey(repo.fullName));
    const endorsedBy = endorsed ? [...endorsed.keys()] : [];
    endorsedBy.sort();
    let endorsementWeight = 0;
    for (const login of endorsedBy) endorsementWeight += endorsed?.get(login) ?? 0;
    endorsementWeight = Math.round(endorsementWeight * 1000) / 1000;

    const createdMs = parseMs(repo.createdAt);
    const ageDays = createdMs === null ? null : Math.floor((nowMs - createdMs) / MS_PER_DAY);

    const riskFlags: RiskFlag[] = [];
    if (repo.archived) riskFlags.push("archived");
    if (!repo.archived && tier === "stale") riskFlags.push("stale");
    if (licenseCategory === "unknown" || !license) riskFlags.push("no_license");
    if (licenseCategory === "copyleft") riskFlags.push("copyleft_license");
    if (ageDays !== null && ageDays >= 0 && ageDays <= VERY_NEW_MAX_DAYS) riskFlags.push("very_new");

    const row: RepoComparisonRow = {
      fullName: repo.fullName,
      stars: count(repo.stars),
      starsVelocityPerDay: estimateVelocity(repo, nowMs, opts.starsVelocityMap),
      daysSinceLastPush,
      freshnessTier: tier,
      license,
      licenseCategory,
      language: text(repo.language),
      topics,
      sharedTopics,
      uniqueTopics,
      endorsedBy,
      endorsementWeight,
      riskFlags,
      differentiators: [],
    };
    lastPush.set(row, pushedMs === null ? Number.NEGATIVE_INFINITY : Math.min(pushedMs, nowMs));
    return row;
  });

  // Not Math.max(...values): a very long argument list overflows the stack.
  const maxStars = rows.reduce((max, r) => Math.max(max, r.stars), 0);
  const pushRank = (row: RepoComparisonRow): number =>
    row.daysSinceLastPush === UNKNOWN_DAYS ? Number.POSITIVE_INFINITY : row.daysSinceLastPush;
  const ranked = rows.filter((r) => r.freshnessTier !== "archived" && Number.isFinite(pushRank(r)));
  const minPushDays = ranked.reduce((min, r) => Math.min(min, pushRank(r)), Number.POSITIVE_INFINITY);
  const maxEndorsement = rows.reduce((max, r) => Math.max(max, r.endorsementWeight), 0);

  for (const row of rows) {
    const tags: Differentiator[] = [];
    if (row.stars === maxStars && maxStars > 0) tags.push("highest_stars");
    if (
      row.freshnessTier !== "archived" &&
      pushRank(row) === minPushDays &&
      Number.isFinite(minPushDays)
    ) {
      tags.push("most_recent_push");
    }
    if (row.endorsementWeight === maxEndorsement && maxEndorsement > 0) tags.push("top_tastemaker_pick");
    if (row.licenseCategory === "permissive") tags.push("permissive_license");
    row.differentiators = tags;
  }

  const pushedAt = (row: RepoComparisonRow): number => lastPush.get(row) ?? Number.NEGATIVE_INFINITY;
  // A repository with no stars, no known push or no endorsement does not win that axis.
  const mostActive = pickWinner(ranked, pushedAt);
  const mostStarred = pickWinner(rows.filter((r) => r.stars > 0), (r) => r.stars);
  const mostEndorsed = pickWinner(rows.filter((r) => r.endorsementWeight > 0), (r) => r.endorsementWeight);
  const mostPermissiveActive = pickWinner(
    rows.filter((r) => r.freshnessTier !== "archived" && r.licenseCategory === "permissive"),
    pushedAt,
  );

  return {
    rows,
    winners: { mostActive, mostStarred, mostEndorsed, mostPermissiveActive },
    commonTopics,
    commonLanguages,
  };
}

export { compareRepos };
