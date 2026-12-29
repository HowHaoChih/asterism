import { expect, test, type Page } from "@playwright/test";

/**
 * The People view's layout and motion, measured on the rendered page: the tabs and tools of the
 * header, the scan line of Discover, the index and groups of the taste profile, the touch
 * targets on a phone, the focus rings and the reduced-motion rules. Fully offline, demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    const { hostname, pathname } = new URL(url);
    if (LOCAL_HOSTS.includes(hostname)) {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      if (!pathname.startsWith("/api/local/")) return route.continue();
    } else if (route.request().method() === "GET" && AVATAR_URL.test(url)) {
      return route.abort();
    }
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
  expect(pageErrors, "the page must not throw").toEqual([]);
});

const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

const TASTE_INDEX: Record<(typeof LOCALES)[number], string[]> = {
  "zh-TW": ["星群", "軌跡", "策展人", "規則", "進階"],
  "zh-CN": ["星群", "轨迹", "策展人", "规则", "进阶"],
  en: ["Map", "Over time", "Curators", "Rules", "Deeper"],
  ja: ["星図", "推移", "キュレーター", "ルール", "詳細"],
  ko: ["별자리", "변화", "큐레이터", "규칙", "심화"],
};

const TABS = ["following", "discover", "taste"] as const;

async function openPeople(page: Page, theme: "light" | "dark" = "light"): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-people-mobile" : "nav-people").click();
  await expect(page.locator(".people-panel")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const openTab = async (page: Page, tab: (typeof TABS)[number]) => {
  await page.locator(`#people-tab-${tab}`).click();
  await expect(page.locator(`#people-panel-${tab}`)).toBeVisible();
};

/** The window, <main> and the panel itself never reach past the window's edge. */
async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const excess = await page.evaluate(() => {
    const panel = document.querySelector(".people-panel")!;
    return [document.documentElement, document.querySelector("main")!, panel].map(
      (el) => el.scrollWidth - el.clientWidth,
    );
  });
  expect(excess, where).toEqual([0, 0, 0]);
}

const boxesOf = (page: Page, selectors: string[]) =>
  page.evaluate(
    (list) =>
      list.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return { selector, left: NaN, right: NaN, top: NaN, bottom: NaN, width: NaN, height: NaN };
        const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
        return { selector, left, right, top, bottom, width, height };
      }),
    selectors,
  );

const boxOf = async (page: Page, selector: string) => (await boxesOf(page, [selector]))[0]!;

async function scrollMain(page: Page, top: number): Promise<void> {
  await page.locator("main").evaluate((main, y) => main.scrollTo({ top: y }), top);
}

for (const device of [
  { name: "1440px", width: 1440, height: 900, touch: false },
  { name: "390px", width: 390, height: 844, touch: true },
] as const) {
  test.describe(device.name, () => {
    test.use({ viewport: { width: device.width, height: device.height }, hasTouch: device.touch, isMobile: device.touch });

    for (const theme of ["light", "dark"] as const) {
      test(`tabs, tools and cards fit and the taste index leads (${theme})`, async ({ page }) => {
        test.slow();
        await openPeople(page, theme);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

        // Header: every tab on one line and inside the window, tools in one row clear of the title.
        const tabs = await page.locator(".page-tabs-row [role=tab]").evaluateAll((items) =>
          items.map((el) => {
            const { left, right, top, width } = el.getBoundingClientRect();
            return { left, right, top, width };
          }),
        );
        expect(tabs).toHaveLength(3);
        for (const tab of tabs) {
          expect(tab.top).toBeCloseTo(tabs[0]!.top, 0);
          expect(tab.width).toBeGreaterThan(30);
          expect(tab.left).toBeGreaterThanOrEqual(0);
          expect(tab.right).toBeLessThanOrEqual(device.width);
        }
        const tools = await page.locator(".people-tools button").evaluateAll((items) =>
          items.map((el) => {
            const { left, right, top, width } = el.getBoundingClientRect();
            return { left, right, top, width };
          }),
        );
        expect(tools.length).toBeGreaterThanOrEqual(3);
        for (const tool of tools) {
          expect(tool.top).toBeCloseTo(tools[0]!.top, 0);
          expect(tool.right).toBeLessThanOrEqual(device.width);
          expect(tool.left).toBeGreaterThanOrEqual(0);
        }
        const [title, firstTool] = await boxesOf(page, [".page-header-row h1", ".people-tools button"]);
        expect(title!.right).toBeLessThanOrEqual(firstTool!.left + 0.5);

        // Following: the roster, its scan action and its order share one toolbar.
        const [sync, sort] = await boxesOf(page, ["[data-testid=people-sync-following]", "[data-testid=people-sort]"]);
        expect(sync!.right).toBeLessThanOrEqual(sort!.left + 0.5);
        expect(Math.abs(sync!.top + sync!.height / 2 - (sort!.top + sort!.height / 2))).toBeLessThanOrEqual(4);
        await expect(page.locator("table.rt-table")).toBeVisible();
        await expectNoSidewaysScroll(page, "following");

        // Discover: the scan line, the notice and the candidates do not overlap or overflow.
        await openTab(page, "discover");
        const status = await boxOf(page, "[data-testid=people-discover-status]");
        expect(status.height).toBeGreaterThanOrEqual(44);
        const cards = await page.locator("#people-panel-discover article").evaluateAll((items) =>
          items.map((el) => {
            const { left, right, width } = el.getBoundingClientRect();
            return { left, right, width };
          }),
        );
        expect(cards.length).toBeGreaterThanOrEqual(3);
        for (const card of cards) {
          expect(card.left).toBeGreaterThanOrEqual(0);
          expect(card.right).toBeLessThanOrEqual(device.width + 0.5);
        }
        if (device.width === 1440) {
          // The first candidate is featured across both columns.
          expect(cards[0]!.width).toBeGreaterThan(cards[1]!.width * 1.5);
          expect(cards[1]!.width).toBeCloseTo(cards[2]!.width, 0);
        } else {
          for (const card of cards) expect(card.width).toBeCloseTo(cards[0]!.width, 0);
        }
        await expectNoSidewaysScroll(page, "discover");

        // Taste profile: the same header, the index pinned, the groups separated by a hairline.
        await openTab(page, "taste");
        await page.evaluate(() => document.fonts.ready);
        const indexLabels = await page
          .getByTestId("people-taste-index")
          .getByRole("button")
          .allTextContents();
        expect(indexLabels).toEqual(TASTE_INDEX["zh-TW"]);
        const headings = await page
          .locator("#people-panel-taste h2")
          .evaluateAll((items) => items.map((el) => el.className));
        expect(headings.length).toBeGreaterThanOrEqual(4);
        for (const className of headings) expect(className).toContain("heading-section");
        const groups = await page.locator("#people-panel-taste [data-taste-group]").evaluateAll((items) =>
          items.map((el) => {
            const style = getComputedStyle(el);
            return {
              id: el.getAttribute("data-taste-group"),
              marginTop: style.marginTop,
              paddingTop: style.paddingTop,
              borderTop: style.borderTopStyle,
              borderWidth: style.borderTopWidth,
            };
          }),
        );
        expect(groups.map((group) => group.id)).toEqual(["map", "trajectory", "curators", "rules", "deeper"]);
        expect(groups[0]).toMatchObject({ marginTop: "0px", paddingTop: "0px" });
        if (device.touch) {
          // A phone shows one group; the index switches between them.
          await expect(page.locator("#people-panel-taste [data-taste-group]:visible")).toHaveCount(1);
          await page.getByTestId("people-taste-index-curators").click();
          await expect(page.getByTestId("people-taste-index-curators")).toHaveAttribute("aria-current", "true");
          await expect(page.locator('[data-taste-group="curators"]')).toBeVisible();
          await expect(page.locator('[data-taste-group="map"]')).toBeHidden();
          await expectNoSidewaysScroll(page, "taste / curators");
          await page.getByTestId("people-taste-index-deeper").click();
        } else {
          for (const group of groups.slice(1)) {
            expect(group).toMatchObject({
              marginTop: "32px",
              paddingTop: "32px",
              borderTop: "solid",
              borderWidth: "1px",
            });
          }

          await scrollMain(page, 900);
          await expect
            .poll(() => page.locator("main").evaluate((main) => Math.round(main.scrollTop)))
            .toBeGreaterThan(400);
          const [header, index] = await boxesOf(page, [".people-chrome", "[data-testid=people-taste-index]"]);
          expect(index!.top).toBeGreaterThanOrEqual(0);
          expect(Math.abs(index!.top - header!.bottom)).toBeLessThanOrEqual(1);
          // Scrolling through the groups moves the mark down the index.
          await expect(page.getByTestId("people-taste-index-map")).not.toHaveAttribute("aria-current", "true");
          await expect(page.locator(".people-index-link[aria-current]")).toHaveCount(1);

          await page.getByTestId("people-taste-index-curators").click();
          await expect(page.getByTestId("people-taste-index-curators")).toHaveAttribute("aria-current", "true");
          const curators = page.locator('[data-taste-group="curators"]');
          await expect(curators).toBeFocused();
          await expect
            .poll(async () => {
              const [idx, group] = await boxesOf(page, [
                "[data-testid=people-taste-index]",
                '[data-taste-group="curators"]',
              ]);
              return Math.round(group!.top - idx!.bottom);
            })
            .toBe(16);
          expect(await page.locator("main").evaluate((main) => main.scrollTop)).toBeGreaterThan(400);
          await expectNoSidewaysScroll(page, "taste / curators");
        }

        // The deeper signals open below their line, on a phone on arrival, and the panel still fits.
        const toggle = page.getByTestId("observatory-signals-toggle");
        await toggle.scrollIntoViewIfNeeded();
        expect((await boxOf(page, "[data-testid=observatory-signals-toggle]")).height).toBeGreaterThanOrEqual(
          device.touch ? 44 : 36,
        );
        const phone = await page.evaluate(() => matchMedia("(hover: none) and (max-width: 639.98px)").matches);
        if (!phone) await toggle.click();
        await expect(page.getByTestId("observatory-signals-lab")).toBeVisible();
        await expect(page.getByTestId("topic-galaxy-chart")).toBeVisible();
        await expectNoSidewaysScroll(page, "taste / deeper");
      });
    }
  });
}

test.describe("390px touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a finger finds 44px targets on every tab", async ({ page }) => {
    test.slow();
    await openPeople(page);
    for (const tab of TABS) {
      await openTab(page, tab);
      if (tab === "taste") {
        // Let the chart settle so the floating panel is where it ends up.
        await page.waitForTimeout(400);
      }
      const { checked, small } = await page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(".people-view")!;
        const result = { checked: 0, small: [] as string[] };
        for (const el of root.querySelectorAll<HTMLElement>("button, input, select, a, summary")) {
          const labelled =
            (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) ||
            el.tagName === "SUMMARY";
          const target = labelled && el.closest("label") ? (el.closest("label") as HTMLElement) : el;
          const box = target.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
          // Only a control whose 44px band is clear of the top bar and the tab bar counts.
          if (y < 58 || y > innerHeight - 78) continue;
          const hit = (dy: number) => {
            const at = document.elementFromPoint(x, y + dy);
            return at !== null && (target === at || target.contains(at));
          };
          if (!hit(0)) continue;
          result.checked += 1;
          // 21px up and down from the middle: exactly a 44px target around the centre.
          if (!hit(-21) || !hit(21)) {
            result.small.push(
              `${Math.round(box.width)}x${Math.round(box.height)} ${
                el.dataset.testid ?? el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 90)
              }`,
            );
          }
        }
        return result;
      });
      expect(small, `small targets on ${tab}`).toEqual([]);
      expect(checked, `controls checked on ${tab}`).toBeGreaterThan(4);
    }
  });

  test("the title line scrolls away and comes back for the keyboard or an open menu", async ({ page }) => {
    await openPeople(page);
    await scrollMain(page, 700);
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).not.toBeInViewport();
    await expect(page.locator("#people-tab-following")).toBeInViewport();

    // The tools are under the tucked header; a pointer opens the add popover and brings them back.
    const add = page.getByTestId("people-add");
    await add.evaluate((el) => (el as HTMLElement).click());
    await expect(page.getByTestId("people-add-popover")).toBeVisible();
    await expect(title).toBeInViewport();
    await expect(add).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("people-add-popover")).toBeHidden();
    // The focus goes back to the trigger in the title line, so the line stays until it leaves.
    await expect(add).toBeFocused();
    await expect(title).toBeInViewport();
    await page.locator("#people-tab-following").focus();
    await scrollMain(page, 700);
    await expect(title).not.toBeInViewport();

    // From the keyboard the focused tool is shown again, with its ring.
    await scrollMain(page, 700);
    await add.evaluate((el) => (el as HTMLElement).focus());
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(add).toBeFocused();
    await expect(title).toBeInViewport();
    await expect(add).toHaveCSS("outline-style", "solid");
  });
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test.describe(`${width}px keyboard`, () => {
    test.use({ viewport: { width, height }, hasTouch: width === 390, isMobile: width === 390 });

    test("the header tools and the taste index show where the keyboard is", async ({ page }) => {
      await openPeople(page);
      await page.locator("#people-tab-following").focus();
      const seen: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        await page.keyboard.press("Shift+Tab");
        const focused = await page.evaluate(() => ({
          id: (document.activeElement as HTMLElement | null)?.dataset.testid ?? "",
          outline: getComputedStyle(document.activeElement as HTMLElement).outlineStyle,
          outlineWidth: getComputedStyle(document.activeElement as HTMLElement).outlineWidth,
        }));
        seen.push(focused.id);
        expect(focused, focused.id).toMatchObject({ outline: "solid", outlineWidth: "2px" });
      }
      expect(seen).toEqual(["people-add", "open-article-scout", "people-export"]);

      await openTab(page, "taste");
      await page.locator("#people-tab-taste").focus();
      await page.keyboard.press("Shift+Tab");
      const passport = page.getByTestId("open-taste-passport");
      await expect(passport).toBeFocused();
      await expect(passport).toHaveCSS("outline-style", "solid");
      // The tabs follow the tools in the header, and the panel follows the tabs.
      await page.keyboard.press("Tab");
      await expect(page.locator("#people-tab-taste")).toBeFocused();
      await page.keyboard.press("Tab");
      const index = page.getByTestId("people-taste-index-map");
      await expect(index).toBeFocused();
      await expect(index).toHaveCSS("outline-style", "solid");
      await expect(index).toHaveCSS("outline-width", "2px");
    });
  });
}

test("the panel fades in, but not for readers who asked for less motion", async ({ page }) => {
  for (const [reducedMotion, animation, transition] of [
    ["no-preference", "people-reveal", "background-color, color"],
    ["reduce", "none", "none"],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    await openPeople(page);
    await expect(page.locator(".people-panel")).toHaveCSS("animation-name", animation);
    await openTab(page, "taste");
    await expect(page.getByTestId("people-taste-index-map")).toHaveCSS("transition-property", transition);
    await expect(page.locator(".people-index")).toHaveCSS("position", "sticky");
  }
});

for (const locale of LOCALES) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, reducedMotion: "reduce" });

    test("the tabs, tools and taste index fit and the index reaches every group", async ({ page }) => {
      await openPeople(page);
      await expect(page.locator(".page-header-row h1")).toBeVisible();
      const tabs = await page.locator(".page-tabs-row [role=tab]").evaluateAll((items) =>
        items.map((el) => {
          const { left, right, top } = el.getBoundingClientRect();
          return { left, right, top, text: (el as HTMLElement).innerText.trim() };
        }),
      );
      expect(tabs).toHaveLength(3);
      for (const tab of tabs) {
        expect(tab.text, `${locale}: a tab keeps its name`).not.toBe("");
        expect(tab.left, `${locale}: ${tab.text}`).toBeGreaterThanOrEqual(0);
        expect(tab.right, `${locale}: ${tab.text}`).toBeLessThanOrEqual(390.5);
        expect(tab.top, `${locale}: tabs share a line`).toBeCloseTo(tabs[0]!.top, 0);
      }
      const [title, firstTool] = await boxesOf(page, [".page-header-row h1", ".people-tools button"]);
      expect(title!.right, `${locale}: the title stays clear of the tools`).toBeLessThanOrEqual(
        firstTool!.left + 0.5,
      );
      await expectNoSidewaysScroll(page, `${locale} following`);

      await openTab(page, "discover");
      await expectNoSidewaysScroll(page, `${locale} discover`);

      await openTab(page, "taste");
      await expect(page.getByTestId("people-taste-index")).toBeVisible();
      const labels = await page
        .getByTestId("people-taste-index")
        .getByRole("button")
        .allTextContents();
      expect(labels, `${locale}: index names`).toEqual(TASTE_INDEX[locale]);
      // The last group sits at the end of the scrolling list; a click brings it into view and
      // scrolls the page to it, while the page itself never widens.
      await page.getByTestId("people-taste-index-deeper").click();
      await expect(page.getByTestId("people-taste-index-deeper")).toHaveAttribute("aria-current", "true");
      await expect(page.locator('[data-taste-group="deeper"]')).toBeFocused();
      await expectNoSidewaysScroll(page, `${locale} taste`);

      // Every control in the People view carries a name a screen reader can read.
      const unnamed = await page.evaluate(() => {
        const root = document.querySelector(".people-view")!;
        return [...root.querySelectorAll<HTMLElement>("button, a, select, input")]
          .filter((el) => {
            const box = el.getBoundingClientRect();
            if (box.width === 0 && box.height === 0) return false;
            const name =
              el.getAttribute("aria-label") ??
              el.getAttribute("title") ??
              (el as HTMLInputElement).labels?.[0]?.textContent ??
              el.textContent;
            return !name || name.trim() === "";
          })
          .map((el) => el.outerHTML.slice(0, 110));
      });
      expect(unnamed, `${locale}: controls without a name`).toEqual([]);
    });
  });
}
