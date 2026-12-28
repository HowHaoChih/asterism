import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The tag studio on the demo library: merge, orphan and topic, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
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

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const dialog = document.querySelector('[data-testid="tag-taxonomy-studio-dialog"]');
    return {
      page: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      dialog: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
      blocks: [...(dialog?.querySelectorAll("button, p, li, section, input") ?? [])]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, main: 0, dialog: 0, blocks: [] });
}

/** The tags stored for repositories that are only starred. */
async function savedTags(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const read = <T,>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await read(indexedDB.open("asterism_v2", 1));
    try {
      const store = db.transaction("state", "readonly").objectStore("state");
      const rows: Record<string, { tags?: string[] }> | undefined = await read(
        store.get("section:decisionAnnotations"),
      );
      return Object.values(rows ?? {}).flatMap((row) => row.tags ?? []);
    } finally {
      db.close();
    }
  });
}

/** Tags a library row in the drawer, the way a reader does. */
async function addTag(page: Page, row: number, tag: string) {
  await page.locator(".library-row-name").nth(row).click();
  const drawer = page.getByTestId("triage-drawer");
  await drawer.getByLabel("新增標籤").fill(tag);
  await drawer.getByLabel("新增標籤").press("Enter");
  await expect(drawer.getByRole("button", { name: `移除標籤 ${tag}` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`tags are repaired in a ${width}px ${theme} window`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();
      await addTag(page, 0, "dev-tools");
      await expectFits(page);

      await page.getByTestId("library-organize").click();
      await page.getByTestId("library-organize-tags").click();
      const studio = page.getByTestId("tag-taxonomy-studio-dialog");
      await expect(studio).toBeVisible();
      await expectFits(page);
      await studio.getByTestId("tag-taxonomy-studio-select-all").click();
      await studio.getByTestId("tag-taxonomy-studio-apply-merges").click();
      await expect(page.getByTestId("toast-region")).toContainText("已合併 1 組標籤，更新 1 個專案");
      await expect(studio.getByTestId("tag-taxonomy-studio-merges-empty")).toBeVisible();

      await studio.getByTestId("tag-taxonomy-studio-tab-orphans").click();
      await expectFits(page);
      const orphan = await studio.getByTestId("tag-taxonomy-studio-orphan-tag-0").innerText();
      await studio.getByTestId("tag-taxonomy-studio-remove-orphan-0").click();
      await expect(page.getByTestId("toast-region")).toContainText(`移除標籤「${orphan}」`);

      await studio.getByTestId("tag-taxonomy-studio-tab-promotions").click();
      await expectFits(page);
      const topic = await studio.getByTestId("tag-taxonomy-studio-promotion-topic-0").innerText();
      await studio.getByTestId("tag-taxonomy-studio-promote-0").click();
      await expect(page.getByTestId("toast-region")).toContainText(`加上標籤「${topic}」`);

      await page.keyboard.press("Escape");
      await expect(studio).toHaveCount(0);
      await expect(page.getByTestId("library-organize")).toBeFocused();
      // On a phone the tags are in the filter sheet.
      const openFilters = async () => {
        if (width < 640) await page.getByTestId("library-filter-button").click();
      };
      await openFilters();
      const filter = page.getByRole("group", { name: "依標籤篩選專案" });
      await expect(filter.getByRole("button", { name: `#${topic}` })).toBeVisible();
      await expect(filter.getByRole("button", { name: `#${orphan}` })).toHaveCount(0);
      // Written to storage, not only to the screen.
      await expect.poll(() => savedTags(page)).toContain(topic);
      await page.reload();
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();
      await openFilters();
      await expect(filter.getByRole("button", { name: `#${topic}` })).toBeVisible();
    });
  }
}
