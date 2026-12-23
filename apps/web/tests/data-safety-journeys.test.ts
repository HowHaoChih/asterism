import { describe, expect, it } from "vitest";
import type { AsterismState, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import {
  activationClearsDemo,
  applyDecision,
  applyDecisionNote,
  applyRestoreDecision,
  applyStarterPackState,
  applyFollowingImportState,
  applyUndoDecision,
} from "../src/store/stateTransitions";
import { getStarterPack } from "../src/store/starterPacks";
import { migrateAndNormalizeState, validateAndNormalizeImportedState } from "../src/store/stateMigrations";
import {
  readStoredUiLanguage,
  UI_LANGUAGE_STORAGE_KEY,
  writeStoredUiLanguage,
} from "../src/store/uiLanguageStorage";

function realRepo(fullName: string): Repo {
  return {
    fullName,
    description: "Real repo",
    language: "TypeScript",
    stars: 10,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-01-02T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

describe("undo keeps notes and tags", () => {
  it("moves note/tags to decisionAnnotations when the first decision is undone and restores them on re-decide", () => {
    const base = createDemoState();
    const decided = applyDecision(base, "real/repo", "keep", undefined, "2026-01-01T00:00:00Z");
    const annotated = applyDecisionNote(decided, "real/repo", "重要筆記-請保留", ["keepme"]);

    const undone = applyRestoreDecision(annotated, "real/repo", null);
    expect(undone.decisions["real/repo"]).toBeUndefined();
    expect(undone.decisionAnnotations?.["real/repo"]).toEqual({
      note: "重要筆記-請保留",
      tags: ["keepme"],
    });

    const redecided = applyDecision(undone, "real/repo", "keep", undefined, "2026-01-02T00:00:00Z");
    expect(redecided.decisions["real/repo"].note).toBe("重要筆記-請保留");
    expect(redecided.decisions["real/repo"].tags).toEqual(["keepme"]);
    expect(redecided.decisionAnnotations?.["real/repo"]).toBeUndefined();
  });

  it("preserves the newer note/tags when restoring a previous decision", () => {
    const base = createDemoState();
    const first = applyDecision(base, "real/repo", "keep", undefined, "2026-01-01T00:00:00Z");
    const second = applyDecision(first, "real/repo", "skip", undefined, "2026-01-02T00:00:00Z");
    const annotated = applyDecisionNote(second, "real/repo", "之後補寫", ["tag"]);
    const restored = applyRestoreDecision(annotated, "real/repo", first.decisions["real/repo"]);
    expect(restored.decisions["real/repo"].decision).toBe("keep");
    expect(restored.decisions["real/repo"].note).toBe("之後補寫");
    expect(restored.decisions["real/repo"].tags).toEqual(["tag"]);
  });

  it("preserves annotations when removing a decision from the library", () => {
    const base = createDemoState();
    const decided = applyDecision(base, "real/repo", "keep", undefined, "2026-01-01T00:00:00Z");
    const annotated = applyDecisionNote(decided, "real/repo", "note", ["t"]);
    const removed = applyUndoDecision(annotated, "real/repo");
    expect(removed.decisions["real/repo"]).toBeUndefined();
    expect(removed.decisionAnnotations?.["real/repo"]).toEqual({ note: "note", tags: ["t"] });
  });

  it("survives normalization and backup import validation", () => {
    const base = createDemoState();
    const decided = applyDecision(base, "real/repo", "keep", undefined, "2026-01-01T00:00:00Z");
    const annotated = applyDecisionNote(decided, "real/repo", "保留", ["x"]);
    const undone = applyRestoreDecision(annotated, "real/repo", null);

    const migrated = migrateAndNormalizeState(undone);
    expect(migrated.decisionAnnotations?.["real/repo"]).toEqual({ note: "保留", tags: ["x"] });

    const imported = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(migrated)));
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.state.decisionAnnotations?.["real/repo"]).toEqual({
        note: "保留",
        tags: ["x"],
      });
    }

    // A damaged annotation is dropped alone; its neighbours survive.
    const damaged = validateAndNormalizeImportedState({
      ...migrated,
      decisionAnnotations: { ...migrated.decisionAnnotations, "bad/repo": { note: 123 } },
    });
    expect(damaged.ok && damaged.state.decisionAnnotations).toEqual(migrated.decisionAnnotations);
  });
});

describe("demo activation policy", () => {
  it("detects demo states through the single activation policy point", () => {
    const demo = createDemoState();
    expect(activationClearsDemo(demo)).toBe(true);
    expect(
      activationClearsDemo({
        ...demo,
        demoSeed: false,
        config: { ...demo.config, mode: "live" },
      }),
    ).toBe(false);
  });

  it("clears demo rows on Starter Pack apply but keeps real user data", () => {
    const demo = createDemoState();
    const withReal: AsterismState = {
      ...demo,
      events: [
        ...demo.events,
        {
          login: "real-user",
          repo: "real/repo",
          starredAt: "2026-11-01T00:00:00Z",
          starsWhenSeen: 2,
        },
      ],
      repos: { ...demo.repos, "real/repo": realRepo("real/repo") },
      decisions: {
        ...demo.decisions,
        "real/repo": {
          repo: "real/repo",
          decision: "keep",
          decidedAt: "2026-11-01T00:00:00Z",
          note: "my note",
          tags: ["mine"],
          actionId: "real",
        },
      },
    };
    const next = applyStarterPackState(withReal, getStarterPack("ai-infra")!, "zh-TW");
    expect(next.config.mode).toBe("live");
    expect(next.decisions["real/repo"]?.note).toBe("my note");
    expect(next.decisions["real/repo"]?.tags).toEqual(["mine"]);
    expect(next.events.some((ev) => ev.repo === "real/repo")).toBe(true);
    expect(next.repos["real/repo"]).toBeDefined();
  });

  it("clears demo rows on following import but keeps real user data", () => {
    const demo = createDemoState();
    const withReal: AsterismState = {
      ...demo,
      events: [
        ...demo.events,
        {
          login: "real-user",
          repo: "real/repo",
          starredAt: "2026-11-01T00:00:00Z",
          starsWhenSeen: 2,
        },
      ],
      repos: { ...demo.repos, "real/repo": realRepo("real/repo") },
      decisions: {
        ...demo.decisions,
        "real/repo": {
          repo: "real/repo",
          decision: "keep",
          decidedAt: "2026-11-01T00:00:00Z",
          note: "keep me",
          actionId: "real",
        },
      },
    };
    const next = applyFollowingImportState(withReal, "my-handle", ["alice", "bob"]);
    expect(next.config.mode).toBe("live");
    expect(next.decisions["real/repo"]?.note).toBe("keep me");
    expect(next.events.some((ev) => ev.repo === "real/repo")).toBe(true);
    expect(next.repos["real/repo"]).toBeDefined();
  });
});

describe("synchronous UI language storage", () => {
  it("writes and reads the supported locale synchronously", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    writeStoredUiLanguage("ko", storage);
    expect(map.get(UI_LANGUAGE_STORAGE_KEY)).toBe("ko");
    expect(readStoredUiLanguage(storage)).toBe("ko");
  });

  it("ignores invalid values and storage failures", () => {
    const storage = {
      getItem: () => "not-a-locale",
      setItem: () => undefined,
    };
    expect(readStoredUiLanguage(storage)).toBeNull();
    expect(readStoredUiLanguage(null)).toBeNull();

    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(readStoredUiLanguage(throwing)).toBeNull();
    expect(() => writeStoredUiLanguage("ja", throwing)).not.toThrow();
  });
});
