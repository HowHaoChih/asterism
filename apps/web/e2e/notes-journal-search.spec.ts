import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** The notes search on desktop and phone, in both themes, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LONG_TAG = "a-tag-without-any-space-that-is-far-too-long-for-a-phone-screen-".repeat(2);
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

async function runCommand(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill(name);
  await page.keyboard.press("Enter");
}

/** Saves a project with a private note to the library. */
async function capture(page: Page, name: string, note: string, tags: string) {
  await runCommand(page, "quick capture");
  const dialog = page.getByRole("dialog");
  await dialog.locator("textarea").first().fill(name);
  await dialog.getByTestId("quick-capture-shared-note").fill(note);
  await dialog.getByTestId("quick-capture-shared-tags").fill(tags);
  // By keyboard: the toast of an earlier capture may cover the button.
  await dialog.getByTestId("quick-capture-shared-tags").press("Enter");
  await expect(dialog).toBeHidden();
}

/** Nothing inside the dialog may be wider than the dialog, and the dialog stays on screen. */
async function expectFits(page: Page) {
  await settle(page);
  const overflow = await page.getByTestId("notes-journal-search-modal").evaluate((box) => {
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

      test("finds a note from the palette and opens its project", async ({ page }) => {
        const known = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo"))!;
        await capture(page, known, "查詢規劃器值得研究 <b>planner</b>\n- [ ] 試跑", LONG_TAG);
        await capture(page, "acme/boat", "小工具", "cli");

        const trigger = page.getByTestId(
          width < 768 ? "open-command-palette-mobile" : "open-command-palette",
        );
        await trigger.focus();
        await runCommand(page, "搜尋星標筆記");
        const dialog = page.getByTestId("notes-journal-search-modal");
        const field = dialog.getByRole("searchbox");
        await expect(field).toBeFocused();
        await expect(dialog.getByRole("button", { name: "開啟 acme/boat" })).toBeVisible();
        await expectFits(page);

        await page.keyboard.type("規劃器 planner");
        await expect(dialog.locator("mark")).toHaveText(["規劃器", "planner"]);
        await expect(dialog.getByRole("button", { name: /^開啟 / })).toHaveCount(1);
        await expect(dialog).toContainText("<b>");
        await expectFits(page);

        await field.fill("沒有這種東西");
        await dialog.getByRole("button", { name: "清除篩選" }).click();
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("");

        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(trigger).toBeFocused();

        await runCommand(page, "starred notes");
        await dialog.getByRole("button", { name: "僅顯示有未完成待辦" }).click();
        await dialog.getByRole("button", { name: `開啟 ${known}` }).click();
        await expect(dialog).toBeHidden();
        await expect(page.getByTestId("triage-drawer")).toHaveAttribute("data-repo", known);
      });
    });
  }
}
