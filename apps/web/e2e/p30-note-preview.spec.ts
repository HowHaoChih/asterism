import { expect, test, type Page } from "@playwright/test";

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;
let external: string[] = [];

test.beforeEach(async ({ page }) => {
  external = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
    external.push(url);
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
});

test.afterEach(() => expect(external, "no network requests").toEqual([]));

async function openSearch(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill(name);
  await page.keyboard.press("Enter");
  return page.getByTestId("notes-journal-search-modal");
}

for (const [width, height] of [[2560, 1440], [1440, 900], [390, 844]] as const) {
  test(`${width}x${height}: previews complete plain text, keeps query and fits`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.keyboard.press("Control+k");
    await page.getByTestId("command-palette").getByRole("combobox").fill("quick capture");
    await page.keyboard.press("Enter");
    const capture = page.getByRole("dialog");
    const note = "A long private note with <img src=x onerror=alert(1)> and planner details.\n" + "Research notes. ".repeat(18);
    await capture.locator("textarea").first().fill("acme/preview-alpha");
    await capture.getByTestId("quick-capture-shared-note").fill(note);
    await capture.getByTestId("quick-capture-shared-tags").fill("preview-tag");
    await capture.getByTestId("quick-capture-shared-tags").press("Enter");
    await expect(capture).toBeHidden();

    const dialog = await openSearch(page, "搜尋星標筆記");
    const input = dialog.getByRole("searchbox");
    await input.fill("planner");
    const full = dialog.getByTestId("notes-journal-search-full-note");
    await expect(full).toContainText(note);
    await expect(full.locator("img")).toHaveCount(0);
    await expect(input).toBeFocused();
    const before = await input.inputValue();
    await dialog.getByTestId("notes-journal-search-preview-0").focus();
    await page.keyboard.press("Enter");
    await expect(input).toHaveValue(before);
    await input.focus();
    await input.press("!");
    await expect(input).toBeFocused();
    const overflow = await dialog.evaluate((el) => Math.max(document.documentElement.scrollWidth - innerWidth, el.scrollWidth - el.clientWidth));
    expect(overflow).toBeLessThanOrEqual(1);
    if (width >= 1280) {
      const columns = await dialog.locator("[data-testid='notes-journal-search-preview-panel']").evaluate((el) => getComputedStyle(el.parentElement!).display);
      expect(columns).toBe("grid");
    }
  });
}
