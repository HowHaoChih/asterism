import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Focus reading mode: the header toggle, F shortcut, centered reading measure,
 * the 2px progress hairline and zero overflow across 1440 / 2560 / 390 in both
 * themes. Fully offline: every non-local request is aborted.
 */

test.use({ serviceWorkers: "block" });

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

async function guardNetwork(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    if (LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    return route.abort();
  });
}

async function openDrawer(page: Page): Promise<Locator> {
  await guardNetwork(page);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await page.locator("[data-row-open]").first().click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByTestId("drawer-similar")).toBeVisible({ timeout: 30_000 });
  await settle(drawer);
  return drawer;
}

async function settle(locator: Locator) {
  await locator.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: false }).map((animation) => animation.finished.catch(() => {}))),
  );
}

async function widthOf(locator: Locator): Promise<number> {
  return (await locator.boundingBox())!.width;
}

async function toggleFocus(drawer: Locator) {
  await drawer.getByTestId("drawer-focus-reading-toggle").click();
  await expect(drawer).toHaveAttribute("data-reading-mode", "focus");
  await settle(drawer);
}

async function measureReadingColumn(drawer: Locator) {
  return drawer.locator(".triage-measure").evaluate((el) => {
    const style = getComputedStyle(el);
    const body = el.closest(".triage-body")!;
    const bodyRect = body.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;visibility:hidden;width:1ch;font:inherit;pointer-events:none;";
    el.appendChild(probe);
    const ch = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      maxWidth: style.maxWidth,
      width: rect.width,
      ch,
      leftGap: rect.left - bodyRect.left,
      rightGap: bodyRect.right - rect.right,
    };
  });
}

async function pageOverflow(page: Page) {
  return page.evaluate(() => {
    const de = document.documentElement;
    return de.scrollWidth - de.clientWidth;
  });
}

test.describe("focus reading mode on desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: "zh-TW" });

  test("the header button and F toggle the wide layout, then restore the standard drawer", async ({
    page,
  }) => {
    const drawer = await openDrawer(page);
    const toggle = drawer.getByTestId("drawer-focus-reading-toggle");
    await expect(drawer).toHaveAttribute("data-reading-mode", "standard");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "F");
    await expect(toggle).toHaveAttribute("aria-label", "專注閱讀模式");
    await expect(toggle).toHaveAttribute("title", "展開為專注閱讀模式 (F)");

    const standardWidth = await widthOf(drawer);
    expect(standardWidth).toBeGreaterThan(520);
    expect(standardWidth).toBeLessThan(580);

    await toggleFocus(drawer);
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("title", "回到標準抽屜寬度 (F)");
    const focusWidth = await widthOf(drawer);
    expect(focusWidth).toBeGreaterThan(standardWidth + 300);
    expect(focusWidth).toBeLessThanOrEqual(1040.5);

    const column = await measureReadingColumn(drawer);
    expect(column.width / column.ch).toBeGreaterThanOrEqual(68);
    expect(column.width / column.ch).toBeLessThanOrEqual(76);
    expect(Math.abs(column.leftGap - column.rightGap)).toBeLessThanOrEqual(1.5);
    expect(await pageOverflow(page)).toBe(0);

    // F toggles it back from the drawer without touching the existing Escape contract.
    await page.keyboard.press("f");
    await expect(drawer).toHaveAttribute("data-reading-mode", "standard");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await settle(drawer);
    expect(Math.abs((await widthOf(drawer)) - standardWidth)).toBeLessThanOrEqual(1);

    await page.keyboard.press("F");
    await expect(drawer).toHaveAttribute("data-reading-mode", "focus");
    // Escape still closes the drawer from focus mode.
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  test("the reading progress hairline tracks scroll through transform only", async ({ page }) => {
    const drawer = await openDrawer(page);
    const progress = drawer.getByTestId("drawer-reading-progress");
    const bar = drawer.getByTestId("drawer-reading-progress-bar");
    await expect(progress).toHaveAttribute("aria-hidden", "true");
    await expect(progress).toHaveCSS("height", "2px");
    await expect(bar).toHaveAttribute("aria-hidden", "true");
    await expect(bar).toHaveCSS("will-change", "transform");

    // Make the brief comfortably longer than the viewport without leaving the drawer.
    await drawer.getByTestId("drawer-details").locator("summary").click();
    // Clicking the summary scrolls it into view; return to the top before measuring.
    await drawer.evaluate((el) => el.scrollTo({ top: 0 }));
    const maxScroll = await drawer.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(maxScroll).toBeGreaterThan(300);

    const scale = () =>
      bar.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
    await expect.poll(scale).toBeLessThan(0.02);

    await drawer.evaluate((el) => el.scrollTo({ top: (el.scrollHeight - el.clientHeight) / 2 }));
    await expect.poll(scale).toBeGreaterThan(0.3);
    expect(await scale()).toBeLessThan(0.7);

    await drawer.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect.poll(scale).toBeGreaterThan(0.98);

    await drawer.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect.poll(scale).toBeLessThan(0.02);
  });

  test("the command palette toggles focus reading for the next drawer", async ({ page }) => {
    await guardNetwork(page);
    await page.goto("/");
    await expect(page.getByTestId("repo-row").first()).toBeVisible();

    await page.getByTestId("open-command-palette").click();
    const palette = page.getByTestId("command-palette");
    await expect(palette).toBeVisible();
    await palette.getByRole("combobox").fill("專注閱讀");
    await expect(palette.locator('[role="option"][data-key="focus-reading"]')).toHaveCount(1);
    await palette.getByRole("combobox").press("Enter");
    await expect(palette).toHaveCount(0);

    await page.locator("[data-row-open]").first().click();
    const drawer = page.getByTestId("triage-drawer");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-reading-mode", "focus");
    await expect(drawer.getByTestId("drawer-focus-reading-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});

for (const width of [1440, 2560, 390]) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`${width}px ${theme}`, () => {
      test.use({ viewport: { width, height: 900 }, locale: "en" });

      test("focus mode fits without sideways overflow and keeps a comfortable reading measure", async ({
        page,
      }) => {
        await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
        const drawer = await openDrawer(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const toggle = drawer.getByTestId("drawer-focus-reading-toggle");

        const pageOverflowAt = async () => ({
          page: await pageOverflow(page),
          drawer: await drawer.evaluate((el) => el.scrollWidth - el.clientWidth),
        });
        expect(await pageOverflowAt()).toEqual({ page: 0, drawer: 0 });

        await toggleFocus(drawer);
        expect(await pageOverflowAt()).toEqual({ page: 0, drawer: 0 });

        const focusWidth = await widthOf(drawer);
        expect(focusWidth).toBeLessThanOrEqual(width);
        if (width === 390) {
          // A phone cannot grow wider: the sheet already spans 92vw and the column stays inside it.
          expect(focusWidth).toBeGreaterThan(340);
          expect(focusWidth).toBeLessThanOrEqual(390);
          const fits = await drawer.locator(".triage-measure").evaluate((el) => {
            const rect = el.getBoundingClientRect();
            const panel = el.closest('[data-testid="triage-drawer"]')!.getBoundingClientRect();
            return rect.left >= panel.left && rect.right <= panel.right + 0.5;
          });
          expect(fits).toBe(true);
        } else {
          expect(focusWidth).toBeGreaterThan(1000);
          expect(focusWidth).toBeLessThanOrEqual(1040.5);
          const column = await measureReadingColumn(drawer);
          expect(column.width / column.ch).toBeGreaterThanOrEqual(68);
          expect(column.width / column.ch).toBeLessThanOrEqual(76);
          expect(Math.abs(column.leftGap - column.rightGap)).toBeLessThanOrEqual(1.5);
        }

        await expect(toggle).toHaveAttribute("aria-pressed", "true");
        expect(await pageOverflowAt()).toEqual({ page: 0, drawer: 0 });

        await toggle.click();
        await expect(drawer).toHaveAttribute("data-reading-mode", "standard");
        await settle(drawer);
        expect(await pageOverflowAt()).toEqual({ page: 0, drawer: 0 });
      });
    });
  }
}

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce", viewport: { width: 1440, height: 900 }, locale: "en" });

  test("the width change and the progress line stay immediate without transitions", async ({
    page,
  }) => {
    const drawer = await openDrawer(page);
    const bar = drawer.getByTestId("drawer-reading-progress-bar");
    await expect(drawer).toHaveCSS("transition-duration", "0s");
    await expect(bar).toHaveCSS("transition-duration", "0s");

    await drawer.getByTestId("drawer-details").locator("summary").click();
    await drawer.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    // The scroll event repaints the bar on the next frame, so wait for it instead of racing it.
    await expect
      .poll(() => bar.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a))
      .toBeGreaterThan(0.98);

    const toggle = drawer.getByTestId("drawer-focus-reading-toggle");
    await toggle.click();
    await expect(drawer).toHaveAttribute("data-reading-mode", "focus");
    expect(await widthOf(drawer)).toBeGreaterThan(1000);
  });
});
