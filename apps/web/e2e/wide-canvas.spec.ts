import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { width: 1707, height: 960, columnWidth: 1180 },
  { width: 1920, height: 1080, columnWidth: 1180 },
  { width: 2048, height: 1152, columnWidth: 1180 },
  { width: 2560, height: 1440, columnWidth: 1240 },
];
const VIEWS = ["explore", "people", "library", "settings"] as const;

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    if (url.pathname.startsWith("/api/local/")) return route.abort();
    return route.continue();
  });
});

for (const { width, height, columnWidth } of VIEWPORTS) {
  test(`${width}px shares the wide column across all four views`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByTestId("repo-row").first()).toBeVisible();

    const main = page.getByRole("main");
    const heading = main.getByRole("heading", { level: 1 });
    const positions: number[] = [];
    for (const view of VIEWS) {
      const previousHeading = await heading.textContent();
      const nav = page.getByTestId(`nav-${view}`);
      await nav.click();
      await expect(nav).toHaveAttribute("aria-current", "page");
      await expect(heading).toBeVisible();
      if (view !== "explore") await expect(heading).not.toHaveText(previousHeading!);

      const layout = await heading.evaluate((title) => {
        const shells = title.closest("main")!.querySelectorAll(".page-shell");
        const renderedWidths = Array.from(shells, (shell) => shell.getBoundingClientRect().width);
        return {
          x: title.getBoundingClientRect().x,
          columnWidths: renderedWidths.filter((width) => width > 0),
          overflow: [document.documentElement, title.closest("main")!].map(
            (element) => element.scrollWidth - element.clientWidth,
          ),
        };
      });
      expect(layout.columnWidths.length, view).toBeGreaterThan(0);
      expect(layout.columnWidths, view).toEqual(layout.columnWidths.map(() => columnWidth));
      expect(layout.overflow, view).toEqual([0, 0]);
      positions.push(layout.x);
    }
    const headingSpread = Math.max(...positions) - Math.min(...positions);
    expect(headingSpread).toBeLessThanOrEqual(1);
    await testInfo.attach("wide-canvas-layout", {
      contentType: "application/json",
      body: JSON.stringify({ width, columnWidth, positions, headingSpread, horizontalOverflow: 0 }),
    });
  });
}

test("the drawer clears the Explore ledger at 2560px", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.goto("/");
  const row = page.getByTestId("repo-row").first();
  await row.locator("[data-row-open]").click();

  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible();
  // Measure after the panel reaches the edge, so an in-flight slide cannot hide an overlap.
  await expect.poll(async () => {
    const box = (await drawer.boundingBox())!;
    return Math.abs(box.x + box.width - 2560);
  }).toBeLessThanOrEqual(0.01);
  const rowBox = (await row.boundingBox())!;
  const drawerLeft = (await drawer.boundingBox())!.x;
  const rowRight = rowBox.x + rowBox.width;
  expect(drawerLeft).toBeGreaterThanOrEqual(rowRight);
  await testInfo.attach("drawer-clearance", {
    contentType: "application/json",
    body: JSON.stringify({ rowRight, drawerLeft, gap: drawerLeft - rowRight }),
  });
});
