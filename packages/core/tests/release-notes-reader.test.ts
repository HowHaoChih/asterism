import { describe, expect, it } from "vitest";
import {
  RELEASE_NOTES_MAX_BODY,
  RELEASE_NOTES_MAX_HIGHLIGHTS,
  RELEASE_NOTES_MAX_IMPORT,
  RELEASE_NOTES_MAX_LIMIT,
  RELEASE_NOTES_MAX_LINE,
  RELEASE_NOTES_MAX_LINES,
  RELEASE_NOTE_SIGNALS,
  SUPPORTED_LOCALES,
  buildReleaseNotesTimeline,
  describeReleaseNotes,
  formatReleaseNotesDigest,
  needsAttention,
  parseReleaseNotesImport,
  releaseNotesCopy,
  releaseNotesFilename,
  safeReleaseTagUrl,
  toReleaseNoteRecord,
  type ReleaseNoteRecord,
} from "../src/index.ts";

const REPO = "acme/one";
const NOW = "2026-12-25T00:00:00Z";
const record = (tagName: unknown, patch: ReleaseNoteRecord = {}): ReleaseNoteRecord => ({
  tagName,
  publishedAt: "2026-12-01T00:00:00Z",
  ...patch,
});
const build = (records: ReleaseNoteRecord[], options = {}) =>
  buildReleaseNotesTimeline(records, { fullName: REPO, now: NOW, ...options });
const read = (body: string) => build([record("v1.0.0", { body })]).releases[0]!;
const tags = (records: ReleaseNoteRecord[], options = {}) => build(records, options).releases.map((r) => r.tagName);
/** The signals of a single line of notes. */
const signalsOf = (line: string) => read(`- ${line}`).lines[0]!.signals;
const GITHUB_TOKEN = `ghp_${"a1B2c3D4e5".repeat(4)}`;

describe("timeline", () => {
  it("lists releases newest first, whatever the order of the input", () => {
    const records = [
      record("v1.0.0", { publishedAt: "2026-01-01T00:00:00Z" }),
      record("v1.10.0", { publishedAt: "2026-03-01T00:00:00Z" }),
      record("v1.9.0", { publishedAt: "2026-02-01T00:00:00Z" }),
      record("nightly", { publishedAt: null }),
      record("v0.2.0", { publishedAt: "not a date" }),
      record("v0.10.0", { publishedAt: "2026-02-30T00:00:00Z" }),
    ];
    const expected = ["v1.10.0", "v1.9.0", "v1.0.0", "v0.10.0", "v0.2.0", "nightly"];
    expect(tags(records)).toEqual(expected);
    expect(tags([...records].reverse())).toEqual(expected);
    expect(build(records)).toEqual(build([...records].reverse()));
    expect(build(records).releases.at(-1)!.publishedAt).toBeNull();
  });

  it("orders versions of the same moment, with a pre-release before its release", () => {
    const all = ["v2.0.0-rc.2", "v2.0.0", "v2.0.0-rc.10", "v2.0.0-beta.1", "v1.9.9"];
    expect(tags(all.map((tag) => record(tag)))).toEqual([
      "v2.0.0",
      "v2.0.0-rc.10",
      "v2.0.0-rc.2",
      "v2.0.0-beta.1",
      "v1.9.9",
    ]);
  });

  it("keeps the latest and longest of a repeated tag", () => {
    const records = [
      record("v1.0.0", { publishedAt: null, body: "undated and much longer than the others" }),
      record("v1.0.0", { body: "short" }),
      record("v1.0.0", { body: "a longer text" }),
    ];
    for (const list of [records, [...records].reverse()]) {
      const timeline = build(list);
      expect(timeline.releases.map((r) => r.summary)).toEqual(["a longer text"]);
      expect(timeline.skipped.duplicates).toBe(2);
    }
  });

  it("leaves out drafts and unusable tags, and says how many", () => {
    const bad = [undefined, null, 7, "", "  ", "a b", "a..b", "-x", "a/", "x\u202ey", "x".repeat(201), GITHUB_TOKEN];
    const timeline = build([record("v1.0.0"), record("v2.0.0", { draft: true }), ...bad.map((tag) => record(tag))]);
    expect(timeline.releases.map((r) => r.tagName)).toEqual(["v1.0.0"]);
    expect(timeline.skipped).toEqual({ drafts: 1, invalid: bad.length, duplicates: 0, older: 0 });
  });

  it("survives input of any shape", () => {
    for (const input of [null, undefined, {}, "x", 5]) {
      expect(buildReleaseNotesTimeline(input as never).releases).toEqual([]);
    }
    const odd = [null, 1, "v1", [], { tagName: "v1.0.0", body: 5, name: {}, author: [], publishedAt: {} }];
    const { releases, skipped } = buildReleaseNotesTimeline(odd as never, { fullName: "../x", limit: NaN });
    expect(skipped.invalid).toBe(4);
    expect(releases).toEqual([
      {
        tagName: "v1.0.0",
        title: "",
        publishedAt: null,
        prerelease: false,
        author: null,
        url: null,
        signals: [],
        summary: "",
        highlights: [],
        lines: [],
        truncated: false,
      },
    ]);
  });

  it("bounds the list and counts the rest", () => {
    const records = Array.from({ length: 150 }, (_, i) => record(`v1.${i}.0`));
    expect(build(records).releases).toHaveLength(30);
    expect(build(records).skipped.older).toBe(120);
    expect(build(records, { limit: 999 }).releases).toHaveLength(RELEASE_NOTES_MAX_LIMIT);
    expect(build(records, { limit: 0 }).releases).toHaveLength(1);
    expect(tags(records, { limit: 2 })).toEqual(["v1.149.0", "v1.148.0"]);
  });

  it("reads title, author and pre-release state", () => {
    const { releases } = build([
      record("v3.0.0", { name: "v3.0.0", author: { login: "octo-cat" } }),
      record("v2.0.0", { name: "2.0.0", author: "renovate[bot]" }),
      record("v1.0.0-rc.1", { name: "The **big** one <b>!</b>", author: "not a login" }),
      record("v0.9.0", { prerelease: true }),
    ]);
    expect(releases.map((r) => [r.title, r.author, r.prerelease])).toEqual([
      ["", "octo-cat", false],
      ["", "renovate[bot]", false],
      ["The big one!", null, true],
      ["", null, true],
    ]);
  });

  it("does not change its input", () => {
    const records = [record("v1.0.0"), record("v2.0.0")];
    const before = structuredClone(records);
    build(records);
    expect(records).toEqual(before);
  });
});

describe("cadence", () => {
  const on = (tag: string, day: string, patch = {}) => record(tag, { publishedAt: `${day}T08:00:00Z`, ...patch });

  it("measures days between stable releases and counts packages shipped together once", () => {
    const { cadence } = build([
      on("a@1.2.0", "2026-12-20"),
      on("b@1.2.0", "2026-12-20"),
      on("v1.1.0", "2026-12-10"),
      on("v1.0.0", "2026-11-10"),
      on("v1.3.0-rc.1", "2026-12-23"),
    ]);
    expect(cadence).toEqual({
      shipDays: 3,
      medianIntervalDays: 20,
      longestGapDays: 30,
      latestAt: "2026-12-23T08:00:00.000Z",
      daysSinceLatest: 1,
    });
  });

  it("claims nothing without dates or without a reference time", () => {
    expect(build([record("v1.0.0", { publishedAt: null })]).cadence).toEqual({
      shipDays: 0,
      medianIntervalDays: null,
      longestGapDays: null,
      latestAt: null,
      daysSinceLatest: null,
    });
    for (const now of [undefined, null, "soon", NaN]) {
      expect(build([record("v1.0.0")], { now }).cadence.daysSinceLatest).toBeNull();
    }
    // A device clock that is behind.
    expect(build([record("v1.0.0")], { now: "2026-01-01" }).cadence.daysSinceLatest).toBe(0);
  });

  it("covers the releases that are not listed", () => {
    const records = Array.from({ length: 5 }, (_, i) => on(`v1.${i}.0`, `2026-12-${10 + i}`));
    expect(build(records, { limit: 1 }).cadence.shipDays).toBe(5);
  });
});

describe("signals", () => {
  it.each([
    ["Fix CVE-2026-12345 in the parser", ["security"]],
    ["Update qs (GHSA-w7fw-mjwx-w883)", ["security"]],
    ["fix(security): escape the title", ["security"]],
    ["Prevent prototype pollution in merge", ["security"]],
    ["修復安全漏洞", ["security"]],
    ["セキュリティ修正を含みます", ["security"]],
    ["보안 업데이트", ["security"]],
    ["feat(api)!: rename the client", ["breaking"]],
    ["Drop support for Node 18", ["breaking"]],
    ["The CLI no longer supports YAML", ["breaking"]],
    ["包含破壞性變更", ["breaking"]],
    ["破壊的変更があります", ["breaking"]],
    ["BREAKING CHANGE: see the migration guide", ["breaking", "migration"]],
    ["Please migrate to the new loader", ["migration"]],
    ["Deprecate `foo()`", ["deprecation"]],
    ["棄用舊的設定檔", ["deprecation"]],
    ["feat: dark mode", ["feature"]],
    ["🚀 Added a timeline", ["feature"]],
    ["**core:** add a timeline", ["feature"]],
    ["fix(core): a crash", ["fix"]],
    ["修正錯字", ["fix"]],
    ["Bump the lockfile", []],
  ])("marks %j", (line, expected) => {
    expect(signalsOf(line)).toEqual(expected);
  });

  it.each([
    "No breaking changes",
    "This is a non-breaking change",
    "There are no known vulnerabilities",
    "It should not result in breaking changes compared to the last release",
    "No migration steps",
    "Uses the new option instead of the deprecated one",
    "沒有破壞性變更",
    "Better security",
    "The migration runner is faster",
  ])("leaves %j alone", (line) => {
    expect(needsAttention(read(`- ${line}`))).toBe(false);
  });

  it("lets a heading mark the notes below it, until the next one of its level", () => {
    const { lines, signals } = read(
      "## Breaking Changes\n\n### Client\n- `send()` returns a promise\n\n## Features\n- A timeline\n## Internal\n- Cleanup",
    );
    expect(lines.map((line) => [line.text, line.signals])).toEqual([
      ["Breaking Changes", ["breaking"]],
      ["Client", []],
      ["`send()` returns a promise", ["breaking"]],
      ["Features", []],
      ["A timeline", ["feature"]],
      ["Internal", []],
      ["Cleanup", []],
    ]);
    expect(signals).toEqual(["breaking", "feature"]);
  });

  it.each(["None", "N/A", "No breaking changes.", "無", "なし"])("believes a section that says %j", (nothing) => {
    expect(read(`## Breaking changes\n\n- ${nothing}\n\n## Fixes\n- A crash`).signals).toEqual(["fix"]);
  });

  it("does not take a mixed heading for either", () => {
    expect(read("## Features and fixes\n- The parser").signals).toEqual([]);
  });

  it("puts the most serious notes first and bounds them", () => {
    const { highlights } = read(
      ["- Deprecate `a`", "- Drop support for b", "", "Several vulnerabilities are fixed.", "", "- Fix CVE-2026-1000", ...Array(20).fill("- Deprecate c")].join("\n"),
    );
    expect(highlights).toHaveLength(RELEASE_NOTES_MAX_HIGHLIGHTS);
    expect(highlights.slice(0, 3).map((line) => line.signals[0])).toEqual(["security", "security", "breaking"]);
    // The item comes before the sentence.
    expect(highlights[0]!.text).toBe("Fix CVE-2026-1000");
  });

  it("counts releases, not notes", () => {
    const { counts } = build([
      record("v3.0.0", { body: "- Fix CVE-2026-1000\n- Fix CVE-2026-1001" }),
      record("v2.0.0", { name: "Security release" }),
      record("v1.0.0", { body: "- Drop support for x" }),
    ]);
    expect(counts).toEqual({ security: 2, breaking: 1, migration: 0, deprecation: 0, feature: 0, fix: 0 });
  });
});

describe("notes as text", () => {
  it("keeps code and bold and drops links, images, HTML and comments", () => {
    const { lines } = read(
      [
        "<!-- BREAKING CHANGE template -->",
        "A **bold** `code` [link](javascript:alert(1)) ![x](https://evil.example/p.png)",
        "",
        "<script>alert(1)</script><img src=x onerror=alert(1)>",
        "> [!WARNING]",
        "> Quoted",
        "",
        "1. First",
        "   wrapped",
        "* [x] Second",
        "---",
        "| a | b |",
        "|---|---|",
        "| 1 | 2 |",
      ].join("\n"),
    );
    expect(lines.map(({ kind, text }) => [kind, text])).toEqual([
      ["text", "A **bold** `code` link"],
      ["text", "alert(1)"],
      ["text", "Quoted"],
      ["item", "First wrapped"],
      ["item", "Second"],
      ["text", "a · b"],
      ["text", "1 · 2"],
    ]);
  });

  it("keeps code blocks as they are and finds no signals in them", () => {
    const { lines, signals } = read("```ts\n## not a heading\n  drop support for x // CVE-2026-1000\n```\nDone");
    expect(lines).toEqual([
      { kind: "code", text: "## not a heading\n  drop support for x // CVE-2026-1000", signals: [] },
      { kind: "text", text: "Done", signals: [] },
    ]);
    expect(signals).toEqual([]);
  });

  it("shortens the addresses and commit ids of generated changelogs", () => {
    const { lines } = read(
      [
        "* A fix by @octo in https://github.com/Acme/One/pull/12",
        "* See https://github.com/other/repo/issues/3 (2431bec)",
        `* ${"0a1b2c3d4e".repeat(4)} chore: x`,
        "",
        "**Full Changelog**: https://github.com/acme/one/compare/v1.0.0...v1.1.0",
      ].join("\n"),
    );
    expect(lines.map((line) => line.text)).toEqual([
      "A fix by @octo in #12",
      "See other/repo#3",
      "chore: x",
      "**Full Changelog**: v1.0.0...v1.1.0",
    ]);
  });

  it("summarizes with the first sentence or item, never with a heading", () => {
    expect(read("## What's Changed\n- One\n- Two").summary).toBe("One");
    const long = read(`**${"word ".repeat(100)}**`).summary;
    expect(Array.from(long).length).toBeLessThanOrEqual(240);
    expect(long).toMatch(/^word .*…$/);
  });

  it("bounds long bodies, lines and lists, and says so", () => {
    expect(read("- x\n".repeat(1000))).toMatchObject({ truncated: true });
    expect(read("- x\n".repeat(1000)).lines).toHaveLength(RELEASE_NOTES_MAX_LINES);
    const line = read("😀".repeat(5000));
    expect(line.truncated).toBe(true);
    expect(Array.from(line.lines[0]!.text)).toHaveLength(RELEASE_NOTES_MAX_LINE);
    expect(read("- x").truncated).toBe(false);
  });

  it.each([
    ["unclosed marks", "**`[<!--![".repeat(20_000)],
    ["one long word", "a".repeat(300_000)],
    ["nested quotes", "> ".repeat(100_000)],
    ["blank fences", "```\n~~~\n".repeat(30_000)],
    ["spaces", `- ${" ".repeat(200_000)}x`],
    ["hyphens", "- no ".repeat(50_000)],
  ])("reads %s quickly", (_, body) => {
    const started = performance.now();
    read(body);
    parseReleaseNotesImport(body);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("handles thousands of releases and reads only the listed notes", () => {
    const records = Array.from({ length: 20_000 }, (_, i) =>
      record(`v${i % 50}.${i}.0`, { body: "- Fix CVE-2026-1000\n".repeat(20), publishedAt: `2026-0${(i % 9) + 1}-10` }),
    );
    const started = performance.now();
    const timeline = build(records);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(timeline.releases).toHaveLength(30);
    expect(timeline.skipped.older).toBe(19_970);
  });
});

describe("credentials", () => {
  const KEY = `-----BEGIN PRIVATE KEY-----\n${"QUJD".repeat(20)}\n-----END PRIVATE KEY-----`;
  it("masks them in every field and every output", () => {
    const body = [
      `- Rotate ${GITHUB_TOKEN}`,
      `- Split ${GITHUB_TOKEN.slice(0, 12)}\u200b${GITHUB_TOKEN.slice(12)}`,
      `- Styled ${GITHUB_TOKEN.slice(0, 12)}****${GITHUB_TOKEN.slice(12)}`,
      "- password=hunter2hunter2",
      "- https://user:pa55word@example.com/x",
      "```",
      `export TOKEN=${GITHUB_TOKEN}`,
      "```",
      KEY,
    ].join("\n");
    const timeline = build([record("v1.0.0", { name: `Leak ${GITHUB_TOKEN}`, body, author: GITHUB_TOKEN })]);
    const everything = JSON.stringify(timeline) + formatReleaseNotesDigest(timeline);
    for (const secret of [GITHUB_TOKEN.slice(12), "hunter2", "pa55word", "QUJD"]) {
      expect(everything).not.toContain(secret);
    }
    expect(timeline.releases[0]!.title).toBe("Leak [redacted-secret]");
  });

  it("does not leave the start of a token that the length limit cut in two", () => {
    const before = "- x\n".repeat(RELEASE_NOTES_MAX_BODY / 4 - 5) + "- secret ";
    const { lines } = build([record("v1.0.0", { body: `${before}${GITHUB_TOKEN}` })]).releases[0]!;
    expect(JSON.stringify(lines)).not.toContain("ghp_");
  });
});

describe("links", () => {
  const page = "https://github.com/acme/one/releases/tag/v1.0.0";
  it("accepts only the page of this tag on github.com", () => {
    expect(safeReleaseTagUrl(page, "v1.0.0")).toBe(page);
    expect(safeReleaseTagUrl("https://github.com/acme/one/releases/tag/%40acme%2Fx%401.0.0", "@acme/x@1.0.0")).toBe(
      "https://github.com/acme/one/releases/tag/%40acme%2Fx%401.0.0",
    );
    for (const url of [
      "http://github.com/acme/one/releases/tag/v1.0.0",
      "https://github.com.evil.example/acme/one/releases/tag/v1.0.0",
      "https://evil.example/acme/one/releases/tag/v1.0.0",
      "https://user@github.com/acme/one/releases/tag/v1.0.0",
      "https://github.com:8443/acme/one/releases/tag/v1.0.0",
      "https://github.com/acme/one/releases/tag/v1.0.0?x=1",
      "https://github.com/acme/one/releases/tag/v1.0.0#x",
      "https://github.com/acme/one/releases/tag/v2.0.0",
      "https://github.com/acme/one/../../x/releases/tag/v1.0.0",
      "https://github.com/acme/one/releases/tag/%E0%A4%A",
      "https://github.com/acme/one/releases",
      "javascript:alert(1)//https://github.com/acme/one/releases/tag/v1.0.0",
      "https://github.com/\\evil.example/one/releases/tag/v1.0.0",
      "",
      null,
      5,
    ]) {
      expect(safeReleaseTagUrl(url, "v1.0.0"), String(url)).toBeNull();
    }
  });

  it("builds the address when the given one cannot be trusted", () => {
    const url = (htmlUrl: unknown, options = {}) => build([record("v1.0.0", { htmlUrl })], options).releases[0]!.url;
    expect(url("https://evil.example/")).toBe(page);
    expect(url("https://github.com/new/name/releases/tag/v1.0.0")).toBe(
      "https://github.com/new/name/releases/tag/v1.0.0",
    );
    expect(url(null, { buildLinks: false })).toBeNull();
    expect(url(null, { fullName: "acme/.." })).toBeNull();
    expect(build([record("pkg/x#1@2")]).releases[0]!.url).toBe(
      "https://github.com/acme/one/releases/tag/pkg%2Fx%231%402",
    );
  });
});

describe("import", () => {
  it("reads the REST API, `gh` and its own field names", () => {
    const rest = {
      tag_name: "v1.0.0",
      name: "One",
      body: "- x",
      published_at: "2026-12-01T00:00:00Z",
      prerelease: true,
      draft: false,
      html_url: "https://github.com/acme/one/releases/tag/v1.0.0",
      author: { login: "octo" },
      assets: [],
    };
    const own = {
      tagName: "v1.0.0",
      name: "One",
      body: "- x",
      publishedAt: "2026-12-01T00:00:00Z",
      prerelease: true,
      draft: false,
      htmlUrl: "https://github.com/acme/one/releases/tag/v1.0.0",
      author: { login: "octo" },
    };
    const gh = { tagName: "v1.0.0", isPrerelease: true, isDraft: false, url: own.htmlUrl, description: "- x" };
    expect(toReleaseNoteRecord(rest)).toEqual(own);
    expect(toReleaseNoteRecord(gh)).toMatchObject({ prerelease: true, draft: false, htmlUrl: own.htmlUrl, body: "- x" });
    for (const value of [[rest], rest, { releases: [rest] }]) {
      expect(parseReleaseNotesImport(JSON.stringify(value))).toEqual({ ok: true, format: "json", records: [own] });
    }
    expect(parseReleaseNotesImport("[]")).toEqual({ ok: true, format: "json", records: [] });
  });

  it("reads a changelog", () => {
    const result = parseReleaseNotesImport(
      [
        "\ufeff# Changelog",
        "## [Unreleased]",
        "- Not out yet",
        "## [2.0.0] - 2026-12-01",
        "### Removed",
        "- The old API",
        "```",
        "## 9.9.9",
        "```",
        "## [1.1.0](https://github.com/acme/one/compare/v1.0.0...v1.1.0) (2026/11/01)",
        "- Two",
        "# v1.0.0",
        "- One",
        "## 3.0 ideas are welcome",
        "### 2 things",
      ].join("\r\n"),
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.format).toBe("changelog");
    const { releases } = build(result.records, { buildLinks: false });
    expect(releases.map((r) => [r.tagName, r.publishedAt?.slice(0, 10) ?? null, r.signals, r.url])).toEqual([
      ["2.0.0", "2026-12-01", ["breaking"], null],
      ["1.1.0", "2026-11-01", [], null],
      ["3.0", null, [], null],
      ["v1.0.0", null, [], null],
    ]);
  });

  it("says what is wrong with the rest", () => {
    const error = (input: unknown) => {
      const result = parseReleaseNotesImport(input);
      return result.ok ? null : result.error;
    };
    expect(error("  ")).toBe("empty");
    expect(error(null)).toBe("empty");
    expect(error("x".repeat(RELEASE_NOTES_MAX_IMPORT + 1))).toBe("too-large");
    for (const text of ["hello", "{", '{"a":1}', "[1,2]", '[{"name":"x"}]', "{}"]) expect(error(text), text).toBe("unreadable");
  });
});

describe("texts and digest", () => {
  const timeline = build([
    record("v2.0.0", {
      name: "Big <one>",
      body: "- Drop support for x, thanks @octo and @acme/team\n- Fix CVE-2026-1000 in `a*b`\n- More",
    }),
    record("v1.0.0", { publishedAt: "2026-11-01T00:00:00Z", body: "- First [link](https://evil.example)" }),
    record("v0.1.0-beta", { publishedAt: null }),
  ]);

  it("summarizes in five languages and falls back to English", () => {
    expect(describeReleaseNotes(timeline, "en")).toBe(
      "3 releases · Security 1 · Breaking 1 · about every 30 days · latest 24 days ago",
    );
    expect(describeReleaseNotes(timeline, "zh-TW")).toBe(
      "3 個版本 · 安全性 1 · 破壞性變更 1 · 約每 30 天發布一次 · 最新版本在 24 天前",
    );
    expect(describeReleaseNotes(timeline, "xx")).toBe(describeReleaseNotes(timeline, "en"));
    expect(describeReleaseNotes(build([]), "en")).toBe("No published releases");
    expect(describeReleaseNotes(build([record("v1.0.0")], { now: "2026-12-02" }), "en")).toBe(
      "1 release · latest 1 day ago",
    );
    expect(new Set(SUPPORTED_LOCALES.map((locale) => describeReleaseNotes(timeline, locale))).size).toBe(5);
    expect(new Set(SUPPORTED_LOCALES.map((locale) => formatReleaseNotesDigest(timeline, { locale }))).size).toBe(5);
    for (const locale of SUPPORTED_LOCALES) {
      const copy = releaseNotesCopy(locale);
      expect(Object.keys(copy.signals)).toEqual([...RELEASE_NOTE_SIGNALS]);
      expect(new Set(Object.values(copy.signals)).size).toBe(RELEASE_NOTE_SIGNALS.length);
    }
  });

  it("writes Markdown that notifies nobody and links only to release pages", () => {
    expect(formatReleaseNotesDigest(timeline)).toBe(
      [
        "# Release notes · acme/one",
        "",
        "3 releases · Security 1 · Breaking 1 · about every 30 days · latest 24 days ago",
        "",
        "## [v2.0.0](https://github.com/acme/one/releases/tag/v2.0.0)",
        "",
        "**Big**",
        "",
        "2026-12-01 · Security · Breaking",
        "",
        "- **Security:** Fix CVE-2026-1000 in a\\*b",
        "- **Breaking:** Drop support for x, thanks `@octo` and `@acme/team`",
        "",
        "## [v1.0.0](https://github.com/acme/one/releases/tag/v1.0.0)",
        "",
        "2026-11-01",
        "",
        "- First link",
        "",
        "## [v0.1.0-beta](https://github.com/acme/one/releases/tag/v0.1.0-beta)",
        "",
        "No date · Pre-release",
        "",
        "This release has no notes.",
        "",
        "_The marks come from simple text rules and can miss something. Read the original notes before you upgrade._",
        "",
      ].join("\n"),
    );
  });

  it("names the file safely", () => {
    expect(releaseNotesFilename({ fullName: "Acme/My.Repo_x" })).toBe("release-notes-acme-my-repo-x.md");
    for (const fullName of ["", "../..", `acme/${GITHUB_TOKEN}`]) {
      expect(releaseNotesFilename({ fullName })).toBe("release-notes-project.md");
    }
  });
});
