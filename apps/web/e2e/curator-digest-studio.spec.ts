import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The digest studio of the People view on the demo snapshot, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function openStudio(page: Page, width: number): Promise<void> {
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
  await page.getByTestId("open-curator-digest").click();
  await expect(page.getByTestId("curator-digest-studio")).toBeVisible();
}

/** Neither the page, its header nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, where: string) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="curator-digest-studio"]');
    const header = document.querySelector("main .page-header-row")!;
    const outside = (el: Element) => {
      const { left, right } = el.getBoundingClientRect();
      return left < -0.5 || right > root.clientWidth + 0.5;
    };
    return {
      page: root.scrollWidth - root.clientWidth,
      header: header.scrollWidth - header.clientWidth,
      dialog: dialog
        ? Math.max(
            ...[dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
              (el) => el.scrollWidth - el.clientWidth,
            ),
          )
        : 0,
      blocks: [...header.querySelectorAll("h1, button"), ...(dialog?.querySelectorAll("*") ?? [])]
        .filter((el) => !el.closest(".sr-only") && outside(el))
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, header: 0, dialog: 0, blocks: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`the studio works in a ${width}px ${theme} window`, async ({ page, context }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(String(err)));
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await openStudio(page, width);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      const studio = page.getByTestId("curator-digest-studio");
      const preview = studio.getByTestId("curator-digest-preview");
      const tab = (name: string) => studio.getByRole("tab", { name });
      await expect(preview).toContainText("https://github.com/x18n-dev/x18n");
      await expectFits(page, "weekly");

      // The formats by keyboard.
      await tab("編輯 Markdown").focus();
      await page.keyboard.press("ArrowRight");
      await expect(tab("團隊聊天")).toBeFocused();
      await expect(tab("團隊聊天")).toHaveAttribute("aria-selected", "true");
      await expect(preview).toContainText(/^\*/);
      await expectFits(page, "team chat");
      await page.keyboard.press("End");
      await expect(tab("純文字")).toBeFocused();
      await expect(preview).not.toContainText("*");
      await expectFits(page, "plain text");
      await page.keyboard.press("Home");
      await expect(tab("編輯 Markdown")).toBeFocused();

      // The issue by keyboard, and one long word as its title.
      await studio.getByTestId("curator-digest-issue-weekly").focus();
      await page.keyboard.press("ArrowRight");
      await expect(studio.getByTestId("curator-digest-issue-monthly")).toBeChecked();
      await studio.getByTestId("curator-digest-title").fill("長標題".repeat(50));
      await studio.getByTestId("curator-digest-notes").check();
      await expectFits(page, "monthly with a long title");
      await studio.getByTestId("curator-digest-title").fill("十二月精選");
      await expect(preview).toContainText("# 十二月精選");

      await studio.getByTestId("curator-digest-copy").click();
      await expect(studio.getByTestId("curator-digest-status")).toHaveText("已複製");
      const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
      expect(copied).toBe(await preview.textContent());
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        studio.getByTestId("curator-digest-download").click(),
      ]);
      expect(download.suggestedFilename()).toMatch(
        /^asterism-digest-monthly-\d{4}-\d\d-\d\d\.md$/,
      );
      expect(await readFile(await download.path(), "utf8")).toBe(copied);
      for (const link of copied.match(/https?:\/\/\S+/g)!) {
        expect(link).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
      }

      await page.keyboard.press("Escape");
      await expect(studio).toHaveCount(0);
      await expect(page.getByTestId("open-curator-digest")).toBeFocused();
      expect(pageErrors, "the page must not throw").toEqual([]);
    });
  }
}

for (const [browserLocale, title] of [
  ["zh-CN", "策展通讯工作室"],
  ["en-US", "Curator digest studio"],
  ["ja-JP", "キュレーションダイジェスト工房"],
  ["ko-KR", "큐레이션 다이제스트 스튜디오"],
] as const) {
  test(`the studio and its button fit in ${browserLocale}`, async ({ browser }) => {
    const context = await browser.newContext({ locale: browserLocale });
    try {
      const page = await context.newPage();
      await openStudio(page, 390);
      await expect(page.getByRole("dialog", { name: title })).toBeVisible();
      for (const tab of await page.getByTestId("curator-digest-studio").getByRole("tab").all()) {
        await tab.click();
        await expectFits(page, `${browserLocale} dialog`);
      }
      await page.keyboard.press("Escape");
      for (const width of [390, 640, 768, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await expectFits(page, `${browserLocale} header at ${width}px`);
      }
    } finally {
      await context.close();
    }
  });
}
