import { describe, expect, it } from "vitest";
import {
  analyzeReleaseImpact,
  type ReleaseHighlightCategory,
  type ReleaseImpactInput,
} from "../src/releaseImpact.ts";

const analyze = (input: Partial<ReleaseImpactInput> = {}) =>
  analyzeReleaseImpact({
    repoFullName: "acme/tool",
    tagName: "v1.2.4",
    previousTagName: "v1.2.3",
    ...input,
  });
const notes = (body: string, input: Partial<ReleaseImpactInput> = {}) => analyze({ body, ...input });
const jump = (previousTagName: string | null, tagName: string, prerelease = false) =>
  analyze({ previousTagName, tagName, prerelease }).semverJump;
const categoryOf = (line: string): ReleaseHighlightCategory | undefined =>
  notes(`- ${line}`).highlights[0]?.category;

describe("semver jump", () => {
  it.each([
    ["v1.2.3", "v1.2.4", "patch"],
    ["v1.2.3", "v1.3.0", "minor"],
    ["1.9.0", "2.0.0", "major"],
    ["1.9.0", "4.1.2", "major"],
    ["0.9.0", "0.10.0", "minor"],
    ["pkg@1.4.0", "pkg@2.0.0", "major"],
    ["@scope/pkg@1.4.0", "@scope/pkg@1.4.1", "patch"],
    ["1.9.0", "2.0.0-rc.1", "prerelease"],
    ["2.0.0-rc.1", "2.0.0", "major"],
    ["2.1.0-beta.2", "2.1.0", "minor"],
  ])("%s -> %s is %s", (previous, current, expected) => {
    expect(jump(previous, current)).toBe(expected);
  });

  it("lets the prerelease flag win over the version numbers", () => {
    expect(jump("1.9.0", "2.0.0", true)).toBe("prerelease");
  });

  it.each([
    ["no previous tag", null, "2.1.0"],
    ["an unparseable tag", "1.0.0", "nightly"],
    ["a backport to an older line", "2.0.0", "1.9.5"],
    ["the same version", "1.0.0", "1.0.0"],
    ["another monorepo package", "a@1.0.0", "b@2.0.0"],
  ])("does not guess with %s", (_, previous, current) => {
    expect(jump(previous, current)).toBe("unknown");
  });
});

describe("impact level", () => {
  it("ranks a security fix above a breaking change", () => {
    const report = notes("- feat!: new API\n- Fix XSS in the preview");
    expect(report.impactLevel).toBe("critical_security");
    expect(report).toMatchObject({ securityCount: 1, breakingCount: 1 });
  });

  it("is breaking when the notes announce a breaking change in a patch", () => {
    expect(notes("BREAKING CHANGE: the config file moved").impactLevel).toBe("breaking");
  });

  it("is breaking for a major version with silent notes", () => {
    const report = analyze({ previousTagName: "1.9.0", tagName: "2.0.0", body: "" });
    expect(report).toMatchObject({ impactLevel: "breaking", breakingCount: 0 });
    expect(analyze({ previousTagName: null, tagName: "3.0.0" }).impactLevel).toBe("breaking");
  });

  it("is notable for a feature and for a minor version", () => {
    expect(notes("- Add dark mode").impactLevel).toBe("notable_feature");
    expect(analyze({ previousTagName: "1.0.0", tagName: "1.1.0" }).impactLevel).toBe("notable_feature");
  });

  it("is maintenance for fixes only", () => {
    expect(notes("## Bug Fixes\n- Fix a crash on start").impactLevel).toBe("maintenance");
  });

  it.each([undefined, null, "", "   \n\n"])("is maintenance for the empty body %j", (body) => {
    expect(analyze({ body })).toMatchObject({
      impactLevel: "maintenance",
      advisories: [],
      highlights: [],
      migrationHints: [],
      breakingCount: 0,
      securityCount: 0,
      deprecationCount: 0,
    });
  });
});

describe("advisories", () => {
  it("collects CVE and GHSA ids once each, in a canonical case", () => {
    const report = notes(
      "- Fix CVE-2024-12345 and cve-2024-12345\n- See ghsa-ABCD-1234-efgh, GHSA-abcd-1234-efgh",
    );
    expect(report.advisories).toEqual(["CVE-2024-12345", "GHSA-abcd-1234-efgh"]);
  });

  it("reads an id that only appears in a link target", () => {
    const report = notes("- Tidy headers ([advisory](https://github.com/advisories/GHSA-abcd-1234-efgh))");
    expect(report.advisories).toEqual(["GHSA-abcd-1234-efgh"]);
    expect(report.highlights).toEqual([{ category: "security", text: "Tidy headers (advisory)" }]);
  });

  it("reads the title too", () => {
    const report = analyze({ title: "v1.2.4: fixes CVE-2025-1111" });
    expect(report).toMatchObject({ advisories: ["CVE-2025-1111"], impactLevel: "critical_security" });
  });

  it("ignores malformed ids and commented-out templates", () => {
    const report = notes("- CVE-24-1 GHSA-abc-1 CVE-YYYY-NNNN\n<!-- CVE-2024-9999 vulnerability -->");
    expect(report.advisories).toEqual([]);
    expect(report.impactLevel).toBe("maintenance");
  });
});

describe("line signals", () => {
  it.each<[string, ReleaseHighlightCategory]>([
    ["Patch a vulnerability in the parser", "security"],
    ["Prevent SSRF through redirects", "security"],
    ["fix(security): validate the origin", "security"],
    ["feat!: new plugin API", "breaking"],
    ["refactor(core)!: rename the entry", "breaking"],
    ["Breaking: the default port is 4000", "breaking"],
    ["Drop support for Node 18", "breaking"],
    ["Removed the `--legacy` flag", "breaking"],
    ["`parse()` has been removed", "breaking"],
    ["`foo` is deprecated", "deprecation"],
    ["Startup is 2x faster", "performance"],
    ["perf: cache the index", "performance"],
    ["feat: saved filters", "feature"],
    ["fix: crash on start", "fix"],
    ["修復安全漏洞", "security"],
    ["破壞性變更：設定檔改名", "breaking"],
  ])("%s -> %s", (line, expected) => {
    expect(categoryOf(line)).toBe(expected);
  });

  it.each([
    "No breaking changes",
    "This release does not contain any breaking changes",
    "No known vulnerabilities",
    "A non-breaking cleanup",
    "Removed unused variables",
    "Fix a leak when nodes are removed",
    "docs: explain what deprecated means",
  ])("does not raise the alarm for %j", (line) => {
    expect(["maintenance", "notable_feature"]).toContain(notes(`- ${line}`).impactLevel);
    expect(notes(`- ${line}`)).toMatchObject({ breakingCount: 0, securityCount: 0, deprecationCount: 0 });
  });

  it("treats an XSS lint rule as a feature", () => {
    expect(categoryOf("Add an XSS lint rule")).toBe("feature");
  });
});

describe("sections", () => {
  it("applies the heading to its items and stops at the next one", () => {
    const report = notes("## Breaking Changes\n- Config moved\n\n## Other\n- Tidy up\n\n### Deprecated\n- Old hook");
    expect(report.highlights).toEqual([
      { category: "breaking", text: "Config moved" },
      { category: "deprecation", text: "Old hook" },
    ]);
  });

  it("understands bold, underlined and HTML headings", () => {
    expect(notes("**Breaking Changes**\n\n- One").breakingCount).toBe(1);
    expect(notes("Breaking Changes\n---\n- One").breakingCount).toBe(1);
    expect(notes("<h2>Breaking Changes</h2><ul><li>One</li><li>Two</li></ul>").breakingCount).toBe(2);
  });

  it.each(["None", "N/A", "No breaking changes in this release."])("counts nothing for %j", (text) => {
    expect(notes(`## Breaking Changes\n\n${text}\n`)).toMatchObject({
      breakingCount: 0,
      impactLevel: "maintenance",
    });
  });

  it("joins a topic heading with its explanation and counts it once", () => {
    const report = notes("## Breaking\n\n### Renamed `foo`\n\nIt is `bar` now.\n\nMore background.");
    expect(report.breakingCount).toBe(1);
    expect(report.highlights[0].text).toBe("Renamed foo — It is bar now.");
  });

  it("reads changesets and strips their boilerplate", () => {
    const report = notes(
      "### Major Changes\n\n- [#12](https://x.dev) [`abc1234`](https://x.dev) Thanks [@u](https://x.dev)! - Rework API\n- Updated dependencies [abc1234]",
    );
    expect(report.highlights).toEqual([{ category: "breaking", text: "Rework API" }]);
  });

  it("skips code samples and contributor lists", () => {
    const report = notes("```\n- removed vulnerability()\n```\n## New Contributors\n- @breaking: added support");
    expect(report.highlights).toEqual([]);
  });
});

describe("highlights", () => {
  it("sorts by severity and keeps the order inside a category", () => {
    const report = notes(
      "- fix: a\n- feat: b\n- perf: c\n- `d` is deprecated\n- feat!: e\n- Fix XSS f\n- fix: g",
    );
    expect(report.highlights.map((item) => item.category)).toEqual([
      "security", "breaking", "deprecation", "performance", "feature", "fix", "fix",
    ]);
    expect(report.highlights.slice(-2).map((item) => item.text)).toEqual(["fix: a", "fix: g"]);
  });

  it("lists at most 12 but counts all", () => {
    const report = notes(Array.from({ length: 30 }, (_, i) => `- feat!: change ${i}`).join("\n"));
    expect(report.highlights).toHaveLength(12);
    expect(report.breakingCount).toBe(30);
  });

  it("merges duplicates under the more severe category", () => {
    const report = notes("## Features\n- New engine\n## Breaking changes\n- New engine");
    expect(report.highlights).toEqual([{ category: "breaking", text: "New engine" }]);
  });

  it("removes Markdown marks", () => {
    const report = notes(
      "* :sparkles: **Add** [`foo_bar`](https://x.dev/a_(b)) ![img](https://x.dev/i.png) to *all* by @bob in https://github.com/acme/tool/pull/12",
    );
    expect(report.highlights[0].text).toBe("Add foo_bar to all (#12)");
  });

  it("cuts long text at 220 characters without splitting an emoji", () => {
    for (const text of [`feat: ${"word ".repeat(100)}`, `feat: ${"😀".repeat(300)}`, `feat: x${"😀".repeat(300)}`]) {
      const cut = notes(`- ${text}`).highlights[0].text;
      expect(cut.length).toBeLessThanOrEqual(220);
      expect(cut.endsWith("…")).toBe(true);
      expect(() => encodeURIComponent(cut)).not.toThrow();
    }
  });
});

describe("migration hints", () => {
  it("collects the steps of an upgrade section", () => {
    const report = notes("## Upgrade guide\n1. Run the codemod\n2. Restart the server");
    expect(report.migrationHints).toEqual(["Run the codemod", "Restart the server"]);
  });

  it("finds hints outside such a section", () => {
    const report = notes("- `foo` was removed, use `bar` instead\n- See the [migration guide](https://x.dev)");
    expect(report.migrationHints).toEqual(["foo was removed, use bar instead", "See the migration guide"]);
  });

  it("keeps at most 5, without duplicates", () => {
    const steps = Array.from({ length: 9 }, (_, i) => `- Step ${i}\n- Step ${i}`).join("\n");
    expect(notes(`## Migration\n${steps}`).migrationHints).toEqual(
      ["Step 0", "Step 1", "Step 2", "Step 3", "Step 4"],
    );
  });

  it("ignores negations and the product's own migrations", () => {
    expect(notes("- No migration needed\n- Fix migration rollback").migrationHints).toEqual([]);
  });
});

describe("hostile input", () => {
  const TAG = /<[A-Za-z/!?]/;

  it("leaves no HTML tag in any field", () => {
    const report = notes(
      [
        "- feat: <img src=x onerror=alert(1)>photo",
        '- feat: <a title="a>b" href="javascript:alert(1)">link</a>',
        "- feat: &lt;script&gt;alert(1)&lt;/script&gt;",
        "- feat: <scr<b>ipt>alert(2)</script>",
        "- feat: \\<svg onload=alert(3)>",
        "- feat: open <img src=x onerror=alert(4)",
        "## Migration\n- <iframe src=//evil></iframe>Move it",
      ].join("\n"),
      { repoFullName: "a/<b>x", tagName: "1.0.0<script>", title: "Breaking: <u>x</u>" },
    );
    expect(report.highlights.length).toBeGreaterThan(5);
    expect(JSON.stringify(report)).not.toMatch(TAG);
    expect(report.highlights.map((item) => item.text)).toContain("feat: photo");
  });

  it("drops script content but keeps what follows an unclosed tag", () => {
    const report = notes("- feat: one<script>CVE-2024-1111</script>\n- feat: two <script>\n- feat: three");
    expect(report.advisories).toEqual([]);
    expect(report.highlights.map((item) => item.text)).toEqual(["feat: one", "feat: two", "feat: three"]);
  });

  it("keeps the name of a tag written as code", () => {
    expect(notes("- Fix XSS in `<script>` handling").highlights[0].text).toBe("Fix XSS in ‹script› handling");
  });

  it("removes control and bidirectional characters", () => {
    const report = notes("- fe\u0000at: a\u202eb\u200bc\u0007", { tagName: "1.2.4\u0000" });
    expect(report.highlights[0].text).toBe("feat: abc");
    expect(report.tagName).toBe("1.2.4");
  });

  it("reads only the first 100,000 characters", () => {
    const report = notes(`- feat: first\n${"x".repeat(100_000)}\n- Fix CVE-2024-1111`);
    expect(report.highlights).toHaveLength(1);
    expect(report.advisories).toEqual([]);
  });

  // Quadratic matching would take many seconds here, so the bound is generous for slow runners.
  it.each([
    "<!--", "<script>", '<a "', "[a](", "![", "`", "``` ", "**a", "*a ", "&lt;", "---\n", "- x\n", "# a\n",
    "|a", "\\", "CVE-2024-", "GHSA-abcd-", "drop a ", "not a b ", "Thanks @", "> ",
  ])("handles 120k characters of %j in time", (unit) => {
    const body = unit.repeat(Math.ceil(120_000 / unit.length));
    const start = performance.now();
    notes(body, { title: body });
    expect(performance.now() - start).toBeLessThan(2_500);
  });

  it("is deterministic and does not change its input", () => {
    const input = Object.freeze({ repoFullName: "a/b", tagName: "2.0.0", body: "- feat!: x\n- Fix XSS" });
    expect(analyzeReleaseImpact(input)).toEqual(analyzeReleaseImpact(input));
  });
});
