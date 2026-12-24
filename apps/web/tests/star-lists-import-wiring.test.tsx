// @vitest-environment happy-dom
/** The Star Lists import from the library's import dialog to the store and to GitHub. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type GithubListsFetchResult,
  type HttpRequest,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TOKEN = "t0ken-of-the-reader";
const env = vi.hoisted(() => ({
  state: null as unknown,
  saved: null as unknown,
  token: "",
  request: null as unknown as (req: HttpRequest) => Promise<unknown>,
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async (state: unknown) => {
        env.saved = state;
      },
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: { getSecret: async () => env.token, setSecret: async () => {} },
    http: { setBridgeState: () => {}, request: (req: HttpRequest) => env.request(req) },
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
const { ensureLocaleLoaded } = await import("../src/i18n");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { getStarListsReader, publishStarListsReader } = await import("../src/store/githubStarListsReader");
const { blankRepo } = await import("../src/store/quickCapture");
const { applyBookmarkImport } = await import("../src/store/bookmarkImport");
const { starListsFetchOutcome, starListsImportToast } = await import("../src/views/library/StarListsImportHost");
await preloadLazyViews();

function appState(patch: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "reader", uiLanguage: "en", tastemakers: [], ...patch },
    repos: { "Acme/Known": blankRepo("Acme/Known") },
    events: [],
    decisions: {
      "Acme/Known": { repo: "Acme/Known", decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: "mine", tags: ["daily"] },
      "acme/skipped": { repo: "acme/skipped", decision: "skip", decidedAt: "2026-12-01T00:00:00Z", tags: ["later"] },
    },
    starCollections: [],
  } as unknown as AsterismState;
}

const members = (...repos: Array<[name: string, archived?: boolean]>) => ({
  totalCount: repos.length,
  nodes: repos.map(([nameWithOwner, isArchived = false]) => ({ id: `R_${nameWithOwner}`, nameWithOwner, isArchived })),
  pageInfo: { hasNextPage: false },
});
const LISTS = {
  data: {
    viewer: {
      lists: {
        totalCount: 2,
        nodes: [
          { id: "A", name: "🚀 AI Tools", isPrivate: true, items: members(["acme/known"], ["octo/new"], ["octo/old", true]) },
          { id: "B", name: "Later", items: members(["octo/new"], ["acme/skipped"]) },
        ],
        pageInfo: { hasNextPage: false },
      },
    },
  },
};

const requests: HttpRequest[] = [];
let reply: { status: number; body: unknown };
beforeEach(async () => {
  await ensureLocaleLoaded("en");
  env.state = appState();
  env.saved = null;
  env.token = TOKEN;
  requests.length = 0;
  reply = { status: 200, body: LISTS };
  env.request = async (req) => {
    requests.push(req);
    return { status: reply.status, headers: {}, text: JSON.stringify(reply.body) };
  };
});
afterEach(() => {
  cleanup();
  publishStarListsReader(null);
  vi.restoreAllMocks();
});

const listQueries = () => requests.filter((req) => req.body?.includes("viewer"));
async function openImport() {
  render(<App />);
  fireEvent.click(await screen.findByTestId("nav-library"));
  fireEvent.click(await screen.findByRole("button", { name: "Import stars" }));
  fireEvent.click(screen.getByTestId("library-import-star-lists"));
  const dialog = await screen.findByTestId("star-lists-dialog");
  expect(screen.queryByTestId("library-import-dialog")).toBeNull();
  return within(dialog);
}
const savedDecisions = () => (env.saved as AsterismState | null)?.decisions ?? {};

describe("Star Lists import in the app", () => {
  it("reads the lists of the account on request, saves them and names nobody's token", async () => {
    const log = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level));
    const dialog = await openImport();
    await waitFor(() => expect(getStarListsReader()).not.toBeNull());
    expect(listQueries()).toEqual([]);
    fireEvent.click(await dialog.findByTestId("star-lists-fetch"));
    await dialog.findByTestId("star-lists-preview");

    expect(listQueries()).toHaveLength(1);
    expect(listQueries()[0]).toMatchObject({
      url: "https://api.github.com/graphql",
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(listQueries()[0].body).not.toContain("mutation");
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(log.flatMap((spy) => spy.mock.calls))).not.toContain(TOKEN);
    expect(dialog.getByTestId("star-lists-notes").textContent).toContain("Archived repositories skipped: 1");

    fireEvent.click(dialog.getByTestId("star-lists-confirm"));
    await waitFor(() => expect(screen.queryByTestId("star-lists-dialog")).toBeNull());
    expect(screen.getByTestId("toast-region").textContent).toContain("Repositories added from your star lists: 2");
    await waitFor(() => expect(savedDecisions()["octo/new"]).toBeDefined(), { timeout: 5_000 });
    expect(savedDecisions()["octo/new"]).toMatchObject({ decision: "keep", tags: ["ai-tools", "later"] });
    // The note, the own tags and the spelling of the library stay.
    expect(savedDecisions()["Acme/Known"]).toMatchObject({ note: "mine", tags: ["daily", "ai-tools"] });
    // Picked by hand, so the old skip no longer holds.
    expect(savedDecisions()["acme/skipped"]).toMatchObject({ decision: "keep", tags: ["later"] });
    expect(Object.keys(savedDecisions())).toHaveLength(3);
    expect(requests.every((req) => new URL(req.url).hostname === "api.github.com")).toBe(true);
  });

  it("explains a refusal in its own words", async () => {
    reply = { status: 200, body: { data: null, errors: [{ type: "INSUFFICIENT_SCOPES", message: "internal detail" }] } };
    const dialog = await openImport();
    fireEvent.click(await dialog.findByTestId("star-lists-fetch"));
    expect((await dialog.findByRole("alert")).textContent).toContain("This token may not read your lists");
    expect(document.body.textContent).not.toContain("internal detail");
  });

  it.each([
    ["in demo mode", { mode: "demo" as const }, TOKEN],
    ["without a token", {}, ""],
  ])("never asks GitHub %s; pasting works all the same", async (_name, config, token) => {
    env.state = appState(config);
    env.token = token;
    const dialog = await openImport();
    expect(dialog.queryByTestId("star-lists-fetch")).toBeNull();
    expect(getStarListsReader()).toBeNull();
    const before = requests.length;
    fireEvent.change(dialog.getByTestId("star-lists-paste"), { target: { value: "## Dev Tools\n- octo/pasted" } });
    fireEvent.click(dialog.getByTestId("star-lists-parse"));
    fireEvent.click(dialog.getByTestId("star-lists-confirm"));
    await waitFor(() => expect(savedDecisions()["octo/pasted"]).toMatchObject({ tags: ["dev-tools"] }), { timeout: 5_000 });
    expect(requests).toHaveLength(before);
  });
});

describe("collections from Star Lists", () => {
  const OLD = "2026-12-01T00:00:00Z";
  const withCollection = () => ({
    ...appState(),
    starCollections: [
      { id: "col-1", name: "ai tools", icon: "🤖", createdAt: OLD, repoFullNames: ["own/kept", "acme/Known"] },
      { id: "col-2", name: "Untouched", createdAt: OLD, repoFullNames: ["own/kept"] },
    ],
  });
  const collections = () => (env.saved as AsterismState | null)?.starCollections ?? [];

  it("fills the one with the same name, creates the others and says so", async () => {
    env.state = withCollection();
    const dialog = await openImport();
    fireEvent.change(dialog.getByTestId("star-lists-paste"), {
      target: { value: "## AI Tools\n- acme/known\n- octo/new\n\n## Later\n- octo/new\n- acme/skipped" },
    });
    fireEvent.click(dialog.getByTestId("star-lists-parse"));
    fireEvent.click(dialog.getByTestId("star-lists-apply-collections"));
    expect(dialog.getAllByTestId("star-lists-collection-status").map((el) => el.textContent)).toEqual([
      "Existing list. To add: 1. Already there: 1",
      "New list. Repositories: 2",
    ]);
    fireEvent.click(dialog.getByTestId("star-lists-confirm"));
    await waitFor(() => expect(collections()).toHaveLength(3), { timeout: 5_000 });

    expect(collections()[0]).toMatchObject({
      id: "col-1",
      name: "ai tools",
      icon: "🤖",
      repoFullNames: ["own/kept", "acme/Known", "octo/new"],
    });
    expect(collections()[1]).toEqual(withCollection().starCollections[1]);
    expect(collections()[2]).toMatchObject({ name: "Later", repoFullNames: ["octo/new", "acme/skipped"] });
    expect(savedDecisions()["octo/new"]).toMatchObject({ decision: "keep", tags: ["ai-tools", "later"] });
    const toast = screen.getByTestId("toast-region").textContent;
    expect(toast).toContain("Custom lists created: 1");
    expect(toast).toContain("Custom lists updated: 1");
  });

  it("leaves collections alone by default", async () => {
    env.state = withCollection();
    const dialog = await openImport();
    fireEvent.change(dialog.getByTestId("star-lists-paste"), { target: { value: "## AI Tools\n- octo/new" } });
    fireEvent.click(dialog.getByTestId("star-lists-parse"));
    fireEvent.click(dialog.getByTestId("star-lists-confirm"));
    await waitFor(() => expect(savedDecisions()["octo/new"]).toBeDefined(), { timeout: 5_000 });
    expect(collections()).toEqual(withCollection().starCollections);
  });

  it("changes nothing when it is applied twice, and no decision for a member alone", () => {
    const state = {
      ...withCollection(),
      events: [{ login: "reader", repo: "acme/skipped", starredAt: OLD }],
    } as unknown as AsterismState;
    const additions = [{ name: "AI Tools", repoFullNames: ["acme/skipped", "ACME/KNOWN"] }];
    const once = applyBookmarkImport(state, [], "2026-12-24T00:00:00Z", additions, ["new"]);
    expect(once.stats).toMatchObject({ addedRepos: 0, updatedRepos: 0, newCollections: 0 });
    expect(once.state.decisions).toEqual(state.decisions);
    expect(once.state.starCollections![0].repoFullNames).toEqual(["own/kept", "acme/Known", "acme/skipped"]);
    const twice = applyBookmarkImport(once.state, [], "2026-12-25T00:00:00Z", additions, ["new"]);
    expect(twice.state.starCollections).toEqual(once.state.starCollections);
  });

  it("has a message for lists alone in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const none = starListsImportToast(locale, { addedRepos: 0, updatedRepos: 0 });
      const text = starListsImportToast(locale, {
        addedRepos: 0,
        updatedRepos: 0,
        newCollections: 3,
        updatedCollections: 2,
      });
      expect(text).toMatch(/3.*2/);
      expect(text).not.toContain(none);
    }
  });
});

describe("outcome of a fetch", () => {
  const fetched = (patch: Partial<GithubListsFetchResult>): GithubListsFetchResult => ({
    ok: true,
    lists: [],
    complete: true,
    cancelled: false,
    warnings: [],
    ...patch,
  });
  const list = { id: "A", name: "AI", description: "", isPrivate: false, repoFullNames: ["o/a"] };

  it("tells an account without lists from a failure", () => {
    expect(starListsFetchOutcome(fetched({}), [])).toEqual({ ok: false, problem: "no_lists" });
    expect(starListsFetchOutcome(fetched({ complete: false }), [])).toEqual({ ok: false, problem: "failed" });
    expect(
      starListsFetchOutcome(fetched({ complete: false, error: { code: "rate_limit", message: "x" } }), []),
    ).toEqual({ ok: false, problem: "rate_limit" });
  });

  it("keeps what was read before it stopped, and marks it", () => {
    const outcome = starListsFetchOutcome(
      fetched({
        ok: false,
        complete: false,
        lists: [list],
        error: { code: "network_error", message: "x" },
        warnings: [{ code: "incomplete_remote", message: "x", list: "AI" }],
      }),
      [{ fullName: "O/A" }],
    );
    expect(outcome).toMatchObject({
      ok: true,
      partial: true,
      result: { lists: [{ incomplete: true }], inLibraryCount: 1 },
    });
  });

  it("has a message for every result in every language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const texts = [
        [3, 0],
        [0, 2],
        [3, 2],
        [0, 0],
      ].map(([addedRepos, updatedRepos]) => starListsImportToast(locale, { addedRepos, updatedRepos }));
      expect(new Set(texts).size).toBe(4);
      expect(texts[2]).toMatch(/3.*2/);
    }
  });
});
