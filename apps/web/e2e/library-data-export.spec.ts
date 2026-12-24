import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The data export of the demo library, on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const COLUMNS =
  "fullName,url,description,language,topics,license,stars,forks,archived,pushedAt,starredAt,keptAt";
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

/** Opens the dialog from the export menu with the keyboard alone. */
async function openExport(page: Page) {
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  const trigger = page.getByTestId("library-export");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const item = page.getByTestId("library-data-export");
  await item.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("library-data-modal");
  await expect(dialog).toBeVisible();
  return { trigger, dialog };
}

/** Neither the page nor the dialog scrolls sideways, and nothing in the dialog leaves it. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("library-data-modal").evaluate(async (dialog) => {
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const { left, right } = dialog.getBoundingClientRect();
    return {
      screen: left >= 0 && right <= document.documentElement.clientWidth,
      scroll: Math.max(
        ...[document.documentElement, dialog, ...dialog.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...dialog.querySelectorAll("*")]
        .filter((el) => el.getClientRects().length > 0)
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ screen: true, scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px ${theme}`, () => {
      test.use({
        viewport: { width, height: 900 },
        locale: "en",
        permissions: ["clipboard-read", "clipboard-write"],
      });

      test("the library becomes a CSV and a JSON file, from the keyboard", async ({ page }) => {
        test.slow();
        await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
        const { trigger, dialog } = await openExport(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expectFits(page);

        const preview = dialog.getByTestId("library-data-preview");
        await expect(preview).toContainText(COLUMNS);
        await dialog.getByRole("tab", { name: "CSV" }).focus();
        for (const [key, name, start] of [
          ["ArrowRight", "JSON", "\\{"],
          ["Home", "CSV", "fullName,"],
          ["End", "JSON", "\\{"],
          ["ArrowLeft", "CSV", "fullName,"],
        ]) {
          await page.keyboard.press(key!);
          await expect(dialog.getByRole("tab", { name: name! })).toBeFocused();
          await expect(preview).toHaveText(new RegExp(`^${start}`));
          await expectFits(page);
        }

        // Columns come and go with the check boxes and the presets; the name stays.
        await expect(dialog.getByRole("checkbox", { name: "Name", exact: true })).toBeDisabled();
        await dialog.getByRole("checkbox", { name: "Description" }).focus();
        await page.keyboard.press("Space");
        await expect(preview).toContainText(COLUMNS.replace("description,", ""));
        const metrics = dialog.getByRole("button", { name: "Metrics" });
        await metrics.focus();
        await page.keyboard.press("Enter");
        await expect(metrics).toHaveAttribute("aria-pressed", "true");
        await expect(preview).toHaveText(/^fullName,language,license,stars,forks,archived,pushedAt\n/);

        // Notes are off, and the switch says what it does.
        const notes = dialog.getByRole("checkbox", { name: "Include personal notes" });
        await expect(notes).not.toBeChecked();
        await expect(notes).toHaveAccessibleDescription(/anyone who gets the file can read them/);
        await notes.focus();
        await page.keyboard.press("Space");
        await expect(preview).toHaveText(/^fullName,language,license,stars,forks,archived,pushedAt,note\n/);
        await expectFits(page);
        await page.keyboard.press("Space");
        await dialog.getByRole("button", { name: "All fields" }).click();
        await expect(preview).toContainText(COLUMNS);

        const rows = Number(/^\d+/.exec(await dialog.getByTestId("library-data-summary").innerText())![0]);
        expect(rows).toBeGreaterThan(3);
        for (const format of ["CSV", "JSON"] as const) {
          await dialog.getByRole("tab", { name: format }).click();
          await dialog.getByRole("button", { name: `Copy ${format}` }).click();
          await expect(dialog.getByTestId("library-data-status")).toHaveText("Copied to the clipboard.");
          // Windows turns the line breaks of the clipboard into its own.
          const copied = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
          const saving = page.waitForEvent("download");
          await dialog.getByRole("button", { name: `Download ${format}` }).click();
          const download = await saving;
          expect(download.suggestedFilename()).toMatch(
            new RegExp(`^asterism-stars-20\\d{6}\\.${format.toLowerCase()}$`),
          );
          const saved = await readFile((await download.path())!, "utf8");
          if (format === "CSV") {
            expect(saved.startsWith(`\ufeff${COLUMNS}\r\n`)).toBe(true);
            expect(saved.slice(1).replace(/\r\n/g, "\n")).toBe(copied);
            expect(saved.match(/^[^,"]+,https:\/\/github\.com\/[\w.-]+\/[\w.-]+,/gm)).toHaveLength(rows);
          } else {
            expect(saved).toBe(copied);
            const file = JSON.parse(saved);
            expect(file).toMatchObject({ schema: "asterism.library-export", version: 1, count: rows });
            expect(file.repositories).toHaveLength(rows);
            for (const row of file.repositories) {
              expect(Object.keys(row).join()).toBe(COLUMNS);
              expect(row.url).toBe(`https://github.com/${row.fullName}`);
            }
          }
          await expectFits(page);
        }

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts stay inside the screen", async ({ page }) => {
      const { dialog } = await openExport(page);
      await expect(page.locator(`div[lang="${locale}"]`).filter({ has: dialog })).toHaveCount(1);
      await dialog.getByTestId("library-data-notes").check();
      for (const tab of await dialog.getByRole("tab").all()) {
        await tab.click();
        for (const preset of await dialog.locator("[aria-pressed]").all()) {
          await preset.click();
          await expect(preset).toHaveAttribute("aria-pressed", "true");
          await expectFits(page);
        }
      }
    });
  });
}
