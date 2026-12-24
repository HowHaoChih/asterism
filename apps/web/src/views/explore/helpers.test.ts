import { describe, expect, it } from "vitest";
import type { AsterismState } from "@asterism/core";
import { t } from "../../i18n";
import { analyzeState } from "../../../tests/helpers/exploreSignals";
import { buildExploreWorkspace, type ExploreSignals } from "./derive";
import {
  buildNewRepoKeySet,
  collectAvailableLanguages,
  collectMissingSummaryRepos,
  filterVisibleRows,
  formatMemoryBoostLabel,
  formatRetryClock,
  formatVelocityRate,
  isInteractiveTarget,
  isTextEntryTarget,
  parseMemoryBoost,
  resolveFocusedRepo,
  rowTabIndex,
  shouldCaptureArrowKeys,
} from "./helpers";
import type { ExploreSubTab, TrendingScope, UnifiedRow } from "./types";

function makeRow(
  overrides: Omit<Partial<UnifiedRow>, "repo"> & {
    repoFullName: string;
    repo?: Partial<UnifiedRow["repo"]>;
  },
): UnifiedRow {
  const { repoFullName, repo, ...rest } = overrides;
  return {
    repoFullName,
    repo: {
      fullName: repoFullName,
      name: repoFullName.split("/")[1] ?? repoFullName,
      owner: repoFullName.split("/")[0] ?? "",
      description: "",
      htmlUrl: `https://github.com/${repoFullName}`,
      stars: 100,
      language: undefined,
      topics: [],
      archived: false,
      ...repo,
    } as UnifiedRow["repo"],
    summary: null,
    hasBrief: false,
    kind: "consensus",
    starredBy: [],
    emphasis: "normal",
    ...rest,
  };
}

describe("explore helpers", () => {
  it("formats velocity rates by magnitude", () => {
    expect(formatVelocityRate(123.6)).toBe("124");
    expect(formatVelocityRate(12.4)).toBe("12");
    expect(formatVelocityRate(3.14)).toBe("3.1");
  });

  it("localizes memory boost labels and passes through unknown labels", () => {
    expect(formatMemoryBoostLabel("zh-TW", "符合偏好：Rust")).toBe(
      t("zh-TW", "explore.memoryPrefer", { label: "Rust" }),
    );
    expect(formatMemoryBoostLabel("zh-TW", "降權：PHP")).toBe(
      t("zh-TW", "explore.memoryAvoid", { label: "PHP" }),
    );
    expect(formatMemoryBoostLabel("zh-TW", "其他")).toBe("其他");
  });

  it("localizes structured memory boosts from core without touching the label text", () => {
    expect(formatMemoryBoostLabel("zh-TW", { kind: "prefer", labels: ["Rust"] })).toBe(
      t("zh-TW", "explore.memoryPrefer", { label: "Rust" }),
    );
    expect(formatMemoryBoostLabel("zh-TW", { kind: "avoid", labels: ["套殼", "樣板"] })).toBe(
      t("zh-TW", "explore.memoryAvoid", { label: "套殼、樣板" }),
    );
    expect(formatMemoryBoostLabel("en", { kind: "avoid", labels: ["wrapper", "boilerplate"] })).toBe(
      t("en", "explore.memoryAvoid", { label: "wrapper, boilerplate" }),
    );
    // The raw preference label is never translated — only the kind drives the wording.
    expect(formatMemoryBoostLabel("en", { kind: "prefer", labels: ["Rust"] })).toBe(
      t("en", "explore.memoryPrefer", { label: "Rust" }),
    );
  });

  it("formats a retry clock for rate-limit resets and ignores missing or invalid dates", () => {
    expect(formatRetryClock(null, "zh-TW")).toBeNull();
    expect(formatRetryClock("not-a-date", "en")).toBeNull();
    const iso = "2026-02-02T02:40:00.000Z";
    const label = formatRetryClock(iso, "en");
    expect(label).toBeTruthy();
    expect(label).toBe(
      new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)),
    );
  });

  it("resolves the row that owns the focused element", () => {
    const rows = [
      makeRow({ repoFullName: "acme/one" }),
      makeRow({ repoFullName: "acme/two" }),
    ];
    const owner = { getAttribute: () => "acme/two" };
    const target = { closest: () => owner };
    expect(resolveFocusedRepo(target, rows)).toBe("acme/two");
  });

  it("ignores a focus that is not inside a known row", () => {
    const rows = [makeRow({ repoFullName: "acme/one" })];
    expect(resolveFocusedRepo({ closest: () => null }, rows)).toBeNull();
    expect(resolveFocusedRepo(null, rows)).toBeNull();
    // A row that is not part of the visible list must not be used as an action target.
    const owner = { getAttribute: () => "acme/gone" };
    expect(resolveFocusedRepo({ closest: () => owner }, rows)).toBeNull();
  });

  it("keeps only the selected row in the tab order (roving tab index)", () => {
    expect(rowTabIndex(true)).toBe(0);
    expect(rowTabIndex(false)).toBe(-1);
  });

  it("only captures the arrow keys when no interactive control is focused", () => {
    expect(shouldCaptureArrowKeys(null)).toBe(true);
    expect(shouldCaptureArrowKeys({ tagName: "DIV" })).toBe(true);
    expect(shouldCaptureArrowKeys({ closest: () => ({}) })).toBe(false);
  });

  it("collects available languages ordered by frequency", () => {
    const rows = [
      makeRow({ repoFullName: "a/one", repo: { language: "Rust" } }),
      makeRow({ repoFullName: "a/two", repo: { language: "TypeScript" } }),
      makeRow({ repoFullName: "a/three", repo: { language: "Rust" } }),
      makeRow({ repoFullName: "a/four", repo: { language: undefined } }),
    ];
    expect(collectAvailableLanguages(rows)).toEqual(["Rust", "TypeScript"]);
  });

  it("filters rows by language and free-text query", () => {
    const rows = [
      makeRow({
        repoFullName: "acme/rocket",
        repo: { language: "Rust", description: "Fast CLI", topics: ["cli"] },
        summary: "A terminal tool",
        starredBy: [{ login: "alice", starredAt: "2026-01-01" }],
      }),
      makeRow({
        repoFullName: "acme/web",
        repo: { language: "TypeScript", description: "UI kit" },
        summary: null,
        starredBy: [{ login: "bob", starredAt: "2026-01-01" }],
      }),
    ];

    expect(filterVisibleRows(rows, "", "")).toHaveLength(2);
    expect(filterVisibleRows(rows, "Rust", "").map((r) => r.repoFullName)).toEqual([
      "acme/rocket",
    ]);
    expect(filterVisibleRows(rows, "", "ALICE").map((r) => r.repoFullName)).toEqual([
      "acme/rocket",
    ]);
    expect(filterVisibleRows(rows, "", "ui kit").map((r) => r.repoFullName)).toEqual([
      "acme/web",
    ]);
    expect(filterVisibleRows(rows, "Rust", "ui kit")).toHaveLength(0);
  });

  it("filters rows to the newest sync's repo keys case-insensitively", () => {
    const rows = [
      makeRow({ repoFullName: "Acme/Fresh", repo: { language: "Rust" } }),
      makeRow({ repoFullName: "acme/old", repo: { language: "Rust" } }),
      makeRow({ repoFullName: "acme/other", repo: { language: "Go" } }),
    ];
    const keys = buildNewRepoKeySet([" acme/fresh ", "", "ACME/OTHER"]);
    expect(Array.from(keys).sort()).toEqual(["acme/fresh", "acme/other"]);
    expect(filterVisibleRows(rows, "", "", keys).map((r) => r.repoFullName)).toEqual([
      "Acme/Fresh",
      "acme/other",
    ]);
    expect(filterVisibleRows(rows, "Rust", "", keys).map((r) => r.repoFullName)).toEqual([
      "Acme/Fresh",
    ]);
    expect(filterVisibleRows(rows, "", "", new Set())).toHaveLength(0);
    expect(filterVisibleRows(rows, "", "", null)).toHaveLength(3);
  });

  it("collects repos without summaries", () => {
    const rows = [
      makeRow({ repoFullName: "a/has", summary: "summary" }),
      makeRow({ repoFullName: "a/missing", summary: null }),
    ];
    expect(collectMissingSummaryRepos(rows)).toEqual(["a/missing"]);
  });

  it("selects the active row list from the requested tab and scope", () => {
    const names = ["c/one", "g/one", "f/one", "t/global", "t/tailored"];
    const state = {
      config: { me: "me", tastemakers: [], gems: {} },
      repos: Object.fromEntries(names.map((name) => [name, { fullName: name }])),
      events: [],
      decisions: {},
    } as unknown as AsterismState;
    const signals = {
      analysis: { myRepos: new Set(), weights: {}, tastemakerEvents: [], latestTimestamp: "" },
      gemMaxStars: 1000,
      consensusItems: [{ repo: "c/one", logins: ["a"], starred: [] }],
      gemItems: [{ repo: "g/one", login: "a" }],
      tasteDiff: { items: [{ repo: "f/one", logins: ["a"] }], affinities: [] },
      trending: {
        global: [{ repo: "t/global", scope: "global" }],
        tailored: [{ repo: "t/tailored", scope: "tailored" }],
      },
      trendingGlobalCandidates: [],
    } as unknown as ExploreSignals;
    const activeRepos = (activeSubTab: ExploreSubTab, trendingScope: TrendingScope) =>
      buildExploreWorkspace({
        signals,
        state,
        decisions: {},
        activeSubTab,
        trendingScope,
        activeSummaries: {},
        activeBriefs: {},
      }).activeRows.map((row) => row.repoFullName);

    expect(activeRepos("consensus", "global")).toEqual(["c/one"]);
    expect(activeRepos("gems", "global")).toEqual(["g/one"]);
    expect(activeRepos("for_you", "global")).toEqual(["f/one"]);
    expect(activeRepos("trending", "global")).toEqual(["t/global"]);
    expect(activeRepos("trending", "tailored")).toEqual(["t/tailored"]);
  });
});

describe("analyzeState", () => {
  it("separates own stars, tastemaker events, decisions and weights", () => {
    const state = {
      config: {
        me: "Me",
        tastemakers: [
          { login: "alice", weight: 2 },
          { login: "bob", weight: 1 },
        ],
      },
      events: [
        { repo: "a/mine", login: "me", starredAt: "2026-01-03" },
        { repo: "a/tm", login: "alice", starredAt: "2026-01-05" },
        { repo: "a/other", login: "carol", starredAt: "2026-01-04" },
      ],
      decisions: {
        "b/kept": { decision: "keep" },
        "b/skipped": { decision: "skip" },
      },
    } as unknown as AsterismState;

    const result = analyzeState(state);
    expect(Array.from(result.myRepos)).toEqual(["a/mine"]);
    expect(Array.from(result.keptRepos)).toEqual(["b/kept"]);
    expect(Array.from(result.excludeSet).sort()).toEqual(["a/mine", "b/kept", "b/skipped"]);
    expect(result.weights).toEqual({ alice: 2, bob: 1 });
    expect(result.tastemakerEvents.map((ev) => ev.repo)).toEqual(["a/tm"]);
    expect(result.latestTimestamp).toBe("2026-01-05");
  });
});

describe("memory boost classification", () => {
  it("parses prefer / avoid across prefixes, colon styles and locales", () => {
    expect(parseMemoryBoost("符合偏好：Rust")).toEqual({ kind: "prefer", label: "Rust" });
    expect(parseMemoryBoost("降權：PHP、Perl")).toEqual({ kind: "avoid", label: "PHP、Perl" });
    expect(parseMemoryBoost("降权: PHP")).toEqual({ kind: "avoid", label: "PHP" });
    expect(parseMemoryBoost("Downranked: PHP")).toEqual({ kind: "avoid", label: "PHP" });
    expect(parseMemoryBoost("Boosted: Rust")).toEqual({ kind: "prefer", label: "Rust" });
    expect(parseMemoryBoost("優先度低下: PHP").kind).toBe("avoid");
    expect(parseMemoryBoost("優先: Rust").kind).toBe("prefer");
    expect(parseMemoryBoost("其他")).toEqual({ kind: "other", label: "其他" });
  });
});

describe("keyboard target guards", () => {
  const el = (tagName: string, matches = false, isContentEditable = false) => ({
    tagName,
    isContentEditable,
    closest: () => (matches ? {} : null),
  });

  it("treats inputs, selects, textareas and contenteditable as text entry", () => {
    expect(isTextEntryTarget(el("INPUT"))).toBe(true);
    expect(isTextEntryTarget(el("TEXTAREA"))).toBe(true);
    expect(isTextEntryTarget(el("SELECT"))).toBe(true);
    expect(isTextEntryTarget(el("DIV", false, true))).toBe(true);
    expect(isTextEntryTarget(el("BUTTON"))).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });

  it("keeps Enter native on interactive controls", () => {
    expect(isInteractiveTarget(el("BUTTON", true))).toBe(true);
    expect(isInteractiveTarget(el("BODY", false))).toBe(false);
    expect(isInteractiveTarget({})).toBe(false);
    expect(isInteractiveTarget(null)).toBe(false);
  });

  it("treats summaries and sliders as controls with their own keys", () => {
    let selector = "";
    isInteractiveTarget({
      closest: (value: string) => {
        selector = value;
        return null;
      },
    });
    const parts = selector.split(", ");
    for (const part of ["button", "a", "summary", '[role="tab"]', '[role="slider"]']) {
      expect(parts).toContain(part);
    }
  });
});
