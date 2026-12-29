import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle } from "./support/settle";

/**
 * Three dialogs on a phone: Quick Capture keeps a draft over "back", the recap has its page buttons
 * under the thumb, and the filters of the notes search do not make iOS zoom. In five languages and
 * both themes at the largest text, with a notch and a gesture bar; then unchanged on a computer.
 */
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];
const LOCALES = { "zh-TW": "zh-TW", "zh-CN": "zh-CN", en: "en-US", ja: "ja-JP", ko: "ko-KR" };
const PHONES = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
];
const SAFE_TOP = 47;
const SAFE_BOTTOM = 34;
const DRAFT = "- https://github.com/acme/rocket\ndraft-marker-only-in-memory";
let pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^(data|blob|about):/.test(url)) return route.continue();
    const { hostname, pathname } = new URL(url);
    if (!LOCAL_HOSTS.includes(hostname)) return route.abort();
    if (pathname === "/api/local/bootstrap") return route.fulfill({ json: { available: false } });
    return pathname.startsWith("/api/local/") ? route.abort() : route.continue();
  });
  await page.addInitScript(() => {
    const win = window as unknown as { clipboardReads: number };
    win.clipboardReads = 0;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => {
          win.clipboardReads += 1;
          return "acme/from-clipboard";
        },
        writeText: async () => {},
      },
    });
  });
});

test.afterEach(() => expect(pageErrors, "the page must not throw").toEqual([]));

async function openApp(page: Page, fontScale = "default"): Promise<void> {
  await page.addInitScript(
    (value) => localStorage.setItem("asterism:appearance-preferences", value),
    JSON.stringify({ accent: "ink", fontScale, motion: "system" }),
  );
  await page.goto("/");
  await expect(page.getByTestId("repo-row").first()).toBeVisible();
}

/** Chromium cannot emulate env(), so the variables stand in for a notch and a gesture bar. */
const setInsets = (page: Page) =>
  page.evaluate(
    ([top, bottom]) => {
      document.documentElement.style.setProperty("--safe-top", `${top}px`);
      document.documentElement.style.setProperty("--safe-bottom", `${bottom}px`);
    },
    [SAFE_TOP, SAFE_BOTTOM],
  );

async function openTool(page: Page, key: "recap" | "notes" | "capture"): Promise<void> {
  await page.getByTestId("open-command-palette-mobile").tap();
  await page.getByTestId("command-palette").locator(`[data-key="${key}"]`).tap();
}

const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
/** The size in the layout: a control springs back from a tap, and a dialog scales in. */
const sizeOf = (locator: Locator) =>
  locator.evaluate((el: HTMLElement) => ({ width: el.offsetWidth, height: el.offsetHeight }));
/** The row with the previous and next button, right below the card. */
const pagerOf = (page: Page) =>
  page.getByTestId("retrospective-modal").locator('[role="tabpanel"] + div');

/** Nothing of the dialog is wider than the dialog, and the page does not scroll sideways. */
async function expectFits(page: Page, dialog: Locator, where: string): Promise<void> {
  await settle(page);
  const faults = await dialog.evaluate((el) => {
    const root = document.documentElement;
    const box = el.getBoundingClientRect();
    const found = root.scrollWidth > root.clientWidth ? ["page scrolls sideways"] : [];
    for (const inner of el.querySelectorAll("*")) {
      const { left, right, width } = inner.getBoundingClientRect();
      if (width > 1 && (left < box.left - 0.5 || right > box.right + 0.5)) {
        found.push(inner.outerHTML.slice(0, 120));
      }
    }
    return found;
  });
  expect(faults, where).toEqual([]);
}

/** The middle of the control belongs to the control, not to something lying over it. */
const reachable = (locator: Locator) =>
  locator.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });

async function checkRecap(page: Page, height: number): Promise<void> {
  await openTool(page, "recap");
  const dialog = page.getByTestId("retrospective-modal");
  const pager = pagerOf(page);
  const next = pager.getByRole("button").nth(1);
  await expect(pager).toBeVisible();
  for (let slide = 1; slide <= 4; slide++) {
    const panel = dialog.getByRole("tabpanel");
    await expect(panel).toHaveAttribute("data-slide", String(slide));
    await expectFits(page, dialog, `recap ${slide}`);
    const bar = await boxOf(pager);
    expect(bar.y + bar.height, "the bar ends above the gesture bar").toBeCloseTo(height - SAFE_BOTTOM, 0);
    const content = await boxOf(panel);
    expect(content.y + content.height, "the card ends where the bar begins").toBeLessThanOrEqual(bar.y + 0.5);
    for (const button of await pager.getByRole("button").all()) {
      const { width, height: tall } = await sizeOf(button);
      expect(Math.min(width, tall)).toBeGreaterThanOrEqual(48);
      expect(await reachable(button)).toBe(true);
    }
    if (slide < 4) await next.tap();
  }
  // The last control of the longest card can be scrolled clear of the bar.
  const copy = page.getByTestId("retrospective-copy");
  await copy.scrollIntoViewIfNeeded();
  expect(await reachable(copy)).toBe(true);

  // With a keyboard on screen the bar stands on the keyboard.
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--safe-bottom", "0px");
    root.style.setProperty("--vv-height", "500px");
    root.style.setProperty("--vv-offset-top", "0px");
    root.dataset.keyboard = "open";
  });
  const raised = await boxOf(pager);
  expect(raised.y + raised.height).toBeLessThanOrEqual(500.5);
  expect(await reachable(next)).toBe(true);
  await page.evaluate(() => delete document.documentElement.dataset.keyboard);
  await setInsets(page);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
}

const captured = (page: Page) => page.getByTestId("quick-capture-input");

/** Every store of the origin as one text. */
const everythingSaved = (page: Page) =>
  page.evaluate(async () => {
    const read = <T,>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const found: unknown[] = [{ ...localStorage }, { ...sessionStorage }, history.state, location.href];
    for (const { name } of await indexedDB.databases()) {
      const db = await read(indexedDB.open(name!));
      for (const store of db.objectStoreNames) {
        found.push(await read(db.transaction(store, "readonly").objectStore(store).getAll()));
      }
      db.close();
    }
    return JSON.stringify(found);
  });

async function checkCapture(page: Page): Promise<void> {
  const dialog = page.getByTestId("quick-capture");
  await openTool(page, "capture");
  await captured(page).fill(DRAFT);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await openTool(page, "capture");
  await expect(captured(page)).toHaveValue(DRAFT);
  await expect(page.locator('[data-testid="quick-capture-row"][data-repo="acme/rocket"]')).toBeVisible();
  await expectFits(page, dialog, "capture with a kept draft");
  // The app saves half a second after a change.
  await page.waitForTimeout(700);
  expect(await everythingSaved(page)).not.toContain("draft-marker-only-in-memory");

  await page.getByTestId("quick-capture-clear").tap();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await openTool(page, "capture");
  await expect(captured(page)).toHaveValue("");

  await captured(page).fill(DRAFT);
  await page.locator(".quick-capture-footer .btn-secondary").tap();
  await expect(dialog).toHaveCount(0);
  await openTool(page, "capture");
  await expect(captured(page)).toHaveValue("");
  expect(await page.evaluate(() => (window as unknown as { clipboardReads: number }).clipboardReads)).toBe(0);
}

/** Adds the project shown first, with a tag far wider than the screen, so that both filters appear. */
async function addNote(page: Page, name: string): Promise<void> {
  await captured(page).fill(name);
  await page.getByTestId("quick-capture-shared-note").fill("worth a look");
  await page.getByTestId("quick-capture-shared-tags").fill("a-tag-far-too-long-for-a-phone-".repeat(4));
  await page.getByTestId("quick-capture-shared-tags").press("Enter");
  await expect(page.getByTestId("quick-capture")).toHaveCount(0);
}

const filters = (page: Page) =>
  ["language", "tag"].map((name) => page.getByTestId(`notes-journal-search-${name}`));
const fontSize = (locator: Locator) =>
  locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

for (const viewport of PHONES) {
  for (const colorScheme of ["light", "dark"] as const) {
    for (const [locale, browser] of Object.entries(LOCALES)) {
      test.describe(`${viewport.width}px ${colorScheme} ${locale}`, () => {
        test.use({ viewport, colorScheme, locale: browser, isMobile: true, hasTouch: true });

        test.beforeEach(async ({ page }) => {
          await openApp(page, "large");
          await setInsets(page);
        });

        test("the recap has its buttons under the thumb", ({ page }) => checkRecap(page, viewport.height));

        test("quick capture keeps a draft over back", ({ page }) => checkCapture(page));

        test("the filters of the notes do not zoom", async ({ page }) => {
          const known = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo"))!;
          await openTool(page, "capture");
          await addNote(page, known);

          await openTool(page, "notes");
          for (const select of filters(page)) {
            await expect(select).toBeVisible();
            expect(await fontSize(select)).toBe(20);
            expect((await sizeOf(select)).height).toBeGreaterThanOrEqual(44);
          }
          await expectFits(page, page.getByTestId("notes-journal-search-modal"), "notes");
        });
      });
    }
  }
}

test.describe("the smallest text on a phone", () => {
  test.use({ viewport: PHONES[0], isMobile: true, hasTouch: true });

  test("keeps the filters of the notes at 16px", async ({ page }) => {
    await openApp(page, "compact");
    const known = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo"))!;
    await openTool(page, "capture");
    await addNote(page, known);
    await openTool(page, "notes");
    for (const select of filters(page)) expect(await fontSize(select)).toBe(16);
  });
});

for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
] as const) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`${width}px ${colorScheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme });

      test("a computer keeps its three dialogs", async ({ page }) => {
        await openApp(page);
        const run = async (name: string) => {
          await page.keyboard.press("Control+k");
          await page.getByTestId("command-palette").locator(`[data-key="${name}"]`).click();
        };
        const known = (await page.getByTestId("repo-row").nth(1).getAttribute("data-repo"))!;

        await run("recap");
        const dialog = page.getByTestId("retrospective-modal");
        await expect(dialog).toBeVisible();
        expect((await sizeOf(dialog)).width).toBe(520);
        expect((await sizeOf(dialog.getByRole("tabpanel"))).height).toBe(460);
        for (const button of await pagerOf(page).getByRole("button").all()) {
          expect((await sizeOf(button)).height).toBe(36);
        }
        await page.keyboard.press("Escape");

        await run("capture");
        await captured(page).fill(DRAFT);
        await page.keyboard.press("Escape");
        await run("capture");
        await expect(captured(page)).toHaveValue("");
        await addNote(page, known);

        await run("notes");
        for (const select of filters(page)) {
          // app.css sets all text a little larger on a very wide screen.
          expect(await fontSize(select)).toBeCloseTo(12.5 * (width >= 2560 ? 1.0625 : 1), 2);
          expect((await sizeOf(select)).height).toBe(36);
        }
      });
    });
  }
}
