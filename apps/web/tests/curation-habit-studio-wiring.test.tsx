// @vitest-environment happy-dom
/** The curation habit studio: its palette command, real library activity and persistence. */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import {
  SUPPORTED_LOCALES,
  type AsterismState,
  type Decision,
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
const { CURATION_HABIT_STUDIO_LABEL } = await import("../src/lib/curationLabels");
const { paletteActions, searchCommandPalette } = await import("../src/components/CommandPalette");
const { buildCurationHabitActivity } = await import("../src/components/CurationHabitStudioHost");
const { CURATION_HABIT_GOALS_STORAGE_KEY } = await import("../src/lib/curationHabitStorage");
const { upsertReadingQueueItem, writeReadingQueue } = await import("../src/lib/readingQueue");
await preloadLazyViews();

const ID = "curation-habit-studio";
const NOW = new Date().toISOString();

const makeRepo = (fullName: string): Repo => ({
  fullName,
  description: "A project for the habit test",
  language: "TypeScript",
  stars: 120,
  topics: ["testing"],
  createdAt: "2026-01-01T00:00:00Z",
  pushedAt: NOW,
  archived: false,
  htmlUrl: `https://github.com/${fullName}`,
  license: "MIT",
});

const keep = (repo: string, note?: string): Decision => ({
  repo,
  decision: "keep",
  decidedAt: NOW,
  ...(note ? { note } : {}),
});

/**
 * Two new stars this week, one written note and one finished reading-queue review, on top
 * of the demo library (whose older stars land in previous weeks).
 */
function habitState(uiLanguage: AsterismState["config"]["uiLanguage"] = "en"): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    config: { ...base.config, me: "me", uiLanguage },
    repos: {
      ...base.repos,
      "acme/habit-one": makeRepo("acme/habit-one"),
      "acme/habit-two": makeRepo("acme/habit-two"),
    },
    events: [
      ...base.events.filter(({ login }) => login.toLowerCase() !== "me"),
      { repo: "acme/habit-one", login: "me", starredAt: NOW, starsWhenSeen: null },
      { repo: "acme/habit-two", login: "me", starredAt: NOW, starsWhenSeen: null },
    ],
    decisions: {
      ...base.decisions,
      "acme/habit-one": keep("acme/habit-one", "a private note that must not leak"),
    },
    decisionAnnotations: {},
    starCollections: [],
    repoUsageStatus: {},
  };
}

beforeEach(() => {
  localStorage.clear();
  store.state = habitState();
  const queue = upsertReadingQueueItem([], {
    fullName: "acme/habit-one",
    status: "done",
    now: NOW,
  });
  writeReadingQueue(queue);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function openApp() {
  render(<App />);
  await screen.findAllByTestId("repo-row", {}, { timeout: 10_000 });
}

const trigger = () => screen.getByTestId("open-command-palette");
const modal = () => screen.queryByTestId(`${ID}-modal`);

async function runCommand(query: string) {
  const opener = trigger();
  opener.focus();
  fireEvent.click(opener);
  const palette = await screen.findByTestId("command-palette");
  const input = within(palette).getByRole("combobox");
  fireEvent.change(input, { target: { value: query } });
  const first = within(palette).getAllByRole("option")[0]!.dataset.key;
  fireEvent.keyDown(input, { key: "Enter" });
  return { opener, first };
}

describe("the palette command", () => {
  it.each(SUPPORTED_LOCALES)("has a name in %s and stays searchable in English", (locale) => {
    expect(paletteActions(locale).find(({ id }) => id === "habit-studio")).toMatchObject({
      label: CURATION_HABIT_STUDIO_LABEL[locale],
      keywords: expect.stringContaining(CURATION_HABIT_STUDIO_LABEL.en),
    });
    expect(CURATION_HABIT_STUDIO_LABEL[locale]).toBeTruthy();
  });

  it.each(SUPPORTED_LOCALES)("matches weekly-goal wording in %s", (locale) => {
    const data = { repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };
    const found = (query: string) =>
      searchCommandPalette(query, { ...data, actions: paletteActions(locale) }).actions.map(
        ({ id }) => id,
      );
    expect(found(CURATION_HABIT_STUDIO_LABEL[locale])[0]).toBe("habit-studio");
    expect(found("weekly goals")).toContain("habit-studio");
  });

  it("leaves the existing palette limit and studio ordering intact", () => {
    const data = { repos: {}, events: [], decisions: {}, tastemakers: [], me: "" };
    const result = searchCommandPalette("", { ...data, actions: paletteActions("en") });
    expect(result.actions).toHaveLength(8);
    expect(result.studios.map((action) => action.id)).toContain("habit-studio");
    expect(result.studios.map((action) => action.id).indexOf("habit-studio")).toBeGreaterThan(
      result.studios.map((action) => action.id).indexOf("shortcut-studio"),
    );
  });
});

describe("the studio in the app", () => {
  it("opens from the palette with the real library activity and returns focus on Escape", async () => {
    await openApp();
    const { opener, first } = await runCommand("weekly goals");
    expect(first).toBe("habit-studio");
    expect(await screen.findByTestId(`${ID}-modal`)).toBeTruthy();
    expect(screen.queryByTestId("command-palette")).toBeNull();
    expect(document.activeElement).toBe(modal());

    // Two stars, one note, one finished review this week against the default 5/3/2 targets.
    expect(screen.getByTestId(`${ID}-metric-newStars-progress`).getAttribute("aria-valuenow")).toBe(
      "40",
    );
    expect(
      screen.getByTestId(`${ID}-metric-notesWritten-progress`).getAttribute("aria-valuenow"),
    ).toBe("33");
    expect(
      screen.getByTestId(`${ID}-metric-queueReviews-progress`).getAttribute("aria-valuenow"),
    ).toBe("50");
    expect(screen.getByTestId(`${ID}-percent`).textContent).toBe("40%");
    expect(screen.queryByTestId(`${ID}-empty`)).toBeNull();

    // Private notes never appear in the rendered studio.
    expect(modal()?.textContent).not.toContain("a private note that must not leak");
    expect(modal()?.textContent).not.toContain("acme/habit-one");
    expect(screen.getAllByTestId(`${ID}-history-week`)).toHaveLength(6);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(modal()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("persists goal changes and restores them the next time the studio opens", async () => {
    await openApp();
    await runCommand("weekly goals");
    await screen.findByTestId(`${ID}-modal`);
    fireEvent.click(screen.getByTestId(`${ID}-metric-newStars-increase`));
    expect(screen.getByTestId(`${ID}-metric-newStars-target`).textContent).toBe("6");
    const saved = JSON.parse(localStorage.getItem(CURATION_HABIT_GOALS_STORAGE_KEY) as string);
    expect(saved).toEqual({ version: 1, newStars: 6, notesWritten: 3, queueReviews: 2 });

    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(modal()).toBeNull();
    await runCommand(CURATION_HABIT_STUDIO_LABEL.en);
    await screen.findByTestId(`${ID}-modal`);
    expect(screen.getByTestId(`${ID}-metric-newStars-target`).textContent).toBe("6");
  });

  it("speaks the language of the app", async () => {
    store.state = habitState("ja");
    await openApp();
    const { first } = await runCommand(CURATION_HABIT_STUDIO_LABEL.ja);
    expect(first).toBe("habit-studio");
    expect((await screen.findByTestId(`${ID}-title`)).textContent).toBe(
      "キュレーション習慣スタジオ",
    );
    expect(modal()?.getAttribute("lang")).toBe("ja");
  });

  it("counts a reading-queue review finished after the studio was wired", async () => {
    // Only the finished queue item this week, with no star or note in the current week.
    const base = habitState();
    store.state = {
      ...base,
      events: base.events.filter(({ login }) => login.toLowerCase() !== "me"),
      decisions: {},
      decisionAnnotations: {},
    };
    await openApp();
    await runCommand("weekly goals");
    await screen.findByTestId(`${ID}-modal`);
    expect(
      screen.getByTestId(`${ID}-metric-queueReviews-progress`).getAttribute("aria-valuenow"),
    ).toBe("50");
    expect(
      screen.getByTestId(`${ID}-metric-newStars-progress`).getAttribute("aria-valuenow"),
    ).toBe("0");
  });
});

describe("the activity adapter", () => {
  it("maps library stars, note presence and queue entries without leaking private text", () => {
    const state = habitState();
    const { activity, latestActivityMs } = buildCurationHabitActivity(
      state as unknown as Parameters<typeof buildCurationHabitActivity>[0],
      upsertReadingQueueItem([], { fullName: "acme/habit-two", status: "done", now: NOW }),
    );
    expect(activity.stars?.some((star) => star.fullName === "acme/habit-one")).toBe(true);
    expect(activity.stars?.some((star) => star.fullName === "acme/habit-two")).toBe(true);
    const note = activity.notes?.find((entry) => entry.fullName === "acme/habit-one");
    expect(note).toMatchObject({ hasNote: true });
    expect(note).not.toHaveProperty("note");
    expect(JSON.stringify(activity)).not.toContain("a private note that must not leak");
    expect(activity.queue).toEqual([
      {
        fullName: "acme/habit-two",
        status: "done",
        addedAt: NOW,
        updatedAt: NOW,
      },
    ]);
    expect(latestActivityMs).toBe(Date.parse(NOW));
  });

  it("returns an empty activity for an empty source and queue", () => {
    const result = buildCurationHabitActivity(null, []);
    expect(result.activity).toEqual({ stars: [], notes: [], queue: [] });
    expect(result.latestActivityMs).toBeNull();
  });
});
