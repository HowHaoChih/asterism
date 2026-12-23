import { describe, expect, it } from "vitest";
import type { AsterismState, Tastemaker } from "@asterism/core";
import { planColdStartAdd, planFollowingImport, planSkippedCount, planStarterPack } from "./coldStart";
import { getStarterPack } from "./starterPacks";
import {
  applyFollowingImportState,
  applyStarterPackState,
} from "./stateTransitions";

function makeState(overrides: Partial<AsterismState["config"]> = {}): AsterismState {
  return {
    version: 1,
    config: {
      mode: "live",
      me: "octocat",
      language: "zh-TW",
      uiLanguage: "zh-TW",
      tastemakers: [],
      excludedPeople: {},
      gems: {
        minStars: 10,
        maxStars: 1000,
        excludeOwnOrgs: true,
        excludePersonal: true,
        excludeCuratedLists: true,
        excludeImpossible: true,
        excludeOwners: true,
        excludePersonalPatterns: [],
        excludeOwnOrgPatterns: [],
        excludeUserPatterns: [],
        excludeUserOrgs: [],
      },
      llm: {
        provider: "none",
        model: "",
        protocol: "openai-chat",
        baseUrl: "",
        apiKey: "",
      },
      agentBudget: {
        maxSteps: 8,
        maxToolCalls: 12,
        timeoutMs: 60_000,
      },
      lastSyncedAt: null,
      ...overrides,
    },
    repos: {},
    events: [],
    userOrgs: {},
    summaries: {},
    briefs: {},
    decisions: {},
    suggestions: [],
    tasteMemory: {
      summary: "",
      updatedAt: null,
    },
    newRepoKeys: [],
  } as unknown as AsterismState;
}

function tm(login: string, weight = 1): Tastemaker {
  return { login, note: "", weight };
}

describe("cold start planning", () => {
  it("adds new logins and skips the ones already tracked", () => {
    const state = makeState({ tastemakers: [tm("karpathy", 2)] });
    const plan = planColdStartAdd(state, [tm("karpathy"), tm("simonw"), tm("dhh")]);

    expect(plan.added.map((x) => x.login)).toEqual(["simonw", "dhh"]);
    expect(plan.skippedExisting).toEqual(["karpathy"]);
    expect(plan.skippedExcluded).toEqual([]);
    expect(planSkippedCount(plan)).toBe(1);
  });

  it("keeps explicitly excluded people excluded", () => {
    const state = makeState({ excludedPeople: { dhh: "not relevant" } });
    const plan = planColdStartAdd(state, [tm("dhh"), tm("tiangolo")]);

    expect(plan.added.map((x) => x.login)).toEqual(["tiangolo"]);
    expect(plan.skippedExcluded).toEqual(["dhh"]);
  });

  it("treats login matching as case-insensitive", () => {
    const state = makeState({ tastemakers: [tm("Simonw", 1.5)] });
    const plan = planColdStartAdd(state, [tm("simonw")]);

    expect(plan.added).toHaveLength(0);
    expect(plan.skippedExisting).toEqual(["simonw"]);
  });

  it("de-duplicates repeated logins inside one import", () => {
    const plan = planColdStartAdd(makeState(), [tm("dhh"), tm("DHH"), tm("dhh")]);
    expect(plan.added.map((x) => x.login)).toEqual(["dhh"]);
  });

  it("ignores demo snapshot tastemakers and exclusions", () => {
    const state = makeState({
      mode: "demo",
      tastemakers: [tm("simonw")],
      excludedPeople: { dhh: "demo" },
    });
    const plan = planColdStartAdd(state, [tm("simonw"), tm("dhh")]);

    expect(plan.added.map((x) => x.login)).toEqual(["simonw", "dhh"]);
  });

  it("plans a starter pack against the current state", () => {
    const pack = getStarterPack("ai-infra");
    expect(pack).toBeDefined();
    const state = makeState({ tastemakers: [tm("karpathy", 2)] });
    const plan = planStarterPack(state, pack!, "zh-TW");

    expect(plan.skippedExisting).toEqual(["karpathy"]);
    expect(plan.added.length).toBe(pack!.authors.length - 1);
  });

  it("plans a following import from raw logins", () => {
    const state = makeState({ tastemakers: [tm("karpathy")] });
    const plan = planFollowingImport(state, ["karpathy", "simonw"]);

    expect(plan.added.map((x) => x.login)).toEqual(["simonw"]);
    expect(planSkippedCount(plan)).toBe(1);
  });
});

describe("cold start application", () => {
  it("never overwrites a manually tuned weight", () => {
    const state = makeState({ tastemakers: [tm("karpathy", 2)] });
    const pack = getStarterPack("ai-infra")!;
    const next = applyStarterPackState(state, pack, "zh-TW");

    const karpathy = next.config.tastemakers.find((x) => x.login === "karpathy");
    expect(karpathy?.weight).toBe(2);
  });

  it("does not re-import excluded people and keeps the exclusion", () => {
    const state = makeState({ excludedPeople: { ggerganov: "no" } });
    const pack = getStarterPack("ai-infra")!;
    const next = applyStarterPackState(state, pack, "zh-TW");

    expect(next.config.tastemakers.some((x) => x.login === "ggerganov")).toBe(false);
    expect(next.config.excludedPeople).toEqual({ ggerganov: "no" });
  });

  it("keeps manual weights and exclusions when importing a following list", () => {
    const state = makeState({
      tastemakers: [tm("karpathy", 2)],
      excludedPeople: { dhh: "no" },
    });
    const next = applyFollowingImportState(state, "octocat", ["karpathy", "dhh", "simonw"]);

    expect(next.config.tastemakers.find((x) => x.login === "karpathy")?.weight).toBe(2);
    expect(next.config.tastemakers.some((x) => x.login === "dhh")).toBe(false);
    expect(next.config.excludedPeople).toEqual({ dhh: "no" });
    expect(next.config.tastemakers.some((x) => x.login === "simonw")).toBe(true);
  });

  it("switches a demo session to live mode when a pack is applied", () => {
    const state = makeState({ mode: "demo", me: "demo-explorer" });
    const pack = getStarterPack("ai-infra")!;
    const next = applyStarterPackState(state, pack, "zh-TW");

    expect(next.config.mode).toBe("live");
    expect(next.config.me).toBe("");
    expect(next.config.tastemakers.length).toBe(pack.authors.length);
  });
});
