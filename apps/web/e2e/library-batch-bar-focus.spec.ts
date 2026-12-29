import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * The selection bar floats over the list. Whatever was just picked, and whatever has the focus,
 * must stay in sight above it, however many lines the bar takes. Offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LANGS = ["zh-TW", "zh-CN", "en", "ja", "ko"];
const ROW = "li.library-row";
const LIST = "Probe";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

async function openLibrary(page: Page, lang: string, fontScale: string): Promise<void> {
  await page.addInitScript(
    ([language, scale]) => {
      localStorage.setItem("asterism_ui_language", language);
      localStorage.setItem(
        "asterism:appearance-preferences",
        JSON.stringify({ accent: "ink", fontScale: scale, motion: "system" }),
      );
    },
    [lang, fontScale],
  );
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
}

const setInsets = (page: Page, [top, right, bottom, left]: number[]) =>
  page.evaluate((sides) => {
    for (const [side, px] of Object.entries(sides)) {
      document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
    }
  }, { top, right, bottom, left });

const checkbox = (page: Page, index: number) =>
  page.locator(ROW).nth(index).locator(".library-row-check input");
const toolbar = (page: Page) => page.getByRole("toolbar");
const scrollTop = (page: Page) => page.locator("main").evaluate((el) => Math.round(el.scrollTop));

/** A list of its own with ten projects, opened: there the bar has one more button. */
async function openOwnList(page: Page): Promise<void> {
  await page.getByTestId("library-select-mode").tap();
  for (let i = 0; i < 10; i += 1) await checkbox(page, i).tap();
  await toolbar(page).locator("button[aria-expanded]").tap();
  const menu = page.locator(".library-popover-sheet");
  await menu.locator("input").fill(LIST);
  await menu.locator("button[type=submit]").tap();
  await expect(menu).toHaveCount(0);
  await page.getByTestId("library-select-mode").tap();
  await expect(toolbar(page)).toHaveCount(0);
  await page.getByTestId("library-filter-button").tap();
  await page.getByTestId("library-filter-sheet").getByRole("button", { name: LIST }).first().tap();
  await expect(page.locator(ROW)).toHaveCount(10);
  await page.getByTestId("library-select-mode").tap();
}

/** Scrolls until the middle of the checkbox is `y` px from the top of the screen. */
const putAt = (page: Page, index: number, y: number) =>
  checkbox(page, index).evaluate((el, wanted) => {
    const box = el.getBoundingClientRect();
    el.closest("main")!.scrollBy({ top: box.top + box.height / 2 - wanted, behavior: "instant" });
  }, y);

/**
 * Whether all of the checkbox can be hit, and the 11px its touch target reaches out are above the
 * bar too. The empty edge of its row may touch the bar: that is no reason to move the list.
 */
async function expectClear(page: Page, index: number, where: string): Promise<void> {
  await expect
    .poll(
      () =>
        checkbox(page, index).evaluate((el) => {
          const box = el.getBoundingClientRect();
          const bar = document.querySelector('[role="toolbar"]')?.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const hits = [box.top + 2, box.top + box.height / 2, box.bottom - 2].map(
            (y) => document.elementFromPoint(x, y) === el,
          );
          return { hits, above: !bar || box.bottom + 11 <= bar.top };
        }),
      { message: where },
    )
    .toEqual({ hits: [true, true, true], above: true });
}

/** The part of the list that has the focus, or null; it must be hit in its middle. */
const focusedStop = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    if (!el.closest("li.library-row")) return null;
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      name: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "",
      clear: hit !== null && el.contains(hit),
    };
  });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
]) {
  for (const lang of LANGS) {
    test.describe(`${viewport.width}px ${lang} large`, () => {
      test.use({ viewport, isMobile: true, hasTouch: true });

      test("what is picked by touch or by key stays above the bar", async ({ page }) => {
        await openLibrary(page, lang, "large");
        await setInsets(page, [47, 47, 34, 47]);
        await openOwnList(page);
        for (const how of ["tap", "Space"]) {
          await putAt(page, 5, viewport.height - 262);
          const box = checkbox(page, 5);
          if (how === "tap") await box.tap();
          else {
            await box.focus();
            await page.keyboard.press("Space");
          }
          await expect(box).toBeChecked();
          await expect(box).toBeFocused();
          await expect(toolbar(page)).toBeVisible();
          await expectClear(page, 5, how);
          await page.keyboard.press("Space");
          await expect(toolbar(page)).toHaveCount(0);
          await expect(box).toBeFocused();
        }
      });
    });
  }
}

for (const fontScale of ["default", "large"]) {
  test.describe(`390px en ${fontScale}, own list`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test.beforeEach(async ({ page }) => {
      await openLibrary(page, "en", fontScale);
      await setInsets(page, [47, 47, 34, 47]);
      await openOwnList(page);
    });

    test("a row that is in sight does not move, and a tap on a row counts as well", async ({ page }) => {
      await putAt(page, 4, 380);
      const before = await scrollTop(page);
      expect(before).toBeGreaterThan(0);
      for (let round = 0; round < 2; round += 1) {
        await checkbox(page, 4).tap();
        await settle(page);
        expect(await scrollTop(page)).toBe(before);
      }
      await putAt(page, 5, 582);
      await page.locator(ROW).nth(5).locator(".library-row-title").tap();
      await expect(checkbox(page, 5)).toBeChecked();
      await expectClear(page, 5, "tap on the name");
    });

    test("every row down to the last can be picked, and the count may grow", async ({ page }) => {
      await checkbox(page, 0).focus();
      for (let i = 0; i < 10; i += 1) {
        await checkbox(page, i).focus();
        await page.keyboard.press("Space");
        await expect(checkbox(page, i)).toBeChecked();
        await expect(checkbox(page, i)).toBeFocused();
        await expectClear(page, i, `row ${i + 1}`);
      }
      // Off and on again at the end of the list.
      await page.keyboard.press("Space");
      await expectClear(page, 9, "last row, off");
      await page.keyboard.press("Space");
      await expectClear(page, 9, "last row, on");
    });

    test("Shift+Tab and Tab only stop where the focus can be seen", async ({ page }) => {
      await putAt(page, 5, 582);
      await checkbox(page, 5).tap();
      const names = { up: new Set<string>(), down: new Set<string>() };
      await toolbar(page).locator("button").first().focus();
      for (const [way, key] of [["up", "Shift+Tab"], ["down", "Tab"]] as const) {
        for (let i = 0; i < 60; i += 1) {
          await page.keyboard.press(key);
          const stop = await focusedStop(page);
          if (!stop) break;
          names[way].add(stop.name);
          expect(stop.clear, `${key} to ${stop.name}`).toBe(true);
        }
      }
      // From the last row to the first, and back.
      expect(names.up.size).toBeGreaterThanOrEqual(20);
      expect([...names.down].sort()).toEqual([...names.up].sort());
    });

    test("turning the phone keeps the focused row in sight", async ({ page }) => {
      await putAt(page, 5, 582);
      await checkbox(page, 5).focus();
      await page.keyboard.press("Space");
      await expectClear(page, 5, "upright");
      for (const [width, height, insets] of [
        [844, 390, [0, 47, 21, 47]],
        [390, 844, [47, 47, 34, 47]],
      ] as const) {
        await page.setViewportSize({ width, height });
        await setInsets(page, [...insets]);
        await expect(checkbox(page, 5)).toBeFocused();
        await expectClear(page, 5, `${width}x${height}`);
      }
    });

    test("a list that was scrolled away from the focus is left alone", async ({ page }) => {
      await checkbox(page, 0).tap();
      await page.locator("main").evaluate((el) => el.scrollTo({ top: 1e6, behavior: "instant" }));
      const before = await scrollTop(page);
      expect(before).toBeGreaterThan(100);
      await setInsets(page, [47, 20, 34, 20]);
      await settle(page);
      await page.waitForTimeout(200);
      expect(Math.abs((await scrollTop(page)) - before)).toBeLessThanOrEqual(100);
      await checkbox(page, 9).tap();
      await expectClear(page, 9, "last row");
    });
  });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
]) {
  test.describe(`${viewport.width}px desktop`, () => {
    test.use({ viewport });

    test("a mouse and the keyboard keep the picked row above the bar", async ({ page }) => {
      await openLibrary(page, "en", "large");
      // Twenty rows may fit a tall window: enough room to scroll in either case.
      await page.setViewportSize({ width: viewport.width, height: 640 });
      await putAt(page, 8, 300);
      const before = await scrollTop(page);
      await page.locator(ROW).nth(8).hover();
      await checkbox(page, 8).click();
      await expect(toolbar(page)).toBeVisible();
      expect(await scrollTop(page)).toBe(before);
      await page.keyboard.press("Space");
      await expect(toolbar(page)).toHaveCount(0);

      const bottom = await page.locator("main").evaluate((el) => el.getBoundingClientRect().bottom);
      await putAt(page, 8, bottom - 40);
      await checkbox(page, 8).focus();
      await page.keyboard.press("Space");
      await expect(checkbox(page, 8)).toBeFocused();
      await expectClear(page, 8, "Space");
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press("Tab");
        const stop = await focusedStop(page);
        expect(stop?.clear, `Tab to ${stop?.name}`).toBe(true);
      }
      // J moves the current row by its own rule; it has to know the same bar.
      for (let i = 0; i < 3; i += 1) await page.keyboard.press("j");
      const current = page.locator(`${ROW}[data-current="true"]`);
      const rowEnd = await current.evaluate((el) => el.getBoundingClientRect().bottom);
      expect(rowEnd).toBeLessThanOrEqual((await toolbar(page).boundingBox())!.y);
    });
  });
}
