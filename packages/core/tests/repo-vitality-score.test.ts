/**
 * Repository vitality & sustainability scorer.
 *
 * The engine turns six observable signals into a 0-100 vitality score and a
 * letter grade, then explains the verdict with localized green and red flags.
 * These tests cover the score boundaries, the archived-repository hard cap,
 * the freshness decay curve, the governance and community sub-scores, hostile
 * input, all five locales, the batch report and the 5,000-repository budget.
 */

import { describe, expect, it } from "vitest";
import {
  VITALITY_ARCHIVED_SCORE_CAP,
  VITALITY_AT_RISK_SCORE,
  VITALITY_FRESHNESS_BANDS,
  VITALITY_GRADE_THRESHOLDS,
  VITALITY_HEALTHY_SCORE,
  VITALITY_MAX_AT_RISK,
  VITALITY_MAX_GREEN_FLAGS,
  VITALITY_MAX_RED_FLAGS,
  VITALITY_MAX_TOP_HEALTHY,
  VITALITY_UNKNOWN_COMMUNITY_SCORE,
  evaluateLibraryVitality,
  scoreRepoVitality,
  vitalityGradeForScore,
  type RepoVitalityInput,
  type VitalityGrade,
  type VitalityLocale,
} from "../src/repoVitalityScore.ts";

const DAY = 86_400_000;
const NOW = new Date("2026-12-24T00:00:00.000Z");
const NOW_ISO = NOW.toISOString();

const LOCALES: VitalityLocale[] = ["zh-TW", "zh-CN", "en", "ja", "ko"];

/** ISO timestamp `days` before the reference date. */
function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY).toISOString();
}

/** A repository that is alive, documented and popular. */
function healthyRepo(overrides: Partial<RepoVitalityInput> = {}): RepoVitalityInput {
  return {
    fullName: "acme/widget",
    stars: 1000,
    forks: 250,
    openIssues: 100,
    archived: false,
    pushedAt: daysAgo(60),
    createdAt: "2019-01-01T00:00:00.000Z",
    licenseSpdx: "MIT",
    description: "A very useful widget for everyday work",
    homepage: "https://widget.example.com",
    topics: ["cli", "tooling", "automation"],
    recentReleaseCount90d: 4,
    ...overrides,
  };
}

/** Score a fixture with the fixed reference date. */
function score(repo: RepoVitalityInput, locale = "en") {
  return scoreRepoVitality(repo, { now: NOW_ISO, locale });
}

describe("scoreRepoVitality: score and grade mapping", () => {
  it("returns an integer score inside the 0-100 range", () => {
    const result = score(healthyRepo());
    expect(Number.isInteger(result.score)).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  it("scores a flawless repository as A+", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/flawless",
        pushedAt: NOW_ISO,
        forks: 900,
        openIssues: 0,
        recentReleaseCount90d: 12,
      }),
    );
    expect(result.score).toBe(100);
    expect(result.grade).toBe("A+");
  });

  it("scores a well maintained repository as A", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/well",
        pushedAt: NOW_ISO,
        recentReleaseCount90d: 0,
        forks: 250,
        openIssues: 100,
      }),
    );
    expect(result.grade).toBe("A");
    expect(result.score).toBeGreaterThanOrEqual(80);
    expect(result.score).toBeLessThanOrEqual(89);
  });

  it("scores a moderately maintained repository as B", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/moderate",
        pushedAt: daysAgo(60),
        recentReleaseCount90d: 0,
        forks: 10,
        openIssues: 100,
      }),
    );
    expect(result.grade).toBe("B");
    expect(result.score).toBeGreaterThanOrEqual(68);
    expect(result.score).toBeLessThanOrEqual(79);
  });

  it("scores a slowly maintained repository as C", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/slow",
        pushedAt: daysAgo(120),
        recentReleaseCount90d: 0,
        forks: 10,
        openIssues: 100,
      }),
    );
    expect(result.grade).toBe("C");
    expect(result.score).toBeGreaterThanOrEqual(52);
    expect(result.score).toBeLessThanOrEqual(67);
  });

  it("scores a nearly abandoned repository as D", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/neglected",
        pushedAt: daysAgo(300),
        recentReleaseCount90d: 0,
        forks: 10,
        openIssues: 100,
        topics: [],
        description: "",
        homepage: "",
      }),
    );
    expect(result.grade).toBe("D");
    expect(result.score).toBeGreaterThanOrEqual(35);
    expect(result.score).toBeLessThanOrEqual(51);
  });

  it("scores an abandoned repository as F", () => {
    const result = score(
      healthyRepo({
        fullName: "acme/abandoned",
        pushedAt: daysAgo(800),
        recentReleaseCount90d: 0,
        forks: 0,
        openIssues: 1000,
        topics: [],
        description: "",
        homepage: "",
        licenseSpdx: null,
        createdAt: daysAgo(30),
      }),
    );
    expect(result.grade).toBe("F");
    expect(result.score).toBeLessThanOrEqual(34);
  });

  it("covers every grade from A+ to F across a sweep of fixtures", () => {
    const grades = new Set<VitalityGrade>();
    for (const pushed of [0, 30, 60, 120, 300, 800]) {
      for (const releases of [0, 4]) {
        for (const stars of [0, 1000]) {
          for (const lean of [false, true]) {
            const result = score(
              healthyRepo({
                fullName: `sweep/${pushed}-${releases}-${stars}-${lean}`,
                pushedAt: daysAgo(pushed),
                recentReleaseCount90d: releases,
                stars,
                forks: stars === 0 ? 0 : 250,
                openIssues: stars === 0 ? 1000 : 50,
                licenseSpdx: lean ? null : "MIT",
                description: lean ? "" : "A very useful widget for everyday work",
                homepage: lean ? null : "https://widget.example.com",
                topics: lean ? [] : ["cli", "tooling", "automation"],
              }),
            );
            grades.add(result.grade);
          }
        }
      }
    }
    expect([...grades].sort()).toEqual(["A+", "A", "B", "C", "D", "F"].sort());
    expect(grades.size).toBe(6);
  });

  it.each([
    [100, "A+"],
    [90, "A+"],
    [89, "A"],
    [80, "A"],
    [79, "B"],
    [68, "B"],
    [67, "C"],
    [52, "C"],
    [51, "D"],
    [35, "D"],
    [34, "F"],
    [0, "F"],
  ])("maps the score boundary %i to %s", (value, expected) => {
    expect(vitalityGradeForScore(value)).toBe(expected);
  });

  it("keeps the published grade thresholds consistent with the mapping", () => {
    for (const entry of VITALITY_GRADE_THRESHOLDS) {
      expect(vitalityGradeForScore(entry.min)).toBe(entry.grade);
      if (entry.min > 0) {
        expect(vitalityGradeForScore(entry.min - 1)).not.toBe(entry.grade);
      }
    }
  });

  it("never produces a fractional score", () => {
    for (const pushed of [0, 13, 47, 111, 333, 999]) {
      const result = score(healthyRepo({ pushedAt: daysAgo(pushed) }));
      expect(Number.isInteger(result.score)).toBe(true);
    }
  });
});

describe("scoreRepoVitality: archived repositories", () => {
  it("gives an archived repository zero freshness", () => {
    const result = score(healthyRepo({ archived: true }));
    expect(result.subscores.freshness).toBe(0);
  });

  it("caps an archived repository at 35 points", () => {
    const result = score(
      healthyRepo({
        archived: true,
        pushedAt: NOW_ISO,
        recentReleaseCount90d: 12,
        forks: 900,
        openIssues: 0,
      }),
    );
    expect(result.score).toBeLessThanOrEqual(VITALITY_ARCHIVED_SCORE_CAP);
    expect(result.score).toBeGreaterThanOrEqual(0);
  });

  it("grades an archived repository as D or F", () => {
    const result = score(healthyRepo({ archived: true }));
    expect(["D", "F"]).toContain(result.grade);
  });

  it.each(LOCALES)("always lists the archived warning in %s", (locale) => {
    const result = scoreRepoVitality(healthyRepo({ archived: true }), { now: NOW_ISO, locale });
    expect(result.redFlags.length).toBeGreaterThan(0);
    expect(result.redFlags[0].length).toBeGreaterThan(0);
  });

  it("states the archived warning differently in every locale", () => {
    const firstFlags = LOCALES.map(
      (locale) => scoreRepoVitality(healthyRepo({ archived: true }), { now: NOW_ISO, locale }).redFlags[0],
    );
    expect(new Set(firstFlags).size).toBe(LOCALES.length);
    expect(firstFlags[2]).toMatch(/archiv/i);
  });

  it("scores an archived repository below an identical live one", () => {
    const live = score(healthyRepo());
    const dead = score(healthyRepo({ archived: true }));
    expect(dead.score).toBeLessThan(live.score);
  });

  it("reports the archived state on the result", () => {
    expect(score(healthyRepo({ archived: true })).archived).toBe(true);
    expect(score(healthyRepo()).archived).toBe(false);
  });
});

describe("scoreRepoVitality: freshness decay", () => {
  it("gives the highest freshness to a repository pushed today", () => {
    const result = score(healthyRepo({ pushedAt: NOW_ISO, recentReleaseCount90d: 12 }));
    expect(result.subscores.freshness).toBe(100);
  });

  it.each([
    [0, 85],
    [8, 78],
    [31, 66],
    [91, 49],
    [181, 27],
    [366, 10],
    [731, 0],
  ])("decays freshness to %i after a push at %i days", (days, expected) => {
    const result = score(healthyRepo({ pushedAt: daysAgo(days), recentReleaseCount90d: 0 }));
    expect(result.subscores.freshness).toBe(expected);
  });

  it("publishes a strictly descending freshness band table", () => {
    for (let i = 1; i < VITALITY_FRESHNESS_BANDS.length; i += 1) {
      expect(VITALITY_FRESHNESS_BANDS[i].score).toBeLessThan(VITALITY_FRESHNESS_BANDS[i - 1].score);
      expect(VITALITY_FRESHNESS_BANDS[i].maxDays).toBeGreaterThan(VITALITY_FRESHNESS_BANDS[i - 1].maxDays);
    }
  });

  it("raises freshness when releases ship in the last 90 days", () => {
    const without = score(healthyRepo({ pushedAt: daysAgo(200), recentReleaseCount90d: 0 }));
    const with_ = score(healthyRepo({ pushedAt: daysAgo(200), recentReleaseCount90d: 5 }));
    expect(with_.subscores.freshness).toBeGreaterThan(without.subscores.freshness);
  });

  it("keeps freshness monotone while the last push ages", () => {
    let previous = Number.POSITIVE_INFINITY;
    for (const days of [0, 10, 40, 100, 200, 400, 800]) {
      const result = score(healthyRepo({ pushedAt: daysAgo(days), recentReleaseCount90d: 0 }));
      expect(result.subscores.freshness).toBeLessThanOrEqual(previous);
      previous = result.subscores.freshness;
    }
  });

  it("reports an unknown push date as null days", () => {
    const result = score(healthyRepo({ pushedAt: null }));
    expect(result.daysSinceLastPush).toBeNull();
  });

  it("clamps a future push date to zero days", () => {
    const result = score(healthyRepo({ pushedAt: "2030-01-01T00:00:00.000Z" }));
    expect(result.daysSinceLastPush).toBe(0);
  });

  it("treats an unparsable push date as unknown", () => {
    const result = score(healthyRepo({ pushedAt: "not-a-date" }));
    expect(result.daysSinceLastPush).toBeNull();
  });
});

describe("scoreRepoVitality: governance", () => {
  it("rewards a clear license", () => {
    const with_ = score(healthyRepo({ licenseSpdx: "Apache-2.0" }));
    const without = score(healthyRepo({ licenseSpdx: null }));
    expect(with_.subscores.governance).toBeGreaterThan(without.subscores.governance);
  });

  it("does not reward an unusable license declaration", () => {
    const none = score(healthyRepo({ licenseSpdx: null }));
    const noassertion = score(healthyRepo({ licenseSpdx: "NOASSERTION" }));
    expect(noassertion.subscores.governance).toBe(none.subscores.governance);
  });

  it("rewards a description", () => {
    const with_ = score(healthyRepo({ description: "does things" }));
    const without = score(healthyRepo({ description: "" }));
    expect(with_.subscores.governance).toBeGreaterThan(without.subscores.governance);
  });

  it("rewards a homepage", () => {
    const with_ = score(healthyRepo({ homepage: "https://example.com" }));
    const without = score(healthyRepo({ homepage: null }));
    expect(with_.subscores.governance).toBeGreaterThan(without.subscores.governance);
  });

  it("rewards topic labels", () => {
    const many = score(healthyRepo({ topics: ["a", "b", "c"] }));
    const few = score(healthyRepo({ topics: ["a"] }));
    const none = score(healthyRepo({ topics: [] }));
    expect(many.subscores.governance).toBeGreaterThan(few.subscores.governance);
    expect(few.subscores.governance).toBeGreaterThan(none.subscores.governance);
  });

  it("rewards a project that has existed for a year", () => {
    const mature = score(healthyRepo({ createdAt: "2019-01-01T00:00:00.000Z" }));
    const fresh = score(healthyRepo({ createdAt: daysAgo(30) }));
    expect(mature.subscores.governance).toBeGreaterThan(fresh.subscores.governance);
  });

  it("caps governance at 100", () => {
    const result = score(healthyRepo());
    expect(result.subscores.governance).toBeLessThanOrEqual(100);
    expect(result.subscores.governance).toBeGreaterThanOrEqual(0);
  });
});

describe("scoreRepoVitality: community balance", () => {
  it("does not divide by zero when the repository has no stars", () => {
    const result = score(healthyRepo({ stars: 0, forks: 0, openIssues: 0 }));
    expect(Number.isNaN(result.subscores.communityBalance)).toBe(false);
    expect(Number.isFinite(result.score)).toBe(true);
  });

  it("penalises a heavy issue backlog", () => {
    const calm = score(healthyRepo({ openIssues: 1 }));
    const heavy = score(healthyRepo({ openIssues: 900 }));
    expect(heavy.subscores.communityBalance).toBeLessThan(calm.subscores.communityBalance);
  });

  it("flags a heavy issue backlog as a red flag", () => {
    const result = score(healthyRepo({ openIssues: 900 }));
    expect(result.redFlags.some((flag) => /issue/i.test(flag))).toBe(true);
  });

  it("rewards fork participation", () => {
    const lonely = score(healthyRepo({ forks: 0 }));
    const social = score(healthyRepo({ forks: 250 }));
    expect(social.subscores.communityBalance).toBeGreaterThan(lonely.subscores.communityBalance);
  });

  it("keeps community balance inside 0-100", () => {
    for (const stars of [0, 10, 1000]) {
      for (const forks of [0, 5, 900]) {
        const result = score(healthyRepo({ stars, forks, openIssues: 3 }));
        expect(result.subscores.communityBalance).toBeGreaterThanOrEqual(0);
        expect(result.subscores.communityBalance).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("scoreRepoVitality: hostile input", () => {
  it("survives NaN star counts", () => {
    const result = score(healthyRepo({ stars: Number.NaN }));
    expect(Number.isFinite(result.score)).toBe(true);
    expect(Number.isNaN(result.subscores.communityBalance)).toBe(false);
  });

  it("survives infinite fork counts", () => {
    const result = score(healthyRepo({ forks: Number.POSITIVE_INFINITY }));
    expect(Number.isFinite(result.score)).toBe(true);
  });

  it("survives negative counts", () => {
    const result = score(healthyRepo({ stars: -10, forks: -5, openIssues: -1 }));
    expect(Number.isFinite(result.score)).toBe(true);
    expect(result.subscores.communityBalance).toBeGreaterThanOrEqual(0);
  });

  it("survives a missing push date", () => {
    const result = score(healthyRepo({ pushedAt: undefined }));
    expect(result.daysSinceLastPush).toBeNull();
    expect(Number.isFinite(result.score)).toBe(true);
  });

  it("does not pollute Object.prototype with a __proto__ repository", () => {
    const before = Object.getOwnPropertyNames(Object.prototype).length;
    const result = score(healthyRepo({ fullName: "__proto__/__proto__" }));
    expect(result.fullName).toBe("__proto__/__proto__");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getOwnPropertyNames(Object.prototype).length).toBe(before);
  });

  it("does not pollute Object.prototype with a constructor repository", () => {
    const result = score(healthyRepo({ fullName: "constructor/prototype" }));
    expect(result.fullName).toBe("constructor/prototype");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
  });

  it("keeps every sub-score finite for a hostile repository", () => {
    const result = score(
      healthyRepo({
        stars: Number.NaN,
        forks: Number.NaN,
        openIssues: Number.NaN,
        recentReleaseCount90d: Number.NaN,
        pushedAt: "???",
        createdAt: "???",
        topics: undefined,
      }),
    );
    for (const value of Object.values(result.subscores)) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });
});

describe("scoreRepoVitality: localization", () => {
  it.each(LOCALES)("narrates green flags in %s", (locale) => {
    const result = scoreRepoVitality(healthyRepo(), { now: NOW_ISO, locale });
    expect(result.greenFlags.length).toBeGreaterThan(0);
    expect(result.greenFlags.every((flag) => flag.length > 0)).toBe(true);
  });

  it.each(LOCALES)("narrates red flags in %s", (locale) => {
    const result = scoreRepoVitality(
      healthyRepo({ fullName: "acme/bare", licenseSpdx: null, topics: [], description: "", homepage: null }),
      { now: NOW_ISO, locale },
    );
    expect(result.redFlags.length).toBeGreaterThan(0);
    expect(result.redFlags.every((flag) => flag.length > 0)).toBe(true);
  });

  it("falls back to English for an unknown locale", () => {
    const unknown = scoreRepoVitality(healthyRepo(), { now: NOW_ISO, locale: "fr-FR" });
    const english = scoreRepoVitality(healthyRepo(), { now: NOW_ISO, locale: "en" });
    expect(unknown.greenFlags).toEqual(english.greenFlags);
    expect(unknown.redFlags).toEqual(english.redFlags);
  });

  it("falls back to English for a missing locale", () => {
    const missing = scoreRepoVitality(healthyRepo(), { now: NOW_ISO });
    const english = scoreRepoVitality(healthyRepo(), { now: NOW_ISO, locale: "en" });
    expect(missing.greenFlags).toEqual(english.greenFlags);
  });

  it("keeps every locale distinct", () => {
    const texts = LOCALES.map((locale) => {
      const result = scoreRepoVitality(healthyRepo(), { now: NOW_ISO, locale });
      return result.greenFlags.join("|") + "#" + result.redFlags.join("|");
    });
    expect(new Set(texts).size).toBe(LOCALES.length);
  });

  it("never leaks internal flag identifiers", () => {
    const internals = [
      "active-recently",
      "recent-release",
      "license-clear",
      "docs-complete",
      "topics-tagged",
      "community-engaged",
      "issues-under-control",
      "issue-backlog",
      "missing-license",
      "weak-presence",
      "no-topics",
      "no-forks",
      "no-releases",
      "no-releases",
      "greenFlags",
      "redFlags",
    ];
    for (const locale of LOCALES) {
      const result = scoreRepoVitality(healthyRepo({ archived: true }), { now: NOW_ISO, locale });
      const blob = [...result.greenFlags, ...result.redFlags].join(" ");
      for (const internal of internals) {
        expect(blob).not.toContain(internal);
      }
    }
  });

  it("never leaks internal identifiers into the summary", () => {
    const report = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO, locale: "zh-TW" });
    expect(report.summaryText).not.toContain("{");
    expect(report.summaryText).not.toContain("}");
    expect(report.summaryText).not.toContain("undefined");
    expect(report.summaryText).not.toContain("NaN");
  });

  it("never leaks internal identifiers into the summary of any locale", () => {
    for (const locale of LOCALES) {
      const report = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO, locale });
      expect(report.summaryText).not.toContain("NaN");
      expect(report.summaryText).not.toContain("undefined");
    }
  });

  it("limits the flag lists to three entries each", () => {
    for (const locale of LOCALES) {
      const result = scoreRepoVitality(healthyRepo({ archived: true }), { now: NOW_ISO, locale });
      expect(result.greenFlags.length).toBeLessThanOrEqual(VITALITY_MAX_GREEN_FLAGS);
      expect(result.redFlags.length).toBeLessThanOrEqual(VITALITY_MAX_RED_FLAGS);
    }
  });
});

describe("evaluateLibraryVitality: batch report", () => {
  it("returns an empty but valid report for an empty library", () => {
    const report = evaluateLibraryVitality([], { now: NOW_ISO });
    expect(report.totalRepos).toBe(0);
    expect(report.averageScore).toBe(0);
    expect(report.topHealthy).toEqual([]);
    expect(report.atRisk).toEqual([]);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("counts duplicate repositories once, ignoring case", () => {
    const report = evaluateLibraryVitality(
      [healthyRepo({ fullName: "Acme/Widget" }), healthyRepo({ fullName: "acme/widget" })],
      { now: NOW_ISO },
    );
    expect(report.totalRepos).toBe(1);
  });

  it("ignores malformed owner/repo entries", () => {
    const report = evaluateLibraryVitality(
      [
        healthyRepo({ fullName: "no-slash" }),
        healthyRepo({ fullName: "too/many/parts" }),
        healthyRepo({ fullName: "/leading" }),
        healthyRepo({ fullName: "trailing/" }),
        healthyRepo({ fullName: "  " }),
        healthyRepo({ fullName: "acme/good" }),
      ],
      { now: NOW_ISO },
    );
    expect(report.totalRepos).toBe(1);
    expect(report.topHealthy[0].fullName).toBe("acme/good");
  });

  it("reports every grade in the distribution", () => {
    const report = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO });
    expect(Object.keys(report.gradeDistribution).sort()).toEqual(["A", "A+", "B", "C", "D", "F"]);
    const total = Object.values(report.gradeDistribution).reduce((sum, value) => sum + value, 0);
    expect(total).toBe(report.totalRepos);
  });

  it("lists at most ten healthiest repositories", () => {
    const repos = Array.from({ length: 25 }, (_, index) =>
      healthyRepo({ fullName: `acme/repo-${String(index).padStart(2, "0")}` }),
    );
    const report = evaluateLibraryVitality(repos, { now: NOW_ISO });
    expect(report.topHealthy.length).toBe(VITALITY_MAX_TOP_HEALTHY);
  });

  it("sorts the healthiest repositories by descending score", () => {
    const repos = Array.from({ length: 12 }, (_, index) =>
      healthyRepo({
        fullName: `acme/repo-${String(index).padStart(2, "0")}`,
        pushedAt: daysAgo(index * 20),
        recentReleaseCount90d: 0,
      }),
    );
    const report = evaluateLibraryVitality(repos, { now: NOW_ISO });
    for (let i = 1; i < report.topHealthy.length; i += 1) {
      expect(report.topHealthy[i - 1].score).toBeGreaterThanOrEqual(report.topHealthy[i].score);
    }
  });

  it("lists at most twenty at-risk repositories", () => {
    const repos = Array.from({ length: 30 }, (_, index) =>
      healthyRepo({
        fullName: `acme/risk-${String(index).padStart(2, "0")}`,
        pushedAt: daysAgo(900),
        licenseSpdx: null,
        topics: [],
        description: "",
        homepage: null,
        forks: 0,
        openIssues: 1000,
      }),
    );
    const report = evaluateLibraryVitality(repos, { now: NOW_ISO });
    expect(report.atRisk.length).toBe(VITALITY_MAX_AT_RISK);
  });

  it("sorts at-risk repositories by ascending score", () => {
    const repos = Array.from({ length: 8 }, (_, index) =>
      healthyRepo({
        fullName: `acme/risk-${index}`,
        pushedAt: daysAgo(400 + index * 40),
        recentReleaseCount90d: 0,
      }),
    );
    const report = evaluateLibraryVitality(repos, { now: NOW_ISO });
    for (let i = 1; i < report.atRisk.length; i += 1) {
      expect(report.atRisk[i - 1].score).toBeLessThanOrEqual(report.atRisk[i].score);
    }
  });

  it("treats an archived repository as at risk", () => {
    const report = evaluateLibraryVitality(
      [healthyRepo({ fullName: "acme/dead", archived: true })],
      { now: NOW_ISO },
    );
    expect(report.atRisk.map((result) => result.fullName)).toContain("acme/dead");
    expect(report.atRisk[0].score).toBeLessThan(VITALITY_AT_RISK_SCORE);
  });

  it("keeps a healthy repository out of the at-risk list", () => {
    const report = evaluateLibraryVitality(
      [healthyRepo({ fullName: "acme/live", pushedAt: NOW_ISO, recentReleaseCount90d: 12, forks: 900, openIssues: 0 })],
      { now: NOW_ISO },
    );
    expect(report.atRisk).toEqual([]);
    expect(report.topHealthy[0].fullName).toBe("acme/live");
    expect(report.topHealthy[0].score).toBeGreaterThanOrEqual(VITALITY_HEALTHY_SCORE);
  });

  it("averages the scores of the library", () => {
    const report = evaluateLibraryVitality(
      [
        healthyRepo({ fullName: "acme/one", pushedAt: NOW_ISO, recentReleaseCount90d: 12, forks: 900, openIssues: 0 }),
        healthyRepo({ fullName: "acme/two", pushedAt: daysAgo(900), licenseSpdx: null, topics: [], description: "", homepage: null, forks: 0, openIssues: 1000 }),
      ],
      { now: NOW_ISO },
    );
    expect(report.averageScore).toBe(Math.round((report.topHealthy[0].score + report.atRisk[0].score) / 2));
  });

  it("narrates the summary in the requested locale", () => {
    const zh = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO, locale: "zh-TW" });
    const ja = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO, locale: "ja" });
    const ko = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO, locale: "ko" });
    expect(zh.summaryText).not.toBe(ja.summaryText);
    expect(ja.summaryText).not.toBe(ko.summaryText);
    expect(zh.locale).toBe("zh-TW");
  });

  it("reports the evaluation timestamp", () => {
    const report = evaluateLibraryVitality([healthyRepo()], { now: NOW_ISO });
    expect(report.evaluatedAt).toBe(NOW_ISO);
  });

  it("is deterministic for the same input", () => {
    const repos = [healthyRepo({ fullName: "acme/a" }), healthyRepo({ fullName: "acme/b", archived: true })];
    const first = evaluateLibraryVitality(repos, { now: NOW_ISO, locale: "ja" });
    const second = evaluateLibraryVitality(repos, { now: NOW_ISO, locale: "ja" });
    expect(second).toEqual(first);
  });

  it("uses the provided reference date", () => {
    const later = evaluateLibraryVitality([healthyRepo({ pushedAt: "2026-01-01T00:00:00.000Z" })], {
      now: "2026-12-24T00:00:00.000Z",
    });
    expect(later.topHealthy[0].daysSinceLastPush).toBe(357);
  });

  it("does not pollute Object.prototype while batching", () => {
    const before = Object.getOwnPropertyNames(Object.prototype).length;
    evaluateLibraryVitality(
      [healthyRepo({ fullName: "__proto__/__proto__" }), healthyRepo({ fullName: "constructor/prototype" })],
      { now: NOW_ISO },
    );
    expect(Object.getOwnPropertyNames(Object.prototype).length).toBe(before);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("evaluateLibraryVitality: scale", () => {
  it("scores 5,000 repositories in well under 250 ms", () => {
    const repos = Array.from({ length: 5000 }, (_, index) =>
      healthyRepo({
        fullName: `acme/repo-${index}`,
        stars: (index % 5000) + 1,
        forks: index % 97,
        openIssues: index % 53,
        pushedAt: daysAgo(index % 400),
        topics: ["cli", "tooling"],
      }),
    );
    const started = performance.now();
    const report = evaluateLibraryVitality(repos, { now: NOW_ISO });
    const elapsed = performance.now() - started;
    // eslint-disable-next-line no-console
    console.log(`5,000-repository vitality batch took ${elapsed.toFixed(2)} ms`);
    expect(report.totalRepos).toBe(5000);
    expect(elapsed).toBeLessThan(250);
  });
});

describe("signals nobody knows", () => {
  const unknown = { forks: undefined, openIssues: undefined, homepage: undefined };

  it("neither praises nor blames what is unknown", () => {
    const result = score(healthyRepo({ ...unknown, licenseSpdx: null, topics: [] }));
    const flags = [...result.greenFlags, ...result.redFlags].join(" ");
    expect(flags).not.toMatch(/fork|issue|homepage/i);
    expect(result.subscores.communityBalance).toBe(VITALITY_UNKNOWN_COMMUNITY_SCORE);
  });

  it("still reports the same signals once they are known to be missing", () => {
    const result = score(
      healthyRepo({ forks: 0, openIssues: 0, homepage: null, topics: ["one"] }),
    );
    expect(result.redFlags.join(" ")).toMatch(/homepage/i);
    expect(result.redFlags.join(" ")).toMatch(/fork/i);
  });
});
