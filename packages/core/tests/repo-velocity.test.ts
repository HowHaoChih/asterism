import { describe, expect, it } from "vitest";
import {
  MAX_MILESTONE_DAYS,
  MAX_VELOCITY_POINTS,
  STAR_MILESTONES,
  averageDailyGainOver,
  computeRepoVelocity,
  type StarSnapshotPoint,
} from "../src/repoVelocity.ts";

const DAY = 86_400_000;
const START = Date.parse("2026-01-01");

function date(offset: number): string {
  return new Date(START + offset * DAY).toISOString().slice(0, 10);
}

/** Daily snapshots starting at `start` and changing by each listed amount. */
function daily(start: number, steps: number[]): StarSnapshotPoint[] {
  let stars = start;
  return [{ date: date(0), stars }, ...steps.map((step, i) => ({ date: date(i + 1), stars: (stars += step) }))];
}

const repeat = (count: number, step: number) => Array<number>(count).fill(step);
const phaseOf = (start: number, steps: number[]) => computeRepoVelocity(daily(start, steps)).phase;

describe("computeRepoVelocity: too little data", () => {
  it("reports nothing for an empty list", () => {
    expect(computeRepoVelocity([])).toEqual({
      points: [],
      currentStars: 0,
      totalGain: 0,
      avgDailyGain: 0,
      recentDailyGain: 0,
      priorDailyGain: 0,
      accelerationRatio: null,
      phase: "insufficient",
      nextMilestone: null,
    });
  });

  it("keeps the count of a single snapshot without estimating anything", () => {
    const report = computeRepoVelocity([{ date: "2026-01-01", stars: 420 }]);
    expect(report.phase).toBe("insufficient");
    expect(report.currentStars).toBe(420);
    expect(report.points).toEqual([{ dateKey: "2026-01-01", stars: 420, dailyDelta: 0 }]);
    expect(report.nextMilestone).toEqual({ targetStars: 500, remainingStars: 80, estimatedDays: null });
  });

  it("treats several snapshots of one day as a single point", () => {
    const report = computeRepoVelocity([
      { date: "2026-01-01T01:00:00Z", stars: 10 },
      { date: "2026-01-01T20:00:00Z", stars: 90 },
    ]);
    expect(report.phase).toBe("insufficient");
    expect(report.points).toHaveLength(1);
  });

  it.each([null, undefined, {}, "x"])("survives %j instead of a list", (input) => {
    expect(computeRepoVelocity(input as never).phase).toBe("insufficient");
  });

  it("states one rate for two points but compares nothing", () => {
    const report = computeRepoVelocity(daily(100, [8]));
    expect(report).toMatchObject({
      phase: "steady",
      avgDailyGain: 8,
      recentDailyGain: 8,
      priorDailyGain: 8,
      accelerationRatio: null,
    });
  });
});

describe("computeRepoVelocity: cleaning", () => {
  it("drops impossible and malformed dates", () => {
    const report = computeRepoVelocity([
      { date: "2026-02-30", stars: 1 },
      { date: "2026-13-01", stars: 1 },
      { date: "2025-02-29", stars: 1 },
      { date: "yesterday", stars: 1 },
      { date: "", stars: 1 },
      { date: "2026-01-01Tnoon", stars: 1 },
      { date: "2026-1-1", stars: 1 },
      { date: "2026-01-02", stars: 5 },
    ]);
    expect(report.points.map((p) => p.dateKey)).toEqual(["2026-01-02"]);
  });

  it("accepts a leap day", () => {
    expect(computeRepoVelocity([{ date: "2024-02-29", stars: 1 }]).points).toHaveLength(1);
  });

  it.each([NaN, Infinity, -Infinity, -1, 1e300, "12", null])("drops a star count of %s", (stars) => {
    const report = computeRepoVelocity([
      ...daily(10, [1, 1]),
      { date: date(9), stars: stars as number },
    ]);
    expect(report.points).toHaveLength(3);
    expect(report.currentStars).toBe(12);
  });

  it("skips empty entries", () => {
    const input = [null, ...daily(10, [1]), undefined] as StarSnapshotPoint[];
    expect(computeRepoVelocity(input).points).toHaveLength(2);
  });

  it("sorts by date without touching the input", () => {
    const input = daily(10, [1, 2, 3]).reverse();
    const copy = structuredClone(input);
    const report = computeRepoVelocity(Object.freeze(input));
    expect(report.points.map((p) => p.stars)).toEqual([10, 11, 13, 16]);
    expect(input).toEqual(copy);
  });

  it("keeps the highest count of a day in either order", () => {
    for (const pair of [[50, 70], [70, 50]]) {
      const report = computeRepoVelocity([
        { date: date(0), stars: 10 },
        ...pair.map((stars) => ({ date: date(1), stars })),
      ]);
      expect(report.currentStars).toBe(70);
    }
  });

  it("files a timestamp under its UTC day", () => {
    const report = computeRepoVelocity([
      { date: "2026-01-02T01:00:00+08:00", stars: 1 },
      { date: "2026-01-02T23:30:00", stars: 2 },
    ]);
    expect(report.points.map((p) => p.dateKey)).toEqual(["2026-01-01", "2026-01-02"]);
  });

  it("drops a timestamp that an offset moves out of the four-digit years", () => {
    expect(computeRepoVelocity([{ date: "9999-12-31T23:00:00-05:00", stars: 1 }]).points).toEqual([]);
  });

  it("keeps the latest 90 days and measures only those", () => {
    const report = computeRepoVelocity(daily(0, [...repeat(60, 100), ...repeat(89, 2)]));
    expect(report.points).toHaveLength(MAX_VELOCITY_POINTS);
    expect(report.points[0]).toEqual({ dateKey: date(60), stars: 6000, dailyDelta: 0 });
    expect(report.points.at(-1)?.dateKey).toBe(date(149));
    expect(report.totalGain).toBe(178);
    expect(report.avgDailyGain).toBe(2);
  });

  it("counts the limit after merging days", () => {
    const series = daily(0, repeat(89, 1));
    expect(computeRepoVelocity([...series, ...series]).points).toHaveLength(90);
  });
});

describe("computeRepoVelocity: rates", () => {
  it("reports the change of each day", () => {
    const report = computeRepoVelocity(daily(100, [5, 0, -3]));
    expect(report.points.map((p) => p.dailyDelta)).toEqual([0, 5, 0, -3]);
  });

  it("spreads growth over days without a snapshot", () => {
    const report = computeRepoVelocity([
      { date: date(0), stars: 100 },
      { date: date(7), stars: 170 },
    ]);
    expect(report.points[1].dailyDelta).toBe(10);
    expect(report.avgDailyGain).toBe(10);
  });

  it("rounds rates to one decimal", () => {
    const report = computeRepoVelocity([
      { date: date(0), stars: 100 },
      { date: date(3), stars: 110 },
    ]);
    expect(report.avgDailyGain).toBe(3.3);
    expect(report.points[1].dailyDelta).toBe(3.3);
  });

  it("splits the period by time, not by number of points", () => {
    const report = computeRepoVelocity([
      { date: date(0), stars: 1000 },
      { date: date(10), stars: 1100 },
      { date: date(18), stars: 1260 },
      { date: date(19), stars: 1280 },
      { date: date(20), stars: 1300 },
    ]);
    expect(report.priorDailyGain).toBe(10);
    expect(report.recentDailyGain).toBe(20);
    expect(report.accelerationRatio).toBe(2);
  });

  it("has no ratio after a flat or falling first half", () => {
    expect(computeRepoVelocity(daily(100, [0, 0, 5, 5])).accelerationRatio).toBeNull();
    expect(computeRepoVelocity(daily(100, [-2, -2, 5, 5])).accelerationRatio).toBeNull();
  });

  it("never returns -0", () => {
    const report = computeRepoVelocity([
      { date: date(0), stars: 100 },
      { date: date(50), stars: 99 },
    ]);
    expect(Object.is(report.avgDailyGain, 0)).toBe(true);
  });
});

describe("computeRepoVelocity: phase", () => {
  it("is surging when the pace doubles", () => {
    expect(phaseOf(1000, [...repeat(5, 10), ...repeat(5, 20)])).toBe("surging");
  });

  it("is surging when growth starts from nothing", () => {
    expect(phaseOf(1000, [...repeat(5, 0), ...repeat(5, 12)])).toBe("surging");
  });

  it("is accelerating when the pace rises by a quarter or more", () => {
    expect(phaseOf(1000, [...repeat(5, 20), ...repeat(5, 25)])).toBe("accelerating");
    expect(phaseOf(1000, [...repeat(5, 20), ...repeat(5, 39)])).toBe("accelerating");
  });

  it("does not call a pace below one star a day surging", () => {
    expect(phaseOf(100, [0, 0, 0, 0, 0, 1, 0, 1, 0, 1])).toBe("accelerating");
  });

  it("is steady for a constant or barely changing pace", () => {
    expect(phaseOf(1000, repeat(10, 10))).toBe("steady");
    expect(phaseOf(1000, [...repeat(5, 10), ...repeat(5, 11)])).toBe("steady");
    expect(phaseOf(1000, [...repeat(5, 10), ...repeat(5, 9)])).toBe("steady");
  });

  it("is steady for a flat line", () => {
    expect(phaseOf(1000, repeat(10, 0))).toBe("steady");
  });

  it("is cooling when the pace drops by a fifth or more", () => {
    expect(phaseOf(1000, [...repeat(5, 10), ...repeat(5, 8)])).toBe("cooling");
  });

  it("is cooling while stars are lost", () => {
    const report = computeRepoVelocity(daily(1000, repeat(6, -5)));
    expect(report).toMatchObject({ phase: "cooling", totalGain: -30, avgDailyGain: -5 });
  });

  it("ignores movement that is noise for the size of the repo", () => {
    const steps = [...repeat(5, 1), ...repeat(5, 5)];
    expect(phaseOf(1000, steps)).toBe("surging");
    expect(phaseOf(200_000, steps)).toBe("steady");
  });
});

describe("computeRepoVelocity: next milestone", () => {
  const milestone = (start: number, steps: number[]) =>
    computeRepoVelocity(daily(start, steps)).nextMilestone;

  it("divides what is left by the pace and rounds up", () => {
    expect(milestone(900, repeat(5, 9))).toEqual({
      targetStars: 1000,
      remainingStars: 55,
      estimatedDays: 7,
    });
  });

  it("uses the recent pace", () => {
    expect(milestone(700, [...repeat(5, 0), ...repeat(5, 20)])?.estimatedDays).toBe(10);
  });

  it.each(STAR_MILESTONES.map((value, i) => [value, STAR_MILESTONES[i + 1]]))(
    "moves on once %i is reached",
    (value, next) => {
      expect(milestone(value, [0])?.targetStars).toBe(next);
      expect(milestone(value - 1, [0])).toMatchObject({ targetStars: value, remainingStars: 1 });
    },
  );

  it("has no milestone beyond the last one", () => {
    expect(milestone(500_000, [100])).toBeNull();
  });

  it("gives no estimate without recent growth", () => {
    expect(milestone(300, repeat(4, 0))?.estimatedDays).toBeNull();
    expect(milestone(300, repeat(4, -1))?.estimatedDays).toBeNull();
    expect(milestone(300, [20, 20, -1, -1])?.estimatedDays).toBeNull();
  });

  it("caps a very distant estimate", () => {
    const report = computeRepoVelocity([
      { date: date(0), stars: 250_000 },
      { date: date(50), stars: 250_001 },
    ]);
    expect(report.nextMilestone?.estimatedDays).toBe(MAX_MILESTONE_DAYS);
  });
});

describe("averageDailyGainOver", () => {
  const points = computeRepoVelocity(daily(1000, [...repeat(23, 2), ...repeat(7, 10)])).points;

  it("measures the window that ends at the last point", () => {
    expect(averageDailyGainOver(points, 7)).toBe(10);
    expect(averageDailyGainOver(points, 30)).toBe(3.9);
  });

  it("is null when the history does not cover the window", () => {
    expect(averageDailyGainOver(points.slice(-6), 7)).toBeNull();
    expect(averageDailyGainOver(points.slice(-10), 30)).toBeNull();
    expect(averageDailyGainOver(points.slice(-1), 7)).toBeNull();
    expect(averageDailyGainOver([], 7)).toBeNull();
  });

  it("accepts the 30 daily points the app stores, which span 29 days", () => {
    expect(averageDailyGainOver(points.slice(-30), 30)).toBe(3.9);
  });

  it("divides by the days that really passed when the window starts in a gap", () => {
    const sparse = [
      { dateKey: date(0), stars: 0 },
      { dateKey: date(10), stars: 100 },
      { dateKey: date(20), stars: 150 },
    ];
    expect(averageDailyGainOver(sparse, 7)).toBe(5);
  });
});
