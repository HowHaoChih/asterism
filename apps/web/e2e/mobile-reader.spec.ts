import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/** Reading, searching and capturing on a phone, offline, and the same surfaces on wide screens. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const SHOTS = process.env.ASTERISM_E2E_SHOTS;

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return route.continue();
  });
});

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const box = async (locator: Locator) => (await locator.boundingBox())!;
const drawer = (page: Page) => page.getByTestId("triage-drawer");
const palette = (page: Page) => page.getByTestId("command-palette");

async function shot(page: Page, name: string) {
  await settle(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The keyboard as iOS and current Android draw it: over the page, shrinking only what shows. */
async function setKeyboard(page: Page, visible: number) {
  await page.evaluate((height) => {
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: () => height });
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, visible);
  await expect(page.locator("html")).toHaveAttribute("data-keyboard", "open");
}

for (const [width, height] of [
  [390, 844],
  [412, 915],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}x${height} ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme, hasTouch: true, isMobile: true });
      const name = `${width}-${colorScheme}`;

      test("the reader fills the screen and one thumb goes through the list", async ({ page }) => {
        await openApp(page);
        await page.locator("[data-row-open]").first().tap();
        await expect(drawer(page)).toBeVisible();
        await shot(page, `reader-${name}`);
        expect(await box(drawer(page))).toEqual({ x: 0, y: 0, width, height });
        await expect(drawer(page).locator("kbd:visible")).toHaveCount(0);

        const bar = page.getByTestId("drawer-footer-bar");
        const skip = bar.getByRole("button", { name: "略過", exact: true });
        const keys = [skip, bar.getByTestId("drawer-next"), bar.getByRole("button", { name: "收錄到我的清單" })];
        const tops = new Set<number>();
        for (const key of keys) {
          const { y, height: tall } = await box(key);
          expect(tall).toBeGreaterThanOrEqual(48);
          expect(y).toBeGreaterThan(height * 0.85);
          tops.add(Math.round(y));
        }
        expect(tops.size).toBe(1);
        // One line of text, not a column of characters.
        const label = await box(skip.locator("span").first());
        expect(label.width).toBeGreaterThan(label.height);

        await bar.getByRole("button", { name: "選擇略過原因" }).tap();
        const menu = await box(page.getByTestId("drawer-skip-menu"));
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(menu.x + menu.width).toBeLessThanOrEqual(width);
        await shot(page, `skip-reasons-${name}`);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("drawer-skip-menu")).toHaveCount(0);

        const first = (await drawer(page).getAttribute("data-repo"))!;
        await skip.tap();
        await expect(drawer(page)).not.toHaveAttribute("data-repo", first);
        await page.getByTestId("toast-region").getByRole("button", { name: "復原" }).tap();
        await drawer(page).getByTestId("drawer-prev").tap();
        await expect(drawer(page)).toHaveAttribute("data-repo", first);

        await drawer(page).getByRole("button", { name: "關閉抽屜" }).tap();
        await expect(drawer(page)).toHaveCount(0);
        await expect(page.locator(`[data-testid="repo-row"][data-repo="${first}"] :focus`)).toHaveCount(1);
      });

      test("search is a page with projects first that ends above the keyboard", async ({ page }) => {
        await openApp(page);
        // Not the button of the shell, whose place may change.
        await page.keyboard.press("Control+k");
        const options = palette(page).getByRole("option");
        await expect(options.first()).toHaveAttribute("data-key", /^repo:/);
        await shot(page, `search-${name}`);
        const surface = palette(page).locator(".dialog-surface");
        expect(await box(surface)).toEqual({ x: 0, y: 0, width, height });
        const kinds = await options.evaluateAll((all) =>
          all.map((el) => /^(repo|person):/.exec((el as HTMLElement).dataset.key!)?.[1] ?? "tool"),
        );
        expect(kinds.indexOf("person")).toBeGreaterThan(0);
        expect(kinds.indexOf("tool")).toBeGreaterThan(kinds.lastIndexOf("person"));

        await setKeyboard(page, 460);
        const { y, height: tall } = await box(surface);
        expect(y + tall).toBeLessThanOrEqual(460);
        await options.last().scrollIntoViewIfNeeded();
        const last = await box(options.last());
        expect(last.y + last.height).toBeLessThanOrEqual(460);
      });

      test("a person found in search is shown and focused on the People page", async ({ page }) => {
        await openApp(page);
        await page.keyboard.press("Control+k");
        const person = palette(page).locator('[data-key^="person:"]').first();
        const login = (await person.getAttribute("data-key"))!.slice("person:".length);
        await person.tap();
        await expect(palette(page)).toHaveCount(0);
        const focused = page.locator(`main [data-login="${login}"] :focus`);
        await expect(focused).toHaveCount(1);
        await expect(focused).toBeInViewport();
        // Closing without a choice leaves the focus where it was.
        await page.keyboard.press("Control+k");
        await expect(palette(page).getByRole("combobox")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(focused).toHaveCount(1);
      });

      test("capturing starts with a paste and reads nothing before it", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await openApp(page);
        await page.evaluate(() => navigator.clipboard.writeText("https://github.com/acme/rocket"));
        await page.keyboard.press("Control+k");
        await palette(page).getByRole("combobox").fill("quick capture");
        await page.keyboard.press("Enter");
        const paste = page.getByTestId("quick-capture-paste");
        await expect(paste).toBeFocused();
        await expect(page.getByTestId("quick-capture-input")).toHaveValue("");
        await shot(page, `capture-${name}`);
        expect(await box(page.getByTestId("quick-capture"))).toEqual({ x: 0, y: 0, width, height });
        expect((await box(paste)).width).toBeGreaterThan(width * 0.8);
        for (const button of [paste, page.getByTestId("quick-capture-add")]) {
          expect((await box(button)).height).toBeGreaterThanOrEqual(48);
        }
        await paste.tap();
        await expect(page.getByTestId("quick-capture-row")).toHaveAttribute("data-repo", "acme/rocket");
        await expect(page.getByTestId("quick-capture-add")).toBeInViewport({ ratio: 1 });
        await shot(page, `captured-${name}`);
      });
    });
  }
}

for (const width of [640, 767, 768]) {
  test(`search at ${width}px goes with the navigation of the shell`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    const asPage = width < 768;
    await expect(page.getByTestId("shell-tabbar")).toBeVisible({ visible: asPage });
    const opener = page.locator("[data-row-open]").first();
    await opener.focus();
    await page.keyboard.press("Control+k");
    const field = palette(page).getByRole("combobox");
    await expect(field).toBeFocused();
    await settle(page);
    const surface = await box(palette(page).locator(".dialog-surface"));
    if (asPage) expect(surface).toEqual({ x: 0, y: 0, width, height: 900 });
    else expect(surface.width).toBeLessThanOrEqual(600);

    const options = palette(page).getByRole("option");
    await expect(options.first()).toHaveAttribute("data-key", asPage ? /^repo:/ : "sync");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(opener).toBeFocused();

    // "@" finds every person, and the keyboard alone opens one.
    await page.keyboard.press("Control+k");
    await field.fill("@");
    const people = palette(page).locator('[data-key^="person:"]');
    const login = (await people.first().getAttribute("data-key"))!.slice("person:".length);
    await field.fill(`@${login}`);
    const chosen = palette(page).locator('[role="option"][aria-selected="true"]');
    for (let i = 0; i < 20 && (await chosen.getAttribute("data-key")) !== `person:${login}`; i++) {
      await page.keyboard.press("ArrowDown");
    }
    await expect(chosen).toHaveAttribute("data-key", `person:${login}`);
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    await expect(page.locator(`main [data-login="${login}"] :focus`)).toHaveCount(1);
  });
}

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
] as const) {
  test(`${width}px keeps the side panel, the floating palette and their keys`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page);
    await page.keyboard.press("Control+k");
    await expect(palette(page).getByRole("option").first()).toHaveAttribute("data-key", "sync");
    expect((await box(palette(page).locator(".dialog-surface"))).width).toBeLessThanOrEqual(600);
    await shot(page, `search-${width}`);
    await page.keyboard.press("Escape");

    await page.locator("[data-row-open]").first().click();
    await expect(drawer(page)).toBeVisible();
    await shot(page, `reader-${width}`);
    const panel = await box(drawer(page));
    expect(panel.width).toBeLessThanOrEqual(560);
    expect(panel.x + panel.width).toBe(width);
    const first = (await drawer(page).getAttribute("data-repo"))!;
    await page.keyboard.press("j");
    await expect(drawer(page)).not.toHaveAttribute("data-repo", first);
    await page.keyboard.press("k");
    await expect(drawer(page)).toHaveAttribute("data-repo", first);
    await page.keyboard.press("s");
    await expect(drawer(page)).not.toHaveAttribute("data-repo", first);
  });
}
