import { describe, expect, it } from "vitest";
import {
  describeSyncBudgetPlan,
  describeSyncBudgetReset,
  evaluateGitHubSyncBudget,
  formatSyncBudgetSummary,
  parseGitHubRateLimit,
  syncBudgetCopy,
  syncBudgetFilename,
  type SyncBudgetLocalMetadata,
  type SyncBudgetReport,
  type SyncBudgetResourceInput,
  type SyncBudgetSnapshot,
} from "../src/index.ts";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
/** Built at run time, so that no secret scanner mistakes this file for a leak. */
const TOKEN = ["gh", "p_", "Z9y8".repeat(9)].join("");

/** Epoch seconds, as GitHub sends them. */
const inSeconds = (n: number) => NOW / 1000 + n;

function snapshot(
  core: SyncBudgetResourceInput | null = {},
  rest: Partial<SyncBudgetSnapshot["resources"]> = {},
  meta: Partial<SyncBudgetSnapshot> = {},
): SyncBudgetSnapshot {
  return {
    capturedAt: NOW,
    resources: {
      core: core && { limit: 5000, remaining: 4800, used: 200, resetAt: inSeconds(1500), ...core },
      search: { limit: 30, remaining: 30, used: 0, resetAt: inSeconds(60) },
      graphql: { limit: 5000, remaining: 5000, used: 0, resetAt: inSeconds(3600) },
      ...rest,
    },
    ...meta,
  };
}

const LOCAL: SyncBudgetLocalMetadata = { trackedPeople: 50, ownStars: 250, libraryRepos: 900 };

const evaluate = (
  input: SyncBudgetSnapshot | null | undefined,
  local: SyncBudgetLocalMetadata | null = null,
  now: number | string | Date = NOW,
) => evaluateGitHubSyncBudget(input, { now, locale: "en", local });

const codes = (report: SyncBudgetReport) => report.actions.map(({ code }) => code);

describe("parseGitHubRateLimit", () => {
  const body = {
    resources: {
      core: { limit: 5000, used: 1, remaining: 4999, reset: 1_798_110_000 },
      search: { limit: 30, used: 0, remaining: 30, reset: 1_798_106_460 },
      graphql: { limit: 5000, used: 7, remaining: 4993, reset: 1_798_110_000 },
      code_scanning_upload: { limit: 1000, used: 0, remaining: 1000, reset: 1_798_110_000 },
    },
    rate: { limit: 1, used: 1, remaining: 0, reset: 1 },
  };

  it("keeps the figures of the three known resources only", () => {
    const parsed = parseGitHubRateLimit(body, { capturedAt: NOW, authenticated: true });
    expect(parsed).toEqual({
      capturedAt: NOW,
      authenticated: true,
      resources: {
        core: { limit: 5000, used: 1, remaining: 4999, resetAt: 1_798_110_000 },
        search: { limit: 30, used: 0, remaining: 30, resetAt: 1_798_106_460 },
        graphql: { limit: 5000, used: 7, remaining: 4993, resetAt: 1_798_110_000 },
      },
    });
  });

  it("falls back to the older `rate` object for the REST quota", () => {
    const parsed = parseGitHubRateLimit({ rate: { limit: 60, remaining: 12, reset: 1_798_110_000 } });
    expect(parsed?.resources).toEqual({
      core: { limit: 60, remaining: 12, used: null, resetAt: 1_798_110_000 },
    });
  });

  it.each([null, undefined, 7, "text", [], {}, { resources: null }, { resources: { core: "x" } }, { message: "Bad credentials" }])(
    "finds nothing in %j",
    (payload) => expect(parseGitHubRateLimit(payload)).toBeNull(),
  );
});

describe("status", () => {
  it.each([
    [5000, 5000, 0, "healthy"],
    [5000, 1501, 69, "healthy"],
    [5000, 1500, 70, "warning"],
    [5000, 501, 89, "warning"],
    [5000, 500, 90, "critical"],
    [5000, 1, 99, "critical"],
    [5000, 0, 100, "critical"],
  ] as const)("rates %i with %i left as %i%% used: %s", (limit, remaining, percent, status) => {
    const report = evaluate(snapshot({ limit, remaining, used: null }));
    expect(report.resources[0]).toMatchObject({ usedPercent: percent, status });
    expect(report.status).toBe(status);
  });

  it("takes the worst of the hourly quotas", () => {
    const report = evaluate(snapshot({}, { graphql: { limit: 5000, remaining: 0, resetAt: inSeconds(600) } }));
    expect(report).toMatchObject({ status: "critical", reason: "exhausted" });
    expect(codes(report)).toEqual(["wait_for_reset"]);
    expect(report.actions[0].text).toContain("10 min");
  });

  it("never calls an empty search quota critical overall, since it is back within a minute", () => {
    const report = evaluate(snapshot({}, { search: { limit: 30, remaining: 0, resetAt: inSeconds(20) } }));
    expect(report.resources[1].status).toBe("critical");
    expect(report).toMatchObject({ status: "warning", reason: "running_low" });
    expect(codes(report)).toEqual(["pace_search"]);
  });

  it("gives advice for every status that is not healthy", () => {
    for (const remaining of [0, 1, 400, 900, 1400]) {
      for (const local of [null, LOCAL]) {
        const report = evaluate(snapshot({ remaining, used: null }), local);
        expect(report.status).not.toBe("healthy");
        expect(codes(report)).toEqual([remaining > 500 ? "save_quota" : "wait_for_reset"]);
      }
    }
  });

  it("always lists core, search and graphql in this order", () => {
    for (const input of [snapshot(), null, { resources: {} }]) {
      expect(evaluate(input).resources.map(({ name }) => name)).toEqual(["core", "search", "graphql"]);
    }
  });
});

describe("damaged figures", () => {
  it.each([
    ["negative remaining", { remaining: -5, used: null }, { remaining: 0, used: 5000, usedPercent: 100 }],
    ["more remaining than the limit", { remaining: 9000, used: null }, { remaining: 5000, used: 0, usedPercent: 0 }],
    ["contradicting used", { remaining: 4000, used: 99_999 }, { remaining: 4000, used: 1000, usedPercent: 20 }],
    ["only used", { remaining: null, used: 1000 }, { remaining: 4000, used: 1000, usedPercent: 20 }],
    ["used above the limit", { remaining: NaN, used: 9000 }, { remaining: 0, used: 5000, usedPercent: 100 }],
    ["no limit", { limit: null, remaining: 40, used: 60 }, { limit: 100, remaining: 40, usedPercent: 60 }],
    ["digit strings", { limit: "60", remaining: " 30 " }, { limit: 60, remaining: 30, usedPercent: 50 }],
    ["fractions", { limit: 100.9, remaining: 50.9, used: null }, { limit: 100, remaining: 50, usedPercent: 50 }],
  ] as const)("%s", (_name, input, expected) => {
    expect(evaluate(snapshot(input)).resources[0]).toMatchObject({ availability: "measured", ...expected });
  });

  it("does not guess a percentage without a limit", () => {
    const [core] = evaluate(snapshot({ limit: -1, remaining: 40, used: null })).resources;
    expect(core).toMatchObject({ limit: null, remaining: 40, usedPercent: null, status: "healthy" });
    expect(evaluate(snapshot({ limit: NaN, remaining: 0, used: null })).status).toBe("critical");
  });

  it("treats a limit of 0 as a quota that is not granted, not as one that is used up", () => {
    const report = evaluate(snapshot({}, { graphql: { limit: 0, remaining: 0, used: 0, resetAt: inSeconds(3600) } }));
    expect(report.resources[2]).toMatchObject({ availability: "unavailable", usedPercent: null, status: "healthy" });
    expect(report.status).toBe("healthy");
    expect(describeSyncBudgetReset(report.resources[2], "en")).toMatch(/Not available/);
  });

  it.each([
    null,
    undefined,
    { resources: {} },
    { resources: null } as unknown as SyncBudgetSnapshot,
    { resources: { core: null, search: { limit: "many", remaining: Infinity, resetAt: "soon" } } },
  ])("reports %j as having no data", (input) => {
    const report = evaluate(input);
    expect(report).toMatchObject({ status: "warning", reason: "no_data", capturedAt: null, authenticated: null });
    expect(codes(report)).toEqual(["refresh_figures"]);
    expect(report.resources.every((r) => r.usedPercent === null && r.secondsUntilReset === null)).toBe(true);
  });

  it("keeps every percentage between 0 and 100", () => {
    const odd = [-1e30, -1, 0, 0.5, 1, 59, 60, 1e9, 1e30, NaN, Infinity, -Infinity, null, undefined, "7", "x"];
    for (const limit of odd)
      for (const remaining of odd)
        for (const used of odd) {
          const [core] = evaluate(snapshot({ limit, remaining, used })).resources;
          if (core.usedPercent === null) continue;
          expect(core.usedPercent).toBeGreaterThanOrEqual(0);
          expect(core.usedPercent).toBeLessThanOrEqual(100);
          expect(Number.isInteger(core.usedPercent)).toBe(true);
        }
  });
});

describe("reset time", () => {
  const core = (resetAt: unknown, meta: Partial<SyncBudgetSnapshot> = {}) =>
    evaluate(snapshot({ remaining: 0, used: null, resetAt: resetAt as number }, {}, meta)).resources[0];

  it("reads seconds, milliseconds, dates and ISO text alike", () => {
    const ms = NOW + 720_000;
    for (const value of [ms / 1000, String(ms / 1000), ms, new Date(ms), new Date(ms).toISOString()]) {
      expect(core(value)).toMatchObject({
        windowState: "counting",
        secondsUntilReset: 720,
        resetAt: "2026-12-24T10:12:00.000Z",
        clockSkewed: false,
      });
    }
  });

  it.each([0, -5, NaN, null, undefined, "", "soon", 1e300, new Date(NaN), {}])(
    "has no countdown for %j",
    (value) => {
      expect(core(value)).toMatchObject({ windowState: "unknown", resetAt: null, secondsUntilReset: null });
    },
  );

  it("treats the quota as full again once the reset has passed, and asks for new figures", () => {
    const report = evaluate(snapshot({ remaining: 0, used: 5000, resetAt: inSeconds(60) }), null, NOW + 61_000);
    expect(report.resources[0]).toMatchObject({ windowState: "renewed", remaining: 5000, usedPercent: 0, status: "healthy" });
    expect(report).toMatchObject({ reason: "renewed", stale: true });
    expect(codes(report)).toEqual(["refresh_figures"]);
  });

  it("does not take a slow clock at its word: no wait is longer than one window", () => {
    expect(core(inSeconds(90_000))).toMatchObject({
      clockSkewed: true,
      secondsUntilReset: 3600,
      resetAt: "2026-12-24T11:00:00.000Z",
    });
  });

  it("does not call a window renewed that was over before it was read", () => {
    expect(core(inSeconds(-900))).toMatchObject({
      clockSkewed: true,
      windowState: "unknown",
      remaining: 0,
      status: "critical",
    });
    // The window may well end while the answer is on its way.
    expect(core(inSeconds(-2))).toMatchObject({ clockSkewed: false, windowState: "renewed" });
  });

  it("copes with figures from the future and with old ones", () => {
    expect(evaluate(snapshot({}, {}, { capturedAt: NOW + 9e6 }))).toMatchObject({ ageSeconds: 0, stale: false });
    const old = evaluate(snapshot(), null, NOW + 16 * 60_000);
    expect(old).toMatchObject({ ageSeconds: 960, stale: true });
    expect(codes(old)).toEqual(["refresh_figures"]);
  });
});

describe("the next sync", () => {
  it("estimates the requests from people, own stars and queued changes", () => {
    const report = evaluate(snapshot(), { ...LOCAL, pendingWrites: 4 });
    // 50 people x 2, 1 for the followed accounts, 3 pages of own stars, 4 changes.
    // 2 batches of people, 10 of stored repos (capped at 400), 7 of own stars.
    expect(report.plan).toEqual({ coreRequests: 108, graphqlPoints: 19, fits: true, windowsNeeded: 1 });
    expect(report).toMatchObject({ status: "healthy", reason: "healthy" });
    expect(codes(report)).toEqual(["sync_now"]);
    expect(evaluate(snapshot(), { ...LOCAL, ownStars: 4000 }).plan?.coreRequests).toBe(102);
    // A complete library is not read again, so only the stored repos are refreshed.
    expect(evaluate(snapshot(), { ...LOCAL, ownStars: 4000 }).plan?.graphqlPoints).toBe(12);
    expect(evaluate(snapshot(), { trackedPeople: 3 }).plan?.coreRequests).toBe(6);
  });

  it("warns when a full window would do but the rest of this one does not", () => {
    const report = evaluate(snapshot({ limit: 5000, remaining: 90, used: null, resetAt: inSeconds(301) }), LOCAL);
    expect(report).toMatchObject({ status: "critical", reason: "sync_does_not_fit" });
    expect(codes(report)).toEqual(["wait_for_reset"]);
    expect(report.actions[0].text).toContain("6 min");
  });

  it("recommends a token and a second run without one, not a pointless wait", () => {
    const anonymous = { graphql: { limit: 0, remaining: 0, resetAt: inSeconds(3600) } };
    const report = evaluate(snapshot({ limit: 60, remaining: 60, used: 0 }, anonymous), LOCAL);
    expect(report).toMatchObject({ authenticated: false, status: "warning", reason: "sync_does_not_fit" });
    // Own stars take one page without a token, and GraphQL is not used.
    expect(report.plan).toEqual({ coreRequests: 102, graphqlPoints: 0, fits: false, windowsNeeded: 2 });
    expect(codes(report)).toEqual(["add_token", "split_sync"]);
  });

  it("lets the REST limit decide whether a token was accepted", () => {
    expect(evaluate(snapshot({}, {}, { authenticated: false })).authenticated).toBe(true);
    expect(evaluate(snapshot({ limit: 60 }, {}, { authenticated: true })).authenticated).toBe(false);
    expect(evaluate(snapshot(null, {}, { authenticated: true })).authenticated).toBe(true);
  });

  it("mentions changes that failed without rating the quota worse", () => {
    const report = evaluate(snapshot(), { ...LOCAL, failedWrites: 1200 });
    expect(report.status).toBe("healthy");
    expect(codes(report)).toEqual(["retry_failed_writes", "sync_now"]);
    expect(report.actions[0].text).toContain("1,200");
  });

  it("survives damaged counts", () => {
    const report = evaluate(snapshot(), {
      trackedPeople: NaN,
      ownStars: -4,
      libraryRepos: Infinity,
      lastSyncedAt: "yesterday",
      pendingWrites: -1,
      failedWrites: "x" as unknown as number,
    });
    expect(report.plan).toEqual({ coreRequests: 2, graphqlPoints: 0, fits: true, windowsNeeded: 1 });
    expect(report).toMatchObject({ lastSyncedAt: null, pendingWrites: 0, failedWrites: 0 });
  });
});

describe("determinism and cost", () => {
  it("gives the same report twice and leaves its input alone", () => {
    const input = snapshot({ remaining: 700 });
    const before = structuredClone(input);
    expect(evaluate(input, LOCAL)).toEqual(evaluate(input, LOCAL));
    expect(input).toEqual(before);
  });

  it("touches only the known resources of a huge payload, and any size of library", () => {
    let reads = 0;
    const resources = new Proxy({} as Record<string, unknown>, {
      get: (_target, key) => {
        reads++;
        return key === "core" ? { limit: 5000, remaining: 10, reset: inSeconds(60) } : undefined;
      },
      ownKeys: () => {
        throw new Error("the payload must not be enumerated");
      },
    });
    const parsed = parseGitHubRateLimit({ resources });
    expect(reads).toBe(3);
    const report = evaluate(parsed, { trackedPeople: 1e15, ownStars: 1e15, libraryRepos: 1e15 });
    // Only the first 400 projects are refreshed per sync.
    expect(report.plan?.graphqlPoints).toBe(1e9 / 40 + 10);
    expect(report.plan?.windowsNeeded).toBe(Math.ceil((2e9 + 2) / 5000));
  });
});

describe("texts", () => {
  const variants: Array<[string, SyncBudgetReport]> = LOCALES.flatMap((locale) => [
    [locale, evaluateGitHubSyncBudget(snapshot(), { now: NOW, locale, local: { ...LOCAL, lastSyncedAt: NOW - 1e7 } })],
    [
      locale,
      evaluateGitHubSyncBudget(
        snapshot(
          { limit: 60, remaining: 0, used: 60 },
          { search: { limit: 10, remaining: 0 }, graphql: { limit: 0, remaining: 0 } },
          { capturedAt: NOW - 1e6 },
        ),
        { now: NOW, locale, local: { ...LOCAL, pendingWrites: 3, failedWrites: 2 } },
      ),
    ],
    [locale, evaluateGitHubSyncBudget(null, { now: NOW, locale })],
  ]);

  it.each(variants)("the %s summary is complete and well-formed", (locale, report) => {
    const copy = syncBudgetCopy(locale);
    for (const format of ["markdown", "text"] as const) {
      const summary = formatSyncBudgetSummary(report, { format });
      expect(summary).not.toMatch(/undefined|null|NaN|Infinity|\[object|=>/);
      expect(summary).toContain(copy.title);
      expect(summary).toContain(copy.status[report.status]);
      expect(summary).toContain(report.headline);
      expect(summary).toContain(copy.summary.privacy);
      for (const { text } of report.actions) expect(summary).toContain(text);
      if (report.plan) expect(summary).toContain(describeSyncBudgetPlan(report.plan, locale));
      expect(summary.endsWith("\n")).toBe(true);
    }
    const markdown = formatSyncBudgetSummary(report);
    const rows = markdown.split("\n").filter((line) => line.startsWith("|"));
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row.split("|")).toHaveLength(7);
    expect(formatSyncBudgetSummary(report, { format: "text" })).not.toMatch(/[#|]/);
  });

  it("has the same texts in every language and none left untranslated", () => {
    const flatten = (value: unknown, path = ""): Array<[string, string]> => {
      if (typeof value === "function") return [[path, String(value("7", "8"))]];
      if (typeof value === "string") return [[path, value]];
      return Object.entries(value as object).flatMap(([key, v]) => flatten(v, `${path}.${key}`));
    };
    const english = new Map(flatten(syncBudgetCopy("en")));
    const shared = new Set([".resource.core", ".resource.graphql"]);
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const texts = flatten(syncBudgetCopy(locale));
      expect(texts.map(([key]) => key)).toEqual([...english.keys()]);
      for (const [key, text] of texts) {
        expect(text.trim(), `${locale}${key}`).not.toBe("");
        if (!shared.has(key)) expect(text, `${locale}${key}`).not.toBe(english.get(key));
      }
    }
  });

  it("falls back to English and resolves regional tags", () => {
    for (const locale of ["fr", "", null, undefined, "xx-YY"]) expect(syncBudgetCopy(locale)).toBe(syncBudgetCopy("en"));
    expect(syncBudgetCopy("zh-Hant-HK")).toBe(syncBudgetCopy("zh-TW"));
    expect(evaluateGitHubSyncBudget(snapshot(), { now: NOW, locale: "de" }).locale).toBe("en");
  });

  it("writes the exact English document", () => {
    const report = evaluate(snapshot({ remaining: 1200 }), { ...LOCAL, lastSyncedAt: NOW - 3_600_000 });
    expect(formatSyncBudgetSummary(report)).toBe(
      [
        "# GitHub sync budget",
        "",
        "- Status: Low · One of the quotas is running low.",
        "- Evaluated: 2026-12-24 10:00 UTC",
        "- Figures read: 2026-12-24 10:00 UTC",
        "- Connection: With a token",
        "",
        "## Quota",
        "",
        "| Resource | Remaining | Limit | Used | Reset |",
        "| --- | ---: | ---: | ---: | --- |",
        "| REST API | 1,200 | 5,000 | 76% | Resets in 25 min (2026-12-24 10:25 UTC) |",
        "| Search | 30 | 30 | 0% | Resets in 1 min (2026-12-24 10:01 UTC) |",
        "| GraphQL | 5,000 | 5,000 | 0% | Resets in 60 min (2026-12-24 11:00 UTC) |",
        "",
        "## Next sync",
        "",
        "- Needs about 104 REST requests and 19 GraphQL points. The current quota is enough.",
        "- Last sync: 2026-12-24 09:00 UTC",
        "",
        "## Recommended actions",
        "",
        "1. Put off extra syncs and large checks until the quota resets.",
        "",
        "This summary contains no token, account name or project name.",
        "",
      ].join("\n"),
    );
  });

  it("lets no text from the input through", () => {
    const leak = `${TOKEN} @octocat acme/secret`;
    const poisoned = {
      token: TOKEN,
      login: "octocat",
      capturedAt: leak,
      authenticated: leak,
      resources: {
        core: { limit: leak, remaining: 5, used: 5, resetAt: leak, note: leak },
        [leak]: { limit: 1 },
      },
    } as unknown as SyncBudgetSnapshot;
    const local = { trackedPeople: leak, lastSyncedAt: leak, me: leak } as unknown as SyncBudgetLocalMetadata;
    const report = evaluate(poisoned, local);
    expect(JSON.stringify(report)).not.toMatch(/octocat|acme|gh[p]_/);
    // Not even through a report that was tampered with.
    const tampered = {
      ...report,
      headline: leak,
      evaluatedAt: leak,
      capturedAt: leak,
      actions: report.actions.map((action) => ({ ...action, text: leak })),
    };
    for (const format of ["markdown", "text"] as const) {
      expect(formatSyncBudgetSummary(tampered, { format })).not.toMatch(/octocat|acme|gh[p]_/);
    }
    expect(syncBudgetFilename(tampered)).toBe("asterism-github-budget.md");
  });

  it("names the file after the day of the report", () => {
    expect(syncBudgetFilename(evaluate(snapshot()))).toBe("asterism-github-budget-2026-12-24.md");
    expect(syncBudgetFilename(evaluate(snapshot()), "text")).toBe("asterism-github-budget-2026-12-24.txt");
    expect(syncBudgetFilename({ evaluatedAt: "../../etc/passwd" })).toBe("asterism-github-budget.md");
    expect(syncBudgetFilename({ evaluatedAt: "+123456-01-01T00:00:00Z" })).toMatch(/^[\w.-]+$/);
  });
});
