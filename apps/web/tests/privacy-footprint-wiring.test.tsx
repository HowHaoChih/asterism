// @vitest-environment happy-dom
/** The privacy footprint in Settings, reached through the real App, and how it measures. */
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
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
const {
  footprintFacts,
  localStorageCategory,
  measureDatabase,
  measureFootprint,
  measureLocalStorage,
  measureState,
  readStorageEstimate,
} = await import("../src/views/settings/privacyFootprintMetrics");
const { writeContributionSteps } = await import("../src/lib/contributionBlueprintStorage");
const { lastVisitStorageKey } = await import("../src/lib/lastVisitStorage");
const { emptyWeeklyReviewRecord, weeklyReviewStorageKey, writeWeeklyReviewWeek } = await import(
  "../src/lib/weeklyReviewStorage"
);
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
    expect(screen.queryByTestId("sync-folder-section")).toBeNull();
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
    const footprint = screen.getByTestId("privacy-footprint-section");
    expect(footprint.textContent).toContain("github.com/login/device/code");
    expect(footprint.textContent).toContain("github.com/login/oauth/access_token");
    expect(env.requests.some((url) => url.includes("github.com/login/"))).toBe(false);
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
      reviews: { items: 0, bytes: 0 },
      watchlist: { items: 0, bytes: "asterism:signal-watchlist".length + 14 },
      snapshots: { items: 1, bytes: "asterism:library-changelog-baseline".length + 2 },
      settings: { items: null, bytes: "asterism_theme".length + 4 },
    });
    expect(fallbackBytes).toBeNull();
  });

  it.each([
    ["asterism:decision-reviews", "decisions"],
    ["asterism:reading-queue", "queue"],
    ["asterism:spaced-review", "queue"],
    ["asterism:reading-sessions", "queue"],
    ["asterism:github-write-account:11", "queue"],
    ["asterism:github-write-intent:follow:fixture", "queue"],
    ["asterism:weekly-review:demo", "reviews"],
    ["asterism:contribution-blueprints", "reviews"],
    ["asterism:daily-brief:demo", "reviews"],
    ["asterism:signal-watchlist", "watchlist"],
    ["asterism:library-changelog-baseline", "snapshots"],
    ["asterism:last-visit:ann", "snapshots"],
    ["asterism:appearance-preferences", "settings"],
    ["asterism:curation-habit-goals", "settings"],
    ["asterism:explore-filter-presets", "settings"],
    ["asterism:list-density", "settings"],
    ["asterism:onboarding-checklist", "settings"],
    ["asterism:github-write-permissions:11", "settings"],
    ["asterism:github-write-credential-revision", "settings"],
    ["asterism:palette-history", "settings"],
    ["asterism:gist-auto-pending", "settings"],
    ["asterism:gist-auto-review-history", "settings"],
    ["asterism:gist-credential-changed", "settings"],
    ["asterism:gist-sync-queue", "settings"],
    ["asterism:gist-create-pending:11", "settings"],
    ["asterism:gist-create-recovered:11", "settings"],
    ["asterism:gist-sync-history", "settings"],
    ["asterism_theme", "settings"],
    ["asterism_ui_language", "settings"],
  ] as const)("counts %s once, as %s, even when it is broken", (key, category) => {
    expect(localStorageCategory(key)).toBe(category);
    const broken = "{星";
    localStorage.setItem(key, broken);
    const sizes = totals(measureLocalStorage().metrics);
    const bytes = new TextEncoder().encode(key + broken).length;
    expect(sizes[category].bytes).toBe(bytes);
    expect(Object.values(sizes).reduce((sum, size) => sum + (size.bytes ?? 0), 0)).toBe(bytes);
  });

  it("knows every key the sources write", () => {
    const src = resolve(import.meta.dirname, "../src");
    const names = readdirSync(src, { recursive: true, encoding: "utf8" })
      // `src/build` runs while building, and only names its plugins like that.
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|^build[\\/]/.test(file))
      .flatMap((file) => readFileSync(join(src, file), "utf8").match(/(?<=["'`])asterism[:_][\w:-]+(?=["'`$])/g) ?? []);
    const elsewhere = [
      "asterism_v2", // The database.
      "asterism_v2_state_fallback", // Measured as a copy of the state.
      "asterism_v2_unload_journal", // Measured with that copy, as is the next one.
      "asterism_v2_unload_journal_desktop",
      "asterism_secret_", // Never measured.
      "asterism_share", // A transient URL query parameter, not local storage.
      "asterism:tray-action", // An event.
      "asterism:external-link-failed", // An event with no URL or other payload.
      "asterism:notification-permission-changed", // An event.
      "asterism:pwa-update", // The service worker update event.
      "asterism:gist-auto-queue", // Events for the Gist scheduler.
      "asterism:gist-auto-check",
      "asterism:gist-auto-retry",
      "asterism:gist-content-change",
      "asterism:backup-restored", // sessionStorage, as is the next one.
      "asterism:star-chart-drawn",
    ];
    const found = [...new Set(names)].filter((name) => !elsewhere.includes(name));
    expect(found.length).toBeGreaterThan(10);
    expect(found.filter((name) => localStorageCategory(name) === null)).toEqual([]);
  });

  it("keeps unknown entries of this app under settings, and similar names out", () => {
    const unknown = ["asterism:future-feature", "asterism:last-visitor:demo", "asterism:", "asterism:__proto__"];
    for (const key of unknown) {
      expect(localStorageCategory(key)).toBeNull();
      localStorage.setItem(key, "\u0000{");
    }
    for (const key of ["asterisms", "asterism-other:last-visit", "my:asterism:last-visit"]) {
      localStorage.setItem(key, "x".repeat(99));
    }
    const sizes = totals(measureLocalStorage().metrics);
    expect(sizes.settings).toEqual({ items: null, bytes: unknown.reduce((sum, key) => sum + key.length + 2, 0) });
    expect(sizes.snapshots).toEqual({ items: 0, bytes: 0 });
  });

  it("counts the reviewed weeks and checklists, and the visits of every library", () => {
    const record = emptyWeeklyReviewRecord();
    writeWeeklyReviewWeek("demo", "2026-W50", record);
    writeWeeklyReviewWeek("demo", "2026-W51", record);
    writeWeeklyReviewWeek("ann", "2026-W51", record);
    // Broken, and a name that would lead to the entry of "ann".
    localStorage.setItem(weeklyReviewStorageKey("bob"), "{");
    localStorage.setItem("asterism:weekly-review:ANN", "[]");
    writeContributionSteps("acme/one", ["readme"]);
    writeContributionSteps("acme/two", ["readme", "issue"]);
    for (const scope of ["demo", "ann"]) localStorage.setItem(lastVisitStorageKey(scope), "{}");
    const sizes = totals(measureLocalStorage().metrics);
    expect(sizes.reviews.items).toBe(5);
    expect(sizes.snapshots.items).toBe(2);
    expect(sizes.settings).toBeUndefined();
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
      const sizes = totals(measureLocalStorage(storage).metrics);
      expect(sizes.queue).toEqual({ items: null, bytes: null });
      expect(sizes.reviews).toEqual({ items: null, bytes: null });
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
