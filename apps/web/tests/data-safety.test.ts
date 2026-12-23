import { describe, expect, it } from "vitest";
import type { AsterismState, Decision } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { countRealData, planResetToDemo } from "../src/store/dataSafety";

function realDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    repo: "liveorg/live-repo",
    decision: "keep",
    decidedAt: "2026-11-01T00:00:00Z",
    actionId: "real-action",
    ...overrides,
  };
}

function liveStateWithRealData(): AsterismState {
  const demo = createDemoState();
  return {
    ...demo,
    demoSeed: false,
    config: { ...demo.config, mode: "live", me: "real-user" },
    events: [
      ...demo.events,
      {
        login: "real-user",
        repo: "liveorg/live-repo",
        starredAt: "2026-11-01T00:00:00Z",
        starsWhenSeen: 7,
      },
    ],
    repos: {
      ...demo.repos,
      "liveorg/live-repo": {
        fullName: "liveorg/live-repo",
        description: "Real repo",
        language: "TypeScript",
        stars: 42,
        topics: [],
        createdAt: "2026-01-01T00:00:00Z",
        pushedAt: "2026-11-01T00:00:00Z",
        archived: false,
        htmlUrl: "https://github.com/liveorg/live-repo",
      },
    },
    decisions: {
      ...demo.decisions,
      "liveorg/live-repo": realDecision({ note: "keep this note", tags: ["keepme"] }),
    },
  };
}

describe("reset-to-demo data safety", () => {
  it("counts zero real data for the pure demo snapshot", () => {
    const counts = countRealData(createDemoState());
    expect(counts).toEqual({ events: 0, repos: 0, decisions: 0, notes: 0, total: 0 });
    expect(planResetToDemo(createDemoState())).toEqual({
      needsConfirmation: false,
      counts,
    });
  });

  it("counts real events, repos, decisions and notes outside the demo snapshot", () => {
    const counts = countRealData(liveStateWithRealData());
    expect(counts).toEqual({ events: 1, repos: 1, decisions: 1, notes: 1, total: 4 });
  });

  it("counts annotations kept after an undo so a note-only demo state still needs confirmation", () => {
    const demo = createDemoState();
    const annotated: AsterismState = {
      ...demo,
      decisionAnnotations: {
        "liveorg/live-repo": { note: "kept note", tags: ["keepme"] },
      },
    };
    const plan = planResetToDemo(annotated);
    expect(plan.needsConfirmation).toBe(true);
    expect(plan.counts).toMatchObject({ decisions: 0, notes: 1 });
    expect(plan.counts.total).toBeGreaterThan(0);
  });

  it("requires confirmation when a demo-mode state contains saved views", () => {
    const at = "2026-12-01T00:00:00.000Z";
    const savedViews = [{ id: "v", name: "Rust", query: "lang:rust", createdAt: at, updatedAt: at }];
    expect(planResetToDemo({ ...createDemoState(), savedViews }).needsConfirmation).toBe(true);
  });

  it("requires confirmation in live mode even when no real rows were synced yet", () => {
    const demo = createDemoState();
    const cleanLive: AsterismState = {
      ...demo,
      demoSeed: false,
      config: { ...demo.config, mode: "live", me: "" },
      events: [],
      repos: {},
      decisions: {},
      suggestions: [],
      trending: { repoNames: [], updatedAt: null },
    };
    // events/repos of demo snapshot were removed, so only mode live signals risk.
    const plan = planResetToDemo(cleanLive);
    expect(plan.needsConfirmation).toBe(true);
  });

  it("requires confirmation when a demo-mode state contains user decisions/notes", () => {
    const demo = createDemoState();
    const annotated: AsterismState = {
      ...demo,
      decisions: {
        ...demo.decisions,
        "liveorg/live-repo": realDecision({ note: "my note" }),
      },
    };
    const plan = planResetToDemo(annotated);
    expect(plan.needsConfirmation).toBe(true);
    expect(plan.counts.decisions).toBe(1);
    expect(plan.counts.notes).toBe(1);
  });
});
