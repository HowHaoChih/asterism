import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

// Route-based network controls must see requests before an offline cache can serve them.
test.use({ serviceWorkers: "block" });

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

interface Tracker {
  blockedExternal: string[];
  pageErrors: string[];
}

async function guardNetwork(page: Page, opts: { noBridge?: boolean } = {}): Promise<Tracker> {
  const tracker: Tracker = { blockedExternal: [], pageErrors: [] };
  page.on("pageerror", (err) => tracker.pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (opts.noBridge && url.includes("/api/local/bootstrap")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ available: false }),
      });
    }
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const host = new URL(url).hostname;
    if (LOCAL_HOSTS.includes(host)) return route.continue();
    if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
    tracker.blockedExternal.push(url);
    return route.abort();
  });
  return tracker;
}

async function openApp(page: Page, opts: { noBridge?: boolean } = {}): Promise<Tracker> {
  const tracker = await guardNetwork(page, opts);
  await page.goto("/");
  await expect(page.getByTestId("nav-explore")).toBeVisible();
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  return tracker;
}

async function readPersistedState(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asterism_v2", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const raw = await new Promise<
        | {
            state?: Record<string, unknown>;
            storageFormat?: string;
            sections?: string[];
          }
        | undefined
      >((resolve, reject) => {
        const tx = db.transaction("state", "readonly");
        const get = tx.objectStore("state").get("primary");
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      if (!raw) return null;
      if (raw.storageFormat === "sliced-v1" && Array.isArray(raw.sections)) {
        return await new Promise<Record<string, unknown>>((resolve, reject) => {
          const tx = db.transaction("state", "readonly");
          const store = tx.objectStore("state");
          const out: Record<string, unknown> = {};
          for (const name of raw.sections ?? []) {
            const get = store.get(`section:${name}`);
            get.onsuccess = () => {
              out[name] = get.result;
            };
            get.onerror = () => reject(get.error);
          }
          tx.oncomplete = () => resolve(out);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      }
      return raw.state ?? null;
    } finally {
      db.close();
    }
  });
}

async function readPersistedRevision(page: Page): Promise<number | null> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("asterism_v2", 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const raw = await new Promise<{ revision?: number } | undefined>((resolve, reject) => {
        const tx = db.transaction("state", "readonly");
        const get = tx.objectStore("state").get("primary");
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      return typeof raw?.revision === "number" ? raw.revision : null;
    } finally {
      db.close();
    }
  });
}

async function seedFallbackState(page: Page, state: Record<string, unknown>): Promise<void> {
  await page.evaluate((next) => {
    localStorage.setItem(
      "asterism_v2_state_fallback",
      JSON.stringify({
        __asterismEnvelope: 1,
        revision: 9999,
        savedAt: Date.now() + 60_000_000,
        state: next,
      }),
    );
  }, state);
  await page.reload();
  await expect(page.getByTestId("nav-explore")).toBeVisible();
}

async function waitForPersistedDemo(page: Page): Promise<Record<string, unknown>> {
  let state: Record<string, unknown> | null = null;
  await expect
    .poll(
      async () => {
        state = await readPersistedState(page);
        return Boolean(state);
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  if (!state) throw new Error("demo state was not persisted");
  return state;
}

test.describe("data safety journeys", () => {
  test("live reset asks first, downloads a backup, and cancel leaves real data untouched", async ({
    page,
  }) => {
    const tracker = await openApp(page);
    const saved = (await waitForPersistedDemo(page)) as {
      config: Record<string, unknown>;
      repos: Record<string, unknown>;
      events: unknown[];
      decisions: Record<string, unknown>;
      [key: string]: unknown;
    };
    const live = JSON.parse(JSON.stringify(saved)) as typeof saved;
    live.config.mode = "live";
    live.demoSeed = false;
    live.config.me = "real-user";
    live.config.lastSyncedAt = "2026-11-15T00:00:00Z";
    live.events.push({
      login: "real-user",
      repo: "liveorg/live-repo",
      starredAt: "2026-11-15T00:00:00Z",
      starsWhenSeen: 9,
    });
    live.repos["liveorg/live-repo"] = {
      fullName: "liveorg/live-repo",
      description: "Live repo",
      language: "TypeScript",
      stars: 123,
      topics: [],
      createdAt: "2026-01-01T00:00:00Z",
      pushedAt: "2026-11-15T00:00:00Z",
      archived: false,
      htmlUrl: "https://github.com/liveorg/live-repo",
    };
    live.decisions["liveorg/live-repo"] = {
      repo: "liveorg/live-repo",
      decision: "keep",
      decidedAt: "2026-11-15T00:00:00Z",
      note: "real note",
      tags: ["keepme"],
      actionId: "real-action-1",
    };
    await seedFallbackState(page, live);
    await page.getByTestId("nav-settings").click();
    await expect(page.locator("aside").getByText("@real-user").first()).toBeVisible();

    const resetButton = page.getByRole("button", { name: "還原範例快照" });
    const downloadPromise = page.waitForEvent("download");
    await resetButton.click();
    const download = await downloadPromise;
    const backupPath = await download.path();
    if (!backupPath) throw new Error("backup download missing");
    const backup = JSON.parse(await readFile(backupPath, "utf8")) as {
      config: { mode: string };
      repos: Record<string, unknown>;
      decisions: Record<string, { note?: string }>;
    };
    expect(backup.config.mode).toBe("live");
    expect(backup.repos["liveorg/live-repo"]).toBeDefined();
    expect(backup.decisions["liveorg/live-repo"]?.note).toBe("real note");

    const dialog = page.getByTestId("safety-confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("星標事件：1 筆");
    await expect(dialog).toContainText("專案：1 個");
    await expect(dialog).toContainText("決策：1 筆");
    await expect(dialog).toContainText("筆記：1 筆");
    await expect(dialog).toContainText("完整備份");

    // Cancel: nothing changes, still live mode (no demo reset toast).
    await page.getByTestId("safety-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("aside").getByText("@real-user").first()).toBeVisible();
    await expect(page.locator(".toast-pill")).toHaveCount(0);

    // Confirm: demo snapshot restored and the live repo is gone.
    const secondDownload = page.waitForEvent("download");
    await resetButton.click();
    await secondDownload;
    await expect(dialog).toBeVisible();
    await page.getByTestId("safety-confirm-ok").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("aside").getByText("範例體驗快照").first()).toBeVisible({
      timeout: 10_000,
    });
    await expect
      .poll(
        async () => {
          const state = (await readPersistedState(page)) as {
            config?: { mode?: string };
            repos?: Record<string, unknown>;
          } | null;
          return Boolean(
            state &&
              state.config?.mode === "demo" &&
              !(state.repos && "liveorg/live-repo" in state.repos),
          );
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("applying a Starter Pack in demo asks first, keeps real data, and guides sync", async ({
    page,
  }) => {
    const tracker = await openApp(page);
    const target = (await page.getByTestId("repo-row").nth(0).getAttribute("data-repo")) ?? "";
    await page.keyboard.press("s");
    await expect(page.locator(".toast-pill")).toContainText(target);

    await page.getByTestId("nav-people").click();
    const card = page.getByTestId("coldstart-card");
    const applyButton = card
      .getByTestId("coldstart-pack-ai-infra")
      .getByRole("button", { name: "套用此組合" });

    await applyButton.click();
    const dialog = page.getByTestId("safety-confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("將清除目前的範例資料並切換為實機模式");
    await expect(dialog).toContainText("同步星標");
    await page.getByTestId("safety-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);

    // Cancel kept the demo session and its rows untouched.
    await page.getByTestId("nav-explore").click();
    await expect(page.locator("aside").getByText("範例體驗快照").first()).toBeVisible();
    await expect(page.getByTestId("repo-row").first()).toBeVisible();

    await page.getByTestId("nav-people").click();
    await applyButton.click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("safety-confirm-ok").click();
    await expect(dialog).toHaveCount(0);
    const toast = page.locator(".toast-pill");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("實機模式");
    await expect(toast).toContainText("同步星標");

    // live-mode Explore empty state explains the switch and links to sync / settings.
    await page.getByTestId("nav-explore").click();
    await expect(page.getByText("已切換為實機模式").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "立即同步星標" })).toBeVisible();

    // the user's own decision from the demo session was not deleted.
    await page.getByTestId("nav-library").click();
    await expect(
      page.locator(`[data-testid="library-saved-item"][data-repo="${target}"]`),
    ).toHaveCount(1);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("following import from demo also asks before clearing demo data", async ({ page }) => {
    const tracker: Tracker = { blockedExternal: [], pageErrors: [] };
    page.on("pageerror", (err) => tracker.pageErrors.push(String(err)));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.includes("/api/local/bootstrap")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ available: false }),
        });
      }
      if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
        return route.continue();
      }
      const parsed = new URL(url);
      if (LOCAL_HOSTS.includes(parsed.hostname)) return route.continue();
      if (parsed.hostname === "api.github.com" && parsed.pathname.endsWith("/following")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify([
            { login: "alice", type: "User" },
            { login: "bob", type: "User" },
          ]),
        });
      }
      if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
      tracker.blockedExternal.push(url);
      return route.abort();
    });

    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    const saved = (await waitForPersistedDemo(page)) as {
      config: Record<string, unknown>;
      [key: string]: unknown;
    };
    const demoWithLogin = JSON.parse(JSON.stringify(saved)) as typeof saved;
    demoWithLogin.config.mode = "demo";
    demoWithLogin.demoSeed = true;
    demoWithLogin.config.me = "my-handle";
    await seedFallbackState(page, demoWithLogin);

    await page.getByTestId("nav-people").click();
    await page.getByTestId("coldstart-following-import-button").click();
    await expect(page.getByRole("button", { name: "確認匯入" })).toBeVisible();
    await page.getByRole("button", { name: "確認匯入" }).click();

    const dialog = page.getByTestId("safety-confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("匯入 @my-handle 的 GitHub Following");
    await expect(dialog).toContainText("將清除目前的範例資料並切換為實機模式");
    await page.getByTestId("safety-confirm-cancel").click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("aside").getByText("範例體驗快照").first()).toBeVisible();

    // Import again and confirm: mode switches to live and the toast points to sync.
    await page.getByTestId("coldstart-following-import-button").click();
    await expect(page.getByRole("button", { name: "確認匯入" })).toBeVisible();
    await page.getByRole("button", { name: "確認匯入" }).click();
    await expect(dialog).toBeVisible();
    await page.getByTestId("safety-confirm-ok").click();
    await expect(dialog).toHaveCount(0);
    const toast = page.locator(".toast-pill");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("實機模式");
    await expect(toast).toContainText("同步星標");
    await page.getByTestId("nav-explore").click();
    await expect(page.getByText("已切換為實機模式").first()).toBeVisible();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("Z undo keeps the note and tags written after deciding", async ({ page }) => {
    const tracker = await openApp(page);
    const target = (await page.getByTestId("repo-row").nth(0).getAttribute("data-repo")) ?? "";
    await page.keyboard.press("s");
    await expect(page.locator(".toast-pill")).toContainText(target);

    await page.getByTestId("nav-library").click();
    const item = page.locator(`[data-testid="library-saved-item"][data-repo="${target}"]`);
    await expect(item).toHaveCount(1);
    await item.getByRole("button", { name: /加筆記|編輯筆記/ }).click();
    await item.getByPlaceholder("寫下備註", { exact: true }).fill("重要筆記-請保留");
    await item.getByPlaceholder(/自訂標籤/).fill("keepme");
    await item.getByRole("button", { name: "儲存筆記" }).click();
    await expect(item).toContainText("重要筆記-請保留");
    await expect(item).toContainText("#keepme");

    await page.getByTestId("nav-explore").click();
    await page.keyboard.press("z");
    await expect(page.locator(".toast-pill")).toContainText("筆記與標籤已保留");
    await expect(page.locator(`[data-testid="repo-row"][data-repo="${target}"]`)).toHaveCount(1);

    // The decision is gone but the annotation is preserved in persisted state.
    await expect
      .poll(
        async () => {
          const state = (await readPersistedState(page)) as {
            decisions?: Record<string, unknown>;
            decisionAnnotations?: Record<string, { note?: string; tags?: string[] }>;
          } | null;
          const annotation = state?.decisionAnnotations?.[target];
          return Boolean(
            state &&
              !(state.decisions && target in state.decisions) &&
              annotation?.note === "重要筆記-請保留" &&
              annotation?.tags?.includes("keepme"),
          );
        },
        { timeout: 10_000 },
      )
      .toBe(true);

    // Deciding again brings the note/tags back into the Library item.
    await page
      .locator(`[data-testid="repo-row"][data-repo="${target}"]`)
      .getByRole("button", { name: /收錄|Keep/ })
      .first()
      .click();
    await page.getByTestId("nav-library").click();
    const restored = page.locator(`[data-testid="library-saved-item"][data-repo="${target}"]`);
    await expect(restored).toHaveCount(1);
    await expect(restored).toContainText("重要筆記-請保留");
    await expect(restored).toContainText("#keepme");

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("a live-mode empty Explore offers sync and settings entry points", async ({ page }) => {
    const tracker = await openApp(page, { noBridge: true });
    const saved = (await waitForPersistedDemo(page)) as {
      config: Record<string, unknown>;
      events: unknown[];
      repos: Record<string, unknown>;
      decisions: Record<string, unknown>;
      [key: string]: unknown;
    };
    const emptyLive = JSON.parse(JSON.stringify(saved)) as typeof saved;
    emptyLive.config.mode = "live";
    emptyLive.demoSeed = false;
    emptyLive.events = [];
    emptyLive.repos = {};
    emptyLive.decisions = {};
    emptyLive.suggestions = [];
    emptyLive.trending = { repoNames: [], updatedAt: null };
    await seedFallbackState(page, emptyLive);

    await expect(page.getByText("已切換為實機模式").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "立即同步星標" })).toBeVisible();
    const settingsButton = page.getByRole("button", { name: "前往設定（帳號／Token）" });
    await expect(settingsButton).toBeVisible();
    await settingsButton.click();
    await expect(page.getByRole("heading", { level: 1, name: "設定" })).toBeVisible();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("a language change survives an immediate reload without an extra hydration write", async ({
    page,
  }) => {
    const tracker = await openApp(page);
    await waitForPersistedDemo(page);
    // Let the initial first-run save settle before capturing the revision.
    await page.waitForTimeout(800);
    const revisionBefore = await readPersistedRevision(page);
    expect(revisionBefore).not.toBeNull();

    // The app applies the new language to its state only once the lazy dictionary chunk
    // (build) or module (dev server) has arrived, and saving that change is a legitimate
    // write. Hold the request until the reload, so the old page cannot win that race.
    let holdDictionary = true;
    let dictionaryRequested = false;
    await page.route(/\/(assets\/ko-[^/]+\.js|locales\/ko\.ts)(\?.*)?$/, (route) => {
      if (!holdDictionary) return route.fallback();
      dictionaryRequested = true;
    });

    const select = page.locator("aside select").first();
    await select.selectOption("ko");
    await expect.poll(() => dictionaryRequested).toBe(true);
    // Reload immediately, without the dictionary having reached the old page.
    holdDictionary = false;
    await page.reload();
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "ko");
    await expect(page.locator("aside select").first()).toHaveValue("ko");

    await page.waitForTimeout(1200);
    const revisionAfter = await readPersistedRevision(page);
    expect(revisionAfter).toBe(revisionBefore);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("rate-limited sync shows a concise toast that points to the full banner", async ({
    page,
  }) => {
    const tracker: Tracker = { blockedExternal: [], pageErrors: [] };
    page.on("pageerror", (err) => tracker.pageErrors.push(String(err)));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.includes("/api/local/bootstrap")) {
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ available: false }),
        });
      }
      if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
        return route.continue();
      }
      const parsed = new URL(url);
      if (LOCAL_HOSTS.includes(parsed.hostname)) return route.continue();
      if (parsed.hostname === "api.github.com") {
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          headers: {
            "access-control-allow-origin": "*",
            "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-reset",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600),
          },
          body: JSON.stringify({ message: "API rate limit exceeded" }),
        });
      }
      if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
      tracker.blockedExternal.push(url);
      return route.abort();
    });

    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await page.getByTestId("nav-settings").click();
    const login = page.getByTestId("github-login-input");
    await login.fill("octocat");
    await page.getByRole("button", { name: "套用" }).first().click();
    await page.getByRole("button", { name: "立即同步星標" }).click();

    const toast = page.locator(".toast-pill");
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await expect(toast).toContainText("橫幅");
    const toastText = (await toast.textContent()) ?? "";

    await page.getByTestId("nav-explore").click();
    const banner = page.getByTestId("explore-sync-banner");
    await expect(banner).toBeVisible();
    const bannerText = (await banner.textContent()) ?? "";
    await expect(banner).toContainText("額度受限");
    expect(bannerText.length).toBeGreaterThan(toastText.length);
    // The retry clock lives in the banner, never duplicated into the toast.
    await expect(banner).toContainText("可重試");
    expect(toastText).not.toContain("可重試");
    expect(toastText).not.toBe(bannerText);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });
});
