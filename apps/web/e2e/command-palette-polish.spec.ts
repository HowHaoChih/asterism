import { expect, test, type Page } from "@playwright/test";

/** Groups, frequent commands, scrolling and fit of the palette, on desktop and phone. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const HISTORY_KEY = "asterism:palette-history";
const TEXTS = {
  "zh-TW": { used: "常用動作", clear: "清除常用動作", empty: "找不到符合的結果", reset: "清除搜尋" },
  "zh-CN": { used: "常用操作", clear: "清除常用操作", empty: "没有匹配的结果", reset: "清除搜索" },
  en: { used: "Frequently used", clear: "Clear frequently used", empty: "No matching results", reset: "Clear search" },
  ja: { used: "よく使う操作", clear: "よく使う操作を消去", empty: "一致する結果がありません", reset: "検索をクリア" },
  ko: { used: "자주 쓰는 작업", clear: "자주 쓰는 작업 지우기", empty: "일치하는 결과가 없습니다", reset: "검색 지우기" },
} as const;

let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    return route.abort();
  });
});
test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

const palette = (page: Page) => page.getByTestId("command-palette");
const input = (page: Page) => palette(page).getByRole("combobox");
const options = (page: Page) => palette(page).getByRole("option");
/** The commands. On a phone, projects and people come before them. */
const tools = (page: Page) =>
  palette(page).locator('[role="option"]:not([data-key^="repo:"], [data-key^="person:"])');
const selected = (page: Page) => palette(page).locator('[role="option"][aria-selected="true"]');

async function openApp(page: Page, { locale = "zh-TW", used = [] as string[] } = {}) {
  await page.addInitScript(
    ([language, key, ids]) => {
      if (sessionStorage.getItem("prepared")) return;
      sessionStorage.setItem("prepared", "1");
      localStorage.setItem("asterism_ui_language", language);
      const commands = ids.map((id, i) => ({ id, score: ids.length - i, at: Date.now() }));
      if (ids.length > 0) localStorage.setItem(key, JSON.stringify({ version: 1, commands }));
    },
    [locale, HISTORY_KEY, used] as const,
  );
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

async function openPalette(page: Page) {
  await page.keyboard.press("Control+k");
  await expect(input(page)).toBeFocused();
  // The sheet scales while it opens.
  await palette(page).evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}

/** Nothing scrolls sideways, the sheet is on screen, and each row keeps its parts inside. */
async function expectFits(page: Page) {
  const overflow = await palette(page)
    .locator(".dialog-surface")
    .evaluate((box) => {
      const root = document.documentElement;
      const rect = box.getBoundingClientRect();
      const inside = [...box.querySelectorAll('[role="option"] > *, input, button, kbd')].map((el) => {
        const part = el.getBoundingClientRect();
        return part.width === 0 ? 0 : Math.max(part.right - rect.right, rect.left - part.left);
      });
      const scrollers = [box, ...box.querySelectorAll('[role="listbox"]')];
      return Math.max(
        root.scrollWidth - root.clientWidth,
        -rect.left,
        rect.right - window.innerWidth,
        rect.bottom - window.innerHeight,
        ...inside,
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

      test("remembers used commands across a reload, first in the list, until cleared", async ({ page }) => {
        await openApp(page);
        await openPalette(page);
        await expect(palette(page).getByText("常用動作", { exact: true })).toHaveCount(0);
        await expectFits(page);
        await input(page).fill("weekly review");
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("weekly-review-modal")).toBeVisible();

        await page.reload();
        await expect(page.getByTestId("repo-row").first()).toBeVisible();
        const trigger = page.getByTestId(width < 768 ? "open-command-palette-mobile" : "open-command-palette");
        await trigger.focus();
        await openPalette(page);
        await expect(palette(page).getByRole("group", { name: "常用動作", exact: true })).toBeVisible();
        if (width < 640) {
          // A phone lists projects, then people, and the used commands lead the tools after them.
          await expect(options(page).first()).toHaveAttribute("data-key", /^repo:/);
          await expect(tools(page).first()).toHaveAttribute("data-key", "weekly-review");
        } else {
          await expect(options(page).first()).toHaveAttribute("data-key", "weekly-review");
        }
        await expect(palette(page).locator('[data-key="weekly-review"]')).toHaveCount(1);
        await expectFits(page);

        await palette(page).getByRole("button", { name: "清除常用動作" }).click();
        await expect(palette(page).getByRole("group", { name: "常用動作", exact: true })).toHaveCount(0);
        await expect(palette(page).getByRole("status")).toHaveText("已清除常用動作");
        await expect(input(page)).toBeFocused();
        expect(await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY)).toBeNull();

        await page.keyboard.press("Escape");
        await expect(palette(page)).toHaveCount(0);
        await expect(trigger).toBeFocused();
      });

      test("scrolls long lists inside the sheet and keeps the selection in view", async ({ page }) => {
        await openApp(page, { used: ["theme", "zen"] });
        await openPalette(page);
        const list = palette(page).getByRole("listbox");
        expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);

        // Every group heading comes into view with its first row, forwards and backwards.
        const count = await palette(page).getByRole("group").count();
        for (const key of ["PageDown", "PageUp"]) {
          for (let i = 1; i < count; i++) {
            await page.keyboard.press(key);
            await expect(selected(page)).toBeInViewport({ ratio: 1 });
            await expect(selected(page).locator("xpath=preceding-sibling::*[1]")).toBeInViewport({ ratio: 0.9 });
          }
        }
        await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("ArrowUp");
        await expect(options(page).last()).toHaveAttribute("aria-selected", "true");
        await expect(selected(page)).toBeInViewport({ ratio: 1 });

        // The page behind stays where it is, even at the end of the list.
        const behind = () => page.locator("main").evaluate((el) => el.scrollTop + window.scrollY);
        const before = await behind();
        const box = (await list.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 1_000);
        await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(2);
        expect(await behind()).toBe(before);
      });
    });
  }
}

for (const [locale, text] of Object.entries(TEXTS)) {
  test(`fits a phone and explains an empty result in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page, { locale, used: ["weekly-review", "view:library", "capture", "habit-studio"] });
    await openPalette(page);
    await expect(palette(page).getByRole("group", { name: text.used, exact: true })).toBeVisible();
    const clear = palette(page).getByRole("button", { name: text.clear });
    await expect(clear).toBeVisible();
    // The whole label shows.
    expect(await clear.locator("span").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expectFits(page);

    await input(page).fill("a");
    await expect(palette(page).getByRole("status")).toHaveText(/\d/);
    await expectFits(page);

    // One long word must not widen the sheet either.
    await input(page).fill("zq".repeat(120));
    await expect(palette(page).getByTestId("command-palette-empty")).toContainText(text.empty);
    await expect(palette(page).getByRole("status")).toHaveText(text.empty);
    await expectFits(page);
    await palette(page).getByRole("button", { name: text.reset }).click();
    await expect(input(page)).toBeFocused();
    await expect(input(page)).toHaveValue("");
    await expect(tools(page).first()).toHaveAttribute("data-key", "weekly-review");
  });
}

test("a click on a heading keeps the keyboard working; a drag out of the field does not close", async ({ page }) => {
  await openApp(page);
  await openPalette(page);
  await palette(page).getByText("快捷動作", { exact: true }).click();
  await expect(input(page)).toBeFocused();
  await page.keyboard.type("theme");
  await expect(input(page)).toHaveValue("theme");

  const field = (await input(page).boundingBox())!;
  await page.mouse.move(field.x + 40, field.y + field.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, field.y + field.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(input(page)).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(palette(page)).toHaveCount(0);
});

test("moves nothing under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // A GitHub token on this machine would complete a step of the checklist by itself.
  await page.route("**/api/local/bootstrap", (route) => route.fulfill({ json: { available: false } }));
  await openApp(page);
  const steps = page.getByTestId("onboarding-progress");
  await expect(steps).toHaveAttribute("aria-valuenow", "0");
  // Looks at every frame: one look can miss a short animation. The app shortens some transitions
  // to 0.01ms instead of removing them, so that their end events still fire; those do not move.
  await page.evaluate(() => {
    const moved = new Set<string>();
    Object.assign(window, { __moved: moved });
    const look = () => {
      for (const { effect } of document.getAnimations()) {
        if (!(effect instanceof KeyframeEffect) || Number(effect.getComputedTiming().duration) <= 1) continue;
        moved.add(`${effect.target?.outerHTML.slice(0, 160)}${effect.pseudoElement ?? ""}`);
      }
      requestAnimationFrame(look);
    };
    look();
  });
  await page.keyboard.press("Control+k");
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // The first opening also completes a step of the checklist behind the palette.
  await expect(steps).toHaveAttribute("aria-valuenow", "1");
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await page.evaluate(() => [...(window as unknown as { __moved: Set<string> }).__moved])).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);
  // No fading copy either.
  await expect(page.locator(".dialog-surface")).toHaveCount(0);
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("has finger-sized rows and buttons, and no keycaps", async ({ page }) => {
    await openApp(page, { used: ["view:library"] });
    await page.getByTestId("open-command-palette-mobile").tap();
    await expect(input(page)).toBeFocused();
    await expect(palette(page).locator("kbd:visible")).toHaveCount(0);
    for (const target of [
      options(page).first(),
      palette(page).getByRole("button", { name: "關閉命令面板" }),
      palette(page).getByRole("button", { name: "清除常用動作" }),
    ]) {
      // `offsetHeight` ignores the opening scale.
      expect(await target.evaluate((el: HTMLElement) => el.offsetHeight)).toBeGreaterThanOrEqual(44);
    }
    await expectFits(page);
    await expect(options(page).first()).toHaveAttribute("data-key", /^repo:/);
    await tools(page).first().tap();
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByTestId("nav-library-mobile")).toHaveAttribute("aria-current", "page");
  });
});
