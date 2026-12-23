// @vitest-environment happy-dom
/**
 * Explore and Library with 5,000 repositories: only the first pages are in the DOM, while keys,
 * search and "select all" still work on the whole list.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { Decision, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureLocaleLoaded } from "../src/i18n";
import { useProgressiveWindow, WINDOW_PAGE_SIZE } from "../src/lib/useProgressiveWindow";
import { ExploreView } from "../src/views/ExploreView";
import type { DrawerNavigator, ExploreViewProps, UnifiedRow } from "../src/views/explore/types";
import { LibraryView, type LibraryViewProps } from "../src/views/LibraryView";

const TOTAL = 5_000;
const LIBRARY_PAGE = 40;
const name = (i: number) => `acme/r${String(i).padStart(4, "0")}`;

/** Where every element ends up on screen; far below the visible area unless a test says so. */
let top = 10_000;

beforeAll(() => ensureLocaleLoaded("en"));
beforeEach(() => {
  top = 10_000;
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(Element.prototype, "scrollTo").mockImplementation(() => {});
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const nextFrame = () =>
  act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
/** One scroll, with the end of the list at `y`. */
async function scrollTo(y: number) {
  top = y;
  fireEvent.scroll(document.body);
  await nextFrame();
}
const press = (key: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key, ...init });
// Role queries compute the accessibility tree of every row, which takes seconds here.
const searchBox = () => document.querySelector<HTMLInputElement>('input[type="search"], [role="searchbox"]')!;
const search = (value: string) => fireEvent.change(searchBox(), { target: { value } });
const mountedRepos = () =>
  Array.from(document.querySelectorAll<HTMLElement>("li[data-repo]"), (li) => li.dataset.repo);

const REPOS = Array.from(
  { length: TOTAL },
  (_, i): Repo => ({
    fullName: name(i),
    description: i % 50 ? "Fixture" : "Needle fixture",
    language: "Rust",
    stars: 100,
    topics: [],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: "2026-12-01T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${name(i)}`,
  }),
);
const NEEDLES = TOTAL / 50;

describe("useProgressiveWindow", () => {
  const setup = (initial: { total: number; resetKey: string }) =>
    renderHook((props) => useProgressiveWindow<HTMLDivElement>({ ...props, pageSize: 10 }), {
      initialProps: initial,
    });

  it("mounts short lists completely", () => {
    expect(setup({ total: 7, resetKey: "a" }).result.current.mounted).toBe(7);
    expect(setup({ total: 0, resetKey: "a" }).result.current.mounted).toBe(0);
  });

  it("grows by pages, never shrinks for a lower index, and never exceeds the list", () => {
    const { result } = setup({ total: 45, resetKey: "a" });
    expect(result.current.mounted).toBe(10);
    act(() => result.current.showMore());
    expect(result.current.mounted).toBe(20);
    act(() => result.current.ensureIndex(30));
    expect(result.current.mounted).toBe(40);
    act(() => result.current.ensureIndex(3));
    expect(result.current.mounted).toBe(40);
    act(() => result.current.showMore());
    expect(result.current.mounted).toBe(45);
  });

  it("starts another list at its first page, in the very same render", () => {
    const { result, rerender } = setup({ total: 45, resetKey: "a" });
    act(() => result.current.ensureIndex(44));
    rerender({ total: 45, resetKey: "b" });
    expect(result.current.mounted).toBe(10);
    act(() => result.current.showMore());
    expect(result.current.mounted).toBe(20);
    rerender({ total: 45, resetKey: "a" });
    expect(result.current.mounted).toBe(10);
  });

  it("only looks at the end of the list when something scrolls", async () => {
    const { result } = setup({ total: 45, resetKey: "a" });
    result.current.endRef.current = document.createElement("div");
    top = 0;
    await nextFrame();
    expect(result.current.mounted).toBe(10);
    await scrollTo(10_000);
    expect(result.current.mounted).toBe(10);
    await scrollTo(window.innerHeight + 100);
    expect(result.current.mounted).toBe(20);
  });
});

describe("Explore with 5,000 rows", () => {
  const ROWS = REPOS.map(
    (repo): UnifiedRow => ({
      repoFullName: repo.fullName,
      repo,
      summary: null,
      hasBrief: false,
      kind: "gems",
      starredBy: [{ login: "ada", starredAt: "2026-01-01T00:00:00Z" }],
      emphasis: "normal",
    }),
  );
  const noop = () => {};
  const props = (patch: Partial<ExploreViewProps> = {}): ExploreViewProps => ({
    state: {
      config: { mode: "live", tastemakers: [] },
      decisions: {},
      events: [],
    } as unknown as ExploreViewProps["state"],
    locale: "en",
    llmEnabled: false,
    summarizing: { active: false, done: 0, total: 0 },
    refreshingTrending: false,
    onDecide: noop,
    onUndoLast: () => false,
    onOpenDrawer: noop,
    onSummarizeVisible: noop,
    onRefreshTrending: noop,
    onGoSettings: noop,
    onSync: noop,
    drawerOpen: false,
    workspace: {
      activeRows: ROWS,
      counts: { consensus: 0, gems: TOTAL, forYou: 0, trending: 0, trendingTailored: 0 },
      myRepos: new Set(),
      keptRepos: new Set(),
      affinities: [],
    },
    settings: { sinceDays: null, windowDays: 14, minTastemakers: 2, maxGemStars: 1000 },
    subTab: "gems",
    trendingScope: "global",
    onSubTabChange: noop,
    onTrendingScopeChange: noop,
    onSettingsChange: noop,
    ...patch,
  });

  it("mounts one page, and the next one when scrolling gets close to the end", async () => {
    render(<ExploreView {...props()} />);
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
    screen.getByText(`Showing 80 of ${TOTAL}`);
    await scrollTo(10_000);
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
    await scrollTo(500);
    expect(mountedRepos()).toHaveLength(2 * WINDOW_PAGE_SIZE);
    fireEvent.click(screen.getByText("Show more (+80)"));
    expect(mountedRepos()).toHaveLength(3 * WINDOW_PAGE_SIZE);
  });

  it("has no pager for a list of one page", () => {
    const workspace = { ...props().workspace, activeRows: ROWS.slice(0, WINDOW_PAGE_SIZE) };
    render(<ExploreView {...props({ workspace })} />);
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
    expect(screen.queryByText(/^Show more/)).toBeNull();
  });

  it("mounts the row that the drawer or J moves to, and scrolls to it", () => {
    let navigator: DrawerNavigator | null = null;
    const registerDrawerNavigator = (next: DrawerNavigator | null) => {
      navigator = next ?? navigator;
    };
    const onOpenDrawer = vi.fn();
    render(<ExploreView {...props({ onOpenDrawer, registerDrawerNavigator })} />);
    for (let i = 1; i < WINDOW_PAGE_SIZE; i += 1) press("j", { repeat: i > 1 });
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);

    act(() => navigator!.navigate(1));
    expect(onOpenDrawer.mock.lastCall?.[0]).toBe(name(WINDOW_PAGE_SIZE));
    expect(mountedRepos()).toHaveLength(2 * WINDOW_PAGE_SIZE);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1) as HTMLElement;
    expect(scrolled.dataset.repo).toBe(name(WINDOW_PAGE_SIZE));

    press("k");
    press("j");
    press("j");
    press("Enter");
    expect(onOpenDrawer.mock.lastCall?.[0]).toBe(name(WINDOW_PAGE_SIZE + 1));
  });

  it("goes back to one page when the search or the tab changes", async () => {
    const { rerender } = render(<ExploreView {...props()} />);
    await scrollTo(500);
    search("needle");
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
    expect(mountedRepos()[1]).toBe(name(50));
    search("");
    await scrollTo(500);
    expect(mountedRepos()).toHaveLength(2 * WINDOW_PAGE_SIZE);
    rerender(<ExploreView {...props({ subTab: "trending" })} />);
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
  });

  it("selects and decides every match, not only the mounted ones", () => {
    const onDecide = vi.fn();
    render(<ExploreView {...props({ onDecide })} />);
    search("needle");
    press("v");
    fireEvent.click(screen.getByLabelText("Select all visible"));
    expect(mountedRepos()).toHaveLength(WINDOW_PAGE_SIZE);
    within(screen.getByTestId("batch-action-bar")).getByText(new RegExp(`\\b${NEEDLES}\\b`));
    fireEvent.click(screen.getByText("Save selected"));
    expect(onDecide.mock.calls).toEqual(
      REPOS.filter((_, i) => i % 50 === 0).map((repo) => [repo.fullName, "keep"]),
    );
  });
});

describe("Library with 5,000 repositories", () => {
  function libraryProps(
    decision: Decision["decision"],
    count = TOTAL,
    from = 0,
  ): LibraryViewProps {
    const base = createDemoState();
    const repos = REPOS.slice(from, count);
    const state = {
      ...base,
      repos: Object.fromEntries(repos.map((repo) => [repo.fullName, repo])),
      events: [],
      briefs: {},
      summaries: {},
      starCollections: [],
      repoUsageStatus: {},
      decisionAnnotations: {},
      decisions: Object.fromEntries(
        repos.map((repo, i): [string, Decision] => [
          repo.fullName,
          {
            repo: repo.fullName,
            decision,
            decidedAt: new Date(Date.UTC(2026, 11, 20) - i * 60_000).toISOString(),
          },
        ]),
      ),
    };
    return {
      slice: { ...state, me: "me", getConfig: () => base.config },
      locale: "en",
      activeSummaries: {},
      activeBriefs: {},
      onUndoDecision: vi.fn(),
      onUpdateNote: vi.fn(),
      onOpenDrawer: vi.fn(),
    };
  }
  const skippedLinks = () => document.querySelectorAll('li a[href^="https://github.com/"]');

  it("mounts the next page when scrolling gets close to the end", async () => {
    render(<LibraryView {...libraryProps("keep")} />);
    expect(mountedRepos()).toHaveLength(LIBRARY_PAGE);
    await scrollTo(10_000);
    expect(mountedRepos()).toHaveLength(LIBRARY_PAGE);
    await scrollTo(500);
    await scrollTo(500);
    expect(mountedRepos()).toHaveLength(3 * LIBRARY_PAGE);
    search("needle");
    await waitFor(() => expect(mountedRepos()[1]).toBe(name(50)));
    expect(mountedRepos()).toHaveLength(LIBRARY_PAGE);
  });

  it("loads by itself, without pressing the button, and the button still works", async () => {
    render(<LibraryView {...libraryProps("keep", 100)} />);
    const click = vi.spyOn(HTMLElement.prototype, "click");
    // The label plays no part in it.
    const button = screen.getByText("Show 40 more");
    button.textContent = "Renamed";
    await scrollTo(500);
    expect(mountedRepos()).toHaveLength(2 * LIBRARY_PAGE);
    expect(click).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(mountedRepos()).toHaveLength(100);
    expect(button.isConnected).toBe(false);
  });

  it("only appends: the rows already mounted stay the same elements", async () => {
    render(<LibraryView {...libraryProps("keep")} />);
    const before = Array.from(document.querySelectorAll("li[data-repo]"));
    await scrollTo(500);
    const after = Array.from(document.querySelectorAll("li[data-repo]"));
    expect(after).toHaveLength(2 * LIBRARY_PAGE);
    expect(after.slice(0, LIBRARY_PAGE)).toEqual(before);
  });

  it("keeps the current row mounted when newer entries push it down, and loads on from there", async () => {
    const { rerender } = render(<LibraryView {...libraryProps("keep", TOTAL, 100)} />);
    press("j");
    rerender(<LibraryView {...libraryProps("keep")} />);
    expect(mountedRepos()).toHaveLength(3 * LIBRARY_PAGE);
    expect(document.querySelector<HTMLElement>('[data-current="true"]')?.dataset.repo).toBe(
      name(101),
    );
    await scrollTo(500);
    expect(mountedRepos()).toHaveLength(4 * LIBRARY_PAGE);
  });

  it("mounts the row that J moves to", () => {
    render(<LibraryView {...libraryProps("keep")} />);
    for (let i = 0; i < LIBRARY_PAGE; i += 1) press("j", { repeat: i > 0 });
    expect(mountedRepos()).toHaveLength(2 * LIBRARY_PAGE);
    expect(document.querySelector<HTMLElement>('[data-current="true"]')?.dataset.repo).toBe(
      name(LIBRARY_PAGE),
    );
  });

  it("selects every match, not only the mounted ones", async () => {
    render(<LibraryView {...libraryProps("keep")} />);
    fireEvent.click(screen.getByLabelText("Select all results"));
    screen.getByLabelText(/^5,?000 selected$/);
    expect(mountedRepos()).toHaveLength(LIBRARY_PAGE);
    search("needle");
    await waitFor(() => screen.getByLabelText(`${NEEDLES} selected`));
  });

  it("never presses a button of the selection toolbar while scrolling a complete list", async () => {
    render(<LibraryView {...libraryProps("keep", LIBRARY_PAGE)} />);
    fireEvent.click(screen.getByLabelText("Select all results"));
    const click = vi.spyOn(HTMLElement.prototype, "click");
    await scrollTo(0);
    expect(click).not.toHaveBeenCalled();
    screen.getByLabelText(`${LIBRARY_PAGE} selected`);
  });

  it("keeps the rows as they are while a search is being typed", async () => {
    render(<LibraryView {...libraryProps("keep")} />);
    const before = Array.from(document.querySelectorAll("li[data-repo]"));
    search("fixture");
    expect(searchBox().value).toBe("fixture");
    await nextFrame();
    expect(Array.from(document.querySelectorAll("li[data-repo]"))).toEqual(before);
  });

  it("windows the skipped list and still counts every match", async () => {
    render(<LibraryView {...libraryProps("skip")} />);
    fireEvent.click(screen.getByRole("tab", { name: /^Skipped/ }));
    expect(skippedLinks()).toHaveLength(WINDOW_PAGE_SIZE);
    await scrollTo(500);
    expect(skippedLinks()).toHaveLength(2 * WINDOW_PAGE_SIZE);
    search("needle");
    await waitFor(() =>
      screen.getByText(`Showing ${NEEDLES} of ${TOTAL} skipped repositories`),
    );
    expect(skippedLinks()).toHaveLength(WINDOW_PAGE_SIZE);
    fireEvent.click(screen.getByText("Show 20 more"));
    expect(skippedLinks()).toHaveLength(NEEDLES);
    expect(screen.queryByText(/^Show \d+ more$/)).toBeNull();
  });
});
