import { expect, test, type Page } from "@playwright/test";

/** The review reminder in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** The one project that the demo data keeps, on December 16, 2026. */
const KEPT = "x18n-dev/x18n";
/** 115 days later, so its first review is 25 days overdue. */
const LATER = "2027-04-10T04:00:00Z";

test.use({ timezoneId: "Asia/Taipei" });

async function openSection(page: Page, repo = KEPT) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.clock.setFixedTime(LATER);
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(`.library-row[data-repo="${repo}"] .library-row-name`).click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer).toHaveAttribute("data-repo", repo);
  const section = drawer.getByTestId("decision-revisit-section");
  await section.scrollIntoViewIfNeeded();
  return { drawer, section, toggle: section.getByTestId("revisit-toggle") };
}

/** Neither the page nor the drawer scrolls sideways, and nothing in the section leaves it. */
async function expectFits(page: Page) {
  const wide = await page.getByTestId("decision-revisit-section").evaluate(async (section) => {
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

      test("an overdue review is snoozed, done and rescheduled from the keyboard", async ({ page }) => {
        const { section, toggle } = await openSection(page);
        const status = section.getByTestId("revisit-status");
        await expect(status).toHaveText("Review overdue by 25 days");
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectFits(page);

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(section.getByTestId("revisit-date")).toHaveText("Review date: Mar 16, 2027, every 90 days.");
        await expect(section.locator('[data-reason="since-decision"]')).toBeVisible();
        await expectFits(page);

        for (const id of ["interval-auto", "interval-30", "interval-90", "interval-180", "review", "snooze"]) {
          await page.keyboard.press("Tab");
          await expect(section.getByTestId(`revisit-${id}`)).toBeFocused();
        }
        const snooze = section.getByTestId("revisit-snooze");
        await page.keyboard.press("Enter");
        await expect(status).toHaveText("Snoozed, back in 7 days");
        await expect(snooze).toHaveText("End the snooze");
        await expect(snooze).toBeFocused();
        await expectFits(page);

        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Space");
        await expect(status).toHaveText("Next review in 90 days");
        await expect(snooze).toHaveCount(0);
        await expect(section.getByTestId("revisit-review")).toBeFocused();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Enter");
        await expect(section.getByTestId("revisit-interval-180")).toHaveAttribute("aria-pressed", "true");
        await expect(status).toHaveText("Next review in 180 days");

        // Kept on this device.
        const again = await openSection(page);
        await expect(again.section.getByTestId("revisit-status")).toHaveText("Next review in 180 days");
      });
    });
  }
}

test("a project without a decision explains itself until it is saved", async ({ page }) => {
  await openSection(page);
  const other = (await page
    .locator(`.library-row:not([data-repo="${KEPT}"])`)
    .first()
    .getAttribute("data-repo"))!;
  const { drawer, section, toggle } = await openSection(page, other);
  await expect(section).toHaveAttribute("data-status", "none");
  await toggle.click();
  await expect(section.getByTestId("revisit-empty")).toBeVisible();
  await expect(section.getByTestId("revisit-review")).toHaveCount(0);
  await drawer.focus();
  await page.keyboard.press("s");
  await expect(section).toHaveAttribute("data-status", "upcoming");
  await expect(section.getByTestId("revisit-date")).toBeVisible();
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, hasTouch: true, isMobile: true });

    test("every state fits a phone and stays easy to tap", async ({ page }) => {
      const { section, toggle } = await openSection(page);
      await expect(section).toHaveAttribute("lang", locale);
      // The title keeps a readable width next to the button.
      expect((await section.getByRole("heading").first().boundingBox())!.width).toBeGreaterThan(150);
      await toggle.tap();
      await expectFits(page);
      for (const button of await section.locator('[id$="-panel"] button').all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await section.getByTestId("revisit-snooze").tap();
      await expect(section).toHaveAttribute("data-status", "paused");
      await expectFits(page);
      await section.getByTestId("revisit-review").tap();
      await expect(section).toHaveAttribute("data-status", "upcoming");
      await expectFits(page);
    });
  });
}
