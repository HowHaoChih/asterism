import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The Awesome README studio on the demo library, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    return LOCAL_HOSTS.includes(new URL(url).hostname) ? route.continue() : route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="awesome-readme-dialog"]')!;
    // Clipped text also widens a box that hides its overflow. The raw Markdown may scroll.
    const boxes = [dialog, ...dialog.querySelectorAll("div, ul, p, dl")];
    return {
      page: root.scrollWidth - root.clientWidth,
      boxes: boxes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.outerHTML.slice(0, 120)),
      blocks: [...dialog.querySelectorAll("button, p, li, input, label, pre")]
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, boxes: [], blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`the README is configured, copied and downloaded in a ${width}px ${theme} window`, async ({
      page,
      context,
    }) => {
      test.slow();
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();

      // Opened with the keyboard alone.
      const trigger = page.getByTestId("library-export");
      await trigger.focus();
      await page.keyboard.press("Enter");
      const item = page.getByTestId("library-awesome-readme");
      await item.focus();
      await page.keyboard.press("Enter");
      const studio = page.getByTestId("awesome-readme-dialog");
      await expect(studio).toBeVisible();
      await expectFits(page);

      const sections = studio.getByTestId("awesome-readme-outline").getByRole("listitem");
      for (const group of ["language", "list", "flat", "topic"]) {
        await studio.getByTestId(`awesome-readme-group-${group}`).click();
        await expect(sections.first()).toBeVisible();
        await expectFits(page);
      }
      await studio.getByTestId("awesome-readme-group-flat").click();
      await expect(sections).toHaveCount(1);

      // A long word may not push the dialog apart either.
      await studio.getByTestId("awesome-readme-title-input").fill(`Awesome ${"x".repeat(100)}`);
      await expectFits(page);
      await studio.getByTestId("awesome-readme-title-input").fill("Awesome E2E");
      await studio.getByTestId("awesome-readme-tabs").getByRole("tab").first().focus();
      await page.keyboard.press("ArrowRight");
      const code = studio.getByTestId("awesome-readme-code");
      await expect(code).toContainText("# Awesome E2E");
      await expectFits(page);

      const names = async () =>
        [...(await code.innerText()).matchAll(/^- \[([^\]]+)\]\(https:\/\/github\.com\//gm)].map((m) =>
          m[1]!.toLowerCase(),
        );
      await studio.getByTestId("awesome-readme-sort-name_asc").click();
      const byName = await names();
      expect(byName.length).toBeGreaterThan(3);
      expect(byName).toEqual([...byName].sort());
      await studio.getByTestId("awesome-readme-sort-stars_desc").click();
      await expect.poll(names).not.toEqual(byName);

      await studio.getByTestId("awesome-readme-option-toc").uncheck();
      await expect(code).not.toContainText("## 目錄");
      await studio.getByTestId("awesome-readme-option-toc").check();
      await expect(code).toContainText("## 目錄");

      const markdown = (await code.textContent())!;
      await studio.getByTestId("awesome-readme-copy").click();
      await expect(studio.getByTestId("awesome-readme-status")).toHaveText("README.md 已複製到剪貼簿。");
      // Windows turns the line breaks of the clipboard into its own.
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      expect(clipboard.replace(/\r\n/g, "\n")).toBe(markdown);
      const download = page.waitForEvent("download");
      await studio.getByTestId("awesome-readme-download").click();
      const file = await download;
      expect(file.suggestedFilename()).toBe("awesome-e2e.md");
      expect(await readFile(await file.path(), "utf8")).toBe(markdown);
      await expectFits(page);

      await page.keyboard.press("Escape");
      await expect(studio).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  }
}
