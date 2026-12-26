import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The shortcut studio on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.getByRole("dialog").evaluate((box) => {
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

      test("is reached from the palette and from the ? sheet", async ({ page }) => {
        const trigger = page.getByTestId(
          width < 768 ? "open-command-palette-mobile" : "open-command-palette",
        );
        await trigger.focus();
        await page.keyboard.press("Control+k");
        await page.getByTestId("command-palette").getByRole("combobox").fill("搜尋鍵盤快捷鍵");
        await page.keyboard.press("Enter");

        const sheet = page.getByRole("dialog", { name: "鍵盤快捷鍵", exact: true });
        await sheet.getByRole("button", { name: "搜尋鍵盤快捷鍵" }).click();
        const studio = page.getByTestId("keyboard-shortcuts-studio-modal");
        const field = studio.getByRole("searchbox");
        await expect(field).toBeFocused();
        await expectFits(page);

        await page.keyboard.type("命令面板");
        await expect(studio.getByRole("listitem")).toHaveCount(3);
        const openPalette = studio.getByTestId("keyboard-shortcuts-studio-item-studio-command-palette");
        await expect(studio.getByTestId("keyboard-shortcuts-studio-item-studio-palette-next-previous")).toBeVisible();
        await expect(studio.getByTestId("keyboard-shortcuts-studio-item-studio-palette-group-jump")).toBeVisible();
        await studio.getByRole("button", { name: "macOS" }).click();
        await expect(openPalette.locator("kbd")).toHaveText(["⌘", "K"]);
        await studio.getByRole("button", { name: "Windows / Linux" }).click();
        await expect(openPalette.locator("kbd")).toHaveText(["Ctrl", "K"]);
        await field.fill("沒有這種東西");
        await studio.getByRole("button", { name: "重設篩選" }).click();
        await expect(field).toBeFocused();

        await page.keyboard.press("Escape");
        await expect(studio).toBeHidden();
        await expect(trigger).toBeFocused();

        await page.keyboard.press("?");
        await expectFits(page);
        await sheet.getByRole("button", { name: "搜尋鍵盤快捷鍵" }).click();
        await expect(sheet).toBeHidden();
        await expect(field).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
      });
    });
  }
}
