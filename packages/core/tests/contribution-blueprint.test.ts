import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";
import {
  CONTRIBUTION_BLUEPRINT_STEPS,
  CONTRIBUTION_BLUEPRINT_WEIGHTS,
  buildContributionBlueprint,
  buildContributionBlueprints,
  contributionBlueprintCopy,
  contributionBlueprintFilename,
  describeContributionBlueprint,
  describeContributionReadiness,
  formatContributionBlueprint,
  normalizeContributionSteps,
  type ContributionBlueprint,
  type ContributionBlueprintFactorCode,
  type ContributionBlueprintFactorId,
  type ContributionBlueprintInput,
} from "../src/contributionBlueprint.ts";

const NOW = "2026-12-16T12:00:00Z";
const DAY = 86_400_000;
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const ago = (days: number) => new Date(Date.parse(NOW) - days * DAY).toISOString();

/** Everything is known and in good order. */
const repo = (patch: Record<string, unknown> = {}): ContributionBlueprintInput => ({
  fullName: "Acme/tool",
  description: "Small and fast",
  language: "Rust",
  topics: ["cli"],
  license: "MIT",
  stars: 900,
  forks: 40,
  openIssues: 25,
  archived: false,
  pushedAt: ago(5),
  homepage: "https://tool.example.com/docs",
  ...patch,
});
const plan = (patch: Record<string, unknown> = {}): ContributionBlueprint =>
  buildContributionBlueprint(repo(patch), { now: NOW })!;
const url = (blueprint: ContributionBlueprint, id: string) =>
  blueprint.links.find((link) => link.id === id)?.url;
const factor = (id: ContributionBlueprintFactorId, patch: Record<string, unknown>) => {
  const { points, code, value } = plan(patch).factors.find((entry) => entry.id === id)!;
  return [points, code, value];
};
const codes = (patch: Record<string, unknown>) => plan(patch).warnings.map(({ code }) => code);

describe("readiness score", () => {
  it("gives a healthy project the full score and no warnings", () => {
    const blueprint = plan();
    expect(blueprint).toMatchObject({ fullName: "Acme/tool", score: 100, level: "ready", warnings: [] });
    expect(blueprint.steps).toEqual(CONTRIBUTION_BLUEPRINT_STEPS);
    expect(Object.values(CONTRIBUTION_BLUEPRINT_WEIGHTS).reduce((sum, max) => sum + max, 0)).toBe(100);
  });

  it.each([
    [0, 30, "active"],
    [30, 30, "active"],
    [31, 25, "active"],
    [91, 17, "slowing"],
    [365, 9, "slowing"],
    [366, 0, "inactive"],
  ])("rates a push %i days ago with %i points", (days, points, code) => {
    expect(factor("activity", { pushedAt: ago(days) })).toEqual([points, code, days]);
  });

  it("does not believe missing, broken or future dates, but allows a clock that is a little off", () => {
    for (const pushedAt of [undefined, null, "", "yesterday", "2026-02-30", 5, ago(-2)]) {
      expect(factor("activity", { pushedAt })).toEqual([12, "activity-unknown", null]);
    }
    expect(factor("activity", { pushedAt: ago(-0.5) })).toEqual([30, "active", 0]);
  });

  it("tells a missing license from one that was never looked up", () => {
    expect(factor("license", { license: "apache-2.0" })).toEqual([25, "license-open", "Apache-2.0"]);
    expect(factor("license", { license: "GPL-3.0" })[0]).toBe(25);
    expect(factor("license", { license: "BUSL-1.1" })).toEqual([10, "license-restricted", "BUSL-1.1"]);
    for (const patch of [
      { license: null, homepage: undefined },
      { license: undefined, homepage: "" },
      { license: "Made-Up-1.0" },
    ]) {
      expect(factor("license", patch)).toEqual([0, "license-missing", null]);
    }
    expect(factor("license", { license: undefined, homepage: undefined })).toEqual([
      12,
      "license-unknown",
      null,
    ]);
  });

  it("rates open work and forks, and never reads a broken count as zero", () => {
    expect([0, 1, 9, 10, 1000, 1001].map((openIssues) => factor("issues", { openIssues })[1])).toEqual([
      "issues-none", "issues-few", "issues-few", "issues-some", "issues-some", "issues-many",
    ]);
    expect([0, 1, 5, 25].map((forks) => factor("community", { forks })[0])).toEqual([2, 6, 11, 15]);
    for (const broken of [undefined, null, -1, NaN, Infinity, "12"]) {
      expect(factor("issues", { openIssues: broken })).toEqual([10, "issues-unknown", null]);
      expect(factor("community", { forks: broken })).toEqual([7, "forks-unknown", null]);
    }
  });

  it("rates how well the project introduces itself", () => {
    expect(factor("introduction", {})).toEqual([10, "introduction-clear", null]);
    expect(factor("introduction", { topics: [] })).toEqual([7, "introduction-partial", null]);
    expect(factor("introduction", { topics: null, description: " ", language: "" })).toEqual([
      0,
      "introduction-missing",
      null,
    ]);
  });

  it("is always the sum of its factors, each within its limit", () => {
    for (const blueprint of [
      plan(),
      plan({ pushedAt: null, license: null, forks: 3, openIssues: 0 }),
      buildContributionBlueprint({ fullName: "a/b" }, { now: NOW })!,
    ]) {
      expect(blueprint.score).toBe(blueprint.factors.reduce((sum, { points }) => sum + points, 0));
      for (const { id, points, max } of blueprint.factors) {
        expect(max).toBe(CONTRIBUTION_BLUEPRINT_WEIGHTS[id]);
        expect(points).toBeGreaterThanOrEqual(0);
        expect(points).toBeLessThanOrEqual(max);
      }
    }
  });

  it("never calls a project ready while something has to be checked first", () => {
    for (const patch of [
      { license: null },
      { license: "SSPL-1.0" },
      { license: undefined, homepage: undefined },
      { pushedAt: ago(400) },
      { pushedAt: null },
      { isFork: true },
    ]) {
      expect(plan(patch)).toMatchObject({ level: "promising" });
      expect(plan(patch).warnings.length).toBeGreaterThan(0);
    }
    expect(plan({ license: null, pushedAt: ago(400) }).level).toBe("difficult");
  });
});

describe("warnings", () => {
  it("lists the most serious first", () => {
    expect(codes({ license: null, pushedAt: ago(400), isFork: true })).toEqual([
      "license-missing", "inactive", "fork",
    ]);
    expect(codes({ license: undefined, homepage: undefined, pushedAt: null })).toEqual([
      "license-unknown", "activity-unknown",
    ]);
    expect(plan({ license: "BUSL-1.1" }).warnings).toEqual([{ code: "license-restricted", value: "BUSL-1.1" }]);
    expect(plan({ pushedAt: ago(400) }).warnings).toEqual([{ code: "inactive", value: 400 }]);
  });

  it("offers no plan for an archived project, only where to go instead", () => {
    const blueprint = plan({ archived: true, isFork: true, parentFullName: "origin/tool" });
    expect(blueprint).toMatchObject({
      score: 0, level: "closed", factors: [], steps: [], commands: [], ideas: [],
      warnings: [{ code: "archived" }, { code: "fork" }],
    });
    expect(blueprint.links).toEqual([
      { id: "repository", url: "https://github.com/Acme/tool", step: null },
      { id: "forks", url: "https://github.com/Acme/tool/forks", step: null },
      { id: "upstream", url: "https://github.com/origin/tool", step: null },
    ]);
  });
});

describe("links", () => {
  it("builds every link from the name and ties it to a step", () => {
    const base = "https://github.com/Acme/tool";
    expect(plan({ htmlUrl: "https://evil.example/Acme/tool" }).links).toEqual([
      { id: "repository", url: base, step: "readme" },
      { id: "homepage", url: "https://tool.example.com/docs", step: "readme" },
      { id: "contributing", url: `${base}/blob/HEAD/CONTRIBUTING.md`, step: "guidelines" },
      { id: "community", url: `${base}/community`, step: "guidelines" },
      {
        id: "good-first-issues",
        url: `${base}/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22`,
        step: "issue",
      },
      {
        id: "help-wanted",
        url: `${base}/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22help%20wanted%22`,
        step: "issue",
      },
      { id: "issues", url: `${base}/issues?q=is%3Aissue%20is%3Aopen`, step: "discuss" },
      { id: "discussions", url: `${base}/discussions`, step: "discuss" },
      { id: "fork", url: `${base}/fork`, step: "pull-request" },
    ]);
  });

  it("uses a safe default branch and HEAD instead of anything else", () => {
    const contributing = (defaultBranch: unknown) => url(plan({ defaultBranch }), "contributing");
    expect(contributing("release/2.x")).toBe(
      "https://github.com/Acme/tool/blob/release/2.x/CONTRIBUTING.md",
    );
    for (const branch of ["../../evil", "a//b", "/main", "-x", "main/", "a b", "main?x=1", "#x", "", null, 7]) {
      expect(contributing(branch)).toBe("https://github.com/Acme/tool/blob/HEAD/CONTRIBUTING.md");
    }
  });

  it.each([
    "http://tool.example.com",
    "javascript:alert(1)",
    "https:tool",
    "https://user:pass@tool.example.com",
    "https://localhost/x",
    "https://printer.local",
    "https://192.168.0.1/",
    "https://[::1]/",
    "https://2130706433/",
    "tool.example.com",
    "https://GitHub.com/acme/Tool/",
    `https://tool.example.com/${"x".repeat(600)}`,
    42,
  ])("leaves out the website %s", (homepage) => {
    expect(url(plan({ homepage }), "homepage")).toBeUndefined();
  });

  it("points a fork to its original, unless that name is unusable", () => {
    expect(url(plan({ isFork: true, parentFullName: "origin/tool" }), "upstream")).toBe(
      "https://github.com/origin/tool",
    );
    expect(url(plan({ parentFullName: "origin/tool" }), "upstream")).toBeUndefined();
    for (const parentFullName of ["origin/../x", "ACME/TOOL", "", null]) {
      expect(url(plan({ isFork: true, parentFullName }), "upstream")).toBeUndefined();
    }
  });
});

describe("first tasks and commands", () => {
  it.each([
    [{ language: "TypeScript", topics: [] }, ["typescript", "setup-docs", "regression-test"]],
    [{ language: "Rust", topics: ["cli", "CLI"] }, ["command-line", "rust", "setup-docs", "regression-test"]],
    [{ language: "vue", topics: ["react"] }, ["interface", "setup-docs", "regression-test"]],
    [{ language: "Python", topics: ["docker", "llm", "i18n"] }, ["translation", "agents", "python", "setup-docs"]],
    [{ language: "Brainfuck", topics: [null, 3, "x"] }, ["setup-docs", "regression-test"]],
    [{ language: "Go", topics: ["awesome-list"] }, ["curated-entry", "setup-docs"]],
    [{ fullName: "a/Awesome-Go", language: "Go", topics: [] }, ["curated-entry", "setup-docs"]],
    [{ fullName: "a/awesomeness", language: "", topics: [] }, ["setup-docs", "regression-test"]],
  ])("suggests tasks for %j", (patch, ideas) => {
    expect(plan(patch).ideas).toEqual(ideas);
  });

  it("adds the usual commands of the language, not to a curated list", () => {
    const clone = ["git clone https://github.com/Acme/tool.git", "cd tool"];
    expect(plan().commands).toEqual([...clone, "cargo build", "cargo test"]);
    expect(plan({ language: "C++" }).commands).toEqual(clone);
    expect(plan({ topics: ["awesome"] }).commands).toEqual(clone);
    expect(plan({ fullName: "a/-x" }).commands[1]).toBe("cd ./-x");
  });
});

describe("robustness", () => {
  it.each([
    null, undefined, 5, "a/b", {}, { fullName: null }, { fullName: "tool" }, { fullName: "a/b/c" },
    { fullName: "a/.." }, { fullName: "../b" }, { fullName: "-a/b" }, { fullName: "a b/c" },
    { fullName: "a/b?x=1" }, { fullName: "a/b\n" + "c" }, { fullName: "https://github.com/a/b" },
    { fullName: `${"a".repeat(40)}/b` },
  ])("returns null for %j", (value) => {
    expect(buildContributionBlueprint(value as never, { now: NOW })).toBeNull();
  });

  it("copes with a bare name and with fields of the wrong type", () => {
    expect(buildContributionBlueprint({ fullName: " a/b " }, { now: NOW })).toMatchObject({
      fullName: "a/b", description: "", score: 41, level: "difficult",
    });
    const broken = plan({ description: {}, language: 4, topics: "cli", license: [], homepage: {}, archived: "no" });
    expect(broken.level).not.toBe("closed");
    expect(formatContributionBlueprint(broken)).not.toMatch(/undefined|null|NaN|\[object/);
  });

  it("does not change its input, repeats itself, and only falls back to the clock for a broken time", () => {
    const input = Object.freeze({ ...repo(), topics: Object.freeze(["cli"]) as string[] });
    const first = buildContributionBlueprint(input, { now: NOW });
    expect(buildContributionBlueprint(input, { now: Date.parse(NOW) })).toEqual(first);
    expect(buildContributionBlueprint(input, { now: new Date(NOW) })).toEqual(first);
    const fresh = repo({ pushedAt: new Date().toISOString() });
    for (const now of [undefined, null, NaN, "soon", new Date("x")]) {
      expect(buildContributionBlueprint(fresh, { now })!.factors[0].value).toBe(0);
    }
  });

  it("keeps known steps only, once and in order", () => {
    expect(normalizeContributionSteps(["issue", "readme", "issue", "x", null])).toEqual(["readme", "issue"]);
    for (const value of [null, "readme", { 0: "readme" }, 3]) expect(normalizeContributionSteps(value)).toEqual([]);
  });
});

describe("many repositories", () => {
  const records = [
    repo({ fullName: "b/second" }),
    repo({ fullName: "a/first" }),
    repo({ fullName: "c/old", pushedAt: ago(400) }),
    repo({ fullName: "A/First", license: null }),
    repo({ fullName: "d/closed", archived: true }),
    null,
    { fullName: "nope" },
  ];

  it("puts the easiest start first, whatever the order, and counts what it left out", () => {
    const batch = buildContributionBlueprints(records, { now: NOW });
    expect(batch.items.map(({ fullName }) => fullName)).toEqual(["a/first", "b/second", "c/old", "d/closed"]);
    expect(batch.skipped).toEqual({ invalid: 2, duplicate: 1 });
    expect(buildContributionBlueprints([...records].reverse(), { now: NOW })).toEqual(batch);
    for (const value of [null, undefined, "x", {}]) {
      expect(buildContributionBlueprints(value as never).items).toEqual([]);
    }
  });

  it("plans 5,000 repositories within 250 ms", () => {
    const languages = ["TypeScript", "Rust", "Python", "", "Go"];
    const many = Array.from({ length: 5000 }, (_, i) =>
      repo({
        fullName: `owner-${i % 4900}/repo-${i % 4900}`,
        language: languages[i % languages.length],
        topics: ["cli", "docker", `topic-${i}`],
        license: ["MIT", "Apache-2.0 OR MIT", undefined, "BUSL-1.1"][i % 4],
        homepage: `https://site-${i}.example.com/`,
        pushedAt: ago(i % 800),
        archived: i % 50 === 0,
      }),
    );
    // The best of several runs, so that a busy machine does not decide the result.
    let best = Infinity;
    for (let run = 0; run < 8 && best >= 250; run += 1) {
      const start = performance.now();
      const { items, skipped } = buildContributionBlueprints(many, { now: NOW });
      best = Math.min(best, performance.now() - start);
      expect([items.length, skipped.duplicate]).toEqual([4900, 100]);
    }
    expect(best).toBeLessThan(250);
  });
});

describe("text", () => {
  /** Every plan and every text the engine can produce. */
  const allText = (locale: string) => {
    const copy = contributionBlueprintCopy(locale);
    const collect = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : typeof value === "function"
          ? ["0", "1", "1,234", "MIT"].map((n) => String(value(n)))
          : Object.values(value as object).flatMap(collect);
    return collect(copy);
  };
  const shape = (value: unknown): unknown =>
    value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shape(entry)]))
      : typeof value;

  it("has the same complete set of texts in every language", () => {
    for (const locale of LOCALES) {
      expect(shape(contributionBlueprintCopy(locale))).toEqual(shape(contributionBlueprintCopy("en")));
      for (const line of allText(locale)) {
        expect(line.trim()).not.toBe("");
        expect(line).not.toMatch(/undefined|null|NaN/);
      }
    }
    expect(new Set(LOCALES.map((locale) => allText(locale).join())).size).toBe(LOCALES.length);
  });

  it("falls back to English", () => {
    for (const locale of ["fr", "", null, undefined, "__proto__"]) {
      expect(contributionBlueprintCopy(locale)).toBe(contributionBlueprintCopy("en"));
    }
    expect(contributionBlueprintCopy("zh-Hant")).toBe(contributionBlueprintCopy("zh-TW"));
  });

  it("fills in values and plurals", () => {
    const describeCode = (id: ContributionBlueprintFactorId, code: ContributionBlueprintFactorCode, value: number) =>
      describeContributionBlueprint({ id, code, value, points: 0, max: 0 }, "en");
    expect(describeCode("activity", "active", 0)).toBe("Pushed today.");
    expect(describeCode("activity", "active", 1)).toBe("Pushed 1 day ago.");
    expect(describeCode("community", "forks", 1)).toBe("Forked once.");
    expect(describeCode("issues", "issues-many", 12345)).toContain("12,345");
    expect(describeContributionBlueprint({ code: "inactive", value: 400 }, "ko")).toContain("400일");
    expect(describeContributionReadiness(plan(), "en")).toBe("Readiness 100 / 100 · A good place to start");
    expect(describeContributionReadiness(plan({ archived: true }), "en")).toBe("Archived, takes no contributions");
  });
});

describe("Markdown", () => {
  it("writes the whole plan with the progress", () => {
    const markdown = formatContributionBlueprint(plan(), { locale: "en", completed: ["readme"] });
    expect(markdown).toContain("## Contribution blueprint: `Acme/tool`\n\n> Small and fast\n\n**Readiness 100 / 100");
    expect(markdown).toContain("- [x] **Read the README**");
    expect(markdown.match(/^- \[ \] /gm)).toHaveLength(5);
    expect(markdown).toContain("[Project website](<https://tool.example.com/docs>)");
    expect(markdown).toContain("```sh\ngit clone https://github.com/Acme/tool.git\ncd tool\ncargo build\ncargo test\n```");
    expect(markdown).toContain("- License 25/25 — Uses the MIT license.");
    expect(markdown).not.toContain("Before you start");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("stays short for an archived project", () => {
    const markdown = formatContributionBlueprint(plan({ archived: true }), { locale: "en" });
    expect(markdown).toContain("**Archived, takes no contributions**");
    expect(markdown).toContain("[Browse forks](<https://github.com/Acme/tool/forks>)");
    expect(markdown).not.toMatch(/- \[ \]|```|\/100/);
  });

  it.each(LOCALES)("is complete in %s", (locale) => {
    const copy = contributionBlueprintCopy(locale);
    const markdown = formatContributionBlueprint(plan({ license: null }), { locale });
    for (const heading of ["warnings", "factors", "steps", "ideas", "commands"] as const) {
      expect(markdown).toContain(`### ${copy.headings[heading]}\n`);
    }
    for (const step of CONTRIBUTION_BLUEPRINT_STEPS) expect(markdown).toContain(copy.steps[step].title);
  });

  it("redacts credentials and never copies private or unknown fields", () => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    const markdown = formatContributionBlueprint(
      plan({
        description: `Use ${token} to log in`,
        homepage: `https://tool.example.com/?key=${token}`,
        note: "my private note",
        personalNote: "my private note",
      }),
      { locale: "en" },
    );
    expect(markdown).not.toContain(token);
    expect(markdown).not.toContain("private note");
    expect(markdown).not.toContain("Project website");

    const named = plan({ fullName: `acme/${token}` });
    expect(formatContributionBlueprint(named)).not.toContain(token);
    expect(contributionBlueprintFilename(named)).toBe("contribution-project.md");
  });

  it("does not let a description change the document", () => {
    const markdown = formatContributionBlueprint(
      plan({ description: "a\n\n# Heading <img src=x onerror=alert(1)> [x](javascript:alert(1)) `code`\u202e" }),
      { locale: "en" },
    );
    const [quote] = markdown.split("\n").filter((line) => line.startsWith(">"));
    expect(quote).toBe("> a # Heading \\<img src=x onerror=alert(1)\\> \\[x\\](javascript:alert(1)) \\`code\\`");
    expect(markdown).not.toMatch(/^# /m);
  });

  it("proposes a file name that every system takes", () => {
    expect(contributionBlueprintFilename(plan())).toBe("contribution-acme-tool.md");
    expect(contributionBlueprintFilename(plan({ fullName: "a/..con.." }))).toBe("contribution-a-con.md");
    expect(contributionBlueprintFilename(plan({ fullName: `a/${"x-".repeat(50)}` }))).toMatch(
      /^contribution-[a-z0-9-]{1,80}\.md$/,
    );
  });
});

it("is exported by the package", () => {
  expect(core.buildContributionBlueprint).toBe(buildContributionBlueprint);
  expect(core.formatContributionBlueprint).toBe(formatContributionBlueprint);
});
