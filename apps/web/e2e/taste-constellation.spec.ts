import { expect, test, type Page } from "@playwright/test";

async function openTaste(page: Page, width: number, theme: "dark" | "light") {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
  await page.getByTestId(width < 640 ? "nav-people-mobile" : "nav-people").click();
  await page.getByRole("tab", { name: /^品味畫像/ }).click();
  await expect(page.getByTestId("taste-constellation")).toBeVisible();
}

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test(`${theme} constellation fits at ${width}px and supports keyboard/reduced motion`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openTaste(page, width, theme);
      const map = page.getByTestId("taste-constellation");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      await expect.poll(() => map.locator(".taste-map__heat").first().evaluate((element) => getComputedStyle(element).animationName)).toBe("none");

      const topic = map.locator('.taste-map__node[aria-label^="主題"]').first();
      await topic.focus();
      await expect(topic).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(map.locator(".taste-map__node:focus")).toHaveCount(1);
      await page.keyboard.press("ArrowLeft");
      await expect(map.locator(".taste-map__action")).toBeVisible();
      await map.locator(".taste-map__action").click();
      await expect(page.getByTestId(width < 640 ? "nav-explore-mobile" : "nav-explore")).toHaveAttribute("aria-current", "page");
    });
  }
}
