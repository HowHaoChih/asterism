import { describe, expect, it } from "vitest";
import {
  buildNotesVaultExport,
  MAX_VAULT_RELATED_REPOS,
  escapeYamlString,
  isSafeVaultSlug,
  notesVaultLabels,
  redactVaultSecrets,
  resolveVaultLocale,
  toSafeVaultSlug,
  type NotesVaultExportResult,
  type VaultNoteRepoInput,
} from "../src/notesVaultExport.ts";

/**
 * The fake keys are assembled at runtime on purpose: a literal token in this
 * file would trip the repository push protection.
 */
const FAKE = {
  ghp: ["ghp", "_", "a1b2c3d4e5f6g7h8i9j0"].join(""),
  pat: ["github_pat", "_", "11ABCDEFG0abcdefghij"].join(""),
  sk: ["sk", "-", "abcdEFGH1234ijklMNOP5678"].join(""),
  google: ["AIza", "SyD3xQ0aZb7c9d1e2f3g4h5i6j7k8l9m0n1"].join(""),
  aws: ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
  bearer: ["Bearer", " ", "abcdefghijklmnopqrstuvwxyz012345"].join(""),
};

const GENERATED_AT = "2026-06-01T00:00:00.000Z";
const NOTE = "PRIVATE-NOTE-MARKER";

/** Builds one annotated repository. */
function repo(
  fullName: string,
  overrides: Partial<VaultNoteRepoInput> = {},
): VaultNoteRepoInput {
  return {
    fullName,
    url: "https://github.com/" + fullName,
    description: "A fast " + fullName.split("/")[1] + " library.",
    language: "Rust",
    stars: 1200,
    topics: ["database", "rust"],
    customTags: ["reading-queue"],
    personalNote: NOTE,
    aiVerdict: "Worth a look.",
    decidedAt: "2026-05-20T10:00:00.000Z",
    ...overrides,
  };
}

const SAMPLE: VaultNoteRepoInput[] = [
  repo("acme/vector-db", { stars: 5000, language: "Go", topics: ["database", "vector"] }),
  repo("acme/rust-http", { stars: 900, language: "Rust", topics: ["http", "rust"] }),
  repo("acme/py-search", {
    stars: 120,
    language: "Python",
    topics: ["search", "python"],
    customTags: [],
  }),
];

/** Builds the export with a fixed timestamp. */
function build(
  repos: readonly VaultNoteRepoInput[],
  overrides: Record<string, unknown> = {},
): NotesVaultExportResult {
  return buildNotesVaultExport(repos, { generatedAt: GENERATED_AT, ...overrides });
}

/** Every path of the export. */
function paths(result: NotesVaultExportResult): string[] {
  return result.files.map((file) => file.relativePath);
}

/** The content of one file. */
function contentOf(result: NotesVaultExportResult, relativePath: string): string {
  const file = result.files.find((entry) => entry.relativePath === relativePath);
  if (!file) throw new Error("missing file: " + relativePath);
  return file.content;
}

/** The frontmatter of a note, as a plain map. */
function frontmatter(content: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  if (!match) return {};
  const out: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const separator = line.indexOf(": ");
    if (separator <= 0) continue;
    out[line.slice(0, separator)] = line.slice(separator + 2);
  }
  return out;
}

/** The body of a note, without its frontmatter. */
function body(content: string): string {
  const match = /^---\n[\s\S]*?\n---\n([\s\S]*)$/.exec(content);
  return match ? match[1] : content;
}

describe("toSafeVaultSlug", () => {
  it("keeps a plain slug untouched", () => {
    expect(toSafeVaultSlug("vector-db")).toBe("vector-db");
  });

  it("lowercases the slug", () => {
    expect(toSafeVaultSlug("Vector-DB")).toBe("vector-db");
  });

  it("replaces a path separator", () => {
    const slug = toSafeVaultSlug("owner/repo");
    expect(slug).not.toContain("/");
    expect(slug).toBe("owner-repo");
  });

  it("removes a traversal", () => {
    const slug = toSafeVaultSlug("../etc");
    expect(slug).not.toContain("..");
    expect(slug).not.toContain("/");
    expect(slug).toBe("etc");
  });

  it("never keeps two dots in a row", () => {
    for (const raw of ["a..b", "....", "..", "./../x", "a...b"]) {
      expect(toSafeVaultSlug(raw)).not.toContain("..");
    }
  });

  it("returns a fallback for an empty string", () => {
    expect(toSafeVaultSlug("")).toBe("untitled");
    expect(toSafeVaultSlug("...")).toBe("untitled");
    expect(toSafeVaultSlug("///")).toBe("untitled");
  });

  it("removes the characters Windows forbids", () => {
    const slug = toSafeVaultSlug('a:b*c?d"e<f>g|h\\i');
    expect(slug).toMatch(/^[a-z0-9._-]+$/);
  });

  it("prefixes a reserved device name", () => {
    expect(toSafeVaultSlug("CON")).toBe("_con");
    expect(toSafeVaultSlug("PRN")).toBe("_prn");
    expect(toSafeVaultSlug("AUX")).toBe("_aux");
    expect(toSafeVaultSlug("NUL")).toBe("_nul");
  });

  it("prefixes a reserved device name that carries an extension", () => {
    expect(toSafeVaultSlug("nul.md")).toBe("_nul.md");
    expect(toSafeVaultSlug("CON.txt")).toBe("_con.txt");
  });

  it("prefixes the numbered device names", () => {
    expect(toSafeVaultSlug("COM1")).toBe("_com1");
    expect(toSafeVaultSlug("LPT9")).toBe("_lpt9");
  });

  it("drops a trailing dot", () => {
    expect(toSafeVaultSlug("name.")).toBe("name");
    expect(toSafeVaultSlug("name...")).toBe("name");
  });

  it("never returns a character outside the allowed set", () => {
    const samples = [
      "你好世界",
      "repo name",
      "a/b\\c",
      "%2e%2e%2f",
      "nul",
      "trailing.",
    ];
    for (const raw of samples) {
      expect(toSafeVaultSlug(raw)).toMatch(/^[a-z0-9._-]+$/);
    }
  });

  it("survives a value that is not a string", () => {
    expect(toSafeVaultSlug(undefined as unknown as string)).toBe("untitled");
    expect(toSafeVaultSlug(42 as unknown as string)).toBe("untitled");
  });
});

describe("isSafeVaultSlug", () => {
  it("accepts an ordinary slug", () => {
    expect(isSafeVaultSlug("vector-db.md")).toBe(true);
  });

  it("refuses a reserved device name", () => {
    expect(isSafeVaultSlug("con")).toBe(false);
    expect(isSafeVaultSlug("nul.md")).toBe(false);
  });

  it("refuses a traversal", () => {
    expect(isSafeVaultSlug("..")).toBe(false);
    expect(isSafeVaultSlug("a..b")).toBe(false);
  });
});

describe("escapeYamlString", () => {
  it("quotes an ordinary value", () => {
    expect(escapeYamlString("rust")).toBe('"rust"');
  });

  it("escapes a colon", () => {
    expect(escapeYamlString("a: b")).toBe('"a: b"');
  });

  it("escapes a double quote", () => {
    expect(escapeYamlString('say "hi"')).toBe('"say \\"hi\\""');
  });

  it("escapes a line break", () => {
    const escaped = escapeYamlString("first\nsecond");
    expect(escaped).not.toContain("\n");
    expect(escaped).toBe('"first\\nsecond"');
  });

  it("keeps a document separator on one line", () => {
    const escaped = escapeYamlString("note\n---\nowner: evil");
    expect(escaped).not.toContain("\n");
    expect(escaped).toContain("\\n");
  });

  it("escapes a comment marker", () => {
    expect(escapeYamlString("# not a comment")).toBe('"# not a comment"');
  });

  it("escapes a backslash", () => {
    expect(escapeYamlString("a\\b")).toBe('"a\\\\b"');
  });

  it("escapes a tab", () => {
    expect(escapeYamlString("a\tb")).toBe('"a\\tb"');
  });

  it("quotes an empty string", () => {
    expect(escapeYamlString("")).toBe('""');
  });

  it("escapes a control character", () => {
    const escaped = escapeYamlString("a\u0007b");
    expect(escaped).toBe('"a\\u0007b"');
  });

  it("never returns a raw line break", () => {
    const escaped = escapeYamlString("a\r\nb");
    expect(escaped).not.toMatch(/[\r\n]/);
  });

  it("returns an empty quote for a value that is not a string", () => {
    expect(escapeYamlString(undefined as unknown as string)).toBe('""');
  });
});

describe("resolveVaultLocale", () => {
  it("resolves the five supported locales", () => {
    expect(resolveVaultLocale("zh-TW")).toBe("zh-TW");
    expect(resolveVaultLocale("zh-CN")).toBe("zh-CN");
    expect(resolveVaultLocale("en")).toBe("en");
    expect(resolveVaultLocale("ja")).toBe("ja");
    expect(resolveVaultLocale("ko")).toBe("ko");
  });

  it("resolves a regional tag onto its language", () => {
    expect(resolveVaultLocale("en-US")).toBe("en");
    expect(resolveVaultLocale("ja-JP")).toBe("ja");
    expect(resolveVaultLocale("ko-KR")).toBe("ko");
    expect(resolveVaultLocale("zh-Hant")).toBe("zh-TW");
    expect(resolveVaultLocale("zh-Hans")).toBe("zh-CN");
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveVaultLocale("fr-FR")).toBe("en");
    expect(resolveVaultLocale("")).toBe("en");
    expect(resolveVaultLocale(undefined)).toBe("en");
  });

  it("renders five different titles", () => {
    const titles = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(
      (locale) => notesVaultLabels(locale).defaultTitle,
    );
    expect(new Set(titles).size).toBe(5);
  });
});

describe("redactVaultSecrets", () => {
  it("masks a github personal access token", () => {
    expect(redactVaultSecrets("token " + FAKE.ghp)).toContain("[REDACTED]");
  });

  it("masks a fine grained personal access token", () => {
    expect(redactVaultSecrets("token " + FAKE.pat)).toContain("[REDACTED]");
  });

  it("masks an api key", () => {
    expect(redactVaultSecrets("key " + FAKE.sk)).toContain("[REDACTED]");
  });

  it("masks a google api key", () => {
    expect(redactVaultSecrets("key " + FAKE.google)).toContain("[REDACTED]");
  });

  it("masks an aws access key id", () => {
    expect(redactVaultSecrets("key " + FAKE.aws)).toContain("[REDACTED]");
  });

  it("masks a bearer token", () => {
    const masked = redactVaultSecrets(FAKE.bearer);
    expect(masked).toContain("[REDACTED]");
    expect(masked).not.toContain("Bearer ");
  });
});

describe("buildNotesVaultExport structure", () => {
  it("writes the index page", () => {
    const out = build(SAMPLE);
    expect(paths(out)).toContain("INDEX.md");
  });

  it("writes one page per annotated repository", () => {
    const out = build(SAMPLE);
    expect(out.stats.repoPageCount).toBe(3);
    expect(paths(out)).toContain("repos/acme--vector-db.md");
  });

  it("writes a map-of-content page per topic", () => {
    const out = build(SAMPLE);
    expect(paths(out)).toContain("topics/database.md");
    expect(paths(out)).toContain("topics/rust.md");
    expect(out.stats.topicMocCount).toBeGreaterThan(3);
  });

  it("links the index to every topic page", () => {
    const out = build(SAMPLE);
    const index = contentOf(out, "INDEX.md");
    expect(index).toContain("[[topics/rust|rust]]");
    expect(index).toContain("[[topics/database|database]]");
  });

  it("links a topic page back to its repositories", () => {
    const out = build(SAMPLE);
    const topic = contentOf(out, "topics/rust.md");
    expect(topic).toContain("[[repos/acme--rust-http|acme/rust-http]]");
    expect(contentOf(out, "topics/database.md")).toContain(
      "[[repos/acme--vector-db|acme/vector-db]]",
    );
  });

  it("links a repository page to its topic pages", () => {
    const out = build(SAMPLE);
    const note = contentOf(out, "repos/acme--rust-http.md");
    expect(note).toContain("[[topics/rust|rust]]");
    expect(note).toContain("[[topics/http|http]]");
  });

  it("links a repository page back to the index", () => {
    const out = build(SAMPLE);
    expect(contentOf(out, "repos/acme--rust-http.md")).toContain("[[INDEX|");
  });

  it("links two repositories of one topic both ways", () => {
    const out = build(SAMPLE);
    expect(contentOf(out, "repos/acme--vector-db.md")).toContain(
      "[[repos/acme--rust-http|acme/rust-http]]",
    );
    expect(contentOf(out, "repos/acme--rust-http.md")).toContain(
      "[[repos/acme--vector-db|acme/vector-db]]",
    );
  });

  it("links the index to every repository page", () => {
    const out = build(SAMPLE);
    const index = contentOf(out, "INDEX.md");
    expect(index).toContain("[[repos/acme--vector-db|acme/vector-db]]");
    expect(index).toContain("[[repos/acme--rust-http|acme/rust-http]]");
    expect(index).toContain("[[repos/acme--py-search|acme/py-search]]");
  });

  it("groups the index by language", () => {
    const out = build(SAMPLE);
    const index = contentOf(out, "INDEX.md");
    expect(index).toContain("## By language");
    expect(index).toContain("### Rust");
    expect(index).toContain("### Go");
  });

  it("groups a topic page by language", () => {
    const out = build(SAMPLE);
    expect(contentOf(out, "topics/reading-queue.md")).toContain("## Rust");
  });

  it("uses the expected path of a repository page", () => {
    const out = build([repo("acme/vector-db")]);
    expect(paths(out)).toContain("repos/acme--vector-db.md");
  });

  it("writes the title of the vault on the index", () => {
    const out = build(SAMPLE, { vaultTitle: "My Reading Vault" });
    expect(contentOf(out, "INDEX.md")).toContain("# My Reading Vault");
  });

  it("writes the given generation time", () => {
    const out = build(SAMPLE);
    expect(contentOf(out, "INDEX.md")).toContain(GENERATED_AT);
    expect(frontmatter(contentOf(out, "INDEX.md")).generated_at).toBe('"' + GENERATED_AT + '"');
  });

  it("writes the metadata of a repository into its frontmatter", () => {
    const out = build(SAMPLE);
    const fields = frontmatter(contentOf(out, "repos/acme--vector-db.md"));
    expect(fields.type).toBe('"repo"');
    expect(fields.repo).toBe('"acme/vector-db"');
    expect(fields.url).toBe('"https://github.com/acme/vector-db"');
    expect(fields.language).toBe('"Go"');
    expect(fields.stars).toBe("5000");
    expect(fields.topics).toBe('["database", "vector"]');
    expect(fields.tags).toBe('["reading-queue"]');
    expect(fields.decided_at).toBe('"2026-05-20T10:00:00.000Z"');
  });

  it("keeps the note and the verdict in the body", () => {
    const out = build(SAMPLE);
    const note = contentOf(out, "repos/acme--vector-db.md");
    expect(note).toContain(NOTE);
    expect(note).toContain("Worth a look.");
  });
});

describe("buildNotesVaultExport path safety", () => {
  it("writes only safe relative paths", () => {
    const out = build(SAMPLE);
    for (const relativePath of paths(out)) {
      expect(relativePath.startsWith("/")).toBe(false);
      expect(relativePath).not.toContain("\\");
      expect(relativePath).not.toContain("..");
      for (const segment of relativePath.split("/")) {
        expect(segment).toMatch(/^[A-Za-z0-9._-]+$/);
        expect(segment).not.toBe(".");
        expect(segment).not.toBe("..");
        const stem = segment.replace(/\.md$/, "").toLowerCase();
        expect(stem).not.toContain("..");
        expect(isSafeVaultSlug(stem)).toBe(true);
      }
    }
  });

  it("never writes the same path twice", () => {
    const out = build(SAMPLE);
    expect(new Set(paths(out)).size).toBe(out.files.length);
  });

  it("refuses a traversal name", () => {
    const out = build([repo("../etc"), repo("acme/ok")]);
    expect(out.stats.repoPageCount).toBe(1);
    expect(out.stats.skippedCount).toBe(1);
    for (const relativePath of paths(out)) {
      expect(relativePath).not.toContain("..");
    }
  });

  it("refuses a name that hides a directory", () => {
    const out = build([repo("../../etc/passwd"), repo("a/..")]);
    expect(out.stats.repoPageCount).toBe(0);
    expect(out.files.length).toBe(1);
  });

  it("keeps a reserved device name out of a path", () => {
    const out = build([repo("acme/one", { customTags: ["NUL"], topics: [] })]);
    expect(paths(out)).toContain("topics/_nul.md");
    expect(paths(out)).not.toContain("topics/nul.md");
  });

  it("gives two colliding names two different pages", () => {
    const out = build([repo("a--b/c"), repo("a/b--c")]);
    expect(out.stats.repoPageCount).toBe(2);
    expect(new Set(paths(out)).size).toBe(out.files.length);
  });
});

describe("buildNotesVaultExport url safety", () => {
  it("keeps a safe https url", () => {
    const out = build([repo("acme/safe", { url: "https://example.com/acme/safe" })]);
    expect(frontmatter(contentOf(out, "repos/acme--safe.md")).url).toBe(
      '"https://example.com/acme/safe"',
    );
  });

  it("falls back to the GitHub page for an unsafe url", () => {
    const out = build([repo("acme/safe", { url: "javascript:alert(1)" })]);
    expect(frontmatter(contentOf(out, "repos/acme--safe.md")).url).toBe(
      '"https://github.com/acme/safe"',
    );
  });

  it("falls back to the GitHub page for a plain http url", () => {
    const out = build([repo("acme/safe", { url: "http://example.com/x" })]);
    expect(frontmatter(contentOf(out, "repos/acme--safe.md")).url).toBe(
      '"https://github.com/acme/safe"',
    );
  });

  it("falls back when the url carries a credential", () => {
    const out = build([
      repo("acme/safe", { url: "https://example.com/x?token=" + FAKE.ghp }),
    ]);
    expect(frontmatter(contentOf(out, "repos/acme--safe.md")).url).toBe(
      '"https://github.com/acme/safe"',
    );
  });
});

describe("buildNotesVaultExport yaml safety", () => {
  it("keeps a document separator from opening a second document", () => {
    const out = build([
      repo("acme/inject", { description: "hello\n---\nowner: evil\ntype: bad" }),
    ]);
    const note = contentOf(out, "repos/acme--inject.md");
    const separators = note.split("\n").filter((line) => line.trim() === "---");
    expect(separators.length).toBe(2);
    expect(frontmatter(note).owner).toBeUndefined();
  });

  it("writes every frontmatter field on one line", () => {
    const out = build(SAMPLE);
    for (const file of out.files) {
      const block = /^---\n([\s\S]*?)\n---\n/.exec(file.content);
      expect(block).not.toBeNull();
      for (const line of (block as RegExpExecArray)[1].split("\n")) {
        expect(line).toMatch(/^[a-z_]+: .+$/);
      }
    }
  });

  it("quotes every string of the frontmatter", () => {
    const out = build(SAMPLE);
    const fields = frontmatter(contentOf(out, "repos/acme--vector-db.md"));
    expect(fields.title.startsWith('"')).toBe(true);
    expect(fields.url.startsWith('"')).toBe(true);
    expect(fields.language.startsWith('"')).toBe(true);
    expect(fields.repo.startsWith('"')).toBe(true);
  });

  it("keeps a value with a colon inside the quotes", () => {
    const out = build([repo("acme/colon", { description: "key: value: other" })]);
    const fields = frontmatter(contentOf(out, "repos/acme--colon.md"));
    expect(fields.description).toBe('"key: value: other"');
  });

  it("escapes a wiki link in the body", () => {
    const out = build([repo("acme/link", { description: "see [[secret]]" })]);
    const note = contentOf(out, "repos/acme--link.md");
    expect(body(note)).toContain("\\[\\[secret\\]\\]");
    expect(body(note)).not.toContain("[[secret]]");
  });
});

describe("buildNotesVaultExport secret redaction", () => {
  it("masks a token in a note", () => {
    const out = build([repo("acme/a", { personalNote: "key " + FAKE.ghp })]);
    const note = contentOf(out, "repos/acme--a.md");
    expect(note).not.toContain(FAKE.ghp);
    expect(note).toContain("[REDACTED]");
  });

  it("masks a token in a description", () => {
    const out = build([repo("acme/a", { description: "key " + FAKE.sk })]);
    expect(contentOf(out, "repos/acme--a.md")).not.toContain(FAKE.sk);
  });

  it("masks a token in a topic", () => {
    const out = build([repo("acme/a", { topics: ["key " + FAKE.google], customTags: [] })]);
    expect(contentOf(out, "repos/acme--a.md")).not.toContain(FAKE.google);
  });

  it("masks a token in a custom tag", () => {
    const out = build([repo("acme/a", { customTags: ["key " + FAKE.aws] })]);
    expect(contentOf(out, "repos/acme--a.md")).not.toContain(FAKE.aws);
  });

  it("masks a bearer token", () => {
    const out = build([repo("acme/a", { personalNote: "auth " + FAKE.bearer })]);
    const note = contentOf(out, "repos/acme--a.md");
    expect(note).not.toContain("Bearer ");
  });

  it("keeps the token when the redaction is off", () => {
    const out = build([repo("acme/a", { personalNote: "key " + FAKE.ghp })], {
      redactSecrets: false,
    });
    expect(contentOf(out, "repos/acme--a.md")).toContain(FAKE.ghp);
  });

  it("masks a token in every file of the vault", () => {
    const out = build([repo("acme/a", { personalNote: "key " + FAKE.pat })]);
    for (const file of out.files) {
      expect(file.content).not.toContain(FAKE.pat);
    }
  });
});

describe("buildNotesVaultExport options", () => {
  it("skips an unannotated repository by default", () => {
    const out = build([
      { fullName: "acme/bare", description: "no note here", topics: ["rust"] },
    ]);
    expect(out.stats.repoPageCount).toBe(0);
    expect(out.stats.skippedCount).toBe(1);
    expect(paths(out)).toEqual(["INDEX.md"]);
  });

  it("includes an unannotated repository on request", () => {
    const out = build(
      [{ fullName: "acme/bare", description: "no note here", topics: ["rust"] }],
      { includeUnannotated: true },
    );
    expect(out.stats.repoPageCount).toBe(1);
    expect(paths(out)).toContain("repos/acme--bare.md");
  });

  it("keeps a repository that carries a tag only", () => {
    const out = build([{ fullName: "acme/tagged", customTags: ["keep"] }]);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("keeps a repository that carries a verdict only", () => {
    const out = build([{ fullName: "acme/verdicted", aiVerdict: "good" }]);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("keeps a repository that carries a note only", () => {
    const out = build([{ fullName: "acme/noted", personalNote: "read it" }]);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("counts the repositories it skipped", () => {
    const out = build([{ fullName: "acme/bare" }, { fullName: "acme/ok", personalNote: "x" }]);
    expect(out.stats.skippedCount).toBe(1);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("keeps at most maxRepos pages", () => {
    const out = build(SAMPLE, { maxRepos: 2 });
    expect(out.stats.repoPageCount).toBe(2);
  });

  it("writes at most five hundred pages by default", () => {
    const many: VaultNoteRepoInput[] = [];
    for (let i = 0; i < 600; i += 1) many.push(repo("acme/repo-" + i));
    const out = build(many);
    expect(out.stats.repoPageCount).toBe(500);
  });

  it("ignores a broken maxRepos value", () => {
    const many: VaultNoteRepoInput[] = [];
    for (let i = 0; i < 600; i += 1) many.push(repo("acme/repo-" + i));
    expect(build(many, { maxRepos: Number.NaN }).stats.repoPageCount).toBe(500);
    expect(build(many, { maxRepos: 0 }).stats.repoPageCount).toBe(500);
  });

  it("uses the localized title when no title is given", () => {
    const out = build(SAMPLE, { locale: "zh-TW" });
    expect(contentOf(out, "INDEX.md")).toContain("# 星標筆記知識庫");
  });

  it("renders the vault in five locales", () => {
    const rendered = ["zh-TW", "zh-CN", "en", "ja", "ko"].map(
      (locale) => contentOf(build(SAMPLE, { locale }), "INDEX.md"),
    );
    expect(new Set(rendered).size).toBe(5);
  });

  it("falls back to English for an unknown locale", () => {
    const out = build(SAMPLE, { locale: "fr-FR" });
    expect(contentOf(out, "INDEX.md")).toContain("# Starred Notes Vault");
  });
});

describe("buildNotesVaultExport boundaries", () => {
  it("handles an empty repository list", () => {
    const out = build([]);
    expect(out.files.length).toBe(1);
    expect(paths(out)).toEqual(["INDEX.md"]);
    expect(contentOf(out, "INDEX.md")).toContain("No annotated repository yet.");
    expect(out.stats.repoPageCount).toBe(0);
    expect(out.stats.topicMocCount).toBe(0);
  });

  it("handles a list that is not an array", () => {
    const out = buildNotesVaultExport(undefined as unknown as VaultNoteRepoInput[], {
      generatedAt: GENERATED_AT,
    });
    expect(paths(out)).toEqual(["INDEX.md"]);
  });

  it("drops a duplicate that only differs in casing", () => {
    const out = build([repo("acme/dup"), repo("ACME/DUP")]);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("drops a name without an owner", () => {
    const out = build([repo("no-slash"), repo("acme/ok")]);
    expect(out.stats.repoPageCount).toBe(1);
  });

  it("writes a safe slug for a topic with a space and a slash", () => {
    const out = build([repo("acme/a", { topics: ["machine learning/x"], customTags: [] })]);
    expect(paths(out)).toContain("topics/machine-learning-x.md");
  });

  it("counts every file exactly once", () => {
    const out = build(SAMPLE);
    expect(out.stats.totalFiles).toBe(out.files.length);
    expect(out.stats.totalFiles).toBe(1 + out.stats.repoPageCount + out.stats.topicMocCount);
  });

  it("renders the same bytes for the same input", () => {
    const first = build(SAMPLE);
    const second = build(SAMPLE);
    expect(first.files.map((file) => file.relativePath)).toEqual(
      second.files.map((file) => file.relativePath),
    );
    for (let i = 0; i < first.files.length; i += 1) {
      expect(first.files[i].content).toBe(second.files[i].content);
    }
  });

  it("sorts the files by path", () => {
    const out = build(SAMPLE);
    const sorted = paths(out).slice().sort();
    expect(paths(out)).toEqual(sorted);
  });

  it("keeps a repository without any metadata", () => {
    const out = build([{ fullName: "acme/bare" }], { includeUnannotated: true });
    const fields = frontmatter(contentOf(out, "repos/acme--bare.md"));
    expect(fields.url).toBe('"https://github.com/acme/bare"');
    expect(fields.language).toBe('""');
    expect(fields.stars).toBe("0");
    expect(fields.topics).toBe("[]");
  });

  it("caps a very long description", () => {
    const out = build([repo("acme/long", { description: "x".repeat(900) })]);
    const fields = frontmatter(contentOf(out, "repos/acme--long.md"));
    expect(fields.description.length).toBeLessThanOrEqual(402);
  });

  it("turns an unusable star count into zero", () => {
    const out = build([repo("acme/odd", { stars: Number.NaN })]);
    expect(frontmatter(contentOf(out, "repos/acme--odd.md")).stars).toBe("0");
  });
});

describe("large libraries", () => {
  const shared = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      fullName: "acme/repo-" + String(i).padStart(4, "0"),
      topics: i < 3 ? ["common", "rare"] : ["common"],
      personalNote: "note",
    }));
  const relatedIn = (content: string) => content.match(/\[\[repos\//g) ?? [];

  it("links the closest projects and never more than the limit", () => {
    const out = buildNotesVaultExport(shared(60), { locale: "en" });
    const page = out.files.find((file) => file.relativePath === "repos/acme--repo-0002.md")!.content;
    const links = page.match(/acme\/repo-\d+(?=\]\])/g) ?? [];
    expect(links).toHaveLength(MAX_VAULT_RELATED_REPOS);
    // The two that share both topics come first.
    expect(links.slice(0, 2)).toEqual(["acme/repo-0000", "acme/repo-0001"]);
    const topic = out.files.find((file) => file.relativePath === "topics/common.md")!.content;
    expect(relatedIn(topic)).toHaveLength(60);
  });

  it("grows with the number of projects, not with its square", () => {
    const out = buildNotesVaultExport(shared(2000), { locale: "en", maxRepos: 2000 });
    expect(out.stats.repoPageCount).toBe(2000);
    expect(out.files.reduce((sum, file) => sum + file.content.length, 0)).toBeLessThan(6_000_000);
  });

  it("marks a page without a note, tag or verdict as not annotated", () => {
    const out = buildNotesVaultExport([{ fullName: "acme/bare" }], { includeUnannotated: true });
    expect(out.files.find((file) => file.relativePath.startsWith("repos/"))!.content).toContain(
      "annotated: false",
    );
  });
});
