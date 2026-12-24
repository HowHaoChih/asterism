import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

/** The supply chain card in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** No hyphen or dot, so nothing but the style sheet lets the browser break the line. */
const LONG = `${"o".repeat(39)}/${"r".repeat(100)}`;

async function openCard(page: Page) {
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
  const card = drawer.getByTestId("supply-chain-posture-card");
  await card.scrollIntoViewIfNeeded();
  return { drawer, card, toggle: card.getByTestId("posture-toggle") };
}

/** Neither the page nor the drawer scrolls sideways, and nothing in the section leaves the screen. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("triage-drawer").evaluate(async (drawer) => {
    await Promise.all(drawer.getAnimations().map((animation) => animation.finished));
    const root = document.documentElement;
    const section = drawer.querySelector('[data-testid="supply-chain-posture-card"]')!.parentElement!;
    const frame = section.getBoundingClientRect();
    return {
      scroll: Math.max(
        ...[root, drawer, ...drawer.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...section.querySelectorAll("*")]
        .filter((el) => {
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

      test("the card starts folded, opens from the keyboard and exports its sheet", async ({ page }) => {
        const { card, drawer, toggle } = await openCard(page);
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(card.getByTestId("posture-ticket-section")).toHaveCount(0);
        await expectFits(page);

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(card.locator("[data-check-row]")).toHaveCount(5);
        // The demo record was never synced, and that is no reason to fail a project.
        await expect(card.locator('[data-check-row][data-status="fail"]')).toHaveCount(0);
        await expect(card.getByTestId("posture-check-advisories")).toHaveAttribute("data-status", "warn");
        await expect(drawer.getByTestId("posture-unsynced")).toBeVisible();
        await expectFits(page);

        await page.keyboard.press("Tab");
        await expect(card.getByTestId("posture-copy-ticket")).toBeFocused();
        await page.keyboard.press("Tab");
        const download = page.waitForEvent("download");
        await page.keyboard.press("Enter");
        const file = await download;
        expect(file.suggestedFilename()).toMatch(/^posture-[a-z0-9-]+\.md$/);
        const sheet = await readFile(await file.path(), "utf8");
        const name = await drawer.getAttribute("data-repo");
        expect(sheet).toMatch(/^# 開源專案供應鏈與採用風險評估/);
        expect(sheet).toContain(`https://github.com/${name}`);
        await page.keyboard.press("Tab");
        await expect(drawer.getByTestId("posture-security-link")).toBeFocused();

        await toggle.focus();
        await page.keyboard.press("Space");
        await expect(card.getByTestId("posture-checks-panel")).toHaveCount(0);
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts and names stay inside the screen", async ({ page }) => {
      const { card, toggle } = await openCard(page);
      await expect(card).toHaveAttribute("lang", locale);
      // The title keeps a readable width next to the verdict and the button.
      expect((await card.getByRole("heading").boundingBox())!.width).toBeGreaterThan(200);
      expect((await card.boundingBox())!.height).toBeLessThan(330);
      await toggle.click();
      await expect(card.locator("[data-check-row]")).toHaveCount(5);
      for (const id of ["posture-repo", "posture-summary"]) {
        await card.getByTestId(id).evaluate((el, text) => (el.textContent = text), LONG);
      }
      await expectFits(page);
    });
  });
}
