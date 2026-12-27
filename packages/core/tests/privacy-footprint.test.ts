import { describe, expect, it } from "vitest";
import {
  FOOTPRINT_CATEGORIES,
  FOOTPRINT_STORAGE_HIGH_PERCENT,
  buildPrivacyFootprint,
  describeFootprint,
  describeFootprintGuarantee,
  estimateJsonBytes,
  footprintCopy,
  footprintFilename,
  formatFootprintBytes,
  formatFootprintCount,
  formatFootprintShare,
  formatFootprintSummary,
  utf8ByteLength,
  type FootprintFacts,
  type FootprintInput,
  type FootprintMetric,
} from "../src/index.ts";
import { expectWithin } from "./timing.ts";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const measuredAt = Date.parse("2026-12-24T10:42:31Z");
const KB = 1024;
const MB = KB * KB;

const INPUT: FootprintInput = {
  metrics: [
    { category: "library", items: 900, bytes: 6 * MB },
    { category: "decisions", items: 120, bytes: 2 * MB },
    { category: "queue", items: 4, bytes: 2 * KB },
    { category: "rules", items: 0, bytes: 0 },
    { category: "cache", items: 60, bytes: 2 * MB - 2 * KB },
  ],
  storage: { usage: 12 * MB, quota: 100 * MB, persisted: false },
  facts: { platform: "browser", credentials: "none", githubSync: false, gistBackup: "off", aiProvider: "off" },
};
const build = (input: unknown = INPUT, locale = "en") =>
  buildPrivacyFootprint(input as FootprintInput, { locale, measuredAt });
const only = (bytes: unknown, items: unknown = 1) =>
  build({ metrics: [{ category: "library", items, bytes }] });

describe("report", () => {
  it("counts sizes, shares and the largest category", () => {
    const report = build();
    expect(report).toMatchObject({
      reason: "measured",
      measuredAt: "2026-12-24T10:42:31.000Z",
      totalBytes: 10 * MB,
      totalItems: 1084,
      incomplete: false,
      largest: "library",
      persisted: false,
      storage: { usedPercent: 12, level: "ok" },
    });
    expect(report.categories.map(({ id, sharePercent }) => [id, sharePercent])).toEqual([
      ["library", 60],
      ["decisions", 20],
      ["queue", 0],
      ["rules", 0],
      ["cache", 20],
    ]);
    expect(describeFootprint(report)).toBe(
      "Asterism keeps about 10 MB on this device. The largest part is Library (60%).",
    );
  });

  it("is deterministic, leaves the input alone and orders the categories itself", () => {
    const before = structuredClone(INPUT);
    const reversed = { ...INPUT, metrics: [...INPUT.metrics!].reverse() };
    expect(build(reversed)).toEqual(build());
    expect(INPUT).toEqual(before);
    const all = build({ metrics: [...FOOTPRINT_CATEGORIES].reverse().map((category) => ({ category, bytes: 1 })) });
    expect(all.categories.map(({ id }) => id)).toEqual(FOOTPRINT_CATEGORIES);
    // A tie goes to the first one.
    expect(all.largest).toBe("library");
  });

  it("adds up several measurements of one category", () => {
    const report = build({
      metrics: [
        { category: "snapshots", items: 2, bytes: 10 },
        { category: "snapshots", items: null, bytes: 5 },
        { category: "snapshots", items: 1, bytes: null },
      ],
    });
    expect(report.categories).toEqual([{ id: "snapshots", items: 3, bytes: 15, sharePercent: 100 }]);
    expect(report.incomplete).toBe(true);
    expect(describeFootprint(report)).toContain("at least 15 B");
  });
});

describe("malformed figures", () => {
  it.each([undefined, null, NaN, Infinity, -Infinity, "12", {}, 5n])("treats the size %s as unknown", (bytes) => {
    const report = only(bytes);
    expect(report).toMatchObject({ reason: "not_measured", totalBytes: 0, incomplete: true, largest: null });
    expect(report.categories[0]).toMatchObject({ bytes: null, sharePercent: null });
    expect(formatFootprintSummary(report)).toContain("| Library | 1 | Not measured | — |");
  });

  it("counts negative figures as nothing and rounds fractions down", () => {
    expect(only(-5, -1).categories[0]).toMatchObject({ bytes: 0, items: 0 });
    expect(only(10.9, 1.9).categories[0]).toMatchObject({ bytes: 10, items: 1 });
  });

  it("stays finite when sizes overflow", () => {
    const report = build({
      metrics: [
        { category: "library", items: 1e300, bytes: Number.MAX_VALUE },
        { category: "library", items: 1e300, bytes: Number.MAX_VALUE },
        { category: "cache", items: 1, bytes: Number.MAX_SAFE_INTEGER },
      ],
      storage: { usage: Number.MAX_VALUE, quota: Number.MAX_VALUE },
    });
    expect(report.totalBytes).toBe(Number.MAX_SAFE_INTEGER);
    expect(report.totalItems).toBe(Number.MAX_SAFE_INTEGER);
    for (const { sharePercent } of report.categories) {
      expect(sharePercent).toBeGreaterThanOrEqual(0);
      expect(sharePercent).toBeLessThanOrEqual(100);
    }
    expect(formatFootprintSummary(report)).not.toMatch(/NaN|Infinity|e\+/);
  });

  it.each([null, undefined, {}, { metrics: null }, { metrics: "x" }, { metrics: [null, undefined, {}, 7] }])(
    "survives the input %j",
    (input) => {
      const report = buildPrivacyFootprint(input as FootprintInput, { measuredAt });
      expect(report).toMatchObject({ reason: "not_measured", categories: [], largest: null, storage: null });
      expect(describeFootprint(report)).toContain("cannot be measured");
      expect(formatFootprintSummary(report)).not.toContain("| Category |");
    },
  );

  it("falls back to the clock for an unusable date", () => {
    for (const bad of [NaN, Infinity, 9e15, null]) {
      const { measuredAt: iso } = buildPrivacyFootprint(INPUT, { measuredAt: bad });
      expect(Math.abs(Date.parse(iso) - Date.now())).toBeLessThan(5_000);
    }
  });
});

it("tells an empty device from one that could not be measured", () => {
  const zeros = FOOTPRINT_CATEGORIES.map((category): FootprintMetric => ({ category, items: 0, bytes: 0 }));
  const empty = build({ metrics: zeros });
  expect(empty).toMatchObject({ reason: "empty", totalBytes: 0, largest: null });
  expect(empty.categories.every(({ sharePercent }) => sharePercent === 0)).toBe(true);
  expect(describeFootprint(empty)).toBe("Nothing is stored on this device yet.");
  expect(build({ metrics: [...zeros, { category: "cache" }] }).reason).toBe("measured");
});

describe("browser storage", () => {
  const storage = (usage: unknown, quota: unknown) => build({ ...INPUT, storage: { usage, quota } }).storage;

  it("clamps the used part and warns when it is nearly full", () => {
    expect(storage(50, 200)).toEqual({ usage: 50, quota: 200, usedPercent: 25, level: "ok" });
    expect(storage(300, 200)).toMatchObject({ usedPercent: 100, level: "high" });
    expect(storage(-1, 200)).toMatchObject({ usage: 0, usedPercent: 0 });
    expect(storage(FOOTPRINT_STORAGE_HIGH_PERCENT, 100)?.level).toBe("high");
  });

  it.each([[1, 0], [1, null], [null, 1], [NaN, 5], [5, Infinity], [undefined, undefined]])(
    "gives no figures for usage %s and quota %s",
    (usage, quota) => expect(storage(usage, quota)).toBeNull(),
  );
});

describe("privacy checklist", () => {
  const check = (facts: FootprintFacts | null) => {
    const report = build({ ...INPUT, facts });
    return Object.fromEntries(report.guarantees.map(({ id, status }) => [id, status]));
  };
  const text = (id: "credentials" | "outbound" | "control", facts: FootprintFacts) =>
    describeFootprintGuarantee(id, build({ ...INPUT, facts }));

  it("keeps every promise in the default setup", () => {
    expect(check(INPUT.facts!)).toEqual({
      local_only: "kept",
      credentials: "kept",
      clean_exports: "kept",
      outbound: "kept",
      no_telemetry: "kept",
      control: "kept",
    });
  });

  it("does not call an unencrypted key safe", () => {
    expect(check({ credentials: "browser" }).credentials).toBe("notice");
    expect(text("credentials", { credentials: "browser" })).toContain("without encryption");
    expect(check({ credentials: "keychain" }).credentials).toBe("kept");
    expect(check({ credentials: "environment" }).credentials).toBe("kept");
  });

  it("points out what leaves the device", () => {
    for (const facts of [
      { githubSync: true, gistBackup: "manual", aiProvider: "local" },
      { gistBackup: "manual", aiProvider: "off" },
      { gistBackup: "automatic", aiProvider: "local" },
      { gistBackup: "off", aiProvider: "remote" },
      { gistBackup: null, aiProvider: "remote" },
    ] as const) {
      expect(check(facts).outbound).toBe("notice");
      expect(text("outbound", facts)).not.toContain("No Gist backup");
    }
    expect(text("outbound", { gistBackup: "automatic", aiProvider: "remote" })).toMatch(
      /after every sync\. When you use AI/,
    );
    expect(check({ githubSync: true, gistBackup: "off", aiProvider: "off" }).outbound).toBe("notice");
    expect(text("outbound", { githubSync: true })).toContain("can star projects you keep");
    const offline = { githubSync: false, gistBackup: "off", aiProvider: "local" } as const;
    expect(check(offline).outbound).toBe("kept");
    expect(text("outbound", offline)).toContain("AI runs on this computer.");
  });

  it("admits what it does not know", () => {
    expect(check(null)).toMatchObject({ credentials: "unknown", outbound: "unknown" });
    expect(check({ gistBackup: "off", aiProvider: "off" }).outbound).toBe("unknown");
    expect(check({ credentials: "vault" as never }).credentials).toBe("unknown");
  });

  it("explains how to delete the data on each platform", () => {
    expect(text("control", { platform: "browser" })).toContain("site data");
    expect(text("control", { platform: "desktop" })).toContain("folder of the desktop app");
  });
});

describe("formatting", () => {
  it.each([
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [1_048_575, "1 MB"],
    [5 * MB * KB, "5 GB"],
    [Number.MAX_SAFE_INTEGER, "8 PB"],
    [-3, "0 B"],
    [NaN, "—"],
    [null, "—"],
  ])("writes %s bytes as %s", (bytes, text) => expect(formatFootprintBytes(bytes)).toBe(text));

  it("writes counts and shares", () => {
    expect(formatFootprintCount(1234567)).toBe("1,234,567");
    expect(formatFootprintCount(null)).toBe("—");
    expect(formatFootprintShare(12.34)).toBe("12.3%");
    expect(formatFootprintShare(0, 5)).toBe("<0.1%");
    expect(formatFootprintShare(0, 0)).toBe("0%");
    expect([formatFootprintShare(140), formatFootprintShare(-4), formatFootprintShare(NaN)]).toEqual(["100%", "0%", "—"]);
  });

  it("measures text the way UTF-8 stores it", () => {
    for (const text of ["", "plain", "é", "星図", "🚀", "a\ud800b", "\udc00", "mix é 星 🚀"]) {
      expect(utf8ByteLength(text)).toBe(new TextEncoder().encode(text).length);
    }
  });

  it("measures values as JSON", () => {
    expect(estimateJsonBytes({ a: "星" })).toBe(11);
    expect(estimateJsonBytes(undefined)).toBe(0);
    expect(estimateJsonBytes(() => 1)).toBe(0);
    const circle: { self?: unknown } = {};
    circle.self = circle;
    expect(estimateJsonBytes(circle)).toBeNull();
    expect(estimateJsonBytes({ n: 1n })).toBeNull();
  });
});

describe("summary", () => {
  it("is a complete Markdown document", () => {
    expect(formatFootprintSummary(build())).toBe(`# Local data and privacy

Asterism keeps about 10 MB on this device. The largest part is Library (60%).

- Measured: 2026-12-24 10:42 UTC
- Storage: 12 MB used of about 100 MB (12%)

## Breakdown

| Category | Items | Size | Share |
| --- | ---: | ---: | ---: |
| Library | 900 | 6 MB | 60% |
| Notes and decisions | 120 | 2 MB | 20% |
| Reading queue | 4 | 2 KB | <0.1% |
| Auto rules | 0 | 0 B | 0% |
| Cache | 60 | 2 MB | 20% |
| Total | 1,084 | 10 MB | |

## Privacy checklist

- Data stays on this device (In place): Everything listed here is stored on this device. Asterism has no accounts and no server of its own.
- Keys and tokens (In place): No key or token is stored.
- Backups without keys (In place): JSON backups and this summary contain no API keys or tokens. Backups do contain your notes, so check before you share one.
- Outside connections (In place): The app reads public project data from services such as GitHub and Hacker News. GitHub sign-in contacts github.com/login/device/code and github.com/login/oauth/access_token only when you start it. In a browser, these requests go through the personal proxy you configure. No Gist backup and no remote AI provider is set up.
- No telemetry (In place): There are no analytics, no ads and no crash reports.
- You are in control (In place): You can export the library, decisions and settings as JSON. The reading queue, review progress and the watchlist are not part of that file. Clearing the site data in your browser deletes everything listed here.

This summary contains counts and sizes only: no project names, notes, account names or tokens.
`);
  });

  it("passes no text of the input on", () => {
    const secret = ["gh", "p_", "A1b2".repeat(9)].join("");
    const report = build({
      metrics: [
        { category: secret, items: 3, bytes: 3 },
        { category: "library", items: secret, bytes: 7, label: secret },
        { category: "__proto__", bytes: 1 },
      ],
      storage: { usage: secret, quota: secret, persisted: secret },
      facts: { platform: secret, credentials: secret, gistBackup: secret, aiProvider: secret },
      note: secret,
    });
    expect(JSON.stringify(report)).not.toContain(secret);
    expect(report.categories).toHaveLength(1);
    for (const locale of LOCALES) expect(formatFootprintSummary(report, locale)).not.toContain(secret);
  });

  it.each(LOCALES)("is written in %s throughout", (locale) => {
    const report = build(INPUT, locale);
    const copy = footprintCopy(locale);
    const summary = formatFootprintSummary(report);
    expect(report.locale).toBe(locale);
    expect(summary).toContain(`# ${copy.title}`);
    expect(summary).toContain(copy.category.library.label);
    expect(summary).toContain(copy.summary.privacy);
    expect(summary).not.toMatch(/undefined|NaN|\[object/);
    // Another language can be asked for later on.
    expect(formatFootprintSummary(build(INPUT, "en"), locale)).toBe(summary);
  });

  it("names every category in every language, each with its own label", () => {
    for (const locale of LOCALES) {
      const { category } = footprintCopy(locale);
      expect(Object.keys(category), locale).toEqual([...FOOTPRINT_CATEGORIES]);
      const labels = Object.values(category).map(({ label }) => label);
      expect(new Set(labels).size, locale).toBe(labels.length);
      if (locale === "en") continue;
      for (const id of FOOTPRINT_CATEGORIES) {
        expect(category[id].label, `${locale} ${id}`).not.toBe(footprintCopy("en").category[id].label);
        expect(category[id].detail, `${locale} ${id}`).not.toBe(footprintCopy("en").category[id].detail);
      }
    }
    expect(footprintCopy("fr").category.reviews.label).toBe("Reviews and checklists");
  });

  it("falls back to English", () => {
    for (const locale of ["fr", "", "xx-YY"]) {
      expect(build(INPUT, locale).locale).toBe("en");
      expect(footprintCopy(locale)).toBe(footprintCopy("en"));
    }
    expect(buildPrivacyFootprint(INPUT, { measuredAt })).toEqual(build());
  });

  it("leaves no text untranslated", () => {
    const flatten = (value: unknown): string[] =>
      typeof value === "function"
        ? [String(value("7", "8"))]
        : typeof value === "string"
          ? [value]
          : Object.values(value as object).flatMap(flatten);
    const english = flatten(footprintCopy("en"));
    for (const locale of LOCALES.filter((l) => l !== "en")) {
      const texts = flatten(footprintCopy(locale));
      expect(texts).toHaveLength(english.length);
      texts.forEach((text, i) => expect(text, locale).not.toBe(english[i]));
    }
  });

  it("has a file name that is safe everywhere", () => {
    expect(footprintFilename(build())).toBe("asterism-privacy-footprint-2026-12-24.md");
    expect(footprintFilename({ measuredAt: "../../etc" })).toBe("asterism-privacy-footprint.md");
    expect(footprintFilename({ measuredAt: "+012026-01-01T00:00:00Z" })).toMatch(/^[\w.-]+$/);
  });
});

it("handles 5,000 measurements and a library of 5,000 projects quickly", () => {
  const metrics = Array.from({ length: 5000 }, (_, i): FootprintMetric => ({
    category: FOOTPRINT_CATEGORIES[i % FOOTPRINT_CATEGORIES.length],
    items: i,
    bytes: i * 100,
  }));
  const repos = Object.fromEntries(
    Array.from({ length: 5000 }, (_, i) => [
      `owner-${i}/project-${i}`,
      { fullName: `owner-${i}/project-${i}`, description: `專案 ${i} `.repeat(12), topics: ["cli", "rust"], stars: i },
    ]),
  );
  const { result: report } = expectWithin(250, () => {
    const bytes = estimateJsonBytes(repos)!;
    const footprint = build({ metrics: [...metrics, { category: "library", items: 5000, bytes }] });
    formatFootprintSummary(footprint);
    return footprint;
  });
  expect(report.categories).toHaveLength(FOOTPRINT_CATEGORIES.length);
  expect(report.totalItems).toBe((4999 * 5000) / 2 + 5000);
});
