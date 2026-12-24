import { describe, expect, it } from "vitest";
import {
  buildLicenseNotices,
  filterLicenseNotices,
  formatLicenseNotices,
  LICENSE_NOTICE_FILENAMES,
  LICENSE_NOTICE_FORMATS,
  LICENSE_NOTICE_MAX_PROJECTS,
  licenseNoticeCautions,
  licenseNoticeGroupName,
  licenseNoticeLabels,
  SECRET_PLACEHOLDER,
  type LicenseNoticeProjectInput,
} from "../src/index.ts";

/** Built from parts, so that no secret scanner mistakes the test for a leak. */
const GITHUB_TOKEN = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const project = (
  fullName: string,
  license?: string | null,
  more: Partial<LicenseNoticeProjectInput> = {},
): LicenseNoticeProjectInput => ({ fullName, license, ...more });
const groupsOf = (...projects: LicenseNoticeProjectInput[]) =>
  buildLicenseNotices(projects).groups.map(({ id, projects: items }) => [id, items.map((p) => p.fullName)]);
/** The group of a single project with this license. */
const read = (license: unknown) =>
  buildLicenseNotices([project("a/b", license as string)]).groups[0]!;
const both = (projects: LicenseNoticeProjectInput[], locale = "en") =>
  LICENSE_NOTICE_FORMATS.map((format) => formatLicenseNotices(buildLicenseNotices(projects), format, locale));

const SAMPLE: LicenseNoticeProjectInput[] = [
  project("zed/tool", "MIT", { description: "Does one thing" }),
  project("facebook/react", "MIT", {
    owner: "Meta",
    description: "The library for web and native user interfaces.",
    homepage: "https://react.dev/?ref=github",
    dependencies: [{ name: "react", versionSpec: "^19.1.0" }, { name: "react-dom" }],
  }),
  project("apache/arrow", "Apache-2.0"),
  project("gnu/bash", "GPL-3.0"),
  project("mongo/db", "SSPL-1.0"),
  project("odd/one", "Homemade-1.0"),
  project("no/license", null),
];
const inventory = buildLicenseNotices(SAMPLE);

describe("licenses", () => {
  it("groups by license, largest first, and keeps the unknown group last", () => {
    expect(groupsOf(...SAMPLE)).toEqual([
      ["MIT", ["facebook/react", "zed/tool"]],
      ["Apache-2.0", ["apache/arrow"]],
      ["GPL-3.0", ["gnu/bash"]],
      ["SSPL-1.0", ["mongo/db"]],
      [null, ["no/license", "odd/one"]],
    ]);
    expect(inventory.summary).toEqual({
      total: 7,
      licenses: 4,
      categories: { permissive: 3, copyleft: 1, unknown: 3 },
      omitted: 0,
      skipped: 0,
      duplicates: 0,
      masked: 0,
    });
    // Also when the unknown group is the largest one.
    expect(groupsOf(project("a/a"), project("a/b"), project("a/c", "ISC")).map(([id]) => id)).toEqual(["ISC", null]);
  });

  it("has the official name and a notice for every common license", () => {
    for (const [id, name, category, kind, words] of [
      ["MIT", "MIT License", "permissive", "text", "Permission is hereby granted, free of charge"],
      ["ISC", "ISC License", "permissive", "text", "with or without fee is hereby granted"],
      ["BSD-2-Clause", 'BSD 2-Clause "Simplified" License', "permissive", "text", "2. Redistributions in binary"],
      ["BSD-3-Clause", 'BSD 3-Clause "New" or "Revised" License', "permissive", "text", "3. Neither the name"],
      ["Apache-2.0", "Apache License 2.0", "permissive", "summary", "NOTICE file"],
      ["MPL-2.0", "Mozilla Public License 2.0", "copyleft", "summary", "Mozilla Public License, v. 2.0"],
      ["GPL-2.0", "GNU General Public License v2.0", "copyleft", "summary", "version 2.0"],
      ["GPL-3.0", "GNU General Public License v3.0", "copyleft", "summary", "corresponding source code"],
      ["LGPL-2.1", "GNU Lesser General Public License v2.1", "copyleft", "summary", "replace the library"],
      ["LGPL-3.0", "GNU Lesser General Public License v3.0", "copyleft", "summary", "version 3.0"],
      ["AGPL-3.0", "GNU Affero General Public License v3.0", "copyleft", "summary", "over a network"],
      ["Unlicense", "The Unlicense", "permissive", "summary", "public domain"],
      ["CC0-1.0", "Creative Commons Zero v1.0 Universal", "permissive", "summary", "waived all copyright"],
    ] as const) {
      const group = read(id);
      expect(group).toMatchObject({ id, name, category, restricted: false, notice: { kind } });
      expect(group.notice!.paragraphs.join("\n"), id).toContain(words);
    }
    expect(read("BSD-2-Clause").notice!.paragraphs.join()).not.toContain("Neither the name");
  });

  it("does not claim more about later versions than the id does", () => {
    const terms = (id: string) => read(id).notice!.paragraphs[0];
    expect(terms("GPL-3.0")).toContain("Each project states whether later versions apply");
    expect(terms("GPL-3.0-only")).toContain("version 3.0 only.");
    expect(terms("GPL-3.0-or-later")).toContain("at your option, any later version.");
    expect(read("GPL-3.0+").id).toBe("GPL-3.0-or-later");
  });

  it("reads other spellings of one license, but never guesses", () => {
    for (const [written, id] of [
      ["mit", "MIT"],
      [" MIT License ", "MIT"],
      ["The MIT License", "MIT"],
      ["Apache 2.0", "Apache-2.0"],
      ["Apache License, Version 2.0", "Apache-2.0"],
      ["GPLv3", "GPL-3.0"],
      ["GNU General Public License v3.0", "GPL-3.0"],
      ["The Unlicense", "Unlicense"],
      ["bsl-1.0", "BSL-1.0"],
    ]) {
      expect(read(written).id, written).toBe(id);
    }
    // Families, near misses and additions could mean something else.
    for (const written of ["BSD", "GPL", "Apache", "BSL", "MIT (modified)", "MIT+", "Apache-3.0", "許可 MIT"]) {
      expect(read(written), written).toMatchObject({ id: null, category: "unknown", notice: null });
      expect(read(written).projects[0]!.reportedLicense, written).toBe(written);
    }
  });

  it("treats placeholders and broken values as missing", () => {
    for (const value of [undefined, null, "", "  ", "NOASSERTION", "none", 42, {}, ["MIT"]]) {
      expect(read(value).projects[0]!.reportedLicense, String(value)).toBeNull();
      expect(read(value).id).toBeNull();
    }
  });

  it("reads expressions with the precedence of SPDX", () => {
    for (const [written, id, category] of [
      ["MIT OR Apache-2.0", "Apache-2.0 OR MIT", "permissive"],
      ["(Apache-2.0 or MIT)", "Apache-2.0 OR MIT", "permissive"],
      ["MIT OR mit", "MIT", "permissive"],
      ["GPL-2.0-only OR MIT", "GPL-2.0-only OR MIT", "permissive"],
      ["MIT AND GPL-3.0", "GPL-3.0 AND MIT", "copyleft"],
      ["MIT AND SSPL-1.0", "MIT AND SSPL-1.0", "unknown"],
      ["GPL-3.0 AND MIT OR EPL-2.0 AND MIT", "EPL-2.0 AND MIT OR GPL-3.0 AND MIT", "copyleft"],
      ["GPL-2.0-only WITH Classpath-exception-2.0", "GPL-2.0-only WITH Classpath-exception-2.0", "copyleft"],
      ["MIT OR Homemade", null, "unknown"],
      ["MIT OR", null, "unknown"],
      ["MIT AND (GPL-3.0 OR ISC)", null, "unknown"],
      ["MIT WITH a`b", null, "unknown"],
    ] as const) {
      expect(read(written), written).toMatchObject({ id, category });
    }
    expect(read("MIT OR Apache-2.0").name).toBe("Apache License 2.0 or MIT License");
  });
});

describe("projects", () => {
  it("skips what is not a plain owner/repo pair and never throws", () => {
    const invalid = [
      "",
      "react",
      "a/b/c",
      "https://github.com/a/b",
      "../etc",
      "a/..",
      "a b/c",
      "a/b)](https://evil.example",
      `acme/${GITHUB_TOKEN}`,
    ].map((name) => project(name, "MIT"));
    const broken = [null, undefined, 7, "a/b", {}, { fullName: 3 }] as unknown as LicenseNoticeProjectInput[];
    const result = buildLicenseNotices([...invalid, ...broken, project(" a/b ", "MIT")]);
    expect(result.summary).toMatchObject({ total: 1, skipped: invalid.length + broken.length });
    expect(result.groups[0]!.projects[0]).toMatchObject({ fullName: "a/b", url: "https://github.com/a/b" });
    expect(buildLicenseNotices(null as never).summary.total).toBe(0);
    expect(buildLicenseNotices({ length: 3 } as never).groups).toEqual([]);
  });

  it("lists a project once and keeps the license only one of its entries has", () => {
    const result = buildLicenseNotices([
      project("Acme/Tool", null, { description: "First" }),
      project("acme/tool", "Homemade"),
      project("ACME/tool", "MIT", { description: "Third" }),
      project("acme/tool", "GPL-3.0"),
    ]);
    expect(result.summary).toMatchObject({ total: 1, duplicates: 3, skipped: 0 });
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toMatchObject({
      id: "MIT",
      projects: [{ fullName: "Acme/Tool", description: "First", reportedLicense: null }],
    });
  });

  it("renders the same bytes for any order of the projects", () => {
    const expected = both(SAMPLE);
    expect(both([...SAMPLE].reverse())).toEqual(expected);
    expect(both([...SAMPLE.slice(3), ...SAMPLE.slice(0, 3)])).toEqual(expected);
  });

  it("counts what does not fit, whatever the order", () => {
    const many = ["c", "a", "b"].map((name) => project(`x/${name}`, "MIT"));
    const result = buildLicenseNotices(many, { maxProjects: 2 });
    expect(result.summary).toMatchObject({ total: 2, omitted: 1 });
    expect(result.groups[0]!.projects.map(({ fullName }) => fullName)).toEqual(["x/a", "x/b"]);
    expect(formatLicenseNotices(result, "text", "en")).toContain("1 more project is left out");
    for (const maxProjects of [-1, NaN, Infinity]) {
      expect(buildLicenseNotices(many, { maxProjects }).summary.total).toBe(3);
    }
    const huge = Array.from({ length: LICENSE_NOTICE_MAX_PROJECTS + 5 }, (_, i) => project(`x/${i}`, "MIT"));
    expect(buildLicenseNotices(huge, { maxProjects: 1e9 }).summary).toMatchObject({ omitted: 5 });
  });
});

describe("documents", () => {
  it("writes Markdown with a summary, cautions, notices and attributions", () => {
    const markdown = formatLicenseNotices(inventory, "markdown", "en");
    expect(markdown.startsWith("# Third-party notices\n\n")).toBe(true);
    expect(markdown).toContain("| MIT License | `MIT` | Permissive | 2 |");
    expect(markdown).toContain("| Unknown license | - | Unknown or other | 2 |");
    expect(markdown).toContain("| **Total** |  |  | 7 |");
    expect(markdown.match(/^## .*/gm)).toEqual([
      "## Summary",
      "## Check before use",
      "## MIT License (`MIT`)",
      "## Apache License 2.0 (`Apache-2.0`)",
      "## GNU General Public License v3.0 (`GPL-3.0`)",
      "## Server Side Public License, v 1 (`SSPL-1.0`)",
      "## Unknown license",
    ]);
    expect(markdown).toContain(
      [
        "- [facebook/react](https://github.com/facebook/react) - The library for web and native user interfaces.",
        "  - Owner: Meta",
        "  - Website: `react.dev`",
        "  - Used as: `react ^19.1.0`, `react-dom`",
        "- [zed/tool](https://github.com/zed/tool) - Does one thing.",
      ].join("\n"),
    );
    expect(markdown).toContain("  - Reported license: `Homemade-1.0`");
    expect(markdown).toContain("  - No license data");
    expect(markdown.endsWith("\n") && !markdown.endsWith("\n\n")).toBe(true);
    expect(markdown).not.toMatch(/undefined|null|NaN|\[object/);
  });

  it("writes the same facts as plain text without markup", () => {
    const text = formatLicenseNotices(inventory, "text", "en");
    expect(text).toContain("MIT License (MIT) - Permissive: 2\n");
    expect(text).toContain("* facebook/react\n  https://github.com/facebook/react\n  The library for web");
    expect(text).toContain("  Used as: react ^19.1.0, react-dom");
    expect(text).not.toMatch(/`|\]\(|^#|\*\*|\\/m);
    // The notices are wrapped for a terminal.
    const notice = text.slice(text.indexOf("Permission is hereby"), text.indexOf("* facebook/react"));
    expect(Math.max(...notice.split("\n").map((line) => line.length))).toBeLessThanOrEqual(78);
    expect(notice.replace(/\s+/g, " ")).toContain(read("MIT").notice!.paragraphs[2]);
  });

  it("says that copyright lines are missing instead of inventing them", () => {
    for (const file of both(SAMPLE)) {
      expect(file.replace(/\s+/g, " ")).toContain("GitHub does not report copyright lines.");
      expect(file).not.toMatch(/©|\(c\)|Copyright \d/i);
    }
  });

  it("sums up what needs a decision", () => {
    const lines = licenseNoticeCautions(inventory, "en");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^1 project has a copyleft license/);
    expect(lines[1]).toMatch(/^1 project has a license that restricts the use/);
    expect(lines[2]).toMatch(/^1 project reports a license that could not be recognized/);
    expect(lines[3]).toMatch(/^1 project has no license data: it is not synced yet/);
    const safe = buildLicenseNotices([project("a/b", "MIT")]);
    expect(licenseNoticeCautions(safe, "en")).toEqual([]);
    expect(formatLicenseNotices(safe, "markdown", "en")).toContain("no copyleft or unknown licenses");
  });

  it("filters by type and says that the file is not complete", () => {
    expect(filterLicenseNotices(inventory, "all")).toBe(inventory);
    const ids = (filter: "permissive" | "copyleft" | "unknown") =>
      filterLicenseNotices(inventory, filter).groups.map(({ id }) => id);
    expect(ids("permissive")).toEqual(["MIT", "Apache-2.0"]);
    expect(ids("copyleft")).toEqual(["GPL-3.0"]);
    expect(ids("unknown")).toEqual(["SSPL-1.0", null]);
    const copyleft = filterLicenseNotices(inventory, "copyleft");
    const markdown = formatLicenseNotices(copyleft, "markdown", "en");
    expect(markdown).toContain("Only the type “Copyleft”: 1 of 7 projects.");
    expect(markdown).not.toContain("facebook/react");
    expect(licenseNoticeCautions(copyleft, "en")).toHaveLength(1);
  });

  it("stays valid without projects", () => {
    for (const file of both([])) {
      expect(file).toContain("There are no projects to list.");
      expect(file).not.toMatch(/Summary|Check before use/);
    }
  });

  it("names the files the way repositories expect", () => {
    expect(LICENSE_NOTICE_FILENAMES).toEqual({
      markdown: "THIRD_PARTY_NOTICES.md",
      text: "THIRD_PARTY_NOTICES.txt",
    });
  });
});

describe("privacy and safety", () => {
  it("never reads personal data, even when it is passed along", () => {
    const read: string[] = [];
    const tracked = new Proxy(
      { ...project("a/b", "MIT"), note: "my private thought", tags: ["secret-project"], collections: ["Private"] },
      {
        get: (target, key) => {
          read.push(String(key));
          return Reflect.get(target, key);
        },
      },
    );
    for (const file of both([tracked])) expect(file).not.toMatch(/private|secret-project/i);
    expect(new Set(read)).toEqual(
      new Set(["fullName", "license", "owner", "description", "homepage", "dependencies"]),
    );
  });

  it("links to nothing but the projects on GitHub", () => {
    const files = both([
      project("a/b", "https://evil.example/license", {
        owner: "Ann www.evil.example",
        description:
          "Docs at https://evil.example/a?t=1, mail me@evil.example or see www.evil.example. [x](javascript://evil.example)",
        homepage: "https://docs.example.org/private/path?token=abc",
        dependencies: [{ name: "pkg", versionSpec: "https://evil.example/pkg.tgz" }],
      }),
    ]);
    for (const file of files) {
      expect(file).not.toMatch(/evil/i);
      expect(file.match(/[a-z]+:\/\/[^\s)]*/gi)).toEqual(["https://github.com/a/b"]);
      expect(file).toContain("docs.example.org");
      expect(file).not.toContain("private/path");
      expect(file).toContain("Docs at …, mail … or see …");
      // It reported something, only nothing that may be repeated.
      expect(file).toMatch(/Reported license: `?…/);
    }
  });

  it("finds addresses in the middle of other text", () => {
    const describe = (description: string) =>
      buildLicenseNotices([project("a/b", "MIT", { description })]).groups[0]!.projects[0]!.description;
    for (const [written, kept] of [
      ["請見https://evil.example/x。謝謝", "請見…。謝謝"],
      ["Docs (https://evil.example), ok", "Docs (…), ok"],
      ["see 1https://evil.example now", "see … now"],
      ["git+ssh://git@evil.example/x.git works", "… works"],
      ["mailto:me@evil.example or a.b+c@evil.example", "… or …"],
      ["https://evil.example", ""],
      ["C++: fast, a:b and @scope/pkg stay", "C++: fast, a:b and @scope/pkg stay"],
    ]) {
      expect(describe(written!), written).toBe(kept);
    }
  });

  it("names a homepage by its host and refuses unusual ones", () => {
    const host = (homepage: unknown) =>
      buildLicenseNotices([project("a/b", "MIT", { homepage: homepage as string })]).groups[0]!.projects[0]!.homepage;
    expect(host("http://www.Example.com:8080/x")).toBe("example.com");
    expect(host(" https://例え.jp/ ")).toBe("xn--r8jz45g.jp");
    for (const value of [
      "example.com",
      "javascript:alert(1)",
      "https://user:pass@example.com",
      "https://localhost/",
      "http://192.168.0.1/",
      "http://[::1]/",
      "https://github.com/a/b",
      `https://example.com/${"x".repeat(600)}`,
      `https://${"a1b2".repeat(10)}.example.com/`,
      "https://",
      5,
      null,
    ]) {
      expect(host(value), String(value)).toBeNull();
    }
  });

  it("masks credentials everywhere and says so", () => {
    const leaky = project("a/b", GITHUB_TOKEN, {
      owner: `Ann ${GITHUB_TOKEN}`,
      description: `Uses ${GITHUB_TOKEN} for tests`,
      homepage: `https://${GITHUB_TOKEN.slice(4).toLowerCase()}.example.com`,
      dependencies: [{ name: GITHUB_TOKEN }, { name: "ok", versionSpec: GITHUB_TOKEN }],
    });
    const result = buildLicenseNotices([leaky]);
    expect(result.summary.masked).toBe(5);
    expect(result.groups[0]!.projects[0]).toMatchObject({
      owner: null,
      description: `Uses ${SECRET_PLACEHOLDER} for tests`,
      dependencies: ["ok"],
      reportedLicense: "…",
    });
    for (const file of both([leaky])) {
      expect(file).not.toContain(GITHUB_TOKEN.slice(4));
      expect(file).toContain("5 suspected credentials masked.");
    }
  });

  it("keeps hostile text from becoming markup", () => {
    const [markdown] = both([
      project("a/b", "`x` | <b>", {
        owner: "| # Owner <i>",
        description: "</pre><script>alert(1)</script>\n# Heading | `code` **bold** \u202e reversed",
        dependencies: [{ name: "a`b", versionSpec: "`|" }],
      }),
    ]);
    expect(markdown).not.toMatch(/(?<!\\)<(?:script|i>)/);
    expect(markdown).not.toMatch(/^# Heading/m);
    expect(markdown).not.toContain("\u202e");
    expect(markdown).toContain("`a'b '|`");
    expect(markdown).toContain("Reported license: `'x' | <b>`");
    // Code spans stay closed.
    expect(markdown!.split("`").length % 2).toBe(1);
  });

  it("shortens long text", () => {
    const { description, dependencies } = buildLicenseNotices([
      project("a/b", "MIT", {
        description: "word ".repeat(500),
        dependencies: Array.from({ length: 50 }, (_, i) => ({ name: `pkg-${i}` })),
      }),
    ]).groups[0]!.projects[0]!;
    expect(Array.from(description).length).toBeLessThanOrEqual(240);
    expect(dependencies).toHaveLength(5);
    expect(read("x".repeat(5000)).projects[0]!.reportedLicense!.length).toBeLessThanOrEqual(80);
  });
});

describe("languages", () => {
  it("writes headings in five languages and keeps the notices in English", () => {
    const files = LOCALES.map((locale) => {
      const file = formatLicenseNotices(inventory, "markdown", locale);
      const labels = licenseNoticeLabels(locale);
      expect(file.startsWith(`# ${labels.title}\n`)).toBe(true);
      for (const part of [labels.summary, labels.caution, labels.unknownGroup]) expect(file).toContain(`## ${part}`);
      expect(file).toContain(read("Apache-2.0").notice!.paragraphs[1]);
      expect(licenseNoticeCautions(inventory, locale)).toHaveLength(4);
      return file;
    });
    expect(new Set(files).size).toBe(LOCALES.length);
  });

  it("has every label in every language", () => {
    const flat = (value: object, path = ""): string[] =>
      Object.entries(value).flatMap(([key, item]) =>
        typeof item === "object" ? flat(item as object, `${path}${key}.`) : [`${path}${key}`],
      );
    const keys = flat(licenseNoticeLabels("en")).sort();
    for (const locale of LOCALES) expect(flat(licenseNoticeLabels(locale)).sort()).toEqual(keys);
  });

  it("falls back to English and understands other tags", () => {
    for (const locale of ["fr", "", undefined, null, "xx-YY"]) {
      expect(licenseNoticeLabels(locale)).toBe(licenseNoticeLabels("en"));
    }
    expect(licenseNoticeLabels("zh-Hant-HK")).toBe(licenseNoticeLabels("zh-TW"));
    expect(licenseNoticeLabels("ko-KR")).toBe(licenseNoticeLabels("ko"));
    expect(licenseNoticeGroupName({ id: null, name: "" }, "ja")).toBe("不明なライセンス");
    expect(licenseNoticeGroupName({ id: "MIT", name: "MIT License" }, "ja")).toBe("MIT License");
  });
});

describe("performance", () => {
  const IDS = ["MIT", "Apache-2.0", "GPL-3.0", "BSD-3-Clause", "MIT OR Apache-2.0", "Homemade", null, "ISC"];
  const LARGE = Array.from({ length: 5000 }, (_, i) =>
    project(`owner${i % 700}/repository-${i}`, IDS[i % IDS.length], {
      description: `A reasonably long description of what this project does, with a link to https://docs.example/${i} and more`,
      homepage: `https://project-${i}.example.com/docs`,
      dependencies: [{ name: `package-${i}`, versionSpec: "^1.2.3" }],
    }),
  );

  it.each(LICENSE_NOTICE_FORMATS)("turns 5,000 projects into a %s file within 250 ms", (format) => {
    // One undisturbed run is enough: the budget is about this code, not about a busy machine.
    let best = Infinity;
    for (let run = 0; run < 20 && best >= 250; run++) {
      const started = performance.now();
      const result = buildLicenseNotices(LARGE);
      formatLicenseNotices(result, format, "en");
      best = Math.min(best, performance.now() - started);
      expect(result.summary.total).toBe(5000);
    }
    expect(best).toBeLessThan(250);
  });

  it("stays fast on hostile text", () => {
    const started = performance.now();
    for (const unit of ["a", "a.", "://", "a@", "www.", "`", " OR ", " WITH ", "(", "-----BEGIN PRIVATE KEY-----"]) {
      const value = unit.repeat(20_000 / unit.length);
      both([project("a/b", value, { owner: value, description: value, homepage: value, dependencies: [{ name: value }] })]);
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
