// @vitest-environment happy-dom
/**
 * How much work the Library does with 5,000 repositories: rows in the page, rows rendered per
 * action, and comparisons per sort. Everything is counted and nothing is timed, so a slow machine
 * gets the same numbers. The page has a simulated layout: happy-dom has none, and a list without a
 * layout stays complete.
 */
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { Decision, Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureLocaleLoaded } from "../src/i18n";
import {
  chunkRange,
  COMPLETE_ROWS,
  ROW_CHUNK,
  RowHeights,
  segmentRows,
} from "../src/lib/useRowWindow";
import { buildUnifiedStarLibrary, type UnifiedStarLibraryState } from "../src/store/starCollections";
import { LibraryView, type LibraryViewProps } from "../src/views/LibraryView";
import {
  filterLibrary,
  toLibraryEntries,
  type LibraryEntry,
} from "../src/views/library/model";
import { reuseEntries } from "../src/views/library/reuseEntries";
import { sortLibrary } from "../src/views/library/sortStats";

/** The rows that were rendered, in order, by full name. */
const rendered = vi.hoisted(() => [] as string[]);
vi.mock("../src/views/library/LibraryRepoCard", async (load) => {
  const module = await load<typeof import("../src/views/library/LibraryRepoCard")>();
  return {
    ...module,
    LibraryRepoCard: (props: Parameters<typeof module.LibraryRepoCard>[0]) => {
      rendered.push(props.entry.fullName);
      return module.LibraryRepoCard(props);
    },
  };
});

const TOTAL = 5_000;
const PAGE = 40;
/** The visible area, 1,000px of rows on both sides, whole groups of rows, and the current row. */
const MAX_ROWS = 80;
const LIST_TOP = 300;
const name = (i: number) => `acme/r${String(i).padStart(4, "0")}`;
const hasNote = (i: number) => i % 7 === 3;

const REPOS = Array.from(
  { length: TOTAL },
  (_, i): Repo => ({
    fullName: name(i),
    description: i % 50 ? "Fixture" : "Needle fixture",
    language: ["Rust", "Go", "Zig"][i % 3],
    stars: (i * 7919) % 4_001,
    topics: ["cli"],
    createdAt: "2026-01-01T00:00:00Z",
    pushedAt: new Date(Date.UTC(2026, 10, 1) - ((i * 31) % 900) * 86_400_000).toISOString(),
    archived: false,
    htmlUrl: `https://github.com/${name(i)}`,
  }),
);

function libraryState(decision: Decision["decision"] = "keep") {
  return {
    ...createDemoState(),
    repos: Object.fromEntries(REPOS.map((repo) => [repo.fullName, repo])),
    events: [],
    briefs: {},
    summaries: {},
    starCollections: [],
    repoUsageStatus: {} as NonNullable<UnifiedStarLibraryState["repoUsageStatus"]>,
    decisionAnnotations: {},
    decisions: Object.fromEntries(
      REPOS.map((repo, i): [string, Decision] => [
        repo.fullName,
        {
          repo: repo.fullName,
          decision,
          decidedAt: new Date(Date.UTC(2026, 11, 20) - i * 60_000).toISOString(),
          ...(hasNote(i) && { note: "Noted" }),
        },
      ]),
    ),
  };
}

// ---------------------------------------------------------------------------
// A page with a layout
// ---------------------------------------------------------------------------

let rowHeight = 72;
let scrollTop = 0;

const list = () => document.querySelector<HTMLUListElement>("ul:has(> li[aria-posinset])")!;
const rows = () => Array.from(list().querySelectorAll<HTMLElement>(":scope > [aria-posinset]"));
const positions = () => rows().map((row) => Number(row.getAttribute("aria-posinset")) - 1);
const row = (i: number) => list().querySelector<HTMLElement>(`:scope > [aria-posinset="${i + 1}"]`);

/** A note adds a line, and the note editor two fields and its buttons. */
function heightOf(element: Element): number {
  if (element.hasAttribute("data-row-gap")) return Number.parseFloat((element as HTMLElement).style.height);
  if (!element.hasAttribute("aria-posinset")) return 0;
  if (element.querySelector("form")) return rowHeight + 130;
  return rowHeight + (element.querySelector(".library-row-note") ? 21 : 0);
}
const heightUpTo = (end: number) =>
  Array.from({ length: end }, (_, i) => rowHeight + (hasNote(i) ? 21 : 0)).reduce((a, b) => a + b, 0);
const listHeight = () => Array.from(list().children, heightOf).reduce((sum, height) => sum + height, 0);

beforeAll(() => ensureLocaleLoaded("en"));
beforeEach(() => {
  rowHeight = 72;
  scrollTop = 0;
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
  vi.spyOn(Element.prototype, "scrollTo").mockImplementation(() => {});
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.tagName === "LI") return new DOMRect(0, 0, 900, heightOf(this));
    const isEnd = this.querySelector("button")?.textContent?.startsWith("Show ") ?? false;
    const top = LIST_TOP - scrollTop;
    return new DOMRect(0, isEnd ? top + listHeight() : top, 900, 0);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const nextFrame = () =>
  act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
async function scrollTo(y: number) {
  scrollTop = y;
  fireEvent.scroll(document.body);
  await nextFrame();
}
/** Scrolls down a page of rows at a time until `count` rows are loaded; `check` runs at every stop. */
async function scrollThrough(count: number, check: () => void = () => {}) {
  while (scrollTop + window.innerHeight < LIST_TOP + count * rowHeight) {
    await scrollTo(scrollTop + PAGE * rowHeight);
    check();
  }
}
const press = (key: string) => fireEvent.keyDown(document.body, { key });

function libraryProps(state = libraryState()): LibraryViewProps {
  return {
    slice: { ...state, me: "me", getConfig: () => createDemoState().config },
    locale: "en",
    activeSummaries: {},
    activeBriefs: {},
    onUndoDecision: vi.fn(),
    onUpdateNote: vi.fn(),
    onOpenDrawer: vi.fn(),
  };
}

// ---------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------

describe("segmentRows", () => {
  const tenEach = ({ start, end }: { start: number; end: number }) => (end - start) * 10;

  it("puts gaps between ranges and merges the ones that touch or overlap", () => {
    expect(
      segmentRows(
        100,
        [
          { start: 60, end: 80 },
          { start: 10, end: 20 },
          { start: 20, end: 30 },
          { start: 70, end: 75 },
        ],
        tenEach,
      ),
    ).toEqual([
      { kind: "gap", start: 0, end: 10, height: 100 },
      { kind: "rows", start: 10, end: 30 },
      { kind: "gap", start: 30, end: 60, height: 300 },
      { kind: "rows", start: 60, end: 80 },
      { kind: "gap", start: 80, end: 100, height: 200 },
    ]);
  });

  it("covers every row exactly once, whatever the ranges", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const total = (seed * 37) % 120;
      const ranges = Array.from({ length: seed % 5 }, (_, i) => {
        const start = (seed * (i + 3) * 17) % 130;
        return { start, end: start + ((seed * (i + 1)) % 25) };
      });
      const segments = segmentRows(total, ranges, tenEach);
      expect(segments.flatMap(({ start, end }) => (end > start ? [start, end] : []))).toEqual(
        segments.flatMap(({ start, end }) => [start, end]),
      );
      expect(segments[0]?.start ?? 0).toBe(0);
      expect(segments.at(-1)?.end ?? 0).toBe(total);
      segments.slice(1).forEach((segment, i) => {
        expect(segment.start).toBe(segments[i].end);
        expect([segment.kind, segments[i].kind]).not.toEqual(["rows", "rows"]);
      });
    }
  });

  it("widens a range to whole groups of rows", () => {
    expect(chunkRange(-1, 0)).toEqual({ start: 0, end: ROW_CHUNK });
    expect(chunkRange(ROW_CHUNK - 1, ROW_CHUNK)).toEqual({ start: 0, end: 2 * ROW_CHUNK });
  });
});

describe("RowHeights", () => {
  it("knows each row, and takes a new one for a typical one", () => {
    const heights = new RowHeights();
    expect(heights.of("a")).toBe(0);
    heights.record([["a", 72], ["b", 93], ["c", 72]]);
    expect([heights.of("a"), heights.of("b"), heights.of("new")]).toEqual([72, 93, 72]);
  });

  it("carries a change of density over to rows that are not in the page, but not an open editor", () => {
    const heights = new RowHeights();
    heights.record([["a", 72], ["b", 93], ["c", 72], ["d", 72]]);
    heights.record([["b", 77], ["c", 56], ["d", 56]]);
    expect([heights.of("a"), heights.of("b"), heights.of("c")]).toEqual([56, 77, 56]);
    heights.record([["b", 77], ["c", 200], ["d", 56]]);
    expect([heights.of("a"), heights.of("c")]).toEqual([56, 200]);
  });
});

// ---------------------------------------------------------------------------
// Rows in the page
// ---------------------------------------------------------------------------

describe("Library list with 5,000 repositories", () => {
  it("keeps few rows in the page however many are loaded, and the full height of the list", async () => {
    render(<LibraryView {...libraryProps()} />);
    expect(rows()).toHaveLength(PAGE);
    let most = 0;
    await scrollThrough(600, () => {
      most = Math.max(most, rows().length);
      // Everything down to the last row in the page takes the space it had.
      const below = list().lastElementChild!;
      const rest = below.hasAttribute("data-row-gap") ? heightOf(below) : 0;
      expect(listHeight() - rest).toBe(heightUpTo(positions().at(-1)! + 1));
    });
    expect(most).toBeLessThanOrEqual(MAX_ROWS);
    expect(positions().at(-1)).toBeGreaterThanOrEqual(590);

    // Back at the top, the first rows are there again.
    await scrollTo(0);
    expect(row(0)?.dataset.repo).toBe(name(0));
    expect(rows().length).toBeLessThanOrEqual(MAX_ROWS);
  });

  it("keeps few rows in the page when a sync puts thousands above the current one", () => {
    const state = libraryState();
    const oldest = Object.fromEntries(Object.entries(state.decisions).slice(TOTAL - 100));
    const { rerender } = render(<LibraryView {...libraryProps({ ...state, decisions: oldest })} />);
    press("j");
    rendered.length = 0;
    rerender(<LibraryView {...libraryProps(state)} />);
    const at = TOTAL - 99;
    expect(row(at)?.dataset.repo).toBe(name(at));
    expect(row(at)?.dataset.current).toBe("true");
    expect(row(at)?.getAttribute("aria-setsize")).toBe(String(TOTAL));
    expect(rows().length).toBeLessThanOrEqual(COMPLETE_ROWS + 2 * ROW_CHUNK);
    expect(new Set(rendered).size).toBeLessThanOrEqual(COMPLETE_ROWS + 2 * ROW_CHUNK);
  });

  it("covers the visible area and more at every scroll position", async () => {
    render(<LibraryView {...libraryProps()} />);
    await scrollThrough(400);
    const end = scrollTop;
    for (const y of [end, 0, 9_999, 20_000, 5_001, 12]) {
      await scrollTo(y);
      let top = LIST_TOP - scrollTop;
      for (const child of Array.from(list().children)) {
        const bottom = top + heightOf(child);
        if (child.hasAttribute("data-row-gap")) {
          expect(bottom <= -500 || top >= window.innerHeight + 500, `gap at ${y}`).toBe(true);
        }
        top = bottom;
      }
    }
  });

  it("does not take rows out of a list of two pages", async () => {
    render(<LibraryView {...libraryProps()} />);
    await scrollTo(PAGE * 72 - window.innerHeight);
    expect(positions()).toEqual(Array.from({ length: COMPLETE_ROWS }, (_, i) => i));
  });

  it("tells screen readers about rows only, and where each one is", async () => {
    render(<LibraryView {...libraryProps()} />);
    await scrollThrough(400);
    for (const child of Array.from(list().children)) {
      expect(child.tagName).toBe("LI");
      if (child.hasAttribute("data-row-gap")) {
        expect(child.getAttribute("role")).toBe("presentation");
        expect(child.getAttribute("aria-hidden")).toBe("true");
        expect(child.childElementCount).toBe(0);
      }
    }
    for (const i of positions()) expect(row(i)?.dataset.repo).toBe(name(i));
  });

  it("moves with J and K from a current row that was scrolled far away", async () => {
    render(<LibraryView {...libraryProps()} />);
    for (let i = 0; i < 9; i += 1) press("j");
    await scrollThrough(400);
    expect(row(9)?.dataset.current).toBe("true");
    expect(rows().length).toBeLessThanOrEqual(MAX_ROWS);

    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    press("j");
    expect(row(10)?.dataset.current).toBe("true");
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([row(10)]);
    // The next move needs its row as well, also when no scroll event came in between.
    press("j");
    press("j");
    expect(row(12)?.dataset.current).toBe("true");
  });

  it("keeps a note that is being written while the list scrolls", async () => {
    render(<LibraryView {...libraryProps()} />);
    fireEvent.click(row(2)!.querySelector(".library-note-button")!);
    const field = row(2)!.querySelector<HTMLInputElement>("form input")!;
    fireEvent.change(field, { target: { value: "Half a thought" } });
    // Another row is current and has the focus now.
    act(() => row(30)!.querySelector<HTMLElement>(".library-row-name")!.focus());
    await scrollThrough(400);
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe("Half a thought");
    await scrollTo(0);
    expect(row(2)!.contains(field)).toBe(true);
    expect(field.value).toBe("Half a thought");
  });

  it("follows a change of density without losing the height of the rows it left out", async () => {
    render(<LibraryView {...libraryProps()} />);
    await scrollThrough(400);
    const middle = positions()[rows().length >> 1];
    rowHeight = 56;
    // A browser keeps the rows on screen in place, so it scrolls by what the rows above lost.
    await scrollTo(scrollTop - 16 * middle);
    const below = list().lastElementChild!;
    const rest = below.hasAttribute("data-row-gap") ? heightOf(below) : 0;
    expect(listHeight() - rest).toBe(heightUpTo(positions().at(-1)! + 1));
  });

  it("windows the skipped list as well", async () => {
    render(<LibraryView {...libraryProps(libraryState("skip"))} />);
    fireEvent.click(document.querySelectorAll('[role="tab"]')[3]);
    expect(rows()).toHaveLength(80);
    let most = 0;
    await scrollThrough(400, () => (most = Math.max(most, rows().length)));
    expect(most).toBeLessThanOrEqual(MAX_ROWS);
    expect(positions().at(-1)).toBeGreaterThanOrEqual(390);
    expect(rows()[0].getAttribute("aria-setsize")).toBe(String(TOTAL));
  });
});

// ---------------------------------------------------------------------------
// Rows rendered per action
// ---------------------------------------------------------------------------

describe("Rows rendered again", () => {
  const during = async (action: () => unknown) => {
    rendered.length = 0;
    await act(async () => void (await action()));
    return [...new Set(rendered)].sort();
  };

  it("only the row that is selected, and only the two that J moves between", async () => {
    render(<LibraryView {...libraryProps()} />);
    const box = row(5)!.querySelector("input")!;
    // The click also makes it the current row, in place of the first one.
    expect(await during(() => fireEvent.click(box))).toEqual([name(0), name(5)]);
    expect(await during(() => fireEvent.click(box))).toEqual([name(5)]);
    expect(await during(() => press("j"))).toEqual([name(5), name(6)]);
  });

  it("only the new rows when more of them load, however many there were", async () => {
    render(<LibraryView {...libraryProps()} />);
    await scrollThrough(400);
    const before = new Set(positions().map(name));
    const again = (await during(() => scrollTo(scrollTop + 500))).filter((repo) => before.has(repo));
    expect(again).toEqual([]);
  });

  it("no row while a search is typed that changes nothing", async () => {
    render(<LibraryView {...libraryProps()} />);
    const field = document.querySelector('[role="searchbox"]')!;
    expect(await during(() => fireEvent.change(field, { target: { value: "acme" } }))).toEqual([]);
  });

  it("only the edited row, apart from what its health says about it", async () => {
    const state = libraryState();
    const props = libraryProps(state);
    const { rerender } = render(<LibraryView {...props} />);
    const slice = { ...props.slice, repoUsageStatus: { [name(3)]: "using" as const } };
    rendered.length = 0;
    rerender(<LibraryView {...props} slice={slice} />);
    // The first pass shows the edit; the health of the library follows in a second one.
    expect(rendered[0]).toBe(name(3));
    expect(rendered.length).toBeLessThanOrEqual(2 * PAGE);
    await waitFor(() => expect(row(3)!.textContent).toContain("Using"));
  });
});

// ---------------------------------------------------------------------------
// Work per step
// ---------------------------------------------------------------------------

describe("Derived data", () => {
  const entriesOf = (state: UnifiedStarLibraryState & Pick<ReturnType<typeof libraryState>, "repos">) =>
    toLibraryEntries(buildUnifiedStarLibrary({ ...state, config: { me: "me" } }), {
      summaries: {},
      briefs: {},
      repos: state.repos,
    });

  it("parses each date a few times at most when it builds the library", () => {
    const state = { ...libraryState(), config: { me: "me" } };
    const parse = vi.spyOn(Date, "parse");
    expect(buildUnifiedStarLibrary(state).map((item) => item.fullName)).toEqual(
      REPOS.map((repo) => repo.fullName),
    );
    expect(parse.mock.calls.length).toBeLessThanOrEqual(6 * TOTAL);
  });

  it("sorts like a plain comparison, with one key per repository", () => {
    const state = libraryState();
    const decisions = Object.values(state.decisions).reverse();
    const recent = (a: Decision, b: Decision) => b.decidedAt.localeCompare(a.decidedAt);
    const pushed = (d: Decision) => Date.parse(state.repos[d.repo].pushedAt);
    const stars = (d: Decision) => state.repos[d.repo].stars;
    const expected = {
      recent: [...decisions].sort(recent),
      stars: [...decisions].sort((a, b) => stars(b) - stars(a) || recent(a, b)),
      pushed: [...decisions].sort((a, b) => pushed(b) - pushed(a) || recent(a, b)),
      name: [...decisions].sort((a, b) => a.repo.localeCompare(b.repo, "en", { sensitivity: "base" })),
    };
    const compare = vi.spyOn(String.prototype, "localeCompare");
    const parse = vi.spyOn(Date, "parse");
    for (const key of ["recent", "stars", "pushed", "name"] as const) {
      compare.mockClear();
      parse.mockClear();
      expect(sortLibrary(decisions, state.repos, key)).toEqual(expected[key]);
      expect(parse.mock.calls.length, key).toBeLessThanOrEqual(TOTAL);
      if (key === "name") expect(compare).not.toHaveBeenCalled();
    }
  });

  it("sorts names without regard to case and accents, and missing metadata last", () => {
    const decided = (repo: string): Decision => ({ repo, decision: "keep", decidedAt: "2026-01-01T00:00:00Z" });
    const decisions = ["b/x", "A/x", "é/x", "a/y", "E/w"].map(decided);
    expect(sortLibrary(decisions, {}, "name").map(({ repo }) => repo)).toEqual([
      "A/x",
      "a/y",
      "b/x",
      "E/w",
      "é/x",
    ]);
    const repos = { "b/x": { ...REPOS[0], stars: 0 } };
    expect(sortLibrary(decisions, repos, "stars")[0].repo).toBe("b/x");
    expect(sortLibrary(decisions, repos, "pushed")[0].repo).toBe("b/x");
  });

  it("keeps the entry of every repository that did not change", () => {
    const state = libraryState();
    const before = entriesOf(state);
    expect(reuseEntries(before, entriesOf(state))).toBe(before);

    const edited = {
      ...state,
      repoUsageStatus: { [name(7)]: "using" as const },
      starCollections: [
        { id: "c", name: "List", repoFullNames: [name(9)], createdAt: "", updatedAt: "" },
      ],
    };
    const after = reuseEntries(before, entriesOf(edited));
    expect(after.flatMap((entry, i) => (entry === before[i] ? [] : [i]))).toEqual([7, 9]);
    expect(after[7].status).toBe("using");
    expect(after[9].lists).toEqual(["List"]);
    // The new name of a list reaches the entries that show it.
    const renamed = { ...edited, starCollections: [{ ...edited.starCollections[0], name: "Other" }] };
    expect(reuseEntries(after, entriesOf(renamed))[9].lists).toEqual(["Other"]);
  });

  it("follows removed, added and reordered repositories", () => {
    const all = entriesOf(libraryState());
    const next = [all[2], { ...all[0] }, all[4]] as LibraryEntry[];
    const reused = reuseEntries(all.slice(0, 3), next);
    expect(reused.map((entry) => entry.fullName)).toEqual([name(2), name(0), name(4)]);
    expect(reused[1]).toBe(all[0]);
  });

  it("still filters by list, tag and search in one call", () => {
    const state = libraryState();
    const scope = { kind: "smart", id: "all" } as const;
    const found = filterLibrary(entriesOf(state), { scope, query: "needle", tag: null, sort: "name" }, state.repos);
    expect(found.map((entry) => entry.fullName)).toEqual(
      REPOS.filter((_, i) => i % 50 === 0).map((repo) => repo.fullName),
    );
  });
});
