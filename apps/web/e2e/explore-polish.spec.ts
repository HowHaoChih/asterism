import { expect, test, type Page } from "@playwright/test";

/**
 * The part of Explore above the list: the checklist, one row of tools and the panels they fold
 * out. Geometry, focus and motion are measured on the rendered page. Fully offline.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
const TOOLS = ["daily-brief-toggle", "cross-community-gems-toggle", "open-contribution-radar"];

let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
  await expect(page.getByTestId("onboarding-checklist-card")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function openPanels(page: Page) {
  await page.getByTestId("daily-brief-toggle").click();
  await expect(page.getByTestId("daily-brief-card")).toBeVisible();
  await page.getByTestId("cross-community-gems-toggle").click();
  await expect(page.getByTestId("cross-community-gem-card").first()).toBeVisible();
  await page.getByTestId("onboarding-toggle-collapse").click();
  await expect(page.getByTestId("onboarding-steps")).toBeVisible();
}

const boxesOf = (page: Page, ids: string[]) =>
  page.evaluate(
    (list) =>
      list.map((id) => {
        const { left, right, top, width, height } = document
          .querySelector(`[data-testid="${id}"]`)!
          .getBoundingClientRect();
        return { id, left, right, top, width, height };
      }),
    ids,
  );

const topOf = async (page: Page, id: string) => (await boxesOf(page, [id]))[0]!.top;

/** Neither the page nor anything in the tools reaches past its edge. */
async function expectFits(page: Page) {
  const wide = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    const tools = document.querySelector('[data-testid="explore-tools"]')!;
    const edge = tools.getBoundingClientRect().right + 0.5;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main.scrollWidth - main.clientWidth,
      blocks: [...tools.querySelectorAll("*")]
        .filter((el) => el.getBoundingClientRect().right > edge)
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ page: 0, main: 0, blocks: [] });
}

for (const locale of LOCALES) {
  test.describe(locale, () => {
    test.use({ locale });

    test("the tools share one row, so the list starts at one height", async ({ page }) => {
      await openApp(page);
      for (const width of [360, 390, 640, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        const where = `${locale} at ${width}px`;
        const [tools, card, ...buttons] = await boxesOf(page, [
          "explore-tools",
          "onboarding-checklist-card",
          ...TOOLS,
        ]);
        // The same numbers in every language: a second row of buttons would add to them.
        expect(tools!.height, where).toBeCloseTo(width >= 1024 ? 40 : 76, 0);
        expect(card!.width, `${where}: the checklist stays readable`).toBeGreaterThanOrEqual(220);
        for (const [index, button] of buttons.entries()) {
          expect(button.top, `${where}: ${button.id}`).toBeCloseTo(buttons[0]!.top, 0);
          expect(button.left, `${where}: ${button.id}`).toBeGreaterThanOrEqual(
            index ? buttons[index - 1]!.right : tools!.left,
          );
          expect(button.width, `${where}: ${button.id}`).toBeGreaterThanOrEqual(70);
        }
        await expectFits(page);
      }
    });

    test.describe("on a phone", () => {
      test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

      test("the open panels fit and the controls suit a finger", async ({ page }) => {
        await openApp(page);
        const rows = await page
          .getByTestId("explore-toolbar")
          .evaluate((el) => new Set([...el.querySelectorAll("button, select, input")].map((c) => Math.round(c.getBoundingClientRect().bottom / 20))).size);
        expect(rows, "lines of the filter bar").toBeLessThanOrEqual(3);
        await openPanels(page);
        await expectFits(page);
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              '[data-testid="explore-tools"] :is(.btn-primary, .btn-secondary, .btn-ghost), [data-testid="explore-toolbar"] :is(.btn-ghost, select, input)',
            ),
          ]
            .filter((el) => el.getBoundingClientRect().height < 40 - 0.5)
            .map((el) => `${el.getBoundingClientRect().height} ${el.outerHTML.slice(0, 100)}`),
        );
        expect(small).toEqual([]);
      });
    });
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("the keyboard opens the tools in reading order, with a visible ring", async ({ page }) => {
        await openApp(page);
        await page.getByTestId("onboarding-dismiss").focus();
        for (const id of TOOLS) {
          await page.keyboard.press("Tab");
          const tool = page.getByTestId(id);
          await expect(tool).toBeFocused();
          await expect(tool).toHaveCSS("outline-style", "solid");
          await expect(tool).toHaveCSS("outline-width", "2px");
        }
        const gems = page.getByTestId("cross-community-gems-toggle");
        const before = await topOf(page, "cross-community-gems-toggle");
        await gems.focus();
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("cross-community-gem-card").first()).toBeVisible();
        await expect(gems).toBeFocused();
        expect(await topOf(page, "cross-community-gems-toggle")).toBeCloseTo(before, 0);
        // The panel is below the whole row, not between two buttons.
        const [row, panel] = await boxesOf(page, ["open-contribution-radar", "cross-community-gems-panel"]);
        expect(panel!.top).toBeGreaterThanOrEqual(row!.top + row!.height);
        await expectFits(page);

        // The same without the checklist, and with a second panel: always in the order of the row.
        await page.getByTestId("onboarding-dismiss").click();
        await page.getByTestId("daily-brief-toggle").click();
        await expect(page.getByTestId("daily-brief-card")).toBeVisible();
        const [last, brief, second] = await boxesOf(page, [
          "open-contribution-radar",
          "daily-brief-card",
          "cross-community-gems-panel",
        ]);
        expect(brief!.top).toBeGreaterThanOrEqual(last!.top + last!.height);
        expect(second!.top).toBeGreaterThanOrEqual(brief!.top + brief!.height);
      });

      test("copying and finishing the brief moves nothing it does not have to", async ({ page, context }) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"]);
        await openApp(page);
        await page.getByTestId("daily-brief-toggle").click();
        await expect(page.getByTestId("daily-brief-card")).toBeVisible();
        // Against the tools, because a click may scroll the page.
        const start = async () => (await topOf(page, "explore-toolbar")) - (await topOf(page, "explore-tools"));
        const before = await start();
        await page.getByTestId("daily-brief-copy").click();
        await expect(page.getByTestId("daily-brief-message")).not.toBeEmpty();
        expect(await start()).toBeCloseTo(before, 0);
        const [done, copy, download] = await boxesOf(page, [
          "daily-brief-done",
          "daily-brief-copy",
          "daily-brief-download",
        ]);
        expect(copy!.top).toBeCloseTo(download!.top, 0);
        if (width >= 640) expect(done!.top).toBeCloseTo(copy!.top, 0);
        else expect(done!.width).toBeGreaterThan(copy!.width + download!.width);
      });
    });
  }
}

test("a panel fades in, but not for readers who asked for less motion", async ({ page }) => {
  const panel = page.locator(".explore-tool-panel");
  for (const [reducedMotion, animation] of [
    ["no-preference", "explore-tool-reveal"],
    ["reduce", "none"],
  ] as const) {
    await page.emulateMedia({ reducedMotion });
    await openApp(page);
    await expect(page.getByTestId("onboarding-progress").locator("> *")).toHaveCSS(
      "transition-property",
      reducedMotion === "reduce" ? "none" : "width",
    );
    await page.getByTestId("daily-brief-toggle").click();
    await expect(panel).toHaveCSS("animation-name", animation);
  }
});

test.describe("names", () => {
  test.use({ locale: "en", viewport: { width: 390, height: 844 } });

  test("a shortened name is still announced in full", async ({ page }) => {
    await openApp(page);
    for (const name of ["Daily brief", "Cross-community gems", "Contribution Radar"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    const lead = page.getByTestId("cross-community-gems-toggle").locator(".explore-tool-lead");
    expect((await lead.boundingBox())!.width).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect((await lead.boundingBox())!.width).toBeGreaterThan(50);
  });
});
