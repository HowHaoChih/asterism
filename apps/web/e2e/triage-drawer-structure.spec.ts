import { expect, test, type Page } from "@playwright/test";

// Route-based network controls must see requests before an offline cache can serve them.
test.use({ serviceWorkers: "block" });

/** The section index, the groups and the folding sections of the drawer, offline. */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const GROUPS = ["overview", "context", "health", "decision", "practice", "sources"];
const TOGGLES = ["vitality", "posture", "scorecard", "revisit", "blueprint", "stack-manifest", "release-notes"];

async function blockNetwork(page: Page) {
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url) || LOCAL_HOSTS.includes(new URL(url).hostname)) {
      return route.continue();
    }
    return route.abort();
  });
}

async function openDrawer(page: Page) {
  await blockNetwork(page);
  await page.goto("/");
  await page.locator("[data-row-open]").first().click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer.getByTestId("stack-manifest-section")).toBeVisible();
  await expect(drawer.getByTestId("drawer-similar")).toBeVisible();
  await drawer.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  return drawer;
}

/** Vertical room between the sticky head and the sticky footer. */
const readRoom = (page: Page) =>
  page.evaluate(() => ({
    top: document.querySelector(".drawer-head")!.getBoundingClientRect().bottom,
    bottom: document.querySelector('[data-testid="drawer-footer"]')!.getBoundingClientRect().top,
  }));

for (const width of [1440, 390]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height: 900 }, colorScheme, locale: "en" });

      test("the index stays in view, jumps to every group and follows the reader", async ({ page }) => {
        const drawer = await openDrawer(page);
        const link = (id: string) => drawer.getByTestId(`drawer-nav-${id}`);
        await expect(link("overview")).toHaveAttribute("aria-current", "true");

        // From the keyboard a jump is instant, and the focus arrives with it.
        await link("overview").focus();
        for (const id of GROUPS.slice(1)) {
          await link(id).focus();
          await page.keyboard.press("Enter");
          const group = drawer.locator(`[data-drawer-group="${id}"]`);
          await expect(group).toBeFocused();
          await expect(drawer.locator("[aria-current]")).toHaveCount(1);
          await expect(link(id)).toHaveAttribute("aria-current", "true");
          await expect(link(id)).toBeInViewport({ ratio: 0.99 });
          const room = await readRoom(page);
          const top = (await group.boundingBox())!.y;
          expect(top, id).toBeGreaterThanOrEqual(room.top);
          expect(top, id).toBeLessThan(room.bottom);
        }

        // Reading on moves the mark, and the top belongs to the brief.
        await drawer.hover();
        await page.mouse.wheel(0, -20_000);
        await expect(link("overview")).toHaveAttribute("aria-current", "true");
        await link("health").click();
        await expect(link("health")).toHaveAttribute("aria-current", "true");
        await expect
          .poll(async () => {
            const { top } = await readRoom(page);
            return Math.round((await drawer.locator('[data-drawer-group="health"]').boundingBox())!.y - top);
          })
          .toBeLessThanOrEqual(24);
      });

      test("nothing that takes the focus hides under the head or the footer", async ({ page }) => {
        const drawer = await openDrawer(page);
        for (const id of ["revisit", "blueprint"]) await drawer.getByTestId(`${id}-toggle`).click();
        await drawer.locator('[data-drawer-group="overview"]').focus();
        const seen = new Set<string>();
        for (let step = 0; step < 60; step++) {
          await page.keyboard.press("Tab");
          const at = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement;
            if (el.closest('[data-testid="drawer-footer"]')) return null;
            const box = el.getBoundingClientRect();
            return {
              id: el.dataset.testid ?? el.textContent!.slice(0, 40),
              top: box.top,
              bottom: box.bottom,
              ring:
                getComputedStyle(el).outlineStyle !== "none" ||
                getComputedStyle(el, "::after").outlineStyle !== "none",
            };
          });
          if (!at) break;
          const room = await readRoom(page);
          expect(at.top, at.id).toBeGreaterThanOrEqual(room.top - 0.5);
          expect(at.bottom, at.id).toBeLessThanOrEqual(room.bottom + 0.5);
          expect(at.ring, `${at.id} shows its focus`).toBe(true);
          seen.add(at.id);
        }
        for (const id of TOGGLES) expect(seen).toContain(`${id}-toggle`);
        expect(seen).toContain("drawer-readme-toggle");
      });
    });
  }
}

test("a click anywhere on a header folds its section", async ({ page }) => {
  const drawer = await openDrawer(page);
  for (const id of TOGGLES) {
    const toggle = drawer.getByTestId(`${id}-toggle`);
    const title = drawer.locator(".drawer-section-head", { has: page.getByTestId(`${id}-toggle`) }).getByRole("heading");
    await title.scrollIntoViewIfNeeded();
    const box = (await title.boundingBox())!;
    await page.mouse.click(box.x + 4, box.y + box.height / 2);
    await expect(toggle, id).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle, id).toHaveAttribute("aria-expanded", "false");
  }
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("sections open and the index jumps without moving", async ({ page }) => {
    const drawer = await openDrawer(page);
    await drawer.getByTestId("vitality-toggle").click();
    const body = drawer.getByTestId("vitality-details");
    await expect(body).toBeVisible();
    await expect(body).toHaveCSS("animation-name", "none");
    await expect(drawer.getByTestId("vitality-toggle").locator("svg")).toHaveCSS("transition-duration", "0s");

    // Measured in the same task as the click: a glide would not have arrived yet.
    const offset = await drawer.evaluate((el) => {
      el.querySelector<HTMLElement>('[data-testid="drawer-nav-decision"]')!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 }),
      );
      const head = el.querySelector(".drawer-head")!.getBoundingClientRect().bottom;
      return el.querySelector('[data-drawer-group="decision"]')!.getBoundingClientRect().top - head;
    });
    expect(offset).toBeGreaterThanOrEqual(0);
    expect(offset).toBeLessThanOrEqual(24);
  });
});

test("sections that load late take the place that was kept for them", async ({ page }) => {
  await blockNetwork(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  // Source files on the dev server, chunks in the production build.
  await page.route(/\/src\/components\/\w+Section\.tsx|\/assets\/\w+Section-[\w-]+\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto("/");
  await page.locator("[data-row-open]").first().click();
  const drawer = page.getByTestId("triage-drawer");
  await expect(drawer.getByTestId("drawer-similar")).toBeVisible();
  await expect(drawer.locator("[data-section-placeholder]")).toHaveCount(TOGGLES.length);
  const tops = () =>
    drawer.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>("[data-drawer-group]")].map(
        (group) => group.getBoundingClientRect().top + el.scrollTop,
      ),
    );
  const before = await tops();
  release();
  await expect(drawer.locator("[data-section-placeholder]")).toHaveCount(0);
  const after = await tops();
  expect(after).toHaveLength(GROUPS.length);
  // A line of text more or less, depending on the font.
  for (const [index, top] of after.entries()) expect(Math.abs(top - before[index])).toBeLessThanOrEqual(24);
});

for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
  test.describe(`390px ${locale}`, () => {
    test.use({ viewport: { width: 390, height: 844 }, locale, hasTouch: true, isMobile: true });

    test("the index and every section are easy to tap and nothing scrolls sideways", async ({ page }) => {
      const drawer = await openDrawer(page);
      for (const id of GROUPS) {
        const box = (await drawer.getByTestId(`drawer-nav-${id}`).boundingBox())!;
        expect(box.height, id).toBeGreaterThanOrEqual(44);
      }
      for (const id of TOGGLES) {
        const toggle = drawer.getByTestId(`${id}-toggle`);
        const box = (await toggle.boundingBox())!;
        expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(44);
        await toggle.tap();
        await expect(toggle, id).toHaveAttribute("aria-expanded", "true");
      }
      await drawer.getByTestId("drawer-nav-sources").tap();
      await expect(drawer.getByTestId("drawer-nav-sources")).toHaveAttribute("aria-current", "true");
      await expect(drawer.getByTestId("drawer-nav-sources")).toBeInViewport({ ratio: 0.99 });
      expect(await drawer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      const text = (await drawer.getByTestId("drawer-section-nav").innerText()).trim();
      expect(text.split(/\s*\n\s*/)).toHaveLength(GROUPS.length);
    });
  });
}
