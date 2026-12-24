// @vitest-environment happy-dom
/** The recap in the app: its palette command, real library data and the way back. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  SUPPORTED_LOCALES,
  createLastVisitSnapshot,
  type AsterismState,
  type Decision,
  type ReleaseRadarItem,
  type Repo,
} from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ state: null as unknown }));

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
      request: async () => ({ status: 500, headers: {}, text: "" }),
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
const { SINCE_LAST_VISIT_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions, searchCommandPalette } = await import("../src/components/CommandPalette");
const { buildLastVisitRepos } = await import("../src/components/SinceLastVisitHost");
const { readLastVisit, writeLastVisit } = await import("../src/lib/lastVisitStorage");
await preloadLazyViews();

type Source = Parameters<typeof buildLastVisitRepos>[0];

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const makeRepo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  fullName,
  description: "A project for the recap",
  language: "TypeScript",
  stars: 120,
  topics: ["testing"],
  createdAt: "2024-01-01T00:00:00Z",
  pushedAt: ago(20),
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
  homepage: "",
  ...patch,
});
const release = (tagName: string, days: number, patch: Partial<ReleaseRadarItem> = {}): ReleaseRadarItem => ({
  fullName: "Acme/Shipped",
  tagName,
  name: tagName,
  publishedAt: ago(days),
  url: "https://github.com/acme/shipped/releases",
  isPrerelease: false,
  previousTag: "v1.0.0",
  impact: "major",
  isMajorVersion: true,
  hasBreakingChanges: false,
  excerpt: "",
  isNewSinceLastCheck: true,
  ...patch,
});

function libraryState(uiLanguage: AsterismState["config"]["uiLanguage"] = "en"): AsterismState {
  const base = createDemoState();
  const kept: Decision = { repo: "acme/kept", decision: "keep", decidedAt: ago(2), note: "a private note", tags: ["private-tag"] };
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me", uiLanguage },
    repos: {
      ...base.repos,
      "acme/frozen": makeRepo("acme/frozen", { archived: true }),
      "acme/shipped": makeRepo("acme/shipped"),
      "acme/kept": makeRepo("acme/kept"),
    },
    events: [
      ...base.events.filter(({ login }) => login.toLowerCase() !== base.config.me),
      { repo: "acme/frozen", login: "me", starredAt: ago(200), starsWhenSeen: null },
      { repo: "acme/shipped", login: "me", starredAt: ago(100), starsWhenSeen: null },
    ],
    decisions: { "acme/kept": kept },
    decisionAnnotations: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: { seen: {}, items: [release("v2.0.0", 1)] },
  };
}
/** The visit ten days ago: nothing archived, nothing released, and one project not saved yet. */
function rememberVisit() {
  const repos = buildLastVisitRepos(libraryState() as unknown as Source, Date.now())
    .filter(({ fullName }) => fullName !== "acme/kept")
    .map((repo) => ({ ...repo, archived: false, vitality: null, latestRelease: null }));
  expect(writeLastVisit("live-me", createLastVisitSnapshot(repos, ago(10)))).toBe(true);
}

beforeEach(() => {
  localStorage.clear();
  store.state = libraryState();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}
async function runCommand(query: string) {
  const opener = screen.getByTestId("open-command-palette");
  opener.focus();
  fireEvent.click(opener);
  const palette = await screen.findByTestId("command-palette");
  const input = within(palette).getByRole("combobox");
  fireEvent.change(input, { target: { value: query } });
  const first = within(palette).getAllByRole("option")[0]!.dataset.key;
  fireEvent.keyDown(input, { key: "Enter" });
  return { opener, first, modal: await screen.findByTestId("since-last-visit-modal") };
}
const items = () =>
  screen.getAllByTestId("since-last-visit-item").map((item) => item.querySelector("span.block")!.textContent);

describe("the palette command", () => {
  const data = { repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };

  it.each(SUPPORTED_LOCALES)("is found by its name and in English in %s", (locale) => {
    const found = (query: string) =>
      searchCommandPalette(query, { ...data, actions: paletteActions(locale) }).actions.map((action) => action.id);
    expect(found(SINCE_LAST_VISIT_LABEL[locale])[0]).toBe("since-last-visit");
    expect(found("last visit")[0]).toBe("since-last-visit");
    expect(found("what changed")[0]).toBe("since-last-visit");
    // The neighbours keep their own search words.
    expect(found("weekly review")[0]).toBe("weekly-review");
    expect(found("recap")[0]).toBe("recap");
  });

  it("joins the studios without moving the everyday actions", () => {
    const result = searchCommandPalette("", { ...data, actions: paletteActions("en") });
    expect(result.actions).toHaveLength(8);
    expect(result.studios.map(({ id }) => id)).toContain("since-last-visit");
  });
});

describe("the recap in the app", () => {
  it("compares the real library, marks it as seen and gives the focus back", async () => {
    rememberVisit();
    await openApp();
    const { opener, first, modal } = await runCommand("last visit");
    expect(first).toBe("since-last-visit");
    expect(document.activeElement).toBe(modal);
    expect(modal.dataset.status).toBe("changes");
    expect(items()).toEqual(["acme/frozen", "acme/shipped"]);
    fireEvent.click(screen.getByTestId("since-last-visit-section-added"));
    expect(items()).toContain("acme/kept");
    expect(modal.textContent).not.toContain("private");

    fireEvent.click(screen.getByTestId("since-last-visit-mark"));
    const saved = readLastVisit("live-me")!;
    expect(saved.repos).toHaveLength(3);
    expect(Date.now() - Date.parse(saved.visitAt!)).toBeLessThan(60_000);
    expect(localStorage.getItem("asterism:last-visit:live-me")).not.toContain("private");
    fireEvent.keyDown(modal, { key: "Escape" });
    expect(screen.queryByTestId("since-last-visit-modal")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect((await runCommand("last visit")).modal.dataset.status).toBe("no_changes");
  });

  it("opens a project in the drawer, and shows the same recap afterwards", async () => {
    rememberVisit();
    await openApp();
    await runCommand("last visit");
    fireEvent.click(screen.getByRole("button", { name: "Open acme/frozen" }));
    expect(screen.queryByTestId("since-last-visit-modal")).toBeNull();
    const drawer = await screen.findByRole("dialog");
    await waitFor(() => expect(drawer.textContent).toContain("frozen"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await runCommand("last visit")).modal.dataset.status).toBe("changes");
  });

  it("speaks the language of the app and starts a record of its own for the demo", async () => {
    const demo = createDemoState();
    store.state = { ...demo, config: { ...demo.config, uiLanguage: "ko" } };
    rememberVisit();
    await openApp();
    const { modal } = await runCommand(SINCE_LAST_VISIT_LABEL.ko);
    expect(modal.getAttribute("lang")).toBe("ko");
    expect(screen.getByTestId("since-last-visit-title").textContent).toBe(SINCE_LAST_VISIT_LABEL.ko);
    expect(modal.dataset.status).toBe("first_visit");
    expect(readLastVisit("demo")!.repos.length).toBeGreaterThan(0);
    expect(readLastVisit("live-me")!.repos).toHaveLength(2);
  });
});

describe("the library passed to the recap", () => {
  const build = (state: AsterismState) => {
    const repos = buildLastVisitRepos(state as unknown as Source, Date.now());
    return Object.fromEntries(repos.map((repo) => [repo.fullName, repo]));
  };

  it("holds public facts only", () => {
    const repos = build(libraryState());
    expect(Object.keys(repos).sort()).toEqual(["acme/frozen", "acme/kept", "acme/shipped"]);
    expect(repos["acme/frozen"]).toMatchObject({ archived: true, stars: 120, license: "MIT" });
    expect(repos["acme/shipped"]!.vitality).toBeGreaterThan(repos["acme/frozen"]!.vitality!);
    expect(repos["acme/shipped"]!.latestRelease).toMatchObject({ tagName: "v2.0.0", isMajor: true });
    expect(JSON.stringify(repos)).not.toContain("private");
  });

  it("leaves unknown what GitHub has not reported", () => {
    const state = libraryState();
    state.repos["acme/frozen"] = makeRepo("acme/frozen", { stars: 0, createdAt: "", pushedAt: "", license: undefined });
    state.repos["acme/shipped"] = makeRepo("acme/shipped", { license: undefined, homepage: undefined, pushedAt: "" });
    state.repos["acme/kept"] = makeRepo("acme/kept", { license: undefined });
    delete state.releaseRadar;
    const repos = build(state);
    expect(Object.keys(repos["acme/frozen"]!).sort()).toEqual(["fullName", "savedAt"]);
    expect(repos["acme/shipped"]).toMatchObject({ license: null, vitality: null, latestRelease: undefined });
    // Reported, and there is none.
    expect(repos["acme/kept"]!.license).toBe("");
  });

  it("prefers the newest stable release", () => {
    const latest = (...releases: ReleaseRadarItem[]) =>
      build({ ...libraryState(), releaseRadar: { seen: {}, items: releases } })["acme/shipped"]!.latestRelease;
    const candidate = release("v3.0.0-rc.1", 1, { isPrerelease: true });
    expect(latest(candidate, release("v2.0.0", 9), release("v1.9.0", 5))!.tagName).toBe("v1.9.0");
    expect(latest(release("v2.0.0", 9), candidate)!.tagName).toBe("v2.0.0");
    expect(latest(candidate)).toMatchObject({ tagName: "v3.0.0-rc.1", isMajor: false });
    expect(latest(release("v2.0.0", 9, { publishedAt: "soon" }))).toBeUndefined();
    expect(latest(release("v2.0.1", 1, { impact: "patch", isMajorVersion: false }))!.isMajor).toBe(false);
  });

  it("is empty without a library", () => {
    expect(buildLastVisitRepos(null, Date.now())).toEqual([]);
  });
});
