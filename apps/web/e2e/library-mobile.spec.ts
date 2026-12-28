import { expect, test, type Page } from "@playwright/test";

/**
 * The Library on phones: the list starts high, filters live in a sheet, rows are picked in an
 * explicit selection mode, and every row's details are reachable. Offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const ROW = "li.library-row";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

async function openLibrary(page: Page, theme: string): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const viewport of [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
]) {
  for (const theme of ["light", "dark"]) {
    test.describe(`${viewport.width}x${viewport.height} ${theme}`, () => {
      test.use({ viewport, hasTouch: true, isMobile: true });

      test("list, filter sheet, selection mode and row sheet", async ({ page }, testInfo) => {
        const shot = (name: string) =>
          page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
        await openLibrary(page, theme);
        const first = (await page.locator(ROW).first().boundingBox())!;
        testInfo.annotations.push({ type: "first-row-y", description: String(first.y) });
        console.log(`first row y at ${viewport.width} ${theme}: ${first.y}`);
        expect(first.y).toBeLessThanOrEqual(200);
        expect(await sideways(page)).toBe(0);
        // No checkboxes until selection mode is asked for.
        await expect(page.locator(`${ROW} .library-checkbox`).first()).toBeHidden();
        await shot("list");

        await page.getByTestId("library-filter-button").tap();
        const sheet = page.getByTestId("library-filter-sheet");
        await expect(sheet).toBeInViewport({ ratio: 1 });
        await expect(sheet.getByTestId("library-health")).toContainText("/100");
        await shot("filters");
        const foot = (await sheet.locator(".library-sheet-apply").boundingBox())!;
        expect(foot.y + foot.height).toBeLessThanOrEqual(viewport.height);
        await page.goBack();
        await expect(sheet).toHaveCount(0);

        await page.getByTestId("library-select-mode").tap();
        await page.locator(`${ROW} .library-row-title`).first().tap();
        await expect(page.getByRole("toolbar")).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
        await shot("selecting");
        await page.goBack();
        await expect(page.getByRole("toolbar")).toHaveCount(0);
        await expect(page.locator(`${ROW} .library-checkbox`).first()).toBeHidden();

        await page.locator(`${ROW} .library-row-menu button`).first().tap();
        const actions = page.getByTestId("library-row-sheet");
        await expect(actions.getByTestId("library-row-health")).toBeVisible();
        await expect(actions).toBeInViewport({ ratio: 1 });
        await shot("row-actions");
        await page.keyboard.press("Escape");
        await expect(actions).toHaveCount(0);
      });
    });
  }
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
]) {
  test.describe(`${viewport.width}px desktop`, () => {
    test.use({ viewport });

    test("keeps the rail, the filter row and hover selection", async ({ page }, testInfo) => {
      await openLibrary(page, "light");
      await expect(page.getByTestId("library-list-all")).toBeVisible();
      await expect(page.getByTestId("library-filters")).toBeVisible();
      await expect(page.getByTestId("library-filter-button")).toHaveCount(0);
      await expect(page.getByTestId("library-select-mode")).toHaveCount(0);
      expect(await sideways(page)).toBe(0);
      await page.screenshot({ path: testInfo.outputPath("list.png") });
    });
  });
}
