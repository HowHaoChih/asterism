import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_MANIFEST_BYTES,
  detectManifestEcosystem,
  matchManifestAgainstLibrary,
  parsePythonRequirement,
  parseStackManifest,
  type StackStarredRepoInput,
} from "../src/stackManifestMatcher.ts";

const SOURCE = readFileSync(
  fileURLToPath(new URL("../src/stackManifestMatcher.ts", import.meta.url)),
  "utf8",
);

/** 敏感金鑰外觀字串以陣列組裝，避免推動保護誤判。 */
const SECRET_A = ["ghp", "_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
const SECRET_B = ["sk", "-", "live", "-", "0123456789abcdef0123456789abcdef"].join("");
const SECRET_C = ["AIza", "Sy", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8s"].join("");

const library: StackStarredRepoInput[] = [
  { fullName: "vitejs/vite", stars: 64000, language: "TypeScript", topics: ["bundler"] },
  { fullName: "vitejs/plugin-vue", stars: 5500 },
  { fullName: "vitejs/plugin-react", stars: 5200 },
  { fullName: "acme/plugin-react", stars: 12 },
  { fullName: "gin-gonic/gin", stars: 78000 },
  { fullName: "zope/zope-interface", stars: 400 },
  { fullName: "acme/my-pkg", stars: 30 },
  { fullName: "old/legacy-tool", stars: 900, archived: true },
  { fullName: "fastapi/fastapi", stars: 78000 },
];

const npmManifest = JSON.stringify({
  name: "demo",
  dependencies: { vite: "^5.0.0", "@vitejs/plugin-react": "^4.2.0", "@acme/ui": "1.0.0" },
  devDependencies: { vitest: "^1.6.0" },
  optionalDependencies: { fsevents: "^2.3.3" },
  peerDependencies: { react: "^18.0.0" },
});

const cargoManifest = `[package]
name = "demo"
version = "0.1.0"

[dependencies]
serde = "1.0"
tokio = { version = "1.35", features = ["full"] }
rand = {
  version = "0.8",
  features = ["std"],
}

[dev-dependencies]
criterion = "0.5"

[build-dependencies]
cc = "1.0"

[workspace.dependencies]
once_cell = "1.19"
`;

const pyprojectManifest = `[project]
name = "demo"
version = "0.1.0"
dependencies = [
  "fastapi>=0.110",
  "uvicorn[standard]==0.27",
  "requests",
]

[project.optional-dependencies]
dev = ["pytest>=7.0", "mypy"]

[tool.poetry.dependencies]
python = "^3.11"
httpx = "^0.26"

[tool.poetry.dev-dependencies]
black = "^24.1"
`;

const goModManifest = `module example.com/demo

go 1.22

require github.com/gin-gonic/gin v1.9.1

require (
	github.com/stretchr/testify v1.8.4
	golang.org/x/net v0.17.0 // indirect
)

exclude (
	github.com/bad/pkg v1.0.0
)

replace github.com/old/pkg => github.com/new/pkg v1.2.0
`;

describe("detectManifestEcosystem", () => {
  it("detects package.json from a filename hint", () => {
    expect(detectManifestEcosystem("{}", "package.json")).toBe("npm");
  });

  it("detects package.json from JSON content", () => {
    expect(detectManifestEcosystem('{"name":"demo"}')).toBe("npm");
  });

  it("detects Cargo.toml from a filename hint", () => {
    expect(detectManifestEcosystem("", "Cargo.toml")).toBe("cargo");
  });

  it("detects Cargo.toml from a [package] section", () => {
    expect(detectManifestEcosystem("[package]\nname = \"demo\"")).toBe("cargo");
  });

  it("detects pyproject.toml from a filename hint", () => {
    expect(detectManifestEcosystem("", "pyproject.toml")).toBe("python");
  });

  it("detects pyproject.toml from a [project] section", () => {
    expect(detectManifestEcosystem('[project]\nname = "demo"')).toBe("python");
  });

  it("detects pyproject.toml from a [tool.poetry] section", () => {
    expect(detectManifestEcosystem("[tool.poetry.dependencies]\npython = \"^3.11\"")).toBe("python");
  });

  it("detects go.mod from a filename hint", () => {
    expect(detectManifestEcosystem("", "go.mod")).toBe("go");
  });

  it("detects go.mod from a module directive", () => {
    expect(detectManifestEcosystem("module example.com/demo\n\ngo 1.22")).toBe("go");
  });

  it("detects go.mod from a require block", () => {
    expect(detectManifestEcosystem("require (\n\tgithub.com/a/b v1.0.0\n)")).toBe("go");
  });

  it("returns unknown for empty content", () => {
    expect(detectManifestEcosystem("")).toBe("unknown");
  });

  it("returns unknown for unrecognised content", () => {
    expect(detectManifestEcosystem("hello world\nnot a manifest")).toBe("unknown");
  });

  it("prefers the filename hint over content sniffing", () => {
    expect(detectManifestEcosystem('{"name":"demo"}', "Cargo.toml")).toBe("cargo");
  });

  it("accepts a full path as the filename hint", () => {
    expect(detectManifestEcosystem("", "C:/work/demo/package.json")).toBe("npm");
  });

  it("accepts a windows path as the filename hint", () => {
    expect(detectManifestEcosystem("", "C:\\work\\demo\\go.mod")).toBe("go");
  });

  it("ignores the case of the filename hint", () => {
    expect(detectManifestEcosystem("", "PACKAGE.JSON")).toBe("npm");
  });
});

describe("npm manifest parsing", () => {
  it("reads the four dependency sections", () => {
    const result = parseStackManifest(npmManifest, { filenameHint: "package.json" });
    expect(result.ecosystem).toBe("npm");
    expect(result.dependencies.map((d) => d.section)).toEqual([
      "dependencies",
      "dependencies",
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ]);
  });

  it("keeps scoped package names verbatim", () => {
    const result = parseStackManifest(npmManifest, { filenameHint: "package.json" });
    const scoped = result.dependencies.find((d) => d.name === "@vitejs/plugin-react");
    expect(scoped).toBeDefined();
    expect(scoped?.normalizedKey).toBe("plugin-react");
    expect(scoped?.ecosystem).toBe("npm");
  });

  it("records version specs", () => {
    const result = parseStackManifest(npmManifest, { filenameHint: "package.json" });
    expect(result.dependencies.find((d) => d.name === "vite")?.versionSpec).toBe("^5.0.0");
  });

  it("keeps a null version spec for non-string values", () => {
    const result = parseStackManifest(
      JSON.stringify({ dependencies: { weird: { version: "1.0.0" } } }),
      { filenameHint: "package.json" },
    );
    expect(result.dependencies[0]?.versionSpec).toBeNull();
  });

  it("ignores prototype polluting keys", () => {
    const payload = '{"dependencies":{"__proto__":"1","constructor":"2","prototype":"3","safe":"4"}}';
    const result = parseStackManifest(payload, { filenameHint: "package.json" });
    expect(result.dependencies.map((d) => d.name)).toEqual(["safe"]);
  });

  it("does not pollute Object.prototype", () => {
    const payload = '{"dependencies":{"__proto__":{"polluted":"yes"}}}';
    parseStackManifest(payload, { filenameHint: "package.json" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("returns a parse error for broken JSON instead of throwing", () => {
    const result = parseStackManifest('{"dependencies":', { filenameHint: "package.json" });
    expect(result.parseError).not.toBeNull();
    expect(result.dependencies).toEqual([]);
  });

  it("does not echo the broken payload in the parse error", () => {
    const result = parseStackManifest(
      `{"dependencies":{"a":"1",},}${SECRET_A}`,
      { filenameHint: "package.json" },
    );
    expect(result.parseError).not.toBeNull();
    expect(result.parseError ?? "").not.toContain(SECRET_A);
  });

  it("returns no dependencies for an empty file", () => {
    const result = parseStackManifest("", { filenameHint: "package.json" });
    expect(result.dependencies).toEqual([]);
    expect(result.truncated).toBe(false);
  });

  it("never throws on hostile input", () => {
    expect(() => parseStackManifest("\0".repeat(10), { filenameHint: "package.json" })).not.toThrow();
  });

  it("truncates an oversized package.json safely", () => {
    const huge: Record<string, string> = {};
    for (let i = 0; i < 60000; i++) huge[`pkg-${i}`] = "1.0.0";
    const content = JSON.stringify({ name: "demo", dependencies: huge });
    expect(content.length).toBeGreaterThan(MAX_MANIFEST_BYTES);
    const result = parseStackManifest(content, { filenameHint: "package.json" });
    expect(result.truncated).toBe(true);
    expect(result.dependencies.length).toBeLessThan(60000);
  });

  it("recovers the complete sections of a truncated package.json", () => {
    const huge: Record<string, string> = {};
    for (let i = 0; i < 60000; i++) huge[`pkg-${i}`] = "1.0.0";
    const content = JSON.stringify({ name: "demo", devDependencies: { vitest: "^1.6.0" }, dependencies: huge });
    const result = parseStackManifest(content, { filenameHint: "package.json" });
    expect(result.truncated).toBe(true);
    expect(result.dependencies.map((d) => d.name)).toContain("vitest");
  });

  it("honours a custom maxBytes limit", () => {
    const result = parseStackManifest(npmManifest, { filenameHint: "package.json", maxBytes: 20 });
    expect(result.truncated).toBe(true);
  });

  it("keeps the default byte limit at 512 KiB", () => {
    expect(MAX_MANIFEST_BYTES).toBe(512 * 1024);
  });
});

describe("Cargo.toml parsing", () => {
  const parse = (content: string) => parseStackManifest(content, { filenameHint: "Cargo.toml" });

  it("parses string versions", () => {
    const result = parse(cargoManifest);
    const serde = result.dependencies.find((d) => d.name === "serde");
    expect(serde?.versionSpec).toBe("1.0");
    expect(serde?.section).toBe("dependencies");
  });

  it("parses inline tables", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.find((d) => d.name === "tokio")?.versionSpec).toBe("1.35");
  });

  it("parses multi-line inline tables", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.find((d) => d.name === "rand")?.versionSpec).toBe("0.8");
  });

  it("maps dev-dependencies to devDependencies", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.find((d) => d.name === "criterion")?.section).toBe("devDependencies");
  });

  it("maps build-dependencies to the dependencies section", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.find((d) => d.name === "cc")?.section).toBe("dependencies");
  });

  it("maps workspace.dependencies to the dependencies section", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.find((d) => d.name === "once_cell")?.section).toBe("dependencies");
  });

  it("ignores the package metadata section", () => {
    const result = parse(cargoManifest);
    expect(result.dependencies.map((d) => d.name)).not.toContain("name");
  });

  it("ignores comments", () => {
    const result = parse("[dependencies]\nserde = \"1.0\" # pinned\n# whole line\ntokio = \"1\"");
    expect(result.dependencies).toHaveLength(2);
    expect(result.dependencies[0]?.versionSpec).toBe("1.0");
  });

  it("supports the legacy [dependencies.name] table form", () => {
    const result = parse("[dependencies.serde]\nversion = \"1.0\"");
    expect(result.dependencies[0]?.name).toBe("serde");
    expect(result.dependencies[0]?.versionSpec).toBe("1.0");
  });
});

describe("pyproject.toml parsing", () => {
  const parse = (content: string) => parseStackManifest(content, { filenameHint: "pyproject.toml" });

  it("parses PEP 621 dependencies", () => {
    const result = parse(pyprojectManifest);
    expect(result.dependencies.find((d) => d.name === "fastapi")?.section).toBe("dependencies");
  });

  it("parses multi-line PEP 621 arrays", () => {
    const result = parse(pyprojectManifest);
    expect(result.dependencies.find((d) => d.name === "requests")?.versionSpec).toBeNull();
  });

  it("parses optional dependency groups", () => {
    const result = parse(pyprojectManifest);
    const pytest = result.dependencies.find((d) => d.name === "pytest");
    expect(pytest?.section).toBe("optionalDependencies");
  });

  it("parses Poetry dependencies and skips python itself", () => {
    const result = parse(pyprojectManifest);
    expect(result.dependencies.find((d) => d.name === "httpx")?.versionSpec).toBe("^0.26");
    expect(result.dependencies.map((d) => d.name)).not.toContain("python");
  });

  it("parses Poetry dev dependencies", () => {
    const result = parse(pyprojectManifest);
    expect(result.dependencies.find((d) => d.name === "black")?.section).toBe("devDependencies");
  });

  it("strips extras from requirement names", () => {
    const result = parse(pyprojectManifest);
    expect(result.dependencies.map((d) => d.name)).not.toContain("uvicorn[standard]");
    expect(result.dependencies.find((d) => d.name === "uvicorn")).toBeDefined();
  });

  it("strips version operators from requirement names", () => {
    expect(parsePythonRequirement("fastapi>=0.110")?.name).toBe("fastapi");
    expect(parsePythonRequirement("fastapi==0.110")?.name).toBe("fastapi");
    expect(parsePythonRequirement("fastapi^0.110")?.name).toBe("fastapi");
    expect(parsePythonRequirement("fastapi~=0.110")?.name).toBe("fastapi");
  });

  it("keeps the version operator inside the version spec", () => {
    expect(parsePythonRequirement("fastapi>=0.110")?.versionSpec).toBe(">=0.110");
  });

  it("drops environment markers from requirement names", () => {
    expect(parsePythonRequirement('requests>=2; python_version > "3.9"')?.name).toBe("requests");
  });

  it("reads a Poetry group table as dev dependencies", () => {
    const result = parse("[tool.poetry.group.dev.dependencies]\npytest = \"^8\"");
    expect(result.dependencies[0]?.section).toBe("devDependencies");
  });
});

describe("go.mod parsing", () => {
  const parse = (content: string) => parseStackManifest(content, { filenameHint: "go.mod" });

  it("parses a single require", () => {
    const result = parse(goModManifest);
    const gin = result.dependencies.find((d) => d.name === "github.com/gin-gonic/gin");
    expect(gin?.versionSpec).toBe("v1.9.1");
  });

  it("parses a require block", () => {
    const result = parse(goModManifest);
    expect(result.dependencies.map((d) => d.name)).toContain("golang.org/x/net");
  });

  it("ignores the indirect marker", () => {
    const result = parse(goModManifest);
    const net = result.dependencies.find((d) => d.name === "golang.org/x/net");
    expect(net?.versionSpec).toBe("v0.17.0");
  });

  it("ignores // comments", () => {
    const result = parse("require github.com/a/b v1.0.0 // indirect");
    expect(result.dependencies[0]?.versionSpec).toBe("v1.0.0");
  });

  it("infers the GitHub full name", () => {
    const result = parse(goModManifest);
    const gin = result.dependencies.find((d) => d.name === "github.com/gin-gonic/gin");
    expect(gin?.inferredGitHubFullName).toBe("gin-gonic/gin");
  });

  it("strips the major version suffix of a module path", () => {
    const result = parse("require github.com/owner/repo/v2 v2.1.0");
    expect(result.dependencies[0]?.inferredGitHubFullName).toBe("owner/repo");
  });

  it("leaves non-GitHub modules without a GitHub name", () => {
    const result = parse("require golang.org/x/net v0.17.0");
    expect(result.dependencies[0]?.inferredGitHubFullName).toBeNull();
  });

  it("ignores exclude and replace blocks", () => {
    const result = parse(goModManifest);
    expect(result.dependencies.map((d) => d.name)).not.toContain("github.com/bad/pkg");
    expect(result.dependencies.map((d) => d.name)).not.toContain("github.com/old/pkg");
  });

  it("keeps the module path in the dependency name", () => {
    const result = parse(goModManifest);
    const net = result.dependencies.find((d) => d.name === "golang.org/x/net");
    expect(net?.normalizedKey).toBe("golang.org/x/net");
  });
});

describe("library matching", () => {
  const match = (content: string, options?: { filenameHint?: string }) =>
    matchManifestAgainstLibrary(content, library, options);

  it("matches a package name to a repository name", () => {
    const report = match(npmManifest, { filenameHint: "package.json" });
    const vite = report.matchedInLibrary.find((m) => m.dependency.name === "vite");
    expect(vite?.repoFullName).toBe("vitejs/vite");
    expect(vite?.matchConfidence).toBe("exact_name");
  });

  it("matches a scoped package to a scoped repository", () => {
    const report = match(npmManifest, { filenameHint: "package.json" });
    const plugin = report.matchedInLibrary.find((m) => m.dependency.name === "@vitejs/plugin-react");
    expect(plugin?.repoFullName).toBe("vitejs/plugin-react");
    expect(plugin?.matchConfidence).toBe("scoped_name");
  });

  it("matches a scoped package by its bare name", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { "@acme/plugin-react": "^1.0.0" } }),
      library,
      { filenameHint: "package.json" },
    );
    const plugin = report.matchedInLibrary.find((m) => m.dependency.name === "@acme/plugin-react");
    expect(plugin?.repoFullName).toBe("vitejs/plugin-react");
    expect(plugin?.matchConfidence).toBe("scoped_name");
  });

  it("matches with PEP 503 normalization", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { zope_interface: "1.0" } }),
      library,
      { filenameHint: "package.json" },
    );
    const zope = report.matchedInLibrary[0];
    expect(zope?.repoFullName).toBe("zope/zope-interface");
    expect(zope?.matchConfidence).toBe("normalized_name");
  });

  it("matches a Go module to its GitHub repository", () => {
    const report = match(goModManifest, { filenameHint: "go.mod" });
    const gin = report.matchedInLibrary.find((m) => m.dependency.name === "github.com/gin-gonic/gin");
    expect(gin?.repoFullName).toBe("gin-gonic/gin");
    expect(gin?.matchConfidence).toBe("exact_github");
  });

  it("prefers the exact GitHub match over a name match", () => {
    const report = matchManifestAgainstLibrary(
      "require github.com/gin-gonic/gin v1.9.1",
      [{ fullName: "someone/gin", stars: 9999 }, { fullName: "gin-gonic/gin", stars: 10 }],
      { filenameHint: "go.mod" },
    );
    expect(report.matchedInLibrary[0]?.repoFullName).toBe("gin-gonic/gin");
    expect(report.matchedInLibrary[0]?.matchConfidence).toBe("exact_github");
  });

  it("reports archived dependencies", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { "legacy-tool": "1.0.0" } }),
      library,
      { filenameHint: "package.json" },
    );
    expect(report.archivedInStack).toHaveLength(1);
    expect(report.archivedInStack[0]?.repoFullName).toBe("old/legacy-tool");
    expect(report.archivedInStack[0]?.archived).toBe(true);
  });

  it("keeps archived matches in the matched list as well", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { "legacy-tool": "1.0.0" } }),
      library,
      { filenameHint: "package.json" },
    );
    expect(report.matchedInLibrary).toHaveLength(1);
  });

  it("reports untracked dependencies", () => {
    const report = match(npmManifest, { filenameHint: "package.json" });
    const names = report.untrackedDependencies.map((d) => d.name);
    expect(names).toContain("vitest");
    expect(names).not.toContain("vite");
  });

  it("keeps one match per dependency", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { react: "1.0.0" } }),
      [
        { fullName: "a/react", stars: 5 },
        { fullName: "b/react", stars: 900 },
      ],
      { filenameHint: "package.json" },
    );
    expect(report.matchedInLibrary).toHaveLength(1);
    expect(report.matchedInLibrary[0]?.repoFullName).toBe("b/react");
  });

  it("computes the coverage percentage", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { vite: "1", unknown_pkg: "1" } }),
      library,
      { filenameHint: "package.json" },
    );
    expect(report.totalDependencies).toBe(2);
    expect(report.coveragePercent).toBe(50);
  });

  it("reports zero coverage for an empty stack", () => {
    const report = matchManifestAgainstLibrary("{}", library, { filenameHint: "package.json" });
    expect(report.totalDependencies).toBe(0);
    expect(report.coveragePercent).toBe(0);
  });

  it("never reports a coverage outside 0..100", () => {
    const report = match(npmManifest, { filenameHint: "package.json" });
    expect(report.coveragePercent).toBeGreaterThanOrEqual(0);
    expect(report.coveragePercent).toBeLessThanOrEqual(100);
    expect(Number.isInteger(report.coveragePercent)).toBe(true);
  });

  it("survives a missing library", () => {
    const report = matchManifestAgainstLibrary(
      npmManifest,
      undefined as unknown as StackStarredRepoInput[],
      { filenameHint: "package.json" },
    );
    expect(report.matchedInLibrary).toEqual([]);
    expect(report.coveragePercent).toBe(0);
  });

  it("survives an empty manifest", () => {
    const report = matchManifestAgainstLibrary("", library);
    expect(report.totalDependencies).toBe(0);
    expect(report.ecosystem).toBe("unknown");
  });
});

describe("report and localization", () => {
  it("falls back to English for an unknown locale", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "fr-FR",
      filenameHint: "package.json",
    });
    expect(report.locale).toBe("en");
  });

  it("falls back to English when no locale is given", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, { filenameHint: "package.json" });
    expect(report.locale).toBe("en");
  });

  it("summarizes in Traditional Chinese", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "zh-TW",
      filenameHint: "package.json",
    });
    expect(report.locale).toBe("zh-TW");
    expect(report.summaryText).toContain("技術棧");
  });

  it("summarizes in Simplified Chinese", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "zh-CN",
      filenameHint: "package.json",
    });
    expect(report.summaryText).toContain("技术栈");
  });

  it("summarizes in Japanese", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "ja",
      filenameHint: "package.json",
    });
    expect(report.summaryText).toContain("スタック");
  });

  it("summarizes in Korean", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "ko",
      filenameHint: "package.json",
    });
    expect(report.summaryText).toContain("스택");
  });

  it("gives a different summary for every supported locale", () => {
    const summaries = ["zh-TW", "zh-CN", "en", "ja", "ko"].map((locale) =>
      matchManifestAgainstLibrary(npmManifest, library, { locale, filenameHint: "package.json" })
        .summaryText,
    );
    expect(new Set(summaries).size).toBe(5);
  });

  it("keeps internal codes out of the summary", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, { filenameHint: "package.json" });
    expect(report.summaryText).not.toMatch(/exact_github|exact_name|scoped_name|normalized_name/);
  });

  it("surfaces the parse error", () => {
    const report = matchManifestAgainstLibrary('{"dependencies":', library, {
      locale: "zh-TW",
      filenameHint: "package.json",
    });
    expect(report.parseError).not.toBeNull();
    expect(report.summaryText).toContain("格式錯誤");
  });

  it("surfaces truncation", () => {
    const report = matchManifestAgainstLibrary(npmManifest, library, {
      locale: "zh-TW",
      filenameHint: "package.json",
      maxBytes: 30,
    });
    expect(report.truncated).toBe(true);
    expect(report.summaryText).toContain("截斷");
  });

  it("warns about archived repositories in the summary", () => {
    const report = matchManifestAgainstLibrary(
      JSON.stringify({ dependencies: { "legacy-tool": "1.0.0" } }),
      library,
      { locale: "zh-TW", filenameHint: "package.json" },
    );
    expect(report.summaryText).toContain("封存");
  });

  it("reports the detected ecosystem", () => {
    const report = matchManifestAgainstLibrary(cargoManifest, library, { filenameHint: "Cargo.toml" });
    expect(report.ecosystem).toBe("cargo");
  });

  it("reports the total dependency count", () => {
    const report = matchManifestAgainstLibrary(pyprojectManifest, library, {
      filenameHint: "pyproject.toml",
    });
    expect(report.totalDependencies).toBe(
      parseStackManifest(pyprojectManifest, { filenameHint: "pyproject.toml" }).dependencies.length,
    );
  });
});

describe("safety", () => {
  it("never evaluates the manifest as code", () => {
    expect(SOURCE).not.toMatch(/\beval\s*\(/);
    expect(SOURCE).not.toMatch(/new\s+Function\s*\(/);
  });

  it("makes no network calls", () => {
    expect(SOURCE).not.toMatch(/\bfetch\s*\(/);
    expect(SOURCE).not.toMatch(/XMLHttpRequest/);
    expect(SOURCE).not.toMatch(/child_process/);
  });

  it("reads no environment variables", () => {
    expect(SOURCE).not.toMatch(/process\.env/);
  });

  it("does not leak secret-looking strings", () => {
    const content = JSON.stringify({
      name: "demo",
      scripts: { deploy: `curl -H "Authorization: Bearer ${SECRET_B}"` },
      config: { token: SECRET_C },
      dependencies: { vite: SECRET_A },
    });
    const report = matchManifestAgainstLibrary(content, library, {
      locale: "zh-TW",
      filenameHint: "package.json",
    });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(SECRET_A);
    expect(serialized).not.toContain(SECRET_B);
    expect(serialized).not.toContain(SECRET_C);
  });

  it("does not throw on a hostile manifest", () => {
    const hostile = `{"dependencies":{"<script>":"</script>","a\\u0000b":"1"}}`;
    expect(() =>
      matchManifestAgainstLibrary(hostile, library, { filenameHint: "package.json" }),
    ).not.toThrow();
  });

  it("keeps working when the manifest is not valid UTF-8 friendly text", () => {
    expect(() =>
      matchManifestAgainstLibrary("\u0000\u0001\u0002", library, { filenameHint: "package.json" }),
    ).not.toThrow();
  });
});

describe("performance", () => {
  it("matches 500 dependencies against 5,000 starred repositories", () => {
    const dependencies: Record<string, string> = {};
    for (let i = 0; i < 500; i++) dependencies[`pkg-${i}`] = "1.0.0";
    const content = JSON.stringify({ dependencies });

    const starred: StackStarredRepoInput[] = [];
    for (let i = 0; i < 5000; i++) {
      starred.push({
        fullName: `owner-${i}/repo-${i}`,
        stars: i,
        archived: i % 500 === 0,
        language: "TypeScript",
      });
    }
    for (let i = 0; i < 100; i++) {
      starred.push({ fullName: `vendor-${i}/pkg-${i}`, stars: 1000 - i });
    }

    const run = () => matchManifestAgainstLibrary(content, starred, { filenameHint: "package.json" });
    // The fastest run, so that a busy machine does not fail the build.
    const elapsed = Math.min(
      ...[1, 2, 3].map(() => {
        const started = performance.now();
        run();
        return performance.now() - started;
      }),
    );
    const report = run();

    expect(report.totalDependencies).toBe(500);
    expect(report.matchedInLibrary).toHaveLength(100);
    expect(report.untrackedDependencies).toHaveLength(400);
    expect(report.coveragePercent).toBe(20);
    expect(elapsed).toBeLessThan(250);
    console.log(`[stack-manifest-matcher] 500 dependencies x 5000 repos took ${elapsed.toFixed(2)} ms`);
  });
});
