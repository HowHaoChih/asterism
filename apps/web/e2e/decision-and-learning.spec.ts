import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The decision scorecard and learning paths on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function openApp(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page, testId: string) {
  await settle(page);
  const overflow = await page.getByTestId(testId).evaluate((box) => {
    const root = document.documentElement;
    const rect = box.getBoundingClientRect();
    const scrollers = [box, ...box.querySelectorAll("*")].filter((el) =>
      ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    );
    return Math.max(
      root.scrollWidth - root.clientWidth,
      -rect.left,
      rect.right - window.innerWidth,
      ...scrollers.map((el) => el.scrollWidth - el.clientWidth),
    );
  });
  expect(overflow).toBeLessThanOrEqual(0.5);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });
      const nav = (id: string) => (width < 768 ? `nav-${id}-mobile` : `nav-${id}`);

      test("scorecard: switch the preset and export the decision record", async ({ page }) => {
        await openApp(page);
        await page.getByTestId(nav("library")).click();
        await page.getByRole("tab", { name: /^相似工具/ }).click();
        await page.getByTestId("library-cluster").first().getByRole("button", { name: "比較" }).click();
        const dialog = page.getByTestId("library-compare-dialog");
        await dialog.getByRole("tab", { name: "加權評分與 ADR 決策" }).click();
        await expect(dialog.getByTestId("scorecard-candidate").first()).toBeVisible();
        for (const preset of ["production_stability", "bleeding_edge", "commercial_safe"]) {
          await dialog.getByTestId(`scorecard-preset-${preset}`).click();
          await expectFits(page, "library-compare-dialog");
        }
        const download = page.waitForEvent("download");
        await dialog.getByTestId("scorecard-download-adr").click();
        const file = await download;
        expect(file.suggestedFilename()).toBe("adr-decision-scorecard.md");
        const adr = await readFile(await file.path(), "utf8");
        expect(adr).toMatch(/^# 架構決策紀錄/);
        expect(adr).toContain("商用安全");
      });

      test("learning path: choose a topic and queue a stage", async ({ page }) => {
        await openApp(page);
        await page.keyboard.press("Control+k");
        await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
        await page.keyboard.press("Enter");
        const drawer = page.getByTestId("reading-queue-drawer");
        await drawer.getByRole("button", { name: "產生學習路徑" }).click();
        const dialog = page.getByTestId("learning-path-dialog");
        await expect(dialog.getByTestId("learning-path-step").first()).toBeVisible();
        await expectFits(page, "learning-path-dialog");
        const topic = dialog.locator('option[value^="topic:"]').first();
        await dialog
          .getByRole("combobox", { name: "課綱範圍" })
          .selectOption((await topic.getAttribute("value")) ?? "");
        await expect(dialog.getByTestId("learning-path-step").first()).toBeVisible();
        await dialog.getByRole("button", { name: /^加入本階段至研讀清單/ }).first().click();
        await expect(dialog.getByTestId("learning-path-queued")).toContainText("已加入");
        await expectFits(page, "learning-path-dialog");
        const download = page.waitForEvent("download");
        await dialog.getByTestId("learning-path-download").click();
        expect(await readFile(await (await download).path(), "utf8")).toContain("https://github.com/");

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(drawer.getByTestId("reading-queue-item").first()).toBeVisible();
        await expectFits(page, "reading-queue-drawer");
      });
    });
  }
}
