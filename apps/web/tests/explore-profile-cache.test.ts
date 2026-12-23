import { beforeEach, describe, expect, it, vi } from "vitest";
import { daysAgoIso, type AsterismState, type Repo } from "@asterism/core";
import {
  analyzeBaseState,
  buildExploreTasteProfile,
  buildTasteProfileVersion,
  resolveSharedTasteProfile,
  type SharedTasteProfile,
} from "../src/views/explore/derive";
import { computeExploreSignals, type ExploreSignalsParams } from "./helpers/exploreSignals";
import type { ExploreSettings } from "../src/views/explore/types";

const coreSpies = vi.hoisted(() => ({
  profileLookups: vi.fn(),
}));

vi.mock("@asterism/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@asterism/core")>();
  return {
    ...actual,
    getCachedUserInterestProfile: (
      ...args: Parameters<typeof actual.getCachedUserInterestProfile>
    ) => {
      coreSpies.profileLookups();
      return actual.getCachedUserInterestProfile(...args);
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
      "org/gemstone": makeRepo("org/gemstone", { topics: ["devtools"] }),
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
      // Curated list in the user library must not change profile parity.
      {
        login: "me",
        repo: "sindresorhus/awesome",
        starredAt: "2026-12-14T00:00:00Z",
        starsWhenSeen: 300000,
      },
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
      updatedAt: "2026-12-01T00:00:00Z",
      source: "manual",
      preferences: [
        {
          id: "p-cli",
          label: "CLI",
          kind: "prefer",
          keywords: ["cli", "agent"],
          enabled: true,
          origin: "manual",
        },
        {
          id: "p-wrapper",
          label: "Wrapper",
          kind: "avoid",
          keywords: ["wrapper"],
          enabled: true,
          origin: "manual",
        },
      ],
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

const KEEP_DECISIONS: AsterismState["decisions"] = {
  "org/kept": {
    repo: "org/kept",
    decision: "keep",
    decidedAt: "2026-12-20T02:00:00Z",
    reason: "",
    actionId: "a-keep",
  } as never,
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
    activeSubTab: "for_you",
    includeTasteDiff: true,
    ...overrides,
  };
}

function withSharedProfile(
  p: ExploreSignalsParams,
  decisions: AsterismState["decisions"] = p.decisions,
): ExploreSignalsParams {
  const cache: { current: SharedTasteProfile | null } = { current: null };
  const shared = resolveSharedTasteProfile(cache, {
    state: p.state,
    analysis: p.analysis,
    decisions,
  });
  return { ...p, decisions, profile: shared.profile, profileVersion: shared.version };
}

beforeEach(() => {
  coreSpies.profileLookups.mockClear();
});

describe("App-level shared taste profile cache", () => {
  it("For You / People / Trending output matches the uncached core path", () => {
    const state = makeState(KEEP_DECISIONS);

    // For You and People share includeTasteDiff=true (activeSubTab differs).
    const uncachedForYou = computeExploreSignals(
      params(state, { decisions: state.decisions, activeSubTab: "for_you", includeTasteDiff: true }),
    );
    const cachedForYou = computeExploreSignals(
      withSharedProfile(
        params(state, { decisions: state.decisions, activeSubTab: "for_you", includeTasteDiff: true }),
      ),
    );
    expect(cachedForYou).toEqual(uncachedForYou);

    const uncachedPeople = computeExploreSignals(
      params(state, { decisions: state.decisions, activeSubTab: null, includeTasteDiff: true }),
    );
    const cachedPeople = computeExploreSignals(
      withSharedProfile(
        params(state, { decisions: state.decisions, activeSubTab: null, includeTasteDiff: true }),
      ),
    );
    expect(cachedPeople).toEqual(uncachedPeople);

    const uncachedTrending = computeExploreSignals(
      params(state, {
        decisions: state.decisions,
        activeSubTab: "trending",
        includeTasteDiff: false,
      }),
    );
    const cachedTrending = computeExploreSignals(
      withSharedProfile(
        params(state, {
          decisions: state.decisions,
          activeSubTab: "trending",
          includeTasteDiff: false,
        }),
      ),
    );
    expect(cachedTrending).toEqual(uncachedTrending);

    const uncachedConsensus = computeExploreSignals(
      params(state, { activeSubTab: "consensus", includeTasteDiff: false }),
    );
    const cachedConsensus = computeExploreSignals(
      withSharedProfile(params(state, { activeSubTab: "consensus", includeTasteDiff: false })),
    );
    expect(cachedConsensus).toEqual(uncachedConsensus);
  });

  it("reuses the built profile across tab switches and invalidates on state changes", () => {
    const state = makeState();
    const analysis = analyzeBaseState(state);
    const cache: { current: SharedTasteProfile | null } = { current: null };
    const buildParams = { state, analysis, decisions: state.decisions };

    const first = resolveSharedTasteProfile(cache, buildParams);
    expect(coreSpies.profileLookups).toHaveBeenCalledTimes(1);

    // Switching between For You / People / Trending resolves the same cached object.
    expect(resolveSharedTasteProfile(cache, buildParams)).toBe(first);
    expect(resolveSharedTasteProfile(cache, buildParams)).toBe(first);
    expect(coreSpies.profileLookups).toHaveBeenCalledTimes(1);

    // Non-keep (skip) decisions do not alter the profile version, so the cache
    // entry (and its built profile) is reused across S/X overlays.
    const skipDecisions: AsterismState["decisions"] = {
      "org/alpha": {
        repo: "org/alpha",
        decision: "skip",
        decidedAt: "2026-12-20T03:00:00Z",
        reason: "",
        actionId: "a-skip",
      } as never,
    };
    const skippedState: AsterismState = { ...state, decisions: skipDecisions };
    expect(buildTasteProfileVersion(skippedState, analysis, skipDecisions)).toBe(
      buildTasteProfileVersion(state, analysis, {}),
    );
    const skipped = resolveSharedTasteProfile(cache, {
      state: skippedState,
      analysis,
      decisions: skipDecisions,
    });
    expect(skipped).toBe(first);
    expect(coreSpies.profileLookups).toHaveBeenCalledTimes(1);

    // Kept decisions change the profile version and force a fresh build.
    const keptState = makeState(KEEP_DECISIONS);
    const keptAnalysis = analyzeBaseState(keptState);
    const second = resolveSharedTasteProfile(cache, {
      state: keptState,
      analysis: keptAnalysis,
      decisions: keptState.decisions,
    });
    expect(second.version).not.toBe(first.version);
    expect(second.profile).not.toBe(first.profile);
    expect(coreSpies.profileLookups).toHaveBeenCalledTimes(2);
  });

  it("falls back to core's internal profile when no profile is supplied", () => {
    const state = makeState(KEEP_DECISIONS);
    const analysis = analyzeBaseState(state);
    const direct = buildExploreTasteProfile({ state, analysis, decisions: state.decisions });
    const viaCore = computeExploreSignals(
      params(state, { activeSubTab: "for_you", includeTasteDiff: true }),
    );

    const withProfile = computeExploreSignals(
      params(state, {
        activeSubTab: "for_you",
        includeTasteDiff: true,
        profile: direct,
        profileVersion: "v-test",
      }),
    );
    expect(withProfile).toEqual(viaCore);
  });
});
