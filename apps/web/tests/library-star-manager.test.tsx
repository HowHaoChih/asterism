// @vitest-environment happy-dom
/**
 * Star library view: list model, structured search, release radar, clusters and exports.
 * The view tests run against the real store hook, so every action goes through the state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import {
  BUILTIN_SMART_LISTS,
  SUPPORTED_LOCALES,
  type AsterismState,
  type HttpPort,
  type LlmClient,
  type ReleaseRadarItem,
  type Repo,
  type StoragePort,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { downloadTextFile } from "../src/lib/download";
import type { StarSyncStatus } from "../src/store/githubStarSync";
import { buildUnifiedStarLibrary } from "../src/store/starCollections";
import { useStarManager } from "../src/store/useStarManager";
import { LibraryView, type LibraryViewProps } from "../src/views/LibraryView";
import {
  ALL_SCOPE,
  appendToQuery,
  countRailLists,
  filterLibrary,
  filterReleases,
  queryChips,
  RAIL_GROUPS,
  releaseTier,
  toLibraryEntries,
} from "../src/views/library/model";

vi.mock("../src/lib/download", () => ({ downloadTextFile: vi.fn() }));
const downloads = vi.mocked(downloadTextFile);

const NOW = new Date("2026-12-22T00:00:00Z");

function repo(fullName: string, patch: Partial<Repo> = {}): Repo {
  return {
    fullName,
    description: "",
    language: "",
    stars: 100,
    topics: [],
    createdAt: "2020-01-01T00:00:00Z",
    pushedAt: "2026-12-10T00:00:00Z",
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
    ...patch,
  };
}

function release(fullName: string, patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem {
  return {
    fullName,
    tagName: "v1.1.0",
    name: "",
    publishedAt: "2026-12-20T00:00:00Z",
    url: `https://github.com/${fullName}/releases/tag/v1.1.0`,
    isPrerelease: false,
    previousTag: "v1.0.0",
    impact: "minor",
    isMajorVersion: false,
    hasBreakingChanges: false,
    excerpt: "",
    isNewSinceLastCheck: false,
    ...patch,
  };
}

/** kept: kept only; both: kept and starred; starred / old / gone: GitHub stars only. */
function libraryState(): AsterismState {
  const base = createDemoState();
  const agent = { language: "Python", topics: ["ai-agents", "llm", "agent-framework"] };
  const repos = [
    repo("acme/kept", { ...agent, stars: 9000, description: "LLM agent framework", license: "MIT" }),
    repo("acme/both", { ...agent, stars: 500, description: "Agent framework for LLM apps" }),
    repo("acme/starred", { language: "Rust", stars: 2000, topics: ["cli"], description: "Fast terminal cli" }),
    repo("acme/old", { language: "Go", stars: 50, pushedAt: "2023-01-01T00:00:00Z" }),
    repo("acme/gone", { language: "Go", stars: 70, archived: true, pushedAt: "2022-01-01T00:00:00Z" }),
    repo("acme/skipped", { language: "Zig" }),
  ];
  const star = (login: string, name: string, starredAt: string) => ({
    login,
    repo: name,
    starredAt,
    starsWhenSeen: null,
  });
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me" },
    repos: Object.fromEntries(repos.map((r) => [r.fullName, r])),
    events: [
      star("me", "acme/both", "2026-12-01T00:00:00Z"),
      star("me", "acme/starred", "2026-11-01T00:00:00Z"),
      star("me", "acme/old", "2022-06-01T00:00:00Z"),
      star("me", "acme/gone", "2021-06-01T00:00:00Z"),
      star("alice", "acme/kept", "2026-12-02T00:00:00Z"),
    ],
    decisions: {
      "acme/kept": {
        repo: "acme/kept",
        decision: "keep",
        decidedAt: "2026-12-20T00:00:00Z",
        note: "try this first",
        tags: ["agents"],
      },
      "acme/both": { repo: "acme/both", decision: "keep", decidedAt: "2026-10-01T00:00:00Z" },
      "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: "2026-12-01T00:00:00Z" },
    },
    decisionAnnotations: {},
    summaries: {},
    briefs: {},
    starCollections: [
      { id: "c1", name: "Weekend", createdAt: "2026-12-01T00:00:00Z", repoFullNames: ["acme/both"] },
    ],
    repoUsageStatus: { "acme/kept": "using" },
    releaseRadar: undefined,
  };
}

function entriesOf(state: AsterismState) {
  return toLibraryEntries(buildUnifiedStarLibrary(state), { summaries: {}, briefs: {} });
}

describe("library model", () => {
  const state = libraryState();
  const entries = entriesOf(state);
  const find = (query: string, patch: Partial<Parameters<typeof filterLibrary>[1]> = {}) =>
    filterLibrary(
      entries,
      { scope: ALL_SCOPE, query, tag: null, sort: "recent", ...patch },
      state.repos,
      NOW,
    ).map((entry) => entry.fullName.replace("acme/", ""));

  it("counts every list and opens each one with exactly that many rows", () => {
    const counts = countRailLists(entries.map((entry) => entry.star), NOW);
    expect(counts).toMatchObject({
      all: 5,
      inbox: 4,
      "using-stack": 1,
      "recently-kept": 1,
      untagged: 4,
      annotated: 1,
      stale: 1,
      archived: 1,
      "needs-cleanup": 2,
    });
    const ids = RAIL_GROUPS.flatMap((group) => group.lists).map((list) => list.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const list of BUILTIN_SMART_LISTS) expect(ids).toContain(list.id);
    for (const id of ids) {
      expect(find("", { scope: { kind: "smart", id } }), id).toHaveLength(counts[id]);
    }
  });

  it("filters with structured queries, in any combination", () => {
    expect(find("lang:rust")).toEqual(["starred"]);
    expect(find("#agents")).toEqual(["kept"]);
    expect(find("list:weekend")).toEqual(["both"]);
    expect(find("stars:>1000")).toEqual(["kept", "starred"]);
    expect(find("is:stale")).toEqual(["old"]);
    expect(find("is:archived")).toEqual(["gone"]);
    expect(find("has:note status:using curator:@alice")).toEqual(["kept"]);
    expect(find('framework -"apps"')).toEqual(["kept"]);
    expect(find("", { scope: { kind: "collection", id: "c1" } })).toEqual(["both"]);
    expect(find("", { tag: "agents" })).toEqual(["kept"]);
  });

  it("sorts by the latest star or save, and by the chosen key", () => {
    expect(find("")).toEqual(["kept", "both", "starred", "old", "gone"]);
    expect(find("", { sort: "stars" })).toEqual(["kept", "starred", "both", "gone", "old"]);
    expect(find("", { sort: "name" })).toEqual(["both", "gone", "kept", "old", "starred"]);
  });

  it("turns only structured filters into chips that can be removed one by one", () => {
    const query = 'agent lang:rust -is:stale list:"My list" "two words" stars:>10';
    const chips = queryChips(query);
    expect(chips.map((chip) => chip.label)).toEqual([
      "lang:rust",
      "-is:stale",
      'list:"My list"',
      "stars:>10",
    ]);
    expect(chips[2].rest).toBe('agent lang:rust -is:stale "two words" stars:>10');
    expect(queryChips("stars:many plain")).toEqual([]);
    expect(appendToQuery("agent ", "is:stale")).toBe("agent is:stale");
    expect(appendToQuery("", "is:stale")).toBe("is:stale");
  });

  it("ranks releases by day, then impact, and filters them", () => {
    const items = [
      release("a/patch", { impact: "patch", publishedAt: "2026-12-20T09:00:00Z" }),
      release("a/breaking", { hasBreakingChanges: true, publishedAt: "2026-12-20T01:00:00Z" }),
      release("a/major", { impact: "major", publishedAt: "2026-11-01T00:00:00Z" }),
      release("a/first", { impact: "initial", isMajorVersion: true, publishedAt: "2026-12-21T00:00:00Z" }),
    ];
    const names = (filter: "all" | "major" | "recent") =>
      filterReleases(items, filter, NOW).map((item) => item.fullName.slice(2));
    expect(names("all")).toEqual(["first", "breaking", "patch", "major"]);
    expect(names("major")).toEqual(["first", "breaking", "major"]);
    expect(names("recent")).toEqual(["first", "breaking", "patch"]);
    expect(items.map(releaseTier)).toEqual(["patch", "breaking", "major", "major"]);
  });
});

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

const noop = () => undefined;
const EMPTY = {};
const storage = {
  getCache: async () => null,
  setCache: async () => undefined,
} as unknown as StoragePort;
let current: AsterismState;

function Harness({
  initial,
  http = { request: async () => ({ status: 500, headers: {}, text: "" }) },
  llm = { enabled: false } as LlmClient,
  props,
}: {
  initial: AsterismState;
  http?: HttpPort;
  llm?: LlmClient;
  props?: Partial<LibraryViewProps>;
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
  const slice = useMemo(() => ({ ...state, me: state.config.me, getConfig: () => state.config }), [state]);
  return (
    <LibraryView
      slice={slice}
      locale="en"
      activeSummaries={EMPTY}
      activeBriefs={EMPTY}
      onUndoDecision={noop}
      onUpdateNote={noop}
      onOpenDrawer={noop}
      starManager={manager}
      {...props}
    />
  );
}

const rows = () =>
  Array.from(document.querySelectorAll("li[data-repo]"), (row) => row.getAttribute("data-repo"));
const row = (name: string) => {
  const element = document.querySelector<HTMLElement>(`li[data-repo="acme/${name}"]`);
  if (!element) throw new Error(`no row for ${name}`);
  return within(element);
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const search = (value: string) =>
  fireEvent.change(screen.getByRole("searchbox"), { target: { value } });
/** Row actions behind the ⋯ button exist only while the menu is open. */
const openRowMenu = (name: string) =>
  fireEvent.click(row(name).getByRole("button", { name: `More actions for acme/${name}` }));
const organize = (action: string) => {
  fireEvent.click(button("Organize"));
  fireEvent.click(button(action));
};
const openTab = (name: RegExp) => fireEvent.click(screen.getByRole("tab", { name }));

beforeEach(() => downloads.mockClear());
afterEach(cleanup);

describe("LibraryView workspace", () => {
  it("merges both sources, shows only what differs and keeps the saved test id for saved ones", () => {
    render(<Harness initial={libraryState()} />);
    expect(rows()).toEqual(["acme/kept", "acme/both", "acme/starred", "acme/old", "acme/gone"]);
    expect(screen.getAllByTestId("library-saved-item")).toHaveLength(2);
    row("kept").getByRole("img", { name: "Saved in Asterism" });
    row("both").getByRole("img", { name: "Saved and starred" });
    expect(row("starred").queryByRole("img")).toBeNull();
    expect(row("starred").queryByText("GitHub star")).toBeNull();
    expect(row("kept").getByTestId("library-row-stage").textContent).toBe("Using");
    expect(row("starred").queryByTestId("library-row-stage")).toBeNull();
    row("gone").getByText("Archived");
    row("kept").getByText("#agents");
    row("kept").getByText("try this first");
    row("starred").getByRole("button", { name: "Add note" });

    openRowMenu("kept");
    row("kept").getByRole("button", { name: "Remove from Asterism" });
    row("kept").getByText("Updated 2026-12-10 · Saved 2026-12-20 · MIT · @alice · #agents");
    openRowMenu("starred");
    row("starred").getByRole("link", { name: "Open on GitHub: acme/starred" });
    expect(row("starred").queryByRole("button", { name: "Remove from Asterism" })).toBeNull();
  });

  it("removes from Asterism or from the open list, and returns focus to the row", () => {
    const onUndoDecision = vi.fn();
    render(<Harness initial={libraryState()} props={{ onUndoDecision }} />);
    openRowMenu("both");
    expect(row("both").queryByRole("button", { name: "Remove from this list" })).toBeNull();
    fireEvent.click(row("both").getByRole("button", { name: "Remove from Asterism" }));
    expect(onUndoDecision).toHaveBeenCalledWith("acme/both");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("More actions for acme/both");

    fireEvent.click(screen.getByTestId("library-list-c1"));
    openRowMenu("both");
    fireEvent.click(row("both").getByRole("button", { name: "Remove from this list" }));
    expect(current.starCollections?.[0].repoFullNames).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it("folds chores without results and never prints a zero", () => {
    render(<Harness initial={{ ...libraryState(), decisions: {} }} />);
    expect(screen.queryByTestId("library-list-annotated")).toBeNull();
    screen.getByTestId("library-list-archived");
    // Stages describe a pipeline, so all four stay, each with its own progress.
    const progress = ["inbox", "want-to-try", "using-stack", "reference"].map((id) =>
      screen.getByTestId(`library-list-${id}`).querySelector("svg")?.dataset.stageProgress,
    );
    expect(progress).toEqual(["0", "1", "2", "3"]);

    const more = screen.getByTestId("library-rail-more");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const annotated = screen.getByTestId("library-list-annotated");
    expect(annotated.textContent).toBe("With notes");
    // The list on screen stays visible after folding again.
    fireEvent.click(annotated);
    fireEvent.click(more);
    screen.getByTestId("library-list-annotated");
  });

  it("filters by list, clears a filter chip and inserts syntax from the help panel", async () => {
    render(<Harness initial={libraryState()} />);
    fireEvent.click(screen.getByTestId("library-list-archived"));
    expect(rows()).toEqual(["acme/gone"]);
    fireEvent.click(screen.getByTestId("library-list-all"));

    search("lang:go");
    await waitFor(() => expect(rows()).toEqual(["acme/old", "acme/gone"]));
    fireEvent.click(button("Search syntax"));
    fireEvent.click(button(/is:stale/));
    await waitFor(() => expect(rows()).toEqual(["acme/old"]));
    fireEvent.click(button("Remove filter lang:go"));
    fireEvent.click(button("Remove filter is:stale"));
    await waitFor(() => expect(rows()).toHaveLength(5));
  });

  it("creates, renames and deletes a list, and rejects blank or taken names", () => {
    render(<Harness initial={libraryState()} />);
    const submit = (label: string, name: string, action: string) => {
      fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value: name } });
      fireEvent.click(button(action));
    };
    fireEvent.click(button("New list"));
    submit("New list", "  ", "Create");
    screen.getByRole("alert");
    submit("New list", "weekend", "Create");
    screen.getByRole("alert");
    submit("New list", "Work", "Create");
    expect(current.starCollections?.map((c) => c.name)).toEqual(["Weekend", "Work"]);
    screen.getByRole("heading", { name: "Work" });
    expect(rows()).toEqual([]);

    fireEvent.click(button("Rename list"));
    submit("Rename list", "Weekend", "Save");
    screen.getByRole("alert");
    submit("Rename list", "Job", "Save");
    expect(current.starCollections?.[1].name).toBe("Job");

    fireEvent.click(button("Delete list"));
    const confirm = within(screen.getByRole("alertdialog"));
    expect(current.starCollections).toHaveLength(2);
    fireEvent.click(confirm.getByRole("button", { name: "Delete list" }));
    expect(current.starCollections?.map((c) => c.name)).toEqual(["Weekend"]);
    expect(rows()).toHaveLength(5);
  });

  it("assigns one repository or a selection to lists and stages", () => {
    render(<Harness initial={libraryState()} />);
    fireEvent.click(row("kept").getByRole("button", { name: "Lists for acme/kept" }));
    fireEvent.click(row("kept").getByRole("checkbox", { name: "Weekend" }));
    expect(current.starCollections?.[0].repoFullNames).toEqual(["acme/both", "acme/kept"]);
    fireEvent.change(row("old").getByRole("combobox"), { target: { value: "reference" } });
    expect(current.repoUsageStatus?.["acme/old"]).toBe("reference");

    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/starred" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select acme/old" }));
    const bar = within(screen.getByRole("toolbar", { name: "2 selected" }));
    fireEvent.click(bar.getByRole("button", { name: "Add to list" }));
    fireEvent.click(bar.getByRole("button", { name: "Weekend" }));
    fireEvent.change(bar.getByRole("combobox"), { target: { value: "want-to-try" } });
    expect(current.starCollections?.[0].repoFullNames).toHaveLength(4);
    expect(current.repoUsageStatus).toMatchObject({
      "acme/starred": "want-to-try",
      "acme/old": "want-to-try",
    });
  });

  it("never acts on selected rows that a filter hides", async () => {
    render(<Harness initial={libraryState()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all results" }));
    screen.getByRole("toolbar", { name: "5 selected" });
    search("lang:rust");
    await waitFor(() => screen.getByRole("toolbar", { name: "1 selected" }));
  });

  it("tags untagged repositories by rules, including GitHub-only stars", () => {
    render(<Harness initial={libraryState()} />);
    organize("Tag by rules");
    expect(screen.getByTestId("library-notice").textContent).toMatch(/^Added \d+ tags to \d+ repo/);
    expect(current.decisionAnnotations?.["acme/starred"]?.tags?.length).toBeGreaterThan(0);
    expect(current.decisions["acme/kept"].tags).toEqual(["agents"]);
  });

  it("shows AI progress, cancels, and reports a run that fell back to rules", async () => {
    const llm = {
      enabled: true,
      complete: ({ signal }: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) =>
          signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    } as unknown as LlmClient;
    const { unmount } = render(<Harness initial={libraryState()} llm={llm} />);
    organize("Tag with AI");
    await screen.findByText(/^Tagging 0 \/ \d+$/);
    fireEvent.click(button("Cancel"));
    await waitFor(() =>
      expect(screen.getByTestId("library-notice").textContent).toMatch(/^Stopped early\./),
    );
    unmount();

    render(<Harness initial={libraryState()} />);
    organize("Tag with AI");
    await waitFor(() =>
      expect(screen.getByTestId("library-notice").textContent).toMatch(/The rest used the built-in rules/),
    );
  });

  it("offers saving for GitHub-only stars, edits notes of every repo and retries a sync", () => {
    const onKeepStarredRepo = vi.fn();
    const onUpdateNote = vi.fn();
    const onRetryStarSync = vi.fn();
    const starSyncStatus: Record<string, StarSyncStatus> = {
      "acme/kept": "network_error",
      "acme/both": "synced",
    };
    render(
      <Harness
        initial={libraryState()}
        props={{ onKeepStarredRepo, onUpdateNote, onRetryStarSync, starSyncStatus }}
      />,
    );
    openRowMenu("starred");
    fireEvent.click(row("starred").getByRole("button", { name: "Save to Asterism" }));
    expect(onKeepStarredRepo).toHaveBeenCalledWith("acme/starred");
    expect(row("both").queryByText("Synced to GitHub")).toBeNull();
    fireEvent.click(row("kept").getByRole("button", { name: /retry/ }));
    expect(onRetryStarSync).toHaveBeenCalledWith("acme/kept");

    fireEvent.click(row("kept").getByRole("button", { name: "Edit note" }));
    fireEvent.change(row("kept").getByPlaceholderText(/short note/), { target: { value: "new" } });
    fireEvent.click(row("kept").getByRole("button", { name: "Remove tag agents" }));
    fireEvent.change(row("kept").getByRole("textbox", { name: "Add tag" }), {
      target: { value: "a, b" },
    });
    fireEvent.click(row("kept").getByRole("button", { name: "Save note" }));
    expect(onUpdateNote).toHaveBeenCalledWith("acme/kept", {
      note: { from: expect.any(String), to: "new" },
      tags: { from: ["agents"], to: ["a", "b"] },
    });

    fireEvent.click(row("starred").getByRole("button", { name: "Add note" }));
    fireEvent.change(row("starred").getByPlaceholderText(/short note/), { target: { value: "try" } });
    fireEvent.click(row("starred").getByRole("button", { name: "Save note" }));
    expect(onUpdateNote).toHaveBeenLastCalledWith("acme/starred", {
      note: { from: "", to: "try" },
    });
  });

  it("stays usable without write actions or the new slice fields", async () => {
    const { decisions, events, repos, summaries, briefs } = libraryState();
    render(
      <LibraryView
        slice={{ decisions, events, repos, summaries, briefs, me: "me" }}
        locale="en"
        activeSummaries={EMPTY}
        activeBriefs={EMPTY}
        onUndoDecision={noop}
        onUpdateNote={noop}
        onOpenDrawer={noop}
      />,
    );
    for (const name of ["New list", "Organize"]) {
      expect(button(name).hasAttribute("disabled"), name).toBe(true);
    }
    expect(row("kept").getByRole("combobox").hasAttribute("disabled")).toBe(true);
    search("is:stale");
    await waitFor(() => expect(rows()).toEqual(["acme/old"]));
    search("");
    openTab(/^Similar tools/);
    expect(screen.getAllByTestId("library-cluster")).toHaveLength(1);
    openTab(/^Releases/);
    expect(button("Scan for new releases").closest("fieldset")?.disabled).toBe(true);
    openTab(/^Skipped/);
    screen.getByText("skipped");
  });

  it("shows an empty state for an empty library in every locale", () => {
    const empty = { ...libraryState(), decisions: {}, events: [], repos: {} };
    for (const locale of SUPPORTED_LOCALES) {
      const { container } = render(<Harness initial={empty} props={{ locale }} />);
      expect(container.textContent).not.toContain("library.");
      expect(rows()).toEqual([]);
      cleanup();
    }
  });
});

describe("LibraryView releases, clusters and exports", () => {
  it("lists releases with versions, impact and link, and filters them", () => {
    const initial = libraryState();
    initial.releaseRadar = {
      lastCheckedAt: "2026-12-21T00:00:00Z",
      seen: { "acme/kept": { lastSeenTag: "v2.0.0", previousTag: "v1.0.0" } },
      items: [
        release("acme/kept", {
          tagName: "v2.0.0",
          impact: "major",
          hasBreakingChanges: true,
          excerpt: "Drops the old API",
        }),
        release("acme/both"),
      ],
    };
    render(<Harness initial={initial} />);
    openTab(/^Releases/);
    row("kept").getByText("v1.0.0");
    row("kept").getByText("v2.0.0");
    row("kept").getByText("Breaking");
    row("kept").getByText("Drops the old API");
    expect(row("kept").getByRole("link").getAttribute("href")).toBe(initial.releaseRadar.items[0].url);
    screen.getByText("1 repositories checked");
    const points = Array.from(
      document.querySelectorAll<HTMLElement>(".library-timeline-point"),
      (point) => point.dataset.major,
    );
    expect(points).toEqual(["true", "false"]);
    expect(document.querySelector("[data-star-chart]")).toBeNull();
    fireEvent.click(button("Breaking & major"));
    expect(rows()).toEqual(["acme/kept"]);
  });

  it("typesets code and bold in the release notes, and nothing else", () => {
    const initial = libraryState();
    initial.releaseRadar = {
      seen: {},
      items: [
        release("acme/kept", { excerpt: "Run `pnpm install`, **not** <b>npm</b>" }),
        release("acme/both"),
      ],
    };
    render(<Harness initial={initial} />);
    openTab(/^Releases/);
    const notes = row("kept").getByText("pnpm install").closest("p")!;
    expect(notes.innerHTML).toBe(
      'Run <code class="editorial-inline-code">pnpm install</code>, ' +
        '<strong class="font-semibold text-[var(--ink-primary)]">not</strong> &lt;b&gt;npm&lt;/b&gt;',
    );
    expect(notes.className).toContain("line-clamp-3");
    const empty = screen.getAllByTestId("library-release")[1].querySelector("p")!;
    expect(empty.textContent).toBeTruthy();
    expect(empty.children).toHaveLength(0);
  });

  it("scans on demand and explains a rate limit", async () => {
    // The scan sends several requests at once, so all of them wait for the same gate.
    let respond: () => void = noop;
    const gate = new Promise<void>((resolve) => (respond = resolve));
    const http: HttpPort = {
      request: async () => {
        await gate;
        return { status: 429, headers: { "x-ratelimit-remaining": "0" }, text: "rate limit" };
      },
    };
    render(<Harness initial={libraryState()} http={http} />);
    openTab(/^Releases/);
    screen.getByText("Not scanned yet");
    expect(document.querySelector('[data-star-chart="radar"]')).not.toBeNull();
    fireEvent.click(button("Scan for new releases"));
    await waitFor(() => expect(button("Scanning…").closest("fieldset")?.disabled).toBe(true));
    await act(async () => respond());
    await screen.findByText(/rate limit was reached/);
  });

  it("groups similar repositories and opens a member", () => {
    const onOpenRepo = vi.fn();
    render(<Harness initial={libraryState()} props={{ onOpenRepo }} />);
    openTab(/^Similar tools/);
    const cluster = within(screen.getByTestId("library-cluster"));
    cluster.getByText("9.0k");
    expect(cluster.queryByText("acme/starred")).toBeNull();
    fireEvent.click(cluster.getByRole("button", { name: "acme/both" }));
    expect(onOpenRepo).toHaveBeenCalledWith(expect.objectContaining({ fullName: "acme/both" }));
  });

  it("shows a star chart when nothing is similar", () => {
    render(<Harness initial={{ ...libraryState(), repos: {} }} />);
    openTab(/^Similar tools/);
    expect(document.querySelector('[data-star-chart="clusters"]')).not.toBeNull();
  });

  it("exports the visible saved repositories in every format", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    try {
      render(<Harness initial={libraryState()} />);
      search("has:note");
      await waitFor(() => expect(rows()).toEqual(["acme/kept"]));
      fireEvent.click(button("Export"));
      for (const name of ["Markdown digest", "Weekly signal digest", "Obsidian notes (one file)"]) {
        fireEvent.click(button(name));
      }
      const [digest, weekly, obsidian] = downloads.mock.calls.map(([options]) => options);
      expect(digest.content).toContain("acme/kept");
      expect(digest.content).not.toContain("acme/both");
      expect(weekly.filename).toMatch(/^asterism-weekly-.*\.md$/);
      expect(weekly.content).toContain("Asterism Weekly Signal Digest");
      expect(obsidian.content).toContain('<!-- file: acme__kept.md -->\n---\ntitle: "kept"');
      expect(obsidian.content).not.toContain("acme__both");

      fireEvent.click(button("Copy Awesome List snippet"));
      await screen.findByText("Copied");
      expect(writeText.mock.calls[0][0]).toContain("acme/kept");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
