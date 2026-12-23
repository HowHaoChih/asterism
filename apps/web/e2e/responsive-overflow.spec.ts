import { expect, test, type Page } from "@playwright/test";

/**
 * no page-level horizontal overflow.
 *
 * At 375px the whole document must fit the viewport:
 * `document.documentElement.scrollWidth === clientWidth`.
 *
 * Wide content (the People directory table) has to scroll inside its own
 * container instead of widening the page.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Offline guard: any non-local request is aborted so this spec never touches the network. */
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:")) {
      return route.continue();
    }
    if (LOCAL_HOSTS.includes(new URL(url).hostname)) return route.continue();
    return route.abort();
  });
});

const MOBILE_WIDTH = 375;
const MOBILE_HEIGHT = 720;

async function readPageOverflow(page: Page): Promise<{
  scrollWidth: number;
  clientWidth: number;
}> {
  return page.evaluate(() => {
    const de = document.documentElement;
    return { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth };
  });
}

async function openMobileApp(page: Page): Promise<void> {
  await page.setViewportSize({ width: MOBILE_WIDTH, height: MOBILE_HEIGHT });
  await page.goto("/");
  await expect(page.getByTestId("nav-explore-mobile")).toBeVisible();
}

const TABS = ["explore", "people", "library", "settings"] as const;

test.describe("375px pages do not overflow horizontally", () => {
  test("People does not overflow the page at 375px", async ({ page }) => {
    await openMobileApp(page);
    await page.getByTestId("nav-people-mobile").click();
    await expect(page.getByRole("heading", { name: "人物與品味" })).toBeVisible();

    const { scrollWidth, clientWidth } = await readPageOverflow(page);
    expect(scrollWidth).toBe(clientWidth);
  });

  test("the People table scrolls inside its own container", async ({ page }) => {
    await openMobileApp(page);
    await page.getByTestId("nav-people-mobile").click();
    await expect(page.getByRole("heading", { name: "人物與品味" })).toBeVisible();

    // The table itself is wider than the viewport, so it must live inside a
    // horizontal scroll container that stays within the page.
    const overflow = await page.evaluate(() => {
      const table = document.querySelector("table");
      if (!table) throw new Error("the People roster table is missing");
      const scroller = table.parentElement;
      if (!scroller) throw new Error("the People roster table has no scroll container");
      const de = document.documentElement;
      const scrollerRect = scroller.getBoundingClientRect();
      return {
        tableWidth: table.getBoundingClientRect().width,
        scrollerClientWidth: scroller.clientWidth,
        scrollerScrollWidth: scroller.scrollWidth,
        scrollerRight: Math.round(scrollerRect.right),
        viewportWidth: de.clientWidth,
      };
    });

    // The table keeps its intrinsic width and the container scrolls it.
    expect(overflow.tableWidth).toBeGreaterThan(overflow.scrollerClientWidth);
    expect(overflow.scrollerScrollWidth).toBeGreaterThan(overflow.scrollerClientWidth);
    // The scroll container itself never sticks out of the viewport.
    expect(overflow.scrollerRight).toBeLessThanOrEqual(overflow.viewportWidth);
  });

  for (const tab of TABS) {
    test(`${tab} does not overflow the page at 375px`, async ({ page }) => {
      await openMobileApp(page);
      await page.getByTestId(`nav-${tab}-mobile`).click();
      await expect(page.getByTestId(`nav-${tab}-mobile`)).toHaveAttribute(
        "aria-current",
        /page|true/,
      );

      const { scrollWidth, clientWidth } = await readPageOverflow(page);
      expect(scrollWidth).toBe(clientWidth);
    });
  }
});

test.describe("the desktop layout is unchanged", () => {
  test("1920px pages do not overflow and the People table fits without scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto("/");
    await expect(page.getByTestId("nav-explore")).toBeVisible();

    for (const tab of ["explore", "people", "library", "settings"] as const) {
      await page.getByTestId(`nav-${tab}`).click();
      const { scrollWidth, clientWidth } = await readPageOverflow(page);
      expect(scrollWidth).toBe(clientWidth);
    }

    await page.getByTestId("nav-people").click();
    const table = await page.evaluate(() => {
      const el = document.querySelector("table");
      if (!el) throw new Error("the People roster table is missing");
      const scroller = el.parentElement!;
      return {
        scrollerClientWidth: scroller.clientWidth,
        scrollerScrollWidth: scroller.scrollWidth,
      };
    });
    // At 1920px the roster fits the 1040px column: no inner scrolling needed.
    expect(table.scrollerScrollWidth).toBe(table.scrollerClientWidth);
  });
});
