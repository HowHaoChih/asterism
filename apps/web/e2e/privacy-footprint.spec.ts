import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";

/** The privacy footprint in Settings: desktop and phone, both themes, all languages, no network. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
/** Built at run time, so that no secret scanner mistakes this file for a leak. */
const TOKEN = ["gh", "p_", "Z9y8".repeat(9)].join("");
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Fixed figures: the quota of the test machine says nothing about the panel. */
async function mockEstimate(page: Page, usage: number | null) {
  await page.addInitScript((used) => {
    const estimate = used === null ? undefined : async () => ({ usage: used, quota: 1024 ** 3 });
    Object.defineProperty(StorageManager.prototype, "estimate", { configurable: true, value: estimate });
    Object.defineProperty(StorageManager.prototype, "persisted", { configurable: true, value: async () => false });
  }, usage);
}

/** One source module of the web app and all it imports, as a single script a page can import. */
async function bundleModule(path: string): Promise<string> {
  const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
  const result = await build({
    configFile: false,
    logLevel: "error",
    publicDir: false,
    resolve: {
      alias: [{ find: /^@asterism\/core$/, replacement: file("../../../packages/core/src/index.ts") }],
    },
    build: {
      write: false,
      target: "es2022",
      rolldownOptions: {
        input: file(`../${path}`),
        preserveEntrySignatures: "strict",
        output: { codeSplitting: false },
      },
    },
  });
  if (!("output" in result)) throw new Error(`No bundle for ${path}`);
  return result.output[0].code;
}

async function openSettings(page: Page, width: number) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(width < 640 ? "nav-settings-mobile" : "nav-settings").click();
  const section = page.getByTestId("privacy-footprint-section");
  await section.scrollIntoViewIfNeeded();
  return { section, toggle: section.getByTestId("privacy-footprint-toggle") };
}

async function expectNoOverflow(page: Page) {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const main = document.querySelector("main")!;
    const root = '[data-testid="privacy-footprint-section"]';
    return {
      page: document.documentElement.scrollWidth - limit,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...document.querySelectorAll<HTMLElement>(`${root}, ${root} *:not(.sr-only)`)]
        .filter(
          (el) =>
            el.getBoundingClientRect().right > limit + 0.5 ||
            // Text that is cut off inside its own box.
            (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1),
        )
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, main: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("measures, measures again and exports, from the keyboard", async ({ page }) => {
        await mockEstimate(page, 256 * 1024 ** 2);
        const { section, toggle } = await openSettings(page, width);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");

        await toggle.focus();
        await page.keyboard.press("Enter");
        const panel = section.getByTestId("privacy-footprint-panel");
        await expect(panel).toHaveAttribute("data-reason", "measured");
        const bar = section.getByRole("progressbar", { name: "瀏覽器儲存空間" });
        await expect(bar).toHaveAttribute("aria-valuenow", "25");
        await expect(section.getByRole("table").getByRole("row")).toHaveCount(11);
        await expect(section.getByTestId("privacy-footprint-cache")).not.toContainText("未測量");
        await expect(section.locator("[data-guarantee]")).toHaveCount(6);
        await expect(section.locator('[data-guarantee="credentials"]')).toHaveAttribute("data-status", "kept");
        await expectNoOverflow(page);

        await page.evaluate(() => {
          localStorage.setItem(
            "asterism:reading-queue",
            JSON.stringify([{ fullName: "acme/secret-plan", status: "queued", goalNote: "private" }]),
          );
          const week = { planned: [], focus: [], done: [], step: 1 };
          localStorage.setItem(
            "asterism:weekly-review:demo",
            JSON.stringify({ version: 1, weeks: { "2026-W50": week, "2026-W51": week } }),
          );
          localStorage.setItem(
            "asterism:contribution-blueprints",
            JSON.stringify({ "acme/secret-plan": ["readme"] }),
          );
          localStorage.setItem("asterism:last-visit:someone", "{broken");
        });
        const items = (category: string) =>
          section.getByTestId(`privacy-footprint-${category}`).getByRole("cell").first();
        const queue = items("queue");
        await expect(queue).toHaveText("0");
        await expect(items("reviews")).toHaveText("0");
        const snapshots = Number(await items("snapshots").textContent());
        await page.keyboard.press("Tab");
        const refresh = section.getByTestId("privacy-footprint-refresh");
        await expect(refresh).toBeFocused();
        await page.keyboard.press("Space");
        await expect(queue).toHaveText("1");
        await expect(items("reviews")).toHaveText("3");
        await expect(items("snapshots")).toHaveText(String(snapshots + 1));
        await expectNoOverflow(page);
        await expect(refresh).toBeFocused();

        await page.keyboard.press("Tab");
        await expect(section.getByTestId("privacy-footprint-copy")).toBeFocused();
        await page.keyboard.press("Tab");
        const download = page.waitForEvent("download");
        await page.keyboard.press("Enter");
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/^asterism-privacy-footprint-\d{4}-\d\d-\d\d\.md$/);
        const summary = await readFile(await file.path(), "utf8");
        expect(summary).toMatch(/^# 本機資料與隱私/);
        expect(summary).toContain("已用 256 MB，上限約 1 GB (25%)");
        expect(summary).not.toMatch(/acme|secret-plan|private|someone/);

        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(panel).toHaveCount(0);
      });
    });
  }
}

for (const locale of LOCALES) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts fit the screen", async ({ page }) => {
      await mockEstimate(page, null);
      await page.addInitScript((token) => localStorage.setItem("asterism_secret_github_token", token), TOKEN);
      const { section, toggle } = await openSettings(page, 390);
      await toggle.click();
      const panel = section.getByTestId("privacy-footprint-panel");
      await expect(panel).toHaveAttribute("data-reason", "measured");
      await expect(panel).toHaveAttribute("lang", locale);
      await expect(section.getByTestId("privacy-footprint-unsupported")).toBeVisible();
      await expect(section.locator('[data-guarantee="credentials"]')).toHaveAttribute("data-status", "notice");
      await expect(panel).not.toContainText(TOKEN);
      await expectNoOverflow(page);
    });
  });
}

test("measuring creates no database, and counts what is in one", async ({ page }) => {
  // A page of this origin without the app: nothing is stored yet.
  await page.route("**/blank.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>blank</title>" }),
  );
  // The built app has no URL for a single source module, so the test serves its own bundle of it.
  const code = await bundleModule("src/views/settings/privacyFootprintMetrics.ts");
  await page.route("**/privacy-footprint-metrics.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: code }),
  );
  await page.goto("/blank.html");
  const measure = () =>
    page.evaluate(async () => {
      const path = "/privacy-footprint-metrics.js";
      const { measureDatabase } = (await import(path)) as typeof import("../src/views/settings/privacyFootprintMetrics");
      const sizes = await measureDatabase();
      return { sizes, databases: (await indexedDB.databases()).map(({ name }) => name) };
    });
  expect(await measure()).toEqual({
    sizes: { hasState: false, recovery: { items: 0, bytes: 0 }, cache: { items: 0, bytes: 0 } },
    databases: [],
  });

  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("asterism_v2", 1);
        open.onupgradeneeded = () => {
          const state = open.result.createObjectStore("state");
          state.put({ revision: 1 }, "primary");
          state.put([1, 2, 3], "section:repos");
          state.put({ a: 1 }, "recovery/x");
          open.result.createObjectStore("http_cache").put({ body: "星" }, "k1");
        };
        open.onsuccess = () => {
          open.result.close();
          resolve();
        };
        open.onerror = () => reject(open.error);
      }),
  );
  expect((await measure()).sizes).toEqual({
    hasState: true,
    recovery: { items: 1, bytes: '{"a":1}'.length + "recovery/x".length },
    cache: { items: 1, bytes: '{"body":""}'.length + 3 + "k1".length },
  });
});
