import { describe, expect, it } from "vitest";
import type { AsterismState } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { collectSignalTimestamps } from "../src/lib/signalTimestamps";
import { migrateAndNormalizeState } from "../src/store/stateMigrations";

function stateWith(maxToolCalls: number): AsterismState {
  const state = createDemoState();
  state.config.agentBudget = { maxSteps: 4, maxToolCalls, timeoutMs: 25_000 };
  return state;
}

describe("deep brief persistence", () => {
  it("keeps repoKind, whyTrending and communityBuzz across a reload", () => {
    const state = stateWith(5);
    state.briefsByLang = {
      "zh-TW": {
        "a/b": {
          repo: "a/b",
          oneLiner: "x",
          verdict: "worth_checking",
          highlights: [],
          libraryComparison: null,
          healthSignal: "",
          evidence: [],
          mode: "agent",
          generatedAt: "2026-12-01T00:00:00Z",
          repoKind: "manifesto-or-license",
          whyTrending: "A license change.",
          communityBuzz: ["Issue #1"],
        },
      },
    };
    const brief = migrateAndNormalizeState(state).briefsByLang!["zh-TW"]["a/b"];
    expect(brief.repoKind).toBe("manifesto-or-license");
    expect(brief.whyTrending).toBe("A license change.");
    expect(brief.communityBuzz).toEqual(["Issue #1"]);
  });
});

describe("tool-call budget default", () => {
  it("upgrades the old default once, then respects a deliberate 4", () => {
    const upgraded = migrateAndNormalizeState(stateWith(4));
    expect(upgraded.config.agentBudget.maxToolCalls).toBe(5);
    upgraded.config.agentBudget = { ...upgraded.config.agentBudget, maxToolCalls: 4 };
    expect(migrateAndNormalizeState(upgraded).config.agentBudget.maxToolCalls).toBe(4);
  });

  it("leaves other stored values alone", () => {
    expect(migrateAndNormalizeState(stateWith(2)).config.agentBudget.maxToolCalls).toBe(2);
  });
});

describe("collectSignalTimestamps", () => {
  it("merges my stars with keeps, latest wins, and ignores other people and skips", () => {
    const events = [
      { login: "Me", repo: "a/b", starredAt: "2026-01-01T00:00:00Z", starsWhenSeen: null },
      { login: "other", repo: "c/d", starredAt: "2026-05-01T00:00:00Z", starsWhenSeen: null },
    ];
    expect(
      collectSignalTimestamps(events, "me", {
        "a/b": { repo: "a/b", decision: "keep", decidedAt: "2026-02-01T00:00:00Z" },
        "e/f": { repo: "e/f", decision: "skip", decidedAt: "2026-03-01T00:00:00Z" },
      }),
    ).toEqual({ "a/b": "2026-02-01T00:00:00Z" });
    expect(collectSignalTimestamps([], "me", {})).toBeUndefined();
  });
});
