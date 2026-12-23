import { expect, test, type Page } from "@playwright/test";

/**
 * Layout stability gate: switching pages or tabs must never move the layout.
 *
 * The desktop shell reported two user-visible defects: avatars failing to load
 * (fixed by the Tauri CSP allowlist) and the page "jittering" while switching
 * views. This spec is the automated guard for the second defect.
 *
 * Rules of this suite:
 * - Never touch the real network. Every non-local request is aborted and the
 *   suite asserts that zero external requests were attempted. Public avatar
 *   images are aborted as well, but do not count as a violation.
 * - Measure real pixel geometry via `getBoundingClientRect()`; never assert on
 *   class names.
 *
 * Measured baseline on `main` @ 11479916 (1440x900 viewport, zh-TW):
 * - page `h1` x position: 344px on Explore / People / Library / Settings
 *   (max spread 0px).
 * - main scroll container `clientWidth`: 1216px on every page (0px drift).
 * - Explore tabs: x/width identical before and after every tab switch (0px).
 * - People / Library tabs: x/width and `h1` y identical before and after
 *   every tab switch (0px).
 *
 * Because every measured delta is already 0px on `main`, the assertions below
 * are strict (`<= 1px`). When the V1/V3/V4/V5 alignment work lands, these
 * thresholds stay at 1px so any regression fails the gate immediately.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];

/** Offline guard: abort every non-local request; all but avatar images are recorded. */
test.beforeEach(async ({ page }) => {
  blockedExternal = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    if (LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    if (route.request().method() === "GET" && AVATAR_URL.test(url)) return route.abort();
    blockedExternal.push(url);
    return route.abort();
  });
});

test.afterEach(() => {
  expect(blockedExternal, "external requests must stay at zero").toEqual([]);
});

interface TabBox {
  text: string;
  x: number;
  width: number;
}

interface PageBox {
  /** Horizontal offset of the page heading. */
  h1X: number;
  /** Vertical offset of the page heading. */
  h1Y: number;
  /** Width of the main scroll container (a scrollbar would shrink it). */
  mainClientWidth: number;
  /** Horizontal scroll width of the main scroll container. */
  mainScrollWidth: number;
  /** Bottom edge of the sticky page header. */
  headerBottom: number | null;
  /** All tab buttons of the visible tab list. */
  tabs: TabBox[];
}

async function readLayout(page: Page): Promise<PageBox> {
  return page.evaluate(() => {
    const main = document.querySelector("main[data-app-chrome]") as HTMLElement | null;
    const h1 = document.querySelector("main[data-app-chrome] h1") as HTMLElement | null;
    const header = document.querySelector("main[data-app-chrome] header") as HTMLElement | null;
    const h1Rect = h1?.getBoundingClientRect() ?? null;
    const headerRect = header?.getBoundingClientRect() ?? null;
    const tabs = Array.from(
      document.querySelectorAll('main[data-app-chrome] [role="tablist"] [role="tab"]'),
    ) as HTMLElement[];
    return {
      h1X: h1Rect ? h1Rect.x : Number.NaN,
      h1Y: h1Rect ? h1Rect.y : Number.NaN,
      mainClientWidth: main ? main.clientWidth : Number.NaN,
      mainScrollWidth: main ? main.scrollWidth : Number.NaN,
      headerBottom: headerRect ? headerRect.bottom : null,
      tabs: tabs.map((tab) => {
        const rect = tab.getBoundingClientRect();
        return {
          text: (tab.textContent ?? "").trim(),
          x: rect.x,
          width: rect.width,
        };
      }),
    };
  });
}

/** Resolves once two readings in a row return the same non-null value. */
async function waitUntilSettled(read: () => Promise<string | null>) {
  let last: string | null = null;
  await expect
    .poll(async () => {
      const now = await read();
      const settled = now !== null && now === last;
      last = now;
      return settled;
    })
    .toBe(true);
}

/** Text and box of the page heading; null while the page is hidden or not there. */
function readHeading(page: Page) {
  return page.evaluate(() => {
    const h1 = document.querySelector("main[data-app-chrome] h1");
    const box = h1?.getBoundingClientRect();
    return h1 && box && box.width > 0
      ? { text: h1.textContent ?? "", box: [box.x, box.y, box.width].join() }
      : null;
  });
}

/**
 * Clicks a sidebar entry and waits for the page heading to settle.
 *
 * The pages are lazy chunks: until one arrives the previous page stays in the document, hidden,
 * and everything on it measures x = 0. So this waits for another heading that is laid out.
 */
async function openPage(page: Page, id: "explore" | "people" | "library" | "settings") {
  const entry = page.getByTestId(`nav-${id}`);
  const stays = (await entry.getAttribute("aria-current")) !== null;
  const before = (await readHeading(page))?.text;
  await entry.click();
  await expect(entry).toHaveAttribute("aria-current", /page|true/);
  await waitUntilSettled(async () => {
    const heading = await readHeading(page);
    return heading && (stays || heading.text !== before) ? heading.box : null;
  });
  await page.waitForTimeout(300);
}

/** The Library tabs are there and hold still. */
async function waitForLibraryTabs(page: Page) {
  const tab = page.locator("#library-tab-saved");
  await expect(tab).toBeVisible();
  await waitUntilSettled(async () => {
    const box = await tab.boundingBox();
    return box && JSON.stringify(box);
  });
}

/** Clicks one tab inside the currently visible tab list. */
async function openTab(page: Page, name: RegExp) {
  await page.getByRole("tab", { name }).first().click();
  await page.waitForTimeout(300);
}

const PAGES = ["explore", "people", "library", "settings"] as const;

/** Strict alignment budget: one pixel of tolerance for sub-pixel rounding. */
const PAGE_ALIGNMENT_TOLERANCE = 1;
/** Strict tab budget: a bold-weight swap must not move a tab by more than 1px. */
const TAB_TOLERANCE = 1;

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

test.describe("layout stability", () => {
  test("switching pages keeps the heading and the scroll container aligned", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await page.waitForTimeout(500);

    const samples: PageBox[] = [];
    for (const id of PAGES) {
      await openPage(page, id);
      const box = await readLayout(page);
      expect(Number.isFinite(box.h1X), `${id} must render an h1`).toBe(true);
      samples.push(box);
    }
    // Return to Explore: the round trip must land on the very same geometry.
    await openPage(page, "explore");
    samples.push(await readLayout(page));

    // The heading column must not shift between pages (no scrollbar jump,
    // no per-page outer-frame width difference).
    const h1Spread = spread(samples.map((s) => s.h1X));
    expect(
      h1Spread,
      `h1 x drifted across pages: ${JSON.stringify(samples.map((s) => s.h1X))}`,
    ).toBeLessThanOrEqual(PAGE_ALIGNMENT_TOLERANCE);

    // Same for the height: no page may push its heading down with a banner or extra padding.
    const h1YSpread = spread(samples.map((s) => s.h1Y));
    expect(
      h1YSpread,
      `h1 y drifted across pages: ${JSON.stringify(samples.map((s) => s.h1Y))}`,
    ).toBeLessThanOrEqual(PAGE_ALIGNMENT_TOLERANCE);

    // The main scroll container keeps the same width, so no scrollbar
    // appears or disappears while switching pages.
    const widthSpread = spread(samples.map((s) => s.mainClientWidth));
    expect(
      widthSpread,
      `main scroll container width drifted across pages: ${JSON.stringify(
        samples.map((s) => s.mainClientWidth),
      )}`,
    ).toBeLessThanOrEqual(PAGE_ALIGNMENT_TOLERANCE);

    // No page may introduce horizontal overflow inside the scroll container.
    for (const sample of samples) {
      expect(sample.mainScrollWidth).toBeLessThanOrEqual(sample.mainClientWidth);
    }
  });

  test("Explore tab switches do not move the tab strip or the sticky header", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await page.waitForTimeout(500);

    const tabs = ["共識訊號", "獨家寶藏", "為你推薦", "趨勢前沿"] as const;
    const baseline = await readLayout(page);
    expect(baseline.tabs).toHaveLength(tabs.length);

    for (const label of tabs) {
      await openTab(page, new RegExp(`^${label}`));
      const after = await readLayout(page);
      expect(after.tabs, `tab strip must keep ${tabs.length} tabs`).toHaveLength(tabs.length);

      for (let i = 0; i < tabs.length; i += 1) {
        const before = baseline.tabs[i];
        const now = after.tabs[i];
        expect(
          Math.abs(now.x - before.x),
          `Explore tab "${tabs[i]}" moved horizontally by ${now.x - before.x}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
        expect(
          Math.abs(now.width - before.width),
          `Explore tab "${tabs[i]}" changed width by ${now.width - before.width}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
      }

      // The sticky header keeps its height, so nothing below it shifts.
      expect(baseline.headerBottom).not.toBeNull();
      expect(after.headerBottom).not.toBeNull();
      expect(
        Math.abs((after.headerBottom as number) - (baseline.headerBottom as number)),
        "Explore sticky header height changed while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);

      // The heading stays pinned to the same spot.
      expect(
        Math.abs(after.h1X - baseline.h1X),
        "Explore heading moved horizontally while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
      expect(
        Math.abs(after.h1Y - baseline.h1Y),
        "Explore heading moved vertically while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
    }
  });

  test("People tab switches do not move the tab strip or the heading", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await openPage(page, "people");

    const tabs = ["追蹤中", "發掘人物", "品味畫像"] as const;
    const baseline = await readLayout(page);
    expect(baseline.tabs).toHaveLength(tabs.length);

    for (const label of tabs) {
      await openTab(page, new RegExp(`^${label}`));
      const after = await readLayout(page);
      expect(after.tabs).toHaveLength(tabs.length);

      for (let i = 0; i < tabs.length; i += 1) {
        const before = baseline.tabs[i];
        const now = after.tabs[i];
        expect(
          Math.abs(now.x - before.x),
          `People tab "${tabs[i]}" moved horizontally by ${now.x - before.x}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
        expect(
          Math.abs(now.width - before.width),
          `People tab "${tabs[i]}" changed width by ${now.width - before.width}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
      }

      expect(
        Math.abs(after.h1X - baseline.h1X),
        "People heading moved horizontally while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
      expect(
        Math.abs(after.h1Y - baseline.h1Y),
        "People heading moved vertically while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
      expect(
        Math.abs((after.headerBottom as number) - (baseline.headerBottom as number)),
        "People sticky header height changed while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
    }
  });

  test("Library tab switches do not move the tab strip or the heading", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();
    await openPage(page, "library");
    await waitForLibraryTabs(page);

    const tabs = ["全部星標", "版本雷達", "相似工具", "已略過"] as const;
    const baseline = await readLayout(page);
    expect(baseline.tabs).toHaveLength(tabs.length);

    for (const label of tabs) {
      await openTab(page, new RegExp(`^${label}`));
      const after = await readLayout(page);
      expect(after.tabs).toHaveLength(tabs.length);

      for (let i = 0; i < tabs.length; i += 1) {
        const before = baseline.tabs[i];
        const now = after.tabs[i];
        expect(
          Math.abs(now.x - before.x),
          `Library tab "${tabs[i]}" moved horizontally by ${now.x - before.x}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
        expect(
          Math.abs(now.width - before.width),
          `Library tab "${tabs[i]}" changed width by ${now.width - before.width}px`,
        ).toBeLessThanOrEqual(TAB_TOLERANCE);
      }

      expect(
        Math.abs(after.h1X - baseline.h1X),
        "Library heading moved horizontally while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
      expect(
        Math.abs(after.h1Y - baseline.h1Y),
        "Library heading moved vertically while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
      expect(
        Math.abs((after.headerBottom as number) - (baseline.headerBottom as number)),
        "Library sticky header height changed while switching tabs",
      ).toBeLessThanOrEqual(TAB_TOLERANCE);
    }
  });
});

test.describe("390px phone layout", () => {
  for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
    test.describe(locale, () => {
      test.use({ locale, viewport: { width: 390, height: 844 } });

      test("the header fits, the drawer actions stay tappable and names are readable", async ({
        page,
      }) => {
        await page.goto("/");
        await expect(page.getByTestId("repo-row").first()).toBeVisible();

        const header = page.locator("header", { has: page.getByTestId("nav-explore-mobile") });
        const boxes = (selector: string, root = header) =>
          root.locator(selector).evaluateAll((els) =>
            els.map((el) => {
              const { left, right, width, height } = el.getBoundingClientRect();
              return { left, right, width, height };
            }),
          );
        const actions = await boxes("button, select");
        expect(actions).toHaveLength(8);
        for (const box of actions) {
          expect(box.left).toBeGreaterThanOrEqual(0);
          expect(box.right).toBeLessThanOrEqual(390);
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(32);
        }

        await page.locator("[data-row-open]").first().click();
        const bar = page.getByTestId("drawer-footer-bar");
        await expect(bar).toBeVisible();
        await page.waitForTimeout(500);
        for (const box of await boxes("button", bar)) {
          expect(box.right).toBeLessThanOrEqual(390);
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(28);
        }
        await page.keyboard.press("Escape");

        await page.getByTestId("nav-library-mobile").click();
        await waitForLibraryTabs(page);
        const titles = await boxes(".library-row-title", page.locator("main"));
        expect(titles.length).toBeGreaterThan(0);
        for (const { width } of titles) expect(width).toBeGreaterThanOrEqual(220);
      });
    });
  }
});

test.describe("drawer footer", () => {
  for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
    test.describe(locale, () => {
      test.use({ locale });

      test("the actions fit at every width, also with full-width kana", async ({ page }) => {
        await page.goto("/");
        await page.locator("[data-row-open]").first().click();
        const bar = page.getByTestId("drawer-footer-bar");
        await expect(bar).toBeVisible();
        for (const width of [360, 390, 768, 1024, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          // Kana take a full em in Linux fonts but less in Windows and macOS UI fonts.
          for (const letterSpacing of ["normal", "0.12em"]) {
            await bar.evaluate((el, value) => {
              for (const button of el.querySelectorAll("button")) button.style.letterSpacing = value;
            }, letterSpacing);
            await page.waitForTimeout(400);
            const { limit, buttons } = await bar.evaluate((el) => ({
              limit: el.getBoundingClientRect().right,
              buttons: [...el.querySelectorAll("button")].map((button) => {
                const { left, right, width: w, height } = button.getBoundingClientRect();
                const clipped =
                  button.scrollWidth > button.clientWidth || button.scrollHeight > button.clientHeight;
                return { left, right, size: Math.min(w, height), clipped };
              }),
            }));
            expect(limit).toBeLessThanOrEqual(width);
            expect(buttons.length).toBeGreaterThanOrEqual(5);
            for (const [index, box] of buttons.entries()) {
              const where = `button ${index} at ${width}px, letter spacing ${letterSpacing}`;
              expect(box.left, where).toBeGreaterThanOrEqual(index ? buttons[index - 1].right - 1 : 0);
              expect(box.right, where).toBeLessThanOrEqual(limit);
              expect(box.size, where).toBeGreaterThanOrEqual(28);
              expect(box.clipped, where).toBe(false);
            }
          }
        }
      });
    });
  }
});
