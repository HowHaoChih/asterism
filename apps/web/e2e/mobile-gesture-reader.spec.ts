import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname === "127.0.0.1") {
      if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
      return route.continue();
    }
    if (hostname === "api.github.com") return route.fulfill({ json: [] });
    return route.abort();
  });
  await page.addInitScript(() => localStorage.setItem("asterism_ui_language", "en"));
});

const rows = (page: Page) => page.getByTestId("repo-row");
const rowOf = (page: Page, name: string) => page.locator(`li[data-repo="${name}"]`);
const indicator = (page: Page) => page.getByTestId("pull-refresh-indicator");

async function touch(session: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) {
  await session.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  });
}

async function pointInRow(row: Locator) {
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

async function noHorizontalOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const main = document.querySelector("main")!;
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main.scrollWidth - main.clientWidth,
    );
  })).toBeLessThanOrEqual(1);
}

test.describe("390px with touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const [theme, reducedMotion] of [["light", "no-preference"], ["dark", "reduce"]] as const) {
    test(`${theme} swipe hints, decisions, undo and overflow`, async ({ page, context }) => {
      await page.emulateMedia({ reducedMotion });
      await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const session = await context.newCDPSession(page);
      const row = rows(page).first();
      await expect(row).toBeVisible();
      const name = (await row.getAttribute("data-repo"))!;
      const item = rowOf(page, name);
      const { x, y } = await pointInRow(item);

      await touch(session, "touchStart", x, y);
      await touch(session, "touchMove", x + 45, y + 2);
      await expect(item).toHaveAttribute("data-swipe", "keep");
      await touch(session, "touchEnd");
      await expect(item).toBeVisible();
      await expect(item).not.toHaveAttribute("data-swipe");

      await touch(session, "touchStart", x, y);
      await touch(session, "touchMove", x + 105, y + 2);
      await expect(item.locator(".explore-swipe-hint")).toHaveText("Keep");
      await expect(item).toHaveAttribute("data-swipe-ready", "true");
      if (reducedMotion === "reduce") {
        await expect(item.locator(".explore-swipe-content")).toHaveCSS("transform", "none");
      }
      await noHorizontalOverflow(page);
      await expect(indicator(page)).toHaveCount(0);
      await touch(session, "touchEnd");
      await expect(item).toHaveCount(0);
      await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
      await page.keyboard.press("z");
      await expect(item).toBeVisible();

      const next = await pointInRow(item);
      await touch(session, "touchStart", next.x, next.y);
      await touch(session, "touchMove", next.x - 105, next.y + 2);
      await expect(item.locator(".explore-swipe-hint")).toHaveText("Skip");
      await touch(session, "touchEnd");
      await expect(item).toHaveCount(0);
      await noHorizontalOverflow(page);
    });
  }

  test("downward pull commits only at the top and after the release threshold", async ({ page, context }) => {
    let unblock!: () => void;
    const held = new Promise<void>((resolve) => { unblock = resolve; });
    let requests = 0;
    await page.route("https://api.github.com/**", async (route) => {
      requests++;
      await held;
      await route.fulfill({ json: [] });
    });
    await page.goto("/");
    await expect(rows(page).first()).toBeVisible();
    const session = await context.newCDPSession(page);
    const main = page.locator("main");
    const y = Math.round((await main.boundingBox())!.y + 22);

    await main.evaluate((el) => { el.scrollTop = 220; });
    await touch(session, "touchStart", 110, y);
    await touch(session, "touchMove", 110, y + 95);
    await touch(session, "touchEnd");
    await expect(indicator(page)).toHaveCount(0);
    expect(requests).toBe(0);

    await main.evaluate((el) => { el.scrollTop = 0; });
    await touch(session, "touchStart", 110, y);
    await touch(session, "touchMove", 112, y + 34);
    await expect(indicator(page)).toHaveText("Pull to sync");
    await touch(session, "touchEnd");
    await expect(indicator(page)).toHaveCount(0);
    expect(requests).toBe(0);

    await touch(session, "touchStart", 110, y);
    await touch(session, "touchMove", 112, y + 95);
    await expect(indicator(page)).toHaveText("Release to sync");
    await touch(session, "touchEnd");
    try {
      await expect(indicator(page)).toHaveText("Syncing…");
      await expect.poll(() => requests).toBeGreaterThan(0);
    } finally {
      unblock();
    }
    await expect(indicator(page)).toHaveCount(0);
  });

  test("weekly brief and JSON backup reach the mobile share API", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        userAgent: { value: "Android" },
        canShare: { value: ({ files }: ShareData) => files?.[0]?.type === "application/json" },
        share: {
          value: async ({ text, files }: ShareData) => {
            sessionStorage.setItem("e2e:shared", text ?? files?.[0]?.name ?? "");
          },
        },
      });
    });
    await page.goto("/");
    await page.getByTestId("open-weekly-digest").click();
    const digest = page.getByTestId("weekly-digest");
    await digest.getByRole("button", { name: "Share Markdown" }).click();
    await expect(digest.getByRole("status").filter({ hasText: "Shared" })).toBeAttached();
    expect(await page.evaluate(() => sessionStorage.getItem("e2e:shared"))).toMatch(/^#/);
    await digest.getByRole("button", { name: "Close", exact: true }).click();

    await page.getByTestId("nav-settings-mobile").click();
    await page.getByTestId("settings-mobile-data").click();
    await page.getByRole("button", { name: "Share or export JSON backup" }).click();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("e2e:shared")))
      .toMatch(/^asterism-backup-\d{4}-\d{2}-\d{2}\.json$/);
    await noHorizontalOverflow(page);
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`1440px ${theme} retains mouse and keyboard triage without overflow`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((value) => localStorage.setItem("asterism_theme", value), theme);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const row = rows(page).first();
    await expect(row).toBeVisible();
    const name = (await row.getAttribute("data-repo"))!;
    const item = rowOf(page, name);
    await item.scrollIntoViewIfNeeded();
    const bounds = (await item.boundingBox())!;
    const x = bounds.x + 8;
    const y = bounds.y + bounds.height - 4;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 110, y, { steps: 5 });
    await page.mouse.up();
    await expect(item).toBeVisible();
    await expect(item).not.toHaveAttribute("data-swipe");
    await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
    await noHorizontalOverflow(page);

    await page.keyboard.press("j");
    await page.keyboard.press("k");
    const selected = page.locator('li[data-repo][data-selected="true"]');
    const picked = (await selected.getAttribute("data-repo"))!;
    await page.keyboard.press("s");
    await expect(rowOf(page, picked)).toHaveCount(0);
    await page.keyboard.press("z");
    await expect(rowOf(page, picked)).toBeVisible();
    await page.keyboard.press("x");
    await expect(rowOf(page, picked)).toHaveCount(0);
  });
}
