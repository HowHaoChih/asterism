import { expect, test, type Page } from "@playwright/test";

/**
 * The app shell: rail, tab bar, skip link and loading state. Measured on the rendered
 * page, fully offline, on the demo snapshot.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const VIEWS = ["explore", "library", "people", "settings"] as const;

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

/** Boxes at a fractional offset come back as 43.99994 instead of 44. */
const TARGET = 43.99;

const boxOf = async (page: Page, testId: string) => (await page.getByTestId(testId).boundingBox())!;

const pageOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Where the bar of the current view is drawn, from the computed style of its pseudo-element. */
const readMarker = (page: Page, nav: string) =>
  page.locator(nav).evaluate((el) => {
    const style = getComputedStyle(el, "::after");
    const box = el.getBoundingClientRect();
    return {
      x: box.left + el.clientLeft + parseFloat(style.left),
      y: box.top + el.clientTop + parseFloat(style.top),
      width: parseFloat(style.width),
      height: parseFloat(style.height),
      color: style.backgroundColor,
    };
  });

/** WCAG contrast of the text of `selector` on the frame. */
const contrastOnFrame = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, (value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const frame = luminance(getComputedStyle(document.querySelector(".app-frame")!).backgroundColor);
    const ink = luminance(getComputedStyle(el).color);
    return (Math.max(frame, ink) + 0.05) / (Math.min(frame, ink) + 0.05);
  });

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`1440px ${colorScheme}`, () => {
    test.use({ viewport: { width: 1440, height: 900 }, colorScheme, locale: "en" });

    test("the rail marks the current view and moves nothing", async ({ page }) => {
      await openApp(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      await expect(page.getByTestId("shell-tabbar")).toBeHidden();
      const measure = () => Promise.all(VIEWS.map((view) => boxOf(page, `nav-${view}`)));
      const before = await measure();

      for (const view of ["library", "people", "settings", "explore"] as const) {
        const item = page.getByTestId(`nav-${view}`);
        await item.click();
        await expect(item).toHaveAttribute("aria-current", "page");
        const box = (await item.boundingBox())!;
        await expect
          .poll(async () => {
            const marker = await readMarker(page, "aside .shell-nav");
            return [marker.x - box.x, marker.y - box.y, marker.width, marker.height].map(Math.round);
          })
          .toEqual([0, 8, 2, box.height - 16]);
        expect(await measure()).toEqual(before);
      }
      expect(await contrastOnFrame(page, "aside .rail-group-label")).toBeGreaterThanOrEqual(4.5);
      expect(await pageOverflow(page)).toBe(0);
    });
  });

  test.describe(`390px ${colorScheme}`, () => {
    test.use({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      colorScheme,
      locale: "en",
    });

    test("the tab bar holds the bottom edge and marks the current view", async ({ page }) => {
      await openApp(page);
      await expect(page.locator("aside")).toBeHidden();
      for (const view of ["library", "people", "settings", "explore"] as const) {
        const tab = page.getByTestId(`nav-${view}-mobile`);
        await tab.tap();
        await expect(tab).toHaveAttribute("aria-current", "page");
        const box = (await tab.boundingBox())!;
        await expect
          .poll(async () => {
            const marker = await readMarker(page, ".shell-tabbar");
            return Math.round(marker.x + marker.width / 2 - (box.x + box.width / 2));
          })
          .toBe(0);
        const bar = await boxOf(page, "shell-tabbar");
        const main = (await page.locator("main").boundingBox())!;
        expect(bar.y + bar.height).toBe(844);
        expect(main.y + main.height, view).toBeCloseTo(bar.y, 0);
        expect(await pageOverflow(page), view).toBe(0);
      }
      expect(await contrastOnFrame(page, '.shell-tab:not([aria-current="page"])')).toBeGreaterThanOrEqual(4.5);
    });

    test("batch actions and the toast stay clear of the tab bar", async ({ page }) => {
      await openApp(page);
      await page.keyboard.press("v");
      const batch = page.getByTestId("batch-action-bar");
      await expect(batch).toBeVisible();
      const bar = await boxOf(page, "shell-tabbar");
      const box = (await batch.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y - 12);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);

      await batch.getByRole("button").first().tap();
      const pill = page.locator(".toast-pill");
      await expect(pill).toBeVisible();
      await pill.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
      const toast = (await pill.boundingBox())!;
      expect(toast.y + toast.height).toBeLessThanOrEqual(bar.y - 12);
    });
  });
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`touch ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale });

    test("every control of the shell is a full target with a readable label", async ({ page }) => {
      await openApp(page);
      const header = page.locator("header", { has: page.getByTestId("shell-tabbar") });
      const measure = () =>
        header.locator("button, select").evaluateAll((els) =>
          els.map((el) => {
            const { left, right, width, height } = el.getBoundingClientRect();
            return { left, right, size: Math.min(width, height) };
          }),
        );
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const boxes = await measure();
        expect(boxes).toHaveLength(5);
        for (const box of boxes) {
          expect(box.size, `${width}px`).toBeGreaterThanOrEqual(TARGET);
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(width);
        }
        const cut = await page
          .locator(".shell-tab-label")
          .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length);
        expect(cut, `${width}px`).toBe(0);
        expect(await pageOverflow(page)).toBe(0);
      }

      // The rail takes over on a tablet, with targets of the same size.
      await page.setViewportSize({ width: 768, height: 1024 });
      const rail = page.locator("aside");
      await expect(rail).toBeVisible();
      const small = await rail.locator("button, select").evaluateAll(
        (els, target) =>
          els
            .map((el) => ({ name: el.textContent, box: el.getBoundingClientRect() }))
            .filter(({ box }) => Math.min(box.width, box.height) < target)
            .map(({ name }) => name),
        TARGET,
      );
      expect(small).toEqual([]);
    });
  });
}

test.describe("keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: "en" });

  test("the first Tab offers the way past the navigation", async ({ page }) => {
    await openApp(page);
    const link = page.getByTestId("skip-to-main");
    await expect(link).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(page.locator("main")).toBeFocused();
    await expect(link).not.toBeInViewport();
    expect(new URL(page.url()).hash).toBe("");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest("main") !== null)).toBe(true);
  });

  test("every stop of the rail shows its ring in full", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("skip-to-main").focus();
    const stops = await page.locator("aside").locator("button, select").count();
    for (let i = 0; i < stops; i += 1) {
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const style = getComputedStyle(el);
        const { left, right } = el.getBoundingClientRect();
        const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const rail = el.closest("aside")?.getBoundingClientRect();
        return {
          inRail: rail !== undefined,
          drawn: el.matches(":focus-visible") && style.outlineStyle === "solid" && reach >= 2,
          cut: !rail || left - reach < rail.left || right + reach > rail.right,
        };
      });
      expect(ring, `stop ${i}`).toEqual({ inRail: true, drawn: true, cut: false });
    }
  });
});

test.describe("reduced motion", () => {
  test.use({ viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } });

  test("the mark and the skip link do not glide", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("nav-settings").click();
    const running = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((animation) => {
          const target = (animation.effect as KeyframeEffect).target;
          return target?.matches(".shell-nav, .skip-link");
        })
        .map((animation) => animation.playState),
    );
    expect(running).toEqual([]);
    await expect(page.getByTestId("skip-to-main")).toHaveCSS("transition-property", "none");
  });
});

for (const [width, isMobile] of [
  [1440, false],
  [390, true],
] as const) {
  test.describe(`loading at ${width}px`, () => {
    // The system is light and nothing is stored: the first frame must not be the dark default.
    test.use({ viewport: { width, height: 844 }, isMobile, hasTouch: isMobile, colorScheme: "light" });

    test("the real shell takes over without moving anything", async ({ page }) => {
      await page.addInitScript(() => {
        const read = () => {
          const rects = (selector: string) =>
            [...document.querySelectorAll(selector)].map((el) => {
              const { x, y, width: w, height } = el.getBoundingClientRect();
              return [x, y, w, height].map(Math.round);
            });
          return {
            theme: document.documentElement.dataset.theme,
            canvas: rects(".workspace-canvas"),
            column: [document.querySelector(".workspace-scroll")!.clientWidth],
            rail: rects(".shell-rail"),
            search: rects(".shell-rail .search-well").map(([x, y, , height]) => [x, y, height]),
            bars: rects(".shell-tabbar, .shell-tab"),
          };
        };
        const store = window as unknown as { shell: Record<string, unknown> };
        store.shell = { read };
        new MutationObserver((_, observer) => {
          if (!document.querySelector(".app-frame[aria-busy]")) return;
          observer.disconnect();
          store.shell.loading = read();
        }).observe(document, { childList: true, subtree: true });
      });
      await openApp(page);
      const { loading, ready } = await page.evaluate(() => {
        const { shell } = window as unknown as { shell: { read: () => unknown; loading: unknown } };
        return { loading: shell.loading, ready: shell.read() };
      });
      expect(loading).toMatchObject({ theme: "light" });
      expect(ready).toEqual(loading);
    });
  });
}

test("the browser's own bar takes the colour of the chosen theme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openApp(page);
  const colors = () =>
    page.locator('meta[name="theme-color"]').evaluateAll((els) => els.map((el) => el.getAttribute("content")));
  const frame = () =>
    page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--frame-bg").trim());
  const light = await frame();
  expect(await colors()).toEqual([light, light]);
  await page.locator("aside").getByRole("button", { name: "深色外觀" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await frame();
  expect(dark).not.toBe(light);
  expect(await colors()).toEqual([dark, dark]);
});

/** What a screen reader announces: the bar, its five places in order, and the title each view opens with. */
const PHONE_TABS = {
  "zh-TW": {
    bar: "主導覽",
    names: ["探索", "我的清單", "搜尋", "人物", "設定"],
    titles: ["探索訊號", "我的清單", "人物與品味", "設定"],
  },
  "zh-CN": {
    bar: "主导航",
    names: ["探索", "我的清单", "搜索", "人物", "设置"],
    titles: ["探索信号", "我的清单", "人物与品味", "设置"],
  },
  en: {
    bar: "Primary navigation",
    names: ["Explore", "Library", "Search", "People", "Settings"],
    titles: ["Explore Signals", "Library", "People & Taste", "Settings"],
  },
  ja: {
    bar: "メインナビゲーション",
    names: ["探索", "マイリスト", "検索", "注目人物", "設定"],
    titles: ["シグナル探索", "マイリスト", "注目人物と嗜好", "設定"],
  },
  ko: {
    bar: "기본 탐색",
    names: ["탐색", "내 목록", "검색", "인물", "설정"],
    titles: ["시그널 탐색", "내 목록", "인물과 취향", "설정"],
  },
};

for (const [locale, { bar, names, titles }] of Object.entries(PHONE_TABS)) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale });

    test("the five places have names in this language and a tap opens each", async ({ page }) => {
      await openApp(page);
      const tabs = page.getByRole("navigation", { name: bar, exact: true }).getByRole("button");
      await expect(tabs).toHaveCount(5);
      for (const [index, name] of names.entries()) await expect(tabs.nth(index)).toHaveAccessibleName(name);
      // No label is cut off.
      const cut = await page
        .locator(".shell-tab-label")
        .evaluateAll((labels) => labels.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent));
      expect(cut).toEqual([]);

      const views = [names[1]!, names[3]!, names[4]!, names[0]!];
      const headings = [titles[1]!, titles[2]!, titles[3]!, titles[0]!];
      for (const [index, name] of views.entries()) {
        const tab = tabs.and(page.getByRole("button", { name, exact: true }));
        await tab.tap();
        await expect(tab).toHaveAttribute("aria-current", "page");
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(headings[index]!);
      }
      const search = tabs.nth(2);
      await search.tap();
      await expect(page.getByTestId("command-palette").getByRole("combobox")).toBeFocused();
      await page.goBack();
      await expect(page.getByTestId("command-palette")).toHaveCount(0);
      await expect(tabs.first()).toHaveAttribute("aria-current", "page");
    });
  });
}
