import { describe, expect, it } from "vitest";
import {
  buildSbomInventory,
  formatSbom,
  formatSbomCycloneDx,
  formatSbomMarkdown,
  formatSbomSpdx,
  matchManifestAgainstLibrary,
  readManifestProject,
  SBOM_FORMATS,
  SBOM_MAX_COMPONENTS,
  sbomDependenciesFromReport,
  sbomFilename,
  sbomLabels,
  sbomNotes,
  SECRET_PLACEHOLDER,
  type SbomComponent,
  type SbomDependencyInput,
  type SbomInventory,
} from "../src/index.ts";

/** Built from parts, so that no secret scanner mistakes the test for a leak. */
const GITHUB_TOKEN = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"];

const npm = (name: string, versionSpec?: string, more: Partial<SbomDependencyInput> = {}) =>
  ({ name, versionSpec, ecosystem: "npm", section: "dependencies", ...more }) as SbomDependencyInput;
const only = (...dependencies: SbomDependencyInput[]): SbomComponent => {
  const { components } = buildSbomInventory(dependencies);
  expect(components).toHaveLength(1);
  return components[0];
};
const react = {
  fullName: "facebook/react",
  license: "MIT",
  repositoryUrl: "https://github.com/facebook/react",
};

const sample: SbomDependencyInput[] = [
  npm("vitest", "~5.1.0", { section: "devDependencies" }),
  npm("react", "19.1.0", { library: react }),
  npm("request", "^2.88.0", {
    library: {
      fullName: "request/request",
      license: "apache-2.0",
      archived: true,
      repositoryUrl: "https://github.com/request/request",
    },
  }),
  npm("zod", "^3 || ^4", { section: "peerDependencies" }),
  npm("fsevents", "2.3.3", { section: "optionalDependencies" }),
];
const inventory = buildSbomInventory(sample, { projectName: "demo", projectVersion: "1.2.0" });
const parse = (value: SbomInventory) => JSON.parse(formatSbomCycloneDx(value));

describe("inventory", () => {
  it("counts scopes, exact versions, licenses and archived projects", () => {
    expect(inventory.components.map(({ name }) => name)).toEqual([
      "react",
      "request",
      "zod",
      "fsevents",
      "vitest",
    ]);
    expect(inventory.summary).toEqual({
      total: 5,
      scopes: { runtime: 2, peer: 1, optional: 1, development: 1 },
      pinned: 2,
      licenses: [
        { license: "Apache-2.0", count: 1 },
        { license: "MIT", count: 1 },
      ],
      unknownLicense: 3,
      archived: 1,
      omitted: 0,
      skipped: 0,
      masked: 0,
    });
  });

  it("never turns a range into a version", () => {
    for (const [ecosystem, spec, version] of [
      ["npm", "1.2.3", "1.2.3"],
      ["npm", "=1.2.3-rc.1+build", "1.2.3-rc.1+build"],
      ["npm", "^1.2.3", null],
      ["npm", "1.2.x", null],
      ["npm", "latest", null],
      ["cargo", "=1.35.0", "1.35.0"],
      ["cargo", "1.35.0", null],
      ["python", "==2.0", "2.0"],
      ["python", "==2.*", null],
      ["python", ">=2.0,<3", null],
      ["go", "v1.9.1", "v1.9.1"],
      ["unknown", "1.0.0", null],
    ] as const) {
      const item = only({ name: "pkg", versionSpec: spec, ecosystem });
      expect([spec, item.version, item.constraint]).toEqual([spec, version, version ? null : spec]);
    }
  });

  it("writes package URLs by the rules of each registry", () => {
    const purl = (name: string, ecosystem: SbomDependencyInput["ecosystem"], versionSpec?: string) =>
      only({ name, ecosystem, versionSpec }).purl;
    expect(purl("@Vitejs/plugin-react", "npm", "6.0.0")).toBe("pkg:npm/%40vitejs/plugin-react@6.0.0");
    expect(purl("react", "npm", "^19.0.0")).toBe("pkg:npm/react");
    expect(purl("Flask_Login", "python", "==0.6.3")).toBe("pkg:pypi/flask-login@0.6.3");
    expect(purl("serde_json", "cargo", "=1.0.1")).toBe("pkg:cargo/serde_json@1.0.1");
    expect(purl("github.com/Azure/go-autorest", "go", "v14.2.0+incompatible")).toBe(
      "pkg:golang/github.com/azure/go-autorest@v14.2.0%2Bincompatible",
    );
    expect(purl("anything", "unknown", "1.0.0")).toBeNull();
    expect(purl("not a package", "npm", "1.0.0")).toBeNull();
  });

  it("does not claim a registry for GitHub, local and remote sources", () => {
    expect(only(npm("target", "github:Acme/target#v1.2"))).toMatchObject({
      purl: "pkg:github/acme/target@v1.2",
      version: "v1.2",
    });
    expect(only(npm("target", "acme/target#main"))).toMatchObject({
      purl: "pkg:github/acme/target",
      version: null,
      constraint: "acme/target#main",
    });
    expect(only(npm("target", `git+ssh://git@github.com/acme/target.git#${COMMIT}`)).version).toBe(COMMIT);
    expect(
      only({ name: "pkg", ecosystem: "python", versionSpec: "git+https://github.com/o/pkg.git@v2" }).purl,
    ).toBe("pkg:github/o/pkg@v2");
    for (const spec of ["workspace:*", "file:../x", "./x", "../x", "https://host.example/x-1.0.0.tgz"]) {
      expect(only(npm("x", spec, { library: { ...react, fullName: "x/x" } }))).toMatchObject({
        purl: null,
        version: null,
        constraint: spec,
        license: null,
        matchedBy: null,
      });
    }
  });

  it("names the real package behind an npm alias", () => {
    expect(only(npm("legacy", "npm:react@18.0.0", { library: react }))).toMatchObject({
      name: "react",
      alias: "legacy",
      version: "18.0.0",
      purl: "pkg:npm/react@18.0.0",
      // The match was made for the name `legacy`.
      license: null,
    });
    expect(
      buildSbomInventory([npm("r18", "npm:react@18.0.0"), npm("react", "19.0.0")]).components,
    ).toHaveLength(2);
  });

  it("merges a package listed in several sections, whatever the order", () => {
    const listed = [
      npm("react", "19.0.0", { section: "devDependencies", library: react }),
      npm("React", ">=18", { section: "peerDependencies" }),
    ];
    for (const order of [listed, [...listed].reverse()]) {
      expect(only(...order)).toMatchObject({ scope: "peer", constraint: ">=18", license: { value: "MIT" } });
    }
    expect(
      only({ name: "zope.interface", ecosystem: "python" }, { name: "zope-interface", ecosystem: "python" }),
    ).toMatchObject({ name: "zope.interface" });
  });

  it("only uses library data that belongs to the source", () => {
    const library = { ...react, fullName: "acme/target", matchedBy: "name" as const };
    expect(only(npm("target", "github:acme/target", { library })).matchedBy).toBe("repository");
    expect(only(npm("target", "github:other/target", { library })).license).toBeNull();
  });

  it("recognizes SPDX ids and expressions and keeps other names apart", () => {
    const license = (value: unknown) =>
      only(npm("x", "1.0.0", { library: { ...react, license: value as string } })).license;
    expect(license("mit")).toEqual({ kind: "id", value: "MIT" });
    expect(license("MIT or apache-2.0")).toEqual({ kind: "expression", value: "MIT OR Apache-2.0" });
    expect(license("House License 2")).toEqual({ kind: "name", value: "House License 2" });
    for (const none of ["NOASSERTION", "none", "Other", "", " ", null, undefined, 7]) {
      expect(license(none)).toBeNull();
    }
  });

  it("only keeps plain https links", () => {
    const url = (repositoryUrl: unknown) =>
      only(npm("x", "1.0.0", { library: { ...react, repositoryUrl: repositoryUrl as string } })).repositoryUrl;
    expect(url("https://gitlab.com/group/sub/project")).toBe("https://gitlab.com/group/sub/project");
    for (const bad of [
      "http://github.com/a/b",
      "javascript:alert(1)",
      "https://user:pass@github.com/a/b",
      "https://github.com/a/b?token=1",
      "https://github.com/a/../b",
      "https://github.com/a/b)[x](https://evil.example",
      "https://localhost/a",
      "https://github.com/a/b\nPackageName: x",
      `https://github.com/a/${GITHUB_TOKEN}`,
      null,
      42,
    ]) {
      expect(url(bad), String(bad)).toBeNull();
    }
  });

  it("masks credentials in every format", () => {
    const leaky = buildSbomInventory(
      [
        npm("a", `https://${GITHUB_TOKEN}@host.example/a.git`),
        npm("b", "https://host.example/b.tgz?signature=abcdefgh12345678"),
        npm(GITHUB_TOKEN, "1.0.0"),
        npm("c", GITHUB_TOKEN),
        npm("d", "file:/Users/someone/code/d"),
        npm("e", "1.0.0", { library: { ...react, license: GITHUB_TOKEN } }),
      ],
      { projectName: `demo ${GITHUB_TOKEN}` },
    );
    expect(leaky.components).toHaveLength(6);
    expect(leaky.summary.masked).toBe(4);
    for (const format of SBOM_FORMATS) {
      const text = formatSbom(leaky, format, "en");
      expect(text).toContain(SECRET_PLACEHOLDER);
      for (const secret of [GITHUB_TOKEN, "abcdefgh12345678", "someone"]) expect(text).not.toContain(secret);
    }
    expect(sbomFilename(leaky, "spdx")).not.toContain("ghp");
  });

  it("hides absolute paths, which name the user, but keeps relative ones", () => {
    const constraint = (spec: string) => only(npm("x", spec)).constraint;
    expect(constraint("file:///home/someone/x")).toBe("file://[local-path]");
    expect(constraint("link:C:\\Users\\someone\\x")).toBe("link:[local-path]");
    expect(constraint("~/code/x")).toBe("file:[local-path]");
    expect(constraint("file:../x")).toBe("file:../x");
    // A tilde range is not a path.
    expect(only(npm("x", "~1.2.0"))).toMatchObject({ constraint: "~1.2.0", purl: "pkg:npm/x" });
    expect(only({ name: "x", ecosystem: "python", versionSpec: "~=1.2" }).purl).toBe("pkg:pypi/x");
  });

  it("survives malformed input and says what it skipped", () => {
    const broken = [null, undefined, 3, {}, { name: 7 }, { name: "  " }, { name: "x".repeat(400) }];
    const result = buildSbomInventory([
      ...(broken as unknown as SbomDependencyInput[]),
      { name: "__proto__", versionSpec: 1, ecosystem: "nuget", section: "nope", library: "x" } as never,
    ]);
    expect(result.summary).toMatchObject({ total: 1, skipped: broken.length });
    expect(result.components[0]).toMatchObject({ name: "__proto__", ecosystem: "unknown", scope: "runtime" });
    for (const nothing of [null, undefined, "x" as never, []]) {
      const empty = buildSbomInventory(nothing);
      expect(empty.projectName).toBe("project");
      expect(parse(empty).components).toEqual([]);
      expect(formatSbomMarkdown(empty)).toContain("There are no dependencies to list.");
    }
  });

  it("limits a huge manifest, keeps what runs in production and says so", () => {
    const many = Array.from({ length: SBOM_MAX_COMPONENTS + 5 }, (_, i) =>
      npm(`dev-${i}`, "1.0.0", { section: "devDependencies" }),
    );
    const huge = buildSbomInventory([...many, npm("runtime", "1.0.0")], { maxComponents: Infinity });
    expect(huge.summary).toMatchObject({ total: SBOM_MAX_COMPONENTS, omitted: 6 });
    expect(huge.components[0].name).toBe("runtime");
    expect(parse(huge).metadata.properties).toEqual([{ name: "asterism:omitted-components", value: "6" }]);
    expect(formatSbomSpdx(huge)).toContain("left out because of the size limit: 6.");
    expect(sbomNotes(huge, "en")).toContain("6 more components are left out because of the size limit.");
    expect(buildSbomInventory(many, { maxComponents: 2 }).components).toHaveLength(2);
  });

  it("depends on nothing but the content", () => {
    const again = buildSbomInventory([...sample].reverse(), { projectName: "demo", projectVersion: "1.2.0" });
    for (const format of SBOM_FORMATS) {
      expect(formatSbom(again, format, "ja")).toBe(formatSbom(inventory, format, "ja"));
    }
    expect(inventory.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const uuids = Array.from(
      { length: 500 },
      (_, i) => buildSbomInventory([npm("x", `1.0.${i}`)], { projectName: "demo" }).uuid,
    );
    expect(new Set(uuids).size).toBe(500);
  });
});

describe("CycloneDX", () => {
  it("writes the documented structure", () => {
    const bom = parse(inventory);
    expect(bom).toMatchObject({
      bomFormat: "CycloneDX",
      specVersion: "1.5",
      version: 1,
      serialNumber: `urn:uuid:${inventory.uuid}`,
      metadata: { component: { type: "application", "bom-ref": "project", name: "demo", version: "1.2.0" } },
      compositions: [{ aggregate: "incomplete", dependencies: ["project"] }],
    });
    expect(bom.metadata.timestamp).toBeUndefined();
    expect(bom.components[0]).toEqual({
      type: "library",
      "bom-ref": "pkg:npm/react@19.1.0",
      name: "react",
      version: "19.1.0",
      scope: "required",
      licenses: [{ license: { id: "MIT" } }],
      purl: "pkg:npm/react@19.1.0",
      externalReferences: [{ type: "vcs", url: "https://github.com/facebook/react" }],
      properties: [
        { name: "asterism:scope", value: "runtime" },
        { name: "asterism:library-match", value: "name" },
      ],
    });
    expect(bom.components[1].version).toBeUndefined();
    expect(bom.components[1].properties).toContainEqual({
      name: "asterism:version-constraint",
      value: "^2.88.0",
    });
    expect(bom.components.map(({ scope }: { scope: string }) => scope)).toEqual([
      "required",
      "required",
      "required",
      "optional",
      "excluded",
    ]);
  });

  it("gives every component its own reference", () => {
    const { components } = buildSbomInventory([
      npm("a", "github:o/r"),
      npm("b", "github:o/r"),
      npm("project", "file:x"),
      { name: "a_b", ecosystem: "npm" },
      { name: "a-b", ecosystem: "npm" },
    ]);
    expect(new Set(components.map(({ ref }) => ref)).size).toBe(5);
    expect(new Set(components.map(({ spdxId }) => spdxId)).size).toBe(5);
    for (const { spdxId } of components) expect(spdxId).toMatch(/^SPDXRef-[A-Za-z0-9.-]+$/);
  });

  it("separates ids, expressions and names of licenses", () => {
    const licenses = (license: string) =>
      parse(buildSbomInventory([npm("x", "1.0.0", { library: { ...react, license } })])).components[0].licenses;
    expect(licenses("MIT OR Apache-2.0")).toEqual([{ expression: "MIT OR Apache-2.0" }]);
    expect(licenses("FSL-1.1-MIT")).toEqual([{ license: { name: "FSL-1.1-MIT" } }]);
  });
});

describe("SPDX", () => {
  it("writes the required fields and one relationship per package", () => {
    const text = formatSbomSpdx(inventory);
    for (const line of [
      "SPDXVersion: SPDX-2.3",
      "DataLicense: CC0-1.0",
      "DocumentName: demo",
      `DocumentNamespace: https://spdx.org/spdxdocs/demo-${inventory.uuid}`,
      "Created: 1970-01-01T00:00:00Z",
      "PackageLicenseDeclared: MIT",
      "ExternalRef: PACKAGE-MANAGER purl pkg:npm/react@19.1.0",
      "Relationship: SPDXRef-DOCUMENT DESCRIBES SPDXRef-Project",
      "Relationship: SPDXRef-Project DEPENDS_ON SPDXRef-npm-react",
      "Relationship: SPDXRef-npm-zod PROVIDED_DEPENDENCY_OF SPDXRef-Project",
      "Relationship: SPDXRef-npm-fsevents OPTIONAL_DEPENDENCY_OF SPDXRef-Project",
      "Relationship: SPDXRef-npm-vitest DEV_DEPENDENCY_OF SPDXRef-Project",
    ]) {
      expect(text.split("\n")).toContain(line);
    }
    expect(text).toContain("Requested as ^2.88.0.");
  });

  it("lets no value start a line or end a text block", () => {
    const text = formatSbomSpdx(
      buildSbomInventory(
        [npm("x\nPackageName: evil", "1 </text>\u2028PackageName: evil", { library: { ...react, license: "Own" } })],
        { projectName: "a\r\nSPDXID: evil" },
      ),
    );
    expect(text).not.toMatch(/^(?:PackageName|SPDXID): evil/m);
    expect(text.match(/<\/text>/g)).toHaveLength(text.match(/<text>/g)!.length);
    expect(text).toContain("The library reports the license Own.");
  });
});

describe("Markdown", () => {
  it("lists every component with its license and repository", () => {
    const text = formatSbomMarkdown(inventory, "en");
    expect(text).toContain("# Software bill of materials — `demo 1.2.0`");
    expect(text).toContain(
      "| `react` | `19.1.0` | Runtime | MIT | [facebook/react](https://github.com/facebook/react) |",
    );
    expect(text).toContain("[request/request](https://github.com/request/request) (Archived) |");
    // A pipe would end the cell.
    expect(text).toContain("| `zod` | `^3 \\|\\| ^4` | Peer | Unknown | — |");
  });

  it("speaks five languages and falls back to English", () => {
    const texts = LOCALES.map((locale) => formatSbomMarkdown(inventory, locale));
    expect(new Set(texts).size).toBe(LOCALES.length);
    const keys = Object.keys(sbomLabels("en")).sort();
    for (const [index, locale] of LOCALES.entries()) {
      expect(Object.keys(sbomLabels(locale)).sort()).toEqual(keys);
      expect(texts[index]).toContain(`## ${sbomLabels(locale).components}`);
    }
    for (const other of ["fr", "", null, undefined]) {
      expect(formatSbomMarkdown(inventory, other)).toBe(texts[2]);
    }
  });

  it("keeps hostile names inside their cell", () => {
    const text = formatSbomMarkdown(
      buildSbomInventory([npm("x` | <img src=x onerror=alert(1)> [y](javascript:z)", "1.0.0")]),
      "en",
    );
    const row = text.split("\n").find((line) => line.includes("onerror"))!;
    expect(row).toMatch(/^\| `[^`]*` \| `1\.0\.0` \| Runtime \| Unknown \| — \|$/);
  });
});

describe("files and manifests", () => {
  it("proposes a safe name with the usual ending", () => {
    const name = (projectName: string, format = "cyclonedx" as const) =>
      sbomFilename(buildSbomInventory([], { projectName }), format);
    expect(SBOM_FORMATS.map((format) => sbomFilename(inventory, format))).toEqual([
      "sbom-demo.cdx.json",
      "sbom-demo.spdx",
      "sbom-demo.md",
    ]);
    expect(name("../../etc/passwd")).toBe("sbom-etc-passwd.cdx.json");
    expect(name("專案")).toBe("sbom-project.cdx.json");
    expect(name("x".repeat(500)).length).toBeLessThan(80);
  });

  it("reads the project from each manifest", () => {
    expect(readManifestProject('{"name":"@me/app","version":"2.0.0"}', "npm")).toEqual({
      name: "@me/app",
      version: "2.0.0",
    });
    expect(
      readManifestProject('[dependencies]\nname = "no"\n[package]\nname = "crate"\nversion.workspace = true', "cargo"),
    ).toEqual({ name: "crate", version: null });
    expect(readManifestProject("[tool.poetry]\nname = 'py'\nversion = '0.1'", "python")).toEqual({
      name: "py",
      version: "0.1",
    });
    expect(readManifestProject("// x\nmodule github.com/me/app/v2\n", "go").name).toBe("github.com/me/app/v2");
    for (const [text, ecosystem] of [
      ["{", "npm"],
      ["null", "npm"],
      ['{"name":3}', "npm"],
      ["", "go"],
      ["name = 'x'", "unknown"],
    ] as const) {
      expect(readManifestProject(text, ecosystem)).toEqual({ name: null, version: null });
    }
  });

  it("joins a matcher report with the library, but not by the last part of a scoped name", () => {
    const library = [
      { fullName: "facebook/react", license: "MIT" },
      { fullName: "vuejs/core", license: "MIT" },
      { fullName: "ViteJS/plugin-react", license: "MIT" },
      { fullName: "old/tool", license: "ISC", archived: true },
    ];
    const report = matchManifestAgainstLibrary(
      JSON.stringify({
        dependencies: { react: "^19.0.0", "@babel/core": "7.0.0", "@vitejs/plugin-react": "6.0.0", tool: "1.0.0" },
        devDependencies: { unknown: "1.0.0" },
      }),
      library,
      { filenameHint: "package.json" },
    );
    expect(report.matchedInLibrary).toHaveLength(4);
    const { components, summary } = buildSbomInventory(sbomDependenciesFromReport(report, library));
    const matched = components.filter(({ matchedBy }) => matchedBy).map(({ name }) => name);
    expect(matched).toEqual(["@vitejs/plugin-react", "react", "tool"]);
    expect(summary).toMatchObject({ total: 5, archived: 1, unknownLicense: 2 });

    const goReport = matchManifestAgainstLibrary("module x\nrequire github.com/old/tool v1.0.0\n", library);
    expect(buildSbomInventory(sbomDependenciesFromReport(goReport, library)).components[0]).toMatchObject({
      matchedBy: "repository",
      archived: true,
      repositoryUrl: "https://github.com/old/tool",
    });
  });
});
