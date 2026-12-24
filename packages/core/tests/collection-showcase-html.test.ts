import { describe, expect, it } from "vitest";
import {
  MAX_SHOWCASE_HTML_REPOS,
  SHOWCASE_FALLBACK_FILENAME,
  SHOWCASE_REDACTED,
  buildCollectionShowcaseHtml,
  escapeShowcaseText,
  normalizeRepoFullName,
  redactShowcaseSecrets,
  resolveShowcaseLocale,
  showcaseLabels,
  toSafeShowcaseFilename,
  toSafeShowcaseSlug,
  type CollectionShowcaseHtmlOptions,
  type ShowcaseRepoInput,
} from "../src/collectionShowcaseHtml.ts";

/* ------------------------------------------------------------------ *
 * Fixtures
 *
 * The fake credentials are assembled from fragments on purpose: a literal
 * token written in a test file trips the repository secret scanner even when
 * the token is worthless.
 * ------------------------------------------------------------------ */

const FAKE_GHP = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"].join("");
const FAKE_GITHUB_PAT = ["github_pat", "_", "11ABCDEFG0abcdefghijklMNOPqrstuvwxyz"].join("");
const FAKE_SK = ["sk", "-", "test1234ABCD5678efgh"].join("");
const FAKE_AIZA = ["AIza", "SyD9fKl2mNoP4qRsT7uVwX3yZ6aB1cD5eF0gH"].join("");
const FAKE_AKIA = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const FAKE_BEARER = ["Bearer", " ", "eyJhbGciOiJIUzI1NiJ9abcdefghijk"].join("");

const BASE_REPO: ShowcaseRepoInput = {
  fullName: "rust-lang/rust",
  description: "An empirical study of programming language usability",
  language: "Rust",
  stars: 98000,
  licenseSpdx: "MIT",
  topics: ["compiler", "language", "systems"],
};

function build(
  repos: readonly ShowcaseRepoInput[] = [BASE_REPO],
  overrides: Partial<CollectionShowcaseHtmlOptions> = {},
) {
  return buildCollectionShowcaseHtml(repos, {
    title: "2026 Systems Reading List",
    locale: "en",
    generatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  });
}

/* ------------------------------------------------------------------ *
 * Document structure
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - document structure", () => {
  it("renders an HTML5 document", () => {
    const { html } = build();
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<html lang=");
    expect(html.trimEnd().endsWith("</html>")).toBe(true);
  });

  it("sets the language attribute from the locale", () => {
    expect(build([], { locale: "ja" }).html).toContain('<html lang="ja">');
  });

  it("declares the utf-8 charset", () => {
    expect(build().html).toContain('<meta charset="utf-8">');
  });

  it("declares a responsive viewport", () => {
    expect(build().html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
  });

  it("asks the browser not to leak the referrer", () => {
    expect(build().html).toContain('<meta name="referrer" content="no-referrer">');
  });

  it("ships the strict content security policy", () => {
    const { html } = build();
    expect(html).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    );
  });

  it("writes the title into the head and into the heading", () => {
    const { html } = build([], { title: "Rust Systems" });
    expect(html).toContain("<title>Rust Systems</title>");
    expect(html).toContain("<h1>Rust Systems</h1>");
  });

  it("uses semantic landmarks", () => {
    const { html } = build();
    for (const tag of ["<header", "<nav", "<main", "<section", "<article", "<footer"]) {
      expect(html).toContain(tag);
    }
  });

  it("offers a skip link to the main content", () => {
    const { html } = build();
    expect(html).toContain('class="skip-link" href="#main"');
    expect(html).toContain('<main id="main">');
  });

  it("inlines the stylesheet, with a dark mode and a reduced motion block", () => {
    const { html } = build();
    expect(html).toContain("<style>");
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain("prefers-reduced-motion:reduce");
  });

  it("reports the utf-8 byte length of the page", () => {
    const result = build();
    expect(result.byteLength).toBe(new TextEncoder().encode(result.html).length);
    expect(result.byteLength).toBeGreaterThan(0);
  });

  it("falls back to a localized title when none is given", () => {
    const { html, suggestedFilename } = build([], { title: "   " });
    expect(html).toContain(showcaseLabels("en").untitled);
    expect(suggestedFilename).toBe("untitled-collection.html");
  });
});

/* ------------------------------------------------------------------ *
 * Zero script, zero external resource
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - zero script and zero external resource", () => {
  it("contains no script tag", () => {
    const { html } = build();
    expect(html).not.toMatch(/<script/i);
  });

  it("contains no javascript scheme", () => {
    const { html } = build([{ ...BASE_REPO, description: "javascript:alert(1)" }]);
    expect(html).not.toContain("javascript:");
  });

  it("contains no inline event handler attribute", () => {
    const { html } = build();
    expect(html).not.toMatch(/<[^>]*\son[a-z]+\s*=/i);
  });

  it("contains no external link, image or frame", () => {
    const { html } = build();
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/<object\b/i);
  });

  it("contains no stylesheet import and no remote asset", () => {
    const { html } = build();
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/url\(\s*['"]?https?:/i);
  });

  it("loads no webfont and no remote script", () => {
    const { html } = build();
    expect(html).not.toMatch(/fonts\.googleapis|cdn\.|unpkg|jsdelivr/i);
  });

  it("opens every repository link in a new tab, safely", () => {
    const { html } = build();
    expect(html).toContain(
      'href="https://github.com/rust-lang/rust" target="_blank" rel="noopener noreferrer"',
    );
  });
});

/* ------------------------------------------------------------------ *
 * Red team: injection
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - red team injection", () => {
  it("escapes a script payload in the title", () => {
    const { html } = build([], { title: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("escapes a script payload in the description", () => {
    const { html } = build([{ ...BASE_REPO, description: "<script>alert('xss')</script>" }]);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("escapes an attribute breaking payload", () => {
    const { html } = build([{ ...BASE_REPO, description: '"><img src=x onerror=alert(1)>' }]);
    expect(html).not.toContain("<img");
    expect(html).not.toContain('"><img');
    expect(html).toContain("&quot;&gt;&lt;img");
  });

  it("escapes a style escape attempt", () => {
    const { html } = build([{ ...BASE_REPO, description: "</style><script>alert(1)</script>" }]);
    expect(html).not.toContain("</style><script");
    expect(html).toContain("&lt;/style&gt;");
  });

  it("escapes a payload in the subtitle", () => {
    const { html } = build([], { subtitle: "</main><script>alert(1)</script>" });
    expect(html).not.toContain("</main><script");
    expect(html).toContain("&lt;/main&gt;");
  });

  it("escapes a payload in the curator handle", () => {
    const { html } = build([], { curatorHandle: "<script>x</script>", includeCuratorHandle: true });
    expect(html).not.toContain("<script>");
  });

  it("escapes a payload in the language", () => {
    const { html } = build([{ ...BASE_REPO, language: "<b>Rust</b>" }]);
    expect(html).not.toContain("<b>Rust</b>");
    expect(html).toContain("&lt;b&gt;Rust&lt;/b&gt;");
  });

  it("escapes a payload in the license", () => {
    const { html } = build([{ ...BASE_REPO, licenseSpdx: "<i>MIT</i>" }]);
    expect(html).not.toContain("<i>MIT</i>");
    expect(html).toContain("&lt;i&gt;");
  });

  it("escapes a payload in the topics", () => {
    const { html } = build([{ ...BASE_REPO, topics: ["<svg onload=alert(1)>"] }]);
    expect(html).not.toContain("<svg");
    expect(html).toContain("&lt;svg");
  });

  it("escapes a payload in the recommendation", () => {
    const { html } = build([{ ...BASE_REPO, whySelected: "<script>alert(1)</script>" }]);
    expect(html).not.toContain("<script>");
  });

  it("escapes the ampersand first", () => {
    const { html } = build([{ ...BASE_REPO, description: "a & b" }]);
    expect(html).toContain("a &amp; b");
    expect(html).not.toContain("a & b");
  });

  it("escapes the double quote and the apostrophe", () => {
    const { html } = build([{ ...BASE_REPO, description: 'a "b" \'c\'' }]);
    expect(html).toContain("&quot;");
    expect(html).toContain("&#39;");
  });

  it("neutralises an event handler look-alike in free text", () => {
    const { html } = build([{ ...BASE_REPO, description: "onerror=alert(1)" }]);
    expect(html).not.toContain("onerror=");
    expect(html).toContain("onerror&#61;");
  });

  it("keeps an ordinary word ending in on intact", () => {
    const { html } = build([{ ...BASE_REPO, description: "only=one" }]);
    expect(html).toContain("only=one");
  });

  it("neutralises a script scheme in free text", () => {
    const { html } = build([{ ...BASE_REPO, description: "javascript:alert(1)" }]);
    expect(html).toContain("javascript&#58;");
    expect(html).not.toContain("javascript:");
  });

  it("escapes every text field of a repository", () => {
    const payload = "<script>alert(1)</script>";
    const { html } = build([
      {
        fullName: "owner/repo",
        description: payload,
        whySelected: payload,
        language: payload,
        licenseSpdx: payload,
        topics: [payload],
      },
    ]);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("</script>");
  });

  it("keeps the visible text recoverable after escaping", () => {
    const { html } = build([{ ...BASE_REPO, description: "Type & Rust <3" }]);
    expect(html).toContain("Type &amp; Rust &lt;3");
  });

  it("escapes text through the shared helper", () => {
    expect(escapeShowcaseText("<b>&\"'</b>")).toBe("&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;");
  });
});

/* ------------------------------------------------------------------ *
 * Privacy and credential redaction
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - privacy", () => {
  it("never writes the personal note", () => {
    const { html } = build([
      { ...BASE_REPO, personalNote: "my secret reasoning about this repository" },
    ]);
    expect(html).not.toContain("my secret reasoning");
    expect(html).not.toContain("personalNote");
  });

  it("never writes the personal note of a rejected repository", () => {
    const { html } = build([
      { fullName: "not-valid", personalNote: "leaky note that must not appear" },
    ]);
    expect(html).not.toContain("leaky note");
  });

  it("hides the curator handle by default", () => {
    const { html } = build([], { curatorHandle: "howhao", includeCuratorHandle: false });
    expect(html).not.toContain("howhao");
  });

  it("hides the curator handle when the flag is absent", () => {
    const { html } = build([], { curatorHandle: "howhao" });
    expect(html).not.toContain("howhao");
  });

  it("shows the curator handle when the caller opts in", () => {
    const { html } = build([], { curatorHandle: "howhao", includeCuratorHandle: true });
    expect(html).toContain("howhao");
    expect(html).toContain("Curated by");
  });

  it("masks a credential shaped curator handle", () => {
    const { html } = build([], { curatorHandle: FAKE_GHP, includeCuratorHandle: true });
    expect(html).not.toContain(FAKE_GHP);
    expect(html).toContain(SHOWCASE_REDACTED);
  });
});

describe("buildCollectionShowcaseHtml - credential redaction", () => {
  it("masks a personal access token", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_GHP }]);
    expect(html).not.toContain(FAKE_GHP);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks a fine grained token", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_GITHUB_PAT }]);
    expect(html).not.toContain(FAKE_GITHUB_PAT);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks a provider key", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_SK }]);
    expect(html).not.toContain(FAKE_SK);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks a google api key", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_AIZA }]);
    expect(html).not.toContain(FAKE_AIZA);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks an aws access key id", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_AKIA }]);
    expect(html).not.toContain(FAKE_AKIA);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks a bearer token", () => {
    const { html } = build([{ ...BASE_REPO, description: "token " + FAKE_BEARER }]);
    expect(html).not.toContain(FAKE_BEARER);
    expect(html).toContain(SHOWCASE_REDACTED);
  });

  it("masks a credential hidden in a topic", () => {
    const { html } = build([{ ...BASE_REPO, topics: ["token " + FAKE_GHP] }]);
    expect(html).not.toContain(FAKE_GHP);
  });

  it("masks a credential hidden in the title", () => {
    const { html } = build([], { title: "list " + FAKE_SK });
    expect(html).not.toContain(FAKE_SK);
  });

  it("redacts through the shared helper", () => {
    expect(redactShowcaseSecrets("a " + FAKE_GHP + " b")).toBe("a " + SHOWCASE_REDACTED + " b");
  });
});

/* ------------------------------------------------------------------ *
 * Name validation and de-duplication
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - repository names", () => {
  it("keeps a legal owner/repo pair", () => {
    expect(normalizeRepoFullName("owner/repo")).toBe("owner/repo");
  });

  it("rejects a name without a slash", () => {
    expect(normalizeRepoFullName("justarepo")).toBeNull();
  });

  it("rejects a name with extra segments", () => {
    expect(normalizeRepoFullName("a/b/c")).toBeNull();
  });

  it("rejects path traversal", () => {
    expect(normalizeRepoFullName("../etc/passwd")).toBeNull();
    expect(normalizeRepoFullName("owner/..")).toBeNull();
    expect(normalizeRepoFullName("owner/../evil")).toBeNull();
  });

  it("rejects a name holding a space or a backslash", () => {
    expect(normalizeRepoFullName("has space/repo")).toBeNull();
    expect(normalizeRepoFullName("owner\\repo")).toBeNull();
  });

  it("rejects a non string", () => {
    expect(normalizeRepoFullName(undefined)).toBeNull();
    expect(normalizeRepoFullName(42)).toBeNull();
  });

  it("ignores invalid repositories on the page", () => {
    const result = build([
      { fullName: "no-slash" },
      { fullName: "/leading" },
      { fullName: "trailing/" },
      { fullName: "two/parts/extra" },
      { fullName: "../etc/passwd" },
      { fullName: "owner/.git" },
      { fullName: "owner/repo" },
    ]);
    expect(result.repoCount).toBe(1);
    expect(result.html).toContain("owner/repo");
  });

  it("de-duplicates case-insensitively, first occurrence wins", () => {
    const result = build([
      { fullName: "Octocat/Hello-World", description: "first one" },
      { fullName: "octocat/hello-world", description: "second one" },
    ]);
    expect(result.repoCount).toBe(1);
    expect(result.html).toContain("first one");
    expect(result.html).not.toContain("second one");
  });

  it("links to the normalized github url", () => {
    const { html } = build([{ fullName: "Owner/Repo" }]);
    expect(html).toContain("https://github.com/Owner/Repo");
  });
});

/* ------------------------------------------------------------------ *
 * Grouping
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - grouping", () => {
  const repos: ShowcaseRepoInput[] = [
    { fullName: "a/one", language: "Rust" },
    { fullName: "b/two", language: "Rust" },
    { fullName: "c/three", language: "TypeScript" },
    { fullName: "d/four" },
  ];

  it("groups by language by default", () => {
    const result = build(repos);
    expect(result.groupCount).toBe(3);
    expect(result.html).toContain("Rust");
    expect(result.html).toContain("TypeScript");
  });

  it("puts repositories without a language into the other group", () => {
    const result = build(repos);
    expect(result.html).toContain("Other");
  });

  it("keeps every repository in one section in flat mode", () => {
    const result = build(repos, { groupBy: "flat" });
    expect(result.groupCount).toBe(1);
    expect(result.repoCount).toBe(4);
  });

  it("builds a table of contents with one entry per group", () => {
    const result = build(repos);
    expect(result.html).toContain('class="toc"');
    expect(result.html).toContain('href="#group-rust"');
    expect(result.html).toContain('href="#group-typescript"');
  });

  it("gives every group a unique anchor", () => {
    const result = build([
      { fullName: "a/one", language: "C++" },
      { fullName: "b/two", language: "C#" },
    ]);
    const anchors = result.html.match(/<section class="group" id="([^"]+)"/g) ?? [];
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("counts the repositories of every group", () => {
    const result = build(repos);
    expect(result.html).toContain('<span class="count">2</span>');
  });
});

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - limits", () => {
  const many = (count: number): ShowcaseRepoInput[] =>
    Array.from({ length: count }, (_, index) => ({
      fullName: "owner/repo-" + index,
      language: "Rust",
    }));

  it("truncates at maxRepos and reports it", () => {
    const result = build(many(10), { maxRepos: 4 });
    expect(result.repoCount).toBe(4);
    expect(result.truncated).toBe(true);
  });

  it("does not report truncation when everything fits", () => {
    const result = build(many(3), { maxRepos: 10 });
    expect(result.repoCount).toBe(3);
    expect(result.truncated).toBe(false);
  });

  it("clamps maxRepos to the hard ceiling", () => {
    const result = build(many(3), { maxRepos: 999999 });
    expect(result.repoCount).toBe(3);
    expect(result.truncated).toBe(false);
    expect(MAX_SHOWCASE_HTML_REPOS).toBe(500);
  });

  it("treats a negative maxRepos as zero", () => {
    const result = build(many(3), { maxRepos: -5 });
    expect(result.repoCount).toBe(0);
    expect(result.truncated).toBe(true);
  });

  it("renders an empty state for an empty collection", () => {
    const result = build([]);
    expect(result.repoCount).toBe(0);
    expect(result.groupCount).toBe(0);
    expect(result.truncated).toBe(false);
    expect(result.html).toContain(showcaseLabels("en").empty);
  });
});

/* ------------------------------------------------------------------ *
 * Locales
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - locales", () => {
  const locales = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

  it("renders the requested language attribute", () => {
    for (const locale of locales) {
      expect(build([], { locale }).html).toContain('<html lang="' + locale + '">');
    }
  });

  it("localizes the table of contents heading", () => {
    for (const locale of locales) {
      expect(build([BASE_REPO], { locale }).html).toContain(showcaseLabels(locale).contents);
    }
  });

  it("localizes the footer note", () => {
    const seen = new Set<string>();
    for (const locale of locales) {
      seen.add(showcaseLabels(locale).footerNote);
    }
    expect(seen.size).toBe(locales.length);
  });

  it("localizes the empty state", () => {
    for (const locale of locales) {
      expect(build([], { locale }).html).toContain(showcaseLabels(locale).empty);
    }
  });

  it("falls back to english for an unknown locale", () => {
    expect(resolveShowcaseLocale("fr-FR")).toBe("en");
    expect(build([], { locale: "fr-FR" }).locale).toBe("en");
    expect(build([], { locale: "" }).locale).toBe("en");
    expect(build([], { locale: undefined }).locale).toBe("en");
  });

  it("accepts a regional tag", () => {
    expect(resolveShowcaseLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(resolveShowcaseLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(resolveShowcaseLocale("en-GB")).toBe("en");
  });

  it("never leaks an internal development code name", () => {
    for (const locale of locales) {
      const { html } = build([], { locale });
      expect(html.toLowerCase()).not.toContain("asterism");
      expect(html).not.toContain("pack.v1");
    }
  });
});

/* ------------------------------------------------------------------ *
 * File name and slugs
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - file name", () => {
  it("suggests an ascii slug with the html extension", () => {
    const result = build([], { title: "2026 Rust Systems Reading List" });
    expect(result.suggestedFilename).toBe("2026-rust-systems-reading-list.html");
  });

  it("strips every path separator and traversal dot", () => {
    const result = build([], { title: "../../etc/passwd" });
    expect(result.suggestedFilename).not.toContain("/");
    expect(result.suggestedFilename).not.toContain("\\");
    expect(result.suggestedFilename).not.toContain("..");
    expect(result.suggestedFilename.endsWith(".html")).toBe(true);
  });

  it("falls back when the title holds no ascii word", () => {
    const result = build([], { title: "系統開發精選" });
    expect(result.suggestedFilename).toBe(SHOWCASE_FALLBACK_FILENAME);
  });

  it("keeps the file name short", () => {
    const result = build([], { title: "a".repeat(500) });
    expect(result.suggestedFilename.length).toBeLessThanOrEqual(65);
  });

  it("exposes the slug helper", () => {
    expect(toSafeShowcaseSlug("Hello, World!")).toBe("hello-world");
    expect(toSafeShowcaseSlug("")).toBe("");
    expect(toSafeShowcaseFilename("Hello World")).toBe("hello-world.html");
  });
});

/* ------------------------------------------------------------------ *
 * Robustness
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - robustness", () => {
  it("drops a star count that is not a number", () => {
    const { html } = build([{ ...BASE_REPO, stars: Number.NaN }]);
    expect(html).not.toContain("NaN");
  });

  it("drops a negative star count", () => {
    const { html } = build([{ ...BASE_REPO, stars: -10 }]);
    expect(html).not.toContain("-10");
  });

  it("keeps a zero star count", () => {
    const { html } = build([{ ...BASE_REPO, stars: 0 }]);
    expect(html).toContain("Stars");
  });

  it("ignores a description inherited from a prototype", () => {
    const polluted = Object.create({ description: "inherited secret" }) as ShowcaseRepoInput;
    polluted.fullName = "owner/repo";
    const { html } = build([polluted]);
    expect(html).not.toContain("inherited secret");
  });

  it("ignores a proto payload", () => {
    const payload = JSON.parse(
      '{"fullName":"owner/repo","__proto__":{"description":"proto secret"}}',
    );
    const { html } = build([payload as ShowcaseRepoInput]);
    expect(html).not.toContain("proto secret");
  });

  it("ignores a topic that is not a string", () => {
    const { html } = build([{ ...BASE_REPO, topics: ["ok", 42 as unknown as string] }]);
    expect(html).toContain("ok");
  });

  it("de-duplicates the topics of one repository", () => {
    const { html } = build([{ ...BASE_REPO, topics: ["systems", "Systems", "systems"] }]);
    expect(html.match(/>systems</g)?.length ?? 0).toBe(1);
  });

  it("marks an archived repository", () => {
    const { html } = build([{ ...BASE_REPO, archived: true }]);
    expect(html).toContain("Archived");
  });

  it("survives an empty input array", () => {
    const result = buildCollectionShowcaseHtml([], { title: "Nothing" });
    expect(result.repoCount).toBe(0);
    expect(result.html).toContain("<main");
  });

  it("survives a missing option object", () => {
    const result = buildCollectionShowcaseHtml([], {} as CollectionShowcaseHtmlOptions);
    expect(result.repoCount).toBe(0);
    expect(result.locale).toBe("en");
  });

  it("renders the same bytes for the same input", () => {
    const repos: ShowcaseRepoInput[] = [
      { fullName: "a/one", language: "Rust", stars: 12 },
      { fullName: "b/two", language: "Go" },
    ];
    const first = build(repos);
    const second = build(repos);
    expect(first.html).toBe(second.html);
    expect(first.suggestedFilename).toBe(second.suggestedFilename);
  });

  it("keeps the page free of a random identifier", () => {
    expect(build().html).toBe(build().html);
  });

  it("writes the generation date", () => {
    const { html } = build();
    expect(html).toContain("2026-12-01");
  });
});

/* ------------------------------------------------------------------ *
 * Performance
 * ------------------------------------------------------------------ */

describe("buildCollectionShowcaseHtml - performance", () => {
  it("renders 500 repositories in well under 200 ms", () => {
    const repos: ShowcaseRepoInput[] = Array.from(
      { length: MAX_SHOWCASE_HTML_REPOS },
      (_, index) => ({
        fullName: "owner/repository-number-" + index,
        description: "A description long enough to look like a real one, number " + index,
        language: ["Rust", "TypeScript", "Go", "Python"][index % 4] ?? "Rust",
        stars: index * 13,
        licenseSpdx: "MIT",
        topics: ["systems", "tooling", "reading"],
        whySelected: "Worth a look for a systems reader.",
      }),
    );
    const started = performance.now();
    const result = build(repos);
    const elapsed = performance.now() - started;
    expect(result.repoCount).toBe(MAX_SHOWCASE_HTML_REPOS);
    expect(result.truncated).toBe(false);
    expect(elapsed).toBeLessThan(200);
  });

  it("renders 500 repositories again within the same budget", () => {
    const repos: ShowcaseRepoInput[] = Array.from({ length: MAX_SHOWCASE_HTML_REPOS }, (_, index) => ({
      fullName: "owner/repo-" + index,
      description: "Description " + index,
    }));
    const started = performance.now();
    build(repos);
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(200);
  });
});
