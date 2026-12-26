import { expect, test } from "@playwright/test";
for (const width of [1440, 390]) {
  test(`shared URL opens capture at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/?asterism_share=1&share_title=Example&share_url=https%3A%2F%2Fgithub.com%2Facme%2Frepo&keep=1");
    await expect(page.getByTestId("quick-capture")).toBeVisible();
    await expect(page.getByTestId("quick-capture-input")).toHaveValue("Example\nhttps://github.com/acme/repo");
    await expect.poll(() => new URL(page.url()).search).toBe("?keep=1");
  });
}
