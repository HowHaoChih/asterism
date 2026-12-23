
import { describe, expect, it } from "vitest";
import {
  buildNewsletterDigest,
  NEWSLETTER_REDACTION,
  type DigestEntryInput,
  type NewsletterDigestOptions,
} from "../src/newsletterDigest.ts";

/* Tokens are assembled at runtime so that no real-looking secret is committed. */
const ghToken = (): string => ["gh", "p_", "A".repeat(40)].join("");
const patToken = (): string => ["github", "_pat_", "b".repeat(40)].join("");
const skToken = (): string => ["s", "k-", "c1".repeat(12)].join("");
const aiToken = (): string => ["AI", "za", "d".repeat(35)].join("");
const awsToken = (): string => ["AK", "IA", "E".repeat(16)].join("");
const bearerToken = (): string => ["Bear", "er ", "f".repeat(24)].join("");

function entry(over: Partial<DigestEntryInput> = {}): DigestEntryInput {
  return {
    fullName: "vercel/next.js",
    description: "The React framework",
    language: "TypeScript",
    stars: 1200,
    curators: ["alice"],
    whyTrending: "Trending fast this week",
    highlights: ["Fast", "Simple"],
    topics: ["react", "framework"],
    ...over,
  };
}

const options = (over: Partial<NewsletterDigestOptions> = {}): NewsletterDigestOptions => ({
  issueTitle: "Weekly Open Source Picks",
  issueNumber: 12,
  dateRangeLabel: "2026-12-01 – 2026-12-07",
  ...over,
});

const build = (
  entries: readonly DigestEntryInput[],
  over: Partial<NewsletterDigestOptions> = {},
) => buildNewsletterDigest(entries, options(over));

describe("markdown output", () => {
  it("carries the issue title", () => {
    const { markdown } = build([entry()]);
    expect(markdown).toContain("# Weekly Open Source Picks");
  });

  it("carries the issue number", () => {
    const { markdown } = build([entry()]);
    expect(markdown).toContain("Issue 12");
  });

  it("carries the date range", () => {
    const { markdown } = build([entry()]);
    expect(markdown).toContain("2026-12-01 – 2026-12-07");
  });

  it("carries the intro note", () => {
    const { markdown } = build([entry()], { introNote: "A quiet week" });
    expect(markdown).toContain("A quiet week");
  });

  it("links to the repository", () => {
    const { markdown } = build([entry()]);
    expect(markdown).toContain("[vercel/next.js](https://github.com/vercel/next.js)");
  });

  it("shows the star count", () => {
    const { markdown } = build([entry({ stars: 12345 })]);
    expect(markdown).toContain("★ 12,345");
  });

  it("shows the curator endorsement", () => {
    const { markdown } = build([entry({ curators: ["alice", "bob"] })]);
    expect(markdown).toContain("@alice");
    expect(markdown).toContain("@bob");
  });

  it("shows the AI highlight", () => {
    const { markdown } = build([entry({ whyTrending: "Because it is fast" })]);
    expect(markdown).toContain("Because it is fast");
  });

  it("shows the language breakdown", () => {
    const { markdown } = build([entry({ language: "Rust" }), entry({ fullName: "a/b", language: "Rust" })]);
    expect(markdown).toContain("Language breakdown");
    expect(markdown).toContain("Rust: 2");
  });

  it("numbers the entries", () => {
    const { markdown } = build([entry(), entry({ fullName: "a/b" })]);
    expect(markdown).toContain("1. **[vercel/next.js]");
    expect(markdown).toContain("2. **[a/b]");
  });

  it("uses a custom https link when one is given", () => {
    const { markdown } = build([entry({ url: "https://example.com/post" })]);
    expect(markdown).toContain("https://example.com/post");
  });
});

describe("html output", () => {
  it("is a table layout with inline styles", () => {
    const { html } = build([entry()]);
    expect(html).toContain("<table");
    expect(html).toContain("style=");
  });

  it("carries the title, the link and the stars", () => {
    const { html } = build([entry({ stars: 42 })]);
    expect(html).toContain("Weekly Open Source Picks");
    expect(html).toContain('href="https://github.com/vercel/next.js"');
    expect(html).toContain("★ 42");
  });

  it("has no script, iframe or image", () => {
    const { html } = build([entry()]);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<img");
  });

  it("has no event handler attributes", () => {
    const { html } = build([entry()]);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it("has no external font or import", () => {
    const { html } = build([entry()]);
    expect(html).not.toContain("@import");
    expect(html).not.toContain("fonts.googleapis");
  });
});

describe("plain text output", () => {
  it("carries title, url, stars, curators and the highlight", () => {
    const { plainText } = build([entry({ stars: 7 })]);
    expect(plainText).toContain("Weekly Open Source Picks");
    expect(plainText).toContain("https://github.com/vercel/next.js");
    expect(plainText).toContain("★ 7");
    expect(plainText).toContain("@alice");
    expect(plainText).toContain("Trending fast this week");
  });

  it("has no markup", () => {
    const { plainText } = build([entry()]);
    expect(plainText).not.toContain("<");
    expect(plainText).not.toContain("**");
  });
});

describe("privacy", () => {
  const secretNote = "internal-tribe-note-9f3a";

  it("never exports the personal note to markdown", () => {
    const { markdown } = build([entry({ personalNote: secretNote })]);
    expect(markdown).not.toContain(secretNote);
  });

  it("never exports the personal note to html", () => {
    const { html } = build([entry({ personalNote: secretNote })]);
    expect(html).not.toContain(secretNote);
  });

  it("never exports the personal note to plain text", () => {
    const { plainText } = build([entry({ personalNote: secretNote })]);
    expect(plainText).not.toContain(secretNote);
  });

  it("does not sign the curator handle by default", () => {
    const result = build([entry()], { curatorHandle: "HowHaoChih" });
    expect(result.markdown).not.toContain("HowHaoChih");
    expect(result.html).not.toContain("HowHaoChih");
    expect(result.plainText).not.toContain("HowHaoChih");
  });

  it("signs the curator handle when asked to", () => {
    const result = build([entry()], { curatorHandle: "HowHaoChih", includeCuratorHandle: true });
    expect(result.markdown).toContain("@HowHaoChih");
    expect(result.html).toContain("@HowHaoChih");
    expect(result.plainText).toContain("@HowHaoChih");
  });

  it("refuses an invalid curator handle", () => {
    const result = build([entry()], { curatorHandle: "not a login!", includeCuratorHandle: true });
    expect(result.markdown).not.toContain("not a login");
  });

  it("masks a GitHub token in a description", () => {
    const { markdown } = build([entry({ description: `token ${ghToken()} inside` })]);
    expect(markdown).not.toContain(ghToken());
    expect(markdown).toContain(NEWSLETTER_REDACTION);
  });

  it("masks a fine-grained token", () => {
    const { markdown } = build([entry({ description: `token ${patToken()}` })]);
    expect(markdown).not.toContain(patToken());
    expect(markdown).toContain(NEWSLETTER_REDACTION);
  });

  it("masks a model key", () => {
    const { markdown } = build([entry({ description: `key ${skToken()}` })]);
    expect(markdown).not.toContain(skToken());
    expect(markdown).toContain(NEWSLETTER_REDACTION);
  });

  it("masks a Google key", () => {
    const { markdown } = build([entry({ description: `key ${aiToken()}` })]);
    expect(markdown).not.toContain(aiToken());
    expect(markdown).toContain(NEWSLETTER_REDACTION);
  });

  it("masks an AWS key", () => {
    const { markdown } = build([entry({ description: `key ${awsToken()}` })]);
    expect(markdown).not.toContain(awsToken());
    expect(markdown).toContain(NEWSLETTER_REDACTION);
  });

  it("masks a bearer token", () => {
    const { html } = build([entry({ description: `header ${bearerToken()}` })]);
    expect(html).not.toContain(bearerToken());
    expect(html).not.toContain("Bearer");
    expect(html).toContain(NEWSLETTER_REDACTION);
  });

  it("masks a secret in the issue title", () => {
    const { markdown } = build([entry()], { issueTitle: `Digest ${ghToken()}` });
    expect(markdown).not.toContain(ghToken());
  });

  it("masks a secret in a curator name", () => {
    const { markdown } = build([entry({ curators: [`user${skToken()}`] })]);
    expect(markdown).not.toContain(skToken());
  });
});

describe("xss defence", () => {
  it("neutralizes a script tag in the description", () => {
    const { markdown, html, plainText } = build([entry({ description: "<script>alert(1)</script>" })]);
    expect(markdown).not.toContain("<script");
    expect(html).not.toContain("<script");
    expect(plainText).not.toContain("<script");
  });

  it("neutralizes an image payload in the description", () => {
    const payload = '"><img src=x onerror=alert(1)>';
    const { markdown, html, plainText } = build([entry({ description: payload })]);
    for (const output of [markdown, html, plainText]) {
      expect(output).not.toContain("onerror=");
      expect(output).not.toContain("<img");
    }
  });

  it("escapes angle brackets in the html", () => {
    const { html } = build([entry({ description: "5 < 6 and 7 > 6" })]);
    expect(html).not.toContain("5 < 6");
    expect(html).toContain("&lt;");
  });

  it("rejects a javascript url", () => {
    const { html, markdown } = build([entry({ url: "javascript:alert(1)" })]);
    expect(html).not.toContain("javascript:");
    expect(markdown).not.toContain("javascript:");
    expect(html).toContain("https://github.com/vercel/next.js");
  });

  it("rejects a data url", () => {
    const { html } = build([entry({ url: "data:text/html;base64,PHNjcmlwdD4=" })]);
    expect(html).not.toContain("data:text/html");
    expect(html).toContain("https://github.com/vercel/next.js");
  });

  it("rejects a file url", () => {
    const { html } = build([entry({ url: "file:///etc/passwd" })]);
    expect(html).not.toContain("file:");
    expect(html).toContain("https://github.com/vercel/next.js");
  });

  it("rejects a url with credentials", () => {
    const { html } = build([entry({ url: "https://user:pass@example.com/x" })]);
    expect(html).not.toContain("user:pass");
  });

  it("neutralizes a script url written in a description", () => {
    const { html } = build([entry({ description: "javascript:alert(1)" })]);
    expect(html).not.toContain("javascript:");
  });
});

describe("bounds and edge cases", () => {
  it("publishes an empty issue for an empty week", () => {
    const result = build([]);
    expect(result.stats.entryCount).toBe(0);
    expect(result.markdown).toContain("# Weekly Open Source Picks");
    expect(result.html).toContain("No featured repositories this week.");
    expect(result.plainText).toContain("No featured repositories this week.");
  });

  it("removes duplicates regardless of case", () => {
    const result = build([entry({ fullName: "Owner/Repo" }), entry({ fullName: "owner/repo" })]);
    expect(result.stats.entryCount).toBe(1);
    expect(result.stats.droppedInvalidCount).toBe(1);
  });

  it("drops malformed repository names", () => {
    const result = build([
      entry({ fullName: "justaname" }),
      entry({ fullName: "owner/" }),
      entry({ fullName: "/repo" }),
      entry({ fullName: "owner/repo/extra" }),
      entry({ fullName: "own er/repo" }),
    ]);
    expect(result.stats.entryCount).toBe(0);
    expect(result.stats.droppedInvalidCount).toBe(5);
  });

  it("truncates to maxEntries", () => {
    const result = build(
      [entry({ fullName: "a/one" }), entry({ fullName: "b/two" }), entry({ fullName: "c/three" })],
      { maxEntries: 2 },
    );
    expect(result.stats.entryCount).toBe(2);
    expect(result.markdown).not.toContain("c/three");
  });

  it("defaults to 25 entries", () => {
    const many = Array.from({ length: 40 }, (_, i) => entry({ fullName: `o/r${i}` }));
    expect(build(many).stats.entryCount).toBe(25);
  });

  it("ignores a NaN star count", () => {
    const { markdown, stats } = build([entry({ stars: Number.NaN })]);
    expect(markdown).not.toContain("NaN");
    expect(markdown).not.toContain("★");
    expect(stats.entryCount).toBe(1);
  });

  it("ignores a negative star count", () => {
    const { markdown } = build([entry({ stars: -5 })]);
    expect(markdown).not.toContain("-5");
    expect(markdown).not.toContain("★");
  });

  it("ignores an infinite star count", () => {
    const { markdown } = build([entry({ stars: Number.POSITIVE_INFINITY })]);
    expect(markdown).not.toContain("Infinity");
  });

  it("truncates a very long description", () => {
    const { markdown } = build([entry({ description: "x".repeat(2000) })]);
    expect(markdown).toContain("…");
    expect(markdown.length).toBeLessThan(2000);
  });

  it("removes control characters", () => {
    const { markdown } = build([entry({ description: "hello\u0000\u0007 world" })]);
    expect(markdown).toContain("hello world");
    expect(markdown).not.toContain("\u0000");
  });

  it("counts languages, including the unknown ones", () => {
    const result = build([
      entry({ fullName: "a/b", language: "Go" }),
      entry({ fullName: "c/d", language: "Go" }),
      entry({ fullName: "e/f", language: null }),
    ]);
    expect(result.stats.languageCounts).toEqual({ Go: 2, Unknown: 1 });
  });

  it("counts distinct curators", () => {
    const result = build([
      entry({ fullName: "a/b", curators: ["alice", "bob"] }),
      entry({ fullName: "c/d", curators: ["bob", "carol"] }),
    ]);
    expect(result.stats.uniqueCuratorCount).toBe(3);
  });

  it("keeps at most three highlights and four topics", () => {
    const { markdown } = build([
      entry({
        highlights: ["h1", "h2", "h3", "h4", "h5"],
        topics: ["t1", "t2", "t3", "t4", "t5", "t6"],
      }),
    ]);
    expect(markdown).toContain("h3");
    expect(markdown).not.toContain("h4");
    expect(markdown).toContain("t4");
    expect(markdown).not.toContain("t5");
  });

  it("renders the same bytes for the same input", () => {
    const entries = [entry(), entry({ fullName: "a/b" })];
    expect(build(entries)).toEqual(build(entries));
  });

  it("does not depend on the entry order for the language rows", () => {
    const a = build([entry({ fullName: "a/b", language: "Go" }), entry({ fullName: "c/d", language: "Rust" })]);
    const b = build([entry({ fullName: "c/d", language: "Rust" }), entry({ fullName: "a/b", language: "Go" })]);
    expect(a.stats.languageCounts).toEqual(b.stats.languageCounts);
  });
});

describe("locales", () => {
  it("writes traditional Chinese headings", () => {
    const { markdown } = build([entry()], { locale: "zh-TW" });
    expect(markdown).toContain("本週焦點");
    expect(markdown).toContain("語言分佈");
    expect(markdown).toContain("第 12 期");
  });

  it("writes simplified Chinese headings", () => {
    const { markdown } = build([entry()], { locale: "zh-CN" });
    expect(markdown).toContain("本周焦点");
    expect(markdown).toContain("语言分布");
  });

  it("writes English headings", () => {
    const { markdown } = build([entry()], { locale: "en" });
    expect(markdown).toContain("This week's picks");
    expect(markdown).toContain("Language breakdown");
  });

  it("writes Japanese headings", () => {
    const { markdown } = build([entry()], { locale: "ja" });
    expect(markdown).toContain("今週の注目");
    expect(markdown).toContain("言語の分布");
  });

  it("writes Korean headings", () => {
    const { markdown } = build([entry()], { locale: "ko" });
    expect(markdown).toContain("이번 주 추천");
    expect(markdown).toContain("언어 분포");
  });

  it("falls back to English for an unknown locale", () => {
    const { markdown } = build([entry()], { locale: "fr-FR" });
    expect(markdown).toContain("This week's picks");
  });

  it("falls back to English for a missing locale", () => {
    const { markdown } = buildNewsletterDigest([entry()], { issueTitle: "T" });
    expect(markdown).toContain("This week's picks");
  });

  it("is deterministic per locale", () => {
    const first = build([entry()], { locale: "ja" });
    const second = build([entry()], { locale: "ja" });
    expect(first.markdown).toBe(second.markdown);
    expect(first.html).toBe(second.html);
    expect(first.plainText).toBe(second.plainText);
  });

  it("keeps every locale free of markup", () => {
    for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
      const { html } = build([entry()], { locale });
      expect(html).not.toContain("<script");
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    }
  });
});
