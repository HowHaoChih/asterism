import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The reading queue, the article scout and the comparison export at four widths, offline. */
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

/** Neither the page nor the dialog may scroll sideways, and the dialog stays on screen. */
async function expectFits(page: Page, testId?: string) {
  await settle(page);
  const overflow = await page.evaluate((id) => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    const box = id ? document.querySelector(`[data-testid="${id}"]`)! : null;
    const rect = box?.getBoundingClientRect();
    return Math.max(
      root.scrollWidth - root.clientWidth,
      main.scrollWidth - main.clientWidth,
      box ? box.scrollWidth - box.clientWidth : 0,
      rect ? -rect.left : 0,
      rect ? rect.right - window.innerWidth : 0,
    );
  }, testId);
  expect(overflow).toBeLessThanOrEqual(0.5);
}

async function runPalette(page: Page, query: string) {
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await palette.getByRole("combobox").fill(query);
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
}

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [768, 1024],
  [390, 844],
] as const) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });
    const nav = (id: string) => (width < 768 ? `nav-${id}-mobile` : `nav-${id}`);

    test("reading queue: add, reload, still there", async ({ page }) => {
      await openApp(page);
      await runPalette(page, "reading queue");
      const drawer = page.getByTestId("reading-queue-drawer");
      await drawer.getByRole("combobox").fill("https://github.com/acme/a-repository-with-quite-a-long-name");
      await page.keyboard.press("Enter");
      await expect(drawer.getByTestId("reading-queue-item")).toHaveCount(1);
      await page.waitForTimeout(400);
      await expectFits(page, "reading-queue-drawer");
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);

      await page.reload();
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      if (width >= 768) {
        await expect(page.getByTestId("open-reading-queue")).toContainText("1");
        await page.getByTestId("open-reading-queue").click();
      } else await runPalette(page, "reading queue");
      await expect(drawer.getByTestId("reading-queue-item")).toHaveCount(1);
    });

    test("article scout: paste, pick, save", async ({ page }) => {
      await openApp(page);
      await page.getByTestId(nav("people")).click();
      await expect(page.getByTestId("open-article-scout")).toBeVisible();
      await expectFits(page);
      await page.getByTestId("open-article-scout").click();
      await page
        .getByTestId("article-scout-input")
        .fill("https://github.com/acme/rocket and https://github.com/acme/boat");
      await page.getByTestId("article-scout-select-all").click();
      await expectFits(page, "article-scout-dialog");
      await page.getByTestId("article-scout-add-repos").click();
      await expect(page.getByTestId("toast-region")).toContainText("2");
    });

    test("comparison export: copy as Markdown", async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await openApp(page);
      await page.getByTestId(nav("library")).click();
      await page.getByRole("tab", { name: /^相似工具/ }).click();
      await page.getByTestId("library-cluster").first().getByRole("button", { name: "比較" }).click();
      const bar = page.getByTestId("compare-export");
      await expect(bar).toBeVisible();
      await expectFits(page, "library-compare-dialog");
      await bar.getByRole("button", { name: "複製 Markdown" }).click();
      await expect(bar.getByRole("status")).toHaveText("已複製");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("| --- |");
    });
  });
}
