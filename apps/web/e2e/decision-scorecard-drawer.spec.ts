import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The decision scorecard in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** No hyphen or dot, so nothing but the style sheet lets the browser break the line. */
const LONG = `${"o".repeat(39)}/${"r".repeat(100)}`;

async function openSection(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  await page.locator("[data-row-open]").first().click();
  const drawer = page.getByTestId("triage-drawer");
  const section = drawer.getByTestId("decision-scorecard-section");
  await section.scrollIntoViewIfNeeded();
  return { drawer, section, toggle: section.getByTestId("scorecard-toggle") };
}

/** Neither the page nor the drawer scrolls sideways, and nothing in the section leaves the screen. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("triage-drawer").evaluate(async (drawer) => {
    await Promise.all(drawer.getAnimations().map((animation) => animation.finished));
    const root = document.documentElement;
    const section = drawer.querySelector('[data-testid="decision-scorecard-section"]')!;
    const frame = section.getBoundingClientRect();
    return {
      scroll: Math.max(
        ...[root, drawer, ...drawer.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...section.querySelectorAll("*")]
        .filter((el) => {
          if (el.getClientRects().length === 0) return false; // hidden while folded
          const { left, right } = el.getBoundingClientRect();
          return left < frame.left - 0.5 || right > frame.right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("the section starts folded, works from the keyboard and exports a record", async ({
        page,
      }) => {
        const { drawer, section, toggle } = await openSection(page);
        const name = (await drawer.getAttribute("data-repo"))!;
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(section.getByTestId("decision-scorecard-panel")).toHaveCount(0);
        await expectFits(page);

        await toggle.focus();
        await page.keyboard.press("Enter");
        const candidates = section.getByTestId("scorecard-candidate");
        await expect(candidates.first()).toBeVisible();
        await expect(section.locator(`[data-full-name="${name}"]`)).toHaveCount(1);
        await expect(section.getByTestId("scorecard-unsynced")).toBeVisible();
        await expectFits(page);

        await page.keyboard.press("Tab");
        await expect(section.getByTestId("scorecard-preset-balanced")).toBeFocused();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Space");
        await expect(section.getByTestId("scorecard-preset-production_stability")).toHaveAttribute(
          "aria-pressed",
          "true",
        );

        // Letters that are shortcuts of the drawer are plain text in the title.
        await section.getByTestId("scorecard-adr-title-input").focus();
        await page.keyboard.type("jksx");
        await expect(drawer).toHaveAttribute("data-repo", name);
        await page.keyboard.press("Tab");
        await expect(section.getByTestId("scorecard-copy-adr")).toBeFocused();
        await page.keyboard.press("Tab");
        const download = page.waitForEvent("download");
        await page.keyboard.press("Enter");
        const file = await download;
        expect(file.suggestedFilename()).toBe("adr-jksx.md");
        const adr = await readFile(await file.path(), "utf8");
        expect(adr).toMatch(/^# 架構決策紀錄: jksx/);
        expect(adr).toContain(name);

        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(section.getByTestId("decision-scorecard-panel")).toBeHidden();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts and names stay inside the screen", async ({ page }) => {
      const { section, toggle } = await openSection(page);
      await expect(section).toHaveAttribute("lang", locale);
      // The title keeps a readable width next to the button.
      expect((await section.getByRole("heading").first().boundingBox())!.width).toBeGreaterThan(200);
      await toggle.click();
      await expect(section.getByTestId("scorecard-candidate").first()).toBeVisible();
      for (const target of ["scorecard-candidate-link", "scorecard-summary"]) {
        await section
          .getByTestId(target)
          .first()
          .evaluate((el, text) => (el.textContent = text), LONG);
      }
      await expectFits(page);
    });
  });
}
