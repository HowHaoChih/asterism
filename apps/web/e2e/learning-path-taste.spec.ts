import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Learning paths opened from the taste profile of the demo snapshot, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function openTaste(page: Page, width: number): Promise<void> {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(width < 640 ? "nav-people-mobile" : "nav-people").click();
  await page.getByRole("tab").nth(2).click();
  await page.getByTestId("open-learning-path").scrollIntoViewIfNeeded();
}

/** Neither the page, the button nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, where: string) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="learning-path-dialog"]');
    const button = document.querySelector('[data-testid="open-learning-path"]')!;
    return {
      page: root.scrollWidth - root.clientWidth,
      button: button.scrollWidth - button.clientWidth,
      dialog: dialog
        ? Math.max(
            ...[dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
              (el) => el.scrollWidth - el.clientWidth,
            ),
          )
        : 0,
      blocks: [button, ...(dialog?.querySelectorAll("*") ?? [])]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return !el.closest("option, optgroup") && (left < -0.5 || right > root.clientWidth + 0.5);
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, button: 0, dialog: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`a taste topic becomes a path in a ${width}px ${theme} window`, async ({ page }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(String(err)));
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await openTaste(page, width);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectFits(page, "taste tab");

      // Opened by keyboard, on a topic of the profile.
      const opener = page.getByTestId("open-learning-path");
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByTestId("learning-path-dialog");
      await expect(dialog.getByTestId("learning-path-step").first()).toBeVisible();
      const scope = dialog.getByRole("combobox", { name: "課綱範圍" });
      await expect(scope).toHaveValue(/^topic:/);
      await expectFits(page, "topic");

      await scope.selectOption("library");
      await expect(dialog.getByTestId("learning-path-topic")).toHaveText("目前的星標館藏");
      await expectFits(page, "library");
      await dialog.getByRole("button", { name: /^加入本階段至研讀清單/ }).first().click();
      await expect(dialog.getByTestId("learning-path-queued")).toContainText("已加入");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByTestId("learning-path-download").click(),
      ]);
      const syllabus = await readFile(await download.path(), "utf8");
      expect(syllabus).toContain("https://github.com/");

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();

      // The queue of the app already holds the new projects.
      await page.keyboard.press("Control+k");
      await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("reading-queue-item").first()).toBeVisible();
      expect(pageErrors, "the page must not throw").toEqual([]);
    });
  }
}

for (const [browserLocale, title] of [
  ["zh-CN", "学习路径工作室"],
  ["en-US", "Learning path studio"],
  ["ja-JP", "学習パススタジオ"],
  ["ko-KR", "학습 경로 스튜디오"],
] as const) {
  test(`the button and the dialog fit in ${browserLocale}`, async ({ browser }) => {
    const context = await browser.newContext({ locale: browserLocale });
    try {
      const page = await context.newPage();
      await openTaste(page, 390);
      await expectFits(page, `${browserLocale} taste tab`);
      await page.getByTestId("open-learning-path").click();
      await expect(page.getByRole("dialog", { name: title })).toBeVisible();
      await expectFits(page, `${browserLocale} dialog`);
    } finally {
      await context.close();
    }
  });
}
