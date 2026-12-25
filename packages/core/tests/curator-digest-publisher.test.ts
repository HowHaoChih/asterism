import { describe, expect, it } from "vitest";
import {
  buildCuratorDigest,
  renderCuratorDigest,
  getDigestCopy,
  isValidDigestFullName,
  isValidDigestHandle,
  digestRepoUrl,
  parseDigestDate,
  sanitizeDigestText,
  redactCuratorDigestSecrets,
  escapeDigestMarkdown,
  escapeDigestChat,
  toDigestPlainText,
  CURATOR_DIGEST_REDACTION,
  DIGEST_FORMATS,
  DIGEST_WINDOW_DAYS,
  type CuratorDigestOptions,
  type CuratorDigestReport,
  type DigestFormat,
  type DigestRepoInput,
  type DigestReleaseInput,
} from "../src/curatorDigestPublisher.ts";
import { expectWithin } from "./timing.ts";

/*
 * Fake credentials are assembled at runtime from fragments, so that no real-looking secret is
 * ever written into this file (GitHub push protection scans the source).
 */
const ghToken = (): string => ["gh", "p_", "a".repeat(36)].join("");
const patToken = (): string => ["github", "_pat_", "b".repeat(22)].join("");
const skToken = (): string => ["s", "k-", "C1".repeat(8)].join("");
const aiToken = (): string => ["AI", "za", "d".repeat(35)].join("");
const awsToken = (): string => ["AK", "IA", "E".repeat(16)].join("");
const slackToken = (): string => ["xox", "b-", "1".repeat(12)].join("");
const bearerToken = (): string => ["Bear", "er ", "f".repeat(24)].join("");

const NOW = "2026-12-24T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 86_400_000;

function daysAgo(days: number): string {
  return new Date(NOW_MS - days * DAY_MS).toISOString();
}

/** The default fixture has no curator and no push, so it lands in "rising gems". */
function repo(over: Partial<DigestRepoInput> = {}): DigestRepoInput {
  return {
    fullName: "vercel/next.js",
    description: "The React framework",
    language: "TypeScript",
    stars: 1200,
    starredAt: daysAgo(2),
    topics: ["react", "framework"],
    curators: [],
    ...over,
  };
}

function release(over: Partial<DigestReleaseInput> = {}): DigestReleaseInput {
  return {
    repoFullName: "vercel/next.js",
    tagName: "v15.0.0",
    publishedAt: daysAgo(1),
    summary: "Faster compiler.",
    isBreaking: false,
    ...over,
  };
}

function build(
  repos: readonly DigestRepoInput[],
  over: Partial<CuratorDigestOptions> = {},
  releases: readonly DigestReleaseInput[] = [],
): CuratorDigestReport {
  return buildCuratorDigest({ repos, releases }, { now: NOW, ...over });
}

function sectionOf(report: CuratorDigestReport, id: string) {
  const section = report.sections.find((entry) => entry.id === id);
  if (!section) throw new Error("missing section " + id);
  return section;
}

function firstRepoItem(report: CuratorDigestReport) {
  for (const section of report.sections) {
    const item = section.items.find((entry) => entry.kind === "repo");
    if (item) return item;
  }
  throw new Error("report has no repository item");
}

/* ------------------------------------------------------------------ *
 * Locale
 * ------------------------------------------------------------------ */

describe("locale resolution", () => {
  it("resolves zh-TW", () => {
    expect(build([repo()], { locale: "zh-TW" }).locale).toBe("zh-TW");
  });

  it("resolves zh-CN", () => {
    expect(build([repo()], { locale: "zh-CN" }).locale).toBe("zh-CN");
  });

  it("resolves en", () => {
    expect(build([repo()], { locale: "en" }).locale).toBe("en");
  });

  it("resolves ja", () => {
    expect(build([repo()], { locale: "ja" }).locale).toBe("ja");
  });

  it("resolves ko", () => {
    expect(build([repo()], { locale: "ko" }).locale).toBe("ko");
  });

  it("falls back to en for an unknown locale", () => {
    expect(build([repo()], { locale: "fr-FR" }).locale).toBe("en");
  });

  it("falls back to en for a missing locale", () => {
    expect(build([repo()]).locale).toBe("en");
  });

  it("accepts a regional english locale", () => {
    expect(build([repo()], { locale: "en-US" }).locale).toBe("en");
  });

  it("accepts an underscored locale", () => {
    expect(build([repo()], { locale: "zh_TW" }).locale).toBe("zh-TW");
  });

  it("exposes the five locales through getDigestCopy", () => {
    expect(getDigestCopy("zh-TW").locale).toBe("zh-TW");
    expect(getDigestCopy("zh-CN").locale).toBe("zh-CN");
    expect(getDigestCopy("en").locale).toBe("en");
    expect(getDigestCopy("ja").locale).toBe("ja");
    expect(getDigestCopy("ko").locale).toBe("ko");
  });

  it("falls back to the english copy table", () => {
    expect(getDigestCopy("de-DE").locale).toBe("en");
    expect(getDigestCopy().locale).toBe("en");
  });

  it("gives every locale its own section titles", () => {
    const titles = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(
      (locale) => getDigestCopy(locale).sectionTitles.tastemaker_picks,
    );
    expect(new Set(titles).size).toBe(5);
  });

  it("gives every locale its own summary", () => {
    const summaries = ["zh-TW", "zh-CN", "en", "ja", "ko"].map((locale) =>
      getDigestCopy(locale).summary(3, 1, 7),
    );
    expect(new Set(summaries).size).toBe(5);
  });

  it("localises the section titles in the report", () => {
    const report = build([repo()], { locale: "ja" });
    expect(sectionOf(report, "rising_gems").title).toBe(getDigestCopy("ja").sectionTitles.rising_gems);
  });

  it("localises the summary line", () => {
    const report = build([repo()], { locale: "ko" });
    expect(report.summaryLine).toContain(getDigestCopy("ko").summary(1, 0, 7).split(" ")[0] ?? "");
    expect(report.summaryLine).not.toBe(build([repo()], { locale: "en" }).summaryLine);
  });
});

/* ------------------------------------------------------------------ *
 * Window boundaries
 * ------------------------------------------------------------------ */

describe("time window", () => {
  it("defaults to a seven day window", () => {
    expect(build([repo()]).windowDays).toBe(7);
  });

  it("accepts a thirty day window", () => {
    expect(build([repo()], { windowDays: 30 }).windowDays).toBe(30);
  });

  it("falls back to seven days for zero", () => {
    expect(build([repo()], { windowDays: 0 }).windowDays).toBe(7);
  });

  it("falls back to seven days for a negative window", () => {
    expect(build([repo()], { windowDays: -12 }).windowDays).toBe(7);
  });

  it("falls back to seven days for NaN", () => {
    expect(build([repo()], { windowDays: Number.NaN }).windowDays).toBe(7);
  });

  it("falls back to seven days for Infinity", () => {
    expect(build([repo()], { windowDays: Number.POSITIVE_INFINITY }).windowDays).toBe(7);
  });

  it("clamps the window to 365 days", () => {
    expect(build([repo()], { windowDays: 9999 }).windowDays).toBe(365);
  });

  it("floors a fractional window", () => {
    expect(build([repo()], { windowDays: 7.9 }).windowDays).toBe(7);
  });

  it("includes a repository starred inside the window", () => {
    expect(build([repo({ starredAt: daysAgo(1) })]).includedRepoCount).toBe(1);
  });

  it("excludes a repository starred before the window", () => {
    expect(build([repo({ starredAt: daysAgo(8) })]).includedRepoCount).toBe(0);
  });

  it("includes a repository pushed inside the window", () => {
    const report = build([repo({ starredAt: daysAgo(30), pushedAt: daysAgo(2) })]);
    expect(report.includedRepoCount).toBe(1);
  });

  it("includes a repository exactly on the window boundary", () => {
    expect(build([repo({ starredAt: daysAgo(7) })]).includedRepoCount).toBe(1);
  });

  it("excludes a repository one day beyond the boundary", () => {
    expect(build([repo({ starredAt: daysAgo(8) })]).includedRepoCount).toBe(0);
  });

  it("excludes a future star", () => {
    const report = build([repo({ starredAt: new Date(NOW_MS + 5 * DAY_MS).toISOString() })]);
    expect(report.includedRepoCount).toBe(0);
  });

  it("excludes an unparsable date", () => {
    expect(build([repo({ starredAt: "not-a-date" })]).includedRepoCount).toBe(0);
  });

  it("handles a leap day window", () => {
    const leapNow = "2028-03-01T00:00:00.000Z";
    const report = buildCuratorDigest(
      { repos: [{ fullName: "a/b", starredAt: "2028-02-29T12:00:00.000Z" }] },
      { now: leapNow, windowDays: 7 },
    );
    expect(report.includedRepoCount).toBe(1);
    expect(report.periodStartIso).toBe("2028-02-23T00:00:00.000Z");
  });

  it("returns a clean empty report when nothing is inside the window", () => {
    const report = build([repo({ starredAt: daysAgo(60) })]);
    expect(report.includedRepoCount).toBe(0);
    expect(report.includedReleaseCount).toBe(0);
    expect(report.sections).toHaveLength(4);
    expect(Number.isNaN(report.estimatedReadMinutes)).toBe(false);
    expect(report.estimatedReadMinutes).toBeGreaterThanOrEqual(1);
  });

  it("uses the given now for the period boundaries", () => {
    const report = buildCuratorDigest({ repos: [] }, { now: "2026-01-15T00:00:00.000Z" });
    expect(report.periodEndIso).toBe("2026-01-15T00:00:00.000Z");
    expect(report.periodStartIso).toBe("2026-01-08T00:00:00.000Z");
  });

  it("accepts a Date as now", () => {
    const report = buildCuratorDigest({ repos: [] }, { now: new Date(NOW_MS) });
    expect(report.periodEndIso).toBe(NOW);
  });

  it("accepts a timestamp as now", () => {
    const report = buildCuratorDigest({ repos: [] }, { now: NOW_MS });
    expect(report.periodEndIso).toBe(NOW);
  });
});

/* ------------------------------------------------------------------ *
 * De-duplication and prototype safety
 * ------------------------------------------------------------------ */

describe("de-duplication", () => {
  it("merges case insensitive duplicates", () => {
    const report = build([repo({ fullName: "Owner/Repo" }), repo({ fullName: "owner/repo" })]);
    expect(report.includedRepoCount).toBe(1);
  });

  it("merges the curators of a duplicate", () => {
    const report = build([
      repo({ fullName: "Owner/Repo", curators: ["alice"] }),
      repo({ fullName: "owner/repo", curators: ["bob"] }),
    ]);
    expect(sectionOf(report, "tastemaker_picks").items[0]?.curators).toEqual(["alice", "bob"]);
  });

  it("keeps the newer star date of a duplicate", () => {
    const report = build([
      repo({ fullName: "Owner/Repo", starredAt: daysAgo(5) }),
      repo({ fullName: "owner/repo", starredAt: daysAgo(1) }),
    ]);
    expect(sectionOf(report, "rising_gems").items[0]?.publishedAt).toBe(daysAgo(1));
  });

  it("keeps the higher star count of a duplicate", () => {
    const report = build([
      repo({ fullName: "Owner/Repo", stars: 10 }),
      repo({ fullName: "owner/repo", stars: 9000 }),
    ]);
    expect(sectionOf(report, "rising_gems").items[0]?.stars).toBe(9000);
  });

  it("does not count a duplicate twice in the considered total", () => {
    const report = build([repo({ fullName: "a/b" }), repo({ fullName: "A/B" })]);
    expect(report.totalReposConsidered).toBe(1);
  });
});

describe("prototype pollution resistance", () => {
  it("accepts a repository called __proto__", () => {
    const report = build([repo({ fullName: "__proto__/repo", stars: 10 })]);
    expect(report.includedRepoCount).toBe(1);
    expect(sectionOf(report, "fresh_discoveries").items[0]?.fullName).toBe("__proto__/repo");
  });

  it("accepts a repository called constructor/prototype", () => {
    const report = build([repo({ fullName: "constructor/prototype", stars: 10 })]);
    expect(report.includedRepoCount).toBe(1);
  });

  it("does not pollute Object.prototype", () => {
    build([repo({ fullName: "__proto__/repo" }), repo({ fullName: "constructor/prototype" })]);
    expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect(typeof (Object.prototype as unknown as Record<string, unknown>).toString).toBe("function");
  });

  it("does not create own properties on a plain object", () => {
    build([repo({ fullName: "__proto__/repo" })]);
    const probe: Record<string, unknown> = {};
    expect(probe["__proto__/repo"]).toBeUndefined();
    expect(Object.getPrototypeOf(probe)).toBe(Object.prototype);
  });

  it("uses a Map for the de-duplication index", () => {
    const report = build([repo({ fullName: "__proto__/repo" }), repo({ fullName: "__proto__/repo" })]);
    expect(report.includedRepoCount).toBe(1);
  });
});

describe("name validation", () => {
  it("rejects a name without a slash", () => {
    expect(build([repo({ fullName: "justaname" })]).includedRepoCount).toBe(0);
  });

  it("rejects a traversal name", () => {
    expect(build([repo({ fullName: "owner/../../etc/passwd" })]).includedRepoCount).toBe(0);
  });

  it("rejects a name with whitespace", () => {
    expect(build([repo({ fullName: "owner /repo" })]).includedRepoCount).toBe(0);
  });

  it("rejects a name with a control character", () => {
    expect(build([repo({ fullName: "owner/repo\u0007" })]).includedRepoCount).toBe(0);
  });

  it("rejects an over long owner", () => {
    expect(build([repo({ fullName: "a".repeat(120) + "/repo" })]).includedRepoCount).toBe(0);
  });

  it("accepts a legal name", () => {
    expect(isValidDigestFullName("vercel/next.js")).toBe(true);
  });

  it("rejects a dotted path segment", () => {
    expect(isValidDigestFullName("../etc")).toBe(false);
  });

  it("builds only github links", () => {
    expect(digestRepoUrl("vercel/next.js")).toBe("https://github.com/vercel/next.js");
  });

  it("refuses to build a link for an invalid name", () => {
    expect(digestRepoUrl("javascript:alert(1)")).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * Sectioning
 * ------------------------------------------------------------------ */

describe("sectioning", () => {
  it("puts a two curator project into the tastemaker picks", () => {
    const report = build([repo({ curators: ["alice", "bob"] })]);
    expect(sectionOf(report, "tastemaker_picks").items).toHaveLength(1);
  });

  it("does not put a single curator project into the tastemaker picks", () => {
    const report = build([repo({ curators: ["alice"] })]);
    expect(sectionOf(report, "tastemaker_picks").items).toHaveLength(0);
  });

  it("ignores an illegal curator login", () => {
    const report = build([repo({ curators: ["alice", "not a login"] })]);
    expect(sectionOf(report, "tastemaker_picks").items).toHaveLength(0);
  });

  it("puts a mid sized and recently pushed project into the rising gems", () => {
    const report = build([repo({ stars: 500, pushedAt: daysAgo(1) })]);
    expect(sectionOf(report, "rising_gems").items).toHaveLength(1);
  });

  it("puts a small project into the fresh discoveries", () => {
    const report = build([repo({ stars: 10 })]);
    expect(sectionOf(report, "fresh_discoveries").items).toHaveLength(1);
  });

  it("keeps a project above the star range out of the rising gems", () => {
    const report = build([repo({ stars: 90000 })]);
    expect(sectionOf(report, "rising_gems").items).toHaveLength(0);
    expect(sectionOf(report, "fresh_discoveries").items).toHaveLength(1);
  });

  it("keeps a project below the star range out of the rising gems", () => {
    const report = build([repo({ stars: 49 })]);
    expect(sectionOf(report, "rising_gems").items).toHaveLength(0);
  });

  it("gives a project exactly one section", () => {
    const report = build([repo({ curators: ["alice", "bob"], stars: 900 })]);
    const total = report.sections.reduce((sum, section) => sum + section.items.length, 0);
    expect(total).toBe(report.includedRepoCount);
  });

  it("excludes an archived project by default", () => {
    expect(build([repo({ archived: true })]).includedRepoCount).toBe(0);
  });

  it("keeps an archived project when it is asked for", () => {
    expect(build([repo({ archived: true })], { excludeArchived: false }).includedRepoCount).toBe(1);
  });

  it("limits the number of projects per section", () => {
    const repos = Array.from({ length: 12 }, (_, index) =>
      repo({ fullName: "owner/repo" + index, curators: ["alice", "bob"], stars: 100 + index }),
    );
    const report = build(repos, { maxReposPerSection: 3 });
    expect(sectionOf(report, "tastemaker_picks").items).toHaveLength(3);
  });

  it("clamps the section limit to at least one", () => {
    const repos = Array.from({ length: 4 }, (_, index) =>
      repo({ fullName: "owner/repo" + index, curators: ["alice", "bob"] }),
    );
    expect(sectionOf(build(repos, { maxReposPerSection: 0 }), "tastemaker_picks").items).toHaveLength(1);
  });

  it("sorts the tastemaker picks by stars and then by name", () => {
    const report = build([
      repo({ fullName: "owner/b", curators: ["alice", "bob"], stars: 500 }),
      repo({ fullName: "owner/a", curators: ["alice", "bob"], stars: 500 }),
      repo({ fullName: "owner/c", curators: ["alice", "bob"], stars: 900 }),
    ]);
    const names = sectionOf(report, "tastemaker_picks").items.map((item) => item.fullName);
    expect(names).toEqual(["owner/c", "owner/a", "owner/b"]);
  });

  it("puts a release into the notable releases", () => {
    const report = build([repo()], {}, [release()]);
    expect(sectionOf(report, "notable_releases").items).toHaveLength(1);
  });

  it("puts a breaking release first", () => {
    const report = build(
      [repo()],
      {},
      [
        release({ tagName: "v1.0.0", isBreaking: false, publishedAt: daysAgo(1) }),
        release({ tagName: "v2.0.0", isBreaking: true, publishedAt: daysAgo(6) }),
      ],
    );
    const items = sectionOf(report, "notable_releases").items;
    expect(items[0]?.tagName).toBe("v2.0.0");
    expect(items[0]?.isBreaking).toBe(true);
  });

  it("sorts releases by publication date, newest first", () => {
    const report = build(
      [repo()],
      {},
      [
        release({ tagName: "v1.0.0", publishedAt: daysAgo(1) }),
        release({ tagName: "v2.0.0", publishedAt: daysAgo(5) }),
      ],
    );
    const items = sectionOf(report, "notable_releases").items;
    expect(items[0]?.tagName).toBe("v1.0.0");
    expect(items[1]?.tagName).toBe("v2.0.0");
  });

  it("limits the number of releases", () => {
    const releases = Array.from({ length: 10 }, (_, index) =>
      release({ tagName: "v1.0." + index, publishedAt: daysAgo(index + 1) }),
    );
    const report = build([repo()], { maxReleases: 2 }, releases);
    expect(sectionOf(report, "notable_releases").items).toHaveLength(2);
  });

  it("drops a release without a legal repository name", () => {
    const report = build([repo()], {}, [release({ repoFullName: "not a repo" })]);
    expect(sectionOf(report, "notable_releases").items).toHaveLength(0);
  });

  it("drops a release outside the window", () => {
    const report = build([repo()], {}, [release({ publishedAt: daysAgo(40) })]);
    expect(sectionOf(report, "notable_releases").items).toHaveLength(0);
  });

  it("de-duplicates a release by repository and tag", () => {
    const report = build(
      [repo()],
      {},
      [release({ tagName: "v1.0.0" }), release({ tagName: "v1.0.0" })],
    );
    expect(sectionOf(report, "notable_releases").items).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * Metrics
 * ------------------------------------------------------------------ */

describe("report metrics", () => {
  it("counts the considered repositories", () => {
    expect(build([repo(), repo({ fullName: "owner/other" })]).totalReposConsidered).toBe(2);
  });

  it("counts the included repositories", () => {
    expect(build([repo()]).includedRepoCount).toBe(1);
  });

  it("counts the included releases", () => {
    expect(build([repo()], {}, [release()]).includedReleaseCount).toBe(1);
  });

  it("ranks the topics by count and then by name", () => {
    const report = build([
      repo({ fullName: "a/b", topics: ["alpha", "beta"] }),
      repo({ fullName: "c/d", topics: ["alpha"] }),
      repo({ fullName: "e/f", topics: ["gamma"] }),
    ]);
    expect(report.topTopics.map((entry) => entry.topic)).toEqual(["alpha", "beta", "gamma"]);
    expect(report.topTopics[0]?.count).toBe(2);
  });

  it("returns at most five topics", () => {
    const topics = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    const report = build([repo({ topics })]);
    expect(report.topTopics.length).toBeLessThanOrEqual(5);
  });

  it("returns at most five languages", () => {
    const languages = ["Go", "Rust", "Zig", "Elixir", "Julia", "Nim", "Clojure"];
    const report = build(languages.map((language, index) => repo({ fullName: "a/r" + index, language })));
    expect(report.topLanguages.length).toBeLessThanOrEqual(5);
  });

  it("never reports a NaN read time", () => {
    expect(Number.isNaN(build([repo()]).estimatedReadMinutes)).toBe(false);
  });

  it("never reports an infinite read time", () => {
    expect(Number.isFinite(build([repo()]).estimatedReadMinutes)).toBe(true);
  });

  it("reports at least one read minute", () => {
    expect(build([]).estimatedReadMinutes).toBeGreaterThanOrEqual(1);
  });

  it("reports a whole number of read minutes", () => {
    expect(Number.isInteger(build([repo()]).estimatedReadMinutes)).toBe(true);
  });

  it("grows the read time with the content", () => {
    const short = build([]);
    const long = build(
      Array.from({ length: 12 }, (_, index) =>
        repo({ fullName: "owner/repo" + index, description: "word ".repeat(60) }),
      ),
    );
    expect(long.estimatedReadMinutes).toBeGreaterThan(short.estimatedReadMinutes);
  });

  it("counts Korean words", () => {
    // The description is cut to 240 characters, so several repositories are needed.
    const many = build(
      Array.from({ length: 8 }, (_, index) =>
        repo({ fullName: `acme/repo-${index}`, description: "가볍고 빠른 ".repeat(40) }),
      ),
    );
    expect(many.estimatedReadMinutes).toBeGreaterThan(build([repo()]).estimatedReadMinutes);
  });

  it("uses the custom title", () => {
    expect(build([repo()], { title: "My Weekly Digest" }).title).toBe("My Weekly Digest");
  });

  it("falls back to the default title for a blank title", () => {
    expect(build([repo()], { title: "   " }).title).toBe(getDigestCopy("en").defaultTitle(7));
  });

  it("shows a legal curator handle", () => {
    expect(build([repo()], { curatorHandle: "howhao" }).curatorHandle).toBe("howhao");
  });

  it("hides an illegal curator handle", () => {
    expect(build([repo()], { curatorHandle: "not a handle" }).curatorHandle).toBe("");
  });

  it("reports zero redactions for clean content", () => {
    expect(build([repo()]).redactedSecretCount).toBe(0);
  });

  it("counts a redacted credential", () => {
    const report = build([repo({ description: "token " + ghToken() })]);
    expect(report.redactedSecretCount).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ *
 * Privacy and the red team
 * ------------------------------------------------------------------ */

describe("privacy red team", () => {
  it("keeps the personal note out of the report by default", () => {
    const report = build([repo({ personalNote: "private thought" })]);
    expect(JSON.stringify(report)).not.toContain("private thought");
  });

  it("keeps the personal note out of every rendered format by default", () => {
    const report = build([repo({ personalNote: "private thought" })]);
    for (const format of DIGEST_FORMATS) {
      expect(renderCuratorDigest(report, format)).not.toContain("private thought");
    }
  });

  it("empties the personal note field by default", () => {
    expect(firstRepoItem(build([repo({ personalNote: "private thought" })])).personalNote).toBe("");
  });

  it("includes the personal note when it is asked for", () => {
    const report = build([repo({ personalNote: "private thought" })], { includePersonalNotes: true });
    expect(firstRepoItem(report).personalNote).toBe("private thought");
  });

  it("truncates a long personal note", () => {
    const report = build([repo({ personalNote: "x".repeat(500) })], { includePersonalNotes: true });
    const note = firstRepoItem(report).personalNote;
    expect(note.length).toBeLessThanOrEqual(120);
    expect(note.endsWith("…")).toBe(true);
  });

  it("redacts a credential inside an included personal note", () => {
    const report = build([repo({ personalNote: "my key " + ghToken() })], { includePersonalNotes: true });
    const note = firstRepoItem(report).personalNote;
    expect(note).not.toContain(ghToken());
    expect(note).toContain(CURATOR_DIGEST_REDACTION);
  });

  it("drops a personal note at render time unless it is asked for", () => {
    const report = build([repo({ personalNote: "private thought" })], { includePersonalNotes: true });
    expect(renderCuratorDigest(report, "editorial_markdown")).not.toContain("private thought");
    expect(
      renderCuratorDigest(report, "editorial_markdown", { includePersonalNotes: true }),
    ).toContain("private thought");
  });

  it("redacts a github token in a description", () => {
    const token = ghToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
    expect(output).toContain(CURATOR_DIGEST_REDACTION);
  });

  it("redacts a fine grained personal access token", () => {
    const token = patToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts a prefixed api key", () => {
    const token = skToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts a google api key", () => {
    const token = aiToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts an aws access key id", () => {
    const token = awsToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts a slack token", () => {
    const token = slackToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts a bearer token", () => {
    const token = bearerToken();
    const output = renderCuratorDigest(build([repo({ description: "key " + token })]), "editorial_markdown");
    expect(output).not.toContain(token);
  });

  it("redacts a credential in every rendered format", () => {
    const token = ghToken();
    const report = build([repo({ description: "key " + token })]);
    for (const format of DIGEST_FORMATS) {
      expect(renderCuratorDigest(report, format)).not.toContain(token);
    }
  });

  it("redacts a credential again at render time", () => {
    const token = ghToken();
    const report = build([repo()]);
    const tampered: CuratorDigestReport = {
      ...report,
      sections: [
        {
          id: "fresh_discoveries",
          title: "Fresh",
          items: [
            {
              ...firstRepoItem(report),
              description: "leaked " + token,
            },
          ],
        },
      ],
    };
    const output = renderCuratorDigest(tampered, "editorial_markdown");
    expect(output).not.toContain(token);
    expect(output).toContain(CURATOR_DIGEST_REDACTION);
  });

  it("neutralises a script tag", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "<script>alert(1)</script>" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("<script");
    expect(output).not.toContain("</script");
  });

  it("neutralises a javascript scheme", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "javascript:alert(1)" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("javascript:");
  });

  it("neutralises a data scheme", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "data:text/html;base64,PHNjcmlwdD4=" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("data:text");
  });

  it("neutralises a file scheme", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "file:///etc/passwd" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("file://");
  });

  it("strips control characters", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "a\u0000b\u0007c" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("\u0000");
    expect(output).not.toContain("\u0007");
  });

  it("removes an event handler", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "onerror=alert(1)" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("onerror=");
  });

  it("applies the shared rules of the public exports too", () => {
    const secrets = [
      ["glp", "at-", "x1".repeat(10)].join(""),
      ["hf", "_", "Ab1".repeat(8)].join(""),
      ["sk", "_live_", "a1".repeat(8)].join(""),
      ["-----BEGIN ", "PRIVATE KEY-----", " MIIEvQIBADANBg"].join(""),
      "password: hunter2hunter2",
    ];
    for (const secret of secrets) {
      const tail = secret.slice(-8);
      const report = build([repo({ personalNote: `before ${secret}` })], {
        includePersonalNotes: true,
      });
      expect(report.redactedSecretCount, secret).toBeGreaterThan(0);
      const output = renderCuratorDigest(report, "editorial_markdown", {
        includePersonalNotes: true,
      });
      expect(output).toContain("before");
      expect(output, secret).not.toContain(tail);
    }
  });

  it("drops links from free text and keeps the words around them", () => {
    const description = "快速。文件在 https://evil.example/a?b=1，好用 www.evil.example/x too";
    for (const format of DIGEST_FORMATS) {
      const output = renderCuratorDigest(build([repo({ description })]), format);
      expect(output).not.toContain("evil.example");
      expect(output).toContain("，好用");
      expect(output).toContain("too");
      const links = output.match(/https?:\/\/\S+/g) ?? [];
      expect(links).toEqual(["https://github.com/vercel/next.js"]);
    }
  });

  it("does not notify a whole chat channel", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "hello @everyone, @here and @channel, not me@herely" })]),
      "team_chat",
    );
    expect(output).not.toMatch(/@(?:everyone|here|channel)\b/);
    expect(output).toContain("me@herely");
  });

  it("never prints a foreign link that was smuggled into the report", () => {
    const report = build([repo()]);
    const tampered: CuratorDigestReport = {
      ...report,
      sections: [
        {
          id: "fresh_discoveries",
          title: "Fresh",
          items: [{ ...firstRepoItem(report), url: "https://evil.example.com/steal" }],
        },
      ],
    };
    const output = renderCuratorDigest(tampered, "editorial_markdown");
    expect(output).not.toContain("evil.example.com");
    expect(output).toContain("https://github.com/vercel/next.js");
  });

  it("never prints a javascript link that was smuggled into the report", () => {
    const report = build([repo()]);
    const tampered: CuratorDigestReport = {
      ...report,
      sections: [
        {
          id: "fresh_discoveries",
          title: "Fresh",
          items: [{ ...firstRepoItem(report), url: "javascript:alert(1)" }],
        },
      ],
    };
    expect(renderCuratorDigest(tampered, "editorial_markdown")).not.toContain("javascript:");
  });

  it("drops an item whose repository name is not legal", () => {
    const report = build([repo()]);
    const tampered: CuratorDigestReport = {
      ...report,
      sections: [
        {
          id: "fresh_discoveries",
          title: "Fresh",
          items: [{ ...firstRepoItem(report), fullName: "../../etc/passwd" }],
        },
      ],
    };
    expect(renderCuratorDigest(tampered, "editorial_markdown")).not.toContain("passwd");
  });
});

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

describe("editorial markdown rendering", () => {
  it("starts with the title heading", () => {
    const output = renderCuratorDigest(build([repo()]), "editorial_markdown");
    expect(output.startsWith("# ")).toBe(true);
  });

  it("renders a heading per section", () => {
    const output = renderCuratorDigest(build([repo()]), "editorial_markdown");
    expect(output).toContain("## ");
  });

  it("renders the repository link", () => {
    const output = renderCuratorDigest(build([repo()]), "editorial_markdown");
    expect(output).toContain("https://github.com/vercel/next.js");
  });

  it("renders the star count", () => {
    const output = renderCuratorDigest(build([repo({ stars: 12345 })]), "editorial_markdown");
    expect(output).toContain("12,345");
  });

  it("renders the period as days in every format", () => {
    for (const format of DIGEST_FORMATS) {
      const output = renderCuratorDigest(build([repo()]), format);
      expect(output).toContain("2026-12-17 → 2026-12-24");
      expect(output).not.toMatch(/T\d\d:\d\d/);
    }
  });

  it("renders the curator handle", () => {
    const output = renderCuratorDigest(build([repo()], { curatorHandle: "howhao" }), "editorial_markdown");
    expect(output).toContain("@howhao");
  });

  it("stays anonymous without a handle", () => {
    const output = renderCuratorDigest(build([repo()]), "editorial_markdown");
    expect(output).toContain("anonymous");
  });

  it("escapes a bracket in untrusted text", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "see [link](https://evil.example)" })]),
      "editorial_markdown",
    );
    expect(output).not.toContain("](https://evil.example)");
  });

  it("renders the top topics", () => {
    const output = renderCuratorDigest(build([repo({ topics: ["react"] })]), "editorial_markdown");
    expect(output).toContain("react");
  });

  it("renders nothing but the header for an empty report", () => {
    const output = renderCuratorDigest(build([]), "editorial_markdown");
    expect(output).not.toContain("### ");
  });
});

describe("team chat rendering", () => {
  it("renders a compact header", () => {
    const output = renderCuratorDigest(build([repo()]), "team_chat");
    expect(output).toContain("vercel/next.js");
  });

  it("renders the repository link", () => {
    const output = renderCuratorDigest(build([repo()]), "team_chat");
    expect(output).toContain("https://github.com/vercel/next.js");
  });

  it("has no table pipe", () => {
    const output = renderCuratorDigest(build([repo()]), "team_chat");
    expect(output).not.toContain("|");
  });

  it("has no wide table separator", () => {
    const output = renderCuratorDigest(build([repo()]), "team_chat");
    expect(output).not.toContain("---");
  });

  it("is shorter than the editorial format", () => {
    const report = build([repo(), repo({ fullName: "owner/other" })]);
    const chat = renderCuratorDigest(report, "team_chat");
    const markdown = renderCuratorDigest(report, "editorial_markdown");
    expect(chat.split("\n").length).toBeLessThan(markdown.split("\n").length);
  });

  it("truncates a long description", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "word ".repeat(200) })]),
      "team_chat",
    );
    const descriptionLine = output
      .split("\n")
      .find((line) => line.startsWith("  ") && !line.trim().startsWith("http"));
    expect((descriptionLine ?? "").length).toBeLessThanOrEqual(120);
  });

  it("escapes a bracket in untrusted text", () => {
    const output = renderCuratorDigest(
      build([repo({ description: "see [link](https://evil.example)" })]),
      "team_chat",
    );
    expect(output).not.toContain("](https://evil.example)");
  });
});

describe("plain text rendering", () => {
  it("renders the title", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).toContain("Open Source Curation Digest");
  });

  it("has no markdown heading marker", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).not.toContain("# ");
  });

  it("has no emphasis marker", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).not.toContain("*");
  });

  it("has no link marker", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).not.toContain("[");
    expect(output).not.toContain("]");
  });

  it("has no code marker", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).not.toContain("`");
  });

  it("has no table pipe", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).not.toContain("|");
  });

  it("renders the repository link", () => {
    const output = renderCuratorDigest(build([repo()]), "plain_text");
    expect(output).toContain("https://github.com/vercel/next.js");
  });

  it("keeps a hash inside a word", () => {
    const output = renderCuratorDigest(build([repo({ description: "C# and F#" })]), "plain_text");
    expect(output).toContain("C#");
  });

  it("renders the curator handle", () => {
    const output = renderCuratorDigest(build([repo()], { curatorHandle: "howhao" }), "plain_text");
    expect(output).toContain("@howhao");
  });
});

describe("rendering contracts", () => {
  it("is deterministic", () => {
    const report = build([repo(), repo({ fullName: "owner/other" })]);
    const first = renderCuratorDigest(report, "editorial_markdown");
    const second = renderCuratorDigest(report, "editorial_markdown");
    expect(first).toBe(second);
  });

  it("falls back to the editorial format for an unknown format", () => {
    const output = renderCuratorDigest(build([repo()]), "weird" as DigestFormat);
    expect(output.startsWith("# ")).toBe(true);
  });

  it("renders an empty report without throwing", () => {
    expect(typeof renderCuratorDigest(build([]), "plain_text")).toBe("string");
  });

  it("renders a report with a broken section list", () => {
    const report = build([repo()]);
    const broken = { ...report, sections: [] } as unknown as CuratorDigestReport;
    expect(typeof renderCuratorDigest(broken, "editorial_markdown")).toBe("string");
  });

  it("never prints a link to another host", () => {
    const output = renderCuratorDigest(build([repo()]), "editorial_markdown");
    const links = output.split(" ").filter((token) => token.startsWith("http"));
    for (const link of links) {
      expect(link.startsWith("https://github.com/")).toBe(true);
    }
  });

  it("exposes the three formats", () => {
    expect(DIGEST_FORMATS).toEqual(["editorial_markdown", "team_chat", "plain_text"]);
  });

  it("exposes the four product window sizes", () => {
    expect(DIGEST_WINDOW_DAYS).toEqual([7, 14, 30, 90]);
  });
});

/* ------------------------------------------------------------------ *
 * Helpers and robustness
 * ------------------------------------------------------------------ */

describe("helpers", () => {
  it("validates a handle", () => {
    expect(isValidDigestHandle("howhao")).toBe(true);
    expect(isValidDigestHandle("-nope")).toBe(false);
    expect(isValidDigestHandle("")).toBe(false);
  });

  it("parses a date", () => {
    expect(parseDigestDate(NOW)).toBe(NOW_MS);
  });

  it("rejects an unparsable date", () => {
    expect(parseDigestDate("nope")).toBeNull();
  });

  it("sanitises text", () => {
    expect(sanitizeDigestText("hello")).toBe("hello");
  });

  it("sanitises a non string", () => {
    expect(sanitizeDigestText(42, 10)).toBe("");
  });

  it("counts redactions", () => {
    expect(redactCuratorDigestSecrets("key " + ghToken()).redactions).toBe(1);
  });

  it("escapes markdown", () => {
    expect(escapeDigestMarkdown("a*b")).toBe("a\\*b");
  });

  it("escapes chat text", () => {
    expect(escapeDigestChat("a[b]")).toBe("a\\[b\\]");
  });

  it("removes markdown from plain text", () => {
    expect(toDigestPlainText("**bold**")).toBe("bold");
  });
});

describe("robustness", () => {
  it("survives a NaN star count", () => {
    const report = build([repo({ stars: Number.NaN })]);
    expect(firstRepoItem(report).stars).toBeNull();
  });

  it("survives an infinite star count", () => {
    const report = build([repo({ stars: Number.POSITIVE_INFINITY })]);
    expect(firstRepoItem(report).stars).toBeNull();
  });

  it("survives a negative star count", () => {
    const report = build([repo({ stars: -5 })]);
    expect(firstRepoItem(report).stars).toBeNull();
  });

  it("floors a fractional star count", () => {
    expect(firstRepoItem(build([repo({ stars: 12.7 })])).stars).toBe(12);
  });

  it("survives a null entry", () => {
    const report = build([null as unknown as DigestRepoInput]);
    expect(report.includedRepoCount).toBe(0);
  });

  it("survives a missing repository list", () => {
    const report = buildCuratorDigest({ repos: undefined as unknown as DigestRepoInput[] });
    expect(report.includedRepoCount).toBe(0);
  });

  it("survives a missing release list", () => {
    const report = buildCuratorDigest({ repos: [repo()] });
    expect(report.includedReleaseCount).toBe(0);
  });

  it("survives a null topic list", () => {
    expect(build([repo({ topics: null })]).includedRepoCount).toBe(1);
  });

  it("survives a non array topic list", () => {
    expect(build([repo({ topics: "react" as unknown as string[] })]).includedRepoCount).toBe(1);
  });

  it("survives a null curator list", () => {
    expect(build([repo({ curators: null })]).includedRepoCount).toBe(1);
  });

  it("survives a null description", () => {
    expect(firstRepoItem(build([repo({ description: null })])).description).toBe("");
  });

  it("never reports a NaN in the metrics", () => {
    const report = build([repo({ stars: Number.NaN })]);
    expect(Number.isNaN(report.includedRepoCount)).toBe(false);
    expect(Number.isNaN(report.totalReposConsidered)).toBe(false);
    expect(Number.isNaN(report.estimatedReadMinutes)).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Performance
 * ------------------------------------------------------------------ */

describe("performance", () => {
  it("builds and renders 5,000 repositories and 1,000 releases within 250 ms", () => {
    const count = 5000;
    const topics = ["cli", "mcp", "ai-agents", "llm", "rust", "wasm", "editor", "database"];
    const languages = ["TypeScript", "Rust", "Python", "Go", "Zig"];
    const repos: DigestRepoInput[] = new Array(count);
    for (let index = 0; index < count; index += 1) {
      repos[index] = {
        fullName: "owner" + (index % 1500) + "/repo-" + index,
        description: "A deterministic fixture repository for the scale test.",
        language: languages[index % languages.length] ?? "TypeScript",
        stars: 10 + (index % 9000),
        starredAt: new Date(NOW_MS - (index % 20) * DAY_MS).toISOString(),
        pushedAt: new Date(NOW_MS - (index % 30) * DAY_MS).toISOString(),
        topics: [topics[index % topics.length] ?? "cli", topics[(index + 3) % topics.length] ?? "mcp"],
        curators: index % 4 === 0 ? ["alice", "bob"] : [],
      };
    }
    const releases: DigestReleaseInput[] = new Array(1000);
    for (let index = 0; index < 1000; index += 1) {
      releases[index] = {
        repoFullName: "owner" + (index % 1500) + "/repo-" + index,
        tagName: "v1.0." + index,
        publishedAt: new Date(NOW_MS - (index % 25) * DAY_MS).toISOString(),
        summary: "A deterministic fixture release.",
        isBreaking: index % 10 === 0,
      };
    }

    const { result: report } = expectWithin(250, () => {
      const digest = buildCuratorDigest({ repos, releases }, { now: NOW, windowDays: 30 });
      renderCuratorDigest(digest, "editorial_markdown");
      renderCuratorDigest(digest, "team_chat");
      renderCuratorDigest(digest, "plain_text");
      return digest;
    });

    expect(report.includedRepoCount).toBeGreaterThan(0);
  });
});
