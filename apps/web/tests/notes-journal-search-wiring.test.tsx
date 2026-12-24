// @vitest-environment happy-dom
/** The notes search: the texts it gathers, its palette command, and the dialog in the real App. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState, type Decision, type Repo } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown, requests: [] as string[] }));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async () => {},
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async ({ url }: { url: string }) => {
        store.requests.push(url);
        return { status: 500, headers: {}, text: "" };
      },
    },
    bootstrap: async () => ({
      available: false,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: false,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { NOTES_SEARCH_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions } = await import("../src/components/CommandPalette");
const { buildNoteEntries } = await import("../src/components/NotesJournalSearchHost");
const { upsertReadingQueueItem, writeReadingQueue } = await import("../src/lib/readingQueue");
await preloadLazyViews();

const ID = "notes-journal-search";
const makeRepo = (fullName: string, language: string): Repo => ({
  fullName,
  description: "A tool",
  language,
  stars: 100,
  topics: [],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: "2026-12-01T00:00:00Z",
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
});
const decide = (repo: string, extra: Partial<Decision> = {}): Decision => ({
  repo,
  decision: "keep",
  decidedAt: "2026-12-01T00:00:00Z",
  ...extra,
});

/** Three kept projects, one that is only starred, one that was skipped, one nobody annotated. */
function notesState(): AsterismState {
  const base = createDemoState();
  const repos = [
    makeRepo("acme/rocket", "Rust"),
    makeRepo("acme/boat", "Go"),
    makeRepo("acme/.github", "Shell"),
    makeRepo("acme/starred", "Python"),
    makeRepo("acme/skipped", "C"),
    makeRepo("acme/silent", "Zig"),
  ];
  return {
    ...base,
    config: { ...base.config, me: "me", uiLanguage: "en" },
    repos: { ...base.repos, ...Object.fromEntries(repos.map((repo) => [repo.fullName, repo])) },
    events: [
      ...base.events.filter(({ login }) => login !== base.config.me),
      { repo: "acme/starred", login: "me", starredAt: "2026-12-05T00:00:00Z", starsWhenSeen: null },
    ],
    decisions: {
      "acme/rocket": decide("acme/rocket", {
        note: "Great query planner <b>design</b>\n- [ ] try the planner\n- [x] read the docs",
        tags: ["Database"],
        decidedAt: "2026-12-04T00:00:00Z",
      }),
      "acme/boat": decide("acme/boat", { reason: "Simple planner for small jobs", tags: ["cli"] }),
      "acme/.github": decide("acme/.github", { note: "Shared templates", tags: ["database"] }),
      "acme/skipped": decide("acme/skipped", { decision: "skip", note: "planner, but too heavy" }),
      "acme/silent": decide("acme/silent", { tags: ["unused"] }),
    },
    decisionAnnotations: { "acme/starred": { note: "Kept after an undo", tags: [] } },
    starCollections: [],
    repoUsageStatus: {},
  };
}
const queueWith = (fullName: string, goalNote: string) =>
  upsertReadingQueueItem([], { fullName, goalNote });

beforeEach(() => {
  localStorage.clear();
  store.requests = [];
  store.state = notesState();
});
afterEach(cleanup);

describe("the texts to search", () => {
  const entries = (queue = queueWith("ACME/Starred", "read its scheduler")) =>
    new Map(buildNoteEntries(notesState(), queue).map((entry) => [entry.fullName, entry]));

  it("takes notes, written remarks and reading goals of the library only", () => {
    const found = entries();
    expect([...found.keys()]).toEqual(["acme/starred", "acme/rocket", "acme/.github", "acme/boat"]);
    expect(found.get("acme/boat")?.note).toBe("Simple planner for small jobs");
    expect(found.get("acme/starred")).toMatchObject({
      note: "Kept after an undo",
      readingGoal: "read its scheduler",
      language: "Python",
    });
  });

  it("leaves out preset reasons, which the user did not write", () => {
    const state = notesState();
    const events = ["acme/one", "acme/two", "acme/three"].map((repo) => ({
      repo,
      login: "me",
      starredAt: "2026-12-05T00:00:00Z",
      starsWhenSeen: null,
    }));
    const skip = { decision: "skip" } as const;
    state.events = events;
    state.decisionAnnotations = {};
    state.decisions = {
      "acme/one": decide("acme/one", { ...skip, reasonCode: "heavy" }),
      "acme/two": decide("acme/two", { ...skip, reason: "Too heavy" }),
      "acme/three": decide("acme/three", { ...skip, reason: "Needs a server" }),
    };
    expect(buildNoteEntries(state, []).map(({ fullName }) => fullName)).toEqual(["acme/three"]);
  });
});

describe("the palette command", () => {
  it.each(SUPPORTED_LOCALES)("has a name in %s and stays searchable in English", (locale) => {
    expect(paletteActions(locale).find(({ id }) => id === "notes")).toMatchObject({
      label: NOTES_SEARCH_LABEL[locale],
      keywords: NOTES_SEARCH_LABEL.en,
    });
    expect(NOTES_SEARCH_LABEL[locale]).toBeTruthy();
  });
});

describe("the notes search in the app", () => {
  const field = () => screen.getByTestId(`${ID}-query`) as HTMLInputElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const names = () =>
    screen.queryAllByTestId(new RegExp(`^${ID}-open-repo-`)).map((button) => button.textContent);
  const trigger = () => screen.getByTestId("open-command-palette");

  async function openDialog() {
    render(<App />);
    await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
    trigger().focus();
    fireEvent.click(trigger());
    const palette = await screen.findByTestId("command-palette");
    const input = within(palette).getByRole("combobox");
    fireEvent.change(input, { target: { value: "starred notes" } });
    expect(within(palette).getAllByRole("option")[0]!.dataset.key).toBe("notes");
    fireEvent.keyDown(input, { key: "Enter" });
    return screen.findByTestId(`${ID}-modal`);
  }

  it("opens from the keyboard, focuses the field, and Escape returns to the opener", async () => {
    const dialog = await openDialog();
    expect(screen.queryByTestId("command-palette")).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(names()).toEqual(["acme/starred", "acme/rocket", "acme/.github", "acme/boat"]);
    // Nothing was searched for, so there is no relevance; and nothing is cut off.
    expect(dialog.textContent).not.toContain("score");
    expect(screen.queryByTestId(`${ID}-summary`)).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId(`${ID}-modal`)).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("finds words across projects, marks them and shows markup as text", async () => {
    const dialog = await openDialog();
    type("PLANNER");
    await waitFor(() => expect(names()).toEqual(["acme/rocket", "acme/boat"]));
    expect(screen.getByTestId(`${ID}-kpi-hits`).textContent).toBe("2 notes matched");
    const marks = [...dialog.querySelectorAll("mark")].map((mark) => mark.textContent);
    expect(new Set(marks)).toEqual(new Set(["planner"]));
    expect(dialog.querySelector("b")).toBeNull();
    expect(dialog.textContent).toContain("<b>design</b>");
    expect(store.requests).toEqual([]);
  });

  it("keeps the space between two words while they are typed", async () => {
    await openDialog();
    for (const value of ["query", "query p", "query ", "query d"]) {
      type(value);
      expect(field().value).toBe(value);
    }
    await waitFor(() => expect(names()).toEqual(["acme/rocket"]));
  });

  it("filters by language, tag and open todos, and clears back into the field", async () => {
    await openDialog();
    const options = (id: string) =>
      [...screen.getByTestId(`${ID}-${id}`).querySelectorAll("option")].slice(1).map((o) => o.value);
    // Only what a note can match, and "Database" and "database" are one tag.
    expect(options("language")).toEqual(["Go", "Python", "Rust", "Shell"]);
    expect(options("tag").map((tag) => tag.toLowerCase())).toEqual(["cli", "database"]);

    fireEvent.change(screen.getByTestId(`${ID}-tag`), { target: { value: options("tag")[1] } });
    await waitFor(() => expect(names()).toEqual(["acme/rocket", "acme/.github"]));
    fireEvent.click(screen.getByTestId(`${ID}-only-open-todos`));
    await waitFor(() => expect(names()).toEqual(["acme/rocket"]));
    expect(screen.getByTestId(`${ID}-kpi-open-todos`).textContent).toBe("1 open todo");
    fireEvent.change(screen.getByTestId(`${ID}-language`), { target: { value: "Go" } });
    fireEvent.click(await screen.findByTestId(`${ID}-clear-filters`));
    await waitFor(() => expect(names()).toHaveLength(4));
    expect(document.activeElement).toBe(field());
  });

  it("finds a goal of the reading queue", async () => {
    writeReadingQueue(queueWith("acme/silent", "study the allocator"));
    await openDialog();
    type("allocator");
    await waitFor(() => expect(names()).toEqual(["acme/silent"]));
  });

  it("closes and hands the project to the drawer, also one whose name starts with a dot", async () => {
    await openDialog();
    type("templates");
    await waitFor(() => expect(names()).toEqual(["acme/.github"]));
    fireEvent.click(screen.getByTestId(`${ID}-open-repo-0`));
    expect(screen.queryByTestId(`${ID}-modal`)).toBeNull();
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/.github");
  });

  it("explains an empty journal", async () => {
    store.state = { ...notesState(), decisions: {}, decisionAnnotations: {} };
    await openDialog();
    expect(screen.getByTestId(`${ID}-empty-notes`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-language`)).toBeNull();
  });

  it("says how many matches are shown when there are more", async () => {
    const state = notesState();
    for (let i = 0; i < 120; i++) {
      state.decisions[`bulk/r${i}`] = decide(`bulk/r${i}`, { note: "bulk entry" });
    }
    store.state = state;
    await openDialog();
    type("bulk");
    await waitFor(() => expect(names()).toHaveLength(100));
    expect(screen.getByTestId(`${ID}-kpi-hits`).textContent).toBe("120 notes matched");
    expect(screen.getByTestId(`${ID}-summary`).textContent).toContain("showing 100");
  });
});
