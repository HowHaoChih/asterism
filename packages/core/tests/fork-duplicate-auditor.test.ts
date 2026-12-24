import { describe, expect, it } from "vitest";
import {
  auditForkAndDuplicateStars,
  FORK_DUPLICATE_AUDIT_MAX_FINDINGS,
  formatForkDuplicateAuditMarkdown,
  normalizeAuditHomepage,
  resolveForkDuplicateAuditLocale,
  type AuditRepoInput,
  type DuplicateAuditFinding,
  type ForkDuplicateAuditReport,
} from "../src/forkDuplicateAuditor.ts";

/**
 * A credential-shaped string is assembled at run time, so the source file
 * never contains a literal that a push-protection scanner could flag.
 */
const FAKE_TOKEN = ["gh", "p", "_", "A".repeat(40)].join("");

interface Overrides {
  stars?: number | null;
  archived?: boolean;
  isFork?: boolean;
  parentFullName?: string | null;
  homepage?: string | null;
  language?: string | null;
  topics?: readonly string[];
  pushedAt?: string | null;
  personalNote?: string | null;
}

function repo(fullName: string, overrides: Overrides = {}): AuditRepoInput {
  return {
    fullName,
    stars: 100,
    archived: false,
    isFork: false,
    parentFullName: null,
    homepage: null,
    language: "TypeScript",
    topics: [],
    pushedAt: "2026-11-01T00:00:00Z",
    personalNote: null,
    ...overrides,
  };
}

/** A library where every project stands on its own. */
function healthyLibrary(size: number): AuditRepoInput[] {
  return Array.from({ length: size }, (_, index) =>
    repo("acme/project-" + index, { topics: ["topic-" + index] }),
  );
}

function kindsOf(findings: readonly DuplicateAuditFinding[]): string[] {
  return findings.map((finding) => finding.kind);
}

function findByPair(
  findings: readonly DuplicateAuditFinding[],
  keep: string,
  retire: string,
): DuplicateAuditFinding | undefined {
  return findings.find(
    (finding) =>
      finding.keepFullName.toLowerCase() === keep.toLowerCase() &&
      finding.retireFullName.toLowerCase() === retire.toLowerCase(),
  );
}

describe("auditForkAndDuplicateStars: empty and healthy libraries", () => {
  it("returns an empty report for an empty library", () => {
    const report = auditForkAndDuplicateStars([]);
    expect(report.findings).toEqual([]);
    expect(report.totalReposScanned).toBe(0);
    expect(report.retirableCount).toBe(0);
    expect(report.countsByKind).toEqual({
      fork_and_parent: 0,
      shared_homepage: 0,
      archived_replacement: 0,
    });
  });

  it("falls back to English when no locale is given", () => {
    const report = auditForkAndDuplicateStars([]);
    expect(report.locale).toBe("en");
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("reports nothing for a library of distinct projects", () => {
    const report = auditForkAndDuplicateStars(healthyLibrary(50));
    expect(report.findings).toEqual([]);
    expect(report.retirableCount).toBe(0);
    expect(report.totalReposScanned).toBe(50);
  });

  it("scans every repository of a healthy library", () => {
    const report = auditForkAndDuplicateStars(healthyLibrary(200));
    expect(report.totalReposScanned).toBe(200);
  });

  it("ignores repositories without a usable name", () => {
    const report = auditForkAndDuplicateStars([
      { fullName: "" },
      { fullName: "no-owner" },
      repo("acme/valid"),
    ]);
    expect(report.totalReposScanned).toBe(1);
  });

  it("counts a repository that appears twice only once", () => {
    const report = auditForkAndDuplicateStars([
      repo("acme/same"),
      repo("acme/same"),
      repo("ACME/SAME"),
    ]);
    expect(report.totalReposScanned).toBe(1);
  });

  it("keeps the first record when a name appears twice", () => {
    const report = auditForkAndDuplicateStars([
      repo("acme/twin", { stars: 5 }),
      repo("acme/twin", { stars: 900 }),
    ]);
    expect(report.totalReposScanned).toBe(1);
  });
});

describe("auditForkAndDuplicateStars: fork and parent", () => {
  it("keeps the parent and retires the fork", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("fork_and_parent");
    expect(report.findings[0].keepFullName).toBe("facebook/react");
    expect(report.findings[0].retireFullName).toBe("someone/react");
  });

  it("ignores a fork whose parent is not starred", () => {
    const report = auditForkAndDuplicateStars([
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("matches the parent name without regard to case", () => {
    const report = auditForkAndDuplicateStars([
      repo("Facebook/React"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].keepFullName).toBe("Facebook/React");
  });

  it("ignores a repository that only names a parent but is no fork", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: false, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a fork that names no parent", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: null }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a repository that claims itself as its parent", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("keeps the parent when the parent is still alive", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { stars: 100, archived: false }),
      repo(
        "someone/react",
        { isFork: true, parentFullName: "facebook/react", stars: 5, archived: false },
      ),
    ]);
    expect(report.findings[0].keepFullName).toBe("facebook/react");
  });

  it("keeps the fork when the parent is archived and the fork is alive", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { stars: 100, archived: true }),
      repo(
        "someone/react",
        { isFork: true, parentFullName: "facebook/react", stars: 400, archived: false },
      ),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].keepFullName).toBe("someone/react");
    expect(report.findings[0].retireFullName).toBe("facebook/react");
  });

  it("keeps the fork when the parent is archived and the fork was pushed later", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", {
        stars: 0,
        archived: true,
        pushedAt: "2019-01-01T00:00:00Z",
      }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        stars: 0,
        archived: false,
        pushedAt: "2026-10-01T00:00:00Z",
      }),
    ]);
    expect(report.findings[0].keepFullName).toBe("someone/react");
  });

  it("keeps the parent when both the parent and the fork are archived", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { stars: 900, archived: true }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        stars: 10,
        archived: true,
      }),
    ]);
    expect(report.findings[0].keepFullName).toBe("facebook/react");
    expect(report.findings[0].retireFullName).toBe("someone/react");
  });

  it("keeps the parent when the fork shows no sign of life", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { stars: 900, archived: true, pushedAt: null }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        stars: 0,
        archived: false,
        pushedAt: null,
      }),
    ]);
    expect(report.findings[0].keepFullName).toBe("facebook/react");
  });

  it("names the parent as the shared signal", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings[0].sharedSignal.toLowerCase()).toContain("facebook/react");
  });

  it("reports several forks of the same parent separately", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("one/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("two/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toHaveLength(2);
    expect(report.findings.every((f) => f.keepFullName === "facebook/react")).toBe(true);
  });
});

describe("auditForkAndDuplicateStars: archived replacement", () => {
  it("keeps the living project and retires the archived original", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/widget", { archived: true, language: "Rust" }),
      repo("new-owner/widget", { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("archived_replacement");
    expect(report.findings[0].keepFullName).toBe("new-owner/widget");
    expect(report.findings[0].retireFullName).toBe("old-owner/widget");
  });

  it("confirms the pair through a shared topic", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/widget", { archived: true, language: "Rust", topics: ["parser"] }),
      repo("new-owner/widget", { archived: false, language: "Go", topics: ["parser"] }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("archived_replacement");
  });

  it("requires a shared language or a shared topic", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/widget", { archived: true, language: "Rust", topics: ["parser"] }),
      repo("new-owner/widget", { archived: false, language: "Go", topics: ["compiler"] }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores two projects that are both alive", () => {
    const report = auditForkAndDuplicateStars([
      repo("one-owner/widget", { archived: false, language: "Rust" }),
      repo("new-owner/widget", { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores two projects that are both archived", () => {
    const report = auditForkAndDuplicateStars([
      repo("one-owner/widget", { archived: true, language: "Rust" }),
      repo("new-owner/widget", { archived: true, language: "Rust" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores projects whose names only differ in case", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/widget", { archived: true, language: "Rust" }),
      repo("new-owner/Widget", { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toHaveLength(1);
  });

  it("ignores names shorter than three characters", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/ab", { archived: true, language: "Rust" }),
      repo("new-owner/ab", { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it.each([
    "docs",
    "blog",
    "app",
    "web",
    "cli",
    "test",
    "demo",
    "examples",
    "dotfiles",
    "awesome",
  ])("ignores the generic name %s", (name) => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/" + name, { archived: true, language: "Rust" }),
      repo("new-owner/" + name, { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("still reports a specific name that starts like a generic one", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/docs-site", { archived: true, language: "Rust" }),
      repo("new-owner/docs-site", { archived: false, language: "Rust" }),
    ]);
    expect(report.findings).toHaveLength(1);
  });

  it("keeps the better of two living replacements", () => {
    const report = auditForkAndDuplicateStars([
      repo("old-owner/widget", { archived: true, language: "Rust" }),
      repo("small-owner/widget", { archived: false, language: "Rust", stars: 5 }),
      repo("big-owner/widget", { archived: false, language: "Rust", stars: 900 }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].keepFullName).toBe("big-owner/widget");
  });

  it("does not report a pair already reported as a fork", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { archived: true, language: "Rust" }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        archived: false,
        language: "Rust",
        stars: 900,
      }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("fork_and_parent");
  });
});

describe("auditForkAndDuplicateStars: shared homepage", () => {
  it("keeps the more starred project that shares a site", () => {
    const report = auditForkAndDuplicateStars([
      repo("small-owner/tool", { homepage: "https://example.com/tool", stars: 5 }),
      repo("big-owner/tool", { homepage: "https://example.com/tool", stars: 900 }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("shared_homepage");
    expect(report.findings[0].keepFullName).toBe("big-owner/tool");
    expect(report.findings[0].retireFullName).toBe("small-owner/tool");
  });

  it("keeps the living project even when it has fewer stars", () => {
    const report = auditForkAndDuplicateStars([
      repo("sealed-owner/tool", {
        homepage: "https://example.com/tool",
        stars: 900,
        archived: true,
      }),
      repo("live-owner/tool", { homepage: "https://example.com/tool", stars: 5 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("live-owner/tool");
  });

  it("breaks a tie on the name", () => {
    const report = auditForkAndDuplicateStars([
      repo("bravo-owner/tool", { homepage: "https://example.com/tool", stars: 10 }),
      repo("alpha-owner/tool", { homepage: "https://example.com/tool", stars: 10 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("alpha-owner/tool");
  });

  it("ignores a trailing slash difference", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool/" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(report.findings).toHaveLength(1);
  });

  it("ignores a difference in letter case", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://Example.COM/Tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(report.findings).toHaveLength(1);
  });

  it("ignores a different path", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/other" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a different host", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://other.example/tool" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it.each([
    "https://github.com/owner/project",
    "https://gitlab.com/owner/project",
    "https://npmjs.com/package",
    "https://pypi.org/project/",
    "https://crates.io/crates/project",
    "http://localhost:3000/app",
  ])("ignores the generic site %s", (homepage) => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage }),
      repo("two/tool", { homepage }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a bare address", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "http://192.168.0.10/app" }),
      repo("two/tool", { homepage: "http://192.168.0.10/app" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a site without a path", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/" }),
      repo("two/tool", { homepage: "https://example.com" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("ignores a homepage that is not an http address", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "ftp://example.com/tool" }),
      repo("two/tool", { homepage: "ftp://example.com/tool" }),
    ]);
    expect(report.findings).toEqual([]);
  });

  it("does not report a pair already reported as a fork", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { homepage: "https://example.com/react" }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        homepage: "https://example.com/react",
      }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].kind).toBe("fork_and_parent");
  });

  it("keeps one project and retires the rest of a shared site", () => {
    const report = auditForkAndDuplicateStars([
      repo("small-owner/tool", { homepage: "https://example.com/tool", stars: 5 }),
      repo("big-owner/tool", { homepage: "https://example.com/tool", stars: 900 }),
      repo("mid-owner/tool", { homepage: "https://example.com/tool", stars: 50 }),
    ]);
    expect(report.findings).toHaveLength(2);
    expect(report.findings.every((f) => f.keepFullName === "big-owner/tool")).toBe(true);
    expect(report.retirableCount).toBe(2);
  });

  it("names the normalized site as the shared signal", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(report.findings[0].sharedSignal).toBe("example.com/tool");
  });
});

describe("auditForkAndDuplicateStars: ordering and counters", () => {
  it("orders the findings by rule", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("old-owner/widget", { archived: true, language: "Rust" }),
      repo("new-owner/widget", { archived: false, language: "Rust" }),
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(kindsOf(report.findings)).toEqual([
      "fork_and_parent",
      "archived_replacement",
      "shared_homepage",
    ]);
  });

  it("orders the findings of one rule by name", () => {
    const report = auditForkAndDuplicateStars([
      repo("charlie/tool", { homepage: "https://example.com/tool" }),
      repo("alpha/tool", { homepage: "https://example.com/tool" }),
      repo("bravo/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(report.findings[0].keepFullName).toBe("alpha/tool");
  });

  it("counts the findings of every rule", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("old-owner/widget", { archived: true, language: "Rust" }),
      repo("new-owner/widget", { archived: false, language: "Rust" }),
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    expect(report.countsByKind.fork_and_parent).toBe(1);
    expect(report.countsByKind.archived_replacement).toBe(1);
    expect(report.countsByKind.shared_homepage).toBe(1);
  });

  it("counts a repository that should be retired only once", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("one/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("two/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    expect(report.findings).toHaveLength(2);
    expect(report.retirableCount).toBe(2);
  });

  it("finds a pair by the two names it involves", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    const finding = findByPair(report.findings, "facebook/react", "someone/react");
    expect(finding).toBeDefined();
    expect(finding?.kind).toBe("fork_and_parent");
    expect(findByPair(report.findings, "someone/react", "facebook/react")).toBeUndefined();
  });

  it("gives every finding a distinct identifier", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ]);
    const ids = report.findings.map((finding) => finding.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("gives the same input the same identifiers", () => {
    const input = [
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ];
    const first = auditForkAndDuplicateStars(input);
    const second = auditForkAndDuplicateStars(input);
    expect(first.findings[0].id).toBe(second.findings[0].id);
  });

  it("does not depend on the order of the input", () => {
    const input = [
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
      repo("one/tool", { homepage: "https://example.com/tool" }),
      repo("two/tool", { homepage: "https://example.com/tool" }),
    ];
    const forward = auditForkAndDuplicateStars(input);
    const backward = auditForkAndDuplicateStars(input.slice().reverse());
    expect(backward.findings).toEqual(forward.findings);
  });
});

describe("auditForkAndDuplicateStars: truncation", () => {
  function forkPairs(count: number): AuditRepoInput[] {
    const input: AuditRepoInput[] = [];
    for (let index = 0; index < count; index += 1) {
      input.push(repo("parent-" + index + "/project"));
      input.push(
        repo("fork-" + index + "/project", {
          isFork: true,
          parentFullName: "parent-" + index + "/project",
        }),
      );
    }
    return input;
  }

  it("keeps the findings within the requested budget", () => {
    const report = auditForkAndDuplicateStars(forkPairs(50), { maxFindings: 5 });
    expect(report.findings).toHaveLength(5);
  });

  it("cuts the list at two hundred findings by default", () => {
    const report = auditForkAndDuplicateStars(forkPairs(250));
    expect(report.findings).toHaveLength(FORK_DUPLICATE_AUDIT_MAX_FINDINGS);
  });

  it("says in the summary that the list was cut short", () => {
    const report = auditForkAndDuplicateStars(forkPairs(250), { locale: "en" });
    expect(report.summaryText).toContain("250");
    expect(report.summaryText).toContain("200");
  });

  it("keeps the counters aligned with the listed findings", () => {
    const report = auditForkAndDuplicateStars(forkPairs(50), { maxFindings: 5 });
    const total =
      report.countsByKind.fork_and_parent +
      report.countsByKind.shared_homepage +
      report.countsByKind.archived_replacement;
    expect(total).toBe(report.findings.length);
    expect(report.findings).toHaveLength(5);
  });

  it("counts the listed suggestions, not the whole scan", () => {
    const report = auditForkAndDuplicateStars(forkPairs(50), { maxFindings: 5 });
    expect(report.countsByKind.fork_and_parent).toBe(5);
    expect(report.retirableCount).toBe(5);
  });

  it("treats a nonsensical budget as the default", () => {
    const report = auditForkAndDuplicateStars(forkPairs(250), {
      maxFindings: Number.NaN,
    });
    expect(report.findings).toHaveLength(FORK_DUPLICATE_AUDIT_MAX_FINDINGS);
  });

  it("treats a negative budget as the default", () => {
    const report = auditForkAndDuplicateStars(forkPairs(250), { maxFindings: -3 });
    expect(report.findings).toHaveLength(FORK_DUPLICATE_AUDIT_MAX_FINDINGS);
  });
});

describe("auditForkAndDuplicateStars: privacy", () => {
  it("never repeats a personal note", () => {
    const note = "private reasoning about " + FAKE_TOKEN;
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { personalNote: note }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        personalNote: note,
      }),
    ]);
    expect(JSON.stringify(report)).not.toContain(note);
    expect(JSON.stringify(report)).not.toContain(FAKE_TOKEN);
  });

  it("never repeats a personal note in the Markdown export", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { personalNote: "my private note" }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        personalNote: "my private note",
      }),
    ]);
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).not.toContain("my private note");
  });

  it("masks a credential that hides in a homepage path", () => {
    const homepage = "https://example.com/" + FAKE_TOKEN;
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage }),
      repo("two/tool", { homepage }),
    ]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0].sharedSignal).not.toContain(FAKE_TOKEN);
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).not.toContain(FAKE_TOKEN);
  });

  it("writes only standard repository links into the Markdown export", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).toContain("(https://github.com/facebook/react)");
    expect(markdown).toContain("(https://github.com/someone/react)");
    const links = markdown.match(/\]\((https?:\/\/[^)]+)\)/g) ?? [];
    for (const link of links) {
      expect(link).toMatch(/\]\(https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\)/);
    }
  });
});

describe("auditForkAndDuplicateStars: hostile input", () => {
  it("survives a repository named after a prototype property", () => {
    const report = auditForkAndDuplicateStars([
      repo("__proto__/evil"),
      repo("constructor/evil"),
      repo("prototype/evil"),
    ]);
    expect(report.totalReposScanned).toBe(3);
    expect(report.findings).toEqual([]);
  });

  it("does not pollute the prototype of anything", () => {
    auditForkAndDuplicateStars([
      repo("__proto__/evil"),
      repo("constructor/evil"),
      repo("prototype/evil"),
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("treats a star count that is not a number as zero", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool", stars: Number.NaN }),
      repo("two/tool", { homepage: "https://example.com/tool", stars: 900 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("two/tool");
  });

  it("treats an infinite star count as zero", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", {
        homepage: "https://example.com/tool",
        stars: Number.POSITIVE_INFINITY,
      }),
      repo("two/tool", { homepage: "https://example.com/tool", stars: 900 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("two/tool");
  });

  it("treats a negative star count as zero", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool", stars: -50 }),
      repo("two/tool", { homepage: "https://example.com/tool", stars: 900 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("two/tool");
  });

  it("reads a missing star count as zero", () => {
    const report = auditForkAndDuplicateStars([
      repo("one/tool", { homepage: "https://example.com/tool", stars: null }),
      repo("two/tool", { homepage: "https://example.com/tool", stars: 900 }),
    ]);
    expect(report.findings[0].keepFullName).toBe("two/tool");
  });

  it("reads a broken push date as no date", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react", { archived: true, pushedAt: "not a date", stars: 0 }),
      repo("someone/react", {
        isFork: true,
        parentFullName: "facebook/react",
        pushedAt: "not a date",
        stars: 0,
      }),
    ]);
    expect(report.findings[0].keepFullName).toBe("facebook/react");
  });
});

describe("auditForkAndDuplicateStars: locales", () => {
  const locales = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

  function sample() {
    return [
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ];
  }

  it.each(locales)("writes the report in %s", (locale) => {
    const report = auditForkAndDuplicateStars(sample(), { locale });
    expect(report.locale).toBe(locale);
    expect(report.findings[0].reasonText.length).toBeGreaterThan(0);
    expect(report.summaryText.length).toBeGreaterThan(0);
  });

  it("writes a different sentence in every language", () => {
    const sentences = locales.map(
      (locale) => auditForkAndDuplicateStars(sample(), { locale }).findings[0].reasonText,
    );
    expect(new Set(sentences).size).toBe(locales.length);
  });

  it("falls back to English for an unknown language", () => {
    const report = auditForkAndDuplicateStars(sample(), { locale: "kl-GL" });
    expect(report.locale).toBe("en");
  });

  it("falls back to English for an empty language", () => {
    const report = auditForkAndDuplicateStars(sample(), { locale: "" });
    expect(report.locale).toBe("en");
  });

  it("resolves the language codes it knows", () => {
    expect(resolveForkDuplicateAuditLocale("zh-TW")).toBe("zh-TW");
    expect(resolveForkDuplicateAuditLocale("zh-CN")).toBe("zh-CN");
    expect(resolveForkDuplicateAuditLocale("en")).toBe("en");
    expect(resolveForkDuplicateAuditLocale("ja")).toBe("ja");
    expect(resolveForkDuplicateAuditLocale("ko")).toBe("ko");
    expect(resolveForkDuplicateAuditLocale("nope")).toBe("en");
    expect(resolveForkDuplicateAuditLocale(undefined)).toBe("en");
  });

  it("keeps internal codes out of the sentences", () => {
    for (const locale of locales) {
      const report = auditForkAndDuplicateStars(sample(), { locale });
      const reason = report.findings[0].reasonText;
      expect(reason).not.toContain("fork_and_parent");
      expect(reason).not.toContain("shared_homepage");
      expect(reason).not.toContain("archived_replacement");
    }
  });
});

describe("dismissed findings", () => {
  it("leaves them out of the list, the counters, the summary and the limit", () => {
    const library = ["a", "b", "c"].flatMap((name): AuditRepoInput[] => [
      { fullName: `up/${name}` },
      { fullName: `me/${name}`, isFork: true, parentFullName: `up/${name}` },
    ]);
    const all = auditForkAndDuplicateStars(library);
    expect(all.findings).toHaveLength(3);
    const rest = auditForkAndDuplicateStars(library, {
      excludeIds: new Set([all.findings[0]!.id]),
      maxFindings: 2,
    });
    expect(rest.findings).toEqual(all.findings.slice(1));
    expect(rest).toMatchObject({ retirableCount: 2, countsByKind: { fork_and_parent: 2 } });
    expect(rest.summaryText).toContain("found 2 ");
    expect(rest.summaryText).not.toContain("in total");
  });
});

describe("normalizeAuditHomepage", () => {
  it("keeps the host and the path", () => {
    expect(normalizeAuditHomepage("https://example.com/tool")).toBe("example.com/tool");
  });

  it("removes a trailing slash", () => {
    expect(normalizeAuditHomepage("https://example.com/tool/")).toBe("example.com/tool");
  });

  it("lowercases the result", () => {
    expect(normalizeAuditHomepage("https://Example.COM/Tool")).toBe("example.com/tool");
  });

  it("drops a generic host", () => {
    expect(normalizeAuditHomepage("https://github.com/owner/project")).toBeNull();
  });

  it("drops a bare address", () => {
    expect(normalizeAuditHomepage("http://10.0.0.1/app")).toBeNull();
  });

  it("drops a site without a path", () => {
    expect(normalizeAuditHomepage("https://example.com")).toBeNull();
  });

  it("drops a homepage that is missing", () => {
    expect(normalizeAuditHomepage(null)).toBeNull();
    expect(normalizeAuditHomepage(undefined)).toBeNull();
    expect(normalizeAuditHomepage("   ")).toBeNull();
  });

  it("drops a homepage that is not an address", () => {
    expect(normalizeAuditHomepage("not a url")).toBeNull();
  });
});

describe("formatForkDuplicateAuditMarkdown", () => {
  it("writes a title in the language of the report", () => {
    const report = auditForkAndDuplicateStars([], { locale: "ja" });
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown.startsWith("# ")).toBe(true);
    expect(markdown).not.toContain("fork_and_parent");
  });

  it("says so when there is nothing to clean up", () => {
    const report = auditForkAndDuplicateStars([], { locale: "en" });
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).toContain("No duplicate");
  });

  it("lists every finding in the table", () => {
    const report = auditForkAndDuplicateStars([
      repo("facebook/react"),
      repo("someone/react", { isFork: true, parentFullName: "facebook/react" }),
    ]);
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).toContain("facebook/react");
    expect(markdown).toContain("someone/react");
  });

  it("keeps a pipe inside a cell from breaking the table", () => {
    const report = auditForkAndDuplicateStars([
      repo("owner/weird|name", { homepage: "https://example.com/x" }),
      repo("other/weird|name", { homepage: "https://example.com/x" }),
    ]);
    const markdown = formatForkDuplicateAuditMarkdown(report);
    expect(markdown).not.toContain("owner/weird|name");
    expect(markdown).toContain("owner/weird\\|name");
  });

  it("survives a report that was never filled in", () => {
    const markdown = formatForkDuplicateAuditMarkdown(
      undefined as unknown as ForkDuplicateAuditReport,
    );
    expect(markdown.length).toBeGreaterThan(0);
  });
});

describe("auditForkAndDuplicateStars: scale", () => {
  it("audits five thousand repositories in well under a second", () => {
    const input: AuditRepoInput[] = [];
    for (let index = 0; index < 1666; index += 1) {
      input.push(repo("parent-" + index + "/project", { topics: ["topic-" + index] }));
      input.push(
        repo("fork-" + index + "/project", {
          isFork: true,
          parentFullName: "parent-" + index + "/project",
          topics: ["topic-" + index],
        }),
      );
      input.push(repo("owner-" + index + "/project", { topics: ["topic-" + index] }));
    }
    input.push(repo("site-a/project", { homepage: "https://example.com/tool" }));
    input.push(repo("site-b/project", { homepage: "https://example.com/tool" }));

    const report = auditForkAndDuplicateStars(input);
    expect(report.totalReposScanned).toBe(5000);
    expect(report.findings.length).toBeGreaterThan(0);

    // The middle of three runs, so one slow run on a busy machine does not
    // fail the build. The measured time is reported either way.
    const runs: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const started = performance.now();
      auditForkAndDuplicateStars(input);
      runs.push(performance.now() - started);
    }
    runs.sort((a, b) => a - b);
    const median = runs[1]!;
    console.info(
      "fork-duplicate-auditor: 5,000 repositories audited in " +
        median.toFixed(1) +
        " ms (runs: " +
        runs.map((run) => run.toFixed(1)).join(", ") +
        ")",
    );
    expect(median).toBeLessThan(250);
  });

  it("keeps the findings of a large library deterministic", () => {
    const input: AuditRepoInput[] = [];
    for (let index = 0; index < 1500; index += 1) {
      input.push(repo("parent-" + index + "/project"));
      input.push(
        repo("fork-" + index + "/project", {
          isFork: true,
          parentFullName: "parent-" + index + "/project",
        }),
      );
    }
    const first = auditForkAndDuplicateStars(input);
    const second = auditForkAndDuplicateStars(input);
    expect(second.findings.map((f) => f.id)).toEqual(first.findings.map((f) => f.id));
  });
});
