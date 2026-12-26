import { expect, test, type Page } from "@playwright/test";

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
const ROW = "li.library-row[data-repo]";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    return route.abort();
  });
});

async function openLibrary(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId("nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
}

test("returns to the same tab and filters after visiting People", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("searchbox").fill("stars:>1000");
  await page.getByTestId("library-sort").selectOption("name");
  await page.locator("#library-tab-skipped").click();
  await expect(page.locator("#library-tab-skipped")).toHaveAttribute("aria-selected", "true");

  await page.getByTestId("nav-people").click();
  await expect(page.getByTestId("nav-people")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("nav-library").click();

  await expect(page.locator("#library-tab-skipped")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("searchbox")).toHaveValue("stars:>1000");
  await page.locator("#library-tab-saved").click();
  await expect(page.getByTestId("library-sort")).toHaveValue("name");
});

test("falls back to all repositories when the selected collection is deleted", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("button", { name: "新增清單" }).click();
  const name = page.getByRole("textbox", { name: "新增清單" });
  await name.fill("Temporary collection");
  await name.press("Enter");
  const collection = page.getByTestId(/^library-list-/).filter({ hasText: "Temporary collection" });
  await expect(collection).toBeVisible();
  await collection.click();
  await expect(page.getByRole("heading", { level: 2, name: "Temporary collection" })).toBeVisible();

  await page.getByRole("button", { name: "刪除清單" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "刪除清單" });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "刪除清單" }).click();

  await expect(collection).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "全部專案" })).toBeVisible();
  await expect(page.locator(ROW)).toHaveCount(20);
});

async function readPersistedState(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("asterism_v2", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const raw = await new Promise<
        | { state?: Record<string, unknown>; storageFormat?: string; sections?: string[] }
        | undefined
      >((resolve, reject) => {
        const request = db.transaction("state", "readonly").objectStore("state").get("primary");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!raw) return null;
      if (raw.storageFormat !== "sliced-v1" || !raw.sections) {
        if (!raw.state) throw new Error("persisted state is missing");
        return raw.state;
      }
      return await new Promise<Record<string, unknown>>((resolve, reject) => {
        const transaction = db.transaction("state", "readonly");
        const store = transaction.objectStore("state");
        const state: Record<string, unknown> = {};
        for (const section of raw.sections ?? []) {
          const request = store.get(`section:${section}`);
          request.onsuccess = () => {
            state[section] = request.result;
          };
          request.onerror = () => reject(request.error);
        }
        transaction.oncomplete = () => resolve(state);
        transaction.onerror = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  });
}

async function seedIdentity(page: Page, mode: "demo" | "live", me: string): Promise<void> {
  await expect.poll(() => readPersistedState(page), { message: "the app has persisted its state" }).not.toBeNull();
  const state = await readPersistedState(page);
  if (!state) throw new Error("persisted state is missing");
  const next = JSON.parse(JSON.stringify(state)) as {
    config: Record<string, unknown>;
    demoSeed?: boolean;
  };
  next.config.mode = mode;
  next.config.me = me;
  next.demoSeed = mode === "demo";
  await page.evaluate((nextState) => {
    localStorage.setItem(
      "asterism_v2_state_fallback",
      JSON.stringify({
        __asterismEnvelope: 1,
        revision: 9999,
        savedAt: Date.now() + 60_000_000,
        state: nextState,
      }),
    );
  }, next);
  await page.reload();
  await expect(page.getByTestId("nav-library")).toBeVisible();
}

test("does not carry a session across account, mode, or a page reload", async ({ page }) => {
  await openLibrary(page);
  const search = page.getByRole("searchbox");
  await search.fill("stars:>9000");

  await seedIdentity(page, "live", "library-return-user");
  await page.getByTestId("nav-library").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await page.getByRole("searchbox").fill("stars:>8000");

  await seedIdentity(page, "demo", "different-demo-user");
  await page.getByTestId("nav-library").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await page.getByRole("searchbox").fill("stars:>7000");
  await page.reload();
  await page.getByTestId("nav-library").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
});
