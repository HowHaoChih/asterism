import { expect, test, type Page } from "@playwright/test";

/** The backup check in Settings and the gems strip in Explore, on the demo snapshot, offline. */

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
  // Fonts that arrive late may widen a label by a few pixels; nothing may move up or down.
  await page.addInitScript(() => {
    const moved: string[] = [];
    Object.assign(window, { __moved: moved });
    type Shift = PerformanceEntry & {
      hadRecentInput: boolean;
      sources: Array<{ node: Node | null; previousRect: DOMRect; currentRect: DOMRect }>;
    };
    new PerformanceObserver((list) => {
      for (const { hadRecentInput, sources } of list.getEntries() as Shift[]) {
        if (hadRecentInput) continue;
        for (const { node, previousRect, currentRect } of sources) {
          if (Math.abs(previousRect.y - currentRect.y) <= 1) continue;
          moved.push((node instanceof Element ? node.outerHTML : String(node?.textContent)).slice(0, 120));
        }
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function expectNoOverflow(page: Page, selector: string) {
  const wide = await page.evaluate((root) => {
    const limit = document.documentElement.clientWidth;
    const main = document.querySelector("main")!;
    return {
      page: document.documentElement.scrollWidth - limit,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...document.querySelectorAll(`${root}, ${root} *`)]
        .filter((el) => el.getBoundingClientRect().right > limit + 0.5)
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  }, selector);
  expect(wide).toEqual({ page: 0, main: 0, blocks: [] });
}

const movedBlocks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __moved: string[] }).__moved);

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`gems strip and backup check fit a ${width}px ${theme} window`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);

      // A phone keeps the tools behind "more".
      if (width < 768) await page.getByTestId("explore-more-button").click();
      const toggle = page.getByTestId("cross-community-gems-toggle");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("cross-community-gems-panel")).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      expect(await movedBlocks(page), "nothing may move while loading").toEqual([]);

      await toggle.click();
      await expect(page.getByTestId("cross-community-gem-card").first()).toBeVisible();
      await expectNoOverflow(page, '[data-testid="cross-community-gems"]');
      await page.getByTestId("gem-add-to-queue").first().click();
      await expect(page.getByTestId("cross-community-gems-status")).toContainText("加入研讀清單");
      await expect(page.getByTestId("cross-community-gems-status")).toBeInViewport();

      if (width < 768) await page.keyboard.press("Escape");
      await page.getByTestId(width < 640 ? "nav-settings-mobile" : "nav-settings").click();
      const backupPage = page.getByTestId("settings-mobile-backup");
      if (width < 768) await backupPage.click();
      await page.getByTestId("backup-doctor-open").click();
      const dialog = page.getByTestId("backup-doctor-dialog");
      const secret = ["gh", "p_", "Q7w8".repeat(9)].join("");
      await dialog.getByTestId("backup-doctor-textarea").fill(
        JSON.stringify({
          lists: ["Later"],
          repos: [
            { fullName: "acme/one", stars: -2, note: `use ${secret}` },
            { fullName: "ACME/One", lists: [`gone-${"x".repeat(80)}`] },
            "broken",
          ],
        }),
      );
      await expect(dialog.getByTestId("backup-doctor-issues")).toBeVisible();
      await expect(dialog.getByTestId("backup-doctor-report")).not.toContainText(secret);
      await expectNoOverflow(page, '[data-testid="backup-doctor-dialog"]');

      const [file] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByTestId("backup-doctor-download").click(),
      ]);
      expect(file.suggestedFilename()).toBe("asterism-backup-repaired.json");
      await dialog.getByTestId("backup-doctor-import").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("backup-doctor-status")).toContainText("已匯入修復後的備份");
      await expect(page.getByTestId("backup-doctor-open")).toBeFocused();
      if (width < 768) {
        await page.getByTestId("settings-mobile-back").click();
        await expect(backupPage).toBeFocused();
        await page.getByTestId("settings-mobile-data").click();
      }
      await expect(page.getByTestId("restore-pre-import")).toBeVisible();
    });
  }
}
