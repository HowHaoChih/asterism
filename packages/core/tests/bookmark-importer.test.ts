import { describe, expect, it } from "vitest";
import {
  MAX_BOOKMARK_HTML_BYTES,
  MAX_BOOKMARK_SUGGESTED_TAGS,
  MAX_IMPORTED_REPOS,
  extractGitHubRepoFromBookmarkUrl,
  parseBrowserBookmarksHtml,
  type BookmarkImportSuccess,
} from "../src/bookmarkImporter.ts";

const CHROME_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
  "<TITLE>Bookmarks</TITLE>",
  "<H1>Bookmarks</H1>",
  "<DL><p>",
  '    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000001" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>',
  "    <DL><p>",
  '        <DT><H3 ADD_DATE="1700000002">Dev</H3>',
  "        <DL><p>",
  '            <DT><H3 ADD_DATE="1700000003">Rust</H3>',
  "            <DL><p>",
  '                <DT><A HREF="https://github.com/vercel/next.js" ADD_DATE="1700000004">Next.js</A>',
  '                <DT><A HREF="https://github.com/BurntSushi/ripgrep" ADD_DATE="1700000005">Ripgrep</A>',
  "            </DL><p>",
  '        <DT><A HREF="https://github.com/sindresorhus/slugify" ADD_DATE="1700000006">Slugify</A>',
  "        </DL><p>",
  "    </DL><p>",
  '    <DT><H3 ADD_DATE="1700000007">Other bookmarks</H3>',
  "    <DL><p>",
  '        <DT><A HREF="https://example.com/not-github" ADD_DATE="1700000008">Example</A>',
  "    </DL><p>",
  "</DL><p>",
].join("\n");

const FIREFOX_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<TITLE>Bookmarks</TITLE>",
  "<DL><p>",
  '    <DT><H3 ADD_DATE="1600000000">Bookmarks Menu</H3>',
  "    <DL><p>",
  '        <DT><H3 ADD_DATE="1600000001">Mozilla Firefox</H3>',
  "        <DL><p>",
  '            <DT><A HREF="https://github.com/mozilla/pdf.js" ADD_DATE="1600000002">PDF.js</A>',
  "        </DL><p>",
  "    </DL><p>",
  '    <DT><H3 ADD_DATE="1600000003">Bookmarks Toolbar</H3>',
  "    <DL><p>",
  '        <DT><A HREF="https://github.com/vercel/next.js" ADD_DATE="1600000004">Next.js</A>',
  "    </DL><p>",
  "</DL><p>",
].join("\n");

/** Safari writes a flat file: every folder owns its own list. */
const SAFARI_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<TITLE>Bookmarks</TITLE>",
  "<DL><p>",
  "    <DT><H3>Favorites</H3>",
  "</DL><p>",
  "<DL><p>",
  "    <DT><H3>Design Systems</H3>",
  "</DL><p>",
  "<DL><p>",
  '    <DT><A HREF="https://github.com/primer/design" ADD_DATE="1700000000">Primer</A>',
  "</DL><p>",
].join("\n");

const ARC_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<TITLE>Bookmarks</TITLE>",
  "<DL><p>",
  '    <DT><H3 ADD_DATE="1700000000">Bookmarks Bar</H3>',
  "    <DL><p>",
  '        <DT><A HREF="https://github.com/withastro/astro" ADD_DATE="1700000001">Astro</A>',
  "    </DL><p>",
  "</DL><p>",
].join("\n");

/** Builds a nested folder tree, outermost folder first. */
function nestedFolders(folders: readonly string[], link: string): string {
  let html = link;
  for (let index = folders.length - 1; index >= 0; index -= 1) {
    html = "<DT><H3>" + folders[index] + "</H3><DL><p>" + html + "</DL><p>";
  }
  return "<DL><p>" + html + "</DL><p>";
}

/** Builds a file that holds a single link. */
function linkOnly(href: string): string {
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="' + href + '">Link</A></DL><p>';
}

function success(result: ReturnType<typeof parseBrowserBookmarksHtml>): BookmarkImportSuccess {
  if (!result.ok) throw new Error("expected a successful import, got " + result.code);
  return result;
}

describe("parseBrowserBookmarksHtml: Chrome export", () => {
  it("imports every GitHub repository of the export", () => {
    const result = success(parseBrowserBookmarksHtml(CHROME_HTML));
    expect(result.repos.map((repo) => repo.fullName)).toEqual([
      "vercel/next.js",
      "BurntSushi/ripgrep",
      "sindresorhus/slugify",
    ]);
  });

  it("splits the repository into owner and repo", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[0];
    expect(repo?.owner).toBe("vercel");
    expect(repo?.repo).toBe("next.js");
  });

  it("normalizes the repository URL", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[0];
    expect(repo?.normalizedUrl).toBe("https://github.com/vercel/next.js");
  });

  it("keeps the full folder path of a bookmark", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[0];
    expect(repo?.folderPath).toEqual(["Bookmarks bar", "Dev", "Rust"]);
  });

  it("reads the bookmark title", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[1];
    expect(repo?.bookmarkTitle).toBe("Ripgrep");
  });

  it("derives the tags from the folders below the shelf", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[0];
    expect(repo?.suggestedTags).toEqual(["dev", "rust"]);
  });

  it("names the collection after the first folder below the shelf", () => {
    const repo = success(parseBrowserBookmarksHtml(CHROME_HTML)).repos[0];
    expect(repo?.suggestedCollection).toBe("Dev");
  });

  it("converts ADD_DATE into an ISO timestamp", () => {
    const html = '<DL><p><DT><A HREF="https://github.com/a/b" ADD_DATE="1700000000">AB</A></DL><p>';
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.addedAt).toBe("2023-11-14T22:13:20.000Z");
  });

  it("groups the bookmarks per folder, most numerous first", () => {
    const result = success(parseBrowserBookmarksHtml(CHROME_HTML));
    expect(result.folderGroups).toEqual([
      { folder: "Rust", count: 2 },
      { folder: "Dev", count: 1 },
    ]);
  });

  it("reports the import statistics", () => {
    const stats = success(parseBrowserBookmarksHtml(CHROME_HTML)).stats;
    expect(stats.totalLinksScanned).toBe(4);
    expect(stats.githubReposFound).toBe(3);
    expect(stats.newCount).toBe(3);
    expect(stats.alreadyOwnedCount).toBe(0);
    expect(stats.duplicateLinksMerged).toBe(0);
    expect(stats.nonGitHubLinksSkipped).toBe(1);
    expect(stats.truncated).toBe(false);
  });

  it("exposes the size and repository budgets", () => {
    expect(MAX_BOOKMARK_HTML_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_IMPORTED_REPOS).toBe(2_000);
    expect(MAX_BOOKMARK_SUGGESTED_TAGS).toBe(6);
  });
});

describe("parseBrowserBookmarksHtml: folder semantics", () => {
  it("turns Dev / Rust / CLI into rust and cli tags", () => {
    const html = nestedFolders(
      ["Dev", "Rust", "CLI"],
      '<DT><A HREF="https://github.com/BurntSushi/ripgrep">Ripgrep</A>',
    );
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["rust", "cli"]);
  });

  it("names the collection after the middle folder of Dev / Rust / CLI", () => {
    const html = nestedFolders(
      ["Dev", "Rust", "CLI"],
      '<DT><A HREF="https://github.com/BurntSushi/ripgrep">Ripgrep</A>',
    );
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedCollection).toBe("Rust");
  });

  it("drops the English shelf folder from the tags", () => {
    const html = nestedFolders(["Bookmarks bar", "Rust"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["rust"]);
  });

  it("drops the Chinese shelf folder 書籤列 from the tags", () => {
    const html = nestedFolders(["書籤列", "Rust"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["rust"]);
  });

  it("drops the Simplified Chinese shelf folder 收藏夹栏 from the tags", () => {
    const html = nestedFolders(["收藏夹栏", "Rust"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["rust"]);
  });

  it("drops a system folder even when it is the only level", () => {
    const html = nestedFolders(["收藏夹栏"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual([]);
    expect(repo?.suggestedCollection).toBeUndefined();
  });

  it("drops the Other bookmarks folder even when it is the only level", () => {
    const html = nestedFolders(["Other bookmarks"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual([]);
  });

  it("keeps Chinese folder names as tags", () => {
    const html = nestedFolders(["書籤列", "AI 工具", "代理"], '<DT><A HREF="https://github.com/ollama/ollama">O</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["ai-工具", "代理"]);
  });

  it("keeps Japanese folder names as tags", () => {
    const html = nestedFolders(["ブックマークバー", "設計"], '<DT><A HREF="https://github.com/primer/design">P</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["設計"]);
  });

  it("slugifies a multi word folder name", () => {
    const html = nestedFolders(["Bookmarks bar", "Design Systems"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["design-systems"]);
  });

  it("caps the suggested tags at six", () => {
    const html = nestedFolders(
      ["A1", "B2", "C3", "D4", "E5", "F6", "G7", "H8"],
      '<DT><A HREF="https://github.com/a/b">AB</A>',
    );
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toHaveLength(6);
    expect(repo?.suggestedTags).toEqual(["b2", "c3", "d4", "e5", "f6", "g7"]);
  });

  it("deduplicates repeated folder names", () => {
    const html = nestedFolders(["Rust", "Rust", "CLI"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.suggestedTags).toEqual(["rust", "cli"]);
  });
});

describe("parseBrowserBookmarksHtml: other browsers", () => {
  it("reads a Firefox export", () => {
    const result = success(parseBrowserBookmarksHtml(FIREFOX_HTML));
    expect(result.repos.map((repo) => repo.fullName)).toEqual(["mozilla/pdf.js", "vercel/next.js"]);
  });

  it("derives tags from a Firefox user folder", () => {
    const repo = success(parseBrowserBookmarksHtml(FIREFOX_HTML)).repos[0];
    expect(repo?.suggestedTags).toEqual(["mozilla-firefox"]);
    expect(repo?.suggestedCollection).toBe("Mozilla Firefox");
  });

  it("ignores the Firefox toolbar shelf", () => {
    const repo = success(parseBrowserBookmarksHtml(FIREFOX_HTML)).repos[1];
    expect(repo?.suggestedTags).toEqual([]);
    expect(repo?.suggestedCollection).toBeUndefined();
  });

  it("reads a flat Safari export", () => {
    const result = success(parseBrowserBookmarksHtml(SAFARI_HTML));
    expect(result.repos.map((repo) => repo.fullName)).toEqual(["primer/design"]);
  });

  it("keeps the Safari folder path of a flat export", () => {
    const repo = success(parseBrowserBookmarksHtml(SAFARI_HTML)).repos[0];
    expect(repo?.folderPath).toEqual(["Design Systems"]);
    expect(repo?.suggestedTags).toEqual(["design-systems"]);
  });

  it("reads an Arc export", () => {
    const result = success(parseBrowserBookmarksHtml(ARC_HTML));
    expect(result.repos.map((repo) => repo.fullName)).toEqual(["withastro/astro"]);
  });
});

describe("parseBrowserBookmarksHtml: duplicate merging", () => {
  const DUPLICATE_HTML = [
    "<DL><p>",
    "    <DT><H3>Dev</H3>",
    "    <DL><p>",
    '        <DT><A HREF="https://github.com/vercel/next.js">Next.js</A>',
    "    </DL><p>",
    "    <DT><H3>Web</H3>",
    "    <DL><p>",
    '        <DT><A HREF="https://github.com/Vercel/Next.js">Next.js again</A>',
    "    </DL><p>",
    "</DL><p>",
  ].join("\n");

  it("merges one repository found in two folders", () => {
    const result = success(parseBrowserBookmarksHtml(DUPLICATE_HTML));
    expect(result.repos).toHaveLength(1);
  });

  it("unions the tags of a merged repository", () => {
    const repo = success(parseBrowserBookmarksHtml(DUPLICATE_HTML)).repos[0];
    expect(repo?.suggestedTags).toEqual(["dev", "web"]);
  });

  it("counts the merged duplicates", () => {
    const stats = success(parseBrowserBookmarksHtml(DUPLICATE_HTML)).stats;
    expect(stats.duplicateLinksMerged).toBe(1);
    expect(stats.githubReposFound).toBe(1);
  });

  it("merges case insensitively and keeps the first spelling", () => {
    const repo = success(parseBrowserBookmarksHtml(DUPLICATE_HTML)).repos[0];
    expect(repo?.fullName).toBe("vercel/next.js");
  });

  it("keeps the first title and folder path of a merged repository", () => {
    const repo = success(parseBrowserBookmarksHtml(DUPLICATE_HTML)).repos[0];
    expect(repo?.bookmarkTitle).toBe("Next.js");
    expect(repo?.folderPath).toEqual(["Dev"]);
  });

  it("caps the merged tags at six", () => {
    const first = nestedFolders(
      ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8"],
      '<DT><A HREF="https://github.com/a/b">AB</A>',
    );
    const second = nestedFolders(
      ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"],
      '<DT><A HREF="https://github.com/A/B">AB</A>',
    );
    const repo = success(parseBrowserBookmarksHtml(first + second)).repos[0];
    expect(repo?.suggestedTags).toHaveLength(6);
    expect(repo?.suggestedTags).toEqual(["a2", "a3", "a4", "a5", "a6", "a7"]);
  });
});

describe("parseBrowserBookmarksHtml: ADD_DATE", () => {
  it("converts a Unix timestamp into an ISO string", () => {
    const repo = success(parseBrowserBookmarksHtml(linkOnly("https://github.com/a/b"))).repos[0];
    expect(repo?.addedAt).toBeUndefined();
    const dated = success(
      parseBrowserBookmarksHtml(
        '<DL><p><DT><A HREF="https://github.com/a/b" ADD_DATE="1700000000">AB</A></DL><p>',
      ),
    ).repos[0];
    expect(dated?.addedAt).toBe("2023-11-14T22:13:20.000Z");
  });

  it("omits the timestamp when ADD_DATE is malformed", () => {
    const repo = success(
      parseBrowserBookmarksHtml(
        '<DL><p><DT><A HREF="https://github.com/a/b" ADD_DATE="not-a-date">AB</A></DL><p>',
      ),
    ).repos[0];
    expect(repo?.addedAt).toBeUndefined();
  });

  it("omits the timestamp when ADD_DATE is zero", () => {
    const repo = success(
      parseBrowserBookmarksHtml(
        '<DL><p><DT><A HREF="https://github.com/a/b" ADD_DATE="0">AB</A></DL><p>',
      ),
    ).repos[0];
    expect(repo?.addedAt).toBeUndefined();
  });

  it("omits the timestamp when ADD_DATE is negative", () => {
    const repo = success(
      parseBrowserBookmarksHtml(
        '<DL><p><DT><A HREF="https://github.com/a/b" ADD_DATE="-5">AB</A></DL><p>',
      ),
    ).repos[0];
    expect(repo?.addedAt).toBeUndefined();
  });
});

describe("parseBrowserBookmarksHtml: statistics", () => {
  it("counts repositories the library does not own yet", () => {
    const stats = success(parseBrowserBookmarksHtml(CHROME_HTML)).stats;
    expect(stats.newCount).toBe(3);
    expect(stats.alreadyOwnedCount).toBe(0);
  });

  it("counts repositories the library already owns", () => {
    const stats = success(
      parseBrowserBookmarksHtml(CHROME_HTML, { existingFullNames: ["vercel/next.js"] }),
    ).stats;
    expect(stats.newCount).toBe(2);
    expect(stats.alreadyOwnedCount).toBe(1);
  });

  it("matches existing repositories case insensitively", () => {
    const stats = success(
      parseBrowserBookmarksHtml(CHROME_HTML, { existingFullNames: ["VERCEL/NEXT.JS"] }),
    ).stats;
    expect(stats.alreadyOwnedCount).toBe(1);
  });

  it("accepts existing repositories as a Set", () => {
    const stats = success(
      parseBrowserBookmarksHtml(CHROME_HTML, { existingFullNames: new Set(["sindresorhus/slugify"]) }),
    ).stats;
    expect(stats.alreadyOwnedCount).toBe(1);
    expect(stats.newCount).toBe(2);
  });

  it("accepts existing repositories given as URLs", () => {
    const stats = success(
      parseBrowserBookmarksHtml(CHROME_HTML, {
        existingFullNames: ["https://github.com/BurntSushi/ripgrep"],
      }),
    ).stats;
    expect(stats.alreadyOwnedCount).toBe(1);
  });

  it("skips links that are not GitHub repositories", () => {
    const result = success(
      parseBrowserBookmarksHtml(
        [
          "<DL><p>",
          '    <DT><A HREF="https://example.com/a/b">Example</A>',
          '    <DT><A HREF="https://gitlab.com/a/b">GitLab</A>',
          '    <DT><A HREF="https://github.com/a/b">GitHub</A>',
          "</DL><p>",
        ].join("\n"),
      ),
    );
    expect(result.repos.map((repo) => repo.fullName)).toEqual(["a/b"]);
    expect(result.stats.nonGitHubLinksSkipped).toBe(2);
    expect(result.stats.totalLinksScanned).toBe(3);
  });
});

describe("parseBrowserBookmarksHtml: URL whitelist", () => {
  it.each([
    ["a javascript: link", "javascript:alert(1)"],
    ["a data: link", "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=="],
    ["a file: link", "file:///C:/Users/test/bookmark.html"],
    ["a look-alike host", "https://evilgithub.com/a/b"],
    ["a look-alike suffix host", "https://github.com.evil.com/a/b"],
    ["a gist host", "https://gist.github.com/a/b"],
    ["an api host", "https://api.github.com/a/b"],
    ["the reserved settings path", "https://github.com/settings"],
    ["the reserved topics path", "https://github.com/topics/rust"],
    ["the reserved trending path", "https://github.com/trending"],
    ["the reserved orgs path", "https://github.com/orgs/vercel"],
    ["the reserved sponsors path", "https://github.com/sponsors/vercel"],
    ["the reserved marketplace path", "https://github.com/marketplace"],
    ["a path traversal", "https://github.com/owner/../evil"],
    ["an encoded path traversal", "https://github.com/%2e%2e/evil"],
    ["a URL with raw whitespace", "https://github.com/a b"],
    ["a URL without a scheme", "github.com/a/b"],
    ["a single path segment", "https://github.com/vercel"],
  ])("rejects %s", (_label, href) => {
    const result = parseBrowserBookmarksHtml(linkOnly(href));
    expect(result.ok).toBe(false);
  });

  it.each([
    ["http", "http://github.com/a/b", "a/b"],
    ["www", "https://www.github.com/a/b", "a/b"],
    ["a .git suffix", "https://github.com/a/b.git", "a/b"],
    ["a sub path", "https://github.com/a/b/issues/12", "a/b"],
    ["a query string", "https://github.com/a/b?tab=readme", "a/b"],
    ["a fragment", "https://github.com/a/b#readme", "a/b"],
    ["a trailing slash", "https://github.com/a/b/", "a/b"],
    ["an upper case host", "https://GITHUB.COM/a/b", "a/b"],
    ["a port", "https://github.com:443/a/b", "a/b"],
  ])("accepts %s", (_label, href, expected) => {
    const result = success(parseBrowserBookmarksHtml(linkOnly(href)));
    expect(result.repos[0]?.fullName).toBe(expected);
  });

  it("ignores markup inside a script element", () => {
    const html = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<DL><p>",
      "<SCRIPT>var x = '<A HREF=\"https://github.com/evil/repo\">evil</A>';</SCRIPT>",
      '    <DT><A HREF="https://github.com/good/repo">Good</A>',
      "</DL><p>",
    ].join("\n");
    const result = success(parseBrowserBookmarksHtml(html));
    expect(result.repos.map((repo) => repo.fullName)).toEqual(["good/repo"]);
  });

  it("never executes or evaluates the payload", () => {
    const html = '<DL><p><DT><A HREF="https://github.com/a/b" ONCLICK="alert(1)">AB</A></DL><p>';
    const result = success(parseBrowserBookmarksHtml(html));
    expect(result.repos[0]?.fullName).toBe("a/b");
  });

  it("reads single quoted attributes", () => {
    const html = "<DL><p><DT><A HREF='https://github.com/a/b'>AB</A></DL><p>";
    expect(success(parseBrowserBookmarksHtml(html)).repos[0]?.fullName).toBe("a/b");
  });

  it("reads lower case attributes", () => {
    const html = '<DL><p><DT><a href="https://github.com/a/b" add_date="1700000000">AB</a></DL><p>';
    const repo = success(parseBrowserBookmarksHtml(html)).repos[0];
    expect(repo?.fullName).toBe("a/b");
    expect(repo?.addedAt).toBe("2023-11-14T22:13:20.000Z");
  });

  it("decodes entities in the title", () => {
    const html = '<DL><p><DT><A HREF="https://github.com/a/b">Tom &amp; Jerry</A></DL><p>';
    expect(success(parseBrowserBookmarksHtml(html)).repos[0]?.bookmarkTitle).toBe("Tom & Jerry");
  });

  it("decodes entities in a folder name", () => {
    const html = nestedFolders(["Bookmarks bar", "R&amp;D"], '<DT><A HREF="https://github.com/a/b">AB</A>');
    expect(success(parseBrowserBookmarksHtml(html)).repos[0]?.suggestedTags).toEqual(["r-d"]);
  });

  it("strips control characters from a title", () => {
    const html = '<DL><p><DT><A HREF="https://github.com/a/b">a\u0000b</A></DL><p>';
    expect(success(parseBrowserBookmarksHtml(html)).repos[0]?.bookmarkTitle).toBe("ab");
  });
});

describe("extractGitHubRepoFromBookmarkUrl", () => {
  it("resolves a repository reference", () => {
    const reference = extractGitHubRepoFromBookmarkUrl("https://github.com/vercel/next.js");
    expect(reference?.fullName).toBe("vercel/next.js");
    expect(reference?.normalizedUrl).toBe("https://github.com/vercel/next.js");
  });

  it("returns null for a link that is not a repository", () => {
    expect(extractGitHubRepoFromBookmarkUrl("https://example.com/a/b")).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(extractGitHubRepoFromBookmarkUrl("")).toBeNull();
  });
});

describe("parseBrowserBookmarksHtml: failures and limits", () => {
  it("reports too_large above the byte budget", () => {
    const oversized = "<!DOCTYPE NETSCAPE-Bookmark-file-1>" + "x".repeat(MAX_BOOKMARK_HTML_BYTES + 1);
    const result = parseBrowserBookmarksHtml(oversized);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("too_large");
      expect(result.message.length).toBeGreaterThan(0);
    }
  });

  it("reports empty_input for an empty string", () => {
    const result = parseBrowserBookmarksHtml("");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("empty_input");
  });

  it("reports empty_input for whitespace only", () => {
    const result = parseBrowserBookmarksHtml("   \n\t  ");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("empty_input");
  });

  it("reports no_github_repos when the file holds no repository", () => {
    const result = parseBrowserBookmarksHtml(linkOnly("https://example.com/a/b"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("no_github_repos");
  });

  it("truncates the import at the repository budget", () => {
    const html = [
      "<DL><p>",
      '    <DT><A HREF="https://github.com/a/one">One</A>',
      '    <DT><A HREF="https://github.com/a/two">Two</A>',
      '    <DT><A HREF="https://github.com/a/three">Three</A>',
      "</DL><p>",
    ].join("\n");
    const result = success(parseBrowserBookmarksHtml(html, { maxRepos: 2 }));
    expect(result.repos).toHaveLength(2);
    expect(result.stats.truncated).toBe(true);
  });

  it("keeps the statistics consistent with the imported repositories", () => {
    const stats = success(parseBrowserBookmarksHtml(CHROME_HTML)).stats;
    expect(stats.newCount + stats.alreadyOwnedCount).toBe(stats.githubReposFound);
    expect(stats.totalLinksScanned).toBe(
      stats.githubReposFound + stats.duplicateLinksMerged + stats.nonGitHubLinksSkipped,
    );
  });

  it.each([
    ["an unclosed list", "<DL><p><DT><A HREF=\"https://github.com/a/b\">AB</A>"],
    ["an unclosed anchor", '<DL><p><DT><A HREF="https://github.com/a/b">'],
    ["unbalanced lists", "</DL></DL><DL><p><DT><A HREF=\"https://github.com/a/b\">AB</A>"],
    ["an unclosed folder", "<DL><p><DT><H3>Folder"],
    ["plain text", "this is not a bookmark file at all"],
    ["an empty document", "<!DOCTYPE NETSCAPE-Bookmark-file-1>"],
    ["a broken attribute", '<DL><p><DT><A HREF=>AB</A></DL><p>'],
  ])("never throws on %s", (_label, html) => {
    expect(() => parseBrowserBookmarksHtml(html)).not.toThrow();
  });

  it("reads a large bookmark file in linear time", () => {
    const padding = "x".repeat(140);
    const links = Array.from(
      { length: 1_000 },
      (_, index) =>
        '<DT><A HREF="https://github.com/owner' + index + '/repo' + index + '" ADD_DATE="1700000000">' +
        padding +
        "</A>",
    );
    const html = "<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>" + links.join("") + "</DL><p>";
    expect(html.length).toBeGreaterThan(200_000);

    // Fastest of five runs: the cost of the work, not of a busy machine.
    let best = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run++) {
      const started = performance.now();
      const result = success(parseBrowserBookmarksHtml(html));
      best = Math.min(best, performance.now() - started);
      expect(result.repos).toHaveLength(1_000);
    }
    expect(best).toBeLessThan(100);
  });
});
