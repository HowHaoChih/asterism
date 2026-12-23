// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, type AsterismState, type Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  exportShareableStarterPack,
  exportTastemakersOpml,
  formatObsidianMarkdownBundle,
  formatWeeklySignalDigest,
} from "../src/store/digestExport";
import { classifyImportedJson } from "../src/store/stateTransitions";

const NOW = Date.parse("2026-03-10T00:00:00Z");

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A focused developer tool",
    language: "TypeScript",
    stars: 500,
    topics: [],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-03-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function star(login: string, repoName: string, starredAt: string, starsWhenSeen = 400) {
  return { login, repo: repoName, starredAt, starsWhenSeen };
}

function fixture(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: {
      ...base.config,
      mode: "live",
      me: "me",
      uiLanguage: undefined,
      tastemakers: [
        { login: "alice", note: "Rust tooling", weight: 1.2 },
        { login: "bob", note: "Databases", weight: 1 },
      ],
    },
    userOrgs: {},
    repos: {
      "acme/shared": repo("acme/shared"),
      "acme/gem": repo("acme/gem"),
      "acme/old": repo("acme/old"),
      "acme/earlier": repo("acme/earlier"),
      "acme/skipped": repo("acme/skipped"),
      "acme/saved": repo("acme/saved"),
    },
    events: [
      star("alice", "acme/shared", "2026-03-08T00:00:00Z"),
      star("bob", "acme/shared", "2026-03-09T00:00:00Z"),
      star("alice", "acme/gem", "2026-03-07T00:00:00Z"),
      star("alice", "acme/old", "2026-02-01T00:00:00Z"),
      // Starred by two people, but only one of them inside the window.
      star("alice", "acme/earlier", "2026-02-10T00:00:00Z"),
      star("bob", "acme/earlier", "2026-03-09T00:00:00Z"),
      star("alice", "acme/skipped", "2026-03-09T00:00:00Z"),
      star("stranger", "acme/saved", "2026-03-09T00:00:00Z"),
    ],
    decisions: {
      "acme/saved": {
        repo: "acme/saved",
        decision: "keep",
        decidedAt: "2026-03-09T12:00:00Z",
        note: "try **this** <script>\n# not a heading",
        tags: ["#rust", "local first"],
      },
      "acme/old": { repo: "acme/old", decision: "keep", decidedAt: "2026-02-02T00:00:00Z" },
      "acme/skipped": {
        repo: "acme/skipped",
        decision: "skip",
        decidedAt: "2026-03-09T00:00:00Z",
        reason: "private opinion",
      },
    },
  };
}

function section(digest: string, title: string): string {
  return digest.split(`## ${title}\n`)[1]?.split("\n## ")[0] ?? "";
}

describe("exportTastemakersOpml", () => {
  const hostile = `a&b<c>"d'e`;

  it("produces well-formed OPML 2.0 with one Atom feed per tastemaker", () => {
    const xml = exportTastemakersOpml(
      [
        { login: "alice", note: "secret note", weight: 1 },
        { login: "@Alice", note: "", weight: 1 },
        { login: hostile, note: "", weight: 1 },
        { login: "  ", note: "", weight: 1 },
        { login: "x\uD800\u0001y", note: "", weight: 1 },
      ],
      { title: hostile, now: NOW },
    );
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.documentElement.getAttribute("version")).toBe("2.0");
    const outlines = [...doc.querySelectorAll("outline")];
    expect(outlines).toHaveLength(3);
    expect(outlines[0].getAttribute("xmlUrl")).toBe("https://github.com/alice.atom");
    expect(outlines[0].getAttribute("htmlUrl")).toBe("https://github.com/alice");
    expect(outlines[1].getAttribute("xmlUrl")).toBe(
      `https://github.com/${encodeURIComponent(hostile)}.atom`,
    );
    expect(xml).not.toContain("secret note");
  });

  it("escapes all five XML entities", () => {
    const xml = exportTastemakersOpml([{ login: hostile, note: "", weight: 1 }], {
      title: hostile,
      now: NOW,
    });
    const escaped = "a&amp;b&lt;c&gt;&quot;d&apos;e";
    expect(xml).toContain(`<title>${escaped}</title>`);
    expect(xml).toContain(`text="${escaped}"`);
  });
});

describe("formatWeeklySignalDigest", () => {
  const digest = () => formatWeeklySignalDigest(fixture(), { now: NOW, locale: "en" });

  it("lists consensus and exclusive gems from the window", () => {
    const consensus = section(digest(), "Top consensus signals");
    expect(consensus).toContain("[acme/shared](https://github.com/acme/shared)");
    expect(consensus).toContain("People: 2");
    expect(consensus).toContain("@alice, @bob");
    expect(consensus).not.toContain("acme/earlier");

    const gems = section(digest(), "Top exclusive gems");
    expect(gems).toContain("acme/gem");
    expect(gems).toContain("Stars: 500 (+100)");
    // Not exclusive: alice starred it before the window.
    expect(gems).not.toContain("acme/earlier");
    expect(gems).not.toContain("acme/shared");
  });

  it("applies the window to every section and omits skip decisions", () => {
    const out = digest();
    expect(out).not.toContain("acme/old");
    expect(out).not.toContain("acme/skipped");
    expect(out).not.toContain("private opinion");
    const stats = section(out, "Summary");
    expect(stats).toContain("Active curators: 2");
    expect(stats).toContain("New stars: 5");
    expect(stats).toContain("Saved: 1");

    const wide = formatWeeklySignalDigest(fixture(), { now: NOW, days: 60, locale: "en" });
    expect(section(wide, "Saved this period")).toContain("acme/old");
  });

  it("escapes notes and normalizes tags", () => {
    const saved = section(digest(), "Saved this period");
    expect(saved).toContain("Note: try \\*\\*this\\*\\* \\<script\\> \\# not a heading");
    expect(saved).toContain("Tags: #rust #local-first");
  });

  it("does not emit non-http repository links", () => {
    const state = fixture();
    state.repos["acme/saved"].htmlUrl = "javascript:alert(1)";
    const out = formatWeeklySignalDigest(state, { now: NOW });
    expect(out).not.toContain("javascript:");
    expect(out).toContain("(https://github.com/acme/saved)");
  });

  it("renders distinct headings in all five locales", () => {
    const titles = SUPPORTED_LOCALES.map(
      (locale) => formatWeeklySignalDigest(fixture(), { now: NOW, locale }).split("\n")[0],
    );
    expect(new Set(titles).size).toBe(5);
    expect(titles[0]).toContain("每週訊號週報");
  });

  it("handles an empty period", () => {
    const out = formatWeeklySignalDigest(fixture(), { now: Date.parse("2030-01-01T00:00:00Z") });
    expect(out).toContain("_Nothing in this period._");
    expect(out).toContain("Saved: 0");
  });
});

describe("formatObsidianMarkdownBundle", () => {
  it("writes quoted YAML frontmatter and keeps the note body", () => {
    const state = fixture();
    state.repos["acme/saved"] = repo("acme/saved", { language: 'C: "sharp"\n---\u2028' });
    const file = formatObsidianMarkdownBundle(state).find((f) => f.filename === "acme__saved.md")!;
    const frontmatter = file.content.split("\n---\n")[0].split("\n").slice(1);
    expect(frontmatter.map((line) => line.split(":")[0])).toEqual([
      "title",
      "repo",
      "url",
      "stars",
      "language",
      "tags",
      "saved_at",
      "curators",
    ]);
    // Every value is JSON, which YAML reads as-is.
    const values = Object.fromEntries(
      frontmatter.map((line) => {
        const at = line.indexOf(": ");
        return [line.slice(0, at), JSON.parse(line.slice(at + 2))];
      }),
    );
    expect(values.language).toBe('C: "sharp"\n---\u2028');
    expect(file.content).not.toContain("\u2028");
    expect(values.tags).toEqual(["rust", "local-first"]);
    expect(values.curators).toEqual(["stranger"]);
    expect(values.stars).toBe(500);
    expect(file.content).toContain("try **this** <script>\n# not a heading");
  });

  it("produces safe, unique filenames", () => {
    const state = fixture();
    const names = ['o/a\\b:c*d?e"f<g>h|i', "o/x/y", "o/Tool", "o/tool", "CON", "..", `o/${"n".repeat(300)}`];
    state.decisions = Object.fromEntries(
      names.map((name) => [name, { repo: name, decision: "keep" as const, decidedAt: "" }]),
    );
    const files = formatObsidianMarkdownBundle(state).map((f) => f.filename);
    expect(files).toHaveLength(names.length);
    expect(new Set(files.map((f) => f.toLowerCase())).size).toBe(names.length);
    for (const name of files) {
      expect(name).not.toMatch(/[\\/:*?"<>|]/);
      expect(name).not.toMatch(/^\./);
      expect(name.length).toBeLessThanOrEqual(130);
    }
    expect(files).toContain("o__a-b-c-d-e-f-g-h-i.md");
    expect(files).toContain("_CON.md");
    expect(files).toContain("repository.md");
  });

  it("honours the savedRepos filter and never exports skips", () => {
    expect(formatObsidianMarkdownBundle(fixture())).toHaveLength(2);
    const only = formatObsidianMarkdownBundle(fixture(), {
      savedRepos: ["acme/old", "acme/skipped"],
    });
    expect(only.map((f) => f.filename)).toEqual(["acme__old.md"]);
  });
});

describe("exportShareableStarterPack", () => {
  const meta = { id: "mine", title: "My pack", description: "Shared" };
  const pat = `ghp_${"A1".repeat(18)}`;

  function loaded(): AsterismState {
    const state = fixture();
    state.config.tastemakers = [
      { login: "alice", note: `Rust ${pat}`, weight: 1.2, token: "LEAK-extra" } as never,
      { login: "ALICE", note: "dup", weight: 1 },
      { login: pat, note: "pasted token", weight: 1 },
      { login: "bob", note: "Databases", weight: Number.NaN },
    ];
    state.config.excludedPeople = { carol: "LEAK-excluded" };
    state.config.llm.apiKeyEnv = "LEAK_KEY_ENV";
    state.decisions["acme/saved"].note = "LEAK-note";
    return state;
  }

  it("contains only login, weight and note", () => {
    const json = exportShareableStarterPack(loaded(), {
      ...meta,
      description: `use github_pat_${"b".repeat(40)}`,
    });
    expect(JSON.parse(json)).toEqual({
      id: "mine",
      title: "My pack",
      description: "use [redacted]",
      tastemakers: [
        { login: "alice", weight: 1.2, note: "Rust [redacted]" },
        { login: "bob", weight: 1, note: "Databases" },
      ],
    });
    for (const leak of ["ghp_", "github_pat_", "LEAK", "private opinion", "acme/"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("is accepted by the existing follow-list importer", () => {
    const imported = classifyImportedJson(exportShareableStarterPack(fixture(), meta));
    expect(imported.kind).toBe("legacy");
  });
});
