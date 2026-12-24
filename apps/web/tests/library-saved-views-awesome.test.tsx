// @vitest-environment happy-dom
/**
 * Saved views (search bar, rail, suggestions) and the public Awesome List exports of the Library.
 * The view runs against the real store hook, so every action goes through the state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  MAX_SAVED_VIEWS,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type Repo,
  type SavedLibraryView,
  type StoragePort,
  type SupportedLocale,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { MESSAGES_EN } from "../src/i18n/locales/en";
import { MESSAGES_JA } from "../src/i18n/locales/ja";
import { MESSAGES_KO } from "../src/i18n/locales/ko";
import { MESSAGES_ZH_CN } from "../src/i18n/locales/zh-CN";
import { MESSAGES_ZH_TW } from "../src/i18n/locales/zh-TW";
import { downloadTextFile } from "../src/lib/download";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView, type StarManagerActions } from "../src/views/LibraryView";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const downloads = vi.mocked(downloadTextFile);

const TOKEN = `ghp_${"a1B2c3D4e5".repeat(4)}`;

function repo(name: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName: `acme/${name}`,
    description: `The ${name} project`,
    language: "Rust",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/acme/${name}`,
    ...patch,
  };
}

function view(name: string, query: string): SavedLibraryView {
  const at = "2026-12-01T00:00:00.000Z";
  return { id: `v-${name.toLowerCase()}`, name, query, createdAt: at, updatedAt: at };
}

/** Three Rust and two Go repositories; `kept` is saved with a note, the rest only starred. */
function libraryState(patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  const repos = [
    repo("kept", { stars: 9000, license: "MIT", description: `Leaks ${TOKEN} here` }),
    repo("alpha", { stars: 300 }),
    repo("beta", { stars: 200 }),
    repo("gopher", { language: "Go", stars: 50 }),
    repo("burrow", { language: "Go", stars: 40 }),
  ];
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: repos.slice(1).map((r) => ({
      login: "me",
      repo: r.fullName,
      starredAt: "2026-11-01T00:00:00Z",
      starsWhenSeen: null,
    })),
    decisions: {
      "acme/kept": {
        repo: "acme/kept",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "my private thought",
        tags: [],
      },
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/alpha"] },
    ],
    repoUsageStatus: { "acme/kept": "using" },
    releaseRadar: undefined,
    savedViews: undefined,
    ...patch,
  };
}

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
const http: HttpPort = { request: async () => ({ status: 500, headers: {}, text: "" }) };
const llm = { enabled: false } as LlmClient;
let current: AsterismState;

function Harness({
  initial,
  locale = "en",
  adapt = (manager) => manager,
}: {
  initial: AsterismState;
  locale?: SupportedLocale;
  /** Changes what the view receives, e.g. to leave actions out. */
  adapt?: (manager: StarManagerActions) => StarManagerActions | undefined;
}) {
  const [state, setState] = useState(initial);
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
      starManager={adapt(manager)}
    />
  );
}

const rows = () =>
  Array.from(document.querySelectorAll("li[data-repo]"), (row) =>
    row.getAttribute("data-repo")!.replace("acme/", ""),
  ).sort();
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const searchbox = () => screen.getByRole<HTMLInputElement>("searchbox");
const search = (value: string) => fireEvent.change(searchbox(), { target: { value } });
const pressed = (testId: string) => screen.getByTestId(testId).getAttribute("aria-pressed");
const heading = (name: string) => screen.getByRole("heading", { level: 2, name });

function submitName(value: string) {
  const field = screen.getByRole("textbox", { name: "View name" });
  fireEvent.change(field, { target: { value } });
  fireEvent.submit(field);
}

const two = () => [view("Rusty", "lang:rust"), view("Gophers", "lang:go")];

beforeEach(() => downloads.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("saving a search", () => {
  it("offers to save only a query that filters and is not saved yet", () => {
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    const offered = () => screen.queryByTestId("library-save-view") !== null;
    expect(offered()).toBe(false);
    search("   ");
    expect(offered()).toBe(false);
    search("stars:>100");
    expect(offered()).toBe(true);
    search(" lang:rust ");
    expect(offered()).toBe(false);
    search("stars:>100");
    fireEvent.click(screen.getByRole("tab", { name: /^Skipped/ }));
    expect(offered()).toBe(false);
  });

  it("saves the query, opens it over the whole library and keeps the focus in the search", async () => {
    render(<Harness initial={libraryState()} />);
    fireEvent.click(screen.getByTestId("library-list-using-stack"));
    search("lang:go");
    await waitFor(() => expect(rows()).toEqual([]));
    fireEvent.click(screen.getByTestId("library-save-view"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "View name" }));
    submitName("  Gophers ");

    const [saved] = current.savedViews!;
    expect(saved).toMatchObject({ name: "Gophers", query: "lang:go" });
    await waitFor(() => expect(rows()).toEqual(["burrow", "gopher"]));
    heading("Gophers");
    expect(pressed(`library-view-${saved.id}`)).toBe("true");
    expect(pressed("library-list-all")).toBe("false");
    expect(pressed("library-list-using-stack")).toBe("false");
    expect(document.activeElement).toBe(searchbox());
    expect(screen.queryByTestId("library-save-view")).toBeNull();
    expect(screen.getByTestId("library-view-status").textContent).toContain("Gophers");
  });

  it("explains a rejected name and a full list, and saves nothing", () => {
    const full = Array.from({ length: MAX_SAVED_VIEWS }, (_, i) => view(`V${i}`, `word${i}`));
    const { unmount } = render(<Harness initial={libraryState({ savedViews: two() })} />);
    search("stars:>100");
    fireEvent.click(screen.getByTestId("library-save-view"));
    for (const name of ["  ", "RUSTY"]) {
      submitName(name);
      expect(screen.getByRole("alert").textContent).toBe("Enter a name that no other view uses.");
    }
    expect(current.savedViews).toHaveLength(2);
    unmount();

    render(<Harness initial={libraryState({ savedViews: full })} />);
    expect(screen.queryByTestId("library-view-suggestions")).toBeNull();
    search("stars:>100");
    fireEvent.click(screen.getByTestId("library-save-view"));
    submitName("One more");
    expect(screen.getByRole("alert").textContent).toContain(String(MAX_SAVED_VIEWS));
    expect(current.savedViews).toHaveLength(MAX_SAVED_VIEWS);
  });
});

describe("saved views in the rail", () => {
  it("counts every view and opens it with exactly that many rows", async () => {
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    expect(screen.getByTestId("library-view-v-rusty").textContent).toContain("3");
    expect(screen.getByTestId("library-view-v-gophers").textContent).toContain("2");

    fireEvent.click(screen.getByTestId("library-list-c1"));
    fireEvent.click(screen.getByTestId("library-view-v-rusty"));
    expect(searchbox().value).toBe("lang:rust");
    await waitFor(() => expect(rows()).toEqual(["alpha", "beta", "kept"]));
    heading("Rusty");
    expect(pressed("library-list-c1")).toBe("false");
  });

  it("leaves the view when a list is chosen or the query is edited", async () => {
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    fireEvent.click(screen.getByTestId("library-view-v-rusty"));
    await waitFor(() => heading("Rusty"));
    search("lang:rust stars:>250");
    await waitFor(() => expect(pressed("library-view-v-rusty")).toBe("false"));
    expect(pressed("library-list-all")).toBe("true");

    fireEvent.click(screen.getByTestId("library-view-v-rusty"));
    await waitFor(() => heading("Rusty"));
    fireEvent.click(screen.getByTestId("library-list-all"));
    expect(searchbox().value).toBe("");
    await waitFor(() => expect(rows()).toHaveLength(5));
  });

  it("deletes a view in place and brings it back with undo", () => {
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    fireEvent.click(button("Delete the view “Rusty”"));
    expect(current.savedViews!.map((v) => v.name)).toEqual(["Gophers"]);
    expect(document.activeElement).toBe(button("Undo"));

    fireEvent.click(button("Undo"));
    expect(current.savedViews!.map((v) => [v.name, v.query])).toEqual([
      ["Gophers", "lang:go"],
      ["Rusty", "lang:rust"],
    ]);
    expect(document.activeElement).toBe(screen.getByTestId(`library-view-${current.savedViews![1].id}`));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("renames the open view and refuses the name of another one", async () => {
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    expect(screen.queryByRole("button", { name: "Rename view" })).toBeNull();
    fireEvent.click(screen.getByTestId("library-view-v-rusty"));
    fireEvent.click(await screen.findByRole("button", { name: "Rename view" }));
    const field = screen.getByRole("textbox", { name: "Rename view" });
    fireEvent.change(field, { target: { value: "gophers" } });
    fireEvent.submit(field);
    screen.getByRole("alert");
    fireEvent.change(field, { target: { value: "Oxidized" } });
    fireEvent.submit(field);
    heading("Oxidized");
    expect(current.savedViews![0]).toMatchObject({ id: "v-rusty", name: "Oxidized", query: "lang:rust" });
  });

  it("adds a localized suggestion with one click and stops offering it", () => {
    render(<Harness initial={libraryState()} locale="zh-TW" />);
    const toggle = screen.getByTestId("library-view-suggestions");
    expect(screen.queryByRole("heading", { name: "已存檢視" })).toBeNull();
    expect(screen.queryByTestId("library-suggested-lang-rust")).toBeNull();
    fireEvent.click(toggle);
    fireEvent.click(button("Rust 專案 3，加入為檢視"));
    expect(current.savedViews).toMatchObject([{ name: "Rust 專案", query: "lang:Rust" }]);
    heading("已存檢視");
    expect(screen.queryByTestId("library-suggested-lang-rust")).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)("starts the name of a suggestion with its visible text in %s", (locale) => {
    render(<Harness initial={libraryState()} locale={locale} />);
    fireEvent.click(screen.getByTestId("library-view-suggestions"));
    const offered = screen.getAllByTestId(/^library-suggested-/);
    expect(offered.length).toBeGreaterThan(0);
    for (const suggestion of offered) {
      const visible = suggestion.textContent!;
      // The space keeps the name and the count two words.
      expect(visible).toMatch(/\S \d+$/);
      const name = suggestion.getAttribute("aria-label")!;
      expect(name.startsWith(visible)).toBe(true);
      expect(name.length).toBeGreaterThan(visible.length);
    }
  });

  it("never suggests a list the rail already has", () => {
    const state = libraryState();
    for (const name of ["alpha", "beta", "gopher"]) state.repos[`acme/${name}`].archived = true;
    render(<Harness initial={state} />);
    fireEvent.click(screen.getByTestId("library-view-suggestions"));
    expect(screen.queryByTestId("library-suggested-archived")).toBeNull();
  });

  it("offers only the templates without views and suggestions, and nothing in an empty library", () => {
    const state = libraryState();
    state.events = [];
    const { unmount } = render(<Harness initial={state} />);
    const section = within(screen.getByTestId("library-saved-views"));
    expect(section.getAllByRole("button")).toEqual([screen.getByTestId("library-view-kits")]);
    unmount();
    render(<Harness initial={{ ...state, decisions: {} }} />);
    expect(screen.queryByTestId("library-saved-views")).toBeNull();
  });

  it("only applies views when the write actions are missing", async () => {
    const withoutViews = ({
      createSavedLibraryView: _create,
      updateSavedLibraryView: _update,
      deleteSavedLibraryView: _delete,
      ...rest
    }: StarManagerActions) => rest;
    for (const adapt of [withoutViews, () => undefined]) {
      const { unmount } = render(
        <Harness initial={libraryState({ savedViews: two() })} adapt={adapt} />,
      );
      expect(screen.queryByTestId("library-view-suggestions")).toBeNull();
      expect(screen.queryByRole("button", { name: /^Delete the view/ })).toBeNull();
      search("stars:>100");
      expect(screen.queryByTestId("library-save-view")).toBeNull();
      fireEvent.click(screen.getByTestId("library-view-v-gophers"));
      await waitFor(() => expect(rows()).toEqual(["burrow", "gopher"]));
      expect(screen.queryByRole("button", { name: "Rename view" })).toBeNull();
      unmount();
    }
  });
});

describe("public Awesome List exports", () => {
  const stubClipboard = (writeText: (text: string) => Promise<void>) => {
    const spy = vi.fn(writeText);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: spy } });
    return spy;
  };
  const openStudio = () => {
    fireEvent.click(button("Export"));
    fireEvent.click(button("Awesome List generator (Markdown)"));
    return within(screen.getByTestId("library-awesome-dialog"));
  };
  const preview = () => screen.getByTestId("library-awesome-preview").textContent!;
  const headings = () => Array.from(preview().matchAll(/^## (.*)$/gm), (match) => match[1]);

  it("previews every option live and exports exactly the preview", async () => {
    const writeText = stubClipboard(async () => undefined);
    render(<Harness initial={libraryState()} />);
    const dialog = openStudio();
    expect(headings()).toEqual(["Contents", "Weekend", "Other"]);
    dialog.getByText(/^5 repositories/);

    fireEvent.change(dialog.getByRole("combobox", { name: "Group by" }), { target: { value: "language" } });
    expect(headings()).toEqual(["Contents", "Go", "Rust"]);
    fireEvent.change(dialog.getByRole("combobox", { name: "Group by" }), { target: { value: "stage" } });
    expect(headings()).toEqual(["Contents", "Using", "Inbox"]);

    const inbox = () => Array.from(preview().matchAll(/^- \[acme\/(\w+)\]/gm), (match) => match[1]);
    expect(inbox()).toEqual(["kept", "alpha", "beta", "burrow", "gopher"]);
    fireEvent.change(dialog.getByRole("combobox", { name: "Sort by" }), { target: { value: "stars" } });
    expect(inbox()).toEqual(["kept", "alpha", "beta", "gopher", "burrow"]);

    expect(preview()).not.toMatch(/★|`MIT`/);
    fireEvent.click(dialog.getByRole("checkbox", { name: "Star counts" }));
    fireEvent.click(dialog.getByRole("checkbox", { name: "Licenses" }));
    expect(preview()).toMatch(/acme\/kept.* ★ 9k `MIT`/);

    fireEvent.click(dialog.getByRole("button", { name: "Download .md" }));
    expect(downloads.mock.calls[0][0]).toMatchObject({ filename: "awesome-stars.md", content: preview() });
    fireEvent.click(dialog.getByRole("button", { name: "Copy Markdown" }));
    await dialog.findByText("Copied");
    expect(writeText).toHaveBeenCalledWith(preview());
  });

  it("never contains a note or a credential", async () => {
    const writeText = stubClipboard(async () => undefined);
    render(<Harness initial={libraryState()} />);
    fireEvent.click(button("Export"));
    await act(async () => fireEvent.click(button("Copy GitHub profile README snippet")));
    const snippet = writeText.mock.calls[0][0];
    fireEvent.click(button("Awesome List generator (Markdown)"));
    for (const text of [snippet, preview()]) {
      expect(text).toContain("acme/kept");
      expect(text).not.toContain("private thought");
      expect(text).not.toContain(TOKEN);
    }
    expect(snippet).toMatch(/^<!-- ASTERISM:START -->\n\n### Featured toolbox\n/);
    expect(snippet).toMatch(/<!-- ASTERISM:END -->\n$/);
  });

  it("covers the current view, reports a failed copy and returns the focus", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    render(<Harness initial={libraryState({ savedViews: two() })} />);
    fireEvent.click(screen.getByTestId("library-view-v-gophers"));
    await waitFor(() => expect(rows()).toEqual(["burrow", "gopher"]));
    const dialog = openStudio();
    // No repository of this view is in a list, so languages are the useful default.
    expect(headings()).toEqual(["Contents", "Go"]);
    fireEvent.click(dialog.getByRole("button", { name: "Copy Markdown" }));
    await dialog.findByText("Copy failed");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("library-awesome-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("library-export"));
  });

  it("is disabled for an empty view", async () => {
    render(<Harness initial={libraryState()} />);
    search("nothing-matches-this");
    await waitFor(() => expect(rows()).toEqual([]));
    fireEvent.click(button("Export"));
    for (const name of ["Awesome List generator (Markdown)", "Copy GitHub profile README snippet"]) {
      expect((button(name) as HTMLButtonElement).disabled).toBe(true);
    }
  });
});

describe("messages", () => {
  it("defines the same keys and placeholders in all five locales", () => {
    const own = (dict: Record<string, string>) =>
      Object.entries(dict)
        .filter(([key]) => /^library\.(savedViews|awesome)\./.test(key))
        .map(([key, text]) => [key, text.match(/\{\w+\}/g)?.sort() ?? []]);
    const others = [MESSAGES_ZH_TW, MESSAGES_ZH_CN, MESSAGES_JA, MESSAGES_KO];
    expect(others).toHaveLength(SUPPORTED_LOCALES.length - 1);
    expect(own(MESSAGES_EN).length).toBeGreaterThan(30);
    for (const dict of others) expect(own(dict)).toEqual(own(MESSAGES_EN));
  });
});
