import { test, expect, type Locator } from "@playwright/test";
import { openMixed } from "./support/mixedInput";

const points = [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]] as const;
const selectSeveral = /選取多個|选择多个|Select several|複数選択|여러 개 선택/;

for (const width of [390, 412, 740, 767, 768]) {
  for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
    for (const density of ["comfortable", "compact"]) {
      test(`hybrid ${width} ${locale} ${density}: name and selection have separate touch targets`, async ({ playwright, baseURL }) => {
        const { browser, page, tap } = await openMixed(playwright, "a laptop with a touch screen", {
          baseURL: baseURL!, width, height: width === 740 ? 390 : 844, locale,
        });
        try {
          await page.addInitScript(value => localStorage.setItem("asterism:list-density", value), density);
          await page.goto("/");
          const rows = page.getByTestId("repo-row");
          const list = page.locator("ul[data-batch]").first();
          const drawer = page.getByTestId("triage-drawer");
          const checked = page.locator('[data-testid="row-checkbox"][aria-checked="true"]');
          await expect(rows.first()).toBeVisible();
          await expect(list).toHaveAttribute("data-density", density);
          expect(await page.evaluate(() => ["(pointer: fine)", "(hover: hover)", "(any-pointer: coarse)", "(any-pointer: fine)"].map(q => matchMedia(q).matches))).toEqual([true, true, true, true]);
          await page.evaluate(() => document.fonts.ready);
          await page.evaluate(() => {
            for (const title of document.querySelectorAll<HTMLElement>("[data-row-open]")) {
              const parts = title.querySelectorAll<HTMLElement>("span span");
              if (parts.length === 2) { parts[0]!.textContent = "a/"; parts[1]!.textContent = "i"; }
              else (title.querySelector("span") ?? title).textContent = "i";
            }
          });
          if (width < 768) {
            await page.getByTestId("explore-more-button").click();
            await page.getByRole("button", { name: selectSeveral }).click();
          } else {
            await rows.nth(1).getByTestId("row-checkbox").click();
          }
          await expect(list).toHaveAttribute("data-batch", "true");
          const initial = width < 768 ? 0 : 1;
          const center = (row: Locator) => row.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
          for (const row of [rows.first(), page.locator('[data-testid="repo-row"]:not([data-lead])').first()]) {
            const repo = (await row.getAttribute("data-repo"))!;
            const name = row.locator("[data-row-open]");
            const box = row.getByTestId("row-checkbox");
            await center(row);
            const geometry = await row.evaluate(el => {
              const name = el.querySelector<HTMLElement>("[data-row-open]")!;
              const box = el.querySelector<HTMLElement>('[data-testid="row-checkbox"]')!;
              const n = name.getBoundingClientRect(), b = box.getBoundingClientRect();
              const style = getComputedStyle(name, "::before");
              return { nameWidth: parseFloat(style.width), nameHeight: parseFloat(style.height), nameLeft: n.left + n.width / 2 - parseFloat(style.width) / 2, boxRight: b.right, boxWidth: b.width, boxHeight: b.height };
            });
            expect(geometry.nameWidth).toBeGreaterThanOrEqual(44);
            expect(geometry.nameHeight).toBeGreaterThanOrEqual(44);
            expect(geometry.boxWidth).toBeGreaterThanOrEqual(44);
            expect(geometry.boxHeight).toBeGreaterThanOrEqual(44);
            expect(geometry.nameLeft).toBeGreaterThanOrEqual(geometry.boxRight - 0.01);
            for (const [dx, dy] of points) {
              await center(row);
              const b = (await name.boundingBox())!;
              const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.outerHTML.slice(0, 300), [b.x + b.width / 2 + dx, b.y + b.height / 2 + dy]);
              await tap(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy);
              await expect(drawer, `hit ${hit}`).toHaveAttribute("data-repo", repo);
              await page.keyboard.press("Escape");
              await expect(drawer).toHaveCount(0);
              await expect(checked).toHaveCount(initial);
            }
            const wasChecked = await box.getAttribute("aria-checked") === "true";
            let expectedChecked = wasChecked;
            for (const [dx, dy] of [...points, points[0]!]) {
              await center(row);
              const b = (await box.boundingBox())!;
              await tap(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy);
              expectedChecked = !expectedChecked;
              await expect(box, `box ${dx},${dy}`).toHaveAttribute("aria-checked", String(expectedChecked));
              await expect(drawer).toHaveCount(0);
            }
            await expect(box).toHaveAttribute("aria-checked", String(wasChecked));
            await expect(checked).toHaveCount(initial);
          }
          await page.getByTestId("batch-action-bar").getByRole("button").last().click();
          await expect(list).toHaveAttribute("data-batch", "false");
          await expect(checked).toHaveCount(0);
        } finally { await browser.close(); }
      });
    }
  }
}
test("hybrid keyboard focus returns to the project after closing its drawer", async ({ playwright, baseURL }) => {
  const { browser, page } = await openMixed(playwright, "a laptop with a touch screen", { baseURL: baseURL!, width: 390, height: 844 });
  try {
    await page.goto("/");
    const name = page.getByTestId("repo-row").first().locator("[data-row-open]");
    await expect(name).toBeVisible();
    await page.getByTestId("explore-more-button").click();
    await page.getByRole("button", { name: selectSeveral }).click();
    await name.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("triage-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
    await expect(name).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("ul[data-batch]").first()).toHaveAttribute("data-batch", "false");
  } finally { await browser.close(); }
});
