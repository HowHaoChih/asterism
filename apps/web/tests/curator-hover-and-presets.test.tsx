// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AsterismState, Repo } from "@asterism/core";
import { CuratorHoverCard, placeCuratorCard } from "../src/components/CuratorHoverCard";
import { TriageDrawer } from "../src/components/TriageDrawer";
import {
  affinityPercentOf,
  buildCuratorPreviews,
  createCuratorPreviewLookup,
  type CuratorPreviewState,
} from "../src/lib/curatorPreview";
import { ExploreView } from "../src/views/ExploreView";
import {
  FILTER_PRESETS_STORAGE_KEY,
  FILTER_PRESET_COPY,
  MAX_FILTER_PRESETS,
  NO_FILTERS,
  ExploreFilterPresets,
  describeFilters,
  hasActiveFilters,
  parsePreset,
  parsePresets,
  readFilterPresets,
  sanitizePresetName,
  upsertPreset,
  writeFilterPresets,
  type ExploreFilters,
  type FilterPreset,
} from "../src/views/explore/ExploreFilterPresets";
import { filterVisibleRows } from "../src/views/explore/helpers";
import type { ExploreViewProps, UnifiedRow } from "../src/views/explore/types";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const NOW = new Date("2026-12-20T00:00:00Z");
const RECENT = "2026-12-10T00:00:00Z";
const OLD = "2026-06-01T00:00:00Z";

const repo = (fullName: string, language: string | null = "Rust"): Repo =>
  ({
    fullName,
    description: "A tool",
    language,
    stars: 100,
    topics: [],
    createdAt: OLD,
    pushedAt: RECENT,
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    license: "MIT",
  }) as Repo;

const star = (login: string, name: string, starredAt = RECENT) => ({
  login,
  repo: name,
  starredAt,
  starsWhenSeen: null,
});

const repos = Object.fromEntries(
  [repo("a/one"), repo("a/two"), repo("a/three", "Go"), repo("x/awesome-rust")].map((r) => [
    r.fullName,
    r,
  ]),
);

function previewState(patch: Partial<Record<keyof CuratorPreviewState, unknown>> = {}) {
  return {
    events: [
      star("Ada", "a/one"),
      star("ada", "a/two", OLD),
      star("ada", "a/three"),
      star("ada", "a/three"),
      star("bob", "a/one"),
      star("me", "a/one"),
    ],
    repos,
    decisions: {},
    config: {
      me: "Me",
      gems: {},
      tastemakers: [
        { login: "ada", note: "", weight: 1, displayName: "Ada L.", bio: "Compilers" },
        { login: "quiet", note: "a friend", weight: 1 },
      ],
    },
    ...patch,
  } as unknown as CuratorPreviewState;
}

describe("curator previews", () => {
  it("merges the events of one person whatever the case of the login", () => {
    const ada = buildCuratorPreviews(previewState(), NOW).get("ada")!;
    expect(ada).toMatchObject({ login: "ada", name: "Ada L.", bio: "Compilers" });
    expect(ada.sharedStarsCount).toBe(1);
  });

  it("ranks languages by repository and counts a repeated event once", () => {
    const ada = buildCuratorPreviews(previewState(), NOW).get("ada")!;
    expect(ada.topLanguages).toEqual(["Rust", "Go"]);
    expect(ada.recentSignalCount).toBe(2);
  });

  it("counts kept repositories as the reader's own taste", () => {
    const decisions = { "a/two": { repo: "a/two", decision: "keep", decidedAt: RECENT } };
    const ada = buildCuratorPreviews(previewState({ decisions }), NOW).get("ada")!;
    expect(ada.sharedStarsCount).toBe(2);
    expect(ada.affinityPercent).toBe(affinityPercentOf(2, 2, 3));
  });

  it("leaves curated lists out, like the People page", () => {
    const events = [star("ada", "x/awesome-rust"), star("me", "x/awesome-rust")];
    const ada = buildCuratorPreviews(previewState({ events }), NOW).get("ada")!;
    expect(ada.sharedStarsCount).toBeUndefined();
  });

  it("never lists the reader, and keeps followed people without events", () => {
    const previews = buildCuratorPreviews(previewState(), NOW);
    expect(previews.has("me")).toBe(false);
    expect(previews.get("quiet")).toMatchObject({ login: "quiet", bio: "a friend" });
  });

  it("keeps the match between 0 and 100, and null when it cannot be known", () => {
    expect(affinityPercentOf(4, 4, 4)).toBe(100);
    expect(affinityPercentOf(0, 4, 4)).toBe(0);
    expect(affinityPercentOf(0, 0, 4)).toBeNull();
    expect(affinityPercentOf(0, 4, 0)).toBeNull();
  });

  it("does no work before the first lookup and only once afterwards", () => {
    let reads = 0;
    const state = previewState();
    const events = state.events;
    Object.defineProperty(state, "events", { get: () => (reads++, events) });
    const lookup = createCuratorPreviewLookup(state, NOW);
    expect(reads).toBe(0);
    expect(lookup("ADA").name).toBe("Ada L.");
    lookup("bob");
    expect(reads).toBe(1);
    expect(lookup("stranger")).toEqual({ login: "stranger" });
  });
});

describe("curator card placement", () => {
  const bounds = { left: 0, top: 0, right: 390, bottom: 800 };

  it("opens below its trigger and stays inside the right edge", () => {
    const style = placeCuratorCard({ left: 300, top: 100, right: 340, bottom: 120 }, bounds, 250);
    expect(style.top).toContain("100%");
    expect(300 + Number(style.left) + Number(style.width)).toBeLessThanOrEqual(382);
  });

  it("opens above when only that side has room", () => {
    const style = placeCuratorCard({ left: 10, top: 700, right: 50, bottom: 720 }, bounds, 250);
    expect(style.bottom).toContain("100%");
    expect(style.top).toBe("auto");
  });

  it("shrinks on a page narrower than the card", () => {
    const narrow = { ...bounds, right: 280 };
    const style = placeCuratorCard({ left: 10, top: 0, right: 50, bottom: 20 }, narrow, 250);
    expect(style.width).toBe(264);
  });
});

describe("curator card behaviour", () => {
  const card = (onFilter = vi.fn()) => (
    <CuratorHoverCard curator={{ login: "ada" }} locale="en" onFilterByCurator={onFilter}>
      @ada
    </CuratorHoverCard>
  );

  it("opens 180ms after the pointer arrives, not before", () => {
    vi.useFakeTimers();
    render(card());
    fireEvent.mouseEnter(screen.getByRole("button"));
    act(() => void vi.advanceTimersByTime(179));
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => void vi.advanceTimersByTime(1));
    expect(screen.getByRole("dialog", { name: "Tastemaker profile @ada" })).toBeTruthy();
  });

  it("ignores rows that scroll under a resting pointer during keyboard triage", () => {
    vi.useFakeTimers();
    render(<div data-input="keyboard">{card()}</div>);
    fireEvent.mouseEnter(screen.getByRole("button"));
    act(() => void vi.advanceTimersByTime(500));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Escape closes the card alone and focus returns without reopening it", () => {
    const outer = vi.fn();
    document.addEventListener("keydown", outer);
    render(card());
    const trigger = screen.getByRole("button", { name: "@ada" });
    act(() => trigger.focus());
    const action = screen.getByRole("button", { name: "Show only this curator's picks" });
    act(() => action.focus());
    fireEvent.keyDown(action, { key: "Escape" });
    document.removeEventListener("keydown", outer);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(outer).not.toHaveBeenCalled();
  });

  it("does not resolve the preview while the card is closed", () => {
    const curator = vi.fn(() => ({ login: "ada" }));
    render(<CuratorHoverCard curator={curator}>@ada</CuratorHoverCard>);
    expect(curator).not.toHaveBeenCalled();
    act(() => screen.getByRole("button").focus());
    expect(curator).toHaveBeenCalled();
  });

  it("falls back to initials when the picture does not load", () => {
    render(
      <CuratorHoverCard curator={{ login: "ada", avatarUrl: "https://avatars.example/a.png" }}>
        @ada
      </CuratorHoverCard>,
    );
    act(() => screen.getByRole("button").focus());
    fireEvent.error(screen.getByRole("dialog").querySelector("img")!);
    expect(screen.getByRole("dialog").querySelector("img")).toBeNull();
    expect(screen.getByText("AD")).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */

const row = (name: string, logins: string[], language = "Rust"): UnifiedRow => ({
  repoFullName: name,
  repo: repo(name, language),
  summary: null,
  hasBrief: false,
  kind: "consensus",
  starredBy: logins.map((login) => ({ login, starredAt: RECENT })),
  emphasis: "normal",
});

const ROWS = [
  row("a/one", ["Ada", "bob", "cy", "dee"]),
  row("a/two", ["bob", "cy"], "Go"),
  row("a/three", ["ada", "cy"], "Go"),
];

function Explore({ patch = {} }: { patch?: Partial<ExploreViewProps> }) {
  const [settings, setSettings] = useState({
    sinceDays: null as number | null,
    windowDays: 14,
    minTastemakers: 2,
    maxGemStars: 1000,
  });
  const state = {
    ...previewState(),
    config: { ...previewState().config, mode: "live" },
    newRepoKeys: [],
  } as unknown as AsterismState;
  const [getCuratorPreview] = useState(() => createCuratorPreviewLookup(state, NOW));
  return (
    <ExploreView
      state={state}
      locale="en"
      llmEnabled={false}
      summarizing={{ active: false, done: 0, total: 0 }}
      refreshingTrending={false}
      onDecide={() => {}}
      onUndoLast={() => false}
      onOpenDrawer={() => {}}
      onSummarizeVisible={() => {}}
      onRefreshTrending={() => {}}
      onGoSettings={() => {}}
      onSync={() => {}}
      drawerOpen={false}
      workspace={{
        activeRows: ROWS,
        counts: { consensus: 3, gems: 0, forYou: 0, trending: 0, trendingTailored: 0 },
        myRepos: new Set(),
        keptRepos: new Set(),
        affinities: [],
      }}
      settings={settings}
      subTab="consensus"
      trendingScope="global"
      onSubTabChange={() => {}}
      onTrendingScopeChange={() => {}}
      onSettingsChange={(next) => setSettings((prev) => ({ ...prev, ...next }))}
      getCuratorPreview={getCuratorPreview}
      {...patch}
    />
  );
}

const shownRepos = () => screen.getAllByTestId("repo-row").map((el) => el.dataset.repo);
const stackOf = (index: number) =>
  within(screen.getAllByTestId("repo-row")[index]).getByRole("button", { name: /^@/ });

describe("curator cards in Explore", () => {
  it("gives a row one tab stop, on the selected row only", () => {
    render(<Explore />);
    expect(stackOf(0).tabIndex).toBe(0);
    expect(stackOf(1).tabIndex).toBe(-1);
    const badge = within(screen.getAllByTestId("repo-row")[0]).getByRole("button", { name: /^4 / });
    expect(badge.tabIndex).toBe(-1);
  });

  it("shows the person under the pointer, and somebody behind +N", () => {
    render(<Explore />);
    const stack = stackOf(0);
    act(() => stack.focus());
    fireEvent.mouseOver(stack.querySelector('[data-avatar="bob"]')!);
    expect(screen.getByRole("dialog").textContent).toContain("@bob");
    fireEvent.mouseOver(stack.querySelector("[data-avatar-rest]")!);
    expect(screen.getByRole("dialog").textContent).toContain("@dee");
  });

  it("pages through everybody and wraps around", () => {
    render(<Explore />);
    act(() => stackOf(0).focus());
    expect(screen.getByTestId("curator-pager").textContent).toBe("1/4");
    fireEvent.click(screen.getByRole("button", { name: "Previous curator" }));
    expect(screen.getByRole("dialog").textContent).toContain("@dee");
    fireEvent.click(screen.getByRole("button", { name: "Next curator" }));
    expect(screen.getByRole("dialog").textContent).toContain("Ada L.");
  });

  it("filters by the curator, closes the card and puts the keyboard in the list", () => {
    render(<Explore />);
    act(() => stackOf(0).focus());
    fireEvent.click(screen.getByRole("button", { name: "Show only this curator's picks" }));
    expect(shownRepos()).toEqual(["a/one", "a/three"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("list", { name: /Consensus/ }));
    fireEvent.click(screen.getByRole("button", { name: "Stop showing only @ada" }));
    expect(shownRepos()).toHaveLength(3);
  });

  it("applies a request from the drawer once", () => {
    const handled = vi.fn();
    render(<Explore patch={{ curatorRequest: "BOB", onCuratorRequestHandled: handled }} />);
    expect(shownRepos()).toEqual(["a/one", "a/two"]);
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it("keeps J, S and X working while a card is open, and closes it", () => {
    const onDecide = vi.fn();
    render(<Explore patch={{ onDecide }} />);
    act(() => stackOf(0).focus());
    fireEvent.keyDown(stackOf(0), { key: "s" });
    expect(onDecide).toHaveBeenLastCalledWith("a/one", "keep");
    fireEvent.keyDown(document.body, { key: "j" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document.body, { key: "x" });
    expect(onDecide).toHaveBeenLastCalledWith("a/two", "skip");
  });

  it("matches a curator exactly, not by part of the login", () => {
    expect(filterVisibleRows(ROWS, "", "", null, "ad")).toEqual([]);
    expect(filterVisibleRows(ROWS, "Go", "", null, "ADA").map((r) => r.repoFullName)).toEqual([
      "a/three",
    ]);
  });

  it("saves the current combination and applies it again with one click", async () => {
    render(<Explore />);
    expect(screen.queryByTestId("explore-filter-presets")).toBeNull();
    const language = screen.getByRole("combobox") as HTMLSelectElement;
    fireEvent.change(language, { target: { value: "Go" } });
    fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const preset = screen.getByRole("button", { name: "Go", pressed: true });
    await waitFor(() => expect(document.activeElement).toBe(preset));
    fireEvent.click(preset);
    expect(language.value).toBe("");
    expect(shownRepos()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Go", pressed: false }));
    expect(shownRepos()).toEqual(["a/two", "a/three"]);
  });

  it("applies the resonance threshold and names a language the list lacks", () => {
    writeFilterPresets([
      { name: "Zig", filters: { ...NO_FILTERS, language: "Zig", minTastemakers: 4 } },
    ]);
    render(<Explore />);
    fireEvent.click(screen.getByRole("button", { name: "Zig" }));
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("Zig");
    expect(screen.getByRole("button", { name: "Zig", pressed: true })).toBeTruthy();
  });
});

describe("curator cards in the drawer", () => {
  const drawer = (withCards: boolean, onFilter = vi.fn(), onClose = vi.fn()) => (
    <TriageDrawer
      repo={repos["a/one"]}
      brief={null}
      starredBy={[{ login: "ada", starredAt: RECENT }]}
      loading={false}
      llmEnabled={false}
      locale="en"
      onClose={onClose}
      onRefresh={() => {}}
      onDecide={() => {}}
      onUndo={() => {}}
      {...(withCards && {
        getCuratorPreview: createCuratorPreviewLookup(previewState(), NOW),
        onFilterByCurator: onFilter,
      })}
    />
  );

  it("opens the card, reports the filter and links to GitHub safely", () => {
    const onFilter = vi.fn();
    render(drawer(true, onFilter));
    const sources = within(screen.getByTestId("drawer-starred-by"));
    act(() => sources.getByRole("button", { name: /@ada/ }).focus());
    const link = sources.getByRole("link", { name: "Open GitHub profile" });
    expect(link.getAttribute("href")).toBe("https://github.com/ada");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    fireEvent.click(sources.getByRole("button", { name: "Show only this curator's picks" }));
    expect(onFilter).toHaveBeenCalledWith("ada");
  });

  it("Escape closes the card first and the drawer second", () => {
    const onClose = vi.fn();
    render(drawer(true, vi.fn(), onClose));
    const trigger = within(screen.getByTestId("drawer-starred-by")).getByRole("button");
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByTestId("curator-card")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays a plain link without previews", () => {
    render(drawer(false));
    expect(within(screen.getByTestId("drawer-starred-by")).getByRole("link")).toBeTruthy();
  });
});

/* -------------------------------------------------------------------------- */

const preset = (name: string, patch: Partial<ExploreFilters> = { language: name }): FilterPreset => ({
  name,
  filters: { ...NO_FILTERS, ...patch },
});
const eight = Array.from({ length: MAX_FILTER_PRESETS }, (_, i) => preset(`L${i}`));

describe("filter preset storage", () => {
  it("cleans names: control, bidi and zero-width characters, spaces, length", () => {
    expect(sanitizePresetName("  Rust\n\u0007 \u202Ecore\u200b ")).toBe("Rust core");
    expect(sanitizePresetName("\u0000 \u200b")).toBeNull();
    expect(sanitizePresetName(42)).toBeNull();
    expect(Array.from(sanitizePresetName("🦀".repeat(40))!)).toHaveLength(32);
  });

  it.each([
    ["not an object", 1],
    ["no filters", { name: "x" }],
    ["a numeric language", preset("x", { language: 1 as never })],
    ["a threshold out of range", preset("x", { minTastemakers: 99 })],
    ["a fractional threshold", preset("x", { minTastemakers: 2.5 })],
    ["a text flag", preset("x", { onlyNew: "yes" as never })],
    ["an unsafe login", preset("x", { curator: "../evil" })],
    ["an endless query", preset("x", { query: "q".repeat(500) })],
    ["nothing to filter", preset("x", {})],
  ])("rejects %s", (_, value) => {
    expect(parsePreset(value)).toBeNull();
  });

  it("drops unknown fields", () => {
    const parsed = parsePreset({ ...preset("Go"), extra: 1 });
    expect(parsed).toEqual(preset("Go"));
  });

  it("survives broken JSON, other versions and broken entries", () => {
    expect(parsePresets("{oops")).toEqual([]);
    expect(parsePresets("[]")).toEqual([]);
    expect(parsePresets(JSON.stringify({ version: 2, presets: eight }))).toEqual([]);
    expect(
      parsePresets(JSON.stringify({ version: 1, presets: [null, preset("Go"), preset("GO")] })),
    ).toEqual([preset("Go")]);
  });

  it("holds eight presets, but still replaces one of the same name", () => {
    expect(upsertPreset(eight, preset("New"))).toBeNull();
    const next = upsertPreset(eight, { ...preset("Zig"), name: "l0" })!;
    expect(next).toHaveLength(8);
    expect(next[0].filters.language).toBe("Zig");
    expect(
      parsePresets(JSON.stringify({ version: 1, presets: [...eight, preset("New")] })),
    ).toHaveLength(8);
  });

  it("round-trips, and tolerates storage that throws", () => {
    writeFilterPresets([preset("Go")]);
    expect(localStorage.getItem(FILTER_PRESETS_STORAGE_KEY)).toContain('"version":1');
    expect(readFilterPresets()).toEqual([preset("Go")]);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(readFilterPresets(blocked)).toEqual([]);
    expect(() => writeFilterPresets([preset("Go")], blocked)).not.toThrow();
  });

  it("describes a combination in every locale", () => {
    const filters = { language: "Rust", query: "", minTastemakers: 3, onlyNew: true, curator: "ada" };
    expect(describeFilters("zh-TW", filters)).toBe("Rust · ≥3 伯樂 · 新訊號 · @ada");
    expect(describeFilters("en", filters)).toBe("Rust · ≥3 curators · New · @ada");
    const keys = Object.keys(FILTER_PRESET_COPY.en);
    for (const copy of Object.values(FILTER_PRESET_COPY)) {
      expect(Object.keys(copy)).toEqual(keys);
      expect(Object.values(copy).every(Boolean)).toBe(true);
    }
  });

  it("does not count blank text as a filter", () => {
    expect(hasActiveFilters({ ...NO_FILTERS, query: "  " })).toBe(false);
    expect(hasActiveFilters({ ...NO_FILTERS, minTastemakers: 3 })).toBe(true);
  });
});

describe("ExploreFilterPresets", () => {
  const view = (filters: Partial<ExploreFilters> = {}, onApply = vi.fn(), hasNewSignals = true) =>
    render(
      <ExploreFilterPresets
        locale="en"
        filters={{ ...NO_FILTERS, ...filters }}
        hasNewSignals={hasNewSignals}
        onApply={onApply}
      />,
    );

  it("renders nothing without filters and presets", () => {
    expect(view().container.innerHTML).toBe("");
  });

  it("cancels with Escape without reaching the page", async () => {
    const outer = vi.fn();
    view({ language: "Go" });
    fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
    document.body.addEventListener("keydown", outer);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Filter name" }), { key: "Escape" });
    document.body.removeEventListener("keydown", outer);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(localStorage.length).toBe(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save filter" })),
    );
  });

  it("does not save a name without readable characters", () => {
    view({ language: "Go" });
    fireEvent.click(screen.getByRole("button", { name: "Save filter" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " \u200b " } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows markup in a name as text", () => {
    writeFilterPresets([{ ...preset("Go"), name: "<img src=x>" }]);
    const { container } = view();
    expect(screen.getByRole("button", { name: "<img src=x>" })).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });

  it("deletes with the Delete key and moves on to the neighbour", async () => {
    writeFilterPresets([preset("Go"), preset("Rust")]);
    view();
    fireEvent.keyDown(screen.getByRole("button", { name: "Go" }), { key: "Delete" });
    expect(readFilterPresets()).toEqual([preset("Rust")]);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Rust" })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete filter: Rust" }));
    expect(readFilterPresets()).toEqual([]);
  });

  it("explains the limit instead of saving a ninth", () => {
    writeFilterPresets(eight);
    view({ language: "Zig" });
    const save = screen.getByRole("button", { name: "Save filter" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(save);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("does not apply a new-signals preset when nothing is new", () => {
    writeFilterPresets([preset("Fresh", { onlyNew: true })]);
    const onApply = vi.fn();
    view({}, onApply, false);
    const fresh = screen.getByRole("button", { name: "Fresh" });
    expect(fresh.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(fresh);
    expect(onApply).not.toHaveBeenCalled();
  });
});
