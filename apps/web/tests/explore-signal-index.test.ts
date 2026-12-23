import { beforeEach, describe, expect, it, vi } from "vitest";
import { daysAgoIso, type AsterismState, type Repo } from "@asterism/core";
import {
  analyzeBaseState,
  resolveSharedRepoEventIndex,
  type SharedRepoEventIndex,
} from "../src/views/explore/derive";
import { computeExploreSignals, type ExploreSignalsParams } from "./helpers/exploreSignals";
import type { ExploreSettings } from "../src/views/explore/types";

const coreSpies = vi.hoisted(() => ({
  buildIndex: vi.fn(),
}));

vi.mock("@asterism/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@asterism/core")>();
  return {
    ...actual,
    buildRepoEventIndex: (...args: Parameters<typeof actual.buildRepoEventIndex>) => {
      coreSpies.buildIndex();
      return actual.buildRepoEventIndex(...args);
    },
  };
});

const ANCHOR = new Date("2026-12-20T00:00:00Z");

function makeRepo(fullName: string, overrides: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "cli agent debugger viewer tool",
    language: "TypeScript",
    stars: 200,
    topics: ["cli", "ai-agents"],
    createdAt: "2025-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...overrides,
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
      "org/alpha": makeRepo("org/alpha"),
      "org/beta": makeRepo("org/beta", { topics: ["mcp", "cli"] }),
      "org/gemstone": makeRepo("org/gemstone", { stars: 150, topics: ["devtools"] }),
      "org/mine": makeRepo("org/mine", { topics: ["cli", "typescript"] }),
      "org/kept": makeRepo("org/kept", { topics: ["ai-agents", "mcp"] }),
      "sindresorhus/awesome": makeRepo("sindresorhus/awesome", {
        topics: ["awesome", "awesome-list"],
        description: "A curated list of awesome things",
        stars: 300000,
      }),
      "org/trend": makeRepo("org/trend", { topics: ["mcp", "cli", "ai-agents"] }),
    },
    events: [
      { login: "tm1", repo: "org/alpha", starredAt: "2026-12-19T00:00:00Z", starsWhenSeen: 200 },
      { login: "tm2", repo: "org/alpha", starredAt: "2026-12-19T01:00:00Z", starsWhenSeen: 200 },
      { login: "tm1", repo: "org/beta", starredAt: "2026-12-18T00:00:00Z", starsWhenSeen: 200 },
      { login: "tm2", repo: "org/beta", starredAt: "2026-12-18T01:00:00Z", starsWhenSeen: 200 },
      { login: "tm3", repo: "org/beta", starredAt: "2026-12-18T02:00:00Z", starsWhenSeen: 200 },
      { login: "tm1", repo: "org/gemstone", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 150 },
      { login: "tm2", repo: "org/trend", starredAt: "2026-12-17T00:00:00Z", starsWhenSeen: 200 },
      { login: "tm3", repo: "org/trend", starredAt: "2026-12-17T01:00:00Z", starsWhenSeen: 200 },
      { login: "me", repo: "org/mine", starredAt: "2026-12-15T00:00:00Z", starsWhenSeen: 120 },
      { login: "tm1", repo: "org/mine", starredAt: "2026-12-14T00:00:00Z", starsWhenSeen: 120 },
      { login: "tm2", repo: "org/kept", starredAt: "2026-12-13T00:00:00Z", starsWhenSeen: 200 },
      { login: "tm3", repo: "org/kept", starredAt: "2026-12-13T01:00:00Z", starsWhenSeen: 200 },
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
      repoNames: ["org/trend", "org/alpha", "org/beta", "org/gemstone"],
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

function baseParams(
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

beforeEach(() => {
  coreSpies.buildIndex.mockClear();
});

describe("App-level shared repo event index", () => {
  it("reuses the index while events and excluded repo set are unchanged", () => {
    const state = makeState();
    const analysis = analyzeBaseState(state);
    const cache: { current: SharedRepoEventIndex | null } = { current: null };
    const params = { events: analysis.tastemakerEvents, excludeRepos: analysis.myRepos };

    const first = resolveSharedRepoEventIndex(cache, params);
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(1);
    expect(resolveSharedRepoEventIndex(cache, params)).toBe(first);
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(1);

    // A new event array reference invalidates even when membership is copied.
    const eventsCopy = [...analysis.tastemakerEvents];
    const second = resolveSharedRepoEventIndex(cache, {
      events: eventsCopy,
      excludeRepos: analysis.myRepos,
    });
    expect(second).not.toBe(first);
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(2);
    expect(resolveSharedRepoEventIndex(cache, { events: eventsCopy, excludeRepos: analysis.myRepos })).toBe(
      second,
    );
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(2);

    // A new exclude Set reference is also a cache miss.
    const excludeCopy = new Set(analysis.myRepos);
    const third = resolveSharedRepoEventIndex(cache, {
      events: eventsCopy,
      excludeRepos: excludeCopy,
    });
    expect(third).not.toBe(second);
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(3);
  });

  it("produces identical Explore signals with a shared index across every active tab", () => {
    const state = makeState();
    const analysis = analyzeBaseState(state);
    const cache: { current: SharedRepoEventIndex | null } = { current: null };
    const index = resolveSharedRepoEventIndex(cache, {
      events: analysis.tastemakerEvents,
      excludeRepos: analysis.myRepos,
    });
    expect(coreSpies.buildIndex).toHaveBeenCalledTimes(1);

    const tabs: Array<{
      activeSubTab: ExploreSignalsParams["activeSubTab"];
      includeTasteDiff: boolean;
    }> = [
      { activeSubTab: "consensus", includeTasteDiff: false },
      { activeSubTab: "gems", includeTasteDiff: false },
      { activeSubTab: "for_you", includeTasteDiff: true },
      { activeSubTab: "trending", includeTasteDiff: false },
      { activeSubTab: null, includeTasteDiff: false },
    ];
    for (const tab of tabs) {
      const base = computeExploreSignals(baseParams(state, tab));
      coreSpies.buildIndex.mockClear();
      const indexed = computeExploreSignals(
        baseParams(state, { ...tab, index }),
      );
      expect(indexed).toEqual(base);
      // Supplying the index reuses the App-level build for this tab.
      expect(coreSpies.buildIndex).not.toHaveBeenCalled();
    }
  });
});
