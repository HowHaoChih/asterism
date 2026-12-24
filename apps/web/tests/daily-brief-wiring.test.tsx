// @vitest-environment happy-dom
/** The daily brief in Explore: its line above the list, real library data and the stored mark. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    http: { setBridgeState: () => {}, request: async () => ({ status: 500, headers: {}, text: "" }) },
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
const { localDay } = await import("../src/lib/dailyBriefStorage");
const { preloadLazyViews } = await import("../src/lib/lazyView");
const { writeReadingQueue } = await import("../src/lib/readingQueue");
const { SPACED_REVIEW_STORAGE_KEY, writeSpacedReviews } = await import("../src/lib/spacedReviewStorage");
const { blankRepo } = await import("../src/store/quickCapture");
const { buildDailyBriefSnapshot } = await import("../src/views/explore/DailyBriefHost");
const { DailyBriefStrip } = await import("../src/views/explore/DailyBriefStrip");
await preloadLazyViews();

type Source = NonNullable<Parameters<typeof buildDailyBriefSnapshot>[0]>;

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return localDay(date);
};
const makeRepo = (fullName: string, patch: Partial<Repo> = {}): Repo => ({
  ...blankRepo(fullName),
  description: "A project",
  language: "TypeScript",
  stars: 120,
  topics: ["testing"],
  createdAt: "2024-01-01T00:00:00Z",
  pushedAt: ago(1),
  license: "MIT",
  homepage: "",
  ...patch,
});
const keep = (repo: string, patch: Partial<Decision> = {}): Decision => ({
  repo,
  decision: "keep",
  decidedAt: ago(60),
  ...patch,
});
const major = {
  fullName: "Acme/Shipped",
  tagName: "v2.0.0",
  name: "2.0",
  publishedAt: ago(2),
  url: "https://github.com/acme/shipped/releases",
  isPrerelease: false,
  previousTag: "v1.0.0",
  impact: "major" as const,
  isMajorVersion: true,
  hasBreakingChanges: true,
  excerpt: "",
  isNewSinceLastCheck: true,
};
const QUEUE = [
  { fullName: "acme/noted", status: "reading" as const, goalNote: "private goal", addedAt: ago(30), updatedAt: ago(12) },
];

function briefState(uiLanguage: AsterismState["config"]["uiLanguage"] = "en"): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    config: { ...base.config, mode: "live", me: "Me", uiLanguage },
    repos: {
      ...base.repos,
      "acme/archived": makeRepo("acme/archived", { archived: true }),
      "acme/noted": makeRepo("acme/noted"),
      "acme/shipped": makeRepo("acme/shipped", { license: undefined }),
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
    repoUsageStatus: { "acme/archived": "using" },
    releaseRadar: {
      seen: {},
      // The fix release that followed does not hide the breaking one.
      items: [{ ...major, tagName: "v2.0.1", publishedAt: ago(1), impact: "patch", isMajorVersion: false, hasBreakingChanges: false }, major],
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  store.state = briefState();
  writeReadingQueue(QUEUE);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openBrief() {
  render(<App />);
  const toggle = await screen.findByTestId("daily-brief-toggle", {}, { timeout: 10_000 });
  await screen.findAllByTestId("repo-row");
  toggle.focus();
  fireEvent.click(toggle);
  return { toggle, card: await screen.findByTestId("daily-brief-card") };
}
const kinds = () =>
  screen
    .queryAllByTestId("daily-brief-action")
    .map((row) => `${row.dataset.kind}:${within(row).getByRole("button").getAttribute("aria-label")!.replace("Open ", "")}`);

describe("the brief in Explore", () => {
  it("starts folded and plans the real library", async () => {
    const { toggle, card } = await openBrief();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)!.contains(card)).toBe(true);
    // Everything in the reading queue has a spaced review.
    expect(kinds()).toEqual(["archived:acme/archived", "review:acme/noted", "release:acme/shipped"]);
    expect(screen.getByTestId("daily-brief-alerts").textContent).toMatch(/1 archived, 1 in use.*1 major release.*1 without a license/);
    expect(card.textContent).not.toContain("private");
    fireEvent.click(toggle);
    expect(screen.queryByTestId("daily-brief-card")).toBeNull();
    expect(toggle.hasAttribute("aria-controls")).toBe(false);
  });

  it("opens a project in the drawer", async () => {
    const { card } = await openBrief();
    fireEvent.click(within(card).getByRole("button", { name: "Open acme/archived" }));
    const drawer = await screen.findByRole("dialog");
    await waitFor(() => expect(drawer.textContent).toContain("archived"));
  });

  it("finds a project under another spelling, and opens an unknown one on GitHub", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    writeReadingQueue([
      { ...QUEUE[0]!, fullName: "ACME/Noted" },
      { ...QUEUE[0]!, fullName: "elsewhere/unknown", status: "queued" },
    ]);
    store.state = { ...briefState(), repoUsageStatus: {}, releaseRadar: undefined };
    const { card } = await openBrief();
    fireEvent.click(within(card).getByRole("button", { name: "Open elsewhere/unknown" }));
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "https://github.com/elsewhere/unknown",
      "_blank",
      "noopener,noreferrer",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Open ACME/Noted" }));
    expect((await screen.findByRole("dialog")).textContent).toContain("noted");
    expect(open).toHaveBeenCalledOnce();
  });

  it("remembers that today is done, for this library and this day only", async () => {
    const { toggle } = await openBrief();
    fireEvent.click(screen.getByTestId("daily-brief-done"));
    expect(screen.getByTestId("daily-brief-card").dataset.done).toBe("true");
    expect(toggle.textContent).toBe("Daily briefdone today");
    expect(JSON.parse(localStorage.getItem("asterism:daily-brief:live-me")!)).toEqual({ version: 1, done: [day(0)] });
    cleanup();

    const again = await openBrief();
    expect(again.card.dataset.done).toBe("true");
    expect(kinds()).toEqual([]);
    fireEvent.click(screen.getByTestId("daily-brief-done"));
    expect(kinds()).toHaveLength(3);
    cleanup();

    localStorage.setItem("asterism:daily-brief:live-me", JSON.stringify({ version: 1, done: [day(-1)] }));
    localStorage.setItem("asterism:daily-brief:demo", JSON.stringify({ version: 1, done: [day(0)] }));
    expect((await openBrief()).card.dataset.done).toBe("false");
  });

  it("follows a grade from the reading queue", async () => {
    await openBrief();
    expect(screen.getByTestId("daily-brief-reviews").textContent).toBe("1 overdue");
    writeSpacedReviews([
      { fullName: "acme/noted", lastReviewedAt: ago(0), reviewCount: 1, confidence: "good", level: 1, streak: 1, dueOn: day(3) },
    ]);
    // Closing the queue gives the focus back to the page.
    fireEvent.focusIn(document.body);
    expect(screen.getByTestId("daily-brief-reviews").textContent).toBe("No reviews due");
    expect(kinds()).toContain("read:acme/noted");
  });

  it("shows the demo by its recorded date, under today's date", async () => {
    store.state = createDemoState();
    localStorage.clear();
    const { card } = await openBrief();
    expect(within(card).getByTestId("daily-brief-date").getAttribute("datetime")).toBe(day(0));
    fireEvent.click(screen.getByTestId("daily-brief-done"));
    expect(Object.keys(localStorage).filter((key) => key.includes("daily-brief"))).toEqual(["asterism:daily-brief:demo"]);
  });

  it.each(SUPPORTED_LOCALES)("speaks the language of the app in %s", async (locale) => {
    await ensureLocaleLoaded(locale);
    store.state = briefState(locale);
    const { card } = await openBrief();
    expect(card.getAttribute("lang")).toBe(locale);
  });
});

describe("the line above the list", () => {
  const strip = <DailyBriefStrip locale="en" scope="demo" onOpenRepo={() => {}} />;
  const toggle = () => screen.getByTestId("daily-brief-toggle");

  it("keeps the mark in memory and says so when the browser refuses to store it", async () => {
    const queue = localStorage.getItem("asterism:reading-queue");
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === "asterism:reading-queue" ? queue : null),
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    render(strip);
    fireEvent.click(toggle());
    const card = await screen.findByTestId("daily-brief-card");
    // Nothing is published in this test, but the queue has a project.
    fireEvent.click(within(card).getByTestId("daily-brief-done"));
    expect(card.dataset.done).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("could not save");
    fireEvent.click(within(card).getByTestId("daily-brief-done"));
    expect(card.dataset.done).toBe("false");
  });

  it("follows a mark from another window, and starts over at midnight", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 25, 23, 59, 0) });
    render(strip);
    expect(toggle().textContent).toBe("Daily brief");
    localStorage.setItem("asterism:daily-brief:demo", '{"version":1,"done":["2026-12-25"]}');
    act(() => void window.dispatchEvent(new StorageEvent("storage")));
    expect(toggle().textContent).toContain("done today");
    act(() => void vi.advanceTimersByTime(90_000));
    expect(toggle().textContent).toBe("Daily brief");
  });
});

describe("the snapshot", () => {
  const build = (state: AsterismState, queue = QUEUE) =>
    buildDailyBriefSnapshot(state as unknown as Source, queue, [], new Date());

  it("passes on that notes, reasons and goals exist, never their text", () => {
    const state = briefState();
    state.decisions["acme/archived"] = { ...keep("ACME/archived", { reason: "x", reasonCode: "stack" }), decision: "skip" };
    const snapshot = build(state);
    const project = (name: string) => snapshot.repos!.find((repo) => repo?.fullName === name);
    expect(project("acme/noted")).toMatchObject({ hasNote: true, decision: "keep", license: "MIT", vitalityScore: null });
    expect(project("acme/shipped")).toMatchObject({ hasNote: true, license: "", latestRelease: { publishedAt: major.publishedAt, isMajor: true } });
    // Still starred, but put aside. A preset reason is a label of the app, not an explanation.
    expect(project("acme/archived")).toMatchObject({ hasNote: false, decision: "skip", archived: true });
    expect(project("acme/archived")!.vitalityScore).toEqual(expect.any(Number));
    expect(snapshot.reviews).toMatchObject([{ fullName: "acme/noted", hasNotes: true }]);
    expect(JSON.stringify(snapshot)).not.toContain("private");
  });

  it("does not take a project without details for an unlicensed or silent one", () => {
    const state = briefState();
    state.repos["acme/shipped"] = blankRepo("acme/shipped");
    state.repos["acme/noted"] = makeRepo("acme/noted", { license: undefined, homepage: undefined });
    const [shipped, noted] = ["acme/shipped", "acme/noted"].map((name) =>
      build(state).repos!.find((repo) => repo?.fullName === name),
    );
    expect(shipped).not.toHaveProperty("license");
    expect(shipped).not.toHaveProperty("pushedAt");
    expect(noted!.license).toBeNull();
  });

  it("is empty without a library, and ignores broken review dates", () => {
    expect(buildDailyBriefSnapshot(null, [], [], new Date())).toEqual({ repos: [], queue: [], reviews: [] });
    localStorage.setItem(SPACED_REVIEW_STORAGE_KEY, "{");
    render(<DailyBriefStrip locale="en" scope="demo" onOpenRepo={() => {}} />);
    fireEvent.click(screen.getByTestId("daily-brief-toggle"));
    expect(screen.getByTestId("daily-brief-card")).toBeTruthy();
  });
});
