import { describe, expect, it } from "vitest";
import {
  HEALTHY_ACTIVE_DAYS,
  auditStarLibraryHealth,
  detectDeprecationSignal,
  type StarHealthInputItem,
} from "../src/starHealth.ts";
import type { Repo } from "../src/types.ts";

const NOW = Date.parse("2026-06-01T00:00:00Z");

function daysAgo(days: number): string {
  return new Date(NOW - days * 86_400_000).toISOString();
}

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "TypeScript",
    stars: 100,
    topics: [],
    createdAt: daysAgo(900),
    pushedAt: daysAgo(10),
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
    ...overrides,
  };
}

function item(
  fullName: string,
  overrides: Partial<Repo> = {},
  meta: Partial<StarHealthInputItem> = {},
): StarHealthInputItem {
  return {
    repo: repo(fullName, overrides),
    tags: ["tool"],
    collectionIds: ["inbox"],
    ...meta,
  };
}

describe("detectDeprecationSignal", () => {
  it("treats an archived repository as deprecated", () => {
    const signal = detectDeprecationSignal({
      description: "",
      topics: [],
      archived: true,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.reason).toBe("archived");
  });

  it("detects the plain deprecated wording", () => {
    const signal = detectDeprecationSignal({
      description: "This project is deprecated.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.reason).toBe("deprecated");
  });

  it("detects unmaintained wording", () => {
    const signal = detectDeprecationSignal({
      description: "This repo is unmaintained.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.reason).toBe("unmaintained");
  });

  it("detects no longer maintained wording", () => {
    const signal = detectDeprecationSignal({
      description: "This repo is no longer maintained.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.reason).toBe("no_longer_maintained");
  });

  it("detects the archived keyword in the description", () => {
    const signal = detectDeprecationSignal({
      description: "This repository has been archived by the owner.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.reason).toBe("archived_keyword");
  });

  it("extracts the successor from a moved notice", () => {
    const signal = detectDeprecationSignal({
      description: "Moved to newowner/newrepo.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.replacementHint).toBe("newowner/newrepo");
  });

  it("extracts the successor from a superseded notice", () => {
    const signal = detectDeprecationSignal({
      description: "Superseded by newowner/newrepo.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.replacementHint).toBe("newowner/newrepo");
  });

  it("extracts the successor from a replaced notice", () => {
    const signal = detectDeprecationSignal({
      description: "Replaced by newowner/newrepo.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.replacementHint).toBe("newowner/newrepo");
  });

  it("finds a successor mentioned after a deprecation note", () => {
    const signal = detectDeprecationSignal({
      description: "Deprecated. Please use newowner/newrepo instead.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.replacementHint).toBe("newowner/newrepo");
  });

  it("does not flag a negated deprecated statement", () => {
    const signal = detectDeprecationSignal({
      description: "This project is not deprecated.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("does not flag no longer deprecated", () => {
    const signal = detectDeprecationSignal({
      description: "This project is no longer deprecated.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("does not flag a negated archived statement", () => {
    const signal = detectDeprecationSignal({
      description: "This repository is not archived.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("does not flag a repository that replaces a deprecated one", () => {
    const signal = detectDeprecationSignal({
      description: "This library replaces deprecated old/thing.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("does not flag a repository that supersedes a deprecated one", () => {
    const signal = detectDeprecationSignal({
      description: "This library supersedes deprecated old/thing.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("does not flag an alternative to a deprecated project", () => {
    const signal = detectDeprecationSignal({
      description: "An alternative to deprecated old/thing.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
  });

  it("detects Chinese maintenance wording", () => {
    const signal = detectDeprecationSignal({
      description: "本專案已停止維護。",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
  });

  it("detects Chinese no-longer-maintained wording", () => {
    const signal = detectDeprecationSignal({
      description: "本项目不再维护，请尽快迁移。",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
  });

  it("extracts the successor from a Chinese migration notice", () => {
    const signal = detectDeprecationSignal({
      description: "已迁移至 newowner/newrepo",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
    expect(signal.replacementHint).toBe("newowner/newrepo");
  });

  it("detects Japanese maintenance wording", () => {
    const signal = detectDeprecationSignal({
      description: "このプロジェクトはメンテナンス終了しています。",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
  });

  it("detects Korean maintenance wording", () => {
    const signal = detectDeprecationSignal({
      description: "더 이상 유지되지 않는 프로젝트입니다.",
      topics: [],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
  });

  it("detects the deprecated topic", () => {
    const signal = detectDeprecationSignal({
      description: "",
      topics: ["deprecated"],
      archived: false,
    });
    expect(signal.deprecated).toBe(true);
  });

  it("does not flag a healthy description", () => {
    const signal = detectDeprecationSignal({
      description: "A fast, maintained toolchain for TypeScript projects.",
      topics: ["cli"],
      archived: false,
    });
    expect(signal.deprecated).toBe(false);
    expect(signal.reason).toBeUndefined();
  });

  it("does not flag an empty repository", () => {
    expect(detectDeprecationSignal({ description: "", topics: [], archived: false }).deprecated).toBe(
      false,
    );
  });

  it("is deterministic for the same input", () => {
    const input = { description: "Deprecated.", topics: [], archived: false };
    expect(detectDeprecationSignal(input)).toEqual(detectDeprecationSignal(input));
  });
});

describe("auditStarLibraryHealth", () => {
  it("returns an empty report for an empty library", () => {
    const summary = auditStarLibraryHealth([], { now: NOW });
    expect(summary.total).toBe(0);
    expect(summary.healthScore).toBe(100);
    expect(summary.grade).toBe("A");
    expect(summary.reports).toEqual([]);
    expect(summary.cleanupCandidates).toEqual([]);
    expect(summary.counts.archived).toBe(0);
    expect(summary.counts.healthyActive).toBe(0);
  });

  it("counts every healthy repository as active", () => {
    const summary = auditStarLibraryHealth([item("a/one"), item("b/two")], { now: NOW });
    expect(summary.total).toBe(2);
    expect(summary.counts.healthyActive).toBe(2);
    expect(summary.healthScore).toBe(100);
    expect(summary.grade).toBe("A");
  });

  it("uses the 90 day window for active repositories", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { pushedAt: daysAgo(HEALTHY_ACTIVE_DAYS) })],
      { now: NOW },
    );
    expect(summary.counts.healthyActive).toBe(1);
  });

  it("counts archived repositories", () => {
    const summary = auditStarLibraryHealth([item("a/one", { archived: true })], { now: NOW });
    expect(summary.counts.archived).toBe(1);
    expect(summary.reports[0].category).toBe("archived");
  });

  it("counts deprecated repositories", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { description: "This project is deprecated." })],
      { now: NOW },
    );
    expect(summary.counts.deprecated).toBe(1);
    expect(summary.reports[0].category).toBe("deprecated");
  });

  it("prefers the archived category over the deprecated one", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { archived: true, description: "This project is deprecated." })],
      { now: NOW },
    );
    expect(summary.reports[0].category).toBe("archived");
    expect(summary.counts.archived).toBe(1);
    expect(summary.counts.deprecated).toBe(0);
  });

  it("flags a repository as dormant exactly at the threshold", () => {
    const summary = auditStarLibraryHealth([item("a/one", { pushedAt: daysAgo(365) })], {
      now: NOW,
    });
    expect(summary.counts.dormant).toBe(1);
    expect(summary.counts.deepDormant).toBe(0);
  });

  it("does not flag a repository one day before the threshold", () => {
    const summary = auditStarLibraryHealth([item("a/one", { pushedAt: daysAgo(364) })], {
      now: NOW,
    });
    expect(summary.counts.dormant).toBe(0);
  });

  it("flags a repository as deeply dormant exactly at the deep threshold", () => {
    const summary = auditStarLibraryHealth([item("a/one", { pushedAt: daysAgo(730) })], {
      now: NOW,
    });
    expect(summary.counts.dormant).toBe(1);
    expect(summary.counts.deepDormant).toBe(1);
  });

  it("honours custom dormancy thresholds", () => {
    const summary = auditStarLibraryHealth([item("a/one", { pushedAt: daysAgo(40) })], {
      now: NOW,
      dormantDays: 30,
      deepDormantDays: 60,
    });
    expect(summary.counts.dormant).toBe(1);
    expect(summary.counts.deepDormant).toBe(0);
  });

  it("counts untagged repositories", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", {}, { tags: [], collectionIds: [] })],
      { now: NOW },
    );
    expect(summary.counts.untagged).toBe(1);
    expect(summary.counts.unorganized).toBe(1);
    expect(summary.reports[0].category).toBe("untagged");
  });

  it("does not count a tagged repository as untagged", () => {
    const summary = auditStarLibraryHealth([item("a/one", {}, { tags: ["tool"] })], { now: NOW });
    expect(summary.counts.untagged).toBe(0);
    expect(summary.counts.unorganized).toBe(0);
  });

  it("treats a tagged repository without a collection as organized", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", {}, { tags: ["tool"], collectionIds: [] })],
      { now: NOW },
    );
    expect(summary.counts.unorganized).toBe(0);
  });

  it("counts repositories without a license", () => {
    const summary = auditStarLibraryHealth([item("a/one", { license: undefined })], {
      now: NOW,
    });
    expect(summary.counts.noLicense).toBe(1);
    expect(summary.reports[0].category).toBe("no_license");
  });

  it("treats NOASSERTION as no license", () => {
    const summary = auditStarLibraryHealth([item("a/one", { license: "NOASSERTION" })], {
      now: NOW,
    });
    expect(summary.counts.noLicense).toBe(1);
  });

  it("scores a library with an archived repository lower", () => {
    const healthy = auditStarLibraryHealth([item("a/one")], { now: NOW });
    const archived = auditStarLibraryHealth(
      [item("a/one"), item("b/two", { archived: true })],
      { now: NOW },
    );
    expect(archived.healthScore).toBeLessThan(healthy.healthScore);
  });

  it("scores monotonically when problems are added", () => {
    const base = auditStarLibraryHealth([item("a/one")], { now: NOW });
    const withDormant = auditStarLibraryHealth(
      [item("a/one"), item("b/two", { pushedAt: daysAgo(900) })],
      { now: NOW },
    );
    const withArchived = auditStarLibraryHealth(
      [
        item("a/one"),
        item("b/two", { pushedAt: daysAgo(500) }),
        item("c/three", { archived: true }),
      ],
      { now: NOW },
    );
    expect(withDormant.healthScore).toBeLessThan(base.healthScore);
    expect(withArchived.healthScore).toBeLessThan(withDormant.healthScore);
  });

  it("keeps the score inside the 0-100 range", () => {
    const summary = auditStarLibraryHealth(
      [
        item("a/one", { archived: true, description: "deprecated" }),
        item("b/two", { archived: true, pushedAt: daysAgo(2000) }, { tags: [] }),
      ],
      { now: NOW },
    );
    expect(summary.healthScore).toBeGreaterThanOrEqual(0);
    expect(summary.healthScore).toBeLessThanOrEqual(100);
    expect(Number.isInteger(summary.healthScore)).toBe(true);
  });

  it("grades an empty and a perfect library as A", () => {
    expect(auditStarLibraryHealth([], { now: NOW }).grade).toBe("A");
    expect(auditStarLibraryHealth([item("a/one")], { now: NOW }).grade).toBe("A");
  });

  it("grades a mostly broken library as D", () => {
    const summary = auditStarLibraryHealth(
      [
        item("a/one", { archived: true }),
        item("b/two", { archived: true, description: "deprecated", pushedAt: daysAgo(2000) }),
      ],
      { now: NOW },
    );
    expect(summary.grade).toBe("D");
  });

  it("sorts cleanup candidates by severity", () => {
    const summary = auditStarLibraryHealth(
      [
        item("a/untagged", {}, { tags: [] }),
        item("b/dormant", { pushedAt: daysAgo(400) }),
        item("c/deep", { pushedAt: daysAgo(900) }),
        item("d/archived", { archived: true }),
      ],
      { now: NOW },
    );
    const severities = summary.cleanupCandidates.map((candidate) => candidate.severity);
    expect(severities).toEqual([...severities].sort((a, b) => b - a));
    expect(summary.cleanupCandidates[0].repo).toBe("d/archived");
  });

  it("suggests review_unstar for archived repositories", () => {
    const summary = auditStarLibraryHealth([item("a/one", { archived: true })], { now: NOW });
    const candidate = summary.cleanupCandidates.find((entry) => entry.action === "review_unstar");
    expect(candidate?.reason).toBe("archived");
  });

  it("suggests check_replacement for deprecated repositories", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { description: "Deprecated. Please use newowner/newrepo instead." })],
      { now: NOW },
    );
    const candidate = summary.cleanupCandidates.find(
      (entry) => entry.action === "check_replacement",
    );
    expect(candidate?.repo).toBe("a/one");
    expect(candidate?.replacementHint).toBe("newowner/newrepo");
  });

  it("suggests add_tags for untagged repositories", () => {
    const summary = auditStarLibraryHealth([item("a/one", {}, { tags: [] })], { now: NOW });
    expect(summary.cleanupCandidates.some((entry) => entry.action === "add_tags")).toBe(true);
  });

  it("suggests assign_collection for repositories in no list at all", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", {}, { tags: [], collectionIds: [] })],
      { now: NOW },
    );
    expect(summary.cleanupCandidates.some((entry) => entry.action === "assign_collection")).toBe(
      true,
    );
  });

  it("reports the successor on the repository report", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { description: "Superseded by newowner/newrepo." })],
      { now: NOW },
    );
    expect(summary.reports[0].replacementHint).toBe("newowner/newrepo");
  });

  it("lists an issue code for every problem it reports", () => {
    const summary = auditStarLibraryHealth(
      [item("a/one", { archived: true, pushedAt: daysAgo(900) }, { tags: [] })],
      { now: NOW },
    );
    const codes = summary.reports[0].issues.map((entry) => entry.code);
    expect(codes).toContain("archived");
    expect(codes).toContain("deep_dormant");
    expect(codes).toContain("untagged");
  });

  it("keeps a repository with an unknown push date out of the dormant bucket", () => {
    const summary = auditStarLibraryHealth([item("a/one", { pushedAt: "not-a-date" })], {
      now: NOW,
    });
    expect(summary.counts.dormant).toBe(0);
    expect(summary.reports[0].daysSincePush).toBeNull();
  });

  it("is deterministic across runs", () => {
    const items = [
      item("a/one", { archived: true }),
      item("b/two", { pushedAt: daysAgo(800) }, { tags: [] }),
      item("c/three", { description: "Deprecated." }),
    ];
    const first = auditStarLibraryHealth(items, { now: NOW });
    const second = auditStarLibraryHealth(items, { now: NOW });
    expect(first).toEqual(second);
  });

  it("respects the now option", () => {
    const pushed = daysAgo(100);
    const early = auditStarLibraryHealth([item("a/one", { pushedAt: pushed })], {
      now: Date.parse("2026-01-01T00:00:00Z"),
    });
    const late = auditStarLibraryHealth([item("a/one", { pushedAt: pushed })], {
      now: NOW + 300 * 86_400_000,
    });
    expect(early.counts.dormant).toBe(0);
    expect(late.counts.dormant).toBe(1);
  });

  it("audits 2000 repositories in under 250ms", () => {
    const items: StarHealthInputItem[] = [];
    for (let index = 0; index < 2000; index += 1) {
      items.push(
        item(`owner/repo-${index}`, {
          archived: index % 20 === 0,
          description: index % 13 === 0 ? "This project is deprecated." : "",
          pushedAt: daysAgo(index % 1000),
        }),
      );
    }
    expect(auditStarLibraryHealth(items, { now: NOW }).total).toBe(2000);
    // Fastest of 5, so that a GC pause or a busy CI runner does not fail the budget.
    const samples = Array.from({ length: 5 }, () => {
      const started = performance.now();
      auditStarLibraryHealth(items, { now: NOW });
      return performance.now() - started;
    });
    expect(Math.min(...samples)).toBeLessThan(250);
  });
});
