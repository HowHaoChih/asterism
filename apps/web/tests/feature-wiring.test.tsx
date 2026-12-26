// @vitest-environment happy-dom
/** Features as the user reaches them: through the real App, lazily, and saved. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, Repo, TriageBrief } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  state: null as unknown,
  saved: [] as unknown[],
  requests: [] as string[],
  connected: false,
  respond: (_url: string) => ({ status: 500, headers: {}, text: "" }),
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => store.state,
      saveState: async (state: unknown) => {
        store.saved.push(state);
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => "", setSecret: async () => {} },
    http: {
      setBridgeState: () => {},
      request: async ({ url }: { url: string }) => {
        store.requests.push(url);
        return store.respond(url);
      },
    },
    bootstrap: async () => ({
      available: store.connected,
      detectedEnvVars: [],
      ollamaModels: [],
      hasGithubToken: store.connected,
      followConfig: null,
    }),
  }),
}));

const { App } = await import("../src/App");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { applyQuickCapture, MAX_EXPLORE_CAPTURES } = await import("../src/store/quickCapture");
const { validateAndNormalizeImportedState } = await import("../src/store/stateMigrations");
const { clearDemoDataForLive } = await import("../src/store/demoCleanup");
const { buildCurationActivity, buildPassportData, latestActivityDate } = await import(
  "../src/views/people/tasteProfile"
);
const { ReadmePreview, buildReadmeFallback } = await import("../src/components/ReadmePreview");
await preloadLazyViews();

const NOW = "2026-12-20T10:00:00.000Z";
const lastSaved = () => store.saved.at(-1) as AsterismState | undefined;
const rows = () => screen.getAllByTestId("repo-row").map((row) => row.dataset.repo);

function demo(patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  return { ...base, ...patch, config: { ...base.config, uiLanguage: "en", ...patch.config } };
}

function live(patch: Partial<AsterismState> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    repos: {},
    events: [],
    decisions: {},
    decisionAnnotations: undefined,
    trending: { repoNames: [], updatedAt: null },
    ...patch,
    config: { ...base.config, uiLanguage: "en", mode: "live", me: "me", ...patch.config },
  } as AsterismState;
}

beforeEach(() => {
  localStorage.clear();
  store.saved = [];
  store.requests = [];
  store.connected = false;
  store.respond = () => ({ status: 500, headers: {}, text: "" });
  store.state = demo();
});
afterEach(cleanup);

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}
const openTab = (tab: string) => fireEvent.click(screen.getByTestId(`nav-${tab}`));

async function capture(text: string, opts: { explore?: boolean; tags?: string; note?: string } = {}) {
  fireEvent.click(screen.getByTestId("open-quick-capture"));
  const dialog = await screen.findByTestId("quick-capture");
  fireEvent.change(within(dialog).getByLabelText("Text or links"), { target: { value: text } });
  if (opts.explore) fireEvent.click(within(dialog).getByRole("radio", { name: /Explore/ }));
  if (opts.tags) fireEvent.change(within(dialog).getByLabelText(/Tags for all/), { target: { value: opts.tags } });
  if (opts.note) fireEvent.change(within(dialog).getByLabelText(/note for all/), { target: { value: opts.note } });
  fireEvent.click(within(dialog).getByTestId("quick-capture-add"));
}

describe("Quick Capture", () => {
  it("saves into the library with tags and note, then reports and closes", async () => {
    await openApp();
    await capture("https://github.com/acme/rocket\nacme/boat", { tags: "ai, cli", note: "worth a look" });
    expect(screen.queryByTestId("quick-capture")).toBeNull();
    expect(screen.getByTestId("toast-region").textContent).toContain("Saved to Library: 2");
    await waitFor(() =>
      expect(lastSaved()?.decisions["acme/rocket"]).toMatchObject({
        decision: "keep",
        tags: ["ai", "cli"],
        note: "worth a look",
      }),
    );
    // Demo mode: nothing leaves the app.
    expect(store.requests.filter((url) => url.includes("acme"))).toEqual([]);
    openTab("library");
    expect((await screen.findAllByText(/rocket/)).length).toBeGreaterThan(0);
  });

  it("queues a repo in Explore until it is decided", async () => {
    await openApp();
    await capture("acme/rocket", { explore: true, note: "later" });
    expect(screen.getByTestId("toast-region").textContent).toContain("Trending");
    fireEvent.click(screen.getByRole("tab", { name: /Trending/ }));
    expect(rows()[0]).toBe("acme/rocket");
    // Unknown is not zero.
    expect(screen.getAllByTestId("repo-row")[0].textContent).toContain("–");
    await waitFor(() => expect(lastSaved()?.exploreCaptures).toEqual(["acme/rocket"]));
    expect(lastSaved()?.decisionAnnotations?.["acme/rocket"]?.note).toBe("later");

    fireEvent.keyDown(document.body, { key: "s" });
    await waitFor(() => expect(rows()).not.toContain("acme/rocket"));
    await waitFor(() =>
      expect(lastSaved()?.decisions["acme/rocket"]).toMatchObject({ decision: "keep", note: "later" }),
    );
  });

  it("opens from the palette, traps the focus and gives it back", async () => {
    await openApp();
    fireEvent.click(screen.getByTestId("open-command-palette"));
    fireEvent.click(await screen.findByRole("option", { name: /Quick capture/ }));
    const dialog = await screen.findByTestId("quick-capture");
    expect(document.activeElement).toBe(within(dialog).getByLabelText("Text or links"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape", isComposing: true });
    expect(screen.queryByTestId("quick-capture")).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByTestId("quick-capture")).toBeNull();
  });

  it("asks GitHub for the metadata of a captured repo only over a live connection", async () => {
    store.state = applyQuickCapture(
      live(),
      { fullNames: ["acme/base"], destination: "explore", tags: [], note: "" },
      NOW,
    ).state;
    store.connected = true;
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: /Trending/ }, { timeout: 10_000 }));
    await screen.findAllByTestId("repo-row");
    await capture("acme/rocket", { explore: true });
    await waitFor(() => expect(store.requests.some((url) => url.endsWith("/graphql"))).toBe(true));
    // The failed request changes nothing.
    expect(rows()[0]).toBe("acme/rocket");
  });
});

describe("applyQuickCapture", () => {
  const input = (patch: object = {}) => ({
    fullNames: ["acme/rocket"],
    destination: "library" as const,
    tags: [],
    note: "",
    ...patch,
  });

  it("leaves repos of the library alone, whatever the spelling", () => {
    const state = live({
      events: [{ login: "me", repo: "Acme/Rocket", starredAt: NOW, starsWhenSeen: null }],
    });
    const result = applyQuickCapture(state, input({ note: "x" }), NOW);
    expect(result).toMatchObject({ added: [], existing: ["acme/rocket"] });
    expect(result.state.decisions).toEqual({});
  });

  it("takes a skip back, and adds to notes and tags instead of replacing them", () => {
    const state = live({
      decisions: {
        "acme/rocket": {
          repo: "acme/rocket",
          decision: "skip",
          decidedAt: "2026-12-01T00:00:00Z",
          reason: "too heavy",
          note: "old",
          tags: ["CLI"],
        },
      },
    });
    const kept = applyQuickCapture(state, input({ note: "new", tags: ["cli", "ai"] }), NOW).state;
    expect(kept.decisions["acme/rocket"]).toMatchObject({
      decision: "keep",
      note: "old\nnew",
      tags: ["CLI", "ai"],
      decidedAt: NOW,
    });
    expect(kept.decisions["acme/rocket"].reason).toBeUndefined();

    const queued = applyQuickCapture(state, input({ destination: "explore" }), NOW).state;
    expect(queued.decisions["acme/rocket"]).toBeUndefined();
    expect(queued.exploreCaptures).toEqual(["acme/rocket"]);
    expect(queued.decisionAnnotations?.["acme/rocket"]).toMatchObject({ note: "old", tags: ["CLI"] });
  });

  it("queues once, stays within its limit and survives storage and leaving the demo", () => {
    const names = Array.from({ length: MAX_EXPLORE_CAPTURES + 5 }, (_, i) => `acme/r${i}`);
    const explore = { destination: "explore" as const };
    const first = applyQuickCapture(demo(), input({ ...explore, fullNames: names }), NOW).state;
    expect(first.exploreCaptures).toHaveLength(MAX_EXPLORE_CAPTURES);
    const again = applyQuickCapture(first, input({ ...explore, fullNames: ["ACME/R204"] }), NOW);
    expect(again).toMatchObject({ added: [], existing: ["acme/r204"] });

    const { state: small } = applyQuickCapture(demo(), input(explore), NOW);
    const stored = validateAndNormalizeImportedState(JSON.parse(JSON.stringify(small)));
    expect(JSON.stringify(stored)).toContain('"exploreCaptures":["acme/rocket"]');
    const cleared = clearDemoDataForLive(small);
    expect(cleared.exploreCaptures).toEqual(["acme/rocket"]);
    expect(cleared.repos["acme/rocket"]).toBeDefined();
  });
});

describe("list density", () => {
  it("is shared by Explore and Library and remembered", async () => {
    await openApp();
    const list = () => screen.getAllByTestId("repo-row")[0].closest("ul")!;
    expect(list().dataset.density).toBe("comfortable");
    fireEvent.click(screen.getByRole("radio", { name: "Compact" }));
    expect(list().dataset.density).toBe("compact");
    expect(localStorage.getItem("asterism:list-density")).toBe("compact");

    openTab("library");
    const toggle = await screen.findByTestId("list-density");
    expect(within(toggle).getByRole("radio", { name: "Compact" }).getAttribute("aria-checked")).toBe("true");
    expect(document.querySelector<HTMLElement>(".library-list")!.dataset.density).toBe("compact");
    fireEvent.keyDown(within(toggle).getByRole("radio", { name: "Compact" }), { key: "ArrowLeft" });
    expect(document.querySelector<HTMLElement>(".library-list")!.dataset.density).toBe("comfortable");
    openTab("explore");
    expect(list().dataset.density).toBe("comfortable");
    // The single switch that phones get instead.
    const phone = screen.getByRole("button", { name: "Compact" });
    fireEvent.click(phone);
    expect(phone.getAttribute("aria-pressed")).toBe("true");
    expect(list().dataset.density).toBe("compact");
  });
});

describe("focus triage", () => {
  it("stores the note as a note, not as the reason, and keeps earlier tags", async () => {
    await openApp();
    const [first] = rows();
    cleanup();
    store.state = demo({ decisionAnnotations: { [first!]: { note: "", tags: ["mine"] } } });
    await openApp();
    fireEvent.click(screen.getByTestId("open-zen-triage"));
    await screen.findByTestId("zen-triage");
    const repo = screen.getByTestId("zen-card").dataset.repo!;
    expect(repo).toBe(first);
    const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });
    press("n");
    fireEvent.change(screen.getByRole("textbox", { name: "Personal note" }), {
      target: { value: "try it" },
    });
    press("Escape");
    press("s");
    await waitFor(() =>
      expect(lastSaved()?.decisions[repo]).toMatchObject({
        decision: "keep",
        note: "try it",
        tags: ["mine"],
      }),
    );
    expect(lastSaved()?.decisions[repo].reason).toBeUndefined();
  });

  it("lists F in the shortcut sheet, only where it works", async () => {
    await openApp();
    fireEvent.keyDown(document.body, { key: "?" });
    expect(within(screen.getByRole("dialog")).getByText("Focus")).toBeTruthy();
    fireEvent.keyDown(document.body, { key: "?" });
    openTab("settings");
    fireEvent.keyDown(document.body, { key: "?" });
    expect(screen.queryByText("Focus")).toBeNull();
  });
});

describe("taste profile", () => {
  it("shows the heatmap and opens the passport with the library's numbers", async () => {
    await openApp();
    openTab("people");
    fireEvent.click(await screen.findByRole("tab", { name: /Taste/ }));
    const card = screen.getByTestId("curation-momentum-card");
    // The snapshot does not age: its activity is on the map whatever today is.
    expect(card.querySelectorAll('[role="gridcell"]')).toHaveLength(84);
    screen.getByTestId("open-taste-passport").focus();
    fireEvent.click(screen.getByTestId("open-taste-passport"));
    const dialog = await screen.findByRole(
      "dialog",
      { name: "Open-Source Taste Passport" },
      { timeout: 10_000 },
    );
    const svg = decodeURIComponent(dialog.querySelector("img")!.getAttribute("src")!);
    expect(svg).toContain("<svg");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-taste-passport"));
  });

  it("renders the empty heatmap for a new account", async () => {
    store.state = live();
    render(<App />);
    fireEvent.click(await screen.findByTestId("nav-people", {}, { timeout: 10_000 }));
    fireEvent.click(await screen.findByRole("tab", { name: /Taste/ }));
    expect(screen.getByTestId("curation-momentum-card")).toBeTruthy();
  });

  const repo = (fullName: string, language = "Rust"): Repo => ({
    fullName,
    language,
    description: "",
    stars: 5,
    topics: [],
    createdAt: NOW,
    pushedAt: NOW,
    archived: false,
    htmlUrl: "",
  });
  const events = [
    { login: "Me", repo: "a/one", starredAt: "2026-12-03T00:00:00Z", starsWhenSeen: null },
    { login: "me", repo: "a/two", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: null },
    { login: "ada", repo: "a/three", starredAt: "2026-12-05T00:00:00Z", starsWhenSeen: null },
  ];
  const decisions = {
    "a/one": { repo: "a/one", decision: "keep" as const, decidedAt: "2026-12-03T09:00:00Z" },
    "a/four": { repo: "a/four", decision: "skip" as const, decidedAt: "2026-12-04T09:00:00Z" },
  };

  it("counts a repo saved and starred on one day once, and nobody else's stars", () => {
    const kinds = buildCurationActivity({ me: "me", events, decisions }).map((event) => event.kind);
    expect(kinds).toEqual(["keep", "skip", "star"]);
    expect(buildCurationActivity({ me: "", events, decisions })).toHaveLength(2);
    expect(latestActivityDate({ events, decisions })?.toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(latestActivityDate({ events: [], decisions: {} })).toBeUndefined();
  });

  it("builds the passport from real numbers and followed people only", () => {
    const data = buildPassportData({
      me: "me",
      events,
      decisions,
      repos: { "a/one": repo("a/one"), "a/two": repo("a/two", "") },
      fingerprint: { languages: [{ label: "Rust", count: 1, ratio: 0.5 }], topics: [] },
      tastemakers: [{ login: "Ada" }],
      affinities: [
        { login: "stranger", shared: 9, total: 9, score: 9 },
        { login: "ada", shared: 2, total: 9, score: 4 },
      ] as never,
      githubLogin: "",
    });
    expect(data).toMatchObject({ totalStars: 2, totalCurators: 1, handle: undefined });
    expect(data.topLanguages[0]).toMatchObject({ name: "Rust", percentage: 50 });
    expect(data.topCurators).toEqual([{ login: "ada", sharedStars: 2 }]);
    expect(data.earliestGems!.map((gem) => gem.fullName)).toEqual(["a/two", "a/one"]);
  });
});

describe("README preview", () => {
  const repo: Repo = {
    fullName: "acme/rocket",
    description: "Launches things",
    language: "Rust",
    stars: 5,
    topics: [],
    createdAt: NOW,
    pushedAt: NOW,
    archived: false,
    htmlUrl: "https://github.com/acme/rocket",
  };
  const brief = { oneLiner: "One line", highlights: ["Fast", " "] } as unknown as TriageBrief;
  const toggle = () => screen.getByTestId("drawer-readme-toggle");

  it("is folded in the drawer and requests nothing in demo mode, even when opened", async () => {
    await openApp();
    fireEvent.click(document.querySelector("[data-row-open]")!);
    await waitFor(() => expect(toggle().getAttribute("aria-expanded")).toBe("false"));
    expect(screen.queryByRole("region", { name: "README content" })).toBeNull();
    fireEvent.click(toggle());
    const region = screen.getByRole("region", { name: "README content" });
    expect(region.textContent).toContain("GitHub is not connected");
    await act(async () => {});
    expect(store.requests.filter((url) => url.includes("/readme"))).toEqual([]);
  });

  it("loads on the first opening only, and copies code", async () => {
    const load = vi.fn(async () => "# Rocket\n\n```sh\nnpm i rocket\n```");
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<ReadmePreview repo={repo} brief={brief} locale="en" onLoadReadme={load} />);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(toggle());
    // Below the page's own headings.
    expect(await screen.findByRole("heading", { level: 4, name: "Rocket" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("npm i rocket"));
    fireEvent.click(toggle());
    fireEvent.click(toggle());
    expect(load).toHaveBeenCalledExactlyOnceWith("acme/rocket");
  });

  it("falls back to what is known, and tries again on request", async () => {
    const load = vi.fn<(name: string) => Promise<string | null>>().mockRejectedValueOnce(new Error("x"));
    load.mockResolvedValue("Full text");
    render(<ReadmePreview repo={repo} brief={brief} locale="en" onLoadReadme={load} />);
    fireEvent.click(toggle());
    expect(await screen.findByText("Launches things")).toBeTruthy();
    expect(screen.getByText("Fast")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Full text")).toBeTruthy();
    expect(buildReadmeFallback({ ...repo, description: "" }, null)).toBe("");
  });

  it("reads the README over the live connection through the App", async () => {
    store.connected = true;
    store.state = live({
      repos: { "acme/rocket": repo },
      trending: { repoNames: ["acme/rocket"], updatedAt: NOW },
      exploreCaptures: ["acme/rocket"],
    });
    store.respond = (url) =>
      url.endsWith("/readme")
        ? {
            status: 200,
            headers: {},
            text: JSON.stringify({ content: btoa("Hello from the README"), encoding: "base64" }),
          }
        : { status: 500, headers: {}, text: "" };
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: /Trending/ }, { timeout: 10_000 }));
    await screen.findAllByTestId("repo-row");
    fireEvent.click(document.querySelector("[data-row-open]")!);
    fireEvent.click(await screen.findByTestId("drawer-readme-toggle"));
    expect(await screen.findByText("Hello from the README", {}, { timeout: 10_000 })).toBeTruthy();
  });
});

/** The options shown for a query, and the letters set in bold in the first one. */
async function searchPalette(query: string) {
  if (!screen.queryByTestId("command-palette")) {
    fireEvent.click(screen.getByTestId("open-command-palette"));
  }
  const palette = await screen.findByTestId("command-palette");
  fireEvent.change(within(palette).getByRole("combobox"), { target: { value: query } });
  const options = within(palette).queryAllByRole("option");
  return {
    keys: options.map((option) => option.dataset.key),
    marked: Array.from(options[0]?.querySelectorAll("mark") ?? [], (mark) => mark.textContent),
    choose: () => fireEvent.click(options[0]!),
  };
}
const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });

describe("command palette abbreviations", () => {
  it("finds the studios by their initials, in bold, and opens them", async () => {
    await openApp();
    const zen = await searchPalette("zft");
    expect(zen.keys[0]).toBe("zen");
    expect(zen.marked).toEqual(["Z", "F", "T"]);
    zen.choose();
    expect(await screen.findByTestId("zen-triage")).toBeTruthy();
    escape();

    const passport = await searchPalette("tp");
    expect(passport.keys[0]).toBe("passport");
    expect(passport.marked).toEqual(["T", "P"]);
    passport.choose();
    expect(await screen.findByRole("dialog", { name: "Open-Source Taste Passport" })).toBeTruthy();
    escape();
    // Asked for once: coming back to the view does not open it again.
    openTab("explore");
    openTab("people");
    expect(screen.queryByRole("dialog")).toBeNull();

    const pack = await searchPalette("cp");
    expect(pack.keys[0]).toBe("pack");
    expect(pack.marked).toEqual(["C", "P"]);
    pack.choose();
    expect(await screen.findByTestId("collection-pack-dialog")).toBeTruthy();
  });

  it("lists the studios without a query", async () => {
    await openApp();
    expect((await searchPalette("")).keys).toEqual(expect.arrayContaining(["zen", "passport", "pack"]));
  });

  it("finds repositories by abbreviation and still needs every full word", async () => {
    store.state = demo({
      repos: {
        ...demo().repos,
        "acme/quick-xylo-jam": {
          ...Object.values(demo().repos)[0]!,
          fullName: "acme/quick-xylo-jam",
        },
      },
    });
    await openApp();
    const found = await searchPalette("qxj");
    expect(found.keys[0]).toBe("repo:acme/quick-xylo-jam");
    expect(found.marked).toEqual(["q", "x", "j"]);
    expect((await searchPalette("quick-xylo")).marked).toEqual(["quick-xylo"]);
    expect((await searchPalette("qxj zzz")).keys).toEqual([]);
  });
});

describe("Collection Pack", () => {
  const preview = () => screen.getByTestId("collection-pack-export-preview").textContent!;

  it("exports the current view of the library without private notes", async () => {
    await openApp();
    await capture("acme/rocket", { note: "my secret opinion", tags: "hush" });
    openTab("library");
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "rocket" } });
    await waitFor(() => expect(document.querySelectorAll(".library-row")).toHaveLength(1));
    fireEvent.click(screen.getByTestId("library-export"));
    fireEvent.click(await screen.findByTestId("library-collection-pack"));
    await screen.findByTestId("collection-pack-dialog");
    const bundle = JSON.parse(preview());
    expect(bundle.schema).toBe("asterism.pack.v1");
    expect(bundle.items.map((item: { fullName: string }) => item.fullName)).toEqual(["acme/rocket"]);
    expect(preview()).not.toMatch(/secret|hush/);
    fireEvent.click(screen.getByRole("radio", { name: "Markdown" }));
    expect(preview()).toContain("[acme/rocket](https://github.com/acme/rocket)");
  });

  it("imports only new repositories, with their description, then reports and closes", async () => {
    await openApp();
    await capture("acme/rocket", { note: "mine" });
    (await searchPalette("cp")).choose();
    const dialog = await screen.findByTestId("collection-pack-dialog");
    fireEvent.click(within(dialog).getByRole("tab", { name: "Import" }));
    const input = within(dialog).getByLabelText("Paste a pack JSON");
    fireEvent.change(input, { target: { value: "{" } });
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    const items = [
      { fullName: "ACME/Rocket", description: "other" },
      { fullName: "acme/boat", description: "Floats", language: "Rust", topics: ["sea"] },
      { fullName: "acme/BOAT" },
      { fullName: "not a repo" },
    ];
    fireEvent.change(input, {
      target: { value: JSON.stringify({ schema: "asterism.pack.v1", title: "x", items }) },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm import" }));
    await waitFor(() => expect(screen.queryByTestId("collection-pack-dialog")).toBeNull());
    expect(screen.getByTestId("toast-region").textContent).toContain("Saved to Library: 1");
    await waitFor(() => expect(lastSaved()?.decisions["acme/boat"]?.decision).toBe("keep"));
    expect(lastSaved()?.repos["acme/boat"]).toMatchObject({
      description: "Floats",
      language: "Rust",
      topics: ["sea"],
    });
    expect(lastSaved()?.decisions["acme/rocket"]?.note).toBe("mine");
    expect(lastSaved()?.decisions["ACME/Rocket"]).toBeUndefined();
    expect(store.requests.filter((url) => url.includes("acme"))).toEqual([]);
  });
});

describe("overlapping groups in the Cleanup Studio", () => {
  const twin = (fullName: string, stars: number): Repo => ({
    fullName,
    description: "Terminal multiplexer with panes, sessions and window layouts",
    language: "Rust",
    stars,
    topics: ["terminal", "multiplexer", "tmux"],
    createdAt: NOW,
    pushedAt: NOW,
    archived: false,
    htmlUrl: `https://github.com/${fullName}`,
  });
  const library = (...repos: Repo[]) =>
    live({
      repos: Object.fromEntries(repos.map((repo) => [repo.fullName, repo])),
      events: repos.map((repo) => ({
        login: "me",
        repo: repo.fullName,
        starredAt: NOW,
        starsWhenSeen: null,
      })),
    });
  async function openOverlaps() {
    render(<App />);
    fireEvent.click(await screen.findByTestId("nav-library", {}, { timeout: 10_000 }));
    fireEvent.click(await screen.findByTestId("library-organize"));
    fireEvent.click(screen.getByTestId("library-cleanup"));
    fireEvent.click(await screen.findByTestId("cleanup-category-overlap"));
    await screen.findByTestId("overlap-clusters-panel");
  }

  it("compares, dismisses and restores a group, and opens a repository", async () => {
    store.state = library(twin("acme/panes", 50), twin("acme/splits", 900));
    await openOverlaps();
    expect(screen.getAllByTestId("overlap-member")).toHaveLength(2);
    fireEvent.click(screen.getByTestId("overlap-compare"));
    const compare = await screen.findByTestId("library-compare-dialog");
    expect(within(compare).getAllByRole("columnheader")).toHaveLength(2);
    escape();
    expect(screen.queryByTestId("library-compare-dialog")).toBeNull();
    expect(screen.getByTestId("library-cleanup-dialog")).toBeTruthy();

    fireEvent.click(screen.getByTestId("overlap-dismiss"));
    expect(screen.getByTestId("overlap-clusters-empty")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("cleanup-status"));
    fireEvent.click(screen.getByRole("button", { name: /^Undo/ }));
    expect(screen.getAllByTestId("overlap-cluster")).toHaveLength(1);

    fireEvent.click(screen.getAllByTestId("overlap-repo")[0]!);
    expect(screen.queryByTestId("library-cleanup-dialog")).toBeNull();
    expect((await screen.findByTestId("triage-drawer")).dataset.repo).toBe("acme/splits");
  });

  it("says so when nothing overlaps", async () => {
    const other = { description: "Recipe calculator", language: "Go", topics: ["cooking"] };
    store.state = library(twin("acme/panes", 50), { ...twin("acme/soup", 5), ...other });
    await openOverlaps();
    expect(screen.getByTestId("overlap-clusters-empty")).toBeTruthy();
  });
});

describe("newsletter from the weekly brief", () => {
  it("publishes the picks of the week and returns to the brief", async () => {
    await openApp();
    fireEvent.click(screen.getByTestId("open-weekly-digest"));
    const digest = await screen.findByTestId("weekly-digest");
    within(digest).getByTestId("open-newsletter-studio").focus();
    fireEvent.click(within(digest).getByTestId("open-newsletter-studio"));
    const studio = await screen.findByTestId("newsletter-studio-dialog");
    const markdown = within(studio).getByTestId("newsletter-studio-code").textContent!;
    const [first] = markdown.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+/)!;
    expect(digest.textContent).toContain(first.split("/").at(-1)!);
    expect(markdown).not.toContain("AI highlight");
    fireEvent.click(within(studio).getByRole("tab", { name: "Email HTML" }));
    expect(within(studio).getByTestId("newsletter-studio-code").textContent).toContain("<table");
    escape();
    expect(screen.queryByTestId("newsletter-studio-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-newsletter-studio"));
  });
});
