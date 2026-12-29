import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Phone geometry of the People view: 64px rows, one taste group, a tappable star chart. */

async function openPeople(page: Page, theme: "light" | "dark") {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(page.viewportSize()!.width < 768 ? "nav-people-mobile" : "nav-people").click();
  await expect(page.locator(".people-panel")).toBeVisible();
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[390, 844], [412, 915]] as const) {
    test.describe(`${width}x${height} ${theme}`, () => {
      test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

      test("folds the roster, shows one group and previews a star", async ({ page }, info) => {
        await openPeople(page, theme);
        const row = page.locator("tr[data-login]").first();
        expect(Math.round((await row.boundingBox())!.height)).toBeLessThanOrEqual(66);
        await page.screenshot({ path: info.outputPath("roster.png") });
        const expand = row.locator(".rt-expand");
        const remove = row.locator(".rt-remove");
        await expect(expand).toHaveCSS("display", "flex");
        await expect(expand).toHaveCSS("visibility", "visible");
        const target = (await expand.boundingBox())!;
        expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
        await expect(expand).toHaveAttribute("aria-expanded", "false");
        await expect(remove).toBeHidden();
        await expand.tap();
        await expect(expand).toHaveAttribute("aria-expanded", "true");
        await expect(remove).toBeVisible();
        await expand.tap();
        await expect(expand).toHaveAttribute("aria-expanded", "false");
        await expect(remove).toBeHidden();
        await expand.focus();
        await page.keyboard.press("Enter");
        await expect(expand).toHaveAttribute("aria-expanded", "true");
        await expect(remove).toBeVisible();
        await page.keyboard.press("Space");
        await expect(expand).toHaveAttribute("aria-expanded", "false");
        await expect(remove).toBeHidden();
        await expand.tap();
        expect(await overflow(page)).toBeLessThanOrEqual(0);

        await page.locator("#people-tab-taste").tap();
        await expect(page.locator("[data-taste-group]:visible")).toHaveCount(1);
        const map = page.getByTestId("taste-constellation");
        const point = map.locator(".taste-map__node--topic .taste-map__point").first();
        await point.tap({ force: true });
        await expect(page.getByTestId("taste-constellation")).toBeVisible();
        await expect(map.locator(".taste-map__node.is-active")).toHaveCount(1);
        // While the panel slides in, the painted box of a 44px button can read 43.99998.
        await settle(page);
        for (const button of await map.locator(".taste-map__controls button").all()) {
          const box = (await button.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        await page.screenshot({ path: info.outputPath("map.png") });
        await page.getByTestId("taste-map-list-toggle").tap();
        await expect(page.getByTestId("taste-map-list")).toBeVisible();
        await page.getByTestId("people-taste-index-rules").tap();
        await expect(map).toBeHidden();
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      });
    });
  }
}

for (const width of [1440, 2560]) {
  test(`desktop ${width} keeps the table and the scrolling profile`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await openPeople(page, "light");
    await expect(page.locator(".rt-expand").first()).toBeHidden();
    await expect(page.locator("table.rt-table thead th").first()).toBeVisible();
    await page.locator("#people-tab-taste").click();
    await expect(page.locator("[data-taste-group]:visible")).toHaveCount(5);
    await expect(page.locator(".taste-map__controls")).toBeHidden();
    await page.screenshot({ path: info.outputPath("taste.png") });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
}
