import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Taste Twin on the demo snapshot, in both themes, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Returns the address of every request that tried to leave the machine. */
async function openTaste(page: Page, width: number): Promise<string[]> {
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) {
      outside.push(url);
      return route.abort();
    }
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.getByTestId(width < 640 ? "nav-people-mobile" : "nav-people").click();
  await page.getByRole("tab").nth(2).click();
  await expect(page.getByTestId("open-taste-twin")).toBeVisible();
  return outside;
}

/** Neither the page, its header nor anything in the dialog may be wider than its frame. */
async function expectFits(page: Page, where: string) {
  await settle(page);
  const wide = await page.evaluate(() => {
    const root = document.documentElement;
    const dialog = document.querySelector('[data-testid="taste-twin-dialog"]');
    const header = document.querySelector("main .page-header-row")!;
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
        .filter((el) => {
          const { left, right } = el.getBoundingClientRect();
          return (
            !el.closest(".sr-only, option") && (left < -0.5 || right > root.clientWidth + 0.5)
          );
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, header: 0, dialog: 0, blocks: [] });
}

async function expectTabsFit(page: Page, dialog: Locator, where: string) {
  for (const tab of await dialog.getByRole("tab").all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expectFits(page, `${where}: ${await tab.textContent()}`);
  }
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test(`two libraries are compared in a ${width}px ${theme} window`, async ({ page, context }) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (err) => pageErrors.push(String(err)));
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      const outside = await openTaste(page, width);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectFits(page, "taste tab");

      // A synced curator, by keyboard only.
      const opener = page.getByTestId("open-taste-twin");
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "品味雙生" });
      await expect(dialog.getByTestId("taste-twin-person")).toBeVisible();
      await expectTabsFit(page, dialog, "setup");
      await dialog.getByRole("tab", { name: "GitHub 帳號" }).click();
      // The demo never asks GitHub; it explains the other way.
      await dialog.getByTestId("taste-twin-use-paste").press("Enter");
      await expect(dialog.getByRole("tab", { name: "貼上清單" })).toBeFocused();
      await page.keyboard.press("Home");
      await dialog.getByTestId("taste-twin-person").focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("heading", { level: 3 }).first()).toBeFocused();
      await expect(dialog.getByTestId("taste-twin-score")).toContainText("/ 100");
      await expectTabsFit(page, dialog, "synced curator");

      // A pasted list.
      await dialog.getByTestId("taste-twin-back").click();
      await dialog.getByRole("tab", { name: "貼上清單" }).click();
      await dialog.getByTestId("taste-twin-compare").click();
      await expect(dialog.getByRole("alert")).toHaveText("清單是空的。");
      await expectFits(page, "problem");
      const long = `${"o".repeat(39)}/${"r".repeat(100)}`;
      await dialog.getByTestId("taste-twin-paste").fill(`sharkdp/bat\n- https://github.com/${long}\nnot a repo`);
      await dialog.getByTestId("taste-twin-paste-login").fill("@octocat");
      await dialog.getByTestId("taste-twin-compare").click();
      await expect(dialog.getByTestId("taste-twin-notes")).toContainText("1");
      await expect(dialog.getByTestId("taste-twin-repo").first()).toBeVisible();
      await expectTabsFit(page, dialog, "pasted list");

      // What is copied is what the preview shows, and it names nobody.
      const preview = dialog.getByTestId("taste-twin-preview");
      await dialog.getByTestId("taste-twin-copy").click();
      await expect(dialog.getByTestId("taste-twin-status")).toHaveText("已複製");
      const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
      expect(copied).toBe(await preview.textContent());
      expect(copied).not.toContain("octocat");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        dialog.getByTestId("taste-twin-download").click(),
      ]);
      expect(download.suggestedFilename()).toBe("asterism-taste-twin.md");
      expect(await readFile(await download.path(), "utf8")).toBe(copied);
      await dialog.getByTestId("taste-twin-include-logins").check();
      await expect(preview).toContainText("@octocat");

      // A suggestion goes to the reading queue of the app.
      await dialog.getByRole("tab", { name: "建議" }).click();
      await dialog.getByTestId("taste-twin-queue").first().click();
      await expect(dialog.getByTestId("taste-twin-queue").first()).toContainText("已加入");

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      expect(pageErrors, "the page must not throw").toEqual([]);
      expect(outside.filter((url) => url.includes("api.github.com"))).toEqual([]);
    });
  }
}

for (const [browserLocale, title] of [
  ["zh-CN", "品味双生"],
  ["en-US", "Taste Twin"],
  ["ja-JP", "テイストツイン"],
  ["ko-KR", "취향 쌍둥이"],
] as const) {
  test(`the button and the dialog fit in ${browserLocale}`, async ({ browser }) => {
    const context = await browser.newContext({ locale: browserLocale });
    try {
      const page = await context.newPage();
      await openTaste(page, 390);
      for (const width of [640, 768, 1024, 1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expectFits(page, `${browserLocale} header at ${width}px`);
      }
      await page.getByTestId("open-taste-twin").click();
      const dialog = page.getByRole("dialog", { name: title });
      await expectTabsFit(page, dialog, `${browserLocale} setup`);
      await dialog.getByRole("tab").first().click();
      await dialog.getByTestId("taste-twin-compare").click();
      await expect(dialog.getByTestId("taste-twin-score")).toBeVisible();
      await expectTabsFit(page, dialog, `${browserLocale} result`);
    } finally {
      await context.close();
    }
  });
}
