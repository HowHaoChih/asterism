/**
 * Signal Watchlist Engine: unit, red team and load tests.
 *
 * The engine decides what deserves a desktop alert, so the tests care about three things in
 * equal measure: the filter logic, the privacy boundary around `personalNote`, and the fact
 * that nothing hostile in the input can make the module throw, leak or hang.
 */
import { describe, expect, it } from "vitest";
import {
  evaluateSignalWatches,
  SIGNAL_WATCH_LOCALES,
  type IncomingSignalEvent,
  type SignalWatchRule,
} from "../src/signalWatchlistEngine.ts";

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

const NOW = "2026-12-24T00:00:00.000Z";

function watch(overrides: Partial<SignalWatchRule> = {}): SignalWatchRule {
  return {
    id: "w1",
    name: "Watch one",
    enabled: true,
    ...overrides,
  };
}

function event(overrides: Partial<IncomingSignalEvent> = {}): IncomingSignalEvent {
  return {
    eventId: "e1",
    kind: "curator_star",
    repoFullName: "owner/repo",
    title: "A fast terminal renderer",
    summary: "A tiny renderer for the terminal",
    language: "Rust",
    topics: ["cli", "terminal"],
    stars: 1200,
    curatorCount: 3,
    licenseSpdx: "MIT",
    archived: false,
    occurredAt: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

/** Credential shapes, assembled at runtime so the repository never stores a real looking key. */
const FAKE_KEYS: readonly string[] = [
  ["gh", "p", "_"].join("") + "a".repeat(30),
  ["github", "_pat_"].join("") + "b".repeat(30),
  ["s", "k", "-"].join("") + "c".repeat(24),
  ["AI", "za"].join("") + "d".repeat(30),
  ["AK", "IA"].join("") + "E".repeat(16),
  ["Bear", "er"].join("") + " " + "f".repeat(20),
];

/* ------------------------------------------------------------------ *
 * Empty and inert input
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches on empty or inert input", () => {
  it("returns an empty report when there is nothing to evaluate", () => {
    const report = evaluateSignalWatches([], []);
    expect(report.alerts).toEqual([]);
    expect(report.activeWatchCount).toBe(0);
    expect(report.scannedEventCount).toBe(0);
    expect(report.skippedSeenCount).toBe(0);
    expect(report.countsByPriority).toEqual({ high: 0, medium: 0, low: 0 });
    expect(report.digestText).toContain("no signals matched");
  });

  it("returns no alerts when the event list is empty", () => {
    const report = evaluateSignalWatches([watch()], []);
    expect(report.alerts).toEqual([]);
    expect(report.activeWatchCount).toBe(1);
    expect(report.scannedEventCount).toBe(0);
  });

  it("ignores a disabled rule", () => {
    const report = evaluateSignalWatches([watch({ enabled: false })], [event()]);
    expect(report.alerts).toEqual([]);
    expect(report.activeWatchCount).toBe(0);
  });

  it("counts only enabled rules as active", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "a", enabled: true }), watch({ id: "b", enabled: false })],
      [event()],
    );
    expect(report.activeWatchCount).toBe(1);
    expect(report.alerts).toHaveLength(1);
  });

  it("skips a rule without a usable id", () => {
    const report = evaluateSignalWatches([watch({ id: "   " })], [event()]);
    expect(report.activeWatchCount).toBe(0);
    expect(report.alerts).toEqual([]);
  });

  it.each([
    ["nope", "a repository name without an owner"],
    ["owner/", "an empty repository name"],
    ["/repo", "an empty owner"],
    ["owner/repo/extra", "two slashes"],
    ["owner/../repo", "a path traversal"],
    ["owner/re po", "a space"],
    ["owner/repo?x=1", "a query string"],
    ["owner/repo#frag", "a fragment"],
  ])("skips an event whose repo full name is invalid: %s", (repoFullName) => {
    const report = evaluateSignalWatches([watch()], [event({ repoFullName })]);
    expect(report.scannedEventCount).toBe(0);
    expect(report.alerts).toEqual([]);
  });

  it("skips an event without an event id", () => {
    const report = evaluateSignalWatches([watch()], [event({ eventId: "" })]);
    expect(report.scannedEventCount).toBe(0);
    expect(report.alerts).toEqual([]);
  });

  it("skips an event with an unknown kind", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ kind: "teleport" as IncomingSignalEvent["kind"] })],
    );
    expect(report.scannedEventCount).toBe(0);
    expect(report.alerts).toEqual([]);
  });

  it("counts only structurally valid events as scanned", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ eventId: "ok" }), event({ eventId: "" }), event({ repoFullName: "bad" })],
    );
    expect(report.scannedEventCount).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * Conditions
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches conditions", () => {
  it("lets a rule without conditions match every valid event", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ eventId: "a" }), event({ eventId: "b" })],
    );
    expect(report.alerts).toHaveLength(2);
  });

  it("limits a rule to the listed event kinds", () => {
    const report = evaluateSignalWatches(
      [watch({ eventKinds: ["release_published"] })],
      [
        event({ eventId: "a", kind: "curator_star" }),
        event({ eventId: "b", kind: "release_published" }),
      ],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.eventId).toBe("b");
    expect(report.alerts[0]?.matchedReasons).toContain("kind:release_published");
  });

  it("accepts every kind when the event kind list is empty", () => {
    const report = evaluateSignalWatches(
      [watch({ eventKinds: [] })],
      [
        event({ eventId: "a", kind: "curator_star" }),
        event({ eventId: "b", kind: "repo_milestone" }),
      ],
    );
    expect(report.alerts).toHaveLength(2);
  });

  it("matches a language case insensitively", () => {
    const report = evaluateSignalWatches(
      [watch({ languages: ["Rust"] })],
      [event({ language: "rust" })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("lang:rust");
  });

  it("filters out an event whose language does not match", () => {
    const report = evaluateSignalWatches(
      [watch({ languages: ["Rust"] })],
      [event({ language: "Go" })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("never matches a language rule with an event that has no language", () => {
    const report = evaluateSignalWatches(
      [watch({ languages: ["Rust"] })],
      [event({ language: null })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("matches a topic case insensitively", () => {
    const report = evaluateSignalWatches([watch({ topics: ["CLI"] })], [event()]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("topic:cli");
  });

  it("filters out an event whose topics do not match", () => {
    const report = evaluateSignalWatches([watch({ topics: ["database"] })], [event()]);
    expect(report.alerts).toEqual([]);
  });

  it("matches a keyword inside the title", () => {
    const report = evaluateSignalWatches([watch({ keywords: ["renderer"] })], [event()]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("keyword:renderer");
  });

  it("matches a keyword inside the summary", () => {
    const report = evaluateSignalWatches(
      [watch({ keywords: ["tiny"] })],
      [event({ title: "Something else", summary: "A tiny renderer" })],
    );
    expect(report.alerts).toHaveLength(1);
  });

  it("matches a keyword case insensitively", () => {
    const report = evaluateSignalWatches([watch({ keywords: ["RENDERER"] })], [event()]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("keyword:renderer");
  });

  it("filters out an event that does not carry the keyword", () => {
    const report = evaluateSignalWatches([watch({ keywords: ["database"] })], [event()]);
    expect(report.alerts).toEqual([]);
  });

  it("rejects an event that carries an excluded keyword", () => {
    const report = evaluateSignalWatches(
      [watch({ keywords: ["renderer"], excludeKeywords: ["terminal"] })],
      [event()],
    );
    expect(report.alerts).toEqual([]);
  });

  it("keeps an event that does not carry the excluded keyword", () => {
    const report = evaluateSignalWatches(
      [watch({ keywords: ["renderer"], excludeKeywords: ["database"] })],
      [event()],
    );
    expect(report.alerts).toHaveLength(1);
  });

  it("filters out an event below the star threshold", () => {
    const report = evaluateSignalWatches([watch({ minStars: 2000 })], [event({ stars: 1200 })]);
    expect(report.alerts).toEqual([]);
  });

  it("keeps an event at or above the star threshold", () => {
    const report = evaluateSignalWatches([watch({ minStars: 1200 })], [event({ stars: 1200 })]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("stars>=1200");
  });

  it("filters out an event above the star ceiling", () => {
    const report = evaluateSignalWatches([watch({ maxStars: 1000 })], [event({ stars: 1200 })]);
    expect(report.alerts).toEqual([]);
  });

  it("keeps an event inside a star range", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: 100, maxStars: 5000 })],
      [event({ stars: 1200 })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toEqual(["stars>=100", "stars<=5000"]);
  });

  it("never satisfies a star bound with a missing star count", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: 1 })],
      [event({ stars: null })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("filters out an event below the curator threshold", () => {
    const report = evaluateSignalWatches(
      [watch({ minCurators: 5 })],
      [event({ curatorCount: 3 })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("keeps an event at or above the curator threshold", () => {
    const report = evaluateSignalWatches([watch({ minCurators: 3 })], [event()]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("curators>=3");
  });

  it("never satisfies the curator bound with a missing curator count", () => {
    const report = evaluateSignalWatches(
      [watch({ minCurators: 1 })],
      [event({ curatorCount: null })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("lists every condition that matched", () => {
    const report = evaluateSignalWatches(
      [
        watch({
          eventKinds: ["curator_star"],
          languages: ["Rust"],
          topics: ["cli"],
          keywords: ["renderer"],
          minStars: 100,
          maxStars: 5000,
          minCurators: 3,
          permissiveLicenseOnly: true,
        }),
      ],
      [event()],
    );
    expect(report.alerts[0]?.matchedReasons).toEqual([
      "kind:curator_star",
      "lang:Rust",
      "topic:cli",
      "keyword:renderer",
      "stars>=100",
      "stars<=5000",
      "curators>=3",
      "license:MIT",
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * Licenses
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches permissive licenses", () => {
  it.each([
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
  ])("accepts the permissive license %s", (licenseSpdx) => {
    const report = evaluateSignalWatches(
      [watch({ permissiveLicenseOnly: true })],
      [event({ licenseSpdx })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain(`license:${licenseSpdx}`);
  });

  it.each(["GPL-3.0", "GPL-2.0", "AGPL-3.0", "BUSL-1.1", "SSPL-1.0", "MPL-2.0", "Elastic-2.0"])(
    "rejects the license %s",
    (licenseSpdx) => {
      const report = evaluateSignalWatches(
        [watch({ permissiveLicenseOnly: true })],
        [event({ licenseSpdx })],
      );
      expect(report.alerts).toEqual([]);
    },
  );

  it("rejects an event without any license", () => {
    const report = evaluateSignalWatches(
      [watch({ permissiveLicenseOnly: true })],
      [event({ licenseSpdx: null })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("matches a permissive license case insensitively", () => {
    const report = evaluateSignalWatches(
      [watch({ permissiveLicenseOnly: true })],
      [event({ licenseSpdx: "mit" })],
    );
    expect(report.alerts).toHaveLength(1);
  });

  it("leaves the license alone when the rule does not ask for one", () => {
    const report = evaluateSignalWatches([watch()], [event({ licenseSpdx: "GPL-3.0" })]);
    expect(report.alerts).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * Archived repositories
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches archived repositories", () => {
  it("excludes archived repositories by default", () => {
    const report = evaluateSignalWatches([watch()], [event({ archived: true })]);
    expect(report.alerts).toEqual([]);
  });

  it("lets an archived repository through when the rule allows it", () => {
    const report = evaluateSignalWatches(
      [watch({ excludeArchived: false })],
      [event({ archived: true })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toContain("archived");
  });

  it("does not flag a live repository as archived", () => {
    const report = evaluateSignalWatches(
      [watch({ excludeArchived: false })],
      [event({ archived: false })],
    );
    expect(report.alerts[0]?.matchedReasons).not.toContain("archived");
  });
});

/* ------------------------------------------------------------------ *
 * Priority
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches priority", () => {
  it("keeps a low priority rule low", () => {
    const report = evaluateSignalWatches([watch({ priority: "low" })], [event()]);
    expect(report.alerts[0]?.priority).toBe("low");
  });

  it("uses medium as the default priority", () => {
    const report = evaluateSignalWatches([watch()], [event()]);
    expect(report.alerts[0]?.priority).toBe("medium");
  });

  it("keeps a high priority rule high", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()]);
    expect(report.alerts[0]?.priority).toBe("high");
  });

  it("raises a security advisory to high even for a low priority rule", () => {
    const report = evaluateSignalWatches(
      [watch({ priority: "low" })],
      [event({ kind: "security_advisory" })],
    );
    expect(report.alerts[0]?.priority).toBe("high");
  });

  it("raises a security advisory to high even for a medium priority rule", () => {
    const report = evaluateSignalWatches(
      [watch({ priority: "medium" })],
      [event({ kind: "security_advisory" })],
    );
    expect(report.alerts[0]?.priority).toBe("high");
  });

  it("counts the alerts of every priority level", () => {
    const report = evaluateSignalWatches(
      [
        watch({ id: "low", priority: "low" }),
        watch({ id: "mid", priority: "medium" }),
        watch({ id: "high", priority: "high" }),
      ],
      [event()],
    );
    expect(report.countsByPriority).toEqual({ high: 1, medium: 1, low: 1 });
  });

  it("orders the alerts by priority", () => {
    const report = evaluateSignalWatches(
      [
        watch({ id: "low", priority: "low" }),
        watch({ id: "mid", priority: "medium" }),
        watch({ id: "high", priority: "high" }),
      ],
      [event()],
    );
    expect(report.alerts.map((alert) => alert.priority)).toEqual(["high", "medium", "low"]);
  });
});

/* ------------------------------------------------------------------ *
 * De-duplication and rate limits
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches de-duplication and rate limits", () => {
  it("removes an alert that was already delivered", () => {
    const report = evaluateSignalWatches([watch({ id: "w1" })], [event({ eventId: "e1" })], {
      seenAlertKeys: ["w1::e1"],
    });
    expect(report.alerts).toEqual([]);
    expect(report.skippedSeenCount).toBe(1);
  });

  it("matches a seen key exactly and case sensitively", () => {
    const report = evaluateSignalWatches([watch({ id: "w1" })], [event({ eventId: "e1" })], {
      seenAlertKeys: ["W1::E1"],
    });
    expect(report.alerts).toHaveLength(1);
    expect(report.skippedSeenCount).toBe(0);
  });

  it("does not block an alert because of an unrelated seen key", () => {
    const report = evaluateSignalWatches([watch({ id: "w1" })], [event({ eventId: "e1" })], {
      seenAlertKeys: ["other::e1"],
    });
    expect(report.alerts).toHaveLength(1);
  });

  it("de-duplicates each rule and event pair on its own", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "a" }), watch({ id: "b" })],
      [event({ eventId: "e1" })],
      { seenAlertKeys: ["a::e1"] },
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.watchId).toBe("b");
    expect(report.skippedSeenCount).toBe(1);
  });

  it("caps the alerts of one rule", () => {
    const events = Array.from({ length: 15 }, (_, index) =>
      event({ eventId: `e${index}`, occurredAt: "2026-12-20T10:00:00.000Z" }),
    );
    const report = evaluateSignalWatches([watch({ maxAlertsPerRun: 3 })], events);
    expect(report.alerts).toHaveLength(3);
  });

  it("keeps the newest events when a rule is capped", () => {
    const report = evaluateSignalWatches(
      [watch({ maxAlertsPerRun: 1 })],
      [
        event({ eventId: "old", occurredAt: "2026-01-01T00:00:00.000Z" }),
        event({ eventId: "new", occurredAt: "2026-12-20T00:00:00.000Z" }),
      ],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.eventId).toBe("new");
  });

  it("uses ten as the default per rule cap", () => {
    const events = Array.from({ length: 12 }, (_, index) => event({ eventId: `e${index}` }));
    const report = evaluateSignalWatches([watch()], events);
    expect(report.alerts).toHaveLength(10);
  });

  it("caps the whole run", () => {
    const events = Array.from({ length: 3 }, (_, index) => event({ eventId: `e${index}` }));
    const report = evaluateSignalWatches(
      [watch({ id: "a" }), watch({ id: "b" })],
      events,
      { maxTotalAlerts: 4 },
    );
    expect(report.alerts).toHaveLength(4);
  });

  it("keeps the highest priority alerts when the run is capped", () => {
    const report = evaluateSignalWatches(
      [
        watch({ id: "low", priority: "low" }),
        watch({ id: "high", priority: "high" }),
      ],
      [event()],
      { maxTotalAlerts: 1 },
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.priority).toBe("high");
  });

  it("returns nothing when the global cap is zero", () => {
    const report = evaluateSignalWatches([watch()], [event()], { maxTotalAlerts: 0 });
    expect(report.alerts).toEqual([]);
    expect(report.countsByPriority).toEqual({ high: 0, medium: 0, low: 0 });
  });

  it("lets the same event trigger several rules", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "a" }), watch({ id: "b" })],
      [event()],
    );
    expect(report.alerts).toHaveLength(2);
    expect(report.alerts.map((alert) => alert.alertKey).sort()).toEqual(["a::e1", "b::e1"]);
  });
});

/* ------------------------------------------------------------------ *
 * Privacy and sanitization
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches privacy", () => {
  it("never lets a personal note reach the alert", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ personalNote: "PRIVATE-NOTE-DO-NOT-SHOW" })],
    );
    const alert = report.alerts[0];
    expect(alert?.headline).not.toContain("PRIVATE-NOTE-DO-NOT-SHOW");
    expect(alert?.body).not.toContain("PRIVATE-NOTE-DO-NOT-SHOW");
    expect(report.digestText).not.toContain("PRIVATE-NOTE-DO-NOT-SHOW");
  });

  it("never lets a personal note act as a keyword", () => {
    const report = evaluateSignalWatches(
      [watch({ keywords: ["PRIVATE-NOTE-DO-NOT-SHOW"] })],
      [event({ personalNote: "PRIVATE-NOTE-DO-NOT-SHOW" })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("never lets a personal note reach the matched reasons", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ personalNote: "PRIVATE-NOTE-DO-NOT-SHOW" })],
    );
    expect(report.alerts[0]?.matchedReasons.join(" ")).not.toContain("PRIVATE-NOTE-DO-NOT-SHOW");
  });
});

describe("evaluateSignalWatches sanitization", () => {
  it.each([0, 1, 2, 3, 4, 5])("masks a credential shape %i", (index) => {
    const key = FAKE_KEYS[index]!;
    const report = evaluateSignalWatches(
      [watch()],
      [event({ title: `leaked ${key} here` })],
    );
    const body = report.alerts[0]?.body ?? "";
    expect(body).not.toContain(key);
    expect(body).toContain("[redacted]");
  });

  it("masks a credential in the summary", () => {
    const key = FAKE_KEYS[0]!;
    const report = evaluateSignalWatches(
      [watch()],
      [event({ title: "harmless", summary: `token ${key}` })],
    );
    expect(report.alerts[0]?.body).not.toContain(key);
  });

  it("removes html tags from the title", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ title: "<script>alert(1)</script>Renderer" })],
    );
    const body = report.alerts[0]?.body ?? "";
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("</script>");
    expect(body).toContain("Renderer");
  });

  it("removes control characters from the title", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ title: "clean\u0000title\u0007here" })],
    );
    const body = report.alerts[0]?.body ?? "";
    expect(body).not.toContain("\u0000");
    expect(body).not.toContain("\u0007");
  });

  it("keeps the headline at most 120 characters", () => {
    const report = evaluateSignalWatches(
      [watch({ name: "x".repeat(200) })],
      [event({ title: "y".repeat(400) })],
    );
    expect(Array.from(report.alerts[0]?.headline ?? "").length).toBeLessThanOrEqual(120);
  });

  it("keeps the body at most 220 characters", () => {
    const report = evaluateSignalWatches(
      [watch({ name: "x".repeat(200) })],
      [event({ title: "y".repeat(400) })],
    );
    expect(Array.from(report.alerts[0]?.body ?? "").length).toBeLessThanOrEqual(220);
  });

  it("keeps the digest on a single line", () => {
    const report = evaluateSignalWatches([watch()], [event()]);
    expect(report.digestText).not.toContain("\n");
    expect(report.digestText).not.toContain("\r");
  });

  it("never lets an internal development code into the output", () => {
    const report = evaluateSignalWatches([watch()], [event()]);
    const text = [report.digestText, report.alerts[0]?.headline ?? "", report.alerts[0]?.body ?? ""].join(" ");
    expect(text).not.toContain("P25");
    expect(text).not.toContain("signalWatchlist");
    expect(text).not.toContain("SIGNAL_WATCH");
    expect(text).not.toContain("evaluateSignalWatches");
  });
});

/* ------------------------------------------------------------------ *
 * Hardening
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches hardening", () => {
  it("treats a watch id of __proto__ as an ordinary string", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "__proto__" })],
      [event({ eventId: "__proto__" })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.alertKey).toBe("__proto__::__proto__");
    expect((Object.prototype as unknown as Record<string, unknown>).injected).toBeUndefined();
  });

  it("treats a watch id of constructor as an ordinary string", () => {
    const report = evaluateSignalWatches([watch({ id: "constructor" })], [event()]);
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.alertKey).toBe("constructor::e1");
  });

  it("treats a prototype name as a topic like any other", () => {
    const report = evaluateSignalWatches(
      [watch({ topics: ["__proto__"] })],
      [event({ topics: ["__proto__"] })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(({} as Record<string, unknown>).injected).toBeUndefined();
  });

  it("never satisfies a star bound with a NaN star count", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: 1 })],
      [event({ stars: Number.NaN })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("never satisfies a star bound with an infinite star count", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: 1 })],
      [event({ stars: Number.POSITIVE_INFINITY })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("never satisfies a star bound with a negative star count", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: 1 })],
      [event({ stars: -5 })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("never satisfies the curator bound with a NaN curator count", () => {
    const report = evaluateSignalWatches(
      [watch({ minCurators: 1 })],
      [event({ curatorCount: Number.NaN })],
    );
    expect(report.alerts).toEqual([]);
  });

  it("turns an invalid date into a null occurrence without throwing", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [event({ occurredAt: "not-a-date" })],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.occurredAt).toBeNull();
  });

  it("ignores a bound that is not a usable number", () => {
    const report = evaluateSignalWatches(
      [watch({ minStars: Number.NaN })],
      [event()],
    );
    expect(report.alerts).toHaveLength(1);
  });

  it("ignores a negative bound", () => {
    const report = evaluateSignalWatches([watch({ minStars: -5 })], [event()]);
    expect(report.alerts).toHaveLength(1);
  });

  it("falls back to medium when the priority is not a known level", () => {
    const report = evaluateSignalWatches(
      [watch({ priority: "urgent" as SignalWatchRule["priority"] })],
      [event()],
    );
    expect(report.alerts[0]?.priority).toBe("medium");
  });

  it("survives a rule and an event that carry nothing but their identity", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "w", name: "" })],
      [{ eventId: "e", kind: "curator_star", repoFullName: "owner/repo" }],
    );
    expect(report.alerts).toHaveLength(1);
    expect(report.alerts[0]?.matchedReasons).toEqual([]);
  });

  it("survives a rule whose condition lists are not arrays", () => {
    const report = evaluateSignalWatches(
      [
        watch({
          languages: "Rust" as unknown as string[],
          topics: null as unknown as string[],
          keywords: 7 as unknown as string[],
        }),
      ],
      [event()],
    );
    expect(report.alerts).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ *
 * Ordering and keys
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches ordering", () => {
  it("builds the alert key from the watch id and the event id", () => {
    const report = evaluateSignalWatches([watch({ id: "w9" })], [event({ eventId: "e9" })]);
    expect(report.alerts[0]?.alertKey).toBe("w9::e9");
  });

  it("orders by priority, then by time, then by alert key", () => {
    const report = evaluateSignalWatches(
      [watch({ id: "b", priority: "medium" }), watch({ id: "a", priority: "medium" })],
      [event({ eventId: "e1", occurredAt: "2026-12-20T10:00:00.000Z" })],
    );
    expect(report.alerts.map((alert) => alert.alertKey)).toEqual(["a::e1", "b::e1"]);
  });

  it("puts the newest event of one rule first", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [
        event({ eventId: "old", occurredAt: "2026-01-01T00:00:00.000Z" }),
        event({ eventId: "new", occurredAt: "2026-12-20T00:00:00.000Z" }),
      ],
    );
    expect(report.alerts.map((alert) => alert.eventId)).toEqual(["new", "old"]);
  });

  it("sorts an event without a usable date last", () => {
    const report = evaluateSignalWatches(
      [watch()],
      [
        event({ eventId: "undated", occurredAt: null }),
        event({ eventId: "dated", occurredAt: "2026-12-20T00:00:00.000Z" }),
      ],
    );
    expect(report.alerts.map((alert) => alert.eventId)).toEqual(["dated", "undated"]);
  });
});

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

describe("evaluateSignalWatches locales", () => {
  it("renders zh-TW", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()], {
      locale: "zh-TW",
    });
    expect(report.locale).toBe("zh-TW");
    expect(report.alerts[0]?.headline).toContain("高優先");
    expect(report.digestText).toContain("訊號守望");
  });

  it("renders zh-CN", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()], {
      locale: "zh-CN",
    });
    expect(report.locale).toBe("zh-CN");
    expect(report.alerts[0]?.headline).toContain("高优先级");
    expect(report.digestText).toContain("信号守望");
  });

  it("renders en", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()], {
      locale: "en",
    });
    expect(report.locale).toBe("en");
    expect(report.alerts[0]?.headline).toContain("High priority");
    expect(report.digestText).toContain("Signal watchlist");
  });

  it("renders ja", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()], {
      locale: "ja",
    });
    expect(report.locale).toBe("ja");
    expect(report.alerts[0]?.headline).toContain("優先度");
    expect(report.digestText).toContain("シグナル監視");
  });

  it("renders ko", () => {
    const report = evaluateSignalWatches([watch({ priority: "high" })], [event()], {
      locale: "ko",
    });
    expect(report.locale).toBe("ko");
    expect(report.alerts[0]?.headline).toContain("우선순위");
    expect(report.digestText).toContain("시그널 워치리스트");
  });

  it("falls back to en for an unknown locale", () => {
    const report = evaluateSignalWatches([watch()], [event()], { locale: "xx-YY" });
    expect(report.locale).toBe("en");
    expect(report.digestText).toContain("Signal watchlist");
  });

  it("falls back to en when no locale is given", () => {
    const report = evaluateSignalWatches([watch()], [event()]);
    expect(report.locale).toBe("en");
  });

  it("resolves a locale variant", () => {
    const report = evaluateSignalWatches([watch()], [event()], { locale: "zh_Hant_TW" });
    expect(report.locale).toBe("zh-TW");
  });

  it("renders every supported locale without throwing", () => {
    for (const locale of SIGNAL_WATCH_LOCALES) {
      const report = evaluateSignalWatches([watch()], [event()], { locale });
      expect(report.locale).toBe(locale);
      expect(report.alerts[0]?.headline.length).toBeGreaterThan(0);
      expect(report.digestText.length).toBeGreaterThan(0);
    }
  });

  it("uses the evaluation time given by the caller", () => {
    const report = evaluateSignalWatches([watch()], [event()], { now: NOW });
    expect(report.evaluatedAt).toBe(NOW);
  });

  it("uses the evaluation time given as a date object", () => {
    const report = evaluateSignalWatches([watch()], [event()], { now: new Date(NOW) });
    expect(report.evaluatedAt).toBe(NOW);
  });
});

/* ------------------------------------------------------------------ *
 * Load
 * ------------------------------------------------------------------ */

/** Takes around 100 ms, and many seconds if the scan stops being linear in the events. */
const LOAD_LIMIT_MS = 1000;

describe("evaluateSignalWatches under load", () => {
  it("evaluates 50 rules over 5,000 events in linear time", () => {
    const languages = ["Rust", "TypeScript", "Go", "Python", "Zig"];
    const topics = ["cli", "mcp", "llm", "wasm", "database"];
    const events: IncomingSignalEvent[] = Array.from({ length: 5_000 }, (_, index) => ({
      eventId: `e${index}`,
      kind: index % 4 === 0 ? "security_advisory" : "curator_star",
      repoFullName: `owner${index % 500}/repo${index % 250}`,
      title: `Signal ${index} about terminal renderers and agents`,
      summary: `Summary ${index} with keywords and topics`,
      language: languages[index % languages.length]!,
      topics: [topics[index % topics.length]!, "opensource"],
      stars: (index * 7) % 20_000,
      curatorCount: index % 12,
      licenseSpdx: index % 3 === 0 ? "MIT" : "Apache-2.0",
      archived: false,
      occurredAt: new Date(Date.parse(NOW) - index * 60_000).toISOString(),
    }));
    const rules: SignalWatchRule[] = Array.from({ length: 50 }, (_, index) => ({
      id: `w${index}`,
      name: `Watch ${index}`,
      enabled: true,
      languages: [languages[index % languages.length]!],
      topics: [topics[index % topics.length]!],
      minStars: index * 10,
      minCurators: index % 5,
      permissiveLicenseOnly: index % 2 === 0,
      priority: index % 3 === 0 ? "high" : "medium",
    }));

    // Fastest of five runs: the cost of the work, not of a busy machine.
    let report!: ReturnType<typeof evaluateSignalWatches>;
    let elapsed = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run++) {
      const started = performance.now();
      report = evaluateSignalWatches(rules, events, { locale: "zh-TW" });
      elapsed = Math.min(elapsed, performance.now() - started);
    }

    expect(elapsed).toBeLessThan(LOAD_LIMIT_MS);
    expect(report.scannedEventCount).toBe(5_000);
    expect(report.activeWatchCount).toBe(50);
    expect(report.alerts.length).toBeGreaterThan(0);
    expect(report.alerts.length).toBeLessThanOrEqual(50);
  });

  it("keeps the run bounded when every rule matches every event", () => {
    const events: IncomingSignalEvent[] = Array.from({ length: 5_000 }, (_, index) =>
      event({ eventId: `e${index}`, occurredAt: new Date(Date.parse(NOW) - index * 1000).toISOString() }),
    );
    const rules: SignalWatchRule[] = Array.from({ length: 50 }, (_, index) => ({
      id: `w${index}`,
      name: `Watch ${index}`,
      enabled: true,
    }));

    let report!: ReturnType<typeof evaluateSignalWatches>;
    let elapsed = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run++) {
      const started = performance.now();
      report = evaluateSignalWatches(rules, events);
      elapsed = Math.min(elapsed, performance.now() - started);
    }

    expect(elapsed).toBeLessThan(LOAD_LIMIT_MS);
    expect(report.alerts).toHaveLength(50);
  });
});