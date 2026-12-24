// @vitest-environment happy-dom
/** Taste Twin from the button in the taste tab to the library, GitHub and the reading queue. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { AsterismState, HttpRequest, Repo, SupportedLocale } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  state: null as unknown,
  token: "",
  request: null as unknown as (req: HttpRequest) => Promise<unknown>,
}));

vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async () => {},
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
const { readReadingQueue } = await import("../src/lib/readingQueue");
const { publishLibrarySource } = await import("../src/store/librarySource");
const { getPublicStarsReader, publishPublicStarsReader } = await import("../src/store/publicStars");
const { blankRepo } = await import("../src/store/quickCapture");
const { PeopleView } = await import("../src/views/PeopleView");
const { tasteTwinCurators, tasteTwinLibrary } = await import("../src/views/people/TasteTwinHost");
const { usePeopleViewSlice } = await import("../src/views/viewSlices");
await preloadLazyViews();

const NOTE = "ask Dana before publishing";
const noop = () => undefined;
const at = (day: number) => new Date(Date.UTC(2026, 0, day)).toISOString();
const repo = (fullName: string, topics: string[]): Repo => ({ ...blankRepo(fullName), topics, stars: 100 });
const REPOS = [
  repo("acme/engine", ["inference"]),
  repo("acme/kept", ["inference"]),
  repo("glow/shade", ["shaders"]),
  repo("glow/light", ["shaders"]),
];
const star = (login: string, name: string, day: number) => ({ login, repo: name, starredAt: at(day), starsWhenSeen: 1 });

/** The reader starred one project and only kept another one; two curators know the shaders. */
function liveState(patch: Partial<AsterismState["config"]> = {}): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: {
      ...base.config,
      mode: "live",
      me: "reader",
      uiLanguage: "en",
      tastemakers: [{ login: "Twin", note: "", weight: 1 }],
      excludedPeople: {},
      excludedTastemakers: [],
      ...patch,
    },
    repos: Object.fromEntries(REPOS.map((item) => [item.fullName, item])),
    events: [
      star("Reader", "acme/engine", 1),
      star("Twin", "acme/engine", 2),
      star("Twin", "glow/shade", 3),
      star("Twin", "glow/light", 4),
      star("twin", "GLOW/light", 5),
      star("ada", "glow/shade", 6),
      star("ada", "glow/light", 7),
    ],
    decisions: {
      "acme/kept": { repo: "acme/kept", decision: "keep", decidedAt: at(8), note: NOTE, tags: ["private-tag"] },
    },
  } as unknown as AsterismState;
}

function People({
  state,
  locale,
  onAdd,
}: {
  state: AsterismState;
  locale: SupportedLocale;
  onAdd: (login: string, note: string) => boolean;
}) {
  return (
    <PeopleView
      slice={usePeopleViewSlice(state)}
      locale={locale}
      affinities={[]}
      reflecting={false}
      onAddTastemaker={onAdd}
      onRemoveTastemaker={noop}
      onUpdateWeight={noop}
      onDismissSuggestion={noop}
      onRestoreExcluded={noop}
      onRefreshTasteMemory={noop}
      onTogglePreference={noop}
      onAddPreference={noop}
      onRemovePreference={noop}
    />
  );
}

function showTaste(state = liveState(), locale: SupportedLocale = "en") {
  const onAdd = vi.fn(() => true);
  publishLibrarySource(state);
  render(<People state={state} locale={locale} onAdd={onAdd} />);
  fireEvent.click(screen.getAllByRole("tab")[2]!);
  return onAdd;
}
async function openTwin() {
  const opener = screen.getByTestId("open-taste-twin");
  opener.focus();
  fireEvent.click(opener);
  return within(await screen.findByTestId("taste-twin-dialog"));
}
const compare = () => fireEvent.click(screen.getByTestId("taste-twin-compare"));

const requests: HttpRequest[] = [];
beforeEach(() => {
  localStorage.clear();
  requests.length = 0;
  env.token = "";
  env.request = async (req) => {
    requests.push(req);
    return { status: 500, headers: {}, text: "" };
  };
  publishPublicStarsReader(null);
});
afterEach(cleanup);

describe("taste twin in the taste tab", () => {
  it("compares the library with a synced curator", async () => {
    showTaste();
    const dialog = await openTwin();
    expect(dialog.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "@Twin (3 stars)",
      "@ada (2 stars)",
    ]);
    compare();
    expect(dialog.getByRole("heading", { name: "@reader × @Twin" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("tab", { name: /^Only yours/ }));
    expect(dialog.getByTestId("taste-twin-repo").textContent).toContain("Kept locally");
    // Notes and tags do not even reach the dialog.
    for (const tab of dialog.getAllByRole("tab")) {
      fireEvent.click(tab);
      expect(document.body.textContent).not.toContain(NOTE);
      expect(screen.getByTestId("taste-twin-dialog").textContent).not.toContain("private-tag");
    }
  });

  it("follows a suggested curator and queues a project", async () => {
    const onAdd = showTaste();
    const dialog = await openTwin();
    compare();
    // Twin is followed already.
    expect(dialog.getAllByTestId("taste-twin-follow").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Follow: @ada",
    ]);
    fireEvent.click(dialog.getByTestId("taste-twin-follow"));
    expect(onAdd).toHaveBeenCalledWith("ada", "Taste Twin", 1);
    const button = dialog.getAllByTestId("taste-twin-queue")[0]!;
    fireEvent.click(button);
    expect(button.textContent).toBe("Added");
    expect(readReadingQueue().map((item) => item.fullName)).toEqual(["glow/light"]);
  });

  it("returns the focus to its button, which only exists in the taste tab", async () => {
    showTaste();
    await openTwin();
    fireEvent.keyDown(screen.getByTestId("taste-twin-dialog"), { key: "Escape" });
    expect(screen.queryByTestId("taste-twin-dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("open-taste-twin"));
    fireEvent.click(screen.getAllByRole("tab")[0]!);
    expect(screen.queryByTestId("open-taste-twin")).toBeNull();
  });

  it.each([
    ["zh-TW", "品味雙生"],
    ["zh-CN", "品味双生"],
    ["en", "Taste Twin"],
    ["ja", "テイストツイン"],
    ["ko", "취향 쌍둥이"],
  ] as const)("speaks %s", async (locale, title) => {
    await ensureLocaleLoaded(locale);
    showTaste(liveState(), locale);
    expect(screen.getByTestId("open-taste-twin").textContent).toBe(title);
    await openTwin();
    expect(screen.getByRole("dialog", { name: title })).toBeTruthy();
  });
});

describe("the data behind it", () => {
  it("leaves notes and tags behind and marks what is only kept locally", () => {
    const library = tasteTwinLibrary(liveState());
    expect(library.map((item) => [item.fullName, item.localOnly])).toEqual([
      ["acme/kept", true],
      ["acme/engine", false],
    ]);
    expect(JSON.stringify(library)).not.toMatch(/Dana|private-tag/);
  });

  it("groups the stars of everybody else, whatever the case", () => {
    expect(tasteTwinCurators(liveState())).toEqual([
      { login: "Twin", repos: ["acme/engine", "glow/shade", "glow/light"] },
      { login: "ada", repos: ["glow/shade", "glow/light"] },
    ]);
  });
});

describe("taste twin in the running app", () => {
  async function openInApp(state: AsterismState) {
    env.state = state;
    render(<App />);
    fireEvent.click(await screen.findByTestId("nav-people", {}, { timeout: 10_000 }));
    fireEvent.click(await screen.findByRole("tab", { name: /taste/i }));
    const dialog = await openTwin();
    fireEvent.click(dialog.getByRole("tab", { name: "GitHub account" }));
    return dialog;
  }

  it("reads the stars over the existing connection, with the token for GitHub only", async () => {
    env.token = ["gh", "p_", "x".repeat(36)].join("");
    env.request = async (req) => {
      requests.push(req);
      const starred = req.url.includes("/users/octocat/starred");
      return {
        status: starred ? 200 : 500,
        headers: {},
        text: starred
          ? JSON.stringify([
              { starred_at: at(1), repo: { full_name: "acme/engine", topics: ["inference"], stargazers_count: 5 } },
              { starred_at: at(2), repo: { full_name: "new/find", topics: ["inference"], stargazers_count: 7 } },
            ])
          : "",
      };
    };
    const dialog = await openInApp(liveState());
    await waitFor(() => expect(getPublicStarsReader()).not.toBeNull());
    fireEvent.change(await dialog.findByTestId("taste-twin-login"), { target: { value: "octocat" } });
    requests.length = 0;
    compare();
    expect(await dialog.findByRole("heading", { name: "@reader × @octocat" })).toBeTruthy();
    const sent = requests.filter((req) => req.url.includes("octocat"));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.method ?? "GET").toBe("GET");
    expect(new URL(sent[0]!.url).origin).toBe("https://api.github.com");
    expect(JSON.stringify(sent[0])).not.toContain("Dana");
    expect(document.body.textContent).not.toContain(env.token);
  });

  it.each([
    ["without a connection", "", {}],
    ["in demo mode", "token", { mode: "demo" as const }],
  ])("never asks GitHub %s", async (_label, token, patch) => {
    env.token = token;
    const dialog = await openInApp(liveState(patch));
    expect(getPublicStarsReader()).toBeNull();
    expect(dialog.getByTestId("taste-twin-offline")).toBeTruthy();
    expect(dialog.queryByTestId("taste-twin-login")).toBeNull();
    expect(requests.filter((req) => req.url.includes("/starred"))).toEqual([]);
  });
});
