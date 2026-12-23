import { describe, expect, it } from "vitest";
import {
  type AsterismState,
  type StarEvent,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { MAX_IMPORT_BYTES } from "../src/store/stateMigrations";
import {
  applyLegacyFollowImport,
  classifyImportedJson,
  createPreImportSnapshot,
  restorePreImportSnapshotState,
} from "../src/store/stateTransitions";

function backupWith(overrides: Record<string, unknown>): string {
  const base = createDemoState();
  return JSON.stringify({ ...base, ...overrides });
}

describe("backup import validation", () => {
  it("accepts a valid v2 backup and fills missing fields with safe defaults", () => {
    const valid = classifyImportedJson(JSON.stringify(createDemoState()));
    expect(valid.kind).toBe("backup");
    if (valid.kind === "backup") {
      expect(valid.state.version).toBe(2);
      expect(valid.state.events.length).toBeGreaterThan(0);
    }

    const minimal = classifyImportedJson(
      JSON.stringify({
        version: 2,
        config: { mode: "live", me: "minimal-user" },
      }),
    );
    expect(minimal.kind).toBe("backup");
    if (minimal.kind === "backup") {
      expect(minimal.state.config.mode).toBe("live");
      expect(minimal.state.config.me).toBe("minimal-user");
      expect(minimal.state.events).toEqual([]);
      expect(minimal.state.repos).toEqual({});
      expect(minimal.state.decisions).toEqual({});
      expect(minimal.state.trending).toEqual({ repoNames: [], updatedAt: null });
      expect(minimal.state.config.tastemakers).toEqual([]);
      expect(minimal.state.config.gems.excludeCuratedLists).toBe(true);
      expect(minimal.state.tasteMemory.preferences).toEqual([]);
    }
  });

  it("returns clear errors for malformed JSON and oversized payloads without throwing", () => {
    expect(() => classifyImportedJson("{not json")).not.toThrow();
    const malformed = classifyImportedJson("{not json");
    expect(malformed.kind).toBe("invalid");
    if (malformed.kind === "invalid") expect(malformed.error).toMatch(/JSON/i);

    const huge = `{"version":2,"padding":"${"x".repeat(MAX_IMPORT_BYTES + 10)}"}`;
    const tooLarge = classifyImportedJson(huge);
    expect(tooLarge.kind).toBe("invalid");
    if (tooLarge.kind === "invalid") expect(tooLarge.error).toContain(`${MAX_IMPORT_BYTES / 1024 / 1024} MB`);
  });

  it("isolates structurally wrong fields and rejects files that are not a backup", () => {
    const badPayloads: Record<string, unknown>[] = [
      { events: "not-an-array" },
      { events: { a: 1 } },
      { repos: [] },
      { decisions: "nope" },
      { config: [] },
      { config: { tastemakers: "nope" } },
      { config: { gems: [] } },
      { config: { gems: { minStars: "many" } } },
      { config: { llm: { baseUrl: "javascript:alert(1)" } } },
      { tasteMemory: [] },
      { trending: 42 },
      { suggestions: "nope" },
      { summaries: [] },
    ];
    for (const override of badPayloads) {
      const result = classifyImportedJson(backupWith(override));
      expect(result.kind, JSON.stringify(override)).toBe("backup");
      if (result.kind !== "backup") continue;
      const base = createDemoState();
      if (!("repos" in override)) expect(result.state.repos).toMatchObject(base.repos);
      if (!("decisions" in override)) expect(result.state.decisions).toEqual(base.decisions);
      expect(JSON.stringify(result.state)).not.toContain("javascript:");
    }

    expect(classifyImportedJson(JSON.stringify({ version: 1, config: {}, repos: {} })).kind).toBe(
      "invalid",
    );
    expect(classifyImportedJson(JSON.stringify("a string")).kind).toBe("invalid");
  });

  it("filters invalid legacy logins and rejects non-http(s) LLM base URLs", () => {
    const prev = createDemoState();
    const next = applyLegacyFollowImport(prev, {
      me: "tester",
      tastemakers: [
        { login: "good-user", note: "ok", weight: 2 },
        { login: "bad login!" },
        { login: "@AlsoGood" },
        { login: "https://github.com/url-user/repo" },
        { login: "https://gitlab.com/not-github" },
        { login: "" },
        { note: "missing login" },
      ],
      llm: {
        base_url: "javascript:alert(1)",
        model: "evil-model",
      },
    });
    expect(next.config.tastemakers.map((tm) => tm.login)).toEqual([
      "good-user",
      "AlsoGood",
      "url-user",
    ]);
    expect(next.config.llm).toEqual(prev.config.llm);
  });
});

describe("pre-import snapshot restore", () => {
  it("captures an isolated snapshot and restores it without leaking later mutations", () => {
    const original = createDemoState();
    original.config.mode = "live";
    original.config.me = "snapshot-user";
    original.events = [
      { login: "alice", repo: "a/b", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: 5 },
    ];
    const snapshot = createPreImportSnapshot(original);

    const mutated: AsterismState = {
      ...original,
      config: { ...original.config, me: "changed-after-snapshot" },
      decisions: {
        ...original.decisions,
        "a/b": { repo: "a/b", decision: "keep", decidedAt: "2026-02-01T00:00:00Z" },
      },
      events: [
        ...original.events,
        {
          login: "bob",
          repo: "c/d",
          starredAt: "2026-02-01T00:00:00Z",
          starsWhenSeen: 1,
        } as StarEvent,
      ],
    };
    mutated.events[0].repo = "mutated/repo";

    expect(snapshot.config.me).toBe("snapshot-user");
    expect(snapshot.events[0].repo).toBe("a/b");
    expect(snapshot.decisions["c/d"]).toBeUndefined();

    const restored = restorePreImportSnapshotState(snapshot);
    expect(restored.config.me).toBe("snapshot-user");
    expect(restored.events).toHaveLength(1);
    expect(restored.events[0].repo).toBe("a/b");
    expect(restored.decisions["a/b"]).toBeUndefined();
    expect(restored.decisions["x18n-dev/x18n"].decision).toBe("keep");

    restored.config.me = "post-restore-edit";
    expect(snapshot.config.me).toBe("snapshot-user");
  });
});
