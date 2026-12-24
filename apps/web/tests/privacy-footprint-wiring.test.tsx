// @vitest-environment happy-dom
/** The privacy footprint in Settings, reached through the real App, and how it measures. */
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { buildPrivacyFootprint, type AsterismState, type FootprintMetric } from "@asterism/core";
import { createDemoState } from "@asterism/core/demo";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ state: null as unknown, token: "", requests: [] as string[] }));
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
      request: async ({ url }: { url: string }) => {
        env.requests.push(url);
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
const { footprintFacts, measureDatabase, measureFootprint, measureLocalStorage, measureState, readStorageEstimate } =
  await import("../src/views/settings/privacyFootprintMetrics");
await preloadLazyViews();
configure({ asyncUtilTimeout: 5_000 });

/** Built at run time, so that no secret scanner mistakes this file for a leak. */
const TOKEN = ["gh", "p_", "Z9y8".repeat(9)].join("");
const NOTE = "a very private note";
const QUEUE = [{ fullName: "Acme/One", status: "queued", goalNote: NOTE }, { fullName: "acme/two", status: "done" }];

function setStorageManager(manager: unknown) {
  Object.defineProperty(navigator, "storage", { configurable: true, value: manager });
}
function liveState(): AsterismState {
  const base = createDemoState();
  return {
    ...base,
    demoSeed: false,
    decisions: { "a/b": { repo: "a/b", decision: "keep", decidedAt: "2026-12-01T00:00:00Z", note: NOTE } },
    decisionAnnotations: { "c/d": { note: "x" } },
    config: { ...base.config, mode: "live", me: "ann", uiLanguage: "en" },
  };
}
const totals = (metrics: FootprintMetric[]) =>
  Object.fromEntries(
    buildPrivacyFootprint({ metrics }).categories.map(({ id, items, bytes }) => [id, { items, bytes }]),
  );

beforeEach(() => {
  localStorage.clear();
  download.mockReset();
  env.state = liveState();
  env.token = "";
  env.requests = [];
  setStorageManager({ estimate: async () => ({ usage: 1024, quota: 4096 }), persisted: async () => true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setStorageManager(undefined);
});

async function openSettings() {
  render(<App />);
  fireEvent.click(await screen.findByTestId("nav-settings", {}, { timeout: 10_000 }));
  return screen.findByTestId("privacy-footprint-toggle");
}
const cells = (category: string) =>
  [...screen.getByTestId(`privacy-footprint-${category}`).querySelectorAll("td")].map((td) => td.textContent);
const status = (guarantee: string) =>
  document.querySelector<HTMLElement>(`[data-guarantee="${guarantee}"]`)!.dataset.status;

describe("privacy footprint in Settings", () => {
  it("measures nothing until it is opened, and folds away again", async () => {
    const estimate = vi.fn(async () => ({ usage: 1024, quota: 4096 }));
    setStorageManager({ estimate });
    const toggle = await openSettings();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(estimate).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    const bar = await screen.findByTestId("privacy-footprint-storage");
    expect(bar.getAttribute("aria-valuenow")).toBe("25");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)!.hidden).toBe(false);

    fireEvent.click(toggle);
    expect(screen.queryByTestId("privacy-footprint-panel")).toBeNull();
  });

  it("shows the real figures and reads them again on request", async () => {
    localStorage.setItem("asterism:reading-queue", JSON.stringify(QUEUE));
    fireEvent.click(await openSettings());
    await screen.findByRole("table", { name: "What is stored" });
    // The saved state can arrive after the first measurement.
    await waitFor(() => expect(cells("decisions")[0]).toBe("2"));
    const repos = Object.keys((env.state as AsterismState).repos).length;
    expect(cells("library")[0]).toBe(repos.toLocaleString("en"));
    expect(cells("queue")[0]).toBe("2");
    // No database in this environment.
    expect(cells("cache")).toEqual(["—", "Not measured", "—"]);

    localStorage.setItem("asterism:reading-queue", JSON.stringify(QUEUE.slice(1)));
    fireEvent.click(screen.getByTestId("privacy-footprint-refresh"));
    await waitFor(() => expect(cells("queue")[0]).toBe("1"));
    expect(env.requests).toEqual([]);
  });

  it("points out a key in the browser, and never shows or exports it or a note", async () => {
    env.token = TOKEN;
    localStorage.setItem("asterism_secret_github_token", TOKEN);
    localStorage.setItem("asterism:reading-queue", JSON.stringify(QUEUE));
    fireEvent.click(await openSettings());
    await screen.findByRole("table", { name: "What is stored" });
    expect(status("credentials")).toBe("notice");
    await waitFor(() => expect(status("outbound")).toBe("notice"));
    fireEvent.click(screen.getByTestId("privacy-footprint-download"));
    const { content, filename } = download.mock.calls[0][0];
    expect(filename).toMatch(/^asterism-privacy-footprint-\d{4}-\d\d-\d\d\.md$/);
    for (const text of [content, screen.getByTestId("privacy-footprint-section").innerHTML]) {
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain(NOTE);
      expect(text).not.toMatch(/acme/i);
    }
  });

  it("stays calm when the browser refuses everything", async () => {
    setStorageManager({
      estimate: () => {
        throw new Error("blocked");
      },
    });
    fireEvent.click(await openSettings());
    expect(await screen.findByTestId("privacy-footprint-unsupported")).toBeTruthy();
    expect(status("local_only")).toBe("kept");
    expect(status("credentials")).toBe("kept");
  });
});

it("measures again when other data takes over, and only then on its own", async () => {
  const { PrivacyFootprintHost } = await import("../src/views/settings/PrivacyFootprintHost");
  const connection = { hasManualKey: false, hasEnvironmentKey: false, hasGithubToken: false, llmEnabled: false };
  const live = liveState();
  const view = render(<PrivacyFootprintHost state={live} locale="en" {...connection} />);
  await waitFor(() => expect(cells("decisions")[0]).toBe("2"));
  const estimate = vi.fn(async () => ({ usage: 1, quota: 2 }));
  setStorageManager({ estimate });
  view.rerender(<PrivacyFootprintHost state={{ ...live, events: [] }} locale="ja" {...connection} />);
  expect(estimate).not.toHaveBeenCalled();
  const demo = { ...live, decisions: {}, config: { ...live.config, mode: "demo" as const } };
  view.rerender(<PrivacyFootprintHost state={demo} locale="en" {...connection} />);
  await waitFor(() => expect(cells("decisions")[0]).toBe("1"));
  expect(estimate).toHaveBeenCalledTimes(1);
});

describe("measuring", () => {
  it("covers every part of the state", () => {
    const state = liveState();
    const sizes = totals(measureState({ ...state, futureField: "abc" } as AsterismState));
    const sum = Object.values(sizes).reduce((n, { bytes }) => n + (bytes ?? 0), 0);
    const expected = Object.values({ ...state, futureField: "abc" }).reduce<number>(
      (n, value) => n + (value === undefined ? 0 : new TextEncoder().encode(JSON.stringify(value)).length),
      0,
    );
    expect(sum).toBe(expected);
    expect(sizes.rules).toEqual({ items: 0, bytes: 0 });
  });

  it("sorts the entries of localStorage, and leaves out secrets and other apps", () => {
    localStorage.setItem("asterism_secret_github_token", TOKEN);
    localStorage.setItem("someone-else", "x".repeat(999));
    localStorage.setItem("asterism:signal-watchlist", JSON.stringify({ watches: [] }));
    localStorage.setItem("asterism:library-changelog-baseline", "{}");
    localStorage.setItem("asterism:decision-reviews", "[]");
    localStorage.setItem("asterism_theme", "dark");
    const { metrics, fallbackBytes } = measureLocalStorage();
    expect(totals(metrics)).toEqual({
      decisions: { items: null, bytes: "asterism:decision-reviews".length + 2 },
      queue: { items: 0, bytes: 0 },
      watchlist: { items: 0, bytes: "asterism:signal-watchlist".length + 14 },
      snapshots: { items: 1, bytes: "asterism:library-changelog-baseline".length + 2 },
      settings: { items: null, bytes: "asterism_theme".length + 4 },
    });
    expect(fallbackBytes).toBeNull();
  });

  it("does not count the built-in example watches, which are not stored", () => {
    expect(totals(measureLocalStorage().metrics).watchlist).toEqual({ items: 0, bytes: 0 });
  });

  it("reports blocked storage as unknown", () => {
    const blocked = {
      get length(): number {
        throw new Error("SecurityError");
      },
    } as unknown as Storage;
    for (const storage of [null, blocked]) {
      expect(totals(measureLocalStorage(storage).metrics).queue).toEqual({ items: null, bytes: null });
    }
  });

  it("gives up on a database that never answers", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("indexedDB", { open: () => ({}) });
      const sizes = measureDatabase();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await sizes).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not count the only copy of the state twice", async () => {
    localStorage.setItem("asterism_v2_state_fallback", "x".repeat(5_000));
    expect(totals((await measureFootprint(liveState())).metrics).snapshots.bytes).toBe(0);
  });

  it("reads the estimate without asking for a permission", async () => {
    const persist = vi.fn();
    setStorageManager({ estimate: async () => ({ usage: 1, quota: 2 }), persisted: async () => false, persist });
    expect(await readStorageEstimate()).toEqual({ usage: 1, quota: 2, persisted: false });
    setStorageManager({ estimate: () => Promise.reject(new Error("no")), persist });
    expect(await readStorageEstimate()).toBeNull();
    setStorageManager(undefined);
    expect(await readStorageEstimate()).toBeNull();
    expect(persist).not.toHaveBeenCalled();
  });
});

describe("facts", () => {
  const OFF = { hasManualKey: false, hasEnvironmentKey: false, hasGithubToken: false, llmEnabled: false };
  const facts = (config: Partial<AsterismState["config"]> = {}, connection: Partial<typeof OFF> = {}) => {
    const state = liveState();
    return footprintFacts({ config: { ...state.config, ...config } }, { ...OFF, ...connection });
  };
  const llm = (baseUrl: string) => ({ llm: { ...liveState().config.llm, baseUrl } });

  it("names the least protected place of a key", () => {
    expect(facts().credentials).toBe("none");
    expect(facts({}, { hasEnvironmentKey: true }).credentials).toBe("environment");
    expect(facts({}, { hasEnvironmentKey: true, hasManualKey: true }).credentials).toBe("browser");
  });

  it("tells the keychain of the desktop app from its fallback", () => {
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    expect(facts({}, { hasManualKey: true })).toMatchObject({ platform: "desktop", credentials: "keychain" });
    localStorage.setItem("asterism_secret_llm_api_key", TOKEN);
    expect(facts({}, { hasManualKey: true }).credentials).toBe("browser");
  });

  it("knows where data goes", () => {
    expect(facts().githubSync).toBe(false);
    expect(facts({}, { hasGithubToken: true }).githubSync).toBe(true);
    expect(facts({ mode: "demo" }, { hasGithubToken: true }).githubSync).toBe(false);
    expect(facts({ gistSync: undefined, autoGistSync: true }).gistBackup).toBe("off");
    expect(facts({ gistSync: { gistId: "1" } }).gistBackup).toBe("manual");
    expect(facts({ gistSync: { gistId: "1" }, autoGistSync: true }).gistBackup).toBe("automatic");
    expect(facts().aiProvider).toBe("off");
    const enabled = { llmEnabled: true };
    expect(facts(llm("http://localhost:11434"), enabled).aiProvider).toBe("local");
    expect(facts(llm("http://[::1]:8080/v1"), enabled).aiProvider).toBe("local");
    for (const url of ["https://api.example.com/v1", "https://localhost.example.com", "nonsense"]) {
      expect(facts(llm(url), enabled).aiProvider).toBe("remote");
    }
  });
});
