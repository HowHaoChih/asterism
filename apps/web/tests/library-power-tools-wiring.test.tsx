// @vitest-environment happy-dom
/**
 * Bookmark import, the health check and query completion inside the Library. The view runs
 * against the real store hook, parser and search, so nothing between them is mocked.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  searchLibraryItems,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { applyBookmarkImport } from "../src/store/bookmarkImport";
import { buildUnifiedStarLibrary } from "../src/store/starCollections";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView } from "../src/views/LibraryView";
import { bookmarkImportToast } from "../src/views/library/BookmarkImportHost";
import { healthActionQuery, libraryHealthReport } from "../src/views/library/LibraryHealthTab";
import { toLibraryEntries } from "../src/views/library/model";
import { librarySuggestions, searchVocabulary } from "../src/views/library/searchSuggestions";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function repo(name: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName: `acme/${name}`,
    description: "",
    language: "Rust",
    stars: 100,
    topics: [],
    createdAt: "2015-01-01T00:00:00Z",
    pushedAt: daysAgo(3),
    archived: false,
    htmlUrl: `https://github.com/acme/${name}`,
    ...patch,
  };
}

const REPOS = [
  repo("Fresh", { license: "MIT", topics: ["cli"], stars: 9000 }),
  repo("aging", { pushedAt: daysAgo(250) }),
  repo("undated", { pushedAt: "" }),
  repo("stale", { pushedAt: daysAgo(800), language: "Jupyter Notebook" }),
  repo("frozen", { archived: true, language: "C" }),
  repo("cpp", { language: "C++" }),
  repo("more", {}),
  repo("skipped", {}),
];

function libraryState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(REPOS.map((r) => [r.fullName, r])),
    events: REPOS.filter((r) => r.fullName !== "acme/skipped").map((r) => ({
      login: "me",
      repo: r.fullName,
      starredAt: "2026-11-01T00:00:00Z",
      starsWhenSeen: null,
    })),
    decisions: {
      "acme/Fresh": {
        repo: "acme/Fresh",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "mine",
        tags: ["daily"],
      },
      "acme/skipped": {
        repo: "acme/skipped",
        decision: "skip",
        decidedAt: "2026-12-20T00:00:00Z",
        tags: ["later"],
      },
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [
      { id: "c1", name: "Box", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/Fresh"] },
    ],
    repoUsageStatus: {},
    releaseRadar: undefined,
    savedViews: undefined,
  } as AsterismState;
}

const entriesOf = (state: AsterismState) =>
  toLibraryEntries(buildUnifiedStarLibrary(state), {
    summaries: {},
    briefs: {},
    repos: state.repos,
  });

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const request = vi.fn(async () => ({ status: 500, headers: {}, text: "" }));
const http: HttpPort = { request };
const llm = { enabled: false } as LlmClient;
const notify = vi.fn<(text: string) => void>();
let current: AsterismState;

function Harness({ locale = "en" }: { locale?: SupportedLocale }) {
  const [state, setState] = useState(libraryState);
  const stateRef = useRef(state);
  stateRef.current = state;
  current = state;
  const generationRef = useRef(0);
  const manager = useStarManager({
    http,
    storage,
    stateRef,
    setState,
    generationRef,
    githubToken: "",
    hasInjectedGithubAuth: false,
    llmClient: llm,
  });
  const slice = useMemo(
    () => ({ ...state, me: state.config.me, getConfig: () => state.config }),
    [state],
  );
  return (
    <LibraryView
      slice={slice}
      locale={locale}
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={manager}
      onNotify={notify}
    />
  );
}

const search = () => screen.getByRole<HTMLInputElement>("searchbox");
const type = (value: string) => {
  search().focus();
  fireEvent.change(search(), { target: { value } });
};
const press = (key: string) => fireEvent.keyDown(search(), { key });
/** The sort menu of the list has options too. */
const options = () =>
  Array.from(
    document.querySelectorAll(".library-search [role=option]"),
    (el) => el.firstElementChild!.textContent,
  );
const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>(".library-row"), (row) => row.dataset.repo);

beforeAll(() =>
  Promise.all([
    import("../src/views/library/CleanupStudioDialog"),
    import("../src/views/library/BookmarkImportHost"),
  ]),
);
beforeEach(() => {
  notify.mockReset();
  request.mockClear();
});
afterEach(cleanup);

describe("browser bookmark import", () => {
  const HTML = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><DT><H3>Dev Tools</H3><DL>
<DT><A HREF="https://github.com/octo/tool">Tool</A>
<DT><A HREF="https://github.com/Octo/Tool/issues">Same tool</A>
<DT><A HREF="https://github.com/ACME/fresh">Owned</A>
<DT><A HREF="https://github.com/acme/skipped">Skipped once</A>
<DT><A HREF="https://example.com/">Elsewhere</A>
</DL></DL>`;

  async function openPreview() {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Import stars" }));
    fireEvent.click(screen.getByTestId("library-import-bookmarks"));
    await screen.findByTestId("bookmark-import-dialog");
    expect(screen.queryByTestId("library-import-dialog")).toBeNull();
    fireEvent.change(screen.getByTestId("bookmark-import-paste"), { target: { value: HTML } });
    fireEvent.click(screen.getByTestId("bookmark-import-parse"));
    await screen.findByTestId("bookmark-import-preview");
  }

  it("saves the ticked repositories once, with their folder as a tag, and says so", async () => {
    await openPreview();
    expect(screen.getAllByTestId("bookmark-import-row")).toHaveLength(3);
    expect(screen.getByTestId("bookmark-import-stat-owned").textContent).toContain("1");
    fireEvent.click(screen.getByTestId("bookmark-import-confirm"));

    await waitFor(() => expect(screen.queryByTestId("bookmark-import-dialog")).toBeNull());
    expect(Object.keys(current.decisions).filter((name) => /^octo\/tool$/i.test(name))).toHaveLength(1);
    expect(current.decisions["octo/tool"]).toMatchObject({ decision: "keep", tags: ["dev-tools"] });
    // Ticked by hand, so the old skip no longer holds; its own tags stay.
    expect(current.decisions["acme/skipped"].decision).toBe("keep");
    expect(current.decisions["acme/skipped"].tags).toEqual(["later", "dev-tools"]);
    // Owned, so not ticked and not touched.
    expect(current.decisions["acme/Fresh"]).toMatchObject({ note: "mine", tags: ["daily"] });
    expect(rows()).toContain("octo/tool");
    expect(notify).toHaveBeenCalledExactlyOnceWith("Bookmarks added to your library: 2");
    expect(request).not.toHaveBeenCalled();
  });

  it("leaves the tags out when asked to", async () => {
    await openPreview();
    fireEvent.click(screen.getByTestId("bookmark-import-apply-tags"));
    fireEvent.click(screen.getByTestId("bookmark-import-confirm"));
    await waitFor(() => expect(current.decisions["octo/tool"]).toBeDefined());
    expect(current.decisions["octo/tool"].tags ?? []).toEqual([]);
  });

  it("adds tags to a repository it already has, whatever the casing, and keeps the rest", () => {
    const state = libraryState();
    const { state: next, stats } = applyBookmarkImport(
      state,
      [{ fullName: "ACME/fresh", tags: ["dev"] }],
      "2026-12-24T00:00:00Z",
    );
    expect(stats).toMatchObject({ addedRepos: 0, updatedRepos: 1 });
    expect(next.decisions["acme/Fresh"]).toMatchObject({ note: "mine", tags: ["daily", "dev"] });
    expect(Object.keys(next.decisions)).toHaveLength(2);
  });

  it("has a message for every outcome in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const texts = [
        { addedRepos: 3, updatedRepos: 0 },
        { addedRepos: 0, updatedRepos: 2 },
        { addedRepos: 3, updatedRepos: 2 },
        { addedRepos: 0, updatedRepos: 0 },
      ].map((stats) => bookmarkImportToast(locale, stats));
      expect(new Set(texts).size).toBe(4);
      expect(texts[2]).toMatch(/3.*2/);
    }
  });
});

describe("health check", () => {
  async function openReport(locale?: SupportedLocale) {
    render(<Harness locale={locale} />);
    fireEvent.click(screen.getByTestId("library-organize"));
    fireEvent.click(screen.getByTestId("library-cleanup"));
    const dialog = await screen.findByTestId("library-cleanup-dialog");
    fireEvent.click(within(dialog).getAllByRole("tab")[1]);
    return within(await screen.findByTestId("library-health-dashboard", {}, { timeout: 10_000 }));
  }

  it("every action counts exactly the repositories its search lists", () => {
    const entries = entriesOf(libraryState());
    const report = libraryHealthReport(entries, "en");
    const count = (id: string) =>
      searchLibraryItems(entries, healthActionQuery(id, report.topLanguages)!).length;
    const { counts, totalRepos, topLanguages } = report;
    expect(totalRepos).toBe(7);
    expect({
      archived: count("review-archived"),
      stale: count("review-stale"),
      aging: count("review-aging"),
      tags: count("add-tags"),
      notes: count("add-notes"),
      lists: count("assign-collections"),
      licenses: count("check-licenses"),
      language: count("diversify-languages"),
    }).toEqual({
      archived: counts.archived,
      stale: counts.stale,
      aging: counts.aging,
      tags: totalRepos - counts.tagged,
      notes: totalRepos - counts.annotated,
      lists: totalRepos - counts.collected,
      licenses: counts.missingLicense,
      language: topLanguages[0].count,
    });
    expect(healthActionQuery("unknown", topLanguages)).toBeNull();
    expect(healthActionQuery("toString", topLanguages)).toBeNull();
  });

  it("opens the list a finding is about", async () => {
    const card = await openReport();
    const run = card.getAllByRole("button").find((el) => /tag/i.test(el.getAttribute("aria-label") ?? ""));
    fireEvent.click(run!);
    expect(screen.queryByTestId("library-cleanup-dialog")).toBeNull();
    expect(search().value).toBe("is:untagged");
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(rows()).not.toContain("acme/Fresh");
  });

  it("goes to the archived suggestions without leaving the dialog", async () => {
    const card = await openReport();
    const run = card
      .getAllByRole("button")
      .find((el) => /archived/i.test(el.getAttribute("aria-label") ?? ""));
    fireEvent.click(run!);
    const category = screen.getByTestId("cleanup-category-archived");
    expect(category.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(category);
    expect(search().value).toBe("");
  });

  it("copies the report in the language of the interface, without repository names", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
    try {
      const card = await openReport("zh-CN");
      fireEvent.click(card.getAllByRole("button")[0]);
      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      expect(writeText.mock.calls[0][0]).toMatch(/[\u4e00-\u9fff]/);
      expect(writeText.mock.calls[0][0]).not.toContain("acme/");
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("query completion", () => {
  it("offers the languages of the library and applies one with Enter", async () => {
    render(<Harness />);
    type("lang:");
    expect(options()).toEqual(["lang:Rust", "lang:C", "lang:C++", 'lang:"Jupyter Notebook"']);
    const active = search().getAttribute("aria-activedescendant");
    expect(document.getElementById(active!)?.textContent).toContain("lang:Rust");
    expect(document.getElementById(search().getAttribute("aria-controls")!)?.role).toBe("listbox");
    press("ArrowUp");
    press("Enter");
    expect(search().value).toBe('lang:"Jupyter Notebook" ');
    expect(options()).toEqual([]);
    await waitFor(() => expect(rows()).toEqual(["acme/stale"]));
    expect(screen.getByRole("button", { name: 'Remove filter lang:"Jupyter Notebook"' })).toBeTruthy();
  });

  it.each(["stars:", "tag:", "topic:", "license:", "has:", "is:"])("completes %s", (operator) => {
    render(<Harness />);
    type(operator);
    expect(options().length).toBeGreaterThan(0);
    expect(options().every((label) => label!.startsWith(operator))).toBe(true);
  });

  it("stays out of the way of plain words and finished filters", () => {
    render(<Harness />);
    for (const text of ["ta", "star", "https://github.com", "is:archived", "stars:>500", "foo:"]) {
      type(text);
      expect(options()).toEqual([]);
    }
  });

  it("closes the list with Escape first, then clears the search", () => {
    render(<Harness />);
    type("is:");
    press("Escape");
    expect(options()).toEqual([]);
    expect(search().value).toBe("is:");
    press("Escape");
    expect(search().value).toBe("");
    expect(document.activeElement).not.toBe(search());
  });

  it("goes on from an operator picked in the syntax help", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Search syntax" }));
    fireEvent.click(screen.getByRole("button", { name: /^lang:/ }));
    expect(search().value).toBe("lang:");
    expect(options()).toContain("lang:Rust");
  });

  it("only offers what the search understands", () => {
    const entries = entriesOf(libraryState());
    const vocabulary = searchVocabulary(entries);
    for (const operator of ["lang:", "stars:", "tag:", "topic:", "license:", "has:", "is:", "-is:"]) {
      for (const { insertText } of librarySuggestions(operator, operator.length, vocabulary, "en")) {
        const all = searchLibraryItems(entries, insertText.replace(/^-/, "")).length;
        const none = searchLibraryItems(entries, `-${insertText.replace(/^-/, "")}`).length;
        expect(all + none, insertText).toBe(entries.length);
      }
    }
  });

  it("keeps a value that is complete ahead of longer ones", () => {
    const vocabulary = searchVocabulary(entriesOf(libraryState()));
    const labels = librarySuggestions("lang:c", 6, vocabulary, "en").map((s) => s.displayLabel);
    expect(labels).toEqual(["lang:C", "lang:C++"]);
  });

  it("replaces the filter in the middle of a query without doubling the space", () => {
    const vocabulary = searchVocabulary(entriesOf(libraryState()));
    const [first] = librarySuggestions("lang:ru words", 7, vocabulary, "en");
    expect(first).toMatchObject({ insertText: "lang:Rust ", replaceStart: 0, replaceEnd: 8 });
  });

  it("removes one chip and keeps the order of the rest; a repeated filter is one chip", async () => {
    render(<Harness />);
    type("fresh -is:archived lang:rust stars:>5 lang:Rust");
    const chip = await screen.findByRole("button", { name: "Remove filter lang:rust" });
    expect(screen.queryByRole("button", { name: "Remove filter lang:Rust" })).toBeNull();
    const negated = screen.getByRole("button", { name: "Remove filter -is:archived" });
    expect(negated.dataset.negated).toBe("true");
    fireEvent.click(chip);
    expect(search().value).toBe("fresh -is:archived stars:>5");
  });
});
