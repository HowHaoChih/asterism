import { expect, test, type Locator, type Page } from "@playwright/test";
import { MIXED_INPUT, openMixed, type MixedInput } from "./support/mixedInput";

const markers = (page: Page) =>
  page.evaluate(() => (history.state as { asterismBack?: number } | null)?.asterismBack ?? 0);

test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => {
    const { hostname, pathname } = new URL(route.request().url());
    if (hostname !== "127.0.0.1") return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

for (const viewport of [{ width: 390, height: 844 }, { width: 412, height: 915 }]) {
  test.describe(`${viewport.width}px touch`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test("back closes a Library menu before leaving the view", async ({ page }) => {
      await page.goto("/");
      const library = page.getByTestId("nav-library-mobile");
      await library.tap();
      const trigger = page.getByTestId("library-export");
      await trigger.tap();
      const menu = page.locator(".library-popover-sheet");
      await expect(menu).toBeFocused();
      await expect(menu).toBeInViewport({ ratio: 1 });
      const tabbar = await page.getByTestId("shell-tabbar").boundingBox();
      const sheet = await menu.boundingBox();
      expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(tabbar!.y);
      const last = menu.locator(".library-menu-item").last();
      await last.scrollIntoViewIfNeeded();
      expect((await last.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(last).toBeInViewport();
      await expect.poll(() => markers(page)).toBe(2);

      await page.goBack();
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(library).toHaveAttribute("aria-current", "page");
      await expect.poll(() => markers(page)).toBe(1);
      await page.goBack();
      await expect(page.getByTestId("nav-explore-mobile")).toHaveAttribute("aria-current", "page");
      await expect.poll(() => markers(page)).toBe(0);
    });

    test("native back closes Add Person and preserves its draft and opener", async ({ page }) => {
      await page.goto("/");
      const people = page.getByTestId("nav-people-mobile");
      await people.tap();
      const trigger = page.getByTestId("people-add");
      await trigger.tap();
      const form = page.getByTestId("people-add-popover");
      const fields = form.getByRole("textbox");
      await expect(fields.first()).toBeFocused();
      await fields.first().fill("fixture-person");
      await fields.last().fill("Draft note");
      await expect.poll(() => markers(page)).toBe(2);
      expect(await page.evaluate(() => window.asterismDispatchBack?.())).toBe(true);
      await expect(form).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(people).toHaveAttribute("aria-current", "page");
      await expect.poll(() => markers(page)).toBe(1);

      await trigger.tap();
      await expect(fields.first()).toHaveValue("fixture-person");
      await expect(fields.last()).toHaveValue("Draft note");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect.poll(() => markers(page)).toBe(1);
    });

    test("native external link failure is private and retry is explicit", async ({ page }) => {
      await page.addInitScript(() => {
        let attempts = 0;
        Object.assign(window, {
          __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
          __TAURI_INTERNALS__: {
            transformCallback: () => 0,
            invoke: async (command: string, args: { url?: string } = {}) => {
              if (command !== "desktop_open_external_url") return null;
              document.documentElement.dataset.openerAttempts = String(++attempts);
              if (attempts === 1) throw new Error(`Could not launch ${args.url}`);
              return null;
            },
          },
        });
      });
      const messages: string[] = [];
      page.on("console", (message) => messages.push(message.text()));
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      const url = page.url();
      const fixture = "mock-link-query-value";
      await page.evaluate((value) => {
        const anchor = document.createElement("a");
        anchor.href = `https://example.invalid/?mock=${value}`;
        anchor.textContent = "Synthetic external link";
        document.querySelector("main")!.prepend(anchor);
        anchor.focus();
        anchor.click();
        anchor.click();
      }, fixture);
      const notice = page.getByRole("alertdialog");
      await expect(notice).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-opener-attempts", "1");
      await expect(notice).not.toContainText(fixture);
      await notice.getByRole("button", { name: "重試", exact: true }).tap();
      await expect(notice).toBeHidden();
      await expect(page.getByRole("link", { name: "Synthetic external link" })).toBeFocused();
      await expect(page.locator("html")).toHaveAttribute("data-opener-attempts", "2");
      expect(messages.join("\n")).not.toContain(fixture);
      expect(page.url()).toBe(url);
      await expect.poll(() => markers(page)).toBe(0);
    });

    test("weekly digest and radar fill the phone and return focus", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByTestId("repo-row").first()).toBeVisible();
      for (const [triggerId, dialogId] of [
        ["open-weekly-digest", "weekly-digest"],
        ["open-contribution-radar", "contribution-radar-dialog"],
      ]) {
        const opener = page.getByTestId(triggerId);
        const overflow = !(await opener.isVisible());
        if (overflow) {
          await page.getByTestId("explore-more-button").tap();
          await expect.poll(() => markers(page)).toBe(1);
        }
        await opener.tap();
        const dialog = page.getByTestId(dialogId);
        await expect(dialog).toBeVisible();
        // The entrance animation briefly scales the box. Measure its settled size.
        await expect.poll(async () => {
          const bounds = await dialog.boundingBox();
          return bounds && {
            width: Math.round(bounds.width),
            height: Math.round(bounds.height),
          };
        }).toEqual(viewport);
        await expect.poll(() => markers(page)).toBe(overflow ? 2 : 1);
        expect(await page.evaluate(() => window.asterismDispatchBack?.())).toBe(true);
        await expect(dialog).toBeHidden();
        await expect(opener).toBeFocused();
        if (overflow) {
          await expect.poll(() => markers(page)).toBe(1);
          await page.goBack();
        }
        await expect.poll(() => markers(page)).toBe(0);
      }
    });

    test("a curator sheet closes before the reader underneath it", async ({ page }) => {
      await page.goto("/");
      const preview = page.getByTestId("repo-row").locator("[data-row-open]").first();
      await preview.tap();
      const reader = page.getByTestId("triage-drawer");
      const trigger = reader.getByTestId("drawer-starred-by").locator('[aria-haspopup="dialog"]').first();
      await trigger.tap();
      const sheet = page.getByTestId("curator-card");
      await expect(sheet).toHaveAttribute("aria-modal", "true");
      await expect(sheet).toBeInViewport({ ratio: 1 });
      await expect.poll(() => markers(page)).toBe(2);
      await page.goBack();
      await expect(sheet).toBeHidden();
      await expect(reader).toBeVisible();
      await expect(trigger).toBeFocused();
      await expect.poll(() => markers(page)).toBe(1);
    });
  });
}

test.describe("844px touch, on its side", () => {
  test.use({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });

  test("a curator card closes with one step back, alone or over the reader", async ({ page }) => {
    await page.goto("/");
    const row = page.getByTestId("repo-row").first();
    const card = page.getByTestId("curator-card");
    await row.locator('[aria-haspopup="dialog"]').last().tap();
    await expect(card).toBeVisible();
    await expect.poll(() => markers(page)).toBe(1);
    await page.goBack();
    await expect(card).toBeHidden();
    await expect(row).toBeVisible();
    await expect.poll(() => markers(page)).toBe(0);

    await row.locator("[data-row-open]").tap();
    const reader = page.getByTestId("triage-drawer");
    await reader.getByTestId("drawer-starred-by").locator('[aria-haspopup="dialog"]').first().tap();
    await expect(card).toBeVisible();
    await expect.poll(() => markers(page)).toBe(2);
    // The entry point of the Android back key.
    await page.evaluate(() => window.asterismDispatchBack!());
    await expect(card).toBeHidden();
    await expect(reader).toBeVisible();
    await expect.poll(() => markers(page)).toBe(1);
  });
});

/**
 * A card opened by a finger is a layer of its own, wherever the focus went inside it: back closes
 * it alone and leads to what opened it, first in the list and then over the reader.
 */
async function expectBackClosesCard(page: Page, tap: (target: Locator) => Promise<void>) {
  const row = page.getByTestId("repo-row").nth(1);
  const card = page.getByTestId("curator-card");
  const reader = page.getByTestId("triage-drawer");
  const inRow = row.locator('[aria-haspopup="dialog"]').last();
  await expect(row).toBeVisible();
  await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  for (const back of [() => page.goBack(), () => page.evaluate(() => window.asterismDispatchBack!())]) {
    for (const paged of [false, true]) {
      await tap(inRow);
      await expect(card).toBeVisible();
      await expect.poll(() => markers(page)).toBe(1);
      if (paged) {
        const pager = card.getByTestId("curator-pager");
        const next = pager.getByRole("button").last();
        const before = await pager.innerText();
        await tap(next);
        await expect(pager).not.toHaveText(before);
        await expect(next).toBeFocused();
      }
      await back();
      await expect(card).toHaveCount(0);
      await expect(inRow).toBeFocused();
      await expect(reader).toHaveCount(0);
      await expect.poll(() => markers(page)).toBe(0);
    }
  }

  await tap(row.locator("[data-row-open]"));
  await expect(reader).toBeVisible();
  const person = reader.getByTestId("drawer-starred-by").locator('[aria-haspopup="dialog"]').first();
  await person.scrollIntoViewIfNeeded();
  await tap(person);
  await expect(card).toBeVisible();
  await expect.poll(() => markers(page)).toBe(2);
  await card.locator("button, a[href]").first().focus();
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(reader).toBeVisible();
  await expect(person).toBeFocused();
  await expect.poll(() => markers(page)).toBe(1);
  await page.goBack();
  await expect(reader).toHaveCount(0);
  await expect.poll(() => markers(page)).toBe(0);
  await expect(row).toBeVisible();
}

for (const [width, height] of [[844, 390], [1024, 768]] as const) {
  test.describe(`${width}px touch only`, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });

    test("back closes a curator card from its paging keys and returns to the pictures", async ({ page }) => {
      await page.goto("/");
      await expectBackClosesCard(page, (target) => target.tap());
    });
  });
}

for (const device of Object.keys(MIXED_INPUT) as MixedInput[]) {
  for (const width of [844, 1024]) {
    test(`${device} at ${width}px: back closes what a finger opened, not what the mouse passes`, async ({
      playwright,
      baseURL,
    }) => {
      const { browser, page, tap } = await openMixed(playwright, device, { baseURL: baseURL!, width });
      try {
        await page.goto("/");
        await expectBackClosesCard(page, async (target) => {
          await expect(target).toBeVisible();
          const box = (await target.boundingBox())!;
          await tap(box.x + box.width / 2, box.y + box.height / 2);
        });

        // The mouse and the keyboard open the same card without a step in the history.
        const trigger = page.getByTestId("repo-row").nth(1).locator('[aria-haspopup="dialog"]').last();
        const card = page.getByTestId("curator-card");
        await page.mouse.move(5, 5);
        await trigger.click();
        await expect(card).toBeVisible();
        expect(await markers(page)).toBe(0);
        await page.keyboard.press("Escape");
        await expect(card).toHaveCount(0);
        // A finger that went on to scroll leaves its press behind, but no tap.
        await trigger.dispatchEvent("pointerdown", { pointerType: "touch" });
        await trigger.press("Enter");
        await expect(card).toBeVisible();
        expect(await markers(page)).toBe(0);
        await page.keyboard.press("Escape");
        await expect(card).toHaveCount(0);
      } finally {
        await browser.close();
      }
    });
  }
}

for (const width of [1440, 2560]) {
  test(`a curator card under the mouse is no step in the history at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.getByTestId("repo-row").first().locator('[aria-haspopup="dialog"]').last().click();
    await expect(page.getByTestId("curator-card")).toBeVisible();
    expect(await markers(page)).toBe(0);
  });
}

test("desktop keyboard opens the anchored Library menu and Escape restores focus", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-library").click();
  const trigger = page.getByTestId("library-export");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator(".library-popover");
  await expect(menu).toBeVisible();
  await expect(menu).toHaveCSS("position", "absolute");
  await page.keyboard.press("Tab");
  expect(await menu.evaluate((panel) => panel.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(() => markers(page)).toBe(1);
});
