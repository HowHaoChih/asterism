import { expect, test } from "@playwright/test";

for (const width of [1920, 2560]) {
  test(`Library language names and rows stay readable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1200 });
    await page.goto("/");
    await page.getByTestId("nav-library").click();

    const rows = page.locator(".library-row");
    await expect(rows.first()).toBeVisible();
    const measurements = await rows.evaluateAll((items) =>
      items.map((row) => {
        const box = row.getBoundingClientRect();
        const language = row.querySelector<HTMLElement>(".library-row-language-name");
        return {
          height: box.height,
          language: language?.textContent?.trim() ?? null,
          languageClipped: language ? language.scrollWidth > language.clientWidth : false,
          summaryTitle: row.querySelector<HTMLElement>(".library-row-main > p")?.title ?? "",
        };
      }),
    );

    expect(measurements.length).toBeGreaterThan(0);
    expect(measurements.every(({ height }) => height === 72)).toBe(true);
    expect(measurements.filter(({ language }) => language === "TypeScript" || language === "JavaScript")).not.toHaveLength(0);
    expect(measurements.filter(({ language }) => language !== null).every(({ languageClipped }) => !languageClipped)).toBe(true);
    expect(measurements.some(({ summaryTitle }) => summaryTitle.length > 0)).toBe(true);
  });
}
