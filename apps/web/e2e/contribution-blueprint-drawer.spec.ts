import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/** The contribution plan in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** The one project that the demo data keeps. */
const REPO = "x18n-dev/x18n";
const NOW = "2026-12-24T04:00:00Z";

test.use({ timezoneId: "Asia/Taipei" });

async function openSection(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.clock.setFixedTime(NOW);
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(`.library-row[data-repo="${REPO}"] .library-row-name`).click();
  const section = page.getByTestId("triage-drawer").getByTestId("contribution-blueprint-section");
  await section.scrollIntoViewIfNeeded();
  return { section, toggle: section.getByTestId("blueprint-toggle") };
}

/** Neither the page nor the drawer scrolls sideways, and nothing in the section leaves it. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("contribution-blueprint-section").evaluate(async (section) => {
    const drawer = document.querySelector('[data-testid="triage-drawer"]')!;
    await Promise.all(drawer.getAnimations().map((animation) => animation.finished));
    const { left, right } = section.getBoundingClientRect();
    return {
      scroll: Math.max(
        ...[document.documentElement, drawer, section, ...drawer.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...section.querySelectorAll("*")]
        .filter((el) => {
          if (el.getClientRects().length === 0) return false; // hidden while folded
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide).toEqual({ scroll: 0, outside: [] });
}

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme, locale: "en" });

      test("the plan is followed from the keyboard, kept and downloaded", async ({ page }) => {
        const { section, toggle } = await openSection(page);
        await expect(section.getByTestId("blueprint-status")).toHaveText(/^Readiness \d+ \/ 100 · /);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectFits(page);

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(section.getByRole("meter")).toBeVisible();
        await expect(section.locator('[data-idea="translation"]')).toBeVisible();
        await expectFits(page);

        await page.keyboard.press("Tab");
        const readme = section.getByRole("checkbox", { name: "Read the README" });
        await expect(readme).toBeFocused();
        await page.keyboard.press("Space");
        await expect(readme).toBeChecked();
        await expect(section.getByTestId("blueprint-progress")).toHaveText("1 of 6 steps done");
        await page.keyboard.press("Tab");
        const link = section.locator('[data-link="repository"]');
        await expect(link).toBeFocused();
        await expect(link).toHaveAttribute("href", `https://github.com/${REPO}`);

        const downloading = page.waitForEvent("download");
        await section.getByTestId("blueprint-download").press("Enter");
        const download = await downloading;
        expect(download.suggestedFilename()).toBe("contribution-x18n-dev-x18n.md");
        const markdown = readFileSync(await download.path(), "utf8");
        expect(markdown).toContain("- [x] **Read the README**");
        await expect(section.getByTestId("blueprint-message")).toContainText("Downloaded");
        await expectFits(page);

        // Kept on this device.
        const again = await openSection(page);
        await again.toggle.click();
        await expect(again.section.getByRole("checkbox", { name: "Read the README" })).toBeChecked();
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, hasTouch: true, isMobile: true });

    test("the plan fits a phone and stays easy to tap", async ({ page }) => {
      const { section, toggle } = await openSection(page);
      await expect(section).toHaveAttribute("lang", locale);
      // The title keeps a readable width next to the button.
      expect((await section.getByRole("heading").first().boundingBox())!.width).toBeGreaterThan(140);
      await expectFits(page);
      await toggle.tap();
      await expectFits(page);
      for (const target of await section.locator('[id$="-panel"] :is(button, a, label)').all()) {
        // The browser may report 43.9999 for a box of 44 px.
        expect(Math.round((await target.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
      }
      await section.locator("label").first().tap();
      await expect(section.getByRole("checkbox").first()).toBeChecked();
      await expectFits(page);
    });
  });
}
