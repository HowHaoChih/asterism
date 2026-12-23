
import { describe, expect, it } from "vitest";
import {
  buildComparisonExport,
  escapeMarkdownTableCell,
  redactComparisonSecrets,
  resolveComparisonLocale,
  sanitizeCsvFormulaCell,
  type ComparisonExportRepo,
} from "../src/comparisonExport.ts";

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

const NOTE = "PRIVATE-NOTE-MARKER";
const GENERATED_AT = "2026-06-01T00:00:00.000Z";

function repo(
  fullName: string,
  overrides: Partial<ComparisonExportRepo> = {},
): ComparisonExportRepo {
  return {
    fullName,
    url: "https://github.com/" + fullName,
    description: "A fast " + fullName.split("/")[1] + " library.",
    language: "Rust",
    license: "MIT",
    stars: 1200,
    forks: 42,
    openIssues: 7,
    pushedAt: "2026-05-20T10:00:00.000Z",
    archived: false,
    topics: ["database", "rust"],
    curators: ["alice"],
    verdictSummary: "Good fit for the ingestion layer.",
    ...overrides,
  };
}

const SAMPLE: ComparisonExportRepo[] = [
  repo("acme/vector-db", { stars: 5000, language: "Go", license: "Apache-2.0" }),
  repo("acme/rust-http", { stars: 900, forks: 12, openIssues: 0 }),
  repo("acme/py-search", {
    stars: 120,
    language: "Python",
    license: "BSD-3-Clause",
    archived: true,
    description: "Archived, but still referenced by the notebook.",
  }),
];

/** An RFC 4180 reader, so that the tests parse the CSV like a spreadsheet. */
function parseCsv(csv: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  while (i < csv.length) {
    const ch = csv.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (csv.charAt(i + 1) === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      record.push(field);
      field = "";
      i += 1;
      continue;
    }
    if (ch === "\r" && csv.charAt(i + 1) === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      i += 2;
      continue;
    }
    if (ch === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

/** Splits a Markdown table row, ignoring the escaped pipes. */
function splitTableRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (ch === "\\" && line.charAt(i + 1) === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  // The row starts and ends with a pipe, so those two cells are empty.
  return cells.slice(1, cells.length - 1);
}

function tableRows(markdown: string): string[][] {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map(splitTableRow);
}

function build(repos: readonly ComparisonExportRepo[], overrides = {}) {
  return buildComparisonExport(repos, { generatedAt: GENERATED_AT, ...overrides });
}

describe("escapeMarkdownTableCell", () => {
  it("escapes a pipe so the column count cannot change", () => {
    expect(escapeMarkdownTableCell("a|b")).toBe("a\\|b");
  });

  it("collapses a line break into a space", () => {
    expect(escapeMarkdownTableCell("first\nsecond")).toBe("first second");
    expect(escapeMarkdownTableCell("first\r\nsecond")).toBe("first second");
    expect(escapeMarkdownTableCell("first\rsecond")).toBe("first second");
  });

  it("removes control characters", () => {
    expect(escapeMarkdownTableCell("a\u0000b\u0007c")).toBe("abc");
  });

  it("drops a script fragment", () => {
    const escaped = escapeMarkdownTableCell("<script>alert(1)</script>tail");
    expect(escaped).not.toContain("<script");
    expect(escaped).not.toContain("</script");
  });

  it("escapes the remaining angle brackets into entities", () => {
    expect(escapeMarkdownTableCell("<b>bold</b>")).toBe("&lt;b&gt;bold&lt;/b&gt;");
  });

  it("keeps a cell free of unescaped pipes", () => {
    const escaped = escapeMarkdownTableCell("x|y|z");
    const bare = escaped.replace(/\\\|/g, "");
    expect(bare).not.toContain("|");
  });

  it("returns an empty string for a non string", () => {
    expect(escapeMarkdownTableCell(undefined as unknown as string)).toBe("");
    expect(escapeMarkdownTableCell(42 as unknown as string)).toBe("");
  });

  it("keeps ordinary text untouched", () => {
    expect(escapeMarkdownTableCell("  plain text  ")).toBe("plain text");
  });

  it("doubles a backslash so that an escaped pipe stays a pipe", () => {
    expect(escapeMarkdownTableCell("a\\|b")).toBe("a\\\\\\|b");
  });
});

describe("sanitizeCsvFormulaCell", () => {
  it("neutralizes a formula that starts with an equals sign", () => {
    expect(sanitizeCsvFormulaCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
  });

  it("neutralizes a formula that starts with a plus", () => {
    expect(sanitizeCsvFormulaCell("+1+1")).toBe("'+1+1");
  });

  it("neutralizes a formula that starts with a minus", () => {
    expect(sanitizeCsvFormulaCell("-2+3")).toBe("'-2+3");
  });

  it("neutralizes a formula that starts with an at sign", () => {
    expect(sanitizeCsvFormulaCell("@SUM(A1)")).toBe("'@SUM(A1)");
  });

  it("neutralizes a formula that starts with a tab", () => {
    const cell = sanitizeCsvFormulaCell("\t=1");
    expect(cell.charAt(0)).toBe("'");
    expect(cell).not.toMatch(/^\t/);
  });

  it("neutralizes a formula that starts with a carriage return", () => {
    const cell = sanitizeCsvFormulaCell("\r=1");
    expect(cell).not.toMatch(/^\r/);
    // The field is quoted, because it holds a carriage return, and the value
    // inside the quotes starts with the apostrophe.
    expect(cell.startsWith('"')).toBe(true);
    expect(cell).toBe("\"'\r=1\"");
  });

  it("quotes a field that holds a comma", () => {
    expect(sanitizeCsvFormulaCell("a,b")).toBe('"a,b"');
  });

  it("doubles an embedded quote, as RFC 4180 asks", () => {
    expect(sanitizeCsvFormulaCell('say "hi"')).toBe('"say ""hi"""');
  });

  it("quotes a field that holds a line break", () => {
    expect(sanitizeCsvFormulaCell("a\nb")).toBe('"a\nb"');
  });

  it("leaves a plain value alone", () => {
    expect(sanitizeCsvFormulaCell("rust")).toBe("rust");
    expect(sanitizeCsvFormulaCell("1234")).toBe("1234");
  });

  it("returns an empty field for an empty string", () => {
    expect(sanitizeCsvFormulaCell("")).toBe("");
  });

  it("neutralizes a formula hidden behind leading spaces", () => {
    expect(sanitizeCsvFormulaCell("  =1+1").startsWith("'")).toBe(true);
  });

  it("does not turn a negative number into a formula cell", () => {
    const cell = sanitizeCsvFormulaCell("-42");
    expect(cell).toBe("'-42");
    expect(cell.charAt(0)).toBe("'");
  });
});

describe("resolveComparisonLocale", () => {
  it("resolves the five supported locales", () => {
    expect(resolveComparisonLocale("zh-TW")).toBe("zh-TW");
    expect(resolveComparisonLocale("zh-CN")).toBe("zh-CN");
    expect(resolveComparisonLocale("en")).toBe("en");
    expect(resolveComparisonLocale("ja")).toBe("ja");
    expect(resolveComparisonLocale("ko")).toBe("ko");
  });

  it("resolves a regional tag onto its language", () => {
    expect(resolveComparisonLocale("en-US")).toBe("en");
    expect(resolveComparisonLocale("ja-JP")).toBe("ja");
    expect(resolveComparisonLocale("ko-KR")).toBe("ko");
    expect(resolveComparisonLocale("zh_Hant_TW")).toBe("zh-TW");
    expect(resolveComparisonLocale("zh-Hans")).toBe("zh-CN");
  });

  it("falls back to English for an unknown locale", () => {
    expect(resolveComparisonLocale("fr-FR")).toBe("en");
    expect(resolveComparisonLocale("")).toBe("en");
    expect(resolveComparisonLocale(undefined)).toBe("en");
  });
});

describe("buildComparisonExport markdown", () => {
  it("keeps the column count of every table row identical", () => {
    const out = build([repo("acme/pipe-repo", { description: "a|b|c" })]);
    const rows = tableRows(out.markdown);
    expect(rows.length).toBeGreaterThan(3);
    const widths = new Set(rows.map((row) => row.length));
    expect(widths.size).toBe(1);
    expect(rows[0].length).toBe(2);
  });

  it("writes the repository names into the header", () => {
    const out = build(SAMPLE);
    const header = tableRows(out.markdown)[0];
    expect(header[0]).toBe("Criterion");
    expect(header[1]).toBe("acme/vector-db");
    expect(header[3]).toBe("acme/py-search");
  });

  it("renders the traditional Chinese headers", () => {
    const out = build(SAMPLE, { locale: "zh-TW" });
    expect(out.markdown).toContain("語言");
    expect(out.markdown).toContain("授權條款");
  });

  it("renders the simplified Chinese headers", () => {
    const out = build(SAMPLE, { locale: "zh-CN" });
    expect(out.markdown).toContain("语言");
    expect(out.markdown).toContain("许可证");
  });

  it("renders the English headers", () => {
    const out = build(SAMPLE, { locale: "en" });
    expect(out.markdown).toContain("Language");
    expect(out.markdown).toContain("License");
  });

  it("renders the Japanese headers", () => {
    const out = build(SAMPLE, { locale: "ja" });
    expect(out.markdown).toContain("言語");
    expect(out.markdown).toContain("ライセンス");
  });

  it("renders the Korean headers", () => {
    const out = build(SAMPLE, { locale: "ko" });
    expect(out.markdown).toContain("언어");
    expect(out.markdown).toContain("라이선스");
  });

  it("falls back to English for an unknown locale", () => {
    const out = build(SAMPLE, { locale: "fr-FR" });
    expect(out.markdown).toContain("Language");
  });

  it("writes the title and the generation time", () => {
    const out = build(SAMPLE, { title: "Vector database selection" });
    expect(out.markdown).toContain("# Vector database selection");
    expect(out.markdown).toContain(GENERATED_AT);
  });

  it("renders an empty state when there is nothing to compare", () => {
    const out = build([]);
    expect(out.repoCount).toBe(0);
    expect(out.markdown).toContain("No repositories to compare.");
    expect(tableRows(out.markdown).length).toBe(0);
  });
});

describe("buildComparisonExport csv", () => {
  it("starts with the column header", () => {
    const records = parseCsv(build(SAMPLE).csv);
    expect(records[0][0]).toBe("fullName");
    expect(records[0].slice(0, 5)).toEqual([
      "fullName",
      "url",
      "description",
      "language",
      "license",
    ]);
  });

  it("writes one record per repository", () => {
    const records = parseCsv(build(SAMPLE).csv);
    expect(records.length).toBe(SAMPLE.length + 1);
    expect(records[1][0]).toBe("acme/vector-db");
  });

  it("gives every record the same number of fields", () => {
    const records = parseCsv(build(SAMPLE).csv);
    const widths = new Set(records.map((record) => record.length));
    expect(widths.size).toBe(1);
  });

  it("keeps a description that holds a comma inside one field", () => {
    const out = build([repo("acme/comma", { description: "fast, small, simple" })]);
    const records = parseCsv(out.csv);
    expect(records[1][2]).toBe("fast, small, simple");
  });

  it("defuses a formula that comes from a description", () => {
    const out = build([repo("acme/evil", { description: "=CMD|' /C calc'!A0" })]);
    const records = parseCsv(out.csv);
    expect(records[1][2].startsWith("'")).toBe(true);
    expect(records[1][2]).not.toMatch(/^=/);
  });

  it("never lets a field start with a spreadsheet trigger", () => {
    const out = build([repo("acme/evil2", { verdictSummary: "@SUM(A1)" })]);
    for (const record of parseCsv(out.csv)) {
      for (const field of record) {
        expect(field.startsWith("=")).toBe(false);
        expect(field.startsWith("+")).toBe(false);
        expect(field.startsWith("-")).toBe(false);
        expect(field.startsWith("@")).toBe(false);
        expect(field.startsWith("\t")).toBe(false);
        expect(field.startsWith("\r")).toBe(false);
      }
    }
  });
});

describe("buildComparisonExport json", () => {
  it("produces a document that parses", () => {
    const parsed = JSON.parse(build(SAMPLE).json);
    expect(parsed.repoCount).toBe(3);
    expect(Array.isArray(parsed.repos)).toBe(true);
  });

  it("carries the summary statistics", () => {
    const parsed = JSON.parse(build(SAMPLE).json);
    expect(parsed.summary.repoCount).toBe(3);
    expect(parsed.summary.totalStars).toBe(6020);
    expect(parsed.summary.mostStarred).toBe("acme/vector-db");
    expect(parsed.summary.languages).toEqual(["Go", "Python", "Rust"]);
    expect(parsed.summary.licenses).toEqual(["Apache-2.0", "BSD-3-Clause", "MIT"]);
  });

  it("carries every field of every repository", () => {
    const parsed = JSON.parse(build(SAMPLE).json);
    const first = parsed.repos[0];
    expect(first.fullName).toBe("acme/vector-db");
    expect(first.url).toBe("https://github.com/acme/vector-db");
    expect(first.stars).toBe(5000);
    expect(first.forks).toBe(42);
    expect(first.openIssues).toBe(7);
    expect(first.lastPush).toBe("2026-05-20");
    expect(first.archived).toBe(false);
    expect(first.topics).toEqual(["database", "rust"]);
    expect(first.curators).toEqual(["alice"]);
    expect(first.verdictSummary).toBe("Good fit for the ingestion layer.");
  });

  it("turns an unusable count into zero", () => {
    const out = build([
      repo("acme/odd", { stars: Number.NaN, forks: -5, openIssues: Number.POSITIVE_INFINITY }),
    ]);
    const parsed = JSON.parse(out.json);
    expect(parsed.repos[0].stars).toBe(0);
    expect(parsed.repos[0].forks).toBe(0);
    expect(parsed.repos[0].openIssues).toBe(0);
  });
});

describe("buildComparisonExport privacy", () => {
  it("never writes the personal note by default", () => {
    const out = build([repo("acme/private", { personalNote: NOTE })]);
    expect(out.markdown).not.toContain(NOTE);
    expect(out.csv).not.toContain(NOTE);
    expect(out.json).not.toContain(NOTE);
    expect(out.json).not.toContain("personalNote");
  });

  it("writes the personal note only when it is asked for", () => {
    const out = build([repo("acme/private", { personalNote: NOTE })], {
      includePersonalNotes: true,
    });
    expect(out.markdown).toContain(NOTE);
    expect(out.csv).toContain(NOTE);
    expect(JSON.parse(out.json).repos[0].personalNote).toBe(NOTE);
  });

  it("redacts the personal note as well", () => {
    const out = build([repo("acme/private", { personalNote: "key " + FAKE.ghp })], {
      includePersonalNotes: true,
    });
    expect(out.markdown).not.toContain(FAKE.ghp);
    expect(out.csv).not.toContain(FAKE.ghp);
    expect(out.json).not.toContain(FAKE.ghp);
    expect(out.markdown).toContain("[REDACTED]");
  });
});

describe("buildComparisonExport secret redaction", () => {
  it("masks a github personal access token", () => {
    const out = build([repo("acme/a", { description: "token " + FAKE.ghp })]);
    expect(out.markdown).not.toContain(FAKE.ghp);
    expect(out.csv).not.toContain(FAKE.ghp);
    expect(out.json).not.toContain(FAKE.ghp);
    expect(out.markdown).toContain("[REDACTED]");
  });

  it("masks a fine grained personal access token", () => {
    const out = build([repo("acme/a", { description: "token " + FAKE.pat })]);
    expect(out.markdown).not.toContain(FAKE.pat);
    expect(out.json).not.toContain(FAKE.pat);
  });

  it("masks an api key", () => {
    const out = build([repo("acme/a", { description: "key " + FAKE.sk })]);
    expect(out.markdown).not.toContain(FAKE.sk);
    expect(out.json).not.toContain(FAKE.sk);
  });

  it("masks a google api key", () => {
    const out = build([repo("acme/a", { description: "key " + FAKE.google })]);
    expect(out.markdown).not.toContain(FAKE.google);
    expect(out.json).not.toContain(FAKE.google);
  });

  it("masks an aws access key id", () => {
    const out = build([repo("acme/a", { description: "key " + FAKE.aws })]);
    expect(out.markdown).not.toContain(FAKE.aws);
    expect(out.json).not.toContain(FAKE.aws);
  });

  it("masks a bearer token", () => {
    const out = build([repo("acme/a", { description: FAKE.bearer })]);
    expect(out.markdown).not.toContain(FAKE.bearer);
    expect(out.markdown).not.toContain("Bearer ");
    expect(out.json).not.toContain("Bearer ");
  });

  it("masks a key that hides in a topic", () => {
    const out = build([repo("acme/a", { topics: ["safe", FAKE.ghp] })]);
    expect(out.json).not.toContain(FAKE.ghp);
  });

  it("masks a key in the redaction helper itself", () => {
    expect(redactComparisonSecrets("value " + FAKE.sk)).toContain("[REDACTED]");
  });
});

describe("buildComparisonExport url safety", () => {
  it("refuses a javascript url and falls back to the github page", () => {
    const out = build([repo("acme/safe", { url: "javascript:alert(1)" })]);
    expect(out.markdown).toContain("https://github.com/acme/safe");
    expect(out.json).not.toContain("javascript:");
    expect(out.csv).not.toContain("javascript:");
  });

  it("refuses a data url and falls back to the github page", () => {
    const out = build([repo("acme/safe", { url: "data:text/html,<script>alert(1)</script>" })]);
    expect(out.json).not.toContain("data:");
    expect(JSON.parse(out.json).repos[0].url).toBe("https://github.com/acme/safe");
  });

  it("refuses a plain http url", () => {
    const out = build([repo("acme/safe", { url: "http://example.com/x" })]);
    expect(JSON.parse(out.json).repos[0].url).toBe("https://github.com/acme/safe");
  });

  it("keeps a safe https url", () => {
    const out = build([repo("acme/safe", { url: "https://example.com/acme/safe" })]);
    expect(JSON.parse(out.json).repos[0].url).toBe("https://example.com/acme/safe");
  });

  it("refuses a url that carries a credential", () => {
    const out = build([repo("acme/safe", { url: "https://github.com/acme/safe?token=" + FAKE.ghp })]);
    expect(JSON.parse(out.json).repos[0].url).toBe("https://github.com/acme/safe");
  });
});

describe("buildComparisonExport boundaries", () => {
  it("handles an empty repository list", () => {
    const out = build([]);
    expect(out.repoCount).toBe(0);
    expect(parseCsv(out.csv).length).toBe(1);
    expect(JSON.parse(out.json).repos).toEqual([]);
  });

  it("drops a duplicate that only differs in casing", () => {
    const out = build([repo("acme/dup"), repo("ACME/DUP")]);
    expect(out.repoCount).toBe(1);
  });

  it("drops an invalid repository name", () => {
    const out = build([repo("not-a-repo"), repo("bad name/repo"), repo("acme/ok")]);
    expect(out.repoCount).toBe(1);
    expect(JSON.parse(out.json).repos[0].fullName).toBe("acme/ok");
  });

  it("keeps at most maxRepos repositories", () => {
    const many: ComparisonExportRepo[] = [];
    for (let i = 0; i < 12; i += 1) many.push(repo("acme/repo-" + i));
    const out = build(many, { maxRepos: 3 });
    expect(out.repoCount).toBe(3);
  });

  it("writes at most eight repositories by default", () => {
    const many: ComparisonExportRepo[] = [];
    for (let i = 0; i < 12; i += 1) many.push(repo("acme/repo-" + i));
    const out = build(many);
    expect(out.repoCount).toBe(8);
  });

  it("ignores a broken maxRepos value", () => {
    const many: ComparisonExportRepo[] = [];
    for (let i = 0; i < 12; i += 1) many.push(repo("acme/repo-" + i));
    expect(build(many, { maxRepos: Number.NaN }).repoCount).toBe(8);
    expect(build(many, { maxRepos: 0 }).repoCount).toBe(8);
  });

  it("defends against a NaN or negative star count", () => {
    const out = build([repo("acme/odd", { stars: Number.NaN }), repo("acme/neg", { stars: -12 })]);
    const parsed = JSON.parse(out.json);
    expect(parsed.repos[0].stars).toBe(0);
    expect(parsed.repos[1].stars).toBe(0);
  });

  it("renders the same bytes for the same input", () => {
    const first = build(SAMPLE);
    const second = build(SAMPLE);
    expect(first.markdown).toBe(second.markdown);
    expect(first.csv).toBe(second.csv);
    expect(first.json).toBe(second.json);
  });

  it("writes the given generation time", () => {
    const out = build(SAMPLE, { generatedAt: "2030-01-02T03:04:05.000Z" });
    expect(out.markdown).toContain("2030-01-02T03:04:05.000Z");
    expect(JSON.parse(out.json).generatedAt).toBe("2030-01-02T03:04:05.000Z");
  });

  it("truncates a very long description", () => {
    const out = build([repo("acme/long", { description: "x".repeat(600) })]);
    const description = JSON.parse(out.json).repos[0].description;
    expect(description.length).toBeLessThanOrEqual(240);
    expect(description.endsWith("…")).toBe(true);
  });

  it("de-duplicates and caps the topic list", () => {
    const topics: string[] = [];
    for (let i = 0; i < 20; i += 1) topics.push("topic-" + i);
    topics.push("TOPIC-0");
    const out = build([repo("acme/topics", { topics })]);
    const written = JSON.parse(out.json).repos[0].topics;
    expect(written.length).toBe(12);
    expect(written[0]).toBe("topic-0");
    expect(written).not.toContain("TOPIC-0");
  });

  it("keeps a repository without any metadata", () => {
    const out = build([{ fullName: "acme/bare" }]);
    const parsed = JSON.parse(out.json);
    expect(parsed.repoCount).toBe(1);
    expect(parsed.repos[0].url).toBe("https://github.com/acme/bare");
    expect(parsed.repos[0].description).toBe("");
    expect(parsed.repos[0].lastPush).toBe("");
    expect(parsed.repos[0].topics).toEqual([]);
  });

  it("keeps the archived flag", () => {
    const out = build([repo("acme/old", { archived: true })]);
    expect(JSON.parse(out.json).repos[0].archived).toBe(true);
    expect(out.markdown).toContain("Yes");
  });
});

describe("unknown counts", () => {
  const unknown = { fullName: "acme/fresh", license: "MIT" };

  it("leaves out a count nobody knows instead of reporting zero", () => {
    const out = buildComparisonExport([{ ...unknown, stars: 3 }], { locale: "en" });
    expect(out.markdown).toContain("| Stars | 3 |");
    expect(out.markdown).not.toMatch(/Forks|Open issues/);
    expect(JSON.parse(out.json).repos[0]).toMatchObject({ stars: 3, forks: null, openIssues: null });
    expect(out.csv.split("\r\n")[1]).toContain(",MIT,3,,,");
  });

  it("keeps a known zero, and a blank cell next to a known count", () => {
    const out = buildComparisonExport([{ fullName: "acme/known", stars: 0, forks: 0 }, unknown], {
      locale: "en",
    });
    expect(out.markdown).toContain("| Stars | 0 |  |");
    expect(out.markdown).toContain("| Forks | 0 |  |");
    expect(JSON.parse(out.json).summary).toMatchObject({ totalStars: 0, mostStarred: "acme/known" });
  });
});
