import { expect, test, type Page } from "@playwright/test";

/**
 * Library toolbar, filter row and pinned chrome, measured on the rendered page: filtering moves
 * nothing, search and filters stay in reach while the list scrolls, everything fits 390px, and a
 * finger finds a 44px target. Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

/** Offline guard; the dev server's local bridge is stubbed, as it depends on the machine. */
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

const ROW = "li.library-row";

async function openLibrary(page: Page, { skip = 0, theme = "light" } = {}): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
  await page.goto("/");
  const stream = page.getByTestId("repo-row");
  await expect(stream.first()).toBeVisible();
  const total = await stream.count();
  for (let i = 1; i <= skip; i += 1) {
    await page.keyboard.press("x");
    await expect(stream).toHaveCount(total - i);
  }
  const phone = page.viewportSize()!.width < 768;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await expect(page.locator(ROW).first()).toBeVisible();
}

const top = async (page: Page, selector: string) =>
  (await page.locator(selector).first().boundingBox())!.y;

async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const excess = await page.evaluate(() =>
    [document.documentElement, document.querySelector("main")!].map(
      (el) => el.scrollWidth - el.clientWidth,
    ),
  );
  expect(excess, where).toEqual([0, 0]);
}

/** What is pinned right now: visible bottom of each layer, and the first row that is fully clear. */
const pinned = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const main = box("main");
    return {
      main: main.top,
      header: box(".library-chrome").bottom,
      bar: { top: box(".library-bar").top, bottom: box(".library-bar").bottom },
      // The same test id on both layouts: a row of its own, or the chips on a phone's toolbar.
      filters: {
        top: box('[data-testid="library-filters"]').top,
        bottom: box('[data-testid="library-filters"]').bottom,
        height: box('[data-testid="library-filters"]').height,
      },
      search: box(".library-search").top,
      title: box(".library-header-row h1").bottom,
    };
  });

const scrollTo = (page: Page, y: number) =>
  page.locator("main").evaluate((main, value) => main.scrollTo({ top: value }), y);

for (const device of [
  { name: "1440px", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "390px", viewport: { width: 390, height: 844 }, touch: true },
]) {
  test.describe(device.name, () => {
    test.use({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });

    for (const theme of ["light", "dark"]) {
      test(`filters never move the list and go in one step (${theme})`, async ({ page }) => {
        await openLibrary(page, { theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expectNoSidewaysScroll(page, "at rest");
        const total = await page.locator(ROW).count();
        const rest = await top(page, ROW);
        const search = page.getByRole("searchbox");

        await search.fill("lang:python stars:>1000");
        await expect(page.locator(ROW)).not.toHaveCount(total);
        const chips = page.getByRole("group", { name: "使用中的篩選條件" });
        await expect(chips.getByRole("button")).toHaveCount(2);
        // A filter that was just turned on is in sight.
        await expect(chips.getByRole("button").first()).toBeInViewport({ ratio: 0.9 });
        expect(await top(page, ROW)).toBe(rest);
        await expectNoSidewaysScroll(page, "filtered");

        // The empty state takes the place of the list, edge to edge.
        await search.fill("zzz-no-such-project");
        const empty = page.locator(".library-empty");
        await expect(empty).toBeVisible();
        expect(await top(page, ".library-empty")).toBe(rest);
        await expectNoSidewaysScroll(page, "without a match");

        await empty.getByTestId("library-empty-clear").click();
        await expect(page.locator(ROW)).toHaveCount(total);
        await expect(search).toHaveValue("");
        // No on-screen keyboard after a tap on the button.
        await expect(search).not.toBeFocused();
        expect(await top(page, ROW)).toBe(rest);
      });
    }

    test("search, toolbar and active filters stay pinned, and rows pass below them", async ({
      page,
    }) => {
      await openLibrary(page);
      await page.getByRole("searchbox").fill("stars:>100");
      await expect(page.getByTestId("library-clear-filters")).toBeVisible();
      await scrollTo(page, 600);
      const now = await pinned(page);
      expect(now.search).toBeGreaterThanOrEqual(now.main);
      expect(Math.abs(now.bar.top - now.header)).toBeLessThanOrEqual(0.5);
      expect(now.filters.height).toBeGreaterThan(0);
      if (device.touch) {
        // A phone shows the chips inside the toolbar line.
        expect(now.filters.top).toBeGreaterThanOrEqual(now.bar.top - 0.5);
        expect(now.filters.bottom).toBeLessThanOrEqual(now.bar.bottom + 0.5);
        await page
          .getByRole("group", { name: "使用中的篩選條件" })
          .getByRole("button")
          .first()
          .click({ trial: true });
        await expect(page.locator('.library-bar [data-testid="library-filters"]')).toBeInViewport();
      } else {
        expect(Math.abs(now.filters.top - now.bar.bottom)).toBeLessThanOrEqual(0.5);
      }
      // A phone has no title line to scroll away.
      if (!device.touch) expect(now.title).toBeGreaterThan(now.main);
      // Never more than a third of the window.
      expect(Math.max(now.bar.bottom, now.filters.bottom)).toBeLessThan(device.viewport.height / 3);

      // Nothing shines through or lies on top of the pinned controls.
      for (const control of [
        page.getByRole("searchbox"),
        page.getByTestId("library-sort"),
        page.getByTestId("library-clear-filters"),
      ]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await control.click({ trial: true });
      }

      // A new result starts at its first row, right below the filters.
      await page.getByTestId("library-sort").selectOption("name");
      await expect
        .poll(async () => {
          const { bar, filters } = await pinned(page);
          return Math.round((await top(page, ROW)) - (device.touch ? bar : filters).bottom);
        })
        .toBe(2);
      await expectNoSidewaysScroll(page, "pinned");
    });

    test("the toast and the selection bar do not cover each other", async ({ page }) => {
      await openLibrary(page, { skip: 1 });
      const toast = page.locator(".toast-pill");
      await expect(toast).toBeVisible();
      if (device.touch) await page.getByTestId("library-select-mode").click();
      await page.locator(`${ROW} .library-checkbox`).first().click();
      const bar = page.getByRole("toolbar");
      await expect(bar).toBeInViewport({ ratio: 1 });
      await expect
        .poll(async () => {
          const [a, b] = [await toast.boundingBox(), await bar.boundingBox()];
          return a && b ? b.y - (a.y + a.height) : 0;
        })
        .toBeGreaterThanOrEqual(0);
      await expectNoSidewaysScroll(page, "with a selection");
    });

    test("skipped projects have the same edges and the full name", async ({ page }) => {
      await openLibrary(page, { skip: 2 });
      await page.locator("#library-tab-skipped").click();
      const panel = page.locator("#library-panel-skipped");
      await expect(panel.locator("li")).toHaveCount(2);
      const cut = await panel
        .locator(".library-row-repo")
        .evaluateAll((names) => names.filter((el) => el.scrollWidth > el.clientWidth).length);
      expect(cut).toBe(0);
      await expectNoSidewaysScroll(page, "skipped");
      await panel.getByRole("button", { name: "復原到探索" }).first().click();
      await expect(panel.locator("li")).toHaveCount(1);
    });
  });
}

test("J keeps the current row clear of the pinned filters", async ({ page }) => {
  await openLibrary(page);
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("j");
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("k");
    const row = (await page.locator(`${ROW}[data-current="true"]`).boundingBox())!;
    expect(row.y).toBeGreaterThanOrEqual((await pinned(page)).filters.bottom);
  }
});

test("every control of the toolbar shows where the keyboard is", async ({ page }) => {
  await openLibrary(page);
  await page.getByRole("searchbox").fill("lang:python");
  await expect(page.getByTestId("library-clear-filters")).toBeVisible();
  await page.getByTestId("library-list-all").focus();
  const seen: string[] = [];
  for (let i = 0; i < 60; i += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      if (el.closest(".library-row")) return null;
      const { outlineStyle, outlineWidth, outlineOffset, boxShadow } = getComputedStyle(el);
      // An outer ring needs room inside the closest scrolling row, or it is cut off.
      const scroller = el.closest(".library-scroll-x");
      const reach = parseFloat(outlineWidth) + parseFloat(outlineOffset);
      const [a, b] = [el.getBoundingClientRect(), scroller?.getBoundingClientRect()];
      return {
        name: el.dataset.testid ?? el.getAttribute("aria-label") ?? el.textContent ?? "",
        ring: outlineStyle !== "none" || boxShadow !== "none",
        cut: b !== undefined && (a.top - reach < b.top - 0.5 || a.bottom + reach > b.bottom + 0.5),
      };
    });
    if (!stop) break;
    expect(stop, stop.name).toMatchObject({ ring: true, cut: false });
    seen.push(stop.name);
  }
  expect(seen).toEqual(
    expect.arrayContaining(["library-organize", "library-sort", "library-clear-filters"]),
  );
});

test.describe("390px touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a row button is a full target right at the edges of the list", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("searchbox").fill("stars:>100");
    await expect(page.getByTestId("library-clear-filters")).toBeVisible();
    await page.getByRole("searchbox").blur();
    // The first row that the tab bar cuts through or hides, whatever the layout above it.
    const menus = page.locator(`${ROW} .library-row-menu button`);
    const cut = await menus.evaluateAll((buttons) => {
      const { bottom } = document.querySelector("main")!.getBoundingClientRect();
      return buttons.findIndex((el) => el.getBoundingClientRect().bottom > bottom);
    });
    expect(cut).toBeGreaterThan(0);
    const more = menus.nth(cut);
    // On the tab bar, then below what is pinned: all of the button shows, and nothing takes its taps.
    for (const edge of ["tab bar", "pinned toolbar"] as const) {
      const result = await more.evaluate((el, at) => {
        const main = document.querySelector("main")!;
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const centre = () => {
          const box = el.getBoundingClientRect();
          return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        };
        const limit = () =>
          at === "tab bar" ? main.getBoundingClientRect().bottom - 22 : rect(".library-bar").bottom + 22;
        // Twice: the toolbar only pins once the list has moved.
        for (let i = 0; i < 2; i += 1) {
          const delta = centre().y - limit();
          main.scrollTo({
            top: main.scrollTop + (at === "tab bar" ? Math.ceil(delta) : Math.floor(delta)),
            behavior: "instant",
          });
        }
        const { x, y } = centre();
        const hit = (dx: number, dy: number) => {
          const target = document.elementFromPoint(x + dx, y + dy);
          return target !== null && (el === target || el.contains(target));
        };
        return {
          gap: Math.abs(y - limit()),
          tabbar: rect('[data-testid="shell-tabbar"]').top - main.getBoundingClientRect().bottom,
          hits: { middle: hit(0, 0), up: hit(0, -21), down: hit(0, 21), left: hit(-21, 0), right: hit(21, 0) },
        };
      }, edge);
      expect(result.gap, edge).toBeLessThanOrEqual(1);
      expect(Math.abs(result.tabbar), edge).toBeLessThanOrEqual(0.5);
      expect(result.hits, edge).toEqual({ middle: true, up: true, down: true, left: true, right: true });
    }
  });

  test("a finger finds 44px on every control of the first screen", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("searchbox").fill("stars:>100");
    await expect(page.getByTestId("library-clear-filters")).toBeVisible();
    await page.getByRole("searchbox").blur();
    const { checked, small } = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      const result = { checked: 0, small: [] as string[] };
      // The list ends at the tab bar.
      const bottom = main.getBoundingClientRect().bottom;
      for (const el of main.querySelectorAll<HTMLElement>("button, input, select, a")) {
        main.scrollTo({ top: 0, behavior: "instant" });
        let box = el.getBoundingClientRect();
        if (box.width === 0 || box.top + box.height / 2 < 60 || box.top + box.height / 2 > bottom) continue;
        // Cut through by the tab bar: a finger scrolls it into the list first.
        if (box.top + box.height / 2 + 22 > bottom) {
          main.scrollTo({ top: Math.ceil(box.top + box.height / 2 + 22 - bottom), behavior: "instant" });
          box = el.getBoundingClientRect();
        }
        const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
        const hit = (dy: number) => {
          const target = document.elementFromPoint(x, y + dy);
          return target !== null && (el === target || el.contains(target));
        };
        // Scrolled out of its row, or under the tools at the end of it.
        if (!hit(0)) continue;
        result.checked += 1;
        // Up and down from the middle: 21px each way, plus the middle itself.
        if (!hit(-21) || !hit(21)) {
          result.small.push(el.dataset.testid ?? el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 90));
        }
      }
      return result;
    });
    expect(small).toEqual([]);
    expect(checked).toBeGreaterThan(20);
  });

  test("the buttons beside the search stay in reach while the list scrolls", async ({ page }) => {
    await openLibrary(page);
    await scrollTo(page, 600);
    await page.getByRole("searchbox").focus();
    await page.keyboard.press("Tab");
    // The search has its help button; the next stop is beside the field.
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("library-quick-capture")).toBeFocused();
    await expect(page.getByTestId("library-quick-capture")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("library-export")).toBeInViewport({ ratio: 1 });
  });
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, reducedMotion: "reduce" });

    test("toolbar and filters are one line each and menus fit", async ({ page }) => {
      await openLibrary(page);
      // Without a filter the name of the list is not squeezed out by the tools.
      const heading = page.locator(".library-bar h2");
      expect(await heading.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await page.getByRole("searchbox").fill("stars:>100");
      await expect(page.getByTestId("library-clear-filters")).toBeVisible();
      await expectNoSidewaysScroll(page, "filtered");
      const layout = await page.evaluate(() =>
        [".library-bar", ".library-header-row"].map((selector) => {
          const row = document.querySelector(selector)!;
          const { top, bottom } = row.getBoundingClientRect();
          const outside = [...row.querySelectorAll("button, select, h2")].filter((el) => {
            const box = el.getBoundingClientRect();
            const scrolls = el.closest(".library-scroll-x") !== null;
            return (
              box.width > 0 &&
              (box.top < top || box.bottom > bottom || (!scrolls && (box.left < 0 || box.right > 390)))
            );
          });
          return { outside: outside.length, excess: row.scrollWidth - row.clientWidth };
        }),
      );
      expect(layout).toEqual([
        { outside: 0, excess: 0 },
        { outside: 0, excess: 0 },
      ]);
      // The way out of the filters is not squeezed out by the tools.
      await expect(page.getByTestId("library-clear-filters")).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("library-sort")).toBeInViewport({ ratio: 1 });

      await page.getByTestId("library-export").click();
      const menu = page.locator(".library-popover");
      await expect(menu).toBeInViewport({ ratio: 1 });
      expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      // Reduced motion: it is simply there.
      expect(await menu.evaluate((el) => el.getAnimations().length)).toBe(0);
      await expectNoSidewaysScroll(page, "export menu");
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    });
  });
}
