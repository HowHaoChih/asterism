import { describe, expect, it } from "vitest";
import {
  DEFAULT_STAR_IMPORT_MAX_BYTES,
  DEFAULT_STAR_IMPORT_MAX_ENTRIES,
  STAR_IMPORT_ERROR_CODES,
  buildStarImportPreview,
  detectStarImportFormat,
  extractGithubRepoFromUrl,
  parseDelimitedText,
  parseStarImport,
} from "../src/starImporter.ts";

const ASTRAL_JSON = JSON.stringify([
  { full_name: "vercel/next.js", tags: ["react", "framework"], notes: "The web framework", collection: "Web" },
  { repo: "sindresorhus/slugify", url: "https://github.com/sindresorhus/slugify", tags: "node, utility" },
  { url: "https://github.com/chalk/chalk", description: "Terminal colors" },
]);

const AWESOME_MARKDOWN = [
  "# Awesome List",
  "",
  "## Web Frameworks",
  "- [Next.js](https://github.com/vercel/next.js) - The React framework #react #ssr",
  "- [Astro](https://github.com/withastro/astro)",
  "",
  "### Terminal Tools",
  "- [Ripgrep](https://github.com/BurntSushi/ripgrep) - Fast search #cli #rust",
].join("\n");

const BOOKMARKS_HTML = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<DL><p>",
  "    <DT><H3 ADD_DATE=\"1\">Starred</H3>",
  "    <DL><p>",
  "        <DT><A HREF=\"https://github.com/vercel/next.js\">Next.js</A>",
  "        <DD>My go-to framework",
  "        <DT><A HREF=\"https://github.com/sindresorhus/slugify\">Slugify</A>",
  "    </DL><p>",
  "    <DT><H3>Nested</H3>",
  "    <DL><p>",
  "        <DT><A HREF=\"https://github.com/chalk/chalk\">Chalk</A>",
  "    </DL><p>",
  "</DL><p>",
].join("\n");

const OPML = [
  "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
  "<opml version=\"2.0\">",
  "  <head><title>Feeds</title></head>",
  "  <body>",
  "    <outline text=\"Frontend\">",
  "      <outline type=\"rss\" text=\"Next.js\" xmlUrl=\"https://github.com/vercel/next.js/commits/master.atom\"/>",
  "      <outline type=\"rss\" text=\"Vite\" htmlUrl=\"https://github.com/vitejs/vite\"/>",
  "    </outline>",
  "    <outline text=\"Curated\">",
  "      <outline text=\"Awesome\" htmlUrl=\"https://github.com/sindresorhus/awesome\"/>",
  "    </outline>",
  "  </body>",
  "</opml>",
].join("\n");

const CSV = [
  "full_name,tags,collection,note",
  "vercel/next.js,react;framework,Web,The web framework",
  "https://github.com/sindresorhus/slugify,utility,Web,",
].join("\n");

describe("extractGithubRepoFromUrl", () => {
  it("extracts owner/repo from a plain GitHub URL", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js")).toBe("vercel/next.js");
  });

  it("accepts a bare owner/repo pair", () => {
    expect(extractGithubRepoFromUrl("vercel/next.js")).toBe("vercel/next.js");
  });

  it("strips a .git suffix", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js.git")).toBe("vercel/next.js");
  });

  it("strips a query string", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js?tab=readme")).toBe("vercel/next.js");
  });

  it("strips a hash fragment", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js#readme")).toBe("vercel/next.js");
  });

  it("drops extra sub paths such as /issues/1", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js/issues/1")).toBe("vercel/next.js");
  });

  it("drops /releases sub paths", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js/releases")).toBe("vercel/next.js");
  });

  it("drops /tree/main sub paths", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel/next.js/tree/main")).toBe("vercel/next.js");
  });

  it("rejects the reserved settings path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/settings")).toBeNull();
  });

  it("rejects the reserved topics path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/topics/rust")).toBeNull();
  });

  it("rejects the reserved explore path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/explore")).toBeNull();
  });

  it("rejects the reserved features path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/features")).toBeNull();
  });

  it("rejects the reserved marketplace path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/marketplace")).toBeNull();
  });

  it("rejects the reserved sponsors path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/sponsors/vercel")).toBeNull();
  });

  it("rejects the reserved orgs path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/orgs/vercel")).toBeNull();
  });

  it("rejects the reserved login path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/login")).toBeNull();
  });

  it("rejects the reserved notifications path", () => {
    expect(extractGithubRepoFromUrl("https://github.com/notifications")).toBeNull();
  });

  it("rejects URLs on other hosts", () => {
    expect(extractGithubRepoFromUrl("https://gitlab.com/vercel/next.js")).toBeNull();
  });

  it("rejects gist URLs", () => {
    expect(extractGithubRepoFromUrl("https://gist.github.com/vercel/abc123")).toBeNull();
  });

  it("rejects an empty string", () => {
    expect(extractGithubRepoFromUrl("")).toBeNull();
  });

  it("rejects a single path segment", () => {
    expect(extractGithubRepoFromUrl("https://github.com/vercel")).toBeNull();
  });

  it("rejects a malformed owner", () => {
    expect(extractGithubRepoFromUrl("https://github.com/-bad/repo")).toBeNull();
  });

  it("rejects a malformed repo name", () => {
    expect(extractGithubRepoFromUrl("https://github.com/owner/re po")).toBeNull();
  });
});

describe("detectStarImportFormat", () => {
  it("detects Astral JSON arrays", () => {
    expect(detectStarImportFormat(ASTRAL_JSON)).toBe("astral_json");
  });

  it("detects Astral JSON objects with a stars key", () => {
    expect(detectStarImportFormat(JSON.stringify({ stars: [{ full_name: "a/b" }] }))).toBe("astral_json");
  });

  it("detects Astral JSON objects with a repos key", () => {
    expect(detectStarImportFormat(JSON.stringify({ repos: [{ url: "https://github.com/a/b" }] }))).toBe("astral_json");
  });

  it("detects awesome list Markdown", () => {
    expect(detectStarImportFormat(AWESOME_MARKDOWN)).toBe("awesome_markdown");
  });

  it("detects Netscape bookmark HTML", () => {
    expect(detectStarImportFormat(BOOKMARKS_HTML)).toBe("bookmarks_html");
  });

  it("detects CSV", () => {
    expect(detectStarImportFormat(CSV)).toBe("csv");
  });

  it("detects TSV through the shared CSV reader", () => {
    expect(detectStarImportFormat("full_name\ttags\nvercel/next.js\treact")).toBe("csv");
  });

  it("detects OPML", () => {
    expect(detectStarImportFormat(OPML)).toBe("opml");
  });

  it("returns unknown for unrelated text", () => {
    expect(detectStarImportFormat("hello there")).toBe("unknown");
  });

  it("returns unknown for an empty payload", () => {
    expect(detectStarImportFormat("   ")).toBe("unknown");
  });

  it("returns unknown for malformed JSON", () => {
    expect(detectStarImportFormat("{ not json")).toBe("unknown");
  });
});

describe("parseStarImport: Astral JSON", () => {
  it("reads every entry of an array payload", () => {
    const result = parseStarImport(ASTRAL_JSON);
    expect(result.format).toBe("astral_json");
    expect(result.entries).toHaveLength(3);
  });

  it("maps full_name, tags, notes and collection", () => {
    const entry = parseStarImport(ASTRAL_JSON).entries[0];
    expect(entry?.fullName).toBe("vercel/next.js");
    expect(entry?.tags).toEqual(["react", "framework"]);
    expect(entry?.collections).toEqual(["Web"]);
    expect(entry?.note).toBe("The web framework");
  });

  it("resolves a repo from the repo field", () => {
    const entry = parseStarImport(ASTRAL_JSON).entries[1];
    expect(entry?.fullName).toBe("sindresorhus/slugify");
  });

  it("resolves a repo from the url field", () => {
    const entry = parseStarImport(ASTRAL_JSON).entries[2];
    expect(entry?.fullName).toBe("chalk/chalk");
  });

  it("uses description as the note when notes are absent", () => {
    const entry = parseStarImport(ASTRAL_JSON).entries[2];
    expect(entry?.note).toBe("Terminal colors");
  });

  it("accepts an object payload with a stars key", () => {
    const result = parseStarImport(JSON.stringify({ stars: [{ full_name: "a/b", tags: ["x"] }] }));
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.tags).toEqual(["x"]);
  });

  it("reports invalid JSON with an error code", () => {
    const result = parseStarImport("{ not json", { format: "astral_json" });
    expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.invalidJson);
    expect(result.entries).toHaveLength(0);
  });

  it("skips records that carry no resolvable repository", () => {
    const result = parseStarImport(JSON.stringify([{ full_name: "not-a-repo" }]));
    expect(result.entries).toHaveLength(0);
    expect(result.skippedCount).toBe(1);
  });
});

describe("parseStarImport: awesome list Markdown", () => {
  it("uses level-2 headings as collection names", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.format).toBe("awesome_markdown");
    expect(result.entries[0]?.collections).toEqual(["Web Frameworks"]);
  });

  it("uses level-3 headings as collection names", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.entries[2]?.collections).toEqual(["Terminal Tools"]);
  });

  it("extracts inline hash tags", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.entries[0]?.tags).toEqual(["react", "ssr"]);
  });

  it("uses the trailing description as the note", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.entries[0]?.note).toBe("The React framework");
  });

  it("falls back to the link title when there is no description", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.entries[1]?.note).toBe("Astro");
  });

  it("collects every collection name", () => {
    const result = parseStarImport(AWESOME_MARKDOWN);
    expect(result.collections).toEqual(["Web Frameworks", "Terminal Tools"]);
  });
});

describe("parseStarImport: browser bookmarks", () => {
  it("reads the folder name as a collection", () => {
    const result = parseStarImport(BOOKMARKS_HTML);
    expect(result.format).toBe("bookmarks_html");
    expect(result.entries[0]?.collections).toEqual(["Starred"]);
  });

  it("reads the bookmark title link", () => {
    const result = parseStarImport(BOOKMARKS_HTML);
    expect(result.entries[0]?.fullName).toBe("vercel/next.js");
  });

  it("uses the DD description as the note", () => {
    const result = parseStarImport(BOOKMARKS_HTML);
    expect(result.entries[0]?.note).toBe("My go-to framework");
  });

  it("handles nested bookmark folders", () => {
    const result = parseStarImport(BOOKMARKS_HTML);
    expect(result.entries[2]?.fullName).toBe("chalk/chalk");
    expect(result.entries[2]?.collections).toEqual(["Nested"]);
  });

  it("counts every imported bookmark", () => {
    const result = parseStarImport(BOOKMARKS_HTML);
    expect(result.entries).toHaveLength(3);
  });
});

describe("parseStarImport: CSV and TSV", () => {
  it("reads the header row", () => {
    const result = parseStarImport(CSV);
    expect(result.format).toBe("csv");
    expect(result.entries).toHaveLength(2);
  });

  it("splits tag cells on semicolons", () => {
    const result = parseStarImport(CSV);
    expect(result.entries[0]?.tags).toEqual(["react", "framework"]);
  });

  it("reads the collection column", () => {
    const result = parseStarImport(CSV);
    expect(result.entries[0]?.collections).toEqual(["Web"]);
  });

  it("resolves a url cell into owner/repo", () => {
    const result = parseStarImport(CSV);
    expect(result.entries[1]?.fullName).toBe("sindresorhus/slugify");
  });

  it("reads tab separated values", () => {
    const result = parseStarImport("full_name\ttags\tcollection\nvercel/next.js\treact\tWeb");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.tags).toEqual(["react"]);
    expect(result.entries[0]?.collections).toEqual(["Web"]);
  });

  it("honours quoted cells that contain commas", () => {
    const result = parseStarImport("full_name,note\n\"https://github.com/a/b\",\"one, two, three\"");
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.note).toBe("one, two, three");
  });

  it("honours escaped double quotes", () => {
    const result = parseStarImport("full_name,note\n\"a/b\",\"say \"\"hi\"\"\"");
    expect(result.entries[0]?.note).toBe("say \"hi\"");
  });

  it("skips rows that are not GitHub repositories", () => {
    const result = parseStarImport("full_name\nhttps://example.com/a/b");
    expect(result.entries).toHaveLength(0);
    expect(result.skippedCount).toBe(1);
  });

  it("splits delimited text into rows", () => {
    expect(parseDelimitedText("a,b\nc,d", ",")).toEqual([["a", "b"], ["c", "d"]]);
  });
});

describe("parseStarImport: OPML", () => {
  it("reads outline groups as collections", () => {
    const result = parseStarImport(OPML);
    expect(result.format).toBe("opml");
    expect(result.entries[0]?.collections).toEqual(["Frontend"]);
  });

  it("resolves a repository from an xmlUrl feed URL", () => {
    const result = parseStarImport(OPML);
    expect(result.entries[0]?.fullName).toBe("vercel/next.js");
  });

  it("resolves a repository from an htmlUrl", () => {
    const result = parseStarImport(OPML);
    expect(result.entries[1]?.fullName).toBe("vitejs/vite");
  });

  it("keeps nested groups separate", () => {
    const result = parseStarImport(OPML);
    expect(result.entries[2]?.collections).toEqual(["Curated"]);
  });

  it("imports every outline with a GitHub URL", () => {
    const result = parseStarImport(OPML);
    expect(result.entries).toHaveLength(3);
  });
});

describe("parseStarImport: deduplication and safety", () => {
  it("merges duplicate repositories case-insensitively", () => {
    const result = parseStarImport(JSON.stringify([{ full_name: "Vercel/Next.js" }, { full_name: "vercel/next.js" }]));
    expect(result.entries).toHaveLength(1);
  });

  it("unions tags of duplicated repositories", () => {
    const result = parseStarImport(JSON.stringify([{ full_name: "a/b", tags: ["x"] }, { full_name: "A/B", tags: ["y"] }]));
    expect(result.entries[0]?.tags).toEqual(["x", "y"]);
  });

  it("unions collections of duplicated repositories", () => {
    const result = parseStarImport(JSON.stringify([{ full_name: "a/b", collection: "One" }, { full_name: "A/B", collection: "Two" }]));
    expect(result.entries[0]?.collections).toEqual(["One", "Two"]);
  });

  it("keeps the first non-empty note", () => {
    const result = parseStarImport(JSON.stringify([{ full_name: "a/b", notes: "" }, { full_name: "A/B", notes: "kept" }]));
    expect(result.entries[0]?.note).toBe("kept");
  });

  it("rejects a payload above the byte budget", () => {
    const result = parseStarImport(ASTRAL_JSON, { maxBytes: 10 });
    expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.tooLarge);
    expect(result.entries).toHaveLength(0);
  });

  it("rejects a payload above the entry budget", () => {
    const result = parseStarImport(ASTRAL_JSON, { maxEntries: 1 });
    expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.tooManyEntries);
    expect(result.entries).toHaveLength(0);
  });

  it("reports unknown for an unsupported payload", () => {
    const result = parseStarImport("hello there");
    expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.unknownFormat);
  });

  it.each(['{ "stars": [', '[{"full_name": "acme/one"', "\uFEFF  {broken", "[1, 2,"])(
    "reports damaged JSON instead of an unknown format: %j",
    (raw) => {
      const result = parseStarImport(raw);
      expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.invalidJson);
      expect(result.entries).toHaveLength(0);
    },
  );

  it("still reports unknown for valid JSON of another shape", () => {
    expect(parseStarImport('{"hello":"world"}').error).toBe(STAR_IMPORT_ERROR_CODES.unknownFormat);
  });

  it("reports unknown for an empty payload", () => {
    const result = parseStarImport("");
    expect(result.error).toBe(STAR_IMPORT_ERROR_CODES.unknownFormat);
  });

  it("exposes safe defaults", () => {
    expect(DEFAULT_STAR_IMPORT_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(DEFAULT_STAR_IMPORT_MAX_ENTRIES).toBe(10_000);
  });

  it("honours a forced format", () => {
    const result = parseStarImport("full_name\nvercel/next.js", { format: "csv" });
    expect(result.format).toBe("csv");
    expect(result.entries).toHaveLength(1);
  });
});

describe("buildStarImportPreview", () => {
  it("counts new repositories", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set<string>(), new Set<string>());
    expect(preview.newReposCount).toBe(3);
    expect(preview.existingUpdatedCount).toBe(0);
  });

  it("counts repositories that already exist", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set(["vercel/next.js"]), new Set<string>());
    expect(preview.newReposCount).toBe(2);
    expect(preview.existingUpdatedCount).toBe(1);
  });

  it("matches existing repositories case-insensitively", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set(["VERCEL/NEXT.JS"]), new Set<string>());
    expect(preview.newReposCount).toBe(2);
  });

  it("lists collections that do not exist yet", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set<string>(), new Set<string>());
    expect(preview.newCollections).toEqual(["Web"]);
  });

  it("hides collections that already exist", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set<string>(), new Set(["web"]));
    expect(preview.newCollections).toEqual([]);
  });

  it("counts distinct tags", () => {
    const result = parseStarImport(ASTRAL_JSON);
    const preview = buildStarImportPreview(result, new Set<string>(), new Set<string>());
    expect(preview.totalTags).toBe(4);
  });
});

describe("damaged and large files", () => {
  it("skips a link with a malformed escape instead of failing the file", () => {
    const result = parseStarImport("## Tools\n- [Bad](https://github.com/%E0%A4%A/x)\n- [Vite](https://github.com/vitejs/vite)\n");
    expect(result.error).toBeUndefined();
    expect(result.entries.map((entry) => entry.fullName)).toEqual(["vitejs/vite"]);
    expect(result.skippedCount).toBe(1);
  });

  it("validates repository names given directly in JSON", () => {
    const result = parseStarImport(
      JSON.stringify([{ full_name: "a/b/../c" }, { full_name: "<img>/x" }, { full_name: "vitejs/vite" }]),
    );
    expect(result.entries.map((entry) => entry.fullName)).toEqual(["vitejs/vite"]);
    expect(result.skippedCount).toBe(2);
  });

  it("keeps the links between an unclosed and a closed bookmark description", () => {
    const result = parseStarImport(
      '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://github.com/a/one">1</A><DD>first' +
        '<DT><A HREF="https://github.com/a/two">2</A><DD>second</DD></DL>',
    );
    expect(result.entries.map(({ fullName, note }) => [fullName, note])).toEqual([
      ["a/one", "first"],
      ["a/two", "second"],
    ]);
  });

  it("reads a large bookmark export without rescanning it for every link", () => {
    const links = Array.from(
      { length: 9_000 },
      (_, i) => `<DT><A HREF="https://github.com/owner${i}/repo" ICON="${"x".repeat(300)}">r</A>`,
    );
    const started = performance.now();
    const result = parseStarImport(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>${links.join("\n")}</DL>`);
    expect(result.entries).toHaveLength(9_000);
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});
