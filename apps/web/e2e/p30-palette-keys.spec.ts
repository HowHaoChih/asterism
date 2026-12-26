import { expect, test, type Page } from "@playwright/test";

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    return route.abort();
  });
});

const palette = (page: Page) => page.getByTestId("command-palette");
const input = (page: Page) => palette(page).getByRole("combobox");
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]');

async function openApp(page: Page, locale = "zh-TW") {
  await page.addInitScript((language) => localStorage.setItem("asterism_ui_language", language), locale);
  await page.goto("/");
  await expect(page.getByTestId("open-command-palette")).toBeVisible();
}

async function openPalette(page: Page) {
  await page.getByTestId("open-command-palette").click();
  await expect(input(page)).toBeFocused();
}

test("search results support Ctrl navigation and group jumps in Chinese and English", async ({ page }) => {
  await openApp(page);
  for (const locale of ["zh-TW", "en"]) {
    if (locale === "en") {
      await page.getByRole("combobox", { name: "切換介面語言" }).selectOption("en");
    }
    await openPalette(page);
    await input(page).fill("a");
    await expect(palette(page).getByRole("option").first()).toBeVisible();

    await page.keyboard.press("Control+n");
    const second = selected(page);
    await expect(second).toHaveCount(1);
    await page.keyboard.press("Control+p");
    await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageUp");
    await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
  }
});

test("group jumps cycle through multiple groups and an empty query stays put", async ({ page }) => {
  await openApp(page);
  await openPalette(page);
  const first = palette(page).getByRole("option").first();
  await expect(first).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("PageDown");
  await expect(first).toHaveAttribute("aria-selected", "true");

  await input(page).fill("a");
  const groupCount = await palette(page).getByRole("group").count();
  expect(groupCount).toBeGreaterThanOrEqual(2);
  for (let i = 1; i < groupCount; i++) await page.keyboard.press("PageDown");
  const lastGroupFirst = selected(page);
  await page.keyboard.press("PageDown");
  await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("PageUp");
  await expect(lastGroupFirst).toHaveAttribute("aria-selected", "true");
});

test("modified chords pass through, Enter activates, and Escape restores focus", async ({ page }) => {
  await openApp(page);
  const trigger = page.getByTestId("open-command-palette");
  await trigger.focus();
  await openPalette(page);
  const prevented = await input(page).evaluate((target) => {
    const event = new KeyboardEvent("keydown", {
      key: "n",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await input(page).fill("weekly review");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("weekly-review-modal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("weekly-review-modal")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("the studio lists palette keys identically on Mac and Windows/Linux", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "鍵盤快捷鍵" }).click();
  await page.getByTestId("open-shortcut-studio").click();
  const studio = page.getByTestId("keyboard-shortcuts-studio-modal");
  await expect(studio).toBeVisible();
  await studio.getByTestId("keyboard-shortcuts-studio-search").fill("Ctrl+P");
  const nextKeys = studio.getByTestId("keyboard-shortcuts-studio-keys-studio-palette-next-previous");
  await expect(nextKeys).toContainText("Ctrl");
  await studio.getByTestId("keyboard-shortcuts-studio-platform-mac").click();
  await expect(nextKeys).toContainText("Ctrl");
  await expect(nextKeys).not.toContainText("⌘");
  await expect(studio.getByTestId("keyboard-shortcuts-studio-item-studio-palette-next-previous")).toContainText("Mac");
  await studio.getByTestId("keyboard-shortcuts-studio-search").fill("PageDown");
  await expect(studio.getByTestId("keyboard-shortcuts-studio-item-studio-palette-group-jump")).toBeVisible();
});
