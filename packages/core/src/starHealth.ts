import type { Repo } from "./types.ts";

/** How a single starred repository is doing in the user's library. */
export type StarHealthCategory =
  | "healthy"
  | "archived"
  | "deprecated"
  | "dormant"
  | "untagged"
  | "no_license";

export type StarHealthSeverity = "high" | "medium" | "low";

/** One concrete problem found on one repository. */
export interface StarHealthIssue {
  /** owner/name of the repository the issue belongs to. */
  repo: string;
  category: StarHealthCategory;
  severity: StarHealthSeverity;
  /** Machine-readable reason code; the presentation layer localizes it. */
  code: string;
  /** Short developer-facing explanation (never localized). */
  message: string;
}

/** Per-repository health report. */
export interface StarHealthRepoReport {
  /** owner/name of the repository. */
  repo: string;
  /** The single most important category for this repository. */
  category: StarHealthCategory;
  issues: StarHealthIssue[];
  /** Days since the last push; null when the push date is unknown. */
  daysSincePush: number | null;
  archived: boolean;
  deprecated: boolean;
  dormant: boolean;
  deepDormant: boolean;
  untagged: boolean;
  /** Neither tagged nor filed in a user-made collection. */
  unorganized: boolean;
  noLicense: boolean;
  /** owner/name of the successor project, when the description names one. */
  replacementHint?: string;
}

/** Counts per health dimension. */
export interface StarHealthCounts {
  archived: number;
  deprecated: number;
  dormant: number;
  deepDormant: number;
  untagged: number;
  unorganized: number;
  noLicense: number;
  healthyActive: number;
}

/** What the user could do about one repository. */
export interface CleanupCandidate {
  /** owner/name of the repository. */
  repo: string;
  category: StarHealthCategory;
  /** Numeric severity; higher means "handle this first". */
  severity: number;
  action: "review_unstar" | "check_replacement" | "add_tags" | "assign_collection";
  /** Machine-readable reason code. */
  reason: string;
  /** Successor project, when known. */
  replacementHint?: string;
}

export interface StarHealthSummary {
  /** Number of audited repositories. */
  total: number;
  counts: StarHealthCounts;
  /** 0-100 integer; 100 for an empty library. */
  healthScore: number;
  grade: "A" | "B" | "C" | "D";
  reports: StarHealthRepoReport[];
  cleanupCandidates: CleanupCandidate[];
}

/** One entry of the library under audit. */
export interface StarHealthInputItem {
  repo: Repo;
  tags?: readonly string[];
  collectionIds?: readonly string[];
  usageStatus?: string;
  hasNote?: boolean;
  starredAt?: string;
}

export interface StarHealthOptions {
  /** Reference time in epoch milliseconds; defaults to Date.now(). */
  now?: number;
  /** No push for this many days counts as dormant. Default 365. */
  dormantDays?: number;
  /** No push for this many days counts as deeply dormant. Default 730. */
  deepDormantDays?: number;
}

/** A repository counts as "actively healthy" when pushed within this many days. */
export const HEALTHY_ACTIVE_DAYS = 90;

const MS_PER_DAY = 86_400_000;

const DEFAULT_DORMANT_DAYS = 365;
const DEFAULT_DEEP_DORMANT_DAYS = 730;

/* -------------------------------------------------------------------------- */
/* Deprecation detection                                                       */
/* -------------------------------------------------------------------------- */

interface SignalRule {
  code: string;
  pattern: RegExp;
  /** Matches text directly before a hit; when it matches, the hit is negated. */
  negate?: RegExp;
  /** Matches text directly before a hit; when it matches, the repository talks
   *  about another project being old, so the hit is ignored. */
  guard?: RegExp;
}

/** Words that invert a "deprecated" style signal. */
const NEGATION = /(?:^|[^a-z])(?:not|non|never|n't|no\s+longer)\s+$/;
/** Words that mean the repository is the successor, not the deprecated one. */
const SUCCESSOR_GUARD =
  /(?:^|[^a-z])(?:replaces|replacing|supersedes|superseding|alternative\s+to|instead\s+of|fork\s+of)\s+$/;

const SIGNAL_RULES: readonly SignalRule[] = [
  {
    code: "superseded_by",
    pattern:
      /\b(?:superseded|replaced|discontinued|obsolete)\s+by\s+(?<target>[\w.-]+\/[\w.-]+)/gi,
  },
  {
    code: "moved_to",
    pattern: /\b(?:moved|migrated|transferred|renamed)\s+to\s+(?<target>[\w.-]+\/[\w.-]+)/gi,
  },
  {
    code: "archived_keyword",
    pattern: /\barchived\b/gi,
    negate: NEGATION,
  },
  {
    code: "no_longer_maintained",
    pattern: /\bno\s+longer\s+(?:actively\s+|being\s+|currently\s+)?maintained\b/gi,
    negate: /(?:^|[^a-z])(?:not|never)\s+$/,
  },
  {
    code: "unmaintained",
    pattern: /\b(?:unmaintained|un-maintained)\b/gi,
    negate: /(?:^|[^a-z])(?:not|never)\s+$/,
  },
  {
    code: "deprecated",
    pattern: /\b(?:deprecated|deprecation)\b/gi,
    negate: NEGATION,
    guard: SUCCESSOR_GUARD,
  },
  // Chinese
  {
    code: "archived_keyword",
    pattern: /已(?:封存|停止維護|停止维护|停止更新|停止開發|停止开发)/g,
  },
  {
    code: "no_longer_maintained",
    pattern: /不再(?:維護|维护|更新|活躍|活跃|開發|开发)/g,
  },
  {
    code: "deprecated",
    pattern: /已(?:棄用|弃用|廢棄|废弃)/g,
  },
  {
    code: "moved_to",
    pattern: /(?:已|已經|已经)?(?:遷移|迁移|轉移|转移|搬遷|搬家)至?\s*(?<target>[\w.-]+\/[\w.-]+)/g,
  },
  {
    code: "superseded_by",
    pattern: /已被(?:取代|替代|替換|替换)/g,
  },
  // Japanese
  {
    code: "no_longer_maintained",
    pattern: /(?:メンテナンス|保守|開発|デベロップメント)(?:終了|停止|中止)/g,
  },
  {
    code: "deprecated",
    pattern: /非推奨|推奨終了/g,
  },
  // Korean
  {
    code: "no_longer_maintained",
    pattern: /더\s*이상\s*유지되지\s*않|유지되지\s*않습니다/g,
  },
  {
    code: "deprecated",
    pattern: /더\s*이상\s*권장되지\s*않/g,
  },
];

/** Phrases that point at a successor project. */
const TARGET_HINT_PATTERNS: readonly RegExp[] = [
  /\b(?:use|switch\s+to|migrate\s+to|moved\s+to|see|refer\s+to|try)\s+(?<target>[\w.-]+\/[\w.-]+)/gi,
  /(?:改用|請改用|请改用)\s*(?<target>[\w.-]+\/[\w.-]+)/g,
];

/** Extraction of a successor project name from free text. */
/** Trims sentence punctuation that a repository name never ends with. */
function cleanTarget(target: string): string {
  return target.replace(/[.,;:!?)（(、。，"']+$/, "").trim();
}

function extractTarget(text: string): string | undefined {
  for (const pattern of TARGET_HINT_PATTERNS) {
    pattern.lastIndex = 0;
    const match = pattern.exec(text);
    const target = match?.groups?.target;
    if (target) {
      const cleaned = cleanTarget(target);
      if (cleaned) return cleaned;
    }
  }
  return undefined;
}

interface TextSignal {
  code: string;
  replacementHint?: string;
}

/**
 * Wording that must appear before any deprecation rule can possibly match.
 * They are a cheap prefilter: most repositories never run a regex at all.
 */
const TRIGGER_RE =
  /archived|deprecated|deprecation|unmaintained|un-maintained|no longer|superseded|replaced|discontinued|obsolete|moved|migrated|transferred|renamed|已|不再|遷移|迁移|轉移|转移|搬遷|搬家|非推奨|終了|停止|中止|유지되지|권장되지|않습니다/i;

/**
 * Scans free text for deprecation wording.
 *
 * The scan is deterministic and order-sensitive: the first matching rule wins,
 * and rules are ordered from the most explicit wording (a named successor)
 * to the vaguest.
 */
function scanText(text: string): TextSignal | undefined {
  if (!text) return undefined;
  if (!TRIGGER_RE.test(text)) return undefined;
  for (const rule of SIGNAL_RULES) {
    rule.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.pattern.exec(text)) !== null) {
      if (match[0].length === 0) {
        rule.pattern.lastIndex += 1;
        continue;
      }
      const before = text.slice(Math.max(0, match.index - 48), match.index);
      if (rule.negate?.test(before)) continue;
      if (rule.guard?.test(before)) continue;
      const rawTarget = match.groups?.target;
      const target = rawTarget ? cleanTarget(rawTarget) : undefined;
      return {
        code: rule.code,
        replacementHint: target || extractTarget(text),
      };
    }
  }
  return undefined;
}

function descriptionText(repo: Pick<Repo, "description" | "topics">): string {
  const description = typeof repo.description === "string" ? repo.description : "";
  const topics = Array.isArray(repo.topics) ? repo.topics.join(" ") : "";
  return (`${description} ${topics}`).trim();
}

/**
 * Detects deprecation wording on one repository.
 *
 * An archived repository counts as deprecated (it is frozen by definition).
 * Otherwise the description and topics are scanned for deterministic
 * deprecation wording; negations ("not deprecated") and successor wording
 * ("replaces deprecated x") are ignored.
 */
export function detectDeprecationSignal(
  repo: Pick<Repo, "description" | "topics" | "archived">,
): { deprecated: boolean; reason?: string; replacementHint?: string } {
  const text = descriptionText(repo);
  if (repo.archived) {
    const signal = scanText(text);
    return {
      deprecated: true,
      reason: "archived",
      replacementHint: signal?.replacementHint,
    };
  }
  const signal = scanText(text);
  if (!signal) return { deprecated: false };
  return {
    deprecated: true,
    reason: signal.code,
    replacementHint: signal.replacementHint,
  };
}

/* -------------------------------------------------------------------------- */
/* Library audit                                                               */
/* -------------------------------------------------------------------------- */

function daysSince(iso: string | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  return Math.floor((nowMs - parsed) / MS_PER_DAY);
}

function isBlank(value: string | undefined): boolean {
  return !value || value.trim().length === 0;
}

function hasLicense(repo: Repo): boolean {
  const license = repo.license;
  if (typeof license !== "string" || license.trim().length === 0) return false;
  return license.trim().toLowerCase() !== "noassertion";
}

function gradeFor(score: number): "A" | "B" | "C" | "D" {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  return "D";
}

const SEVERITY_BY_CATEGORY: Record<StarHealthCategory, StarHealthSeverity> = {
  archived: "high",
  deprecated: "high",
  dormant: "medium",
  untagged: "low",
  no_license: "low",
  healthy: "low",
};

const CLEANUP_SEVERITY = {
  archived: 100,
  deprecated: 95,
  deep_dormant: 80,
  dormant: 60,
  untagged: 40,
  unorganized: 30,
} as const;

function makeIssue(
  repo: string,
  category: StarHealthCategory,
  code: string,
  message: string,
): StarHealthIssue {
  return { repo, category, severity: SEVERITY_BY_CATEGORY[category], code, message };
}

/**
 * Audits a starred library and reports health, scores and cleanup candidates.
 *
 * Pure and deterministic: no network access, no clock reads beyond the
 * now option, and every ordering is stable.
 */
export function auditStarLibraryHealth(
  items: readonly StarHealthInputItem[],
  opts: StarHealthOptions = {},
): StarHealthSummary {
  const nowMs =
    typeof opts.now === "number" && Number.isFinite(opts.now) ? opts.now : Date.now();
  const dormantDays =
    typeof opts.dormantDays === "number" && Number.isFinite(opts.dormantDays)
      ? opts.dormantDays
      : DEFAULT_DORMANT_DAYS;
  const deepDormantDays =
    typeof opts.deepDormantDays === "number" && Number.isFinite(opts.deepDormantDays)
      ? opts.deepDormantDays
      : DEFAULT_DEEP_DORMANT_DAYS;

  const counts: StarHealthCounts = {
    archived: 0,
    deprecated: 0,
    dormant: 0,
    deepDormant: 0,
    untagged: 0,
    unorganized: 0,
    noLicense: 0,
    healthyActive: 0,
  };

  const reports: StarHealthRepoReport[] = [];
  const candidates: CleanupCandidate[] = [];

  for (const item of items) {
    const repo = item.repo;
    const name = repo.fullName;
    const archived = repo.archived === true;
    const signal = archived
      ? { deprecated: false, reason: undefined, replacementHint: undefined }
      : detectDeprecationSignal(repo);
    const deprecated = signal.deprecated;

    const days = daysSince(repo.pushedAt, nowMs);
    const dormant = days !== null && days >= dormantDays;
    const deepDormant = days !== null && days >= deepDormantDays;

    const tags = item.tags ?? [];
    const untagged = tags.every((tag) => isBlank(tag));
    const collections = item.collectionIds ?? [];
    const unorganized = untagged && collections.every((id) => isBlank(id));
    const noLicense = !hasLicense(repo);

    const issues: StarHealthIssue[] = [];
    if (archived) {
      issues.push(makeIssue(name, "archived", "archived", "Repository is archived by its owner."));
    }
    if (deprecated) {
      issues.push(
        makeIssue(
          name,
          "deprecated",
          signal.reason ?? "deprecated",
          "Repository states it is deprecated or no longer maintained.",
        ),
      );
    }
    if (deepDormant) {
      issues.push(
        makeIssue(
          name,
          "dormant",
          "deep_dormant",
          (`No push for ${days ?? "?"} days (deep dormancy threshold ${deepDormantDays}).`),
        ),
      );
    } else if (dormant) {
      issues.push(
        makeIssue(
          name,
          "dormant",
          "dormant",
          (`No push for ${days ?? "?"} days (dormancy threshold ${dormantDays}).`),
        ),
      );
    }
    if (untagged) {
      issues.push(makeIssue(name, "untagged", "untagged", "Repository has no tags."));
    }
    if (unorganized) {
      issues.push(
        makeIssue(name, "untagged", "unorganized", "Repository has neither tags nor a collection."),
      );
    }
    if (noLicense) {
      issues.push(
        makeIssue(name, "no_license", "no_license", "Repository has no detectable license."),
      );
    }

    const category: StarHealthCategory = archived
      ? "archived"
      : deprecated
        ? "deprecated"
        : dormant
          ? "dormant"
          : untagged
            ? "untagged"
            : noLicense
              ? "no_license"
              : "healthy";

    const healthyActive = !archived && !deprecated && days !== null && days <= HEALTHY_ACTIVE_DAYS;

    if (archived) counts.archived += 1;
    if (deprecated) counts.deprecated += 1;
    if (dormant) counts.dormant += 1;
    if (deepDormant) counts.deepDormant += 1;
    if (untagged) counts.untagged += 1;
    if (unorganized) counts.unorganized += 1;
    if (noLicense) counts.noLicense += 1;
    if (healthyActive) counts.healthyActive += 1;

    const report: StarHealthRepoReport = {
      repo: name,
      category,
      issues,
      daysSincePush: days,
      archived,
      deprecated,
      dormant,
      deepDormant,
      untagged,
      unorganized,
      noLicense,
    };
    if (signal.replacementHint) report.replacementHint = signal.replacementHint;
    reports.push(report);

    if (archived) {
      candidates.push({
        repo: name,
        category: "archived",
        severity: CLEANUP_SEVERITY.archived,
        action: "review_unstar",
        reason: "archived",
        ...(signal.replacementHint ? { replacementHint: signal.replacementHint } : {}),
      });
    }
    if (deprecated) {
      candidates.push({
        repo: name,
        category: "deprecated",
        severity: CLEANUP_SEVERITY.deprecated,
        action: "check_replacement",
        reason: signal.reason ?? "deprecated",
        ...(signal.replacementHint ? { replacementHint: signal.replacementHint } : {}),
      });
    }
    if (deepDormant) {
      candidates.push({
        repo: name,
        category: "dormant",
        severity: CLEANUP_SEVERITY.deep_dormant,
        action: "review_unstar",
        reason: "deep_dormant",
      });
    } else if (dormant) {
      candidates.push({
        repo: name,
        category: "dormant",
        severity: CLEANUP_SEVERITY.dormant,
        action: "review_unstar",
        reason: "dormant",
      });
    }
    if (untagged) {
      candidates.push({
        repo: name,
        category: "untagged",
        severity: CLEANUP_SEVERITY.untagged,
        action: "add_tags",
        reason: "untagged",
      });
    }
    if (unorganized) {
      candidates.push({
        repo: name,
        category: "untagged",
        severity: CLEANUP_SEVERITY.unorganized,
        action: "assign_collection",
        reason: "unorganized",
      });
    }
  }

  const total = items.length;
  const ratio = (value: number): number => (total === 0 ? 0 : value / total);
  const penalty =
    40 * ratio(counts.archived) +
    30 * ratio(counts.deprecated) +
    20 * ratio(counts.deepDormant) +
    10 * ratio(counts.unorganized);
  const healthScore =
    total === 0 ? 100 : Math.max(0, Math.min(100, Math.round(100 - penalty)));

  candidates.sort((a, b) => {
    if (a.severity !== b.severity) return b.severity - a.severity;
    if (a.repo !== b.repo) return a.repo < b.repo ? -1 : 1;
    if (a.action !== b.action) return a.action < b.action ? -1 : 1;
    return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
  });

  return {
    total,
    counts,
    healthScore,
    grade: gradeFor(healthScore),
    reports,
    cleanupCandidates: candidates,
  };
}
