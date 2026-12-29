import { expect, test, type Locator, type Page } from "@playwright/test";
import { checkPhoneSettingsTargets } from "./settings-phone-checks";

/**
 * The phone shell every view builds on: five tabs with search in the middle, the three shapes of
 * a dialog, the toast, and no keycaps for a finger. Measured on the rendered page, fully offline.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const TARGET = 43.99;
const PHONES = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
];
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

const tab = (page: Page, view: string) => page.getByTestId(`nav-${view}-mobile`);
const search = (page: Page) => page.getByTestId("open-command-palette-mobile");
const palette = (page: Page) => page.getByTestId("command-palette");
const scrollTop = (page: Page) => page.locator("main").evaluate((el) => el.scrollTop);

/** The box once entrance animations are over. */
async function settledBox(locator: Locator) {
  await expect(locator).toBeVisible();
  await locator.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
  return (await locator.boundingBox())!;
}

/** Chromium cannot emulate env(), so the variables stand in for a notch and a gesture bar. */
const setInsets = (page: Page) =>
  page.evaluate(() => {
    document.documentElement.style.setProperty("--safe-top", "47px");
    document.documentElement.style.setProperty("--safe-bottom", "34px");
  });

async function openSafetyConfirm(page: Page) {
  // Applying a pack over the demo replaces it, so the app asks first.
  await page.getByTestId("coldstart-pack-ai-infra").getByRole("button", { name: "套用此組合" }).click();
  const dialog = page.getByTestId("safety-confirm-dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test("a key pressed the moment the list appears is not lost", async ({ page }) => {
  await page.addInitScript(() => {
    // Runs right after the list enters the document, before the browser can paint it.
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="repo-row"]')) return;
      observer.disconnect();
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    }).observe(document, { childList: true, subtree: true });
  });
  await openApp(page);
  await expect(page.getByTestId("triage-drawer")).toBeVisible();
});

test("Escape pressed the moment a drawer appears closes it", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    // Runs right after the drawer enters the document, before the browser can paint it.
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[data-testid="triage-drawer"]')) return;
      observer.disconnect();
      document.documentElement.dataset.drawerSeen = "true";
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    }).observe(document, { childList: true, subtree: true });
  });
  await page.locator("[data-row-open]").first().click();
  await expect(page.locator("html")).toHaveAttribute("data-drawer-seen", "true");
  await expect(page.getByTestId("triage-drawer")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const viewport of PHONES) {
    test.describe(`${viewport.width}px ${colorScheme}`, () => {
      test.use({ viewport, colorScheme, isMobile: true, hasTouch: true });

      test("the page starts at the top edge and five tabs hold the bottom", async ({ page }) => {
        await openApp(page);
        const main = (await page.locator("main").boundingBox())!;
        expect(main.y).toBe(0);
        const boxes = await page
          .getByTestId("shell-tabbar")
          .getByRole("button")
          .evaluateAll((els) =>
            els.map((el) => {
              const { x, width, height } = el.getBoundingClientRect();
              return { id: (el as HTMLElement).dataset.testid, x, width, height };
            }),
          );
        expect(boxes.map(({ id }) => id)).toEqual([
          "nav-explore-mobile",
          "nav-library-mobile",
          "open-command-palette-mobile",
          "nav-people-mobile",
          "nav-settings-mobile",
        ]);
        for (const { width, height } of boxes) expect(Math.min(width, height)).toBeGreaterThanOrEqual(TARGET);
        expect(boxes[2].x + boxes[2].width / 2).toBeCloseTo(viewport.width / 2, 0);

        // The bar of the browser goes on with the colour of the page below it.
        const [meta, canvas] = await page.evaluate(() => [
          document.querySelector('meta[name="theme-color"]')!.getAttribute("content"),
          getComputedStyle(document.documentElement).getPropertyValue("--surface-canvas").trim(),
        ]);
        expect(meta).toBe(canvas);
      });

      test("search takes the whole screen and gives the view back as it was", async ({ page }) => {
        await openApp(page);
        await setInsets(page);
        await tab(page, "library").tap();
        await expect(page.locator(".library-row").first()).toBeVisible();
        await page.locator("main").evaluate((el) => el.scrollTo({ top: 240 }));
        const before = await scrollTop(page);
        expect(before).toBeGreaterThan(0);

        const closings = [
          () => page.goBack().then(() => {}),
          () => palette(page).getByRole("button", { name: "關閉命令面板" }).tap(),
          () => page.keyboard.press("Escape"),
        ];
        for (const close of closings) {
          await search(page).tap();
          await expect(palette(page).getByRole("combobox")).toBeFocused();
          await expect(tab(page, "library")).toHaveAttribute("aria-current", "page");
          const box = await settledBox(palette(page).locator(".dialog-surface"));
          expect(box).toEqual({ x: 0, y: 47, width: viewport.width, height: viewport.height - 47 - 34 });
          await close();
          await expect(palette(page)).toHaveCount(0);
          await expect(tab(page, "library")).toHaveAttribute("aria-current", "page");
          expect(await scrollTop(page)).toBe(before);
          // After a tap the focus is on the page, so no ring is left on the tab.
          await expect(page.locator("main")).toBeFocused();
        }

        // From the keyboard the tab keeps its place.
        await search(page).focus();
        await page.keyboard.press("Enter");
        await expect(palette(page)).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(search(page)).toBeFocused();
      });

      test("short tasks come from the bottom edge, with the toast out of their way", async ({ page }) => {
        await openApp(page);
        await setInsets(page);
        await page.getByTestId("repo-row").first().getByRole("button", { name: /^收錄/ }).tap();
        const pill = page.locator(".toast-pill:not([inert])");
        const bar = (await page.getByTestId("shell-tabbar").boundingBox())!;
        const resting = await settledBox(pill);
        expect(resting.y + resting.height).toBeLessThanOrEqual(bar.y - 12);

        await page.keyboard.press("?");
        const sheet = page.getByRole("dialog").locator(".dialog-surface");
        const box = await settledBox(sheet);
        expect(box.x).toBe(0);
        expect(box.width).toBe(viewport.width);
        // The strip of the gesture bar below it is painted, but holds nothing.
        expect(box.y + box.height).toBe(viewport.height - 34);
        await expect(sheet).toHaveCSS("border-bottom-left-radius", "0px");
        const raised = (await pill.boundingBox())!;
        expect(raised.y).toBe(47 + 8);
      });

      test("a decision that cannot be undone waits in the middle for a button", async ({ page }) => {
        await openApp(page);
        await tab(page, "people").tap();
        const dialog = await openSafetyConfirm(page);
        const box = await settledBox(dialog);
        expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThanOrEqual(1);
        expect(box.x).toBeGreaterThanOrEqual(16);

        // A brush of the scrim answers nothing, above or below.
        await page.touchscreen.tap(viewport.width / 2, box.y / 2);
        await page.touchscreen.tap(viewport.width / 2, viewport.height - 40);
        await expect(dialog).toBeVisible();

        const cancel = (await page.getByTestId("safety-confirm-cancel").boundingBox())!;
        const confirm = (await page.getByTestId("safety-confirm-ok").boundingBox())!;
        for (const button of [cancel, confirm]) expect(button.height).toBeGreaterThanOrEqual(48);
        expect(confirm.x - (cancel.x + cancel.width)).toBeGreaterThanOrEqual(12);

        await page.goBack();
        await expect(dialog).toHaveCount(0);
        await expect(tab(page, "people")).toHaveAttribute("aria-current", "page");
      });
    });
  }
}

for (const width of [390, 412, 640, 767]) {
  test.describe(`${width}px Library over the tab bar`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });

    test("selection, its menu and the cleanup each keep clear of the bar and give the focus back", async ({
      page,
    }) => {
      /** Nothing lies over the middle of a control or 21px above and below it. */
      const reachable = (control: Locator) =>
        control.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [-21, 0, 21].every((dy) => {
            const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2 + dy);
            return target !== null && el.contains(target);
          });
        });
      await openApp(page);
      await setInsets(page);
      await tab(page, "library").tap();
      const rows = page.locator("li.library-row");
      await expect(rows.first()).toBeVisible();
      const edge = (await page.getByTestId("shell-tabbar").boundingBox())!.y;

      await page.getByTestId("library-select-mode").tap();
      await rows.locator(".library-row-title").first().tap();
      const batch = page.getByRole("toolbar");
      await expect(batch).toBeInViewport({ ratio: 1 });
      // Also at the end of the list, where the bar is no longer held up by it.
      for (const top of [0, 1e6]) {
        await page.locator("main").evaluate((el, y) => el.scrollTo({ top: y, behavior: "instant" }), top);
        const bar = (await batch.boundingBox())!;
        expect(bar.y + bar.height).toBeLessThanOrEqual(edge);
        expect(bar.x).toBeGreaterThanOrEqual(0);
        expect(bar.x + bar.width).toBeLessThanOrEqual(width);
      }

      const lists = batch.getByRole("button", { name: "加入清單" });
      expect(await reachable(lists)).toBe(true);
      await lists.tap();
      const menu = page.locator(".library-popover-sheet");
      const menuBox = await settledBox(menu);
      expect(Math.round(edge - (menuBox.y + menuBox.height))).toBe(8);
      // One step back for the menu, the next for the selection, and the view stays.
      await page.goBack();
      await expect(menu).toHaveCount(0);
      await expect(lists).toBeFocused();
      await expect(batch).toBeVisible();
      await page.goBack();
      await expect(batch).toHaveCount(0);
      await expect(tab(page, "library")).toHaveAttribute("aria-current", "page");

      await page.locator("main").evaluate((el) => el.scrollTo({ top: 0, behavior: "instant" }));
      const organize = page.getByTestId("library-organize");
      expect(await reachable(organize)).toBe(true);
      await organize.tap();
      const cleanup = page.getByTestId("library-cleanup");
      await cleanup.scrollIntoViewIfNeeded();
      expect(await reachable(cleanup)).toBe(true);
      await cleanup.tap();
      const dialog = page.getByTestId("library-cleanup-dialog");
      const box = await settledBox(dialog);
      expect(box.y).toBeGreaterThanOrEqual(47);
      expect(box.y + box.height).toBeLessThanOrEqual(844 - 34);
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      await page.goBack();
      await expect(dialog).toHaveCount(0);
      await expect(organize).toBeFocused();
      await expect(tab(page, "library")).toHaveAttribute("aria-current", "page");
    });
  });
}

/** The full-page tools: how a finger opens each, and what has the focus once it is closed again. */
const fromSearch = (key: string) => async (page: Page) => {
  await search(page).tap();
  await palette(page).locator(`[data-key="${key}"]`).tap();
  return page.locator("main");
};
const fromExplore = (testId: string) => async (page: Page) => {
  const opener = page.getByTestId(testId);
  if (!(await opener.isVisible())) await page.getByTestId("explore-more-button").tap();
  await opener.tap();
  return opener;
};
const TOOL_PAGES: Record<string, (page: Page) => Promise<Locator>> = {
  "weekly-digest": fromExplore("open-weekly-digest"),
  "contribution-radar-dialog": fromExplore("open-contribution-radar"),
  "curation-habit-studio-modal": fromSearch("habit-studio"),
  "weekly-review-modal": fromSearch("weekly-review"),
  "since-last-visit-modal": fromSearch("since-last-visit"),
  "signal-watchlist-dialog": fromSearch("watchlist"),
  "retrospective-modal": fromSearch("recap"),
  "curator-digest-studio": async (page) => {
    await tab(page, "people").tap();
    await page.getByRole("tab").nth(2).tap();
    const opener = page.getByTestId("open-curator-digest");
    await opener.tap();
    return opener;
  },
  "focus-session-planner-modal": async (page) => {
    await fromSearch("queue")(page);
    const drawer = page.getByTestId("reading-queue-drawer");
    await drawer.getByTestId("reading-queue-add").getByRole("combobox").fill("facebook/react");
    await page.keyboard.press("Enter");
    await expect(drawer.getByTestId("reading-queue-item")).toHaveCount(1);
    const opener = drawer.getByRole("button", { name: "時間盒排程" });
    await opener.tap();
    return opener;
  },
};

for (const viewport of PHONES) {
  test.describe(`${viewport.width}px full-page tools`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    for (const [testId, open] of Object.entries(TOOL_PAGES)) {
      test(`${testId} fills the screen and one step back leaves it`, async ({ page }) => {
        const layers = () =>
          page.evaluate(() => (history.state as { asterismBack?: number } | null)?.asterismBack ?? 0);
        await openApp(page);
        const opener = await open(page);
        const dialog = page.getByTestId(testId);
        await expect(dialog).toBeVisible();
        // Without insets the page is the whole window, with no strip of the view above it.
        const whole = { x: 0, y: 0, ...viewport };
        expect(await settledBox(dialog)).toEqual(whole);
        await setInsets(page);
        await expect
          .poll(() => dialog.boundingBox())
          .toEqual({ ...whole, y: 47, height: viewport.height - 47 - 34 });
        expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);

        const depth = await layers();
        expect(depth).toBeGreaterThan(0);
        await page.goBack();
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();
        await expect.poll(layers).toBe(depth - 1);
      });
    }
  });
}

for (const width of [390, 700]) {
  test.describe(`${width}px page tabs`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });

    test("the first card of Explore starts below the search, which sticks right under the tabs", async ({
      page,
    }) => {
      await openApp(page);
      const chrome = page.locator(".explore-chrome");
      const toolbar = page.locator(".explore-toolbar");
      const gap = async () => {
        const [head, bar] = [(await chrome.boundingBox())!, (await toolbar.boundingBox())!];
        return Math.abs(bar.y - (head.y + head.height));
      };
      expect((await chrome.locator(".page-tabs-row").boundingBox())!.height).toBeGreaterThanOrEqual(TARGET);
      const bar = (await toolbar.boundingBox())!;
      const card = (await page.getByTestId("repo-row").first().boundingBox())!;
      expect(card.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      // Half of the screen is the most the header, the search and notices may take.
      expect(card.y).toBeLessThan(844 / 2);
      await page.locator("main").evaluate((el) => el.scrollTo({ top: 600, behavior: "instant" }));
      expect(await scrollTop(page)).toBeGreaterThan(300);
      expect(await gap()).toBeLessThanOrEqual(0.5);
    });

    test("what sticks below the tabs of People sits right under them", async ({ page }) => {
      await openApp(page);
      await tab(page, "people").tap();
      const chrome = page.locator(".people-chrome");
      const row = chrome.locator(".page-tabs-row");
      await expect(row).toBeVisible();
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(TARGET);
      await page.locator("main").evaluate((el) => el.scrollTo({ top: 400, behavior: "instant" }));
      expect(await scrollTop(page)).toBeGreaterThan(200);
      const { pinned, expected } = await chrome.evaluate((el) => {
        const main = document.querySelector("main")!.getBoundingClientRect().top;
        const token = getComputedStyle(document.querySelector(".people-view")!).getPropertyValue("--people-chrome");
        return { pinned: el.getBoundingClientRect().bottom - main, expected: parseFloat(token) };
      });
      expect(Math.abs(pinned - expected)).toBeLessThanOrEqual(0.5);
    });
  });
}

for (const viewport of PHONES) {
  for (const locale of ["zh-TW", "zh-CN", "en", "ja", "ko"]) {
    test.describe(`${viewport.width}px ${locale}, largest text`, () => {
      test.use({ viewport, locale, isMobile: true, hasTouch: true });

      test("the keys that end the reader stay in one row, whole and free", async ({ page }) => {
        await page.addInitScript(() =>
          localStorage.setItem(
            "asterism:appearance-preferences",
            JSON.stringify({ accent: "ink", fontScale: "large", motion: "system" }),
          ),
        );
        await openApp(page);
        await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
        await setInsets(page);
        await page.locator("[data-row-open]").first().tap();
        await settledBox(page.getByTestId("triage-drawer"));

        const bar = page.getByTestId("drawer-footer-bar");
        expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        const keys = [
          bar.locator(".triage-skip-key"),
          bar.getByTestId("drawer-next"),
          bar.locator(".triage-keep-key"),
        ];
        const boxes = [];
        for (const key of keys) {
          await expect(key).toBeInViewport({ ratio: 1 });
          const box = (await key.boundingBox())!;
          expect(box.height).toBeGreaterThanOrEqual(48);
          expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 34);
          boxes.push(box);
          const faults = await key.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const found: string[] = [];
            const label = el.querySelector(".triage-footer-label");
            if (label) {
              const range = document.createRange();
              range.selectNodeContents(label);
              const text = range.getBoundingClientRect();
              if (text.left < box.left - 0.5 || text.right > box.right + 0.5) found.push("text wider than the key");
              if (text.top < box.top - 0.5 || text.bottom > box.bottom + 0.5) found.push("text taller than the key");
              if (label.scrollWidth > label.clientWidth + 1) found.push("text cut off");
            }
            for (const [x, y] of [
              [box.left + 6, box.top + 6],
              [box.right - 6, box.top + 6],
              [box.left + 6, box.bottom - 6],
              [box.right - 6, box.bottom - 6],
              [box.left + box.width / 2, box.top + box.height / 2],
            ] as const) {
              const target = document.elementFromPoint(x, y);
              if (!target || !el.contains(target)) found.push(`covered at ${Math.round(x)},${Math.round(y)}`);
            }
            return found;
          });
          expect(faults).toEqual([]);
        }
        const [skip, next, keep] = boxes as [(typeof boxes)[0], (typeof boxes)[0], (typeof boxes)[0]];
        expect(Math.abs(skip.y - next.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(keep.y - next.y)).toBeLessThanOrEqual(1);

        // Fonts differ between systems: a label that needs a second line must not break the row.
        await bar.evaluate((el) =>
          el.querySelector<HTMLElement>(".triage-keep-key .triage-footer-label")!.style.setProperty("max-width", "3em"),
        );
        const wrapped = await Promise.all(keys.map(async (key) => (await key.boundingBox())!));
        expect(wrapped[2]!.height).toBeGreaterThan(keep.height);
        for (const box of wrapped) {
          expect(Math.abs(box.y - wrapped[0]!.y)).toBeLessThanOrEqual(1);
          expect(Math.abs(box.height - wrapped[0]!.height)).toBeLessThanOrEqual(1);
          expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 34);
        }
        expect(next.x).toBeGreaterThanOrEqual(skip.x + skip.width);
        expect(keep.x).toBeGreaterThanOrEqual(next.x + next.width);
      });
    });
  }
}

/**
 * The left edge of the leftmost key in the reader's header and footer, read in the frame that ends
 * a quiet spell. After a tap `:active` may show some frames late or not at all, so a press is
 * neither waited for nor ruled out by one still frame: the keys, looked up afresh in every frame,
 * have to hold still for 20 frames in a row.
 */
async function restingLeftmost(page: Page): Promise<number> {
  const resting = await page.waitForFunction(
    (state) => {
      const drawer = document.querySelector('[data-testid="triage-drawer"]');
      const keys = [
        ...(drawer?.querySelectorAll('[data-testid="drawer-header"] button, [data-testid="drawer-footer-bar"] button') ??
          []),
      ].filter((key) => key.checkVisibility({ visibilityProperty: true }) && key.getBoundingClientRect().width > 0);
      const moving =
        keys.some((key) => key.matches(":active") || getComputedStyle(key).transform !== "none") ||
        drawer
          ?.getAnimations({ subtree: true })
          .some((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
      state.still = keys.length === 0 || moving ? 0 : state.still + 1;
      return state.still < 20 ? null : { left: Math.min(...keys.map((key) => key.getBoundingClientRect().left)) };
    },
    { still: 0 },
    { timeout: 5_000 },
  );
  const { left } = (await resting.jsonValue())!;
  await resting.dispose();
  return left;
}

for (const viewport of [
  { width: 740, height: 390 },
  { width: 844, height: 390 },
  { width: 390, height: 844 },
]) {
  test.describe(`${viewport.width}x${viewport.height} side insets`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test("the reader fills the screen and keeps its controls out of the notch", async ({ page }) => {
      await openApp(page);
      await page.locator("[data-row-open]").first().tap();
      const drawer = page.getByTestId("triage-drawer");
      const full = viewport.width < 768;
      const frame = await settledBox(drawer);
      if (full) expect(frame).toEqual({ x: 0, y: 0, ...viewport });
      else expect(frame.x + frame.width).toBe(viewport.width);
      const bar = drawer.getByTestId("drawer-footer-bar");
      const keys = {
        prev: drawer.getByTestId("drawer-prev"),
        next: drawer.getByTestId("drawer-next"),
        skip: bar.locator(".triage-skip-key"),
        keep: bar.locator(".triage-keep-key"),
        close: drawer.getByRole("button", { name: "關閉抽屜" }),
      };
      const atRest = await restingLeftmost(page);

      for (const [left, right] of [
        [47, 0],
        [0, 47],
        [47, 47],
        [0, 0],
      ] as const) {
        const where = `left ${left}, right ${right}`;
        await page.evaluate(
          ([l, r]) => {
            document.documentElement.style.setProperty("--safe-left", `${l}px`);
            document.documentElement.style.setProperty("--safe-right", `${r}px`);
          },
          [left, right],
        );
        // Also lets the keys tapped in the last round come to rest before anything is measured.
        const leftmost = await restingLeftmost(page);
        // The surface itself does not move, and its strips have its own colour.
        expect(await drawer.boundingBox(), where).toEqual(frame);
        const strips = await drawer.evaluate((el) => {
          const style = getComputedStyle(el);
          return {
            left: parseFloat(style.borderLeftWidth),
            right: parseFloat(style.borderRightWidth),
            painted: [style.borderLeftColor, style.borderRightColor].every((c) => c === style.backgroundColor),
            sideways: el.scrollWidth - el.clientWidth,
          };
        });
        expect(strips, where).toEqual({ left: full ? left : 0, right, painted: true, sideways: 0 });

        // Everything that can be tapped or read lies between the insets.
        const outside = await drawer.evaluate(
          (el, [min, max]) => {
            const found: string[] = [];
            for (const part of el.querySelectorAll<HTMLElement>("button, a, h1, h2, h3, p, input")) {
              const box = part.getBoundingClientRect();
              if (box.width <= 1 || !part.checkVisibility() || part.closest(".sr-only, .overflow-x-auto")) continue;
              if (box.left < min - 0.5 || box.right > max + 0.5) {
                found.push(`${part.tagName} ${part.textContent?.trim().slice(0, 30)} ${box.left}-${box.right}`);
              }
            }
            return found;
          },
          [full ? left : 0, viewport.width - right] as const,
        );
        expect(outside, where).toEqual([]);
        // Once, not twice: the inset moves the controls by its own width.
        if (full && right === 0) expect(leftmost, where).toBeCloseTo(atRest + left, 0);

        const tops = new Set<number>();
        for (const [name, key] of Object.entries(keys)) {
          const hit = await key.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return [box.left + 3, box.left + box.width / 2, box.right - 3].every((x) => {
              const target = document.elementFromPoint(x, box.top + box.height / 2);
              return target !== null && el.contains(target);
            });
          });
          expect(hit, `${name}, ${where}`).toBe(true);
          if (!full || name === "close" || (name === "prev" && viewport.width < 640)) continue;
          const box = await settledBox(key);
          expect(box.height, `${name}, ${where}`).toBeGreaterThanOrEqual(48);
          tops.add(Math.round(box.y));
        }
        expect(tops.size, where).toBeLessThanOrEqual(1);

        const first = (await drawer.getAttribute("data-repo"))!;
        await keys.next.tap();
        await expect(drawer).not.toHaveAttribute("data-repo", first);
        await keys.prev.tap();
        await expect(drawer).toHaveAttribute("data-repo", first);
      }
    });
  });
}

for (const viewport of PHONES) {
  test.describe(`${viewport.width}px fingers and focus at the edges`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true, locale: "en", colorScheme: "dark", reducedMotion: "reduce" });

    test("a short project name is a 44px target that leaves its neighbours alone", async ({ page }) => {
      await openApp(page);
      const row = page.getByTestId("repo-row").first();
      const repo = (await row.getAttribute("data-repo"))!;
      const drawer = page.getByTestId("triage-drawer");
      const name = (await row.locator("[data-row-open]").boundingBox())!;
      expect(name.width, "a name narrower than a finger").toBeLessThan(44);
      const x = name.x + name.width / 2;
      const y = name.y + name.height / 2;
      for (const [dx, dy] of [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]]) {
        await page.touchscreen.tap(x + dx, y + dy);
        await expect(drawer, `${dx},${dy}`).toHaveAttribute("data-repo", repo);
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
      }

      const others = await row.locator("button:visible:not([data-row-open])").evaluateAll((all) =>
        all.map((el) => el.getBoundingClientRect().top),
      );
      expect(others.length).toBeGreaterThanOrEqual(3);
      expect(Math.min(...others), "no other key within the 44px").toBeGreaterThanOrEqual(y + 22);
      // The upper edge of a key below is still that key.
      const save = row.getByRole("button", { name: `Save: ${repo}` });
      const key = (await save.boundingBox())!;
      await page.touchscreen.tap(key.x + key.width / 2, key.y + 1);
      await expect(page.locator(`[data-testid="repo-row"][data-repo="${repo}"]`)).toHaveCount(0);
      await expect(drawer).toHaveCount(0);
    });

    test("settings at the largest text: every target, and the focus is never under the header", async ({ page }) => {
      test.slow();
      await page.addInitScript(() =>
        localStorage.setItem(
          "asterism:appearance-preferences",
          JSON.stringify({ accent: "ink", fontScale: "large", motion: "system" }),
        ),
      );
      await openApp(page);
      await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
      await tab(page, "settings").click();
      await checkPhoneSettingsTargets(page);

      await page.getByTestId("settings-mobile-general").click();
      const reset = page.getByTestId("appearance-studio").getByRole("button", { name: "Restore defaults" });
      await expect(reset).toBeVisible();
      const headerBottom = await page
        .locator(".settings-chrome")
        .evaluate((el) => el.getBoundingClientRect().bottom);
      // Leave the key half under the header, step off it and back on. It is never pressed.
      await reset.focus();
      await page.keyboard.press("Tab");
      await reset.evaluate((el, edge) => {
        el.closest("main")!.scrollTop += el.getBoundingClientRect().top + 22 - edge;
      }, headerBottom);
      expect((await reset.boundingBox())!.y).toBeLessThan(headerBottom);
      await page.keyboard.press("Shift+Tab");
      await expect(reset).toBeFocused();
      const box = (await reset.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(headerBottom);
      const main = (await page.locator("main").boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(main.y + main.height);
      await expect(page.locator("html")).toHaveAttribute("data-font-size", "large");
    });
  });
}

for (const width of [390, 640, 767, 768]) {
  test.describe(`${width}px search, capture and sheets`, () => {
    test.use({ viewport: { width, height: 900 }, isMobile: true, hasTouch: true });

    test("the first two are pages below 768px, a short task is a sheet", async ({ page }) => {
      const phone = width < 768;
      const whole = { x: 0, y: 0, width, height: 900 };
      await openApp(page);
      await page.getByTestId(phone ? "nav-library-mobile" : "nav-library").tap();

      const opener = page.getByTestId(phone ? "library-quick-capture" : "open-quick-capture");
      await opener.tap();
      const capture = page.getByTestId("quick-capture");
      const captureBox = await settledBox(capture);
      if (phone) expect(captureBox).toEqual(whole);
      else expect(captureBox.width).toBeLessThanOrEqual(720);
      await page.goBack();
      await expect(capture).toHaveCount(0);
      await expect(opener).toBeFocused();

      await page.keyboard.press("Control+k");
      const searchBox = await settledBox(palette(page).locator(".dialog-surface"));
      if (phone) expect(searchBox).toEqual(whole);
      else expect(searchBox.width).toBeLessThanOrEqual(600);
      await page.keyboard.press("Escape");
      await expect(palette(page)).toHaveCount(0);
      await expect(opener).toBeFocused();

      await page.keyboard.press("?");
      const sheet = await settledBox(page.getByRole("dialog").locator(".dialog-surface"));
      if (phone) {
        expect([sheet.x, sheet.width]).toEqual([0, width]);
        expect(sheet.y).toBeGreaterThanOrEqual(24);
        expect(sheet.y + sheet.height).toBe(900);
      } else {
        expect(sheet.x).toBeGreaterThan(0);
        expect(sheet.y + sheet.height).toBeLessThan(900);
      }
    });

    if (width < 768) {
      test("a person picked in the middle tab's search is shown and focused", async ({ page }) => {
        await openApp(page);
        await tab(page, "library").tap();
        await search(page).tap();
        await expect(search(page)).toHaveAttribute("aria-expanded", "true");
        await palette(page).getByRole("combobox").fill("@");
        const person = palette(page).locator('[data-key^="person:"]').first();
        const login = (await person.getAttribute("data-key"))!.slice("person:".length);
        await person.tap();
        await expect(palette(page)).toHaveCount(0);
        await expect(tab(page, "people")).toHaveAttribute("aria-current", "page");
        await expect(search(page)).toHaveAttribute("aria-expanded", "false");
        const focused = page.locator(`main [data-login="${login}"] :focus`);
        await expect(focused).toHaveCount(1);
        await expect(focused).toBeInViewport();
        // Looking again without a choice leaves the page as it is.
        await search(page).tap();
        await expect(palette(page).getByRole("combobox")).toBeFocused();
        await page.goBack();
        await expect(palette(page)).toHaveCount(0);
        await expect(tab(page, "people")).toHaveAttribute("aria-current", "page");
      });
    }
  });
}

test.describe("touch", () => {
  test.use({ viewport: PHONES[0], isMobile: true, hasTouch: true });

  test("sync, appearance and language are still within reach", async ({ page }) => {
    const html = page.locator("html");
    const flipped = async () => ((await html.getAttribute("data-theme")) === "dark" ? "light" : "dark");
    await openApp(page);
    await tab(page, "settings").tap();
    const root = page.getByTestId("settings-mobile-root");
    await expect(root).toBeVisible();

    // From the search: sync, and the switch between light and dark.
    await search(page).tap();
    for (const key of ["sync", "theme"]) {
      await expect(palette(page).locator(`[data-key="${key}"]`)).toBeVisible();
    }
    const bySearch = await flipped();
    await palette(page).locator('[data-key="theme"]').tap();
    await expect(html).toHaveAttribute("data-theme", bySearch);

    // From Settings: the same switch, and the language, which the search does not have.
    const general = page.getByTestId("settings-mobile-general");
    await general.tap();
    await expect(root).toBeHidden();
    const theme = page.locator("#settings-phone-theme");
    await expect(theme).toHaveValue(bySearch);
    const bySetting = await flipped();
    await theme.selectOption(bySetting);
    await expect(html).toHaveAttribute("data-theme", bySetting);
    const language = page.getByTestId("settings-language");
    await expect(language).toBeVisible();
    await language.selectOption("en");
    await expect(html).toHaveAttribute("lang", "en");
    await expect(search(page)).toHaveText("Search");

    // One step back is the list of settings, and every tab still answers from a page inside it.
    await page.goBack();
    await expect(root).toBeVisible();
    await expect(general).toBeFocused();
    for (const view of ["explore", "library", "people"]) {
      await general.tap();
      await expect(root).toBeHidden();
      await tab(page, view).tap();
      await expect(tab(page, view)).toHaveAttribute("aria-current", "page");
      await tab(page, "settings").tap();
      await expect(root).toBeVisible();
    }
    await expect(html).toHaveAttribute("data-theme", bySetting);
  });

  test("a running sync shows above the tabs and can be stopped there", async ({ page }) => {
    // The answer never comes, so the sync keeps running until it is cancelled.
    await page.route("https://api.github.com/**", () => {});
    await openApp(page);
    const strip = page.getByTestId("shell-sync-strip");
    await expect(strip).toHaveCount(0);
    const heading = (await page.locator("main h1").boundingBox())!;

    await search(page).tap();
    await palette(page).locator('[data-key="sync"]').tap();
    await expect(strip).toBeVisible();
    const box = (await strip.boundingBox())!;
    const bar = (await page.getByTestId("shell-tabbar").boundingBox())!;
    const main = (await page.locator("main").boundingBox())!;
    expect(box.y + box.height).toBeCloseTo(bar.y, 0);
    expect(main.y + main.height).toBeCloseTo(box.y, 0);
    expect((await page.locator("main h1").boundingBox())!.y).toBe(heading.y);

    const cancel = page.getByTestId("cancel-sync-mobile");
    const size = (await cancel.boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(TARGET);
    await cancel.tap();
    await expect(strip).toHaveCount(0);
  });

  test("an open menu follows the sync strip and the keyboard", async ({ page }) => {
    // The answer waits until the menu is open; then it ends the sync.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route("https://api.github.com/**", async (route) => {
      await answered;
      await route.fulfill({ status: 401, json: { message: "Bad credentials" } }).catch(() => {});
    });
    await openApp(page);
    await tab(page, "library").tap();
    await search(page).tap();
    await palette(page).locator('[data-key="sync"]').tap();
    const strip = page.getByTestId("shell-sync-strip");
    await expect(strip).toBeVisible();
    await expect(palette(page)).toHaveCount(0);

    await page.getByTestId("library-export").tap();
    const menu = page.locator(".library-popover-sheet");
    await expect(menu).toBeVisible();
    const gapTo = async (edge: number) => {
      const box = await settledBox(menu);
      return Math.round(edge - (box.y + box.height));
    };
    const top = async (locator: Locator) => (await locator.boundingBox())!.y;
    const tabbar = page.getByTestId("shell-tabbar");
    expect(await gapTo(await top(strip))).toBe(8);

    // The sync ends while the menu is open.
    answer();
    await expect(strip).toHaveCount(0);
    await expect(menu).toBeVisible();
    await expect.poll(async () => gapTo(await top(tabbar))).toBe(8);

    // What virtualKeyboard.ts sets while the keyboard covers the lower part of the screen.
    await page.evaluate(() => {
      const root = document.documentElement;
      root.dataset.keyboard = "open";
      root.style.setProperty("--vv-height", "460px");
      root.style.setProperty("--vv-offset-top", "0px");
      root.style.setProperty("--keyboard-inset", "384px");
    });
    await expect.poll(() => gapTo(460)).toBe(8);
    expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  });

  test("the tab of the current view leads back to its top", async ({ page }) => {
    await openApp(page);
    await page.locator("main").evaluate((el) => el.scrollTo({ top: 600 }));
    await tab(page, "explore").tap();
    await expect.poll(() => scrollTop(page)).toBe(0);
  });

  test("nothing on screen names a key", async ({ page }) => {
    await openApp(page);
    const keycaps = page.locator(".kbd-key:visible, .kbd-chip:visible");
    for (const view of ["library", "people", "settings", "explore"]) {
      await tab(page, view).tap();
      await expect(tab(page, view)).toHaveAttribute("aria-current", "page");
      await expect(page.locator("main h1")).toBeVisible();
      await expect(keycaps, view).toHaveCount(0);
    }
    await page.locator("[data-row-open]").first().tap();
    await expect(page.getByTestId("triage-drawer")).toBeVisible();
    await expect(keycaps).toHaveCount(0);
    expect((await settledBox(page.getByTestId("triage-drawer"))).width).toBe(390);
    await page.goBack();
    // The list of the keys is the one place that is about them.
    await page.keyboard.press("?");
    expect(await keycaps.count()).toBeGreaterThan(10);
  });

  test("an undo stays for eight seconds", async ({ page }) => {
    await page.clock.install();
    await openApp(page);
    await page.getByTestId("repo-row").first().getByRole("button", { name: /^收錄/ }).tap();
    const pill = page.locator(".toast-pill:not([inert])");
    await expect(pill).toBeVisible();
    await page.clock.runFor(7000);
    await expect(pill).toBeVisible();
    await page.clock.runFor(1500);
    await expect(pill).toHaveCount(0);
  });

  test("a sheet does not slide under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openApp(page);
    await page.keyboard.press("?");
    const sheet = page.getByRole("dialog").locator(".dialog-surface");
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveCSS("animation-name", "none");
  });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
]) {
  test.describe(`${viewport.width}px`, () => {
    test.use({ viewport });

    test("the desktop keeps its dialogs, its keys and the click beside a dialog", async ({ page }) => {
      await openApp(page);
      await expect(page.getByTestId("shell-tabbar")).toBeHidden();
      await expect(page.locator("aside .kbd-chip")).toBeVisible();

      await page.keyboard.press("Control+k");
      const box = await settledBox(palette(page).locator(".dialog-surface"));
      expect(box.width).toBe(600);
      expect(box.y).toBeCloseTo(viewport.height * 0.14, 0);
      await page.keyboard.press("Escape");

      await page.getByTestId("nav-people").click();
      const dialog = await openSafetyConfirm(page);
      expect((await settledBox(dialog)).width).toBe(440);
      await page.mouse.click(20, 20);
      await expect(dialog).toHaveCount(0);
    });
  });
}
