// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Decision, Repo } from "@asterism/core";
import * as motion from "../src/lib/motion";
import { ExploreView } from "../src/views/ExploreView";
import type { ExploreViewProps, UnifiedRow } from "../src/views/explore/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const repo: Repo = {
  fullName: "acme/tool",
  description: "A tool",
  language: "Go",
  stars: 100,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-01-01T00:00:00Z",
  archived: false,
  htmlUrl: "https://github.com/acme/tool",
  license: "MIT",
};

const kept: Record<string, Decision> = {
  "acme/tool": { repo: "acme/tool", decision: "keep", decidedAt: "2026-12-01T00:00:00Z" },
};

function exploreProps({
  mode = "live",
  decisions = {},
  logins = ["Ada", "bob", "cy", "dee", "eve"],
  ...patch
}: Partial<ExploreViewProps> & {
  mode?: "live" | "demo";
  decisions?: Record<string, Decision>;
  logins?: string[];
} = {}): ExploreViewProps {
  const row: UnifiedRow = {
    repoFullName: repo.fullName,
    repo,
    summary: null,
    hasBrief: false,
    kind: "consensus",
    starredBy: logins.map((login) => ({ login, starredAt: "2026-01-01T00:00:00Z" })),
    emphasis: "normal",
  };
  return {
    state: {
      config: {
        mode,
        tastemakers: [
          { login: "ada", note: "", weight: 1, avatarUrl: "https://avatars.example/ada.png" },
        ],
      },
      decisions,
      events: [],
    } as unknown as ExploreViewProps["state"],
    locale: "en",
    llmEnabled: false,
    summarizing: { active: false, done: 0, total: 0 },
    refreshingTrending: false,
    onDecide: () => {},
    onUndoLast: () => false,
    onOpenDrawer: () => {},
    onSummarizeVisible: () => {},
    onRefreshTrending: () => {},
    onGoSettings: () => {},
    onSync: () => {},
    drawerOpen: false,
    workspace: {
      activeRows: [row],
      counts: { consensus: 1, gems: 2, forYou: 3, trending: 4, trendingTailored: 0 },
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
    ...patch,
  };
}

describe("Explore page frame", () => {
  it("starts with the page header and keeps both banners below it", () => {
    const { container } = render(
      <ExploreView {...exploreProps({ mode: "demo", syncError: "boom" })} />,
    );
    const header = container.querySelector("header")!;
    expect(header.parentElement!.firstElementChild).toBe(header);
    expect(within(header).queryByRole("alert")).toBeNull();

    const follows = (node: Element) =>
      Boolean(header.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByRole("alert"))).toBe(true);
    expect(follows(screen.getByRole("button", { name: "Dismiss notice" }))).toBe(true);
  });

  it("connects the selected tab with the list below it", () => {
    render(<ExploreView {...exploreProps()} />);
    const selected = screen.getByRole("tab", { selected: true });
    const panel = screen.getByRole("tabpanel");
    expect(panel.id).toBe(selected.getAttribute("aria-controls"));
    expect(panel.getAttribute("aria-labelledby")).toBe(selected.id);
    expect(within(panel).getByTestId("repo-row")).toBeTruthy();
  });

  it("reserves the active width of every tab label", () => {
    render(<ExploreView {...exploreProps()} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(4);
    for (const tab of tabs) {
      const label = tab.querySelector<HTMLElement>(":scope > .no-shift-label")!;
      expect(label.dataset.label).toBe(label.textContent);
    }
  });
});

describe("Explore rows", () => {
  it("stacks three pictures plus the rest, and names everybody once", () => {
    render(<ExploreView {...exploreProps()} />);
    const stack = screen.getByRole("img", { name: "@Ada, @bob, @cy, @dee, @eve" });
    const pictures = [...stack.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(pictures).toEqual([
      "https://avatars.example/ada.png",
      "https://github.com/bob.png?size=64",
      "https://github.com/cy.png?size=64",
    ]);
    expect(stack.textContent).toContain("+2");
    expect(stack.getAttribute("title")).toBe("@Ada, @bob, @cy, @dee, @eve");
    expect(screen.getByTestId("repo-row").textContent).not.toContain("@");
  });

  it("leaves the license to the drawer", () => {
    render(<ExploreView {...exploreProps()} />);
    expect(screen.queryByTestId("license-badge")).toBeNull();
  });

  it("shows the star sync state of kept repos only, with a retry on failure", () => {
    const onRetryStarSync = vi.fn();
    const failed = { starSyncStatus: { "acme/tool": "rate_limit" as const }, onRetryStarSync };
    const { rerender } = render(<ExploreView {...exploreProps(failed)} />);
    expect(screen.queryByTestId("star-sync")).toBeNull();

    rerender(<ExploreView {...exploreProps({ ...failed, decisions: kept })} />);
    fireEvent.click(screen.getByTestId("star-sync"));
    expect(onRetryStarSync).toHaveBeenCalledExactlyOnceWith("acme/tool");

    rerender(
      <ExploreView
        {...exploreProps({ decisions: kept, starSyncStatus: { "acme/tool": "rate_limit" } })}
      />,
    );
    expect(screen.getByTestId("star-sync").tagName).toBe("SPAN");
  });
});

describe("Explore signal scope", () => {
  const names = ["a/one", "a/two", "a/three", "a/four", "a/five"];
  const rowsFor = (list: string[], patch: (index: number) => Partial<UnifiedRow> = () => ({})) =>
    list.map((fullName): UnifiedRow => ({
      repoFullName: fullName,
      repo: { ...repo, fullName },
      summary: null,
      hasBrief: false,
      kind: "consensus",
      starredBy: [{ login: "ada", starredAt: "2026-12-01T00:00:00Z" }],
      emphasis: "normal",
      ...patch(names.indexOf(fullName)),
    }));
  const withRows = (rows: UnifiedRow[], patch: Parameters<typeof exploreProps>[0] = {}) => {
    const props = exploreProps(patch);
    return { ...props, workspace: { ...props.workspace, activeRows: rows } };
  };
  const leads = () =>
    screen
      .getAllByTestId("repo-row")
      .filter((row) => row.dataset.lead === "true")
      .map((row) => row.dataset.repo);

  it("keeps the same three headlines while deciding, and picks new ones for a new filter", () => {
    const { rerender } = render(<ExploreView {...withRows(rowsFor(names))} />);
    expect(leads()).toEqual(names.slice(0, 3));
    expect(screen.getByTestId("lead-divider").textContent).toBe("2 more");

    rerender(<ExploreView {...withRows(rowsFor(names.slice(1)))} />);
    expect(leads()).toEqual(["a/two", "a/three"]);
    expect(screen.getByTestId("lead-divider").textContent).toBe("2 more");

    // Undo brings the headline back as a headline.
    rerender(<ExploreView {...withRows(rowsFor(names))} />);
    expect(leads()).toEqual(names.slice(0, 3));

    const settings = { ...exploreProps().settings, sinceDays: 30 };
    rerender(<ExploreView {...withRows(rowsFor(names.slice(1)), { settings })} />);
    expect(leads()).toEqual(names.slice(1, 4));
  });

  it("waits for the first rows, and sets no headlines on the ranking tabs", () => {
    const { rerender } = render(<ExploreView {...withRows([])} />);
    rerender(<ExploreView {...withRows(rowsFor(names))} />);
    expect(leads()).toEqual(names.slice(0, 3));
    rerender(<ExploreView {...withRows(rowsFor(names), { subTab: "gems" })} />);
    expect(leads()).toEqual([]);
    expect(screen.queryByTestId("lead-divider")).toBeNull();
  });

  it("turns NEW badges into dots above 40% new rows, and holds that while deciding", () => {
    const withNew = (keys: string[], list = names) => {
      const props = withRows(rowsFor(list));
      return { ...props, state: { ...props.state, newRepoKeys: keys } as typeof props.state };
    };
    const { rerender, unmount } = render(<ExploreView {...withNew(names.slice(0, 2))} />);
    expect(screen.getAllByTestId("new-badge").map((el) => el.textContent)).toEqual(["NEW", "NEW"]);
    rerender(<ExploreView {...withNew(names.slice(0, 2), names.slice(0, 4))} />);
    expect(screen.getAllByTestId("new-badge")[0].textContent).toBe("NEW");
    unmount();

    render(<ExploreView {...withNew(names.slice(0, 3))} />);
    const dots = screen.getAllByTestId("new-badge");
    expect(dots.map((el) => el.textContent)).toEqual(["", "", ""]);
    expect(dots[0].getAttribute("aria-label")).toBe("New since the last sync");
  });

  it("gives amber to the three fastest trending repos only", () => {
    const rows = rowsFor(names, (index) => ({ kind: "trending", starsPerDay: 500 / (index + 1) }));
    render(<ExploreView {...withRows(rows, { subTab: "trending" })} />);
    const growth = screen.getAllByTestId("row-growth");
    expect(growth.map((el) => el.dataset.hot)).toEqual(["true", "true", "true", "false", "false"]);
    expect(growth[0].textContent).toBe("+500/d");
    const bars = growth.map((el) => parseInt((el.lastElementChild as HTMLElement).style.width, 10));
    expect(bars[0]).toBe(100);
    expect(bars).toEqual([...bars].sort((a, b) => b - a));
  });

  it("hides a zero count on the only-new filter", () => {
    render(<ExploreView {...exploreProps()} />);
    expect(screen.getByTestId("only-new-toggle").textContent).toBe("New only");
  });

  it("animates decisions made with the pointer, never those made with a key", () => {
    const ghost = vi.spyOn(motion, "ghostExit").mockImplementation(() => {});
    const flip = vi.spyOn(motion, "playFlip").mockImplementation(() => {});
    const onDecide = vi.fn();
    const view = render(<ExploreView {...withRows(rowsFor(names), { onDecide })} />);
    const button = (name: string) => screen.getByRole("button", { name });

    fireEvent.keyDown(window, { key: "s" });
    fireEvent.click(button("Save: a/one"), { detail: 0 });
    expect(onDecide).toHaveBeenCalledTimes(2);
    expect(ghost).not.toHaveBeenCalled();

    fireEvent.click(button("Save: a/one"), { detail: 1 });
    expect(ghost).toHaveBeenLastCalledWith(
      expect.objectContaining({ tagName: "LI" }),
      expect.arrayContaining([{ opacity: 0, transform: "translateX(24px)" }]),
      { duration: 180 },
    );
    view.rerender(<ExploreView {...withRows(rowsFor(names.slice(1)), { onDecide })} />);
    expect(flip).toHaveBeenCalledTimes(1);

    fireEvent.click(button("Skip: a/two"), { detail: 1 });
    expect(ghost).toHaveBeenLastCalledWith(expect.anything(), [{ opacity: 1 }, { opacity: 0 }], {
      duration: 120,
    });
    view.rerender(<ExploreView {...withRows(rowsFor(names.slice(2)), { onDecide })} />);
    fireEvent.keyDown(window, { key: "x" });
    view.rerender(<ExploreView {...withRows(rowsFor(names.slice(3)), { onDecide })} />);
    expect(flip).toHaveBeenCalledTimes(2);
  });

  it("closes a finished list with this session's tally, but not a list that never had rows", () => {
    const decidedAt = new Date(Date.now() + 1000).toISOString();
    const decisions: Record<string, Decision> = {
      "a/one": { repo: "a/one", decision: "keep", decidedAt },
      "a/two": { repo: "a/two", decision: "skip", decidedAt },
      "old/one": { repo: "old/one", decision: "skip", decidedAt: "2026-01-01T00:00:00Z" },
    };
    const done = () => document.querySelector('[data-star-chart="triage-complete"]');
    const view = render(<ExploreView {...withRows([], { decisions })} />);
    expect(done()).toBeNull();
    view.rerender(<ExploreView {...withRows(rowsFor(names.slice(0, 2)))} />);
    // The fixture still counts signals in the other tabs.
    view.rerender(<ExploreView {...withRows([], { decisions })} />);
    expect(done()).toBeNull();
    expect(screen.getByText("Consensus is done")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue with Hidden Gems · 2" })).toBeTruthy();
    const finished = withRows([], { decisions });
    finished.workspace.counts = { consensus: 0, gems: 0, forYou: 0, trending: 0, trendingTailored: 0 };
    view.rerender(<ExploreView {...finished} />);
    expect(done()).not.toBeNull();
    expect(screen.getByText("You're all caught up")).toBeTruthy();
    expect(screen.getByText("Saved").nextElementSibling!.textContent).toBe("1");
    expect(screen.getByText("Skipped").nextElementSibling!.textContent).toBe("1");
  });
});
