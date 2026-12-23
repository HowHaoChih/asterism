import { beforeEach, describe, expect, it, vi } from "vitest";
import { daysAgoIso, type AsterismState, type Repo } from "@asterism/core";
import {
  analyzeBaseState,
  buildExploreWorkspace,
  selectNavCounts,
} from "../src/views/explore/derive";
import { computeExploreSignals, type ExploreSignalsParams } from "./helpers/exploreSignals";
import type {
  ExploreSettings,
  ExploreSubTab,
  ExploreWorkspace,
} from "../src/views/explore/types";

const coreSpies = vi.hoisted(() => ({
  consensus: vi.fn(),
  gems: vi.fn(),
  taste: vi.fn(),
  trending: vi.fn(),
}));

vi.mock("@asterism/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@asterism/core")>();
  return {
    ...actual,
    computeConsensus: (...args: Parameters<typeof actual.computeConsensus>) => {
      coreSpies.consensus();
      return actual.computeConsensus(...args);
    },
    computeGems: (...args: Parameters<typeof actual.computeGems>) => {
      coreSpies.gems();
      return actual.computeGems(...args);
    },
    computeTasteDiff: (...args: Parameters<typeof actual.computeTasteDiff>) => {
      coreSpies.taste();
      return actual.computeTasteDiff(...args);
    },
    computeTrending: (...args: Parameters<typeof actual.computeTrending>) => {
      coreSpies.trending();
      return actual.computeTrending(...args);
    },
  };
});

const ANCHOR = new Date("2026-12-20T00:00:00Z");

function makeRepo(fullName: string, stars: number): Repo {
  return {
    fullName,
    description: "cli tool written in typescript",
    language: "TypeScript",
    stars,
    topics: ["cli", "typescript"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function makeState(decisions: AsterismState["decisions"] = {}): AsterismState {
  return {
    version: 2,
    config: {
      mode: "demo",
      me: "me",
      language: "en",
      uiLanguage: "en",
      tastemakers: [
        { login: "tm1", note: "", weight: 1 },
        { login: "tm2", note: "", weight: 1.5 },
        { login: "tm3", note: "", weight: 1 },
      ],
      excludedPeople: {},
      gems: {
        minStars: 10,
        maxStars: 1000,
        excludeOwnOrgs: true,
        excludePersonal: true,
        excludeCuratedLists: true,
        excludeImpractical: true,
        personalPatterns: null,
        excludeOwners: [],
      },
      llm: {
        providerPreset: "openai",
        baseUrl: "",
        model: "",
        maxTokens: 0,
        tokenParam: "max_tokens",
        extraJson: "",
      },
      agentBudget: { maxSteps: 1, maxToolCalls: 1, timeoutMs: 1000 },
      lastSyncedAt: null,
    },
    repos: {
      "org/alpha": makeRepo("org/alpha", 200),
      "org/beta": makeRepo("org/beta", 300),
      "org/gemstone": makeRepo("org/gemstone", 150),
      "org/delta": makeRepo("org/delta", 3000),
      "org/mine": makeRepo("org/mine", 120),
    },
    events: [
      { login: "tm1", repo: "org/alpha", starredAt: "2026-12-19T00:00:00Z", starsWhenSeen: 200 },
      { login: "tm2", repo: "org/alpha", starredAt: "2026-12-19T01:00:00Z", starsWhenSeen: 200 },
      { login: "tm1", repo: "org/beta", starredAt: "2026-12-18T00:00:00Z", starsWhenSeen: 300 },
      { login: "tm2", repo: "org/beta", starredAt: "2026-12-18T01:00:00Z", starsWhenSeen: 300 },
      { login: "tm3", repo: "org/beta", starredAt: "2026-12-18T02:00:00Z", starsWhenSeen: 300 },
      { login: "tm1", repo: "org/gemstone", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 150 },
      { login: "tm1", repo: "org/delta", starredAt: "2026-12-16T00:00:00Z", starsWhenSeen: 3000 },
      { login: "me", repo: "org/mine", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 120 },
      { login: "tm1", repo: "org/mine", starredAt: "2026-12-14T00:00:00Z", starsWhenSeen: 120 },
    ],
    userOrgs: {},
    summaries: {},
    briefs: {},
    decisions,
    suggestions: [],
    tasteMemory: {
      summary: "",
      preferences: [],
      updatedAt: "2026-12-01T00:00:00Z",
      source: "heuristic",
    },
    trending: {
      repoNames: ["org/alpha", "org/beta", "org/gemstone", "org/missing", "org/alpha"],
      updatedAt: "2026-12-20T00:00:00Z",
    },
  };
}

const SETTINGS: ExploreSettings = {
  sinceDays: 90,
  windowDays: 14,
  minTastemakers: 2,
  maxGemStars: 1000,
};

function params(
  state: AsterismState,
  overrides: Partial<ExploreSignalsParams> = {},
): ExploreSignalsParams {
  const settings = overrides.settings ?? SETTINGS;
  const sinceIso =
    overrides.sinceIso !== undefined
      ? overrides.sinceIso
      : settings.sinceDays === null
        ? null
        : daysAgoIso(settings.sinceDays, ANCHOR);
  return {
    state,
    analysis: analyzeBaseState(state),
    settings,
    anchorDate: ANCHOR,
    sinceIso,
    decisions: state.decisions,
    activeSubTab: "consensus",
    includeTasteDiff: false,
    ...overrides,
  };
}

function workspaceFrom(
  signals: ReturnType<typeof computeExploreSignals>,
  state: AsterismState,
  activeSubTab: ExploreSubTab | null,
  decisions: AsterismState["decisions"] = state.decisions,
): ExploreWorkspace {
  return buildExploreWorkspace({
    signals,
    state,
    decisions,
    activeSubTab,
    trendingScope: "global",
    activeSummaries: {},
    activeBriefs: {},
  });
}

function expectSpyCalls(expected: { consensus: number; gems: number; taste: number; trending: number }) {
  expect(coreSpies.consensus).toHaveBeenCalledTimes(expected.consensus);
  expect(coreSpies.gems).toHaveBeenCalledTimes(expected.gems);
  expect(coreSpies.taste).toHaveBeenCalledTimes(expected.taste);
  expect(coreSpies.trending).toHaveBeenCalledTimes(expected.trending);
}

beforeEach(() => {
  coreSpies.consensus.mockClear();
  coreSpies.gems.mockClear();
  coreSpies.taste.mockClear();
  coreSpies.trending.mockClear();
});

describe("Explore workspace signal sharing", () => {
  it("badge count uses Explore's actual thresholds and matches its tab counts", () => {
    const state = makeState();
    const custom: ExploreSettings = { ...SETTINGS, minTastemakers: 3 };

    const signals = computeExploreSignals(params(state, { settings: custom }));
    const consensusView = workspaceFrom(signals, state, "consensus");
    expect(consensusView.activeRows.length).toBe(consensusView.counts.consensus);
    // With minTastemakers=3, org/alpha (2 tastemakers) drops out; org/beta remains.
    expect(consensusView.counts.consensus).toBe(1);
    expect(consensusView.counts.gems).toBe(1);

    const nav = selectNavCounts(consensusView, state);
    expect(nav.explore).toBe(consensusView.counts.consensus + consensusView.counts.gems);
    expect(nav.explore).toBe(2);

    const gemSignals = computeExploreSignals(
      params(state, { settings: custom, activeSubTab: "gems" }),
    );
    const gemView = workspaceFrom(gemSignals, state, "gems");
    expect(gemView.activeRows.length).toBe(gemView.counts.gems);
    expect(gemView.counts.gems).toBe(consensusView.counts.gems);
    expect(gemView.counts.consensus).toBe(consensusView.counts.consensus);

    // Default thresholds would yield a different number: the badge must not use them.
    const defaultNav = selectNavCounts(
      workspaceFrom(computeExploreSignals(params(state)), state, null),
      state,
    );
    expect(defaultNav.explore).toBe(3);
    expect(selectNavCounts(consensusView, state).explore).not.toBe(defaultNav.explore);
  });

  it("lightweight hidden-tab counts match the full active-tab results", () => {
    for (const settings of [
      SETTINGS,
      { ...SETTINGS, minTastemakers: 3, windowDays: 7 },
      { ...SETTINGS, maxGemStars: 4000 },
    ]) {
      const state = makeState();
      const idle = workspaceFrom(
        computeExploreSignals(params(state, { settings, activeSubTab: null })),
        state,
        null,
      );

      const consensus = workspaceFrom(
        computeExploreSignals(params(state, { settings, activeSubTab: "consensus" })),
        state,
        "consensus",
      );
      expect(idle.counts.consensus).toBe(consensus.counts.consensus);
      expect(idle.counts.gems).toBe(consensus.counts.gems);
      expect(idle.counts.trending).toBe(consensus.counts.trending);

      const gems = workspaceFrom(
        computeExploreSignals(params(state, { settings, activeSubTab: "gems" })),
        state,
        "gems",
      );
      expect(idle.counts.consensus).toBe(gems.counts.consensus);
      expect(idle.counts.gems).toBe(gems.counts.gems);

      const trending = workspaceFrom(
        computeExploreSignals(params(state, { settings, activeSubTab: "trending" })),
        state,
        "trending",
      );
      expect(idle.counts.trending).toBe(trending.counts.trending);
      expect(trending.activeRows.length).toBe(trending.counts.trending);
    }
  });

  it("computes only the active tab's core signal, keeping For You exact while Explore is visible", () => {
    const state = makeState();

    computeExploreSignals(params(state, { activeSubTab: "consensus" }));
    expectSpyCalls({ consensus: 1, gems: 0, taste: 1, trending: 0 });

    coreSpies.consensus.mockClear();
    coreSpies.taste.mockClear();
    computeExploreSignals(params(state, { activeSubTab: "gems" }));
    expectSpyCalls({ consensus: 0, gems: 1, taste: 1, trending: 0 });

    coreSpies.gems.mockClear();
    coreSpies.taste.mockClear();
    computeExploreSignals(
      params(state, { activeSubTab: "for_you", includeTasteDiff: true }),
    );
    expectSpyCalls({ consensus: 0, gems: 0, taste: 1, trending: 0 });

    coreSpies.taste.mockClear();
    computeExploreSignals(params(state, { activeSubTab: "trending" }));
    expectSpyCalls({ consensus: 0, gems: 0, taste: 1, trending: 1 });

    coreSpies.trending.mockClear();
    coreSpies.taste.mockClear();
    computeExploreSignals(
      params(state, { activeSubTab: null, includeTasteDiff: true }),
    );
    expectSpyCalls({ consensus: 0, gems: 0, taste: 1, trending: 0 });

    // Outside Explore/People (e.g. Library/Settings) no For You pipeline runs.
    coreSpies.taste.mockClear();
    computeExploreSignals(
      params(state, { activeSubTab: null, includeTasteDiff: false }),
    );
    expectSpyCalls({ consensus: 0, gems: 0, taste: 0, trending: 0 });
  });

  it("applies S/X decisions by cheap overlay without recomputing signals", () => {
    const baseState = makeState();
    const signals = computeExploreSignals(params(baseState));
    expectSpyCalls({ consensus: 1, gems: 0, taste: 1, trending: 0 });

    const before = workspaceFrom(signals, baseState, "consensus");
    expect(before.counts.consensus).toBe(2);
    expect(before.activeRows.map((r) => r.repoFullName)).toContain("org/alpha");

    const skipDecisions = {
      "org/alpha": {
        repo: "org/alpha",
        decision: "skip",
        decidedAt: "2026-12-20T01:00:00Z",
        reason: "",
        actionId: "a1",
      },
    } as unknown as AsterismState["decisions"];
    const skippedState = makeState(skipDecisions);
    const afterSkip = workspaceFrom(signals, skippedState, "consensus", skipDecisions);
    expect(afterSkip.counts.consensus).toBe(1);
    expect(afterSkip.activeRows.map((r) => r.repoFullName)).not.toContain("org/alpha");
    const navSkip = selectNavCounts(afterSkip, skippedState);
    // The badge counts the whole library: the one repository starred by "me".
    expect(navSkip.saved).toBe(1);
    expect(navSkip.explore).toBe(afterSkip.counts.consensus + afterSkip.counts.gems);
    // No core pipeline re-ran for the decision.
    expectSpyCalls({ consensus: 1, gems: 0, taste: 1, trending: 0 });

    // Undo restores the row from the same cached signals.
    const restored = workspaceFrom(signals, baseState, "consensus", baseState.decisions);
    expect(restored.counts.consensus).toBe(2);
    expect(restored.activeRows.map((r) => r.repoFullName)).toContain("org/alpha");

    const keepDecisions = {
      "org/beta": {
        repo: "org/beta",
        decision: "keep",
        decidedAt: "2026-12-20T02:00:00Z",
        reason: "",
        actionId: "a2",
      },
    } as unknown as AsterismState["decisions"];
    const keptState = makeState(keepDecisions);
    const afterKeep = workspaceFrom(signals, keptState, "consensus", keepDecisions);
    expect(afterKeep.counts.consensus).toBe(1);
    expect(afterKeep.keptRepos.has("org/beta")).toBe(true);
    expect(selectNavCounts(afterKeep, keptState).saved).toBe(2);
    expectSpyCalls({ consensus: 1, gems: 0, taste: 1, trending: 0 });
  });

  it("For You badge count matches its active rows before the tab is opened", () => {
    const base = makeState();
    const state: AsterismState = {
      ...base,
      repos: {
        ...base.repos,
        "org/recipes": {
          ...makeRepo("org/recipes", 200),
          description: "family recipe manager",
          language: "Go",
          topics: ["cooking", "recipes"],
        },
      },
      events: [
        ...base.events,
        { login: "tm1", repo: "org/recipes", starredAt: "2026-12-18T00:00:00Z", starsWhenSeen: 200 },
      ],
    };

    const active = workspaceFrom(
      computeExploreSignals(params(state, { activeSubTab: "for_you", includeTasteDiff: true })),
      state,
      "for_you",
    );
    const hidden = workspaceFrom(
      computeExploreSignals(params(state, { activeSubTab: "consensus", includeTasteDiff: false })),
      state,
      "consensus",
    );

    expect(active.counts.forYou).toBe(active.activeRows.length);
    // The unrelated repo passes the cheap candidate scan but fails For You's relevance gate.
    expect(active.activeRows.map((r) => r.repoFullName)).not.toContain("org/recipes");
    expect(hidden.counts.forYou).toBe(active.counts.forYou);
  });

  it("all four tab badges match their active rows across every Explore tab", () => {
    const base = makeState();
    const state: AsterismState = {
      ...base,
      repos: {
        ...base.repos,
        "org/recipes": {
          ...makeRepo("org/recipes", 200),
          description: "family recipe manager",
          language: "Go",
          topics: ["cooking", "recipes"],
        },
      },
      events: [
        ...base.events,
        { login: "tm1", repo: "org/recipes", starredAt: "2026-12-18T00:00:00Z", starsWhenSeen: 200 },
      ],
    };
    const tabs: ExploreSubTab[] = ["consensus", "gems", "for_you", "trending"];
    const views = Object.fromEntries(
      tabs.map((tab) => {
        const signals = computeExploreSignals(
          params(state, { activeSubTab: tab, includeTasteDiff: tab === "for_you" }),
        );
        return [tab, workspaceFrom(signals, state, tab)];
      }),
    ) as Record<ExploreSubTab, ExploreWorkspace>;

    for (const tab of tabs) {
      const countKey = tab === "for_you" ? "forYou" : tab;
      expect(views[tab].activeRows.length).toBe(views[tab].counts[countKey]);
    }
    for (const tab of tabs) {
      expect(views[tab].counts.consensus).toBe(views.consensus.counts.consensus);
      expect(views[tab].counts.gems).toBe(views.consensus.counts.gems);
      expect(views[tab].counts.forYou).toBe(views.consensus.counts.forYou);
      expect(views[tab].counts.trending).toBe(views.consensus.counts.trending);
    }
  });

  it("shares one tasteDiff result between Explore For You and People", () => {
    const state = makeState();
    const signals = computeExploreSignals(
      params(state, { activeSubTab: "for_you", includeTasteDiff: true }),
    );
    expectSpyCalls({ consensus: 0, gems: 0, taste: 1, trending: 0 });

    const forYou = workspaceFrom(signals, state, "for_you");
    const people = workspaceFrom(signals, state, null);
    expect(forYou.counts.forYou).toBe(forYou.activeRows.length);
    expect(people.affinities).toBe(forYou.affinities);
    expect(people.affinities.length).toBeGreaterThan(0);
    expectSpyCalls({ consensus: 0, gems: 0, taste: 1, trending: 0 });
  });
});
