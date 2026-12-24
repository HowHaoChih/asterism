/**
 * Curation milestones: the recall, the milestone and the early scout stories.
 *
 * Every expectation here is about facts a reader can check by hand: which project was the
 * hundredth star, what was starred on this day years ago, and how much a small discovery grew.
 */
import { describe, expect, it, vi } from "vitest";
import {
  computeCurationMilestones,
  parseMilestoneDateKey,
  type MilestoneRepoInput,
} from "../src/curationMilestones.ts";

vi.setConfig({ testTimeout: 60_000 });

const REFERENCE = "2026-12-24T05:43:00Z";
const DAY_MS = 86_400_000;

function repo(
  fullName: string,
  starredAt: string,
  extra: Partial<MilestoneRepoInput> = {},
): MilestoneRepoInput {
  return { fullName, starredAt, ...extra };
}

/** `count` repositories, one per day, starting at `startIso`. */
function starSeries(count: number, startIso = "2026-01-01T00:00:00Z"): MilestoneRepoInput[] {
  const start = Date.parse(startIso);
  return Array.from({ length: count }, (_, index) => ({
    fullName: `owner/repo-${index}`,
    starredAt: new Date(start + index * DAY_MS).toISOString().slice(0, 10),
  }));
}

describe("computeCurationMilestones: collection basics", () => {
  it("returns an empty report for an empty collection", () => {
    const report = computeCurationMilestones([], { referenceDate: REFERENCE });
    expect(report.totalStarred).toBe(0);
    expect(report.firstStarDateKey).toBeNull();
    expect(report.onThisDay).toEqual([]);
    expect(report.nthMilestones).toEqual([]);
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("counts the starred repositories", () => {
    const report = computeCurationMilestones(starSeries(7), { referenceDate: REFERENCE });
    expect(report.totalStarred).toBe(7);
  });

  it("reports the earliest star date", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/b", "2024-03-02"),
        repo("owner/a", "2021-08-09"),
        repo("owner/c", "2026-02-02"),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.firstStarDateKey).toBe("2021-08-09");
  });

  it("ignores entries without a usable date", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/a", "2024-01-05"),
        repo("owner/b", "not-a-date"),
        repo("owner/c", ""),
        repo("owner/d", "2024-13-01"),
        repo("owner/e", "2023-02-30"),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.totalStarred).toBe(1);
    expect(report.firstStarDateKey).toBe("2024-01-05");
  });

  it("ignores stars in the future", () => {
    const report = computeCurationMilestones(
      [repo("owner/a", "2024-01-05"), repo("owner/future", "2027-01-01")],
      { referenceDate: REFERENCE },
    );
    expect(report.totalStarred).toBe((1));
    expect(report.firstStarDateKey).toBe("2024-01-05");
  });

  it("keeps a star that happened on the reference day itself", () => {
    const report = computeCurationMilestones([repo("owner/a", "2026-12-24")], {
      referenceDate: REFERENCE,
    });
    expect(report.totalStarred).toBe(1);
    expect(report.onThisDay).toEqual([]);
  });

  it("leaves the first star date null when every date is unusable", () => {
    const report = computeCurationMilestones([repo("owner/a", "nope")], {
      referenceDate: REFERENCE,
    });
    expect(report.firstStarDateKey).toBeNull();
  });

  it("counts case variants of one name once", () => {
    const report = computeCurationMilestones(
      [repo("Owner/Repo", "2024-01-05"), repo("owner/repo", "2024-02-06")],
      { referenceDate: REFERENCE },
    );
    expect(report.totalStarred).toBe(1);
  });

  it("keeps the earliest star date for a duplicated name", () => {
    const report = computeCurationMilestones(
      [repo("Owner/Repo", "2024-05-05"), repo("owner/repo", "2023-05-05")],
      { referenceDate: REFERENCE },
    );
    expect(report.totalStarred).toBe(1);
    expect(report.firstStarDateKey).toBe("2023-05-05");
  });

  it("keeps the earliest spelling for a duplicated name", () => {
    const report = computeCurationMilestones(
      [repo("owner/Repo", "2023-12-24"), repo("OWNER/REPO", "2024-12-24")],
      { referenceDate: REFERENCE },
    );
    expect(report.onThisDay[0]?.fullName).toBe("owner/Repo");
  });

  it("fills a missing star count from the other duplicate entry", () => {
    const report = computeCurationMilestones(
      [repo("owner/repo", "2024-12-24"), repo("owner/repo", "2023-12-24", { currentStars: 777 })],
      { referenceDate: REFERENCE },
    );
    expect(report.onThisDay[0]?.currentStars).toBe(777);
  });

  it("fills a missing discovery star count from the other duplicate entry", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/repo", "2024-12-24", { currentStars: 1000 }),
        repo("owner/repo", "2024-12-24", { currentStars: 1000, starsAtDiscovery: 100 }),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toHaveLength(1);
    expect(report.earlyScoutGems[0]?.starsAtDiscovery).toBe(100);
    expect(report.earlyScoutGems[0]?.growthMultiplier).toBe(10);
  });
});

describe("computeCurationMilestones: nth star milestones", () => {
  it("names the first star", () => {
    const report = computeCurationMilestones(starSeries(120), { referenceDate: REFERENCE });
    const first = report.nthMilestones.find((entry) => entry.rank === 1);
    expect(first?.fullName).toBe("owner/repo-0");
    expect(first?.starredDateKey).toBe("2026-01-01");
  });

  it("names the tenth star", () => {
    const report = computeCurationMilestones(starSeries(120), { referenceDate: REFERENCE });
    const tenth = report.nthMilestones.find((entry) => entry.rank === 10);
    expect(tenth?.fullName).toBe("owner/repo-9");
  });

  it("names the fiftieth star", () => {
    const report = computeCurationMilestones(starSeries(120), { referenceDate: REFERENCE });
    const fiftieth = report.nthMilestones.find((entry) => entry.rank === 50);
    expect(fiftieth?.fullName).toBe("owner/repo-49");
  });

  it("names the hundredth star", () => {
    const report = computeCurationMilestones(starSeries(120), { referenceDate: REFERENCE });
    const hundredth = report.nthMilestones.find((entry) => entry.rank === 100);
    expect(hundredth?.fullName).toBe("owner/repo-99");
  });

  it("orders milestones by rank", () => {
    const report = computeCurationMilestones(starSeries(120), { referenceDate: REFERENCE });
    const ranks = report.nthMilestones.map((entry) => entry.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it("omits ranks the collection has not reached", () => {
    const report = computeCurationMilestones(starSeries(5), { referenceDate: REFERENCE });
    expect(report.nthMilestones.map((entry) => entry.rank)).toEqual([1]);
  });

  it("labels milestones in English", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "en",
    });
    const labels = Object.fromEntries(
      report.nthMilestones.map((entry) => [entry.rank, entry.label]),
    );
    expect(labels[1]).toBe("1st star");
    expect(labels[10]).toBe("10th star");
    expect(labels[100]).toBe("100th star");
  });

  it("labels milestones in Traditional Chinese", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "zh-TW",
    });
    const labels = Object.fromEntries(
      report.nthMilestones.map((entry) => [entry.rank, entry.label]),
    );
    expect(labels[1]).toBe("第 1 顆星");
    expect(labels[100]).toBe("第 100 顆星");
  });

  it("labels milestones in Simplified Chinese", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "zh-CN",
    });
    expect(report.nthMilestones[0]?.label).toBe("第 1 颗星");
  });

  it("labels milestones in Japanese", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "ja",
    });
    const labels = Object.fromEntries(
      report.nthMilestones.map((entry) => [entry.rank, entry.label]),
    );
    expect(labels[1]).toBe("1 個目のスター");
    expect(labels[100]).toBe("100 個目のスター");
  });

  it("labels milestones in Korean", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "ko",
    });
    const labels = Object.fromEntries(
      report.nthMilestones.map((entry) => [entry.rank, entry.label]),
    );
    expect(labels[1]).toBe("1번째 스타");
    expect(labels[100]).toBe("100번째 스타");
  });

  it("falls back to English for an unknown locale", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "fr",
    });
    expect(report.nthMilestones[0]?.label).toBe("1st star");
  });

  it("accepts a regional locale", () => {
    const report = computeCurationMilestones(starSeries(120), {
      referenceDate: REFERENCE,
      locale: "zh-Hant-TW",
    });
    expect(report.nthMilestones[0]?.label).toBe("第 1 顆星");
  });
});

describe("computeCurationMilestones: on this day", () => {
  it("finds a repository starred on the same calendar day", () => {
    const report = computeCurationMilestones([repo("owner/round", "2024-12-24")], {
      referenceDate: REFERENCE,
    });
    expect(report.onThisDay).toHaveLength(1);
    expect(report.onThisDay[0]?.fullName).toBe("owner/round");
    expect(report.onThisDay[0]?.yearsAgo).toBe(2);
    expect(report.onThisDay[0]?.starredDateKey).toBe("2024-12-24");
  });

  it("finds repositories from several earlier years", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/one", "2025-12-24"),
        repo("owner/two", "2023-12-24"),
        repo("owner/three", "2024-12-24"),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.onThisDay.map((entry) => entry.yearsAgo)).toEqual([3, 2, 1]);
  });

  it("excludes stars from the current year", () => {
    const report = computeCurationMilestones([repo("owner/now", "2026-12-24")], {
      referenceDate: REFERENCE,
    });
    expect(report.onThisDay).toEqual([]);
  });

  it("keeps at most five memories", () => {
    const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
    const report = computeCurationMilestones(
      years.map((year) => repo(`owner/y${year}`, `${year}-12-24`)),
      { referenceDate: REFERENCE },
    );
    expect(report.onThisDay).toHaveLength(5);
    expect(report.onThisDay.map((entry) => entry.yearsAgo)).toEqual([7, 6, 5, 4, 3]);
  });

  it("does not match the neighbouring day without tolerance", () => {
    const report = computeCurationMilestones([repo("owner/near", "2021-06-15")], {
      referenceDate: "2026-06-16T00:00:00Z",
    });
    expect(report.onThisDay).toEqual([]);
  });

  it("matches the neighbouring day within the tolerance", () => {
    const report = computeCurationMilestones([repo("owner/near", "2021-06-15")], {
      referenceDate: "2026-06-16T00:00:00Z",
      onThisDayToleranceDays: 1,
    });
    expect(report.onThisDay).toHaveLength(1);
    expect(report.onThisDay[0]?.yearsAgo).toBe(5);
  });

  it("matches February 29th against February 28th in a common year", () => {
    const report = computeCurationMilestones([repo("owner/leap", "2024-02-29")], {
      referenceDate: "2026-02-28T00:00:00Z",
    });
    expect(report.onThisDay).toHaveLength(1);
    expect(report.onThisDay[0]?.yearsAgo).toBe(2);
    expect(report.onThisDay[0]?.starredDateKey).toBe("2024-02-29");
  });

  it("does not crash on February 29th in a common year", () => {
    const report = computeCurationMilestones([repo("owner/leap", "2024-02-29")], {
      referenceDate: "2026-03-01T00:00:00Z",
    });
    expect(report.onThisDay).toEqual([]);
    expect(report.totalStarred).toBe(1);
  });

  it("matches February 29th across the tolerance in a common year", () => {
    const report = computeCurationMilestones([repo("owner/leap", "2024-02-29")], {
      referenceDate: "2026-03-01T00:00:00Z",
      onThisDayToleranceDays: 1,
    });
    expect(report.onThisDay).toHaveLength(1);
    expect(report.onThisDay[0]?.yearsAgo).toBe(2);
  });

  it("returns the facts of a memory and leaves the wording to the card", () => {
    const report = computeCurationMilestones(
      [repo("owner/round", "2024-12-24", { currentStars: 1234 })],
      { referenceDate: REFERENCE, locale: "en" },
    );
    expect(report.onThisDay).toEqual([
      {
        fullName: "owner/round",
        yearsAgo: 2,
        starredDateKey: "2024-12-24",
        language: null,
        currentStars: 1234,
      },
    ]);
  });

  it("reports the language of the repository", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/typed", "2024-12-24", { language: "TypeScript" }),
        repo("owner/plain", "2023-12-24"),
      ],
      { referenceDate: REFERENCE },
    );
    const typed = report.onThisDay.find((entry) => entry.fullName === "owner/typed");
    const plain = report.onThisDay.find((entry) => entry.fullName === "owner/plain");
    expect(typed?.language).toBe("TypeScript");
    expect(plain?.language).toBeNull();
  });
});

describe("computeCurationMilestones: early scout gems", () => {
  it("computes the growth multiplier", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: 100, currentStars: 1420 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toHaveLength(1);
    expect(report.earlyScoutGems[0]?.growthMultiplier).toBe(14.2);
    expect(report.earlyScoutGems[0]?.starsAtDiscovery).toBe(100);
    expect(report.earlyScoutGems[0]?.currentStars).toBe(1420);
    expect(report.earlyScoutGems[0]?.starredDateKey).toBe("2020-01-01");
  });

  it("rounds the growth multiplier to one decimal", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: 3, currentStars: 10 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems[0]?.growthMultiplier).toBe(3.3);
  });

  it("orders gems by growth", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/small", "2020-01-01", { starsAtDiscovery: 100, currentStars: 1000 }),
        repo("owner/huge", "2020-01-01", { starsAtDiscovery: 100, currentStars: 5000 }),
        repo("owner/mid", "2020-01-01", { starsAtDiscovery: 100, currentStars: 2000 }),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems.map((gem) => gem.fullName)).toEqual([
      "owner/huge",
      "owner/mid",
      "owner/small",
    ]);
  });

  it("keeps at most five gems", () => {
    const report = computeCurationMilestones(
      Array.from({ length: 7 }, (_, index) =>
        repo(`owner/gem${index}`, "2020-01-01", {
          starsAtDiscovery: 100,
          currentStars: 1000 + index * 100,
        }),
      ),
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toHaveLength(5);
    expect(report.earlyScoutGems[0]?.growthMultiplier).toBe(16);
  });

  it("skips a repository without a discovery star count", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { currentStars: 5000 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips a discovery star count of zero", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: 0, currentStars: 5000 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips a negative discovery star count", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: -10, currentStars: 5000 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips a NaN discovery star count", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: Number.NaN, currentStars: 5000 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips a NaN current star count", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: 100, currentStars: Number.NaN })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips an infinite current star count", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/gem", "2020-01-01", {
          starsAtDiscovery: 100,
          currentStars: Number.POSITIVE_INFINITY,
        }),
      ],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("skips a negative current star count", () => {
    const report = computeCurationMilestones(
      [repo("owner/gem", "2020-01-01", { starsAtDiscovery: 100, currentStars: -500 })],
      { referenceDate: REFERENCE },
    );
    expect(report.earlyScoutGems).toEqual([]);
  });

  it("respects the early scout star ceiling", () => {
    const repos = [
      repo("owner/big", "2020-01-01", { starsAtDiscovery: 1500, currentStars: 9000 }),
      repo("owner/small", "2020-01-01", { starsAtDiscovery: 900, currentStars: 9000 }),
    ];
    const report = computeCurationMilestones(repos, { referenceDate: REFERENCE });
    expect(report.earlyScoutGems.map((gem) => gem.fullName)).toEqual(["owner/small"]);

    const relaxed = computeCurationMilestones(repos, {
      referenceDate: REFERENCE,
      earlyScoutMaxInitialStars: 2000,
    });
    expect(relaxed.earlyScoutGems).toHaveLength(2);
  });

  it("respects the minimum growth multiplier", () => {
    const repos = [
      repo("owner/flat", "2020-01-01", { starsAtDiscovery: 100, currentStars: 150 }),
      repo("owner/grown", "2020-01-01", { starsAtDiscovery: 100, currentStars: 400 }),
    ];
    const report = computeCurationMilestones(repos, { referenceDate: REFERENCE });
    expect(report.earlyScoutGems.map((gem) => gem.fullName)).toEqual(["owner/grown"]);

    const relaxed = computeCurationMilestones(repos, {
      referenceDate: REFERENCE,
      earlyScoutMinMultiplier: 1,
    });
    expect(relaxed.earlyScoutGems).toHaveLength(2);
  });
});

describe("computeCurationMilestones: report shape and scale", () => {
  it("is deterministic for equal input", () => {
    const repos = [
      ...starSeries(40),
      repo("owner/gem", "2020-01-01", { starsAtDiscovery: 100, currentStars: 1420 }),
      repo("owner/old", "2019-12-24"),
    ];
    const first = computeCurationMilestones(repos, { referenceDate: REFERENCE, locale: "zh-TW" });
    const second = computeCurationMilestones(repos, { referenceDate: REFERENCE, locale: "zh-TW" });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });

  it("never produces NaN or Infinity", () => {
    const report = computeCurationMilestones(
      [
        repo("owner/a", "2024-12-24", { currentStars: Number.NaN }),
        repo("owner/b", "2023-12-24", { currentStars: Number.POSITIVE_INFINITY }),
        repo("owner/c", "2022-12-24", { starsAtDiscovery: 0 }),
      ],
      { referenceDate: REFERENCE },
    );
    const text = JSON.stringify(report);
    expect(text).not.toContain("NaN");
    expect(text).not.toContain("Infinity");
  });

  it("reads a reference date given as a string", () => {
    const report = computeCurationMilestones([repo("owner/a", "2024-12-24")], {
      referenceDate: "2026-12-24T00:00:00.000Z",
    });
    expect(report.onThisDay[0]?.yearsAgo).toBe(2);
  });

  it("reads a reference date given as a Date", () => {
    const report = computeCurationMilestones([repo("owner/a", "2024-12-24")], {
      referenceDate: new Date("2026-12-24T00:00:00Z"),
    });
    expect(report.onThisDay[0]?.yearsAgo).toBe(2);
  });

  it("parses calendar dates and rejects impossible ones", () => {
    expect(parseMilestoneDateKey("2024-02-29")).toBe("2024-02-29");
    expect(parseMilestoneDateKey("2023-02-29")).toBeNull();
    expect(parseMilestoneDateKey("2024-02-29T10:00:00Z")).toBe("2024-02-29");
    expect(parseMilestoneDateKey("not a date")).toBeNull();
    expect(parseMilestoneDateKey(undefined)).toBeNull();
  });

  it("runs 5000 repositories well inside the CI budget", () => {
    const count = 5_000;
    const start = Date.parse("2016-01-01T00:00:00Z");
    const repos: MilestoneRepoInput[] = Array.from({ length: count }, (_, index) => ({
      fullName: `owner${index % 900}/repo-${index}`,
      starredAt: new Date(start + (index % 3000) * DAY_MS).toISOString().slice(0, 10),
      currentStars: 10 + (index % 4000),
      starsAtDiscovery: index % 3 === 0 ? 100 + (index % 500) : null,
      language: index % 2 === 0 ? "TypeScript" : "Rust",
    }));

    const started = performance.now();
    const report = computeCurationMilestones(repos, { referenceDate: REFERENCE });
    const elapsed = performance.now() - started;

    expect(report.totalStarred).toBe(count);
    expect(report.onThisDay.length).toBeLessThanOrEqual(5);
    expect(report.earlyScoutGems.length).toBeLessThanOrEqual(5);
    expect(elapsed).toBeLessThan(1000);
  });
});
