// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Repo } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { ensureLocaleLoaded } from "../src/i18n";
import { ExploreView } from "../src/views/ExploreView";
import {
  addSelected,
  pruneSelection,
  runBatchDecision,
  toggleSelected,
} from "../src/views/explore/batchSelection";
import { explainSignal, formatResonanceSpan } from "../src/views/explore/explainSignal";
import type { ExploreViewProps, UnifiedRow } from "../src/views/explore/types";

beforeAll(async () => {
  await ensureLocaleLoaded("en");
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
});
afterEach(cleanup);

function repo(fullName: string): Repo {
  return {
    fullName,
    description: "Fixture",
    language: "TypeScript",
    stars: 620,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-01-02T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function row(fullName: string, patch: Partial<UnifiedRow> = {}): UnifiedRow {
  return {
    repoFullName: fullName,
    repo: repo(fullName),
    summary: null,
    hasBrief: false,
    kind: "consensus",
    starredBy: [{ login: "ada", starredAt: "2026-01-01T00:00:00Z" }],
    emphasis: "normal",
    ...patch,
  };
}

const NAMES = ["a/one", "b/two", "c/three"];

function exploreProps(onDecide: ExploreViewProps["onDecide"]): ExploreViewProps {
  return {
    state: {
      config: { mode: "live", tastemakers: [] },
      decisions: {},
      events: [],
    } as unknown as ExploreViewProps["state"],
    locale: "en",
    llmEnabled: false,
    summarizing: { active: false, done: 0, total: 0 },
    refreshingTrending: false,
    onDecide,
    onUndoLast: () => false,
    onOpenDrawer: () => {},
    onSummarizeVisible: () => {},
    onRefreshTrending: () => {},
    onGoSettings: () => {},
    onSync: () => {},
    drawerOpen: false,
    workspace: {
      activeRows: NAMES.map((n) => row(n)),
      counts: { consensus: 3, gems: 0, forYou: 0, trending: 0, trendingTailored: 0 },
      myRepos: new Set(),
      keptRepos: new Set(),
      affinities: [],
    },
    settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
    subTab: "consensus",
    trendingScope: "global",
    onSubTabChange: () => {},
    onTrendingScopeChange: () => {},
    onSettingsChange: () => {},
  };
}

const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(window, { key, ...init });
const checkedRepos = () =>
  screen
    .getAllByTestId("repo-row")
    .filter((li) => li.querySelector('[role="checkbox"][aria-checked="true"]'))
    .map((li) => li.dataset.repo);

describe("batch selection helpers", () => {
  it("toggles, extends and prunes to what is visible", () => {
    const one = toggleSelected(new Set(), "a/one");
    expect([...toggleSelected(one, "a/one")]).toEqual([]);
    const two = addSelected(one, ["b/two"]);
    expect(addSelected(two, ["a/one"])).toBe(two);
    expect([...pruneSelection(two, ["b/two", "c/three"])]).toEqual(["b/two"]);
    expect(pruneSelection(two, NAMES)).toBe(two);
  });

  it("decides only selected visible repos, in list order", () => {
    const onDecide = vi.fn();
    const count = runBatchDecision(new Set(["c/three", "gone/repo", "a/one"]), NAMES, "skip", onDecide);
    expect(count).toBe(2);
    expect(onDecide.mock.calls).toEqual([
      ["a/one", "skip"],
      ["c/three", "skip"],
    ]);
  });
});

describe("Explore batch triage", () => {
  it("selects with V / Shift+J / Shift+K and clears with Escape", () => {
    render(createElement(ExploreView, exploreProps(vi.fn())));
    expect(screen.queryByTestId("batch-action-bar")).toBeNull();

    press("v");
    expect(checkedRepos()).toEqual(["a/one"]);
    press("J", { shiftKey: true });
    expect(checkedRepos()).toEqual(["a/one", "b/two"]);
    press("J", { shiftKey: true });
    press("K", { shiftKey: true });
    expect(checkedRepos()).toEqual(NAMES);

    press("Escape");
    expect(checkedRepos()).toEqual([]);
    expect(screen.queryByTestId("batch-action-bar")).toBeNull();
  });

  it("ignores chords and key repeat", () => {
    render(createElement(ExploreView, exploreProps(vi.fn())));
    press("v", { ctrlKey: true });
    press("v", { metaKey: true });
    press("v", { repeat: true });
    expect(checkedRepos()).toEqual([]);
  });

  it("batch keep calls onDecide per repo and clears the selection", () => {
    const onDecide = vi.fn();
    render(createElement(ExploreView, exploreProps(onDecide)));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select c/three" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select a/one" }));
    fireEvent.click(screen.getByRole("button", { name: "Save selected" }));
    expect(onDecide.mock.calls).toEqual([
      ["a/one", "keep"],
      ["c/three", "keep"],
    ]);
    expect(checkedRepos()).toEqual([]);
  });

  it("drops the selection when the filter changes", () => {
    render(createElement(ExploreView, exploreProps(vi.fn())));
    fireEvent.click(screen.getByRole("button", { name: /Why now: a\/one/ }));
    expect(screen.getByTestId("signal-breakdown")).toBeTruthy();
    press("v");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "two" } });
    expect(screen.queryByTestId("batch-action-bar")).toBeNull();
  });
});

describe("signal breakdown", () => {
  it("reports consensus span, score and contributors", () => {
    expect(formatResonanceSpan("en", "2026-01-01T00:00:00Z", "2026-01-01T18:00:00Z")).toBe("18 h");
    expect(formatResonanceSpan("en", "2026-01-01T00:00:00Z", "2026-01-05T00:00:00Z")).toBe("4 d");
    const lines = explainSignal(
      "en",
      row("a/one", {
        detail: { score: 2.5, firstAt: "2026-01-01T00:00:00Z", lastAt: "2026-01-01T18:00:00Z" },
      }),
    ).join("\n");
    expect(lines).toContain("1 curators converged within 18 h");
    expect(lines).toContain("Weighted score 2.50");
    expect(lines).toContain("@ada");
  });

  it("reports gem growth, filters and weight, and trending velocity", () => {
    const gem = explainSignal(
      "en",
      row("a/one", {
        kind: "gems",
        starsWhenSeen: 140,
        detail: {
          weight: 1.5,
          minStars: 25,
          maxStars: 1000,
          excluded: ["personal"],
        },
      }),
    ).join("\n");
    expect(gem).toContain("140★ when found → 620★ now");
    expect(gem).toContain("weight 1.5");
    expect(gem).toContain("25–1000 stars");
    expect(gem).toContain("Excluded: personal repos");
    expect(gem).not.toContain("curated lists");
    const trending = explainSignal(
      "en",
      row("a/one", {
        kind: "trending",
        starredBy: [],
        starsPerDay: 42,
        ageDays: 9,
        detail: { scope: "global" },
      }),
    ).join("\n");
    expect(trending).toContain("42 ★/day");
    expect(trending).toContain("Global ranking");
  });
});

describe("drawer notes", () => {
  const base = {
    repo: repo("a/one"),
    brief: null,
    starredBy: [],
    loading: false,
    llmEnabled: false,
    locale: "en" as const,
    onClose: () => {},
    onRefresh: () => {},
    onUndo: () => {},
  };

  it("keeps with the typed remark", () => {
    const onDecide = vi.fn();
    render(createElement(TriageDrawer, { ...base, onDecide }));
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "n" });
    const input = screen.getByRole("textbox", { name: "Remark to save with" });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "  try on Friday  " } });
    fireEvent.click(screen.getByRole("button", { name: /Save to Library/ }));
    expect(onDecide).toHaveBeenCalledWith("keep", "try on Friday");
  });

  it("previews note and tags read-only without a save callback", () => {
    render(
      createElement(TriageDrawer, {
        ...base,
        onDecide: () => {},
        decision: { repo: "a/one", decision: "keep", decidedAt: "", note: "mine", tags: ["cli"] },
      }),
    );
    expect(screen.getByTestId("drawer-notes").textContent).toContain("mine");
    expect(screen.getByTestId("drawer-notes").textContent).toContain("#cli");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("edits note and tags through onUpdateNote, saving an unblurred note on unmount", async () => {
    const onUpdateNote = vi.fn();
    const decision = { repo: "a/one", decision: "keep" as const, decidedAt: "", tags: ["cli"] };
    const view = render(
      createElement(TriageDrawer, { ...base, onDecide: () => {}, decision, onUpdateNote }),
    );
    fireEvent.keyDown(screen.getByTestId("triage-drawer"), { key: "t" });
    const tagInput = screen.getByRole("textbox", { name: "Add tag" });
    expect(document.activeElement).toBe(tagInput);
    fireEvent.change(tagInput, { target: { value: "rust" } });
    fireEvent.keyDown(tagInput, { key: "Enter" });
    expect(onUpdateNote).toHaveBeenLastCalledWith("a/one", { tags: { from: ["cli"], to: ["cli", "rust"] } });

    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "later" } });
    view.unmount();
    await Promise.resolve();
    expect(onUpdateNote).toHaveBeenLastCalledWith("a/one", { note: { from: "", to: "later" } });
  });
});
