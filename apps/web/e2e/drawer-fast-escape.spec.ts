import { expect, test, type Page } from "@playwright/test";
import { settle } from "./support/settle";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== "127.0.0.1") return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

async function openManifest(page: Page, tracked: string) {
  await page.getByTestId("library-match-stack").click();
  const stack = page.getByTestId("stack-manifest-modal");
  await stack.getByTestId("stack-manifest-paste").fill(`module demo\n\nrequire github.com/${tracked} v1.0.0\n`);
  await stack.getByTestId("stack-manifest-analyze").click();
  return stack.getByTestId("stack-manifest-open-repo").first();
}

for (const width of [390, 1440]) {
  for (const reducedMotion of ["no-preference", "reduce"] as const) {
    test(`Escape after a stack handoff with a stationary pointer at ${width}px (${reducedMotion})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion, colorScheme: "light" });
      await page.clock.install();
      await page.goto("/");
      await page.getByTestId(width < 640 ? "nav-library-mobile" : "nav-library").click();
      const row = page.locator(".library-row").first();
      const tracked = (await row.getAttribute("data-repo"))!;
      const drawer = page.getByTestId("triage-drawer");
      const trigger = drawer.getByTestId("drawer-starred-by").locator('[aria-haspopup="dialog"]').first();
      const card = drawer.getByTestId("curator-card");
      // Measure where the preview trigger will land after the stack dialog hands off to the drawer.
      const first = await openManifest(page, tracked);
      await first.press("Enter");
      await expect(drawer).toHaveAttribute("data-repo", tracked);
      await settle(page);
      const box = (await trigger.boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);

      const opener = await openManifest(page, tracked);
      await page.evaluate(() => {
        const markBoundary = (event: MouseEvent) => {
          const target = event.target as Element;
          if (!target.closest('[data-testid="drawer-starred-by"] [aria-haspopup="dialog"]')) return;
          document.documentElement.dataset.previewBoundarySeen = "true";
          document.removeEventListener("mouseover", markBoundary);
        };
        document.addEventListener("mouseover", markBoundary);
      });
      await page.mouse.move(point.x, point.y);
      await opener.press("Enter");
      await expect(drawer).toBeFocused();
      await expect(page.locator("html")).toHaveAttribute("data-preview-boundary-seen", "true");
      // Advance the 180 ms preview timer in the browser clock after the boundary event.
      await page.clock.runFor(180);
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(row.locator(":focus")).toHaveCount(1);

      const reopen = await openManifest(page, tracked);
      await reopen.press("Enter");
      await expect(drawer).toBeFocused();
      await trigger.hover();
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await expect(drawer).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await expect(row.locator(":focus")).toHaveCount(1);
    });
  }
}
