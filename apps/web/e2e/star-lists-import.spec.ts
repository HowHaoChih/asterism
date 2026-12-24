import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The Star Lists import on the demo library, on a desktop and a phone, offline. */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LONG = `${"o".repeat(39)}/${"r".repeat(100)}`;
const LISTS = JSON.stringify({
  data: {
    viewer: {
      lists: {
        nodes: [
          {
            name: "🚀 AI Tools and other rather long list names that need space",
            isPrivate: true,
            items: {
              nodes: [
                { nameWithOwner: LONG, isArchived: false },
                { nameWithOwner: "acme/shared", isArchived: false },
                { nameWithOwner: "acme/frozen", isArchived: true },
              ],
              pageInfo: { hasNextPage: true },
            },
          },
          {
            name: "Later",
            isPrivate: false,
            items: { nodes: [{ nameWithOwner: "acme/shared", isArchived: false }] },
          },
        ],
      },
    },
  },
});

/** Returns the address of every request that tried to leave the machine. */
async function openImport(page: Page, theme: string): Promise<{ dialog: Locator; outside: string[] }> {
  const outside: string[] = [];
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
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
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(".library-header-tools > button.btn-secondary:visible").last().click();
  await expectFits(page.getByTestId("library-import-dialog"), "import menu");
  await page.getByTestId("library-import-star-lists").press("Enter");
  const dialog = page.getByTestId("star-lists-dialog");
  await expect(dialog).toBeVisible();
  return { dialog, outside };
}

/** Neither the page nor anything in the dialog may be wider than its frame. */
async function expectFits(dialog: Locator, where: string) {
  await settle(dialog.page());
  const wide = await dialog.evaluate((el) => {
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    return {
      page: root.scrollWidth - root.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      panes: Math.max(
        ...[el, ...el.querySelectorAll(".overflow-y-auto")].map((pane) => pane.scrollWidth - pane.clientWidth),
      ),
      blocks: [...el.querySelectorAll("*")]
        .filter((child) => {
          const { left, right } = child.getBoundingClientRect();
          return left < -0.5 || right > root.clientWidth + 0.5;
        })
        .map((child) => child.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, where).toEqual({ page: 0, main: 0, panes: 0, blocks: [] });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px, ${theme}`, () => {
      test.use({ viewport: { width, height } });

      test("paste, check, edit a tag and save by keyboard", async ({ page }) => {
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(String(error)));
        const { dialog, outside } = await openImport(page, theme);
        // The demo has no GitHub connection, so it only explains one.
        await expect(dialog.getByTestId("star-lists-fetch")).toHaveCount(0);
        await expect(dialog.getByTestId("star-lists-not-connected")).toBeVisible();
        await dialog.locator("summary").press("Enter");
        await expect(dialog.getByTestId("star-lists-command")).toBeVisible();
        await expectFits(dialog, "source");

        await dialog.getByTestId("star-lists-paste").fill("no links here");
        await dialog.getByTestId("star-lists-parse").press("Enter");
        await expect(dialog.getByRole("alert")).toContainText("找不到任何 GitHub 專案");
        await expectFits(dialog, "problem");

        await dialog.getByTestId("star-lists-file").setInputFiles({
          name: "my-star-lists.json",
          mimeType: "application/json",
          buffer: Buffer.from(LISTS),
        });
        await expect(dialog.getByTestId("star-lists-preview")).toBeFocused();
        await expect(dialog.getByTestId("star-lists-stat-repos")).toContainText("2");
        await expect(dialog.getByTestId("star-lists-notes")).toContainText("1 個封存專案");
        for (const toggle of await dialog.getByTestId("star-lists-toggle").all()) await toggle.press("Enter");
        await expect(dialog.getByTestId("star-lists-row")).toHaveCount(3);
        await expectFits(dialog, "preview");
        await dialog.getByTestId("star-lists-apply-collections").press("Space");
        await expect(dialog.getByTestId("star-lists-collection")).toHaveCount(2);
        await expectFits(dialog, "collections");
        await dialog.getByTestId("star-lists-apply-collections").press("Space");

        const tag = dialog.getByTestId("star-lists-tag").last();
        await expect(tag).toHaveValue("later");
        await tag.fill("Read Later");
        await page.keyboard.press("Tab");
        await expect(tag).toHaveValue("read-later");
        await dialog.getByTestId("star-lists-select-list").first().press("Space");
        await expect(dialog.getByTestId("star-lists-selected")).toContainText("1");
        await dialog.getByTestId("star-lists-confirm").press("Enter");

        await expect(dialog).toHaveCount(0);
        await expect(page.getByTestId("toast-region")).toContainText("已從星標清單加入 1 個專案");
        await page.getByRole("searchbox").fill("tag:read-later");
        await expect(page.locator(".library-row")).toHaveCount(1);
        await expect(page.locator(".library-row")).toHaveAttribute("data-repo", "acme/shared");
        expect(pageErrors, "the page must not throw").toEqual([]);
        expect(outside.filter((url) => url.includes("github.com/graphql"))).toEqual([]);
      });
    });
  }
}

test("creates collections by keyboard, and only adds to them the next time", async ({ page }) => {
  const { dialog } = await openImport(page, "light");
  const importLists = async (text: string) => {
    await dialog.getByTestId("star-lists-paste").fill(text);
    await dialog.getByTestId("star-lists-parse").press("Enter");
    const mode = dialog.getByTestId("star-lists-apply-collections");
    await expect(mode).not.toBeChecked();
    await expect(dialog.getByTestId("star-lists-collection")).toHaveCount(0);
    await mode.press("Space");
  };
  await importLists("## Data Tools\n- acme/one\n- acme/two\n\n## Skip me\n- acme/three");
  const statuses = dialog.getByTestId("star-lists-collection-status");
  await expect(statuses).toHaveText([/新的自訂清單，放入 2 個/, /新的自訂清單，放入 1 個/]);
  await dialog.getByTestId("star-lists-collection").last().fill("");
  await page.keyboard.press("Tab");
  await dialog.getByTestId("star-lists-confirm").press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("toast-region")).toContainText("已建立 1 份自訂清單");
  const lists = page.getByRole("navigation", { name: "清單導覽" });
  await expect(lists.getByRole("button", { name: /Data Tools/ })).toContainText("2");
  await expect(lists.getByRole("button", { name: /Skip me/ })).toHaveCount(0);

  await page.locator(".library-header-tools > button.btn-secondary:visible").last().click();
  await page.getByTestId("library-import-star-lists").press("Enter");
  await importLists("## data tools\n- acme/TWO\n- acme/four\n- acme/five");
  await expect(dialog.getByTestId("star-lists-collection")).toHaveValue("Data Tools");
  await expect(statuses).toHaveText(/既有的自訂清單，補上 2 個，已有 1 個/);
  // One list opens at once; the row that is left out stays out of the collection.
  await dialog.getByTestId("star-lists-row").last().getByRole("checkbox").press("Space");
  await expect(statuses).toHaveText(/補上 1 個/);
  await dialog.getByTestId("star-lists-confirm").press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("toast-region")).toContainText("已更新 1 份自訂清單");
  const list = lists.getByRole("button", { name: /Data Tools/ });
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("3");
  await list.click();
  await expect(page.locator(".library-row")).toHaveCount(3);
  await expect(page.locator('.library-row[data-repo="acme/one"]')).toHaveCount(1);
});

for (const locale of ["zh-CN", "en-US", "ja-JP", "ko-KR"]) {
  test.describe(`phone, ${locale}`, () => {
    test.use({ locale, viewport: { width: 390, height: 844 } });

    test("every step fits, and Escape closes it", async ({ page }) => {
      const { dialog } = await openImport(page, "light");
      await expect(dialog).toHaveAttribute("lang", locale === "zh-CN" ? "zh-CN" : locale.slice(0, 2));
      await expectFits(dialog, "source");
      await dialog.getByTestId("star-lists-paste").fill(LISTS);
      await dialog.getByTestId("star-lists-parse").click();
      for (const toggle of await dialog.getByTestId("star-lists-toggle").all()) await toggle.click();
      await expect(dialog.getByTestId("star-lists-row")).toHaveCount(3);
      await expectFits(dialog, "preview");
      await dialog.getByTestId("star-lists-apply-collections").click();
      await expect(dialog.getByTestId("star-lists-collection-status")).toHaveCount(2);
      await expectFits(dialog, "collections");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    });
  });
}
