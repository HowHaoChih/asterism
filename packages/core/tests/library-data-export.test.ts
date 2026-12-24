import { describe, expect, it } from "vitest";
import {
  buildLibraryDataExport,
  formatLibraryDataCsv,
  formatLibraryDataExport,
  formatLibraryDataJson,
  LIBRARY_DATA_CSV_BOM,
  LIBRARY_DATA_FIELDS,
  LIBRARY_DATA_FORMATS,
  LIBRARY_DATA_MAX_REPOSITORIES,
  LIBRARY_DATA_PRESETS,
  libraryDataFields,
  libraryDataFilename,
  libraryDataLabels,
  libraryDataSummaryLines,
  parseStarImport,
  type LibraryDataExport,
  type LibraryDataField,
  type LibraryDataFormat,
  type LibraryDataOptions,
  type LibraryDataRecord,
} from "../src/index.ts";

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

/** Put together at run time, so that no credential-shaped text is in the repository. */
const TOKEN = ["gh", "p_", "a1B2".repeat(9)].join("");

const REACT: LibraryDataRecord = {
  fullName: "facebook/react",
  description: 'The library for web and "native" interfaces, by many',
  language: "JavaScript",
  topics: ["ui", "frontend"],
  license: "MIT",
  stars: 240_000,
  forks: 49_000,
  archived: false,
  pushedAt: "2026-12-20T10:20:30Z",
  starredAt: "2024-02-29T23:30:00+08:00",
  keptAt: "2026-01-02",
  note: "my private thought",
};
const BARE: LibraryDataRecord = { fullName: "a/bare" };

const build = (record: Partial<LibraryDataRecord>, options?: LibraryDataOptions) =>
  buildLibraryDataExport([{ fullName: "a/b", ...record }], options);
const only = (field: LibraryDataField) => ({ fields: [field] });
const value = (record: Partial<LibraryDataRecord>, field: LibraryDataField) =>
  build(record, only(field)).rows[0]![field];
const both = (data: LibraryDataExport) => LIBRARY_DATA_FORMATS.map((format) => formatLibraryDataExport(data, format));

/** A strict reader of RFC 4180: it throws on anything the standard does not allow. */
function parseCsv(csv: string): string[][] {
  const rows: string[][] = [[]];
  let rest = csv;
  while (rest) {
    const cell = /^(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/.exec(rest);
    if (!cell) throw new Error(`Not RFC 4180: ${rest.slice(0, 80)}`);
    rows.at(-1)!.push(cell[1] === undefined ? cell[2]! : cell[1].replaceAll('""', '"'));
    rest = rest.slice(cell[0].length);
    if (cell[3] === "\r\n" && rest) rows.push([]);
  }
  return rows;
}
/** The one cell next to the name. */
const cell = (record: Partial<LibraryDataRecord>, field: LibraryDataField = "description") =>
  parseCsv(formatLibraryDataCsv(build(record, only(field))))[1]![1];

describe("columns", () => {
  it("has every field by default, and no notes", () => {
    const data = buildLibraryDataExport([REACT]);
    expect(data.columns).toEqual([...LIBRARY_DATA_FIELDS]);
    expect(Object.keys(data.rows[0]!)).toEqual(data.columns);
    for (const file of both(data)) expect(file).not.toMatch(/note|private thought/);
  });

  it("keeps one order, always has the name and ignores unknown fields", () => {
    expect(libraryDataFields(["stars", "url"])).toEqual(["fullName", "url", "stars"]);
    expect(libraryDataFields([])).toEqual(["fullName"]);
    expect(libraryDataFields(["stars", "stars", "nope" as LibraryDataField])).toEqual(["fullName", "stars"]);
    expect(both(buildLibraryDataExport([REACT], { fields: ["stars", "language"] }))).toEqual(
      both(buildLibraryDataExport([REACT], { fields: ["language", "stars"] })),
    );
  });

  it("offers presets in the order of the columns", () => {
    for (const fields of Object.values(LIBRARY_DATA_PRESETS)) expect(libraryDataFields(fields)).toEqual([...fields]);
  });

  it("adds notes only through the switch, as the last column", () => {
    const named = buildLibraryDataExport([REACT], { fields: ["note" as LibraryDataField, "stars"] });
    expect(named.columns).toEqual(["fullName", "stars"]);
    const truthy = buildLibraryDataExport([REACT], { includeNotes: "yes" as unknown as boolean });
    expect(truthy.columns).not.toContain("note");

    const data = buildLibraryDataExport([REACT, BARE], { fields: ["stars"], includeNotes: true });
    expect(data.columns).toEqual(["fullName", "stars", "note"]);
    expect(data.rows.map((row) => row.note)).toEqual([null, "my private thought"]);
    expect(data.summary.notes).toBe(1);
  });
});

describe("CSV", () => {
  it("writes a header, CRLF line ends and quotes where they are needed", () => {
    expect(formatLibraryDataCsv(buildLibraryDataExport([REACT, BARE]))).toBe(
      [
        "fullName,url,description,language,topics,license,stars,forks,archived,pushedAt,starredAt,keptAt",
        "a/bare,https://github.com/a/bare,,,,,,,,,,",
        "facebook/react,https://github.com/facebook/react," +
          '"The library for web and ""native"" interfaces, by many",JavaScript,"ui, frontend",MIT,240000,49000,' +
          "false,2026-12-20T10:20:30Z,2024-02-29T15:30:00Z,2026-01-02T00:00:00Z",
        "",
      ].join("\r\n"),
    );
  });

  it("keeps the line breaks and the indentation of a note inside one cell", () => {
    const note = 'First, "quoted"\r\n  - indented\rthird\n\n\n\nlast  ';
    const data = build({ note }, { fields: [], includeNotes: true });
    const clean = 'First, "quoted"\n  - indented\nthird\n\nlast';
    expect(parseCsv(formatLibraryDataCsv(data))).toEqual([
      ["fullName", "note"],
      ["a/b", clean],
    ]);
    expect(JSON.parse(formatLibraryDataJson(data)).repositories[0].note).toBe(clean);
  });

  it("cleans the spaces of a note, whether or not it needs the credential rules", () => {
    for (const mark of ["", " a: b"]) {
      const note = `one  \t two${mark}\t\u00a0\n\n \n  - x\u00a0y\n\tz `;
      expect(build({ note }, { includeNotes: true }).rows[0]!.note).toBe(`one two${mark}\n\n  - x y\n\tz`);
    }
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", '=HYPERLINK("https://evil.example","x")', "＝1+1", "＋1", "－1", "＠a"])(
    "does not let %s start a formula",
    (text) => {
      expect(cell({ description: text })).toBe(`'${text}`);
      expect(cell({ description: ` \t\r\n${text}` })).toBe(`'${text}`);
      expect(cell({ description: `\u200b\u0000${text}` })).toBe(`'${text}`);
      expect(cell({ language: text }, "language")).toBe(`'${text}`);
      expect(cell({ license: text }, "license")).toBe(`'${text}`);
      // A comma would start the next topic.
      expect(cell({ topics: [text] }, "topics")).toBe(`'${text.replace(",", " ")}`);
      const note = build({ note: `\n${text}\nmore` }, { includeNotes: true });
      expect(parseCsv(formatLibraryDataCsv(note))[1]!.at(-1)).toBe(`'${text}\nmore`);
      // JSON has no formulas, so the text stays as it is.
      expect(value({ description: text }, "description")).toBe(text);
    },
  );

  it("leaves harmless text alone", () => {
    for (const text of ["a = b", "C++", "e-mail @ work", "'quoted'", "100%"]) expect(cell({ description: text })).toBe(text);
  });

  it("quotes semicolons, which some countries use as the separator", () => {
    expect(formatLibraryDataCsv(build({ description: "one; two" }, only("description")))).toContain('"one; two"');
  });

  it("has only the header for an empty library", () => {
    expect(formatLibraryDataCsv(buildLibraryDataExport([], only("stars")))).toBe("fullName,stars\r\n");
  });
});

describe("JSON", () => {
  it("is versioned, and has the same keys in the same order in every row", () => {
    const data = buildLibraryDataExport([REACT, BARE]);
    const text = formatLibraryDataJson(data);
    const file = JSON.parse(text);
    expect(text.endsWith("}\n")).toBe(true);
    expect(Object.keys(file)).toEqual(["schema", "version", "columns", "count", "omitted", "repositories"]);
    expect(file).toMatchObject({ schema: "asterism.library-export", version: 1, count: 2, omitted: 0 });
    for (const row of file.repositories) expect(Object.keys(row)).toEqual(file.columns);
    expect(file.repositories[1]).toEqual({
      fullName: "facebook/react",
      url: "https://github.com/facebook/react",
      description: REACT.description,
      language: "JavaScript",
      topics: ["ui", "frontend"],
      license: "MIT",
      stars: 240_000,
      forks: 49_000,
      archived: false,
      pushedAt: "2026-12-20T10:20:30Z",
      starredAt: "2024-02-29T15:30:00Z",
      keptAt: "2026-01-02T00:00:00Z",
    });
  });

  it("says null for what is unknown", () => {
    const [row] = JSON.parse(formatLibraryDataJson(buildLibraryDataExport([BARE]))).repositories;
    const { fullName, url, topics, ...unknown } = row;
    expect([fullName, url, topics]).toEqual(["a/bare", "https://github.com/a/bare", []]);
    expect(Object.keys(unknown)).toHaveLength(9);
    expect(Object.values(unknown).every((item) => item === null)).toBe(true);
  });

  it("stays valid for an empty library", () => {
    expect(JSON.parse(formatLibraryDataJson(buildLibraryDataExport([])))).toMatchObject({ count: 0, repositories: [] });
  });
});

describe("determinism", () => {
  it("writes the same bytes for any order of the input, and does not change it", () => {
    const records = [REACT, BARE, { fullName: "Zed/zed" }, { fullName: "B/x" }, { fullName: "a/_" }].map((item) =>
      Object.freeze({ ...item }),
    );
    const files = both(buildLibraryDataExport(Object.freeze([...records])));
    expect(both(buildLibraryDataExport([...records].reverse()))).toEqual(files);
    expect(buildLibraryDataExport(records).rows.map((row) => row.fullName)).toEqual([
      "a/_",
      "a/bare",
      "B/x",
      "facebook/react",
      "Zed/zed",
    ]);
  });
});

describe("malformed data", () => {
  it("skips entries without a valid owner/name and never links anywhere else", () => {
    const names = [
      "",
      "react",
      "a/b/c",
      "../etc/passwd",
      "a/..",
      "a b/c",
      "https://evil.example/a/b",
      "javascript:alert(1)",
      "-a/b",
      "a/b?x=1",
      "a/b\n",
      `a/${TOKEN}`,
      42,
      null,
    ];
    const data = buildLibraryDataExport([
      ...names.map((fullName) => ({ fullName, htmlUrl: "https://evil.example" }) as unknown as LibraryDataRecord),
      null as unknown as LibraryDataRecord,
      undefined as unknown as LibraryDataRecord,
    ]);
    // A line break around a name is only whitespace.
    expect(data.rows.map((row) => row.url)).toEqual(["https://github.com/a/b"]);
    expect(data.summary.skipped).toBe(names.length + 1);
    for (const file of both(data)) expect(file).not.toMatch(/evil|javascript|passwd/);
  });

  it("merges duplicates without regard to case, and only fills gaps", () => {
    const data = buildLibraryDataExport([
      { fullName: "Acme/Tool", stars: 5, topics: [] },
      { fullName: "acme/tool", stars: 9, language: "Go", topics: ["cli"], archived: false },
      { fullName: "ACME/TOOL", language: "Rust", archived: true },
    ]);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).toMatchObject({
      fullName: "Acme/Tool",
      url: "https://github.com/Acme/Tool",
      stars: 5,
      language: "Go",
      topics: ["cli"],
      archived: false,
    });
    expect(data.summary.duplicates).toBe(2);
  });

  it.each([
    ["2024-02-29", "2024-02-29T00:00:00Z"],
    ["2024-02-29T10:00Z", "2024-02-29T10:00:00Z"],
    ["2024-12-31T23:59:59.987-01:00", "2025-01-01T00:59:59Z"],
    [" 2024-01-01T00:00:00Z ", "2024-01-01T00:00:00Z"],
    ["2000-02-29", "2000-02-29T00:00:00Z"],
    ["1970-01-01T00:00:01Z", "1970-01-01T00:00:01Z"],
  ])("reads the date %s", (input, output) => {
    expect(value({ starredAt: input }, "starredAt")).toBe(output);
  });

  it.each([
    "yesterday",
    "2023-02-29",
    "2100-02-29",
    "2024-01-00",
    "2024-01-32",
    "2024-02-30T00:00:00Z",
    "2024-04-31",
    "2024-13-01",
    "2024-00-10",
    "2024-01-01T25:00:00Z",
    // Without a zone, the moment would depend on this machine.
    "2024-01-01T10:00:00",
    "01/02/2024",
    "1970-01-01T00:00:00Z",
    "0001-01-01T00:00:00Z",
    "1970-01-01T01:00:00+01:00",
    "1970-01-01T01:00:00+02:00",
    1_700_000_000,
    {},
  ])("leaves the invalid date %s empty and counts it", (input) => {
    const data = build({ pushedAt: input as string }, only("pushedAt"));
    expect(data.rows[0]!.pushedAt).toBeNull();
    expect(data.summary.invalid).toBe(1);
  });

  it("does not count a missing date or number as invalid", () => {
    expect(build({ pushedAt: "", starredAt: null, stars: null }).summary.invalid).toBe(0);
  });

  it("leaves impossible counts empty and keeps zero", () => {
    for (const stars of [NaN, Infinity, -1, 1.5, "12", {}]) {
      const data = build({ stars: stars as number }, only("stars"));
      expect(data.rows[0]!.stars).toBeNull();
      expect(data.summary.invalid).toBe(1);
    }
    expect(cell({ stars: 0 }, "stars")).toBe("0");
    expect(Object.is(value({ forks: -0 }, "forks"), 0)).toBe(true);
  });

  it("ignores values of the wrong type", () => {
    const data = build(
      { description: 5, language: [], topics: "ui", license: {}, archived: "yes", note: 7 } as never,
      { includeNotes: true },
    );
    const { fullName: _name, url: _url, topics, ...rest } = data.rows[0]!;
    expect(topics).toEqual([]);
    expect(Object.values(rest).every((item) => item === null)).toBe(true);
    expect(buildLibraryDataExport(null as never).rows).toEqual([]);
  });

  it("cleans topics so that a cell can be split again", () => {
    expect(value({ topics: ["ui", "a,b;c", "ui", "", 3 as never, " cli "] }, "topics")).toEqual(["ui", "a b c", "cli"]);
    const many = Array.from({ length: 200 }, (_, i) => `t${i}`);
    expect(value({ topics: many }, "topics")).toHaveLength(50);
  });

  it("does not take a missing license for one", () => {
    for (const license of ["NOASSERTION", "NONE", " "]) expect(value({ license }, "license")).toBeNull();
  });

  it("removes hidden characters and halves of surrogate pairs", () => {
    expect(value({ description: "a\u202eb\ud800c\u0007 \u2028d 👩‍💻" }, "description")).toBe("abc d 👩‍💻");
  });
});

describe("credentials", () => {
  it("replaces them in every text, in both formats", () => {
    const data = build(
      {
        description: `Use ${TOKEN} now`,
        language: TOKEN,
        license: TOKEN,
        topics: ["ok", TOKEN],
        note: [
          "password:",
          "hunter2000",
          "-----BEGIN PRIVATE KEY-----",
          "c2VjcmV0",
          "-----END PRIVATE KEY-----",
          `split ${TOKEN.slice(0, 12)}\u200b${TOKEN.slice(12)}`,
          "https://user:pa55word@example.com",
        ].join("\n"),
      },
      { includeNotes: true },
    );
    for (const file of both(data)) {
      expect(file).toContain("Use [redacted-secret] now");
      expect(file).not.toMatch(/a1B2|hunter2000|c2VjcmV0|pa55word/);
    }
    // A name that is only a placeholder says nothing.
    expect(data.rows[0]).toMatchObject({ language: null, license: null, topics: ["ok"] });
    expect(data.summary.masked).toBeGreaterThanOrEqual(7);
  });

  it("replaces before it shortens, so that no half of a token is left", () => {
    const data = build({ description: `${"x ".repeat(4990)}${TOKEN}` }, only("description"));
    expect(data.rows[0]!.description).not.toContain(TOKEN.slice(0, 8));
  });
});

describe("limits", () => {
  it("leaves out what exceeds the limit and says so", () => {
    const records = ["c", "a", "b"].map((name) => ({ fullName: `x/${name}` }));
    const data = buildLibraryDataExport(records, { maxRepositories: 2 });
    expect(data.rows.map((row) => row.fullName)).toEqual(["x/a", "x/b"]);
    expect(data.summary).toMatchObject({ repositories: 2, omitted: 1 });
    expect(JSON.parse(formatLibraryDataJson(data))).toMatchObject({ count: 2, omitted: 1 });

    const many = Array.from({ length: LIBRARY_DATA_MAX_REPOSITORIES + 5 }, (_, i) => ({ fullName: `x/r${i}` }));
    for (const maxRepositories of [undefined, Infinity, NaN, -1]) {
      expect(buildLibraryDataExport(many, { fields: [], maxRepositories }).summary.omitted).toBe(5);
    }
  });

  it("shortens only extreme texts, and counts them", () => {
    const usual = build({ description: "x ".repeat(3000) });
    expect(usual.summary.shortened).toBe(0);
    const long = build({ description: "字".repeat(11_000), note: "n ".repeat(9000) }, { includeNotes: true });
    expect(Array.from(long.rows[0]!.description as string)).toHaveLength(10_000);
    expect((long.rows[0]!.note as string).length).toBeLessThanOrEqual(10_000);
    expect(long.summary.shortened).toBe(2);
  });
});

describe("other programs", () => {
  it("can be imported again by Asterism, in both formats", () => {
    const data = buildLibraryDataExport([REACT, BARE], { includeNotes: true });
    for (const file of [...both(data), LIBRARY_DATA_CSV_BOM + formatLibraryDataCsv(data)]) {
      const { entries, skippedCount } = parseStarImport(file);
      expect(skippedCount).toBe(0);
      expect(entries.map((entry) => entry.fullName).sort()).toEqual(["a/bare", "facebook/react"]);
      const react = entries.find((entry) => entry.fullName === "facebook/react")!;
      expect(react.tags).toEqual(["ui", "frontend"]);
      expect(react.note).toBe("my private thought");
    }
  });

  it("names the file by its day", () => {
    const day = new Date(2026, 0, 9, 23, 59);
    expect(libraryDataFilename("csv", day)).toBe("asterism-stars-20260109.csv");
    expect(libraryDataFilename("json", day)).toBe("asterism-stars-20260109.json");
    expect(libraryDataFilename("csv", new Date(NaN))).toBe("asterism-stars.csv");
  });
});

describe("languages", () => {
  it("has every label in every language", () => {
    const flat = (item: object, path = ""): string[] =>
      Object.entries(item).flatMap(([key, child]) =>
        typeof child === "object" ? flat(child as object, `${path}${key}.`) : [`${path}${key}`],
      );
    const keys = flat(libraryDataLabels("en"));
    for (const locale of LOCALES) expect(flat(libraryDataLabels(locale))).toEqual(keys);
    expect(Object.keys(libraryDataLabels("en").columns)).toEqual([...LIBRARY_DATA_FIELDS, "note"]);
  });

  it("falls back to English and understands other tags", () => {
    for (const locale of ["fr", "", undefined, null]) expect(libraryDataLabels(locale)).toBe(libraryDataLabels("en"));
    expect(libraryDataLabels("zh-Hant-HK")).toBe(libraryDataLabels("zh-TW"));
    expect(libraryDataLabels("ja-JP")).toBe(libraryDataLabels("ja"));
  });

  it("sums up the file, and only mentions what happened", () => {
    expect(libraryDataSummaryLines(buildLibraryDataExport([BARE], only("url")), "en")).toEqual([
      "1 repository, 2 columns.",
    ]);
    const data = buildLibraryDataExport(
      [
        { ...REACT, note: `${TOKEN} ${"n ".repeat(9000)}`, stars: -1 },
        REACT,
        { fullName: "nope" },
        BARE,
      ],
      { maxRepositories: 1, includeNotes: true },
    );
    // The limit keeps `a/bare`.
    expect(libraryDataSummaryLines(data, "en")).toEqual([
      "1 repository, 13 columns.",
      "1 repository is left out, because one file has a limit.",
      "Skipped 1 entry without a valid name.",
      "Merged 1 duplicate.",
    ]);
    const all: LibraryDataExport = {
      ...data,
      summary: { repositories: 2, notes: 2, omitted: 2, skipped: 2, duplicates: 2, invalid: 2, shortened: 2, masked: 2 },
    };
    const lines = LOCALES.map((locale) => libraryDataSummaryLines(all, locale));
    for (const item of lines) {
      expect(item).toHaveLength(8);
      for (const line of item) expect(line).toContain("2");
    }
    expect(new Set(lines.flat()).size).toBe(8 * LOCALES.length);
  });
});

describe("performance", () => {
  const LARGE: LibraryDataRecord[] = Array.from({ length: 5000 }, (_, i) => ({
    fullName: `owner${i % 700}/repository-${i}`,
    description: `A reasonably long description, with "quotes" and a link to https://docs.example/${i} and more`,
    language: ["TypeScript", "Rust", "Go"][i % 3]!,
    topics: ["cli", "tooling", `topic-${i % 900}`, "developer-tools"],
    license: ["MIT", "Apache-2.0", null][i % 3]!,
    stars: i * 7,
    forks: i,
    archived: i % 40 === 0,
    pushedAt: "2026-12-20T10:20:30Z",
    starredAt: "2024-02-29T23:30:00Z",
    keptAt: "2026-01-02T03:04:05.678Z",
    note: `Remember to compare this one with number ${i + 1}\nand write down the result`,
  }));

  /** One undisturbed run is enough: the budget is about this code, not about a busy machine. */
  const expectWithin = (budget: number, format: LibraryDataFormat, includeNotes: boolean) => {
    let best = Infinity;
    for (let run = 0; run < 20 && best >= budget; run++) {
      const started = performance.now();
      const data = buildLibraryDataExport(LARGE, { includeNotes });
      formatLibraryDataExport(data, format);
      best = Math.min(best, performance.now() - started);
      expect(data.summary).toMatchObject({ repositories: 5000, notes: includeNotes ? 5000 : 0, invalid: 0 });
    }
    expect(best).toBeLessThan(budget);
  };

  it.each(LIBRARY_DATA_FORMATS)("turns 5,000 repositories into %s within 250 ms", (format) =>
    expectWithin(250, format, false),
  );

  it.each(LIBRARY_DATA_FORMATS)("needs a little longer for %s when each of them has a note", (format) =>
    expectWithin(500, format, true),
  );

  it("stays fast on hostile text", () => {
    const started = performance.now();
    for (const unit of ["a", "a.", "://", "=", '"', "\n", " \n", "\t", " ", "eyJ-", "-----BEGIN PRIVATE KEY-----"]) {
      const text = unit.repeat(20_000 / unit.length);
      both(
        build(
          { description: text, language: text, license: text, topics: [text], note: text, pushedAt: text, fullName: text },
          { includeNotes: true },
        ),
      );
      both(build({ description: text, language: text, topics: [text], note: text, keptAt: text }, { includeNotes: true }));
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
