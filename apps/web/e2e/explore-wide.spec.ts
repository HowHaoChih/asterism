import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return route.continue();
  });
});

const leadRow = (page: Page) => page.getByTestId("repo-row").and(page.locator('[data-lead="true"]')).first();
const standardRow = (page: Page) => page.getByTestId("repo-row").and(page.locator(":not([data-lead])")).first();

async function openExplore(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await expect(leadRow(page)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function expectRowHeights(page: Page, lead: number, standard: number) {
  await expect(leadRow(page)).toHaveCSS("height", `${lead}px`);
  await expect(standardRow(page)).toHaveCSS("height", `${standard}px`);
}

async function expectTrackWidth(page: Page, width: number) {
  await expect(page.getByTestId("resonance-track").first()).toHaveCSS("width", `${width}px`);
  await expect(page.getByTestId("row-metrics").first()).toHaveCSS("grid-template-columns", `88px 64px ${width}px`);
}

async function fullyVisibleRows(page: Page) {
  const clip = await page.locator("main").evaluate((main) => ({
    top: main.querySelector('[data-testid="explore-toolbar"]')!.getBoundingClientRect().bottom,
    bottom: Math.min(main.getBoundingClientRect().bottom, window.innerHeight),
  }));
  return page.getByTestId("repo-row").evaluateAll((rows, { top, bottom }) =>
    rows.filter((row) => {
      const rect = row.getBoundingClientRect();
      return rect.top >= top - 0.5 && rect.bottom <= bottom + 0.5;
    }).length,
  clip);
}

// The 2200px canvas scales row text while leaving the density padding fixed.
for (const [width, height, leadHeight, rowHeight] of [
  [1920, 1080, 120, 84],
  [2560, 1440, 122.625, 85.375],
]) {
  test(`Explore gives standard rows room at ${width}×${height}`, async ({ page }, info) => {
    await openExplore(page, width, height);
    await expectRowHeights(page, leadHeight, rowHeight);
    await expectTrackWidth(page, 120);
    const visible = await fullyVisibleRows(page);
    expect(visible).toBeGreaterThanOrEqual(7);
    info.annotations.push({ type: "complete rows", description: String(visible) });
  });
}

test("Explore widens the star track whenever the viewport reaches 1680px", async ({ page }) => {
  await openExplore(page, 1679, 1000);
  await expectRowHeights(page, 108, 76);
  await expectTrackWidth(page, 72);
  await expect(page.getByTestId("explore-toolbar")).toHaveCSS("height", "44px");

  await page.setViewportSize({ width: 1680, height: 999 });
  await expectRowHeights(page, 108, 76);
  await expectTrackWidth(page, 120);

  await page.setViewportSize({ width: 1680, height: 1000 });
  await expectRowHeights(page, 120, 84);
});

test("Explore keeps compact row heights on wide screens", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("asterism:list-density", "compact"));
  await openExplore(page, 1440, 900);
  await expectRowHeights(page, 92, 64);

  await page.setViewportSize({ width: 2560, height: 1440 });
  await expectRowHeights(page, 94.625, 65.375);
  await expectTrackWidth(page, 120);
});

test("Explore gives two-person and larger consensus distinct badge treatments", async ({ page }) => {
  await openExplore(page, 1440, 900);
  await expect(page.getByText("2 位共識", { exact: true }).first()).toHaveClass("badge-subtle");
  await expect(page.getByText(/^[3-9] 位共識$/).first()).toHaveClass("badge-starlight");
});
