import { expect, test, type Page } from "@playwright/test";

/** The manifest matcher in the drawer, on desktop and phone, in both themes and all languages, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
/** No hyphen or dot, so nothing but the style sheet lets the browser break the line. */
const LONG = "d".repeat(140);

/** Opens the drawer from the library, whose projects are what a manifest is matched with. */
async function openSection(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
  await page.goto("/");
  const phone = page.viewportSize()!.width < 640;
  await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").click();
  await page.locator(".library-row-name").first().click();
  const drawer = page.getByTestId("triage-drawer");
  const section = drawer.getByTestId("stack-manifest-section");
  await section.scrollIntoViewIfNeeded();
  return { drawer, section, toggle: section.getByTestId("stack-manifest-toggle") };
}

/** Neither the page nor the frame scrolls sideways, and nothing in the frame leaves it. */
async function expectFits(page: Page, testId: string) {
  const wide = await page.getByTestId(testId).evaluate(async (frame) => {
    const drawer = document.querySelector('[data-testid="triage-drawer"]')!;
    await Promise.all(
      [...drawer.getAnimations(), ...frame.getAnimations()].map((animation) => animation.finished),
    );
    const { left, right } = frame.getBoundingClientRect();
    return {
      scroll: Math.max(
        ...[document.documentElement, drawer, frame, ...frame.querySelectorAll(".overflow-y-auto")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      ),
      outside: [...frame.querySelectorAll("*")]
        .filter((el) => {
          if (el.getClientRects().length === 0) return false; // hidden while folded
          const box = el.getBoundingClientRect();
          return box.left < left - 0.5 || box.right > right + 0.5;
        })
        .map((el) => el.outerHTML.slice(0, 120)),
    };
  });
  expect(wide, testId).toEqual({ scroll: 0, outside: [] });
}

const goMod = (...modules: string[]) => ({
  name: "go.mod",
  mimeType: "text/plain",
  buffer: Buffer.from(`module demo\n\nrequire (\n${modules.map((m) => `  ${m} v1.0.0\n`).join("")})\n`),
});

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme });

      test("a manifest is matched from the keyboard and a match opens in the drawer", async ({ page }) => {
        const { drawer, section, toggle } = await openSection(page);
        const name = (await drawer.getAttribute("data-repo"))!;
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expectFits(page, "stack-manifest-section");

        await toggle.focus();
        await page.keyboard.press("Enter");
        await expect(section.getByTestId("stack-manifest-scope")).toBeVisible();
        await expectFits(page, "stack-manifest-section");
        await page.keyboard.press("Tab");
        const pick = section.getByTestId("stack-manifest-pick");
        await expect(pick).toBeFocused();
        await page.keyboard.press("Enter");
        const dialog = page.getByTestId("stack-manifest-modal");
        await expect(dialog).toBeVisible();

        // The file input is visually hidden, so its label shows the focus.
        const file = dialog.getByTestId("stack-manifest-file");
        await dialog.getByTestId("stack-manifest-paste").focus();
        await page.keyboard.press("Tab");
        await expect(file).toBeFocused();
        const label = dialog.locator(`label[for="${await file.getAttribute("id")}"]`);
        await expect(label).toHaveCSS("outline-style", "solid");
        await expect(label).toHaveCSS("outline-width", "2px");

        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(pick).toBeFocused();

        // Another project of the library, next to one that nobody tracks. Nothing is sent anywhere.
        const tracked = (await page.locator(".library-row").nth(1).getAttribute("data-repo"))!;
        await page.keyboard.press("Enter");
        const requests: string[] = [];
        page.on("request", (request) => requests.push(request.url()));
        await file.setInputFiles(goMod(`github.com/${tracked}`, `example.com/${LONG}`));
        await expect(dialog.getByTestId("stack-manifest-coverage-value")).toHaveText("50%");
        expect(requests).toEqual([]);
        await expectFits(page, "stack-manifest-modal");
        await dialog.getByTestId("stack-manifest-tab-untracked").click();
        await expect(dialog.getByRole("listitem").filter({ hasText: LONG })).toBeVisible();
        await expect(dialog.getByTestId("stack-manifest-search-untracked")).toHaveCount(0);
        await expectFits(page, "stack-manifest-modal");

        await dialog.getByTestId("stack-manifest-tab-matched").click();
        await dialog.getByTestId("stack-manifest-open-repo").focus();
        await page.keyboard.press("Enter");
        await expect(dialog).toHaveCount(0);
        await expect(drawer).toHaveAttribute("data-repo", tracked);
        await drawer.getByTestId("drawer-back").click();
        await expect(drawer).toHaveAttribute("data-repo", name);
      });
    });
  }
}

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale });

    test("the longest texts stay inside the screen", async ({ page }) => {
      const { section, toggle } = await openSection(page);
      await expect(section).toHaveAttribute("lang", locale);
      // The title keeps a readable width next to the button.
      expect((await section.getByRole("heading").boundingBox())!.width).toBeGreaterThan(200);
      await toggle.click();
      await expectFits(page, "stack-manifest-section");
      await section.getByTestId("stack-manifest-pick").click();
      const dialog = page.getByTestId("stack-manifest-modal");
      await dialog.getByTestId("stack-manifest-file").setInputFiles(goMod(`example.com/${LONG}`));
      await expect(dialog.getByTestId("stack-manifest-summary")).toBeVisible();
      await expectFits(page, "stack-manifest-modal");
    });
  });
}
