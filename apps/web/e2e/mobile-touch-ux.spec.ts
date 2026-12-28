import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phone (390x844, emulated touch) gates for the app-like behaviour: the back button, the
 * on-screen keyboard, safe areas and touch targets. Fully offline, on the demo snapshot.
 */

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const tab = (page: Page, view: string) => page.getByTestId(`nav-${view}-mobile`);
const markers = (page: Page) =>
  page.evaluate(() => (history.state as { asterismBack?: number } | null)?.asterismBack ?? 0);

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  return (await locator.boundingBox())!;
}

/** The keyboard as iOS and current Android draw it: over the page, shrinking only what shows. */
async function setKeyboard(page: Page, height: number | null): Promise<void> {
  await page.evaluate((visible) => {
    const viewport = window.visualViewport!;
    if (visible === null) delete (viewport as unknown as { height?: number }).height;
    else Object.defineProperty(viewport, "height", { configurable: true, get: () => visible });
    viewport.dispatchEvent(new Event("resize"));
  }, height);
}

const overflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main")!;
    const root = document.documentElement;
    return Math.max(main.scrollWidth - main.clientWidth, root.scrollWidth - root.clientWidth);
  });

test("back closes the dialog, then the drawer, then returns to Explore", async ({ page }) => {
  await openApp(page);
  const url = page.url();
  const startLength = await page.evaluate(() => history.length);

  await tab(page, "library").tap();
  await page.locator(".library-row-name").first().tap();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible();
  await page.keyboard.press("?");
  const sheet = page.getByRole("dialog", { name: "鍵盤快捷鍵" });
  await expect(sheet).toBeVisible();
  await expect.poll(() => markers(page)).toBe(3);

  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(drawer).toBeHidden();
  await expect(tab(page, "library")).toHaveAttribute("aria-current", "page");

  await page.goBack();
  await expect(tab(page, "explore")).toHaveAttribute("aria-current", "page");
  expect(page.url()).toBe(url);
  expect(await markers(page)).toBe(0);
  expect((await page.evaluate(() => history.length)) - startLength).toBeLessThanOrEqual(3);
});

test("closing in the UI takes the history marker back", async ({ page }) => {
  await openApp(page);
  for (let round = 0; round < 3; round += 1) {
    await page.getByTestId("open-command-palette-mobile").tap();
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await expect.poll(() => markers(page)).toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("command-palette")).toBeHidden();
    await expect.poll(() => markers(page)).toBe(0);
  }
  // A native back key has the same entry point, and learns when nothing is left.
  await page.getByTestId("open-command-palette-mobile").tap();
  await expect(page.getByTestId("command-palette")).toBeVisible();
  expect(await page.evaluate(() => window.asterismDispatchBack!())).toBe(true);
  await expect(page.getByTestId("command-palette")).toBeHidden();
  expect(await page.evaluate(() => window.asterismDispatchBack!())).toBe(false);
});

test("the keyboard folds the tab bar away and keeps field and send button visible", async ({
  page,
}) => {
  await openApp(page);
  await tab(page, "library").tap();
  await page.getByTestId("library-quick-capture").tap();
  const field = page.getByTestId("quick-capture-input");
  await field.fill("facebook/react");
  await setKeyboard(page, 460);
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");

  for (const control of [field, page.getByTestId("quick-capture-add")]) {
    await control.scrollIntoViewIfNeeded();
    const { y, height } = await box(control);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y + height).toBeLessThanOrEqual(460);
  }
  const dialog = await box(page.getByTestId("quick-capture"));
  expect(dialog.y + dialog.height).toBeLessThanOrEqual(460);

  await setKeyboard(page, null);
  await expect(page.locator("html")).not.toHaveAttribute("data-keyboard", "open");
  await page.getByTestId("quick-capture-close").tap();
  await expect(page.getByTestId("shell-tabbar")).toBeVisible();
});

test("a field in a view is reachable above the keyboard", async ({ page }) => {
  await openApp(page);
  await tab(page, "library").tap();
  const search = page.getByRole("searchbox").or(page.locator("main input[type='text']")).first();
  await search.tap();
  await setKeyboard(page, 460);
  await expect(page.getByTestId("shell-tabbar")).toBeHidden();
  const { y, height } = await box(search);
  expect(y + height).toBeLessThanOrEqual(460);
  await setKeyboard(page, null);
  await expect(page.getByTestId("shell-tabbar")).toBeVisible();
});

test("a browser that shrinks the layout for its keyboard is handled too", async ({ page }) => {
  await openApp(page);
  await page.getByTestId("open-command-palette-mobile").tap();
  const palette = page.getByTestId("command-palette");
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.setViewportSize({ width: 390, height: 460 });
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");
  const { y, height } = await box(palette.locator(".dialog-surface"));
  expect(y + height).toBeLessThanOrEqual(460);
});

for (const theme of ["dark", "light"] as const) {
  test(`${theme}: safe areas are respected and nothing overflows sideways`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
    await openApp(page);
    // Chromium cannot emulate env(), so the variables stand in for a notch and a gesture bar.
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty("--safe-top", "47px");
      root.style.setProperty("--safe-bottom", "34px");
    });
    expect((await box(page.locator("main"))).y).toBe(47);
    // The skip link slides out of sight; it must not peek out below the notch.
    await expect(page.getByTestId("skip-to-main")).not.toBeInViewport();
    const bar = await box(page.getByTestId("shell-tabbar"));
    expect(bar.height).toBe(91);
    const item = await box(tab(page, "explore"));
    expect(item.y + item.height).toBeLessThanOrEqual(844 - 34);

    for (const view of ["explore", "library", "people", "settings"]) {
      await tab(page, view).tap();
      await expect(tab(page, view)).toHaveAttribute("aria-current", "page");
      expect(await overflow(page), view).toBeLessThanOrEqual(0);
    }

    await tab(page, "library").tap();
    await page.locator(".library-row-name").first().tap();
    const footer = await box(page.getByTestId("drawer-footer"));
    expect(footer.y + footer.height).toBeLessThanOrEqual(844 - 34);
    expect((await box(page.getByTestId("drawer-header"))).y).toBeGreaterThanOrEqual(47);
    for (const button of await page.getByTestId("drawer-footer").getByRole("button").all()) {
      expect((await box(button)).height).toBeGreaterThanOrEqual(44);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.goBack();

    await page.getByTestId("library-quick-capture").tap();
    const capture = page.getByTestId("quick-capture");
    // Where it comes to rest: a sheet starts its way in below the screen.
    await expect(capture).toBeVisible();
    await capture.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
    );
    const dialog = await box(capture);
    expect(dialog.y).toBeGreaterThanOrEqual(47);
    expect(dialog.y + dialog.height).toBeLessThanOrEqual(844 - 34);
  });
}
