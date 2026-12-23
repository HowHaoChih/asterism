import { expect, test, type Page } from "@playwright/test";

/** Offline only: every non-localhost request is blocked; all but avatar images are recorded and asserted empty. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

async function openApp(page: Page) {
  const tracker = { blockedExternal: [] as string[], pageErrors: [] as string[] };
  page.on("pageerror", (err) => tracker.pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    if (LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
    tracker.blockedExternal.push(url);
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  return tracker;
}

// The desktop Chrome device profile reports Windows, so the chord is Ctrl+K.
const CHORD = "Control+k";

const palette = (page: Page) => page.getByTestId("command-palette");
const input = (page: Page) => palette(page).getByRole("combobox");
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]');

test.describe("command palette", () => {
  test("Ctrl+K toggles; Esc closes and restores focus", async ({ page }) => {
    const tracker = await openApp(page);
    const trigger = page.getByTestId("open-command-palette");

    await trigger.focus();
    await page.keyboard.press(CHORD);
    await expect(input(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(input(page)).toBeFocused();
    await page.keyboard.press(CHORD);
    await expect(palette(page)).toHaveCount(0);
    await expect(trigger).toBeFocused();

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("arrows cycle and Ctrl+P moves back", async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(CHORD);
    const options = palette(page).getByRole("option");
    const count = await options.count();

    await page.keyboard.press("ArrowUp");
    await expect(options.nth(count - 1)).toHaveAttribute("aria-selected", "true");
    await expect(selected(page)).toBeInViewport();
    await page.keyboard.press("ArrowDown");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Control+p");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
  });

  test("searching a repository opens the drawer with its starrers", async ({ page }) => {
    const tracker = await openApp(page);
    const target = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo")) ?? "";

    await page.keyboard.press(CHORD);
    await input(page).fill(target.toUpperCase());
    await expect(selected(page)).toContainText(target);
    await page.keyboard.press("Enter");

    await expect(palette(page)).toHaveCount(0);
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toHaveAttribute("data-repo", target);
    // Each starrer opens a card, which holds the link to their GitHub profile.
    await drawer.getByTestId("drawer-starred-by").getByRole("button", { name: /@/ }).first().focus();
    await expect(
      drawer.getByTestId("curator-card").locator('a[href^="https://github.com/"]'),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer.getByTestId("curator-card")).toHaveCount(0);

    // No palette on top of another modal.
    await page.keyboard.press(CHORD);
    await expect(palette(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("runs view, theme, shortcuts and tastemaker entries", async ({ page }) => {
    const tracker = await openApp(page);
    const run = async (query: string) => {
      // From a text field too: the second round starts with focus wherever the last left it.
      await page.keyboard.press(CHORD);
      await input(page).fill(query);
      await page.keyboard.press("Enter");
      await expect(palette(page)).toHaveCount(0);
    };

    await run("前往我的清單");
    await expect(page.getByTestId("nav-library")).toHaveAttribute("aria-current", "page");

    const html = page.locator("html");
    const before = await html.getAttribute("data-theme");
    await run("toggle theme");
    await expect(html).not.toHaveAttribute("data-theme", before ?? "");

    await run("快捷鍵");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.keyboard.press(CHORD);
    await input(page).fill("@");
    const person = palette(page).locator('[role="option"][data-key^="person:"]').first();
    await person.click();
    await expect(page.getByTestId("nav-people")).toHaveAttribute("aria-current", "page");

    expect(tracker.blockedExternal).toEqual([]);
    expect(tracker.pageErrors).toEqual([]);
  });

  test("is reachable from the mobile header", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await openApp(page);
    await page.getByTestId("open-command-palette-mobile").click();
    await expect(input(page)).toBeFocused();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
