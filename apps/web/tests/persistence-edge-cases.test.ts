import { describe, expect, it } from "vitest";
import type { AsterismState, Decision, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  migrateAndNormalizeState,
  validateAndNormalizeImportedState,
} from "../src/store/stateMigrations";
import {
  formatAwesomeListSnippet,
  formatLibraryMarkdownDigest,
} from "../src/store/libraryExport";

function repo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "A focused developer tool",
    language: "TypeScript",
    stars: 1234,
    topics: ["devtools"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-01-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
  };
}

function minimalRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 2,
    config: { mode: "live", me: "tester" },
    ...overrides,
  };
}

describe("stateMigrations edge cases", () => {
  it("fills missing sections with safe defaults instead of throwing", () => {
    const result = validateAndNormalizeImportedState(minimalRaw());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const state = result.state;
    expect(state.version).toBe(2);
    expect(state.repos).toEqual({});
    expect(state.events).toEqual([]);
    expect(state.decisions).toEqual({});
    expect(state.suggestions).toEqual([]);
    expect(state.trending).toEqual({ repoNames: [], updatedAt: null });
    expect(state.config.tastemakers).toEqual([]);
    expect(state.config.excludedTastemakers).toEqual([]);
    expect(state.decisionAnnotations).toBeUndefined();
  });

  it("rejects backups whose version is missing or mixed", () => {
    const missing = validateAndNormalizeImportedState({
      config: { mode: "live", me: "tester" },
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/version/i);

    const v1 = validateAndNormalizeImportedState({ ...minimalRaw(), version: 1 });
    expect(v1.ok).toBe(false);

    const v3 = validateAndNormalizeImportedState({ ...minimalRaw(), version: 3 });
    expect(v3.ok).toBe(false);

    // A version of the wrong type is rejected instead of being coerced.
    const weird = validateAndNormalizeImportedState({ ...minimalRaw(), version: "2" });
    expect(weird.ok).toBe(false);
  });

  it("rejects a non-object payload without throwing", () => {
    for (const payload of [null, undefined, 42, "state", [], true]) {
      const result = validateAndNormalizeImportedState(payload);
      expect(result.ok).toBe(false);
    }
  });

  it("normalizes abnormal decision annotations and drops unusable entries", () => {
    const base = createDemoState();
    const raw = {
      ...base,
      version: 2,
      config: { ...base.config, mode: "live", me: "tester" },
      decisionAnnotations: {
        "acme/tool": { note: "keep this", tags: ["build", 42] },
        "acme/other": { note: 123, tags: "not-an-array" },
        "acme/empty": {},
        "": { note: "blank key" },
        "acme/not-an-object": "nope",
      },
    } as unknown as AsterismState;

    const annotations = migrateAndNormalizeState(raw).decisionAnnotations;
    expect(annotations).toBeDefined();
    expect(annotations?.["acme/tool"]).toEqual({ note: "keep this", tags: ["build"] });
    expect(annotations?.["acme/other"]).toBeUndefined();
    expect(annotations?.["acme/empty"]).toBeUndefined();
    expect(annotations?.["acme/not-an-object"]).toBeUndefined();
    expect(annotations?.[""]).toBeUndefined();
  });

  it("drops the whole annotation map when nothing in it is usable", () => {
    const base = createDemoState();
    const raw = {
      ...base,
      version: 2,
      config: { ...base.config, mode: "live", me: "tester" },
      decisionAnnotations: { "acme/tool": { note: 123 } },
    } as unknown as AsterismState;

    expect(migrateAndNormalizeState(raw).decisionAnnotations).toBeUndefined();
  });

  it("imports a backup without the annotations that have the wrong types", () => {
    const result = validateAndNormalizeImportedState(
      minimalRaw({ decisionAnnotations: { "acme/tool": { note: 123 }, "acme/ok": { note: "n" } } }),
    );
    expect(result.ok && result.state.decisionAnnotations).toEqual({ "acme/ok": { note: "n" } });
  });

  it("normalizes excluded tastemakers to lowercase, trimmed and unique", () => {
    const result = validateAndNormalizeImportedState(
      minimalRaw({
        config: {
          mode: "live",
          me: "tester",
          excludedTastemakers: ["Alice", "alice", "  BOB  ", "bob", "", "carol"],
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.config.excludedTastemakers).toEqual(["alice", "bob", "carol"]);
  });

  it("drops non-string entries in excluded tastemakers and survives a non-array value", () => {
    const mixed = validateAndNormalizeImportedState(
      minimalRaw({
        config: {
          mode: "live",
          me: "tester",
          excludedTastemakers: ["alice", 42, null, { login: "bob" }, "Carol"],
        },
      }),
    );
    expect(mixed.ok).toBe(true);
    if (mixed.ok) expect(mixed.state.config.excludedTastemakers).toEqual(["alice", "carol"]);

    const notArray = validateAndNormalizeImportedState(
      minimalRaw({
        config: { mode: "live", me: "tester", excludedTastemakers: "alice" },
      }),
    );
    expect(notArray.ok && notArray.state.config).toMatchObject({ me: "tester", excludedTastemakers: [] });
  });

  it("normalizes a state passed directly to migrateAndNormalizeState", () => {
    const base = createDemoState();
    const broken = {
      ...base,
      version: 2,
      config: {
        ...base.config,
        excludedTastemakers: ["Alice", "ALICE", " bob "],
      },
      decisionAnnotations: {
        "acme/tool": { note: "keep", tags: ["a", 1] },
      },
    } as unknown as AsterismState;

    const normalized = migrateAndNormalizeState(broken);
    expect(normalized.version).toBe(2);
    expect(normalized.config.excludedTastemakers).toEqual(["alice", "bob"]);
    expect(normalized.decisionAnnotations?.["acme/tool"]).toEqual({ note: "keep", tags: ["a"] });
  });
});

describe("libraryExport edge cases", () => {
  function exportState(overrides: {
    description?: string;
    note?: string;
    tags?: string[];
  } = {}): AsterismState {
    const base = createDemoState();
    const decision: Decision = {
      repo: "acme/tool",
      decision: "keep",
      decidedAt: "2026-03-02T10:00:00Z",
      note: overrides.note ?? "",
      tags: overrides.tags ?? [],
    };
    return {
      ...base,
      config: { ...base.config, mode: "live", me: "me" },
      repos: {
        ...base.repos,
        "acme/tool": repo("acme/tool", {
          description: overrides.description ?? "A focused developer tool",
        }),
      },
      events: [
        {
          login: "alice",
          repo: "acme/tool",
          starredAt: "2026-02-02T00:00:00Z",
          starsWhenSeen: 1000,
        },
      ],
      decisions: { "acme/tool": decision },
    };
  }

  it("keeps markdown link syntax intact for special characters in the description", () => {
    const state = exportState({
      description: "Uses [brackets] and | pipes and *emphasis* and _underscores_",
    });
    const digest = formatLibraryMarkdownDigest(state, { locale: "en" });
    // The heading link is built from the repo name, not the description, so it stays well formed.
    expect(digest).toContain("### [acme/tool](https://github.com/acme/tool)");
    expect(digest).toContain("[brackets]");
    expect(digest).toContain("| pipes");
  });

  it("collapses newlines in descriptions and notes so the digest structure cannot be broken", () => {
    const state = exportState({
      description: "line one\nline two\n\n## Injected heading",
      note: "note line\n- injected list item",
    });
    const digest = formatLibraryMarkdownDigest(state, { locale: "en" });

    // Only the known headings exist: no description text becomes a heading.
    const lines = digest.split("\n");
    const headings = lines.filter((line) => line.startsWith("#"));
    expect(headings.every((line) => /^#{1,3} /.test(line))).toBe(true);
    expect(headings.filter((line) => line.startsWith("#### "))).toEqual([]);
    // The injected text stays inside a field value; it never starts a line.
    expect(lines.some((line) => line.trimStart().startsWith("## Injected heading"))).toBe(false);
    expect(lines.some((line) => line.trimStart().startsWith("- injected list item"))).toBe(false);
    expect(digest).toContain("line one line two ## Injected heading");
  });

  it("produces a deterministic digest for the same state", () => {
    const state = exportState({ description: "Stable [output]" });
    const a = formatLibraryMarkdownDigest(state, { locale: "en", date: "2026-12-22" });
    const b = formatLibraryMarkdownDigest(state, { locale: "en", date: "2026-12-22" });
    expect(a).toBe(b);
  });

  it("keeps the awesome list snippet on one line per repository", () => {
    const state = exportState({
      description: "multi\nline [description] with pipe |",
    });
    const snippet = formatAwesomeListSnippet(state, { locale: "en" });
    const lines = snippet.split("\n").filter(Boolean);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(
      "- [acme/tool](https://github.com/acme/tool) - multi line [description] with pipe |",
    );
  });

  it("does not throw when a repository is missing from the repo map", () => {
    const base = createDemoState();
    const state: AsterismState = {
      ...base,
      config: { ...base.config, mode: "live", me: "me" },
      repos: {},
      events: [],
      decisions: {
        "ghost/repo": {
          repo: "ghost/repo",
          decision: "keep",
          decidedAt: "2026-03-02T10:00:00Z",
        },
      },
    };
    const digest = formatLibraryMarkdownDigest(state, { locale: "en" });
    expect(digest).toContain("### [ghost/repo](https://github.com/ghost/repo)");
  });
});
