// @vitest-environment happy-dom
/**
 * Library toolbar, filter row, empty states and menus: one place for the filters, one step to take
 * them back, and nothing that moves the list.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState, type Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { createTranslator } from "../src/i18n";
import { LibraryView, type LibraryViewProps } from "../src/views/LibraryView";
import { CLEAR_FILTERS_LABEL } from "../src/views/library/FilterBar";
import type { StarManagerActions } from "../src/views/library/model";

function repo(fullName: string, language: string, stars: number): Repo {
  return {
    fullName,
    description: "",
    language,
    stars,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  };
}

function libraryState(): AsterismState {
  const base = createDemoState();
  const repos = [
    repo("acme/alpha", "Rust", 900),
    repo("acme/beta", "Go", 500),
    repo("acme/gamma", "Go", 100),
    repo("acme/skip-one", "Zig", 10),
    repo("acme/skip-two", "Zig", 20),
  ];
  const decide = (name: string, decision: "keep" | "skip", day: string, tags?: string[]) => ({
    [name]: { repo: name, decision, decidedAt: `2026-12-${day}T00:00:00Z`, tags },
  });
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((item) => [item.fullName, item])),
    events: [],
    decisions: {
      ...decide("acme/alpha", "keep", "20", ["cli"]),
      ...decide("acme/beta", "keep", "19", ["web"]),
      ...decide("acme/gamma", "keep", "18"),
      ...decide("acme/skip-one", "skip", "17", ["later"]),
      ...decide("acme/skip-two", "skip", "16"),
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: undefined,
  };
}

const EMPTY = {};
const noop = () => undefined;
const starManager = {
  autoTagProgress: { active: false, completed: 0, total: 0 },
  scanningReleases: false,
  previewExternalStars: vi.fn(),
  importExternalStars: vi.fn(),
  setRepoUsageStatus: vi.fn(),
} as unknown as StarManagerActions;

function open(state = libraryState(), props: Partial<LibraryViewProps> = {}) {
  return render(
    <LibraryView
      slice={{ ...state, me: "me", getConfig: () => state.config }}
      locale="en"
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={starManager}
      density="comfortable"
      onDensityChange={noop}
      {...props}
    />,
  );
}

const rows = () =>
  Array.from(document.querySelectorAll("li[data-repo]"), (row) => row.getAttribute("data-repo"));
const field = () => screen.getByRole<HTMLInputElement>("searchbox");
const search = (value: string) => fireEvent.change(field(), { target: { value } });
const filters = () => within(screen.getByTestId("library-filters"));
const openTab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Library filters", () => {
  it("keeps active filters and tags on one row that is there before anything is filtered", async () => {
    open();
    const row = screen.getByTestId("library-filters");
    expect(screen.queryByTestId("library-clear-filters")).toBeNull();
    filters().getByRole("group", { name: createTranslator("en")("library.tags.filterAria") });

    search("lang:go stars:>200");
    await waitFor(() => expect(rows()).toEqual(["acme/beta"]));
    // The same element, so nothing was put between the toolbar and the list.
    expect(screen.getByTestId("library-filters")).toBe(row);
    const active = filters().getByRole("group", { name: "Active filters" });
    expect(within(active).getAllByRole("button")).toHaveLength(2);
    // What is active comes first.
    expect(row.querySelector("[role=group]")).toBe(active);
  });

  it("takes back search and tag in one step and keeps the focus in the list", async () => {
    open();
    search("lang:go");
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(filters().getByRole("button", { name: /^#web/ }));
    expect(rows()).toEqual(["acme/beta"]);

    const clear = screen.getByTestId("library-clear-filters");
    expect(clear.getAttribute("aria-label")).toBe("Clear filters");
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(field().value).toBe("");
    expect(filters().getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("library-clear-filters")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("region", { name: "All repositories" }));
  });

  it("offers the way out where a search finds nothing", async () => {
    open();
    search("nothing-like-this");
    await waitFor(() => expect(rows()).toEqual([]));
    screen.getByText("No repositories match this search");
    fireEvent.click(screen.getByTestId("library-empty-clear"));
    await waitFor(() => expect(rows()).toHaveLength(3));
  });

  it("offers the import in an empty library, but not in a read-only one", () => {
    const empty = { ...libraryState(), decisions: {}, repos: {} };
    open(empty);
    // Nothing to filter yet.
    expect(screen.queryByTestId("library-filters")).toBeNull();
    fireEvent.click(screen.getByTestId("library-empty-import"));
    screen.getByTestId("library-import-dialog");
    cleanup();

    open(empty, { starManager: undefined });
    expect(screen.queryByTestId("library-empty-import")).toBeNull();
  });

  it("marks a sort order other than the usual one", () => {
    open();
    const select = screen.getByTestId<HTMLSelectElement>("library-sort");
    const marked = () => select.closest(".library-sort")?.getAttribute("data-active");
    expect(marked()).toBe("false");
    fireEvent.change(select, { target: { value: "stars" } });
    expect(marked()).toBe("true");
    expect(select.title).toContain(select.selectedOptions[0].textContent ?? "?");
    expect(rows()).toEqual(["acme/alpha", "acme/beta", "acme/gamma"]);
  });

  it("starts a new result at its first row only while the toolbar is pinned", async () => {
    open();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(noop);
    const section = screen.getByRole("region", { name: "All repositories" });
    let sectionTop = 200;
    vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, sectionTop));
    vi.spyOn(screen.getByTestId("library-bar"), "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, Math.max(sectionTop, 96)),
    );

    search("lang:go");
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(scrolled).not.toHaveBeenCalled();

    sectionTop = -900;
    search("");
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(scrolled.mock.instances).toEqual([section]);
    expect(scrolled).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
  });

  it("lifts the toast above the selection bar while there is one", () => {
    open();
    const offset = () => document.documentElement.style.getPropertyValue("--batch-bar-offset");
    expect(offset()).toBe("");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/alpha" }));
    expect(offset()).toMatch(/^\d+px$/);
    const bar = within(screen.getByRole("toolbar"));
    // Icons on phones, so the names must not depend on the visible text.
    for (const name of ["Add to list", "Clear selection"]) bar.getByRole("button", { name });
    fireEvent.click(bar.getByRole("button", { name: "Clear selection" }));
    expect(offset()).toBe("");
  });
});

describe("Skipped tab", () => {
  it("always counts, and clears a tag or every filter from the same place", async () => {
    open();
    openTab(/^Skipped/);
    screen.getByText("Showing 2 of 2 skipped repositories");
    expect(screen.queryByTestId("library-clear-filters")).toBeNull();

    fireEvent.click(filters().getByRole("button", { name: /^#later/ }));
    screen.getByText("Showing 1 of 2 skipped repositories");
    fireEvent.click(screen.getByRole("button", { name: "Clear tag filter" }));
    screen.getByText("Showing 2 of 2 skipped repositories");

    search("skip-two");
    await waitFor(() => screen.getByText("Showing 1 of 2 skipped repositories"));
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => screen.getByText("Showing 2 of 2 skipped repositories"));
    expect(field().value).toBe("");
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
  });
});

describe("Export menu", () => {
  it("separates what is done at once from what opens a dialog", () => {
    open(libraryState(), { onOpenPack: noop });
    fireEvent.click(screen.getByTestId("library-export"));
    const names = (group: string) =>
      within(screen.getByRole("group", { name: group }))
        .getAllByRole("button")
        .map((item) => [item.textContent, item.getAttribute("aria-haspopup")]);
    const direct = names("Download or copy");
    const studios = names("Set up, then export");
    expect(direct).toHaveLength(6);
    expect(direct.every(([, popup]) => popup === null)).toBe(true);
    expect(studios).toHaveLength(8);
    expect(studios.every(([, popup]) => popup === "dialog")).toBe(true);
  });
});

describe("Library polish in every locale", () => {
  it.each(SUPPORTED_LOCALES)("%s names the new controls", async (locale) => {
    const tr = createTranslator(locale);
    open(libraryState(), { locale });
    search("nothing-like-this");
    await waitFor(() => screen.getByTestId("library-empty-clear"));
    for (const id of ["library-clear-filters", "library-empty-clear"]) {
      expect(screen.getByTestId(id).textContent).toBe(CLEAR_FILTERS_LABEL[locale]);
    }
    // Not the button that empties only the search field.
    expect(CLEAR_FILTERS_LABEL[locale]).not.toBe(tr("library.search.clear"));

    fireEvent.click(screen.getByTestId("library-export"));
    const groups = document.querySelectorAll(".library-menu-group");
    expect(groups).toHaveLength(2);
    for (const group of groups) {
      expect(group.getAttribute("aria-label")).toBe(group.querySelector("p")?.textContent);
    }
  });

  it("has its own words in every locale", () => {
    expect(new Set(Object.values(CLEAR_FILTERS_LABEL)).size).toBe(SUPPORTED_LOCALES.length);
  });
});

describe("library.css", () => {
  const css = readFileSync("src/views/library/library.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("takes every colour from a token", () => {
    expect(css.match(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab|lab|lch)a?\(/gi)).toBeNull();
  });

  it("stops its own movement under reduced motion", () => {
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toContain(".library-popover");
    expect(reduced).toContain("animation: none");
    expect(reduced).toContain("transition: none !important");
  });
});
