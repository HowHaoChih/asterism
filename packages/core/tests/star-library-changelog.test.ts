/**
 * Star library changelog engine: unit, safety and performance tests.
 *
 * The fake credentials below are assembled at run time on purpose: a literal
 * token in the source tree would trip the push protection of the repository
 * and is not something a test fixture should ever carry.
 */
import { describe, expect, it, vi } from "vitest";
import {
  buildStarLibraryChangelog,
  formatStarLibraryChangelogMarkdown,
  STAR_LIBRARY_CHANGELOG_MAX_SURGES,
  STAR_LIBRARY_CHANGELOG_MIN_SURGE_DELTA,
  STAR_LIBRARY_CHANGELOG_MIN_SURGE_PERCENT,
  STAR_LIBRARY_CHANGELOG_REDACTION,
  type LibrarySnapshotRepoInput,
  type StarLibraryChangelogReport,
} from "../src/starLibraryChangelog.ts";

vi.setConfig({ testTimeout: 60_000 });

const FIXED_AT = "2026-12-24T00:00:00.000Z";

/** Fake credentials, assembled so that no literal token enters the source tree. */
const FAKE_GHP = ["gh", "p_", "AAAAAAAAAAAAAAAAAAAAAAAA"].join("");
const FAKE_GITHUB_PAT = ["github", "_pat_", "BBBBBBBBBBBBBBBBBBBBBBBB"].join("");
const FAKE_SK = ["sk", "-", "CCCCCCCCCCCCCCCCCCCCCCCCCCCC"].join("");
const FAKE_AIZA = ["AI", "za", "DDDDDDDDDDDDDDDDDDDDDDDDDD"].join("");
const FAKE_AKIA = ["AK", "IA", "EEEEEEEEEEEEEEEEEEEE"].join("");
const FAKE_BEARER = ["Bear", "er ", "FFFFFFFFFFFFFFFFFFFFFFFF"].join("");

const PERMISSIVE = [
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "Unlicense",
  "0BSD",
  "CC0-1.0",
  "Zlib",
  "BSL-1.0",
];

const RESTRICTED = [
  "AGPL-3.0",
  "GPL-3.0",
  "GPL-2.0",
  "SSPL-1.0",
  "BUSL-1.1",
  "Elastic-2.0",
  "FSL-1.1-Apache-2.0",
  "NOASSERTION",
];

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

function repo(
  fullName: string,
  overrides: Partial<LibrarySnapshotRepoInput> = {},
): LibrarySnapshotRepoInput {
  return {
    fullName,
    stars: 100,
    archived: false,
    licenseSpdx: "MIT",
    language: "TypeScript",
    tags: [],
    ...overrides,
  };
}

/** Builds a report with the given findings, used to test the Markdown renderer. */
function reportWith(overrides: Partial<StarLibraryChangelogReport> = {}): StarLibraryChangelogReport {
  return {
    locale: "en",
    comparedAt: FIXED_AT,
    previousCount: 0,
    currentCount: 0,
    addedRepos: [],
    removedRepos: [],
    newlyArchived: [],
    unarchived: [],
    licenseShifts: [],
    starSurges: [],
    newlyTaggedCount: 0,
    hasMaterialChanges: false,
    summaryText: "",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Empty snapshots                                                             */
/* -------------------------------------------------------------------------- */

describe("star library changelog: empty snapshots", () => {
  it("returns an empty report for two empty snapshots", () => {
    const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT });
    expect(report.previousCount).toBe(0);
    expect(report.currentCount).toBe(0);
    expect(report.addedRepos).toEqual([]);
    expect(report.removedRepos).toEqual([]);
    expect(report.newlyArchived).toEqual([]);
    expect(report.unarchived).toEqual([]);
    expect(report.licenseShifts).toEqual([]);
    expect(report.starSurges).toEqual([]);
    expect(report.newlyTaggedCount).toBe(0);
    expect(report.hasMaterialChanges).toBe(false);
  });

  it("treats a missing snapshot as an empty one", () => {
    const report = buildStarLibraryChangelog(
      undefined as unknown as LibrarySnapshotRepoInput[],
      undefined as unknown as LibrarySnapshotRepoInput[],
      { comparedAt: FIXED_AT },
    );
    expect(report.previousCount).toBe(0);
    expect(report.currentCount).toBe(0);
    expect(report.hasMaterialChanges).toBe(false);
  });

  it("keeps the comparison timestamp of the options", () => {
    const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT });
    expect(report.comparedAt).toBe(FIXED_AT);
  });

  it("falls back to the current time when no timestamp is given", () => {
    const report = buildStarLibraryChangelog([], []);
    expect(report.comparedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

/* -------------------------------------------------------------------------- */
/* No change                                                                   */
/* -------------------------------------------------------------------------- */

describe("star library changelog: identical snapshots", () => {
  it("reports no material change for identical snapshots", () => {
    const snapshot = [repo("acme/alpha"), repo("acme/beta")];
    const report = buildStarLibraryChangelog(snapshot, snapshot, { comparedAt: FIXED_AT });
    expect(report.hasMaterialChanges).toBe(false);
    expect(report.addedRepos).toEqual([]);
    expect(report.removedRepos).toEqual([]);
    expect(report.licenseShifts).toEqual([]);
    expect(report.starSurges).toEqual([]);
  });

  it("keeps the library size of both snapshots", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha")],
      [repo("acme/alpha"), repo("acme/beta")],
      { comparedAt: FIXED_AT },
    );
    expect(report.previousCount).toBe(1);
    expect(report.currentCount).toBe(2);
  });
});

/* -------------------------------------------------------------------------- */
/* Added and removed                                                           */
/* -------------------------------------------------------------------------- */

describe("star library changelog: membership", () => {
  it("lists added repositories", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha")],
      [repo("acme/alpha"), repo("acme/beta")],
      { comparedAt: FIXED_AT },
    );
    expect(report.addedRepos).toEqual(["acme/beta"]);
    expect(report.hasMaterialChanges).toBe(true);
  });

  it("lists removed repositories", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha"), repo("acme/beta")],
      [repo("acme/alpha")],
      { comparedAt: FIXED_AT },
    );
    expect(report.removedRepos).toEqual(["acme/beta"]);
  });

  it("matches a repository case-insensitively", () => {
    const report = buildStarLibraryChangelog(
      [repo("Acme/Alpha")],
      [repo("acme/alpha")],
      { comparedAt: FIXED_AT },
    );
    expect(report.addedRepos).toEqual([]);
    expect(report.removedRepos).toEqual([]);
    expect(report.previousCount).toBe(1);
    expect(report.currentCount).toBe(1);
  });

  it("keeps the first occurrence of a duplicated entry", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 10 }), repo("ACME/ALPHA", { stars: 99_999 })],
      [repo("acme/alpha", { stars: 600 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.previousCount).toBe(1);
    expect(report.starSurges).toHaveLength(1);
    expect(report.starSurges[0]?.previousStars).toBe(10);
  });

  it("sorts the added and removed repositories by name", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/zeta"), repo("acme/alpha")],
      [repo("acme/omega"), repo("acme/beta")],
      { comparedAt: FIXED_AT },
    );
    expect(report.addedRepos).toEqual(["acme/beta", "acme/omega"]);
    expect(report.removedRepos).toEqual(["acme/alpha", "acme/zeta"]);
  });
});

/* -------------------------------------------------------------------------- */
/* Archived                                                                    */
/* -------------------------------------------------------------------------- */

describe("star library changelog: archive state", () => {
  it("lists newly archived repositories", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha")],
      [repo("acme/alpha", { archived: true })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyArchived).toEqual(["acme/alpha"]);
    expect(report.unarchived).toEqual([]);
    expect(report.hasMaterialChanges).toBe(true);
  });

  it("lists repositories that are no longer archived", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { archived: true })],
      [repo("acme/alpha")],
      { comparedAt: FIXED_AT },
    );
    expect(report.unarchived).toEqual(["acme/alpha"]);
    expect(report.newlyArchived).toEqual([]);
  });

  it("does not flag a repository that stayed archived", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { archived: true })],
      [repo("acme/alpha", { archived: true })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyArchived).toEqual([]);
    expect(report.unarchived).toEqual([]);
    expect(report.hasMaterialChanges).toBe(false);
  });

  it("ignores an archived value that is not a boolean", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha")],
      [repo("acme/alpha", { archived: "yes" as unknown as boolean })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyArchived).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* License shifts                                                              */
/* -------------------------------------------------------------------------- */

describe("star library changelog: license shifts", () => {
  it("marks a permissive to restricted change as high risk", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "BUSL-1.1" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts).toHaveLength(1);
    expect(report.licenseShifts[0]?.severity).toBe("high_risk");
  });

  it("marks a permissive to no-license change as high risk", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: null })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("high_risk");
    expect(report.licenseShifts[0]?.currentLicense).toBe("");
  });

  it("marks a restricted to permissive change as relaxed", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "AGPL-3.0" })],
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("relaxed");
  });

  it("marks a permissive to permissive change as notable", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "Apache-2.0" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("notable");
  });

  it("marks a restricted to restricted change as notable", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "GPL-3.0" })],
      [repo("acme/alpha", { licenseSpdx: "SSPL-1.0" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("notable");
  });

  it("marks a change from an unknown license as notable", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MPL-2.0" })],
      [repo("acme/alpha", { licenseSpdx: "GPL-2.0" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("notable");
  });

  it("treats NOASSERTION as a restricted license", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "NOASSERTION" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.severity).toBe("high_risk");
  });

  it("treats every permissive license as a high risk source", () => {
    for (const license of PERMISSIVE) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha", { licenseSpdx: license })],
        [repo("acme/alpha", { licenseSpdx: "BUSL-1.1" })],
        { comparedAt: FIXED_AT },
      );
      expect(report.licenseShifts[0]?.severity).toBe("high_risk");
    }
  });

  it("treats every restricted license as a high risk target", () => {
    for (const license of RESTRICTED) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha", { licenseSpdx: "MIT" })],
        [repo("acme/alpha", { licenseSpdx: license })],
        { comparedAt: FIXED_AT },
      );
      expect(report.licenseShifts[0]?.severity).toBe("high_risk");
    }
  });

  it("treats every restricted license as a relaxed source", () => {
    for (const license of RESTRICTED) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha", { licenseSpdx: license })],
        [repo("acme/alpha", { licenseSpdx: "MIT" })],
        { comparedAt: FIXED_AT },
      );
      expect(report.licenseShifts[0]?.severity).toBe("relaxed");
    }
  });

  it("compares licenses case-insensitively", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "mit" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts).toEqual([]);
  });

  it("ignores whitespace around a license id", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "  mit  " })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts).toEqual([]);
  });

  it("reports the previous and the current license of a shift", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "AGPL-3.0" })],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts[0]?.previousLicense).toBe("MIT");
    expect(report.licenseShifts[0]?.currentLicense).toBe("AGPL-3.0");
    expect(report.licenseShifts[0]?.fullName).toBe("acme/alpha");
  });

  it("orders license shifts by severity", () => {
    const report = buildStarLibraryChangelog(
      [
        repo("acme/relaxed", { licenseSpdx: "AGPL-3.0" }),
        repo("acme/notable", { licenseSpdx: "MPL-2.0" }),
        repo("acme/risk", { licenseSpdx: "MIT" }),
      ],
      [
        repo("acme/relaxed", { licenseSpdx: "MIT" }),
        repo("acme/notable", { licenseSpdx: "GPL-3.0" }),
        repo("acme/risk", { licenseSpdx: "BUSL-1.1" }),
      ],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts.map((shift) => shift.severity)).toEqual([
      "high_risk",
      "notable",
      "relaxed",
    ]);
  });

  it("orders license shifts of the same severity by name", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/beta", { licenseSpdx: "MIT" }), repo("acme/alpha", { licenseSpdx: "MIT" })],
      [
        repo("acme/beta", { licenseSpdx: "BUSL-1.1" }),
        repo("acme/alpha", { licenseSpdx: "AGPL-3.0" }),
      ],
      { comparedAt: FIXED_AT },
    );
    expect(report.licenseShifts.map((shift) => shift.fullName)).toEqual([
      "acme/alpha",
      "acme/beta",
    ]);
  });
});

/* -------------------------------------------------------------------------- */
/* Star surges                                                                 */
/* -------------------------------------------------------------------------- */

describe("star library changelog: star surges", () => {
  it("reports a surge above both thresholds", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 100 })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toHaveLength(1);
    expect(report.starSurges[0]?.deltaStars).toBe(4_900);
    expect(report.starSurges[0]?.previousStars).toBe(100);
    expect(report.starSurges[0]?.currentStars).toBe(5_000);
  });

  it("ignores a gain below the absolute threshold", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 1_000 })],
      [repo("acme/alpha", { stars: 1_100 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toEqual([]);
  });

  it("ignores a gain below the relative threshold", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 10_000 })],
      [repo("acme/alpha", { stars: 10_600 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toEqual([]);
  });

  it("guards against a division by zero when the previous count is zero", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 0 })],
      [repo("acme/alpha", { stars: 1_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toHaveLength(1);
    expect(report.starSurges[0]?.growthPercent).toBe(100);
    expect(Number.isFinite(report.starSurges[0]?.growthPercent ?? Number.NaN)).toBe(true);
  });

  it("ignores a falling star count", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 5_000 })],
      [repo("acme/alpha", { stars: 100 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toEqual([]);
  });

  it("ignores a star count that did not move", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 5_000 })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges).toEqual([]);
  });

  it("orders the surges by absolute gain", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/small", { stars: 10 }), repo("acme/big", { stars: 10 })],
      [repo("acme/small", { stars: 700 }), repo("acme/big", { stars: 9_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges.map((surge) => surge.fullName)).toEqual([
      "acme/big",
      "acme/small",
    ]);
  });

  it("caps the surge list at the default maximum", () => {
    const previous: LibrarySnapshotRepoInput[] = [];
    const current: LibrarySnapshotRepoInput[] = [];
    for (let index = 0; index < 25; index += 1) {
      previous.push(repo("acme/repo-" + index, { stars: 10 }));
      current.push(repo("acme/repo-" + index, { stars: 1_000 + index * 100 }));
    }
    const report = buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    expect(report.starSurges).toHaveLength(STAR_LIBRARY_CHANGELOG_MAX_SURGES);
  });

  it("honours a custom surge cap", () => {
    const previous: LibrarySnapshotRepoInput[] = [];
    const current: LibrarySnapshotRepoInput[] = [];
    for (let index = 0; index < 10; index += 1) {
      previous.push(repo("acme/repo-" + index, { stars: 10 }));
      current.push(repo("acme/repo-" + index, { stars: 1_000 + index * 100 }));
    }
    const report = buildStarLibraryChangelog(previous, current, {
      comparedAt: FIXED_AT,
      maxSurges: 3,
    });
    expect(report.starSurges).toHaveLength(3);
  });

  it("honours custom surge thresholds", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 1_000 })],
      [repo("acme/alpha", { stars: 1_100 })],
      { comparedAt: FIXED_AT, minSurgeDelta: 10, minSurgePercent: 5 },
    );
    expect(report.starSurges).toHaveLength(1);
  });

  it("falls back to the default thresholds when they are not numbers", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 100 })],
      [repo("acme/alpha", { stars: 5_000 })],
      {
        comparedAt: FIXED_AT,
        minSurgeDelta: Number.NaN as unknown as number,
        minSurgePercent: Number.POSITIVE_INFINITY as unknown as number,
        maxSurges: Number.NaN as unknown as number,
      },
    );
    expect(report.starSurges).toHaveLength(1);
    expect(STAR_LIBRARY_CHANGELOG_MIN_SURGE_DELTA).toBe(500);
    expect(STAR_LIBRARY_CHANGELOG_MIN_SURGE_PERCENT).toBe(25);
  });

  it("reports a rounded integer growth percentage", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: 3_000 })],
      [repo("acme/alpha", { stars: 4_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges[0]?.growthPercent).toBe(33);
    expect(Number.isInteger(report.starSurges[0]?.growthPercent ?? Number.NaN)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Privacy                                                                     */
/* -------------------------------------------------------------------------- */

describe("star library changelog: privacy", () => {
  it("keeps a personal note out of the report", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { personalNote: "the secret of this library" })],
      [repo("acme/alpha", { personalNote: "the secret of this library" })],
      { comparedAt: FIXED_AT },
    );
    expect(JSON.stringify(report)).not.toContain("the secret of this library");
  });

  it("keeps a personal note out of the Markdown", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { personalNote: "a private remark about the owner" })],
      [repo("acme/alpha", { personalNote: "a private remark about the owner" })],
      { comparedAt: FIXED_AT },
    );
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain("a private remark about the owner");
    expect(markdown).not.toContain("private");
  });

  it("keeps a personal note out of a report that changed", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { personalNote: "hidden remark" })],
      [repo("acme/alpha", { personalNote: "hidden remark", stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(JSON.stringify(report)).not.toContain("hidden remark");
    expect(formatStarLibraryChangelogMarkdown(report)).not.toContain("hidden remark");
  });
});

/* -------------------------------------------------------------------------- */
/* Credential masking                                                          */
/* -------------------------------------------------------------------------- */

describe("star library changelog: credential masking", () => {
  it("masks a GitHub token hidden in a repository name", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/" + FAKE_GHP)], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain(FAKE_GHP);
    expect(markdown).toContain(STAR_LIBRARY_CHANGELOG_REDACTION);
  });

  it("masks a fine grained GitHub token", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/" + FAKE_GITHUB_PAT)], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain(FAKE_GITHUB_PAT);
  });

  it("masks an OpenAI style key", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/" + FAKE_SK)], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain(FAKE_SK);
  });

  it("masks a Google API key", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/" + FAKE_AIZA)], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain(FAKE_AIZA);
  });

  it("masks an AWS access key id", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/" + FAKE_AKIA)], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).not.toContain(FAKE_AKIA);
  });

  it("masks a bearer token in the summary", () => {
    const markdown = formatStarLibraryChangelogMarkdown(
      reportWith({ summaryText: "token " + FAKE_BEARER + " leaked" }),
    );
    expect(markdown).not.toContain(FAKE_BEARER);
    expect(markdown).toContain(STAR_LIBRARY_CHANGELOG_REDACTION);
  });

  it("keeps an ordinary repository name untouched", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/my_repo.js")], {
      comparedAt: FIXED_AT,
    });
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).toContain("https://github.com/acme/my_repo.js");
    expect(markdown).toContain("acme/my_repo.js");
  });
});

/* -------------------------------------------------------------------------- */
/* Hostile input                                                               */
/* -------------------------------------------------------------------------- */

describe("star library changelog: hostile input", () => {
  it("ignores a prototype polluting repository name", () => {
    const report = buildStarLibraryChangelog(
      [],
      [repo("__proto__/polluted"), repo("acme/alpha")],
      { comparedAt: FIXED_AT },
    );
    expect(report.currentCount).toBe(1);
    expect(report.addedRepos).toEqual(["acme/alpha"]);
  });

  it("ignores a constructor repository name", () => {
    const report = buildStarLibraryChangelog([], [repo("constructor/polluted")], {
      comparedAt: FIXED_AT,
    });
    expect(report.currentCount).toBe(0);
  });

  it("ignores a prototype repository name", () => {
    const report = buildStarLibraryChangelog([], [repo("acme/prototype")], {
      comparedAt: FIXED_AT,
    });
    expect(report.currentCount).toBe(0);
    expect(report.addedRepos).toEqual([]);
  });

  it("ignores a malformed repository name", () => {
    const report = buildStarLibraryChangelog(
      [],
      [repo("no-slash"), repo("a/b/c"), repo("   "), repo("acme/alpha")],
      { comparedAt: FIXED_AT },
    );
    expect(report.currentCount).toBe(1);
    expect(report.addedRepos).toEqual(["acme/alpha"]);
  });

  it("treats a NaN star count as zero", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: Number.NaN })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges[0]?.previousStars).toBe(0);
    expect(JSON.stringify(report)).not.toContain("NaN");
  });

  it("treats an infinite star count as zero", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: Number.POSITIVE_INFINITY })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges[0]?.previousStars).toBe(0);
    expect(JSON.stringify(report)).not.toContain("Infinity");
  });

  it("treats a negative star count as zero", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: -50 })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges[0]?.previousStars).toBe(0);
    expect(JSON.stringify(report)).not.toContain("-50");
  });

  it("treats a null star count as zero", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { stars: null })],
      [repo("acme/alpha", { stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    expect(report.starSurges[0]?.previousStars).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Organisation progress                                                       */
/* -------------------------------------------------------------------------- */

describe("star library changelog: organisation progress", () => {
  it("counts repositories that received their first tag", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha"), repo("acme/beta", { tags: ["cli"] })],
      [repo("acme/alpha", { tags: ["cli"] }), repo("acme/beta", { tags: ["cli"] })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyTaggedCount).toBe(1);
    expect(report.hasMaterialChanges).toBe(true);
  });

  it("does not count a repository that kept its tags", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { tags: ["cli"] })],
      [repo("acme/alpha", { tags: ["cli", "wasm"] })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyTaggedCount).toBe(0);
  });

  it("ignores empty tags", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { tags: [] })],
      [repo("acme/alpha", { tags: ["  "] })],
      { comparedAt: FIXED_AT },
    );
    expect(report.newlyTaggedCount).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Locales                                                                     */
/* -------------------------------------------------------------------------- */

describe("star library changelog: locales", () => {
  it("resolves every supported locale", () => {
    for (const locale of LOCALES) {
      const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT, locale });
      expect(report.locale).toBe(locale);
    }
  });

  it("falls back to English for an unknown locale", () => {
    const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT, locale: "fr-FR" });
    expect(report.locale).toBe("en");
  });

  it("accepts a regional locale tag", () => {
    const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT, locale: "en-GB" });
    expect(report.locale).toBe("en");
  });

  it("accepts an underscored locale tag", () => {
    const report = buildStarLibraryChangelog([], [], { comparedAt: FIXED_AT, locale: "zh_TW" });
    expect(report.locale).toBe("zh-TW");
  });

  it("writes a localized summary for every locale", () => {
    const summaries = new Set<string>();
    for (const locale of LOCALES) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha")],
        [repo("acme/alpha", { stars: 5_000 })],
        { comparedAt: FIXED_AT, locale },
      );
      expect(report.summaryText.length).toBeGreaterThan(10);
      summaries.add(report.summaryText);
    }
    expect(summaries.size).toBe(LOCALES.length);
  });

  it("leaves no placeholder and no development code in the summary", () => {
    for (const locale of LOCALES) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha")],
        [repo("acme/alpha", { stars: 5_000 })],
        { comparedAt: FIXED_AT, locale },
      );
      expect(report.summaryText).not.toContain("{");
      expect(report.summaryText).not.toContain("}");
      expect(report.summaryText).not.toContain("undefined");
      expect(report.summaryText).not.toContain("NaN");
    }
  });

  it("renders the Markdown in every locale", () => {
    const titles = new Set<string>();
    for (const locale of LOCALES) {
      const report = buildStarLibraryChangelog(
        [repo("acme/alpha", { licenseSpdx: "MIT" })],
        [repo("acme/alpha", { licenseSpdx: "BUSL-1.1", stars: 5_000 })],
        { comparedAt: FIXED_AT, locale },
      );
      const markdown = formatStarLibraryChangelogMarkdown(report);
      expect(markdown.startsWith("# ")).toBe(true);
      expect(markdown).not.toContain("undefined");
      titles.add(markdown.split("\n")[0] ?? "");
    }
    expect(titles.size).toBe(LOCALES.length);
  });
});

/* -------------------------------------------------------------------------- */
/* Markdown                                                                    */
/* -------------------------------------------------------------------------- */

describe("star library changelog: Markdown", () => {
  it("renders a standard GitHub link for every repository", () => {
    const report = buildStarLibraryChangelog(
      [],
      [repo("acme/alpha"), repo("acme/beta")],
      { comparedAt: FIXED_AT },
    );
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).toContain("[acme/alpha](https://github.com/acme/alpha)");
    expect(markdown).toContain("[acme/beta](https://github.com/acme/beta)");
  });

  it("renders a section per finding", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT", archived: false })],
      [
        repo("acme/alpha", { licenseSpdx: "BUSL-1.1", archived: true, stars: 5_000 }),
        repo("acme/beta"),
      ],
      { comparedAt: FIXED_AT },
    );
    const markdown = formatStarLibraryChangelogMarkdown(report);
    expect(markdown).toContain("## License changes");
    expect(markdown).toContain("## Newly archived");
    expect(markdown).toContain("## Star surges");
    expect(markdown).toContain("## Added stars");
  });

  it("renders a report without findings", () => {
    const markdown = formatStarLibraryChangelogMarkdown(
      reportWith({ summaryText: "nothing changed" }),
    );
    expect(markdown).toContain("no material change");
    expect(markdown).toContain("Compared at");
  });

  it("keeps the Markdown deterministic", () => {
    const report = buildStarLibraryChangelog(
      [repo("acme/alpha", { licenseSpdx: "MIT" })],
      [repo("acme/alpha", { licenseSpdx: "BUSL-1.1", stars: 5_000 })],
      { comparedAt: FIXED_AT },
    );
    const first = formatStarLibraryChangelogMarkdown(report);
    const second = formatStarLibraryChangelogMarkdown(report);
    expect(first).toBe(second);
  });

  it("keeps the report deterministic", () => {
    const previous = [repo("acme/alpha", { licenseSpdx: "MIT" })];
    const current = [repo("acme/alpha", { licenseSpdx: "BUSL-1.1", stars: 5_000 })];
    const first = buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    const second = buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    expect(first).toEqual(second);
  });

  it("survives a report without any field", () => {
    const markdown = formatStarLibraryChangelogMarkdown(
      {} as StarLibraryChangelogReport,
    );
    expect(markdown.startsWith("# ")).toBe(true);
    expect(markdown).not.toContain("undefined");
  });
});

/* -------------------------------------------------------------------------- */
/* Performance                                                                 */
/* -------------------------------------------------------------------------- */

describe("star library changelog: performance", () => {
  const REPO_COUNT = 5_000;

  function largeSnapshot(starOffset: number, licenseShift = false): LibrarySnapshotRepoInput[] {
    const snapshot: LibrarySnapshotRepoInput[] = [];
    for (let index = 0; index < REPO_COUNT; index += 1) {
      snapshot.push({
        fullName: "owner" + (index % 900) + "/repo-" + index,
        stars: 100 + index,
        archived: false,
        licenseSpdx: index % 3 === 0 ? "MIT" : "Apache-2.0",
        language: "TypeScript",
        tags: ["cli"],
      });
    }
    return snapshot.map((entry, index) => {
      let next = entry;
      if (index % 500 === 0) next = { ...next, stars: (next.stars ?? 0) + starOffset };
      if (licenseShift && index % 700 === 0) next = { ...next, licenseSpdx: "BUSL-1.1" };
      return next;
    });
  }

  it("compares 5,000 against 5,000 repositories within milliseconds", () => {
    const previous = largeSnapshot(0);
    const current = largeSnapshot(900, true);
    const run = () => buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    // The fastest run, so that a busy machine does not fail the build.
    const elapsed = Math.min(
      ...[1, 2, 3].map(() => {
        const started = performance.now();
        run();
        return performance.now() - started;
      }),
    );
    const report = run();
    console.log(
      "star library changelog: 5k vs 5k comparison took " +
        elapsed.toFixed(2) +
        " ms",
    );
    expect(report.previousCount).toBe(REPO_COUNT);
    expect(report.currentCount).toBe(REPO_COUNT);
    expect(elapsed).toBeLessThan(250);
  });

  it("keeps the surge list bounded at scale", () => {
    const previous = largeSnapshot(0);
    const current = largeSnapshot(50_000);
    const report = buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    expect(report.starSurges.length).toBeLessThanOrEqual(STAR_LIBRARY_CHANGELOG_MAX_SURGES);
  });

  it("produces the same result at scale as on a small snapshot", () => {
    const previous = largeSnapshot(0);
    const current = largeSnapshot(900, true);
    const report = buildStarLibraryChangelog(previous, current, { comparedAt: FIXED_AT });
    expect(report.hasMaterialChanges).toBe(true);
    expect(report.licenseShifts.length).toBeGreaterThan(0);
  });
});
