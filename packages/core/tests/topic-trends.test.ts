import { describe, expect, it, vi } from "vitest";
import {
  computeTopicTrends,
  type TopicSignalEventInput,
  type TopicTrendWindowDays,
} from "../src/topicTrends.ts";

const REF = "2026-12-24T12:00:00.000Z";
const REF_MS = Date.parse(REF);
const DAY = 86_400_000;

const iso = (daysAgo: number) => new Date(REF_MS - daysAgo * DAY).toISOString();

function event(
  daysAgo: number,
  overrides: Partial<TopicSignalEventInput> = {},
): TopicSignalEventInput {
  return {
    repoFullName: "acme/tool",
    curatorLogin: "alice",
    timestamp: iso(daysAgo),
    topics: ["rust"],
    ...overrides,
  };
}

/** `current` and `previous` signals for "rust" in a 7-day window, spread over `curators`. */
function signals(current: number, previous: number, curators = 1): TopicSignalEventInput[] {
  return [
    ...Array.from({ length: current }, (_, i) =>
      event(1, { curatorLogin: `curator-${i % curators}` }),
    ),
    ...Array.from({ length: previous }, () => event(10)),
  ];
}

const run = (events: readonly TopicSignalEventInput[], windowDays: TopicTrendWindowDays = 7) =>
  computeTopicTrends(events, { windowDays, referenceDate: REF });

const only = (events: readonly TopicSignalEventInput[], windowDays?: TopicTrendWindowDays) => {
  const { rows } = run(events, windowDays);
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe("momentum states", () => {
  it("calls a new topic with two curators a breakout", () => {
    expect(only(signals(2, 0, 2)).state).toBe("breakout");
  });

  it("calls a new topic with one curator rising, however often they star", () => {
    expect(only(signals(9, 0, 1)).state).toBe("rising");
  });

  it("breaks out at exactly +75%", () => {
    expect(only(signals(7, 4, 2))).toMatchObject({ deltaPercent: 75, state: "breakout" });
  });

  it("only rises just below +75%", () => {
    expect(only(signals(17, 10, 3))).toMatchObject({ deltaPercent: 70, state: "rising" });
  });

  it("needs a second curator even at +200%", () => {
    expect(only(signals(6, 2, 1))).toMatchObject({ deltaPercent: 200, state: "rising" });
  });

  it("does not let curators of the baseline window count towards a breakout", () => {
    const row = only([event(1), event(2), event(10, { curatorLogin: "bob" })]);
    expect(row).toMatchObject({ uniqueCurators: 1, deltaPercent: 100, state: "rising" });
  });

  it("rises from +25%", () => {
    expect(only(signals(5, 4, 2))).toMatchObject({ deltaPercent: 25, state: "rising" });
  });

  it("stays steady inside the band on both sides", () => {
    expect(only(signals(6, 5, 2))).toMatchObject({ deltaPercent: 20, state: "steady" });
    expect(only(signals(4, 5, 2))).toMatchObject({ deltaPercent: -20, state: "steady" });
    expect(only(signals(5, 5, 2))).toMatchObject({ deltaPercent: 0, state: "steady" });
  });

  it("cools from -25%", () => {
    expect(only(signals(3, 4, 2))).toMatchObject({ deltaPercent: -25, state: "cooling" });
  });

  it("keeps a topic that went silent as cooling at -100%", () => {
    expect(only(signals(0, 3))).toMatchObject({
      currentCount: 0,
      previousCount: 3,
      deltaPercent: -100,
      uniqueCurators: 0,
      uniqueRepos: 0,
      state: "cooling",
      sparkline: [0, 0, 0, 0, 0, 0, 0],
      topRepos: [],
    });
  });
});

describe("delta safety", () => {
  it("clamps a huge jump to 999", () => {
    expect(only(signals(40, 1, 2)).deltaPercent).toBe(999);
  });

  it("reports 999 and no baseline for a new topic, never Infinity", () => {
    expect(only(signals(1, 0))).toMatchObject({ deltaPercent: 999, previousCount: 0 });
  });

  it("stays a whole number in range for every small combination", () => {
    for (let current = 0; current <= 12; current += 1) {
      for (let previous = 0; previous <= 12; previous += 1) {
        for (const row of run(signals(current, previous, 2)).rows) {
          expect(Number.isInteger(row.deltaPercent)).toBe(true);
          expect(row.deltaPercent).toBeGreaterThanOrEqual(-100);
          expect(row.deltaPercent).toBeLessThanOrEqual(999);
        }
      }
    }
  });
});

describe("windows", () => {
  it("counts both edges of the current window", () => {
    const row = only([event(0), event(7)]);
    expect(row).toMatchObject({ currentCount: 2, previousCount: 0 });
  });

  it("puts a signal one millisecond before the window into the baseline", () => {
    const row = only([event(7, { timestamp: new Date(REF_MS - 7 * DAY - 1).toISOString() })]);
    expect(row).toMatchObject({ currentCount: 0, previousCount: 1 });
  });

  it("includes the start of the baseline and nothing older", () => {
    expect(only([event(14)]).previousCount).toBe(1);
    const older = event(14, { timestamp: new Date(REF_MS - 14 * DAY - 1).toISOString() });
    expect(run([older]).rows).toEqual([]);
  });

  it.each([
    [7, 1, 1],
    [30, 2, 1],
    [90, 3, 1],
  ] as const)("compares %i days with the %i-day baseline", (windowDays, current, previous) => {
    const events = [event(3), event(12), event(45), event(120)];
    expect(only(events, windowDays)).toMatchObject({
      currentCount: current,
      previousCount: previous,
    });
    expect(run(events, windowDays).windowDays).toBe(windowDays);
  });

  it("defaults to 30 days, also for an unsupported window", () => {
    expect(computeTopicTrends([], { referenceDate: REF }).windowDays).toBe(30);
    expect(
      computeTopicTrends([], { windowDays: 14 as TopicTrendWindowDays, referenceDate: REF })
        .windowDays,
    ).toBe(30);
  });
});

describe("sparkline", () => {
  it("puts one signal per day into seven aligned buckets, oldest first", () => {
    const events = [6.5, 5.5, 5.4, 3.5, 0.5, 0.4, 0.3].map((daysAgo) => event(daysAgo));
    expect(only(events).sparkline).toEqual([1, 2, 0, 1, 0, 0, 3]);
  });

  it("starts a new bucket exactly on its boundary", () => {
    expect(only([event(7), event(6), event(1), event(0)]).sparkline).toEqual([
      1, 1, 0, 0, 0, 0, 2,
    ]);
  });

  it.each([7, 30, 90] as const)("has seven buckets that sum to the count over %i days", (days) => {
    const events = Array.from({ length: 200 }, (_, i) => event((i * days) / 200));
    const row = only(events, days);
    expect(row.sparkline).toHaveLength(7);
    expect(row.sparkline.reduce((sum, n) => sum + n, 0)).toBe(row.currentCount);
    for (const count of row.sparkline) expect(count).toBeGreaterThanOrEqual(28);
  });

  it("leaves the baseline out", () => {
    expect(only([event(1), event(8), event(9)]).sparkline).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
});

describe("timestamps", () => {
  it.each(["", "not a date", "1", "2026-13-01", "2026-02-30T00:00:00Z", "2026-12-24T99:00:00Z"])(
    "ignores the invalid timestamp %j",
    (timestamp) => {
      // A wide window, so that a lenient parser would have let the rolled-over dates in.
      const report = computeTopicTrends([event(0, { timestamp })], {
        windowDays: 90,
        referenceDate: "2026-04-01",
      });
      expect(report).toMatchObject({ totalEventsInWindow: 0, rows: [] });
    },
  );

  it("ignores future signals, even one millisecond ahead", () => {
    const next = event(0, { timestamp: new Date(REF_MS + 1).toISOString() });
    expect(run([next, event(-3)])).toMatchObject({ totalEventsInWindow: 0, rows: [] });
  });

  it("reads valid forms like Date.parse does", () => {
    // A report whose reference is the timestamp itself puts the event on its very last moment.
    for (const timestamp of [
      "2028-02-29T23:59:59.999Z",
      "2026-01-31T00:00:00.5Z",
      "2026-07-01T08:30:00+05:45",
      "2026-07-01T22:30-09:30",
      "2026-07-01",
    ]) {
      const count = (shift: number) =>
        computeTopicTrends([event(0, { timestamp })], {
          windowDays: 7,
          referenceDate: new Date(Date.parse(timestamp) + shift),
        }).totalEventsInWindow;
      expect([timestamp, count(0), count(-1)]).toEqual([timestamp, 1, 0]);
    }
  });

  it("honours offsets and reads a missing one as UTC", () => {
    const at = (timestamp: string) => run([event(0, { timestamp })]).totalEventsInWindow;
    expect(at("2026-12-24T20:00:00+08:00")).toBe(1);
    expect(at("2026-12-24T12:00:00-01:00")).toBe(0);
    expect(at("2026-12-24T12:00:00")).toBe(1);
    expect(at("2026-12-24T12:00:01")).toBe(0);
    expect(at("2026-12-24T12:00:00.001Z")).toBe(0);
  });

  it("takes the reference as a Date or a string and uses now for an invalid one", () => {
    const events = signals(3, 1, 2);
    expect(computeTopicTrends(events, { windowDays: 7, referenceDate: new Date(REF_MS) })).toEqual(
      run(events),
    );
    vi.useFakeTimers({ now: REF_MS });
    try {
      for (const referenceDate of [undefined, "nonsense", new Date(Number.NaN)]) {
        expect(computeTopicTrends(events, { windowDays: 7, referenceDate })).toEqual(run(events));
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("topics and languages", () => {
  it("merges spellings into one lowercase slug", () => {
    const row = only([
      event(1, { topics: ["Machine Learning"] }),
      event(1, { topics: ["  machine-learning "] }),
    ]);
    expect(row).toMatchObject({ topic: "machine-learning", currentCount: 2 });
  });

  it("counts the language as a topic, once per event", () => {
    const row = only([event(1, { topics: ["rust", "RUST"], language: "Rust" })]);
    expect(row).toMatchObject({ topic: "rust", currentCount: 1 });
    expect(only([event(1, { topics: undefined, language: "C++" })]).topic).toBe("c++");
  });

  it("drops empty, symbol-only and overlong topics", () => {
    const topics = ["", "   ", "---", "x".repeat(51), "x".repeat(50)];
    expect(only([event(1, { topics })]).topic).toBe("x".repeat(50));
  });

  it("keeps topics in other scripts", () => {
    expect(only([event(1, { topics: ["機器學習"] })]).topic).toBe("機器學習");
  });

  it("counts an event without topics in the total only", () => {
    expect(run([event(1, { topics: [], language: null })])).toMatchObject({
      totalEventsInWindow: 1,
      rows: [],
    });
  });

  it("survives names of object members", () => {
    const { rows } = run([event(1, { topics: ["constructor", "__proto__"] })]);
    expect(rows.map((row) => row.topic)).toEqual(["__proto__", "constructor"]);
  });
});

describe("curators and repos", () => {
  it("counts curators without regard to case and skips missing ones", () => {
    const row = only(
      ["Alice", "alice", null, undefined, " "].map((curatorLogin) => event(1, { curatorLogin })),
    );
    expect(row).toMatchObject({ currentCount: 5, uniqueCurators: 1, state: "rising" });
  });

  it("lists the three repos with the most signals, ties by name", () => {
    const names = ["z/one", "b/two", "b/two", "c/one", "a/one", "Z/One"];
    const row = only(names.map((repoFullName) => event(1, { repoFullName })));
    expect(row.uniqueRepos).toBe(4);
    expect(row.topRepos).toEqual(["Z/One", "b/two", "a/one"]);
  });

  it("skips malformed events", () => {
    const broken = [
      null,
      undefined,
      {},
      event(1, { repoFullName: "  " }),
      event(1, { topics: "rust" as unknown as string[] }),
      event(1, { topics: [null, 3, "go"] as unknown as string[] }),
    ] as TopicSignalEventInput[];
    expect(run(broken)).toMatchObject({ totalEventsInWindow: 2, rows: [{ topic: "go" }] });
    expect(run(null as unknown as TopicSignalEventInput[]).rows).toEqual([]);
  });
});

describe("report", () => {
  const mixed = [
    ...Array.from({ length: 10 }, () => event(1, { topics: ["steady"] })),
    ...Array.from({ length: 10 }, () => event(10, { topics: ["steady"] })),
    ...Array.from({ length: 8 }, () => event(10, { topics: ["fading"] })),
    event(1, { topics: ["fresh"] }),
    event(1, { topics: ["fresh"], curatorLogin: "bob" }),
    event(1, { topics: ["single"] }),
  ];

  it("lists breakouts first, then by activity over both windows", () => {
    const report = run(mixed);
    expect(report.rows.map((row) => row.topic)).toEqual(["fresh", "steady", "fading", "single"]);
    expect(report.breakoutTopics).toEqual([report.rows[0]]);
    expect(report.totalEventsInWindow).toBe(13);
  });

  it("applies the limit without touching the total", () => {
    const limited = (limit: number) =>
      computeTopicTrends(mixed, { windowDays: 7, referenceDate: REF, limit });
    expect(limited(2).rows.map((row) => row.topic)).toEqual(["fresh", "steady"]);
    expect(limited(2).totalEventsInWindow).toBe(13);
    expect(limited(0)).toMatchObject({ rows: [], breakoutTopics: [] });
    expect(limited(Number.NaN).rows).toHaveLength(4);
    expect(limited(-1).rows).toHaveLength(4);
  });

  it("returns 40 rows by default", () => {
    const events = Array.from({ length: 60 }, (_, i) => event(1, { topics: [`topic-${i}`] }));
    expect(run(events).rows).toHaveLength(40);
  });

  it("does not depend on the order of the events and leaves them alone", () => {
    const events = bulk(600);
    const before = structuredClone(events);
    const expected = run(events, 30);
    expect(run([...events].reverse(), 30)).toEqual(expected);
    expect(run([...events.slice(250), ...events.slice(0, 250)], 30)).toEqual(expected);
    expect(events).toEqual(before);
  });

  it("handles 5,000 events in under 80 ms", () => {
    const events = bulk(5000);
    // The fastest run is the one other processes disturbed least.
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 12; i += 1) {
      const from = performance.now();
      const { rows } = run(events, 90);
      best = Math.min(best, performance.now() - from);
      expect(rows).toHaveLength(40);
    }
    console.info(`[topic-trends] 5,000 events: ${best.toFixed(2)} ms`);
    expect(best).toBeLessThan(80);
  });
});

/** Varied but fixed events over 200 days: 6 topics each out of 300, 120 curators, 900 repos. */
function bulk(count: number): TopicSignalEventInput[] {
  return Array.from({ length: count }, (_, i) =>
    event(((i * 37) % 2000) / 10, {
      repoFullName: `${i % 2 ? "Owner" : "owner"}/repo-${(i * 13) % 900}`,
      curatorLogin: `curator-${(i * 7) % 120}`,
      language: ["Rust", "Go", "TypeScript", null][i % 4],
      topics: Array.from({ length: 6 }, (_, k) => `topic-${(i * (k + 3)) % 300}`),
    }),
  );
}
