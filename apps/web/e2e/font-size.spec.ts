import { expect, test, type Page } from "@playwright/test";

/**
 * Font size on the rendered page: the four sizes, the first paint, the shortcuts, the palette,
 * the settings control, and no sideways overflow or clipped control at the largest size.
 */

const STORAGE_KEY = "asterism:appearance-preferences";
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

test.afterEach(() => {
  expect(pageErrors, "the page must not throw").toEqual([]);
});

const store = (page: Page, fontScale: string) =>
  page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [STORAGE_KEY, JSON.stringify({ accent: "ink", fontScale, motion: "system" })],
  );

async function open(page: Page, viewport = { width: 1440, height: 900 }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const rootSize = (page: Page) => page.locator("body").evaluate((el) => getComputedStyle(el).fontSize);

/** Controls and headings whose text is cut off or runs out of their box, and any sideways scroll. */
function layoutFaults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const faults: string[] = [];
    const root = document.documentElement;
    const main = document.querySelector("main")!;
    if (root.scrollWidth > root.clientWidth) faults.push(`page scrolls sideways by ${root.scrollWidth - root.clientWidth}`);
    if (main.scrollWidth > main.clientWidth) faults.push(`main scrolls sideways by ${main.scrollWidth - main.clientWidth}`);
    // The two indexes widen their click area with a pseudo element, at every size.
    for (const el of document.querySelectorAll<HTMLElement>("button:not(.drawer-index-link), a:not(.settings-nav-item), h1, h2, h3, [role='tab'], [role='radio']")) {
      const style = getComputedStyle(el);
      if (!el.checkVisibility() || style.textOverflow === "ellipsis" || el.clientWidth <= 1) continue;
      if (el.querySelector(".truncate, .sr-only") || el.classList.contains("sr-only")) continue;
      const label = `${el.tagName} "${el.textContent?.trim().slice(0, 40)}"`;
      if (!el.textContent?.trim()) continue;
      if (el.scrollWidth > el.clientWidth + 1) faults.push(`${label} is ${el.scrollWidth - el.clientWidth}px too narrow`);
      if (el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0) {
        faults.push(`${label} is ${el.scrollHeight - el.clientHeight}px too low`);
      }
    }
    return faults;
  });
}

test("the default size keeps the pixel sizes of the stylesheet", async ({ page }) => {
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "default");
  expect(await rootSize(page)).toBe("14px");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--font-scale"))).toBe("");
});

test("a stored size is there before the app starts", async ({ page }) => {
  await store(page, "large");
  // Without the app's scripts only index.html can have set it.
  await page.route(/\/(src\/main\.tsx|assets\/.*\.js)/, (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--font-scale"))).toBe("1.25");
});

test("Alt shortcuts step through the sizes at once, say so and persist", async ({ page }) => {
  await open(page);
  const html = page.locator("html");
  const rowName = page.getByTestId("repo-row").first().locator("[data-row-open]");
  const size = () => rowName.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const before = await size();

  await page.keyboard.press("Alt+Equal");
  await expect(html).toHaveAttribute("data-font-size", "comfortable");
  await expect(page.locator(".toast-pill")).toContainText("字體大小: 舒適 (112.5%)");
  expect(await size()).toBeCloseTo(before * 1.125, 1);

  await page.keyboard.press("Alt+Equal");
  await page.keyboard.press("Alt+Equal");
  await expect(html).toHaveAttribute("data-font-size", "large");
  await page.reload();
  await expect(html).toHaveAttribute("data-font-size", "large");

  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.keyboard.press("Alt+Digit0");
  await expect(html).toHaveAttribute("data-font-size", "default");
  await page.keyboard.press("Alt+Minus");
  await expect(html).toHaveAttribute("data-font-size", "compact");
});

test("the command palette sets a size", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByTestId("command-palette").getByRole("combobox").fill("大字");
  await page.getByRole("option", { name: /字體大小: 大字/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
  expect(await rootSize(page)).toBe("17.5px");
});

test("the settings control works with the keyboard", async ({ page }) => {
  await open(page);
  await page.getByTestId("nav-settings").click();
  const studio = page.getByTestId("appearance-studio");
  await studio.getByRole("radio", { name: "標準" }).focus();
  await page.keyboard.press("End");
  await expect(studio.getByRole("radio", { name: "大字" })).toBeChecked();
  expect(await rootSize(page)).toBe("17.5px");
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`nothing overflows at the largest size, ${viewport.width}px`, async ({ page }) => {
    await store(page, "large");
    await open(page, viewport);
    await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
    const phone = viewport.width < 768;
    for (const view of ["explore", "library", "people", "settings"]) {
      await page.getByTestId(phone ? `nav-${view}-mobile` : `nav-${view}`).click();
      await expect(page.locator("main h1").first()).toBeVisible();
      if (view === "settings") {
        await expect(page.getByTestId(phone ? "settings-mobile-root" : "appearance-studio")).toBeVisible();
      }
      expect(await layoutFaults(page), view).toEqual([]);
      if (view === "settings" && phone) {
        await page.getByTestId("settings-mobile-general").click();
        await expect(page.getByTestId("appearance-studio")).toBeVisible();
        expect(await layoutFaults(page), "general settings").toEqual([]);
      }
    }
    await page.getByTestId(phone ? "nav-explore-mobile" : "nav-explore").click();
    await page.getByTestId("repo-row").first().locator("[data-row-open]").click();
    await expect(page.getByTestId("triage-drawer")).toBeVisible();
    expect(await layoutFaults(page), "drawer").toEqual([]);
  });
}
