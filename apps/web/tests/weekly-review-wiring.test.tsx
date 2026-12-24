// @vitest-environment happy-dom
/** The weekly review in the app: its palette command, real library data and the way back. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, type AsterismState, type Decision, type Repo } from "@asterism/core";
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
const { WEEKLY_REVIEW_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions, searchCommandPalette } = await import("../src/components/CommandPalette");
const { buildWeeklyReviewSnapshot } = await import("../src/components/WeeklyReviewHost");
const { writeReadingQueue } = await import("../src/lib/readingQueue");
await preloadLazyViews();

type Source = Parameters<typeof buildWeeklyReviewSnapshot>[0];

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const makeRepo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  fullName,
  description: "A project for the review",
  language: "TypeScript",
  stars: 120,
  topics: ["testing"],
  createdAt: "2024-01-01T00:00:00Z",
  pushedAt: ago(1),
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
  ...patch,
});
const keep = (repo: string, patch: Partial<Decision> = {}): Decision => ({
  repo,
  decision: "keep",
  decidedAt: ago(20),
  ...patch,
});
const QUEUE = [
  { fullName: "acme/noted", status: "reading" as const, goalNote: "private goal", addedAt: ago(30), updatedAt: ago(12) },
];

function reviewState(uiLanguage: AsterismState["config"]["uiLanguage"] = "en"): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "me", uiLanguage },
    repos: {
      ...base.repos,
      "acme/archived": makeRepo("acme/archived", { archived: true }),
      "acme/noted": makeRepo("acme/noted"),
      "acme/shipped": makeRepo("acme/shipped"),
    },
    events: [
      ...base.events.filter(({ login }) => login.toLowerCase() !== base.config.me),
      { repo: "acme/archived", login: "me", starredAt: ago(200), starsWhenSeen: null },
      { repo: "acme/shipped", login: "me", starredAt: ago(100), starsWhenSeen: null },
    ],
    decisions: {
      "acme/noted": keep("acme/noted", { note: "a private note" }),
      "acme/shipped": keep("acme/shipped", { reason: "a private reason" }),
    },
    decisionAnnotations: {},
    starCollections: [],
    repoUsageStatus: {},
    releaseRadar: {
      seen: {},
      items: [
        {
          fullName: "Acme/Shipped",
          tagName: "v2.0.0",
          name: "2.0",
          publishedAt: ago(1),
          url: "https://github.com/acme/shipped/releases",
          isPrerelease: false,
          previousTag: "v1.0.0",
          impact: "major",
          isMajorVersion: true,
          hasBreakingChanges: true,
          excerpt: "",
          isNewSinceLastCheck: true,
        },
      ],
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  store.state = reviewState();
  writeReadingQueue(QUEUE);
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
  return { opener, first, modal: await screen.findByTestId("weekly-review-modal") };
}
const actionIds = () =>
  screen.getAllByTestId("weekly-review-action").map((row) => row.dataset.actionId!.replace(/@.*/, ""));

describe("the palette command", () => {
  const data = { repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };

  it.each(SUPPORTED_LOCALES)("is found by its name and in English in %s", (locale) => {
    const found = (query: string) =>
      searchCommandPalette(query, { ...data, actions: paletteActions(locale) }).actions.map((action) => action.id);
    expect(found(WEEKLY_REVIEW_LABEL[locale])[0]).toBe("weekly-review");
    expect(found("weekly review")[0]).toBe("weekly-review");
    // The neighbour with a similar name keeps its own search words.
    expect(found("weekly goals")[0]).toBe("habit-studio");
  });

  it("joins the studios without moving the everyday actions", () => {
    const result = searchCommandPalette("", { ...data, actions: paletteActions("en") });
    expect(result.actions).toHaveLength(8);
    expect(result.studios.at(-1)!.id).toBe("weekly-review");
  });
});

describe("the wizard in the app", () => {
  it("plans the real library and gives the focus back on Escape", async () => {
    await openApp();
    const { opener, first, modal } = await runCommand("weekly review");
    expect(first).toBe("weekly-review");
    expect(document.activeElement).toBe(modal);
    expect(new Set(actionIds())).toEqual(
      new Set(["queue_reading:acme/noted", "breaking_release:acme/shipped", "archived:acme/archived"]),
    );
    expect(modal.textContent).not.toContain("private");
    fireEvent.keyDown(modal, { key: "Escape" });
    expect(screen.queryByTestId("weekly-review-modal")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("opens a project in the drawer, and comes back to the same step", async () => {
    await openApp();
    await runCommand("weekly review");
    fireEvent.click(screen.getByTestId("weekly-review-step-stale"));
    fireEvent.click(screen.getByRole("checkbox", { name: /acme\/archived/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open acme/archived" }));
    expect(screen.queryByTestId("weekly-review-modal")).toBeNull();
    const drawer = await screen.findByRole("dialog");
    await waitFor(() => expect(drawer.textContent).toContain("archived"));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await runCommand("weekly review");
    expect(screen.getByTestId("weekly-review-panel-stale")).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /acme\/archived/ }).checked).toBe(true);
  });

  it("speaks the language of the app", async () => {
    store.state = reviewState("ko");
    await openApp();
    const { modal } = await runCommand(WEEKLY_REVIEW_LABEL.ko);
    expect(modal.getAttribute("lang")).toBe("ko");
    expect(screen.getByTestId("weekly-review-title").textContent).toBe(WEEKLY_REVIEW_LABEL.ko);
  });

  it("stays in the recorded week of the demo, whatever the visitor does there", async () => {
    const demo = createDemoState();
    store.state = {
      ...demo,
      decisions: { ...demo.decisions, "x18n-dev/x18n": keep("x18n-dev/x18n", { decidedAt: ago(0) }) },
    };
    await openApp();
    await runCommand("weekly review");
    expect(screen.getByTestId("weekly-review-week").textContent).toBe("2026-W51");
    expect(Object.keys(localStorage).filter((key) => key.includes("weekly-review"))).toEqual([
      "asterism:weekly-review:demo",
    ]);
  });
});

describe("the snapshot", () => {
  it("passes on that notes, reasons and decisions exist, never their text", () => {
    const state = reviewState();
    state.decisions["acme/archived"] = keep("ACME/archived", { reason: "x", reasonCode: "stack" });
    const snapshot = buildWeeklyReviewSnapshot(state as unknown as Source, QUEUE);
    const project = (name: string) => snapshot.projects!.find(({ fullName }) => fullName === name);
    expect(project("acme/noted")).toMatchObject({ hasNote: true, hasDecision: true });
    expect(project("acme/shipped")).toMatchObject({ hasNote: true, hasDecision: true });
    expect(project("acme/shipped")!.releases).toHaveLength(1);
    // A preset reason is a label of the app, not an explanation.
    expect(project("acme/archived")).toMatchObject({ hasNote: false, hasDecision: true, archived: true });
    expect(JSON.stringify(snapshot)).not.toContain("private");
    expect(snapshot.queue).toHaveLength(1);
  });

  it("is empty without a library", () => {
    expect(buildWeeklyReviewSnapshot(null, [])).toEqual({ projects: [], queue: [] });
  });
});
