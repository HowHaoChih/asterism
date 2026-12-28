import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Phone (390x844) and tablet (768x1024) gates on an emulated touch device: no sideways
 * overflow in any view or theme, a working navigation, and dialogs that fit the screen and
 * can be closed with a tap. Fully offline, on the demo snapshot.
 */

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Public avatar images: still aborted, so nothing leaves the machine, but not a violation. */
const AVATAR_URL = /^https:\/\/github\.com\/[^/?#]+\.png\?size=\d+$/;

let blockedExternal: string[] = [];
let pageErrors: string[] = [];

/**
 * Offline guard: abort every non-local request; all but avatar images are recorded.
 * The dev server's local bridge is stubbed, because it could reach a real model with the
 * developer's own keys and would make the app depend on the machine it runs on.
 */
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

type View = "explore" | "library" | "people" | "settings";

const HEADINGS: Record<View, string> = {
  explore: "探索訊號",
  library: "我的清單",
  people: "人物與品味",
  settings: "設定",
};

for (const device of [
  { name: "phone", width: 390, height: 844, navSuffix: "-mobile" },
  { name: "tablet", width: 768, height: 1024, navSuffix: "" },
]) {
  const { width, height } = device;

  test.describe(`${device.name} ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });

    async function openApp(page: Page): Promise<void> {
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
    }

    async function goTo(page: Page, view: View): Promise<void> {
      const button = page.getByTestId(`nav-${view}${device.navSuffix}`);
      await button.tap();
      await expect(button).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1, name: HEADINGS[view] })).toBeVisible();
    }

    /** The views scroll inside <main>, which cuts wide content off and hides it from the page. */
    const contentOverflow = (page: Page) =>
      page.locator("main").evaluate((main) => main.scrollWidth - main.clientWidth);

    /** A mobile browser widens innerWidth to fit wide content, so the device width counts too. */
    async function expectNoOverflow(page: Page, where: string): Promise<void> {
      const size = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        window: window.innerWidth,
      }));
      expect(size.page, `${where}: page wider than the window`).toBeLessThanOrEqual(size.window + 1);
      expect(size.page, `${where}: page wider than the device`).toBeLessThanOrEqual(width + 1);
      expect(await contentOverflow(page), `${where}: content cut off by <main>`).toBe(0);
    }

    /** Settled, completely on screen, and without sideways scrolling of its own. */
    async function expectFits(dialog: Locator, scroller: Locator): Promise<void> {
      await dialog.evaluate((el) =>
        Promise.allSettled(el.getAnimations().map((animation) => animation.finished)),
      );
      const box = await dialog.evaluate((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { left, top, right, bottom };
      });
      expect(box.left).toBeGreaterThanOrEqual(-0.5);
      expect(box.top).toBeGreaterThanOrEqual(-0.5);
      expect(box.right).toBeLessThanOrEqual(width + 0.5);
      expect(box.bottom).toBeLessThanOrEqual(height + 0.5);
      expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }

    for (const theme of ["light", "dark"] as const) {
      test(`no view overflows sideways in the ${theme} theme`, async ({ page }) => {
        // Walks through every view, and may be the first to wait for a cold dev server.
        test.slow();
        await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
        await openApp(page);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await expectNoOverflow(page, "explore");

        await goTo(page, "library");
        await expect(page.locator('li[data-testid^="library-"][data-repo]').first()).toBeVisible();
        await expectNoOverflow(page, "library");

        await goTo(page, "people");
        for (const tab of ["following", "discover", "taste"]) {
          await page.locator(`#people-tab-${tab}`).tap();
          await expect(page.locator(`#people-panel-${tab}`)).toBeVisible();
          await expectNoOverflow(page, `people / ${tab}`);
        }

        await goTo(page, "settings");
        await expect(
          page.getByTestId(device.name === "phone" ? "settings-mobile-root" : "settings-nav"),
        ).toBeVisible();
        await expectNoOverflow(page, "settings");
      });
    }

    if (device.name === "tablet") {
      test("descriptions, titles and the People table use the full column", async ({ page }) => {
        await openApp(page);
        // Every summary has the line to itself: as wide as the line with the name and metrics.
        const summaries = await page.locator("[data-row-summary]").evaluateAll((items) =>
          items.map((el) => el.clientWidth / el.parentElement!.clientWidth),
        );
        expect(Math.min(...summaries)).toBeGreaterThan(0.99);

        await goTo(page, "library");
        await expect(page.locator(".library-row").first()).toBeVisible();
        const titles = await page
          .locator(".library-row-title")
          .evaluateAll((items) => items.map((el) => el.clientWidth));
        expect(Math.min(...titles)).toBeGreaterThanOrEqual(350);

        await goTo(page, "people");
        await page.locator("#people-tab-following").tap();
        const table = page.locator(".rt-root");
        await expect(table).toBeVisible();
        expect(await table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      });
    } else {
      test.describe("in English", () => {
        test.use({ locale: "en-US" });

        test("the demo notice takes at most two lines, above its link", async ({ page }) => {
          await openApp(page);
          const notice = page.getByText("Built-in demo of public stars", { exact: true });
          const lines = await notice.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size;
          });
          expect(lines).toBeLessThanOrEqual(2);
          const text = (await notice.boundingBox())!;
          const link = (await page
            .getByRole("button", { name: "Connect my GitHub account" })
            .boundingBox())!;
          expect(link.y).toBeGreaterThanOrEqual(text.y + text.height);
        });
      });
    }

    test("the Explore search and thresholds button are on screen and work", async ({ page }) => {
      await openApp(page);
      const toolbar = page.getByTestId("explore-toolbar");
      const search = toolbar.getByRole("searchbox");
      const isPhone = device.name === "phone";
      const thresholds = toolbar.getByRole("button", { name: isPhone ? "篩選" : "門檻" });
      await expect(search).toBeInViewport({ ratio: 1 });
      await expect(thresholds).toBeInViewport({ ratio: 1 });

      await thresholds.tap();
      await expect(thresholds).toHaveAttribute("aria-expanded", "true");
      await expectNoOverflow(page, "explore with the thresholds open");
      if (isPhone) {
        // A phone has the thresholds and the language in a sheet.
        const sheet = page.getByRole("dialog", { name: "篩選" });
        await expectFits(sheet, sheet.locator(".explore-sheet-body"));
        for (const name of ["共識視窗", "共識至少", "寶藏星數上限"]) {
          const field = sheet.getByRole("textbox", { name });
          await field.tap();
          await expect(field).toBeFocused();
          await expect(field).toBeInViewport({ ratio: 1 });
        }
        const language = sheet.getByRole("combobox", { name: "程式語言" });
        const choice = (await language.locator("option").nth(1).getAttribute("value"))!;
        await language.selectOption(choice);
        await sheet.getByRole("button", { name: "套用" }).tap();
        await expect(sheet).toHaveCount(0);
        await expect(thresholds).toHaveAccessibleName("篩選，已套用 1 項");
        await thresholds.tap();
        await expect(language).toHaveValue(choice);
        await sheet.getByRole("button", { name: "取消" }).tap();
      } else {
        await thresholds.tap();
      }
      await expect(thresholds).toHaveAttribute("aria-expanded", "false");

      await search.tap();
      await expect(search).toBeFocused();
      // The focused field may grow, but not over its neighbours or off the screen.
      await search.evaluate((el) =>
        Promise.allSettled(
          el.parentElement!.getAnimations().map((animation) => animation.finished),
        ),
      );
      await expect(search).toBeInViewport({ ratio: 1 });
      await thresholds.tap({ trial: true });
      if (!isPhone) await toolbar.getByRole("combobox").tap({ trial: true });
      await expectNoOverflow(page, "explore with the search focused");
    });

    test("every Starter Pack button stays inside its card and can be tapped", async ({ page }) => {
      await openApp(page);
      await goTo(page, "people");
      const cards = page.locator('li[data-testid^="coldstart-pack-"]');
      await expect(cards.first()).toBeVisible();
      const buttons = await cards.evaluateAll((items) =>
        items.flatMap((card) => {
          const edge = card.getBoundingClientRect();
          return Array.from(card.querySelectorAll("button"), (button) => {
            button.scrollIntoView({ block: "center", behavior: "instant" });
            const { left, right, top, bottom } = button.getBoundingClientRect();
            // Both ends, because a neighbouring card would cover only the part that sticks out.
            const covered = [left + 3, right - 3].some((x) => {
              const hit = document.elementFromPoint(x, (top + bottom) / 2);
              return !hit || !button.contains(hit);
            });
            return { spill: Math.max(right - edge.right, edge.left - left), covered };
          });
        }),
      );
      expect(buttons).toHaveLength((await cards.count()) * 2);
      expect(Math.max(...buttons.map((button) => button.spill))).toBeLessThanOrEqual(0);
      expect(buttons.filter((button) => button.covered)).toEqual([]);

      const preview = cards.first().getByRole("button").first();
      await preview.tap();
      await expect(preview).toHaveAttribute("aria-expanded", "true");
      await expectNoOverflow(page, "people / following with a roster open");
    });

    test("the navigation for this width leads to every view and back", async ({ page }) => {
      await openApp(page);
      const isPhone = device.navSuffix !== "";
      await expect(page.getByTestId("nav-explore-mobile")).toBeVisible({ visible: isPhone });
      await expect(page.getByTestId("nav-explore")).toBeVisible({ visible: !isPhone });
      for (const view of ["library", "people", "settings", "explore"] as const) {
        await goTo(page, view);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      }
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
    });

    test("the drawer fits the screen and its close button leaves nothing behind", async ({
      page,
    }) => {
      await openApp(page);
      const row = page.getByTestId("repo-row").first();
      const repo = (await row.getAttribute("data-repo")) ?? "";
      await row.getByText(repo.split("/")[1], { exact: true }).first().tap();
      const drawer = page.getByTestId("triage-drawer");
      await expect(drawer).toHaveAttribute("data-repo", repo);
      await expectFits(drawer, drawer);
      // Text of a fractional height can put the sticky footer 1/16px below the edge.
      await expect(drawer.getByTestId("drawer-footer")).toBeInViewport({ ratio: 0.99 });
      await expectNoOverflow(page, "explore behind the drawer");

      await drawer.getByRole("button", { name: "關閉抽屜" }).tap();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // The page behind answers again.
      await goTo(page, "library");
    });

    test("the weekly digest fits the screen and its close button leaves nothing behind", async ({
      page,
    }) => {
      await openApp(page);
      await page.getByTestId("open-weekly-digest").tap();
      const digest = page.getByTestId("weekly-digest");
      await expect(digest).toBeVisible();
      await expectFits(digest, digest.locator("article"));
      await expectNoOverflow(page, "explore behind the digest");

      const close = digest.getByRole("button", { name: "關閉", exact: true });
      await expect(close).toBeInViewport({ ratio: 1 });
      await close.tap();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await goTo(page, "people");
    });

    test("the theme action repaints the page and survives a reload", async ({ page }) => {
      await page.addInitScript(() => {
        if (!localStorage.getItem("asterism_theme")) localStorage.setItem("asterism_theme", "light");
      });
      await openApp(page);
      const html = page.locator("html");
      const luminance = () =>
        page.locator("main").evaluate((el) => {
          let node: Element | null = el;
          while (node && /, 0\)$|transparent/.test(getComputedStyle(node).backgroundColor)) {
            node = node.parentElement;
          }
          const canvas = document.createElement("canvas").getContext("2d")!;
          canvas.fillStyle = getComputedStyle(node ?? document.body).backgroundColor;
          canvas.fillRect(0, 0, 1, 1);
          const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
          return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        });
      // A phone has no rail to hold the button: the same action is in the search.
      const toggleTheme = async () => {
        if (device.navSuffix === "") {
          await page.getByRole("button", { name: /^(切換外觀|深色外觀|淺色外觀)$/ }).tap();
          return;
        }
        await page.getByTestId("open-command-palette-mobile").tap();
        await page.getByTestId("command-palette").locator('[data-key="theme"]').tap();
        await expect(page.getByRole("dialog")).toHaveCount(0);
      };

      await expect(html).toHaveAttribute("data-theme", "light");
      await expect.poll(luminance).toBeGreaterThan(0.8);

      await toggleTheme();
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect.poll(luminance).toBeLessThan(0.2);
      await expectNoOverflow(page, "explore in the dark theme");
      await page.reload();
      await expect(html).toHaveAttribute("data-theme", "dark");

      await toggleTheme();
      await expect(html).toHaveAttribute("data-theme", "light");
      await expect.poll(luminance).toBeGreaterThan(0.8);
      await expectNoOverflow(page, "explore in the light theme");
    });
  });
}
