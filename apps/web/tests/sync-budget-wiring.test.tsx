// @vitest-environment happy-dom
/** The GitHub sync budget in Settings, reached through the real App and its GitHub client. */
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AsterismState, HttpRequest, HttpResponse } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  state: null as unknown,
  token: "",
  answer: null as null | ((req: unknown) => Promise<unknown>),
  requests: [] as unknown[],
}));
const download = vi.hoisted(() => vi.fn());

vi.mock("../src/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/download")>()),
  downloadTextFile: download,
}));
vi.mock("../src/adapters", () => ({
  createRuntimeAdapters: () => ({
    storage: {
      loadState: async () => env.state,
      saveState: async (next: unknown) => void (env.state = next),
      getCache: async () => null,
      setCache: async () => {},
    },
    secrets: {
      getSecret: async (key: string) => (/github/i.test(key) ? env.token : ""),
      setSecret: async () => {},
      clearSecret: async () => {},
    },
    http: {
      setBridgeState: () => {},
      request: async (req: HttpRequest) => {
        if (!req.url.endsWith("/rate_limit")) return { status: 500, headers: {}, text: "" };
        env.requests.push(req);
        return env.answer!(req);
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
const { syncBudgetMetadata } = await import("../src/views/settings/SyncBudgetHost");
const { getSyncBudgetState, setSyncBudgetSource, rememberSyncBudget } = await import(
  "../src/store/syncBudgetSource"
);
await preloadLazyViews();
configure({ asyncUtilTimeout: 5_000 });

/** Built at run time, so that no secret scanner mistakes this file for a leak. */
const TOKEN = ["gh", "p_", "Z9y8".repeat(9)].join("");

const ok = (core: object, headers: Record<string, string> = {}): HttpResponse => ({
  status: 200,
  headers,
  text: JSON.stringify({
    resources: {
      core: { limit: 5000, used: 100, remaining: 4900, reset: Math.floor(Date.now() / 1000) + 1800, ...core },
      search: { limit: 30, used: 0, remaining: 30, reset: Math.floor(Date.now() / 1000) + 60 },
      graphql: { limit: 5000, used: 0, remaining: 5000, reset: Math.floor(Date.now() / 1000) + 3600 },
    },
  }),
});

function liveState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    events: [
      { login: "Ann", repo: "a/b", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 },
      { login: "bob", repo: "a/b", starredAt: "2026-12-01T00:00:00Z", starsWhenSeen: 1 },
    ],
    config: { ...base.config, mode: "live", me: "ann", uiLanguage: "en" },
  };
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  act(() => void window.dispatchEvent(new Event(online ? "online" : "offline")));
}

beforeEach(() => {
  localStorage.clear();
  download.mockReset();
  env.state = liveState();
  env.token = "";
  env.requests = [];
  env.answer = async () => ok({});
});
afterEach(() => {
  cleanup();
  setOnline(true);
});

async function openSettings() {
  render(<App />);
  fireEvent.click(await screen.findByTestId("nav-settings", {}, { timeout: 10_000 }));
  return screen.findByTestId("sync-budget-toggle");
}
const phase = () => screen.getByTestId("sync-budget-panel").dataset.phase;
const headline = () => screen.getByTestId("sync-budget-headline").textContent;

describe("GitHub sync budget in Settings", () => {
  it("asks GitHub only once the section is opened, and folds away again", async () => {
    const toggle = await openSettings();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(env.requests).toHaveLength(0);

    fireEvent.click(toggle);
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)!.hidden).toBe(false);
    expect(headline()).toContain("plenty of quota");
    expect(screen.getByTestId("sync-budget-plan").textContent).toContain("REST requests");

    fireEvent.click(toggle);
    expect(screen.queryByTestId("sync-budget-panel")).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(phase()).toBe("ready"));
    // Fresh figures are kept, so reopening sends nothing.
    expect(env.requests).toHaveLength(1);
  });

  it("sends the token to api.github.com only, and never shows or exports it", async () => {
    env.token = TOKEN;
    fireEvent.click(await openSettings());
    await waitFor(() => expect(phase()).toBe("ready"));
    const requests = env.requests as HttpRequest[];
    expect(requests.map(({ url }) => url)).toEqual(["https://api.github.com/rate_limit"]);
    expect(requests[0].headers?.Authorization).toBe(`Bearer ${TOKEN}`);

    fireEvent.click(screen.getByTestId("sync-budget-download"));
    expect(download.mock.calls[0][0].content).not.toMatch(/gh[p]_|ann/);
    expect(screen.getByTestId("sync-budget-section").innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(getSyncBudgetState().snapshot)).not.toContain(TOKEN);
  });

  it("keeps the last figures when a new reading fails, and hides the message of the error", async () => {
    fireEvent.click(await openSettings());
    await waitFor(() => expect(phase()).toBe("ready"));
    env.answer = async () => {
      throw new Error(`failed with ${TOKEN}`);
    };
    const log = vi.spyOn(console, "error");
    fireEvent.click(screen.getByTestId("sync-budget-refresh"));
    await waitFor(() => expect(phase()).toBe("error"));
    expect(screen.getByTestId("sync-budget-phase").textContent).toContain("Could not reach GitHub");
    expect(screen.getAllByRole("progressbar")).toHaveLength(3);
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
    log.mockRestore();

    env.answer = async () => ok({ remaining: 0 });
    fireEvent.click(screen.getByTestId("sync-budget-refresh"));
    await waitFor(() => expect(headline()).toContain("used up"));
    expect(phase()).toBe("ready");
  });

  it.each([
    [{ status: 401, headers: {}, text: "{}" }, "does not accept this token"],
    [{ status: 403, headers: { "x-ratelimit-remaining": "0" }, text: "{}" }, "limiting requests"],
    [{ status: 200, headers: {}, text: '{"resources":{}}' }, "could not be used"],
    [{ status: 200, headers: {}, text: "<html>" }, "could not be used"],
  ])("explains the answer %j", async (answer, text) => {
    env.answer = async () => answer;
    fireEvent.click(await openSettings());
    await waitFor(() => expect(phase()).toBe("error"));
    expect(screen.getByTestId("sync-budget-phase").textContent).toContain(text);
    expect(screen.queryByTestId("sync-budget-copy")).toBeNull();
  });

  it("reads figures of a used-up quota, which GitHub still reports", async () => {
    env.answer = async () => ok({ limit: 60, remaining: 0 }, { "x-ratelimit-remaining": "0" });
    fireEvent.click(await openSettings());
    await waitFor(() => expect(phase()).toBe("ready"));
    for (const code of ["wait_for_reset", "add_token"]) {
      expect(document.querySelector(`[data-action="${code}"]`)).toBeTruthy();
    }
  });

  it("asks nothing while offline and reads once the connection is back", async () => {
    const toggle = await openSettings();
    setOnline(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(phase()).toBe("offline"));
    expect(env.requests).toHaveLength(0);
    setOnline(true);
    await waitFor(() => expect(phase()).toBe("ready"));
    expect(env.requests).toHaveLength(1);
  });

  it("drops an answer that arrives after the section was closed", async () => {
    let finish!: (value: HttpResponse) => void;
    env.answer = () => new Promise((resolve) => (finish = resolve as typeof finish));
    const toggle = await openSettings();
    fireEvent.click(toggle);
    await waitFor(() => expect(env.requests).toHaveLength(1));
    fireEvent.click(toggle);
    expect((env.requests[0] as HttpRequest).signal?.aborted).toBe(true);
    await act(async () => finish(ok({})));
    expect(getSyncBudgetState().snapshot).toBeNull();
  });

  it("explains a session without a connection to GitHub", async () => {
    fireEvent.click(await openSettings());
    await waitFor(() => expect(phase()).toBe("ready"));
    act(() => setSyncBudgetSource(null));
    expect(phase()).toBe("unavailable");
    expect(screen.queryByTestId("sync-budget-refresh")).toBeNull();
  });
});

describe("local metadata", () => {
  it("counts the people, the own stars and the library", () => {
    const state = liveState();
    const meta = syncBudgetMetadata(state, { pending: 2, deadLetter: 1 });
    expect(meta).toEqual({
      trackedPeople: state.config.tastemakers.length,
      ownStars: 1,
      libraryRepos: Object.keys(state.repos).length,
      lastSyncedAt: state.config.lastSyncedAt,
      pendingWrites: 2,
      failedWrites: 1,
    });
  });

  it("estimates nothing for the demo or without anybody to sync", () => {
    expect(syncBudgetMetadata(createDemoState())).toBeNull();
    const state = liveState();
    expect(syncBudgetMetadata({ ...state, config: { ...state.config, me: "", tastemakers: [] } })).toBeNull();
  });
});

it("forgets the figures of a replaced reader", () => {
  const first = { authenticated: true, readRateLimit: async () => null };
  setSyncBudgetSource(first);
  rememberSyncBudget(first, { resources: { core: { limit: 1, remaining: 1 } } });
  expect(getSyncBudgetState().snapshot).not.toBeNull();
  setSyncBudgetSource({ ...first });
  expect(getSyncBudgetState().snapshot).toBeNull();
  rememberSyncBudget(first, { resources: {} });
  expect(getSyncBudgetState().snapshot).toBeNull();
  setSyncBudgetSource(null);
});
