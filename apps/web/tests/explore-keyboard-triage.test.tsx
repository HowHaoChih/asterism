// @vitest-environment happy-dom
/**
 * Keyboard triage on the Explore list: the whole flow a reader runs through when
 * they work through a list of signals with the keyboard only.
 *
 * Covered here: J / K and the arrow keys, S / X, Enter (the triage drawer),
 * Shift+X (the skip reason), the search field (which must swallow the
 * shortcuts), the batch selection and the tab strip.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Decision, Repo } from "@asterism/core";
import { TriageDrawer } from "../src/components/TriageDrawer";
import { ExploreView } from "../src/views/ExploreView";
import type { ExploreViewProps, UnifiedRow } from "../src/views/explore/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NAMES = ["a/one", "a/two", "a/three", "a/four"];

function makeRepo(fullName: string): Repo {
  return {
    fullName,
    description: "A tool",
    language: "TypeScript",
    stars: 120,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: "https://github.com/" + fullName,
  };
}

function rowFor(fullName: string): UnifiedRow {
  return {
    repoFullName: fullName,
    repo: makeRepo(fullName),
    summary: null,
    hasBrief: false,
    kind: "consensus",
    starredBy: [{ login: "ada", starredAt: "2026-12-01T00:00:00Z" }],
    emphasis: "normal",
  };
}

interface SceneOptions {
  rows?: UnifiedRow[];
  decisions?: Record<string, Decision>;
  newRepoKeys?: string[];
  counts?: Partial<ExploreViewProps["workspace"]["counts"]>;
  onDecide?: ExploreViewProps["onDecide"];
  onOpenDrawer?: ExploreViewProps["onOpenDrawer"];
  onUndoLast?: ExploreViewProps["onUndoLast"];
  onSubTabChange?: ExploreViewProps["onSubTabChange"];
}

function exploreProps(options: SceneOptions = {}): ExploreViewProps {
  const rows = options.rows ?? NAMES.map(rowFor);
  const state = {
    config: {
      mode: "live",
      me: "tester",
      tastemakers: [],
    },
    decisions: options.decisions ?? {},
    events: [],
    ...(options.newRepoKeys ? { newRepoKeys: options.newRepoKeys } : {}),
  } as unknown as ExploreViewProps["state"];
  return {
    state,
    locale: "en",
    llmEnabled: false,
    summarizing: { active: false, done: 0, total: 0 },
    refreshingTrending: false,
    onDecide: options.onDecide ?? (() => {}),
    onUndoLast: options.onUndoLast ?? (() => false),
    onOpenDrawer: options.onOpenDrawer ?? (() => {}),
    onSummarizeVisible: () => {},
    onRefreshTrending: () => {},
    onGoSettings: () => {},
    onSync: () => {},
    drawerOpen: false,
    workspace: {
      activeRows: rows,
      counts: {
        consensus: 4,
        gems: 2,
        forYou: null,
        trending: 0,
        trendingTailored: 0,
        ...options.counts,
      },
      myRepos: new Set(),
      keptRepos: new Set(),
      affinities: [],
    },
    settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
    subTab: "consensus",
    trendingScope: "global",
    onSubTabChange: options.onSubTabChange ?? (() => {}),
    onTrendingScopeChange: () => {},
    onSettingsChange: () => {},
  };
}

/** The rows of the list, in the order they are shown. */
const rows = () => screen.getAllByTestId("repo-row");
/** The name of the row the keyboard cursor is on. */
const selected = () =>
  rows().find((row) => row.getAttribute("data-selected") === "true")?.getAttribute("data-repo");
const press = (key: string, init: Record<string, unknown> = {}) =>
  fireEvent.keyDown(window, { key, ...init });
const searchBox = () => screen.getByRole("searchbox");

// ---------------------------------------------------------------------------
// Moving through the list
// ---------------------------------------------------------------------------

describe("Explore keyboard: moving through the list", () => {
  it("starts on the first row", () => {
    render(<ExploreView {...exploreProps()} />);
    expect(selected()).toBe("a/one");
  });

  it("moves down with J", () => {
    render(<ExploreView {...exploreProps()} />);
    press("j");
    expect(selected()).toBe("a/two");
  });

  it("moves up with K", () => {
    render(<ExploreView {...exploreProps()} />);
    press("j");
    press("j");
    press("k");
    expect(selected()).toBe("a/two");
  });

  it("stops at the last row", () => {
    render(<ExploreView {...exploreProps()} />);
    for (let i = 0; i < NAMES.length + 3; i += 1) press("j");
    expect(selected()).toBe("a/four");
  });

  it("stops at the first row", () => {
    render(<ExploreView {...exploreProps()} />);
    press("k");
    press("k");
    expect(selected()).toBe("a/one");
  });

  it("moves with the arrow keys", () => {
    render(<ExploreView {...exploreProps()} />);
    press("ArrowDown");
    expect(selected()).toBe("a/two");
    press("ArrowUp");
    expect(selected()).toBe("a/one");
  });

  it("keeps the page from scrolling with the arrow keys", () => {
    render(<ExploreView {...exploreProps()} />);
    // fireEvent returns false when the default was prevented.
    expect(fireEvent.keyDown(window, { key: "ArrowDown" })).toBe(false);
    expect(fireEvent.keyDown(window, { key: "ArrowUp" })).toBe(false);
  });

  it("leaves the arrow keys to a focused control", () => {
    render(<ExploreView {...exploreProps()} />);
    const select = screen.getByLabelText("Filter by programming language");
    select.focus();
    expect(fireEvent.keyDown(select, { key: "ArrowDown" })).toBe(true);
    expect(selected()).toBe("a/one");
  });

  it("announces the selection for screen readers", () => {
    render(<ExploreView {...exploreProps()} />);
    press("j");
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Item 2 of 4");
    expect(status?.textContent).toContain("a/two");
  });
});

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

describe("Explore keyboard: deciding", () => {
  it("keeps the selected row with S", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("s");
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "keep");
  });

  it("skips the selected row with X", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("x");
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "skip");
  });

  it("skips the selected row with Shift+X, without asking for a reason", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("X", { shiftKey: true });
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/one", "skip");
  });

  it("decides about the row the cursor is on", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("j");
    press("s");
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("a/two", "keep");
  });

  it("does not chain decisions while a key is held down", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("s", { repeat: true });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("leaves the browser chords alone", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide })} />);
    press("s", { ctrlKey: true });
    press("x", { metaKey: true });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("undoes the last decision with Z", () => {
    const onUndoLast = vi.fn(async () => NAMES[0]);
    render(<ExploreView {...exploreProps({ onUndoLast })} />);
    press("z");
    expect(onUndoLast).toHaveBeenCalled();
  });
  it("opens the triage drawer of the selected row with Enter", () => {
    const onOpenDrawer = vi.fn();
    render(<ExploreView {...exploreProps({ onOpenDrawer })} />);
    press("Enter");
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);
    expect(onOpenDrawer.mock.calls[0]?.[0]).toBe("a/one");
  });

  it("opens the drawer of the row the cursor is on", () => {
    const onOpenDrawer = vi.fn();
    render(<ExploreView {...exploreProps({ onOpenDrawer })} />);
    press("j");
    press("Enter");
    expect(onOpenDrawer.mock.calls[0]?.[0]).toBe("a/two");
  });

  it("keeps Enter on a button as the activation of that button", () => {
    const onOpenDrawer = vi.fn();
    render(<ExploreView {...exploreProps({ onOpenDrawer })} />);
    const button = rows()[0].querySelector("button")!;
    button.focus();
    // The event has to start on the button, so the list sees where it comes from.
    fireEvent.keyDown(button, { key: "Enter" });
    expect(onOpenDrawer).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The search field
// ---------------------------------------------------------------------------

describe("Explore keyboard: the search field", () => {
  it("never decides anything while the reader types", () => {
    const onDecide = vi.fn();
    const onOpenDrawer = vi.fn();
    render(<ExploreView {...exploreProps({ onDecide, onOpenDrawer })} />);
    const box = searchBox();
    box.focus();
    fireEvent.change(box, { target: { value: "a/" } });
    // Every key starts on the field, the way a keystroke does.
    for (const key of ["j", "k", "s", "x", "Enter"]) {
      fireEvent.keyDown(box, { key });
    }
    expect(onDecide).not.toHaveBeenCalled();
    expect(onOpenDrawer).not.toHaveBeenCalled();
  });

  it("keeps the typed text in the field", () => {
    render(<ExploreView {...exploreProps()} />);
    const box = searchBox();
    fireEvent.change(box, { target: { value: "a/one" } });
    expect((box as HTMLInputElement).value).toBe("a/one");
  });

  it("focuses the field with the slash key", () => {
    render(<ExploreView {...exploreProps()} />);
    press("/");
    expect(document.activeElement).toBe(searchBox());
  });

  it("clears the query and leaves the field with Escape", () => {
    render(<ExploreView {...exploreProps()} />);
    const box = searchBox() as HTMLInputElement;
    box.focus();
    fireEvent.change(box, { target: { value: "a/one" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
    expect(document.activeElement).not.toBe(box);
  });
});

// ---------------------------------------------------------------------------
// The batch selection
// ---------------------------------------------------------------------------

describe("Explore keyboard: the batch selection", () => {
  it("marks a row with V", () => {
    render(<ExploreView {...exploreProps()} />);
    press("v");
    expect(document.querySelector("ul[data-batch]")?.getAttribute("data-batch")).toBe("true");
    expect(screen.getByTestId("batch-action-bar").textContent).toContain("1 selected");
  });

  it("marks a range with Shift+J", () => {
    render(<ExploreView {...exploreProps()} />);
    press("J", { shiftKey: true });
    expect(screen.getByTestId("batch-action-bar").textContent).toContain("2 selected");
  });

  it("clears the selection with Escape", () => {
    render(<ExploreView {...exploreProps()} />);
    press("v");
    expect(document.querySelector("ul[data-batch]")?.getAttribute("data-batch")).toBe("true");
    press("Escape");
    expect(document.querySelector("ul[data-batch]")?.getAttribute("data-batch")).toBe("false");
  });
});

// ---------------------------------------------------------------------------
// The only-new filter
// ---------------------------------------------------------------------------

describe("Explore keyboard: the only-new filter", () => {
  it("turns the filter on with N", () => {
    render(<ExploreView {...exploreProps({ newRepoKeys: ["a/one"] })} />);
    press("n");
    expect(screen.getByTestId("only-new-toggle").getAttribute("aria-pressed")).toBe("true");
  });

  it("says so when there is nothing new", () => {
    render(<ExploreView {...exploreProps()} />);
    press("n");
    const notice = screen.getByTestId("explore-shortcut-notice");
    expect(notice.textContent).toContain("no new signals");
  });
});

// ---------------------------------------------------------------------------
// The tabs and the empty lists
// ---------------------------------------------------------------------------

describe("Explore keyboard: the tabs", () => {
  it("walks the tab strip with the arrow keys", () => {
    const onSubTabChange = vi.fn();
    render(<ExploreView {...exploreProps({ onSubTabChange })} />);
    const tabs = screen.getAllByRole("tab");
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(onSubTabChange).toHaveBeenCalledExactlyOnceWith("gems");
  });

  it("jumps to the ends of the tab strip with Home and End", () => {
    const onSubTabChange = vi.fn();
    render(<ExploreView {...exploreProps({ onSubTabChange })} />);
    const tabs = screen.getAllByRole("tab");
    fireEvent.keyDown(tabs[0], { key: "End" });
    expect(onSubTabChange).toHaveBeenCalledExactlyOnceWith("trending");
  });

  it("switches the list when a tab is clicked", () => {
    const onSubTabChange = vi.fn();
    render(<ExploreView {...exploreProps({ onSubTabChange })} />);
    fireEvent.click(screen.getByRole("tab", { name: /Hidden Gems/ }));
    expect(onSubTabChange).toHaveBeenCalledExactlyOnceWith("gems");
  });
});

describe("Explore keyboard: an empty list", () => {
  const emptyCounts = { consensus: 0, gems: 2, forYou: null, trending: 0, trendingTailored: 0 };

  it("offers the list that still holds something", () => {
    render(
      <ExploreView {...exploreProps({ rows: [], counts: emptyCounts })} />,
    );
    const jump = screen.getByTestId("explore-empty-tab-jump");
    expect(jump.textContent).toContain("Hidden Gems");
  });

  it("opens that list with the jump button", () => {
    const onSubTabChange = vi.fn();
    render(
      <ExploreView
        {...exploreProps({ rows: [], counts: emptyCounts, onSubTabChange })}
      />,
    );
    fireEvent.click(screen.getByTestId("explore-empty-tab-jump"));
    expect(onSubTabChange).toHaveBeenCalledExactlyOnceWith("gems");
  });

  it("offers the next list once the reader is done with this one", () => {
    const decidedAt = new Date(Date.now() + 1000).toISOString();
    const decisions: Record<string, Decision> = {
      "a/one": { repo: "a/one", decision: "keep", decidedAt },
    };
    const view = render(<ExploreView {...exploreProps({ decisions })} />);
    view.rerender(
      <ExploreView {...exploreProps({ rows: [], decisions, counts: emptyCounts })} />,
    );
    expect(screen.getByRole("button", { name: "Continue with Hidden Gems · 2" })).toBeTruthy();
  });

  it("takes the reader to the next list", () => {
    const decidedAt = new Date(Date.now() + 1000).toISOString();
    const decisions: Record<string, Decision> = {
      "a/one": { repo: "a/one", decision: "keep", decidedAt },
    };
    const onSubTabChange = vi.fn();
    const view = render(<ExploreView {...exploreProps({ decisions })} />);
    view.rerender(
      <ExploreView
        {...exploreProps({ rows: [], decisions, counts: emptyCounts, onSubTabChange })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue with Hidden Gems · 2" }));
    expect(onSubTabChange).toHaveBeenCalledExactlyOnceWith("gems");
  });
});

// ---------------------------------------------------------------------------
// The skip reason of the triage drawer
// ---------------------------------------------------------------------------

describe("Explore keyboard: the skip reason in the drawer", () => {
  const repo = makeRepo("a/one");

  function renderDrawer(onDecide: (decision: string, reason?: string, code?: string) => void) {
    return render(
      <TriageDrawer
        repo={repo}
        brief={null}
        starredBy={[]}
        loading={false}
        llmEnabled={false}
        locale="en"
        onClose={() => {}}
        onRefresh={() => {}}
        onDecide={onDecide as never}
        onUndo={() => {}}
      />,
    );
  }

  it("opens the reasons with Shift+X", () => {
    const onDecide = vi.fn();
    renderDrawer(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "X", shiftKey: true });
    expect(onDecide).not.toHaveBeenCalled();
    expect(screen.getByTestId("drawer-skip-menu")).toBeTruthy();
  });

  it("confirms a reason with a digit", () => {
    const onDecide = vi.fn();
    renderDrawer(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "X", shiftKey: true });
    fireEvent.keyDown(panel, { key: "1" });
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("skip", undefined, "duplicate");
  });

  it("skips at once with X", () => {
    const onDecide = vi.fn();
    renderDrawer(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "x" });
    expect(onDecide).toHaveBeenCalledExactlyOnceWith("skip");
  });

  it("closes the reasons with Escape, without deciding", () => {
    const onDecide = vi.fn();
    renderDrawer(onDecide);
    const panel = screen.getByTestId("triage-drawer");
    fireEvent.keyDown(panel, { key: "X", shiftKey: true });
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByTestId("drawer-skip-menu")).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
  });
});
