import { describe, expect, it } from "vitest";
import type { AsterismState, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { MAX_STORED_HISTORY_REPOS, recordSyncedStars } from "../src/store/starHistory";
import {
  migrateAndNormalizeState,
  validateAndNormalizeImportedState,
} from "../src/store/stateMigrations";

const NOW = Date.parse("2026-06-30T12:00:00Z");
const DAY = 86_400_000;
const template = Object.values(createDemoState().repos)[0];
const repo = (fullName: string, stars: number): Repo => ({ ...template, fullName, stars });

function stateWith(count: number): AsterismState {
  const names = Array.from({ length: count }, (_, i) => `Owner/repo${i}`);
  return {
    ...createDemoState(),
    repos: Object.fromEntries(names.map((name, i) => [name, repo(name, i)])),
    // A higher number was starred more recently.
    events: names.map((name, i) => ({
      login: "ada",
      repo: name,
      starredAt: new Date(NOW - (count - i) * DAY).toISOString(),
      starsWhenSeen: null,
    })),
    decisions: {},
    repoUsageStatus: {},
  };
}

describe("recordSyncedStars", () => {
  it("records only what the sync returned", () => {
    const state = stateWith(3);
    const next = recordSyncedStars(state, { "Owner/repo1": state.repos["Owner/repo1"] }, NOW);
    expect(next.starHistory).toEqual({ "owner/repo1": [{ d: "2026-06-30", s: 1 }] });
    expect(state.starHistory).toBeUndefined();
  });

  it("replaces the value of the same day, adds one per new day and keeps the reference", () => {
    const state = stateWith(1);
    const once = recordSyncedStars(state, state.repos, NOW);
    expect(recordSyncedStars(once, state.repos, NOW + 1000)).toBe(once);
    const again = recordSyncedStars(once, { "Owner/repo0": repo("Owner/repo0", 9) }, NOW + 1000);
    expect(again.starHistory!["owner/repo0"]).toEqual([{ d: "2026-06-30", s: 9 }]);
    const tomorrow = recordSyncedStars(again, { "Owner/repo0": repo("Owner/repo0", 12) }, NOW + DAY);
    expect(tomorrow.starHistory!["owner/repo0"]).toHaveLength(2);
  });

  it("returns the same state when nothing was synced", () => {
    const state = stateWith(2);
    expect(recordSyncedStars(state, {}, NOW)).toBe(state);
  });

  it("keeps 500 repos: saved ones first, then the most recently starred", () => {
    const state = stateWith(MAX_STORED_HISTORY_REPOS + 100);
    state.decisions = {
      "Owner/repo0": { repo: "Owner/repo0", decision: "keep", decidedAt: "2026-06-01T00:00:00Z" },
    } as AsterismState["decisions"];
    state.repoUsageStatus = { "owner/repo1": "using", "owner/repo2": "inbox" };
    const history = recordSyncedStars(state, state.repos, NOW).starHistory!;
    expect(Object.keys(history)).toHaveLength(MAX_STORED_HISTORY_REPOS);
    expect(history["owner/repo0"]).toBeDefined();
    expect(history["owner/repo1"]).toBeDefined();
    expect(history["owner/repo2"]).toBeUndefined();
    expect(history["owner/repo599"]).toBeDefined();
  });
});

describe("persisted starHistory", () => {
  it("survives a reload and drops malformed entries", () => {
    const raw = {
      ...createDemoState(),
      starHistory: {
        "A/B": [{ d: "2026-06-02", s: 2 }, { d: "2026-06-01", s: 1 }, { d: "nope", s: 3 }],
        broken: [{ d: "2026-06-01", s: 1 }],
        "c/d": "x",
      },
    } as unknown as AsterismState;
    expect(migrateAndNormalizeState(raw).starHistory).toEqual({
      "a/b": [{ d: "2026-06-01", s: 1 }, { d: "2026-06-02", s: 2 }],
    });
  });

  it("caps the stored map at 500 repos", () => {
    const starHistory = Object.fromEntries(
      Array.from({ length: 700 }, (_, i) => [`o/r${i}`, [{ d: "2026-06-01", s: i }]]),
    );
    const state = migrateAndNormalizeState({ ...createDemoState(), starHistory });
    expect(Object.keys(state.starHistory!)).toHaveLength(MAX_STORED_HISTORY_REPOS);
  });

  it("stays absent in older states and ignores a wrong type on import", () => {
    expect("starHistory" in migrateAndNormalizeState(createDemoState())).toBe(false);
    const damaged = validateAndNormalizeImportedState({ ...createDemoState(), starHistory: [] });
    expect(damaged.ok && "starHistory" in damaged.state).toBe(false);
    expect(damaged.ok).toBe(true);
  });
});
