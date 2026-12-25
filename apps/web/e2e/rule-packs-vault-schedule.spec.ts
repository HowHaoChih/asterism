import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Rule packs, the notes vault and the study schedule on desktop and phone, in both themes, offline. */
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
      // Long lines of a file preview scroll inside the preview.
      ...scrollers.filter((el) => el.tagName !== "PRE").map((el) => el.scrollWidth - el.clientWidth),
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

      test("rule packs: install one, then find its rules in the list", async ({ page }) => {
        await openApp(page);
        await page.getByTestId(nav("library")).click();
        await page.getByTestId("library-organize").click();
        await page.getByTestId("library-curation").click();
        const dialog = page.getByTestId("library-curation-dialog");
        await dialog.getByRole("tab", { name: "規則包市集與健康檢查" }).click();
        await expect(dialog.getByTestId("rule-pack-card")).toHaveCount(12);
        await expectFits(page, "library-curation-dialog");
        await dialog.getByTestId("rule-pack-install").first().click();
        await expect(dialog.getByTestId("rule-pack-installed")).toHaveCount(1);
        await expect(dialog.getByTestId("curation-status")).toContainText("已安裝");
        await expectFits(page, "library-curation-dialog");
        await dialog.getByRole("tab", { name: "我的規則" }).click();
        await expect(dialog.locator('[data-testid^="curation-rule-pack-"]').first()).toBeVisible();
        await expectFits(page, "library-curation-dialog");
      });

      test("notes vault: preview and download the archive", async ({ page }) => {
        await openApp(page);
        await page.getByTestId(nav("library")).click();
        await page.getByTestId("library-export").click();
        await page.getByTestId("library-notes-vault").click();
        const dialog = page.getByTestId("notes-vault-dialog");
        await dialog.getByRole("checkbox", { name: "納入未寫筆記的星標" }).check();
        await expect(dialog.getByRole("listbox")).toBeVisible();
        await expectFits(page, "notes-vault-dialog");
        const download = page.waitForEvent("download");
        await dialog.getByRole("button", { name: "下載整包知識庫" }).click();
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/\.zip$/);
        expect((await readFile(await file.path())).subarray(0, 4).toString("latin1")).toBe("PK\x03\x04");
      });

      test("notes vault: save to a local folder in the desktop app", async ({ page }) => {
        // Stands in for the desktop shell.
        await page.addInitScript(() => {
          const answers: Record<string, unknown> = {
            desktop_bootstrap: { available: true },
            export_markdown_vault: {
              folderName: `${"a".repeat(48)}-20261224-103000Z`,
              fileCount: 3,
              totalBytes: 9,
            },
          };
          Object.assign(window, {
            __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
            __TAURI_INTERNALS__: {
              transformCallback: () => 0,
              invoke: async (cmd: string) => {
                if (cmd === "open_export_folder") throw "export_folder_missing: gone";
                return answers[cmd] ?? null;
              },
            },
          });
        });
        await openApp(page);
        await page.getByTestId(nav("library")).click();
        await page.getByTestId("library-export").click();
        await page.getByTestId("library-notes-vault").click();
        const dialog = page.getByTestId("notes-vault-dialog");
        await dialog.getByRole("checkbox", { name: "納入未寫筆記的星標" }).check();
        await dialog.getByRole("button", { name: "存到本機資料夾" }).click();
        await expect(dialog.getByTestId("notes-vault-status")).toContainText("-20261224-103000Z");
        await expectFits(page, "notes-vault-dialog");
        await dialog.getByRole("button", { name: "開啟資料夾" }).click();
        await expect(dialog.getByTestId("notes-vault-status")).toContainText("無法開啟資料夾");
        await expectFits(page, "notes-vault-dialog");
      });

      test("study schedule: export the calendar", async ({ page }) => {
        await openApp(page);
        await page.keyboard.press("Control+k");
        await page.getByTestId("command-palette").getByRole("combobox").fill("reading queue");
        await page.keyboard.press("Enter");
        const drawer = page.getByTestId("reading-queue-drawer");
        await drawer.getByRole("combobox").fill("acme/a-repository-with-quite-a-long-name");
        await page.keyboard.press("Enter");
        const download = page.waitForEvent("download");
        await drawer.getByRole("button", { name: "匯出 .ics 行事曆" }).click();
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/\.ics$/);
        expect(await readFile(await file.path(), "utf8")).toContain("BEGIN:VEVENT\r\n");
        await expect(drawer.getByTestId("study-schedule-status")).toHaveText("已匯出 1 個研讀時段");
        await expectFits(page, "reading-queue-drawer");
      });
    });
  }
}
