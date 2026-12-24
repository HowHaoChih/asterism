import { describe, expect, it } from "vitest";
import {
  AWESOME_REDACTED_PLACEHOLDER,
  MAX_AWESOME_DESCRIPTION_LENGTH,
  MAX_AWESOME_IMPORT_ENTRIES,
  MAX_AWESOME_MARKDOWN_BYTES,
  MAX_AWESOME_SUGGESTED_TAGS,
  parseAwesomeListMarkdown,
  parseAwesomeGithubUrl,
  resolveAwesomeImportLocale,
  slugifyAwesomeTag,
  type AwesomeListImportPreview,
} from "../src/awesomeListImporter.ts";

const lines = (...rows: string[]): string => rows.join("\n");

const STANDARD_LIST = lines(
  "# Awesome Rust",
  "",
  "> A curated list of awesome Rust stuff.",
  "",
  "## Contents",
  "",
  "- [Databases](#databases)",
  "- [CLI](#cli)",
  "",
  "## Databases",
  "",
  "- [diesel](https://github.com/diesel-rs/diesel) - A safe, extensible ORM.",
  "- [sqlx](https://github.com/launchbadge/sqlx) - Async Rust SQL toolkit.",
  "",
  "### Embedded",
  "",
  "- [tiny-db](https://github.com/tiny-db/tiny-db) - A tiny embedded database.",
  "",
  "## CLI",
  "",
  "- [bat](https://github.com/sharkdp/bat) - A cat clone with wings.",
  "",
  "## License",
  "",
  "- [CC0](https://creativecommons.org/publicdomain/zero/1.0/)",
);

const names = (preview: AwesomeListImportPreview): string[] =>
  preview.entries.map((entry) => entry.fullName);

const tagsOf = (preview: AwesomeListImportPreview, fullName: string): string[] =>
  preview.entries.find((entry) => entry.fullName === fullName)?.suggestedTags ?? [];

describe("standard awesome list parsing", () => {
  it("reads the list title from the first H1", () => {
    expect(parseAwesomeListMarkdown(STANDARD_LIST).listTitle).toBe("Awesome Rust");
  });

  it("has no list title when the document has no H1", () => {
    expect(parseAwesomeListMarkdown("## Only a section\n- [a](https://github.com/a/b)").listTitle).toBeNull();
  });

  it("keeps the first H1 when several are present", () => {
    const preview = parseAwesomeListMarkdown("# First\n# Second\n");
    expect(preview.listTitle).toBe("First");
  });

  it("collects every project link", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(names(preview)).toEqual([
      "diesel-rs/diesel",
      "launchbadge/sqlx",
      "tiny-db/tiny-db",
      "sharkdp/bat",
    ]);
  });

  it("counts links, valid ones and skipped ones", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.totalLinksScanned).toBe(7);
    expect(preview.validCount).toBe(4);
    expect(preview.skippedCount).toBe(3);
    expect(preview.newCount).toBe(4);
    expect(preview.alreadyStarredCount).toBe(0);
  });

  it("reads the description that follows the link", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.entries[0]?.description).toBe("A safe, extensible ORM.");
  });

  it("reads the display title from the link text", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.entries[3]?.displayTitle).toBe("bat");
  });

  it("normalizes the URL to the canonical repository page", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.entries[0]?.url).toBe("https://github.com/diesel-rs/diesel");
  });

  it("reads the description of a table row", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "| Project | Description |",
        "| --- | --- |",
        "| [diesel](https://github.com/diesel-rs/diesel) | A safe ORM |",
        "| [sqlx](https://github.com/launchbadge/sqlx) | Async SQL |",
      ),
    );
    expect(preview.entries).toHaveLength(2);
    expect(preview.entries[0]?.description).toBe("A safe ORM");
    expect(preview.entries[1]?.description).toBe("Async SQL");
  });

  it("reads nested bullets", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Tools", "", "- Outer", "  - [inner](https://github.com/o/inner) - A nested entry."),
    );
    expect(preview.entries).toHaveLength(1);
    expect(preview.entries[0]?.description).toBe("A nested entry.");
  });

  it("reads an autolink", () => {
    const preview = parseAwesomeListMarkdown("## Tools\n- <https://github.com/o/auto> - Auto linked.");
    expect(names(preview)).toEqual(["o/auto"]);
    expect(preview.entries[0]?.description).toBe("Auto linked.");
  });

  it("exposes the section groups with their counts", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.sectionGroups.map((group) => group.sectionPath)).toEqual([
      "Databases",
      "Databases / Embedded",
      "CLI",
    ]);
    expect(preview.sectionGroups[0]?.count).toBe(2);
    expect(preview.sectionGroups[0]?.repoFullNames).toEqual(["diesel-rs/diesel", "launchbadge/sqlx"]);
  });

  it("proposes one tag per group", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.sectionGroups.map((group) => group.suggestedTag)).toEqual([
      "databases",
      "embedded",
      "cli",
    ]);
  });

  it("marks the repositories the reader already starred", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, {
      existingFullNames: ["Diesel-RS/Diesel", "sharkdp/bat"],
    });
    expect(preview.entries[0]?.alreadyStarred).toBe(true);
    expect(preview.entries[3]?.alreadyStarred).toBe(true);
    expect(preview.alreadyStarredCount).toBe(2);
    expect(preview.newCount).toBe(2);
  });

  it("merges the same repository listed in two sections", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "## One",
        "- [dup](https://github.com/o/dup) - First description.",
        "## Two",
        "- [dup](https://github.com/o/dup)",
      ),
    );
    expect(preview.entries).toHaveLength(1);
    expect(preview.duplicateMergedCount).toBe(1);
    expect(preview.entries[0]?.sections).toEqual(["One", "Two"]);
    expect(preview.entries[0]?.suggestedTags).toEqual(["one", "two"]);
  });

  it("keeps the first non-empty description when merging", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "## One",
        "- [dup](https://github.com/o/dup)",
        "## Two",
        "- [dup](https://github.com/o/dup) - The later description.",
      ),
    );
    expect(preview.entries[0]?.description).toBe("The later description.");
  });

  it("keeps the casing of the first mention", () => {
    const preview = parseAwesomeListMarkdown(
      lines("- [a](https://github.com/Owner/Repo)", "- [b](https://github.com/owner/repo)"),
    );
    expect(preview.entries[0]?.fullName).toBe("Owner/Repo");
    expect(preview.entries).toHaveLength(1);
  });

  it("caps the suggested tags at six", () => {
    const rows = ["## Section 1", "- [x](https://github.com/o/x)"];
    for (let index = 2; index <= 8; index += 1) {
      rows.push(`## Section ${index}`, "- [x](https://github.com/o/x)");
    }
    const preview = parseAwesomeListMarkdown(lines(...rows));
    expect(preview.entries[0]?.suggestedTags).toHaveLength(MAX_AWESOME_SUGGESTED_TAGS);
  });
});

describe("section hierarchy", () => {
  it("builds a nested path from H2 and H3", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## CLI", "", "### File Managers", "- [f](https://github.com/o/f)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["CLI / File Managers"]);
  });

  it("nests up to H4", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## A", "### B", "#### C", "- [x](https://github.com/o/x)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["A / B / C"]);
  });

  it("pops the stack when a shallower heading returns", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## A", "### B", "## C", "- [x](https://github.com/o/x)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["C"]);
  });

  it("ignores H5 and H6 for the path", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## A", "##### Deep", "- [x](https://github.com/o/x)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["A"]);
  });

  it("normalizes the section name into a lowercase tag", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Machine Learning", "- [x](https://github.com/o/x)"),
    );
    expect(tagsOf(preview, "o/x")).toEqual(["machine-learning"]);
  });

  it("keeps a non-latin section name as a tag", () => {
    const preview = parseAwesomeListMarkdown(lines("## 資料庫", "- [x](https://github.com/o/x)"));
    expect(tagsOf(preview, "o/x")).toEqual(["資料庫"]);
  });

  it("strips emoji from the section name", () => {
    const preview = parseAwesomeListMarkdown(lines("## 🚀 Rocket Science", "- [x](https://github.com/o/x)"));
    expect(tagsOf(preview, "o/x")).toEqual(["rocket-science"]);
  });

  it("slugifies tags without prototype hazards", () => {
    expect(slugifyAwesomeTag("Node.js & Deno")).toBe("node-js-deno");
    expect(slugifyAwesomeTag("  Spaced  Out  ")).toBe("spaced-out");
    expect(slugifyAwesomeTag("***")).toBe("");
  });

  it("puts entries listed before any heading into the general group", () => {
    const preview = parseAwesomeListMarkdown("- [loose](https://github.com/o/loose)");
    expect(preview.entries[0]?.sections).toEqual(["General"]);
    expect(preview.sectionGroups[0]?.sectionPath).toBe("General");
  });
});

describe("noise filtering", () => {
  it("skips the table of contents anchors", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Contents", "- [Databases](#databases)", "## Databases", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
    expect(preview.skippedCount).toBe(1);
  });

  it("skips badge images", () => {
    const preview = parseAwesomeListMarkdown(
      lines("![Build](https://img.shields.io/badge/build-passing-green)", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
    expect(preview.skippedCount).toBe(1);
  });

  it("skips badge hosts", () => {
    const preview = parseAwesomeListMarkdown(
      lines("- [badge](https://awesome.re/badge.svg)", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
    expect(preview.skippedCount).toBe(1);
  });

  it("skips links inside a fenced code block", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Real", "- [d](https://github.com/d/d)", "", "```bash", "- [fake](https://github.com/f/fake)", "```"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("ignores headings inside a fenced code block", () => {
    const preview = parseAwesomeListMarkdown(
      lines("```", "## Faked", "- [fake](https://github.com/f/fake)", "```", "## Real", "- [d](https://github.com/d/d)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["Real"]);
  });

  it("handles a tilde fence", () => {
    const preview = parseAwesomeListMarkdown(
      lines("~~~", "- [fake](https://github.com/f/fake)", "~~~", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("does not close a fence on an info string", () => {
    const preview = parseAwesomeListMarkdown(
      lines("```js", "- [fake](https://github.com/f/fake)", "```", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("skips the links of a License section", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## License", "- [awesome-rust](https://github.com/rust-lang/awesome-rust)", "## Real", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("skips the links of a Contributing section", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Contributing", "- [guide](https://github.com/o/guide/blob/main/CONTRIBUTING.md)", "## Real", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("skips a Related Lists section", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Related Lists", "- [other](https://github.com/o/other)", "## Real", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("skips a Resources section", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## Resources", "- [resource](https://github.com/o/resource)", "## Real", "- [d](https://github.com/d/d)"),
    );
    expect(names(preview)).toEqual(["d/d"]);
  });

  it("skips in-page anchors", () => {
    const preview = parseAwesomeListMarkdown(lines("## Real", "- [anchor](#real)"));
    expect(preview.entries).toHaveLength(0);
    expect(preview.skippedCount).toBe(1);
  });
});

describe("URL security", () => {
  it("rejects javascript URLs", () => {
    const preview = parseAwesomeListMarkdown("- [x](javascript:alert(1))");
    expect(preview.entries).toHaveLength(0);
    expect(preview.skippedCount).toBe(1);
  });

  it("rejects data URLs", () => {
    expect(parseAwesomeListMarkdown("- [x](data:text/html;base64,PHNjcmlwdD4=)").entries).toHaveLength(0);
  });

  it("rejects file and ftp URLs", () => {
    expect(parseAwesomeListMarkdown("- [x](file:///etc/passwd)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](ftp://github.com/o/r)").entries).toHaveLength(0);
  });

  it("rejects a look-alike host", () => {
    expect(parseAwesomeListMarkdown("- [x](https://evilgithub.com/o/r)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.com.evil.com/o/r)").entries).toHaveLength(0);
  });

  it("rejects a URL with credentials", () => {
    expect(parseAwesomeListMarkdown("- [x](https://user:pass@github.com/o/r)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://user@github.com/o/r)").entries).toHaveLength(0);
  });

  it("rejects a URL with a port", () => {
    expect(parseAwesomeListMarkdown("- [x](https://github.com:8443/o/r)").entries).toHaveLength(0);
  });

  it("rejects path traversal", () => {
    expect(parseAwesomeListMarkdown("- [x](https://github.com/../../etc/passwd)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.com/o/..%2f..%2fetc)").entries).toHaveLength(0);
  });

  it("rejects a traversal hidden in a deeper segment", () => {
    expect(parseAwesomeListMarkdown("- [x](https://github.com/o/r/tree/../../etc)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.com/o/r/%2e%2e/%2e%2e/etc)").entries).toHaveLength(0);
  });

  it("rejects a traversal hidden in the owner or the repository", () => {
    expect(parseAwesomeListMarkdown("- [x](https://github.com/%2e%2e/r)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.com/o/r%2f..%2fetc)").entries).toHaveLength(0);
  });

  it("rejects a host that only looks like GitHub", () => {
    expect(parseAwesomeListMarkdown("- [x](https://notgithub.com/o/r)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.io/o/r)").entries).toHaveLength(0);
  });

  it.each([
    "features",
    "topics",
    "explore",
    "sponsors",
    "settings",
    "marketplace",
    "pricing",
    "login",
    "signup",
    "about",
    "orgs",
    "pulls",
    "issues",
    "notifications",
    "trending",
    "collections",
    "events",
    "site",
    "security",
    "contact",
    "enterprise",
    "customer-stories",
    "readme",
  ])("rejects the reserved GitHub path %s", (reserved) => {
    const preview = parseAwesomeListMarkdown(`- [x](https://github.com/${reserved}/something)`);
    expect(preview.entries).toHaveLength(0);
    expect(preview.skippedCount).toBe(1);
  });

  it("rejects a bare GitHub path without a repository", () => {
    expect(parseAwesomeListMarkdown("- [x](https://github.com/onlyowner)").entries).toHaveLength(0);
    expect(parseAwesomeListMarkdown("- [x](https://github.com/)").entries).toHaveLength(0);
  });

  it("accepts www.github.com", () => {
    expect(parseAwesomeGithubUrl("https://www.github.com/o/r")).toEqual({
      owner: "o",
      repo: "r",
      fullName: "o/r",
    });
  });

  it("normalizes http, www, .git and sub-paths", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "- [a](http://github.com/Owner/Repo)",
        "- [b](https://www.github.com/Owner/Repo2.git)",
        "- [c](https://github.com/Owner/Repo3/tree/main/docs)",
        "- [d](https://github.com/Owner/Repo4/)",
      ),
    );
    expect(preview.entries.map((entry) => entry.url)).toEqual([
      "https://github.com/Owner/Repo",
      "https://github.com/Owner/Repo2",
      "https://github.com/Owner/Repo3",
      "https://github.com/Owner/Repo4",
    ]);
  });
});

describe("red team", () => {
  it("removes HTML tags from the description", () => {
    const preview = parseAwesomeListMarkdown(
      "- [x](https://github.com/o/x) - <script>alert(1)</script> Dangerous.",
    );
    expect(preview.entries[0]?.description).not.toContain("<");
    expect(preview.entries[0]?.description).not.toContain("script");
  });

  it("does not revive a script tag through entities", () => {
    const preview = parseAwesomeListMarkdown(
      "- [x](https://github.com/o/x) - &lt;script&gt;alert(1)&lt;/script&gt;",
    );
    const description = preview.entries[0]?.description ?? "";
    expect(description).not.toContain("<script");
    expect(description).not.toContain("</script");
  });

  it("removes HTML from the display title", () => {
    const preview = parseAwesomeListMarkdown("- [<b>bold</b>](https://github.com/o/x)");
    expect(preview.entries[0]?.displayTitle).toBe("bold");
  });

  it("masks credential-shaped text in the description", () => {
    const token = ["gh", "p_", "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv"].join("");
    const preview = parseAwesomeListMarkdown(`- [x](https://github.com/o/x) - Use ${token} to authenticate.`);
    const description = preview.entries[0]?.description ?? "";
    expect(description).not.toContain(token);
    expect(description).toContain(AWESOME_REDACTED_PLACEHOLDER);
  });

  it("masks every supported credential shape", () => {
    const tokens = [
      ["gh", "p_", "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv"].join(""),
      ["github_pat", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"].join(""),
      ["sk", "-", "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv"].join(""),
      ["AIza", "SyD1234567890abcdefghijklmnopqrstuv"].join(""),
      ["AKIA", "QWERTYUIOPASDFGHJKL"].join(""),
      ["Bearer", " ", "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv"].join(""),
    ];
    for (const token of tokens) {
      const preview = parseAwesomeListMarkdown(`- [x](https://github.com/o/x) - token ${token} end`);
      const description = preview.entries[0]?.description ?? "";
      expect(description).not.toContain(token);
    }
  });

  it("shortens a long description to the limit", () => {
    const preview = parseAwesomeListMarkdown(
      `- [x](https://github.com/o/x) - ${"word ".repeat(200)}`,
    );
    expect((preview.entries[0]?.description ?? "").length).toBeLessThanOrEqual(
      MAX_AWESOME_DESCRIPTION_LENGTH,
    );
  });

  it("does not let a __proto__ heading pollute Object.prototype", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## __proto__", "- [a](https://github.com/o/__proto__)", "## constructor", "- [b](https://github.com/o/constructor)"),
    );
    expect(preview.entries).toHaveLength(2);
    const target = {} as Record<string, unknown>;
    expect(target.polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, "polluted")).toBe(false);
  });

  it("keeps a prototype-shaped section name in its own group", () => {
    const preview = parseAwesomeListMarkdown(lines("## prototype", "- [a](https://github.com/o/a)"));
    expect(preview.sectionGroups[0]?.sectionPath).toBe("prototype");
    expect(preview.sectionGroups[0]?.suggestedTag).toBe("prototype");
  });

  it("survives an unbalanced bracket", () => {
    const preview = parseAwesomeListMarkdown("- [broken(https://github.com/o/r");
    expect(preview.entries).toHaveLength(0);
  });

  it("survives deeply nested brackets", () => {
    const preview = parseAwesomeListMarkdown(`${"[".repeat(5000)}- [x](https://github.com/o/x)`);
    expect(preview.entries).toHaveLength(0);
  });

  it("survives a document without any link", () => {
    const preview = parseAwesomeListMarkdown("# Title\n\nJust prose.\n");
    expect(preview.entries).toHaveLength(0);
    expect(preview.totalLinksScanned).toBe(0);
  });

  it("survives a non-string payload", () => {
    const preview = parseAwesomeListMarkdown(undefined as unknown as string);
    expect(preview.entries).toHaveLength(0);
    expect(preview.validCount).toBe(0);
  });

  it("survives a broken existingFullNames iterable", () => {
    const broken = {
      [Symbol.iterator]() {
        throw new Error("nope");
      },
    } as unknown as Iterable<string>;
    const preview = parseAwesomeListMarkdown("- [x](https://github.com/o/x)", {
      existingFullNames: broken,
    });
    expect(preview.entries).toHaveLength(1);
  });
});

describe("budgets", () => {
  it("truncates by bytes", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { maxBytes: 64 });
    expect(preview.truncated).toBe(true);
    expect(preview.truncatedReason).toBe("bytes");
  });

  it("truncates by entries", () => {
    const rows: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      rows.push(`- [p${index}](https://github.com/o/p${index})`);
    }
    const preview = parseAwesomeListMarkdown(lines(...rows), { maxEntries: 5 });
    expect(preview.entries).toHaveLength(5);
    expect(preview.truncated).toBe(true);
    expect(preview.truncatedReason).toBe("entries");
  });

  it("reports no truncation for a small document", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST);
    expect(preview.truncated).toBe(false);
    expect(preview.truncatedReason).toBeNull();
  });

  it("keeps the built-in ceilings even when a larger budget is requested", () => {
    const padding = "x".repeat(MAX_AWESOME_MARKDOWN_BYTES + 1024);
    const preview = parseAwesomeListMarkdown(padding, { maxBytes: MAX_AWESOME_MARKDOWN_BYTES * 4 });
    expect(preview.truncated).toBe(true);
    expect(preview.truncatedReason).toBe("bytes");
  });

  it("keeps the built-in entry ceiling even when a larger budget is requested", () => {
    const rows: string[] = [];
    for (let index = 0; index < MAX_AWESOME_IMPORT_ENTRIES + 10; index += 1) {
      rows.push(`- [p${index}](https://github.com/o/p${index})`);
    }
    const preview = parseAwesomeListMarkdown(lines(...rows), {
      maxEntries: MAX_AWESOME_IMPORT_ENTRIES * 4,
    });
    expect(preview.entries).toHaveLength(MAX_AWESOME_IMPORT_ENTRIES);
    expect(preview.truncatedReason).toBe("entries");
  });
});

describe("localization", () => {
  it("writes an English summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "en" });
    expect(preview.locale).toBe("en");
    expect(preview.summaryText).toBe("Found 4 repositories in 3 sections (4 new, 0 already starred).");
  });

  it("writes a Traditional Chinese summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "zh-TW" });
    expect(preview.locale).toBe("zh-TW");
    expect(preview.summaryText).toContain("4 個專案");
  });

  it("writes a Simplified Chinese summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "zh-CN" });
    expect(preview.locale).toBe("zh-CN");
    expect(preview.summaryText).toContain("4 个项目");
  });

  it("writes a Japanese summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "ja" });
    expect(preview.locale).toBe("ja");
    expect(preview.summaryText).toContain("4 件");
  });

  it("writes a Korean summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "ko" });
    expect(preview.locale).toBe("ko");
    expect(preview.summaryText).toContain("4개의 저장소");
  });

  it("falls back to English for an unknown locale", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "fr" });
    expect(preview.locale).toBe("en");
    expect(preview.summaryText).toContain("Found 4 repositories");
  });

  it("resolves the locale itself", () => {
    expect(resolveAwesomeImportLocale("zh-TW")).toBe("zh-TW");
    expect(resolveAwesomeImportLocale("zh_CN")).toBe("zh-CN");
    expect(resolveAwesomeImportLocale("EN")).toBe("en");
    expect(resolveAwesomeImportLocale("de-DE")).toBe("en");
    expect(resolveAwesomeImportLocale(undefined)).toBe("en");
  });

  it("localizes the name of the general group", () => {
    const zh = parseAwesomeListMarkdown("- [x](https://github.com/o/x)", { locale: "zh-TW" });
    expect(zh.sectionGroups[0]?.sectionPath).toBe("未分類");
    const ja = parseAwesomeListMarkdown("- [x](https://github.com/o/x)", { locale: "ja" });
    expect(ja.sectionGroups[0]?.sectionPath).toBe("一般");
    const ko = parseAwesomeListMarkdown("- [x](https://github.com/o/x)", { locale: "ko" });
    expect(ko.sectionGroups[0]?.sectionPath).toBe("일반");
    const zhCn = parseAwesomeListMarkdown("- [x](https://github.com/o/x)", { locale: "zh-CN" });
    expect(zhCn.sectionGroups[0]?.sectionPath).toBe("未分类");
  });

  it("mentions the truncation in the summary", () => {
    const preview = parseAwesomeListMarkdown(STANDARD_LIST, { locale: "en", maxBytes: 64 });
    expect(preview.summaryText).toContain("truncated");
  });
});

describe("entry details", () => {
  it("records a parent and a child section for the same repository", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "## Databases",
        "- [diesel](https://github.com/diesel-rs/diesel)",
        "### Embedded",
        "- [diesel](https://github.com/diesel-rs/diesel)",
      ),
    );
    expect(preview.entries[0]?.sections).toEqual(["Databases", "Databases / Embedded"]);
    expect(preview.entries[0]?.suggestedTags).toEqual(["databases", "embedded"]);
  });

  it("counts every repeated mention as a duplicate", () => {
    const preview = parseAwesomeListMarkdown(
      lines(
        "- [dup](https://github.com/o/dup)",
        "- [dup](https://github.com/o/dup)",
        "- [dup](https://github.com/o/dup)",
      ),
    );
    expect(preview.entries).toHaveLength(1);
    expect(preview.duplicateMergedCount).toBe(2);
  });

  it("masks a credential in the display title", () => {
    const token = ["gh", "p_", "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv"].join("");
    const preview = parseAwesomeListMarkdown(`- [${token}](https://github.com/o/x)`);
    expect(preview.entries[0]?.displayTitle).not.toContain(token);
    expect(preview.entries[0]?.displayTitle).toContain(AWESOME_REDACTED_PLACEHOLDER);
  });

  it("shortens a very long display title", () => {
    const preview = parseAwesomeListMarkdown(`- [${"n".repeat(500)}](https://github.com/o/x)`);
    expect((preview.entries[0]?.displayTitle ?? "").length).toBeLessThanOrEqual(200);
  });

  it("reads a heading that carries a link", () => {
    const preview = parseAwesomeListMarkdown(
      lines("## [Databases](https://example.com/)", "- [d](https://github.com/d/d)"),
    );
    expect(preview.entries[0]?.sections).toEqual(["Databases"]);
  });

  it("tags an entry that has no section", () => {
    const preview = parseAwesomeListMarkdown("- [x](https://github.com/o/x)");
    expect(preview.entries[0]?.suggestedTags).toEqual(["general"]);
  });

  it("does not count entries beyond the cap as duplicates", () => {
    const rows = ["- [a](https://github.com/o/a)", "- [b](https://github.com/o/b)"];
    const preview = parseAwesomeListMarkdown(lines(...rows), { maxEntries: 1 });
    expect(preview.entries).toHaveLength(1);
    expect(preview.duplicateMergedCount).toBe(0);
    expect(preview.truncatedReason).toBe("entries");
  });
});

describe("parseAwesomeGithubUrl", () => {
  it("drops the query string and the fragment", () => {
    expect(parseAwesomeGithubUrl("https://github.com/o/r?tab=readme")?.fullName).toBe("o/r");
    expect(parseAwesomeGithubUrl("https://github.com/o/r#readme")?.fullName).toBe("o/r");
  });

  it("accepts an uppercase host and scheme", () => {
    expect(parseAwesomeGithubUrl("HTTPS://GITHUB.COM/O/R")?.fullName).toBe("O/R");
  });

  it("rejects a relative link", () => {
    expect(parseAwesomeGithubUrl("/o/r")).toBeNull();
    expect(parseAwesomeGithubUrl("o/r")).toBeNull();
  });

  it("rejects a repository made of a single segment", () => {
    expect(parseAwesomeGithubUrl("https://github.com/o")).toBeNull();
  });

  it("rejects an empty input", () => {
    expect(parseAwesomeGithubUrl("")).toBeNull();
    expect(parseAwesomeGithubUrl("   ")).toBeNull();
  });
});

describe("performance", () => {
  it("parses a 300 KB document in well under 250 ms", () => {
    const parts: string[] = ["# Awesome Big\n"];
    let size = parts[0]!.length;
    let index = 0;
    while (size < 300 * 1024) {
      const line = `- [Project ${index}](https://github.com/owner-${index}/project-${index}) - A synthetic entry used by the performance benchmark.\n`;
      parts.push(line);
      size += line.length;
      index += 1;
    }
    const markdown = parts.join("");
    expect(markdown.length).toBeGreaterThan(300 * 1024);

    const started = performance.now();
    const preview = parseAwesomeListMarkdown(markdown);
    const elapsed = performance.now() - started;

    console.log(`awesome-list-importer: ${markdown.length} chars, ${preview.totalLinksScanned} links, ${elapsed.toFixed(1)} ms`);
    expect(elapsed).toBeLessThan(250);
    expect(preview.entries.length).toBeGreaterThan(0);
  });
});
