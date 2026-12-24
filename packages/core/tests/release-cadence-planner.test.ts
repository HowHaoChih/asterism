import { describe, expect, it } from "vitest";
import {
  analyzeReleaseCadence,
  formatWeeklyUpgradeBriefMarkdown,
  type ReleaseCadenceOptions,
  type ReleaseHistoryEntryInput,
  type RepoReleaseSeriesInput,
  type WeeklyUpgradeBriefReport,
} from "../src/releaseCadencePlanner.ts";

const NOW = new Date("2026-06-01T00:00:00.000Z");
const DAY = 86_400_000;

const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString();

const release = (
  tagName: string,
  days: number,
  extra: Partial<ReleaseHistoryEntryInput> = {},
): ReleaseHistoryEntryInput => ({ tagName, publishedAt: daysAgo(days), ...extra });

const repo = (
  fullName: string,
  releases: readonly ReleaseHistoryEntryInput[],
  extra: Partial<RepoReleaseSeriesInput> = {},
): RepoReleaseSeriesInput => ({ fullName, releases, ...extra });

const analyze = (
  repos: readonly RepoReleaseSeriesInput[],
  options: ReleaseCadenceOptions = {},
): WeeklyUpgradeBriefReport =>
  analyzeReleaseCadence(repos, { locale: "en", now: NOW, ...options });

const only = (report: WeeklyUpgradeBriefReport) => {
  expect(report.profiles).toHaveLength(1);
  return report.profiles[0];
};

// Fake credentials, assembled at runtime so no push protection ever sees a real looking token.
const FAKE_GITHUB = ["ghp_", "a1B2c3D4e5F6g7H8i9J0k1L2"].join("");
const FAKE_FINE_GRAINED = ["github_pat_", "11ABCDEFG0abcdefghijklmnopqrstuv"].join("");
const FAKE_OPENAI = ["sk-", "aaaaaaaaaaaaaaaabbbb"].join("");
const FAKE_GOOGLE = ["AIza", "SyA1234567890abcdefghijklmnopqrstuv"].join("");
const FAKE_AWS = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const FAKE_BEARER = ["Bearer ", "abcdefghijklmnop1234"].join("");

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

// ---------------------------------------------------------------------------

describe("empty and malformed input", () => {
  it("reports nothing for an empty list", () => {
    const report = analyze([]);
    expect(report.totalRepos).toBe(0);
    expect(report.profiles).toEqual([]);
    expect(report.urgentSecurityRepos).toEqual([]);
    expect(report.majorUpgradeRepos).toEqual([]);
    expect(report.staleAuditRepos).toEqual([]);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("keeps all five cadence counters even without repositories", () => {
    const report = analyze([]);
    expect(Object.keys(report.cadenceCounts).sort()).toEqual([
      "rapid",
      "regular",
      "seasonal",
      "sporadic",
      "stale",
    ]);
    expect(Object.values(report.cadenceCounts).every((count) => count === 0)).toBe(true);
  });

  it("ignores repositories without a usable name", () => {
    const report = analyze([
      repo("", []),
      repo("   ", []),
      repo("no-slash", []),
      repo("a/b/c", []),
      repo("owner/", []),
      repo("/repo", []),
      repo("own er/repo", []),
      repo("owner/re po", []),
    ]);
    expect(report.totalRepos).toBe(0);
  });

  it("counts a repository once when the name differs in case", () => {
    const report = analyze([repo("Owner/Repo", [release("v1.0.0", 5)]), repo("owner/repo", [])]);
    expect(report.totalRepos).toBe(1);
    expect(report.profiles[0].fullName).toBe("Owner/Repo");
  });

  it("keeps a repository called __proto__ out of the prototype chain", () => {
    const report = analyze([repo("__proto__/x", [release("v1.0.0", 5)])]);
    expect(report.totalRepos).toBe(1);
    expect(report.profiles[0].fullName).toBe("__proto__/x");
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it("handles constructor and prototype as ordinary names", () => {
    const report = analyze([
      repo("constructor/x", [release("v1.0.0", 5)]),
      repo("prototype/x", [release("v1.0.0", 5)]),
    ]);
    expect(report.totalRepos).toBe(2);
    expect(report.profiles.map((profile) => profile.fullName).sort()).toEqual([
      "constructor/x",
      "prototype/x",
    ]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it("ignores entries that are not objects", () => {
    const report = analyzeReleaseCadence(
      [null, undefined, 42, "nope", { fullName: "acme/tool", releases: [] }] as never,
      { locale: "en", now: NOW },
    );
    expect(report.totalRepos).toBe(1);
    expect(report.profiles[0].fullName).toBe("acme/tool");
  });

  it("survives a repository without a release list", () => {
    const report = analyzeReleaseCadence([{ fullName: "acme/tool" }] as never, {
      locale: "en",
      now: NOW,
    });
    expect(report.totalRepos).toBe(1);
    expect(report.profiles[0].cadenceTier).toBe("stale");
  });
});

// ---------------------------------------------------------------------------

describe("cadence tiers", () => {
  it("calls a seven day project frequent", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 23)])]),
    );
    expect(profile.cadenceTier).toBe("rapid");
    expect(profile.medianIntervalDays).toBe(7);
  });

  it("calls a thirty day project steady", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v1.1.0", 30)])]),
    );
    expect(profile.cadenceTier).toBe("regular");
  });

  it("calls a ninety day project periodic", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 180), release("v1.1.0", 90)])]),
    );
    expect(profile.cadenceTier).toBe("seasonal");
  });

  it("calls a two hundred day project occasional", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 400), release("v1.1.0", 200)])]),
    );
    expect(profile.cadenceTier).toBe("sporadic");
    expect(profile.daysSinceLastRelease).toBe(200);
  });

  it("calls a single stable release occasional", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", 5)])]));
    expect(profile.cadenceTier).toBe("sporadic");
    expect(profile.medianIntervalDays).toBeNull();
  });

  it("calls a project with only prereleases occasional", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v2.0.0-rc.1", 5, { prerelease: true })])]),
    );
    expect(profile.cadenceTier).toBe("sporadic");
    expect(profile.prereleaseCount).toBe(1);
    expect(profile.stableReleaseCount).toBe(0);
  });

  it("calls a project without releases dormant", () => {
    const profile = only(analyze([repo("acme/tool", [])]));
    expect(profile.cadenceTier).toBe("stale");
    expect(profile.latestPublishedAt).toBeNull();
    expect(profile.daysSinceLastRelease).toBeNull();
  });

  it("calls a project that has not shipped for a year dormant", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", 400)])]));
    expect(profile.cadenceTier).toBe("stale");
    expect(profile.priority).toBe("stale_audit");
  });

  it("calls an archived project dormant even when it shipped recently", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 5)], { archived: true })]),
    );
    expect(profile.cadenceTier).toBe("stale");
    expect(profile.archived).toBe(true);
  });

  it("honours a custom stale limit", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 40)])], { staleAfterDays: 30 }),
    );
    expect(profile.cadenceTier).toBe("stale");
  });

  it("keeps a project alive one day before the stale limit", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", 364)])]));
    expect(profile.cadenceTier).toBe("sporadic");
  });
});

// ---------------------------------------------------------------------------

describe("release intervals", () => {
  it("needs two stable releases for a median", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", 5)])]));
    expect(profile.medianIntervalDays).toBeNull();
  });

  it("takes the middle of three gaps", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v1.1.0", 50), release("v1.2.0", 30)])]),
    );
    expect(profile.medianIntervalDays).toBe(15);
    expect(profile.cadenceTier).toBe("regular");
  });

  it("averages the two middle gaps of an even count", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v1.1.0", 50), release("v1.2.0", 20)])]),
    );
    expect(profile.medianIntervalDays).toBe(20);
  });

  it("measures the median in whole days", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 10.6), release("v1.1.0", 0)])]),
    );
    expect(profile.medianIntervalDays).toBe(11);
  });

  it("ignores prereleases when measuring the median", () => {
    const profile = only(
      analyze([
        repo("acme/tool", [
          release("v1.0.0", 100),
          release("v2.0.0-rc.1", 50, { prerelease: true }),
          release("v1.1.0", 0),
        ]),
      ]),
    );
    expect(profile.medianIntervalDays).toBe(100);
  });

  it("estimates the next release from the last stable release", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 0)])]),
    );
    expect(profile.nextExpectedReleaseIso).toBe("2026-07-01T00:00:00.000Z");
  });

  it("estimates no next release for an archived project", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 0)], { archived: true })]),
    );
    expect(profile.nextExpectedReleaseIso).toBeNull();
  });

  it("counts stable and prerelease separately", () => {
    const profile = only(
      analyze([
        repo("acme/tool", [
          release("v1.0.0", 10),
          release("v1.1.0-rc.1", 5, { prerelease: true }),
          release("v1.1.0", 2),
        ]),
      ]),
    );
    expect(profile.stableReleaseCount).toBe(2);
    expect(profile.prereleaseCount).toBe(1);
    expect(profile.latestStableTag).toBe("v1.1.0");
    expect(profile.latestReleaseTag).toBe("v1.1.0");
  });

  it("reads a prerelease from the tag when the flag is missing", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.1.0-beta.2", 5)])]));
    expect(profile.prereleaseCount).toBe(1);
    expect(profile.stableReleaseCount).toBe(0);
  });

  it("sorts releases whatever order they arrive in", () => {
    const ordered = analyze([repo("acme/tool", [release("v1.0.0", 60), release("v1.1.0", 30)])]);
    const reversed = analyze([repo("acme/tool", [release("v1.1.0", 30), release("v1.0.0", 60)])]);
    expect(reversed.profiles[0]).toEqual(ordered.profiles[0]);
  });
});

// ---------------------------------------------------------------------------

describe("semver and major jumps", () => {
  it("flags a major jump against the previous stable release", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v2.0.0", 30)])]),
    );
    expect(profile.majorJumpPending).toBe(true);
    expect(profile.priority).toBe("major_upgrade");
  });

  it("does not count a prerelease as a major jump", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v2.0.0-rc.1", 30)])]),
    );
    expect(profile.majorJumpPending).toBe(false);
    expect(profile.latestStableTag).toBe("v1.0.0");
    expect(profile.latestReleaseTag).toBe("v2.0.0-rc.1");
  });

  it("compares against the tracked version", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v2.0.0", 30)], { currentVersionTag: "v1.0.0" })]),
    );
    expect(profile.majorJumpPending).toBe(true);
  });

  it("does not flag a jump when the tracked version is newer", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v2.0.0", 30)], { currentVersionTag: "v3.0.0" })]),
    );
    expect(profile.majorJumpPending).toBe(false);
  });

  it("falls back to the previous stable release when the tracked version is unreadable", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 60), release("v2.0.0", 30)], { currentVersionTag: "nightly" })]),
    );
    expect(profile.majorJumpPending).toBe(true);
  });

  it("reads a package prefixed version", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("pkg@2.0.0", 30)], { currentVersionTag: "pkg@1.0.0" })]),
    );
    expect(profile.majorJumpPending).toBe(true);
  });

  it("leaves a project without a stable release without a jump", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v2.0.0-rc.1", 5, { prerelease: true })])]),
    );
    expect(profile.majorJumpPending).toBe(false);
  });

  it("treats a breaking release as a major upgrade", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.1.0", 5, { isBreaking: true })])]),
    );
    expect(profile.priority).toBe("major_upgrade");
    expect(profile.majorJumpPending).toBe(false);
  });
});

describe("real release lists", () => {
  it("does not take a fix for an old version line for the latest version", () => {
    const releases = [release("v1.9.5", 50), release("v2.0.0", 30), release("v1.9.6", 10)];
    const profile = only(analyze([repo("acme/tool", releases, { latestTag: "v2.0.0" })]));
    expect(profile).toMatchObject({
      latestStableTag: "v2.0.0",
      latestReleaseTag: "v1.9.6",
      daysSinceLastRelease: 10,
      medianIntervalDays: 20,
      majorJumpPending: true,
    });
    // The next release is counted from the newest one, whatever its version line.
    expect(profile.nextExpectedReleaseIso).toBe(daysAgo(-10));
  });

  it("does not repeat a major jump because of a fix in between", () => {
    const releases = [release("v2.0.0", 60), release("v1.9.6", 40), release("v2.0.1", 20)];
    expect(only(analyze([repo("acme/tool", releases)])).majorJumpPending).toBe(false);
  });

  it("does not call a later minor version a major jump when the list only shows old fixes", () => {
    const releases = [release("v15.5.31", 9), release("v16.5.3", 7)];
    expect(only(analyze([repo("acme/tool", releases)])).majorJumpPending).toBe(false);
    // Someone who tracks the old line still has the jump ahead.
    const tracked = analyze([repo("acme/tool", releases, { currentVersionTag: "v15.5.31" })]);
    expect(only(tracked).majorJumpPending).toBe(true);
  });

  it("does not compare two packages of a monorepo", () => {
    const releases = [release("core@1.4.0", 40), release("cli@9.0.0", 20)];
    expect(only(analyze([repo("acme/mono", releases)])).majorJumpPending).toBe(false);
    const tracked = analyze([repo("acme/mono", releases, { currentVersionTag: "core@1.4.0" })]);
    expect(only(tracked).majorJumpPending).toBe(false);
    const jump = [release("cli@8.0.0", 60), ...releases];
    expect(only(analyze([repo("acme/mono", jump)])).majorJumpPending).toBe(true);
  });

  it("ignores a latest tag that is not in the list", () => {
    const releases = [release("v1.0.0", 60), release("v1.1.0", 30)];
    for (const latestTag of ["v9.9.9", "", null]) {
      expect(only(analyze([repo("acme/tool", releases, { latestTag })])).latestStableTag).toBe("v1.1.0");
    }
  });

  it("needs nothing when the tracked version is the latest, even one without a number", () => {
    const releases = [release("nightly-a", 60), release("nightly-b", 5)];
    expect(only(analyze([repo("acme/tool", releases)])).priority).toBe("routine_update");
    const tracked = analyze([repo("acme/tool", releases, { currentVersionTag: "nightly-b" })]);
    expect(only(tracked).priority).toBeNull();
  });

  it.each([
    [7, 89, "rapid"],
    [7, 90, "stale"],
    [30, 119, "regular"],
    [30, 120, "stale"],
    [90, 359, "seasonal"],
    [90, 360, "stale"],
  ])("a project with an interval of %i days is %3$s after %i days", (interval, days, tier) => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", days + interval), release("v1.1.0", days)])]),
    );
    expect(profile.cadenceTier).toBe(tier);
    expect(profile.priority === "stale_audit").toBe(tier === "stale");
    // Nobody waits for the next release of a project that stopped.
    expect(profile.nextExpectedReleaseIso === null).toBe(tier === "stale");
  });

  it.each(LOCALES)("marks a passed estimate in the Markdown brief (%s)", (locale) => {
    const report = analyze(
      [
        repo("acme/late", [release("v1.0.0", 70), release("v1.1.0", 40)]),
        repo("acme/soon", [release("v1.0.0", 35), release("v1.1.0", 5)]),
      ],
      { locale },
    );
    const row = (name: string) =>
      formatWeeklyUpgradeBriefMarkdown(report).split("\n").find((line) => line.startsWith(`| [${name}]`))!;
    expect(row("acme/late")).toMatch(/\| 30 \| 2026-05-22 \([^)|]+\) \|/);
    expect(row("acme/soon")).toContain("| 30 | 2026-06-26 |");
  });
});

// ---------------------------------------------------------------------------

describe("priorities and buckets", () => {
  it("flags a security advisory as urgent", () => {
    const report = analyze([
      repo("acme/tool", [release("v1.0.1", 3, { isSecurityAdvisory: true })]),
    ]);
    const profile = only(report);
    expect(profile.securityFlagged).toBe(true);
    expect(profile.priority).toBe("urgent_security");
    expect(report.urgentSecurityRepos.map((item) => item.fullName)).toEqual(["acme/tool"]);
  });

  it("puts a security advisory before a major upgrade", () => {
    const report = analyze([
      repo("acme/tool", [
        release("v1.0.0", 60),
        release("v2.0.0", 30, { isSecurityAdvisory: true }),
      ]),
    ]);
    expect(only(report).priority).toBe("urgent_security");
    expect(report.majorUpgradeRepos).toHaveLength(0);
  });

  it("collects the major upgrades", () => {
    const report = analyze([
      repo("acme/one", [release("v1.0.0", 60), release("v2.0.0", 30)]),
      repo("acme/two", [release("v1.0.0", 60), release("v2.0.0", 30)]),
    ]);
    expect(report.majorUpgradeRepos).toHaveLength(2);
    expect(report.profiles[0].priority).toBe("major_upgrade");
  });

  it("collects the stale projects", () => {
    const report = analyze([repo("acme/tool", [release("v1.0.0", 400)])]);
    expect(report.staleAuditRepos).toHaveLength(1);
    expect(report.staleAuditRepos[0].cadenceTier).toBe("stale");
  });

  it("marks a fresh release as a routine update", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", 5)])]));
    expect(profile.priority).toBe("routine_update");
  });

  it("marks a project that is up to date as needing nothing", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 5)], { currentVersionTag: "v1.0.0" })]),
    );
    expect(profile.priority).toBeNull();
  });

  it("marks an overdue release as a routine update", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 190), release("v1.1.0", 100)])]),
    );
    expect(profile.cadenceTier).toBe("seasonal");
    expect(profile.priority).toBe("routine_update");
  });

  it("leaves a project with nothing to do without a priority", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 225), release("v1.1.0", 45)])]),
    );
    expect(profile.daysSinceLastRelease).toBe(45);
    expect(profile.priority).toBeNull();
  });

  it("does not mark an archived project as an upgrade", () => {
    const profile = only(
      analyze([
        repo("acme/tool", [release("v1.0.0", 60), release("v2.0.0", 30)], { archived: true }),
      ]),
    );
    expect(profile.priority).toBe("stale_audit");
  });

  it("keeps a security advisory urgent even for an archived project", () => {
    const profile = only(
      analyze([
        repo("acme/tool", [release("v1.0.1", 3, { isSecurityAdvisory: true })], {
          archived: true,
        }),
      ]),
    );
    expect(profile.priority).toBe("urgent_security");
  });

  it("honours a custom recent window", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 40)])], { recentWindowDays: 60 }),
    );
    expect(profile.priority).toBe("routine_update");
  });
});

// ---------------------------------------------------------------------------

describe("dates", () => {
  it("clamps a release dated in the future to zero days", () => {
    const profile = only(analyze([repo("acme/tool", [release("v1.0.0", -5)])]));
    expect(profile.daysSinceLastRelease).toBe(0);
  });

  it("ignores a release with an unreadable date", () => {
    const profile = only(
      analyze([repo("acme/tool", [{ tagName: "v1.0.0", publishedAt: "not-a-date" }])]),
    );
    expect(profile.stableReleaseCount).toBe(0);
    expect(profile.latestPublishedAt).toBeNull();
    expect(profile.cadenceTier).toBe("stale");
  });

  it("never reports NaN or Infinity", () => {
    const report = analyze([
      repo("acme/tool", [release("v1.0.0", 5), release("v2.0.0", 2)]),
      repo("acme/other", [release("v1.0.0", -3)]),
      repo("acme/third", []),
    ]);
    const json = JSON.stringify(report);
    expect(json).not.toContain("NaN");
    expect(json).not.toContain("Infinity");
    for (const profile of report.profiles) {
      expect(Number.isFinite(profile.daysSinceLastRelease ?? 0)).toBe(true);
      expect(Number.isFinite(profile.medianIntervalDays ?? 0)).toBe(true);
    }
  });

  it("evaluates at the requested moment", () => {
    const report = analyze([]);
    expect(report.evaluatedAt).toBe(NOW.toISOString());
  });

  it("accepts a string as the moment of evaluation", () => {
    const report = analyzeReleaseCadence([repo("acme/tool", [release("v1.0.0", 5)])], {
      locale: "en",
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(report.evaluatedAt).toBe("2026-06-01T00:00:00.000Z");
    expect(report.profiles[0].daysSinceLastRelease).toBe(5);
  });
});

// ---------------------------------------------------------------------------

describe("locale", () => {
  it("defaults to English", () => {
    expect(analyzeReleaseCadence([], {}).locale).toBe("en");
  });

  it("falls back to English for an unknown locale", () => {
    expect(analyzeReleaseCadence([], { locale: "fr" }).locale).toBe("en");
    expect(analyzeReleaseCadence([], { locale: "" }).locale).toBe("en");
  });

  it("labels the tiers in every language without repeating the internal code", () => {
    const labels = new Set<string>();
    for (const locale of LOCALES) {
      const profile = only(
        analyze([repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 23)])], { locale }),
      );
      expect(profile.cadenceTier).toBe("rapid");
      expect(profile.cadenceLabel.length).toBeGreaterThan(0);
      expect(profile.cadenceLabel.toLowerCase()).not.toContain("rapid");
      labels.add(profile.cadenceLabel);
    }
    expect(labels.size).toBe(LOCALES.length);
  });

  it("keeps the summary free of internal codes", () => {
    for (const locale of LOCALES) {
      const report = analyze(
        [
          repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 23)]),
          repo("acme/other", [release("v1.0.0", 400)]),
        ],
        { locale },
      );
      expect(report.summaryText).not.toMatch(
        /rapid|regular|seasonal|sporadic|stale|urgent_security|major_upgrade|routine_update|stale_audit/i,
      );
      expect(report.summaryText.length).toBeGreaterThan(10);
    }
  });

  it("writes a Chinese summary in Chinese", () => {
    const report = analyze([repo("acme/tool", [release("v1.0.0", 5)])], { locale: "zh-TW" });
    expect(report.summaryText).toContain("本週檢視 1 個專案");
    expect(report.summaryText).not.toMatch(/[A-Za-z]/);
  });

  it("writes a Japanese summary in Japanese", () => {
    const report = analyze([repo("acme/tool", [release("v1.0.0", 5)])], { locale: "ja" });
    expect(report.summaryText).toContain("1 件のリポジトリ");
  });

  it("writes a Korean summary in Korean", () => {
    const report = analyze([repo("acme/tool", [release("v1.0.0", 5)])], { locale: "ko" });
    expect(report.summaryText).toContain("1개 저장소");
  });
});

// ---------------------------------------------------------------------------

describe("report shape", () => {
  it("keeps the counters consistent", () => {
    const report = analyze([
      repo("acme/one", [release("v1.0.0", 30), release("v1.1.0", 23)]),
      repo("acme/two", [release("v1.0.0", 60), release("v1.1.0", 30)]),
      repo("acme/three", [release("v1.0.0", 400)]),
    ]);
    const total = Object.values(report.cadenceCounts).reduce((sum, count) => sum + count, 0);
    expect(total).toBe(report.totalRepos);
    expect(report.cadenceCounts.rapid).toBe(1);
    expect(report.cadenceCounts.regular).toBe(1);
    expect(report.cadenceCounts.stale).toBe(1);
  });

  it("puts the urgent work first", () => {
    const report = analyze([
      repo("acme/quiet", [release("v1.0.0", 400)]),
      repo("acme/urgent", [release("v1.0.1", 3, { isSecurityAdvisory: true })]),
    ]);
    expect(report.profiles[0].fullName).toBe("acme/urgent");
  });

  it("keeps the language of the report", () => {
    const report = analyze([repo("acme/tool", [release("v1.0.0", 5)])], { locale: "zh-CN" });
    expect(report.locale).toBe("zh-CN");
    expect(report.profiles[0].cadenceLabel).toBe("零星发布");
  });

  it("records the language of a repository", () => {
    const profile = only(
      analyze([repo("acme/tool", [release("v1.0.0", 5)], { language: "TypeScript" })]),
    );
    expect(profile.language).toBe("TypeScript");
  });
});

// ---------------------------------------------------------------------------

describe("markdown export", () => {
  const brief = (options: ReleaseCadenceOptions = {}) =>
    formatWeeklyUpgradeBriefMarkdown(
      analyze(
        [
          repo("acme/tool", [release("v1.0.0", 30), release("v1.1.0", 23)]),
          repo("acme/urgent", [release("v1.0.1", 3, { isSecurityAdvisory: true })]),
          repo("acme/quiet", [release("v1.0.0", 400)]),
        ],
        options,
      ),
    );

  it("renders a title, a summary and a table", () => {
    const md = brief();
    expect(md.startsWith("# ")).toBe(true);
    expect(md).toContain("| Repository |");
    expect(md).toContain("acme/tool");
  });

  it("links only to the repository page", () => {
    const urls = brief().match(/https?:\/\/[^\s)]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/);
    }
  });

  it("prints one row per repository", () => {
    const rows = brief()
      .split("\n")
      .filter((line) => line.startsWith("| ["));
    expect(rows).toHaveLength(3);
  });

  it("masks a GitHub token in a tag name", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([repo("acme/tool", [release(FAKE_GITHUB, 5)])]),
    );
    expect(md).not.toContain("a1B2c3D4e5F6g7H8i9J0k1L2");
    expect(md).not.toContain("ghp_");
  });

  it("masks a fine grained token, a model key, a Google key, an AWS key and a bearer token", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([
        repo("acme/tool", [
          release(FAKE_FINE_GRAINED, 5),
          release(FAKE_OPENAI, 4),
          release(FAKE_GOOGLE, 3),
          release(FAKE_AWS, 2),
          release(FAKE_BEARER, 1),
        ]),
      ]),
    );
    expect(md).not.toContain("11ABCDEFG0abcdefghijklmnopqrstuv");
    expect(md).not.toContain("aaaaaaaaaaaaaaaabbbb");
    expect(md).not.toContain("SyA1234567890abcdefghijklmnopqrstuv");
    expect(md).not.toContain("IOSFODNN7EXAMPLE");
    expect(md).not.toContain("abcdefghijklmnop1234");
  });

  it("masks a credential hidden in the language", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([repo("acme/tool", [release("v1.0.1", 3, { isSecurityAdvisory: true })], {
        language: FAKE_GITHUB,
      })]),
    );
    expect(md).not.toContain("a1B2c3D4e5F6g7H8i9J0k1L2");
  });

  it("escapes a script tag in untrusted text", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([repo("acme/tool", [release("<script>alert(1)</script>", 5)])]),
    );
    expect(md).not.toContain("<script");
    expect(md).not.toContain("</script");
    expect(md).toContain("&lt;script&gt;");
  });

  it("escapes a pipe so a cell cannot break the table", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([repo("acme/tool", [release("v1.0.0|x", 5)])]),
    );
    expect(md).toContain("v1.0.0\\|x");
    expect(md).not.toContain("v1.0.0|x");
  });

  it("breaks up a foreign scheme so only repository links survive", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(
      analyze([repo("acme/tool", [release("https://elsewhere.example/x", 5)])]),
    );
    expect(md).not.toContain("://elsewhere");
  });

  it("prints no internal code", () => {
    const md = brief();
    expect(md).not.toMatch(
      /rapid|regular|seasonal|sporadic|stale|urgent_security|major_upgrade|routine_update|stale_audit/i,
    );
  });

  it("renders an empty report without crashing", () => {
    const md = formatWeeklyUpgradeBriefMarkdown(analyze([]));
    expect(md.startsWith("# ")).toBe(true);
    expect(md).toContain("No repository has a release history to analyze yet.");
  });

  it("renders a localized title for every language", () => {
    const titles = new Set<string>();
    for (const locale of LOCALES) {
      const md = brief({ locale });
      const title = md.split("\n")[0];
      expect(title.length).toBeGreaterThan(1);
      titles.add(title);
    }
    expect(titles.size).toBe(LOCALES.length);
  });

  it("lists the urgent repositories in their own section", () => {
    const md = brief();
    expect(md).toContain("## Urgent security updates");
    expect(md).toContain("https://github.com/acme/urgent");
  });

  it("lists the stale projects in their own section", () => {
    const md = brief();
    expect(md).toContain("## Projects to audit");
  });
});

// ---------------------------------------------------------------------------

describe("performance", () => {
  it("analyzes 2000 repositories with 10000 releases in milliseconds", () => {
    const repos: RepoReleaseSeriesInput[] = [];
    for (let i = 0; i < 2000; i += 1) {
      repos.push(
        repo(`acme/repo-${i}`, [
          release("v1.0.0", 100),
          release("v1.1.0", 80),
          release("v1.2.0", 60),
          release("v1.3.0", 40),
          release("v1.4.0", 20),
        ]),
      );
    }
    expect(repos).toHaveLength(2000);
    expect(repos.reduce((sum, item) => sum + item.releases.length, 0)).toBe(10000);

    const started = performance.now();
    const report = analyzeReleaseCadence(repos, { locale: "en", now: NOW });
    const elapsed = performance.now() - started;

    console.log(`release cadence: 2000 repositories / 10000 releases in ${elapsed.toFixed(1)} ms`);
    expect(report.totalRepos).toBe(2000);
    expect(elapsed).toBeLessThan(250);
  });
});
