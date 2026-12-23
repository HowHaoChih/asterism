import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY_POINTS_PER_REPO,
  MAX_TRACKED_HISTORY_REPOS,
  MIN_SPARKLINE_POINTS,
  buildSparklineGeometry,
  computeStarTrajectory,
  normalizeStarHistory,
  recordStarSnapshots,
  type StarHistoryMap,
  type StarHistoryPoint,
} from "../src/starHistory.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-06-30T12:00:00.000Z");

/** Date `offset` days from NOW. */
function date(offset: number): string {
  return new Date(NOW + offset * DAY).toISOString().slice(0, 10);
}

/** Consecutive daily points whose last one falls on NOW. */
function daily(stars: number[]): StarHistoryPoint[] {
  return stars.map((s, i) => ({ d: date(i - stars.length + 1), s }));
}

/** Daily series starting at `start` and growing by each listed amount. */
function growing(start: number, steps: number[]): StarHistoryPoint[] {
  const stars = [start];
  for (const step of steps) stars.push(stars[stars.length - 1] + step);
  return daily(stars);
}

function repeat(value: number, times: number): number[] {
  return Array.from({ length: times }, () => value);
}

function repoMap(...entries: Array<[string, number]>) {
  return Object.fromEntries(entries.map(([fullName, stars]) => [fullName, { fullName, stars }]));
}

function bulkHistory(repos: number, points: number): StarHistoryMap {
  const out: StarHistoryMap = {};
  for (let i = 0; i < repos; i++) {
    out[`owner${i}/repo${i}`] = daily(Array.from({ length: points }, (_, j) => 1000 + i + j * 3));
  }
  return out;
}

/** Fastest of several runs, so a GC pause or a busy machine does not decide the result. */
function fastest(fn: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 12; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

describe("normalizeStarHistory", () => {
  it.each([[null], [undefined], [42], ["text"], [[]], [true]])("returns {} for %j", (raw) => {
    expect(normalizeStarHistory(raw)).toEqual({});
  });

  it("keeps valid data unchanged", () => {
    const history = { "a/b": daily([1, 2, 3]) };
    expect(normalizeStarHistory(history)).toEqual(history);
  });

  it("lowercases keys and rejects ones that are not owner/repo", () => {
    const points = daily([1]);
    const out = normalizeStarHistory({
      "Foo/Bar": points, nope: points, "a/b/c": points, "/x": points, "x/": points, "a b/c": points,
    });
    expect(Object.keys(out)).toEqual(["foo/bar"]);
  });

  it("merges keys that differ only by case", () => {
    const out = normalizeStarHistory({
      "Foo/Bar": [{ d: "2026-06-02", s: 2 }],
      "foo/bar": [{ d: "2026-06-01", s: 1 }],
    });
    expect(out).toEqual({ "foo/bar": [{ d: "2026-06-01", s: 1 }, { d: "2026-06-02", s: 2 }] });
  });

  it.each([
    ["2026-6-1"], ["2026-02-30"], ["2026-13-01"], ["2026-00-10"], ["2026-01-00"], ["2026-0x-01"], ["2026/06/01"],
    ["2026-06-01T00:00:00Z"], [""], [20260601], [null],
  ])("rejects date %j", (d) => {
    expect(normalizeStarHistory({ "a/b": [{ d, s: 1 }] })).toEqual({});
  });

  it("accepts a leap day only in a leap year", () => {
    const out = normalizeStarHistory({ "a/b": [{ d: "2028-02-29", s: 1 }, { d: "2026-02-29", s: 1 }] });
    expect(out["a/b"]).toEqual([{ d: "2028-02-29", s: 1 }]);
  });

  it.each([[-1], [1.5], [NaN], [Infinity], ["12"], [null]])("rejects star count %j", (s) => {
    expect(normalizeStarHistory({ "a/b": [{ d: "2026-06-01", s }] })).toEqual({});
  });

  it("accepts zero stars", () => {
    expect(normalizeStarHistory({ "a/b": [{ d: "2026-06-01", s: 0 }] })["a/b"]).toHaveLength(1);
  });

  it("sorts ascending and keeps the last entry of a duplicated date", () => {
    const out = normalizeStarHistory({
      "a/b": [{ d: "2026-06-03", s: 3 }, { d: "2026-06-01", s: 1 }, { d: "2026-06-03", s: 9 }],
    });
    expect(out["a/b"]).toEqual([{ d: "2026-06-01", s: 1 }, { d: "2026-06-03", s: 9 }]);
  });

  it("strips unknown fields and skips malformed points", () => {
    const out = normalizeStarHistory({
      "a/b": [null, 1, [], {}, { d: "2026-06-01", s: 1, junk: "x" }],
      "c/d": "not a list",
    });
    expect(out).toEqual({ "a/b": [{ d: "2026-06-01", s: 1 }] });
  });

  it("keeps the newest 30 points", () => {
    const out = normalizeStarHistory({ "a/b": daily(Array.from({ length: 45 }, (_, i) => i)) });
    expect(out["a/b"]).toHaveLength(MAX_HISTORY_POINTS_PER_REPO);
    expect(out["a/b"][0].s).toBe(15);
    expect(out["a/b"].at(-1)?.s).toBe(44);
  });

  it("caps repos at 1500 and drops the stalest", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS, 1);
    const out = normalizeStarHistory({ "stale/repo": [{ d: date(-50), s: 1 }], ...history });
    expect(Object.keys(out)).toHaveLength(MAX_TRACKED_HISTORY_REPOS);
    expect(out["stale/repo"]).toBeUndefined();
  });

  it("is idempotent and does not mutate its input", () => {
    const raw = { "A/B": [{ d: "2026-06-03", s: 3 }, { d: "2026-06-01", s: 1 }] };
    const before = structuredClone(raw);
    const once = normalizeStarHistory(raw);
    expect(raw).toEqual(before);
    expect(normalizeStarHistory(once)).toEqual(once);
  });

  it("is not affected by a __proto__ key", () => {
    const out = normalizeStarHistory(JSON.parse('{"__proto__":[{"d":"2026-06-01","s":1}]}'));
    expect(Object.keys(out)).toEqual([]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});

describe("recordStarSnapshots", () => {
  it("records today's stars under a lowercase key", () => {
    expect(recordStarSnapshots({}, repoMap(["Foo/Bar", 10]), { now: NOW })).toEqual({
      "foo/bar": [{ d: "2026-06-30", s: 10 }],
    });
  });

  it("replaces the value on a later sync of the same day", () => {
    let history = recordStarSnapshots({}, repoMap(["a/b", 10]), { now: NOW });
    history = recordStarSnapshots(history, repoMap(["a/b", 12]), { now: NOW + 3_600_000 });
    expect(history["a/b"]).toEqual([{ d: "2026-06-30", s: 12 }]);
  });

  it("returns the same reference when nothing changed", () => {
    const history = recordStarSnapshots({}, repoMap(["a/b", 10]), { now: NOW });
    expect(recordStarSnapshots(history, repoMap(["a/b", 10]), { now: NOW })).toBe(history);
  });

  it("splits days at UTC midnight", () => {
    const midnight = Date.parse("2026-07-01T00:00:00.000Z");
    let history = recordStarSnapshots({}, repoMap(["a/b", 1]), { now: midnight - 1 });
    history = recordStarSnapshots(history, repoMap(["a/b", 2]), { now: midnight });
    expect(history["a/b"].map((p) => p.d)).toEqual(["2026-06-30", "2026-07-01"]);
  });

  it("drops the oldest point after 30 days", () => {
    let history: StarHistoryMap = {};
    for (let i = 0; i < 40; i++) {
      history = recordStarSnapshots(history, repoMap(["a/b", i]), { now: NOW + i * DAY });
    }
    expect(history["a/b"]).toHaveLength(MAX_HISTORY_POINTS_PER_REPO);
    expect(history["a/b"][0]).toEqual({ d: date(10), s: 10 });
    expect(history["a/b"].at(-1)).toEqual({ d: date(39), s: 39 });
  });

  it("does not mutate the input history", () => {
    const history = { "a/b": daily([1, 2]) };
    const before = structuredClone(history);
    recordStarSnapshots(history, repoMap(["a/b", 99], ["c/d", 1]), { now: NOW });
    expect(history).toEqual(before);
  });

  it("keeps the history of repos missing from this sync", () => {
    const history = { "a/b": daily([1, 2]) };
    const out = recordStarSnapshots(history, repoMap(["c/d", 1]), { now: NOW });
    expect(out["a/b"]).toBe(history["a/b"]);
  });

  it("skips invalid star counts and names", () => {
    const repos = repoMap(["a/b", NaN], ["c/d", -1], ["e/f", 1.5], ["noslash", 5]);
    expect(recordStarSnapshots({}, repos, { now: NOW })).toEqual({});
  });

  it("returns the history unchanged for an invalid clock", () => {
    const history = { "a/b": daily([1]) };
    expect(recordStarSnapshots(history, repoMap(["a/b", 5]), { now: NaN })).toBe(history);
  });

  it("keeps dates ordered when an earlier sync ran with the clock ahead", () => {
    const history = { "a/b": [{ d: date(-1), s: 1 }, { d: date(5), s: 9 }] };
    const out = recordStarSnapshots(history, repoMap(["a/b", 2]), { now: NOW });
    expect(out["a/b"].map((p) => p.d)).toEqual([date(-1), date(0), date(5)]);
  });

  it("evicts the least recently updated repo beyond 1500", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS, 2);
    history["owner7/repo7"] = [{ d: date(-20), s: 1 }];
    const out = recordStarSnapshots(history, repoMap(["new/repo", 1]), { now: NOW });
    expect(Object.keys(out)).toHaveLength(MAX_TRACKED_HISTORY_REPOS);
    expect(out["owner7/repo7"]).toBeUndefined();
    expect(out["new/repo"]).toHaveLength(1);
  });

  it("protects keepKeys, whatever their case, even when they are the stalest", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS, 2);
    history["owner7/repo7"] = [{ d: date(-20), s: 1 }];
    history["owner8/repo8"] = [{ d: date(-10), s: 1 }];
    const out = recordStarSnapshots(history, repoMap(["new/repo", 1]), {
      now: NOW,
      keepKeys: new Set(["Owner7/Repo7"]),
    });
    expect(out["owner7/repo7"]).toBeDefined();
    expect(out["owner8/repo8"]).toBeUndefined();
  });

  it("holds the hard cap when keepKeys alone exceeds it", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS + 50, 1);
    const out = recordStarSnapshots(history, {}, { now: NOW, keepKeys: new Set(Object.keys(history)) });
    expect(Object.keys(out)).toHaveLength(MAX_TRACKED_HISTORY_REPOS);
  });

  it("honours a lower cap from the caller, here and when normalizing", () => {
    const history = bulkHistory(20, 2);
    const out = recordStarSnapshots(history, repoMap(["new/repo", 1]), {
      now: NOW,
      keepKeys: new Set(["new/repo"]),
      maxRepos: 5,
    });
    expect(Object.keys(out)).toHaveLength(5);
    expect(out["new/repo"]).toHaveLength(1);
    expect(Object.keys(normalizeStarHistory(history, { maxRepos: 5 }))).toHaveLength(5);
  });

  it("prefers longer histories when every repo was synced today", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS, 5);
    const out = recordStarSnapshots(history, repoMap(["aaa/new", 1]), { now: NOW });
    expect(out["aaa/new"]).toBeUndefined();
    expect(Object.keys(out)).toHaveLength(MAX_TRACKED_HISTORY_REPOS);
  });
});

describe("computeStarTrajectory", () => {
  it("reports insufficient data without points", () => {
    expect(computeStarTrajectory([])).toEqual({
      hasEnoughData: false, pointCount: 0, spanDays: 0, deltaTotal: 0, ratePerDay: 0,
      isAccelerating: false, direction: "insufficient",
    });
  });

  it("handles a single point without dividing by zero", () => {
    expect(computeStarTrajectory(daily([5]))).toMatchObject({ ratePerDay: 0, direction: "insufficient" });
  });

  it("claims no trend from two points", () => {
    const out = computeStarTrajectory(daily([10, 500]));
    expect(out).toMatchObject({ hasEnoughData: false, deltaTotal: 490, direction: "insufficient" });
    expect(out.recent7dRate).toBeUndefined();
  });

  it("derives rates from elapsed days, not from the number of points", () => {
    const out = computeStarTrajectory([
      { d: "2026-06-01", s: 100 }, { d: "2026-06-05", s: 120 }, { d: "2026-06-11", s: 150 },
    ]);
    expect(out).toMatchObject({ pointCount: 3, spanDays: 10, deltaTotal: 50, ratePerDay: 5 });
  });

  it("omits acceleration when there is no earlier period", () => {
    const out = computeStarTrajectory(growing(100, repeat(5, 4)));
    expect(out).toMatchObject({ recent7dRate: 5, isAccelerating: false, direction: "rising" });
    expect(out).not.toHaveProperty("acceleration");
  });

  it("detects a surge", () => {
    const out = computeStarTrajectory(growing(100, [...repeat(2, 10), ...repeat(20, 7)]));
    expect(out).toMatchObject({
      recent7dRate: 20, acceleration: 18, isAccelerating: true, direction: "surging",
    });
  });

  it("reports moderate acceleration as rising", () => {
    const out = computeStarTrajectory(growing(100, [...repeat(10, 10), ...repeat(15, 7)]));
    expect(out).toMatchObject({ acceleration: 5, isAccelerating: true, direction: "rising" });
  });

  it("reports constant growth as rising without acceleration", () => {
    const out = computeStarTrajectory(growing(100, repeat(10, 20)));
    expect(out).toMatchObject({ acceleration: 0, isAccelerating: false, direction: "rising" });
  });

  it("reports a sharp slowdown as cooling even while stars still grow", () => {
    const out = computeStarTrajectory(growing(100, [...repeat(20, 10), ...repeat(4, 7)]));
    expect(out).toMatchObject({ acceleration: -16, isAccelerating: false, direction: "cooling" });
  });

  it("reports star loss as cooling", () => {
    expect(computeStarTrajectory(growing(500, repeat(-3, 5))).direction).toBe("cooling");
  });

  it("reports a flat series as steady", () => {
    expect(computeStarTrajectory(daily(repeat(42, 15)))).toMatchObject({
      deltaTotal: 0, ratePerDay: 0, acceleration: 0, direction: "steady",
    });
  });

  it("scales the noise threshold with repo size", () => {
    expect(computeStarTrajectory(growing(200_000, repeat(5, 6))).direction).toBe("steady");
    expect(computeStarTrajectory(growing(200, repeat(5, 6))).direction).toBe("rising");
  });

  it("does not call a handful of stars a surge", () => {
    const out = computeStarTrajectory(growing(10, [...repeat(0, 10), 1, 0, 1, 0, 1, 0, 1]));
    expect(out.direction).toBe("rising");
  });

  it("omits the recent rate when the data is stale relative to now", () => {
    const points = growing(100, repeat(10, 10));
    expect(computeStarTrajectory(points, { now: NOW }).recent7dRate).toBe(10);
    expect(computeStarTrajectory(points, { now: NOW + 20 * DAY })).not.toHaveProperty("recent7dRate");
  });

  it("ignores points dated after now", () => {
    const points = [...growing(100, repeat(1, 4)), { d: date(10), s: 99_999 }];
    expect(computeStarTrajectory(points, { now: NOW })).toMatchObject({ pointCount: 5, deltaTotal: 4 });
  });

  it("gives the same result for unsorted input and leaves it untouched", () => {
    const points = growing(100, repeat(3, 12));
    const reversed = [...points].reverse();
    const before = structuredClone(reversed);
    expect(computeStarTrajectory(reversed)).toEqual(computeStarTrajectory(points));
    expect(reversed).toEqual(before);
  });
});

describe("buildSparklineGeometry", () => {
  it.each([[0], [1], [2]])("returns null for %i points", (count) => {
    expect(count).toBeLessThan(MIN_SPARKLINE_POINTS);
    expect(buildSparklineGeometry(daily(repeat(5, count)))).toBeNull();
  });

  it("does not count duplicate dates or malformed points towards the minimum", () => {
    const points = [...daily([1, 2]), { d: date(0), s: 3 }, { d: "bad", s: 4 }];
    expect(buildSparklineGeometry(points)).toBeNull();
  });

  it("maps stars into the padded box with the maximum on top", () => {
    expect(buildSparklineGeometry(daily([0, 5, 10]), { width: 100, height: 20, padding: 2 })).toEqual({
      polyline: "2,18 50,10 98,2",
      areaPath: "M2,18 L50,10 L98,2 L98,18 L2,18 Z",
      lastPoint: { x: 98, y: 2 },
      minStars: 0,
      maxStars: 10,
      flat: false,
    });
  });

  it("centres a flat line without NaN", () => {
    const out = buildSparklineGeometry(daily([7, 7, 7]), { width: 100, height: 20, padding: 2 });
    expect(out).toMatchObject({ polyline: "2,10 50,10 98,10", flat: true, minStars: 7, maxStars: 7 });
    expect(out?.areaPath).not.toMatch(/NaN|Infinity/);
  });

  it("spaces points by elapsed time", () => {
    const points = [{ d: date(-10), s: 1 }, { d: date(-9), s: 2 }, { d: date(0), s: 3 }];
    const out = buildSparklineGeometry(points, { width: 100, height: 20, padding: 0 });
    expect(out?.polyline.split(" ").map((p) => p.split(",")[0])).toEqual(["0", "10", "100"]);
  });

  it("rounds every coordinate to at most one decimal", () => {
    const out = buildSparklineGeometry(daily([1, 2, 5, 11, 17, 18, 31]), { width: 97, height: 23 });
    const numbers = `${out?.polyline} ${out?.areaPath}`.match(/-?\d+(\.\d+)?/g) ?? [];
    expect(numbers.length).toBeGreaterThan(0);
    for (const n of numbers) expect(n).toMatch(/^\d+(\.\d)?$/);
  });

  it("stays finite and in bounds for unusable dimensions", () => {
    const fallback = buildSparklineGeometry(daily([1, 2, 3]));
    const bad = { width: NaN, height: -5, padding: Infinity };
    expect(buildSparklineGeometry(daily([1, 2, 3]), bad)).toEqual(fallback);
    const squeezed = buildSparklineGeometry(daily([1, 2, 3]), { width: 10, height: 10, padding: 50 });
    expect(squeezed?.polyline).toBe("5,5 5,5 5,5");
  });
});

describe("scale", () => {
  it("records a 1500-repo daily sync in under 150 ms", () => {
    const history = bulkHistory(MAX_TRACKED_HISTORY_REPOS, 30);
    const repos = repoMap(
      ...Object.keys(history).map((key, i): [string, number] => [key, 5000 + i]),
    );
    expect(fastest(() => recordStarSnapshots(history, repos, { now: NOW + DAY }))).toBeLessThan(150);
  });

  it("normalizes 1000 repos x 30 days in under 150 ms", () => {
    const history = bulkHistory(1000, 30);
    expect(fastest(() => normalizeStarHistory(history))).toBeLessThan(150);
  });

  it("computes trajectory and geometry for 100 visible repos in under 150 ms", () => {
    const series = Object.values(bulkHistory(100, 30));
    const run = () => {
      for (const points of series) {
        computeStarTrajectory(points, { now: NOW });
        buildSparklineGeometry(points);
      }
    };
    expect(fastest(run)).toBeLessThan(150);
  });

  it("stays below 30 bytes per stored point", () => {
    // {"d":"YYYY-MM-DD","s":n} costs about 28 bytes, so 1,000 repos x 30 days is about 850 KB.
    const bytes = JSON.stringify(bulkHistory(1000, 30)).length;
    expect(bytes / 30_000).toBeLessThan(30);
  });
});
